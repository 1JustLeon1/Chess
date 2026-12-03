import type {
  AnyPieceSymbol,
  BotId,
  BotMoveResponse,
  BotPredictedPremove,
  ChessVariant,
  EvalScore,
  GameModifierId,
} from '../types/chess.ts';
import { isBigBoardVariant } from '../data/variants.ts';
import { BigBoardEngine, type BigBoardVariant } from './bigBoardEngine.ts';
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
  type Standard8x8Variant,
} from './fastEngine.ts';
import { FourWayEngine, chooseFourWayBotMove } from './fourWayEngine.ts';
import { getBookOptions, getWittyAlienBookMove } from './openings.ts';
import { selectMittensEgoCrushingMove } from './mittensBrain.ts';
import { TinyhouseEngine } from './tinyhouseEngine.ts';
import {
  PIECE_VALUES,
  buildSeenPositions,
  evaluateAggressionIndex,
  evaluateSacrificeAndTactics,
  filterRepetitionMoves8x8,
  gaussianRandom,
  pickWithNoise,
  scoreToEval,
} from './botBrain.1.ts';
import { chooseTinyhouseBotMove } from './botBrain.2.ts';
import { chooseBigBoardBotMove } from './botBrain.3.ts';

// ============================================================================
// MAIN BOT MOVE DISPATCHER (ALL BOTS × ALL VARIANTS × ALL 12 MODIFIERS)
// ============================================================================

