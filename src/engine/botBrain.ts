import type {
  BotId,
  BotMoveResponse,
  ChessVariant,
  CustomBotConfig,
  EvalScore,
  GameModifierId,
  MoveClassification,
} from '../types/chess';
import type { PieceSymbol } from 'chess.js';
import { DEFAULT_CUSTOM_BOT_PROMPT, compileCustomBotPrompt } from './customBotCompiler';
import { generateCheatMove } from './cheatGpt';
import {
  FourWayEngine,
  analyzeFourWayMove,
  chooseFourWayBotMove,
} from './fourWayEngine';
import {
  FastChessEngine,
  FLAG_ADJ_CASTLE,
  FLAG_CAPTURE,
  FLAG_CASTLE,
  FLAG_EP,
  FLAG_QCASTLE,
  MATE_SCORE,
  moveFrom,
  moveTo,
  moveFlags,
  movePromo,
  moveToUci,
  sqToAlg,
  type RootMoveEval,
  type Standard8x8Variant,
} from './fastEngine';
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
  thMoveToUci,
  type ThRootMoveEval,
} from './tinyhouseEngine';
import {
  BigBoardEngine,
  BIG_FLAG_CAPTURE,
  BIG_FLAG_QCASTLE,
  BIG_MATE_SCORE,
  bigMoveFlags,
  bigMoveFrom,
  bigMoveTo,
  bigSqToAlg,
  generateBigBoardCheatMove,
  type BigBoardVariant,
  type BigRootMoveEval,
} from './bigBoardEngine';
import { isBigBoardVariant } from '../data/variants';
import { getBookOptions, isBookMove, simplifyFen } from './openings';

const PIECE_VALUES = [0, 100, 320, 330, 500, 900, 20000];
const PIECE_NAMES_8X8 = ['', 'Pawn', 'Knight', 'Bishop', 'Rook', 'Queen', 'King'];

const REPETITION_AVOIDING_BOTS = new Set<BotId>([
  'elo-1000',
  'elo-1500',
  'elo-2000',
  'elo-2500',
  'stockfish',
  'mr-brilliant',
  'the-sinister',
  'worst-fish',
  'cheat-gpt',
  'custom-ai',
]);

function gaussianRandom(): number {
  let u = 0, v = 0;
  while (u === 0) u = Math.random();
  while (v === 0) v = Math.random();
  return Math.sqrt(-2.0 * Math.log(u)) * Math.cos(2.0 * Math.PI * v);
}

function winProbability(cp: number): number {
  const clamped = Math.max(-2000, Math.min(2000, cp));
  return 1 / (1 + Math.exp(-0.00368208 * clamped));
}

function scoreToEval(scoreWhite: number, mate: number | null): EvalScore {
  return {
    cp: Math.max(-30000, Math.min(30000, scoreWhite)),
    mate,
  };
}

function sideLabel(side: number): string {
  return side === 1 ? 'White' : 'Black';
}

function simplifyVariantKey(fen: string, variant: ChessVariant): string {
  if (variant === 'tinyhouse') {
    const parts = fen.trim().split(/\s+/);
    return `${parts[0]} ${parts[1] ?? 'w'}`;
  }
  return simplifyFen(fen);
}

