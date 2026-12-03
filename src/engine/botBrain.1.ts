import type {
  BotId,
  ChessVariant,
  EvalScore,
} from '../types/chess.ts';
import {
  FastChessEngine,
  FLAG_CAPTURE,
  FLAG_CASTLE,
  FLAG_EP,
  FLAG_QCASTLE,
  MATE_SCORE,
  moveFlags,
  moveFrom,
  movePromo,
  moveTo,
  sqToAlg,
  type RootMoveEval,
} from './fastEngine.ts';
import { simplifyFen } from './openings.ts';

export const PIECE_VALUES = [0, 100, 320, 330, 500, 900, 20000];
export const PIECE_NAMES_8X8 = ['', 'Pawn', 'Knight', 'Bishop', 'Rook', 'Queen', 'King'];

export const REPETITION_AVOIDING_BOTS = new Set<BotId>([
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

export function gaussianRandom(): number {
  let u = 0, v = 0;
  while (u === 0) u = Math.random();
  while (v === 0) v = Math.random();
  return Math.sqrt(-2.0 * Math.log(u)) * Math.cos(2.0 * Math.PI * v);
}

export function winProbability(cp: number): number {
  const clamped = Math.max(-2000, Math.min(2000, cp));
  return 1 / (1 + Math.exp(-0.00368208 * clamped));
}

export function scoreToEval(scoreWhite: number, mate: number | null): EvalScore {
  return {
    cp: Math.max(-30000, Math.min(30000, scoreWhite)),
    mate,
  };
}

export function sideLabel(side: number): string {
  return side === 1 ? 'White' : 'Black';
}

export function simplifyVariantKey(fen: string, variant: ChessVariant): string {
  if (variant === 'tinyhouse') {
    const parts = fen.trim().split(/\s+/);
    return `${parts[0]} ${parts[1] ?? 'w'}`;
  }
  return simplifyFen(fen);
}

export function buildSeenPositions(fen: string, variant: ChessVariant, historyFens?: string[]): Map<string, number> {
  const counts = new Map<string, number>();
  if (historyFens) {
    for (const hf of historyFens) {
      const k = simplifyVariantKey(hf, variant);
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
  }
  const curKey = simplifyVariantKey(fen, variant);
  if (
    !historyFens ||
    historyFens.length === 0 ||
    simplifyVariantKey(historyFens[historyFens.length - 1], variant) !== curKey
  ) {
    counts.set(curKey, (counts.get(curKey) ?? 0) + 1);
  }
  return counts;
}

/**
 * Maps raw search scores onto a noise-compatible centipawn scale so each ply of
 * forced mate distance is worth 500 cp (1000 cp per full move) instead of just 1-2 raw points.
 * Prevents Elo bots from randomly shuffling slower M4 waiting moves over M1/M2/M3 forced mates.
 */
function scaleScoreForNoise(score: number, mateScore: number): number {
  if (score > mateScore - 200) {
    const plies = Math.max(1, mateScore - score);
    return 25000 - plies * 500;
  }
  if (score < -mateScore + 200) {
    const plies = Math.max(1, mateScore + score);
    return -25000 + plies * 500;
  }
  return score;
}

export function pickWithNoise<T extends { score: number }>(
  root: T[],
  sigmaCp: number,
  mateScore: number = MATE_SCORE,
): T {
  // Strong bots (1500+ Elo, sigma <= 70) ALWAYS convert the strictly fastest forced checkmate
  // instead of shuffling slower waiting moves!
  if (root.length > 0 && root[0].score > mateScore - 200 && sigmaCp <= 70) {
    const fastestScore = root[0].score;
    const fastest = root.filter((r) => r.score >= fastestScore);
    if (fastest.length === 1 || sigmaCp <= 12) {
      return fastest[0];
    }
    // Among tied fastest mates, prefer the top forcing move(s)
    const pool = fastest.slice(0, Math.min(3, fastest.length));
    return pool[Math.floor(Math.random() * pool.length)];
  }

  let best = root[0];
  let bestNoisy = -Infinity;
  for (const r of root) {
    const base = scaleScoreForNoise(r.score, mateScore);
    const noisy = base + gaussianRandom() * sigmaCp;
    if (noisy > bestNoisy) {
      bestNoisy = noisy;
      best = r;
    }
  }
  return best;
}

// ============================================================================
// 8x8 VARIANT HELPERS (Standard, Random, Fischer 960, Echo)
// ============================================================================

export function filterRepetitionMoves8x8(
  engine: FastChessEngine,
  root: RootMoveEval[],
  seenPositions: Map<string, number>,
  botId: BotId,
): RootMoveEval[] {
  if (!REPETITION_AVOIDING_BOTS.has(botId) || root.length <= 1) {
    return root;
  }

  const annotated = root.map((r) => {
    let seenAfter = 0;
    if (engine.makeMove(r.move)) {
      const nextKey = simplifyFen(engine.toFen());
      seenAfter = seenPositions.get(nextKey) ?? 0;
      engine.popRepetition();
      engine.unmakeMove(r.move);
    }
    return { item: r, seenAfter };
  });

  const noThreefold = annotated.filter((a) => a.seenAfter < 2);
  const pool = noThreefold.length > 0 ? noThreefold : annotated;

  const zeroRepeat = pool.filter((a) => a.seenAfter === 0);
  if (zeroRepeat.length > 0) {
    if (botId === 'worst-fish') {
      return zeroRepeat.map((a) => a.item);
    }
    const safeZeroRepeat = zeroRepeat.filter((a) => a.item.score > -MATE_SCORE + 200);
    if (safeZeroRepeat.length > 0) {
      return safeZeroRepeat.map((a) => a.item);
    }
    return zeroRepeat.map((a) => a.item);
  }

  return pool.map((a) => a.item);
}

const BACKROOMS_PIECE_VALUES = [0, 130, 490, 295, 575, 695, 10000];
const BACKROOMS_N_DIRS = [-34, -33, -31, -30, -18, -14, 14, 18, 30, 31, 33, 34];
const BACKROOMS_WK_DIRS = [-17, -16, -15, -1, 1, 16];
const BACKROOMS_BK_DIRS = [15, 16, 17, -1, 1, -16];

export function pieceVal8x8(pieceType: number, isRoyalQueen: boolean, isBackrooms = false): number {
  if (isRoyalQueen) {
    if (pieceType === 6) return 160;
    if (pieceType === 5) return 10000;
  }
  if (isBackrooms) return BACKROOMS_PIECE_VALUES[pieceType] ?? 0;
  return PIECE_VALUES[pieceType] ?? 0;
}

export function resolveMoveDest8x8(
  engine: FastChessEngine,
  from: number,
  to: number,
  flags: number,
  moverSide: number,
): number {
  if ((flags & FLAG_CASTLE) !== 0) return moverSide === 1 ? engine.wkSq : engine.bkSq;
  if ((flags & FLAG_QCASTLE) !== 0) {
    const isKs = (to & 7) > (from & 7);
    return (from & 0x70) | (isKs ? 5 : 1);
  }
  return to;
}

/** Finds the lowest-value piece of `bySide` currently attacking `targetSq` on an 8x8 board */
export function findLowestAttacker8x8(
  engine: FastChessEngine,
  targetSq: number,
  bySide: number,
): { pieceType: number; sq: number } | null {
  const b = engine.board;
  const maxStep = engine.hasMod('max-range-3') ? 3 : 7;
  const isRQ = engine.hasMod('queen-is-royal');
  const isBackrooms = engine.variant === 'backrooms';
  let best: { pieceType: number; sq: number } | null = null;
  const consider = (pieceType: number, sq: number) => {
    if (!best || pieceVal8x8(pieceType, isRQ, isBackrooms) < pieceVal8x8(best.pieceType, isRQ, isBackrooms)) {
      best = { pieceType, sq };
    }
  };

  // Pawn
  const pawn = bySide === 1 ? 1 : -1;
  const pOff = bySide === 1 ? 16 : -16;
  for (const df of [-1, 1]) {
    const s = targetSq + pOff + df;
    if ((s & 0x88) === 0 && b[s] === pawn) consider(1, s);
  }
  if (isBackrooms) {
    const f1 = targetSq + pOff;
    if ((f1 & 0x88) === 0 && b[f1] === pawn) consider(1, f1);
    const b1 = targetSq - pOff;
    if ((b1 & 0x88) === 0 && b[b1] === pawn) consider(1, b1);
    const f2 = targetSq + pOff * 2;
    const startRow = bySide === 1 ? 6 : 1;
    if ((f2 & 0x88) === 0 && (f2 >> 4) === startRow && b[f2] === pawn && b[f1] === 0) {
      consider(1, f2);
    }
  }

  // Knight
  const knight = bySide === 1 ? 2 : -2;
  const kDirs = isBackrooms ? BACKROOMS_N_DIRS : [-33, -31, -18, -14, 14, 18, 31, 33];
  for (const d of kDirs) {
    const s = targetSq + d;
    if ((s & 0x88) === 0 && b[s] === knight) consider(2, s);
  }

  // Diagonal rays
  const bishop = bySide === 1 ? 3 : -3;
  const rook = bySide === 1 ? 4 : -4;
  const queen = bySide === 1 ? 5 : -5;
  for (const d of [-17, -15, 15, 17]) {
    let s = targetSq + d;
    let step = 1;
    while ((s & 0x88) === 0 && step <= maxStep) {
      const p = b[s];
      if (p !== 0) {
        if (isBackrooms) {
          if (p === bishop && step !== 2) consider(3, s);
          else if (step === 1 && p === rook) consider(4, s);
          else if (step === 1 && p === queen) consider(5, s);
        } else {
          if (p === bishop) consider(3, s);
          else if (p === queen) consider(5, s);
        }
        break;
      }
      s += d;
      step++;
    }
  }

  // Orthogonal rays (Rook / Queen)
  for (const d of [-16, -1, 1, 16]) {
    let s = targetSq + d;
    let step = 1;
    while ((s & 0x88) === 0 && step <= maxStep) {
      const p = b[s];
      if (p !== 0) {
        if (p === rook) consider(4, s);
        else if (p === queen) consider(5, s);
        break;
      }
      s += d;
      step++;
    }
  }

  // King (Backrooms: look outward using opposite-side offsets!)
  const king = bySide === 1 ? 6 : -6;
  const kingLookDirs = isBackrooms
    ? (bySide === 1 ? BACKROOMS_BK_DIRS : BACKROOMS_WK_DIRS)
    : [-17, -16, -15, -1, 1, 15, 16, 17];
  for (const d of kingLookDirs) {
    const s = targetSq + d;
    if ((s & 0x88) === 0 && b[s] === king) consider(6, s);
  }

  return best;
}

/** Lists valuable enemy pieces directly attacked from `fromSq` on the current 8x8 board */
export function getDirectAttackedEnemies8x8(
  engine: FastChessEngine,
  fromSq: number,
  moverSide: number,
): Array<{ pieceType: number; sq: number }> {
  const b = engine.board;
  const maxStep = engine.hasMod('max-range-3') ? 3 : 7;
  const isBackrooms = engine.variant === 'backrooms';
  const moverPiece = Math.abs(b[fromSq]);
  const targets: Array<{ pieceType: number; sq: number }> = [];
  if (moverPiece === 0) return targets;

  const pushIfEnemy = (sq: number) => {
    const p = b[sq];
    if (p !== 0 && p * moverSide < 0) {
      targets.push({ pieceType: Math.abs(p), sq });
    }
  };

  if (moverPiece === 1) {
    const pOff = moverSide === 1 ? -16 : 16;
    for (const df of [-1, 1]) {
      const s = fromSq + pOff + df;
      if ((s & 0x88) === 0) pushIfEnemy(s);
    }
    if (isBackrooms) {
      const f1 = fromSq + pOff;
      if ((f1 & 0x88) === 0) {
        if (b[f1] !== 0) {
          pushIfEnemy(f1);
        } else {
          const startRow = moverSide === 1 ? 6 : 1;
          if ((fromSq >> 4) === startRow) {
            const f2 = f1 + pOff;
            if ((f2 & 0x88) === 0) pushIfEnemy(f2);
          }
        }
      }
      const b1 = fromSq - pOff;
      if ((b1 & 0x88) === 0) pushIfEnemy(b1);
    }
  } else if (moverPiece === 2) {
    const kDirs = isBackrooms ? BACKROOMS_N_DIRS : [-33, -31, -18, -14, 14, 18, 31, 33];
    for (const d of kDirs) {
      const s = fromSq + d;
      if ((s & 0x88) === 0) pushIfEnemy(s);
    }
  } else if (moverPiece === 6) {
    const kingDirs = isBackrooms
      ? (moverSide === 1 ? BACKROOMS_WK_DIRS : BACKROOMS_BK_DIRS)
      : [-17, -16, -15, -1, 1, 15, 16, 17];
    for (const d of kingDirs) {
      const s = fromSq + d;
      if ((s & 0x88) === 0) pushIfEnemy(s);
    }
  } else if (isBackrooms) {
    if (moverPiece === 3) {
      for (const d of [-17, -15, 15, 17]) {
        let s = fromSq + d;
        let step = 1;
        while ((s & 0x88) === 0 && step <= maxStep) {
          if (b[s] !== 0) {
            if (step !== 2) pushIfEnemy(s);
            break;
          }
          s += d;
          step++;
        }
      }
    } else {
      // Backrooms Rook (4) & Queen (5): orthogonal rays + 1-step diagonal attacks
      for (const d of [-16, -1, 1, 16]) {
        let s = fromSq + d;
        let step = 1;
        while ((s & 0x88) === 0 && step <= maxStep) {
          if (b[s] !== 0) {
            pushIfEnemy(s);
            break;
          }
          s += d;
          step++;
        }
      }
      for (const d of [-17, -15, 15, 17]) {
        const s = fromSq + d;
        if ((s & 0x88) === 0) pushIfEnemy(s);
      }
    }
  } else {
    const dirs =
      moverPiece === 3
        ? [-17, -15, 15, 17]
        : moverPiece === 4
          ? [-16, -1, 1, 16]
          : [-17, -16, -15, -1, 1, 15, 16, 17];
    for (const d of dirs) {
      let s = fromSq + d;
      let step = 1;
      while ((s & 0x88) === 0 && step <= maxStep) {
        if (b[s] !== 0) {
          pushIfEnemy(s);
          break;
        }
        s += d;
        step++;
      }
    }
  }
  return targets;
}

export interface SacrificeReport {
  isSacrifice: boolean;
  sacValue: number;
  tacticBonus: number;
  sacPieceName: string | null;
  sacSquare: string | null;
  attackerPieceName: string | null;
  attackerSquare: string | null;
  isMovedPieceSac: boolean;
}

/** Measures if a move on 8x8 is a true tactical sacrifice AND captures exact piece/square details */
export function evaluateSacrificeAndTactics(
  engine: FastChessEngine,
  move: number,
  side: number,
): SacrificeReport {
  const from = moveFrom(move);
  const to = moveTo(move);
  const flags = moveFlags(move);
  const movingPiece = Math.abs(engine.board[from]);
  const capturedPiece = (flags & 2) !== 0 ? 1 : Math.abs(engine.board[to]);
  const matBefore = engine.getMaterialBalanceWhite() * side;

  let isSacrifice = false;
  let sacValue = 0;
  let tacticBonus = 0;
  let sacPieceName: string | null = null;
  let sacSquare: string | null = null;
  let attackerPieceName: string | null = null;
  let attackerSquare: string | null = null;
  let isMovedPieceSac = false;

  if (!engine.makeMove(move)) {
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

  const isRQ = engine.hasMod('queen-is-royal');
  const isBackrooms = engine.variant === 'backrooms';
  const destSq = resolveMoveDest8x8(engine, from, to, flags, side);
  const pieceOnDest = Math.abs(engine.board[destSq]);
  const givesCheck = engine.isInCheck(-side);

  // Only count pieces that the opponent can ACTUALLY LEGALLY capture on their very next turn!
  // (Prevents false sacrifices when the opponent is in check, pinned, or cannot take a defended checking piece.)
  const oppLegal = engine.turn !== side ? engine.generateLegalMoves() : [];
  const findLowestLegalCapturer8x8 = (
    targetSq: number,
  ): { sq: number; pieceType: number; val: number } | null => {
    let best: { sq: number; pieceType: number; val: number } | null = null;
    for (let i = 0; i < oppLegal.length; i++) {
      const om = oppLegal[i];
      const oFlags = moveFlags(om);
      if ((oFlags & FLAG_CAPTURE) === 0 || (oFlags & FLAG_EP) !== 0) continue;
      if (moveTo(om) !== targetSq) continue;
      const oFrom = moveFrom(om);
      const attType = Math.abs(engine.board[oFrom]);
      const attVal = pieceVal8x8(attType, isRQ, isBackrooms);
      if (!best || attVal < best.val) {
        best = { sq: oFrom, pieceType: attType, val: attVal };
      }
    }
    return best;
  };

  const enemyAtt = findLowestLegalCapturer8x8(destSq);
  const enemyLowestAttacker = enemyAtt ? enemyAtt.val : 0;
  const friendlyDefended = engine.isSquareAttacked(destSq, side);

  const movedVal = pieceVal8x8(pieceOnDest, isRQ, isBackrooms);
  const capVal = pieceVal8x8(capturedPiece, isRQ, isBackrooms);

  // Under Royal Queen, the Queen is royal (never a capturable sacrifice), while the King is a ~160cp piece
  const isSacCandidatePiece = isRQ ? pieceOnDest >= 2 && pieceOnDest <= 4 : pieceOnDest >= 2 && pieceOnDest <= 5;
  if (isSacCandidatePiece && enemyAtt && movedVal >= 300) {
    const immediateGain = capVal;
    const immediateLoss = friendlyDefended ? Math.max(0, movedVal - enemyLowestAttacker) : movedVal;
    const netStaticRisk = immediateLoss - immediateGain;
    if (netStaticRisk >= 165) {
      isSacrifice = true;
      sacValue = netStaticRisk;
      sacPieceName = PIECE_NAMES_8X8[pieceOnDest];
      sacSquare = sqToAlg(destSq);
      attackerPieceName = PIECE_NAMES_8X8[enemyAtt.pieceType];
      attackerSquare = sqToAlg(enemyAtt.sq);
      isMovedPieceSac = true;
    }
  }

  // Also check Echo-specific tactical bait: offering a piece or upgrading a low piece into a major piece
  if (engine.variant === 'echo' && capturedPiece > movingPiece && movingPiece !== 6) {
    tacticBonus += (PIECE_VALUES[capturedPiece] - PIECE_VALUES[movingPiece]) * 0.14;
  }

  if (!isSacrifice && oppLegal.length > 0) {
    for (let r = 0; r < 8; r++) {
      for (let f = 0; f < 8; f++) {
        const sq = (r << 4) | f;
        if (sq === destSq) continue;
        const p = engine.board[sq];
        const absP = Math.abs(p);
        const ownSacable = p * side > 0 && (isRQ ? absP >= 2 && absP <= 4 : absP >= 2 && absP <= 5);
        if (ownSacable) {
          const val = pieceVal8x8(absP, isRQ, isBackrooms);
          if (val < 300) continue;
          const att = findLowestLegalCapturer8x8(sq);
          if (!att) continue;
          const defended = engine.isSquareAttacked(sq, side);
          const immediateLoss = defended ? Math.max(0, val - att.val) : val;
          const netRisk = immediateLoss - capVal;
          if (netRisk >= 170 && netRisk > sacValue) {
            isSacrifice = true;
            sacValue = netRisk;
            sacPieceName = PIECE_NAMES_8X8[absP];
            sacSquare = sqToAlg(sq);
            attackerPieceName = PIECE_NAMES_8X8[att.pieceType];
            attackerSquare = sqToAlg(att.sq);
            isMovedPieceSac = false;
          }
        }
      }
    }
  }

  if (givesCheck) tacticBonus += 55;
  let enemyRoyalSq = side === 1 ? engine.bkSq : engine.wkSq;
  if (isRQ) {
    enemyRoyalSq = -1;
    const eq = side === 1 ? -5 : 5;
    for (let r = 0; r < 8 && enemyRoyalSq < 0; r++) {
      for (let f = 0; f < 8; f++) {
        if (engine.board[(r << 4) | f] === eq) {
          enemyRoyalSq = (r << 4) | f;
          break;
        }
      }
    }
  }
  if (enemyRoyalSq >= 0) {
    const ekR = enemyRoyalSq >> 4;
    const ekF = enemyRoyalSq & 7;
    const toR = destSq >> 4;
    const toF = destSq & 7;
    const distToEnemyRoyal = Math.max(Math.abs(ekR - toR), Math.abs(ekF - toF));
    if (distToEnemyRoyal <= 2 && pieceOnDest >= 2 && pieceOnDest <= 5) {
      tacticBonus += 40;
    }
  }

  let attackedTargets = 0;
  for (let r = 0; r < 8; r++) {
    for (let f = 0; f < 8; f++) {
      const sq = (r << 4) | f;
      const p = engine.board[sq];
      if ((side === 1 ? p < 0 : p > 0) && Math.abs(p) >= 2) {
        if (engine.isSquareAttacked(sq, side)) attackedTargets++;
      }
    }
  }
  tacticBonus += Math.min(60, attackedTargets * 10);

  if (movingPiece === 5 && capturedPiece === 5 && matBefore < 400) {
    tacticBonus -= 40;
  }

  engine.popRepetition();
  engine.unmakeMove(move);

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

/** Measures aggression index for The Sinister on 8x8 variants & modifiers */
export function evaluateAggressionIndex(engine: FastChessEngine, move: number, side: number): number {
  const from = moveFrom(move);
  const to = moveTo(move);
  const rawMoving = engine.board[from];
  const movingPiece = Math.abs(rawMoving);
  const movedOpponent = rawMoving !== 0 && (rawMoving > 0 ? 1 : -1) !== side;
  const capturedPiece = Math.abs(engine.board[to]);
  const flags = moveFlags(move);

  let score = 0;
  if (!engine.makeMove(move)) return -999;

  if (engine.isTerminalWin(side)) score += 600;
  if (engine.isRoyalInCheck(-side)) score += 135;

  const isRQ = engine.hasMod('queen-is-royal');
  const enemyKingSq = side === 1 ? engine.bkSq : engine.wkSq;
  if (!isRQ && enemyKingSq >= 0) {
    const ekR = enemyKingSq >> 4;
    const ekF = enemyKingSq & 7;
    let kingRingControl = 0;
    for (let dr = -1; dr <= 1; dr++) {
      for (let df = -1; df <= 1; df++) {
        const nr = ekR + dr;
        const nf = ekF + df;
        if (nr >= 0 && nr < 8 && nf >= 0 && nf < 8) {
          if (engine.isSquareAttacked((nr << 4) | nf, side)) {
            kingRingControl++;
          }
        }
      }
    }
    score += kingRingControl * 38;

    if (!movedOpponent) {
      const distBefore = Math.abs((from >> 4) - ekR) + Math.abs((from & 7) - ekF);
      const distAfter = Math.abs((to >> 4) - ekR) + Math.abs((to & 7) - ekF);
      if (distAfter < distBefore && movingPiece !== 6) {
        score += (distBefore - distAfter) * 20;
      }
      if (movingPiece === 1 && Math.abs((to & 7) - ekF) <= 2) {
        const advance = side === 1 ? 7 - (to >> 4) : (to >> 4);
        score += advance * 14;
      }
    }
  }

  // Under Royal Queen, The Sinister relentlessly hunts the opposing Royal Queen!
  if (isRQ) {
    const enemyQueen = side === 1 ? -5 : 5;
    for (let r = 0; r < 8; r++) {
      for (let f = 0; f < 8; f++) {
        const sq = (r << 4) | f;
        if (engine.board[sq] === enemyQueen) {
          if (engine.isSquareAttacked(sq, side)) score += 160;
          for (let dr = -1; dr <= 1; dr++) {
            for (let df = -1; df <= 1; df++) {
              const nr = r + dr, nf = f + df;
              if (nr >= 0 && nr < 8 && nf >= 0 && nf < 8 && engine.isSquareAttacked((nr << 4) | nf, side)) {
                score += 24;
              }
            }
          }
        }
      }
    }
  }

  if (flags & FLAG_CAPTURE) {
    if (movedOpponent) {
      score -= 40;
    } else if (engine.variant === 'echo' && movingPiece !== 6) {
      score += 24 + (PIECE_VALUES[capturedPiece] - PIECE_VALUES[movingPiece]) * 0.12;
    } else {
      const capVal = isRQ && capturedPiece === 6 ? 160 : PIECE_VALUES[capturedPiece];
      score += (engine.hasMod('extinction') ? 75 : 28) + capVal * 0.04;
    }
  }
  if (movePromo(move) && !movedOpponent) score += 90;

  if (movingPiece === 5 && capturedPiece === 5 && engine.variant !== 'echo' && !engine.hasMod('extinction')) {
    score -= 85;
  }

  const inEnemyHalf = side === 1 ? (to >> 4) <= 3 : (to >> 4) >= 4;
  if (!movedOpponent && inEnemyHalf && movingPiece >= 2 && movingPiece <= 5) {
    score += 24;
  }

  engine.popRepetition();
  engine.unmakeMove(move);
  return score;
}
