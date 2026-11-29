import type { BotId, BotMoveResponse, ChessVariant, EvalScore, GameModifierId, MoveClassification } from '../types/chess';
import { generateCheatMove } from './cheatGpt';
import {
  FastChessEngine,
  FLAG_ADJ_CASTLE,
  FLAG_CAPTURE,
  FLAG_CASTLE,
  FLAG_EP,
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

function pickWithNoise<T extends { score: number }>(root: T[], sigmaCp: number): T {
  let best = root[0];
  let bestNoisy = -Infinity;
  for (const r of root) {
    const noisy = r.score + gaussianRandom() * sigmaCp;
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

/** Finds the lowest-value piece of `bySide` currently attacking `targetSq` on an 8x8 board */
function findLowestAttacker8x8(
  engine: FastChessEngine,
  targetSq: number,
  bySide: number,
): { pieceType: number; sq: number } | null {
  const b = engine.board;
  const maxStep = engine.hasMod('max-range-3') ? 3 : 7;
  let best: { pieceType: number; sq: number } | null = null;
  const consider = (pieceType: number, sq: number) => {
    if (!best || PIECE_VALUES[pieceType] < PIECE_VALUES[best.pieceType]) {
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

  // Knight
  const knight = bySide === 1 ? 2 : -2;
  const kDirs = [-33, -31, -18, -14, 14, 18, 31, 33];
  for (const d of kDirs) {
    const s = targetSq + d;
    if ((s & 0x88) === 0 && b[s] === knight) consider(2, s);
  }

  // Diagonal sliders (Bishop / Queen)
  const bishop = bySide === 1 ? 3 : -3;
  const queen = bySide === 1 ? 5 : -5;
  for (const d of [-17, -15, 15, 17]) {
    let s = targetSq + d;
    let step = 1;
    while ((s & 0x88) === 0 && step <= maxStep) {
      const p = b[s];
      if (p !== 0) {
        if (p === bishop) consider(3, s);
        else if (p === queen) consider(5, s);
        break;
      }
      s += d;
      step++;
    }
  }

  // Orthogonal sliders (Rook / Queen)
  const rook = bySide === 1 ? 4 : -4;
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

  // King
  const king = bySide === 1 ? 6 : -6;
  for (const d of [-17, -16, -15, -1, 1, 15, 16, 17]) {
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
  } else if (moverPiece === 2) {
    for (const d of [-33, -31, -18, -14, 14, 18, 31, 33]) {
      const s = fromSq + d;
      if ((s & 0x88) === 0) pushIfEnemy(s);
    }
  } else if (moverPiece === 6) {
    for (const d of [-17, -16, -15, -1, 1, 15, 16, 17]) {
      const s = fromSq + d;
      if ((s & 0x88) === 0) pushIfEnemy(s);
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

  const destSq = (flags & 4) !== 0 ? (side === 1 ? engine.wkSq : engine.bkSq) : to;
  const pieceOnDest = Math.abs(engine.board[destSq]);
  const givesCheck = engine.isInCheck(-side);
  const enemyAtt = findLowestAttacker8x8(engine, destSq, -side);
  const enemyLowestAttacker = enemyAtt ? PIECE_VALUES[enemyAtt.pieceType] : 0;
  const friendlyDefended = engine.isSquareAttacked(destSq, side);

  const movedVal = PIECE_VALUES[pieceOnDest];
  const capVal = PIECE_VALUES[capturedPiece];

  if (pieceOnDest >= 2 && pieceOnDest <= 5 && enemyAtt) {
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
        if (side === 1 ? p >= 2 && p <= 5 : p <= -2 && p >= -5) {
          const val = PIECE_VALUES[Math.abs(p)];
          const att = findLowestAttacker8x8(engine, sq, -side);
          const attVal = att ? PIECE_VALUES[att.pieceType] : 0;
          if (att && (attVal < val - 150 || !engine.isSquareAttacked(sq, side))) {
            if (val - capVal >= 180 && val - capVal > sacValue) {
              isSacrifice = true;
              sacValue = val - capVal;
              sacPieceName = PIECE_NAMES_8X8[Math.abs(p)];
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
  const enemyKingSq = side === 1 ? engine.bkSq : engine.wkSq;
  const ekR = enemyKingSq >> 4;
  const ekF = enemyKingSq & 7;
  const toR = destSq >> 4;
  const toF = destSq & 7;
  const distToEnemyKing = Math.max(Math.abs(ekR - toR), Math.abs(ekF - toF));
  if (distToEnemyKing <= 2 && pieceOnDest >= 2 && pieceOnDest <= 5) {
    tacticBonus += 40;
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

  const enemyKingSq = side === 1 ? engine.bkSq : engine.wkSq;
  if (enemyKingSq >= 0) {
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

  // Under Royal Queen, The Sinister relentlessly hunts the opposing Queen!
  if (engine.hasMod('queen-is-royal')) {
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
      score += (engine.hasMod('extinction') ? 75 : 28) + PIECE_VALUES[capturedPiece] * 0.04;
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
  if (oppMoves.length <= 2) tacticBonus += 75; // Stalemate/checkmate squeeze!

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

  // Squeeze opponent's mobility (remember: stalemate WINS in Tiny House!)
  const oppLegalCount = th.generateLegalMoves().length;
  score += Math.max(0, 12 - oppLegalCount) * 16;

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
      const root = th.searchAllRootMoves(1, 50);
      if (root.length === 0) return null;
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
      const root = th.searchAllRootMoves(1, 70);
      if (root.length === 0) return null;
      if (isCaptureKing && root.length > 1 && Math.random() < 0.3) {
        const nonKingCaps = root.filter((r) => r.score < TH_MATE_SCORE - 200);
        if (nonKingCaps.length > 0) {
          const chosen = pickWithNoise(nonKingCaps, 340);
          return { kind: 'normal', uci: chosen.uci, evalAfter: scoreToEval(chosen.scoreWhite, chosen.mate) };
        }
      }
      const chosen = pickWithNoise(root, 320);
      return { kind: 'normal', uci: chosen.uci, evalAfter: scoreToEval(chosen.scoreWhite, chosen.mate) };
    }

    case 'elo-1000': {
      const raw = th.searchAllRootMoves(2 + extraDepth, 130);
      if (raw.length === 0) return null;
      const root = filterRepetitionMovesTinyhouse(th, raw, seenPositions, botId);
      const chosen = pickWithNoise(root, 150);
      return { kind: 'normal', uci: chosen.uci, evalAfter: scoreToEval(chosen.scoreWhite, chosen.mate) };
    }

    case 'elo-1500': {
      const raw = th.searchAllRootMoves(3 + extraDepth, 210);
      if (raw.length === 0) return null;
      const root = filterRepetitionMovesTinyhouse(th, raw, seenPositions, botId);
      const chosen = pickWithNoise(root, 65);
      return { kind: 'normal', uci: chosen.uci, evalAfter: scoreToEval(chosen.scoreWhite, chosen.mate) };
    }

    case 'elo-2000': {
      const raw = th.searchAllRootMoves(4 + extraDepth, 320);
      if (raw.length === 0) return null;
      const root = filterRepetitionMovesTinyhouse(th, raw, seenPositions, botId);
      const chosen = pickWithNoise(root, 22);
      return { kind: 'normal', uci: chosen.uci, evalAfter: scoreToEval(chosen.scoreWhite, chosen.mate) };
    }

    case 'elo-2500': {
      const raw = th.searchAllRootMoves(5 + extraDepth, 500);
      if (raw.length === 0) return null;
      const root = filterRepetitionMovesTinyhouse(th, raw, seenPositions, botId);
      const chosen = pickWithNoise(root, 8);
      return { kind: 'normal', uci: chosen.uci, evalAfter: scoreToEval(chosen.scoreWhite, chosen.mate) };
    }

    case 'stockfish': {
      const raw = th.searchAllRootMoves(6 + extraDepth, 760);
      if (raw.length === 0) return null;
      const root = filterRepetitionMovesTinyhouse(th, raw, seenPositions, botId);
      const best = root[0];
      return { kind: 'normal', uci: best.uci, evalAfter: scoreToEval(best.scoreWhite, best.mate) };
    }

    case 'mr-brilliant': {
      const raw = th.searchAllRootMoves(5 + extraDepth, 560);
      if (raw.length === 0) return null;
      const root = filterRepetitionMovesTinyhouse(th, raw, seenPositions, botId);
      const bestScore = root[0].score;
      const candidates = root.filter((r) =>
        bestScore > TH_MATE_SCORE - 200 ? r.score > TH_MATE_SCORE - 200 : bestScore - r.score <= 55,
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
      const root = filterRepetitionMovesTinyhouse(th, raw, seenPositions, botId);
      const bestScore = root[0].score;
      const candidates = root.filter((r) =>
        bestScore > TH_MATE_SCORE - 200 ? r.score > TH_MATE_SCORE - 200 : bestScore - r.score <= 48,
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
              goal -= 2_000_000;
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
      const root = filterRepetitionMovesTinyhouse(th, raw, seenPositions, botId);
      const chosen = pickWithNoise(root, 200);
      return { kind: 'normal', uci: chosen.uci, evalAfter: scoreToEval(chosen.scoreWhite, chosen.mate) };
    }
  }
}

// ============================================================================
// MAIN BOT MOVE DISPATCHER (ALL 12 BOTS × ALL 5 VARIANTS × ALL 12 MODIFIERS)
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
): BotMoveResponse | null {
  if (variant === 'tinyhouse') {
    const th = thEngine ?? new TinyhouseEngine();
    return chooseTinyhouseBotMove(th, fen, botId, historyFens, modifiers, subMovesLeft);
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
          return r.score > MATE_SCORE - 200;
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
          return r.score > MATE_SCORE - 200;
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
          if (movedPiece === 6 || (isRoyalQueen && movedPiece === 5)) {
            const kr = toSq >> 4;
            const kf = toSq & 7;
            const centerDist = Math.abs(kr - 3.5) + Math.abs(kf - 3.5);
            goalScore += (7 - centerDist) * 28;
          }

          if (movedPiece >= 1 && (isExtinction ? movedPiece <= 6 : movedPiece <= 5) && engine.isSquareAttacked(toSq, -side)) {
            goalScore += (movedPiece === 6 ? 450 : PIECE_VALUES[movedPiece]) * (isExtinction ? 0.9 : 0.45);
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
  const isCastle = (flags & FLAG_CASTLE) !== 0;
  const isEp = (flags & FLAG_EP) !== 0;
  const isCap = (flags & FLAG_CAPTURE) !== 0;
  const rawPiece = probe.board[from];
  const movedOpponent = rawPiece !== 0 && (rawPiece > 0 ? 1 : -1) !== moverSide;
  const pieceType = Math.abs(rawPiece);
  const capType = isEp ? 1 : isCap ? Math.abs(probe.board[to]) : 0;

  const pieceName = PIECE_NAMES_8X8[pieceType] || 'Piece';
  const fromSq = sqToAlg(from);
  const capturedName = capType ? PIECE_NAMES_8X8[capType] : null;
  const promoName = promo ? PIECE_NAMES_8X8[promo] : null;

  probe.makeMove(matched);
  const destSqNum = isCastle ? (moverSide === 1 ? probe.wkSq : probe.bkSq) : to;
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

  const givesCheck = !probe.isNoCheckMode() && probe.isRoyalInCheck(-moverSide);
  const oppHasNoMoves = probe.turn !== moverSide && probe.generateLegalMoves().length === 0;
  const isCheckmate = givesCheck && oppHasNoMoves && probe.isKingAttacked(-moverSide);
  if (!terminalWinReason && givesCheck && oppHasNoMoves && probe.hasMod('queen-is-royal') && probe.isRoyalQueenAttacked(-moverSide)) {
    terminalWinReason = 'queen-trapped';
  }

  const forkTargets: string[] = [];
  if (!isCastle && !isAdjCastle && !movedOpponent) {
    const moverVal = PIECE_VALUES[afterPieceType] ?? 100;
    const attacked = getDirectAttackedEnemies8x8(probe, destSqNum, moverSide);
    for (const t of attacked) {
      const tVal = PIECE_VALUES[t.pieceType] ?? 0;
      if (t.pieceType === 6 || (tVal >= 320 && (tVal > moverVal || tVal >= 500 || !probe.isSquareAttacked(t.sq, -moverSide)))) {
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
    actionPhrase = `${moverLbl} executes a Swap Castle (${san}), switching the King on ${fromSq} with the adjacent Rook on ${toSq}`;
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
    actionPhrase += probe.hasMod('queen-is-royal') && probe.isRoyalQueenAttacked(-moverSide)
      ? `, attacking ${oppLbl}'s Royal Queen`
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
    isCastle,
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
      const destSq = (moveFlags(m) & FLAG_CASTLE) !== 0 ? (probe.turn === -1 ? probe.wkSq : probe.bkSq) : moveTo(m);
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
  const moverLbl = sideLabel(moverSide);
  const oppLbl = sideLabel(-moverSide);
  let worstHanging: { val: number; text: string } | null = null;

  for (let r = 0; r < 8; r++) {
    for (let f = 0; f < 8; f++) {
      const sq = (r << 4) | f;
      const p = probe.board[sq];
      if (p === 0 || p * moverSide <= 0) continue;
      const pType = Math.abs(p);
      if (pType === 6 && !probe.isNoCheckMode()) continue;
      const val = pType === 6 ? 1200 : PIECE_VALUES[pType];
      const att = findLowestAttacker8x8(probe, sq, -moverSide);
      if (!att) continue;
      const attVal = PIECE_VALUES[att.pieceType];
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

      if (oppLegal.length === 0 && !th.isNoCheckMode()) {
        th.popRepetition();
        th.unmakeMove(matchedMove);
        const winKind = givesCheck ? 'Checkmate' : 'Winning Stalemate';
        return {
          classification: 'best',
          evalAfter: { cp: moverSide === 1 ? TH_MATE_SCORE : -TH_MATE_SCORE, mate: 0 },
          comment: `${san} delivers ${winKind}!`,
          detailedExplanation: givesCheck
            ? `${actionPhrase}, delivering immediate checkmate on ${toSquare}! ${oppLbl}'s King has no escape squares.`
            : `${actionPhrase}, sealing a winning stalemate on ${toSquare}! In Tiny House Chess, leaving ${oppLbl} with zero legal moves wins the game.`,
        };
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
    if (pvProbe.isTerminalLoss(pvProbe.turn) || pvProbe.generateLegalMoves().length === 0) {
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
    ? `forcing a win (checkmate or stalemate) in ${mateMovesAbs}${afterMateSq ? ` on ${afterMateSq}` : ''}`
    : '';
  const forkClause =
    forkTargets.length >= 2
      ? ` It forks ${forkTargets[0]} and ${forkTargets[1]}.`
      : '';
  const replyClause = firstReplyDetail ? ` Strongest reply: ${firstReplyDetail}.` : '';

  const isNotAlreadyCrushing = bestCp < 650 && bestCp > -250;
  if (sacInfo.isSacrifice && isNotAlreadyCrushing && (wpLoss <= 0.03 || playedCp >= 220) && cpLoss <= 50) {
    const sacPhrase =
      sacInfo.sacPieceName && sacInfo.sacSquare
        ? sacInfo.attackerPieceName && sacInfo.attackerSquare
          ? `sacrificing ${moverLbl}'s ${sacInfo.sacPieceName} on ${sacInfo.sacSquare} (which ${oppLbl}'s ${sacInfo.attackerPieceName} on ${sacInfo.attackerSquare} can take)`
          : `sacrificing ${moverLbl}'s ${sacInfo.sacPieceName} on ${sacInfo.sacSquare}`
        : `sacrificing ${moverLbl}'s ${pieceName} on ${toSquare}`;
    return {
      classification: 'brilliant',
      evalBefore,
      evalAfter,
      bestMoveSan,
      comment: mateClause
        ? `${san} is Brilliant! Sacrifice ${mateClause}.`
        : `${san} is Brilliant! Sacrificing the ${sacInfo.sacPieceName ?? pieceName} on ${sacInfo.sacSquare ?? toSquare}.`,
      detailedExplanation: mateClause
        ? `${san} is a brilliant move, ${sacPhrase} and ${mateClause}!${forkClause}`
        : `${actionPhrase} — a brilliant tactic ${sacPhrase} to dominate the 4×4 board (${formatEvalReadable(evalAfter)}).${forkClause}${replyClause}`,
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

  if (playedItem.uci === bestItem.uci || (cpLoss <= 8 && wpLoss <= 0.008)) {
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
    ? `It walks straight into a forced defeat (checkmate or stalemate) in ${mateMovesAbs}${afterMateSq ? ` on ${afterMateSq}` : ''}!`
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
): MoveAnalysisResult {
  if (variant === 'tinyhouse') {
    const th = thEngine ?? new TinyhouseEngine();
    return analyzeTinyhouseMove(th, fenBefore, uci, san, fenAfter, historyFens, modifiers, subMovesLeft);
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

  // 1. BRILLIANT (names exact sacrificed piece, square, and opposing capturer!)
  const isNotAlreadyCrushing = bestCp < 650 && bestCp > -250;
  if (
    sacInfo.isSacrifice &&
    isNotAlreadyCrushing &&
    (wpLoss <= 0.025 || playedCp >= 220) &&
    cpLoss <= 45
  ) {
    const exactSacPiece = sacInfo.sacPieceName ?? details.pieceName;
    const exactSacSq = sacInfo.sacSquare ?? details.toSq;
    const capturerNote =
      sacInfo.attackerPieceName && sacInfo.attackerSquare
        ? `, which ${oppLbl}'s ${sacInfo.attackerPieceName} on ${sacInfo.attackerSquare} can take`
        : '';

    const sacVerb = sacInfo.isMovedPieceSac
      ? `sacrificing ${moverLbl}'s ${exactSacPiece} on ${exactSacSq}${capturerNote}`
      : `deliberately leaving ${moverLbl}'s ${exactSacPiece} on ${exactSacSq} en prise${capturerNote}`;

    const detailedExplanation = mateClause
      ? `Brilliant sacrifice! ${details.actionPhrase}, ${sacVerb} and ${mateClause}!${forkClause}`
      : `Brilliant sacrifice! ${details.actionPhrase}, ${sacVerb} to seize a decisive tactical initiative (${formatEvalReadable(evalAfter)}).${forkClause}${oppReplyClause}`;

    return {
      classification: 'brilliant',
      evalBefore,
      evalAfter,
      bestMoveSan,
      comment: mateClause
        ? `${san} is Brilliant! Sacrificing the ${exactSacPiece} on ${exactSacSq}, ${mateClause}.`
        : `${san} is Brilliant! Sacrificing the ${exactSacPiece} on ${exactSacSq}.`,
      detailedExplanation,
      pvSan: fullPvSan,
    };
  }

  // 2. GREAT
  if (secondItem && (playedItem.uci === bestItem.uci || wpLoss <= 0.012)) {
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
  if (playedItem.uci === bestItem.uci || (cpLoss <= 6 && wpLoss <= 0.006)) {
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
