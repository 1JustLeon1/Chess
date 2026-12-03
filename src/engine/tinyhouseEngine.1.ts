import type { AnyPieceSymbol, BotMoveResponse, GameModifierId } from '../types/chess.ts';
import { modifierKeySignature } from '../data/modifiers.ts';

/**
 * Authentic 4x4 Tiny House Chess Engine (PyChess / Chess.com variant):
 * - 4x4 board (a1..d4): rows 0..3 (rank 4..1), cols 0..3 (files a..d)
 * - Pieces: Pawn (p), Fers (f - 1 diagonal), Wazir (w - 1 orthogonal),
 *   Horse (u - Xiangqi horse: 1 orthogonal unblocked + 1 diagonal), King (k - 1 any dir)
 * - Crazyhouse Drops: Captured pieces enter capturer's reserve and can be dropped on any empty square
 *   (Pawns cannot be dropped on rank 1 or rank 4)
 * - Promotion: Pawns reaching rank 4 (White) or rank 1 (Black) promote to Fers (f), Wazir (w), or Horse (u)
 * - Stalemate = DRAW (0 cp), matching standard chess rules
 */

export const TH_EMPTY = 0;
export const TH_WP = 1, TH_WF = 2, TH_WW = 3, TH_WU = 4, TH_WK = 5;
export const TH_BP = -1, TH_BF = -2, TH_BW = -3, TH_BU = -4, TH_BK = -5;

export const TH_MATE_SCORE = 30000;
export const TH_INF = 50000;

export const TH_FILES = ['a', 'b', 'c', 'd'] as const;
export const TH_RANKS = ['4', '3', '2', '1'] as const;

// Piece values: [0, Pawn, Fers, Wazir, Horse, King]
export const TH_BOARD_VALUE = [0, 115, 195, 270, 345, 0];
export const TH_HAND_VALUE = [0, 138, 225, 305, 380, 0];

export const TH_CHAR_TO_PIECE: Record<string, number> = {
  P: TH_WP, F: TH_WF, W: TH_WW, U: TH_WU, K: TH_WK,
  p: TH_BP, f: TH_BF, w: TH_BW, u: TH_BU, k: TH_BK,
};

export const TH_PIECE_TO_SYMBOL: AnyPieceSymbol[] = ['p', 'p', 'f', 'w', 'u', 'k'];
export const TH_PIECE_TO_UPPER = ['', 'P', 'F', 'W', 'U', 'K'];

export const TH_PIECE_NAME: Record<number, string> = {
  1: 'Pawn',
  2: 'Fers',
  3: 'Wazir',
  4: 'Horse',
  5: 'King',
};

// Move encoding (32-bit int):
// bits 0..4: from (0..15 for board square, or 16..19 for drop piece type 1..4)
// bits 5..8: to (0..15)
// bits 9..11: promo (0 or 2..4 -> f, w, u)
// bit 12: isDrop
// bit 13: isCapture
export function encodeThMove(from: number, to: number, promo = 0, isDrop = false, isCapture = false): number {
  return (from & 31) | ((to & 15) << 5) | ((promo & 7) << 9) | (isDrop ? 1 << 12 : 0) | (isCapture ? 1 << 13 : 0);
}
export function thMoveFrom(m: number): number { return m & 31; }
export function thMoveTo(m: number): number { return (m >> 5) & 15; }
export function thMovePromo(m: number): number { return (m >> 9) & 7; }
export function thMoveIsDrop(m: number): boolean { return ((m >> 12) & 1) === 1; }
export function thMoveIsCapture(m: number): boolean { return ((m >> 13) & 1) === 1; }

export function thSqToAlg(sq: number): string {
  const r = sq >> 2;
  const f = sq & 3;
  return `${TH_FILES[f]}${4 - r}`;
}

export function thAlgToSq(alg: string): number {
  const f = alg.charCodeAt(0) - 97;
  const r = 4 - parseInt(alg[1], 10);
  return (r << 2) | f;
}

