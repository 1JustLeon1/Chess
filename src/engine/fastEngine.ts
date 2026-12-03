/**
 * High-performance 0x88 Alpha-Beta Chess Engine with PeSTO Tapered Evaluation,
 * Quiescence Search, Zobrist Transposition Table, Killer/History Heuristics,
 * and Root Multi-PV evaluation. Runs inside a Web Worker for zero UI jank.
 */

import type { GameModifierId } from '../types/chess.ts';
import { modifierKeySignature } from '../data/modifiers.ts';

// Piece encodings: 1..6 White (P,N,B,R,Q,K), -1..-6 Black
export const EMPTY = 0;
export const WP = 1, WN = 2, WB = 3, WR = 4, WQ = 5, WK = 6;
export const BP = -1, BN = -2, BB = -3, BR = -4, BQ = -5, BK = -6;

export const MATE_SCORE = 30000;
const INF = 50000;

// Castling bitmask
const CASTLE_WK = 1;
const CASTLE_WQ = 2;
const CASTLE_BK = 4;
const CASTLE_BQ = 8;

// PeSTO Middlegame & Endgame Piece Values (Ronald Friederich)
const MG_VALUE = [0, 82, 337, 365, 477, 1025, 0];
const EG_VALUE = [0, 94, 281, 297, 512, 936, 0];
const PHASE_WEIGHT = [0, 0, 1, 1, 2, 4, 0];

// PeSTO Piece-Square Tables (indexed a8=0 .. h1=63 for White; flipped vertically for Black)
const MG_PAWN_TABLE = [
  0, 0, 0, 0, 0, 0, 0, 0,
  98, 134, 61, 95, 68, 126, 34, -11,
  -6, 7, 26, 31, 65, 56, 25, -20,
  -14, 13, 6, 21, 23, 12, 17, -23,
  -27, -2, -5, 12, 17, 6, 10, -25,
  -26, -4, -4, -10, 3, 3, 33, -12,
  -35, -1, -20, -23, -15, 24, 38, -22,
  0, 0, 0, 0, 0, 0, 0, 0,
];
const EG_PAWN_TABLE = [
  0, 0, 0, 0, 0, 0, 0, 0,
  178, 173, 158, 134, 147, 132, 165, 187,
  94, 100, 85, 67, 56, 53, 82, 84,
  32, 24, 13, 5, -2, 4, 17, 17,
  13, 9, -3, -7, -7, -8, 3, -1,
  4, 7, -6, 1, 0, -5, -1, -8,
  13, 8, 8, 10, 13, 0, 2, -7,
  0, 0, 0, 0, 0, 0, 0, 0,
];
const MG_KNIGHT_TABLE = [
  -167, -89, -34, -49, 61, -97, -15, -107,
  -73, -41, 72, 36, 23, 62, 7, -17,
  -47, 60, 37, 65, 84, 129, 73, 44,
  -9, 17, 19, 53, 37, 69, 18, 22,
  -13, 4, 16, 13, 28, 19, 21, -8,
  -23, -9, 12, 10, 19, 17, 25, -16,
  -29, -53, -12, -3, -1, 18, -14, -19,
  -105, -21, -58, -33, -17, -28, -19, -23,
];
const EG_KNIGHT_TABLE = [
  -58, -38, -13, -28, -31, -27, -63, -99,
  -25, -8, -25, -2, -9, -25, -24, -52,
  -24, -20, 10, 9, -1, -9, -19, -41,
  -17, 3, 22, 22, 22, 11, 8, -18,
  -18, -6, 16, 25, 16, 17, 4, -18,
  -23, -3, -1, 15, 10, -3, -20, -22,
  -42, -20, -10, -5, -2, -20, -23, -44,
  -29, -51, -23, -15, -22, -18, -50, -64,
];
const MG_BISHOP_TABLE = [
  -29, 4, -82, -37, -25, -42, 7, -8,
  -26, 16, -18, -13, 30, 59, 18, -47,
  -16, 37, 43, 40, 35, 50, 37, -2,
  -4, 5, 19, 50, 37, 37, 7, -2,
  -6, 13, 13, 26, 34, 12, 10, 4,
  0, 15, 15, 15, 14, 27, 18, 10,
  4, 15, 16, 0, 7, 21, 33, 1,
  -33, -3, -14, -21, -13, -12, -39, -21,
];
const EG_BISHOP_TABLE = [
  -14, -21, -11, -8, -7, -9, -17, -24,
  -8, -4, 7, -12, -3, -13, -4, -14,
  2, -8, 0, -1, -2, 6, 0, 4,
  -3, 9, 12, 9, 14, 10, 3, 2,
  -6, 3, 13, 19, 7, 10, -3, -9,
  -12, -3, 8, 10, 13, 3, -7, -15,
  -14, -18, -7, -1, 4, -9, -15, -27,
  -23, -9, -23, -5, -9, -16, -5, -17,
];
const MG_ROOK_TABLE = [
  32, 42, 32, 51, 63, 9, 31, 43,
  27, 32, 58, 62, 80, 67, 26, 44,
  -5, 19, 26, 36, 17, 45, 61, 16,
  -24, -11, 7, 26, 24, 35, -8, -20,
  -36, -26, -12, -1, 9, -7, 6, -23,
  -45, -25, -16, -17, 3, 0, -5, -33,
  -44, -16, -20, -9, -1, 11, -6, -71,
  -19, -13, 1, 17, 16, 7, -37, -26,
];
const EG_ROOK_TABLE = [
  13, 10, 18, 15, 12, 12, 8, 5,
  11, 13, 13, 11, -3, 3, 8, 3,
  7, 7, 7, 5, 4, -3, -5, -3,
  4, 3, 13, 1, 2, 1, -1, 2,
  3, 5, 8, 4, -5, -6, -8, -11,
  -4, 0, -5, -1, -7, -12, -8, -16,
  -6, -6, 0, 2, -9, -9, -11, -3,
  -9, 2, 3, -1, -5, -13, 4, -20,
];
const MG_QUEEN_TABLE = [
  -28, 0, 29, 12, 59, 44, 43, 45,
  -24, -39, -5, 1, -16, 57, 28, 54,
  -13, -17, 7, 8, 29, 56, 47, 57,
  -27, -27, -16, -16, -1, 17, -2, 1,
  -9, -26, -9, -10, -2, -4, 3, -3,
  -14, 2, -11, -2, -5, 2, 14, 5,
  -35, -8, 11, 2, 8, 15, -3, 1,
  -1, -18, -9, 10, -15, -25, -31, -50,
];
const EG_QUEEN_TABLE = [
  -9, 22, 22, 27, 27, 19, 10, 20,
  -17, 20, 32, 41, 58, 25, 30, 0,
  -20, 6, 9, 49, 47, 35, 19, 9,
  3, 22, 24, 45, 57, 40, 57, 36,
  -18, 28, 19, 47, 31, 34, 39, 23,
  -16, -27, 15, 6, 9, 17, 10, 5,
  -22, -23, -30, -16, -16, -23, -36, -32,
  -33, -28, -22, -43, -5, -32, -20, -41,
];
const MG_KING_TABLE = [
  -65, 23, 16, -15, -56, -34, 2, 13,
  29, -1, -20, -7, -8, -4, -38, -29,
  -9, 24, 2, -16, -20, 6, 22, -22,
  -17, -20, -12, -27, -30, -25, -14, -36,
  -49, -1, -27, -39, -46, -44, -33, -51,
  -14, -14, -22, -46, -44, -30, -15, -27,
  1, 7, -8, -64, -43, -16, 9, 8,
  -15, 36, 12, -54, 8, -28, 24, 14,
];
const EG_KING_TABLE = [
  -74, -35, -18, -18, -11, 15, 4, -17,
  -12, 17, 14, 17, 17, 38, 23, 11,
  10, 17, 23, 15, 20, 45, 44, 13,
  -8, 22, 24, 27, 26, 33, 26, 3,
  -18, -4, 21, 24, 27, 23, 9, -11,
  -19, -3, 11, 21, 23, 16, 7, -9,
  -27, -11, 4, 13, 14, 4, -5, -17,
  -53, -34, -21, -11, -28, -14, -24, -43,
];

const MG_PST = [null, MG_PAWN_TABLE, MG_KNIGHT_TABLE, MG_BISHOP_TABLE, MG_ROOK_TABLE, MG_QUEEN_TABLE, MG_KING_TABLE];
const EG_PST = [null, EG_PAWN_TABLE, EG_KNIGHT_TABLE, EG_BISHOP_TABLE, EG_ROOK_TABLE, EG_QUEEN_TABLE, EG_KING_TABLE];

// Precompute 128-indexed PST tables for speed
const MG_WHITE = Array.from({ length: 7 }, () => new Int16Array(128));
const EG_WHITE = Array.from({ length: 7 }, () => new Int16Array(128));
const MG_BLACK = Array.from({ length: 7 }, () => new Int16Array(128));
const EG_BLACK = Array.from({ length: 7 }, () => new Int16Array(128));

for (let p = 1; p <= 6; p++) {
  const mg = MG_PST[p]!;
  const eg = EG_PST[p]!;
  for (let r = 0; r < 8; r++) {
    for (let f = 0; f < 8; f++) {
      const sq0x88 = (r << 4) | f;
      const idxW = r * 8 + f;
      const idxB = (7 - r) * 8 + f;
      MG_WHITE[p][sq0x88] = MG_VALUE[p] + mg[idxW];
      EG_WHITE[p][sq0x88] = EG_VALUE[p] + eg[idxW];
      MG_BLACK[p][sq0x88] = MG_VALUE[p] + mg[idxB];
      EG_BLACK[p][sq0x88] = EG_VALUE[p] + eg[idxB];
    }
  }
}

// Move bit-packing in 32-bit integer:
// bits 0..6: from (0x88, 0..119)
// bits 7..13: to (0x88, 0..119)
// bits 14..16: promo piece type (0 or 2..5)
// bits 17..21: flags (1=capture, 2=ep, 4=castle, 8=adjacent-swap-castle, 16=queen-castle)
export const FLAG_CAPTURE = 1;
export const FLAG_EP = 2;
export const FLAG_CASTLE = 4;
export const FLAG_ADJ_CASTLE = 8;
export const FLAG_QCASTLE = 16;

export function encodeMove(from: number, to: number, promo = 0, flags = 0): number {
  return from | (to << 7) | (promo << 14) | (flags << 17);
}
export function moveFrom(m: number): number { return m & 0x7f; }
export function moveTo(m: number): number { return (m >> 7) & 0x7f; }
export function movePromo(m: number): number { return (m >> 14) & 7; }
export function moveFlags(m: number): number { return (m >> 17) & 31; }

const FILES_STR = 'abcdefgh';
const PROMO_CHARS = ['', '', 'n', 'b', 'r', 'q'];
const PIECE_SAN_CHAR = ['', '', 'N', 'B', 'R', 'Q', 'K'];

export type Standard8x8Variant = 'standard' | 'random' | 'fischer' | 'echo' | 'backrooms' | 'custom';

export function sqToAlg(sq: number): string {
  const f = sq & 7;
  const r = 8 - (sq >> 4);
  return FILES_STR[f] + r;
}

export function algToSq(alg: string): number {
  const f = alg.charCodeAt(0) - 97;
  const r = 8 - parseInt(alg[1], 10);
  return (r << 4) | f;
}

export function moveToUci(m: number, variant: Standard8x8Variant = 'standard'): string {
  const fromSq = moveFrom(m);
  const toSq = moveTo(m);
  const flags = moveFlags(m);

  // Adjacent Swap Castle gets a unique 's' suffix so it never collides with Chess960 castling
  if ((flags & FLAG_ADJ_CASTLE) !== 0) {
    return sqToAlg(fromSq) + sqToAlg(toSq) + 's';
  }

  // Queen Castling encodes queenSq + rookSq (e.g., d1a1, d1h1) so it never collides with normal Queen slides!
  if ((flags & FLAG_QCASTLE) !== 0) {
    return sqToAlg(fromSq) + sqToAlg(toSq);
  }

  // For standard castling, emit classic e1g1/e1c1/e8g8/e8c8 UCI so opening books match seamlessly.
  // For Fischer 960, emit kingSq + rookSq UCI (standard Chess960 UCI protocol).
  if ((flags & FLAG_CASTLE) !== 0 && variant !== 'fischer') {
    const isKingside = (toSq & 7) > (fromSq & 7);
    const rank = fromSq & 0x70;
    const kTo = rank | (isKingside ? 6 : 2);
    return sqToAlg(fromSq) + sqToAlg(kTo);
  }

  const from = sqToAlg(fromSq);
  const to = sqToAlg(toSq);
  const promo = movePromo(m);
  return promo ? from + to + PROMO_CHARS[promo] : from + to;
}

// Deterministic PRNG for Zobrist keys
let seed = 0x9e3779b9;
function nextRand32(): number {
  seed ^= seed << 13;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  return seed >>> 0;
}

