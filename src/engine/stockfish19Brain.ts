import type {
  AnyPieceSymbol,
  BotId,
  BotMoveResponse,
  BotPredictedPremove,
  ChessVariant,
  EvalScore,
  GameModifierId,
} from '../types/chess.ts';
import {
  buildSeenPositions,
  evaluateAggressionIndex,
  evaluateSacrificeAndTactics,
  pickWithNoise,
} from './botBrain.ts';
import { generateCheatMove } from './cheatGpt.ts';
import {
  FastChessEngine,
  FLAG_CAPTURE,
  FLAG_CASTLE,
  MATE_SCORE,
  moveFlags,
  moveFrom,
  movePromo,
  moveTo,
  moveToUci,
  sqToAlg,
} from './fastEngine.ts';
import { getBookOptions, getWittyAlienBookMove, simplifyFen } from './openings.ts';
import { selectMittensEgoCrushingMove } from './mittensBrain.ts';
import {
  applyEndgameGoalTieBreak,
  buildCandidates,
  classifyMoveWithStockfish19,
  computeEndgameProgressBonus,
  findLegalMoveForUci,
  findWittyAlienGambitUci,
  isLowMaterialEndgame,
  toV8,
  type SfCandidate,
} from './stockfish19Brain.1.ts';
import {
  canUseStockfish19,
  sfLineToEvalScore,
  type Sf19Adapter,
} from './stockfish19Types.ts';

export { classifyMoveWithStockfish19 };

const REPETITION_AVOIDING_BOTS = new Set<BotId>([
  'elo-1000',
  'elo-1500',
  'elo-2000',
  'elo-2500',
  'stockfish',
  'bobby-fischer',
  'magnus-carlsen',
  'hikaru-nakamura',
  'levy-rozman',
  'witty-alien',
  'mittens',
  'mr-brilliant',
  'the-sinister',
  'worst-fish',
  'cheat-gpt',
]);

const PIECE_VALUES = [0, 100, 320, 330, 500, 900, 20000];
const PROMO_SYMS: Array<AnyPieceSymbol | undefined> = [
  undefined,
  undefined,
  'n',
  'b',
  'r',
  'q',
];

function gaussianRandom(): number {
  let u = 0;
  let v = 0;
  while (u === 0) u = Math.random();
  while (v === 0) v = Math.random();
  return Math.sqrt(-2.0 * Math.log(u)) * Math.cos(2.0 * Math.PI * v);
}

function filterSfRepetitions(
  engine: FastChessEngine,
  candidates: SfCandidate[],
  seenPositions: Map<string, number>,
  botId: BotId,
): SfCandidate[] {
  if (!REPETITION_AVOIDING_BOTS.has(botId) || candidates.length <= 1) {
    return candidates;
  }

  const annotated = candidates.map((c) => {
    let seenAfter = 0;
    if (engine.makeMove(c.move)) {
      seenAfter = seenPositions.get(simplifyFen(engine.toFen())) ?? 0;
      engine.popRepetition();
      engine.unmakeMove(c.move);
    }
    return { item: c, seenAfter };
  });

  const noThreefold = annotated.filter((a) => a.seenAfter < 2);
  const pool = noThreefold.length > 0 ? noThreefold : annotated;

  let result = pool.map((a) => a.item);
  const zeroRepeat = pool.filter((a) => a.seenAfter === 0);
  if (zeroRepeat.length > 0) {
    if (botId === 'worst-fish') return zeroRepeat.map((a) => a.item);
    const bestScore = candidates[0].score;
    const safeZero = zeroRepeat.filter(
      (a) =>
        a.item.score > -MATE_SCORE + 200 &&
        (bestScore < 120 || bestScore - a.item.score <= 180),
    );
    if (safeZero.length > 0) result = safeZero.map((a) => a.item);
  }
  return botId === 'worst-fish' || botId === 'draw-fish'
    ? result
    : applyEndgameGoalTieBreak(engine, result, engine.turn);
}

// ============================================================================
// POSITION EVALUATION (STOCKFISH 19)
// ============================================================================

