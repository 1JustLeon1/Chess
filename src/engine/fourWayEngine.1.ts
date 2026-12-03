import type { PieceSymbol } from 'chess.js';
import type { FourWayColor } from '../types/chess.ts';

export const FW_FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l', 'm', 'n'] as const;
export const FW_RANKS = ['14', '13', '12', '11', '10', '9', '8', '7', '6', '5', '4', '3', '2', '1'] as const;
export const FW_SEAT_ORDER: FourWayColor[] = ['w', 'l', 'b', 'd'];

export const FW_EMPTY = 0;
export const FW_PAWN = 1;
export const FW_KNIGHT = 2;
export const FW_BISHOP = 3;
export const FW_ROOK = 4;
export const FW_QUEEN = 5;
export const FW_KING = 6;

export const SEAT_CHAR: FourWayColor[] = ['w', 'l', 'b', 'd'];
export const CHAR_TO_SEAT: Record<string, number> = { w: 0, l: 1, b: 2, d: 3 };
export const TYPE_TO_CHAR = ['', 'P', 'N', 'B', 'R', 'Q', 'K'];
export const TYPE_TO_SYM: Array<PieceSymbol | ''> = ['', 'p', 'n', 'b', 'r', 'q', 'k'];
export const CHAR_TO_TYPE: Record<string, number> = {
  P: 1, N: 2, B: 3, R: 4, Q: 5, K: 6,
  p: 1, n: 2, b: 3, r: 4, q: 5, k: 6,
};

export const SEAT_LABELS: Record<FourWayColor, string> = {
  w: 'White',
  l: 'Light Grey',
  b: 'Black',
  d: 'Dark Grey',
};

export const FW_PIECE_NAMES: Record<number, string> = {
  [FW_PAWN]: 'Pawn',
  [FW_KNIGHT]: 'Knight',
  [FW_BISHOP]: 'Bishop',
  [FW_ROOK]: 'Rook',
  [FW_QUEEN]: 'Queen',
  [FW_KING]: 'King',
};

export const FW_PIECE_POINTS = [0, 1, 3, 5, 5, 9, 20];
export const FW_PIECE_CP = [0, 100, 320, 345, 515, 930, 20000];

export const KNIGHT_OFFS: ReadonlyArray<[number, number]> = [
  [-2, -1], [-2, 1], [-1, -2], [-1, 2],
  [1, -2], [1, 2], [2, -1], [2, 1],
];
export const BISHOP_DIRS: ReadonlyArray<[number, number]> = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
export const ROOK_DIRS: ReadonlyArray<[number, number]> = [[-1, 0], [1, 0], [0, -1], [0, 1]];
export const QUEEN_DIRS: ReadonlyArray<[number, number]> = [...BISHOP_DIRS, ...ROOK_DIRS];

/** Forward step, start line, 8th-rank promotion line, and diagonal capture vectors per seat (0=w, 1=l, 2=b, 3=d) */
export const PAWN_SPEC: ReadonlyArray<{
  dr: number;
  dc: number;
  caps: ReadonlyArray<[number, number]>;
  isStart: (r: number, c: number) => boolean;
  isPromo: (r: number, c: number) => boolean;
  progress: (r: number, c: number) => number;
}> = [
  // 0: White (Bottom -> UP)
  {
    dr: -1,
    dc: 0,
    caps: [[-1, -1], [-1, 1]],
    isStart: (r) => r === 12,
    isPromo: (r) => r === 6,
    progress: (r) => Math.max(0, 12 - r),
  },
  // 1: Light Grey (Left -> RIGHT)
  {
    dr: 0,
    dc: 1,
    caps: [[-1, 1], [1, 1]],
    isStart: (_r, c) => c === 1,
    isPromo: (_r, c) => c === 7,
    progress: (_r, c) => Math.max(0, c - 1),
  },
  // 2: Black (Top -> DOWN)
  {
    dr: 1,
    dc: 0,
    caps: [[1, -1], [1, 1]],
    isStart: (r) => r === 1,
    isPromo: (r) => r === 7,
    progress: (r) => Math.max(0, r - 1),
  },
  // 3: Dark Grey (Right -> LEFT)
  {
    dr: 0,
    dc: -1,
    caps: [[-1, -1], [1, -1]],
    isStart: (_r, c) => c === 12,
    isPromo: (_r, c) => c === 6,
    progress: (_r, c) => Math.max(0, 12 - c),
  },
];

export interface CastleDef {
  bit: number;
  token: string;
  kingFrom: number;
  kingTo: number;
  rookFrom: number;
  rookTo: number;
  emptySqs: number[];
  safeSqs: number[];
}

function sqOf(r: number, c: number): number {
  return r * 14 + c;
}

