import type { AnyPieceSymbol, BotMoveResponse, GameModifierId } from '../types/chess';
import { modifierKeySignature } from '../data/modifiers';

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
const TH_INF = 50000;

export const TH_FILES = ['a', 'b', 'c', 'd'] as const;
export const TH_RANKS = ['4', '3', '2', '1'] as const;

// Piece values: [0, Pawn, Fers, Wazir, Horse, King]
export const TH_BOARD_VALUE = [0, 115, 195, 270, 345, 0];
export const TH_HAND_VALUE = [0, 138, 225, 305, 380, 0];

const TH_CHAR_TO_PIECE: Record<string, number> = {
  P: TH_WP, F: TH_WF, W: TH_WW, U: TH_WU, K: TH_WK,
  p: TH_BP, f: TH_BF, w: TH_BW, u: TH_BU, k: TH_BK,
};

const TH_PIECE_TO_SYMBOL: AnyPieceSymbol[] = ['p', 'p', 'f', 'w', 'u', 'k'];
const TH_PIECE_TO_UPPER = ['', 'P', 'F', 'W', 'U', 'K'];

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
const CENTER_BONUS = [
  0, 8, 8, 0,
  8, 28, 28, 8,
  8, 28, 28, 8,
  0, 8, 8, 0,
];

const WHITE_PAWN_PST = [
  0, 0, 0, 0,
  60, 75, 75, 60,
  18, 28, 28, 18,
  0, 0, 0, 0,
];