export async function evalPositionWithStockfish19(
  sf: Sf19Adapter,
  fen: string,
  variant: ChessVariant,
): Promise<EvalScore | null> {
  const res = await sf.analyze(fen, {
    multiPv: 1,
    depth: 13,
    movetimeMs: 220,
    isChess960: variant === 'fischer',
  });
  if (!res || res.lines.length === 0) return null;
  return sfLineToEvalScore(res.lines[0]);
}

// ============================================================================
// BOT PERSONALITIES & STRENGTH LADDER (ALL POWERED BY STOCKFISH 19)
// ============================================================================

export async function chooseBotMoveWithStockfish19(
  sf: Sf19Adapter,
  _sharedEngine: FastChessEngine,
  fen: string,
  botId: BotId,
  historyFens?: string[],
  variant: ChessVariant = 'standard',
  modifiers: GameModifierId[] = [],
): Promise<BotMoveResponse | null> {
  const engine = new FastChessEngine();
  const v8 = toV8(variant);
  const isChess960 = variant === 'fischer';
  engine.loadFen(fen, historyFens, v8, modifiers);
  const side = engine.turn;
  const legalMoves = engine.generateLegalMoves();
  if (legalMoves.length === 0) return null;

  const seenPositions = buildSeenPositions(fen, variant, historyFens);
  const bookOptions = variant === 'standard' && modifiers.length === 0 ? getBookOptions(fen) : [];

  const toEval = (c: SfCandidate): EvalScore => ({
    cp: Math.max(-30000, Math.min(30000, c.scoreWhite)),
    mate: c.mate,
  });

  const lowMatEndgame = isLowMaterialEndgame(engine);

  const runMultiPv = async (
    multiPv: number,
    depth: number,
    movetimeMs: number,
  ): Promise<SfCandidate[] | null> => {
    // In low-material / King+Pawn endgames with few legal moves, evaluate ALL legal moves so
    // equal 0.00 moves include the direct King march toward the pawns (not just arbitrary first moves)!
    const desiredMultiPv =
      lowMatEndgame && legalMoves.length <= 16
        ? Math.max(multiPv, legalMoves.length)
        : multiPv;
    const res = await sf.analyze(fen, {
      multiPv: Math.min(desiredMultiPv, legalMoves.length),
      depth,
      movetimeMs,
      isChess960,
    });
    if (!res) return null;
    const cands = buildCandidates(res.lines, legalMoves, v8);
    if (cands.length > 0) return cands;
    // Fallback if info lines were empty (e.g. instant 1-legal-move reply)
    const fallbackMove = findLegalMoveForUci(legalMoves, res.bestMove, v8);
    if (fallbackMove === null) return null;
    return [
      {
        move: fallbackMove,
        uci: moveToUci(fallbackMove, v8),
        sfUci: res.bestMove,
        score: 0,
        scoreWhite: 0,
        mate: null,
        mateMover: null,
        pv: [res.bestMove],
        depth: res.depth,
      },
    ];
  };

  switch (botId) {
    case 'stockfish': {
      // Official Stockfish 19 NNUE at full strength!
      const raw = await runMultiPv(2, 16, 520);
      if (!raw) return null;
      const root = filterSfRepetitions(engine, raw, seenPositions, botId);
      const best = root[0];
      return { kind: 'normal', uci: best.uci, evalAfter: toEval(best) };
    }

    case 'mittens': {
      // Mittens (~3050 Elo): Ruthless Stockfish 19 Multi-PV 12 positional squeeze that
      // traps opponent pieces, chokes mobility, and refuses to capture trapped pieces just to torture you!
      const plyCount = historyFens ? historyFens.length : 0;
      const raw = await runMultiPv(12, 16, 480);
      if (!raw) return null;
      const root = filterSfRepetitions(engine, raw, seenPositions, botId);
      const picked = selectMittensEgoCrushingMove(engine, root, legalMoves, side, plyCount);
      return {
        kind: 'normal',
        uci: picked.chosen.uci,
        evalAfter: picked.evalAfter,
        botTaunt: picked.botTaunt,
      };
    }

    case 'magnus-carlsen': {
      if (bookOptions.length > 0 && Math.random() < 0.8) {
        const pick = bookOptions[Math.floor(Math.random() * Math.min(4, bookOptions.length))];
        return { kind: 'normal', uci: pick.uci, evalAfter: { cp: side === 1 ? 18 : 10, mate: null } };
      }
      const raw = await runMultiPv(5, 15, 420);
      if (!raw) return null;
      const root = filterSfRepetitions(engine, raw, seenPositions, botId);
      const best = root[0];
      if (best.score > MATE_SCORE - 250) {
        return { kind: 'normal', uci: best.uci, evalAfter: toEval(best) };
      }
      let chosen = best;
      let bestStyled = -Infinity;
      for (const cand of root.slice(0, 5)) {
        if (best.score - cand.score > 15) continue;
        let styled = cand.score;
        if ((moveFlags(cand.move) & FLAG_CASTLE) !== 0) styled += 10;
        if (lowMatEndgame) {
          styled += computeEndgameProgressBonus(engine, cand.move, side) * 0.45;
        } else {
          styled += gaussianRandom() * 4;
        }
        if (styled > bestStyled) {
          bestStyled = styled;
          chosen = cand;
        }
      }
      return { kind: 'normal', uci: chosen.uci, evalAfter: toEval(chosen) };
    }

    case 'bobby-fischer': {
      if (bookOptions.length > 0 && Math.random() < 0.85) {
        const prefs = new Set(['e2e4', 'c7c5', 'g8f6', 'f1b5', 'f1c4', 'g1f3', 'd2d4', 'b1c3']);
        const preferred = bookOptions.filter((o) => prefs.has(o.uci));
        const pool = preferred.length > 0 ? preferred : bookOptions;
        const pick = pool[Math.floor(Math.random() * Math.min(2, pool.length))];
        return { kind: 'normal', uci: pick.uci, evalAfter: { cp: side === 1 ? 22 : 12, mate: null } };
      }
      const raw = await runMultiPv(6, 15, 400);
      if (!raw) return null;
      const root = filterSfRepetitions(engine, raw, seenPositions, botId);
      const best = root[0];
      if (best.score > MATE_SCORE - 250) {
        return { kind: 'normal', uci: best.uci, evalAfter: toEval(best) };
      }
      let chosen = best;
      let bestStyled = -Infinity;
      for (const cand of root.slice(0, 6)) {
        if (best.score - cand.score > 22) continue;
        let styled = cand.score;
        if ((moveFlags(cand.move) & FLAG_CASTLE) !== 0) styled += 14;
        const movedP = Math.abs(engine.board[moveFrom(cand.move)]);
        if (movedP === 3) styled += 8; // Active Fischer bishops
        const agg = evaluateAggressionIndex(engine, cand.move, side);
        styled += Math.min(20, agg * 0.13);
        if (lowMatEndgame) {
          styled += computeEndgameProgressBonus(engine, cand.move, side) * 0.45;
        } else {
          styled += gaussianRandom() * 6;
        }
        if (styled > bestStyled) {
          bestStyled = styled;
          chosen = cand;
        }
      }
      return { kind: 'normal', uci: chosen.uci, evalAfter: toEval(chosen) };
    }

    case 'hikaru-nakamura': {
      let chosenUci: string | null = null;
      let chosenMove: number | null = null;
      let chosenPv: string[] = [];
      let evalAfter: EvalScore = { cp: side === 1 ? 16 : 12, mate: null };
      let triggerHighPremove = false;

      if (bookOptions.length > 0 && Math.random() < 0.75) {
        const pick = bookOptions[Math.floor(Math.random() * Math.min(4, bookOptions.length))];
        const found = findLegalMoveForUci(legalMoves, pick.uci, v8);
        if (found !== null) {
          chosenUci = moveToUci(found, v8);
          chosenMove = found;
          triggerHighPremove = true;
        }
      }

      if (!chosenUci) {
        const raw = await runMultiPv(4, 14, 360);
        if (!raw) return null;
        const root = filterSfRepetitions(engine, raw, seenPositions, botId);
        const best = root[0];
        let chosen = best;
        if (!lowMatEndgame && best.score <= MATE_SCORE - 250) {
          const pool = root.filter((c) => best.score - c.score <= 18).slice(0, 3);
          chosen = pool[Math.floor(Math.random() * Math.max(1, pool.length))] ?? best;
        }
        chosenUci = chosen.uci;
        chosenMove = chosen.move;
        chosenPv = chosen.pv;
        evalAfter = toEval(chosen);
        triggerHighPremove = (moveFlags(chosen.move) & FLAG_CAPTURE) !== 0;
      }

      // Stockfish 19 PV-powered 0.1s predictive premove!
      let predictedPremove: BotPredictedPremove | undefined;
      if (chosenMove !== null && Math.random() < (triggerHighPremove ? 0.68 : 0.48)) {
        if (engine.makeMove(chosenMove)) {
          let oppSfUci = chosenPv[1];
          let mySfUci = chosenPv[2];

          // If we played a book move or SF19 returned a short PV, grab a super-fast 8-ply PV for the premove
          if (!oppSfUci || !mySfUci) {
            const afterFen = engine.toFen();
            const quick = await sf.analyze(afterFen, {
              multiPv: 1,
              depth: 9,
              movetimeMs: 90,
              isChess960,
            });
            if (quick?.lines[0]?.pv && quick.lines[0].pv.length >= 2) {
              oppSfUci = quick.lines[0].pv[0];
              mySfUci = quick.lines[0].pv[1];
            }
          }

          if (oppSfUci && mySfUci) {
            const oppLegal = engine.generateLegalMoves();
            const oppMove = findLegalMoveForUci(oppLegal, oppSfUci, v8);
            if (oppMove !== null && engine.makeMove(oppMove)) {
              const myLegal = engine.generateLegalMoves();
              const myMove = findLegalMoveForUci(myLegal, mySfUci, v8);
              if (myMove !== null) {
                const pPromo = movePromo(myMove);
                predictedPremove = {
                  predictedOpponentUci: moveToUci(oppMove, v8),
                  uci: moveToUci(myMove, v8),
                  from: sqToAlg(moveFrom(myMove)),
                  to: sqToAlg(moveTo(myMove)),
                  promotion: pPromo ? PROMO_SYMS[pPromo] : undefined,
                };
              }
              engine.popRepetition();
              engine.unmakeMove(oppMove);
            }
          }
          engine.popRepetition();
          engine.unmakeMove(chosenMove);
        }
      }

      return { kind: 'normal', uci: chosenUci, evalAfter, predictedPremove };
    }

    case 'levy-rozman': {
      if (bookOptions.length > 0 && Math.random() < 0.82) {
        const prefs = new Set(['e2e4', 'b1c3', 'c7c6', 'd7d5', 'c1f4', 'f2f4', 'g1f3', 'd2d4']);
        const preferred = bookOptions.filter((o) => prefs.has(o.uci));
        const pool = preferred.length > 0 ? preferred : bookOptions;
        const pick = pool[Math.floor(Math.random() * Math.min(3, pool.length))];
        return { kind: 'normal', uci: pick.uci, evalAfter: { cp: side === 1 ? 18 : 12, mate: null } };
      }
      const raw = await runMultiPv(8, 13, 320);
      if (!raw) return null;
      const root = filterSfRepetitions(engine, raw, seenPositions, botId);
      const best = root[0];
      if (best.score > MATE_SCORE - 250) {
        return { kind: 'normal', uci: best.uci, evalAfter: toEval(best) };
      }
      let chosen = best;
      let bestStyled = -Infinity;
      for (const cand of root.slice(0, 8)) {
        const movingPiece = Math.abs(engine.board[moveFrom(cand.move)]);
        const toSq = moveTo(cand.move);
        const capPiece = Math.abs(engine.board[toSq]);
        let isRookSac = false;
        let givesCheck = false;
        if (engine.makeMove(cand.move)) {
          givesCheck = engine.isInCheck(-side);
          if (movingPiece === 4 && capPiece < 4 && engine.isSquareAttacked(toSq, -side)) {
            isRookSac = true;
          }
          engine.popRepetition();
          engine.unmakeMove(cand.move);
        }
        const maxGap = isRookSac ? 70 : 42;
        if (best.score - cand.score > maxGap) continue;
        let styled = cand.score;
        if (isRookSac) styled += 95; // "THE ROOK!!"
        if (givesCheck) styled += 16;
        if (lowMatEndgame) {
          styled += computeEndgameProgressBonus(engine, cand.move, side) * 0.55;
        } else {
          styled += gaussianRandom() * 14;
        }
        if (styled > bestStyled) {
          bestStyled = styled;
          chosen = cand;
        }
      }
      return { kind: 'normal', uci: chosen.uci, evalAfter: toEval(chosen) };
    }

    case 'witty-alien': {
      // Witty Alien (CM Volen Dyulgerov): 100% committed to playing his signature Alien Gambit (6.Nxf7!!),
      // Martian Gambit (7.Ne6!!), French/Scandinavian Alien Gambit, Elephant/Stafford Gambits,
      // and hunting as many Brilliant sacrifices as possible!
      if (variant === 'standard' && modifiers.length === 0) {
        const alienBook = getWittyAlienBookMove(fen, side);
        if (alienBook) {
          return { kind: 'normal', uci: alienBook.uci, evalAfter: { cp: side === 1 ? 15 : 0, mate: null } };
        }
        const plyCount = historyFens ? historyFens.length : 0;
        const forcedAlienUci = findWittyAlienGambitUci(engine, legalMoves, side, plyCount, v8);
        if (forcedAlienUci) {
          return { kind: 'normal', uci: forcedAlienUci, evalAfter: { cp: side === 1 ? -120 : 120, mate: null } };
        }
      }

      const raw = await runMultiPv(24, 14, 440);
      if (!raw) return null;
      const root = filterSfRepetitions(engine, raw, seenPositions, botId);
      const best = root[0];
      const bestScore = best.score;
      const wasInCheck = engine.isInCheck(side);
      const isForced = legalMoves.length === 1;

      const candidates = root.filter((c) =>
        bestScore > MATE_SCORE - 250 ? c.score >= bestScore : bestScore - c.score <= 125,
      );

      let bestCand = candidates[0] ?? best;
      let bestRank = -Infinity;

      for (const cand of candidates) {
        const sac = evaluateSacrificeAndTactics(engine, cand.move, side);
        const evalLoss = Math.max(0, bestScore - cand.score);
        const movingPiece = Math.abs(engine.board[moveFrom(cand.move)]);
        const toSq = moveTo(cand.move);
        const capPiece = Math.abs(engine.board[toSq]);
        const isQuietQueenTrade = movingPiece === 5 && capPiece === 5 && bestScore < 420;

        // Classic Alien/Martian square targets (f7/f2/e6/e3 knight leaps into enemy camp!)
        const toAlg = sqToAlg(toSq);
        const isAlienSquareStrike =
          movingPiece === 2 &&
          ((side === 1 && (toAlg === 'f7' || toAlg === 'e6' || toAlg === 'g5')) ||
            (side === -1 && (toAlg === 'f2' || toAlg === 'e3' || toAlg === 'g4')));

        // Tier 1: Verified Brilliant sacrifice that meets Stockfish 19's Brilliant criteria!
        const qualifiesAsBrilliant =
          !isForced &&
          !wasInCheck &&
          sac.isSacrifice &&
          sac.sacValue >= 165 &&
          evalLoss <= 38 &&
          cand.score >= -60 &&
          (bestScore < 720 || (cand.mateMover !== null && cand.mateMover > 0));

        // Tier 2: Fearless Witty-Alien style piece sacrifice to drag the enemy king out!
        const isChaosSac =
          !wasInCheck &&
          sac.isSacrifice &&
          sac.sacValue >= 165 &&
          evalLoss <= 105 &&
          cand.score >= -110 &&
          bestScore < MATE_SCORE - 250;

        if (!qualifiesAsBrilliant && !isChaosSac && evalLoss > 48 && cand !== best) {
          continue;
        }

        const agg = evaluateAggressionIndex(engine, cand.move, side);
        let rank = sac.tacticBonus * 2.8 + Math.min(240, agg * 0.65) - evalLoss * 2.2;
        if (qualifiesAsBrilliant) {
          rank += 4500 + sac.sacValue * 2.5;
        } else if (isChaosSac) {
          rank += 1550 + sac.sacValue * 1.4;
        }
        if (isAlienSquareStrike && evalLoss <= 95) {
          rank += 420;
        }
        if (isQuietQueenTrade) {
          rank -= 180; // Keep queens on the board for wild tactical fireworks!
        }

        if (rank > bestRank) {
          bestRank = rank;
          bestCand = cand;
        }
      }
      return { kind: 'normal', uci: bestCand.uci, evalAfter: toEval(bestCand) };
    }

    case 'mr-brilliant': {
      // Steer openings into sharp, tactical, open-board battles where sacrifices actually arise!
      if (bookOptions.length > 0 && Math.random() < 0.85) {
        const sharpPrefs = new Set([
          'e2e4', 'f2f4', 'g1f3', 'f1c4', 'd2d4', 'b1c3',
          'c7c5', 'd7d5', 'g8f6', 'f8c5', 'e7e5', 'b8c6',
        ]);
        const preferred = bookOptions.filter((o) => sharpPrefs.has(o.uci));
        const pool = preferred.length > 0 ? preferred : bookOptions;
        const pick = pool[Math.floor(Math.random() * Math.min(3, pool.length))];
        return { kind: 'normal', uci: pick.uci, evalAfter: { cp: side === 1 ? 20 : 12, mate: null } };
      }

      const raw = await runMultiPv(16, 14, 420);
      if (!raw) return null;
      const root = filterSfRepetitions(engine, raw, seenPositions, botId);
      const best = root[0];
      const bestScore = best.score;
      const wasInCheck = engine.isInCheck(side);
      const isForced = legalMoves.length === 1;

      const candidates = root.filter((c) =>
        bestScore > MATE_SCORE - 250 ? c.score >= bestScore : bestScore - c.score <= 85,
      );

      let bestCand = candidates[0] ?? best;
      let bestRank = -Infinity;

      for (const cand of candidates) {
        const sac = evaluateSacrificeAndTactics(engine, cand.move, side);
        const evalLoss = Math.max(0, bestScore - cand.score);
        const movingPiece = Math.abs(engine.board[moveFrom(cand.move)]);
        const capPiece = Math.abs(engine.board[moveTo(cand.move)]);
        const isQuietQueenTrade = movingPiece === 5 && capPiece === 5 && bestScore < 450;

        // Tier 1: Verified true Brilliant sacrifice that meets all strict Stockfish 19 Brilliant criteria!
        const qualifiesAsBrilliant =
          !isForced &&
          !wasInCheck &&
          sac.isSacrifice &&
          sac.sacValue >= 165 &&
          evalLoss <= 36 &&
          cand.score >= -60 &&
          (bestScore < 720 || (cand.mateMover !== null && cand.mateMover > 0));

        // Tier 2: Sound/speculative Tal-style sacrifice (sets up wild fireworks!)
        const isPlayableSac =
          !wasInCheck &&
          sac.isSacrifice &&
          sac.sacValue >= 165 &&
          evalLoss <= 75 &&
          cand.score >= -85 &&
          bestScore < MATE_SCORE - 250;

        // For non-sacrifice moves, stay sharp & close to Stockfish 19's best while building an attack
        if (!qualifiesAsBrilliant && !isPlayableSac && evalLoss > 36 && cand !== best) {
          continue;
        }

        const agg = evaluateAggressionIndex(engine, cand.move, side);
        let rank = sac.tacticBonus * 2.5 + Math.min(180, agg * 0.5) - evalLoss * 2.4;
        if (qualifiesAsBrilliant) {
          rank += 3000 + sac.sacValue * 2;
        } else if (isPlayableSac) {
          rank += 1100 + sac.sacValue;
        }
        if (isQuietQueenTrade) {
          rank -= 120; // Keep Queens on the board for tactical brilliance!
        }

        if (rank > bestRank) {
          bestRank = rank;
          bestCand = cand;
        }
      }
      return { kind: 'normal', uci: bestCand.uci, evalAfter: toEval(bestCand) };
    }

    case 'the-sinister': {
      const raw = await runMultiPv(6, 15, 400);
      if (!raw) return null;
      const root = filterSfRepetitions(engine, raw, seenPositions, botId);
      const best = root[0];
      const bestScore = best.score;
      const candidates = root.filter((c) =>
        bestScore > MATE_SCORE - 250 ? c.score >= bestScore : bestScore - c.score <= 30,
      );
      let bestCand = candidates[0] ?? best;
      let bestAgg = -Infinity;
      for (const cand of candidates) {
        const agg = evaluateAggressionIndex(engine, cand.move, side);
        const evalLoss = Math.max(0, bestScore - cand.score);
        const combined = agg * 2.3 - evalLoss * 3.6;
        if (combined > bestAgg) {
          bestAgg = combined;
          bestCand = cand;
        }
      }
      return { kind: 'normal', uci: bestCand.uci, evalAfter: toEval(bestCand) };
    }

    case 'draw-fish': {
      const raw = await runMultiPv(16, 12, 320);
      if (!raw) return null;
      let chosen = raw[0];
      let bestDist = Infinity;
      for (const cand of raw) {
        let dist = Math.abs(cand.scoreWhite);
        if (Math.abs(cand.scoreWhite) > MATE_SCORE - 250) dist += 100_000;
        if (engine.makeMove(cand.move)) {
          const oppMoves = engine.generateLegalMoves();
          if (oppMoves.length === 0 && !engine.isInCheck(-side)) {
            dist = -10; // Instant stalemate!
          }
          engine.popRepetition();
          engine.unmakeMove(cand.move);
        }
        if (dist < bestDist) {
          bestDist = dist;
          chosen = cand;
        }
      }
      return { kind: 'normal', uci: chosen.uci, evalAfter: toEval(chosen) };
    }

    case 'worst-fish': {
      const raw = await runMultiPv(48, 9, 260);
      if (!raw) return null;
      const root = filterSfRepetitions(engine, raw, seenPositions, botId);
      let chosen = root[root.length - 1];
      let worstGoal = -Infinity;
      for (const cand of root) {
        let goal = 0;
        if (cand.score < -MATE_SCORE + 250) {
          const plies = MATE_SCORE + cand.score;
          goal += 500_000 - plies * 2000; // Fastest self-mate!
        } else if (cand.score > MATE_SCORE - 250) {
          goal -= 1_000_000;
        } else {
          goal += -cand.score * 2.2;
        }

        if (engine.makeMove(cand.move)) {
          const oppMoves = engine.generateLegalMoves();
          if (oppMoves.length === 0) {
            goal -= engine.isInCheck(-side) ? 2_000_000 : 600_000;
          }
          const toSq = moveTo(cand.move);
          const movedP = Math.abs(engine.board[toSq]);
          if (movedP >= 1 && movedP <= 5 && engine.isSquareAttacked(toSq, -side)) {
            goal += PIECE_VALUES[movedP] * 0.45;
          }
          if ((moveFlags(cand.move) & FLAG_CAPTURE) !== 0) goal -= 140;
          engine.popRepetition();
          engine.unmakeMove(cand.move);
        }

        if (goal > worstGoal) {
          worstGoal = goal;
          chosen = cand;
        }
      }
      return { kind: 'normal', uci: chosen.uci, evalAfter: toEval(chosen) };
    }

    case 'cheat-gpt': {
      const plyCount = historyFens ? historyFens.length : 0;
      const cheatChance = plyCount < 2 ? 0.25 : 0.46;
      if (Math.random() < cheatChance) {
        const cheat = generateCheatMove(fen, seenPositions, variant, modifiers);
        if (cheat) {
          if (canUseStockfish19(variant, modifiers, cheat.fenAfter)) {
            const ev = await evalPositionWithStockfish19(sf, cheat.fenAfter, variant);
            if (ev) cheat.evalAfter = ev;
          } else {
            engine.loadFen(cheat.fenAfter, historyFens, v8, modifiers);
            cheat.evalAfter = { cp: engine.evaluate() * engine.turn, mate: null };
          }
          return cheat;
        }
      }
      const raw = await runMultiPv(16, 9, 180);
      if (!raw) return null;
      const root = filterSfRepetitions(engine, raw, seenPositions, botId);
      const chosen = pickWithNoise(root, 220);
      return { kind: 'normal', uci: chosen.uci, evalAfter: toEval(chosen) };
    }

    case 'elo-2500': {
      if (bookOptions.length > 0 && Math.random() < 0.6) {
        const pick = bookOptions[Math.floor(Math.random() * Math.min(3, bookOptions.length))];
        return { kind: 'normal', uci: pick.uci, evalAfter: { cp: side === 1 ? 18 : 10, mate: null } };
      }
      const raw = await runMultiPv(5, 14, 360);
      if (!raw) return null;
      const root = filterSfRepetitions(engine, raw, seenPositions, botId);
      const chosen = pickWithNoise(root, 10);
      return { kind: 'normal', uci: chosen.uci, evalAfter: toEval(chosen) };
    }

    case 'elo-2000': {
      if (bookOptions.length > 0 && Math.random() < 0.45) {
        const pick = bookOptions[Math.floor(Math.random() * Math.min(4, bookOptions.length))];
        return { kind: 'normal', uci: pick.uci, evalAfter: { cp: side === 1 ? 15 : 8, mate: null } };
      }
      const raw = await runMultiPv(8, 13, 300);
      if (!raw) return null;
      const root = filterSfRepetitions(engine, raw, seenPositions, botId);
      const chosen = pickWithNoise(root, 26);
      return { kind: 'normal', uci: chosen.uci, evalAfter: toEval(chosen) };
    }

    case 'elo-1500': {
      if (bookOptions.length > 0 && Math.random() < 0.25) {
        const pick = bookOptions[Math.floor(Math.random() * bookOptions.length)];
        return { kind: 'normal', uci: pick.uci, evalAfter: { cp: side === 1 ? 12 : 6, mate: null } };
      }
      const raw = await runMultiPv(10, 12, 250);
      if (!raw) return null;
      const root = filterSfRepetitions(engine, raw, seenPositions, botId);
      const chosen = pickWithNoise(root, 68);
      return { kind: 'normal', uci: chosen.uci, evalAfter: toEval(chosen) };
    }

    case 'elo-1000': {
      const raw = await runMultiPv(14, 10, 200);
      if (!raw) return null;
      const root = filterSfRepetitions(engine, raw, seenPositions, botId);
      const chosen = pickWithNoise(root, 155);
      return { kind: 'normal', uci: chosen.uci, evalAfter: toEval(chosen) };
    }

    case 'elo-500': {
      const raw = await runMultiPv(20, 8, 150);
      if (!raw) return null;
      const chosen = pickWithNoise(raw, 340);
      return { kind: 'normal', uci: chosen.uci, evalAfter: toEval(chosen) };
    }

    case 'elo-100': {
      const raw = await runMultiPv(20, 6, 120);
      if (!raw) return null;
      if (Math.random() < 0.65) {
        const pick = raw[Math.floor(Math.random() * raw.length)];
        return { kind: 'normal', uci: pick.uci, evalAfter: toEval(pick) };
      }
      const idx = Math.min(raw.length - 1, Math.floor(raw.length * (0.45 + Math.random() * 0.55)));
      const pick = raw[idx];
      return { kind: 'normal', uci: pick.uci, evalAfter: toEval(pick) };
    }

    default: {
      const raw = await runMultiPv(3, 14, 340);
      if (!raw) return null;
      const root = filterSfRepetitions(engine, raw, seenPositions, botId);
      const best = root[0];
      return { kind: 'normal', uci: best.uci, evalAfter: toEval(best) };
    }
  }
}
