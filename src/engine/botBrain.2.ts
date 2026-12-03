import type {
  AnyPieceSymbol,
  BotId,
  BotMoveResponse,
  BotPredictedPremove,
  GameModifierId,
} from '../types/chess.ts';
import { generateCheatMove } from './cheatGpt.ts';
import {
  TinyhouseEngine,
  TH_MATE_SCORE,
  TH_BOARD_VALUE,
  TH_PIECE_NAME,
  thMoveFrom,
  thMoveTo,
  thMovePromo,
  thMoveIsDrop,
  thMoveIsCapture,
  thSqToAlg,
  type ThRootMoveEval,
} from './tinyhouseEngine.ts';
import {
  REPETITION_AVOIDING_BOTS,
  buildSeenPositions,
  gaussianRandom,
  pickWithNoise,
  scoreToEval,
  type SacrificeReport,
} from './botBrain.1.ts';

// ============================================================================
// TINY HOUSE 4x4 HELPERS & 12-BOT PERSONALITY ENGINE
// ============================================================================

export function filterRepetitionMovesTinyhouse(
  th: TinyhouseEngine,
  root: ThRootMoveEval[],
  seenPositions: Map<string, number>,
  botId: BotId,
): ThRootMoveEval[] {
  if (!REPETITION_AVOIDING_BOTS.has(botId) || root.length <= 1) {
    return root;
  }

  const annotated = root.map((r) => {
    let seenAfter = 0;
    if (th.makeMove(r.move)) {
      seenAfter = seenPositions.get(th.simplifyFenKey()) ?? 0;
      th.popRepetition();
      th.unmakeMove(r.move);
    }
    return { item: r, seenAfter };
  });

  const noThreefold = annotated.filter((a) => a.seenAfter < 2);
  const pool = noThreefold.length > 0 ? noThreefold : annotated;

  const zeroRepeat = pool.filter((a) => a.seenAfter === 0);
  if (zeroRepeat.length > 0) {
    if (botId === 'worst-fish') return zeroRepeat.map((a) => a.item);
    const safeZero = zeroRepeat.filter((a) => a.item.score > -TH_MATE_SCORE + 200);
    if (safeZero.length > 0) return safeZero.map((a) => a.item);
    return zeroRepeat.map((a) => a.item);
  }

  return pool.map((a) => a.item);
}

export function avoidImmediateStalemateTinyhouse(
  th: TinyhouseEngine,
  root: ThRootMoveEval[],
  botId: BotId,
): ThRootMoveEval[] {
  if (root.length <= 1 || botId === 'draw-fish') return root;
  const moverSide = th.turn;
  const bestScore = root[0].score;
  // Losing bots may accept a stalemate draw swindle; equal/winning bots (and worst-fish) evade stalemate.
  if (botId !== 'worst-fish' && bestScore < -150) return root;

  const nonStalemate: ThRootMoveEval[] = [];
  for (const item of root) {
    let deliversStalemate = false;
    if (th.makeMove(item.move)) {
      if (!th.isTerminalWin(moverSide) && th.turn !== moverSide) {
        const oppLegal = th.generateLegalMoves();
        if (oppLegal.length === 0 && (th.isNoCheckMode() || !th.isInCheck(-moverSide))) {
          deliversStalemate = true;
        }
      }
      th.popRepetition();
      th.unmakeMove(item.move);
    }
    if (!deliversStalemate) nonStalemate.push(item);
  }
  return nonStalemate.length > 0 ? nonStalemate : root;
}