function buildSeenPositions(fen: string, variant: ChessVariant, historyFens?: string[]): Map<string, number> {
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

function pickWithNoise<T extends { score: number }>(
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

function filterRepetitionMoves8x8(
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

function pieceVal8x8(pieceType: number, isRoyalQueen: boolean, isBackrooms = false): number {
  if (isRoyalQueen) {
    if (pieceType === 6) return 160;
    if (pieceType === 5) return 10000;
  }
  if (isBackrooms) return BACKROOMS_PIECE_VALUES[pieceType] ?? 0;
  return PIECE_VALUES[pieceType] ?? 0;
}

function resolveMoveDest8x8(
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
function findLowestAttacker8x8(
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
function getDirectAttackedEnemies8x8(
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

interface SacrificeReport {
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
function evaluateSacrificeAndTactics(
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
  const enemyAtt = findLowestAttacker8x8(engine, destSq, -side);
  const enemyLowestAttacker = enemyAtt ? pieceVal8x8(enemyAtt.pieceType, isRQ, isBackrooms) : 0;
  const friendlyDefended = engine.isSquareAttacked(destSq, side);

  const movedVal = pieceVal8x8(pieceOnDest, isRQ, isBackrooms);
  const capVal = pieceVal8x8(capturedPiece, isRQ, isBackrooms);

  // Under Royal Queen, the Queen is royal (never a capturable sacrifice), while the King is a ~160cp piece
  const isSacCandidatePiece = isRQ ? pieceOnDest >= 2 && pieceOnDest <= 4 : pieceOnDest >= 2 && pieceOnDest <= 5;
  if (isSacCandidatePiece && enemyAtt) {
    const immediateGain = capVal;
    const immediateLoss = friendlyDefended ? Math.max(0, movedVal - enemyLowestAttacker) : movedVal;
    const netStaticRisk = immediateLoss - immediateGain;
    if (netStaticRisk >= 150) {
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

  if (!isSacrifice) {
    for (let r = 0; r < 8; r++) {
      for (let f = 0; f < 8; f++) {
        const sq = (r << 4) | f;
        const p = engine.board[sq];
        const absP = Math.abs(p);
        const ownSacable = p * side > 0 && (isRQ ? absP >= 2 && absP <= 4 : absP >= 2 && absP <= 5);
        if (ownSacable) {
          const val = pieceVal8x8(absP, isRQ, isBackrooms);
          const att = findLowestAttacker8x8(engine, sq, -side);
          const attVal = att ? pieceVal8x8(att.pieceType, isRQ, isBackrooms) : 0;
          if (att && (attVal < val - 150 || !engine.isSquareAttacked(sq, side))) {
            if (val - capVal >= 180 && val - capVal > sacValue) {
              isSacrifice = true;
              sacValue = val - capVal;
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
function evaluateAggressionIndex(engine: FastChessEngine, move: number, side: number): number {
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

// ============================================================================
// TINY HOUSE 4x4 HELPERS & 12-BOT PERSONALITY ENGINE
// ============================================================================

function filterRepetitionMovesTinyhouse(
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

function avoidImmediateStalemateTinyhouse(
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

function findLowestAttackerTinyhouse(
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

function getDirectAttackedEnemiesTinyhouse(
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

function evaluateTinyhouseSacrifice(th: TinyhouseEngine, move: number, side: number): SacrificeReport {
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
  const att = findLowestAttackerTinyhouse(th, to, -side);
  const attVal = att ? (att.pieceType === 5 ? 20000 : TH_BOARD_VALUE[att.pieceType]) : 0;
  const defended = th.isSquareAttacked(to, side);
  const movedVal = TH_BOARD_VALUE[placedType] ?? 0;
  const capVal = TH_BOARD_VALUE[capturedType] ?? 0;

  if (placedType >= 2 && placedType <= 4 && att) {
    const loss = defended ? Math.max(0, movedVal - attVal) : movedVal;
    const netRisk = loss - capVal;
    if (netRisk >= 90) {
      isSacrifice = true;
      sacValue = netRisk;
      sacPieceName = TH_PIECE_NAME[placedType];
      sacSquare = thSqToAlg(to);
      attackerPieceName = TH_PIECE_NAME[att.pieceType];
      attackerSquare = thSqToAlg(att.sq);
      isMovedPieceSac = true;
    }
  }

  if (givesCheck) tacticBonus += 60;
  if (isDrop) tacticBonus += 25;
  const oppMoves = th.generateLegalMoves();
  if (oppMoves.length === 0 && !givesCheck && !th.isNoCheckMode()) {
    tacticBonus -= 500;
  } else if (oppMoves.length <= 2 && (oppMoves.length > 0 || givesCheck)) {
    tacticBonus += 75; // Checkmate squeeze!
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

function evaluateTinyhouseAggression(th: TinyhouseEngine, move: number, side: number): number {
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

function chooseTinyhouseBotMove(
  th: TinyhouseEngine,
  fen: string,
  botId: BotId,
  historyFens?: string[],
  modifiers: GameModifierId[] = [],
  subMovesLeft?: number,
  customConfig?: CustomBotConfig,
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

    case 'custom-ai': {
      const cfg = customConfig ?? compileCustomBotPrompt(DEFAULT_CUSTOM_BOT_PROMPT);
      if (cfg.cheatChance > 0 && !isDouble && Math.random() < cfg.cheatChance) {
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
      const depth = cfg.targetElo >= 2500 ? 5 : cfg.targetElo >= 1600 ? 4 : cfg.targetElo >= 900 ? 3 : 2;
      const raw = th.searchAllRootMoves(depth, 240);
      if (raw.length === 0) return null;
      const root =
        cfg.targetQuality === 'draw'
          ? raw
          : avoidImmediateStalemateTinyhouse(
              th,
              filterRepetitionMovesTinyhouse(th, raw, seenPositions, botId),
              botId,
            );
      const picked = selectCustomMoveGeneric(root, cfg, TH_MATE_SCORE, (cand) => {
        let bonus = 0;
        const isCap = thMoveIsCapture(cand.move);
        if (isCap && cfg.tradePreference !== 0) bonus += cfg.tradePreference * 35;
        if (th.makeMove(cand.move)) {
          if (th.isInCheck(-side)) bonus += cfg.checkWeight * 90 + Math.max(0, cfg.aggression) * 35;
          th.popRepetition();
          th.unmakeMove(cand.move);
        }
        return bonus;
      });
      return { kind: 'normal', uci: picked.uci, evalAfter: scoreToEval(picked.scoreWhite, picked.mate) };
    }
  }
}

// ============================================================================
// BIG BOARD BOT AI (128-SQUARE 16x8 & 256-SQUARE 16x16 — ALL 12 BOTS)
// ============================================================================

function filterRepetitionMovesBigBoard(
  big: BigBoardEngine,
  root: BigRootMoveEval[],
  seenPositions: Map<string, number>,
  botId: BotId,
): BigRootMoveEval[] {
  if (!REPETITION_AVOIDING_BOTS.has(botId) || root.length <= 1) return root;
  const nonRepeating: BigRootMoveEval[] = [];
  for (const r of root) {
    if (big.makeMove(r.move)) {
      const nextKey = big.toFen().split(/\s+/).slice(0, 4).join(' ');
      big.unmakeMove(r.move);
      if ((seenPositions.get(nextKey) ?? 0) === 0) {
        nonRepeating.push(r);
      }
    }
  }
  return nonRepeating.length > 0 ? nonRepeating : root;
}

function chooseBigBoardBotMove(
  big: BigBoardEngine,
  fen: string,
  variant: BigBoardVariant,
  botId: BotId,
  historyFens?: string[],
  modifiers: GameModifierId[] = [],
  subMovesLeft?: number,
  customConfig?: CustomBotConfig,
): BotMoveResponse | null {
  big.loadFen(fen, variant, historyFens, modifiers, subMovesLeft);
  const side = big.turn;
  const seenPositions = buildSeenPositions(fen, variant, historyFens);
  const isCaptureKing = modifiers.includes('capture-king');
  const isDouble = modifiers.includes('double-move');

  switch (botId) {
    case 'elo-100': {
      const root = big.searchAllRootMoves(1, 70);
      if (root.length === 0) return null;
      if (isCaptureKing && root.length > 1 && Math.random() < 0.72) {
        const nonKingCaps = root.filter((r) => r.score < BIG_MATE_SCORE - 200);
        const pool = nonKingCaps.length > 0 ? nonKingCaps : root;
        const pick = pool[Math.floor(Math.random() * pool.length)];
        return { kind: 'normal', uci: pick.uci, evalAfter: scoreToEval(pick.scoreWhite, pick.mate) };
      }
      const pick =
        Math.random() < 0.75
          ? root[Math.floor(Math.random() * root.length)]
          : root[Math.min(root.length - 1, Math.floor(root.length * (0.4 + Math.random() * 0.6)))];
      return { kind: 'normal', uci: pick.uci, evalAfter: scoreToEval(pick.scoreWhite, pick.mate) };
    }

    case 'elo-500': {
      const root = big.searchAllRootMoves(1, 90);
      if (root.length === 0) return null;
      const chosen = pickWithNoise(root, 360, BIG_MATE_SCORE);
      return { kind: 'normal', uci: chosen.uci, evalAfter: scoreToEval(chosen.scoreWhite, chosen.mate) };
    }

    case 'elo-1000': {
      const raw = big.searchAllRootMoves(1, 140);
      if (raw.length === 0) return null;
      const root = filterRepetitionMovesBigBoard(big, raw, seenPositions, botId);
      const chosen = pickWithNoise(root, 170, BIG_MATE_SCORE);
      return { kind: 'normal', uci: chosen.uci, evalAfter: scoreToEval(chosen.scoreWhite, chosen.mate) };
    }

    case 'elo-1500': {
      const raw = big.searchAllRootMoves(2, 220);
      if (raw.length === 0) return null;
      const root = filterRepetitionMovesBigBoard(big, raw, seenPositions, botId);
      const chosen = pickWithNoise(root, 65, BIG_MATE_SCORE);
      return { kind: 'normal', uci: chosen.uci, evalAfter: scoreToEval(chosen.scoreWhite, chosen.mate) };
    }

    case 'elo-2000': {
      const raw = big.searchAllRootMoves(2, 340);
      if (raw.length === 0) return null;
      const root = filterRepetitionMovesBigBoard(big, raw, seenPositions, botId);
      const chosen = pickWithNoise(root, 24, BIG_MATE_SCORE);
      return { kind: 'normal', uci: chosen.uci, evalAfter: scoreToEval(chosen.scoreWhite, chosen.mate) };
    }

    case 'elo-2500': {
      const raw = big.searchAllRootMoves(3, 460);
      if (raw.length === 0) return null;
      const root = filterRepetitionMovesBigBoard(big, raw, seenPositions, botId);
      const chosen = pickWithNoise(root, 8, BIG_MATE_SCORE);
      return { kind: 'normal', uci: chosen.uci, evalAfter: scoreToEval(chosen.scoreWhite, chosen.mate) };
    }

    case 'stockfish': {
      const raw = big.searchAllRootMoves(3, 620);
      if (raw.length === 0) return null;
      const root = filterRepetitionMovesBigBoard(big, raw, seenPositions, botId);
      const best = root[0];
      return { kind: 'normal', uci: best.uci, evalAfter: scoreToEval(best.scoreWhite, best.mate) };
    }

    case 'mr-brilliant': {
      const raw = big.searchAllRootMoves(3, 500);
      if (raw.length === 0) return null;
      const root = filterRepetitionMovesBigBoard(big, raw, seenPositions, botId);
      const bestScore = root[0].score;
      const candidates = root.filter((r) =>
        bestScore > BIG_MATE_SCORE - 200 ? r.score >= bestScore : bestScore - r.score <= 55,
      );
      let bestCand = candidates[0];
      let bestRank = -Infinity;
      for (const cand of candidates) {
        const fromSq = bigMoveFrom(cand.move);
        const toSq = bigMoveTo(cand.move);
        const movedVal = PIECE_VALUES[Math.abs(big.board[fromSq])] || 100;
        const capVal = PIECE_VALUES[Math.abs(big.board[toSq])] || 0;
        let sacBonus = 0;
        if (big.makeMove(cand.move)) {
          if (movedVal >= 300 && movedVal > capVal && big.isSquareAttacked(toSq, -side)) {
            sacBonus += 500 + movedVal * 0.4;
          }
          if (!big.isNoCheckMode() && big.isRoyalInCheck(-side)) sacBonus += 160;
          big.unmakeMove(cand.move);
        }
        const rank = sacBonus - Math.max(0, bestScore - cand.score) * 3.2;
        if (rank > bestRank) {
          bestRank = rank;
          bestCand = cand;
        }
      }
      return { kind: 'normal', uci: bestCand.uci, evalAfter: scoreToEval(bestCand.scoreWhite, bestCand.mate) };
    }

    case 'the-sinister': {
      const raw = big.searchAllRootMoves(3, 500);
      if (raw.length === 0) return null;
      const root = filterRepetitionMovesBigBoard(big, raw, seenPositions, botId);
      const bestScore = root[0].score;
      const candidates = root.filter((r) =>
        bestScore > BIG_MATE_SCORE - 200 ? r.score >= bestScore : bestScore - r.score <= 48,
      );
      let bestCand = candidates[0];
      let bestAgg = -Infinity;
      const oppKSq = side === 1 ? big.bkSq : big.wkSq;
      const oppKR = oppKSq >= 0 ? oppKSq >> 4 : 0;
      const oppKF = oppKSq >= 0 ? oppKSq & 15 : 8;
      for (const cand of candidates) {
        const toSq = bigMoveTo(cand.move);
        const isCap = (bigMoveFlags(cand.move) & BIG_FLAG_CAPTURE) !== 0;
        let agg = isCap ? 80 : 0;
        const distK = Math.abs((toSq >> 4) - oppKR) + Math.abs((toSq & 15) - oppKF);
        agg += Math.max(0, 14 - distK) * 8;
        if (big.makeMove(cand.move)) {
          if (!big.isNoCheckMode() && big.isRoyalInCheck(-side)) agg += 220;
          big.unmakeMove(cand.move);
        }
        const score = agg * 2.2 - Math.max(0, bestScore - cand.score) * 3.8;
        if (score > bestAgg) {
          bestAgg = score;
          bestCand = cand;
        }
      }
      return { kind: 'normal', uci: bestCand.uci, evalAfter: scoreToEval(bestCand.scoreWhite, bestCand.mate) };
    }

    case 'worst-fish': {
      const raw = big.searchAllRootMoves(2, 260);
      if (raw.length === 0) return null;
      const root = filterRepetitionMovesBigBoard(big, raw, seenPositions, botId);
      let chosen = root[root.length - 1];
      let worstGoal = -Infinity;
      for (const cand of root) {
        let goal =
          cand.score < -BIG_MATE_SCORE + 200
            ? 500_000 - (BIG_MATE_SCORE + cand.score) * 2000
            : cand.score > BIG_MATE_SCORE - 200
              ? -1_000_000
              : -cand.score * 2;
        const toSq = bigMoveTo(cand.move);
        const fromVal = PIECE_VALUES[Math.abs(big.board[bigMoveFrom(cand.move)])] || 100;
        if (big.makeMove(cand.move)) {
          if (big.isSquareAttacked(toSq, -side) && fromVal >= 300) goal += fromVal * 0.9;
          big.unmakeMove(cand.move);
        }
        if (goal > worstGoal) {
          worstGoal = goal;
          chosen = cand;
        }
      }
      return { kind: 'normal', uci: chosen.uci, evalAfter: scoreToEval(chosen.scoreWhite, chosen.mate) };
    }

    case 'draw-fish': {
      const root = big.searchAllRootMoves(2, 300);
      if (root.length === 0) return null;
      let chosen = root[0];
      let bestDist = Infinity;
      for (const cand of root) {
        let dist = Math.abs(cand.scoreWhite);
        if (Math.abs(cand.scoreWhite) > BIG_MATE_SCORE - 200) dist += 100_000;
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
        const cheat = generateBigBoardCheatMove(fen, variant, modifiers);
        if (cheat) return cheat;
      }
      const raw = big.searchAllRootMoves(1, 130);
      if (raw.length === 0) return null;
      const root = filterRepetitionMovesBigBoard(big, raw, seenPositions, botId);
      const chosen = pickWithNoise(root, 220, BIG_MATE_SCORE);
      return { kind: 'normal', uci: chosen.uci, evalAfter: scoreToEval(chosen.scoreWhite, chosen.mate) };
    }

    case 'custom-ai': {
      const cfg = customConfig ?? compileCustomBotPrompt(DEFAULT_CUSTOM_BOT_PROMPT);
      if (cfg.cheatChance > 0 && !isDouble && Math.random() < cfg.cheatChance) {
        const cheat = generateBigBoardCheatMove(fen, variant, modifiers);
        if (cheat) return cheat;
      }
      const depth = cfg.targetElo >= 2400 ? 3 : cfg.targetElo >= 1200 ? 2 : 1;
      const budget = cfg.targetElo >= 2400 ? 440 : cfg.targetElo >= 1200 ? 260 : 120;
      const raw = big.searchAllRootMoves(depth, budget);
      if (raw.length === 0) return null;
      const root = cfg.targetQuality === 'draw' ? raw : filterRepetitionMovesBigBoard(big, raw, seenPositions, botId);
      const PIECE_SYM: Array<PieceSymbol | null> = [null, 'p', 'n', 'b', 'r', 'q', 'k'];
      const picked = selectCustomMoveGeneric(root, cfg, BIG_MATE_SCORE, (cand) => {
        let bonus = 0;
        const fromSq = bigMoveFrom(cand.move);
        const toSq = bigMoveTo(cand.move);
        const movedType = Math.abs(big.board[fromSq]);
        const capType = Math.abs(big.board[toSq]);
        const movedSym = PIECE_SYM[movedType];
        const capSym = PIECE_SYM[capType];
        const isCap = (bigMoveFlags(cand.move) & BIG_FLAG_CAPTURE) !== 0;

        if (movedSym) {
          const pw = cfg.pieces[movedSym];
          bonus += pw.favorite * 48;
          if (pw.protect > 0 && big.isSquareAttacked(fromSq, -side)) {
            bonus += pw.protect * 130;
          }
          if (pw.protect > 0 && isCap && PIECE_VALUES[movedType] >= PIECE_VALUES[capType]) {
            bonus -= pw.protect * 80;
          }
        }
        if (capSym && isCap) {
          bonus += cfg.pieces[capSym].huntEnemy * 135;
          bonus += cfg.tradePreference * 30;
        }
        if (big.makeMove(cand.move)) {
          if (big.isRoyalInCheck(-side)) bonus += cfg.checkWeight * 95 + Math.max(0, cfg.aggression) * 35;
          if (movedSym && cfg.pieces[movedSym].protect > 0 && big.isSquareAttacked(toSq, -side)) {
            const defended = big.isSquareAttacked(toSq, side);
            bonus -= cfg.pieces[movedSym].protect * (defended ? 75 : 220);
          }
          if (movedSym && cfg.pieces[movedSym].sacrifice > 0 && big.isSquareAttacked(toSq, -side) && PIECE_VALUES[movedType] > PIECE_VALUES[capType]) {
            bonus += cfg.pieces[movedSym].sacrifice * 120;
          }
          big.unmakeMove(cand.move);
        }
        return bonus;
      });
      return { kind: 'normal', uci: picked.uci, evalAfter: scoreToEval(picked.scoreWhite, picked.mate) };
    }
  }
}

function analyzeBigBoardMove(
  big: BigBoardEngine,
  fenBefore: string,
  uci: string,
  san: string,
  variant: BigBoardVariant,
  historyFens?: string[],
  modifiers: GameModifierId[] = [],
  subMovesLeft?: number,
): MoveAnalysisResult {
  big.loadFen(fenBefore, variant, historyFens, modifiers, subMovesLeft);
  const moverSide = big.turn;
  const rows = big.rows;
  const root = big.searchAllRootMoves(2, 180);

  if (root.length === 0) {
    return {
      classification: 'good',
      evalAfter: { cp: 0, mate: null },
      comment: `${san} played`,
      detailedExplanation: `${san} was played on the ${rows * 16}-square board.`,
    };
  }

  const bestItem = root[0];
  const secondItem = root.length > 1 ? root[1] : null;
  const playedItem = root.find((r) => r.uci === uci) ?? bestItem;

  const evalBefore = scoreToEval(bestItem.scoreWhite, bestItem.mate);
  const evalAfter = scoreToEval(playedItem.scoreWhite, playedItem.mate);
  const bestMoveSan = big.moveToSan(bestItem.move);

  const fromSq = bigMoveFrom(playedItem.move);
  const toSq = bigMoveTo(playedItem.move);
  const bFlags = bigMoveFlags(playedItem.move);
  const isBigQCastle = (bFlags & BIG_FLAG_QCASTLE) !== 0;
  const movedPiece = Math.abs(big.board[fromSq]);
  const capPiece = isBigQCastle ? 0 : Math.abs(big.board[toSq]);
  const movedName = PIECE_NAMES_8X8[movedPiece] || 'Piece';
  const toAlg = isBigQCastle
    ? bigSqToAlg(((moverSide === 1 ? rows - 1 : 0) << 4) | ((toSq & 15) > (fromSq & 15) ? 10 : 4), rows)
    : bigSqToAlg(toSq, rows);
  const fromAlg = bigSqToAlg(fromSq, rows);

  let isSac = false;
  let gaveCheck = false;
  let isTerminalWin = false;
  if (big.makeMove(playedItem.move)) {
    isTerminalWin =
      big.isTerminalWin(moverSide) ||
      (!big.isNoCheckMode() && big.isRoyalInCheck(-moverSide) && big.generateLegalMoves().length === 0);
    gaveCheck = !big.isNoCheckMode() && big.isRoyalInCheck(-moverSide);
    const mvVal = big.modQueenIsRoyal && movedPiece === 6 ? 160 : PIECE_VALUES[movedPiece] || 100;
    const capVal = big.modQueenIsRoyal && capPiece === 6 ? 160 : PIECE_VALUES[capPiece] || 0;
    if (!isBigQCastle && !(big.modQueenIsRoyal && movedPiece === 5) && mvVal >= 300 && mvVal > capVal && big.isSquareAttacked(toSq, -moverSide)) {
      isSac = true;
    }
    big.unmakeMove(playedItem.move);
  }

  if (isTerminalWin) {
    return {
      classification: 'best',
      evalBefore,
      evalAfter,
      bestMoveSan,
      comment: `${san} wins the game!`,
      detailedExplanation: `${movedName} moves from ${fromAlg} to ${toAlg}, ending the ${rows * 16}-square battle decisively!`,
    };
  }

  const cpLoss = Math.max(0, bestItem.score - playedItem.score);
  const wpBest = winProbability(bestItem.score);
  const wpPlayed = winProbability(playedItem.score);
  const wpLoss = Math.max(0, wpBest - wpPlayed);
  const bestWasMate = bestItem.score > BIG_MATE_SCORE - 200;
  const playedIsMate = playedItem.score > BIG_MATE_SCORE - 200;
  const gapToSecond = secondItem ? bestItem.score - secondItem.score : 0;

  let classification: MoveClassification;
  let comment: string;
  let detailedExplanation: string;

  if (bestWasMate && !playedIsMate) {
    classification = 'miss';
    comment = `${san} is a Miss — ${bestMoveSan} forced checkmate.`;
    detailedExplanation = `${movedName} to ${toAlg} gave up a forced checkmate; ${bestMoveSan} finished the game immediately.`;
  } else if (bestWasMate && playedIsMate && bestItem.score - playedItem.score >= 2) {
    const bestPlies = Math.max(1, BIG_MATE_SCORE - bestItem.score);
    const bestMoves = Math.ceil(bestPlies / 2);
    classification = bestMoves === 1 ? 'miss' : 'inaccuracy';
    comment = `${san} delays mate — ${bestMoveSan} forced mate in ${bestMoves}.`;
    detailedExplanation = `${movedName} to ${toAlg} still wins, but ${bestMoveSan} forced a faster checkmate in ${bestMoves}.`;
  } else if (isSac && cpLoss <= 30 && playedItem.score >= -60) {
    classification = 'brilliant';
    const why = explainBrilliantWhyBigBoard(
      fenBefore,
      playedItem.move,
      moverSide,
      movedName,
      toSq,
      variant,
      modifiers,
      subMovesLeft,
    );
    comment = `${san} is Brilliant! ${why.shortWhy}`;
    detailedExplanation = `Brilliant sacrifice! ${why.detailWhy}`;
  } else if (playedItem.uci === bestItem.uci && gapToSecond >= 150 && (gaveCheck || capPiece > 0)) {
    classification = 'great';
    comment = `${san} is Great — the only crisp move!`;
    detailedExplanation = `${movedName} from ${fromAlg} to ${toAlg} is the standout critical resource on the board (${formatEvalReadable(evalAfter)}).`;
  } else if (playedItem.uci === bestItem.uci || cpLoss <= 10) {
    classification = 'best';
    comment = `${san} is the Best move.`;
    detailedExplanation = `${movedName} from ${fromAlg} to ${toAlg} is the strongest continuation (${formatEvalReadable(evalAfter)}).`;
  } else if (wpLoss <= 0.025 || cpLoss <= 32) {
    classification = 'excellent';
    comment = `${san} is Excellent.`;
    detailedExplanation = `${movedName} to ${toAlg} keeps virtually all the advantage (${formatEvalReadable(evalAfter)}).`;
  } else if (wpLoss <= 0.06 || cpLoss <= 75) {
    classification = 'good';
    comment = `${san} is a Good move.`;
    detailedExplanation = `${movedName} to ${toAlg} is solid; ${bestMoveSan} was slightly sharper (${formatEvalReadable(evalAfter)}).`;
  } else if (wpLoss <= 0.12 || cpLoss <= 145) {
    classification = 'inaccuracy';
    comment = `${san} is an Inaccuracy (${bestMoveSan} was stronger).`;
    detailedExplanation = `${movedName} from ${fromAlg} to ${toAlg} concedes some initiative. ${bestMoveSan} kept a cleaner edge (${formatEvalReadable(evalAfter)}).`;
  } else if (wpLoss <= 0.22 || cpLoss <= 290) {
    classification = 'mistake';
    comment = `${san} is a Mistake (${bestMoveSan} was much better).`;
    detailedExplanation = `${movedName} to ${toAlg} weakens the position noticeably (${formatEvalReadable(evalBefore)} → ${formatEvalReadable(evalAfter)}). ${bestMoveSan} was the stronger reply.`;
  } else {
    classification = 'blunder';
    comment = `${san} is a Blunder! ${bestMoveSan} was needed.`;
    detailedExplanation = `${movedName} from ${fromAlg} to ${toAlg} drops major material or allows a decisive counterattack (${formatEvalReadable(evalBefore)} → ${formatEvalReadable(evalAfter)}). ${bestMoveSan} held the position together.`;
  }

  return {
    classification,
    evalBefore,
    evalAfter,
    bestMoveSan,
    comment,
    detailedExplanation,
  };
}

function formatListNatural(items: string[]): string {
  if (items.length === 0) return '';
  if (items.length === 1) return items[0];
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(', ')}, and ${items[items.length - 1]}`;
}

function forkCountLabel(targets: Array<{ pieceType: number; sq: number }>): string {
  if (targets.length === 2) {
    const hasK = targets.some((t) => t.pieceType === 6);
    const hasQ = targets.some((t) => t.pieceType === 5);
    return hasK && hasQ ? 'royal ' : '';
  }
  if (targets.length === 3) return 'three-way ';
  if (targets.length === 4) return 'four-way ';
  return `${targets.length}-way `;
}

/** Finds valuable enemy pieces directly attacked from `fromSq` on a 16x8 or 16x16 big board */
function getDirectAttackedEnemiesBigBoard(
  big: BigBoardEngine,
  fromSq: number,
  moverSide: number,
): Array<{ pieceType: number; sq: number }> {
  const b = big.board;
  const rows = big.rows;
  const maxStep = big.modMaxRange3 ? 3 : 15;
  const pieceType = Math.abs(b[fromSq]);
  const targets: Array<{ pieceType: number; sq: number }> = [];
  if (pieceType === 0) return targets;
  const r0 = fromSq >> 4;
  const f0 = fromSq & 15;

  const pushIfEnemy = (r: number, f: number) => {
    if (r < 0 || r >= rows || f < 0 || f >= 16) return;
    const sq = (r << 4) | f;
    const p = b[sq];
    if (p !== 0 && p * moverSide < 0) {
      targets.push({ pieceType: Math.abs(p), sq });
    }
  };

  if (pieceType === 1) {
    const dr = moverSide === 1 ? -1 : 1;
    pushIfEnemy(r0 + dr, f0 - 1);
    pushIfEnemy(r0 + dr, f0 + 1);
  } else if (pieceType === 2) {
    for (const [dr, df] of [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]]) {
      pushIfEnemy(r0 + dr, f0 + df);
    }
  } else if (pieceType === 6) {
    for (let dr = -1; dr <= 1; dr++) {
      for (let df = -1; df <= 1; df++) {
        if (dr !== 0 || df !== 0) pushIfEnemy(r0 + dr, f0 + df);
      }
    }
  } else {
    const dirs =
      pieceType === 3
        ? [[-1, -1], [-1, 1], [1, -1], [1, 1]]
        : pieceType === 4
          ? [[-1, 0], [1, 0], [0, -1], [0, 1]]
          : [[-1, -1], [-1, 1], [1, -1], [1, 1], [-1, 0], [1, 0], [0, -1], [0, 1]];
    for (const [dr, df] of dirs) {
      let r = r0 + dr;
      let f = f0 + df;
      let step = 1;
      while (r >= 0 && r < rows && f >= 0 && f < 16 && step <= maxStep) {
        const sq = (r << 4) | f;
        if (b[sq] !== 0) {
          pushIfEnemy(r, f);
          break;
        }
        r += dr;
        f += df;
        step++;
      }
    }
  }
  return targets;
}

function explainBrilliantWhyBigBoard(
  fenBefore: string,
  playedMove: number,
  moverSide: number,
  sacPieceName: string,
  sacSq: number,
  variant: BigBoardVariant,
  modifiers: GameModifierId[] = [],
  subMovesLeft?: number,
): { shortWhy: string; detailWhy: string } {
  const moverLbl = sideLabel(moverSide);
  const oppLbl = sideLabel(-moverSide);
  const probe = new BigBoardEngine();
  probe.loadFen(fenBefore, variant, undefined, modifiers, subMovesLeft);
  const rows = probe.rows;
  const sacAlg = bigSqToAlg(sacSq, rows);
  if (!probe.makeMove(playedMove)) {
    return {
      shortWhy: `${moverLbl} sacrifices the ${sacPieceName} on ${sacAlg} for a decisive attack.`,
      detailWhy: `${moverLbl} offers the ${sacPieceName} on ${sacAlg} to seize a decisive tactical attack.`,
    };
  }

  // Find opponent's capture of the sacrificed piece (preferring lowest-value capturer)
  const oppLegal = probe.generateLegalMoves();
  const acceptMoves = oppLegal.filter((m) => bigMoveTo(m) === sacSq);
  if (acceptMoves.length === 0) {
    const inCheck = !probe.isNoCheckMode() && probe.isRoyalInCheck(-moverSide);
    return inCheck
      ? {
          shortWhy: `${oppLbl} cannot even take the ${sacPieceName} because ${oppLbl}'s King is in check.`,
          detailWhy: `${moverLbl} leaves the ${sacPieceName} en prise on ${sacAlg}, and ${oppLbl} cannot legally capture it because ${oppLbl}'s King is in check.`,
        }
      : {
          shortWhy: `${oppLbl} cannot legally capture the ${sacPieceName} on ${sacAlg} without exposing the King.`,
          detailWhy: `${moverLbl} places the ${sacPieceName} on ${sacAlg}, where ${oppLbl} cannot legally take it because the would-be capturer is pinned to the King.`,
        };
  }

  acceptMoves.sort(
    (a, b) =>
      (PIECE_VALUES[Math.abs(probe.board[bigMoveFrom(a)])] ?? 999) -
      (PIECE_VALUES[Math.abs(probe.board[bigMoveFrom(b)])] ?? 999),
  );
  const acceptMove = acceptMoves[0];
  const acceptSan = probe.moveToSan(acceptMove);
  probe.makeMove(acceptMove);

  const refBest = probe.searchBestMove(2, 110);
  if (!refBest) {
    return {
      shortWhy: `If ${oppLbl} takes the ${sacPieceName}, ${moverLbl} breaks through decisively.`,
      detailWhy: `If ${oppLbl} takes the ${sacPieceName} on ${sacAlg} (${acceptSan}), ${moverLbl}'s attack breaks straight through.`,
    };
  }

  const pMove = refBest.move;
  const pSan = probe.moveToSan(pMove);
  const pFrom = bigMoveFrom(pMove);
  const pTo = bigMoveTo(pMove);
  const pType = Math.abs(probe.board[pFrom]);
  const pName = PIECE_NAMES_8X8[pType] || 'Piece';
  const pCapType = (bigMoveFlags(pMove) & BIG_FLAG_CAPTURE) !== 0 ? Math.abs(probe.board[pTo]) : 0;
  const pPromo = (pMove >>> 16) & 7;
  const refEval = scoreToEval(refBest.scoreWhite, refBest.mate);

  probe.makeMove(pMove);
  const isImmediateMate =
    probe.isTerminalWin(moverSide) ||
    (!probe.isNoCheckMode() && probe.isRoyalInCheck(-moverSide) && probe.generateLegalMoves().length === 0);

  if (isImmediateMate) {
    return {
      shortWhy: `If ${oppLbl} takes the ${sacPieceName}, ${moverLbl} delivers checkmate with ${pSan}!`,
      detailWhy: `If ${oppLbl} takes the ${sacPieceName} on ${sacAlg} (${acceptSan}), ${moverLbl} delivers immediate checkmate with ${pSan}!`,
    };
  }
  if (refBest.score > BIG_MATE_SCORE - 200) {
    const mNum = refBest.mate ? Math.abs(refBest.mate) : 2;
    return {
      shortWhy: `If ${oppLbl} takes the ${sacPieceName}, ${moverLbl} forces checkmate in ${mNum} with ${pSan}!`,
      detailWhy: `If ${oppLbl} takes the ${sacPieceName} on ${sacAlg} (${acceptSan}), ${moverLbl} forces checkmate in ${mNum} starting with ${pSan}!`,
    };
  }

  const attacked = getDirectAttackedEnemiesBigBoard(probe, pTo, moverSide).filter(
    (t) =>
      t.pieceType === 6 ||
      PIECE_VALUES[t.pieceType] >= 500 ||
      PIECE_VALUES[t.pieceType] > PIECE_VALUES[pType] ||
      (PIECE_VALUES[t.pieceType] >= 320 && !probe.isSquareAttacked(t.sq, -moverSide)),
  );
  if (attacked.length >= 2) {
    const adj = forkCountLabel(attacked);
    const targetNames = attacked
      .slice(0, 4)
      .map((t) => `${PIECE_NAMES_8X8[t.pieceType]} on ${bigSqToAlg(t.sq, rows)}`);
    return {
      shortWhy: `If ${oppLbl} takes the ${sacPieceName}, ${moverLbl} has a ${adj}${pName} fork (${pSan})!`,
      detailWhy: `If ${oppLbl} takes the ${sacPieceName} on ${sacAlg} (${acceptSan}), ${moverLbl} has a ${adj}${pName} fork with ${pSan}, attacking ${oppLbl}'s ${formatListNatural(targetNames)}!`,
    };
  }
  if (pPromo > 0) {
    const promoName = PIECE_NAMES_8X8[pPromo] || 'Queen';
    return {
      shortWhy: `If ${oppLbl} takes the ${sacPieceName}, ${moverLbl} promotes to a ${promoName} with ${pSan}!`,
      detailWhy: `If ${oppLbl} takes the ${sacPieceName} on ${sacAlg} (${acceptSan}), ${moverLbl} promotes a pawn into a ${promoName} with ${pSan}!`,
    };
  }
  if (pCapType >= 4) {
    const capName = PIECE_NAMES_8X8[pCapType];
    return {
      shortWhy: `If ${oppLbl} takes the ${sacPieceName}, ${moverLbl} wins ${oppLbl}'s ${capName} with ${pSan}!`,
      detailWhy: `If ${oppLbl} takes the ${sacPieceName} on ${sacAlg} (${acceptSan}), ${moverLbl} wins ${oppLbl}'s ${capName} on ${bigSqToAlg(pTo, rows)} with ${pSan}!`,
    };
  }
  const givesCheck = !probe.isNoCheckMode() && probe.isRoyalInCheck(-moverSide);
  return {
    shortWhy: `If ${oppLbl} takes the ${sacPieceName}, ${moverLbl} strikes with ${pSan}${givesCheck ? ' with check' : ''} (${formatEvalReadable(refEval)}).`,
    detailWhy: `If ${oppLbl} takes the ${sacPieceName} on ${sacAlg} (${acceptSan}), ${moverLbl} punishes it with ${pSan}${givesCheck ? ', checking the King' : ''} to seize a winning position (${formatEvalReadable(refEval)}).`,
  };
}

// ============================================================================
// CUSTOM PROMPT AI ENGINE (100% CLIENT-SIDE, ZERO API KEY)
// ============================================================================

const PIECE_IDX_TO_SYM: Array<PieceSymbol | null> = [null, 'p', 'n', 'b', 'r', 'q', 'k'];

function selectCustomMoveGeneric<T extends { score: number; scoreWhite: number; mate: number | null; uci: string }>(
  root: T[],
  cfg: CustomBotConfig,
  mateScore: number,
  styleScorer: (cand: T) => number,
  isBookUci?: (uci: string) => boolean,
): T {
  if (root.length === 1) return root[0];
  const best = root[0];
  const bestCp = best.score;
  const bestWp = winProbability(bestCp);

  // 1. Target exact move-rating bands (Inaccuracy, Mistake, Blunder, Excellent, Good, Draw, Worst)
  if (cfg.targetQuality === 'worst') {
    let worst = root[root.length - 1];
    let lowest = Infinity;
    for (const c of root) {
      const s = scaleScoreForNoise(c.score, mateScore) - styleScorer(c) * 0.25;
      if (s < lowest) {
        lowest = s;
        worst = c;
      }
    }
    return worst;
  }

  if (cfg.targetQuality === 'draw') {
    let chosen = best;
    let bestDist = Infinity;
    for (const c of root) {
      let dist = Math.abs(c.scoreWhite);
      if (Math.abs(c.scoreWhite) > mateScore - 200) dist += 100_000;
      dist -= styleScorer(c) * 0.2;
      if (dist < bestDist) {
        bestDist = dist;
        chosen = c;
      }
    }
    return chosen;
  }

  if (
    cfg.targetQuality === 'inaccuracy' ||
    cfg.targetQuality === 'mistake' ||
    cfg.targetQuality === 'blunder' ||
    cfg.targetQuality === 'excellent' ||
    cfg.targetQuality === 'good'
  ) {
    const scored = root.map((c) => {
      const cpLoss = Math.max(0, bestCp - c.score);
      const wpLoss = Math.max(0, bestWp - winProbability(c.score));
      const isMateBlunder = c.score < -mateScore + 200 && bestCp > -mateScore + 200;
      const isMissedMate = bestCp > mateScore - 200 && c.score < mateScore - 200 && c.score > -100;
      const isMissedWin = bestCp >= 280 && c.score < 110 && c.score >= -80;
      const bookPenalty = isBookUci && isBookUci(c.uci) ? 1 : 0;

      let exactMatch = false;
      let fitPenalty = 0;

      if (cfg.targetQuality === 'inaccuracy') {
        // Exact classifier inaccuracy band: not good (wpLoss > 0.06 && cpLoss > 58), wpLoss <= 0.12, not miss/mate-blunder
        exactMatch =
          !isMateBlunder &&
          !isMissedMate &&
          !isMissedWin &&
          bookPenalty === 0 &&
          wpLoss > 0.062 &&
          cpLoss > 60 &&
          wpLoss <= 0.118;
        fitPenalty =
          Math.abs(wpLoss - 0.088) * 1400 +
          Math.abs(Math.min(cpLoss, 260) - 92) * 1.4 +
          (isMateBlunder ? 4000 : 0) +
          (isMissedMate ? 1200 : 0) +
          (isMissedWin ? 500 : 0) +
          (cpLoss <= 58 ? 220 : 0) +
          (wpLoss > 0.12 ? 320 : 0) +
          bookPenalty * 450;
      } else if (cfg.targetQuality === 'mistake') {
        exactMatch = !isMateBlunder && bookPenalty === 0 && wpLoss > 0.122 && wpLoss <= 0.218;
        fitPenalty =
          Math.abs(wpLoss - 0.168) * 1400 +
          (isMateBlunder ? 3500 : 0) +
          (wpLoss <= 0.12 ? 260 : 0) +
          (wpLoss > 0.22 ? 280 : 0) +
          bookPenalty * 450;
      } else if (cfg.targetQuality === 'blunder') {
        exactMatch = bookPenalty === 0 && (wpLoss > 0.225 || cpLoss >= 280);
        fitPenalty =
          (wpLoss <= 0.22 ? (0.25 - wpLoss) * 1800 : Math.abs(wpLoss - 0.36) * 400) +
          (isMateBlunder && root.length > 2 ? 400 : 0) +
          bookPenalty * 450;
      } else if (cfg.targetQuality === 'excellent') {
        exactMatch = !isMateBlunder && bookPenalty === 0 && cpLoss > 8 && cpLoss <= 24 && wpLoss <= 0.024;
        fitPenalty = Math.abs(cpLoss - 16) * 5 + (isMateBlunder ? 4000 : 0) + bookPenalty * 300;
      } else {
        // 'good'
        exactMatch = !isMateBlunder && bookPenalty === 0 && cpLoss > 25 && cpLoss <= 56 && wpLoss <= 0.058;
        fitPenalty = Math.abs(cpLoss - 40) * 4 + (isMateBlunder ? 4000 : 0) + bookPenalty * 300;
      }

      const styleTieBreak = styleScorer(c) * 0.18;
      return {
        cand: c,
        exactMatch,
        rank: (exactMatch ? 1000 : 0) - fitPenalty + styleTieBreak + (Math.random() * 14 - 7),
      };
    });

    scored.sort((a, b) => b.rank - a.rank);
    return scored[0].cand;
  }

  // 2. Elo-calibrated + Personality-guided move selection
  // Strong bots (1600+ Elo) ALWAYS take the fastest forced checkmate
  if (bestCp > mateScore - 200 && cfg.targetElo >= 1600) {
    const fastest = root.filter((r) => r.score >= bestCp);
    let pick = fastest[0];
    let bestStyle = -Infinity;
    for (const c of fastest) {
      const s = styleScorer(c);
      if (s > bestStyle) {
        bestStyle = s;
        pick = c;
      }
    }
    return pick;
  }

  // Map targetElo (100..3600) to search noise sigma and style influence budget
  const elo = Math.max(100, Math.min(3600, cfg.targetElo));
  let sigmaCp = 0;
  let styleScale = 0.25;
  let maxStyleCpDrop = 65;

  if (elo >= 3200) {
    sigmaCp = 0;
    styleScale = 0.22;
    maxStyleCpDrop = 50;
  } else if (elo >= 2800) {
    sigmaCp = 4;
    styleScale = 0.30;
    maxStyleCpDrop = 85;
  } else if (elo >= 2400) {
    sigmaCp = 12;
    styleScale = 0.38;
    maxStyleCpDrop = 115;
  } else if (elo >= 2000) {
    sigmaCp = 28;
    styleScale = 0.48;
    maxStyleCpDrop = 155;
  } else if (elo >= 1500) {
    sigmaCp = 65;
    styleScale = 0.62;
    maxStyleCpDrop = 220;
  } else if (elo >= 1000) {
    sigmaCp = 145;
    styleScale = 0.78;
    maxStyleCpDrop = 320;
  } else if (elo >= 500) {
    sigmaCp = 280;
    styleScale = 0.9;
    maxStyleCpDrop = 500;
  } else {
    sigmaCp = 460;
    styleScale = 1.0;
    maxStyleCpDrop = 900;
  }

  // If user asked for "protect at all cost" or "obsessed", allow slightly more leeway to honor the directive
  const maxProtect = Math.max(
    cfg.pieces.p.protect,
    cfg.pieces.n.protect,
    cfg.pieces.b.protect,
    cfg.pieces.r.protect,
    cfg.pieces.q.protect,
  );
  if (maxProtect >= 2.2) {
    maxStyleCpDrop += 45;
  }

  let bestCand = best;
  let bestCombined = -Infinity;

  for (const cand of root) {
    const baseEval = scaleScoreForNoise(cand.score, mateScore);
    const cpDrop = Math.max(0, bestCp - cand.score);

    // High-Elo guard: don't let style bonuses cause a 2400+ Elo bot to hang a full piece or walk into mate
    if (elo >= 2000 && cand.score < -mateScore + 200 && bestCp > -mateScore + 200) {
      continue;
    }

    const rawStyle = styleScorer(cand);
    const scaledStyle =
      cpDrop <= maxStyleCpDrop
        ? rawStyle * styleScale
        : Math.min(0, rawStyle * styleScale * 0.35);

    const noise = sigmaCp > 0 ? gaussianRandom() * sigmaCp : 0;
    const total = baseEval + scaledStyle + noise;

    if (total > bestCombined) {
      bestCombined = total;
      bestCand = cand;
    }
  }

  return bestCand;
}

/** Counts direct forks & 1-move-ahead fork setups created by a piece resting on `sq` on an 8x8 board */
function evaluateForkThreat8x8(
  engine: FastChessEngine,
  sq: number,
  moverSide: number,
): { directTargets: number; directValue: number; setupTargets: number; isKnight: boolean } {
  const b = engine.board;
  const pieceType = Math.abs(b[sq]);
  const moverVal = PIECE_VALUES[pieceType] ?? 100;
  const isKnight = pieceType === 2;

  const isValuableTarget = (tType: number, tSq: number): boolean => {
    if (tType === 6) return true;
    const tVal = PIECE_VALUES[tType] ?? 0;
    if (tVal >= 500) return true;
    if (tVal > moverVal) return true;
    if (tVal >= 320 && !engine.isSquareAttacked(tSq, -moverSide)) return true;
    return false;
  };

  // 1. Direct fork right now from `sq`
  const directList = getDirectAttackedEnemies8x8(engine, sq, moverSide);
  let directTargets = 0;
  let directValue = 0;
  for (const t of directList) {
    if (isValuableTarget(t.pieceType, t.sq)) {
      directTargets++;
      directValue += t.pieceType === 6 ? 1000 : PIECE_VALUES[t.pieceType];
    }
  }

  // 2. 1-move-ahead fork setup (especially deadly for Knights!)
  let setupTargets = 0;
  if (isKnight) {
    const kDirs = [-33, -31, -18, -14, 14, 18, 31, 33];
    const oppPawn = moverSide === 1 ? -1 : 1;
    const oppPawnAttOff = moverSide === 1 ? -16 : 16; // enemy pawn sitting at sq2 + oppPawnAttOff +/- 1 attacks sq2
    for (const d of kDirs) {
      const sq2 = sq + d;
      if ((sq2 & 0x88) !== 0) continue;
      // Can't land on own piece
      if (b[sq2] !== 0 && b[sq2] * moverSide > 0) continue;
      // Skip if trivially controlled by an enemy pawn
      const pL = sq2 + oppPawnAttOff - 1;
      const pR = sq2 + oppPawnAttOff + 1;
      if (((pL & 0x88) === 0 && b[pL] === oppPawn) || ((pR & 0x88) === 0 && b[pR] === oppPawn)) {
        continue;
      }
      // Count valuable enemy pieces forked from sq2
      let forkedFromSq2 = 0;
      for (const d2 of kDirs) {
        const tSq = sq2 + d2;
        if ((tSq & 0x88) !== 0 || tSq === sq) continue;
        const tp = b[tSq];
        if (tp !== 0 && tp * moverSide < 0) {
          const tType = Math.abs(tp);
          if (tType === 6 || tType === 5 || tType === 4 || (tType >= 2 && !engine.isSquareAttacked(tSq, -moverSide))) {
            forkedFromSq2++;
          }
        }
      }
      if (forkedFromSq2 >= 2) {
        setupTargets = Math.max(setupTargets, forkedFromSq2);
      }
    }
  }

  return { directTargets, directValue, setupTargets, isKnight };
}

function chooseCustomBotMove8x8(
  engine: FastChessEngine,
  fen: string,
  v8: Standard8x8Variant,
  cfg: CustomBotConfig,
  seenPositions: Map<string, number>,
  historyFens?: string[],
  modifiers: GameModifierId[] = [],
  extraDepth: number = 0,
): BotMoveResponse | null {
  const side = engine.turn;
  const isDouble = modifiers.includes('double-move');

  // Optional illegal move chaos ONLY when explicitly requested in the prompt
  if (cfg.cheatChance > 0 && !isDouble && Math.random() < cfg.cheatChance) {
    const cheat = generateCheatMove(fen, seenPositions, v8, modifiers);
    if (cheat) {
      engine.loadFen(cheat.fenAfter, historyFens, v8, modifiers);
      const evalTop = engine.searchBestMove(3, 140);
      cheat.evalAfter = evalTop
        ? scoreToEval(evalTop.scoreWhite, evalTop.mate)
        : { cp: engine.evaluate() * engine.turn, mate: null };
      return cheat;
    }
  }

  // Search depth calibrated to target quality or target Elo
  let depth = 3 + extraDepth;
  let budgetMs = 260;
  if (
    cfg.targetQuality === 'inaccuracy' ||
    cfg.targetQuality === 'mistake' ||
    cfg.targetQuality === 'blunder' ||
    cfg.targetQuality === 'excellent' ||
    cfg.targetQuality === 'good'
  ) {
    // Match analyzeAndClassifyMove's exact search depth/budget so move ratings align!
    depth = 4;
    budgetMs = 240;
  } else if (cfg.targetQuality === 'brilliant' || cfg.targetQuality === 'best' || cfg.targetElo >= 2800) {
    depth = 4 + extraDepth;
    budgetMs = 420;
  } else if (cfg.targetElo >= 2200) {
    depth = 4 + extraDepth;
    budgetMs = 340;
  } else if (cfg.targetElo >= 1400) {
    depth = 3 + extraDepth;
    budgetMs = 210;
  } else if (cfg.targetElo >= 800) {
    depth = 2;
    budgetMs = 135;
  } else {
    depth = 1;
    budgetMs = 80;
  }

  const rawRoot = engine.searchAllRootMoves(depth, budgetMs);
  if (rawRoot.length === 0) return null;
  const root =
    cfg.targetQuality === 'draw' ? rawRoot : filterRepetitionMoves8x8(engine, rawRoot, seenPositions, 'custom-ai');

  // Snapshot threatened friendly protected pieces BEFORE the move
  const protectedThreatBefore = new Map<number, { pieceType: number; weight: number }>();
  const hasAnyProtection = (['p', 'n', 'b', 'r', 'q'] as PieceSymbol[]).some((s) => cfg.pieces[s].protect > 0);
  if (hasAnyProtection) {
    for (let r = 0; r < 8; r++) {
      for (let f = 0; f < 8; f++) {
        const sq = (r << 4) | f;
        const p = engine.board[sq];
        if (p === 0 || p * side <= 0) continue;
        const pType = Math.abs(p);
        const sym = PIECE_IDX_TO_SYM[pType];
        if (!sym || cfg.pieces[sym].protect <= 0) continue;
        const att = findLowestAttacker8x8(engine, sq, -side);
        if (!att) continue;
        const defended = engine.isSquareAttacked(sq, side);
        const attVal = PIECE_VALUES[att.pieceType];
        const myVal = PIECE_VALUES[pType];
        if (!defended || attVal < myVal || (cfg.pieces[sym].protect >= 2.0 && attVal <= myVal)) {
          protectedThreatBefore.set(sq, { pieceType: pType, weight: cfg.pieces[sym].protect });
        }
      }
    }
  }

  const enemyKingSq = side === 1 ? engine.bkSq : engine.wkSq;
  const ekR = enemyKingSq >= 0 ? enemyKingSq >> 4 : 3;
  const ekF = enemyKingSq >= 0 ? enemyKingSq & 7 : 4;
  const ownBackRank = side === 1 ? 7 : 0;

  const isBookUci =
    v8 === 'standard' && modifiers.length === 0
      ? (uci: string) => isBookMove(fen, uci).isBook
      : undefined;

  const scoreCandidateStyle = (cand: RootMoveEval): number => {
    let bonus = 0;
    const fromSq = moveFrom(cand.move);
    const toSq = moveTo(cand.move);
    const flags = moveFlags(cand.move);
    const promo = movePromo(cand.move);
    const isCastle = (flags & (FLAG_CASTLE | FLAG_QCASTLE | FLAG_ADJ_CASTLE)) !== 0;
    const isCap = (flags & (FLAG_CAPTURE | FLAG_EP)) !== 0;

    const rawPiece = engine.board[fromSq];
    const movedType = Math.abs(rawPiece);
    const movedSym = PIECE_IDX_TO_SYM[movedType];
    const capType = (flags & FLAG_EP) !== 0 ? 1 : isCap ? Math.abs(engine.board[toSq]) : 0;
    const capSym = PIECE_IDX_TO_SYM[capType];
    const isRQCustom = engine.hasMod('queen-is-royal');
    const movedVal = (isRQCustom && movedType === 6 ? 160 : PIECE_VALUES[movedType]) || 100;
    const capVal = (isRQCustom && capType === 6 ? 160 : PIECE_VALUES[capType]) || 0;

    // 1. Favorite piece preference & development
    if (movedSym) {
      const pw = cfg.pieces[movedSym];
      if (pw.favorite !== 0) {
        bonus += pw.favorite * 36;
        const fromR = fromSq >> 4;
        const toR = toSq >> 4;
        const toF = toSq & 7;
        // Developing favored minor/major piece off back rank
        if (movedType >= 2 && movedType <= 5 && fromR === ownBackRank && toR !== ownBackRank) {
          bonus += pw.favorite * 42;
        }
        // Advancing favored piece toward active central ranks
        const forwardProgress = side === 1 ? fromR - toR : toR - fromR;
        if (forwardProgress > 0) {
          bonus += pw.favorite * Math.min(28, forwardProgress * 12);
        }
        // Knight/minor outpost in center (files c-f, ranks 4-6 for White / 3-5 for Black)
        if (movedType === 2 && toF >= 2 && toF <= 5 && toR >= 2 && toR <= 5) {
          bonus += pw.favorite * 34;
        }
      }
    }

    // 2. Enemy piece hunting
    if (capSym && isCap && cfg.pieces[capSym].huntEnemy > 0) {
      bonus += cfg.pieces[capSym].huntEnemy * 165;
    }

    // 3. Castling preference / Bongcloud king walk
    if (isCastle) {
      bonus += cfg.castlingPreference * 130;
    } else if (movedType === 6 && cfg.castlingPreference <= -1.2) {
      const forward = side === 1 ? (fromSq >> 4) - (toSq >> 4) : (toSq >> 4) - (fromSq >> 4);
      if (forward > 0) bonus += 125;
    }

    // 4. Trade preference
    if (isCap && cfg.tradePreference !== 0) {
      bonus += cfg.tradePreference * 42;
    }

    // 5. Center control vs rim/flank
    if (cfg.centerControl !== 0) {
      const toR = toSq >> 4;
      const toF = toSq & 7;
      const distFromCenter = Math.abs(toR - 3.5) + Math.abs(toF - 3.5);
      if (cfg.centerControl > 0) {
        bonus += cfg.centerControl * Math.max(0, 4 - distFromCenter) * 14;
      } else {
        bonus += Math.abs(cfg.centerControl) * distFromCenter * 14;
      }
    }

    // 6. Pawn promotion & underpromotion
    if (promo > 0 && cfg.promotionGreed > 0) {
      bonus += cfg.promotionGreed * 90;
      if (cfg.preferUnderpromoKnight && promo === 2) {
        bonus += 240;
      }
    } else if (movedType === 1 && cfg.promotionGreed > 0) {
      const advance = side === 1 ? 7 - (toSq >> 4) : toSq >> 4;
      bonus += cfg.promotionGreed * advance * 8;
    }

    // 7. Post-move board evaluation: forks, checks, sacrifices, protected-piece safety!
    if (engine.makeMove(cand.move)) {
      const destSq = isCastle ? (side === 1 ? engine.wkSq : engine.bkSq) : toSq;

      // 7a. Checks & king proximity
      const givesCheck = engine.isRoyalInCheck(-side);
      if (givesCheck) {
        bonus += cfg.checkWeight * 125 + Math.max(0, cfg.aggression) * 45;
      }

      if (cfg.aggression !== 0 && !isCastle) {
        const distBefore = Math.abs((fromSq >> 4) - ekR) + Math.abs((fromSq & 7) - ekF);
        const distAfter = Math.abs((destSq >> 4) - ekR) + Math.abs((destSq & 7) - ekF);
        if (cfg.aggression > 0 && distAfter < distBefore) {
          bonus += cfg.aggression * (distBefore - distAfter) * 18;
        } else if (cfg.aggression < 0 && distAfter > distBefore) {
          bonus += Math.abs(cfg.aggression) * 14;
        }
      }

      // 7b. Knight / piece pawn-supported outpost bonus
      if (movedType === 2 && cfg.pieces.n.favorite > 0) {
        const pawnSupportOff = side === 1 ? 16 : -16;
        const myPawn = side === 1 ? 1 : -1;
        const sL = destSq + pawnSupportOff - 1;
        const sR = destSq + pawnSupportOff + 1;
        const supportedByPawn =
          ((sL & 0x88) === 0 && engine.board[sL] === myPawn) ||
          ((sR & 0x88) === 0 && engine.board[sR] === myPawn);
        if (supportedByPawn) {
          bonus += cfg.pieces.n.favorite * 52;
        }
      }

      // 7c. Direct Forks & 2-Ply Fork Setups (especially devious Knight forks!)
      if (cfg.forkWeight > 0 || (movedSym && cfg.pieces[movedSym].favorite >= 1.5)) {
        const effectiveForkW = Math.max(cfg.forkWeight, movedSym ? cfg.pieces[movedSym].favorite * 0.6 : 0);
        const forkInfo = evaluateForkThreat8x8(engine, destSq, side);
        const att = findLowestAttacker8x8(engine, destSq, -side);
        const defended = engine.isSquareAttacked(destSq, side);
        const safeLanding = !att || (defended && PIECE_VALUES[att.pieceType] >= movedVal);

        if (forkInfo.directTargets >= 2) {
          const knightMult = forkInfo.isKnight ? 1.45 : 1.0;
          const safetyMult = safeLanding ? 1.0 : 0.45;
          bonus += effectiveForkW * (150 + Math.min(180, forkInfo.directValue * 0.12)) * knightMult * safetyMult;
        } else if (forkInfo.setupTargets >= 2 && safeLanding) {
          bonus += effectiveForkW * (forkInfo.isKnight ? 115 : 70);
        }
      }

      // 7d. Direct threats on hunted enemy pieces
      const attackedEnemies = getDirectAttackedEnemies8x8(engine, destSq, side);
      for (const t of attackedEnemies) {
        const tSym = PIECE_IDX_TO_SYM[t.pieceType];
        if (tSym && cfg.pieces[tSym].huntEnemy > 0) {
          bonus += cfg.pieces[tSym].huntEnemy * 68;
        }
      }

      // 7e. Sacrifices & Brilliant style
      const landingAtt = findLowestAttacker8x8(engine, destSq, -side);
      const isRiskyLanding = landingAtt !== null && movedVal > capVal && movedVal >= 300;
      if (isRiskyLanding) {
        const sacW =
          (movedSym ? cfg.pieces[movedSym].sacrifice : 0) +
          (cfg.targetQuality === 'brilliant' ? 2.0 : 0);
        if (sacW > 0 && cand.score >= root[0].score - 65 && cand.score >= -80) {
          bonus += sacW * (145 + (givesCheck ? 55 : 0));
        }
      }

      // 7f. Protected-Piece Rescue & Safety Enforcement ("protect their knights at all cost")
      if (hasAnyProtection) {
        // Did we rescue a previously threatened protected piece?
        const wasThreatened = protectedThreatBefore.get(fromSq);
        if (wasThreatened) {
          const newAtt = findLowestAttacker8x8(engine, destSq, -side);
          const newDef = engine.isSquareAttacked(destSq, side);
          const safeNow =
            !newAtt ||
            (wasThreatened.weight < 2.0 && newDef && PIECE_VALUES[newAtt.pieceType] >= movedVal) ||
            (newDef && PIECE_VALUES[newAtt.pieceType] > movedVal);
          if (safeNow) {
            bonus += wasThreatened.weight * 210;
          }
        }

        // Check EVERY friendly protected piece after our move
        for (let r = 0; r < 8; r++) {
          for (let f = 0; f < 8; f++) {
            const sq = (r << 4) | f;
            const p = engine.board[sq];
            if (p === 0 || p * side <= 0) continue;
            const pType = Math.abs(p);
            const sym = PIECE_IDX_TO_SYM[pType];
            if (!sym || cfg.pieces[sym].protect <= 0) continue;
            const pw = cfg.pieces[sym].protect;
            const att = findLowestAttacker8x8(engine, sq, -side);
            if (!att) {
              // If this OTHER protected piece was threatened before and is now safe, reward the defense/block!
              if (sq !== destSq && protectedThreatBefore.has(sq)) {
                bonus += pw * 150;
              }
              continue;
            }
            const defended = engine.isSquareAttacked(sq, side);
            const attVal = PIECE_VALUES[att.pieceType];
            const myVal = PIECE_VALUES[pType];
            if (!defended) {
              bonus -= pw * 310;
            } else if (attVal < myVal) {
              bonus -= pw * 240;
            } else if (pw >= 2.0 && attVal <= myVal) {
              // "At all cost": even an equal trade (e.g., bishop/knight taking our knight) is penalized!
              bonus -= pw * 135;
            }
          }
        }
      }

      engine.popRepetition();
      engine.unmakeMove(cand.move);
    }

    return bonus;
  };

  const chosen = selectCustomMoveGeneric(root, cfg, MATE_SCORE, scoreCandidateStyle, isBookUci);
  return { kind: 'normal', uci: chosen.uci, evalAfter: scoreToEval(chosen.scoreWhite, chosen.mate) };
}

// ============================================================================
// MAIN BOT MOVE DISPATCHER (ALL BOTS × ALL 7 VARIANTS × ALL 12 MODIFIERS)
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
  customConfig?: CustomBotConfig,
  fwEngine?: FourWayEngine,
): BotMoveResponse | null {
  if (variant === 'fourway') {
    const fw = fwEngine ?? new FourWayEngine();
    return chooseFourWayBotMove(fw, fen, botId, modifiers, customConfig);
  }
  if (variant === 'tinyhouse') {
    const th = thEngine ?? new TinyhouseEngine();
    return chooseTinyhouseBotMove(th, fen, botId, historyFens, modifiers, subMovesLeft, customConfig);
  }
  if (isBigBoardVariant(variant)) {
    const big = bigEngine ?? new BigBoardEngine();
    return chooseBigBoardBotMove(big, fen, variant, botId, historyFens, modifiers, subMovesLeft, customConfig);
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

  if (bookOptions.length > 0 && botId !== 'cheat-gpt' && botId !== 'custom-ai') {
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

    case 'custom-ai': {
      const cfg = customConfig ?? compileCustomBotPrompt(DEFAULT_CUSTOM_BOT_PROMPT);
      // Only use opening book if the custom prompt has no special move-1 style or quality target
      if (bookOptions.length > 0 && !cfg.skipBook && cfg.targetElo >= 1600 && Math.random() < 0.7) {
        const sorted = [...bookOptions].sort((a, b) => b.weight - a.weight);
        const pick = sorted[0];
        return { kind: 'normal', uci: pick.uci, evalAfter: { cp: side === 1 ? 15 : 10, mate: null } };
      }
      return chooseCustomBotMove8x8(engine, fen, v8, cfg, seenPositions, historyFens, modifiers, extraDepth);
    }
  }
}

// ============================================================================
// BOARD-GROUNDED MOVE CLASSIFICATION & EXPLANATIONS (ALL 5 VARIANTS)
// ============================================================================

export interface MoveAnalysisResult {
  classification: MoveClassification;
  evalBefore?: EvalScore;
  evalAfter: EvalScore;
  bestMoveSan?: string;
  openingName?: string;
  comment: string;
  detailedExplanation: string;
  pvSan?: string[];
}

function formatEvalReadable(ev: EvalScore): string {
  if (ev.mate !== null) {
    if (ev.mate === 0) return 'Checkmate';
    return `${ev.mate > 0 ? 'White' : 'Black'} wins in ${Math.abs(ev.mate)}`;
  }
  const pawns = ev.cp / 100;
  if (Math.abs(pawns) < 0.25) return '0.0 (equal)';
  return `${pawns > 0 ? '+' : ''}${pawns.toFixed(1)}`;
}

/** Describes what a specific move does on an 8x8 board using exact piece names, squares, and active modifiers */
function describe8x8MoveOnBoard(
  fen: string,
  uci: string,
  variant: Standard8x8Variant,
  modifiers: GameModifierId[] = [],
  subMovesLeft?: number,
): {
  san: string;
  moverSide: number;
  pieceName: string;
  fromSq: string;
  toSq: string;
  capturedName: string | null;
  promoName: string | null;
  echoMorphedTo: string | null;
  isCastle: boolean;
  isAdjCastle: boolean;
  movedOpponent: boolean;
  givesCheck: boolean;
  isCheckmate: boolean;
  terminalWinReason: 'king-captured' | 'extinction' | 'queen-trapped' | null;
  forkTargets: string[];
  actionPhrase: string;
} {
  const probe = new FastChessEngine();
  probe.loadFen(fen, undefined, variant, modifiers, subMovesLeft);
  const moverSide = probe.turn;
  const moverLbl = sideLabel(moverSide);
  const oppLbl = sideLabel(-moverSide);
  const legal = probe.generateLegalMoves();
  const matched = legal.find((m) => moveToUci(m, variant) === uci);

  if (!matched) {
    return {
      san: uci,
      moverSide,
      pieceName: 'piece',
      fromSq: uci.slice(0, 2),
      toSq: uci.slice(2, 4),
      capturedName: null,
      promoName: null,
      echoMorphedTo: null,
      isCastle: false,
      isAdjCastle: false,
      movedOpponent: false,
      givesCheck: false,
      isCheckmate: false,
      terminalWinReason: null,
      forkTargets: [],
      actionPhrase: `${moverLbl} plays ${uci}`,
    };
  }

  const san = probe.moveToSan(matched);
  const from = moveFrom(matched);
  const to = moveTo(matched);
  const flags = moveFlags(matched);
  const promo = movePromo(matched);
  const isAdjCastle = (flags & FLAG_ADJ_CASTLE) !== 0;
  const isQCastle = (flags & FLAG_QCASTLE) !== 0;
  const isCastle = (flags & FLAG_CASTLE) !== 0;
  const isEp = (flags & FLAG_EP) !== 0;
  const isCap = (flags & FLAG_CAPTURE) !== 0;
  const rawPiece = probe.board[from];
  const movedOpponent = rawPiece !== 0 && (rawPiece > 0 ? 1 : -1) !== moverSide;
  const pieceType = Math.abs(rawPiece);
  const capType = isCastle || isQCastle || isAdjCastle ? 0 : isEp ? 1 : isCap ? Math.abs(probe.board[to]) : 0;

  const pieceName = PIECE_NAMES_8X8[pieceType] || 'Piece';
  const fromSq = sqToAlg(from);
  const capturedName = capType ? PIECE_NAMES_8X8[capType] : null;
  const promoName = promo ? PIECE_NAMES_8X8[promo] : null;

  probe.makeMove(matched);
  const destSqNum = resolveMoveDest8x8(probe, from, to, flags, moverSide);
  const toSq = sqToAlg(destSqNum);
  const afterPieceType = Math.abs(probe.board[destSqNum]);
  const echoMorphedTo =
    variant === 'echo' && isCap && pieceType !== 6 && capType !== 6 && afterPieceType !== pieceType
      ? PIECE_NAMES_8X8[afterPieceType]
      : null;

  let terminalWinReason: 'king-captured' | 'extinction' | 'queen-trapped' | null = null;
  if (probe.hasMod('capture-king') && probe.isTerminalWin(moverSide)) {
    terminalWinReason = 'king-captured';
  } else if (probe.hasMod('extinction') && probe.isTerminalWin(moverSide)) {
    terminalWinReason = 'extinction';
  }

  const isRQ = probe.hasMod('queen-is-royal');
  const givesCheck = !probe.isNoCheckMode() && probe.isRoyalInCheck(-moverSide);
  const oppHasNoMoves = probe.turn !== moverSide && probe.generateLegalMoves().length === 0;
  const isCheckmate = givesCheck && oppHasNoMoves && !isRQ && probe.isKingAttacked(-moverSide);
  if (!terminalWinReason && givesCheck && oppHasNoMoves && isRQ && probe.isRoyalQueenAttacked(-moverSide)) {
    terminalWinReason = 'queen-trapped';
  }

  const forkTargets: string[] = [];
  if (!isCastle && !isQCastle && !isAdjCastle && !movedOpponent) {
    const moverVal = pieceVal8x8(afterPieceType, isRQ) || 100;
    const attacked = getDirectAttackedEnemies8x8(probe, destSqNum, moverSide);
    for (const t of attacked) {
      const tVal = pieceVal8x8(t.pieceType, isRQ);
      const isRoyalTarget = isRQ ? t.pieceType === 5 : t.pieceType === 6;
      if (isRoyalTarget || (tVal >= 320 && (tVal > moverVal || tVal >= 500 || !probe.isSquareAttacked(t.sq, -moverSide)))) {
        forkTargets.push(`${oppLbl}'s ${PIECE_NAMES_8X8[t.pieceType]} on ${sqToAlg(t.sq)}`);
      }
    }
  }

  let actionPhrase = `${moverLbl}'s ${pieceName} moves from ${fromSq} to ${toSq}`;
  if (movedOpponent) {
    actionPhrase = capturedName
      ? `${moverLbl} takes control of ${oppLbl}'s ${pieceName} on ${fromSq} and moves it to ${toSq} (capturing ${moverLbl}'s ${capturedName})`
      : `${moverLbl} takes control of ${oppLbl}'s ${pieceName} on ${fromSq} and moves it to ${toSq}`;
  } else if (isAdjCastle) {
    actionPhrase = `${moverLbl} executes a Swap Castle (${san}), switching the ${pieceName} on ${fromSq} with the adjacent Rook on ${toSq}`;
  } else if (isQCastle) {
    actionPhrase =
      san.startsWith('Q-O-O-O')
        ? `${moverLbl} castles the Royal Queen queenside (${san}), tucking the Queen onto ${toSq} and activating the Rook`
        : `${moverLbl} castles the Royal Queen kingside (${san}), moving the Queen to ${toSq} and activating the Rook`;
  } else if (isCastle) {
    actionPhrase =
      san.startsWith('O-O-O')
        ? `${moverLbl} castles queenside (${san}), moving the King to ${toSq} and activating the Rook`
        : `${moverLbl} castles kingside (${san}), tucking the King onto ${toSq} and activating the Rook`;
  } else if (echoMorphedTo && capturedName) {
    const direction = PIECE_VALUES[afterPieceType] > PIECE_VALUES[pieceType] ? 'transforming up into' : 'morphing into';
    actionPhrase = `${moverLbl}'s ${pieceName} on ${fromSq} captures ${oppLbl}'s ${capturedName} on ${toSq}, ${direction} a ${moverLbl} ${echoMorphedTo}`;
  } else if (promoName && pieceType === 3) {
    actionPhrase = capturedName
      ? `${moverLbl}'s Bishop on ${fromSq} captures ${oppLbl}'s ${capturedName} on ${toSq} and ascends into a ${promoName}`
      : `${moverLbl}'s Bishop reaches the back rank on ${toSq} and ascends into a ${promoName}`;
  } else if (promoName && capturedName) {
    actionPhrase = `${moverLbl}'s Pawn on ${fromSq} captures ${oppLbl}'s ${capturedName} on ${toSq} and promotes into a ${promoName}`;
  } else if (promoName) {
    actionPhrase = `${moverLbl}'s Pawn advances from ${fromSq} to ${toSq} and promotes into a ${promoName}`;
  } else if (capturedName) {
    actionPhrase = `${moverLbl}'s ${pieceName} on ${fromSq} captures ${oppLbl}'s ${capturedName} on ${toSq}`;
  }

  if (givesCheck && !isCheckmate && !terminalWinReason) {
    actionPhrase += isRQ && probe.isRoyalQueenAttacked(-moverSide)
      ? `, checking ${oppLbl}'s Royal Queen`
      : ' with check';
  }

  return {
    san,
    moverSide,
    pieceName,
    fromSq,
    toSq,
    capturedName,
    promoName,
    echoMorphedTo,
    isCastle: isCastle || isQCastle,
    isAdjCastle,
    movedOpponent,
    givesCheck,
    isCheckmate,
    terminalWinReason,
    forkTargets,
    actionPhrase,
  };
}

/** Converts an 8x8 UCI PV into SAN lines & detects the mating square without chess.js */
function uciLineToSan8x8(
  startFen: string,
  uciMoves: string[],
  variant: Standard8x8Variant,
  modifiers: GameModifierId[] = [],
  subMovesLeft?: number,
): { sanLine: string[]; mateSquare: string | null; firstReplyDetail: string | null } {
  const sanLine: string[] = [];
  let mateSquare: string | null = null;
  let firstReplyDetail: string | null = null;

  const probe = new FastChessEngine();
  probe.loadFen(startFen, undefined, variant, modifiers, subMovesLeft);

  for (let idx = 0; idx < uciMoves.length; idx++) {
    const u = uciMoves[idx];
    const legal = probe.generateLegalMoves();
    const m = legal.find((lm) => moveToUci(lm, variant) === u);
    if (!m) break;

    if (idx === 0) {
      const repSide = probe.turn;
      const repLbl = sideLabel(repSide);
      const victimLbl = sideLabel(-repSide);
      const f = moveFrom(m);
      const t = moveTo(m);
      const fl = moveFlags(m);
      const pType = Math.abs(probe.board[f]);
      const capType = (fl & FLAG_EP) !== 0 ? 1 : (fl & FLAG_CAPTURE) !== 0 ? Math.abs(probe.board[t]) : 0;
      const san0 = probe.moveToSan(m);
      if (capType > 0) {
        firstReplyDetail = `${repLbl}'s ${PIECE_NAMES_8X8[pType]} on ${sqToAlg(f)} can capture ${victimLbl}'s ${PIECE_NAMES_8X8[capType]} on ${sqToAlg(t)} (${san0})`;
      } else {
        firstReplyDetail = `${repLbl} can strike back with ${san0} (${PIECE_NAMES_8X8[pType]} to ${sqToAlg(t)})`;
      }
    }

    const san = probe.moveToSan(m);
    sanLine.push(san);
    probe.makeMove(m);

    if (probe.isTerminalLoss(probe.turn) || (!probe.isNoCheckMode() && probe.isRoyalInCheck(probe.turn) && probe.generateLegalMoves().length === 0)) {
      const destSq = resolveMoveDest8x8(probe, moveFrom(m), moveTo(m), moveFlags(m), -probe.turn);
      mateSquare = sqToAlg(destSq);
      break;
    }
  }

  return { sanLine, mateSquare, firstReplyDetail };
}

/** Finds any newly hanging piece of `moverSide` left undefended/attacked on `fenAfter` */
function findExposedPieceOnBoard8x8(
  fenAfter: string,
  moverSide: number,
  variant: Standard8x8Variant,
  modifiers: GameModifierId[] = [],
): string | null {
  const probe = new FastChessEngine();
  probe.loadFen(fenAfter, undefined, variant, modifiers);
  const isRQ = probe.hasMod('queen-is-royal');
  const moverLbl = sideLabel(moverSide);
  const oppLbl = sideLabel(-moverSide);
  let worstHanging: { val: number; text: string } | null = null;

  for (let r = 0; r < 8; r++) {
    for (let f = 0; f < 8; f++) {
      const sq = (r << 4) | f;
      const p = probe.board[sq];
      if (p === 0 || p * moverSide <= 0) continue;
      const pType = Math.abs(p);
      if (pType === 6 && !probe.isNoCheckMode() && !isRQ) continue;
      if (pType === 5 && isRQ) continue;
      const val = pType === 6 ? (isRQ ? 160 : 1200) : PIECE_VALUES[pType];
      const att = findLowestAttacker8x8(probe, sq, -moverSide);
      if (!att) continue;
      const attVal = pieceVal8x8(att.pieceType, isRQ);
      const defended = probe.isSquareAttacked(sq, moverSide);
      if ((!defended && val >= 320) || attVal < val - 150) {
        const netRisk = defended ? val - attVal : val;
        if (!worstHanging || netRisk > worstHanging.val) {
          worstHanging = {
            val: netRisk,
            text: `leaving ${moverLbl}'s ${PIECE_NAMES_8X8[pType]} on ${sqToAlg(sq)} vulnerable to ${oppLbl}'s ${PIECE_NAMES_8X8[att.pieceType]} on ${sqToAlg(att.sq)}`,
          };
        }
      }
    }
  }
  return worstHanging?.text ?? null;
}

// ============================================================================
// TINY HOUSE 4x4 MOVE CLASSIFICATION & BOARD-GROUNDED EXPLANATIONS
// ============================================================================

function explainBrilliantWhyTinyhouse(
  fenBefore: string,
  playedMove: number,
  moverSide: number,
  sacPieceName: string,
  sacSqAlg: string,
  modifiers: GameModifierId[] = [],
  subMovesLeft?: number,
): { shortWhy: string; detailWhy: string } {
  const moverLbl = sideLabel(moverSide);
  const oppLbl = sideLabel(-moverSide);
  const probe = new TinyhouseEngine();
  probe.loadFen(fenBefore, undefined, modifiers, subMovesLeft);

  if (!probe.makeMove(playedMove)) {
    return {
      shortWhy: `${moverLbl} sacrifices the ${sacPieceName} on ${sacSqAlg} for a decisive attack.`,
      detailWhy: `${moverLbl} offers the ${sacPieceName} on ${sacSqAlg} to unleash a decisive tactical strike.`,
    };
  }

  const oppLegal = probe.generateLegalMoves();
  const acceptMoves = oppLegal.filter((m) => !thMoveIsDrop(m) && thSqToAlg(thMoveTo(m)) === sacSqAlg);
  if (acceptMoves.length === 0) {
    const inCheck = !probe.isNoCheckMode() && probe.isInCheck(-moverSide);
    return inCheck
      ? {
          shortWhy: `${oppLbl} cannot even take the ${sacPieceName} because ${oppLbl}'s King is in check.`,
          detailWhy: `${moverLbl} leaves the ${sacPieceName} en prise on ${sacSqAlg}, and ${oppLbl} cannot legally take it because ${oppLbl}'s King is in check.`,
        }
      : {
          shortWhy: `${oppLbl} cannot legally capture the ${sacPieceName} on ${sacSqAlg} without exposing the King.`,
          detailWhy: `${moverLbl} places the ${sacPieceName} on ${sacSqAlg}, where ${oppLbl} cannot legally capture it because the would-be capturer is pinned to the King.`,
        };
  }

  acceptMoves.sort((a, b) => {
    const tA = Math.abs(probe.board[thMoveFrom(a)]);
    const tB = Math.abs(probe.board[thMoveFrom(b)]);
    const vA = tA === 5 ? 20000 : (TH_BOARD_VALUE[tA] ?? 999);
    const vB = tB === 5 ? 20000 : (TH_BOARD_VALUE[tB] ?? 999);
    return vA - vB;
  });
  const acceptMove = acceptMoves[0];
  const acceptSan = probe.moveToSan(acceptMove);
  probe.makeMove(acceptMove);

  const refBest = probe.searchAllRootMoves(4, 90)[0];
  if (!refBest) {
    return {
      shortWhy: `If ${oppLbl} takes the ${sacPieceName}, ${moverLbl} breaks through decisively.`,
      detailWhy: `If ${oppLbl} takes the ${sacPieceName} on ${sacSqAlg} (${acceptSan}), ${moverLbl}'s attack breaks straight through.`,
    };
  }

  const pMove = refBest.move;
  const pSan = probe.moveToSan(pMove);
  const pIsDrop = thMoveIsDrop(pMove);
  const pFrom = thMoveFrom(pMove);
  const pTo = thMoveTo(pMove);
  const pType = pIsDrop ? pFrom - 15 : Math.abs(probe.board[pFrom]);
  const pName = TH_PIECE_NAME[pType] || 'Piece';
  const pCapType = !pIsDrop && thMoveIsCapture(pMove) ? Math.abs(probe.board[pTo]) : 0;
  const pPromo = thMovePromo(pMove);
  const refEval = scoreToEval(refBest.scoreWhite, refBest.mate);

  probe.makeMove(pMove);
  const afterType = Math.abs(probe.board[pTo]);
  const afterName = TH_PIECE_NAME[afterType] || pName;
  const givesCheck = !probe.isNoCheckMode() && probe.isInCheck(-moverSide);
  const oppAfter = probe.turn !== moverSide ? probe.generateLegalMoves() : [1];
  const isImmediateWin =
    probe.isTerminalWin(moverSide) || (!probe.isNoCheckMode() && givesCheck && oppAfter.length === 0);

  if (isImmediateWin) {
    return {
      shortWhy: `If ${oppLbl} takes the ${sacPieceName}, ${moverLbl} delivers checkmate with ${pSan}!`,
      detailWhy: `If ${oppLbl} takes the ${sacPieceName} on ${sacSqAlg} (${acceptSan}), ${moverLbl} immediately delivers checkmate with ${pSan}!`,
    };
  }

  const attacked = getDirectAttackedEnemiesTinyhouse(probe, pTo, moverSide).filter(
    (t) =>
      t.pieceType === 5 ||
      t.pieceType === 4 ||
      t.pieceType === 3 ||
      (TH_BOARD_VALUE[t.pieceType] ?? 0) > (TH_BOARD_VALUE[afterType] ?? 0),
  );
  attacked.sort((a, b) => (b.pieceType === 5 ? 20000 : TH_BOARD_VALUE[b.pieceType] ?? 0) - (a.pieceType === 5 ? 20000 : TH_BOARD_VALUE[a.pieceType] ?? 0));

  if (attacked.length >= 2) {
    const mappedForLabel = attacked.map((t) => ({
      pieceType: t.pieceType === 5 ? 6 : t.pieceType === 4 ? 5 : t.pieceType,
      sq: t.sq,
    }));
    const adj = forkCountLabel(mappedForLabel);
    const targetNames = attacked
      .slice(0, 4)
      .map((t) => `${TH_PIECE_NAME[t.pieceType]} on ${thSqToAlg(t.sq)}`);
    const mateSuffix =
      refBest.score > TH_MATE_SCORE - 200
        ? ` (forcing a win in ${refBest.mate ? Math.abs(refBest.mate) : 2})`
        : '';
    return {
      shortWhy: `If ${oppLbl} takes the ${sacPieceName}, ${moverLbl} has a ${adj}${afterName} fork (${pSan})${mateSuffix}!`,
      detailWhy: `If ${oppLbl} takes the ${sacPieceName} on ${sacSqAlg} (${acceptSan}), ${moverLbl} has a ${adj}${afterName} fork with ${pSan}, attacking ${oppLbl}'s ${formatListNatural(targetNames)}${mateSuffix}!`,
    };
  }

  if (refBest.score > TH_MATE_SCORE - 200) {
    const mNum = refBest.mate ? Math.abs(refBest.mate) : 2;
    return {
      shortWhy: `If ${oppLbl} takes the ${sacPieceName}, ${moverLbl} forces checkmate in ${mNum} with ${pSan}!`,
      detailWhy: `If ${oppLbl} takes the ${sacPieceName} on ${sacSqAlg} (${acceptSan}), ${moverLbl} forces checkmate in ${mNum} starting with ${pSan}!`,
    };
  }

  if (pPromo > 0) {
    const promoName = TH_PIECE_NAME[pPromo] || 'Queen';
    return {
      shortWhy: `If ${oppLbl} takes the ${sacPieceName}, ${moverLbl} promotes to a ${promoName} with ${pSan}!`,
      detailWhy: `If ${oppLbl} takes the ${sacPieceName} on ${sacSqAlg} (${acceptSan}), ${moverLbl} promotes into a ${promoName} with ${pSan}!`,
    };
  }

  if (pCapType >= 3) {
    const capName = TH_PIECE_NAME[pCapType];
    return {
      shortWhy: `If ${oppLbl} takes the ${sacPieceName}, ${moverLbl} wins ${oppLbl}'s ${capName} with ${pSan}!`,
      detailWhy: `If ${oppLbl} takes the ${sacPieceName} on ${sacSqAlg} (${acceptSan}), ${moverLbl} immediately wins ${oppLbl}'s ${capName} on ${thSqToAlg(pTo)} with ${pSan}!`,
    };
  }

  return {
    shortWhy: `If ${oppLbl} takes the ${sacPieceName}, ${moverLbl} punishes it with ${pSan}${givesCheck ? ' with check' : ''} (${formatEvalReadable(refEval)}).`,
    detailWhy: `If ${oppLbl} takes the ${sacPieceName} on ${sacSqAlg} (${acceptSan}), ${moverLbl} strikes back with ${pSan}${givesCheck ? ', checking the King' : ''} for a decisive advantage (${formatEvalReadable(refEval)}).`,
  };
}

function analyzeTinyhouseMove(
  th: TinyhouseEngine,
  fenBefore: string,
  uci: string,
  san: string,
  fenAfter: string,
  historyFens?: string[],
  modifiers: GameModifierId[] = [],
  subMovesLeft?: number,
): MoveAnalysisResult {
  th.loadFen(fenBefore, historyFens, modifiers, subMovesLeft);
  const moverSide = th.turn;
  const moverLbl = sideLabel(moverSide);
  const oppLbl = sideLabel(-moverSide);
  const legalBefore = th.generateLegalMoves();
  const matchedMove = legalBefore.find((m) => thMoveToUci(m) === uci);

  let actionPhrase = `${moverLbl} plays ${san}`;
  let toSquare = uci.includes('@') ? uci.slice(2, 4) : uci.slice(2, 4);
  let pieceName = 'piece';
  let forkTargets: string[] = [];

  if (matchedMove !== undefined) {
    const isDrop = thMoveIsDrop(matchedMove);
    const to = thMoveTo(matchedMove);
    toSquare = thSqToAlg(to);
    const promo = thMovePromo(matchedMove);

    if (isDrop) {
      const pType = thMoveFrom(matchedMove) - 15;
      pieceName = TH_PIECE_NAME[pType] || 'piece';
      actionPhrase = `${moverLbl} drops a ${pieceName} from reserve onto ${toSquare}`;
    } else {
      const from = thMoveFrom(matchedMove);
      const fromAlg = thSqToAlg(from);
      const rawP = th.board[from];
      const movedOpp = rawP !== 0 && (rawP > 0 ? 1 : -1) !== moverSide;
      const pType = Math.abs(rawP);
      const capType = Math.abs(th.board[to]);
      pieceName = TH_PIECE_NAME[pType] || 'piece';
      if (movedOpp) {
        actionPhrase = `${moverLbl} takes control of ${oppLbl}'s ${pieceName} on ${fromAlg} and moves it to ${toSquare}`;
      } else if (promo && capType) {
        actionPhrase = `${moverLbl}'s Pawn on ${fromAlg} captures ${oppLbl}'s ${TH_PIECE_NAME[capType]} on ${toSquare} (adding it to reserve) and promotes to a ${TH_PIECE_NAME[promo]}`;
      } else if (promo) {
        actionPhrase = `${moverLbl}'s Pawn advances from ${fromAlg} to ${toSquare} and promotes to a ${TH_PIECE_NAME[promo]}`;
      } else if (capType) {
        actionPhrase = `${moverLbl}'s ${pieceName} on ${fromAlg} captures ${oppLbl}'s ${TH_PIECE_NAME[capType]} on ${toSquare}, adding a ${TH_PIECE_NAME[capType]} to ${moverLbl}'s reserve`;
      } else {
        actionPhrase = `${moverLbl}'s ${pieceName} moves from ${fromAlg} to ${toSquare}`;
      }
    }

    if (th.makeMove(matchedMove)) {
      if (th.isTerminalWin(moverSide)) {
        const winTitle = th.hasMod('capture-king') ? 'King Capture Victory' : 'Total Extinction';
        th.popRepetition();
        th.unmakeMove(matchedMove);
        return {
          classification: 'best',
          evalAfter: { cp: moverSide === 1 ? TH_MATE_SCORE : -TH_MATE_SCORE, mate: 0 },
          comment: `${san} seals ${winTitle}!`,
          detailedExplanation: `${actionPhrase}, winning immediately by ${winTitle}!`,
        };
      }

      const givesCheck = th.isInCheck(-moverSide);
      const oppLegal = th.turn !== moverSide ? th.generateLegalMoves() : [1];
      if (givesCheck && oppLegal.length > 0) actionPhrase += ' with check';

      const attacked = getDirectAttackedEnemiesTinyhouse(th, to, moverSide);
      for (const t of attacked) {
        if (t.pieceType >= 3 || t.pieceType === 5) {
          forkTargets.push(`${oppLbl}'s ${TH_PIECE_NAME[t.pieceType]} on ${thSqToAlg(t.sq)}`);
        }
      }

      if (oppLegal.length === 0 && givesCheck && !th.isNoCheckMode()) {
        th.popRepetition();
        th.unmakeMove(matchedMove);
        return {
          classification: 'best',
          evalAfter: { cp: moverSide === 1 ? TH_MATE_SCORE : -TH_MATE_SCORE, mate: 0 },
          comment: `${san} delivers Checkmate!`,
          detailedExplanation: `${actionPhrase}, delivering immediate checkmate on ${toSquare}! ${oppLbl}'s King has no escape squares.`,
        };
      }

      if (oppLegal.length === 0) {
        actionPhrase += ', resulting in a draw by stalemate';
      }

      th.popRepetition();
      th.unmakeMove(matchedMove);
    }
  }

  const root = th.searchAllRootMoves(4, 220);
  if (root.length === 0) {
    return {
      classification: 'good',
      evalAfter: { cp: 0, mate: null },
      comment: `${san} played`,
      detailedExplanation: `${actionPhrase}.`,
    };
  }

  const bestItem = root[0];
  const secondItem = root.length > 1 ? root[1] : null;
  const playedItem = root.find((r) => r.uci === uci) ?? bestItem;

  const evalBefore = scoreToEval(bestItem.scoreWhite, bestItem.mate);
  const evalAfter = scoreToEval(playedItem.scoreWhite, playedItem.mate);

  const bestMoveSan = th.moveToSan(bestItem.move);
  const secondMoveSan = secondItem ? th.moveToSan(secondItem.move) : undefined;

  // Extract PV after played move
  th.loadFen(fenAfter, historyFens, modifiers);
  th.searchBestMove(4, 55);
  const afterPvUcis = th.extractPv(6);
  const afterPvSan: string[] = [];
  let firstReplyDetail: string | null = null;
  let afterMateSq: string | null = null;

  const pvProbe = new TinyhouseEngine();
  pvProbe.loadFen(fenAfter, undefined, modifiers);
  for (let i = 0; i < afterPvUcis.length; i++) {
    const u = afterPvUcis[i];
    const lm = pvProbe.generateLegalMoves().find((m) => thMoveToUci(m) === u);
    if (!lm) break;
    const s = pvProbe.moveToSan(lm);
    if (i === 0) {
      if (thMoveIsDrop(lm)) {
        const dp = TH_PIECE_NAME[thMoveFrom(lm) - 15];
        firstReplyDetail = `${oppLbl} can drop a ${dp} from reserve onto ${thSqToAlg(thMoveTo(lm))} (${s})`;
      } else if (thMoveIsCapture(lm)) {
        const attP = TH_PIECE_NAME[Math.abs(pvProbe.board[thMoveFrom(lm)])];
        const vicP = TH_PIECE_NAME[Math.abs(pvProbe.board[thMoveTo(lm)])];
        firstReplyDetail = `${oppLbl}'s ${attP} on ${thSqToAlg(thMoveFrom(lm))} can capture ${moverLbl}'s ${vicP} on ${thSqToAlg(thMoveTo(lm))} (${s})`;
      } else {
        const attP = TH_PIECE_NAME[Math.abs(pvProbe.board[thMoveFrom(lm)])];
        firstReplyDetail = `${oppLbl} can respond with ${s} (${attP} to ${thSqToAlg(thMoveTo(lm))})`;
      }
    }
    afterPvSan.push(s);
    pvProbe.makeMove(lm);
    if (
      pvProbe.isTerminalLoss(pvProbe.turn) ||
      (!pvProbe.isNoCheckMode() && pvProbe.isInCheck(pvProbe.turn) && pvProbe.generateLegalMoves().length === 0)
    ) {
      afterMateSq = thSqToAlg(thMoveTo(lm));
      break;
    }
  }

  const fullPvSan = [san, ...afterPvSan];
  const bestCp = bestItem.score;
  const playedCp = playedItem.score;
  const cpLoss = Math.max(0, bestCp - playedCp);
  const wpBest = winProbability(bestCp);
  const wpPlayed = winProbability(playedCp);
  const wpLoss = Math.max(0, wpBest - wpPlayed);

  th.loadFen(fenBefore, historyFens);
  const sacInfo = evaluateTinyhouseSacrifice(th, playedItem.move, moverSide);

  const moverWins =
    evalAfter.mate !== null && ((moverSide === 1 && evalAfter.mate > 0) || (moverSide === -1 && evalAfter.mate < 0));
  const oppWins =
    evalAfter.mate !== null && ((moverSide === 1 && evalAfter.mate < 0) || (moverSide === -1 && evalAfter.mate > 0));
  const mateMovesAbs = evalAfter.mate !== null ? Math.abs(evalAfter.mate) : null;

  const mateClause = moverWins && mateMovesAbs
    ? `forcing checkmate in ${mateMovesAbs}${afterMateSq ? ` on ${afterMateSq}` : ''}`
    : '';
  const forkClause =
    forkTargets.length >= 2
      ? ` It forks ${forkTargets[0]} and ${forkTargets[1]}.`
      : '';
  const replyClause = firstReplyDetail ? ` Strongest reply: ${firstReplyDetail}.` : '';

  const isForcedMateSac =
    bestCp > TH_MATE_SCORE - 200 && playedCp >= bestCp - 2 && (!secondItem || secondItem.score < 550);
  const isNotAlreadyCrushing = (bestCp < 650 && bestCp > -250) || isForcedMateSac;
  if (sacInfo.isSacrifice && isNotAlreadyCrushing && (wpLoss <= 0.03 || playedCp >= 220) && cpLoss <= 50) {
    const exactSacPiece = sacInfo.sacPieceName ?? pieceName;
    const exactSacSq = sacInfo.sacSquare ?? toSquare;
    const why = explainBrilliantWhyTinyhouse(
      fenBefore,
      playedItem.move,
      moverSide,
      exactSacPiece,
      exactSacSq,
      modifiers,
      subMovesLeft,
    );
    return {
      classification: 'brilliant',
      evalBefore,
      evalAfter,
      bestMoveSan,
      comment: `${san} is Brilliant! ${why.shortWhy}`,
      detailedExplanation: `Brilliant sacrifice! ${why.detailWhy}${/fork|checkmate|stalemate/i.test(why.detailWhy) ? '' : forkClause}`,
      pvSan: fullPvSan,
    };
  }

  const thBestIsMate = bestCp > TH_MATE_SCORE - 200;
  const thPlayedIsMate = playedCp > TH_MATE_SCORE - 200;
  const thMatePlyDelay = thBestIsMate && thPlayedIsMate ? Math.max(0, bestCp - playedCp) : 0;

  if (thBestIsMate && (!thPlayedIsMate || thMatePlyDelay >= 2)) {
    const bestM = bestItem.mate !== null ? Math.abs(bestItem.mate) : null;
    const playedM = playedItem.mate !== null ? Math.abs(playedItem.mate) : null;
    if (!thPlayedIsMate || bestM === 1 || thMatePlyDelay >= 4) {
      return {
        classification: 'miss',
        evalBefore,
        evalAfter,
        bestMoveSan,
        comment: bestM
          ? `${san} is a Miss — ${bestMoveSan} forced a win in ${bestM}.`
          : `${san} is a Miss — ${bestMoveSan} was winning faster.`,
        detailedExplanation:
          thPlayedIsMate && bestM && playedM
            ? `${actionPhrase}, which delays the forced win from ${bestM} moves to ${playedM} moves. Playing ${bestMoveSan} finished faster.`
            : `${actionPhrase}, missing a forced win${bestM ? ` in ${bestM}` : ''}! Playing ${bestMoveSan} sealed the game.`,
        pvSan: fullPvSan,
      };
    }
    return {
      classification: 'inaccuracy',
      evalBefore,
      evalAfter,
      bestMoveSan,
      comment: bestM
        ? `${san} is an Inaccuracy — ${bestMoveSan} forced a win in ${bestM}.`
        : `${san} is an Inaccuracy — ${bestMoveSan} won faster.`,
      detailedExplanation: `${actionPhrase}, delaying the forced win${bestM && playedM ? ` from ${bestM} to ${playedM} moves` : ''}. Playing ${bestMoveSan} was more clinical.`,
      pvSan: fullPvSan,
    };
  }

  if (secondItem && (playedItem.uci === bestItem.uci || wpLoss <= 0.015)) {
    const gapCp = bestCp - secondItem.score;
    const gapWp = wpBest - winProbability(secondItem.score);
    if ((gapWp >= 0.14 || gapCp >= 180) && bestCp > -250) {
      return {
        classification: 'great',
        evalBefore,
        evalAfter,
        bestMoveSan,
        comment: `${san} is Great — the only winning move on the 4×4 board.`,
        detailedExplanation: mateClause
          ? `${actionPhrase} — the only critical move, ${mateClause}!${forkClause}`
          : `${actionPhrase}. This is the only strong move here; alternatives like ${secondMoveSan ?? 'other lines'} drop roughly ${(gapCp / 100).toFixed(1)} points.${forkClause}`,
        pvSan: fullPvSan,
      };
    }
  }

  if (playedItem.uci === bestItem.uci || (!thBestIsMate && cpLoss <= 8 && wpLoss <= 0.008) || (thBestIsMate && thPlayedIsMate && thMatePlyDelay === 0)) {
    return {
      classification: 'best',
      evalBefore,
      evalAfter,
      bestMoveSan,
      comment: mateClause ? `${san} is Best — ${mateClause}.` : `${san} is the Best move.`,
      detailedExplanation: mateClause
        ? `${actionPhrase} — the top move, ${mateClause}!${forkClause}`
        : `${actionPhrase}, the strongest move on the board (${formatEvalReadable(evalAfter)}).${forkClause}${replyClause}`,
      pvSan: fullPvSan,
    };
  }

  if (wpLoss <= 0.03 || cpLoss <= 28) {
    return {
      classification: 'excellent',
      evalBefore,
      evalAfter,
      bestMoveSan,
      comment: `${san} is an Excellent move.`,
      detailedExplanation: `${actionPhrase}, nearly matching ${bestMoveSan} (${formatEvalReadable(evalAfter)}).${forkClause}`,
      pvSan: fullPvSan,
    };
  }

  if (wpLoss <= 0.065 || cpLoss <= 65) {
    return {
      classification: 'good',
      evalBefore,
      evalAfter,
      bestMoveSan,
      comment: `${san} is a Good move.`,
      detailedExplanation: `${actionPhrase}, keeping a solid 4×4 position (${formatEvalReadable(evalAfter)}).${bestMoveSan !== san ? ` ${bestMoveSan} was slightly sharper.` : ''}`,
      pvSan: fullPvSan,
    };
  }

  if (wpLoss <= 0.13 && !(playedCp < -TH_MATE_SCORE + 200 && bestCp > -TH_MATE_SCORE + 200)) {
    return {
      classification: 'inaccuracy',
      evalBefore,
      evalAfter,
      bestMoveSan,
      comment: `${san} is an Inaccuracy — ${bestMoveSan} was stronger.`,
      detailedExplanation: `${actionPhrase}, which lets the evaluation slip from ${formatEvalReadable(evalBefore)} to ${formatEvalReadable(evalAfter)}.${replyClause} Playing ${bestMoveSan} kept tighter control.`,
      pvSan: fullPvSan,
    };
  }

  if (wpLoss <= 0.24 && !(playedCp < -TH_MATE_SCORE + 200 && bestCp > -TH_MATE_SCORE + 200)) {
    return {
      classification: 'mistake',
      evalBefore,
      evalAfter,
      bestMoveSan,
      comment: `${san} is a Mistake — ${bestMoveSan} was best.`,
      detailedExplanation: `${actionPhrase}, shifting the position from ${formatEvalReadable(evalBefore)} to ${formatEvalReadable(evalAfter)}.${firstReplyDetail ? ` Now ${firstReplyDetail}.` : ''} Playing ${bestMoveSan} was much better.`,
      pvSan: fullPvSan,
    };
  }

  const blunderReason = oppWins && mateMovesAbs
    ? `It walks straight into forced checkmate in ${mateMovesAbs}${afterMateSq ? ` on ${afterMateSq}` : ''}!`
    : firstReplyDetail
      ? `Now ${firstReplyDetail}, swinging the evaluation from ${formatEvalReadable(evalBefore)} to ${formatEvalReadable(evalAfter)}.`
      : `It drops the evaluation from ${formatEvalReadable(evalBefore)} to ${formatEvalReadable(evalAfter)}.`;

  return {
    classification: 'blunder',
    evalBefore,
    evalAfter,
    bestMoveSan,
    comment: oppWins && mateMovesAbs
      ? `${san} is a Blunder — allows forced loss in ${mateMovesAbs}.`
      : `${san} is a Blunder — ${bestMoveSan} was much better.`,
    detailedExplanation: `${actionPhrase} — a serious blunder. ${blunderReason} Playing ${bestMoveSan} avoided the disaster.`,
    pvSan: fullPvSan,
  };
}

// ============================================================================
// 8x8 BRILLIANT SACRIFICE REFUTATION EXPLAINER
// ============================================================================

function detectPinOrSkewer8x8(
  engine: FastChessEngine,
  fromSq: number,
  moverSide: number,
): { kind: 'pin' | 'skewer'; frontType: number; frontSq: number; backType: number; backSq: number } | null {
  const b = engine.board;
  const pieceType = Math.abs(b[fromSq]);
  if (pieceType !== 3 && pieceType !== 4 && pieceType !== 5) return null;
  const maxStep = engine.hasMod('max-range-3') ? 3 : 7;
  const isBackrooms = engine.variant === 'backrooms';
  const isRQ = engine.hasMod('queen-is-royal');
  const dirs =
    pieceType === 3
      ? [-17, -15, 15, 17]
      : pieceType === 4 || (isBackrooms && pieceType === 5)
        ? [-16, 16, -1, 1]
        : [-17, -15, 15, 17, -16, 16, -1, 1];

  let best: { score: number; kind: 'pin' | 'skewer'; frontType: number; frontSq: number; backType: number; backSq: number } | null = null;
  for (const d of dirs) {
    let sq = fromSq + d;
    let step = 1;
    let front: { type: number; sq: number } | null = null;
    while ((sq & 0x88) === 0 && step <= maxStep) {
      const p = b[sq];
      if (p !== 0) {
        if (p * moverSide > 0) break; // blocked by own piece
        // Backrooms Bishop cannot attack or pin a piece standing at distance 2
        if (isBackrooms && pieceType === 3 && step === 2) break;
        const t = Math.abs(p);
        if (!front) {
          front = { type: t, sq };
        } else {
          const backVal = t === 6 && !isRQ ? 20000 : pieceVal8x8(t, isRQ, isBackrooms);
          const frontVal = front.type === 6 && !isRQ ? 20000 : pieceVal8x8(front.type, isRQ, isBackrooms);
          if (t === 6 && !isRQ && frontVal >= 290 && !engine.isNoCheckMode()) {
            const sc = frontVal + 500;
            if (!best || sc > best.score) {
              best = { score: sc, kind: 'pin', frontType: front.type, frontSq: front.sq, backType: t, backSq: sq };
            }
          } else if (front.type === 6 && !isRQ && backVal >= 450) {
            const sc = backVal + 600;
            if (!best || sc > best.score) {
              best = { score: sc, kind: 'skewer', frontType: front.type, frontSq: front.sq, backType: t, backSq: sq };
            }
          } else if (frontVal >= 480 && backVal >= 480 && frontVal >= backVal) {
            const sc = backVal + 200;
            if (!best || sc > best.score) {
              best = { score: sc, kind: 'skewer', frontType: front.type, frontSq: front.sq, backType: t, backSq: sq };
            }
          } else if (backVal >= 650 && frontVal >= 290 && frontVal < backVal) {
            const sc = frontVal + 150;
            if (!best || sc > best.score) {
              best = { score: sc, kind: 'pin', frontType: front.type, frontSq: front.sq, backType: t, backSq: sq };
            }
          }
          break;
        }
      }
      sq += d;
      step++;
    }
  }
  return best
    ? { kind: best.kind, frontType: best.frontType, frontSq: best.frontSq, backType: best.backType, backSq: best.backSq }
    : null;
}

function getForkTargets8x8(
  probe: FastChessEngine,
  fromSq: number,
  moverSide: number,
  moverPieceType: number,
): Array<{ pieceType: number; sq: number }> {
  const isRQ = probe.hasMod('queen-is-royal');
  const isBackrooms = probe.variant === 'backrooms';
  const moverVal = pieceVal8x8(moverPieceType, isRQ, isBackrooms) || 100;
  const targets = getDirectAttackedEnemies8x8(probe, fromSq, moverSide).filter((t) => {
    const tVal = pieceVal8x8(t.pieceType, isRQ, isBackrooms);
    return (
      t.pieceType === 6 ||
      tVal >= 480 ||
      tVal > moverVal ||
      (tVal >= 290 && !probe.isSquareAttacked(t.sq, -moverSide))
    );
  });
  targets.sort(
    (a, b) =>
      (b.pieceType === 6 && !isRQ ? 20000 : pieceVal8x8(b.pieceType, isRQ, isBackrooms)) -
      (a.pieceType === 6 && !isRQ ? 20000 : pieceVal8x8(a.pieceType, isRQ, isBackrooms)),
  );
  return targets;
}

function explainBrilliantWhy8x8(
  fenAfter: string,
  moverSide: number,
  sacPieceName: string,
  sacSqAlg: string,
  attackerSqAlg: string | null,
  variant: Standard8x8Variant,
  modifiers: GameModifierId[] = [],
  subMovesLeft?: number,
  mateClause?: string,
): { shortWhy: string; detailWhy: string } {
  const moverLbl = sideLabel(moverSide);
  const oppLbl = sideLabel(-moverSide);
  const probe = new FastChessEngine();
  probe.loadFen(fenAfter, undefined, variant, modifiers, subMovesLeft);

  // Special case: Double Move or similar modifier where mover still has a turn
  if (probe.turn === moverSide) {
    const nextBest = probe.searchAllRootMoves(3, 85)[0];
    if (nextBest) {
      const nSan = probe.moveToSan(nextBest.move);
      return {
        shortWhy: `${moverLbl} sacrifices the ${sacPieceName} to follow up immediately with ${nSan}!`,
        detailWhy: `${moverLbl} leaves the ${sacPieceName} on ${sacSqAlg} to strike immediately with ${nSan}!`,
      };
    }
  }

  const isRQ = probe.hasMod('queen-is-royal');
  const royalName = isRQ ? 'Royal Queen' : 'King';
  const oppLegal = probe.generateLegalMoves();
  const acceptMoves = oppLegal.filter(
    (m) => (moveFlags(m) & (FLAG_CASTLE | FLAG_QCASTLE)) === 0 && sqToAlg(moveTo(m)) === sacSqAlg,
  );

  if (acceptMoves.length === 0) {
    const inCheck = !probe.isNoCheckMode() && probe.isRoyalInCheck(-moverSide);
    if (inCheck) {
      return {
        shortWhy: `${oppLbl} cannot even take the ${sacPieceName} because ${oppLbl}'s ${royalName} is in check${mateClause ? `, ${mateClause}` : ''}.`,
        detailWhy: `${moverLbl} leaves the ${sacPieceName} en prise on ${sacSqAlg}, and ${oppLbl} cannot legally take it because ${oppLbl}'s ${royalName} is in check${mateClause ? `, ${mateClause}` : ''}.`,
      };
    }
    return {
      shortWhy: `${oppLbl} cannot legally take the ${sacPieceName} on ${sacSqAlg} because the attacker is pinned to the ${royalName}.`,
      detailWhy: `${moverLbl} puts the ${sacPieceName} on ${sacSqAlg}, where ${oppLbl} cannot legally capture it because the would-be capturer is pinned to the ${royalName}${mateClause ? `, ${mateClause}` : ''}.`,
    };
  }

  // Prefer the known lowest attacker if legal, otherwise lowest-value legal capturer
  acceptMoves.sort((a, b) => {
    const aMatch = attackerSqAlg && sqToAlg(moveFrom(a)) === attackerSqAlg ? 0 : 1;
    const bMatch = attackerSqAlg && sqToAlg(moveFrom(b)) === attackerSqAlg ? 0 : 1;
    if (aMatch !== bMatch) return aMatch - bMatch;
    const tA = Math.abs(probe.board[moveFrom(a)]);
    const tB = Math.abs(probe.board[moveFrom(b)]);
    const vA = pieceVal8x8(tA, isRQ) || 999;
    const vB = pieceVal8x8(tB, isRQ) || 999;
    return vA - vB;
  });

  const acceptMove = acceptMoves[0];
  const acceptSan = probe.moveToSan(acceptMove);
  probe.makeMove(acceptMove);

  const refBest = probe.searchAllRootMoves(4, 115)[0];
  if (!refBest) {
    return {
      shortWhy: `If ${oppLbl} takes the ${sacPieceName}, ${moverLbl} breaks through${mateClause ? `, ${mateClause}` : ' decisively'}.`,
      detailWhy: `If ${oppLbl} takes the ${sacPieceName} on ${sacSqAlg} (${acceptSan}), ${moverLbl}'s attack breaks straight through${mateClause ? `, ${mateClause}` : ''}.`,
    };
  }

  const pMove = refBest.move;
  const pSan = probe.moveToSan(pMove);
  const pFrom = moveFrom(pMove);
  const pTo = moveTo(pMove);
  const pFlags = moveFlags(pMove);
  const pPromo = movePromo(pMove);
  const pType = Math.abs(probe.board[pFrom]);
  const pName = PIECE_NAMES_8X8[pType] || 'Piece';
  const pCapType =
    (pFlags & FLAG_EP) !== 0
      ? 1
      : (pFlags & FLAG_CAPTURE) !== 0
        ? Math.abs(probe.board[pTo])
        : 0;
  const refEval = scoreToEval(refBest.scoreWhite, refBest.mate);

  probe.makeMove(pMove);
  const pDest = resolveMoveDest8x8(probe, pFrom, pTo, pFlags, moverSide);
  const afterType = Math.abs(probe.board[pDest]);
  const afterName = PIECE_NAMES_8X8[afterType] || pName;
  const givesCheck = !probe.isNoCheckMode() && probe.isRoyalInCheck(-moverSide);
  const oppReplies = probe.turn !== moverSide ? probe.generateLegalMoves() : [1];
  const isImmediateMate =
    probe.isTerminalWin(moverSide) || (givesCheck && oppReplies.length === 0);

  // 1. Immediate checkmate / terminal win
  if (isImmediateMate) {
    return {
      shortWhy: `If ${oppLbl} takes the ${sacPieceName}, ${moverLbl} delivers checkmate with ${pSan}!`,
      detailWhy: `If ${oppLbl} takes the ${sacPieceName} on ${sacSqAlg} (${acceptSan}), ${moverLbl} delivers immediate checkmate with ${pSan}!`,
    };
  }

  // 2. Multi-way / Royal Fork on the immediate refutation move
  const isPCastle = (pFlags & (FLAG_CASTLE | FLAG_QCASTLE)) !== 0;
  const rawAttacked = !isPCastle ? getDirectAttackedEnemies8x8(probe, pDest, moverSide) : [];
  const forkTargets = !isPCastle ? getForkTargets8x8(probe, pDest, moverSide, afterType) : [];
  if (forkTargets.length >= 2) {
    const adj = forkCountLabel(forkTargets);
    const targetNames = forkTargets
      .slice(0, 4)
      .map((t) => `${PIECE_NAMES_8X8[t.pieceType]} on ${sqToAlg(t.sq)}`);
    const mateSuffix =
      refBest.score > MATE_SCORE - 200
        ? ` and forces checkmate in ${refBest.mate ? Math.abs(refBest.mate) : 2}`
        : '';
    return {
      shortWhy: `If ${oppLbl} takes the ${sacPieceName}, ${moverLbl} has a ${adj}${afterName} fork (${pSan})${mateSuffix}!`,
      detailWhy: `If ${oppLbl} takes the ${sacPieceName} on ${sacSqAlg} (${acceptSan}), ${moverLbl} has a ${adj}${afterName} fork with ${pSan}, simultaneously attacking ${oppLbl}'s ${formatListNatural(targetNames)}${mateSuffix}!`,
    };
  }

  // 3. Forced checkmate in N
  if (refBest.score > MATE_SCORE - 200) {
    const mNum = refBest.mate ? Math.abs(refBest.mate) : 2;
    return {
      shortWhy: `If ${oppLbl} takes the ${sacPieceName}, ${moverLbl} forces checkmate in ${mNum} with ${pSan}!`,
      detailWhy: `If ${oppLbl} takes the ${sacPieceName} on ${sacSqAlg} (${acceptSan}), ${moverLbl} forces checkmate in ${mNum} starting with ${pSan}!`,
    };
  }

  // 4. Discovered check (opponent royal is in check, but NOT directly from the moved piece's new square)
  const royalTargetType = isRQ ? 5 : 6;
  const directCheckByMovedPiece = rawAttacked.some((t) => t.pieceType === royalTargetType);
  if (givesCheck && !directCheckByMovedPiece && !isPCastle) {
    const capExtra =
      pCapType >= 3 ? ` while capturing ${oppLbl}'s ${PIECE_NAMES_8X8[pCapType]}` : '';
    return {
      shortWhy: `If ${oppLbl} takes the ${sacPieceName}, ${moverLbl} unleashes a discovered check with ${pSan}${capExtra}!`,
      detailWhy: `If ${oppLbl} takes the ${sacPieceName} on ${sacSqAlg} (${acceptSan}), ${moverLbl} unleashes a discovered check with ${pSan}${capExtra}!`,
    };
  }

  // 5. Pawn promotion
  if (pPromo > 0) {
    const promoName = PIECE_NAMES_8X8[pPromo] || 'Queen';
    return {
      shortWhy: `If ${oppLbl} takes the ${sacPieceName}, ${moverLbl} promotes to a ${promoName} with ${pSan}!`,
      detailWhy: `If ${oppLbl} takes the ${sacPieceName} on ${sacSqAlg} (${acceptSan}), ${moverLbl} promotes a pawn into a ${promoName} with ${pSan}!`,
    };
  }

  // 6. Direct Queen win
  if (pCapType === 5) {
    return {
      shortWhy: `If ${oppLbl} takes the ${sacPieceName}, ${moverLbl} wins ${oppLbl}'s Queen with ${pSan}!`,
      detailWhy: `If ${oppLbl} takes the ${sacPieceName} on ${sacSqAlg} (${acceptSan}), ${moverLbl} immediately wins ${oppLbl}'s Queen on ${sqToAlg(pTo)} with ${pSan}!`,
    };
  }

  // 7. 2-move tactical follow-up (e.g. check -> Queen win, check -> multi-way fork, check -> promotion/mate)
  if (probe.turn === -moverSide && oppReplies.length > 0) {
    const oppDef = probe.searchAllRootMoves(2, 45)[0];
    if (oppDef && probe.makeMove(oppDef.move)) {
      const followBest = probe.searchAllRootMoves(2, 45)[0];
      if (followBest && probe.turn === moverSide) {
        const fMove = followBest.move;
        const fSan = probe.moveToSan(fMove);
        const fFrom = moveFrom(fMove);
        const fTo = moveTo(fMove);
        const fFlags = moveFlags(fMove);
        const fPromo = movePromo(fMove);
        const fType = Math.abs(probe.board[fFrom]);
        const fCapType =
          (fFlags & FLAG_EP) !== 0
            ? 1
            : (fFlags & FLAG_CAPTURE) !== 0
              ? Math.abs(probe.board[fTo])
              : 0;

        probe.makeMove(fMove);
        const fDest = resolveMoveDest8x8(probe, fFrom, fTo, fFlags, moverSide);
        const fAfterType = Math.abs(probe.board[fDest]);
        const fAfterName = PIECE_NAMES_8X8[fAfterType] || PIECE_NAMES_8X8[fType] || 'Piece';
        const fCheck = !probe.isNoCheckMode() && probe.isRoyalInCheck(-moverSide);
        const fMate =
          probe.isTerminalWin(moverSide) ||
          (fCheck && probe.turn !== moverSide && probe.generateLegalMoves().length === 0);

        if (fMate) {
          return {
            shortWhy: `If ${oppLbl} takes the ${sacPieceName}, ${moverLbl} plays ${pSan} followed by ${fSan}, delivering checkmate!`,
            detailWhy: `If ${oppLbl} takes the ${sacPieceName} on ${sacSqAlg} (${acceptSan}), ${moverLbl} plays ${pSan} and follows up with ${fSan}, checkmating ${oppLbl}!`,
          };
        }

        const fForks = (fFlags & (FLAG_CASTLE | FLAG_QCASTLE)) === 0 ? getForkTargets8x8(probe, fDest, moverSide, fAfterType) : [];
        if (fForks.length >= 2) {
          const adj = forkCountLabel(fForks);
          const targetNames = fForks
            .slice(0, 4)
            .map((t) => `${PIECE_NAMES_8X8[t.pieceType]} on ${sqToAlg(t.sq)}`);
          return {
            shortWhy: `If ${oppLbl} takes the ${sacPieceName}, ${moverLbl} plays ${pSan} into a ${adj}${fAfterName} fork (${fSan})!`,
            detailWhy: `If ${oppLbl} takes the ${sacPieceName} on ${sacSqAlg} (${acceptSan}), ${moverLbl} plays ${pSan} followed by a ${adj}${fAfterName} fork (${fSan}), attacking ${oppLbl}'s ${formatListNatural(targetNames)}!`,
          };
        }

        if (fPromo > 0) {
          const promoName = PIECE_NAMES_8X8[fPromo] || 'Queen';
          return {
            shortWhy: `If ${oppLbl} takes the ${sacPieceName}, ${moverLbl} plays ${pSan} and promotes to a ${promoName} (${fSan})!`,
            detailWhy: `If ${oppLbl} takes the ${sacPieceName} on ${sacSqAlg} (${acceptSan}), ${moverLbl} plays ${pSan} and promotes a pawn into a ${promoName} with ${fSan}!`,
          };
        }

        if (fCapType >= 4 && fCapType > pCapType) {
          const capName = PIECE_NAMES_8X8[fCapType];
          return {
            shortWhy: `If ${oppLbl} takes the ${sacPieceName}, ${moverLbl} plays ${pSan} followed by ${fSan}, winning ${oppLbl}'s ${capName}!`,
            detailWhy: `If ${oppLbl} takes the ${sacPieceName} on ${sacSqAlg} (${acceptSan}), ${moverLbl} plays ${pSan} followed by ${fSan}, winning ${oppLbl}'s ${capName} on ${sqToAlg(fTo)}!`,
          };
        }
      }
      // Restore probe to state right after pMove for pin/skewer check below
      probe.loadFen(fenAfter, undefined, variant, modifiers, subMovesLeft);
      probe.makeMove(acceptMove);
      probe.makeMove(pMove);
    }
  }

  // 8. Direct Rook win
  if (pCapType === 4) {
    return {
      shortWhy: `If ${oppLbl} takes the ${sacPieceName}, ${moverLbl} wins ${oppLbl}'s Rook with ${pSan}!`,
      detailWhy: `If ${oppLbl} takes the ${sacPieceName} on ${sacSqAlg} (${acceptSan}), ${moverLbl} immediately wins ${oppLbl}'s Rook on ${sqToAlg(pTo)} with ${pSan}!`,
    };
  }

  // 9. Pin or Skewer created by pMove
  const pinSkewer = detectPinOrSkewer8x8(probe, pDest, moverSide);
  if (pinSkewer) {
    const frontName = PIECE_NAMES_8X8[pinSkewer.frontType];
    const backName = PIECE_NAMES_8X8[pinSkewer.backType];
    const frontAlg = sqToAlg(pinSkewer.frontSq);
    const backAlg = sqToAlg(pinSkewer.backSq);
    if (pinSkewer.kind === 'skewer') {
      return {
        shortWhy: `If ${oppLbl} takes the ${sacPieceName}, ${moverLbl} skewers ${oppLbl}'s ${frontName} and ${backName} with ${pSan}!`,
        detailWhy: `If ${oppLbl} takes the ${sacPieceName} on ${sacSqAlg} (${acceptSan}), ${moverLbl} plays ${pSan}, skewering ${oppLbl}'s ${frontName} on ${frontAlg} and ${backName} on ${backAlg}!`,
      };
    }
    return {
      shortWhy: `If ${oppLbl} takes the ${sacPieceName}, ${moverLbl} pins ${oppLbl}'s ${frontName} to the ${backName} with ${pSan}!`,
      detailWhy: `If ${oppLbl} takes the ${sacPieceName} on ${sacSqAlg} (${acceptSan}), ${moverLbl} plays ${pSan}, pinning ${oppLbl}'s ${frontName} on ${frontAlg} to the ${backName} on ${backAlg}!`,
    };
  }

  // 10. Minor piece capture or concrete crushing continuation
  if (pCapType >= 2) {
    const capName = PIECE_NAMES_8X8[pCapType];
    return {
      shortWhy: `If ${oppLbl} takes the ${sacPieceName}, ${moverLbl} wins ${oppLbl}'s ${capName} with ${pSan} (${formatEvalReadable(refEval)}).`,
      detailWhy: `If ${oppLbl} takes the ${sacPieceName} on ${sacSqAlg} (${acceptSan}), ${moverLbl} wins ${oppLbl}'s ${capName} on ${sqToAlg(pTo)} with ${pSan} for a winning position (${formatEvalReadable(refEval)}).`,
    };
  }

  return {
    shortWhy: `If ${oppLbl} takes the ${sacPieceName}, ${moverLbl} punishes it with ${pSan}${givesCheck ? ' with check' : ''} (${formatEvalReadable(refEval)}).`,
    detailWhy: `If ${oppLbl} takes the ${sacPieceName} on ${sacSqAlg} (${acceptSan}), ${moverLbl} strikes back with ${pSan}${givesCheck ? ', checking the King' : ''} to seize a decisive advantage (${formatEvalReadable(refEval)}).`,
  };
}

// ============================================================================
// UNIFIED MOVE ANALYSIS ENTRYPOINT
// ============================================================================

export function analyzeAndClassifyMove(
  engine: FastChessEngine,
  fenBefore: string,
  uci: string,
  san: string,
  fenAfter: string,
  ply: number,
  historyFens?: string[],
  variant: ChessVariant = 'standard',
  thEngine?: TinyhouseEngine,
  modifiers: GameModifierId[] = [],
  subMovesLeft?: number,
  bigEngine?: BigBoardEngine,
  fwEngine?: FourWayEngine,
): MoveAnalysisResult {
  if (variant === 'fourway') {
    const fw = fwEngine ?? new FourWayEngine();
    return analyzeFourWayMove(fw, fenBefore, uci, san, fenAfter, modifiers);
  }
  if (variant === 'tinyhouse') {
    const th = thEngine ?? new TinyhouseEngine();
    return analyzeTinyhouseMove(th, fenBefore, uci, san, fenAfter, historyFens, modifiers, subMovesLeft);
  }
  if (isBigBoardVariant(variant)) {
    const big = bigEngine ?? new BigBoardEngine();
    return analyzeBigBoardMove(big, fenBefore, uci, san, variant, historyFens, modifiers, subMovesLeft);
  }

  const v8 = variant as Standard8x8Variant;
  const details = describe8x8MoveOnBoard(fenBefore, uci, v8, modifiers, subMovesLeft);
  const moverLbl = sideLabel(details.moverSide);
  const oppLbl = sideLabel(-details.moverSide);

  // Only classify Standard opening book moves when NO modifiers are active!
  if (variant === 'standard' && modifiers.length === 0 && ply <= 18) {
    const bookCheck = isBookMove(fenBefore, uci);
    if (bookCheck.isBook) {
      engine.loadFen(fenAfter, historyFens, v8, modifiers);
      const quick = engine.searchAllRootMoves(2, 90);
      const evalAfter: EvalScore =
        quick.length > 0
          ? scoreToEval(quick[0].scoreWhite, quick[0].mate)
          : { cp: engine.evaluate() * engine.turn, mate: null };
      const openingLabel = bookCheck.openingName ? ` in the ${bookCheck.openingName}` : '';
      return {
        classification: 'book',
        evalAfter,
        openingName: bookCheck.openingName,
        comment: `${san} is a Book move${bookCheck.openingName ? ` · ${bookCheck.openingName}` : ''}`,
        detailedExplanation: `${details.actionPhrase}. This is an established opening book move${openingLabel}, developing smoothly and fighting for key central squares (evaluation ${formatEvalReadable(evalAfter)}).`,
      };
    }
  }

  engine.loadFen(fenBefore, historyFens, v8, modifiers, subMovesLeft);
  const moverSide = engine.turn;
  const root = engine.searchAllRootMoves(4, 240);

  if (root.length === 0) {
    return {
      classification: 'good',
      evalAfter: { cp: 0, mate: null },
      comment: `${san} played`,
      detailedExplanation: `${details.actionPhrase}.`,
    };
  }

  const bestItem = root[0];
  const secondItem = root.length > 1 ? root[1] : null;
  const playedItem = root.find((r) => r.uci === uci) ?? bestItem;

  const evalBefore = scoreToEval(bestItem.scoreWhite, bestItem.mate);
  const evalAfter = scoreToEval(playedItem.scoreWhite, playedItem.mate);

  const bestMoveSan = engine.moveToSan(bestItem.move);
  const secondMoveSan = secondItem ? engine.moveToSan(secondItem.move) : undefined;
  const bestMoveDesc =
    bestItem.uci !== playedItem.uci ? describe8x8MoveOnBoard(fenBefore, bestItem.uci, v8, modifiers, subMovesLeft) : null;

  if (details.terminalWinReason) {
    const labelMap = {
      'king-captured': 'King Capture Victory',
      extinction: 'Total Extinction',
      'queen-trapped': 'Royal Queen Trap',
    };
    const title = labelMap[details.terminalWinReason];
    return {
      classification: 'best',
      evalBefore,
      evalAfter: { cp: moverSide === 1 ? MATE_SCORE : -MATE_SCORE, mate: 0 },
      bestMoveSan,
      comment: `${san} wins by ${title}!`,
      detailedExplanation: `${details.actionPhrase}, winning immediately via ${title}!`,
    };
  }

  if (details.isCheckmate) {
    return {
      classification: 'best',
      evalBefore,
      evalAfter: { cp: moverSide === 1 ? MATE_SCORE : -MATE_SCORE, mate: 0 },
      bestMoveSan,
      comment: `${san} delivers Checkmate!`,
      detailedExplanation: `${details.actionPhrase}, delivering immediate checkmate on ${details.toSq}! ${oppLbl}'s King has no legal escape squares.`,
    };
  }

  // Extract continuation PV after the played move to name exact threats & replies
  engine.loadFen(fenAfter, historyFens, v8, modifiers);
  engine.searchBestMove(4, 55);
  const afterPvUcis = engine.extractPv(8);
  const {
    sanLine: afterPvSan,
    mateSquare: afterMateSq,
    firstReplyDetail,
  } = uciLineToSan8x8(fenAfter, afterPvUcis, v8, modifiers);
  const fullPvSan = [san, ...afterPvSan];

  const bestCp = bestItem.score;
  const playedCp = playedItem.score;
  const cpLoss = Math.max(0, bestCp - playedCp);
  const wpBest = winProbability(bestCp);
  const wpPlayed = winProbability(playedCp);
  const wpLoss = Math.max(0, wpBest - wpPlayed);

  // Extract best-move continuation if the played move missed something big
  let bestPvMateSq: string | null = null;
  let bestPvLine: string[] = [];
  if (bestItem.uci !== playedItem.uci && (cpLoss >= 70 || wpLoss > 0.08)) {
    engine.loadFen(fenBefore, historyFens, v8, modifiers, subMovesLeft);
    if (engine.makeMove(bestItem.move)) {
      const fenAfterBest = engine.toFen();
      const nextSubBest = engine.subMovesLeft;
      engine.popRepetition();
      engine.unmakeMove(bestItem.move);

      engine.loadFen(fenAfterBest, historyFens, v8, modifiers, nextSubBest);
      engine.searchBestMove(4, 45);
      const bestAfterUcis = engine.extractPv(6);
      const converted = uciLineToSan8x8(fenAfterBest, bestAfterUcis, v8, modifiers, nextSubBest);
      bestPvMateSq = converted.mateSquare;
      bestPvLine = [bestMoveSan, ...converted.sanLine];
    }
  }

  // Re-load fenBefore to inspect exact piece/square sacrifice details
  engine.loadFen(fenBefore, historyFens, v8, modifiers, subMovesLeft);
  const sacInfo = evaluateSacrificeAndTactics(engine, playedItem.move, moverSide);

  const exposedPiecePhrase =
    cpLoss >= 75 ? findExposedPieceOnBoard8x8(fenAfter, moverSide, v8, modifiers) : null;

  const moverMates =
    evalAfter.mate !== null && ((moverSide === 1 && evalAfter.mate > 0) || (moverSide === -1 && evalAfter.mate < 0));
  const oppMates =
    evalAfter.mate !== null && ((moverSide === 1 && evalAfter.mate < 0) || (moverSide === -1 && evalAfter.mate > 0));
  const mateMovesAbs = evalAfter.mate !== null ? Math.abs(evalAfter.mate) : null;

  const mateClause = moverMates && mateMovesAbs
    ? `leading to a forced checkmate in ${mateMovesAbs}${afterMateSq ? ` on ${afterMateSq}` : ''}`
    : '';

  const forkClause =
    details.forkTargets.length >= 2
      ? ` It creates a fork attacking ${details.forkTargets[0]} and ${details.forkTargets[1]}.`
      : '';

  const oppReplyClause = firstReplyDetail
    ? ` Strongest response: ${firstReplyDetail}${afterPvSan.length >= 2 ? `, followed by ${afterPvSan[1]}` : ''}.`
    : afterPvSan.length > 0
      ? ` Strongest reply is ${afterPvSan[0]}${afterPvSan.length >= 2 ? `, followed by ${afterPvSan[1]}` : ''}.`
      : '';

  // 1. BRILLIANT — explains WHY the sacrifice is brilliant (what happens if the opponent takes it!)
  const isForcedMateSac =
    bestCp > MATE_SCORE - 200 && playedCp >= bestCp - 2 && (!secondItem || secondItem.score < 550);
  const isNotAlreadyCrushing = (bestCp < 650 && bestCp > -250) || isForcedMateSac;
  if (
    sacInfo.isSacrifice &&
    isNotAlreadyCrushing &&
    (wpLoss <= 0.025 || playedCp >= 220) &&
    cpLoss <= 45
  ) {
    const exactSacPiece = sacInfo.sacPieceName ?? details.pieceName;
    const exactSacSq = sacInfo.sacSquare ?? details.toSq;
    const why = explainBrilliantWhy8x8(
      fenAfter,
      moverSide,
      exactSacPiece,
      exactSacSq,
      sacInfo.attackerSquare,
      v8,
      modifiers,
      subMovesLeft,
      mateClause,
    );

    return {
      classification: 'brilliant',
      evalBefore,
      evalAfter,
      bestMoveSan,
      comment: `${san} is Brilliant! ${why.shortWhy}`,
      detailedExplanation: `Brilliant sacrifice! ${why.detailWhy}${/fork|checkmate/i.test(why.detailWhy) ? '' : forkClause}`,
      pvSan: fullPvSan,
    };
  }

  // 1b. MISSED OR DELAYED FORCED MATE (must run BEFORE Best/Excellent so shuffling M3 when M2 exists is never rated Best!)
  const bestIsWinningMate = bestCp > MATE_SCORE - 200;
  const playedIsWinningMate = playedCp > MATE_SCORE - 200;
  const matePlyDelay = bestIsWinningMate && playedIsWinningMate ? Math.max(0, bestCp - playedCp) : 0;

  if (bestIsWinningMate && (!playedIsWinningMate || matePlyDelay >= 2)) {
    const bestMateMoves = bestItem.mate !== null ? Math.abs(bestItem.mate) : null;
    const playedMateMoves = playedItem.mate !== null ? Math.abs(playedItem.mate) : null;
    const missedIdea = bestMoveDesc
      ? `${bestMoveSan} (${bestMoveDesc.actionPhrase})`
      : bestMoveSan;

    // Missing forced checkmate completely, missing Mate in 1, or delaying mate by 2+ full moves => Miss
    if (!playedIsWinningMate || bestMateMoves === 1 || matePlyDelay >= 4) {
      const detailedExplanation =
        playedIsWinningMate && bestMateMoves && playedMateMoves
          ? `${san} misses a much faster forced checkmate! Instead of ${details.actionPhrase} (mate in ${playedMateMoves}), playing ${missedIdea} forced checkmate in ${bestMateMoves}${bestPvMateSq ? ` on ${bestPvMateSq}` : ''}.`
          : `${san} misses a forced checkmate! Instead of ${details.actionPhrase}, playing ${missedIdea} would have forced checkmate${bestMateMoves ? ` in ${bestMateMoves}` : ''}${bestPvMateSq ? ` on ${bestPvMateSq}` : ''}.`;

      return {
        classification: 'miss',
        evalBefore,
        evalAfter,
        bestMoveSan,
        comment: bestMateMoves
          ? `${san} is a Miss — ${bestMoveSan} forced mate in ${bestMateMoves}.`
          : `${san} is a Miss — ${bestMoveSan} forced checkmate.`,
        detailedExplanation,
        pvSan: bestPvLine.length > 0 ? bestPvLine : fullPvSan,
      };
    }

    // Delayed a forced mate by 1 move (e.g. M2 -> M3) => Inaccuracy (never Best!)
    const detailedExplanation = `${details.actionPhrase}, which delays forced checkmate${bestMateMoves && playedMateMoves ? ` from M${bestMateMoves} to M${playedMateMoves}` : ''}. Playing ${missedIdea} mated faster.`;
    return {
      classification: 'inaccuracy',
      evalBefore,
      evalAfter,
      bestMoveSan,
      comment: bestMateMoves
        ? `${san} is an Inaccuracy — ${bestMoveSan} forced mate in ${bestMateMoves}.`
        : `${san} is an Inaccuracy — ${bestMoveSan} mated faster.`,
      detailedExplanation,
      pvSan: bestPvLine.length > 0 ? bestPvLine : fullPvSan,
    };
  }

  // 2. GREAT
  if (secondItem && (playedItem.uci === bestItem.uci || (!bestIsWinningMate && wpLoss <= 0.012))) {
    const wpSecond = winProbability(secondItem.score);
    const gapWp = wpBest - wpSecond;
    const gapCp = bestCp - secondItem.score;
    if ((gapWp >= 0.14 || gapCp >= 190) && bestCp > -250) {
      const secondDiffPawns = (gapCp / 100).toFixed(1);
      const detailedExplanation = mateClause
        ? `${san} is a great move — the only winning move on the board! ${details.actionPhrase}, ${mateClause}!${forkClause}`
        : `${san} is a great move and the only critical continuation. ${details.actionPhrase}.${forkClause} Any alternative${secondMoveSan ? ` such as ${secondMoveSan}` : ''} gives away roughly ${secondDiffPawns} pawns of advantage.`;

      return {
        classification: 'great',
        evalBefore,
        evalAfter,
        bestMoveSan,
        comment: `${san} is Great — the only critical move.`,
        detailedExplanation,
        pvSan: fullPvSan,
      };
    }
  }

  // 3. BEST
  if (
    playedItem.uci === bestItem.uci ||
    (bestIsWinningMate && playedIsWinningMate && matePlyDelay === 0) ||
    (!bestIsWinningMate && cpLoss <= 6 && wpLoss <= 0.006)
  ) {
    const detailedExplanation = mateClause
      ? `${san} is the top engine choice! ${details.actionPhrase}, ${mateClause}!${forkClause}`
      : `${san} is the best move. ${details.actionPhrase}, holding the evaluation at ${formatEvalReadable(evalAfter)}.${forkClause}${oppReplyClause}`;

    return {
      classification: 'best',
      evalBefore,
      evalAfter,
      bestMoveSan,
      comment: mateClause ? `${san} is Best — ${mateClause}.` : `${san} is the Best move.`,
      detailedExplanation,
      pvSan: fullPvSan,
    };
  }

  // 4. EXCELLENT
  if (wpLoss <= 0.025 || cpLoss <= 24) {
    const detailedExplanation = mateClause
      ? `${san} is an excellent move — ${details.actionPhrase}, ${mateClause}!`
      : `${san} is an excellent move. ${details.actionPhrase}, staying nearly equal to ${bestMoveSan} (evaluation ${formatEvalReadable(evalAfter)}).${forkClause}`;

    return {
      classification: 'excellent',
      evalBefore,
      evalAfter,
      bestMoveSan,
      comment: `${san} is an Excellent move.`,
      detailedExplanation,
      pvSan: fullPvSan,
    };
  }

  // 5. GOOD
  if (wpLoss <= 0.06 || cpLoss <= 58) {
    const altNote =
      bestMoveSan && bestMoveSan !== san && bestMoveDesc
        ? ` Playing ${bestMoveSan} (${bestMoveDesc.pieceName} to ${bestMoveDesc.toSq}) was slightly more precise.`
        : '';
    const detailedExplanation = `${san} is a solid move. ${details.actionPhrase}, keeping the position at ${formatEvalReadable(evalAfter)}.${altNote}`;

    return {
      classification: 'good',
      evalBefore,
      evalAfter,
      bestMoveSan,
      comment: `${san} is a Good move.`,
      detailedExplanation,
      pvSan: fullPvSan,
    };
  }

  // 6. MISS
  const missedMate = bestCp > MATE_SCORE - 200 && playedCp < MATE_SCORE - 200 && playedCp > -100;
  const missedWin = bestCp >= 280 && playedCp < 110 && playedCp >= -80;
  if (missedMate || missedWin) {
    const missedMateMoves = bestItem.mate !== null ? Math.abs(bestItem.mate) : null;
    const missedIdea = bestMoveDesc
      ? `${bestMoveSan} (${bestMoveDesc.actionPhrase})`
      : bestMoveSan;
    const detailedExplanation = missedMate
      ? `${san} misses a forced checkmate! Instead of ${details.actionPhrase}, playing ${missedIdea} would have forced checkmate${missedMateMoves ? ` in ${missedMateMoves}` : ''}${bestPvMateSq ? ` on ${bestPvMateSq}` : ''}.`
      : `${san} misses a winning tactic. While ${details.actionPhrase} leaves the board at ${formatEvalReadable(evalAfter)}, playing ${missedIdea} would have won a decisive advantage (${formatEvalReadable(evalBefore)}).`;

    return {
      classification: 'miss',
      evalBefore,
      evalAfter,
      bestMoveSan,
      comment: `${san} is a Miss — ${bestMoveSan} was winning.`,
      detailedExplanation,
      pvSan: bestPvLine.length > 0 ? bestPvLine : fullPvSan,
    };
  }

  // 7. INACCURACY
  if (wpLoss <= 0.12 && !(playedCp < -MATE_SCORE + 200 && bestCp > -MATE_SCORE + 200)) {
    const exposedText = exposedPiecePhrase ? `, ${exposedPiecePhrase}` : '';
    const detailedExplanation = `${details.actionPhrase} — a slight inaccuracy${exposedText} (shifting from ${formatEvalReadable(evalBefore)} to ${formatEvalReadable(evalAfter)}).${oppReplyClause} Playing ${bestMoveSan}${bestMoveDesc ? ` (${bestMoveDesc.pieceName} to ${bestMoveDesc.toSq})` : ''} kept stronger control.`;

    return {
      classification: 'inaccuracy',
      evalBefore,
      evalAfter,
      bestMoveSan,
      comment: `${san} is an Inaccuracy — ${bestMoveSan} was stronger.`,
      detailedExplanation,
      pvSan: fullPvSan,
    };
  }

  // 8. MISTAKE
  if (wpLoss <= 0.22 && !(playedCp < -MATE_SCORE + 200 && bestCp > -MATE_SCORE + 200)) {
    const exposedText = exposedPiecePhrase ? `, ${exposedPiecePhrase}` : '';
    const detailedExplanation = `${details.actionPhrase} — a mistake${exposedText} that swings the evaluation from ${formatEvalReadable(evalBefore)} to ${formatEvalReadable(evalAfter)}.${firstReplyDetail ? ` Now ${firstReplyDetail}.` : ''} Playing ${bestMoveSan}${bestMoveDesc ? ` (${bestMoveDesc.actionPhrase})` : ''} would have avoided the damage.`;

    return {
      classification: 'mistake',
      evalBefore,
      evalAfter,
      bestMoveSan,
      comment: `${san} is a Mistake — ${bestMoveSan} was best.`,
      detailedExplanation,
      pvSan: fullPvSan,
    };
  }

  // 9. BLUNDER
  const blunderReason = oppMates && mateMovesAbs
    ? `It walks straight into a forced checkmate in ${mateMovesAbs}${afterMateSq ? ` on ${afterMateSq}` : ''}${firstReplyDetail ? `, starting with ${firstReplyDetail}` : ''}!`
    : exposedPiecePhrase && firstReplyDetail
      ? `It blunders by ${exposedPiecePhrase} — ${firstReplyDetail}, swinging the evaluation from ${formatEvalReadable(evalBefore)} to ${formatEvalReadable(evalAfter)}.`
      : firstReplyDetail
        ? `Now ${firstReplyDetail}, swinging the evaluation from ${formatEvalReadable(evalBefore)} to ${formatEvalReadable(evalAfter)}.`
        : `It drops the evaluation sharply from ${formatEvalReadable(evalBefore)} to ${formatEvalReadable(evalAfter)}.`;

  const detailedExplanation = `${details.actionPhrase} — a blunder! ${blunderReason} Playing ${bestMoveSan}${bestMoveDesc ? ` (${bestMoveDesc.pieceName} to ${bestMoveDesc.toSq})` : ''} was much safer.`;

  return {
    classification: 'blunder',
    evalBefore,
    evalAfter,
    bestMoveSan,
    comment: oppMates && mateMovesAbs
      ? `${san} is a Blunder — allows mate in ${mateMovesAbs}.`
      : `${san} is a Blunder — ${bestMoveSan} was much better.`,
    detailedExplanation,
    pvSan: fullPvSan,
  };
}