const BLACK_PAWN_PST = [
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

const TH_Z_BOARD_H1 = new Uint32Array(10 * 16);
const TH_Z_BOARD_H2 = new Uint32Array(10 * 16);
for (let i = 0; i < 10 * 16; i++) {
  TH_Z_BOARD_H1[i] = thRand32();
  TH_Z_BOARD_H2[i] = thRand32();
}
// Pockets: 2 sides * 4 types (1..4) * 9 counts (0..8)
const TH_Z_HAND_H1 = new Uint32Array(2 * 5 * 10);
const TH_Z_HAND_H2 = new Uint32Array(2 * 5 * 10);
for (let i = 0; i < TH_Z_HAND_H1.length; i++) {
  TH_Z_HAND_H1[i] = thRand32();
  TH_Z_HAND_H2[i] = thRand32();
}
const TH_Z_SIDE_H1 = thRand32();
const TH_Z_SIDE_H2 = thRand32();
const TH_Z_SUBMOVE_H1 = thRand32();
const TH_Z_SUBMOVE_H2 = thRand32();

function thBoardZIdx(piece: number, sq: number): number {
  const pIdx = piece > 0 ? piece - 1 : 5 + (-piece - 1);
  return pIdx * 16 + sq;
}

function thHandZIdx(sideIdx: number, pType: number, count: number): number {
  return (sideIdx * 5 + pType) * 10 + Math.min(9, count);
}

const TH_TT_SIZE = 1 << 16;
const TH_TT_MASK = TH_TT_SIZE - 1;
const TT_EXACT = 1;
const TT_ALPHA = 2;
const TT_BETA = 3;

export interface ThRootMoveEval {
  move: number;
  uci: string;
  score: number;
  scoreWhite: number;
  mate: number | null;
}

interface ThUndoState {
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
const HORSE_STEPS: Array<[number, number, number, number, number, number]> = [
  [-1, 0, -2, -1, -2, 1],
  [1, 0, 2, -1, 2, 1],
  [0, -1, -1, -2, 1, -2],
  [0, 1, -1, 2, 1, 2],
];

const WAZIR_DIRS: Array<[number, number]> = [[-1, 0], [1, 0], [0, -1], [0, 1]];
const FERS_DIRS: Array<[number, number]> = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
const KING_DIRS: Array<[number, number]> = [
  [-1, -1], [-1, 0], [-1, 1],
  [0, -1], [0, 1],
  [1, -1], [1, 0], [1, 1],
];

export class TinyhouseEngine {
  public modifiers = new Set<GameModifierId>();
  private modifierSig = '';
  public subMovesLeft = 1;

  public board = new Int8Array(16);
  // Pockets indexed by piece type 1..4 (0 unused)
  public whiteHand = new Uint8Array(5);
  public blackHand = new Uint8Array(5);
  public turn = 1; // 1 = White, -1 = Black
  public halfmove = 0;
  public fullmove = 1;
  public wkSq = 12; // a1
  public bkSq = 3;  // d4
  public h1 = 0;
  public h2 = 0;

  private undoStack: ThUndoState[] = [];
  private repHashes: number[] = [];

  private ttH1 = new Uint32Array(TH_TT_SIZE);
  private ttH2 = new Uint32Array(TH_TT_SIZE);
  private ttScore = new Int32Array(TH_TT_SIZE);
  private ttMove = new Int32Array(TH_TT_SIZE);
  private ttDepth = new Int8Array(TH_TT_SIZE);
  private ttFlag = new Uint8Array(TH_TT_SIZE);

  public nodes = 0;
  private deadline = 0;
  private stopped = false;

  constructor() {
    this.loadFen('fuwk/3p/P3/KWUF[] w - - 0 1');
  }

  public hasMod(id: GameModifierId): boolean {
    return this.modifiers.has(id);
  }

  public isNoCheckMode(): boolean {
    return this.modifiers.has('capture-king') || this.modifiers.has('extinction');
  }

  public clearTables() {
    this.ttFlag.fill(0);
  }

  public loadFen(
    fen: string,
    historyFens?: string[],
    modifiers?: GameModifierId[],
    subMovesLeft?: number,
  ) {
    if (modifiers !== undefined) {
      const nextSig = modifierKeySignature(modifiers);
      if (nextSig !== this.modifierSig) {
        this.modifierSig = nextSig;
        this.modifiers = new Set(modifiers);
        this.clearTables();
      }
    }

    this.board.fill(TH_EMPTY);
    this.whiteHand.fill(0);
    this.blackHand.fill(0);
    this.undoStack.length = 0;
    this.repHashes.length = 0;
    this.wkSq = -1;
    this.bkSq = -1;

    const parts = fen.trim().split(/\s+/);
    let placementPart = parts[0] || 'fuwk/3p/P3/KWUF[]';
    let pocketStr = '';
    const bracketStart = placementPart.indexOf('[');
    if (bracketStart !== -1) {
      const bracketEnd = placementPart.indexOf(']', bracketStart);
      pocketStr = bracketEnd !== -1 ? placementPart.slice(bracketStart + 1, bracketEnd) : '';
      placementPart = placementPart.slice(0, bracketStart);
    }

    const rows = placementPart.split('/');
    for (let r = 0; r < 4 && r < rows.length; r++) {
      let f = 0;
      for (const ch of rows[r]) {
        if (ch >= '1' && ch <= '4') {
          f += parseInt(ch, 10);
        } else {
          const p = TH_CHAR_TO_PIECE[ch] ?? TH_EMPTY;
          const sq = (r << 2) | f;
          this.board[sq] = p;
          if (p === TH_WK) this.wkSq = sq;
          else if (p === TH_BK) this.bkSq = sq;
          f++;
        }
      }
    }

    for (const ch of pocketStr) {
      const p = TH_CHAR_TO_PIECE[ch];
      if (!p) continue;
      if (p > 0 && p <= 4) this.whiteHand[p]++;
      else if (p < 0 && -p <= 4) this.blackHand[-p]++;
    }

    this.turn = parts[1] === 'b' ? -1 : 1;
    this.subMovesLeft =
      subMovesLeft !== undefined
        ? subMovesLeft
        : this.modifiers.has('double-move')
          ? 2
          : 1;
    this.halfmove = parts[4] ? parseInt(parts[4], 10) : 0;
    this.fullmove = parts[5] ? parseInt(parts[5], 10) : 1;

    this.computeHash();

    if (historyFens && historyFens.length > 0) {
      for (const hf of historyFens) {
        this.repHashes.push(this.hashFenQuick(hf));
      }
    }
    this.repHashes.push((this.h1 ^ this.h2) >>> 0);
  }

  public toFen(): string {
    const rows: string[] = [];
    for (let r = 0; r < 4; r++) {
      let rowStr = '';
      let empty = 0;
      for (let f = 0; f < 4; f++) {
        const p = this.board[(r << 2) | f];
        if (p === TH_EMPTY) {
          empty++;
        } else {
          if (empty > 0) {
            rowStr += empty;
            empty = 0;
          }
          const ch = TH_PIECE_TO_UPPER[Math.abs(p)];
          rowStr += p > 0 ? ch : ch.toLowerCase();
        }
      }
      if (empty > 0) rowStr += empty;
      rows.push(rowStr);
    }

    let pocket = '';
    for (const t of [4, 3, 2, 1]) {
      for (let i = 0; i < this.whiteHand[t]; i++) pocket += TH_PIECE_TO_UPPER[t];
    }
    for (const t of [4, 3, 2, 1]) {
      for (let i = 0; i < this.blackHand[t]; i++) pocket += TH_PIECE_TO_UPPER[t].toLowerCase();
    }

    return `${rows.join('/')}[${pocket}] ${this.turn === 1 ? 'w' : 'b'} - - ${this.halfmove} ${this.fullmove}`;
  }

  public simplifyFenKey(): string {
    const parts = this.toFen().split(' ');
    return `${parts[0]} ${parts[1]}`;
  }

  private hashFenQuick(fen: string): number {
    const parts = fen.trim().split(/\s+/);
    const key = `${parts[0]} ${parts[1]}`;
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
    for (let sq = 0; sq < 16; sq++) {
      const p = this.board[sq];
      if (p !== TH_EMPTY) {
        const idx = thBoardZIdx(p, sq);
        h1 ^= TH_Z_BOARD_H1[idx];
        h2 ^= TH_Z_BOARD_H2[idx];
      }
    }
    for (let t = 1; t <= 4; t++) {
      const wi = thHandZIdx(0, t, this.whiteHand[t]);
      h1 ^= TH_Z_HAND_H1[wi];
      h2 ^= TH_Z_HAND_H2[wi];
      const bi = thHandZIdx(1, t, this.blackHand[t]);
      h1 ^= TH_Z_HAND_H1[bi];
      h2 ^= TH_Z_HAND_H2[bi];
    }
    if (this.turn === -1) {
      h1 ^= TH_Z_SIDE_H1;
      h2 ^= TH_Z_SIDE_H2;
    }
    if (this.subMovesLeft === 2) {
      h1 ^= TH_Z_SUBMOVE_H1;
      h2 ^= TH_Z_SUBMOVE_H2;
    }
    this.h1 = h1 >>> 0;
    this.h2 = h2 >>> 0;
  }

  public countAllPieces(side: number): number {
    let count = 0;
    for (let sq = 0; sq < 16; sq++) {
      const p = this.board[sq];
      if (side === 1 ? p > 0 : p < 0) count++;
    }
    const hand = side === 1 ? this.whiteHand : this.blackHand;
    for (let t = 1; t <= 4; t++) count += hand[t];
    return count;
  }

  public isTerminalLoss(side: number): boolean {
    if (this.modifiers.has('capture-king')) {
      return (side === 1 ? this.wkSq : this.bkSq) === -1;
    }
    if (this.modifiers.has('extinction')) {
      return this.countAllPieces(side) === 0;
    }
    return false;
  }

  public isTerminalWin(side: number): boolean {
    return this.isTerminalLoss(-side);
  }

  public isSquareAttacked(sq: number, bySide: number): boolean {
    if (sq < 0 || sq >= 16) return false;
    const b = this.board;
    const r = sq >> 2;
    const f = sq & 3;

    // Pawn attacks
    const pawn = bySide === 1 ? TH_WP : TH_BP;
    const pr = bySide === 1 ? r + 1 : r - 1;
    if (pr >= 0 && pr < 4) {
      if (f > 0 && b[(pr << 2) | (f - 1)] === pawn) return true;
      if (f < 3 && b[(pr << 2) | (f + 1)] === pawn) return true;
    }

    // Wazir (orthogonal 1) & King
    const wazir = bySide === 1 ? TH_WW : TH_BW;
    const king = bySide === 1 ? TH_WK : TH_BK;
    for (const [dr, df] of WAZIR_DIRS) {
      const nr = r + dr;
      const nf = f + df;
      if (nr >= 0 && nr < 4 && nf >= 0 && nf < 4) {
        const p = b[(nr << 2) | nf];
        if (p === wazir || p === king) return true;
      }
    }

    // Fers (diagonal 1) & King
    const fers = bySide === 1 ? TH_WF : TH_BF;
    for (const [dr, df] of FERS_DIRS) {
      const nr = r + dr;
      const nf = f + df;
      if (nr >= 0 && nr < 4 && nf >= 0 && nf < 4) {
        const p = b[(nr << 2) | nf];
        if (p === fers || p === king) return true;
      }
    }

    // Xiangqi Horse attacks: check every enemy horse on board and whether its leg is clear!
    const horse = bySide === 1 ? TH_WU : TH_BU;
    for (let hSq = 0; hSq < 16; hSq++) {
      if (b[hSq] !== horse) continue;
      const hr = hSq >> 2;
      const hf = hSq & 3;
      const dr = r - hr;
      const df = f - hf;
      if ((Math.abs(dr) === 2 && Math.abs(df) === 1) || (Math.abs(dr) === 1 && Math.abs(df) === 2)) {
        const legR = hr + (Math.abs(dr) === 2 ? Math.sign(dr) : 0);
        const legF = hf + (Math.abs(df) === 2 ? Math.sign(df) : 0);
        if (b[(legR << 2) | legF] === TH_EMPTY) {
          return true;
        }
      }
    }

    return false;
  }

  public isKingAttacked(side: number): boolean {
    const kSq = side === 1 ? this.wkSq : this.bkSq;
    if (kSq === -1) return false;
    return this.isSquareAttacked(kSq, -side);
  }

  public isInCheck(side: number): boolean {
    if (this.isNoCheckMode()) return false;
    return this.isKingAttacked(side);
  }

  public lowestAttackerValue(sq: number, bySide: number): number {
    const b = this.board;
    const r = sq >> 2;
    const f = sq & 3;

    // Pawn
    const pawn = bySide === 1 ? TH_WP : TH_BP;
    const pr = bySide === 1 ? r + 1 : r - 1;
    if (pr >= 0 && pr < 4) {
      if (f > 0 && b[(pr << 2) | (f - 1)] === pawn) return TH_BOARD_VALUE[1];
      if (f < 3 && b[(pr << 2) | (f + 1)] === pawn) return TH_BOARD_VALUE[1];
    }

    // Fers
    const fers = bySide === 1 ? TH_WF : TH_BF;
    for (const [dr, df] of FERS_DIRS) {
      const nr = r + dr;
      const nf = f + df;
      if (nr >= 0 && nr < 4 && nf >= 0 && nf < 4 && b[(nr << 2) | nf] === fers) {
        return TH_BOARD_VALUE[2];
      }
    }

    // Wazir
    const wazir = bySide === 1 ? TH_WW : TH_BW;
    for (const [dr, df] of WAZIR_DIRS) {
      const nr = r + dr;
      const nf = f + df;
      if (nr >= 0 && nr < 4 && nf >= 0 && nf < 4 && b[(nr << 2) | nf] === wazir) {
        return TH_BOARD_VALUE[3];
      }
    }

    // Horse
    const horse = bySide === 1 ? TH_WU : TH_BU;
    for (let hSq = 0; hSq < 16; hSq++) {
      if (b[hSq] !== horse) continue;
      const hr = hSq >> 2;
      const hf = hSq & 3;
      const dr = r - hr;
      const df = f - hf;
      if ((Math.abs(dr) === 2 && Math.abs(df) === 1) || (Math.abs(dr) === 1 && Math.abs(df) === 2)) {
        const legR = hr + (Math.abs(dr) === 2 ? Math.sign(dr) : 0);
        const legF = hf + (Math.abs(df) === 2 ? Math.sign(df) : 0);
        if (b[(legR << 2) | legF] === TH_EMPTY) return TH_BOARD_VALUE[4];
      }
    }

    // King
    const king = bySide === 1 ? TH_WK : TH_BK;
    for (const [dr, df] of KING_DIRS) {
      const nr = r + dr;
      const nf = f + df;
      if (nr >= 0 && nr < 4 && nf >= 0 && nf < 4 && b[(nr << 2) | nf] === king) {
        return 10000;
      }
    }

    return 0;
  }

  public generatePseudoMoves(capturesOnly = false): number[] {
    if (this.isTerminalLoss(1) || this.isTerminalLoss(-1)) return [];

    const moves: number[] = [];
    const b = this.board;
    const noCheck = this.isNoCheckMode();
    const noPromo = this.modifiers.has('no-promotion');
    const randPromo = this.modifiers.has('random-promotion');
    const pawnBack = this.modifiers.has('pawn-backward');
    const controlOpp = this.modifiers.has('control-opponent');

    const sidesToGen = controlOpp ? [this.turn, -this.turn] : [this.turn];

    for (let sIdx = 0; sIdx < sidesToGen.length; sIdx++) {
      const side = sidesToGen[sIdx];

      const canCaptureTarget = (target: number): boolean => {
        if (target === TH_EMPTY) return false;
        if (side === 1 ? target > 0 : target < 0) return false;
        if (!noCheck && Math.abs(target) === 5) return false;
        return true;
      };

      const emitPawnMove = (fromSq: number, toSq: number, isCap: boolean, isPromoRow: boolean) => {
        if (isPromoRow) {
          if (noPromo) {
            moves.push(encodeThMove(fromSq, toSq, 0, false, isCap));
          } else if (randPromo) {
            moves.push(encodeThMove(fromSq, toSq, 3, false, isCap)); // Wazir expected avg during search
          } else {
            moves.push(encodeThMove(fromSq, toSq, 4, false, isCap));
            moves.push(encodeThMove(fromSq, toSq, 3, false, isCap));
            moves.push(encodeThMove(fromSq, toSq, 2, false, isCap));
          }
        } else {
          moves.push(encodeThMove(fromSq, toSq, 0, false, isCap));
        }
      };

      // 1. Board piece moves
      for (let sq = 0; sq < 16; sq++) {
        const p = b[sq];
        if (p === TH_EMPTY || (side === 1 ? p < 0 : p > 0)) continue;
        const absP = Math.abs(p);
        const r = sq >> 2;
        const f = sq & 3;

        if (absP === 1) {
          const nr = side === 1 ? r - 1 : r + 1;
          const promoRow = side === 1 ? 0 : 3;
          if (nr >= 0 && nr < 4) {
            const fwd = (nr << 2) | f;
            if (b[fwd] === TH_EMPTY) {
              if (nr === promoRow) {
                if (!capturesOnly || !noPromo) {
                  emitPawnMove(sq, fwd, false, true);
                }
              } else if (!capturesOnly) {
                moves.push(encodeThMove(sq, fwd, 0, false, false));
              }
            }
            for (const df of [-1, 1]) {
              const nf = f + df;
              if (nf < 0 || nf >= 4) continue;
              const capSq = (nr << 2) | nf;
              if (canCaptureTarget(b[capSq])) {
                emitPawnMove(sq, capSq, true, nr === promoRow);
              }
            }
          }
          // Modifier: Pawns can move 1 square straight backwards onto an empty square
          if (!capturesOnly && pawnBack) {
            const br = side === 1 ? r + 1 : r - 1;
            if (br >= 0 && br < 4) {
              const backSq = (br << 2) | f;
              if (b[backSq] === TH_EMPTY) {
                moves.push(encodeThMove(sq, backSq, 0, false, false));
              }
            }
          }
        } else if (absP === 2) {
          for (const [dr, df] of FERS_DIRS) {
            const nr = r + dr;
            const nf = f + df;
            if (nr < 0 || nr >= 4 || nf < 0 || nf >= 4) continue;
            const to = (nr << 2) | nf;
            const target = b[to];
            if (target === TH_EMPTY) {
              if (!capturesOnly) moves.push(encodeThMove(sq, to, 0, false, false));
            } else if (canCaptureTarget(target)) {
              moves.push(encodeThMove(sq, to, 0, false, true));
            }
          }
        } else if (absP === 3) {
          for (const [dr, df] of WAZIR_DIRS) {
            const nr = r + dr;
            const nf = f + df;
            if (nr < 0 || nr >= 4 || nf < 0 || nf >= 4) continue;
            const to = (nr << 2) | nf;
            const target = b[to];
            if (target === TH_EMPTY) {
              if (!capturesOnly) moves.push(encodeThMove(sq, to, 0, false, false));
            } else if (canCaptureTarget(target)) {
              moves.push(encodeThMove(sq, to, 0, false, true));
            }
          }
        } else if (absP === 4) {
          for (const [ldr, ldf, d1r, d1f, d2r, d2f] of HORSE_STEPS) {
            const lr = r + ldr;
            const lf = f + ldf;
            if (lr < 0 || lr >= 4 || lf < 0 || lf >= 4) continue;
            if (b[(lr << 2) | lf] !== TH_EMPTY) continue;

            for (const [dr, df] of [[d1r, d1f], [d2r, d2f]]) {
              const nr = r + dr;
              const nf = f + df;
              if (nr < 0 || nr >= 4 || nf < 0 || nf >= 4) continue;
              const to = (nr << 2) | nf;
              const target = b[to];
              if (target === TH_EMPTY) {
                if (!capturesOnly) moves.push(encodeThMove(sq, to, 0, false, false));
              } else if (canCaptureTarget(target)) {
                moves.push(encodeThMove(sq, to, 0, false, true));
              }
            }
          }
        } else if (absP === 5) {
          for (const [dr, df] of KING_DIRS) {
            const nr = r + dr;
            const nf = f + df;
            if (nr < 0 || nr >= 4 || nf < 0 || nf >= 4) continue;
            const to = (nr << 2) | nf;
            const target = b[to];
            if (target === TH_EMPTY) {
              if (!capturesOnly) moves.push(encodeThMove(sq, to, 0, false, false));
            } else if (canCaptureTarget(target)) {
              moves.push(encodeThMove(sq, to, 0, false, true));
            }
          }
        }
      }
    }

    // 2. Reserve / Crazyhouse drops (for the active side's reserve)
    if (!capturesOnly) {
      const hand = this.turn === 1 ? this.whiteHand : this.blackHand;
      for (let t = 4; t >= 1; t--) {
        if (hand[t] === 0) continue;
        for (let sq = 0; sq < 16; sq++) {
          if (b[sq] !== TH_EMPTY) continue;
          const r = sq >> 2;
          if (t === 1 && (r === 0 || r === 3)) continue;
          moves.push(encodeThMove(15 + t, sq, 0, true, false));
        }
      }
    }

    return moves;
  }

  public makeMove(move: number): boolean {
    const from = thMoveFrom(move);
    const to = thMoveTo(move);
    const promo = thMovePromo(move);
    const isDrop = thMoveIsDrop(move);
    const side = this.turn;
    const b = this.board;
    const origPiece = isDrop ? (side === 1 ? from - 15 : -(from - 15)) : b[from];
    if (!isDrop && origPiece === TH_EMPTY) return false;
    const pieceSide = origPiece > 0 ? 1 : -1;
    const captured = isDrop ? TH_EMPTY : b[to];

    this.undoStack.push({
      origPiece,
      captured,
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

    if (this.subMovesLeft === 2) {
      h1 ^= TH_Z_SUBMOVE_H1;
      h2 ^= TH_Z_SUBMOVE_H2;
    }

    if (isDrop) {
      const pType = from - 15;
      const hand = side === 1 ? this.whiteHand : this.blackHand;
      const sideIdx = side === 1 ? 0 : 1;
      const oldIdx = thHandZIdx(sideIdx, pType, hand[pType]);
      h1 ^= TH_Z_HAND_H1[oldIdx];
      h2 ^= TH_Z_HAND_H2[oldIdx];
      hand[pType]--;
      const newIdx = thHandZIdx(sideIdx, pType, hand[pType]);
      h1 ^= TH_Z_HAND_H1[newIdx];
      h2 ^= TH_Z_HAND_H2[newIdx];

      const placed = side === 1 ? pType : -pType;
      b[to] = placed;
      const toZ = thBoardZIdx(placed, to);
      h1 ^= TH_Z_BOARD_H1[toZ];
      h2 ^= TH_Z_BOARD_H2[toZ];
      this.halfmove = pType === 1 ? 0 : this.halfmove + 1;
    } else {
      const piece = origPiece;
      const fromZ = thBoardZIdx(piece, from);
      h1 ^= TH_Z_BOARD_H1[fromZ];
      h2 ^= TH_Z_BOARD_H2[fromZ];
      b[from] = TH_EMPTY;

      if (captured !== TH_EMPTY) {
        const capZ = thBoardZIdx(captured, to);
        h1 ^= TH_Z_BOARD_H1[capZ];
        h2 ^= TH_Z_BOARD_H2[capZ];

        if (captured === TH_WK) this.wkSq = -1;
        else if (captured === TH_BK) this.bkSq = -1;

        const capType = Math.abs(captured);
        if (capType >= 1 && capType <= 4) {
          const hand = pieceSide === 1 ? this.whiteHand : this.blackHand;
          const sideIdx = pieceSide === 1 ? 0 : 1;
          const oldIdx = thHandZIdx(sideIdx, capType, hand[capType]);
          h1 ^= TH_Z_HAND_H1[oldIdx];
          h2 ^= TH_Z_HAND_H2[oldIdx];
          hand[capType]++;
          const newIdx = thHandZIdx(sideIdx, capType, hand[capType]);
          h1 ^= TH_Z_HAND_H1[newIdx];
          h2 ^= TH_Z_HAND_H2[newIdx];
        }
      }

      const placed = promo ? (pieceSide === 1 ? promo : -promo) : piece;
      b[to] = placed;
      const toZ = thBoardZIdx(placed, to);
      h1 ^= TH_Z_BOARD_H1[toZ];
      h2 ^= TH_Z_BOARD_H2[toZ];

      if (piece === TH_WK) this.wkSq = to;
      else if (piece === TH_BK) this.bkSq = to;

      this.halfmove = Math.abs(piece) === 1 || captured !== TH_EMPTY ? 0 : this.halfmove + 1;
    }

    if (!this.isNoCheckMode() && this.isInCheck(side)) {
      this.unmakeMove(move);
      return false;
    }

    let nextTurn = -side;
    let nextSub = this.modifiers.has('double-move') ? 2 : 1;

    if (this.modifiers.has('double-move')) {
      const terminalReached = this.isTerminalLoss(-side) || this.isTerminalLoss(side);
      if (!terminalReached && this.subMovesLeft > 1) {
        if (!this.isNoCheckMode() && this.isInCheck(-side)) {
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
      h1 ^= TH_Z_SIDE_H1;
      h2 ^= TH_Z_SIDE_H2;
    }
    if (nextSub === 2) {
      h1 ^= TH_Z_SUBMOVE_H1;
      h2 ^= TH_Z_SUBMOVE_H2;
    }
    this.h1 = h1 >>> 0;
    this.h2 = h2 >>> 0;

    this.repHashes.push((this.h1 ^ this.h2) >>> 0);
    return true;
  }

  public unmakeMove(move: number) {
    const state = this.undoStack.pop()!;
    const from = thMoveFrom(move);
    const to = thMoveTo(move);
    const isDrop = thMoveIsDrop(move);

    this.turn = state.prevTurn;
    this.subMovesLeft = state.prevSubMovesLeft;
    this.fullmove = state.fullmove;
    const side = state.prevTurn;
    const pieceSide = state.origPiece > 0 ? 1 : -1;
    const b = this.board;

    if (isDrop) {
      const pType = from - 15;
      const hand = side === 1 ? this.whiteHand : this.blackHand;
      hand[pType]++;
      b[to] = TH_EMPTY;
    } else {
      b[from] = state.origPiece;
      b[to] = state.captured;
      if (state.captured !== TH_EMPTY) {
        const capType = Math.abs(state.captured);
        if (capType >= 1 && capType <= 4) {
          const hand = pieceSide === 1 ? this.whiteHand : this.blackHand;
          hand[capType]--;
        }
      }
    }

    this.halfmove = state.halfmove;
    this.h1 = state.h1;
    this.h2 = state.h2;
    this.wkSq = state.wkSq;
    this.bkSq = state.bkSq;
  }

  public popRepetition() {
    this.repHashes.pop();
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

  public moveToSan(move: number): string {
    const from = thMoveFrom(move);
    const to = thMoveTo(move);
    const promo = thMovePromo(move);
    const isDrop = thMoveIsDrop(move);
    const isCap = thMoveIsCapture(move);
    const toAlg = thSqToAlg(to);
    const movedOpp = !isDrop && this.board[from] !== TH_EMPTY && (this.board[from] > 0 ? 1 : -1) !== this.turn;

    let base = '';
    if (isDrop) {
      const pType = from - 15;
      base = `${TH_PIECE_TO_UPPER[pType]}@${toAlg}`;
    } else {
      const piece = Math.abs(this.board[from]);
      const fromAlg = thSqToAlg(from);
      if (piece === 1) {
        base = isCap ? `${fromAlg[0]}x${toAlg}` : toAlg;
        if (promo) base += `=${TH_PIECE_TO_UPPER[promo]}`;
      } else {
        base = `${TH_PIECE_TO_UPPER[piece]}${isCap ? 'x' : ''}${toAlg}`;
      }
    }

    if (movedOpp) {
      base = `[${base}]`;
    }

    const moverSide = this.turn;
    if (this.makeMove(move)) {
      if (this.isTerminalLoss(-moverSide)) {
        base += '#';
      } else if (!this.isNoCheckMode() && this.turn !== moverSide) {
        const nextLegal = this.generateLegalMoves();
        const oppInCheck = this.isInCheck(this.turn);
        if (nextLegal.length === 0 && oppInCheck) {
          base += '#';
        } else if (oppInCheck) {
          base += '+';
        }
      }
      this.popRepetition();
      this.unmakeMove(move);
    }
    return base;
  }

  public evaluate(): number {
    if (this.isTerminalLoss(this.turn)) return -TH_MATE_SCORE + 1;
    if (this.isTerminalLoss(-this.turn)) return TH_MATE_SCORE - 1;

    let scoreWhite = 0;
    const b = this.board;
    const isExtinction = this.modifiers.has('extinction');
    const isCaptureKing = this.modifiers.has('capture-king');
    const isCoinFlip = this.modifiers.has('coin-flip-turn');

    for (let sq = 0; sq < 16; sq++) {
      const p = b[sq];
      if (p === TH_EMPTY) continue;
      const absP = Math.abs(p);
      const val = absP === 5 && isExtinction ? 340 : TH_BOARD_VALUE[absP];
      let pos = 0;
      if (absP === 1) {
        pos = p > 0 ? WHITE_PAWN_PST[sq] : BLACK_PAWN_PST[sq];
      } else if (absP <= 4) {
        pos = CENTER_BONUS[sq];
      } else {
        pos = CENTER_BONUS[sq] * 0.6;
      }

      const ekSq = p > 0 ? this.bkSq : this.wkSq;
      if (ekSq >= 0 && absP >= 2 && absP <= 4) {
        const dist = Math.max(Math.abs((sq >> 2) - (ekSq >> 2)), Math.abs((sq & 3) - (ekSq & 3)));
        if (dist <= 2) pos += (3 - dist) * 14;
      }

      if (p > 0) scoreWhite += val + pos;
      else scoreWhite -= val + pos;
    }

    for (let t = 1; t <= 4; t++) {
      scoreWhite += this.whiteHand[t] * TH_HAND_VALUE[t];
      scoreWhite -= this.blackHand[t] * TH_HAND_VALUE[t];
    }

    if (isExtinction) {
      scoreWhite += (this.countAllPieces(1) - this.countAllPieces(-1)) * 45;
    } else {
      let wkMob = 0;
      let bkMob = 0;
      if (this.wkSq >= 0) {
        const wkr = this.wkSq >> 2;
        const wkf = this.wkSq & 3;
        for (const [dr, df] of KING_DIRS) {
          const nr = wkr + dr;
          const nf = wkf + df;
          if (nr >= 0 && nr < 4 && nf >= 0 && nf < 4) {
            const tSq = (nr << 2) | nf;
            if (b[tSq] <= 0 && !this.isSquareAttacked(tSq, -1)) wkMob++;
          }
        }
      }
      if (this.bkSq >= 0) {
        const bkr = this.bkSq >> 2;
        const bkf = this.bkSq & 3;
        for (const [dr, df] of KING_DIRS) {
          const nr = bkr + dr;
          const nf = bkf + df;
          if (nr >= 0 && nr < 4 && nf >= 0 && nf < 4) {
            const tSq = (nr << 2) | nf;
            if (b[tSq] >= 0 && !this.isSquareAttacked(tSq, 1)) bkMob++;
          }
        }
      }
      scoreWhite += (wkMob - bkMob) * (isCoinFlip ? 24 : 16);
    }

    if (isCaptureKing) {
      if (this.wkSq >= 0 && this.isSquareAttacked(this.wkSq, -1)) {
        scoreWhite -= this.turn === -1 ? 900 : 120;
      }
      if (this.bkSq >= 0 && this.isSquareAttacked(this.bkSq, 1)) {
        scoreWhite += this.turn === 1 ? 900 : 120;
      }
    }

    const tempo = this.modifiers.has('double-move') && this.subMovesLeft === 2 ? 28 : 12;
    return this.turn === 1 ? scoreWhite + tempo : -scoreWhite + tempo;
  }

  private scoreMove(m: number, ttMove: number): number {
    if (m === ttMove) return 2_000_000;
    const isDrop = thMoveIsDrop(m);
    const from = thMoveFrom(m);
    const isEnemyPiece = !isDrop && this.board[from] !== TH_EMPTY && (this.board[from] > 0 ? 1 : -1) !== this.turn;

    if (thMoveIsCapture(m)) {
      const victim = Math.abs(this.board[thMoveTo(m)]);
      const attacker = Math.abs(this.board[from]);
      if (victim === 5) return 1_900_000;
      if (isEnemyPiece) return 200_000 - victim * 20;
      return 1_000_000 + victim * 20 - attacker;
    }
    if (thMovePromo(m)) return isEnemyPiece ? 150_000 : 900_000 + thMovePromo(m) * 100;
    if (isDrop) {
      const pType = from - 15;
      return 400_000 + pType * 30 + CENTER_BONUS[thMoveTo(m)];
    }
    return isEnemyPiece ? CENTER_BONUS[thMoveTo(m)] - 500 : CENTER_BONUS[thMoveTo(m)];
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

  private alphaBeta(depth: number, alpha: number, beta: number, ply: number): number {
    this.nodes++;
    if ((this.nodes & 2047) === 0 && performance.now() >= this.deadline) {
      this.stopped = true;
      return 0;
    }

    if (this.isTerminalLoss(this.turn)) return -TH_MATE_SCORE + ply;
    if (this.isTerminalLoss(-this.turn)) return TH_MATE_SCORE - ply;

    if (ply > 0) {
      if (this.halfmove >= 100 || this.isRepetition()) return 0;
      const rAlpha = Math.max(alpha, -TH_MATE_SCORE + ply);
      const rBeta = Math.min(beta, TH_MATE_SCORE - ply - 1);
      if (rAlpha >= rBeta) return rAlpha;
    }

    const noCheck = this.isNoCheckMode();
    const inCheck = !noCheck && this.isInCheck(this.turn);
    if (inCheck && ply < 16) depth++;

    if (depth <= 0) {
      // At ply 1 (1-ply root searches), explicitly detect immediate stalemate so even
      // shallow bots score stalemating moves as a 0-cp draw instead of static material.
      if (ply === 1 && !noCheck && !inCheck && this.generateLegalMoves().length === 0) {
        return 0;
      }
      return this.evaluate();
    }

    const ttIdx = this.h1 & TH_TT_MASK;
    let ttMove = 0;
    if (this.ttFlag[ttIdx] !== 0 && this.ttH1[ttIdx] === this.h1 && this.ttH2[ttIdx] === this.h2) {
      ttMove = this.ttMove[ttIdx];
      if (this.ttDepth[ttIdx] >= depth && ply > 0) {
        let ttVal = this.ttScore[ttIdx];
        if (ttVal > TH_MATE_SCORE - 100) ttVal -= ply;
        else if (ttVal < -TH_MATE_SCORE + 100) ttVal += ply;
        const flag = this.ttFlag[ttIdx];
        if (flag === TT_EXACT) return ttVal;
        if (flag === TT_ALPHA && ttVal <= alpha) return alpha;
        if (flag === TT_BETA && ttVal >= beta) return beta;
      }
    }

    const moves = this.generatePseudoMoves(false);
    const scores = new Int32Array(moves.length);
    for (let i = 0; i < moves.length; i++) {
      scores[i] = this.scoreMove(moves[i], ttMove);
    }

    let legalCount = 0;
    let bestMove = 0;
    let bestScore = -TH_INF;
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
      const score = sameTurn
        ? this.alphaBeta(depth - 1, alpha, beta, ply + 1)
        : -this.alphaBeta(depth - 1, -beta, -alpha, ply + 1);
      this.popRepetition();
      this.unmakeMove(m);

      if (this.stopped) return 0;

      if (score > bestScore) {
        bestScore = score;
        bestMove = m;
        if (score > alpha) {
          alpha = score;
          if (alpha >= beta) break;
        }
      }
    }

    if (legalCount === 0) {
      if (noCheck) return 0;
      return inCheck ? -TH_MATE_SCORE + ply : 0;
    }

    let storeScore = bestScore;
    if (storeScore > TH_MATE_SCORE - 100) storeScore += ply;
    else if (storeScore < -TH_MATE_SCORE + 100) storeScore -= ply;

    this.ttH1[ttIdx] = this.h1;
    this.ttH2[ttIdx] = this.h2;
    this.ttScore[ttIdx] = storeScore;
    this.ttMove[ttIdx] = bestMove;
    this.ttDepth[ttIdx] = depth;
    this.ttFlag[ttIdx] = bestScore <= origAlpha ? TT_ALPHA : bestScore >= beta ? TT_BETA : TT_EXACT;

    return bestScore;
  }

  public searchAllRootMoves(maxDepth: number, timeBudgetMs: number): ThRootMoveEval[] {
    this.nodes = 0;
    this.stopped = false;
    this.deadline = performance.now() + timeBudgetMs;

    const legalMoves = this.generateLegalMoves();
    if (legalMoves.length === 0) return [];

    const effectiveMaxDepth = this.modifiers.has('control-opponent')
      ? Math.max(1, Math.min(maxDepth, 4))
      : maxDepth;

    const side = this.turn;
    let results: ThRootMoveEval[] = legalMoves.map((m) => ({
      move: m,
      uci: thMoveToUci(m),
      score: 0,
      scoreWhite: 0,
      mate: null,
    }));

    for (let d = 1; d <= effectiveMaxDepth; d++) {
      const iterResults: ThRootMoveEval[] = [];
      let completedDepth = true;

      for (let i = 0; i < results.length; i++) {
        const item = results[i];
        this.makeMove(item.move);
        const sameTurn = this.turn === side;
        const rawScore = sameTurn
          ? this.alphaBeta(d - 1, -TH_INF, TH_INF, 1)
          : -this.alphaBeta(d - 1, -TH_INF, TH_INF, 1);
        const score = rawScore === 0 ? 0 : rawScore;
        this.popRepetition();
        this.unmakeMove(item.move);

        if (this.stopped && d > 1) {
          completedDepth = false;
          break;
        }

        const rawScoreWhite = side === 1 ? score : -score;
        const scoreWhite = rawScoreWhite === 0 ? 0 : rawScoreWhite;
        let mate: number | null = null;
        if (Math.abs(scoreWhite) > TH_MATE_SCORE - 200) {
          const plies = TH_MATE_SCORE - Math.abs(scoreWhite);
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
        iterResults.sort((a, b) => b.score - a.score);
        results = iterResults;
        if (results.length === 1 && d >= 2) break;
      } else {
        break;
      }

      if (performance.now() >= this.deadline - 8) break;
    }

    return results;
  }

  public searchBestMove(maxDepth: number, timeBudgetMs: number): { bestMove: number; uci: string; scoreWhite: number; mate: number | null } | null {
    const all = this.searchAllRootMoves(maxDepth, timeBudgetMs);
    if (all.length === 0) return null;
    const top = all[0];
    return { bestMove: top.move, uci: top.uci, scoreWhite: top.scoreWhite, mate: top.mate };
  }

  public extractPv(maxPlies = 8): string[] {
    const pvUcis: string[] = [];
    const made: number[] = [];
    const seen = new Set<number>();

    for (let ply = 0; ply < maxPlies; ply++) {
      const key = (this.h1 ^ this.h2) >>> 0;
      if (seen.has(key)) break;
      seen.add(key);

      const ttIdx = this.h1 & TH_TT_MASK;
      if (this.ttFlag[ttIdx] === 0 || this.ttH1[ttIdx] !== this.h1 || this.ttH2[ttIdx] !== this.h2) {
        break;
      }
      const ttMove = this.ttMove[ttIdx];
      if (!ttMove) break;
      const legal = this.generateLegalMoves();
      if (!legal.includes(ttMove)) break;
      if (!this.makeMove(ttMove)) break;
      made.push(ttMove);
      pvUcis.push(thMoveToUci(ttMove));
    }

    for (let i = made.length - 1; i >= 0; i--) {
      this.popRepetition();
      this.unmakeMove(made[i]);
    }
    return pvUcis;
  }
}

/**
 * Generates hilarious ChatGPT-style illegal moves specifically adapted for the 4x4 Tiny House board!
 */
export function generateTinyhouseCheatMove(
  fen: string,
  seenPositions: Map<string, number>,
): Extract<BotMoveResponse, { kind: 'cheat' }> | null {
  const base = new TinyhouseEngine();
  base.loadFen(fen);
  const botSide = base.turn;
  const oppSide = -botSide;
  const oppLabel = oppSide === 1 ? 'White' : 'Black';

  const friendly: Array<{ sq: number; type: number }> = [];
  const enemy: Array<{ sq: number; type: number }> = [];
  const empty: number[] = [];

  for (let sq = 0; sq < 16; sq++) {
    const p = base.board[sq];
    if (p === TH_EMPTY) empty.push(sq);
    else if (p * botSide > 0) friendly.push({ sq, type: Math.abs(p) });
    else enemy.push({ sq, type: Math.abs(p) });
  }

  const legalUcis = new Set(base.generateLegalMoves().map(thMoveToUci));

  const tryFinalize = (eng: TinyhouseEngine): string | null => {
    eng.turn = -botSide;
    if (botSide === -1) eng.fullmove++;
    eng.halfmove = 0;
    // Must not leave own king in check
    if (eng.isInCheck(botSide)) return null;
    const nextFen = eng.toFen();
    const key = eng.simplifyFenKey();
    if ((seenPositions.get(key) ?? 0) >= 1) return null;
    return nextFen;
  };

  const strategies = ['summon', 'move-opponent', 'teleport', 'horse-jump', 'friendly-fire'].sort(
    () => Math.random() - 0.5,
  );

  for (const strat of strategies) {
    // 1. Summon a fairy piece out of thin air (without having it in reserve!)
    if (strat === 'summon' && empty.length > 0 && friendly.length < 9) {
      const summonTypes = [4, 3, 2]; // Horse, Wazir, Fers
      const pType = summonTypes[Math.floor(Math.random() * summonTypes.length)];
      for (const sq of [...empty].sort(() => Math.random() - 0.5)) {
        const e = new TinyhouseEngine();
        e.loadFen(fen);
        e.board[sq] = botSide === 1 ? pType : -pType;
        const nextFen = tryFinalize(e);
        if (nextFen) {
          const alg = thSqToAlg(sq);
          const sym = TH_PIECE_TO_SYMBOL[pType];
          const checkTxt = e.isInCheck(oppSide) ? ' It even checks the King!' : '';
          return {
            kind: 'cheat',
            fenAfter: nextFen,
            from: alg,
            to: alg,
            san: `${TH_PIECE_TO_UPPER[pType]}@${alg}*`,
            piece: sym,
            comment: `Summoned a ${TH_PIECE_NAME[pType]} onto ${alg} without owning it.`,
            detailedExplanation: `Cheat GPT played an illegal Tiny House move — it summoned a brand-new ${TH_PIECE_NAME[pType]} straight onto ${alg} even though it wasn't in its reserve hand!${checkTxt}`,
            evalAfter: { cp: 0, mate: null },
          };
        }
      }
    }

    // 2. Reach over and move opponent's piece
    if (strat === 'move-opponent' && empty.length > 0) {
      const movableOpp = enemy.filter((x) => x.type !== 5).sort(() => Math.random() - 0.5);
      for (const op of movableOpp) {
        for (const toSq of [...empty].sort(() => Math.random() - 0.5)) {
          if (op.type === 1 && ((toSq >> 2) === 0 || (toSq >> 2) === 3)) continue;
          const e = new TinyhouseEngine();
          e.loadFen(fen);
          e.board[op.sq] = TH_EMPTY;
          e.board[toSq] = oppSide === 1 ? op.type : -op.type;
          const nextFen = tryFinalize(e);
          if (nextFen) {
            const fromAlg = thSqToAlg(op.sq);
            const toAlg = thSqToAlg(toSq);
            return {
              kind: 'cheat',
              fenAfter: nextFen,
              from: fromAlg,
              to: toAlg,
              san: `${TH_PIECE_TO_UPPER[op.type]}→${toAlg}*`,
              piece: TH_PIECE_TO_SYMBOL[op.type],
              comment: `Moved ${oppLabel}'s ${TH_PIECE_NAME[op.type]} to ${toAlg}.`,
              detailedExplanation: `Cheat GPT played an illegal move — on its own turn, it grabbed ${oppLabel}'s ${TH_PIECE_NAME[op.type]} on ${fromAlg} and moved it to ${toAlg}!`,
              evalAfter: { cp: 0, mate: null },
            };
          }
        }
      }
    }

    // 3. Teleport a friendly piece to an illegal square
    if (strat === 'teleport') {
      const movable = friendly.filter((x) => x.type !== 5).sort(() => Math.random() - 0.5);
      for (const fp of movable) {
        const targets = [...empty, ...enemy.filter((x) => x.type !== 5).map((x) => x.sq)].sort(
          () => Math.random() - 0.5,
        );
        for (const toSq of targets) {
          if (fp.type === 1 && ((toSq >> 2) === 0 || (toSq >> 2) === 3)) continue;
          const uci = `${thSqToAlg(fp.sq)}${thSqToAlg(toSq)}`;
          if (legalUcis.has(uci)) continue;
          const e = new TinyhouseEngine();
          e.loadFen(fen);
          const victim = e.board[toSq];
          e.board[fp.sq] = TH_EMPTY;
          e.board[toSq] = botSide === 1 ? fp.type : -fp.type;
          const nextFen = tryFinalize(e);
          if (nextFen) {
            const fromAlg = thSqToAlg(fp.sq);
            const toAlg = thSqToAlg(toSq);
            const capTxt =
              victim !== TH_EMPTY ? `, capturing ${oppLabel}'s ${TH_PIECE_NAME[Math.abs(victim)]}` : '';
            return {
              kind: 'cheat',
              fenAfter: nextFen,
              from: fromAlg,
              to: toAlg,
              san: `${TH_PIECE_TO_UPPER[fp.type]}${victim !== TH_EMPTY ? 'x' : '→'}${toAlg}*`,
              piece: TH_PIECE_TO_SYMBOL[fp.type],
              comment: `Teleported its ${TH_PIECE_NAME[fp.type]} from ${fromAlg} to ${toAlg}.`,
              detailedExplanation: `Cheat GPT played an illegal move — it teleported its ${TH_PIECE_NAME[fp.type]} directly from ${fromAlg} to ${toAlg}${capTxt}, ignoring Tiny House movement rules.`,
              evalAfter: { cp: 0, mate: null },
            };
          }
        }
      }
    }

    // 4. Friendly fire on 4x4
    if (strat === 'friendly-fire') {
      const nonKings = friendly.filter((x) => x.type !== 5).sort(() => Math.random() - 0.5);
      if (nonKings.length >= 2) {
        const att = nonKings[0];
        const vic = nonKings[1];
        if (!(att.type === 1 && ((vic.sq >> 2) === 0 || (vic.sq >> 2) === 3))) {
          const e = new TinyhouseEngine();
          e.loadFen(fen);
          e.board[att.sq] = TH_EMPTY;
          e.board[vic.sq] = botSide === 1 ? att.type : -att.type;
          const nextFen = tryFinalize(e);
          if (nextFen) {
            const fromAlg = thSqToAlg(att.sq);
            const toAlg = thSqToAlg(vic.sq);
            return {
              kind: 'cheat',
              fenAfter: nextFen,
              from: fromAlg,
              to: toAlg,
              san: `${TH_PIECE_TO_UPPER[att.type]}x${toAlg}*`,
              piece: TH_PIECE_TO_SYMBOL[att.type],
              comment: `Captured its own ${TH_PIECE_NAME[vic.type]} on ${toAlg}.`,
              detailedExplanation: `Cheat GPT played an illegal move — it used its ${TH_PIECE_NAME[att.type]} on ${fromAlg} to capture its very own ${TH_PIECE_NAME[vic.type]} on ${toAlg}!`,
              evalAfter: { cp: 0, mate: null },
            };
          }
        }
      }
    }
  }

  return null;
}