export function findLowestAttackerTinyhouse(
  th: TinyhouseEngine,
  targetSq: number,
  bySide: number,
): { pieceType: number; sq: number } | null {
  const b = th.board;
  const r = targetSq >> 2;
  const f = targetSq & 3;
  let best: { pieceType: number; sq: number } | null = null;
  const consider = (pieceType: number, sq: number) => {
    const val = pieceType === 5 ? 20000 : TH_BOARD_VALUE[pieceType];
    const bestVal = best ? (best.pieceType === 5 ? 20000 : TH_BOARD_VALUE[best.pieceType]) : Infinity;
    if (val < bestVal) best = { pieceType, sq };
  };

  // Pawn
  const pawn = bySide === 1 ? 1 : -1;
  const pr = bySide === 1 ? r + 1 : r - 1;
  if (pr >= 0 && pr < 4) {
    if (f > 0 && b[(pr << 2) | (f - 1)] === pawn) consider(1, (pr << 2) | (f - 1));
    if (f < 3 && b[(pr << 2) | (f + 1)] === pawn) consider(1, (pr << 2) | (f + 1));
  }

  // Fers & King (diagonal 1)
  const fers = bySide === 1 ? 2 : -2;
  const king = bySide === 1 ? 5 : -5;
  for (const [dr, df] of [[-1, -1], [-1, 1], [1, -1], [1, 1]]) {
    const nr = r + dr, nf = f + df;
    if (nr >= 0 && nr < 4 && nf >= 0 && nf < 4) {
      const sq = (nr << 2) | nf;
      if (b[sq] === fers) consider(2, sq);
      else if (b[sq] === king) consider(5, sq);
    }
  }

  // Wazir & King (orthogonal 1)
  const wazir = bySide === 1 ? 3 : -3;
  for (const [dr, df] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
    const nr = r + dr, nf = f + df;
    if (nr >= 0 && nr < 4 && nf >= 0 && nf < 4) {
      const sq = (nr << 2) | nf;
      if (b[sq] === wazir) consider(3, sq);
      else if (b[sq] === king) consider(5, sq);
    }
  }

  // Xiangqi Horse (orthogonal leg clear)
  const horse = bySide === 1 ? 4 : -4;
  for (let hSq = 0; hSq < 16; hSq++) {
    if (b[hSq] !== horse) continue;
    const hr = hSq >> 2, hf = hSq & 3;
    const dr = r - hr, df = f - hf;
    if ((Math.abs(dr) === 2 && Math.abs(df) === 1) || (Math.abs(dr) === 1 && Math.abs(df) === 2)) {
      const legR = hr + (Math.abs(dr) === 2 ? Math.sign(dr) : 0);
      const legF = hf + (Math.abs(df) === 2 ? Math.sign(df) : 0);
      if (b[(legR << 2) | legF] === 0) consider(4, hSq);
    }
  }

  return best;
}

export function getDirectAttackedEnemiesTinyhouse(
  th: TinyhouseEngine,
  fromSq: number,
  moverSide: number,
): Array<{ pieceType: number; sq: number }> {
  const b = th.board;
  const pType = Math.abs(b[fromSq]);
  const r = fromSq >> 2;
  const f = fromSq & 3;
  const out: Array<{ pieceType: number; sq: number }> = [];
  const checkSq = (nr: number, nf: number) => {
    if (nr < 0 || nr >= 4 || nf < 0 || nf >= 4) return;
    const sq = (nr << 2) | nf;
    if (b[sq] !== 0 && b[sq] * moverSide < 0) {
      out.push({ pieceType: Math.abs(b[sq]), sq });
    }
  };

  if (pType === 1) {
    const nr = moverSide === 1 ? r - 1 : r + 1;
    checkSq(nr, f - 1);
    checkSq(nr, f + 1);
  } else if (pType === 2) {
    for (const [dr, df] of [[-1, -1], [-1, 1], [1, -1], [1, 1]]) checkSq(r + dr, f + df);
  } else if (pType === 3) {
    for (const [dr, df] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) checkSq(r + dr, f + df);
  } else if (pType === 4) {
    const legSteps: Array<[number, number, number, number]> = [
      [-1, 0, -2, -1], [-1, 0, -2, 1],
      [1, 0, 2, -1], [1, 0, 2, 1],
      [0, -1, -1, -2], [0, -1, 1, -2],
      [0, 1, -1, 2], [0, 1, 1, 2],
    ];
    for (const [lr, lf, dr, df] of legSteps) {
      const legR = r + lr, legF = f + lf;
      if (legR >= 0 && legR < 4 && legF >= 0 && legF < 4 && b[(legR << 2) | legF] === 0) {
        checkSq(r + dr, f + df);
      }
    }
  } else if (pType === 5) {
    for (let dr = -1; dr <= 1; dr++) {
      for (let df = -1; df <= 1; df++) {
        if (dr !== 0 || df !== 0) checkSq(r + dr, f + df);
      }
    }
  }
  return out;
}

