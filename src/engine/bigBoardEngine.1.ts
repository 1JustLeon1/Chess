import type { AnyPieceSymbol, BotMoveResponse, GameModifierId } from '../types/chess.ts';

export const BIG_EMPTY = 0;
export const BIG_PAWN = 1;
export const BIG_KNIGHT = 2;
export const BIG_BISHOP = 3;
export const BIG_ROOK = 4;
export const BIG_QUEEN = 5;
export const BIG_KING = 6;

export const BIG_MATE_SCORE = 30000;
export const INF = 50000;

export const BIG_FLAG_CAPTURE = 1;
export const BIG_FLAG_EP = 2;
export const BIG_FLAG_CASTLE = 4;
export const BIG_FLAG_ADJ_CASTLE = 8;
export const BIG_FLAG_QCASTLE = 16;

export const BIG_FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l', 'm', 'n', 'o', 'p'] as const;
export const BIG_RANKS_8 = ['8', '7', '6', '5', '4', '3', '2', '1'] as const;
export const BIG_RANKS_16 = [
  '16', '15', '14', '13', '12', '11', '10', '9',
  '8', '7', '6', '5', '4', '3', '2', '1',
] as const;

export type BigBoardVariant = 'chess128' | 'chess256';

export const PIECE_VALUES = [0, 100, 320, 345, 510, 940, 20000];
export const PROMO_CHARS = ['', '', 'n', 'b', 'r', 'q'];
export const PIECE_SAN = ['', '', 'N', 'B', 'R', 'Q', 'K'];
export const PIECE_SYMBOLS: AnyPieceSymbol[] = ['p', 'p', 'n', 'b', 'r', 'q', 'k'];

export const KNIGHT_DIRS: ReadonlyArray<[number, number]> = [
  [-2, -1], [-2, 1], [-1, -2], [-1, 2],
  [1, -2], [1, 2], [2, -1], [2, 1],
];
export const BISHOP_DIRS: ReadonlyArray<[number, number]> = [
  [-1, -1], [-1, 1], [1, -1], [1, 1],
];
export const ROOK_DIRS: ReadonlyArray<[number, number]> = [
  [-1, 0], [1, 0], [0, -1], [0, 1],
];
export const KING_DIRS: ReadonlyArray<[number, number]> = [
  [-1, -1], [-1, 0], [-1, 1],
  [0, -1], [0, 1],
  [1, -1], [1, 0], [1, 1],
];

// Bit packing (32-bit int):
// 0..7: from (0..255)
// 8..15: to (0..255)
// 16..18: promo (0 or 2..5)
// 19..23: flags (1=capture, 2=ep, 4=castle, 8=adj-castle, 16=queen-castle)
export function encodeBigMove(from: number, to: number, promo = 0, flags = 0): number {
  return from | (to << 8) | (promo << 16) | (flags << 19);
}
export function bigMoveFrom(m: number): number { return m & 0xff; }
export function bigMoveTo(m: number): number { return (m >> 8) & 0xff; }
export function bigMovePromo(m: number): number { return (m >> 16) & 7; }
export function bigMoveFlags(m: number): number { return (m >> 19) & 31; }

export function bigSqToAlg(sq: number, rows: number): string {
  const r = sq >> 4;
  const f = sq & 15;
  return `${BIG_FILES[f]}${rows - r}`;
}

export function bigAlgToSq(alg: string, rows: number): number {
  if (!alg || alg.length < 2) return -1;
  const f = alg.charCodeAt(0) - 97;
  const rankNum = parseInt(alg.slice(1), 10);
  if (Number.isNaN(rankNum) || f < 0 || f > 15) return -1;
  const r = rows - rankNum;
  if (r < 0 || r >= rows) return -1;
  return (r << 4) | f;
}

export function bigMoveToUci(m: number, rows: number): string {
  const fromSq = bigMoveFrom(m);
  const toSq = bigMoveTo(m);
  const promo = bigMovePromo(m);
  const flags = bigMoveFlags(m);
  if ((flags & BIG_FLAG_ADJ_CASTLE) !== 0) {
    return `${bigSqToAlg(fromSq, rows)}${bigSqToAlg(toSq, rows)}s`;
  }
  return `${bigSqToAlg(fromSq, rows)}${bigSqToAlg(toSq, rows)}${promo ? PROMO_CHARS[promo] : ''}`;
}

export function parseBigUci(uci: string, rows: number): {
  from: number;
  to: number;
  promo: number;
  isAdjCastle: boolean;
} | null {
  const match = uci.trim().toLowerCase().match(/^([a-p])(\d{1,2})([a-p])(\d{1,2})([nbrqs])?$/);
  if (!match) return null;
  const from = bigAlgToSq(`${match[1]}${match[2]}`, rows);
  const to = bigAlgToSq(`${match[3]}${match[4]}`, rows);
  if (from < 0 || to < 0) return null;
  const suffix = match[5];
  const isAdjCastle = suffix === 's';
  const promoMap: Record<string, number> = { n: BIG_KNIGHT, b: BIG_BISHOP, r: BIG_ROOK, q: BIG_QUEEN };
  const promo = suffix && !isAdjCastle ? promoMap[suffix] ?? 0 : 0;
  return { from, to, promo, isAdjCastle };
}

export interface BigRootMoveEval {
  move: number;
  uci: string;
  /** Score from side-to-move perspective */
  score: number;
  /** Score from White perspective */
  scoreWhite: number;
  mate: number | null;
}

export interface BigUndoState {
  captured: number;
  movedPiece: number;
  castling: number;
  qCastling: number;
  epSquare: number;
  halfmove: number;
  fullmove: number;
  wkSq: number;
  bkSq: number;
  hashHi: number;
  hashLo: number;
  prevTurn: number;
  prevSubMovesLeft: number;
}

// Deterministic Zobrist keys for 256 squares × 13 piece states
function makeRng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return s >>> 0;
  };
}
const rng = makeRng(0x51a9c3e7);
export const Z_PIECE_HI = new Uint32Array(256 * 13);
export const Z_PIECE_LO = new Uint32Array(256 * 13);
for (let i = 0; i < 256 * 13; i++) {
  Z_PIECE_HI[i] = rng();
  Z_PIECE_LO[i] = rng();
}
export const Z_SIDE_HI = rng();
export const Z_SIDE_LO = rng();
export const Z_CASTLE_HI = new Uint32Array(16);
export const Z_CASTLE_LO = new Uint32Array(16);
export const Z_QCASTLE_HI = new Uint32Array(16);
export const Z_QCASTLE_LO = new Uint32Array(16);
for (let i = 0; i < 16; i++) {
  Z_CASTLE_HI[i] = rng();
  Z_CASTLE_LO[i] = rng();
  Z_QCASTLE_HI[i] = rng();
  Z_QCASTLE_LO[i] = rng();
}
export const Z_EP_HI = new Uint32Array(257);
export const Z_EP_LO = new Uint32Array(257);
for (let i = 0; i < 257; i++) {
  Z_EP_HI[i] = rng();
  Z_EP_LO[i] = rng();
}

export const TT_SIZE = 1 << 16;
export const TT_MASK = TT_SIZE - 1;
export const TT_EXACT = 1;
export const TT_LOWER = 2;
export const TT_UPPER = 3;