// Zobrist tables: [pieceIdx 0..11][sq 0..63]
const ZOBRIST_H1 = new Uint32Array(12 * 64);
const ZOBRIST_H2 = new Uint32Array(12 * 64);
for (let i = 0; i < 12 * 64; i++) {
  ZOBRIST_H1[i] = nextRand32();
  ZOBRIST_H2[i] = nextRand32();
}
const ZOBRIST_SIDE_H1 = nextRand32();
const ZOBRIST_SIDE_H2 = nextRand32();
const ZOBRIST_SUBMOVE_H1 = nextRand32();
const ZOBRIST_SUBMOVE_H2 = nextRand32();
const ZOBRIST_CASTLE_H1 = new Uint32Array(16);
const ZOBRIST_CASTLE_H2 = new Uint32Array(16);
const ZOBRIST_QCASTLE_H1 = new Uint32Array(16);
const ZOBRIST_QCASTLE_H2 = new Uint32Array(16);
for (let i = 0; i < 16; i++) {
  ZOBRIST_CASTLE_H1[i] = nextRand32();
  ZOBRIST_CASTLE_H2[i] = nextRand32();
  ZOBRIST_QCASTLE_H1[i] = nextRand32();
  ZOBRIST_QCASTLE_H2[i] = nextRand32();
}
const ZOBRIST_EP_H1 = new Uint32Array(9);
const ZOBRIST_EP_H2 = new Uint32Array(9);
for (let i = 0; i < 9; i++) {
  ZOBRIST_EP_H1[i] = nextRand32();
  ZOBRIST_EP_H2[i] = nextRand32();
}

function pieceToZIdx(p: number): number {
  return p > 0 ? p - 1 : 6 + (-p - 1);
}
function sqTo64(sq: number): number {
  return ((sq >> 4) << 3) | (sq & 7);
}

// Direction offsets in 0x88
const KNIGHT_DIRS = [-33, -31, -18, -14, 14, 18, 31, 33];
const BACKROOMS_KNIGHT_DIRS = [-34, -33, -31, -30, -18, -14, 14, 18, 30, 31, 33, 34];
const BISHOP_DIRS = [-17, -15, 15, 17];
const ROOK_DIRS = [-16, -1, 1, 16];
const QUEEN_DIRS = [-17, -16, -15, -1, 1, 15, 16, 17];
// Backrooms King (Gold General): cannot step diagonally backward!
const BACKROOMS_WKING_DIRS = [-17, -16, -15, -1, 1, 16];
const BACKROOMS_BKING_DIRS = [15, 16, 17, -1, 1, -16];
// Calibrated Backrooms Chess piece values vs PeSTO standard (MG/EG deltas & capture ordering)
// Pawn (~128/138), 2-Headed Knight (~490/445), Void-Step Bishop (~295/250), Fanged Rook (~575/605), Liminal Queen (~695/710)
const BACKROOMS_MG_DELTA = [0, 46, 153, -70, 98, -330, 0];
const BACKROOMS_EG_DELTA = [0, 44, 164, -47, 93, -226, 0];
const BACKROOMS_MAT = [0, 130, 490, 295, 575, 695, 0];

// Castling rights mask update per 0x88 square
const CASTLE_MASK = new Uint8Array(128).fill(15);
CASTLE_MASK[0x00] = 15 & ~CASTLE_BQ; // a8
CASTLE_MASK[0x04] = 15 & ~(CASTLE_BK | CASTLE_BQ); // e8
CASTLE_MASK[0x07] = 15 & ~CASTLE_BK; // h8
CASTLE_MASK[0x70] = 15 & ~CASTLE_WQ; // a1
CASTLE_MASK[0x74] = 15 & ~(CASTLE_WK | CASTLE_WQ); // e1
CASTLE_MASK[0x77] = 15 & ~CASTLE_WK; // h1

// Transposition table (131,072 entries)
const TT_SIZE = 1 << 17;
const TT_MASK = TT_SIZE - 1;
const TT_EXACT = 1;
const TT_ALPHA = 2;
const TT_BETA = 3;

export interface RootMoveEval {
  move: number;
  uci: string;
  /** Score from side-to-move perspective */
  score: number;
  /** Score from White perspective */
  scoreWhite: number;
  mate: number | null;
}

interface UndoState {
  origPiece: number;
  captured: number;
  castle: number;
  qCastle: number;
  ep: number;
  halfmove: number;
  fullmove: number;
  h1: number;
  h2: number;
  wkSq: number;
  bkSq: number;
  prevTurn: number;
  prevSubMovesLeft: number;
}

export class FastChessEngine {
  public variant: Standard8x8Variant = 'standard';
  public modifiers = new Set<GameModifierId>();
  private modifierSig = '';
  public subMovesLeft = 1;

  public board = new Int8Array(128);
  public turn = 1; // 1 = White, -1 = Black
  public castle = 0;
  public qCastle = 0;
  public wkRookSq = 0x77;
  public wqRookSq = 0x70;
  public bkRookSq = 0x07;
  public bqRookSq = 0x00;
  public ep = -1;
  public halfmove = 0;
  public fullmove = 1;
  public wkSq = 0x74;
  public bkSq = 0x04;
  public h1 = 0;
  public h2 = 0;

  private undoStack: UndoState[] = [];
  private repHashes: number[] = [];

  // Transposition Table arrays
  private ttH1 = new Uint32Array(TT_SIZE);
  private ttH2 = new Uint32Array(TT_SIZE);
  private ttScore = new Int32Array(TT_SIZE);
  private ttMove = new Int32Array(TT_SIZE);
  private ttDepth = new Int8Array(TT_SIZE);
  private ttFlag = new Uint8Array(TT_SIZE);

  // Move ordering tables
  private killers = new Int32Array(128 * 2);
  private history = new Int32Array(12 * 64);

  // Search control
  public nodes = 0;
  private deadline = 0;
  private stopped = false;