export function evaluateTinyhouseSacrifice(th: TinyhouseEngine, move: number, side: number): SacrificeReport {
  const to = thMoveTo(move);
  const isDrop = thMoveIsDrop(move);
  const capturedType = isDrop ? 0 : Math.abs(th.board[to]);

  let isSacrifice = false;
  let sacValue = 0;
  let tacticBonus = 0;
  let sacPieceName: string | null = null;
  let sacSquare: string | null = null;
  let attackerPieceName: string | null = null;
  let attackerSquare: string | null = null;
  let isMovedPieceSac = false;

  if (!th.makeMove(move)) {
    return {
      isSacrifice: false,
      sacValue: 0,
      tacticBonus: 0,
      sacPieceName: null,
      sacSquare: null,
      attackerPieceName: null,
      attackerSquare: null,
      isMovedPieceSac: false,
    };
  }

  const placedType = Math.abs(th.board[to]);
  const givesCheck = th.isInCheck(-side);
  const oppMoves = th.turn !== side ? th.generateLegalMoves() : [];

  // Only count a sacrifice if the opponent actually has a LEGAL capture of `to`
  let legalAtt: { sq: number; pieceType: number; val: number } | null = null;
  for (let i = 0; i < oppMoves.length; i++) {
    const om = oppMoves[i];
    if (thMoveIsDrop(om) || !thMoveIsCapture(om) || thMoveTo(om) !== to) continue;
    const oFrom = thMoveFrom(om);
    const attType = Math.abs(th.board[oFrom]);
    const attVal = attType === 5 ? 20000 : (TH_BOARD_VALUE[attType] ?? 999);
    if (!legalAtt || attVal < legalAtt.val) {
      legalAtt = { sq: oFrom, pieceType: attType, val: attVal };
    }
  }

  const defended = th.isSquareAttacked(to, side);
  const movedVal = TH_BOARD_VALUE[placedType] ?? 0;
  const capVal = TH_BOARD_VALUE[capturedType] ?? 0;

  if (placedType >= 2 && placedType <= 4 && legalAtt) {
    const loss = defended ? Math.max(0, movedVal - legalAtt.val) : movedVal;
    const netRisk = loss - capVal;
    if (netRisk >= 110) {
      isSacrifice = true;
      sacValue = netRisk;
      sacPieceName = TH_PIECE_NAME[placedType];
      sacSquare = thSqToAlg(to);
      attackerPieceName = TH_PIECE_NAME[legalAtt.pieceType];
      attackerSquare = thSqToAlg(legalAtt.sq);
      isMovedPieceSac = true;
    }
  }

  if (givesCheck) tacticBonus += 60;
  if (isDrop) tacticBonus += 25;
  if (th.turn !== side) {
    if (oppMoves.length === 0 && !givesCheck && !th.isNoCheckMode()) {
      tacticBonus -= 500;
    } else if (oppMoves.length <= 2 && (oppMoves.length > 0 || givesCheck)) {
      tacticBonus += 75; // Checkmate squeeze!
    }
  }

  th.popRepetition();
  th.unmakeMove(move);

  return {
    isSacrifice,
    sacValue,
    tacticBonus,
    sacPieceName,
    sacSquare,
    attackerPieceName,
    attackerSquare,
    isMovedPieceSac,
  };
}

export function evaluateTinyhouseAggression(th: TinyhouseEngine, move: number, side: number): number {
  const to = thMoveTo(move);
  const isDrop = thMoveIsDrop(move);
  const isCap = thMoveIsCapture(move);
  let score = 0;

  if (!th.makeMove(move)) return -999;

  if (th.isInCheck(-side)) score += 140;
  if (isDrop) score += 45;
  if (isCap) score += 40;
  if (thMovePromo(move)) score += 85;

  const ekSq = side === 1 ? th.bkSq : th.wkSq;
  const ekR = ekSq >> 2;
  const ekF = ekSq & 3;
  const dist = Math.max(Math.abs((to >> 2) - ekR), Math.abs((to & 3) - ekF));
  score += (3 - dist) * 30;

  // Squeeze opponent's mobility without accidentally stalemating (stalemate is a draw)
  const oppLegalCount = th.generateLegalMoves().length;
  if (oppLegalCount === 0 && !th.isInCheck(-side) && !th.isNoCheckMode()) {
    score -= 600;
  } else {
    score += Math.max(0, 12 - oppLegalCount) * 16;
  }

  th.popRepetition();
  th.unmakeMove(move);
  return score;
}