export function thMoveToUci(m: number): string {
  const to = thSqToAlg(thMoveTo(m));
  if (thMoveIsDrop(m)) {
    const pieceType = thMoveFrom(m) - 15; // 1..4
    return `${TH_PIECE_TO_UPPER[pieceType]}@${to}`;
  }
  const from = thSqToAlg(thMoveFrom(m));
  const promo = thMovePromo(m);
  const promoChar = promo ? TH_PIECE_TO_SYMBOL[promo] : '';
  return `${from}${to}${promoChar}`;
}

// Center preference on 4x4: b3(5), c3(6), b2(9), c2(10) are golden!
export const CENTER_BONUS = [
  0, 8, 8, 0,
  8, 28, 28, 8,
  8, 28, 28, 8,
  0, 8, 8, 0,
];

export const WHITE_PAWN_PST = [
  0, 0, 0, 0,
  60, 75, 75, 60,
  18, 28, 28, 18,
  0, 0, 0, 0,
];

export const BLACK_PAWN_PST = [
  0, 0, 0, 0,
  18, 28, 28, 18,
  60, 75, 75, 60,
  0, 0, 0, 0,
];

// Zobrist hashing for Tinyhouse
let thSeed = 0x51a7f3c9;
function thRand32(): number {
  thSeed ^= thSeed << 13;
  thSeed ^= thSeed >>> 17;
  thSeed ^= thSeed << 5;
  return thSeed >>> 0;
}

export const TH_Z_BOARD_H1 = new Uint32Array(10 * 16);
export const TH_Z_BOARD_H2 = new Uint32Array(10 * 16);
for (let i = 0; i < 10 * 16; i++) {
  TH_Z_BOARD_H1[i] = thRand32();
  TH_Z_BOARD_H2[i] = thRand32();
}
// Pockets: 2 sides * 4 types (1..4) * 9 counts (0..8)
export const TH_Z_HAND_H1 = new Uint32Array(2 * 5 * 10);
export const TH_Z_HAND_H2 = new Uint32Array(2 * 5 * 10);
for (let i = 0; i < TH_Z_HAND_H1.length; i++) {
  TH_Z_HAND_H1[i] = thRand32();
  TH_Z_HAND_H2[i] = thRand32();
}
export const TH_Z_SIDE_H1 = thRand32();
export const TH_Z_SIDE_H2 = thRand32();
export const TH_Z_SUBMOVE_H1 = thRand32();
export const TH_Z_SUBMOVE_H2 = thRand32();

export function thBoardZIdx(piece: number, sq: number): number {
  const pIdx = piece > 0 ? piece - 1 : 5 + (-piece - 1);
  return pIdx * 16 + sq;
}

export function thHandZIdx(sideIdx: number, pType: number, count: number): number {
  return (sideIdx * 5 + pType) * 10 + Math.min(9, count);
}

export const TH_TT_SIZE = 1 << 16;
export const TH_TT_MASK = TH_TT_SIZE - 1;
export const TT_EXACT = 1;
export const TT_ALPHA = 2;
export const TT_BETA = 3;

export interface ThRootMoveEval {
  move: number;
  uci: string;
  score: number;
  scoreWhite: number;
  mate: number | null;
}

export interface ThUndoState {
  origPiece: number;
  captured: number;
  halfmove: number;
  fullmove: number;
  h1: number;
  h2: number;
  wkSq: number;
  bkSq: number;
  prevTurn: number;
  prevSubMovesLeft: number;
}

// Xiangqi Horse moves: [legDR, legDF, dest1DR, dest1DF, dest2DR, dest2DF]
export const HORSE_STEPS: Array<[number, number, number, number, number, number]> = [
  [-1, 0, -2, -1, -2, 1],
  [1, 0, 2, -1, 2, 1],
  [0, -1, -1, -2, 1, -2],
  [0, 1, -1, 2, 1, 2],
];

export const WAZIR_DIRS: Array<[number, number]> = [[-1, 0], [1, 0], [0, -1], [0, 1]];
export const FERS_DIRS: Array<[number, number]> = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
export const KING_DIRS: Array<[number, number]> = [
  [-1, -1], [-1, 0], [-1, 1],
  [0, -1], [0, 1],
  [1, -1], [1, 0], [1, 1],
];

