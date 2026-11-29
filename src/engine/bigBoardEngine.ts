import type { AnyPieceSymbol, BotMoveResponse, GameModifierId } from '../types/chess';

export const BIG_EMPTY = 0;
export const BIG_PAWN = 1;
export const BIG_KNIGHT = 2;
export const BIG_BISHOP = 3;
export const BIG_ROOK = 4;
export const BIG_QUEEN = 5;
export const BIG_KING = 6;

export const BIG_MATE_SCORE = 30000;
const INF = 50000;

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

const PIECE_VALUES = [0, 100, 320, 345, 510, 940, 20000];
const PROMO_CHARS = ['', '', 'n', 'b', 'r', 'q'];
const PIECE_SAN = ['', '', 'N', 'B', 'R', 'Q', 'K'];
const PIECE_SYMBOLS: AnyPieceSymbol[] = ['p', 'p', 'n', 'b', 'r', 'q', 'k'];

const KNIGHT_DIRS: ReadonlyArray<[number, number]> = [
  [-2, -1], [-2, 1], [-1, -2], [-1, 2],
  [1, -2], [1, 2], [2, -1], [2, 1],
];
const BISHOP_DIRS: ReadonlyArray<[number, number]> = [
  [-1, -1], [-1, 1], [1, -1], [1, 1],
];
const ROOK_DIRS: ReadonlyArray<[number, number]> = [
  [-1, 0], [1, 0], [0, -1], [0, 1],
];
const KING_DIRS: ReadonlyArray<[number, number]> = [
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

interface BigUndoState {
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
const Z_PIECE_HI = new Uint32Array(256 * 13);
const Z_PIECE_LO = new Uint32Array(256 * 13);
for (let i = 0; i < 256 * 13; i++) {
  Z_PIECE_HI[i] = rng();
  Z_PIECE_LO[i] = rng();
}
const Z_SIDE_HI = rng();
const Z_SIDE_LO = rng();
const Z_CASTLE_HI = new Uint32Array(16);
const Z_CASTLE_LO = new Uint32Array(16);
const Z_QCASTLE_HI = new Uint32Array(16);
const Z_QCASTLE_LO = new Uint32Array(16);
for (let i = 0; i < 16; i++) {
  Z_CASTLE_HI[i] = rng();
  Z_CASTLE_LO[i] = rng();
  Z_QCASTLE_HI[i] = rng();
  Z_QCASTLE_LO[i] = rng();
}
const Z_EP_HI = new Uint32Array(257);
const Z_EP_LO = new Uint32Array(257);
for (let i = 0; i < 257; i++) {
  Z_EP_HI[i] = rng();
  Z_EP_LO[i] = rng();
}

const TT_SIZE = 1 << 16;
const TT_MASK = TT_SIZE - 1;
const TT_EXACT = 1;
const TT_LOWER = 2;
const TT_UPPER = 3;

export class BigBoardEngine {
  public variant: BigBoardVariant = 'chess128';
  public rows = 8;
  public readonly cols = 16;
  public board = new Int8Array(256);
  public turn = 1; // 1 = White, -1 = Black
  public castling = 0; // bit 0: K, 1: Q, 2: k, 3: q
  public qCastling = 0; // Queen castling rights under queen-is-royal (bit 0: K, 1: Q, 2: k, 3: q)
  public epSquare = -1;
  public halfmove = 0;
  public fullmove = 1;
  public wkSq = -1;
  public bkSq = -1;
  public hashHi = 0;
  public hashLo = 0;

  // Modifiers
  public modCaptureKing = false;
  public modExtinction = false;
  public modQueenIsRoyal = false;
  public modDoubleMove = false;
  public modNoPromotion = false;
  public modRandomPromotion = false;
  public modPawnBackward = false;
  public modAdjacentCastle = false;
  public modMaxRange3 = false;
  public modBishopPromotion = false;
  public modControlOpponent = false;
  public subMovesLeft = 1;

  private undoStack: BigUndoState[] = [];
  private repHi: number[] = [];
  private repLo: number[] = [];

  private ttKeyHi = new Uint32Array(TT_SIZE);
  private ttKeyLo = new Uint32Array(TT_SIZE);
  private ttDepth = new Int8Array(TT_SIZE);
  private ttFlag = new Uint8Array(TT_SIZE);
  private ttScore = new Int32Array(TT_SIZE);
  private ttMove = new Int32Array(TT_SIZE);

  private nodes = 0;
  private stopTime = 0;
  private aborted = false;

  public clearTables() {
    this.ttKeyHi.fill(0);
    this.ttKeyLo.fill(0);
    this.ttDepth.fill(0);
    this.ttFlag.fill(0);
    this.ttScore.fill(0);
    this.ttMove.fill(0);
  }

  public isNoCheckMode(): boolean {
    return this.modCaptureKing || this.modExtinction;
  }

  public setModifiers(modifiers: GameModifierId[] = [], subMovesLeft?: number) {
    this.modCaptureKing = modifiers.includes('capture-king');
    this.modExtinction = modifiers.includes('extinction');
    this.modQueenIsRoyal = modifiers.includes('queen-is-royal');
    this.modDoubleMove = modifiers.includes('double-move');
    this.modNoPromotion = modifiers.includes('no-promotion');
    this.modRandomPromotion = modifiers.includes('random-promotion');
    this.modPawnBackward = modifiers.includes('pawn-backward');
    this.modAdjacentCastle = modifiers.includes('adjacent-castle');
    this.modMaxRange3 = modifiers.includes('max-range-3');
    this.modBishopPromotion = modifiers.includes('bishop-promotion');
    this.modControlOpponent = modifiers.includes('control-opponent');
    this.subMovesLeft = this.modDoubleMove ? Math.max(1, Math.min(2, subMovesLeft ?? 2)) : 1;
  }

  public loadFen(
    fen: string,
    variant: BigBoardVariant,
    historyFens?: string[],
    modifiers: GameModifierId[] = [],
    subMovesLeft?: number,
  ) {
    this.variant = variant;
    this.rows = variant === 'chess256' ? 16 : 8;
    this.setModifiers(modifiers, subMovesLeft);

    this.board.fill(BIG_EMPTY);
    this.undoStack = [];
    this.wkSq = -1;
    this.bkSq = -1;

    const parts = fen.trim().split(/\s+/);
    const rankStrs = (parts[0] ?? '').split('/');
    for (let r = 0; r < this.rows && r < rankStrs.length; r++) {
      const rowStr = rankStrs[r];
      let f = 0;
      let i = 0;
      while (i < rowStr.length && f < 16) {
        const ch = rowStr[i];
        if (ch >= '0' && ch <= '9') {
          let num = 0;
          while (i < rowStr.length && rowStr[i] >= '0' && rowStr[i] <= '9') {
            num = num * 10 + (rowStr.charCodeAt(i) - 48);
            i++;
          }
          f += num;
          continue;
        }
        const sq = (r << 4) | f;
        const p = this.charToPiece(ch);
        if (p !== BIG_EMPTY) {
          this.board[sq] = p;
          if (p === BIG_KING) this.wkSq = sq;
          else if (p === -BIG_KING) this.bkSq = sq;
        }
        f++;
        i++;
      }
    }

    this.turn = parts[1] === 'b' ? -1 : 1;

    this.castling = 0;
    this.qCastling = 0;
    const rawC = parts[2] ?? '-';
    const cParts = rawC.split('|');
    const kStr = cParts[0] ?? '-';
    if (kStr.includes('K')) this.castling |= 1;
    if (kStr.includes('Q')) this.castling |= 2;
    if (kStr.includes('k')) this.castling |= 4;
    if (kStr.includes('q')) this.castling |= 8;

    if (this.modQueenIsRoyal) {
      if (cParts.length > 1) {
        const qStr = cParts[1] ?? '-';
        if (qStr.includes('K')) this.qCastling |= 1;
        if (qStr.includes('Q')) this.qCastling |= 2;
        if (qStr.includes('k')) this.qCastling |= 4;
        if (qStr.includes('q')) this.qCastling |= 8;
      } else {
        const wRow = this.rows - 1;
        if (this.board[(wRow << 4) | 7] === BIG_QUEEN) {
          if (kStr.includes('K') && this.board[(wRow << 4) | 15] === BIG_ROOK) this.qCastling |= 1;
          if (kStr.includes('Q') && this.board[(wRow << 4) | 0] === BIG_ROOK) this.qCastling |= 2;
        }
        if (this.board[7] === -BIG_QUEEN) {
          if (kStr.includes('k') && this.board[15] === -BIG_ROOK) this.qCastling |= 4;
          if (kStr.includes('q') && this.board[0] === -BIG_ROOK) this.qCastling |= 8;
        }
      }
    }

    const epStr = parts[3] ?? '-';
    this.epSquare = epStr !== '-' ? bigAlgToSq(epStr, this.rows) : -1;
    this.halfmove = parseInt(parts[4] ?? '0', 10) || 0;
    this.fullmove = parseInt(parts[5] ?? '1', 10) || 1;

    this.recomputeHash();

    this.repHi = [];
    this.repLo = [];
    if (historyFens && historyFens.length > 0) {
      const tmp = new BigBoardEngine();
      for (const hf of historyFens) {
        tmp.loadFen(hf, variant, undefined, modifiers);
        this.repHi.push(tmp.hashHi);
        this.repLo.push(tmp.hashLo);
      }
    } else {
      this.repHi.push(this.hashHi);
      this.repLo.push(this.hashLo);
    }
  }

  private charToPiece(ch: string): number {
    switch (ch) {
      case 'P': return BIG_PAWN;
      case 'N': return BIG_KNIGHT;
      case 'B': return BIG_BISHOP;
      case 'R': return BIG_ROOK;
      case 'Q': return BIG_QUEEN;
      case 'K': return BIG_KING;
      case 'p': return -BIG_PAWN;
      case 'n': return -BIG_KNIGHT;
      case 'b': return -BIG_BISHOP;
      case 'r': return -BIG_ROOK;
      case 'q': return -BIG_QUEEN;
      case 'k': return -BIG_KING;
      default: return BIG_EMPTY;
    }
  }

  private pieceToChar(p: number): string {
    const abs = Math.abs(p);
    const chars = ['', 'p', 'n', 'b', 'r', 'q', 'k'];
    const ch = chars[abs] ?? '';
    return p > 0 ? ch.toUpperCase() : ch;
  }

  public toFen(): string {
    const rankStrs: string[] = [];
    for (let r = 0; r < this.rows; r++) {
      let row = '';
      let empty = 0;
      for (let f = 0; f < 16; f++) {
        const p = this.board[(r << 4) | f];
        if (p === BIG_EMPTY) {
          empty++;
        } else {
          if (empty > 0) {
            row += empty.toString();
            empty = 0;
          }
          row += this.pieceToChar(p);
        }
      }
      if (empty > 0) row += empty.toString();
      rankStrs.push(row);
    }

    let cStr = '';
    if (this.castling & 1) cStr += 'K';
    if (this.castling & 2) cStr += 'Q';
    if (this.castling & 4) cStr += 'k';
    if (this.castling & 8) cStr += 'q';
    if (!cStr) cStr = '-';

    if (this.modQueenIsRoyal) {
      let qStr = '';
      if (this.qCastling & 1) qStr += 'K';
      if (this.qCastling & 2) qStr += 'Q';
      if (this.qCastling & 4) qStr += 'k';
      if (this.qCastling & 8) qStr += 'q';
      if (!qStr) qStr = '-';
      cStr = `${cStr}|${qStr}`;
    }

    const epStr = this.epSquare >= 0 ? bigSqToAlg(this.epSquare, this.rows) : '-';
    return `${rankStrs.join('/')} ${this.turn === 1 ? 'w' : 'b'} ${cStr} ${epStr} ${this.halfmove} ${this.fullmove}`;
  }

  private recomputeHash() {
    let hi = 0;
    let lo = 0;
    const total = this.rows << 4;
    for (let sq = 0; sq < total; sq++) {
      const p = this.board[sq];
      if (p !== BIG_EMPTY) {
        const idx = sq * 13 + (p + 6);
        hi = (hi ^ Z_PIECE_HI[idx]) >>> 0;
        lo = (lo ^ Z_PIECE_LO[idx]) >>> 0;
      }
    }
    if (this.turn === -1) {
      hi = (hi ^ Z_SIDE_HI) >>> 0;
      lo = (lo ^ Z_SIDE_LO) >>> 0;
    }
    hi = (hi ^ Z_CASTLE_HI[this.castling & 15]) >>> 0;
    lo = (lo ^ Z_CASTLE_LO[this.castling & 15]) >>> 0;
    if (this.modQueenIsRoyal) {
      hi = (hi ^ Z_QCASTLE_HI[this.qCastling & 15]) >>> 0;
      lo = (lo ^ Z_QCASTLE_LO[this.qCastling & 15]) >>> 0;
    }
    const epIdx = this.epSquare >= 0 ? this.epSquare : 256;
    hi = (hi ^ Z_EP_HI[epIdx]) >>> 0;
    lo = (lo ^ Z_EP_LO[epIdx]) >>> 0;
    this.hashHi = hi;
    this.hashLo = lo;
  }

  public countPieces(side: number): number {
    let count = 0;
    const total = this.rows << 4;
    for (let sq = 0; sq < total; sq++) {
      const p = this.board[sq];
      if (p !== BIG_EMPTY && (p > 0 ? 1 : -1) === side) count++;
    }
    return count;
  }

  public isTerminalWin(winnerSide: number): boolean {
    if (this.modExtinction) {
      return this.countPieces(-winnerSide) === 0;
    }
    if (this.modCaptureKing) {
      return (winnerSide === 1 ? this.bkSq : this.wkSq) < 0;
    }
    return false;
  }

  public isSquareAttacked(sq: number, bySide: number): boolean {
    const r0 = sq >> 4;
    const f0 = sq & 15;
    const maxSlide = this.modMaxRange3 ? 3 : 15;

    // 1. Pawns attacking sq
    const pawnDirFromSq = bySide === 1 ? 1 : -1;
    const pr = r0 + pawnDirFromSq;
    if (pr >= 0 && pr < this.rows) {
      const attackerPawn = bySide * BIG_PAWN;
      if (f0 > 0 && this.board[(pr << 4) | (f0 - 1)] === attackerPawn) return true;
      if (f0 < 15 && this.board[(pr << 4) | (f0 + 1)] === attackerPawn) return true;
    }

    // 2. Knights
    const attackerKnight = bySide * BIG_KNIGHT;
    for (let i = 0; i < 8; i++) {
      const nr = r0 + KNIGHT_DIRS[i][0];
      const nf = f0 + KNIGHT_DIRS[i][1];
      if (nr >= 0 && nr < this.rows && nf >= 0 && nf < 16) {
        if (this.board[(nr << 4) | nf] === attackerKnight) return true;
      }
    }

    // 3. King
    const attackerKing = bySide * BIG_KING;
    for (let i = 0; i < 8; i++) {
      const kr = r0 + KING_DIRS[i][0];
      const kf = f0 + KING_DIRS[i][1];
      if (kr >= 0 && kr < this.rows && kf >= 0 && kf < 16) {
        if (this.board[(kr << 4) | kf] === attackerKing) return true;
      }
    }

    // 4. Diagonal sliders (Bishop / Queen)
    const attackerBishop = bySide * BIG_BISHOP;
    const attackerQueen = bySide * BIG_QUEEN;
    for (let d = 0; d < 4; d++) {
      const dr = BISHOP_DIRS[d][0];
      const df = BISHOP_DIRS[d][1];
      for (let s = 1; s <= maxSlide; s++) {
        const nr = r0 + dr * s;
        const nf = f0 + df * s;
        if (nr < 0 || nr >= this.rows || nf < 0 || nf >= 16) break;
        const p = this.board[(nr << 4) | nf];
        if (p !== BIG_EMPTY) {
          if (p === attackerBishop || p === attackerQueen) return true;
          break;
        }
      }
    }

    // 5. Orthogonal sliders (Rook / Queen)
    const attackerRook = bySide * BIG_ROOK;
    for (let d = 0; d < 4; d++) {
      const dr = ROOK_DIRS[d][0];
      const df = ROOK_DIRS[d][1];
      for (let s = 1; s <= maxSlide; s++) {
        const nr = r0 + dr * s;
        const nf = f0 + df * s;
        if (nr < 0 || nr >= this.rows || nf < 0 || nf >= 16) break;
        const p = this.board[(nr << 4) | nf];
        if (p !== BIG_EMPTY) {
          if (p === attackerRook || p === attackerQueen) return true;
          break;
        }
      }
    }

    return false;
  }

  public isKingAttacked(side: number): boolean {
    const kSq = side === 1 ? this.wkSq : this.bkSq;
    if (kSq < 0) return false;
    return this.isSquareAttacked(kSq, -side);
  }

  public getAttackedRoyalSquares(side: number): number[] {
    if (this.isNoCheckMode()) return [];
    const res: number[] = [];
    if (this.modQueenIsRoyal) {
      // Under Royal Queen, ONLY the Queen is royal — checks on the King do not matter!
      const qVal = side * BIG_QUEEN;
      const total = this.rows << 4;
      for (let sq = 0; sq < total; sq++) {
        if (this.board[sq] === qVal && this.isSquareAttacked(sq, -side)) {
          res.push(sq);
        }
      }
      return res;
    }
    const kSq = side === 1 ? this.wkSq : this.bkSq;
    if (kSq >= 0 && this.isSquareAttacked(kSq, -side)) {
      res.push(kSq);
    }
    return res;
  }

  public isRoyalInCheck(side: number): boolean {
    if (this.isNoCheckMode()) return false;
    if (this.modQueenIsRoyal) {
      const qVal = side * BIG_QUEEN;
      const total = this.rows << 4;
      for (let sq = 0; sq < total; sq++) {
        if (this.board[sq] === qVal && this.isSquareAttacked(sq, -side)) return true;
      }
      return false;
    }
    return this.isKingAttacked(side);
  }

  public isOnlyRoyalQueenAttacked(side: number): boolean {
    if (!this.modQueenIsRoyal || this.isNoCheckMode()) return false;
    return this.isRoyalInCheck(side);
  }

  public generatePseudoMoves(capturesOnly = false): number[] {
    const moves: number[] = [];
    const activeTurn = this.turn;
    const maxSlide = this.modMaxRange3 ? 3 : 15;
    const total = this.rows << 4;
    const pawnMaxFirstStep = this.rows === 16 ? (this.modMaxRange3 ? 3 : 4) : 2;
    const canCaptureKing = this.isNoCheckMode() || this.modQueenIsRoyal;
    const canCaptureQueen = this.isNoCheckMode() || !this.modQueenIsRoyal;
    const canCapTarget = (target: number): boolean => {
      const absT = Math.abs(target);
      if (absT === BIG_KING && !canCaptureKing) return false;
      if (absT === BIG_QUEEN && !canCaptureQueen) return false;
      return true;
    };

    for (let sq = 0; sq < total; sq++) {
      const p = this.board[sq];
      if (p === BIG_EMPTY) continue;
      const pieceSide = p > 0 ? 1 : -1;
      if (pieceSide !== activeTurn && !this.modControlOpponent) continue;

      const abs = Math.abs(p);
      const r0 = sq >> 4;
      const f0 = sq & 15;

      if (abs === BIG_PAWN) {
        const dr = pieceSide === 1 ? -1 : 1;
        const promoRow = pieceSide === 1 ? 0 : this.rows - 1;
        const startRow = pieceSide === 1 ? this.rows - 2 : 1;
        const nr = r0 + dr;

        // Forward pushes
        if (!capturesOnly && nr >= 0 && nr < this.rows) {
          const fwd1 = (nr << 4) | f0;
          if (this.board[fwd1] === BIG_EMPTY) {
            if (nr === promoRow && !this.modNoPromotion) {
              if (this.modRandomPromotion) {
                moves.push(encodeBigMove(sq, fwd1, BIG_QUEEN, 0));
              } else {
                moves.push(encodeBigMove(sq, fwd1, BIG_QUEEN, 0));
                moves.push(encodeBigMove(sq, fwd1, BIG_ROOK, 0));
                moves.push(encodeBigMove(sq, fwd1, BIG_BISHOP, 0));
                moves.push(encodeBigMove(sq, fwd1, BIG_KNIGHT, 0));
              }
            } else {
              moves.push(encodeBigMove(sq, fwd1, 0, 0));
              if (r0 === startRow) {
                for (let step = 2; step <= pawnMaxFirstStep; step++) {
                  const sr = r0 + dr * step;
                  if (sr < 0 || sr >= this.rows) break;
                  const sSq = (sr << 4) | f0;
                  if (this.board[sSq] !== BIG_EMPTY) break;
                  moves.push(encodeBigMove(sq, sSq, 0, 0));
                }
              }
            }
          }
        }

        // Backward pawn step modifier
        if (!capturesOnly && this.modPawnBackward) {
          const br = r0 - dr;
          if (br > 0 && br < this.rows - 1) {
            const bSq = (br << 4) | f0;
            if (this.board[bSq] === BIG_EMPTY) {
              moves.push(encodeBigMove(sq, bSq, 0, 0));
            }
          }
        }

        // Diagonal captures & en passant
        if (nr >= 0 && nr < this.rows) {
          for (const df of [-1, 1]) {
            const nf = f0 + df;
            if (nf < 0 || nf > 15) continue;
            const tSq = (nr << 4) | nf;
            const target = this.board[tSq];
            if (target !== BIG_EMPTY && (target > 0 ? 1 : -1) !== pieceSide) {
              if (!canCapTarget(target)) continue;
              if (nr === promoRow && !this.modNoPromotion) {
                if (this.modRandomPromotion) {
                  moves.push(encodeBigMove(sq, tSq, BIG_QUEEN, BIG_FLAG_CAPTURE));
                } else {
                  moves.push(encodeBigMove(sq, tSq, BIG_QUEEN, BIG_FLAG_CAPTURE));
                  moves.push(encodeBigMove(sq, tSq, BIG_ROOK, BIG_FLAG_CAPTURE));
                  moves.push(encodeBigMove(sq, tSq, BIG_BISHOP, BIG_FLAG_CAPTURE));
                  moves.push(encodeBigMove(sq, tSq, BIG_KNIGHT, BIG_FLAG_CAPTURE));
                }
              } else {
                moves.push(encodeBigMove(sq, tSq, 0, BIG_FLAG_CAPTURE));
              }
            } else if (tSq === this.epSquare && pieceSide === activeTurn) {
              moves.push(encodeBigMove(sq, tSq, 0, BIG_FLAG_CAPTURE | BIG_FLAG_EP));
            }
          }
        }
      } else if (abs === BIG_KNIGHT) {
        for (let i = 0; i < 8; i++) {
          const nr = r0 + KNIGHT_DIRS[i][0];
          const nf = f0 + KNIGHT_DIRS[i][1];
          if (nr < 0 || nr >= this.rows || nf < 0 || nf > 15) continue;
          const tSq = (nr << 4) | nf;
          const target = this.board[tSq];
          if (target === BIG_EMPTY) {
            if (!capturesOnly) moves.push(encodeBigMove(sq, tSq, 0, 0));
          } else if ((target > 0 ? 1 : -1) !== pieceSide) {
            if (!canCapTarget(target)) continue;
            moves.push(encodeBigMove(sq, tSq, 0, BIG_FLAG_CAPTURE));
          }
        }
      } else if (abs === BIG_BISHOP || abs === BIG_ROOK || abs === BIG_QUEEN) {
        const dirs =
          abs === BIG_BISHOP ? BISHOP_DIRS : abs === BIG_ROOK ? ROOK_DIRS : KING_DIRS;
        const bishopPromoRow = pieceSide === 1 ? 0 : this.rows - 1;
        for (let d = 0; d < dirs.length; d++) {
          const dr = dirs[d][0];
          const df = dirs[d][1];
          for (let s = 1; s <= maxSlide; s++) {
            const nr = r0 + dr * s;
            const nf = f0 + df * s;
            if (nr < 0 || nr >= this.rows || nf < 0 || nf > 15) break;
            const tSq = (nr << 4) | nf;
            const target = this.board[tSq];
            const isBishopPromo =
              abs === BIG_BISHOP && this.modBishopPromotion && nr === bishopPromoRow;
            if (target === BIG_EMPTY) {
              if (!capturesOnly) {
                if (isBishopPromo) {
                  moves.push(encodeBigMove(sq, tSq, BIG_QUEEN, 0));
                  moves.push(encodeBigMove(sq, tSq, BIG_ROOK, 0));
                } else {
                  moves.push(encodeBigMove(sq, tSq, 0, 0));
                }
              }
            } else {
              if ((target > 0 ? 1 : -1) !== pieceSide) {
                if (canCapTarget(target)) {
                  if (isBishopPromo) {
                    moves.push(encodeBigMove(sq, tSq, BIG_QUEEN, BIG_FLAG_CAPTURE));
                    moves.push(encodeBigMove(sq, tSq, BIG_ROOK, BIG_FLAG_CAPTURE));
                  } else {
                    moves.push(encodeBigMove(sq, tSq, 0, BIG_FLAG_CAPTURE));
                  }
                }
              }
              break;
            }
          }
        }

        // Royal Queen castling on 16-wide board (Queen on h1/h16 castles with a-file or p-file Rook)
        if (abs === BIG_QUEEN && !capturesOnly && pieceSide === activeTurn && this.modQueenIsRoyal) {
          const homeRow = pieceSide === 1 ? this.rows - 1 : 0;
          const queenStart = (homeRow << 4) | 7;
          const friendlyRook = pieceSide * BIG_ROOK;
          if (sq === queenStart) {
            const ksMask = pieceSide === 1 ? 1 : 4;
            const qsMask = pieceSide === 1 ? 2 : 8;
            const qSafe = this.isNoCheckMode() || !this.isSquareAttacked(sq, -pieceSide);

            // Kingside Queen castle: Q h->k (7->10), R p->j (15->9), encoded to = rookSq (15)
            if ((this.qCastling & ksMask) !== 0 && this.board[(homeRow << 4) | 15] === friendlyRook && qSafe) {
              let clear = true;
              for (let f = 8; f <= 14; f++) {
                if (this.board[(homeRow << 4) | f] !== BIG_EMPTY) {
                  clear = false;
                  break;
                }
              }
              if (
                clear &&
                (this.isNoCheckMode() ||
                  (!this.isSquareAttacked((homeRow << 4) | 8, -pieceSide) &&
                    !this.isSquareAttacked((homeRow << 4) | 9, -pieceSide) &&
                    !this.isSquareAttacked((homeRow << 4) | 10, -pieceSide)))
              ) {
                moves.push(encodeBigMove(sq, (homeRow << 4) | 15, 0, BIG_FLAG_QCASTLE));
              }
            }

            // Queenside Queen castle: Q h->e (7->4), R a->f (0->5), encoded to = rookSq (0)
            if ((this.qCastling & qsMask) !== 0 && this.board[(homeRow << 4) | 0] === friendlyRook && qSafe) {
              let clear = true;
              for (let f = 1; f <= 6; f++) {
                if (this.board[(homeRow << 4) | f] !== BIG_EMPTY) {
                  clear = false;
                  break;
                }
              }
              if (
                clear &&
                (this.isNoCheckMode() ||
                  (!this.isSquareAttacked((homeRow << 4) | 6, -pieceSide) &&
                    !this.isSquareAttacked((homeRow << 4) | 5, -pieceSide) &&
                    !this.isSquareAttacked((homeRow << 4) | 4, -pieceSide)))
              ) {
                moves.push(encodeBigMove(sq, (homeRow << 4) | 0, 0, BIG_FLAG_QCASTLE));
              }
            }
          }

          if (this.modAdjacentCastle) {
            if (f0 > 0 && this.board[(r0 << 4) | (f0 - 1)] === friendlyRook) {
              moves.push(encodeBigMove(sq, (r0 << 4) | (f0 - 1), 0, BIG_FLAG_ADJ_CASTLE));
            }
            if (f0 < 15 && this.board[(r0 << 4) | (f0 + 1)] === friendlyRook) {
              moves.push(encodeBigMove(sq, (r0 << 4) | (f0 + 1), 0, BIG_FLAG_ADJ_CASTLE));
            }
          }
        }
      } else if (abs === BIG_KING) {
        for (let i = 0; i < 8; i++) {
          const nr = r0 + KING_DIRS[i][0];
          const nf = f0 + KING_DIRS[i][1];
          if (nr < 0 || nr >= this.rows || nf < 0 || nf > 15) continue;
          const tSq = (nr << 4) | nf;
          const target = this.board[tSq];
          if (target === BIG_EMPTY) {
            if (!capturesOnly) moves.push(encodeBigMove(sq, tSq, 0, 0));
          } else if ((target > 0 ? 1 : -1) !== pieceSide) {
            if (!canCapTarget(target)) continue;
            moves.push(encodeBigMove(sq, tSq, 0, BIG_FLAG_CAPTURE));
          }
        }

        // Standard castling on 16-wide board (King i1 -> l1 / f1, corner Rook p1 -> k1 / a1 -> g1)
        if (!capturesOnly && pieceSide === activeTurn) {
          const homeRow = pieceSide === 1 ? this.rows - 1 : 0;
          const kingStart = (homeRow << 4) | 8;
          if (sq === kingStart) {
            const ksMask = pieceSide === 1 ? 1 : 4;
            const qsMask = pieceSide === 1 ? 2 : 8;
            const friendlyRook = pieceSide * BIG_ROOK;
            const skipKingAttack = this.isNoCheckMode() || this.modQueenIsRoyal;
            const checkOk = skipKingAttack || !this.isSquareAttacked(sq, -pieceSide);

            if ((this.castling & ksMask) !== 0 && this.board[(homeRow << 4) | 15] === friendlyRook && checkOk) {
              let clear = true;
              for (let f = 9; f <= 14; f++) {
                if (this.board[(homeRow << 4) | f] !== BIG_EMPTY) {
                  clear = false;
                  break;
                }
              }
              if (
                clear &&
                (skipKingAttack ||
                  (!this.isSquareAttacked((homeRow << 4) | 9, -pieceSide) &&
                    !this.isSquareAttacked((homeRow << 4) | 10, -pieceSide) &&
                    !this.isSquareAttacked((homeRow << 4) | 11, -pieceSide)))
              ) {
                moves.push(encodeBigMove(sq, (homeRow << 4) | 11, 0, BIG_FLAG_CASTLE));
              }
            }

            if ((this.castling & qsMask) !== 0 && this.board[(homeRow << 4) | 0] === friendlyRook && checkOk) {
              let clear = true;
              for (let f = 1; f <= 7; f++) {
                if (this.board[(homeRow << 4) | f] !== BIG_EMPTY) {
                  clear = false;
                  break;
                }
              }
              if (
                clear &&
                (skipKingAttack ||
                  (!this.isSquareAttacked((homeRow << 4) | 7, -pieceSide) &&
                    !this.isSquareAttacked((homeRow << 4) | 6, -pieceSide) &&
                    !this.isSquareAttacked((homeRow << 4) | 5, -pieceSide)))
              ) {
                moves.push(encodeBigMove(sq, (homeRow << 4) | 5, 0, BIG_FLAG_CASTLE));
              }
            }
          }

          // Adjacent Swap Castle modifier
          if (this.modAdjacentCastle) {
            const friendlyRook = pieceSide * BIG_ROOK;
            if (f0 > 0 && this.board[(r0 << 4) | (f0 - 1)] === friendlyRook) {
              moves.push(encodeBigMove(sq, (r0 << 4) | (f0 - 1), 0, BIG_FLAG_ADJ_CASTLE));
            }
            if (f0 < 15 && this.board[(r0 << 4) | (f0 + 1)] === friendlyRook) {
              moves.push(encodeBigMove(sq, (r0 << 4) | (f0 + 1), 0, BIG_FLAG_ADJ_CASTLE));
            }
          }
        }
      }
    }

    return moves;
  }

  public makeMove(m: number): boolean {
    const from = bigMoveFrom(m);
    const to = bigMoveTo(m);
    const promo = bigMovePromo(m);
    const flags = bigMoveFlags(m);

    const movedPiece = this.board[from];
    if (movedPiece === BIG_EMPTY) return false;
    const moverSide = this.turn;
    const pieceSide = movedPiece > 0 ? 1 : -1;
    let captured = this.board[to];

    this.undoStack.push({
      captured,
      movedPiece,
      castling: this.castling,
      qCastling: this.qCastling,
      epSquare: this.epSquare,
      halfmove: this.halfmove,
      fullmove: this.fullmove,
      wkSq: this.wkSq,
      bkSq: this.bkSq,
      hashHi: this.hashHi,
      hashLo: this.hashLo,
      prevTurn: this.turn,
      prevSubMovesLeft: this.subMovesLeft,
    });

    if ((flags & BIG_FLAG_ADJ_CASTLE) !== 0) {
      // Swap King or Royal Queen with adjacent Rook
      const rookPiece = this.board[to];
      this.board[to] = movedPiece;
      this.board[from] = rookPiece;
      if (movedPiece === BIG_KING) {
        this.wkSq = to;
        this.castling &= ~3;
      } else if (movedPiece === -BIG_KING) {
        this.bkSq = to;
        this.castling &= ~12;
      } else if (movedPiece === BIG_QUEEN) {
        this.qCastling &= ~3;
      } else if (movedPiece === -BIG_QUEEN) {
        this.qCastling &= ~12;
      }
      this.epSquare = -1;
      this.halfmove++;
    } else if ((flags & BIG_FLAG_QCASTLE) !== 0) {
      const homeRow = pieceSide === 1 ? this.rows - 1 : 0;
      const isKs = (to & 15) > (from & 15);
      const rookFrom = to;
      const qDest = (homeRow << 4) | (isKs ? 10 : 4);
      const rookTo = (homeRow << 4) | (isKs ? 9 : 5);
      const rookPiece = this.board[rookFrom];
      this.board[from] = BIG_EMPTY;
      this.board[rookFrom] = BIG_EMPTY;
      this.board[qDest] = movedPiece;
      this.board[rookTo] = rookPiece;
      if (pieceSide === 1) {
        this.qCastling &= ~3;
        this.castling &= isKs ? ~1 : ~2;
      } else {
        this.qCastling &= ~12;
        this.castling &= isKs ? ~4 : ~8;
      }
      this.epSquare = -1;
      this.halfmove++;
    } else if ((flags & BIG_FLAG_CASTLE) !== 0) {
      const homeRow = pieceSide === 1 ? this.rows - 1 : 0;
      const isKs = (to & 15) > (from & 15);
      const rookFrom = (homeRow << 4) | (isKs ? 15 : 0);
      const rookTo = (homeRow << 4) | (isKs ? 10 : 6);
      this.board[from] = BIG_EMPTY;
      this.board[to] = movedPiece;
      this.board[rookTo] = this.board[rookFrom];
      this.board[rookFrom] = BIG_EMPTY;
      if (pieceSide === 1) {
        this.wkSq = to;
        this.castling &= ~3;
        this.qCastling &= isKs ? ~1 : ~2;
      } else {
        this.bkSq = to;
        this.castling &= ~12;
        this.qCastling &= isKs ? ~4 : ~8;
      }
      this.epSquare = -1;
      this.halfmove++;
    } else {
      if ((flags & BIG_FLAG_EP) !== 0) {
        const capRow = from >> 4;
        const capSq = (capRow << 4) | (to & 15);
        captured = this.board[capSq];
        this.board[capSq] = BIG_EMPTY;
        this.undoStack[this.undoStack.length - 1].captured = captured;
      }

      this.board[from] = BIG_EMPTY;
      const placed = promo > 0 ? pieceSide * promo : movedPiece;
      this.board[to] = placed;

      if (movedPiece === BIG_KING) {
        this.wkSq = to;
        this.castling &= ~3;
      } else if (movedPiece === -BIG_KING) {
        this.bkSq = to;
        this.castling &= ~12;
      }
      if (captured === BIG_KING) {
        this.wkSq = -1;
        this.castling &= ~3;
      } else if (captured === -BIG_KING) {
        this.bkSq = -1;
        this.castling &= ~12;
      }

      // Clear castling rights if home Queen or corner rook moves / is captured
      const wRow = this.rows - 1;
      if (movedPiece === BIG_QUEEN && from === ((wRow << 4) | 7)) this.qCastling &= ~3;
      if (movedPiece === -BIG_QUEEN && from === 7) this.qCastling &= ~12;
      if (from === ((wRow << 4) | 15) || to === ((wRow << 4) | 15)) {
        this.castling &= ~1;
        this.qCastling &= ~1;
      }
      if (from === ((wRow << 4) | 0) || to === ((wRow << 4) | 0)) {
        this.castling &= ~2;
        this.qCastling &= ~2;
      }
      if (from === 15 || to === 15) {
        this.castling &= ~4;
        this.qCastling &= ~4;
      }
      if (from === 0 || to === 0) {
        this.castling &= ~8;
        this.qCastling &= ~8;
      }

      // En passant square when pawn leaps 2+ squares
      const dr = (to >> 4) - (from >> 4);
      if (Math.abs(movedPiece) === BIG_PAWN && Math.abs(dr) >= 2 && (from & 15) === (to & 15)) {
        const stepDir = dr > 0 ? 1 : -1;
        this.epSquare = (((to >> 4) - stepDir) << 4) | (to & 15);
      } else {
        this.epSquare = -1;
      }

      if (Math.abs(movedPiece) === BIG_PAWN || captured !== BIG_EMPTY) {
        this.halfmove = 0;
      } else {
        this.halfmove++;
      }
    }

    // Legality check: mover's own royal(s) cannot be left in check
    if (!this.isNoCheckMode() && this.isRoyalInCheck(moverSide)) {
      this.unmakeMove(m);
      return false;
    }

    // Double-move turn transition
    if (this.modDoubleMove && this.subMovesLeft > 1) {
      const gaveCheck = !this.isNoCheckMode() && this.isRoyalInCheck(-moverSide);
      const terminal = this.isTerminalWin(moverSide);
      if (gaveCheck || terminal) {
        this.turn = -moverSide;
        this.subMovesLeft = 2;
        if (moverSide === -1) this.fullmove++;
      } else {
        this.subMovesLeft = 1;
      }
    } else {
      this.turn = -moverSide;
      this.subMovesLeft = this.modDoubleMove ? 2 : 1;
      if (moverSide === -1) this.fullmove++;
    }

    this.recomputeHash();
    return true;
  }

  public unmakeMove(m: number) {
    const st = this.undoStack.pop();
    if (!st) return;

    const from = bigMoveFrom(m);
    const to = bigMoveTo(m);
    const flags = bigMoveFlags(m);

    if ((flags & BIG_FLAG_ADJ_CASTLE) !== 0) {
      const movedPiece = this.board[to];
      const rookPiece = this.board[from];
      this.board[from] = movedPiece;
      this.board[to] = rookPiece;
    } else if ((flags & BIG_FLAG_QCASTLE) !== 0) {
      const pieceSide = st.movedPiece > 0 ? 1 : -1;
      const homeRow = pieceSide === 1 ? this.rows - 1 : 0;
      const isKs = (to & 15) > (from & 15);
      const qDest = (homeRow << 4) | (isKs ? 10 : 4);
      const rookTo = (homeRow << 4) | (isKs ? 9 : 5);
      const rookPiece = this.board[rookTo];
      this.board[qDest] = BIG_EMPTY;
      this.board[rookTo] = BIG_EMPTY;
      this.board[from] = st.movedPiece;
      this.board[to] = rookPiece;
    } else if ((flags & BIG_FLAG_CASTLE) !== 0) {
      const pieceSide = st.movedPiece > 0 ? 1 : -1;
      const homeRow = pieceSide === 1 ? this.rows - 1 : 0;
      const isKs = (to & 15) > (from & 15);
      const rookFrom = (homeRow << 4) | (isKs ? 15 : 0);
      const rookTo = (homeRow << 4) | (isKs ? 10 : 6);
      this.board[from] = st.movedPiece;
      this.board[to] = BIG_EMPTY;
      this.board[rookFrom] = this.board[rookTo];
      this.board[rookTo] = BIG_EMPTY;
    } else if ((flags & BIG_FLAG_EP) !== 0) {
      this.board[from] = st.movedPiece;
      this.board[to] = BIG_EMPTY;
      const capSq = ((from >> 4) << 4) | (to & 15);
      this.board[capSq] = st.captured;
    } else {
      this.board[from] = st.movedPiece;
      this.board[to] = st.captured;
    }

    this.castling = st.castling;
    this.qCastling = st.qCastling;
    this.epSquare = st.epSquare;
    this.halfmove = st.halfmove;
    this.fullmove = st.fullmove;
    this.wkSq = st.wkSq;
    this.bkSq = st.bkSq;
    this.hashHi = st.hashHi;
    this.hashLo = st.hashLo;
    this.turn = st.prevTurn;
    this.subMovesLeft = st.prevSubMovesLeft;
  }

  public pushRepetition() {
    this.repHi.push(this.hashHi);
    this.repLo.push(this.hashLo);
  }

  public popRepetition() {
    this.repHi.pop();
    this.repLo.pop();
  }

  public isRepetition(): boolean {
    const n = this.repHi.length;
    for (let i = n - 2; i >= 0; i--) {
      if (this.repHi[i] === this.hashHi && this.repLo[i] === this.hashLo) return true;
    }
    return false;
  }

  public generateLegalMoves(): number[] {
    const pseudo = this.generatePseudoMoves(false);
    const legal: number[] = [];
    for (let i = 0; i < pseudo.length; i++) {
      const m = pseudo[i];
      if (this.makeMove(m)) {
        this.unmakeMove(m);
        legal.push(m);
      }
    }
    return legal;
  }

  public moveToSan(m: number): string {
    const from = bigMoveFrom(m);
    const to = bigMoveTo(m);
    const promo = bigMovePromo(m);
    const flags = bigMoveFlags(m);
    const piece = this.board[from];
    const abs = Math.abs(piece);
    const toAlg = bigSqToAlg(to, this.rows);

    let san = '';
    if ((flags & BIG_FLAG_ADJ_CASTLE) !== 0) {
      san = abs === BIG_QUEEN ? `Q-O-O(${toAlg})` : `O-O(${toAlg})`;
    } else if ((flags & BIG_FLAG_QCASTLE) !== 0) {
      san = (to & 15) > (from & 15) ? 'Q-O-O' : 'Q-O-O-O';
    } else if ((flags & BIG_FLAG_CASTLE) !== 0) {
      san = (to & 15) > (from & 15) ? 'O-O' : 'O-O-O';
    } else {
      const isCap = (flags & BIG_FLAG_CAPTURE) !== 0;
      if (abs === BIG_PAWN) {
        san = isCap ? `${BIG_FILES[from & 15]}x${toAlg}` : toAlg;
      } else {
        san = `${PIECE_SAN[abs]}${isCap ? 'x' : ''}${toAlg}`;
      }
      if (promo > 0) {
        san += `=${PIECE_SAN[promo]}`;
      }
    }

    if (this.makeMove(m)) {
      if (this.isTerminalWin(-this.turn)) {
        san += '#';
      } else if (!this.isNoCheckMode() && this.isRoyalInCheck(this.turn)) {
        const oppLegal = this.generateLegalMoves();
        san += oppLegal.length === 0 ? '#' : '+';
      }
      this.unmakeMove(m);
    }

    return san;
  }

  public evaluate(): number {
    if (this.modExtinction) {
      let wc = 0;
      let bc = 0;
      const total = this.rows << 4;
      for (let sq = 0; sq < total; sq++) {
        const p = this.board[sq];
        if (p > 0) wc++;
        else if (p < 0) bc++;
      }
      if (bc === 0) return BIG_MATE_SCORE;
      if (wc === 0) return -BIG_MATE_SCORE;
    } else if (this.modCaptureKing) {
      if (this.bkSq < 0) return BIG_MATE_SCORE;
      if (this.wkSq < 0) return -BIG_MATE_SCORE;
    }

    if (this.halfmove >= 100) return 0;

    let score = 0;
    let wMat = 0;
    let bMat = 0;
    let wCount = 0;
    let bCount = 0;
    let wBishops = 0;
    let bBishops = 0;
    const total = this.rows << 4;
    const centerR = (this.rows - 1) * 0.5;
    const centerF = 7.5;
    const wHomeR = this.rows - 1;
    const bHomeR = 0;

    // Collect heavy piece squares for endgame mop-up & royal-box cutting
    const wHeavies: number[] = [];
    const bHeavies: number[] = [];
    let wQueenSq = -1;
    let bQueenSq = -1;

    for (let sq = 0; sq < total; sq++) {
      const p = this.board[sq];
      if (p === BIG_EMPTY) continue;
      const side = p > 0 ? 1 : -1;
      const abs = Math.abs(p);
      const r = sq >> 4;
      const f = sq & 15;
      // Under Royal Queen, the King is a regular capturable piece slightly stronger than a Pawn (~160cp)
      const mat = this.modQueenIsRoyal && abs === BIG_KING ? 160 : PIECE_VALUES[abs];

      if (side === 1) {
        wCount++;
        if (abs !== BIG_KING || this.modQueenIsRoyal) wMat += mat;
        if (abs === BIG_BISHOP) wBishops++;
        if (abs === BIG_QUEEN && wQueenSq < 0) wQueenSq = sq;
        if (abs === BIG_QUEEN || abs === BIG_ROOK) wHeavies.push(sq);
      } else {
        bCount++;
        if (abs !== BIG_KING || this.modQueenIsRoyal) bMat += mat;
        if (abs === BIG_BISHOP) bBishops++;
        if (abs === BIG_QUEEN && bQueenSq < 0) bQueenSq = sq;
        if (abs === BIG_QUEEN || abs === BIG_ROOK) bHeavies.push(sq);
      }

      let pst = 0;
      const distCenter = Math.abs(r - centerR) + Math.abs(f - centerF);
      const homeR = side === 1 ? wHomeR : bHomeR;
      const adv = side === 1 ? this.rows - 1 - r : r;
      const advRatio = adv / (this.rows - 1);

      if (abs === BIG_PAWN) {
        // Non-linear advancement curve so pushing pawns and marching toward promotion is actively rewarded
        const maxBonus = this.rows === 16 ? 155 : 115;
        pst = Math.round(advRatio * advRatio * maxBonus + advRatio * 28) - Math.round(Math.abs(f - centerF) * 1.5);
      } else if (abs === BIG_KNIGHT) {
        pst = Math.round(32 - distCenter * 3.2) - (r === homeR ? 18 : 0);
      } else if (abs === BIG_BISHOP) {
        pst = Math.round(26 - distCenter * 2.1) - (r === homeR ? 16 : 0);
      } else if (abs === BIG_ROOK) {
        pst = Math.round(advRatio * 16);
      } else if (abs === BIG_QUEEN) {
        pst = Math.round(22 - distCenter * 1.6) - (r === homeR ? 16 : 0);
        // Penalize a Queen trapped on her home rank behind own pawns so the bot pushes pawns to unleash her!
        if (r === homeR) {
          const frontR = side === 1 ? r - 1 : r + 1;
          const ownPawn = side === 1 ? BIG_PAWN : -BIG_PAWN;
          let blocked = 0;
          let slots = 0;
          for (let df = -1; df <= 1; df++) {
            const nf = f + df;
            if (nf >= 0 && nf < 16) {
              slots++;
              if (this.board[(frontR << 4) | nf] === ownPawn) blocked++;
            }
          }
          if (blocked >= slots) pst -= 32;
          else if (blocked >= 2) pst -= 14;
        }
      } else if (abs === BIG_KING) {
        if (this.modQueenIsRoyal) {
          // Non-royal King fights actively like a minor piece / strong pawn
          pst = Math.round(18 - distCenter * 1.6);
        } else {
          // Prefer king sheltered on home rank during middlegame
          const homeDist = side === 1 ? this.rows - 1 - r : r;
          pst = -homeDist * 7;
        }
      }

      score += side * (mat + pst);
    }

    if (wBishops >= 2) score += 35;
    if (bBishops >= 2) score -= 35;

    if (this.modExtinction) {
      score += (wCount - bCount) * 80;
    }

    // Decisive endgame & heavy-piece mop-up: push losing Royal piece to the edge/corner,
    // bring winning Queens & Rooks close to shrink its escape box, and force mate!
    const diff = wMat - bMat;
    const wTargetSq = this.modQueenIsRoyal ? wQueenSq : this.wkSq;
    const bTargetSq = this.modQueenIsRoyal ? bQueenSq : this.bkSq;
    if (wTargetSq >= 0 && bTargetSq >= 0) {
      if (diff >= 500 && (bCount <= 8 || bMat <= 1200)) {
        const br = bTargetSq >> 4;
        const bf = bTargetSq & 15;
        const wr = wTargetSq >> 4;
        const wf = wTargetSq & 15;
        const edgeDist = Math.abs(br - centerR) + Math.abs(bf - centerF);
        const minRankEdge = Math.min(br, this.rows - 1 - br);
        const minFileEdge = Math.min(bf, 15 - bf);
        const cornerPush = (Math.floor(this.rows / 2) - minRankEdge) + (7 - minFileEdge);
        score += Math.round(edgeDist * 20 + cornerPush * 14);

        // Reward winning Queens & Rooks closing in on the losing King and cutting off its rank/file
        for (let i = 0; i < wHeavies.length; i++) {
          const hSq = wHeavies[i];
          const hr = hSq >> 4;
          const hf = hSq & 15;
          const isQ = Math.abs(this.board[hSq]) === BIG_QUEEN;
          const dist = Math.abs(hr - br) + Math.abs(hf - bf);
          score += Math.round(Math.max(0, 24 - dist) * (isQ ? 9 : 6));
          // Ladder-mate cutoff bonus: standing on an adjacent rank or file
          if (Math.abs(hr - br) === 1 || Math.abs(hf - bf) === 1) {
            score += isQ ? 22 : 16;
          }
        }

        // Reward shrinking the enemy King's 8-square escape box
        let controlled = 0;
        for (let dr = -1; dr <= 1; dr++) {
          for (let df = -1; df <= 1; df++) {
            if (dr === 0 && df === 0) continue;
            const nr = br + dr;
            const nf = bf + df;
            if (nr < 0 || nr >= this.rows || nf < 0 || nf >= 16) {
              controlled++;
            } else if (this.isSquareAttacked((nr << 4) | nf, 1)) {
              controlled++;
            }
          }
        }
        score += controlled * 16;

        if (bCount <= 5) {
          const kingDist = Math.abs(wr - br) + Math.abs(wf - bf);
          score += Math.round(Math.max(0, 30 - kingDist) * 6);
        }
      } else if (diff <= -500 && (wCount <= 8 || wMat <= 1200)) {
        const br = bTargetSq >> 4;
        const bf = bTargetSq & 15;
        const wr = wTargetSq >> 4;
        const wf = wTargetSq & 15;
        const edgeDist = Math.abs(wr - centerR) + Math.abs(wf - centerF);
        const minRankEdge = Math.min(wr, this.rows - 1 - wr);
        const minFileEdge = Math.min(wf, 15 - wf);
        const cornerPush = (Math.floor(this.rows / 2) - minRankEdge) + (7 - minFileEdge);
        score -= Math.round(edgeDist * 20 + cornerPush * 14);

        for (let i = 0; i < bHeavies.length; i++) {
          const hSq = bHeavies[i];
          const hr = hSq >> 4;
          const hf = hSq & 15;
          const isQ = Math.abs(this.board[hSq]) === BIG_QUEEN;
          const dist = Math.abs(hr - wr) + Math.abs(hf - wf);
          score -= Math.round(Math.max(0, 24 - dist) * (isQ ? 9 : 6));
          if (Math.abs(hr - wr) === 1 || Math.abs(hf - wf) === 1) {
            score -= isQ ? 22 : 16;
          }
        }

        let controlled = 0;
        for (let dr = -1; dr <= 1; dr++) {
          for (let df = -1; df <= 1; df++) {
            if (dr === 0 && df === 0) continue;
            const nr = wr + dr;
            const nf = wf + df;
            if (nr < 0 || nr >= this.rows || nf < 0 || nf >= 16) {
              controlled++;
            } else if (this.isSquareAttacked((nr << 4) | nf, -1)) {
              controlled++;
            }
          }
        }
        score -= controlled * 16;

        if (wCount <= 5) {
          const kingDist = Math.abs(wr - br) + Math.abs(wf - bf);
          score -= Math.round(Math.max(0, 30 - kingDist) * 6);
        }
      }
    }

    // 50-move rule damping: smoothly scale winning scores toward 0 as halfmove rises toward 100.
    // Any pawn push or capture immediately resets halfmove to 0 and recovers the full advantage,
    // breaking horizontal rook/piece shuffles long before a 50-move draw!
    if (this.halfmove >= 14) {
      const damp = Math.max(0.05, (100 - this.halfmove) / 86);
      score = Math.round(score * damp);
    }

    return score * this.turn;
  }

  private scoreMoveOrder(m: number, ttBest: number): number {
    if (m === ttBest) return 1_000_000;
    const flags = bigMoveFlags(m);
    const from = bigMoveFrom(m);
    const to = bigMoveTo(m);
    const attacker = Math.abs(this.board[from]) || BIG_PAWN;
    let score = 0;

    if ((flags & BIG_FLAG_CAPTURE) !== 0) {
      const victim = Math.abs(this.board[to]) || BIG_PAWN;
      const vVal = this.modQueenIsRoyal && victim === BIG_KING ? 160 : PIECE_VALUES[victim];
      const aVal = this.modQueenIsRoyal && attacker === BIG_KING ? 160 : PIECE_VALUES[attacker];
      score += 100_000 + vVal * 10 - aVal;
    }
    const promo = bigMovePromo(m);
    if (promo > 0) score += 85_000 + PIECE_VALUES[promo];

    if (score === 0) {
      const fromR = from >> 4;
      const toR = to >> 4;
      const toF = to & 15;
      const side = this.board[from] > 0 ? 1 : -1;
      const homeR = side === 1 ? this.rows - 1 : 0;

      if (attacker === BIG_PAWN) {
        const adv = side === 1 ? this.rows - 1 - toR : toR;
        // Always prioritize pawn pushes when the 50-move clock is ticking or opening lines
        score += (this.halfmove >= 14 ? 12_000 : 2_800) + adv * 90;
      } else if (fromR === homeR && toR !== homeR && attacker !== BIG_KING) {
        // Developing pieces off the home rank (especially Queens/Bishops/Knights)
        score += attacker === BIG_QUEEN ? 4_500 : 2_200;
      } else if (attacker === BIG_QUEEN || attacker === BIG_ROOK) {
        const ekSq = side === 1 ? this.bkSq : this.wkSq;
        if (ekSq >= 0) {
          const ekR = ekSq >> 4;
          const ekF = ekSq & 15;
          const dBefore = Math.abs(fromR - ekR) + Math.abs((from & 15) - ekF);
          const dAfter = Math.abs(toR - ekR) + Math.abs(toF - ekF);
          if (dAfter < dBefore) {
            score += 1_400 + (dBefore - dAfter) * 60;
          }
        }
      }
    }

    return score;
  }

  private sortMoves(moves: number[], ttBest: number) {
    const scores = new Int32Array(moves.length);
    for (let i = 0; i < moves.length; i++) {
      scores[i] = this.scoreMoveOrder(moves[i], ttBest);
    }
    // Simple insertion sort (fast for ordered lists; quick top-cap)
    for (let i = 1; i < moves.length; i++) {
      const m = moves[i];
      const s = scores[i];
      let j = i - 1;
      while (j >= 0 && scores[j] < s) {
        moves[j + 1] = moves[j];
        scores[j + 1] = scores[j];
        j--;
      }
      moves[j + 1] = m;
      scores[j + 1] = s;
    }
  }

  private quiesce(alpha: number, beta: number, qPly: number): number {
    this.nodes++;
    if ((this.nodes & 511) === 0 && performance.now() >= this.stopTime) {
      this.aborted = true;
      return 0;
    }

    const standPat = this.evaluate();
    if (qPly >= 3) return standPat;
    if (standPat >= beta) return beta;
    if (standPat > alpha) alpha = standPat;

    const captures = this.generatePseudoMoves(true);
    if (captures.length === 0) return alpha;
    this.sortMoves(captures, 0);

    const limit = Math.min(captures.length, 16);
    for (let i = 0; i < limit; i++) {
      const m = captures[i];
      const prevTurn = this.turn;
      if (!this.makeMove(m)) continue;
      if (this.isTerminalWin(prevTurn)) {
        this.unmakeMove(m);
        return BIG_MATE_SCORE - 50 - qPly;
      }
      const sameTurn = this.turn === prevTurn;
      const score = sameTurn
        ? this.quiesce(alpha, beta, qPly + 1)
        : -this.quiesce(-beta, -alpha, qPly + 1);
      this.unmakeMove(m);
      if (this.aborted) return 0;
      if (score >= beta) return beta;
      if (score > alpha) alpha = score;
    }
    return alpha;
  }

  private negamax(depth: number, alpha: number, beta: number, ply: number): number {
    this.nodes++;
    if ((this.nodes & 511) === 0 && performance.now() >= this.stopTime) {
      this.aborted = true;
      return 0;
    }

    if (ply > 0 && (this.halfmove >= 100 || this.isRepetition())) return 0;

    // Bypass TT score cutoffs once halfmove >= 24 so stale low-halfmove entries cannot hide 50-move draws
    const allowTtScore = this.halfmove < 24;
    const ttIdx = this.hashLo & TT_MASK;
    let ttBest = 0;
    if (this.ttKeyHi[ttIdx] === this.hashHi && this.ttKeyLo[ttIdx] === this.hashLo) {
      ttBest = this.ttMove[ttIdx];
      if (allowTtScore && this.ttDepth[ttIdx] >= depth) {
        const s = this.ttScore[ttIdx];
        const flag = this.ttFlag[ttIdx];
        if (flag === TT_EXACT) return s;
        if (flag === TT_LOWER && s >= beta) return s;
        if (flag === TT_UPPER && s <= alpha) return s;
      }
    }

    if (depth <= 0) {
      return this.quiesce(alpha, beta, 0);
    }

    const moves = this.generatePseudoMoves(false);
    this.sortMoves(moves, ttBest);

    let bestScore = -INF;
    let bestMove = 0;
    let legalCount = 0;
    const origAlpha = alpha;
    const maxBranch = depth >= 2 ? Math.min(moves.length, 68) : Math.min(moves.length, 96);

    for (let i = 0; i < maxBranch; i++) {
      const m = moves[i];
      const prevTurn = this.turn;
      if (!this.makeMove(m)) continue;
      legalCount++;

      let score: number;
      if (this.isTerminalWin(prevTurn)) {
        score = BIG_MATE_SCORE - ply;
      } else {
        this.pushRepetition();
        const sameTurn = this.turn === prevTurn;
        score = sameTurn
          ? this.negamax(depth - 1, alpha, beta, ply + 1)
          : -this.negamax(depth - 1, -beta, -alpha, ply + 1);
        this.popRepetition();
      }
      this.unmakeMove(m);

      if (this.aborted) return 0;

      if (score > bestScore) {
        bestScore = score;
        bestMove = m;
      }
      if (score > alpha) alpha = score;
      if (alpha >= beta) break;
    }

    if (legalCount === 0) {
      if (this.isNoCheckMode()) return 0;
      if (this.isRoyalInCheck(this.turn)) return -BIG_MATE_SCORE + ply;
      return 0;
    }

    if (allowTtScore) {
      this.ttKeyHi[ttIdx] = this.hashHi;
      this.ttKeyLo[ttIdx] = this.hashLo;
      this.ttDepth[ttIdx] = depth;
      this.ttScore[ttIdx] = bestScore;
      this.ttMove[ttIdx] = bestMove;
      this.ttFlag[ttIdx] = bestScore <= origAlpha ? TT_UPPER : bestScore >= beta ? TT_LOWER : TT_EXACT;
    }

    return bestScore;
  }

  public searchAllRootMoves(maxDepth: number, timeBudgetMs: number): BigRootMoveEval[] {
    const legal = this.generateLegalMoves();
    if (legal.length === 0) return [];

    this.nodes = 0;
    this.aborted = false;
    this.stopTime = performance.now() + timeBudgetMs;

    const side = this.turn;
    const cappedDepth = Math.max(1, Math.min(3, maxDepth));

    // Order root moves with captures, promotions, pawn pushes & development first
    this.sortMoves(legal, 0);

    // Quick 1-ply evaluation for every legal move so every move has a baseline score
    const scoreMap = new Map<number, number>();
    for (let i = 0; i < legal.length; i++) {
      const m = legal[i];
      const prevTurn = this.turn;
      this.makeMove(m);
      let sc: number;
      if (this.isTerminalWin(prevTurn)) {
        sc = BIG_MATE_SCORE - 1;
      } else if (!this.isNoCheckMode() && this.isRoyalInCheck(-prevTurn) && this.generateLegalMoves().length === 0) {
        sc = BIG_MATE_SCORE - 1;
      } else if (this.halfmove >= 100) {
        sc = 0;
      } else {
        const sameTurn = this.turn === prevTurn;
        sc = sameTurn ? this.evaluate() : -this.evaluate();
      }
      this.unmakeMove(m);
      scoreMap.set(m, sc);
    }

    // Iterative deepening on top root candidates (always reserving slots for top pawn/development moves)
    let ordered = [...legal].sort((a, b) => (scoreMap.get(b) ?? 0) - (scoreMap.get(a) ?? 0));

    for (let d = 1; d <= cappedDepth; d++) {
      if (performance.now() >= this.stopTime) break;
      const baseLimit = d === 1 ? Math.min(ordered.length, 76) : Math.min(ordered.length, 40);
      const searchPool: number[] = ordered.slice(0, baseLimit);
      if (baseLimit < ordered.length) {
        const inPool = new Set(searchPool);
        let extraPawns = 0;
        for (let i = baseLimit; i < ordered.length && extraPawns < 10; i++) {
          const m = ordered[i];
          const pType = Math.abs(this.board[bigMoveFrom(m)]);
          if (pType === BIG_PAWN && !inPool.has(m)) {
            searchPool.push(m);
            inPool.add(m);
            extraPawns++;
          }
        }
      }

      const nextScores = new Map<number, number>(scoreMap);

      for (let i = 0; i < searchPool.length; i++) {
        if (performance.now() >= this.stopTime) {
          this.aborted = true;
          break;
        }
        const m = searchPool[i];
        const prevTurn = this.turn;
        this.makeMove(m);
        let sc: number;
        if (this.isTerminalWin(prevTurn)) {
          sc = BIG_MATE_SCORE - 1;
        } else if (this.halfmove >= 100) {
          sc = 0;
        } else {
          this.pushRepetition();
          const sameTurn = this.turn === prevTurn;
          sc = sameTurn
            ? this.negamax(d - 1, -INF, INF, 1)
            : -this.negamax(d - 1, -INF, INF, 1);
          this.popRepetition();
        }
        this.unmakeMove(m);
        if (this.aborted) break;
        nextScores.set(m, sc);
      }

      if (!this.aborted) {
        for (const [k, v] of nextScores) scoreMap.set(k, v);
        ordered = [...legal].sort((a, b) => (scoreMap.get(b) ?? 0) - (scoreMap.get(a) ?? 0));
      }
    }

    const results: BigRootMoveEval[] = ordered.map((m) => {
      const score = scoreMap.get(m) ?? 0;
      const scoreWhite = score * side;
      let mate: number | null = null;
      if (Math.abs(score) > BIG_MATE_SCORE - 200) {
        const plies = Math.max(1, BIG_MATE_SCORE - Math.abs(score));
        const fullMoves = Math.ceil(plies / 2);
        mate = scoreWhite > 0 ? fullMoves : -fullMoves;
      }
      return {
        move: m,
        uci: bigMoveToUci(m, this.rows),
        score,
        scoreWhite,
        mate,
      };
    });

    results.sort((a, b) => b.score - a.score);
    return results;
  }

  public searchBestMove(maxDepth: number, timeBudgetMs: number): BigRootMoveEval | null {
    const all = this.searchAllRootMoves(maxDepth, timeBudgetMs);
    return all[0] ?? null;
  }
}

/**
 * Generates an absurd Cheat GPT illegal move on 128-square or 256-square boards
 * (summoning a random piece, teleporting a piece anywhere, or hijacking an opponent piece).
 */
export function generateBigBoardCheatMove(
  fen: string,
  variant: BigBoardVariant,
  modifiers: GameModifierId[] = [],
): Extract<BotMoveResponse, { kind: 'cheat' }> | null {
  const engine = new BigBoardEngine();
  engine.loadFen(fen, variant, undefined, modifiers);
  const side = engine.turn;
  const rows = engine.rows;
  const total = rows << 4;

  const emptySquares: number[] = [];
  const ownPieces: number[] = [];
  const oppPieces: number[] = [];

  const royalQueen = modifiers.includes('queen-is-royal');
  for (let sq = 0; sq < total; sq++) {
    const p = engine.board[sq];
    if (p === BIG_EMPTY) {
      emptySquares.push(sq);
    } else if (royalQueen ? Math.abs(p) !== BIG_QUEEN : Math.abs(p) !== BIG_KING) {
      if ((p > 0 ? 1 : -1) === side) ownPieces.push(sq);
      else oppPieces.push(sq);
    }
  }

  const pick = <T,>(arr: T[]): T => arr[Math.floor(Math.random() * arr.length)];
  const modeRoll = Math.random();

  // 1. Summon a piece out of thin air
  if (modeRoll < 0.45 && emptySquares.length > 0) {
    const toSq = pick(emptySquares);
    const pieceChoices = royalQueen
      ? [BIG_KNIGHT, BIG_BISHOP, BIG_ROOK]
      : [BIG_KNIGHT, BIG_BISHOP, BIG_ROOK, BIG_QUEEN];
    const pType = pick(pieceChoices);
    const pSym = PIECE_SYMBOLS[pType];
    const pName = ['', 'Pawn', 'Knight', 'Bishop', 'Rook', 'Queen'][pType];
    engine.board[toSq] = side * pType;
    engine.turn = -side;
    engine.epSquare = -1;
    if (side === -1) engine.fullmove++;
    const toAlg = bigSqToAlg(toSq, rows);
    return {
      kind: 'cheat',
      fenAfter: engine.toFen(),
      from: toAlg,
      to: toAlg,
      san: `+${PIECE_SAN[pType]}@${toAlg}`,
      piece: pSym,
      comment: `Cheat GPT summoned a ${pName} on ${toAlg}!`,
      detailedExplanation: `Cheat GPT ignored the rules of ${rows === 16 ? '256-Square' : '128-Square'} Chess and materialized a brand-new ${pName} directly onto ${toAlg}.`,
      evalAfter: { cp: engine.evaluate() * engine.turn, mate: null },
    };
  }

  // 2. Teleport an own piece to a random square
  if (modeRoll < 0.8 && ownPieces.length > 0 && emptySquares.length > 0) {
    const fromSq = pick(ownPieces);
    const toSq = pick(emptySquares);
    const p = engine.board[fromSq];
    const abs = Math.abs(p);
    const pSym = PIECE_SYMBOLS[abs];
    const pName = ['', 'Pawn', 'Knight', 'Bishop', 'Rook', 'Queen'][abs];
    engine.board[fromSq] = BIG_EMPTY;
    engine.board[toSq] = p;
    engine.turn = -side;
    engine.epSquare = -1;
    if (side === -1) engine.fullmove++;
    const fromAlg = bigSqToAlg(fromSq, rows);
    const toAlg = bigSqToAlg(toSq, rows);
    return {
      kind: 'cheat',
      fenAfter: engine.toFen(),
      from: fromAlg,
      to: toAlg,
      san: `${PIECE_SAN[abs] || ''}${fromAlg}→${toAlg}!`,
      piece: pSym,
      comment: `Cheat GPT teleported its ${pName} from ${fromAlg} to ${toAlg}!`,
      detailedExplanation: `Cheat GPT decided geometry doesn't apply on a ${rows * 16}-square board and warped its ${pName} straight from ${fromAlg} to ${toAlg}.`,
      evalAfter: { cp: engine.evaluate() * engine.turn, mate: null },
    };
  }

  // 3. Move an opponent's piece
  if (oppPieces.length > 0 && emptySquares.length > 0) {
    const fromSq = pick(oppPieces);
    const toSq = pick(emptySquares);
    const p = engine.board[fromSq];
    const abs = Math.abs(p);
    const pSym = PIECE_SYMBOLS[abs];
    const pName = ['', 'Pawn', 'Knight', 'Bishop', 'Rook', 'Queen'][abs];
    engine.board[fromSq] = BIG_EMPTY;
    engine.board[toSq] = p;
    engine.turn = -side;
    engine.epSquare = -1;
    if (side === -1) engine.fullmove++;
    const fromAlg = bigSqToAlg(fromSq, rows);
    const toAlg = bigSqToAlg(toSq, rows);
    return {
      kind: 'cheat',
      fenAfter: engine.toFen(),
      from: fromAlg,
      to: toAlg,
      san: `(${PIECE_SAN[abs] || ''}${toAlg})`,
      piece: pSym,
      comment: `Cheat GPT hijacked your ${pName} to ${toAlg}!`,
      detailedExplanation: `Cheat GPT reached across the giant board and moved the opponent's ${pName} from ${fromAlg} to ${toAlg} on its own turn.`,
      evalAfter: { cp: engine.evaluate() * engine.turn, mate: null },
    };
  }

  return null;
}