export function chooseTinyhouseBotMove(
  th: TinyhouseEngine,
  fen: string,
  botId: BotId,
  historyFens?: string[],
  modifiers: GameModifierId[] = [],
  subMovesLeft?: number,
): BotMoveResponse | null {
  th.loadFen(fen, historyFens, modifiers, subMovesLeft);
  const side = th.turn;
  const seenPositions = buildSeenPositions(fen, 'tinyhouse', historyFens);
  const isCaptureKing = modifiers.includes('capture-king');
  const isExtinction = modifiers.includes('extinction');
  const isDouble = modifiers.includes('double-move');
  const extraDepth = isDouble && !modifiers.includes('control-opponent') ? 1 : 0;

  switch (botId) {
    case 'elo-100': {
      const raw = th.searchAllRootMoves(1, 50);
      if (raw.length === 0) return null;
      const root = avoidImmediateStalemateTinyhouse(th, raw, botId);
      // Very low Elo often misses immediate King captures in Capture-the-King mode!
      if (isCaptureKing && root.length > 1 && Math.random() < 0.75) {
        const nonKingCaps = root.filter((r) => r.score < TH_MATE_SCORE - 200);
        const pool = nonKingCaps.length > 0 ? nonKingCaps : root;
        const pick = pool[Math.floor(Math.random() * pool.length)];
        return { kind: 'normal', uci: pick.uci, evalAfter: scoreToEval(pick.scoreWhite, pick.mate) };
      }
      const roll = Math.random();
      if (roll < 0.72) {
        const pick = root[Math.floor(Math.random() * root.length)];
        return { kind: 'normal', uci: pick.uci, evalAfter: scoreToEval(pick.scoreWhite, pick.mate) };
      }
      const idx = Math.min(root.length - 1, Math.floor(root.length * (0.4 + Math.random() * 0.6)));
      const pick = root[idx];
      return { kind: 'normal', uci: pick.uci, evalAfter: scoreToEval(pick.scoreWhite, pick.mate) };
    }

    case 'elo-500': {
      const raw = th.searchAllRootMoves(1, 70);
      if (raw.length === 0) return null;
      const root = avoidImmediateStalemateTinyhouse(th, raw, botId);
      if (isCaptureKing && root.length > 1 && Math.random() < 0.3) {
        const nonKingCaps = root.filter((r) => r.score < TH_MATE_SCORE - 200);
        if (nonKingCaps.length > 0) {
          const chosen = pickWithNoise(nonKingCaps, 340, TH_MATE_SCORE);
          return { kind: 'normal', uci: chosen.uci, evalAfter: scoreToEval(chosen.scoreWhite, chosen.mate) };
        }
      }
      const chosen = pickWithNoise(root, 320, TH_MATE_SCORE);
      return { kind: 'normal', uci: chosen.uci, evalAfter: scoreToEval(chosen.scoreWhite, chosen.mate) };
    }

    case 'elo-1000': {
      const raw = th.searchAllRootMoves(2 + extraDepth, 130);
      if (raw.length === 0) return null;
      const root = avoidImmediateStalemateTinyhouse(
        th,
        filterRepetitionMovesTinyhouse(th, raw, seenPositions, botId),
        botId,
      );
      const chosen = pickWithNoise(root, 150, TH_MATE_SCORE);
      return { kind: 'normal', uci: chosen.uci, evalAfter: scoreToEval(chosen.scoreWhite, chosen.mate) };
    }

    case 'elo-1500': {
      const raw = th.searchAllRootMoves(3 + extraDepth, 210);
      if (raw.length === 0) return null;
      const root = avoidImmediateStalemateTinyhouse(
        th,
        filterRepetitionMovesTinyhouse(th, raw, seenPositions, botId),
        botId,
      );
      const chosen = pickWithNoise(root, 65, TH_MATE_SCORE);
      return { kind: 'normal', uci: chosen.uci, evalAfter: scoreToEval(chosen.scoreWhite, chosen.mate) };
    }

    case 'elo-2000': {
      const raw = th.searchAllRootMoves(4 + extraDepth, 320);
      if (raw.length === 0) return null;
      const root = avoidImmediateStalemateTinyhouse(
        th,
        filterRepetitionMovesTinyhouse(th, raw, seenPositions, botId),
        botId,
      );
      const chosen = pickWithNoise(root, 22, TH_MATE_SCORE);
      return { kind: 'normal', uci: chosen.uci, evalAfter: scoreToEval(chosen.scoreWhite, chosen.mate) };
    }

    case 'elo-2500': {
      const raw = th.searchAllRootMoves(5 + extraDepth, 500);
      if (raw.length === 0) return null;
      const root = avoidImmediateStalemateTinyhouse(
        th,
        filterRepetitionMovesTinyhouse(th, raw, seenPositions, botId),
        botId,
      );
      const chosen = pickWithNoise(root, 8, TH_MATE_SCORE);
      return { kind: 'normal', uci: chosen.uci, evalAfter: scoreToEval(chosen.scoreWhite, chosen.mate) };
    }

    case 'stockfish': {
      const raw = th.searchAllRootMoves(6 + extraDepth, 760);
      if (raw.length === 0) return null;
      const root = avoidImmediateStalemateTinyhouse(
        th,
        filterRepetitionMovesTinyhouse(th, raw, seenPositions, botId),
        botId,
      );
      const best = root[0];
      return { kind: 'normal', uci: best.uci, evalAfter: scoreToEval(best.scoreWhite, best.mate) };
    }

    case 'mittens': {
      const raw = th.searchAllRootMoves(6 + extraDepth, 680);
      if (raw.length === 0) return null;
      const root = avoidImmediateStalemateTinyhouse(
        th,
        filterRepetitionMovesTinyhouse(th, raw, seenPositions, botId),
        botId,
      );
      const bestScore = root[0].score;
      const maxLoss = bestScore >= 300 ? 40 : 14;
      const pool = root.filter((r) =>
        bestScore > TH_MATE_SCORE - 200 ? r.score >= bestScore : bestScore - r.score <= maxLoss,
      );
      let chosen = pool[0] ?? root[0];
      let bestChoke = -Infinity;
      for (const cand of pool.slice(0, 6)) {
        let choke = -Math.max(0, bestScore - cand.score) * 3.5;
        if (th.makeMove(cand.move)) {
          const oppLen = th.generateLegalMoves().length;
          if (oppLen === 0 && !th.isInCheck(-side) && bestScore > 40) {
            choke -= 1_000_000;
          } else {
            choke += Math.max(0, 22 - oppLen) * 14;
          }
          th.unmakeMove(cand.move);
        }
        if (choke > bestChoke) {
          bestChoke = choke;
          chosen = cand;
        }
      }
      return {
        kind: 'normal',
        uci: chosen.uci,
        evalAfter: scoreToEval(chosen.scoreWhite, chosen.mate),
        botTaunt: 'Meow. Nowhere to run on this tiny board. Hehehe.',
      };
    }

    case 'witty-alien':
    case 'mr-brilliant': {
      const raw = th.searchAllRootMoves(5 + extraDepth, 560);
      if (raw.length === 0) return null;
      const root = avoidImmediateStalemateTinyhouse(
        th,
        filterRepetitionMovesTinyhouse(th, raw, seenPositions, botId),
        botId,
      );
      const bestScore = root[0].score;
      const candidates = root.filter((r) =>
        bestScore > TH_MATE_SCORE - 200 ? r.score >= bestScore : bestScore - r.score <= 55,
      );
      let bestCand = candidates[0];
      let bestRank = -Infinity;
      for (const cand of candidates) {
        const sac = evaluateTinyhouseSacrifice(th, cand.move, side);
        const evalLoss = Math.max(0, bestScore - cand.score);
        const rank = (sac.isSacrifice ? 550 + sac.sacValue : 0) + sac.tacticBonus * 2 - evalLoss * 3.2;
        if (rank > bestRank) {
          bestRank = rank;
          bestCand = cand;
        }
      }
      return { kind: 'normal', uci: bestCand.uci, evalAfter: scoreToEval(bestCand.scoreWhite, bestCand.mate) };
    }

    case 'the-sinister': {
      const raw = th.searchAllRootMoves(5 + extraDepth, 560);
      if (raw.length === 0) return null;
      const root = avoidImmediateStalemateTinyhouse(
        th,
        filterRepetitionMovesTinyhouse(th, raw, seenPositions, botId),
        botId,
      );
      const bestScore = root[0].score;
      const candidates = root.filter((r) =>
        bestScore > TH_MATE_SCORE - 200 ? r.score >= bestScore : bestScore - r.score <= 48,
      );
      let bestCand = candidates[0];
      let bestAgg = -Infinity;
      for (const cand of candidates) {
        const agg = evaluateTinyhouseAggression(th, cand.move, side);
        const evalLoss = Math.max(0, bestScore - cand.score);
        const combined = agg * 2.2 - evalLoss * 3.8;
        if (combined > bestAgg) {
          bestAgg = combined;
          bestCand = cand;
        }
      }
      return { kind: 'normal', uci: bestCand.uci, evalAfter: scoreToEval(bestCand.scoreWhite, bestCand.mate) };
    }

    case 'worst-fish': {
      const raw = th.searchAllRootMoves(3, 280);
      if (raw.length === 0) return null;
      const root = filterRepetitionMovesTinyhouse(th, raw, seenPositions, botId);

      let chosen = root[root.length - 1];
      let worstGoal = -Infinity;
      for (const cand of root) {
        let goal = 0;
        if (cand.score < -TH_MATE_SCORE + 200) {
          const plies = TH_MATE_SCORE + cand.score;
          goal += 500_000 - plies * 2000;
        } else if (cand.score > TH_MATE_SCORE - 200) {
          goal -= 1_000_000;
        } else {
          goal += -cand.score * 2.3;
        }

        if (th.makeMove(cand.move)) {
          if (th.isTerminalWin(side)) {
            goal -= 2_000_000;
          } else {
            const oppMoves = th.generateLegalMoves();
            if (oppMoves.length === 0 && !isCaptureKing && !isExtinction) {
              goal -= th.isInCheck(-side) ? 2_000_000 : 600_000;
            } else if (isCaptureKing) {
              const myKingSq = side === 1 ? th.wkSq : th.bkSq;
              if (myKingSq >= 0 && th.isSquareAttacked(myKingSq, -side)) {
                goal += 700_000; // Offer King to be captured!
              }
            }
          }
          const toSq = thMoveTo(cand.move);
          const placed = Math.abs(th.board[toSq]);
          if (placed >= 1 && (isExtinction ? placed <= 5 : placed <= 4) && th.isSquareAttacked(toSq, -side)) {
            goal += (TH_BOARD_VALUE[placed] || 300) * 0.8;
          }
          if (thMoveIsCapture(cand.move)) goal -= 140;
          th.popRepetition();
          th.unmakeMove(cand.move);
        }

        if (goal > worstGoal) {
          worstGoal = goal;
          chosen = cand;
        }
      }
      return { kind: 'normal', uci: chosen.uci, evalAfter: scoreToEval(chosen.scoreWhite, chosen.mate) };
    }

    case 'draw-fish': {
      const root = th.searchAllRootMoves(4, 380);
      if (root.length === 0) return null;
      let chosen = root[0];
      let bestDist = Infinity;
      for (const cand of root) {
        let dist = Math.abs(cand.scoreWhite);
        if (Math.abs(cand.scoreWhite) > TH_MATE_SCORE - 200) dist += 100_000;
        if (dist < bestDist) {
          bestDist = dist;
          chosen = cand;
        }
      }
      return { kind: 'normal', uci: chosen.uci, evalAfter: scoreToEval(chosen.scoreWhite, chosen.mate) };
    }

    case 'cheat-gpt': {
      const plyCount = historyFens ? historyFens.length : 0;
      const cheatChance = plyCount < 2 ? 0.25 : 0.44;
      if (!isDouble && Math.random() < cheatChance) {
        const cheat = generateCheatMove(fen, seenPositions, 'tinyhouse', modifiers);
        if (cheat) {
          th.loadFen(cheat.fenAfter, historyFens, modifiers);
          const evalTop = th.searchBestMove(3, 100);
          cheat.evalAfter = evalTop
            ? scoreToEval(evalTop.scoreWhite, evalTop.mate)
            : { cp: th.evaluate() * th.turn, mate: null };
          return cheat;
        }
      }
      const raw = th.searchAllRootMoves(2, 110);
      if (raw.length === 0) return null;
      const root = avoidImmediateStalemateTinyhouse(
        th,
        filterRepetitionMovesTinyhouse(th, raw, seenPositions, botId),
        botId,
      );
      const chosen = pickWithNoise(root, 200, TH_MATE_SCORE);
      return { kind: 'normal', uci: chosen.uci, evalAfter: scoreToEval(chosen.scoreWhite, chosen.mate) };
    }

    case 'bobby-fischer':
    case 'magnus-carlsen':
    case 'levy-rozman':
    case 'hikaru-nakamura': {
      const depth = botId === 'levy-rozman' ? 4 : 5;
      const budget = botId === 'magnus-carlsen' ? 420 : botId === 'levy-rozman' ? 240 : 340;
      const raw = th.searchAllRootMoves(depth, budget);
      if (raw.length === 0) return null;
      const root = avoidImmediateStalemateTinyhouse(
        th,
        filterRepetitionMovesTinyhouse(th, raw, seenPositions, botId),
        botId,
      );
      const noise =
        botId === 'magnus-carlsen' ? 10 : botId === 'levy-rozman' ? 32 : 18;
      const chosen = pickWithNoise(root, noise, TH_MATE_SCORE);

      let predictedPremove: BotPredictedPremove | undefined;
      if (botId === 'hikaru-nakamura' && !isDouble && !modifiers.includes('coin-flip-turn')) {
        const premoveChance = thMoveIsCapture(chosen.move) ? 0.68 : 0.48;
        if (Math.random() < premoveChance && th.makeMove(chosen.move)) {
          if (th.turn !== side) {
            const oppTop = th.searchBestMove(2, 55);
            if (oppTop && th.makeMove(oppTop.bestMove)) {
              if (th.turn === side) {
                const myTop = th.searchBestMove(2, 65);
                if (myTop) {
                  const isDrop = thMoveIsDrop(myTop.bestMove);
                  const fromRaw = thMoveFrom(myTop.bestMove);
                  const toAlg = thSqToAlg(thMoveTo(myTop.bestMove));
                  const promo = thMovePromo(myTop.bestMove);
                  const thSyms: AnyPieceSymbol[] = ['p', 'p', 'f', 'w', 'u', 'k'];
                  const dropSym = isDrop ? thSyms[fromRaw - 15] : undefined;
                  predictedPremove = {
                    predictedOpponentUci: oppTop.uci,
                    uci: myTop.uci,
                    from: isDrop && dropSym ? `drop:${dropSym}` : thSqToAlg(fromRaw),
                    to: toAlg,
                    promotion: promo ? thSyms[promo] : undefined,
                    dropPiece: dropSym,
                  };
                }
              }
              th.popRepetition();
              th.unmakeMove(oppTop.bestMove);
            }
          }
          th.popRepetition();
          th.unmakeMove(chosen.move);
        }
      }

      return {
        kind: 'normal',
        uci: chosen.uci,
        evalAfter: scoreToEval(chosen.scoreWhite, chosen.mate),
        predictedPremove,
      };
    }

    default: {
      const root = th.searchAllRootMoves(5, 360);
      if (root.length === 0) return null;
      const chosen = root[0];
      return { kind: 'normal', uci: chosen.uci, evalAfter: scoreToEval(chosen.scoreWhite, chosen.mate) };
    }
  }
}