export const CASTLE_DEFS: ReadonlyArray<[CastleDef, CastleDef]> = [
  // Seat 0: White (K h1=(13,7), short R k1=(13,10), long R d1=(13,3))
  [
    {
      bit: 1 << 0,
      token: 'wK',
      kingFrom: sqOf(13, 7),
      kingTo: sqOf(13, 9),
      rookFrom: sqOf(13, 10),
      rookTo: sqOf(13, 8),
      emptySqs: [sqOf(13, 8), sqOf(13, 9)],
      safeSqs: [sqOf(13, 7), sqOf(13, 8), sqOf(13, 9)],
    },
    {
      bit: 1 << 1,
      token: 'wQ',
      kingFrom: sqOf(13, 7),
      kingTo: sqOf(13, 5),
      rookFrom: sqOf(13, 3),
      rookTo: sqOf(13, 6),
      emptySqs: [sqOf(13, 4), sqOf(13, 5), sqOf(13, 6)],
      safeSqs: [sqOf(13, 7), sqOf(13, 6), sqOf(13, 5)],
    },
  ],
  // Seat 1: Light Grey (K a8=(6,0), short R a11=(3,0), long R a4=(10,0))
  [
    {
      bit: 1 << 2,
      token: 'lK',
      kingFrom: sqOf(6, 0),
      kingTo: sqOf(4, 0),
      rookFrom: sqOf(3, 0),
      rookTo: sqOf(5, 0),
      emptySqs: [sqOf(5, 0), sqOf(4, 0)],
      safeSqs: [sqOf(6, 0), sqOf(5, 0), sqOf(4, 0)],
    },
    {
      bit: 1 << 3,
      token: 'lQ',
      kingFrom: sqOf(6, 0),
      kingTo: sqOf(8, 0),
      rookFrom: sqOf(10, 0),
      rookTo: sqOf(7, 0),
      emptySqs: [sqOf(7, 0), sqOf(8, 0), sqOf(9, 0)],
      safeSqs: [sqOf(6, 0), sqOf(7, 0), sqOf(8, 0)],
    },
  ],
  // Seat 2: Black (K g14=(0,6), short R d14=(0,3), long R k14=(0,10))
  [
    {
      bit: 1 << 4,
      token: 'bK',
      kingFrom: sqOf(0, 6),
      kingTo: sqOf(0, 4),
      rookFrom: sqOf(0, 3),
      rookTo: sqOf(0, 5),
      emptySqs: [sqOf(0, 5), sqOf(0, 4)],
      safeSqs: [sqOf(0, 6), sqOf(0, 5), sqOf(0, 4)],
    },
    {
      bit: 1 << 5,
      token: 'bQ',
      kingFrom: sqOf(0, 6),
      kingTo: sqOf(0, 8),
      rookFrom: sqOf(0, 10),
      rookTo: sqOf(0, 7),
      emptySqs: [sqOf(0, 7), sqOf(0, 8), sqOf(0, 9)],
      safeSqs: [sqOf(0, 6), sqOf(0, 7), sqOf(0, 8)],
    },
  ],
  // Seat 3: Dark Grey (K n7=(7,13), short R n4=(10,13), long R n11=(3,13))
  [
    {
      bit: 1 << 6,
      token: 'dK',
      kingFrom: sqOf(7, 13),
      kingTo: sqOf(9, 13),
      rookFrom: sqOf(10, 13),
      rookTo: sqOf(8, 13),
      emptySqs: [sqOf(8, 13), sqOf(9, 13)],
      safeSqs: [sqOf(7, 13), sqOf(8, 13), sqOf(9, 13)],
    },
    {
      bit: 1 << 7,
      token: 'dQ',
      kingFrom: sqOf(7, 13),
      kingTo: sqOf(5, 13),
      rookFrom: sqOf(3, 13),
      rookTo: sqOf(6, 13),
      emptySqs: [sqOf(6, 13), sqOf(5, 13), sqOf(4, 13)],
      safeSqs: [sqOf(7, 13), sqOf(6, 13), sqOf(5, 13)],
    },
  ],
];

export function isFourWayPlayable(r: number, c: number): boolean {
  if (r < 0 || r >= 14 || c < 0 || c >= 14) return false;
  if ((r < 3 || r > 10) && (c < 3 || c > 10)) return false;
  return true;
}

export function fwMakePiece(seat: number, type: number): number {
  return ((seat + 1) << 3) | type;
}

export function fwSeatOf(cell: number): number {
  return (cell >> 3) - 1;
}

export function fwTypeOf(cell: number): number {
  return cell & 7;
}

export function fwSqToAlg(sq: number): string {
  const r = Math.floor(sq / 14);
  const c = sq % 14;
  return `${FW_FILES[c]}${14 - r}`;
}

export function fwAlgToSq(alg: string): number {
  if (!alg || alg.length < 2) return -1;
  const c = alg.charCodeAt(0) - 97;
  const rank = parseInt(alg.slice(1), 10);
  if (c < 0 || c >= 14 || Number.isNaN(rank) || rank < 1 || rank > 14) return -1;
  const r = 14 - rank;
  if (!isFourWayPlayable(r, c)) return -1;
  return r * 14 + c;
}

export interface FourWayEpEntry {
  sq: number;
  victimSq: number;
  owner: number;
}

export interface FourWayMove {
  from: number;
  to: number;
  promo: number; // 0 or 2..5
  isCapture: boolean;
  isEp: boolean;
  epVictimSq: number;
  isCastle: boolean;
  castleRookFrom: number;
  castleRookTo: number;
  isDoublePush: boolean;
}

export function fwMoveToUci(m: FourWayMove): string {
  const base = `${fwSqToAlg(m.from)}${fwSqToAlg(m.to)}`;
  return m.promo ? `${base}${TYPE_TO_SYM[m.promo]}` : base;
}

export function fwSeatToColor(seat: number): FourWayColor {
  return SEAT_CHAR[seat] ?? 'w';
}

export function fwColorToSeat(color: FourWayColor): number {
  return CHAR_TO_SEAT[color] ?? 0;
}

export interface FourWaySnapshot {
  board: Int8Array;
  turn: number;
  castling: number;
  ep: FourWayEpEntry[];
  eliminated: [boolean, boolean, boolean, boolean];
  scores: [number, number, number, number];
  halfmove: number;
  fullmove: number;
  kingSq: [number, number, number, number];
}