export function chooseBotMove(
  engine: FastChessEngine,
  fen: string,
  botId: BotId,
  historyFens?: string[],
  variant: ChessVariant = 'standard',
  thEngine?: TinyhouseEngine,
  modifiers: GameModifierId[] = [],
  subMovesLeft?: number,
  bigEngine?: BigBoardEngine,
  fwEngine?: FourWayEngine,
): BotMoveResponse | null {
  if (variant === 'fourway') {
    const fw = fwEngine ?? new FourWayEngine();
    return chooseFourWayBotMove(fw, fen, botId, modifiers);
  }
  if (variant === 'tinyhouse') {
    const th = thEngine ?? new TinyhouseEngine();
    return chooseTinyhouseBotMove(th, fen, botId, historyFens, modifiers, subMovesLeft);
  }
  if (isBigBoardVariant(variant)) {
    const big = bigEngine ?? new BigBoardEngine();
    return chooseBigBoardBotMove(big, fen, variant, botId, historyFens, modifiers, subMovesLeft);
  }

  const v8 = variant as Standard8x8Variant;
  engine.loadFen(fen, historyFens, v8, modifiers, subMovesLeft);
  const side = engine.turn;
  const seenPositions = buildSeenPositions(fen, variant, historyFens);
  const isCaptureKing = modifiers.includes('capture-king');
  const isExtinction = modifiers.includes('extinction');
  const isDouble = modifiers.includes('double-move');
  const isRoyalQueen = modifiers.includes('queen-is-royal');
  const extraDepth = isDouble && !modifiers.includes('control-opponent') ? 1 : 0;

  // Only use the Standard Chess opening book when NO modifiers are active!
  const bookOptions = variant === 'standard' && modifiers.length === 0 ? getBookOptions(fen) : [];

  if (bookOptions.length > 0 && botId !== 'cheat-gpt') {
    if (botId === 'stockfish') {
      const sorted = [...bookOptions].sort((a, b) => b.weight - a.weight);
      const pick = sorted[0];
      return { kind: 'normal', uci: pick.uci, evalAfter: { cp: side === 1 ? 20 : 15, mate: null } };
    }
    if (botId === 'elo-2500' || botId === 'elo-2000') {
      if (Math.random() < (botId === 'elo-2500' ? 0.92 : 0.82)) {
        const totalW = bookOptions.reduce((s, o) => s + o.weight, 0);
        let r = Math.random() * totalW;
        for (const opt of bookOptions) {
          r -= opt.weight;
          if (r <= 0) return { kind: 'normal', uci: opt.uci, evalAfter: { cp: 15, mate: null } };
        }
      }
    }
    if (botId === 'elo-1500' && Math.random() < 0.6) {
      const opt = bookOptions[Math.floor(Math.random() * bookOptions.length)];
      return { kind: 'normal', uci: opt.uci, evalAfter: { cp: 10, mate: null } };
    }
    if (botId === 'elo-1000' && Math.random() < 0.3) {
      const opt = bookOptions[Math.floor(Math.random() * bookOptions.length)];
      return { kind: 'normal', uci: opt.uci, evalAfter: { cp: 10, mate: null } };
    }
    if (botId === 'witty-alien') {
      const alienOpt = getWittyAlienBookMove(fen, side);
      if (alienOpt) {
        return { kind: 'normal', uci: alienOpt.uci, evalAfter: { cp: side === 1 ? 15 : 0, mate: null } };
      }
    }
    if (botId === 'the-sinister' || botId === 'mr-brilliant') {
      const sharpOpts = bookOptions.filter((o) => o.style === 'sharp');
      if (sharpOpts.length > 0 && Math.random() < 0.85) {
        const opt = sharpOpts[Math.floor(Math.random() * sharpOpts.length)];
        return { kind: 'normal', uci: opt.uci, evalAfter: { cp: 15, mate: null } };
      }
    }
    if (botId === 'draw-fish') {
      const solidOpts = bookOptions.filter((o) => o.style === 'solid');
      if (solidOpts.length > 0 && Math.random() < 0.85) {
        const opt = solidOpts[Math.floor(Math.random() * solidOpts.length)];
        return { kind: 'normal', uci: opt.uci, evalAfter: { cp: 0, mate: null } };
      }
    }
  }

  switch (botId) {
    case 'elo-100': {
      const legal = engine.generateLegalMoves();
      if (legal.length === 0) return null;
      const root = engine.searchAllRootMoves(1, 70);
      if (root.length === 0) return null;
      // Under Capture-the-King, Elo 100 often completely misses that a King is capturable or hanging!
      if (isCaptureKing && root.length > 1 && Math.random() < 0.78) {
        const nonKingCaps = root.filter((r) => r.score < MATE_SCORE - 200);
        const pool = nonKingCaps.length > 0 ? nonKingCaps : root;
        const pick = pool[Math.floor(Math.random() * pool.length)];
        return { kind: 'normal', uci: pick.uci, evalAfter: scoreToEval(pick.scoreWhite, pick.mate) };
      }
      const roll = Math.random();
      if (roll < 0.68) {
        const pick = root[Math.floor(Math.random() * root.length)];
        return { kind: 'normal', uci: pick.uci, evalAfter: scoreToEval(pick.scoreWhite, pick.mate) };
      }
      const pickIdx =
        roll < 0.88
          ? Math.min(root.length - 1, Math.floor(root.length * (0.45 + Math.random() * 0.55)))
          : Math.floor(Math.random() * Math.min(4, root.length));
      const chosen = root[pickIdx];
      return { kind: 'normal', uci: chosen.uci, evalAfter: scoreToEval(chosen.scoreWhite, chosen.mate) };
    }

    case 'elo-500': {
      const root = engine.searchAllRootMoves(1, 100);
      if (root.length === 0) return null;
      // Elo 500 sometimes overlooks a hanging King capture in Capture-the-King mode
      if (isCaptureKing && root.length > 1 && Math.random() < 0.32) {
        const nonKingCaps = root.filter((r) => r.score < MATE_SCORE - 200);
        if (nonKingCaps.length > 0) {
          const chosen = pickWithNoise(nonKingCaps, 370);
          return { kind: 'normal', uci: chosen.uci, evalAfter: scoreToEval(chosen.scoreWhite, chosen.mate) };
        }
      }
      const chosen = pickWithNoise(root, 370);
      return { kind: 'normal', uci: chosen.uci, evalAfter: scoreToEval(chosen.scoreWhite, chosen.mate) };
    }

    case 'elo-1000': {
      const rawRoot = engine.searchAllRootMoves(2 + extraDepth, 180);
      if (rawRoot.length === 0) return null;
      const root = filterRepetitionMoves8x8(engine, rawRoot, seenPositions, botId);
      const chosen = pickWithNoise(root, 165);
      return { kind: 'normal', uci: chosen.uci, evalAfter: scoreToEval(chosen.scoreWhite, chosen.mate) };
    }

    case 'elo-1500': {
      const rawRoot = engine.searchAllRootMoves(3 + extraDepth, 290);
      if (rawRoot.length === 0) return null;
      const root = filterRepetitionMoves8x8(engine, rawRoot, seenPositions, botId);
      const chosen = pickWithNoise(root, 68);
      return { kind: 'normal', uci: chosen.uci, evalAfter: scoreToEval(chosen.scoreWhite, chosen.mate) };
    }

    case 'elo-2000': {
      const rawRoot = engine.searchAllRootMoves(4 + extraDepth, 460);
      if (rawRoot.length === 0) return null;
      const root = filterRepetitionMoves8x8(engine, rawRoot, seenPositions, botId);
      const chosen = pickWithNoise(root, 22);
      return { kind: 'normal', uci: chosen.uci, evalAfter: scoreToEval(chosen.scoreWhite, chosen.mate) };
    }

    case 'elo-2500': {
      const rawRoot = engine.searchAllRootMoves(5 + extraDepth, 700);
      if (rawRoot.length === 0) return null;
      const root = filterRepetitionMoves8x8(engine, rawRoot, seenPositions, botId);
      const chosen = pickWithNoise(root, 7);
      return { kind: 'normal', uci: chosen.uci, evalAfter: scoreToEval(chosen.scoreWhite, chosen.mate) };
    }

    case 'stockfish': {
      const rawRoot = engine.searchAllRootMoves(6 + extraDepth, 1020);
      if (rawRoot.length === 0) return null;
      const root = filterRepetitionMoves8x8(engine, rawRoot, seenPositions, botId);
      const best = root[0];
      return { kind: 'normal', uci: best.uci, evalAfter: scoreToEval(best.scoreWhite, best.mate) };
    }

    case 'mittens': {
      const rawRoot = engine.searchAllRootMoves(6 + extraDepth, 960);
      if (rawRoot.length === 0) return null;
      const root = filterRepetitionMoves8x8(engine, rawRoot, seenPositions, botId);
      const legal = engine.generateLegalMoves();
      const plyCount = historyFens ? historyFens.length : 0;
      const picked = selectMittensEgoCrushingMove(engine, root, legal, side, plyCount);
      return {
        kind: 'normal',
        uci: picked.chosen.uci,
        evalAfter: picked.evalAfter,
        botTaunt: picked.botTaunt,
      };
    }

    case 'witty-alien':
    case 'mr-brilliant': {
      const rawRoot = engine.searchAllRootMoves(5 + extraDepth, 820);
      if (rawRoot.length === 0) return null;
      const root = filterRepetitionMoves8x8(engine, rawRoot, seenPositions, botId);
      const bestScore = root[0].score;

      const candidates = root.filter((r) => {
        if (bestScore > MATE_SCORE - 200) {
          return r.score >= bestScore;
        }
        return bestScore - r.score <= 48;
      });

      let bestCandidate = candidates[0];
      let bestBrillianceScore = -Infinity;

      for (const cand of candidates) {
        const { isSacrifice, sacValue, tacticBonus } = evaluateSacrificeAndTactics(engine, cand.move, side);
        const evalLoss = Math.max(0, bestScore - cand.score);
        const brillianceRank =
          (isSacrifice ? 600 + Math.min(400, sacValue * 0.5) : 0) +
          tacticBonus * 2.2 -
          evalLoss * 3.5;

        if (brillianceRank > bestBrillianceScore) {
          bestBrillianceScore = brillianceRank;
          bestCandidate = cand;
        }
      }

      return { kind: 'normal', uci: bestCandidate.uci, evalAfter: scoreToEval(bestCandidate.scoreWhite, bestCandidate.mate) };
    }

    case 'the-sinister': {
      const rawRoot = engine.searchAllRootMoves(5 + extraDepth, 820);
      if (rawRoot.length === 0) return null;
      const root = filterRepetitionMoves8x8(engine, rawRoot, seenPositions, botId);
      const bestScore = root[0].score;

      const candidates = root.filter((r) => {
        if (bestScore > MATE_SCORE - 200) {
          return r.score >= bestScore;
        }
        return bestScore - r.score <= 42;
      });

      let bestCandidate = candidates[0];
      let bestSinisterScore = -Infinity;

      for (const cand of candidates) {
        const agg = evaluateAggressionIndex(engine, cand.move, side);
        const evalLoss = Math.max(0, bestScore - cand.score);
        const combined = agg * 2.4 - evalLoss * 4.0;
        if (combined > bestSinisterScore) {
          bestSinisterScore = combined;
          bestCandidate = cand;
        }
      }

      return { kind: 'normal', uci: bestCandidate.uci, evalAfter: scoreToEval(bestCandidate.scoreWhite, bestCandidate.mate) };
    }

    case 'worst-fish': {
      const rawRoot = engine.searchAllRootMoves(3, 380);
      if (rawRoot.length === 0) return null;
      const root = filterRepetitionMoves8x8(engine, rawRoot, seenPositions, botId);

      let chosen = root[root.length - 1];
      let worstGoalScore = -Infinity;

      for (const cand of root) {
        let goalScore = 0;

        if (cand.score < -MATE_SCORE + 200) {
          const pliesToGetMated = MATE_SCORE + cand.score;
          goalScore += 500_000 - pliesToGetMated * 2000;
        } else if (cand.score > MATE_SCORE - 200) {
          goalScore -= 1_000_000;
        } else {
          goalScore += -cand.score * 2.2;
        }

        const fromPiece = Math.abs(engine.board[moveFrom(cand.move)]);
        const capPiece = Math.abs(engine.board[moveTo(cand.move)]);

        if (engine.makeMove(cand.move)) {
          if (engine.isTerminalWin(side)) {
            goalScore -= 2_000_000;
          } else if (isCaptureKing) {
            const myKSq = side === 1 ? engine.wkSq : engine.bkSq;
            if (myKSq >= 0 && engine.isSquareAttacked(myKSq, -side)) {
              goalScore += 800_000; // Walk King straight into capture!
            }
          } else if (!isExtinction) {
            const oppMoves = engine.generateLegalMoves();
            if (oppMoves.length === 0) {
              if (engine.isRoyalInCheck(-side)) {
                goalScore -= 2_000_000;
              } else {
                goalScore -= 600_000;
              }
            } else if (engine.turn !== side) {
              let oppHasMateIn1 = false;
              for (const om of oppMoves) {
                if (engine.makeMove(om)) {
                  if (engine.isRoyalInCheck(side) && engine.generateLegalMoves().length === 0) {
                    oppHasMateIn1 = true;
                  }
                  engine.popRepetition();
                  engine.unmakeMove(om);
                  if (oppHasMateIn1) break;
                }
              }
              if (oppHasMateIn1) {
                goalScore += 900_000;
              }
            }
          }

          const toSq = moveTo(cand.move);
          const movedPiece = Math.abs(engine.board[toSq]);
          if (isRoyalQueen ? movedPiece === 5 : movedPiece === 6) {
            const kr = toSq >> 4;
            const kf = toSq & 7;
            const centerDist = Math.abs(kr - 3.5) + Math.abs(kf - 3.5);
            goalScore += (7 - centerDist) * 28;
          }

          if (movedPiece >= 1 && (isExtinction || isRoyalQueen ? movedPiece <= 6 : movedPiece <= 5) && engine.isSquareAttacked(toSq, -side)) {
            const hangVal = movedPiece === 6 ? (isRoyalQueen ? 160 : 450) : PIECE_VALUES[movedPiece];
            goalScore += hangVal * (isExtinction ? 0.9 : 0.45);
          }

          if (v8 === 'echo' && (moveFlags(cand.move) & FLAG_CAPTURE) !== 0 && fromPiece > capPiece && fromPiece !== 6) {
            goalScore += (PIECE_VALUES[fromPiece] - PIECE_VALUES[capPiece]) * 0.6;
          } else if (moveFlags(cand.move) & FLAG_CAPTURE) {
            goalScore -= 140;
          }

          engine.popRepetition();
          engine.unmakeMove(cand.move);
        }

        if (goalScore > worstGoalScore) {
          worstGoalScore = goalScore;
          chosen = cand;
        }
      }

      return { kind: 'normal', uci: chosen.uci, evalAfter: scoreToEval(chosen.scoreWhite, chosen.mate) };
    }

    case 'draw-fish': {
      const root = engine.searchAllRootMoves(4, 600);
      if (root.length === 0) return null;

      let chosen = root[0];
      let bestCloseness = Infinity;

      for (const cand of root) {
        let distance = Math.abs(cand.scoreWhite);

        if (Math.abs(cand.scoreWhite) > MATE_SCORE - 200) {
          distance += 100_000;
        }

        if (engine.makeMove(cand.move)) {
          if (!isCaptureKing && !isExtinction) {
            const oppMoves = engine.generateLegalMoves();
            if (oppMoves.length === 0 && !engine.isRoyalInCheck(-side)) {
              distance = -10;
            }
          }
          engine.popRepetition();
          engine.unmakeMove(cand.move);
        }

        if (distance < bestCloseness) {
          bestCloseness = distance;
          chosen = cand;
        }
      }

      return { kind: 'normal', uci: chosen.uci, evalAfter: scoreToEval(chosen.scoreWhite, chosen.mate) };
    }

    case 'cheat-gpt': {
      const plyCount = historyFens ? historyFens.length : 0;
      const cheatChance = plyCount < 2 ? 0.25 : 0.46;
      if (!isDouble && Math.random() < cheatChance) {
        const cheat = generateCheatMove(fen, seenPositions, variant, modifiers);
        if (cheat) {
          engine.loadFen(cheat.fenAfter, historyFens, v8, modifiers);
          const evalTop = engine.searchBestMove(3, 140);
          cheat.evalAfter = evalTop
            ? scoreToEval(evalTop.scoreWhite, evalTop.mate)
            : { cp: engine.evaluate() * engine.turn, mate: null };
          return cheat;
        }
      }

      const rawRoot = engine.searchAllRootMoves(2, 140);
      if (rawRoot.length === 0) return null;
      const root = filterRepetitionMoves8x8(engine, rawRoot, seenPositions, botId);
      const chosen = pickWithNoise(root, 225);
      return { kind: 'normal', uci: chosen.uci, evalAfter: scoreToEval(chosen.scoreWhite, chosen.mate) };
    }

    case 'bobby-fischer': {
      // "Best by test" 1.e4 & razor-sharp classical openings
      if (bookOptions.length > 0 && Math.random() < 0.88) {
        const fischerPrefs = new Set(['e2e4', 'c7c5', 'g8f6', 'f1b5', 'f1c4', 'g1f3', 'd2d4', 'b1c3']);
        const preferred = bookOptions.filter((o) => fischerPrefs.has(o.uci));
        const pool = preferred.length > 0 ? preferred : bookOptions;
        const pick = pool[Math.floor(Math.random() * Math.min(2, pool.length))];
        return { kind: 'normal', uci: pick.uci, evalAfter: { cp: side === 1 ? 22 : 12, mate: null } };
      }

      const rawRoot = engine.searchAllRootMoves(5 + extraDepth, 580);
      if (rawRoot.length === 0) return null;
      const root = filterRepetitionMoves8x8(engine, rawRoot, seenPositions, botId);
      const best = root[0];
      if (best.score > MATE_SCORE - 200) {
        return { kind: 'normal', uci: best.uci, evalAfter: scoreToEval(best.scoreWhite, best.mate) };
      }

      let chosen = best;
      let bestStyled = -Infinity;
      for (const cand of root.slice(0, 6)) {
        if (best.score - cand.score > 26) continue;
        let styled = cand.score;
        const flags = moveFlags(cand.move);
        if ((flags & FLAG_CASTLE) !== 0) styled += 16;
        const movedP = Math.abs(engine.board[moveFrom(cand.move)]);
        if (movedP === 3) styled += 8; // Fischer's love of active bishops
        const agg = evaluateAggressionIndex(engine, cand.move, side);
        styled += Math.min(22, agg * 0.14);
        styled += gaussianRandom() * 7;
        if (styled > bestStyled) {
          bestStyled = styled;
          chosen = cand;
        }
      }
      return { kind: 'normal', uci: chosen.uci, evalAfter: scoreToEval(chosen.scoreWhite, chosen.mate) };
    }

    case 'magnus-carlsen': {
      // Universal repertoire — plays almost anything in the opening to get a playable battle
      if (bookOptions.length > 0 && Math.random() < 0.82) {
        const pick = bookOptions[Math.floor(Math.random() * Math.min(4, bookOptions.length))];
        return { kind: 'normal', uci: pick.uci, evalAfter: { cp: side === 1 ? 18 : 10, mate: null } };
      }

      const rawRoot = engine.searchAllRootMoves(6 + extraDepth, 720);
      if (rawRoot.length === 0) return null;
      const root = filterRepetitionMoves8x8(engine, rawRoot, seenPositions, botId);
      const best = root[0];
      if (best.score > MATE_SCORE - 200) {
        return { kind: 'normal', uci: best.uci, evalAfter: scoreToEval(best.scoreWhite, best.mate) };
      }

      let chosen = best;
      let bestStyled = -Infinity;
      for (const cand of root.slice(0, 5)) {
        if (best.score - cand.score > 16) continue;
        let styled = cand.score;
        const flags = moveFlags(cand.move);
        if ((flags & FLAG_CASTLE) !== 0) styled += 12;
        styled += gaussianRandom() * 4;
        if (styled > bestStyled) {
          bestStyled = styled;
          chosen = cand;
        }
      }
      return { kind: 'normal', uci: chosen.uci, evalAfter: scoreToEval(chosen.scoreWhite, chosen.mate) };
    }

    case 'levy-rozman': {
      // GothamChess energetic openings (Vienna, Caro-Kann, London, Scandi)
      if (bookOptions.length > 0 && Math.random() < 0.85) {
        const levyPrefs = new Set(['e2e4', 'b1c3', 'c7c6', 'd7d5', 'c1f4', 'f2f4', 'g1f3', 'd2d4']);
        const preferred = bookOptions.filter((o) => levyPrefs.has(o.uci));
        const pool = preferred.length > 0 ? preferred : bookOptions;
        const pick = pool[Math.floor(Math.random() * Math.min(3, pool.length))];
        return { kind: 'normal', uci: pick.uci, evalAfter: { cp: side === 1 ? 18 : 12, mate: null } };
      }

      const rawRoot = engine.searchAllRootMoves(4 + extraDepth, 420);
      if (rawRoot.length === 0) return null;
      const root = filterRepetitionMoves8x8(engine, rawRoot, seenPositions, botId);
      const best = root[0];
      if (best.score > MATE_SCORE - 200) {
        return { kind: 'normal', uci: best.uci, evalAfter: scoreToEval(best.scoreWhite, best.mate) };
      }

      let chosen = best;
      let bestStyled = -Infinity;
      for (const cand of root.slice(0, 8)) {
        const movingPiece = Math.abs(engine.board[moveFrom(cand.move)]);
        const toSq = moveTo(cand.move);
        const capPiece = Math.abs(engine.board[toSq]);
        // Signature "THE ROOK!!" sacrifice bonus when sound or near-sound
        let isRookSac = false;
        let givesCheck = false;
        if (engine.makeMove(cand.move)) {
          givesCheck = engine.isRoyalInCheck(-side);
          if (
            movingPiece === 4 &&
            capPiece < 4 &&
            engine.isSquareAttacked(toSq, -side)
          ) {
            isRookSac = true;
          }
          engine.popRepetition();
          engine.unmakeMove(cand.move);
        }

        const maxGap = isRookSac ? 75 : 44;
        if (best.score - cand.score > maxGap) continue;
        let styled = cand.score;
        if (isRookSac) styled += 95;
        if (givesCheck) styled += 18;
        styled += gaussianRandom() * 14;
        if (styled > bestStyled) {
          bestStyled = styled;
          chosen = cand;
        }
      }
      return { kind: 'normal', uci: chosen.uci, evalAfter: scoreToEval(chosen.scoreWhite, chosen.mate) };
    }

    case 'hikaru-nakamura': {
      let chosenUci: string | null = null;
      let chosenMove = 0;
      let evalAfter: EvalScore = { cp: side === 1 ? 16 : 12, mate: null };
      let triggerHighPremove = false;

      if (bookOptions.length > 0 && Math.random() < 0.78) {
        const pick = bookOptions[Math.floor(Math.random() * Math.min(4, bookOptions.length))];
        const legals = engine.generateLegalMoves();
        const found = legals.find((m) => moveToUci(m) === pick.uci);
        if (found !== undefined) {
          chosenUci = pick.uci;
          chosenMove = found;
          triggerHighPremove = true;
        }
      }

      if (!chosenUci) {
        const rawRoot = engine.searchAllRootMoves(5 + extraDepth, 520);
        if (rawRoot.length === 0) return null;
        const root = filterRepetitionMoves8x8(engine, rawRoot, seenPositions, botId);
        const best = root[0];
        let chosen = best;
        if (best.score <= MATE_SCORE - 200) {
          const pool = root.filter((c) => best.score - c.score <= 22).slice(0, 3);
          chosen = pool[Math.floor(Math.random() * Math.max(1, pool.length))] ?? best;
        }
        chosenUci = chosen.uci;
        chosenMove = chosen.move;
        evalAfter = scoreToEval(chosen.scoreWhite, chosen.mate);
        triggerHighPremove = (moveFlags(chosen.move) & FLAG_CAPTURE) !== 0;
      }

      // Hikaru predictive premove: predict opponent's likely reply and pre-queue a 0.1s response!
      let predictedPremove: BotPredictedPremove | undefined;
      if (!isDouble && !modifiers.includes('coin-flip-turn') && chosenMove) {
        const premoveChance = triggerHighPremove ? 0.68 : 0.48;
        if (Math.random() < premoveChance && engine.makeMove(chosenMove)) {
          if (engine.turn !== side) {
            const oppTop = engine.searchBestMove(2, 70);
            if (oppTop && engine.makeMove(oppTop.bestMove)) {
              if (engine.turn === side) {
                const myTop = engine.searchBestMove(2, 85);
                if (myTop) {
                  const pFrom = sqToAlg(moveFrom(myTop.bestMove));
                  const pTo = sqToAlg(moveTo(myTop.bestMove));
                  const pPromo = movePromo(myTop.bestMove);
                  const promoSyms: Array<AnyPieceSymbol | undefined> = [
                    undefined,
                    undefined,
                    'n',
                    'b',
                    'r',
                    'q',
                  ];
                  predictedPremove = {
                    predictedOpponentUci: oppTop.uci,
                    uci: myTop.uci,
                    from: pFrom,
                    to: pTo,
                    promotion: pPromo ? promoSyms[pPromo] : undefined,
                  };
                }
              }
              engine.popRepetition();
              engine.unmakeMove(oppTop.bestMove);
            }
          }
          engine.popRepetition();
          engine.unmakeMove(chosenMove);
        }
      }

      return {
        kind: 'normal',
        uci: chosenUci,
        evalAfter,
        predictedPremove,
      };
    }

    default: {
      const rawRoot = engine.searchAllRootMoves(5 + extraDepth, 520);
      if (rawRoot.length === 0) return null;
      const root = filterRepetitionMoves8x8(engine, rawRoot, seenPositions, botId);
      const chosen = root[0];
      return { kind: 'normal', uci: chosen.uci, evalAfter: scoreToEval(chosen.scoreWhite, chosen.mate) };
    }
  }
}