  constructor() {
    this.loadFen('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
  }

  public hasMod(id: GameModifierId): boolean {
    return this.modifiers.has(id);
  }

  public isNoCheckMode(): boolean {
    return this.modifiers.has('capture-king') || this.modifiers.has('extinction');
  }

  public clearTables() {
    this.ttFlag.fill(0);
    this.killers.fill(0);
    this.history.fill(0);
  }

  public loadFen(
    fen: string,
    historyFens?: string[],
    variant?: Standard8x8Variant,
    modifiers?: GameModifierId[],
    subMovesLeft?: number,
  ) {
    let tablesDirty = false;
    if (variant && this.variant !== variant) {
      this.variant = variant;
      tablesDirty = true;
    }
    if (modifiers !== undefined) {
      const nextSig = modifierKeySignature(modifiers);
      if (nextSig !== this.modifierSig) {
        this.modifierSig = nextSig;
        this.modifiers = new Set(modifiers);
        tablesDirty = true;
      }
    }
    if (tablesDirty) {
      this.clearTables();
    }

    this.board.fill(EMPTY);
    this.undoStack.length = 0;
    this.repHashes.length = 0;
    this.wkSq = -1;
    this.bkSq = -1;

    const parts = fen.trim().split(/\s+/);
    const rows = parts[0].split('/');
    for (let r = 0; r < 8; r++) {
      let f = 0;
      for (const ch of rows[r]) {
        if (ch >= '1' && ch <= '8') {
          f += parseInt(ch, 10);
        } else {
          const sq = (r << 4) | f;
          let p = EMPTY;
          switch (ch) {
            case 'P': p = WP; break;
            case 'N': p = WN; break;
            case 'B': p = WB; break;
            case 'R': p = WR; break;
            case 'Q': p = WQ; break;
            case 'K': p = WK; this.wkSq = sq; break;
            case 'p': p = BP; break;
            case 'n': p = BN; break;
            case 'b': p = BB; break;
            case 'r': p = BR; break;
            case 'q': p = BQ; break;
            case 'k': p = BK; this.bkSq = sq; break;
          }
          this.board[sq] = p;
          f++;
        }
      }
    }

    this.turn = parts[1] === 'b' ? -1 : 1;
    this.subMovesLeft =
      subMovesLeft !== undefined
        ? subMovesLeft
        : this.modifiers.has('double-move')
          ? 2
          : 1;
    this.castle = 0;
    this.qCastle = 0;
    this.wkRookSq = 0x77;
    this.wqRookSq = 0x70;
    this.bkRookSq = 0x07;
    this.bqRookSq = 0x00;

    const rawCStr = parts[2] || '-';
    const hasSplitCastle = rawCStr.includes('|');
    const [kCStr, qCStr] = hasSplitCastle ? rawCStr.split('|') : [rawCStr, ''];

    const parseCastlePart = (str: string, anchorWFile: number, anchorBFile: number): number => {
      let mask = 0;
      if (!str || str === '-') return 0;
      for (const ch of str) {
        if (ch === 'K' && anchorWFile >= 0) {
          for (let f = 7; f > anchorWFile; f--) {
            if (this.board[0x70 | f] === WR) {
              this.wkRookSq = 0x70 | f;
              mask |= CASTLE_WK;
              break;
            }
          }
        } else if (ch === 'Q' && anchorWFile >= 0) {
          for (let f = 0; f < anchorWFile; f++) {
            if (this.board[0x70 | f] === WR) {
              this.wqRookSq = 0x70 | f;
              mask |= CASTLE_WQ;
              break;
            }
          }
        } else if (ch === 'k' && anchorBFile >= 0) {
          for (let f = 7; f > anchorBFile; f--) {
            if (this.board[0x00 | f] === BR) {
              this.bkRookSq = 0x00 | f;
              mask |= CASTLE_BK;
              break;
            }
          }
        } else if (ch === 'q' && anchorBFile >= 0) {
          for (let f = 0; f < anchorBFile; f++) {
            if (this.board[0x00 | f] === BR) {
              this.bqRookSq = 0x00 | f;
              mask |= CASTLE_BQ;
              break;
            }
          }
        } else if (ch >= 'A' && ch <= 'H' && anchorWFile >= 0) {
          const rf = ch.charCodeAt(0) - 65;
          if (this.board[0x70 | rf] === WR) {
            if (rf > anchorWFile) {
              this.wkRookSq = 0x70 | rf;
              mask |= CASTLE_WK;
            } else if (rf < anchorWFile) {
              this.wqRookSq = 0x70 | rf;
              mask |= CASTLE_WQ;
            }
          }
        } else if (ch >= 'a' && ch <= 'h' && anchorBFile >= 0) {
          const rf = ch.charCodeAt(0) - 97;
          if (this.board[0x00 | rf] === BR) {
            if (rf > anchorBFile) {
              this.bkRookSq = 0x00 | rf;
              mask |= CASTLE_BK;
            } else if (rf < anchorBFile) {
              this.bqRookSq = 0x00 | rf;
              mask |= CASTLE_BQ;
            }
          }
        }
      }
      return mask;
    };

    const wkFile = this.wkSq >= 0 && (this.wkSq >> 4) === 7 ? (this.wkSq & 7) : -1;
    const bkFile = this.bkSq >= 0 && (this.bkSq >> 4) === 0 ? (this.bkSq & 7) : -1;
    this.castle = parseCastlePart(kCStr, wkFile, bkFile);

    if (this.modifiers.has('queen-is-royal')) {
      let wqFile = -1;
      let bqFile = -1;
      for (let f = 0; f < 8; f++) {
        if (this.board[0x70 | f] === WQ && wqFile === -1) wqFile = f;
        if (this.board[0x00 | f] === BQ && bqFile === -1) bqFile = f;
      }
      if (hasSplitCastle) {
        this.qCastle = parseCastlePart(qCStr, wqFile, bqFile);
      } else {
        // Fresh standard/Fischer FEN without `|`: initialize Queen castling rights from home-rank Rooks
        this.qCastle = parseCastlePart(kCStr, wqFile, bqFile);
      }
    }

    this.ep = parts[3] && parts[3] !== '-' ? algToSq(parts[3]) : -1;
    this.halfmove = parts[4] ? parseInt(parts[4], 10) : 0;
    this.fullmove = parts[5] ? parseInt(parts[5], 10) : 1;

    this.computeHash();

    if (historyFens && historyFens.length > 0) {
      for (const hf of historyFens) {
        this.repHashes.push(this.hashFenQuick(hf));
      }
    }
    this.repHashes.push(this.h1 ^ this.h2);
  }

  public toFen(): string {
    const PIECE_CHARS = ['', 'P', 'N', 'B', 'R', 'Q', 'K'];
    const rows: string[] = [];
    for (let r = 0; r < 8; r++) {
      let rowStr = '';
      let empty = 0;
      for (let f = 0; f < 8; f++) {
        const p = this.board[(r << 4) | f];
        if (p === EMPTY) {
          empty++;
        } else {
          if (empty > 0) {
            rowStr += empty;
            empty = 0;
          }
          const ch = PIECE_CHARS[Math.abs(p)];
          rowStr += p > 0 ? ch : ch.toLowerCase();
        }
      }
      if (empty > 0) rowStr += empty;
      rows.push(rowStr);
    }

    const formatCastleBits = (mask: number): string => {
      let s = '';
      if (this.variant === 'fischer') {
        if (mask & CASTLE_WK) s += FILES_STR[this.wkRookSq & 7].toUpperCase();
        if (mask & CASTLE_WQ) s += FILES_STR[this.wqRookSq & 7].toUpperCase();
        if (mask & CASTLE_BK) s += FILES_STR[this.bkRookSq & 7];
        if (mask & CASTLE_BQ) s += FILES_STR[this.bqRookSq & 7];
      } else {
        if (mask & CASTLE_WK) s += 'K';
        if (mask & CASTLE_WQ) s += 'Q';
        if (mask & CASTLE_BK) s += 'k';
        if (mask & CASTLE_BQ) s += 'q';
      }
      return s;
    };

    const kStr = formatCastleBits(this.castle);
    let cStr = kStr || '-';
    if (this.modifiers.has('queen-is-royal')) {
      const qStr = formatCastleBits(this.qCastle);
      cStr = kStr || qStr ? `${kStr || '-'}|${qStr || '-'}` : '-';
    }

    const epStr = this.ep !== -1 ? sqToAlg(this.ep) : '-';
    return `${rows.join('/')} ${this.turn === 1 ? 'w' : 'b'} ${cStr} ${epStr} ${this.halfmove} ${this.fullmove}`;
  }

  private hashFenQuick(fen: string): number {
    // Simple deterministic string hash of the first 4 FEN fields for repetition check
    const key = fen.split(' ').slice(0, 4).join(' ');
    let h = 2166136261;
    for (let i = 0; i < key.length; i++) {
      h ^= key.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  private computeHash() {
    let h1 = 0;
    let h2 = 0;
    for (let r = 0; r < 8; r++) {
      for (let f = 0; f < 8; f++) {
        const sq = (r << 4) | f;
        const p = this.board[sq];
        if (p !== EMPTY) {
          const idx = pieceToZIdx(p) * 64 + (r * 8 + f);
          h1 ^= ZOBRIST_H1[idx];
          h2 ^= ZOBRIST_H2[idx];
        }
      }
    }
    if (this.turn === -1) {
      h1 ^= ZOBRIST_SIDE_H1;
      h2 ^= ZOBRIST_SIDE_H2;
    }
    if (this.subMovesLeft === 2) {
      h1 ^= ZOBRIST_SUBMOVE_H1;
      h2 ^= ZOBRIST_SUBMOVE_H2;
    }
    h1 ^= ZOBRIST_CASTLE_H1[this.castle] ^ ZOBRIST_QCASTLE_H1[this.qCastle];
    h2 ^= ZOBRIST_CASTLE_H2[this.castle] ^ ZOBRIST_QCASTLE_H2[this.qCastle];
    const epIdx = this.ep !== -1 ? (this.ep & 7) : 8;
    h1 ^= ZOBRIST_EP_H1[epIdx];
    h2 ^= ZOBRIST_EP_H2[epIdx];
    this.h1 = h1 >>> 0;
    this.h2 = h2 >>> 0;
  }

  public countPieces(side: number): number {
    let count = 0;
    const b = this.board;
    for (let r = 0; r < 8; r++) {
      for (let f = 0; f < 8; f++) {
        const p = b[(r << 4) | f];
        if (side === 1 ? p > 0 : p < 0) count++;
      }
    }
    return count;
  }

  public isTerminalLoss(side: number): boolean {
    if (this.modifiers.has('capture-king')) {
      return (side === 1 ? this.wkSq : this.bkSq) === -1;
    }
    if (this.modifiers.has('extinction')) {
      return this.countPieces(side) === 0;
    }
    return false;
  }

  public isTerminalWin(side: number): boolean {
    return this.isTerminalLoss(-side);
  }

  public isSquareAttacked(sq: number, bySide: number): boolean {
    if (sq < 0 || (sq & 0x88) !== 0) return false;
    const b = this.board;
    const maxStep = this.modifiers.has('max-range-3') ? 3 : 7;
    const isBackrooms = this.variant === 'backrooms';

    // Pawn attacks
    if (bySide === 1) {
      const s1 = sq + 15;
      const s2 = sq + 17;
      if ((s1 & 0x88) === 0 && b[s1] === WP) return true;
      if ((s2 & 0x88) === 0 && b[s2] === WP) return true;
      if (isBackrooms) {
        // Straight forward 1, straight backward 1 (red X), and 2-step first-move capture (blue + 1st)
        const f1 = sq + 16;
        if ((f1 & 0x88) === 0 && b[f1] === WP) return true;
        const b1 = sq - 16;
        if ((b1 & 0x88) === 0 && b[b1] === WP) return true;
        const f2 = sq + 32;
        if ((f2 & 0x88) === 0 && (f2 >> 4) === 6 && b[f2] === WP && b[f1] === EMPTY) return true;
      }
    } else {
      const s1 = sq - 15;
      const s2 = sq - 17;
      if ((s1 & 0x88) === 0 && b[s1] === BP) return true;
      if ((s2 & 0x88) === 0 && b[s2] === BP) return true;
      if (isBackrooms) {
        const f1 = sq - 16;
        if ((f1 & 0x88) === 0 && b[f1] === BP) return true;
        const b1 = sq + 16;
        if ((b1 & 0x88) === 0 && b[b1] === BP) return true;
        const f2 = sq - 32;
        if ((f2 & 0x88) === 0 && (f2 >> 4) === 1 && b[f2] === BP && b[f1] === EMPTY) return true;
      }
    }

    // Knight attacks (12 squares in Backrooms: 8 L-jumps + 4 two-diagonal jumps)
    const knight = bySide === 1 ? WN : BN;
    const kDirs = isBackrooms ? BACKROOMS_KNIGHT_DIRS : KNIGHT_DIRS;
    for (let i = 0; i < kDirs.length; i++) {
      const s = sq + kDirs[i];
      if ((s & 0x88) === 0 && b[s] === knight) return true;
    }

    // King attacks (in Backrooms: Gold General — look outward using the opposite-side offsets!)
    const king = bySide === 1 ? WK : BK;
    const kingLookDirs = isBackrooms
      ? (bySide === 1 ? BACKROOMS_BKING_DIRS : BACKROOMS_WKING_DIRS)
      : QUEEN_DIRS;
    for (let i = 0; i < kingLookDirs.length; i++) {
      const s = sq + kingLookDirs[i];
      if ((s & 0x88) === 0 && b[s] === king) return true;
    }

    // Diagonal attacks (Standard: Bishop/Queen any step; Backrooms: Bishop step !== 2, Rook/Queen step === 1)
    const bishop = bySide === 1 ? WB : BB;
    const rook = bySide === 1 ? WR : BR;
    const queen = bySide === 1 ? WQ : BQ;
    for (let i = 0; i < 4; i++) {
      const d = BISHOP_DIRS[i];
      let s = sq + d;
      let step = 1;
      while ((s & 0x88) === 0 && step <= maxStep) {
        const p = b[s];
        if (p !== EMPTY) {
          if (isBackrooms) {
            if (p === bishop && step !== 2) return true;
            if (step === 1 && (p === queen || p === rook)) return true;
          } else {
            if (p === bishop || p === queen) return true;
          }
          break;
        }
        s += d;
        step++;
      }
    }

    // Rook / Queen orthogonal attacks
    for (let i = 0; i < 4; i++) {
      const d = ROOK_DIRS[i];
      let s = sq + d;
      let step = 1;
      while ((s & 0x88) === 0 && step <= maxStep) {
        const p = b[s];
        if (p !== EMPTY) {
          if (p === rook || p === queen) return true;
          break;
        }
        s += d;
        step++;
      }
    }

    return false;
  }

  public isKingAttacked(side: number): boolean {
    const kSq = side === 1 ? this.wkSq : this.bkSq;
    if (kSq === -1) return false;
    return this.isSquareAttacked(kSq, -side);
  }

  public isRoyalQueenAttacked(side: number): boolean {
    if (!this.modifiers.has('queen-is-royal')) return false;
    const q = side === 1 ? WQ : BQ;
    const b = this.board;
    for (let r = 0; r < 8; r++) {
      for (let f = 0; f < 8; f++) {
        const sq = (r << 4) | f;
        if (b[sq] === q && this.isSquareAttacked(sq, -side)) {
          return true;
        }
      }
    }
    return false;
  }

  public isRoyalInCheck(side: number): boolean {
    if (this.isNoCheckMode()) return false;
    if (this.modifiers.has('queen-is-royal')) {
      return this.isRoyalQueenAttacked(side);
    }
    return this.isKingAttacked(side);
  }

  public getAttackedRoyalSquares(side: number): number[] {
    if (this.isNoCheckMode()) return [];
    const out: number[] = [];
    if (this.modifiers.has('queen-is-royal')) {
      const q = side === 1 ? WQ : BQ;
      const b = this.board;
      for (let r = 0; r < 8; r++) {
        for (let f = 0; f < 8; f++) {
          const sq = (r << 4) | f;
          if (b[sq] === q && this.isSquareAttacked(sq, -side)) {
            out.push(sq);
          }
        }
      }
      return out;
    }
    const kSq = side === 1 ? this.wkSq : this.bkSq;
    if (kSq !== -1 && this.isSquareAttacked(kSq, -side)) {
      out.push(kSq);
    }
    return out;
  }

  public isInCheck(side: number): boolean {
    return this.isRoyalInCheck(side);
  }

  /** Returns lowest-value attacker type (1..6) of `sq` by `bySide`, or 0 if not attacked */
  public lowestAttackerValue(sq: number, bySide: number): number {
    if (sq < 0 || (sq & 0x88) !== 0) return 0;
    const b = this.board;
    const maxStep = this.modifiers.has('max-range-3') ? 3 : 7;
    const isBackrooms = this.variant === 'backrooms';
    const royalQueen = this.modifiers.has('queen-is-royal');

    const pVal = isBackrooms ? BACKROOMS_MAT[1] : 100;
    const nVal = isBackrooms ? BACKROOMS_MAT[2] : 320;
    const bVal = isBackrooms ? BACKROOMS_MAT[3] : 330;
    const rVal = isBackrooms ? BACKROOMS_MAT[4] : 500;
    const qVal = royalQueen ? 10000 : (isBackrooms ? BACKROOMS_MAT[5] : 900);
    const kVal = royalQueen ? 160 : 10000;

    let best = 0;
    const consider = (v: number) => {
      if (best === 0 || v < best) best = v;
    };

    // Pawn
    if (bySide === 1) {
      if (((sq + 15) & 0x88) === 0 && b[sq + 15] === WP) return pVal;
      if (((sq + 17) & 0x88) === 0 && b[sq + 17] === WP) return pVal;
      if (isBackrooms) {
        const f1 = sq + 16;
        if ((f1 & 0x88) === 0 && b[f1] === WP) return pVal;
        if (((sq - 16) & 0x88) === 0 && b[sq - 16] === WP) return pVal;
        const f2 = sq + 32;
        if ((f2 & 0x88) === 0 && (f2 >> 4) === 6 && b[f2] === WP && b[f1] === EMPTY) return pVal;
      }
    } else {
      if (((sq - 15) & 0x88) === 0 && b[sq - 15] === BP) return pVal;
      if (((sq - 17) & 0x88) === 0 && b[sq - 17] === BP) return pVal;
      if (isBackrooms) {
        const f1 = sq - 16;
        if ((f1 & 0x88) === 0 && b[f1] === BP) return pVal;
        if (((sq + 16) & 0x88) === 0 && b[sq + 16] === BP) return pVal;
        const f2 = sq - 32;
        if ((f2 & 0x88) === 0 && (f2 >> 4) === 1 && b[f2] === BP && b[f1] === EMPTY) return pVal;
      }
    }

    // King
    const king = bySide === 1 ? WK : BK;
    const kingLookDirs = isBackrooms
      ? (bySide === 1 ? BACKROOMS_BKING_DIRS : BACKROOMS_WKING_DIRS)
      : QUEEN_DIRS;
    for (let i = 0; i < kingLookDirs.length; i++) {
      const s = sq + kingLookDirs[i];
      if ((s & 0x88) === 0 && b[s] === king) {
        consider(kVal);
        break;
      }
    }

    // Knight
    const knight = bySide === 1 ? WN : BN;
    const kDirs = isBackrooms ? BACKROOMS_KNIGHT_DIRS : KNIGHT_DIRS;
    for (let i = 0; i < kDirs.length; i++) {
      const s = sq + kDirs[i];
      if ((s & 0x88) === 0 && b[s] === knight) {
        consider(nVal);
        break;
      }
    }

    // Diagonal rays
    const bishop = bySide === 1 ? WB : BB;
    const rook = bySide === 1 ? WR : BR;
    const queen = bySide === 1 ? WQ : BQ;
    for (let i = 0; i < 4; i++) {
      const d = BISHOP_DIRS[i];
      let s = sq + d;
      let step = 1;
      while ((s & 0x88) === 0 && step <= maxStep) {
        const p = b[s];
        if (p !== EMPTY) {
          if (isBackrooms) {
            if (p === bishop && step !== 2) consider(bVal);
            else if (step === 1 && p === rook) consider(rVal);
            else if (step === 1 && p === queen) consider(qVal);
          } else {
            if (p === bishop) consider(bVal);
            else if (p === queen) consider(qVal);
          }
          break;
        }
        s += d;
        step++;
      }
    }

    // Orthogonal rays
    for (let i = 0; i < 4; i++) {
      const d = ROOK_DIRS[i];
      let s = sq + d;
      let step = 1;
      while ((s & 0x88) === 0 && step <= maxStep) {
        const p = b[s];
        if (p !== EMPTY) {
          if (p === rook) consider(rVal);
          else if (p === queen) consider(qVal);
          break;
        }
        s += d;
        step++;
      }
    }

    return best;
  }

  public generatePseudoMoves(capturesOnly = false): number[] {
    if (this.isTerminalLoss(1) || this.isTerminalLoss(-1)) return [];

    const moves: number[] = [];
    const b = this.board;
    const noCheck = this.isNoCheckMode();
    const maxStep = this.modifiers.has('max-range-3') ? 3 : 7;
    const noPromo = this.modifiers.has('no-promotion');
    const randPromo = this.modifiers.has('random-promotion');
    const pawnBack = this.modifiers.has('pawn-backward');
    const bishopPromo = this.modifiers.has('bishop-promotion');
    const adjCastle = this.modifiers.has('adjacent-castle');
    const controlOpp = this.modifiers.has('control-opponent');
    const royalQueen = this.modifiers.has('queen-is-royal');
    const isBackrooms = this.variant === 'backrooms';

    const sidesToGen = controlOpp ? [this.turn, -this.turn] : [this.turn];

    for (let sIdx = 0; sIdx < sidesToGen.length; sIdx++) {
      const side = sidesToGen[sIdx];
      const isControllingEnemy = side !== this.turn;

      const canCaptureTarget = (target: number): boolean => {
        if (target === EMPTY) return false;
        if (side === 1 ? target > 0 : target < 0) return false;
        const absT = Math.abs(target);
        if (!noCheck) {
          if (royalQueen) {
            // Only the Queen is royal; the King is a regular capturable piece!
            if (absT === 5) return false;
          } else {
            if (absT === 6) return false;
          }
        }
        return true;
      };

      const emitPawnLanding = (fromSq: number, toSq: number, flag: number, isPromoRank: boolean) => {
        if (isPromoRank) {
          if (noPromo) {
            moves.push(encodeMove(fromSq, toSq, 0, flag));
          } else if (randPromo) {
            // Single expected-value placeholder (Rook=4) in search; gameSession rolls randomly on commit
            moves.push(encodeMove(fromSq, toSq, 4, flag));
          } else if (capturesOnly && flag === 0) {
            moves.push(encodeMove(fromSq, toSq, 5, 0));
          } else {
            moves.push(encodeMove(fromSq, toSq, 5, flag));
            moves.push(encodeMove(fromSq, toSq, 4, flag));
            moves.push(encodeMove(fromSq, toSq, 3, flag));
            moves.push(encodeMove(fromSq, toSq, 2, flag));
          }
        } else {
          moves.push(encodeMove(fromSq, toSq, 0, flag));
        }
      };

      for (let r = 0; r < 8; r++) {
        for (let f = 0; f < 8; f++) {
          const sq = (r << 4) | f;
          const p = b[sq];
          if (p === EMPTY || (side === 1 ? p < 0 : p > 0)) continue;

          const absP = p > 0 ? p : -p;

          if (absP === 1) {
            // Pawn
            const dir = side === 1 ? -16 : 16;
            const startRow = side === 1 ? 6 : 1;
            const promoRow = side === 1 ? 0 : 7;

            if (!capturesOnly) {
              const one = sq + dir;
              if ((one & 0x88) === 0 && b[one] === EMPTY) {
                if ((one >> 4) === promoRow) {
                  emitPawnLanding(sq, one, 0, true);
                } else {
                  moves.push(encodeMove(sq, one, 0, 0));
                  if (r === startRow) {
                    const two = one + dir;
                    if ((two & 0x88) === 0 && b[two] === EMPTY) {
                      moves.push(encodeMove(sq, two, 0, 0));
                    }
                  }
                }
              }

              // Modifier: Pawns can move 1 square straight backwards onto an empty square
              if (pawnBack) {
                const back = sq - dir;
                if ((back & 0x88) === 0 && b[back] === EMPTY) {
                  moves.push(encodeMove(sq, back, 0, 0));
                }
              }
            } else {
              // In quiescence, include promotions on quiet push (unless no-promotion)
              if (!noPromo) {
                const one = sq + dir;
                if ((one & 0x88) === 0 && b[one] === EMPTY && (one >> 4) === promoRow) {
                  emitPawnLanding(sq, one, 0, true);
                }
              }
            }

            // Backrooms Pawn extra captures: straight forward 1 (blue), 2 on 1st move (blue+1st), straight backward 1 (red X)
            if (isBackrooms) {
              const one = sq + dir;
              if ((one & 0x88) === 0) {
                if (canCaptureTarget(b[one])) {
                  emitPawnLanding(sq, one, FLAG_CAPTURE, (one >> 4) === promoRow);
                } else if (b[one] === EMPTY && r === startRow) {
                  const two = one + dir;
                  if ((two & 0x88) === 0 && canCaptureTarget(b[two])) {
                    moves.push(encodeMove(sq, two, 0, FLAG_CAPTURE));
                  }
                }
              }
              const back = sq - dir;
              if ((back & 0x88) === 0 && canCaptureTarget(b[back])) {
                moves.push(encodeMove(sq, back, 0, FLAG_CAPTURE));
              }
            }

            // Pawn diagonal forward captures (+ en passant)
            const capOffsets = side === 1 ? [-17, -15] : [15, 17];
            for (let i = 0; i < 2; i++) {
              const to = sq + capOffsets[i];
              if ((to & 0x88) !== 0) continue;
              const target = b[to];
              if (canCaptureTarget(target)) {
                emitPawnLanding(sq, to, FLAG_CAPTURE, (to >> 4) === promoRow);
              } else if (to === this.ep) {
                const capSq = side === 1 ? to + 16 : to - 16;
                const expectedVictim = side === 1 ? BP : WP;
                if ((capSq & 0x88) === 0 && b[capSq] === expectedVictim) {
                  moves.push(encodeMove(sq, to, 0, FLAG_CAPTURE | FLAG_EP));
                }
              }
            }
          } else if (absP === 2) {
            // Knight (Backrooms: 12 squares — 8 L-jumps + 4 two-diagonal leaps)
            const kDirs = isBackrooms ? BACKROOMS_KNIGHT_DIRS : KNIGHT_DIRS;
            for (let i = 0; i < kDirs.length; i++) {
              const to = sq + kDirs[i];
              if ((to & 0x88) !== 0) continue;
              const target = b[to];
              if (target === EMPTY) {
                if (!capturesOnly) moves.push(encodeMove(sq, to, 0, 0));
              } else if (canCaptureTarget(target)) {
                moves.push(encodeMove(sq, to, 0, FLAG_CAPTURE));
              }
            }
          } else if (absP === 6) {
            // King (Backrooms: Gold General — no backward diagonals)
            const kingDirs = isBackrooms
              ? (side === 1 ? BACKROOMS_WKING_DIRS : BACKROOMS_BKING_DIRS)
              : QUEEN_DIRS;
            for (let i = 0; i < kingDirs.length; i++) {
              const to = sq + kingDirs[i];
              if ((to & 0x88) !== 0) continue;
              const target = b[to];
              if (target === EMPTY) {
                if (!capturesOnly) moves.push(encodeMove(sq, to, 0, 0));
              } else if (canCaptureTarget(target)) {
                moves.push(encodeMove(sq, to, 0, FLAG_CAPTURE));
              }
            }

            if (!capturesOnly) {
              // Classic / Fischer 960 Castling (only for the active side's own King, or opponent King if not restricted)
              if (!isControllingEnemy) {
                const tryCastle = (rightMask: number, rFrom: number, isKingside: boolean) => {
                  if ((this.castle & rightMask) === 0) return;
                  const expectedRank = side === 1 ? 7 : 0;
                  if ((sq >> 4) !== expectedRank || (rFrom >> 4) !== expectedRank) return;
                  const expectedRook = side === 1 ? WR : BR;
                  if (b[rFrom] !== expectedRook) return;

                  const rank = expectedRank << 4;
                  const kTo = rank | (isKingside ? 6 : 2);
                  const rTo = rank | (isKingside ? 5 : 3);

                  const kF = sq & 7;
                  const rF = rFrom & 7;
                  const kToF = kTo & 7;
                  const rToF = rTo & 7;

                  const minF = Math.min(kF, rF, kToF, rToF);
                  const maxF = Math.max(kF, rF, kToF, rToF);
                  for (let cf = minF; cf <= maxF; cf++) {
                    const checkSq = rank | cf;
                    if (checkSq !== sq && checkSq !== rFrom && b[checkSq] !== EMPTY) {
                      return;
                    }
                  }

                  if (!noCheck && !royalQueen) {
                    const step = kToF >= kF ? 1 : -1;
                    for (let cf = kF; ; cf += step) {
                      if (this.isSquareAttacked(rank | cf, -side)) return;
                      if (cf === kToF) break;
                    }
                  }

                  moves.push(encodeMove(sq, rFrom, 0, FLAG_CASTLE));
                };

                if (side === 1) {
                  tryCastle(CASTLE_WK, this.wkRookSq, true);
                  tryCastle(CASTLE_WQ, this.wqRookSq, false);
                } else {
                  tryCastle(CASTLE_BK, this.bkRookSq, true);
                  tryCastle(CASTLE_BQ, this.bqRookSq, false);
                }
              }

              // Modifier: Adjacent Swap Castling (King right next to friendly Rook on same rank swaps squares)
              if (adjCastle) {
                const friendlyRook = side === 1 ? WR : BR;
                const kingAttacked = !noCheck && !royalQueen && !isControllingEnemy && this.isSquareAttacked(sq, -side);
                if (!kingAttacked) {
                  for (const offset of [-1, 1]) {
                    const adj = sq + offset;
                    if ((adj & 0x88) === 0 && b[adj] === friendlyRook) {
                      moves.push(encodeMove(sq, adj, 0, FLAG_ADJ_CASTLE));
                    }
                  }
                }
              }
            }
          } else {
            // Sliders: Bishop (3), Rook (4), Queen (5)
            const bPromoRow = side === 1 ? 0 : 7;
            if (isBackrooms) {
              if (absP === 3) {
                // Backrooms Bishop: slides diagonally on steps 1, 3, 4, ... (CANNOT land on step 2!)
                for (let i = 0; i < 4; i++) {
                  const d = BISHOP_DIRS[i];
                  let to = sq + d;
                  let step = 1;
                  while ((to & 0x88) === 0 && step <= maxStep) {
                    const target = b[to];
                    if (step === 2) {
                      if (target !== EMPTY) break;
                      to += d;
                      step++;
                      continue;
                    }
                    const isBPromo = bishopPromo && (to >> 4) === bPromoRow;
                    if (target === EMPTY) {
                      if (isBPromo) {
                        if (!capturesOnly) {
                          moves.push(encodeMove(sq, to, 5, 0));
                          moves.push(encodeMove(sq, to, 4, 0));
                        } else {
                          moves.push(encodeMove(sq, to, 5, 0));
                        }
                      } else if (!capturesOnly) {
                        moves.push(encodeMove(sq, to, 0, 0));
                      }
                    } else {
                      if (canCaptureTarget(target)) {
                        if (isBPromo) {
                          moves.push(encodeMove(sq, to, 5, FLAG_CAPTURE));
                          moves.push(encodeMove(sq, to, 4, FLAG_CAPTURE));
                        } else {
                          moves.push(encodeMove(sq, to, 0, FLAG_CAPTURE));
                        }
                      }
                      break;
                    }
                    to += d;
                    step++;
                  }
                }
              } else {
                // Backrooms Rook (4): orthogonal slider + 1-step diagonal CAPTURE ONLY (red X)
                // Backrooms Queen (5): orthogonal slider + 1-step diagonal MOVE OR CAPTURE (blue O)
                for (let i = 0; i < 4; i++) {
                  const d = ROOK_DIRS[i];
                  let to = sq + d;
                  let step = 1;
                  while ((to & 0x88) === 0 && step <= maxStep) {
                    const target = b[to];
                    if (target === EMPTY) {
                      if (!capturesOnly) moves.push(encodeMove(sq, to, 0, 0));
                    } else {
                      if (canCaptureTarget(target)) {
                        moves.push(encodeMove(sq, to, 0, FLAG_CAPTURE));
                      }
                      break;
                    }
                    to += d;
                    step++;
                  }
                }
                for (let i = 0; i < 4; i++) {
                  const to = sq + BISHOP_DIRS[i];
                  if ((to & 0x88) !== 0) continue;
                  const target = b[to];
                  if (target === EMPTY) {
                    if (absP === 5 && !capturesOnly) {
                      moves.push(encodeMove(sq, to, 0, 0));
                    }
                  } else if (canCaptureTarget(target)) {
                    moves.push(encodeMove(sq, to, 0, FLAG_CAPTURE));
                  }
                }
              }
            } else {
              const dirs = absP === 3 ? BISHOP_DIRS : absP === 4 ? ROOK_DIRS : QUEEN_DIRS;
              for (let i = 0; i < dirs.length; i++) {
                const d = dirs[i];
                let to = sq + d;
                let step = 1;
                while ((to & 0x88) === 0 && step <= maxStep) {
                  const target = b[to];
                  const isBPromo = absP === 3 && bishopPromo && (to >> 4) === bPromoRow;
                  if (target === EMPTY) {
                    if (isBPromo) {
                      if (!capturesOnly) {
                        moves.push(encodeMove(sq, to, 5, 0));
                        moves.push(encodeMove(sq, to, 4, 0));
                      } else {
                        moves.push(encodeMove(sq, to, 5, 0));
                      }
                    } else if (!capturesOnly) {
                      moves.push(encodeMove(sq, to, 0, 0));
                    }
                  } else {
                    if (canCaptureTarget(target)) {
                      if (isBPromo) {
                        moves.push(encodeMove(sq, to, 5, FLAG_CAPTURE));
                        moves.push(encodeMove(sq, to, 4, FLAG_CAPTURE));
                      } else {
                        moves.push(encodeMove(sq, to, 0, FLAG_CAPTURE));
                      }
                    }
                    break;
                  }
                  to += d;
                  step++;
                }
              }
            }

            // Under Royal Queen, the Queen can also castle with her unmoved Rooks (and swap-castle if enabled)!
            if (absP === 5 && royalQueen && !capturesOnly) {
              if (!isControllingEnemy) {
                const tryQueenCastle = (rightMask: number, rFrom: number, isKingside: boolean) => {
                  if ((this.qCastle & rightMask) === 0) return;
                  const expectedRank = side === 1 ? 7 : 0;
                  if ((sq >> 4) !== expectedRank || (rFrom >> 4) !== expectedRank) return;
                  const expectedRook = side === 1 ? WR : BR;
                  if (b[rFrom] !== expectedRook) return;

                  const rank = expectedRank << 4;
                  const qTo = rank | (isKingside ? 5 : 1); // f1/f8 or b1/b8 (2 squares from d1/d8!)
                  const rTo = rank | (isKingside ? 4 : 2); // e1/e8 or c1/c8

                  const qF = sq & 7;
                  const rF = rFrom & 7;
                  if (isKingside ? rF <= qF : rF >= qF) return;
                  const qToF = qTo & 7;
                  const rToF = rTo & 7;

                  const minF = Math.min(qF, rF, qToF, rToF);
                  const maxF = Math.max(qF, rF, qToF, rToF);
                  for (let cf = minF; cf <= maxF; cf++) {
                    const checkSq = rank | cf;
                    if (checkSq !== sq && checkSq !== rFrom && b[checkSq] !== EMPTY) {
                      return;
                    }
                  }

                  if (!noCheck) {
                    const step = qToF >= qF ? 1 : -1;
                    for (let cf = qF; ; cf += step) {
                      if (this.isSquareAttacked(rank | cf, -side)) return;
                      if (cf === qToF) break;
                    }
                  }

                  moves.push(encodeMove(sq, rFrom, 0, FLAG_QCASTLE));
                };

                if (side === 1) {
                  tryQueenCastle(CASTLE_WK, this.wkRookSq, true);
                  tryQueenCastle(CASTLE_WQ, this.wqRookSq, false);
                } else {
                  tryQueenCastle(CASTLE_BK, this.bkRookSq, true);
                  tryQueenCastle(CASTLE_BQ, this.bqRookSq, false);
                }
              }

              if (adjCastle) {
                const friendlyRook = side === 1 ? WR : BR;
                const queenAttacked = !noCheck && !isControllingEnemy && this.isSquareAttacked(sq, -side);
                if (!queenAttacked) {
                  for (const offset of [-1, 1]) {
                    const adj = sq + offset;
                    if ((adj & 0x88) === 0 && b[adj] === friendlyRook) {
                      moves.push(encodeMove(sq, adj, 0, FLAG_ADJ_CASTLE));
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
    return moves;
  }

  public makeMove(move: number): boolean {
    const from = moveFrom(move);
    const to = moveTo(move);
    const promo = movePromo(move);
    const flags = moveFlags(move);

    const b = this.board;
    const piece = b[from];
    if (piece === EMPTY) return false;
    const side = this.turn;
    const pieceSide = piece > 0 ? 1 : -1;
    const isCastle = (flags & FLAG_CASTLE) !== 0;
    const isQCastle = (flags & FLAG_QCASTLE) !== 0;
    const isAdjCastle = (flags & FLAG_ADJ_CASTLE) !== 0;
    const captured =
      isCastle || isQCastle || isAdjCastle
        ? EMPTY
        : (flags & FLAG_EP)
          ? pieceSide === 1
            ? BP
            : WP
          : b[to];

    this.undoStack.push({
      origPiece: piece,
      captured,
      castle: this.castle,
      qCastle: this.qCastle,
      ep: this.ep,
      halfmove: this.halfmove,
      fullmove: this.fullmove,
      h1: this.h1,
      h2: this.h2,
      wkSq: this.wkSq,
      bkSq: this.bkSq,
      prevTurn: this.turn,
      prevSubMovesLeft: this.subMovesLeft,
    });

    let h1 = this.h1;
    let h2 = this.h2;

    // Remove old castle, ep & submove hash
    h1 ^= ZOBRIST_CASTLE_H1[this.castle] ^ ZOBRIST_QCASTLE_H1[this.qCastle];
    h2 ^= ZOBRIST_CASTLE_H2[this.castle] ^ ZOBRIST_QCASTLE_H2[this.qCastle];
    const oldEpIdx = this.ep !== -1 ? (this.ep & 7) : 8;
    h1 ^= ZOBRIST_EP_H1[oldEpIdx];
    h2 ^= ZOBRIST_EP_H2[oldEpIdx];
    if (this.subMovesLeft === 2) {
      h1 ^= ZOBRIST_SUBMOVE_H1;
      h2 ^= ZOBRIST_SUBMOVE_H2;
    }

    if (isAdjCastle) {
      // Swap King or Royal Queen (on `from`) and adjacent friendly Rook (on `to`)
      const rook = b[to];
      const kfZ = pieceToZIdx(piece) * 64 + sqTo64(from);
      const rfZ = pieceToZIdx(rook) * 64 + sqTo64(to);
      h1 ^= ZOBRIST_H1[kfZ] ^ ZOBRIST_H1[rfZ];
      h2 ^= ZOBRIST_H2[kfZ] ^ ZOBRIST_H2[rfZ];

      b[to] = piece;
      b[from] = rook;
      const ktZ = pieceToZIdx(piece) * 64 + sqTo64(to);
      const rtZ = pieceToZIdx(rook) * 64 + sqTo64(from);
      h1 ^= ZOBRIST_H1[ktZ] ^ ZOBRIST_H1[rtZ];
      h2 ^= ZOBRIST_H2[ktZ] ^ ZOBRIST_H2[rtZ];

      if (piece === WK) {
        this.wkSq = to;
        this.castle &= ~(CASTLE_WK | CASTLE_WQ);
      } else if (piece === BK) {
        this.bkSq = to;
        this.castle &= ~(CASTLE_BK | CASTLE_BQ);
      } else if (piece === WQ) {
        this.qCastle &= ~(CASTLE_WK | CASTLE_WQ);
      } else if (piece === BQ) {
        this.qCastle &= ~(CASTLE_BK | CASTLE_BQ);
      }
      if (to === this.wkRookSq) { this.castle &= ~CASTLE_WK; this.qCastle &= ~CASTLE_WK; }
      if (to === this.wqRookSq) { this.castle &= ~CASTLE_WQ; this.qCastle &= ~CASTLE_WQ; }
      if (to === this.bkRookSq) { this.castle &= ~CASTLE_BK; this.qCastle &= ~CASTLE_BK; }
      if (to === this.bqRookSq) { this.castle &= ~CASTLE_BQ; this.qCastle &= ~CASTLE_BQ; }
      this.ep = -1;
      this.halfmove++;
    } else if (isQCastle) {
      // Queen Castling: from = qFrom, to = rFrom -> qTo = f1/b1 (or f8/b8), rTo = e1/c1 (or e8/c8)
      const rFrom = to;
      const isKingside = (rFrom & 7) > (from & 7);
      const rank = from & 0x70;
      const qTo = rank | (isKingside ? 5 : 1);
      const rTo = rank | (isKingside ? 4 : 2);
      const rook = b[rFrom];

      const qfZ = pieceToZIdx(piece) * 64 + sqTo64(from);
      const rfZ = pieceToZIdx(rook) * 64 + sqTo64(rFrom);
      h1 ^= ZOBRIST_H1[qfZ] ^ ZOBRIST_H1[rfZ];
      h2 ^= ZOBRIST_H2[qfZ] ^ ZOBRIST_H2[rfZ];
      b[from] = EMPTY;
      b[rFrom] = EMPTY;

      b[qTo] = piece;
      b[rTo] = rook;
      const qtZ = pieceToZIdx(piece) * 64 + sqTo64(qTo);
      const rtZ = pieceToZIdx(rook) * 64 + sqTo64(rTo);
      h1 ^= ZOBRIST_H1[qtZ] ^ ZOBRIST_H1[rtZ];
      h2 ^= ZOBRIST_H2[qtZ] ^ ZOBRIST_H2[rtZ];

      if (pieceSide === 1) {
        this.qCastle &= ~(CASTLE_WK | CASTLE_WQ);
        this.castle &= ~(isKingside ? CASTLE_WK : CASTLE_WQ);
      } else {
        this.qCastle &= ~(CASTLE_BK | CASTLE_BQ);
        this.castle &= ~(isKingside ? CASTLE_BK : CASTLE_BQ);
      }
      this.ep = -1;
      this.halfmove++;
    } else if (isCastle) {
      // Generalized Chess960 + Standard King castling: from = kFrom, to = rFrom
      const rFrom = to;
      const isKingside = (rFrom & 7) > (from & 7);
      const rank = from & 0x70;
      const kTo = rank | (isKingside ? 6 : 2);
      const rTo = rank | (isKingside ? 5 : 3);
      const rook = b[rFrom];

      const kfZ = pieceToZIdx(piece) * 64 + sqTo64(from);
      const rfZ = pieceToZIdx(rook) * 64 + sqTo64(rFrom);
      h1 ^= ZOBRIST_H1[kfZ] ^ ZOBRIST_H1[rfZ];
      h2 ^= ZOBRIST_H2[kfZ] ^ ZOBRIST_H2[rfZ];
      b[from] = EMPTY;
      b[rFrom] = EMPTY;

      b[kTo] = piece;
      b[rTo] = rook;
      const ktZ = pieceToZIdx(piece) * 64 + sqTo64(kTo);
      const rtZ = pieceToZIdx(rook) * 64 + sqTo64(rTo);
      h1 ^= ZOBRIST_H1[ktZ] ^ ZOBRIST_H1[rtZ];
      h2 ^= ZOBRIST_H2[ktZ] ^ ZOBRIST_H2[rtZ];

      if (pieceSide === 1) {
        this.wkSq = kTo;
        this.castle &= ~(CASTLE_WK | CASTLE_WQ);
        this.qCastle &= ~(isKingside ? CASTLE_WK : CASTLE_WQ);
      } else {
        this.bkSq = kTo;
        this.castle &= ~(CASTLE_BK | CASTLE_BQ);
        this.qCastle &= ~(isKingside ? CASTLE_BK : CASTLE_BQ);
      }
      this.ep = -1;
      this.halfmove++;
    } else {
      // Remove moving piece from `from`
      const fromZ = pieceToZIdx(piece) * 64 + sqTo64(from);
      h1 ^= ZOBRIST_H1[fromZ];
      h2 ^= ZOBRIST_H2[fromZ];
      b[from] = EMPTY;

      // Handle capture
      if (flags & FLAG_EP) {
        const capSq = pieceSide === 1 ? to + 16 : to - 16;
        const capZ = pieceToZIdx(captured) * 64 + sqTo64(capSq);
        h1 ^= ZOBRIST_H1[capZ];
        h2 ^= ZOBRIST_H2[capZ];
        b[capSq] = EMPTY;
      } else if (captured !== EMPTY) {
        const capZ = pieceToZIdx(captured) * 64 + sqTo64(to);
        h1 ^= ZOBRIST_H1[capZ];
        h2 ^= ZOBRIST_H2[capZ];
        if (captured === WK) {
          this.wkSq = -1;
          this.castle &= ~(CASTLE_WK | CASTLE_WQ);
        } else if (captured === BK) {
          this.bkSq = -1;
          this.castle &= ~(CASTLE_BK | CASTLE_BQ);
        }
      }

      // Place piece on `to` (Echo Chess morphs non-King capturer into the captured piece's type!)
      let placed = promo ? (pieceSide === 1 ? promo : -promo) : piece;
      if (this.variant === 'echo' && captured !== EMPTY && Math.abs(piece) !== 6 && Math.abs(captured) !== 6) {
        const absCap = Math.abs(captured);
        const toRow = to >> 4;
        if (absCap === 1 && (toRow === 0 || toRow === 7)) {
          placed = promo ? (pieceSide === 1 ? promo : -promo) : (pieceSide === 1 ? WQ : BQ);
        } else {
          placed = pieceSide === 1 ? absCap : -absCap;
        }
      }

      b[to] = placed;
      const toZ = pieceToZIdx(placed) * 64 + sqTo64(to);
      h1 ^= ZOBRIST_H1[toZ];
      h2 ^= ZOBRIST_H2[toZ];

      // Update king & royal queen castling rights
      if (piece === WK) {
        this.wkSq = to;
        this.castle &= ~(CASTLE_WK | CASTLE_WQ);
      } else if (piece === BK) {
        this.bkSq = to;
        this.castle &= ~(CASTLE_BK | CASTLE_BQ);
      } else if (piece === WQ && (from >> 4) === 7) {
        this.qCastle &= ~(CASTLE_WK | CASTLE_WQ);
      } else if (piece === BQ && (from >> 4) === 0) {
        this.qCastle &= ~(CASTLE_BK | CASTLE_BQ);
      }

      // Update rook castling rights dynamically (works for both standard & Chess960!)
      if (from === this.wkRookSq || to === this.wkRookSq) { this.castle &= ~CASTLE_WK; this.qCastle &= ~CASTLE_WK; }
      if (from === this.wqRookSq || to === this.wqRookSq) { this.castle &= ~CASTLE_WQ; this.qCastle &= ~CASTLE_WQ; }
      if (from === this.bkRookSq || to === this.bkRookSq) { this.castle &= ~CASTLE_BK; this.qCastle &= ~CASTLE_BK; }
      if (from === this.bqRookSq || to === this.bqRookSq) { this.castle &= ~CASTLE_BQ; this.qCastle &= ~CASTLE_BQ; }

      // Update en passant square (only on quiet 2-step pawn advance, not a 2-step Backrooms capture)
      if ((piece === WP || piece === BP) && Math.abs(to - from) === 32 && captured === EMPTY) {
        this.ep = (from + to) >> 1;
      } else {
        this.ep = -1;
      }

      if (piece === WP || piece === BP || captured !== EMPTY) {
        this.halfmove = 0;
      } else {
        this.halfmove++;
      }
    }

    // Verify own royal piece(s) not left in check (unless Capture King / Extinction)
    if (!this.isNoCheckMode() && this.isRoyalInCheck(side)) {
      this.unmakeMove(move);
      return false;
    }

    // Determine next turn & subMovesLeft (handles Double Turn + Marseille check cutoff)
    let nextTurn = -side;
    let nextSub = this.modifiers.has('double-move') ? 2 : 1;

    if (this.modifiers.has('double-move')) {
      const terminalReached = this.isTerminalLoss(-side) || this.isTerminalLoss(side);
      if (!terminalReached && this.subMovesLeft > 1) {
        if (!this.isNoCheckMode() && this.isRoyalInCheck(-side)) {
          // Giving check / Royal Queen attack on move 1 ends the turn immediately so opponent can respond
          nextTurn = -side;
          nextSub = 2;
        } else {
          nextTurn = side;
          nextSub = this.subMovesLeft - 1;
        }
      }
    }

    if (side === -1 && nextTurn === 1) this.fullmove++;

    this.turn = nextTurn;
    this.subMovesLeft = nextSub;

    if (nextTurn !== side) {
      h1 ^= ZOBRIST_SIDE_H1;
      h2 ^= ZOBRIST_SIDE_H2;
    }
    if (nextSub === 2) {
      h1 ^= ZOBRIST_SUBMOVE_H1;
      h2 ^= ZOBRIST_SUBMOVE_H2;
    }
    h1 ^= ZOBRIST_CASTLE_H1[this.castle] ^ ZOBRIST_QCASTLE_H1[this.qCastle];
    h2 ^= ZOBRIST_CASTLE_H2[this.castle] ^ ZOBRIST_QCASTLE_H2[this.qCastle];
    const newEpIdx = this.ep !== -1 ? (this.ep & 7) : 8;
    h1 ^= ZOBRIST_EP_H1[newEpIdx];
    h2 ^= ZOBRIST_EP_H2[newEpIdx];
    this.h1 = h1 >>> 0;
    this.h2 = h2 >>> 0;

    this.repHashes.push(this.h1 ^ this.h2);
    return true;
  }

  public unmakeMove(move: number) {
    const state = this.undoStack.pop()!;
    const from = moveFrom(move);
    const to = moveTo(move);
    const flags = moveFlags(move);

    this.turn = state.prevTurn;
    this.subMovesLeft = state.prevSubMovesLeft;
    this.fullmove = state.fullmove;
    const pieceSide = state.origPiece > 0 ? 1 : -1;
    const b = this.board;

    if (flags & FLAG_ADJ_CASTLE) {
      b[from] = state.origPiece;
      b[to] = pieceSide === 1 ? WR : BR;
    } else if (flags & FLAG_QCASTLE) {
      const rFrom = to;
      const isKingside = (rFrom & 7) > (from & 7);
      const rank = from & 0x70;
      const qTo = rank | (isKingside ? 5 : 1);
      const rTo = rank | (isKingside ? 4 : 2);
      const rook = pieceSide === 1 ? WR : BR;
      b[qTo] = EMPTY;
      b[rTo] = EMPTY;
      b[from] = state.origPiece;
      b[rFrom] = rook;
    } else if (flags & FLAG_CASTLE) {
      const rFrom = to;
      const isKingside = (rFrom & 7) > (from & 7);
      const rank = from & 0x70;
      const kTo = rank | (isKingside ? 6 : 2);
      const rTo = rank | (isKingside ? 5 : 3);
      const rook = pieceSide === 1 ? WR : BR;
      b[kTo] = EMPTY;
      b[rTo] = EMPTY;
      b[from] = state.origPiece;
      b[rFrom] = rook;
    } else {
      b[from] = state.origPiece;
      if (flags & FLAG_EP) {
        b[to] = EMPTY;
        const capSq = pieceSide === 1 ? to + 16 : to - 16;
        b[capSq] = state.captured;
      } else {
        b[to] = state.captured;
      }
    }

    this.castle = state.castle;
    this.qCastle = state.qCastle;
    this.ep = state.ep;
    this.halfmove = state.halfmove;
    this.h1 = state.h1;
    this.h2 = state.h2;
    this.wkSq = state.wkSq;
    this.bkSq = state.bkSq;
  }

  public popRepetition() {
    this.repHashes.pop();
  }

  /** Formats any legal move in Standard Algebraic Notation (works for all 8x8 variants & modifiers!) */
  public moveToSan(move: number): string {
    const from = moveFrom(move);
    const to = moveTo(move);
    const promo = movePromo(move);
    const flags = moveFlags(move);
    const rawPiece = this.board[from];
    const piece = Math.abs(rawPiece);
    const movedOpp = rawPiece !== EMPTY && (rawPiece > 0 ? 1 : -1) !== this.turn;

    let san = '';
    if (flags & FLAG_ADJ_CASTLE) {
      const prefix = piece === 5 ? 'Q-' : '';
      san = (to & 7) > (from & 7) ? `${prefix}O-O⇄` : `${prefix}O-O-O⇄`;
    } else if (flags & FLAG_QCASTLE) {
      san = (to & 7) > (from & 7) ? 'Q-O-O' : 'Q-O-O-O';
    } else if (flags & FLAG_CASTLE) {
      san = (to & 7) > (from & 7) ? 'O-O' : 'O-O-O';
    } else {
      const isCap = (flags & FLAG_CAPTURE) !== 0;
      const toAlg = sqToAlg(to);
      if (piece === 1) {
        san = isCap ? `${FILES_STR[from & 7]}x${toAlg}` : toAlg;
        if (promo) san += `=${PIECE_SAN_CHAR[promo]}`;
      } else {
        const allLegal = this.generateLegalMoves();
        let needFile = false;
        let needRank = false;
        let anyOther = false;
        for (const other of allLegal) {
          if (other === move) continue;
          if (moveTo(other) !== to || (moveFlags(other) & (FLAG_CASTLE | FLAG_QCASTLE | FLAG_ADJ_CASTLE)) !== 0) continue;
          const oFrom = moveFrom(other);
          if (this.board[oFrom] === rawPiece) {
            anyOther = true;
            if ((oFrom & 7) === (from & 7)) needRank = true;
            else needFile = true;
          }
        }
        const disambig = anyOther
          ? (needFile || !needRank ? FILES_STR[from & 7] : '') + (needRank ? String(8 - (from >> 4)) : '')
          : '';
        san = `${PIECE_SAN_CHAR[piece]}${disambig}${isCap ? 'x' : ''}${toAlg}`;
        if (promo) san += `=${PIECE_SAN_CHAR[promo]}`;
      }
    }

    if (movedOpp) {
      san = `[${san}]`;
    }

    const moverSide = this.turn;
    if (this.makeMove(move)) {
      if (this.isTerminalLoss(-moverSide)) {
        san += '#';
      } else if (!this.isNoCheckMode() && this.turn !== moverSide) {
        const nextLegal = this.generateLegalMoves();
        const inCheck = this.isRoyalInCheck(this.turn);
        if (inCheck) {
          san += nextLegal.length === 0 ? '#' : '+';
        }
      }
      this.popRepetition();
      this.unmakeMove(move);
    }

    return san;
  }

  public generateLegalMoves(): number[] {
    if (this.isTerminalLoss(1) || this.isTerminalLoss(-1)) return [];
    const pseudo = this.generatePseudoMoves(false);
    const legal: number[] = [];
    for (let i = 0; i < pseudo.length; i++) {
      const m = pseudo[i];
      if (this.makeMove(m)) {
        legal.push(m);
        this.popRepetition();
        this.unmakeMove(m);
      }
    }
    return legal;
  }

  public getMaterialBalanceWhite(): number {
    const kVal = this.modifiers.has('queen-is-royal') ? 160 : 0;
    const vals =
      this.variant === 'backrooms'
        ? [0, BACKROOMS_MAT[1], BACKROOMS_MAT[2], BACKROOMS_MAT[3], BACKROOMS_MAT[4], BACKROOMS_MAT[5], kVal]
        : [0, 100, 320, 330, 500, 900, kVal];
    let mat = 0;
    for (let r = 0; r < 8; r++) {
      for (let f = 0; f < 8; f++) {
        const p = this.board[(r << 4) | f];
        if (p > 0) mat += vals[p];
        else if (p < 0) mat -= vals[-p];
      }
    }
    return mat;
  }

  /** Fast PeSTO Tapered Evaluation from the side-to-move's perspective (modifier-aware!) */
  public evaluate(): number {
    if (this.isTerminalLoss(this.turn)) return -MATE_SCORE + 1;
    if (this.isTerminalLoss(-this.turn)) return MATE_SCORE - 1;

    const b = this.board;
    const isExtinction = this.modifiers.has('extinction');
    const isShortLeash = this.modifiers.has('max-range-3');
    const isBishopPromo = this.modifiers.has('bishop-promotion');
    const isRoyalQueen = this.modifiers.has('queen-is-royal');
    const isCoinFlip = this.modifiers.has('coin-flip-turn');
    const isBackrooms = this.variant === 'backrooms';
    const maxStep = isShortLeash ? 3 : 7;

    let mgW = 0, egW = 0, mgB = 0, egB = 0;
    let phase = 0;
    let wbCount = 0, bbCount = 0;
    let wpFiles = 0, bpFiles = 0;
    let wCount = 0, bCount = 0;
    let wqSq = -1, bqSq = -1;

    for (let r = 0; r < 8; r++) {
      for (let f = 0; f < 8; f++) {
        const sq = (r << 4) | f;
        const p = b[sq];
        if (p === EMPTY) continue;
        if (p > 0) {
          wCount++;
          if (p === WK && isRoyalQueen) {
            // Under Royal Queen, the King is a regular piece just a little stronger than a pawn (~160cp)
            const kPos = EG_KING_TABLE[r * 8 + f] >> 1;
            mgW += 160 + kPos;
            egW += 160 + kPos;
          } else {
            mgW += MG_WHITE[p][sq];
            egW += EG_WHITE[p][sq];
            if (isBackrooms) {
              mgW += BACKROOMS_MG_DELTA[p];
              egW += BACKROOMS_EG_DELTA[p];
            }
            phase += PHASE_WEIGHT[p];
          }
          if (p === WB) {
            wbCount++;
            if (isBishopPromo) {
              // Reward advancing Bishops toward rank 8 promotion!
              const adv = 7 - r;
              mgW += adv * 12;
              egW += adv * 16;
            }
          } else if (p === WP) {
            wpFiles |= (1 << f);
          } else if (p === WN && isShortLeash) {
            mgW += 24;
            egW += 20;
          } else if (p === WK && isExtinction) {
            mgW += 340;
            egW += 340;
          } else if (p === WQ && isRoyalQueen) {
            if (wqSq === -1) wqSq = sq;
            // Ray-based safe escape check: exits at 3 safe squares so bots confidently capture with the Queen
            // while still spotting genuine trapping danger (0 or 1 safe escapes)
            let safeEscapes = 0;
            for (let di = 0; di < 8 && safeEscapes < 3; di++) {
              const d = QUEEN_DIRS[di];
              const isDiag = d === -17 || d === -15 || d === 15 || d === 17;
              const dirMax = isBackrooms && isDiag ? 1 : maxStep;
              let s = sq + d;
              let step = 1;
              while ((s & 0x88) === 0 && step <= dirMax) {
                const tp = b[s];
                if (tp > 0) break;
                if (!this.isSquareAttacked(s, -1)) {
                  safeEscapes++;
                  if (safeEscapes >= 3) break;
                }
                if (tp !== EMPTY) break;
                s += d;
                step++;
              }
            }
            if (safeEscapes <= 1) {
              const pen = (2 - safeEscapes) * 45;
              mgW -= pen;
              egW -= pen;
            }
          }
        } else {
          bCount++;
          const ap = -p;
          if (ap === 6 && isRoyalQueen) {
            const kPos = EG_KING_TABLE[(7 - r) * 8 + f] >> 1;
            mgB += 160 + kPos;
            egB += 160 + kPos;
          } else {
            mgB += MG_BLACK[ap][sq];
            egB += EG_BLACK[ap][sq];
            if (isBackrooms) {
              mgB += BACKROOMS_MG_DELTA[ap];
              egB += BACKROOMS_EG_DELTA[ap];
            }
            phase += PHASE_WEIGHT[ap];
          }
          if (ap === 3) {
            bbCount++;
            if (isBishopPromo) {
              const adv = r;
              mgB += adv * 12;
              egB += adv * 16;
            }
          } else if (ap === 1) {
            bpFiles |= (1 << f);
          } else if (ap === 2 && isShortLeash) {
            mgB += 24;
            egB += 20;
          } else if (ap === 6 && isExtinction) {
            mgB += 340;
            egB += 340;
          } else if (ap === 5 && isRoyalQueen) {
            if (bqSq === -1) bqSq = sq;
            let safeEscapes = 0;
            for (let di = 0; di < 8 && safeEscapes < 3; di++) {
              const d = QUEEN_DIRS[di];
              const isDiag = d === -17 || d === -15 || d === 15 || d === 17;
              const dirMax = isBackrooms && isDiag ? 1 : maxStep;
              let s = sq + d;
              let step = 1;
              while ((s & 0x88) === 0 && step <= dirMax) {
                const tp = b[s];
                if (tp < 0) break;
                if (!this.isSquareAttacked(s, 1)) {
                  safeEscapes++;
                  if (safeEscapes >= 3) break;
                }
                if (tp !== EMPTY) break;
                s += d;
                step++;
              }
            }
            if (safeEscapes <= 1) {
              const pen = (2 - safeEscapes) * 45;
              mgB -= pen;
              egB -= pen;
            }
          }
        }
      }
    }

    // Extinction bonus for raw piece survival count (being down to 1-2 pieces is critical)
    if (isExtinction) {
      mgW += wCount * 35;
      egW += wCount * 55;
      mgB += bCount * 35;
      egB += bCount * 55;
    }

    // Bishop pair bonus
    if (wbCount >= 2) { mgW += 30; egW += 45; }
    if (bbCount >= 2) { mgB += 30; egB += 45; }

    // Rook on open / semi-open file & royal pawn shield
    for (let r = 0; r < 8; r++) {
      for (let f = 0; f < 8; f++) {
        const sq = (r << 4) | f;
        const p = b[sq];
        if (p === WR) {
          const bit = 1 << f;
          if ((wpFiles & bit) === 0) {
            mgW += (bpFiles & bit) === 0 ? 22 : 10;
            egW += 10;
          }
        } else if (p === BR) {
          const bit = 1 << f;
          if ((bpFiles & bit) === 0) {
            mgB += (wpFiles & bit) === 0 ? 22 : 10;
            egB += 10;
          }
        }
      }
    }

    // Royal pawn shield in middlegame (King normally, or Royal Queen when queen-is-royal is active)
    if (phase >= 8 && !isExtinction) {
      const shieldMul = isCoinFlip ? 1.6 : 1;
      const wRoyal = isRoyalQueen ? wqSq : this.wkSq;
      const bRoyal = isRoyalQueen ? bqSq : this.bkSq;
      if (wRoyal >= 0) {
        const rf = wRoyal & 7;
        const rr = wRoyal >> 4;
        if (rr === 7 && (rf >= 5 || rf <= 2)) {
          for (let df = -1; df <= 1; df++) {
            const nf = rf + df;
            if (nf >= 0 && nf <= 7) {
              if (b[(6 << 4) | nf] === WP) mgW += 12 * shieldMul;
              else if (b[(5 << 4) | nf] === WP) mgW += 6 * shieldMul;
            }
          }
        }
      }
      if (bRoyal >= 0) {
        const rf = bRoyal & 7;
        const rr = bRoyal >> 4;
        if (rr === 0 && (rf >= 5 || rf <= 2)) {
          for (let df = -1; df <= 1; df++) {
            const nf = rf + df;
            if (nf >= 0 && nf <= 7) {
              if (b[(1 << 4) | nf] === BP) mgB += 12 * shieldMul;
              else if (b[(2 << 4) | nf] === BP) mgB += 6 * shieldMul;
            }
          }
        }
      }
    }

    // In Capture-the-King mode, strongly penalize leaving King exposed to direct attack on opponent's turn
    if (this.modifiers.has('capture-king')) {
      if (this.wkSq >= 0 && this.isSquareAttacked(this.wkSq, -1)) {
        mgW -= this.turn === -1 ? 900 : 120;
        egW -= this.turn === -1 ? 900 : 120;
      }
      if (this.bkSq >= 0 && this.isSquareAttacked(this.bkSq, 1)) {
        mgB -= this.turn === 1 ? 900 : 120;
        egB -= this.turn === 1 ? 900 : 120;
      }
    }

    // Endgame mop-up evaluation: push the losing royal piece toward the edge/corner to force mate
    const wMopSq = isRoyalQueen ? wqSq : this.wkSq;
    const bMopSq = isRoyalQueen ? bqSq : this.bkSq;
    if (!isExtinction && wMopSq >= 0 && bMopSq >= 0) {
      const matDiff = egW - egB;
      if (matDiff >= 450 && bCount <= 3) {
        const bkr = bMopSq >> 4;
        const bkf = bMopSq & 7;
        const wkr = wMopSq >> 4;
        const wkf = wMopSq & 7;
        const centerDist = Math.abs(bkr - 3.5) + Math.abs(bkf - 3.5);
        const royalDist = Math.abs(wkr - bkr) + Math.abs(wkf - bkf);
        egW += Math.round(centerDist * 16 + (14 - royalDist) * 7);
      } else if (matDiff <= -450 && wCount <= 3) {
        const wkr = wMopSq >> 4;
        const wkf = wMopSq & 7;
        const bkr = bMopSq >> 4;
        const bkf = bMopSq & 7;
        const centerDist = Math.abs(wkr - 3.5) + Math.abs(wkf - 3.5);
        const royalDist = Math.abs(wkr - bkr) + Math.abs(wkf - bkf);
        egB += Math.round(centerDist * 16 + (14 - royalDist) * 7);
      }
    }

    const mgPhase = phase > 24 ? 24 : phase;
    const egPhase = 24 - mgPhase;
    let scoreWhite = (((mgW - mgB) * mgPhase + (egW - egB) * egPhase) / 24) | 0;
    if (this.halfmove >= 100) return 0;
    if (this.halfmove >= 20) {
      const damp = Math.max(0.05, (100 - this.halfmove) / 80);
      scoreWhite = Math.round(scoreWhite * damp);
    }
    const tempo = this.modifiers.has('double-move') && this.subMovesLeft === 2 ? 26 : 8;
    return this.turn === 1 ? scoreWhite + tempo : -scoreWhite + tempo;
  }

  private scoreMove(move: number, ttMove: number, ply: number): number {
    if (move === ttMove) return 2_000_000;
    const flags = moveFlags(move);
    const promo = movePromo(move);
    const from = moveFrom(move);
    const to = moveTo(move);
    const piece = this.board[from];
    const isEnemyPiece = piece !== EMPTY && (piece > 0 ? 1 : -1) !== this.turn;

    if (flags & FLAG_CAPTURE) {
      const attacker = Math.abs(piece);
      const victim = (flags & FLAG_EP) ? 1 : Math.abs(this.board[to]);
      const isRoyalQueen = this.modifiers.has('queen-is-royal');
      if (victim === 6 && !isRoyalQueen) return 1_900_000; // Capturing King wins immediately in Capture-King!
      if (isEnemyPiece) {
        // Under Puppet Master, moving an opponent's piece to capture YOUR OWN piece is usually bad unless tactical
        return 200_000 - victim * 16;
      }
      if (this.variant === 'echo' && attacker !== 6) {
        const gain = MG_VALUE[victim] * 2 - MG_VALUE[attacker];
        return 1_000_000 + gain;
      }
      if (this.variant === 'backrooms') {
        const vVal = isRoyalQueen && victim === 6 ? 160 : (BACKROOMS_MAT[victim] || 100);
        const aVal = isRoyalQueen && attacker === 6 ? 160 : (BACKROOMS_MAT[attacker] || 100);
        return 1_000_000 + vVal * 10 - aVal;
      }
      if (isRoyalQueen) {
        // King is a minor piece slightly stronger than a Pawn (rank 1.5 -> 24 vs Pawn 16, Knight 32)
        const vRank = victim === 6 ? 24 : victim * 16;
        const aRank = attacker === 6 ? 2 : attacker;
        return 1_000_000 + vRank - aRank;
      }
      return 1_000_000 + victim * 16 - attacker;
    }
    if (promo) return isEnemyPiece ? 150_000 : 900_000 + promo * 100;
    if (ply < 128) {
      if (move === this.killers[ply * 2]) return 800_000;
      if (move === this.killers[ply * 2 + 1]) return 750_000;
    }
    if (piece !== EMPTY) {
      const hist = this.history[pieceToZIdx(piece) * 64 + sqTo64(to)];
      // Slightly deprioritize quiet enemy-piece moves in ordering unless killer/TT
      return isEnemyPiece ? (hist >> 1) - 5000 : hist;
    }
    return 0;
  }

  private isRepetition(): boolean {
    const len = this.repHashes.length;
    if (len < 3) return false;
    const cur = this.repHashes[len - 1];
    const limit = Math.max(0, len - 1 - this.halfmove);
    for (let i = len - 3; i >= limit; i -= 2) {
      if (this.repHashes[i] === cur) return true;
    }
    return false;
  }

  private quiesce(alpha: number, beta: number, qPly: number): number {
    this.nodes++;
    if ((this.nodes & 4095) === 0 && performance.now() >= this.deadline) {
      this.stopped = true;
      return 0;
    }

    if (this.isTerminalLoss(this.turn)) return -MATE_SCORE + 40 + qPly;
    if (this.isTerminalLoss(-this.turn)) return MATE_SCORE - 40 - qPly;

    const standPat = this.evaluate();
    if (standPat >= beta) return beta;
    if (standPat > alpha) alpha = standPat;
    if (qPly > 8) return standPat;

    const moves = this.generatePseudoMoves(true);
    const scores = new Int32Array(moves.length);
    for (let i = 0; i < moves.length; i++) {
      scores[i] = this.scoreMove(moves[i], 0, 127);
    }

    const prevTurn = this.turn;

    for (let i = 0; i < moves.length; i++) {
      let bestIdx = i;
      for (let j = i + 1; j < moves.length; j++) {
        if (scores[j] > scores[bestIdx]) bestIdx = j;
      }
      if (bestIdx !== i) {
        const tm = moves[i]; moves[i] = moves[bestIdx]; moves[bestIdx] = tm;
        const ts = scores[i]; scores[i] = scores[bestIdx]; scores[bestIdx] = ts;
      }

      const m = moves[i];
      if (!this.makeMove(m)) continue;
      const sameTurn = this.turn === prevTurn;
      const score = sameTurn
        ? this.quiesce(alpha, beta, qPly + 1)
        : -this.quiesce(-beta, -alpha, qPly + 1);
      this.popRepetition();
      this.unmakeMove(m);

      if (this.stopped) return 0;
      if (score >= beta) return beta;
      if (score > alpha) alpha = score;
    }

    return alpha;
  }

  private alphaBeta(depth: number, alpha: number, beta: number, ply: number, allowNull = true): number {
    this.nodes++;
    if ((this.nodes & 4095) === 0 && performance.now() >= this.deadline) {
      this.stopped = true;
      return 0;
    }

    if (this.isTerminalLoss(this.turn)) return -MATE_SCORE + ply;
    if (this.isTerminalLoss(-this.turn)) return MATE_SCORE - ply;

    if (ply > 0) {
      if (this.halfmove >= 100 || this.isRepetition()) return 0;
      const rAlpha = Math.max(alpha, -MATE_SCORE + ply);
      const rBeta = Math.min(beta, MATE_SCORE - ply - 1);
      if (rAlpha >= rBeta) return rAlpha;
    }

    const noCheck = this.isNoCheckMode();
    const inCheck = !noCheck && this.isRoyalInCheck(this.turn);
    if (inCheck && ply < 20) depth++;

    if (depth <= 0) {
      return this.quiesce(alpha, beta, 0);
    }

    // Transposition Table lookup
    const ttIdx = this.h1 & TT_MASK;
    let ttMove = 0;
    if (this.ttFlag[ttIdx] !== 0 && this.ttH1[ttIdx] === this.h1 && this.ttH2[ttIdx] === this.h2) {
      ttMove = this.ttMove[ttIdx];
      if (this.ttDepth[ttIdx] >= depth && ply > 0) {
        let ttVal = this.ttScore[ttIdx];
        if (ttVal > MATE_SCORE - 100) ttVal -= ply;
        else if (ttVal < -MATE_SCORE + 100) ttVal += ply;
        const flag = this.ttFlag[ttIdx];
        if (flag === TT_EXACT) return ttVal;
        if (flag === TT_ALPHA && ttVal <= alpha) return alpha;
        if (flag === TT_BETA && ttVal >= beta) return beta;
      }
    }

    // Null-move pruning (disabled under Puppet Master, Double Turn, or No-Check modes)
    const canNull =
      allowNull &&
      !inCheck &&
      !noCheck &&
      !this.modifiers.has('control-opponent') &&
      !this.modifiers.has('double-move') &&
      depth >= 3 &&
      ply > 0 &&
      beta < MATE_SCORE - 100;

    if (canNull) {
      let hasMajorOrMinor = false;
      const rq = this.modifiers.has('queen-is-royal');
      for (let r = 0; r < 8 && !hasMajorOrMinor; r++) {
        for (let f = 0; f < 8; f++) {
          const p = this.board[(r << 4) | f];
          if (
            this.turn === 1
              ? (p >= WN && p <= WR) || (!rq && p === WQ)
              : (p <= BN && p >= BR) || (!rq && p === BQ)
          ) {
            hasMajorOrMinor = true;
            break;
          }
        }
      }
      if (hasMajorOrMinor) {
        const savedEp = this.ep;
        const savedH1 = this.h1;
        const savedH2 = this.h2;
        if (this.ep !== -1) {
          this.h1 = (this.h1 ^ ZOBRIST_EP_H1[this.ep & 7] ^ ZOBRIST_EP_H1[8]) >>> 0;
          this.h2 = (this.h2 ^ ZOBRIST_EP_H2[this.ep & 7] ^ ZOBRIST_EP_H2[8]) >>> 0;
          this.ep = -1;
        }
        this.turn = -this.turn;
        this.h1 = (this.h1 ^ ZOBRIST_SIDE_H1) >>> 0;
        this.h2 = (this.h2 ^ ZOBRIST_SIDE_H2) >>> 0;
        const R = depth >= 6 ? 3 : 2;
        const nullScore = -this.alphaBeta(depth - 1 - R, -beta, -beta + 1, ply + 1, false);
        this.turn = -this.turn;
        this.ep = savedEp;
        this.h1 = savedH1;
        this.h2 = savedH2;
        if (this.stopped) return 0;
        if (nullScore >= beta) return beta;
      }
    }

    const moves = this.generatePseudoMoves(false);
    const scores = new Int32Array(moves.length);
    for (let i = 0; i < moves.length; i++) {
      scores[i] = this.scoreMove(moves[i], ttMove, ply);
    }

    let legalCount = 0;
    let bestMove = 0;
    let bestScore = -INF;
    const origAlpha = alpha;
    const prevTurn = this.turn;

    for (let i = 0; i < moves.length; i++) {
      let bestIdx = i;
      for (let j = i + 1; j < moves.length; j++) {
        if (scores[j] > scores[bestIdx]) bestIdx = j;
      }
      if (bestIdx !== i) {
        const tm = moves[i]; moves[i] = moves[bestIdx]; moves[bestIdx] = tm;
        const ts = scores[i]; scores[i] = scores[bestIdx]; scores[bestIdx] = ts;
      }

      const m = moves[i];
      if (!this.makeMove(m)) continue;
      legalCount++;

      const sameTurn = this.turn === prevTurn;
      let score: number;
      if (sameTurn) {
        // Double Turn move 1 -> move 2: same player still to move!
        score = this.alphaBeta(depth - 1, alpha, beta, ply + 1, false);
      } else if (legalCount === 1) {
        score = -this.alphaBeta(depth - 1, -beta, -alpha, ply + 1, true);
      } else {
        const isQuiet = (moveFlags(m) & FLAG_CAPTURE) === 0 && movePromo(m) === 0;
        let reduction = 0;
        if (depth >= 3 && legalCount >= 4 && isQuiet && !inCheck && !this.isRoyalInCheck(this.turn)) {
          reduction = legalCount >= 10 ? 2 : 1;
        }
        score = -this.alphaBeta(depth - 1 - reduction, -alpha - 1, -alpha, ply + 1, true);
        if (score > alpha && reduction > 0) {
          score = -this.alphaBeta(depth - 1, -alpha - 1, -alpha, ply + 1, true);
        }
        if (score > alpha && score < beta) {
          score = -this.alphaBeta(depth - 1, -beta, -alpha, ply + 1, true);
        }
      }

      this.popRepetition();
      this.unmakeMove(m);

      if (this.stopped) return 0;

      if (score > bestScore) {
        bestScore = score;
        bestMove = m;
        if (score > alpha) {
          alpha = score;
          if (alpha >= beta) {
            if ((moveFlags(m) & FLAG_CAPTURE) === 0 && ply < 128) {
              this.killers[ply * 2 + 1] = this.killers[ply * 2];
              this.killers[ply * 2] = m;
              const p = this.board[moveFrom(m)];
              if (p !== EMPTY) {
                const hIdx = pieceToZIdx(p) * 64 + sqTo64(moveTo(m));
                this.history[hIdx] = Math.min(500_000, this.history[hIdx] + depth * depth);
              }
            }
            break;
          }
        }
      }
    }

    if (legalCount === 0) {
      return !noCheck && inCheck ? -MATE_SCORE + ply : 0;
    }

    let storeScore = bestScore;
    if (storeScore > MATE_SCORE - 100) storeScore += ply;
    else if (storeScore < -MATE_SCORE + 100) storeScore -= ply;

    this.ttH1[ttIdx] = this.h1;
    this.ttH2[ttIdx] = this.h2;
    this.ttScore[ttIdx] = storeScore;
    this.ttMove[ttIdx] = bestMove;
    this.ttDepth[ttIdx] = depth;
    this.ttFlag[ttIdx] = bestScore <= origAlpha ? TT_ALPHA : bestScore >= beta ? TT_BETA : TT_EXACT;

    return bestScore;
  }

  /**
   * Evaluates ALL legal root moves using Iterative Deepening so personalities
   * (Stockfish, Mr Brilliant, The Sinister, Worst Fish, Draw Fish, Elo tiers)
   * and live move classification have complete Multi-PV truth.
   */
  public searchAllRootMoves(maxDepth: number, timeBudgetMs: number): RootMoveEval[] {
    this.nodes = 0;
    this.stopped = false;
    this.deadline = performance.now() + timeBudgetMs;
    this.killers.fill(0);
    for (let i = 0; i < this.history.length; i++) {
      this.history[i] >>= 1;
    }

    const legalMoves = this.generateLegalMoves();
    if (legalMoves.length === 0) return [];

    // Cap depth slightly under Puppet Master since branching factor doubles;
    // grant +1 depth in low-piece endgames (<= 8 pieces) so bots find deeper ladder & corner mates cleanly
    let totalPieces = 0;
    for (let r = 0; r < 8; r++) {
      for (let f = 0; f < 8; f++) {
        if (this.board[(r << 4) | f] !== EMPTY) totalPieces++;
      }
    }
    const endgameBonus = totalPieces <= 8 && maxDepth >= 3 && !this.modifiers.has('control-opponent') ? 1 : 0;
    const effectiveMaxDepth = this.modifiers.has('control-opponent')
      ? Math.max(1, Math.min(maxDepth, 4))
      : maxDepth + endgameBonus;

    const side = this.turn;
    const noCheck = this.isNoCheckMode();

    // Tie-breaker heuristic for equal forced-mate scores: prefer forcing checks and tightening enemy King mobility
    const mateTieBreak = new Map<number, number>();
    for (let i = 0; i < legalMoves.length; i++) {
      const m = legalMoves[i];
      let tb = 0;
      if (this.makeMove(m)) {
        if (this.isTerminalLoss(-side)) {
          tb += 10_000;
        } else if (!noCheck && this.turn !== side) {
          if (this.isRoyalInCheck(-side)) tb += 200;
          const oppMob = this.generateLegalMoves().length;
          tb += Math.max(0, 40 - oppMob) * 4;
        }
        let oppRoyalSq = side === 1 ? this.bkSq : this.wkSq;
        if (this.modifiers.has('queen-is-royal')) {
          const enemyQ = side === 1 ? BQ : WQ;
          oppRoyalSq = -1;
          for (let r = 0; r < 8 && oppRoyalSq === -1; r++) {
            for (let f = 0; f < 8; f++) {
              if (this.board[(r << 4) | f] === enemyQ) {
                oppRoyalSq = (r << 4) | f;
                break;
              }
            }
          }
        }
        if (oppRoyalSq >= 0) {
          const toSq = moveTo(m);
          const dist = Math.abs((toSq >> 4) - (oppRoyalSq >> 4)) + Math.abs((toSq & 7) - (oppRoyalSq & 7));
          tb += Math.max(0, 14 - dist);
        }
        this.popRepetition();
        this.unmakeMove(m);
      }
      mateTieBreak.set(m, tb);
    }

    let results: RootMoveEval[] = legalMoves.map((m) => ({
      move: m,
      uci: moveToUci(m, this.variant),
      score: 0,
      scoreWhite: 0,
      mate: null,
    }));

    for (let d = 1; d <= effectiveMaxDepth; d++) {
      const iterResults: RootMoveEval[] = [];
      let completedDepth = true;

      for (let i = 0; i < results.length; i++) {
        const item = results[i];
        this.makeMove(item.move);
        const sameTurn = this.turn === side;
        const score = sameTurn
          ? this.alphaBeta(d - 1, -INF, INF, 1, false)
          : -this.alphaBeta(d - 1, -INF, INF, 1, true);
        this.popRepetition();
        this.unmakeMove(item.move);

        if (this.stopped && d > 1) {
          completedDepth = false;
          break;
        }

        const scoreWhite = side === 1 ? score : -score;
        let mate: number | null = null;
        if (Math.abs(scoreWhite) > MATE_SCORE - 200) {
          const plies = MATE_SCORE - Math.abs(scoreWhite);
          const fullMoves = Math.max(1, Math.ceil(plies / 2));
          mate = scoreWhite > 0 ? fullMoves : -fullMoves;
        }

        iterResults.push({
          move: item.move,
          uci: item.uci,
          score,
          scoreWhite,
          mate,
        });
      }

      if (completedDepth) {
        iterResults.sort((a, b) => {
          if (b.score !== a.score) return b.score - a.score;
          return (mateTieBreak.get(b.move) ?? 0) - (mateTieBreak.get(a.move) ?? 0);
        });
        results = iterResults;
        if (results.length === 1 && d >= 2) break;
      } else {
        break;
      }

      if (performance.now() >= this.deadline - 10) break;
    }

    return results;
  }

  /** Fast single-PV deep search for Stockfish / strongest move */
  public searchBestMove(maxDepth: number, timeBudgetMs: number): { bestMove: number; uci: string; scoreWhite: number; mate: number | null } | null {
    const all = this.searchAllRootMoves(maxDepth, timeBudgetMs);
    if (all.length === 0) return null;
    const top = all[0];
    return {
      bestMove: top.move,
      uci: top.uci,
      scoreWhite: top.scoreWhite,
      mate: top.mate,
    };
  }

  /** Extracts the principal variation (UCI moves) from the Transposition Table without mutating board state */
  public extractPv(maxPlies = 8): string[] {
    const pvUcis: string[] = [];
    const madeMoves: number[] = [];
    const seenHashes = new Set<number>();

    for (let ply = 0; ply < maxPlies; ply++) {
      const hashKey = (this.h1 ^ this.h2) >>> 0;
      if (seenHashes.has(hashKey)) break;
      seenHashes.add(hashKey);

      const ttIdx = this.h1 & TT_MASK;
      if (this.ttFlag[ttIdx] === 0 || this.ttH1[ttIdx] !== this.h1 || this.ttH2[ttIdx] !== this.h2) {
        break;
      }
      const ttMove = this.ttMove[ttIdx];
      if (!ttMove) break;

      // Verify ttMove is genuinely legal in current position
      const legal = this.generateLegalMoves();
      if (!legal.includes(ttMove)) break;

      if (!this.makeMove(ttMove)) break;
      madeMoves.push(ttMove);
      pvUcis.push(moveToUci(ttMove, this.variant));
    }

    for (let i = madeMoves.length - 1; i >= 0; i--) {
      this.popRepetition();
      this.unmakeMove(madeMoves[i]);
    }

    return pvUcis;
  }
}
