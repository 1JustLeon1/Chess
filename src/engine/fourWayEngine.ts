import type { PieceSymbol } from 'chess.js';
import type {
  AnyPieceSymbol,
  BotId,
  BotMoveResponse,
  BotPredictedPremove,
  EvalScore,
  FourWayColor,
  FourWayStanding,
  GameModifierId,
  MoveClassification,
} from '../types/chess.ts';
import { FOURWAY_INITIAL_FEN } from '../data/variants.ts';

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

const SEAT_CHAR: FourWayColor[] = ['w', 'l', 'b', 'd'];
const CHAR_TO_SEAT: Record<string, number> = { w: 0, l: 1, b: 2, d: 3 };
const TYPE_TO_CHAR = ['', 'P', 'N', 'B', 'R', 'Q', 'K'];
const TYPE_TO_SYM: Array<PieceSymbol | ''> = ['', 'p', 'n', 'b', 'r', 'q', 'k'];
const CHAR_TO_TYPE: Record<string, number> = {
  P: 1, N: 2, B: 3, R: 4, Q: 5, K: 6,
  p: 1, n: 2, b: 3, r: 4, q: 5, k: 6,
};

export const FW_PIECE_POINTS = [0, 1, 3, 5, 5, 9, 20];
export const FW_PIECE_CP = [0, 100, 320, 345, 515, 930, 20000];

const KNIGHT_OFFS: ReadonlyArray<[number, number]> = [
  [-2, -1], [-2, 1], [-1, -2], [-1, 2],
  [1, -2], [1, 2], [2, -1], [2, 1],
];
const BISHOP_DIRS: ReadonlyArray<[number, number]> = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
const ROOK_DIRS: ReadonlyArray<[number, number]> = [[-1, 0], [1, 0], [0, -1], [0, 1]];
const QUEEN_DIRS: ReadonlyArray<[number, number]> = [...BISHOP_DIRS, ...ROOK_DIRS];

/** Forward step, start line, 8th-rank promotion line, and diagonal capture vectors per seat (0=w, 1=l, 2=b, 3=d) */
const PAWN_SPEC: ReadonlyArray<{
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

interface CastleDef {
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

const CASTLE_DEFS: ReadonlyArray<[CastleDef, CastleDef]> = [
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

export class FourWayEngine {
  public board = new Int8Array(196);
  public turn = 0; // 0=w, 1=l, 2=b, 3=d
  public castling = 0xff;
  public ep: FourWayEpEntry[] = [];
  public eliminated: [boolean, boolean, boolean, boolean] = [false, false, false, false];
  public scores: [number, number, number, number] = [0, 0, 0, 0];
  public halfmove = 0;
  public fullmove = 1;
  public kingSq: [number, number, number, number] = [-1, -1, -1, -1];
  public modifiers: GameModifierId[] = [];
  public historyFens: string[] = [];

  public isCaptureKing(): boolean {
    return this.modifiers.includes('capture-king');
  }
  private isPawnBackward(): boolean {
    return this.modifiers.includes('pawn-backward');
  }
  private isNoPromotion(): boolean {
    return this.modifiers.includes('no-promotion');
  }
  private isRandomPromotion(): boolean {
    return this.modifiers.includes('random-promotion');
  }
  private maxSlideRange(): number {
    return this.modifiers.includes('max-range-3') ? 3 : 13;
  }

  public snapshot(): FourWaySnapshot {
    return {
      board: new Int8Array(this.board),
      turn: this.turn,
      castling: this.castling,
      ep: this.ep.map((e) => ({ ...e })),
      eliminated: [...this.eliminated] as [boolean, boolean, boolean, boolean],
      scores: [...this.scores] as [number, number, number, number],
      halfmove: this.halfmove,
      fullmove: this.fullmove,
      kingSq: [...this.kingSq] as [number, number, number, number],
    };
  }

  public restore(s: FourWaySnapshot): void {
    this.board.set(s.board);
    this.turn = s.turn;
    this.castling = s.castling;
    this.ep = s.ep.map((e) => ({ ...e }));
    this.eliminated = [...s.eliminated] as [boolean, boolean, boolean, boolean];
    this.scores = [...s.scores] as [number, number, number, number];
    this.halfmove = s.halfmove;
    this.fullmove = s.fullmove;
    this.kingSq = [...s.kingSq] as [number, number, number, number];
  }

  public loadFen(fen: string = FOURWAY_INITIAL_FEN, modifiers: GameModifierId[] = [], historyFens?: string[]): void {
    this.modifiers = modifiers;
    this.historyFens = historyFens ?? [];
    this.board.fill(FW_EMPTY);
    this.kingSq = [-1, -1, -1, -1];
    this.ep = [];
    this.eliminated = [false, false, false, false];
    this.scores = [0, 0, 0, 0];

    const parts = fen.trim().split(/\s+/);
    const ranks = (parts[0] || '').split('/');
    for (let r = 0; r < 14 && r < ranks.length; r++) {
      const tokens = ranks[r].split(',');
      let c = 0;
      for (const tok of tokens) {
        if (!tok) continue;
        if (/^\d+$/.test(tok)) {
          c += parseInt(tok, 10);
        } else if (tok.length === 2) {
          const seat = CHAR_TO_SEAT[tok[0]];
          const type = CHAR_TO_TYPE[tok[1]];
          if (seat !== undefined && type !== undefined && c < 14) {
            const sq = r * 14 + c;
            this.board[sq] = fwMakePiece(seat, type);
            if (type === FW_KING) this.kingSq[seat] = sq;
          }
          c++;
        }
      }
    }

    this.turn = CHAR_TO_SEAT[parts[1] ?? 'w'] ?? 0;

    // Castling
    this.castling = 0;
    const castleStr = parts[2] ?? '-';
    if (castleStr !== '-') {
      for (let s = 0; s < 4; s++) {
        for (const def of CASTLE_DEFS[s]) {
          if (castleStr.includes(def.token)) this.castling |= def.bit;
        }
      }
    }

    // En passant targets: sq:victimSq:owner,...
    const epStr = parts[3] ?? '-';
    if (epStr !== '-') {
      for (const item of epStr.split(',')) {
        const [sqAlg, vicAlg, ownCh] = item.split(':');
        const sq = fwAlgToSq(sqAlg);
        const victimSq = fwAlgToSq(vicAlg);
        const owner = CHAR_TO_SEAT[ownCh];
        if (sq >= 0 && victimSq >= 0 && owner !== undefined) {
          this.ep.push({ sq, victimSq, owner });
        }
      }
    }

    // Eliminated seats
    const elimStr = parts[4] ?? '-';
    if (elimStr !== '-') {
      for (const ch of elimStr) {
        const s = CHAR_TO_SEAT[ch];
        if (s !== undefined) this.eliminated[s] = true;
      }
    }

    // Scores
    const scoreStr = parts[5] ?? '0,0,0,0';
    const scParts = scoreStr.split(',').map((n) => parseInt(n, 10) || 0);
    for (let s = 0; s < 4; s++) {
      this.scores[s] = scParts[s] ?? 0;
    }

    this.halfmove = parseInt(parts[6] ?? '0', 10) || 0;
    this.fullmove = parseInt(parts[7] ?? '1', 10) || 1;
  }

  public toFen(): string {
    const rankStrs: string[] = [];
    for (let r = 0; r < 14; r++) {
      const tokens: string[] = [];
      let emptyRun = 0;
      for (let c = 0; c < 14; c++) {
        const cell = this.board[r * 14 + c];
        if (cell === FW_EMPTY) {
          emptyRun++;
        } else {
          if (emptyRun > 0) {
            tokens.push(String(emptyRun));
            emptyRun = 0;
          }
          tokens.push(`${SEAT_CHAR[fwSeatOf(cell)]}${TYPE_TO_CHAR[fwTypeOf(cell)]}`);
        }
      }
      if (emptyRun > 0) tokens.push(String(emptyRun));
      rankStrs.push(tokens.join(','));
    }

    let castleStr = '';
    for (let s = 0; s < 4; s++) {
      for (const def of CASTLE_DEFS[s]) {
        if (this.castling & def.bit) castleStr += def.token;
      }
    }
    if (!castleStr) castleStr = '-';

    const epStr =
      this.ep.length > 0
        ? this.ep.map((e) => `${fwSqToAlg(e.sq)}:${fwSqToAlg(e.victimSq)}:${SEAT_CHAR[e.owner]}`).join(',')
        : '-';

    let elimStr = '';
    for (let s = 0; s < 4; s++) {
      if (this.eliminated[s]) elimStr += SEAT_CHAR[s];
    }
    if (!elimStr) elimStr = '-';

    const scoreStr = this.scores.join(',');
    return `${rankStrs.join('/')} ${SEAT_CHAR[this.turn]} ${castleStr} ${epStr} ${elimStr} ${scoreStr} ${this.halfmove} ${this.fullmove}`;
  }

  public getAliveSeats(): number[] {
    const out: number[] = [];
    for (let s = 0; s < 4; s++) {
      if (!this.eliminated[s]) out.push(s);
    }
    return out;
  }

  public nextAliveSeat(fromSeat: number): number {
    for (let i = 1; i <= 4; i++) {
      const cand = (fromSeat + i) % 4;
      if (!this.eliminated[cand]) return cand;
    }
    return fromSeat;
  }

  /** True if `sq` is attacked by `attackerSeat` (only if that seat is alive) */
  public isSquareAttackedBy(sq: number, attackerSeat: number): boolean {
    if (this.eliminated[attackerSeat]) return false;
    const r = Math.floor(sq / 14);
    const c = sq % 14;
    const maxR = this.maxSlideRange();

    // 1. Knights
    const nPiece = fwMakePiece(attackerSeat, FW_KNIGHT);
    for (let i = 0; i < 8; i++) {
      const nr = r + KNIGHT_OFFS[i][0];
      const nc = c + KNIGHT_OFFS[i][1];
      if (isFourWayPlayable(nr, nc) && this.board[nr * 14 + nc] === nPiece) return true;
    }

    // 2. Pawns (reverse lookup from target sq using attacker's capture vectors)
    const pPiece = fwMakePiece(attackerSeat, FW_PAWN);
    const spec = PAWN_SPEC[attackerSeat];
    for (let i = 0; i < spec.caps.length; i++) {
      const pr = r - spec.caps[i][0];
      const pc = c - spec.caps[i][1];
      if (isFourWayPlayable(pr, pc) && this.board[pr * 14 + pc] === pPiece) return true;
    }

    // 3. King
    const kPiece = fwMakePiece(attackerSeat, FW_KING);
    for (let i = 0; i < 8; i++) {
      const kr = r + QUEEN_DIRS[i][0];
      const kc = c + QUEEN_DIRS[i][1];
      if (isFourWayPlayable(kr, kc) && this.board[kr * 14 + kc] === kPiece) return true;
    }

    // 4. Diagonal sliders (Bishop / Queen)
    const bPiece = fwMakePiece(attackerSeat, FW_BISHOP);
    const qPiece = fwMakePiece(attackerSeat, FW_QUEEN);
    for (let i = 0; i < 4; i++) {
      const dr = BISHOP_DIRS[i][0];
      const dc = BISHOP_DIRS[i][1];
      for (let step = 1; step <= maxR; step++) {
        const nr = r + dr * step;
        const nc = c + dc * step;
        if (!isFourWayPlayable(nr, nc)) break;
        const cell = this.board[nr * 14 + nc];
        if (cell !== FW_EMPTY) {
          if (cell === bPiece || cell === qPiece) return true;
          break;
        }
      }
    }

    // 5. Orthogonal sliders (Rook / Queen)
    const rPiece = fwMakePiece(attackerSeat, FW_ROOK);
    for (let i = 0; i < 4; i++) {
      const dr = ROOK_DIRS[i][0];
      const dc = ROOK_DIRS[i][1];
      for (let step = 1; step <= maxR; step++) {
        const nr = r + dr * step;
        const nc = c + dc * step;
        if (!isFourWayPlayable(nr, nc)) break;
        const cell = this.board[nr * 14 + nc];
        if (cell !== FW_EMPTY) {
          if (cell === rPiece || cell === qPiece) return true;
          break;
        }
      }
    }

    return false;
  }

  /** Returns the attacking seat index if `sq` is attacked by any active opponent of `defenderSeat`, else -1 */
  public getOpponentAttacker(sq: number, defenderSeat: number): number {
    for (let i = 1; i <= 3; i++) {
      const opp = (defenderSeat + i) % 4;
      if (!this.eliminated[opp] && this.isSquareAttackedBy(sq, opp)) {
        return opp;
      }
    }
    return -1;
  }

  public isSquareAttackedByAnyOpponent(sq: number, defenderSeat: number): boolean {
    return this.getOpponentAttacker(sq, defenderSeat) !== -1;
  }

  public isInCheck(seat: number): boolean {
    if (this.eliminated[seat]) return false;
    const kSq = this.kingSq[seat];
    if (kSq < 0) return false;
    return this.isSquareAttackedByAnyOpponent(kSq, seat);
  }

  /** Lowest value (in cp) of an active piece from `attackerSeat` attacking `sq`, or 0 if none */
  public lowestAttackerCp(sq: number, attackerSeat: number): number {
    if (this.eliminated[attackerSeat]) return 0;
    const r = Math.floor(sq / 14);
    const c = sq % 14;
    const maxR = this.maxSlideRange();

    // Pawn
    const pPiece = fwMakePiece(attackerSeat, FW_PAWN);
    const spec = PAWN_SPEC[attackerSeat];
    for (const [dr, dc] of spec.caps) {
      const pr = r - dr;
      const pc = c - dc;
      if (isFourWayPlayable(pr, pc) && this.board[pr * 14 + pc] === pPiece) return FW_PIECE_CP[FW_PAWN];
    }

    // Knight
    const nPiece = fwMakePiece(attackerSeat, FW_KNIGHT);
    for (const [dr, dc] of KNIGHT_OFFS) {
      const nr = r + dr;
      const nc = c + dc;
      if (isFourWayPlayable(nr, nc) && this.board[nr * 14 + nc] === nPiece) return FW_PIECE_CP[FW_KNIGHT];
    }

    // Bishop
    const bPiece = fwMakePiece(attackerSeat, FW_BISHOP);
    const qPiece = fwMakePiece(attackerSeat, FW_QUEEN);
    let qFound = false;
    for (const [dr, dc] of BISHOP_DIRS) {
      for (let step = 1; step <= maxR; step++) {
        const nr = r + dr * step;
        const nc = c + dc * step;
        if (!isFourWayPlayable(nr, nc)) break;
        const cell = this.board[nr * 14 + nc];
        if (cell !== FW_EMPTY) {
          if (cell === bPiece) return FW_PIECE_CP[FW_BISHOP];
          if (cell === qPiece) qFound = true;
          break;
        }
      }
    }

    // Rook
    const rPiece = fwMakePiece(attackerSeat, FW_ROOK);
    for (const [dr, dc] of ROOK_DIRS) {
      for (let step = 1; step <= maxR; step++) {
        const nr = r + dr * step;
        const nc = c + dc * step;
        if (!isFourWayPlayable(nr, nc)) break;
        const cell = this.board[nr * 14 + nc];
        if (cell !== FW_EMPTY) {
          if (cell === rPiece) return FW_PIECE_CP[FW_ROOK];
          if (cell === qPiece) qFound = true;
          break;
        }
      }
    }

    if (qFound) return FW_PIECE_CP[FW_QUEEN];

    // King
    const kPiece = fwMakePiece(attackerSeat, FW_KING);
    for (const [dr, dc] of QUEEN_DIRS) {
      const kr = r + dr;
      const kc = c + dc;
      if (isFourWayPlayable(kr, kc) && this.board[kr * 14 + kc] === kPiece) return FW_PIECE_CP[FW_KING];
    }

    return 0;
  }

  public generatePseudoMoves(seat: number = this.turn): FourWayMove[] {
    const moves: FourWayMove[] = [];
    if (this.eliminated[seat]) return moves;

    const maxR = this.maxSlideRange();
    const spec = PAWN_SPEC[seat];
    const noPromo = this.isNoPromotion();
    const randPromo = this.isRandomPromotion();
    const pawnBack = this.isPawnBackward();

    const pushPawnMove = (from: number, to: number, isCapture: boolean, isDoublePush = false, isEp = false, epVictimSq = -1) => {
      const tr = Math.floor(to / 14);
      const tc = to % 14;
      if (!noPromo && spec.isPromo(tr, tc)) {
        const promos = randPromo ? [FW_QUEEN] : [FW_QUEEN, FW_ROOK, FW_BISHOP, FW_KNIGHT];
        for (const promo of promos) {
          moves.push({
            from, to, promo, isCapture, isEp, epVictimSq,
            isCastle: false, castleRookFrom: -1, castleRookTo: -1, isDoublePush: false,
          });
        }
      } else {
        moves.push({
          from, to, promo: 0, isCapture, isEp, epVictimSq,
          isCastle: false, castleRookFrom: -1, castleRookTo: -1, isDoublePush,
        });
      }
    };

    for (let sq = 0; sq < 196; sq++) {
      const cell = this.board[sq];
      if (cell === FW_EMPTY || fwSeatOf(cell) !== seat) continue;

      const r = Math.floor(sq / 14);
      const c = sq % 14;
      const type = fwTypeOf(cell);

      if (type === FW_PAWN) {
        // 1-step forward
        const fr = r + spec.dr;
        const fc = c + spec.dc;
        if (isFourWayPlayable(fr, fc)) {
          const fSq = fr * 14 + fc;
          if (this.board[fSq] === FW_EMPTY) {
            pushPawnMove(sq, fSq, false, false);
            // 2-step from start line
            if (spec.isStart(r, c)) {
              const f2r = r + spec.dr * 2;
              const f2c = c + spec.dc * 2;
              if (isFourWayPlayable(f2r, f2c)) {
                const f2Sq = f2r * 14 + f2c;
                if (this.board[f2Sq] === FW_EMPTY) {
                  pushPawnMove(sq, f2Sq, false, true);
                }
              }
            }
          }
        }

        // Optional Reverse Pawns modifier
        if (pawnBack) {
          const br = r - spec.dr;
          const bc = c - spec.dc;
          if (isFourWayPlayable(br, bc)) {
            const bSq = br * 14 + bc;
            if (this.board[bSq] === FW_EMPTY) {
              moves.push({
                from: sq, to: bSq, promo: 0, isCapture: false, isEp: false, epVictimSq: -1,
                isCastle: false, castleRookFrom: -1, castleRookTo: -1, isDoublePush: false,
              });
            }
          }
        }

        // Diagonal captures + En Passant
        for (const [cdr, cdc] of spec.caps) {
          const cr = r + cdr;
          const cc = c + cdc;
          if (!isFourWayPlayable(cr, cc)) continue;
          const cSq = cr * 14 + cc;
          const target = this.board[cSq];
          if (target !== FW_EMPTY && fwSeatOf(target) !== seat) {
            pushPawnMove(sq, cSq, true, false);
          } else if (target === FW_EMPTY && this.ep.length > 0) {
            for (const e of this.ep) {
              if (e.sq === cSq && e.owner !== seat && !this.eliminated[e.owner]) {
                const vic = this.board[e.victimSq];
                if (vic !== FW_EMPTY && fwSeatOf(vic) === e.owner && fwTypeOf(vic) === FW_PAWN) {
                  pushPawnMove(sq, cSq, true, false, true, e.victimSq);
                }
              }
            }
          }
        }
      } else if (type === FW_KNIGHT) {
        for (const [dr, dc] of KNIGHT_OFFS) {
          const nr = r + dr;
          const nc = c + dc;
          if (!isFourWayPlayable(nr, nc)) continue;
          const nSq = nr * 14 + nc;
          const target = this.board[nSq];
          if (target === FW_EMPTY || fwSeatOf(target) !== seat) {
            moves.push({
              from: sq, to: nSq, promo: 0, isCapture: target !== FW_EMPTY,
              isEp: false, epVictimSq: -1, isCastle: false, castleRookFrom: -1, castleRookTo: -1, isDoublePush: false,
            });
          }
        }
      } else if (type === FW_BISHOP || type === FW_ROOK || type === FW_QUEEN) {
        const dirs = type === FW_BISHOP ? BISHOP_DIRS : type === FW_ROOK ? ROOK_DIRS : QUEEN_DIRS;
        for (const [dr, dc] of dirs) {
          for (let step = 1; step <= maxR; step++) {
            const nr = r + dr * step;
            const nc = c + dc * step;
            if (!isFourWayPlayable(nr, nc)) break;
            const nSq = nr * 14 + nc;
            const target = this.board[nSq];
            if (target === FW_EMPTY) {
              moves.push({
                from: sq, to: nSq, promo: 0, isCapture: false,
                isEp: false, epVictimSq: -1, isCastle: false, castleRookFrom: -1, castleRookTo: -1, isDoublePush: false,
              });
            } else {
              if (fwSeatOf(target) !== seat) {
                moves.push({
                  from: sq, to: nSq, promo: 0, isCapture: true,
                  isEp: false, epVictimSq: -1, isCastle: false, castleRookFrom: -1, castleRookTo: -1, isDoublePush: false,
                });
              }
              break;
            }
          }
        }
      } else if (type === FW_KING) {
        for (const [dr, dc] of QUEEN_DIRS) {
          const nr = r + dr;
          const nc = c + dc;
          if (!isFourWayPlayable(nr, nc)) continue;
          const nSq = nr * 14 + nc;
          const target = this.board[nSq];
          if (target === FW_EMPTY || fwSeatOf(target) !== seat) {
            moves.push({
              from: sq, to: nSq, promo: 0, isCapture: target !== FW_EMPTY,
              isEp: false, epVictimSq: -1, isCastle: false, castleRookFrom: -1, castleRookTo: -1, isDoublePush: false,
            });
          }
        }

        // Castling (both short and long for this seat)
        const rookPiece = fwMakePiece(seat, FW_ROOK);
        for (const def of CASTLE_DEFS[seat]) {
          if ((this.castling & def.bit) === 0) continue;
          if (sq !== def.kingFrom) continue;
          if (this.board[def.rookFrom] !== rookPiece) continue;
          let pathClear = true;
          for (const esq of def.emptySqs) {
            if (this.board[esq] !== FW_EMPTY) {
              pathClear = false;
              break;
            }
          }
          if (!pathClear) continue;

          if (!this.isCaptureKing()) {
            let safe = true;
            for (const ssq of def.safeSqs) {
              if (this.isSquareAttackedByAnyOpponent(ssq, seat)) {
                safe = false;
                break;
              }
            }
            if (!safe) continue;
          }

          moves.push({
            from: def.kingFrom,
            to: def.kingTo,
            promo: 0,
            isCapture: false,
            isEp: false,
            epVictimSq: -1,
            isCastle: true,
            castleRookFrom: def.rookFrom,
            castleRookTo: def.rookTo,
            isDoublePush: false,
          });
        }
      }
    }

    return moves;
  }

  /** Fast legality test for a single pseudo-move (without resolving downstream eliminations) */
  public isMoveLegal(m: FourWayMove, seat: number = this.turn): boolean {
    if (this.isCaptureKing()) return true;

    const moving = this.board[m.from];
    const captured = this.board[m.to];
    const prevKingSq = this.kingSq[seat];
    let epCapPiece = FW_EMPTY;

    this.board[m.from] = FW_EMPTY;
    this.board[m.to] = m.promo ? fwMakePiece(seat, m.promo) : moving;
    if (m.isEp && m.epVictimSq >= 0) {
      epCapPiece = this.board[m.epVictimSq];
      this.board[m.epVictimSq] = FW_EMPTY;
    }
    if (m.isCastle) {
      this.board[m.castleRookTo] = this.board[m.castleRookFrom];
      this.board[m.castleRookFrom] = FW_EMPTY;
    }
    if (fwTypeOf(moving) === FW_KING) {
      this.kingSq[seat] = m.to;
    }

    const illegal = this.isInCheck(seat);

    // Undo
    this.board[m.from] = moving;
    this.board[m.to] = captured;
    if (m.isEp && m.epVictimSq >= 0) {
      this.board[m.epVictimSq] = epCapPiece;
    }
    if (m.isCastle) {
      this.board[m.castleRookFrom] = this.board[m.castleRookTo];
      this.board[m.castleRookTo] = FW_EMPTY;
    }
    this.kingSq[seat] = prevKingSq;

    return !illegal;
  }

  public generateLegalMoves(seat: number = this.turn): FourWayMove[] {
    if (this.eliminated[seat]) return [];
    const pseudo = this.generatePseudoMoves(seat);
    if (this.isCaptureKing()) return pseudo;
    const legal: FourWayMove[] = [];
    for (let i = 0; i < pseudo.length; i++) {
      if (this.isMoveLegal(pseudo[i], seat)) legal.push(pseudo[i]);
    }
    return legal;
  }

  public hasAnyLegalMove(seat: number = this.turn): boolean {
    if (this.eliminated[seat]) return false;
    const pseudo = this.generatePseudoMoves(seat);
    if (this.isCaptureKing()) return pseudo.length > 0;
    for (let i = 0; i < pseudo.length; i++) {
      if (this.isMoveLegal(pseudo[i], seat)) return true;
    }
    return false;
  }

  public clearPlayerArmy(seat: number): void {
    for (let sq = 0; sq < 196; sq++) {
      if (this.board[sq] !== FW_EMPTY && fwSeatOf(this.board[sq]) === seat) {
        this.board[sq] = FW_EMPTY;
      }
    }
    this.kingSq[seat] = -1;
    // Strip castling bits & ep targets of eliminated player
    for (const def of CASTLE_DEFS[seat]) {
      this.castling &= ~def.bit;
    }
    this.ep = this.ep.filter((e) => e.owner !== seat);
  }

  /**
   * Executes a legal move, updates scores, resolves any checkmate/stalemate/king-capture
   * eliminations along the clockwise turn order, and returns the list of newly eliminated seats.
   */
  public applyMove(m: FourWayMove): {
    eliminatedNow: FourWayColor[];
    capturedPiece?: PieceSymbol;
    capturedSeat?: FourWayColor;
    san: string;
  } {
    const seat = this.turn;
    const moving = this.board[m.from];
    const moveType = fwTypeOf(moving);
    const target = m.isEp ? this.board[m.epVictimSq] : this.board[m.to];
    const capType = target !== FW_EMPTY ? fwTypeOf(target) : 0;
    const capSeat = target !== FW_EMPTY ? fwSeatOf(target) : -1;

    // Build readable SAN before mutating board
    let san = '';
    if (m.isCastle) {
      const isShort = m.to === CASTLE_DEFS[seat][0].kingTo;
      san = isShort ? 'O-O' : 'O-O-O';
    } else {
      const prefix = moveType === FW_PAWN ? (m.isCapture ? fwSqToAlg(m.from)[0] : '') : TYPE_TO_CHAR[moveType];
      const capMark = m.isCapture ? 'x' : '';
      const promoMark = m.promo ? `=${TYPE_TO_CHAR[m.promo]}` : '';
      san = `${prefix}${capMark}${fwSqToAlg(m.to)}${promoMark}`;
    }

    // Mutate board
    this.board[m.from] = FW_EMPTY;
    if (m.isEp && m.epVictimSq >= 0) {
      this.board[m.epVictimSq] = FW_EMPTY;
    }
    this.board[m.to] = m.promo ? fwMakePiece(seat, m.promo) : moving;

    if (m.isCastle) {
      this.board[m.castleRookTo] = this.board[m.castleRookFrom];
      this.board[m.castleRookFrom] = FW_EMPTY;
    }

    if (moveType === FW_KING) {
      this.kingSq[seat] = m.to;
      for (const def of CASTLE_DEFS[seat]) this.castling &= ~def.bit;
    }

    // Clear castling rights if a rook moved or was captured
    for (let s = 0; s < 4; s++) {
      for (const def of CASTLE_DEFS[s]) {
        if (m.from === def.rookFrom || m.to === def.rookFrom) {
          this.castling &= ~def.bit;
        }
      }
    }

    // Update en passant table: remove any prior ep belonging to `seat`, add new if double push
    this.ep = this.ep.filter((e) => e.owner !== seat);
    if (m.isDoublePush) {
      const spec = PAWN_SPEC[seat];
      const fr = Math.floor(m.from / 14);
      const fc = m.from % 14;
      const midSq = (fr + spec.dr) * 14 + (fc + spec.dc);
      this.ep.push({ sq: midSq, victimSq: m.to, owner: seat });
    }

    // Award capture points
    const eliminatedNow: FourWayColor[] = [];
    if (capType > 0) {
      this.scores[seat] += FW_PIECE_POINTS[capType];
      if (capType === FW_KING && capSeat >= 0) {
        this.eliminated[capSeat] = true;
        this.clearPlayerArmy(capSeat);
        eliminatedNow.push(SEAT_CHAR[capSeat]);
      }
    }

    this.halfmove = moveType === FW_PAWN || m.isCapture ? 0 : this.halfmove + 1;

    const { checkedAny, matedAny, eliminatedByTurn } = this.finalizeTurnAfterMutation(seat);
    for (const c of eliminatedByTurn) eliminatedNow.push(c);

    if (matedAny) san += '#';
    else if (checkedAny) san += '+';

    return {
      eliminatedNow,
      capturedPiece: capType > 0 ? (TYPE_TO_SYM[capType] as PieceSymbol) : undefined,
      capturedSeat: capSeat >= 0 ? SEAT_CHAR[capSeat] : undefined,
      san,
    };
  }

  /** Reconciles castling rights against current king/rook squares and advances clockwise turn order */
  public sanitizeCastlingRights(): void {
    for (let s = 0; s < 4; s++) {
      for (const def of CASTLE_DEFS[s]) {
        const kOk = this.board[def.kingFrom] === fwMakePiece(s, FW_KING);
        const rOk = this.board[def.rookFrom] === fwMakePiece(s, FW_ROOK);
        if (!kOk || !rOk) {
          this.castling &= ~def.bit;
        }
      }
    }
  }

  public finalizeTurnAfterMutation(moverSeat: number): {
    checkedAny: boolean;
    matedAny: boolean;
    eliminatedByTurn: FourWayColor[];
  } {
    let nextSeat = this.nextAliveSeat(moverSeat);
    let checkedAny = false;
    let matedAny = false;
    const eliminatedByTurn: FourWayColor[] = [];

    for (let guard = 0; guard < 4; guard++) {
      const alive = this.getAliveSeats();
      if (alive.length <= 1) {
        this.turn = alive[0] ?? moverSeat;
        break;
      }

      // Expire any ep belonging to nextSeat when their turn begins
      this.ep = this.ep.filter((e) => e.owner !== nextSeat);

      if (!this.isCaptureKing()) {
        const nextInCheck = this.isInCheck(nextSeat);
        if (nextInCheck) checkedAny = true;
        const hasMove = this.hasAnyLegalMove(nextSeat);
        if (!hasMove) {
          if (nextInCheck) {
            // Checkmated! Award +20 pts to mover, clear army, eliminate seat
            matedAny = true;
            this.scores[moverSeat] += 20;
            this.eliminated[nextSeat] = true;
            this.clearPlayerArmy(nextSeat);
            eliminatedByTurn.push(SEAT_CHAR[nextSeat]);
            nextSeat = this.nextAliveSeat(nextSeat);
            continue;
          } else if (alive.length >= 3) {
            // Stalemated while 3-4 players are active: player is eliminated, others continue
            this.eliminated[nextSeat] = true;
            this.clearPlayerArmy(nextSeat);
            eliminatedByTurn.push(SEAT_CHAR[nextSeat]);
            nextSeat = this.nextAliveSeat(nextSeat);
            continue;
          } else {
            // 2 players left and nextSeat is stalemated -> draw! Stop on nextSeat so gameOver detects stalemate
            this.turn = nextSeat;
            break;
          }
        }
      }

      this.turn = nextSeat;
      break;
    }

    if (this.turn === 0) this.fullmove += 1;
    return { checkedAny, matedAny, eliminatedByTurn };
  }

  public getStandings(): FourWayStanding[] {
    const alive = this.getAliveSeats();
    const raw = [0, 1, 2, 3].map((s) => {
      // Combine points + current material on board for tie-breaking
      let mat = 0;
      if (!this.eliminated[s]) {
        for (let sq = 0; sq < 196; sq++) {
          const cell = this.board[sq];
          if (cell !== FW_EMPTY && fwSeatOf(cell) === s) {
            const t = fwTypeOf(cell);
            if (t !== FW_KING) mat += FW_PIECE_POINTS[t];
          }
        }
      }
      return {
        seat: s,
        color: SEAT_CHAR[s],
        alive: !this.eliminated[s],
        score: this.scores[s],
        tieBreak: mat,
      };
    });

    raw.sort((a, b) => {
      // Last survivor wins rank 1; otherwise alive > eliminated, then higher score, then higher board material
      if (alive.length === 1) {
        if (a.alive !== b.alive) return a.alive ? -1 : 1;
      } else if (a.alive !== b.alive) {
        return a.alive ? -1 : 1;
      }
      if (b.score !== a.score) return b.score - a.score;
      return b.tieBreak - a.tieBreak;
    });

    return raw.map((item, idx) => ({
      color: item.color,
      rank: idx + 1,
      score: item.score,
      alive: item.alive,
    }));
  }

  public checkGameOver(): {
    winner: FourWayColor | 'draw';
    reason: 'checkmate' | 'king-captured' | 'stalemate' | 'fifty-move' | 'insufficient';
    headline: string;
    detail: string;
    standings: FourWayStanding[];
  } | null {
    const alive = this.getAliveSeats();
    const standings = this.getStandings();

    if (alive.length === 1) {
      const winColor = SEAT_CHAR[alive[0]];
      const label = SEAT_LABELS[winColor];
      const reason = this.isCaptureKing() ? 'king-captured' : 'checkmate';
      return {
        winner: winColor,
        reason,
        headline: `${label} wins 4-Way Chess`,
        detail: `${label} is the last King standing with ${this.scores[alive[0]]} pts.`,
        standings,
      };
    }

    if (alive.length === 0) {
      return {
        winner: 'draw',
        reason: 'stalemate',
        headline: 'Draw in 4-Way Chess',
        detail: 'No Kings remain on the board.',
        standings,
      };
    }

    // Stalemate when 2 players remain
    if (!this.isCaptureKing() && !this.hasAnyLegalMove(this.turn)) {
      return {
        winner: 'draw',
        reason: 'stalemate',
        headline: 'Draw by stalemate',
        detail: `${SEAT_LABELS[SEAT_CHAR[this.turn]]} has no legal moves with two players left.`,
        standings,
      };
    }

    // 50-move rule (200 half-moves across 4 players, or 100 when 2 remain)
    const halfLimit = alive.length >= 3 ? 200 : 100;
    if (this.halfmove >= halfLimit) {
      return {
        winner: 'draw',
        reason: 'fifty-move',
        headline: 'Draw by 50-move rule',
        detail: 'No pawn move or capture occurred within the move limit.',
        standings,
      };
    }

    // Insufficient material: only Kings left among all alive players
    let nonKings = 0;
    for (let sq = 0; sq < 196; sq++) {
      const cell = this.board[sq];
      if (cell !== FW_EMPTY && fwTypeOf(cell) !== FW_KING) {
        nonKings++;
        break;
      }
    }
    if (nonKings === 0) {
      return {
        winner: 'draw',
        reason: 'insufficient',
        headline: 'Draw by insufficient material',
        detail: 'Only bare Kings remain on the 4-Way board.',
        standings,
      };
    }

    return null;
  }

  /** Evaluates raw strength (in cp) of a single active seat */
  public evaluateSeatStrength(seat: number): number {
    if (this.eliminated[seat]) return -50000;
    const spec = PAWN_SPEC[seat];
    const nextSeat = this.nextAliveSeat(seat);
    let score = this.scores[seat] * 48; // Real 4PC points carry tangible weight

    for (let sq = 0; sq < 196; sq++) {
      const cell = this.board[sq];
      if (cell === FW_EMPTY || fwSeatOf(cell) !== seat) continue;
      const type = fwTypeOf(cell);
      const r = Math.floor(sq / 14);
      const c = sq % 14;

      if (type !== FW_KING) {
        score += FW_PIECE_CP[type];
      }

      // Positional bonuses tailored for the 14x14 cross board
      const inCenter8 = r >= 3 && r <= 10 && c >= 3 && c <= 10;
      const inCore4 = r >= 5 && r <= 8 && c >= 5 && c <= 8;

      if (type === FW_PAWN) {
        const prog = spec.progress(r, c);
        score += prog * prog * 6; // Accelerates sharply near the 8th-rank promotion line!
        if (inCore4) score += 22;
        else if (inCenter8) score += 8;
      } else if (type === FW_KNIGHT) {
        if (inCore4) score += 42;
        else if (inCenter8) score += 22;
        else score -= 8;
      } else if (type === FW_BISHOP) {
        if (inCore4) score += 34;
        else if (inCenter8) score += 18;
      } else if (type === FW_ROOK) {
        if (inCenter8) score += 14;
      } else if (type === FW_QUEEN) {
        if (inCenter8) score += 16;
      } else if (type === FW_KING) {
        // King safety: reward staying tucked in home wing away from central crossfire
        if (inCore4) score -= 95;
        else if (inCenter8) score -= 42;
        else score += 28;
        // Count friendly pawn/piece shield adjacent to King
        let shield = 0;
        for (const [dr, dc] of QUEEN_DIRS) {
          const sr = r + dr;
          const sc = c + dc;
          if (isFourWayPlayable(sr, sc)) {
            const scell = this.board[sr * 14 + sc];
            if (scell !== FW_EMPTY && fwSeatOf(scell) === seat) {
              shield += fwTypeOf(scell) === FW_PAWN ? 16 : 8;
            }
          }
        }
        score += Math.min(55, shield);
      }

      // Multi-opponent hanging-piece detection (crucial in 4-Way Chess!)
      if (type !== FW_KING) {
        let minEnemyAtk = 99999;
        let attackedByNext = false;
        for (let o = 0; o < 4; o++) {
          if (o === seat || this.eliminated[o]) continue;
          const atk = this.lowestAttackerCp(sq, o);
          if (atk > 0) {
            if (atk < minEnemyAtk) minEnemyAtk = atk;
            if (o === nextSeat) attackedByNext = true;
          }
        }

        if (minEnemyAtk < 99999) {
          const myDef = this.lowestAttackerCp(sq, seat);
          const myVal = FW_PIECE_CP[type];
          const urgency = attackedByNext ? 0.82 : 0.56;
          if (myDef === 0) {
            // Completely undefended piece under enemy attack!
            score -= Math.round(myVal * urgency);
          } else if (minEnemyAtk < myVal) {
            // Attacked by a cheaper enemy piece
            score -= Math.round((myVal - minEnemyAtk + 40) * urgency);
          }
        }
      }
    }

    if (this.isInCheck(seat)) score -= 65;
    return score;
  }

  /** Relative evaluation from `seat`'s perspective against active opponents */
  public evaluateRelative(seat: number): number {
    if (this.eliminated[seat]) return -30000;
    const alive = this.getAliveSeats();
    if (alive.length === 1 && alive[0] === seat) return 30000;

    const myRaw = this.evaluateSeatStrength(seat);
    let maxOpp = -99999;
    let sumOpp = 0;
    let oppCount = 0;
    for (const o of alive) {
      if (o === seat) continue;
      const v = this.evaluateSeatStrength(o);
      if (v > maxOpp) maxOpp = v;
      sumOpp += v;
      oppCount++;
    }
    if (oppCount === 0) return 30000;
    const avgOpp = sumOpp / oppCount;
    return Math.round(myRaw - (maxOpp * 0.62 + avgOpp * 0.38));
  }

  /** Computes 4-player strength shares (summing to 100) + standard EvalScore for the EvalBar */
  public computeEvalScore(): EvalScore {
    const alive = this.getAliveSeats();
    const shares: Record<FourWayColor, number> = { w: 0, l: 0, b: 0, d: 0 };

    if (alive.length === 1) {
      const winner = SEAT_CHAR[alive[0]];
      shares[winner] = 100;
      const cp = winner === 'w' ? 2500 : winner === 'b' ? -2500 : 0;
      return { cp, mate: null, fourWayShares: shares };
    }

    const raws = [0, 1, 2, 3].map((s) => (this.eliminated[s] ? -99999 : this.evaluateSeatStrength(s)));
    const activeRaws = alive.map((s) => raws[s]);
    const mean = activeRaws.reduce((a, b) => a + b, 0) / Math.max(1, activeRaws.length);

    let expSum = 0;
    const weights = [0, 0, 0, 0];
    for (const s of alive) {
      const diff = Math.max(-1800, Math.min(1800, raws[s] - mean));
      weights[s] = Math.exp(diff / 520);
      expSum += weights[s];
    }

    let running = 0;
    for (let i = 0; i < alive.length; i++) {
      const s = alive[i];
      const pct = i === alive.length - 1 ? Math.max(0, 100 - running) : Math.round((weights[s] / expSum) * 100);
      shares[SEAT_CHAR[s]] = pct;
      running += pct;
    }

    const whiteRel = this.eliminated[0] ? -1200 : Math.max(-1800, Math.min(1800, this.evaluateRelative(0)));
    return { cp: whiteRel, mate: null, fourWayShares: shares };
  }

  /** Counts how many valuable enemy pieces `sq` attacks after moving there (for fork/brilliant heuristics) */
  public countAttackedEnemyPiecesFrom(sq: number, seat: number): { count: number; totalCp: number; hitsKingZone: boolean } {
    const cell = this.board[sq];
    if (cell === FW_EMPTY || fwSeatOf(cell) !== seat) return { count: 0, totalCp: 0, hitsKingZone: false };
    const type = fwTypeOf(cell);
    const r = Math.floor(sq / 14);
    const c = sq % 14;
    const maxR = this.maxSlideRange();
    let count = 0;
    let totalCp = 0;
    let hitsKingZone = false;

    const inspectSq = (tr: number, tc: number) => {
      if (!isFourWayPlayable(tr, tc)) return;
      const tSq = tr * 14 + tc;
      const tCell = this.board[tSq];
      if (tCell !== FW_EMPTY && fwSeatOf(tCell) !== seat && !this.eliminated[fwSeatOf(tCell)]) {
        const tType = fwTypeOf(tCell);
        if (tType >= FW_KNIGHT) {
          count++;
          totalCp += tType === FW_KING ? 900 : FW_PIECE_CP[tType];
        }
        if (tType === FW_KING) hitsKingZone = true;
      }
      for (let o = 0; o < 4; o++) {
        if (o === seat || this.eliminated[o] || this.kingSq[o] < 0) continue;
        const kr = Math.floor(this.kingSq[o] / 14);
        const kc = this.kingSq[o] % 14;
        if (Math.abs(tr - kr) <= 1 && Math.abs(tc - kc) <= 1) {
          hitsKingZone = true;
        }
      }
    };

    if (type === FW_KNIGHT) {
      for (const [dr, dc] of KNIGHT_OFFS) inspectSq(r + dr, c + dc);
    } else if (type === FW_PAWN) {
      for (const [dr, dc] of PAWN_SPEC[seat].caps) inspectSq(r + dr, c + dc);
    } else if (type === FW_KING) {
      for (const [dr, dc] of QUEEN_DIRS) inspectSq(r + dr, c + dc);
    } else {
      const dirs = type === FW_BISHOP ? BISHOP_DIRS : type === FW_ROOK ? ROOK_DIRS : QUEEN_DIRS;
      for (const [dr, dc] of dirs) {
        for (let step = 1; step <= maxR; step++) {
          const tr = r + dr * step;
          const tc = c + dc * step;
          if (!isFourWayPlayable(tr, tc)) break;
          inspectSq(tr, tc);
          if (this.board[tr * 14 + tc] !== FW_EMPTY) break;
        }
      }
    }
    return { count, totalCp, hitsKingZone };
  }

  /**
   * 4-Player Paranoid Tactical Search:
   * Evaluates candidate moves for `rootSeat` by looking ahead at the immediate next opponent's
   * sharpest tactical response (capture / check / mate) and full multi-opponent hanging-piece checks.
   */
  public scoreCandidateMoves(
    seat: number = this.turn,
    depth: number = 2,
    personality?: {
      aggression?: number;
      kingHunt?: number;
      pacifist?: number;
      brilliantHunter?: boolean;
      sinisterTrap?: boolean;
      drawSeeker?: boolean;
    },
  ): Array<{
    move: FourWayMove;
    score: number;
    rawScore: number;
    eliminates: number;
    givesCheck: boolean;
    isSacrifice: boolean;
    forkTargets: number;
  }> {
    const legal = this.generateLegalMoves(seat);
    if (legal.length === 0) return [];

    const aliveBefore = this.getAliveSeats().length;
    const baseSnap = this.snapshot();

    // Quick static move ordering score
    const quickScore = (m: FourWayMove): number => {
      let s = 0;
      const movedType = fwTypeOf(this.board[m.from]);
      if (m.isCapture) {
        const capCell = m.isEp ? this.board[m.epVictimSq] : this.board[m.to];
        const capType = capCell !== FW_EMPTY ? fwTypeOf(capCell) : FW_PAWN;
        s += FW_PIECE_CP[capType] * 10 - FW_PIECE_CP[movedType];
      }
      if (m.promo) s += FW_PIECE_CP[m.promo] * 8;
      if (m.isCastle) s += 380;
      const tr = Math.floor(m.to / 14);
      const tc = m.to % 14;
      if (tr >= 5 && tr <= 8 && tc >= 5 && tc <= 8) s += 55;
      else if (tr >= 3 && tr <= 10 && tc >= 3 && tc <= 10) s += 25;
      return s;
    };

    const ordered = [...legal].sort((a, b) => quickScore(b) - quickScore(a));
    const results: Array<{
      move: FourWayMove;
      score: number;
      rawScore: number;
      eliminates: number;
      givesCheck: boolean;
      isSacrifice: boolean;
      forkTargets: number;
    }> = [];
    const startMs = performance.now();
    const timeBudgetMs = depth >= 2 ? 150 : 55;

    for (let i = 0; i < ordered.length; i++) {
      const m = ordered[i];
      const movedType = fwTypeOf(this.board[m.from]);
      const capCell = m.isCapture ? (m.isEp ? this.board[m.epVictimSq] : this.board[m.to]) : FW_EMPTY;
      const capType = capCell !== FW_EMPTY ? fwTypeOf(capCell) : 0;

      const applied = this.applyMove(m);
      const eliminates = applied.eliminatedNow.length;
      const givesCheck = applied.san.endsWith('+') || applied.san.endsWith('#');
      const landingAttacked = this.isSquareAttackedByAnyOpponent(m.to, seat);
      const netStaticOffer = FW_PIECE_CP[movedType] - (capType > 0 ? FW_PIECE_CP[capType] : 0);
      let isSacrifice = false;
      if (movedType >= FW_KNIGHT && movedType !== FW_KING && landingAttacked && netStaticOffer >= 200) {
        // Verify an opponent can actually LEGALLY capture the offered piece (not blocked by check or pin)
        if (this.turn !== seat) {
          const nextOppLegal = this.generateLegalMoves(this.turn);
          isSacrifice = nextOppLegal.some((om) => om.to === m.to && om.isCapture);
        }
      }
      const threats = this.countAttackedEnemyPiecesFrom(m.to, seat);

      let rawScore: number;
      const aliveAfter = this.getAliveSeats();
      if (aliveAfter.length === 1 && aliveAfter[0] === seat) {
        rawScore = 40000;
      } else {
        rawScore = this.evaluateRelative(seat);

        // Checkmate elimination is huge in 4-Way Chess
        if (eliminates > 0) rawScore += eliminates * 1850;

        // Avoid needless 1-for-1 equal trades when 3+ players are still alive
        if (m.isCapture && aliveBefore >= 3 && capType > 0 && FW_PIECE_CP[capType] <= FW_PIECE_CP[movedType]) {
          if (landingAttacked) rawScore -= 55;
        }

        // Depth-2 Paranoid Lookahead: check the immediate next active opponent's sharpest reply
        if (depth >= 2 && i < 28 && performance.now() - startMs < timeBudgetMs && this.turn !== seat) {
          const oppSeat = this.turn;
          const oppMoves = this.generateLegalMoves(oppSeat);
          if (oppMoves.length > 0) {
            let worstForMe = rawScore;
            const oppSnap = this.snapshot();
            let checkedCount = 0;

            for (let j = 0; j < oppMoves.length && checkedCount < 14; j++) {
              const om = oppMoves[j];
              const omTarget = om.isEp ? this.board[om.epVictimSq] : this.board[om.to];
              const hitsMe = omTarget !== FW_EMPTY && fwSeatOf(omTarget) === seat;
              if (!hitsMe && !om.promo && !om.isCapture) continue;
              checkedCount++;

              this.applyMove(om);
              const replyEval = this.eliminated[seat] ? -35000 : this.evaluateRelative(seat);
              if (replyEval < worstForMe) worstForMe = replyEval;
              this.restore(oppSnap);
            }

            rawScore = Math.round(rawScore * 0.28 + worstForMe * 0.72);
          }
        }
      }

      let score = rawScore;

      // Personality shaping
      if (personality?.aggression) {
        if (m.isCapture) score += Math.round(32 * personality.aggression);
        if (givesCheck) score += Math.round(52 * personality.aggression);
      }
      if (personality?.kingHunt) {
        if (givesCheck) score += Math.round(75 * personality.kingHunt);
        if (threats.hitsKingZone) score += Math.round(44 * personality.kingHunt);
      }
      if (personality?.brilliantHunter) {
        // Mr. Brilliant hunts multi-target forks, sharp checks, and sound tactical sacrifices!
        if (threats.count >= 2) score += 110 + Math.min(120, Math.round(threats.totalCp * 0.08));
        if (isSacrifice && (givesCheck || threats.count >= 2 || m.isCapture)) score += 135;
        if (eliminates > 0) score += 260;
      }
      if (personality?.sinisterTrap) {
        // The Sinister hunts Queens/Rooks, stalks enemy Kings, and sets venomous tactical bait!
        if (capType === FW_QUEEN || capType === FW_ROOK) score += 110;
        if (threats.hitsKingZone) score += 85;
        if (threats.count >= 2) score += 95;
        if (givesCheck) score += 65;
        if (isSacrifice && threats.hitsKingZone) score += 90;
      }
      if (personality?.pacifist) {
        if (m.isCapture) score -= Math.round(65 * personality.pacifist);
        if (givesCheck) score -= Math.round(55 * personality.pacifist);
        if (m.isCastle) score += 110;
      }
      if (personality?.drawSeeker) {
        // Draw-Fish actively simplifies imbalances and seeks quiet, solid fortress positions
        if (m.isCapture && capType >= FW_ROOK && movedType >= FW_ROOK) score += 65; // Trade heavy pieces!
        if (givesCheck && eliminates === 0) score -= 70;
        if (eliminates > 0) score -= 1200; // Draw-Fish hates knocking players out unless forced
        if (m.isCastle) score += 120;
        if (landingAttacked) score -= 50;
      }

      results.push({
        move: m,
        score,
        rawScore,
        eliminates,
        givesCheck,
        isSacrifice,
        forkTargets: threats.count,
      });
      this.restore(baseSnap);
    }

    results.sort((a, b) => b.score - a.score);
    return results;
  }
}

export const SEAT_LABELS: Record<FourWayColor, string> = {
  w: 'White',
  l: 'Light Grey',
  b: 'Black',
  d: 'Dark Grey',
};

const FW_PIECE_NAMES: Record<number, string> = {
  [FW_PAWN]: 'Pawn',
  [FW_KNIGHT]: 'Knight',
  [FW_BISHOP]: 'Bishop',
  [FW_ROOK]: 'Rook',
  [FW_QUEEN]: 'Queen',
  [FW_KING]: 'King',
};

function fwShuffle<T>(arr: T[]): T[] {
  const out = [...arr];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * Generates an authentic, 100% engine-valid Cheat GPT illegal move on the 14x14 4-Way Cross Board.
 */
export function generateFourWayCheatMove(
  fwEngine: FourWayEngine,
  fen: string,
  modifiers: GameModifierId[] = [],
): Extract<BotMoveResponse, { kind: 'cheat' }> | null {
  fwEngine.loadFen(fen, modifiers);
  const seat = fwEngine.turn;
  if (fwEngine.eliminated[seat]) return null;

  const baseSnap = fwEngine.snapshot();
  const seatLabel = SEAT_LABELS[SEAT_CHAR[seat]];

  const friendly: Array<{ sq: number; r: number; c: number; type: number }> = [];
  const enemies: Array<{ sq: number; r: number; c: number; type: number; owner: number }> = [];
  const empties: Array<{ sq: number; r: number; c: number; isCenter: boolean }> = [];

  for (let r = 0; r < 14; r++) {
    for (let c = 0; c < 14; c++) {
      if (!isFourWayPlayable(r, c)) continue;
      const sq = r * 14 + c;
      const cell = fwEngine.board[sq];
      if (cell === FW_EMPTY) {
        empties.push({ sq, r, c, isCenter: r >= 3 && r <= 10 && c >= 3 && c <= 10 });
      } else {
        const owner = fwSeatOf(cell);
        const type = fwTypeOf(cell);
        if (owner === seat) {
          friendly.push({ sq, r, c, type });
        } else if (!fwEngine.eliminated[owner]) {
          enemies.push({ sq, r, c, type, owner });
        }
      }
    }
  }

  const commitCheatIfSafe = (
    fromSq: number,
    toSq: number,
    pieceType: number,
    sanBase: string,
    comment: string,
    detailed: string,
    mutate: () => void,
  ): Extract<BotMoveResponse, { kind: 'cheat' }> | null => {
    fwEngine.restore(baseSnap);
    mutate();

    // Ensure Cheat GPT didn't delete any active player's King or leave its own King in check
    for (let s = 0; s < 4; s++) {
      if (fwEngine.eliminated[s]) continue;
      let foundKing = -1;
      for (let sq = 0; sq < 196; sq++) {
        if (fwEngine.board[sq] === fwMakePiece(s, FW_KING)) {
          foundKing = sq;
          break;
        }
      }
      if (foundKing < 0) {
        fwEngine.restore(baseSnap);
        return null;
      }
      fwEngine.kingSq[s] = foundKing;
    }

    if (!fwEngine.isCaptureKing() && fwEngine.isInCheck(seat)) {
      fwEngine.restore(baseSnap);
      return null;
    }

    fwEngine.sanitizeCastlingRights();
    fwEngine.ep = fwEngine.ep.filter((e) => e.owner !== seat);
    fwEngine.halfmove = 0;
    const { checkedAny, matedAny } = fwEngine.finalizeTurnAfterMutation(seat);
    const fenAfter = fwEngine.toFen();
    const evalAfter = fwEngine.computeEvalScore();
    const san = `${sanBase}${matedAny ? '#' : checkedAny ? '+' : ''}`;
    const pieceSym = (TYPE_TO_SYM[pieceType] || 'q') as PieceSymbol;

    return {
      kind: 'cheat',
      fenAfter,
      from: fwSqToAlg(fromSq),
      to: fwSqToAlg(toSq),
      san,
      piece: pieceSym,
      comment,
      detailedExplanation: detailed,
      evalAfter,
    };
  };

  const strategies = fwShuffle([
    'summon',
    'summon',
    'move-opponent',
    'move-opponent',
    'knight-as-bishop',
    'teleport',
    'early-promote',
    'friendly-fire',
  ]);

  for (const strat of strategies) {
    if (strat === 'summon') {
      const centerEmpties = fwShuffle(empties.filter((e) => e.isCenter));
      const pool = centerEmpties.length > 0 ? centerEmpties : fwShuffle(empties);
      const summonTypes = fwShuffle([FW_QUEEN, FW_QUEEN, FW_ROOK, FW_KNIGHT]);
      for (const spot of pool.slice(0, 14)) {
        const sType = summonTypes[0];
        const alg = fwSqToAlg(spot.sq);
        const name = FW_PIECE_NAMES[sType];
        const res = commitCheatIfSafe(
          spot.sq,
          spot.sq,
          sType,
          `${TYPE_TO_CHAR[sType]}@${alg}`,
          `Cheat GPT hallucinated a brand-new ${name} onto ${alg}!`,
          `${seatLabel} (Cheat GPT) materialized a ${name} straight onto ${alg} out of thin air — completely ignoring 4-Way Chess rules.`,
          () => {
            fwEngine.board[spot.sq] = fwMakePiece(seat, sType);
          },
        );
        if (res) return res;
      }
    }

    if (strat === 'move-opponent') {
      const victims = fwShuffle(enemies.filter((e) => e.type !== FW_KING));
      const dests = fwShuffle(empties.filter((e) => e.isCenter));
      for (const v of victims.slice(0, 8)) {
        const dest = dests[0];
        if (!dest) break;
        const ownerName = SEAT_LABELS[SEAT_CHAR[v.owner]];
        const fromAlg = fwSqToAlg(v.sq);
        const toAlg = fwSqToAlg(dest.sq);
        const pName = FW_PIECE_NAMES[v.type];
        const res = commitCheatIfSafe(
          v.sq,
          dest.sq,
          v.type,
          `${TYPE_TO_CHAR[v.type] || ''}${toAlg}?!`,
          `Cheat GPT hijacked ${ownerName}'s ${pName} on ${fromAlg} and moved it to ${toAlg}!`,
          `Forgetting which army it controls, ${seatLabel} (Cheat GPT) reached across the 4-Way board and moved ${ownerName}'s ${pName} from ${fromAlg} to ${toAlg} on its own turn.`,
          () => {
            fwEngine.board[dest.sq] = fwEngine.board[v.sq];
            fwEngine.board[v.sq] = FW_EMPTY;
          },
        );
        if (res) return res;
      }
    }

    if (strat === 'knight-as-bishop') {
      const knights = fwShuffle(friendly.filter((p) => p.type === FW_KNIGHT));
      for (const kn of knights) {
        for (const [dr, dc] of fwShuffle([...BISHOP_DIRS])) {
          for (const dist of [2, 3, 4]) {
            const tr = kn.r + dr * dist;
            const tc = kn.c + dc * dist;
            if (!isFourWayPlayable(tr, tc)) continue;
            const tSq = tr * 14 + tc;
            const target = fwEngine.board[tSq];
            if (target !== FW_EMPTY && (fwSeatOf(target) === seat || fwTypeOf(target) === FW_KING)) continue;
            const isCap = target !== FW_EMPTY;
            const fromAlg = fwSqToAlg(kn.sq);
            const toAlg = fwSqToAlg(tSq);
            const capPts = isCap ? FW_PIECE_POINTS[fwTypeOf(target)] : 0;
            const res = commitCheatIfSafe(
              kn.sq,
              tSq,
              FW_KNIGHT,
              `N${isCap ? 'x' : ''}${toAlg}`,
              `Cheat GPT slid its Knight diagonally like a Bishop (${fromAlg}→${toAlg})!`,
              `${seatLabel} (Cheat GPT) decided its Knight on ${fromAlg} is actually a Bishop and glided ${dist} squares diagonally to ${toAlg}.`,
              () => {
                fwEngine.board[tSq] = fwEngine.board[kn.sq];
                fwEngine.board[kn.sq] = FW_EMPTY;
                if (capPts > 0) fwEngine.scores[seat] += capPts;
              },
            );
            if (res) return res;
          }
        }
      }
    }

    if (strat === 'teleport') {
      const movers = fwShuffle(friendly.filter((p) => p.type !== FW_KING && p.type !== FW_PAWN));
      const enemyTargets = fwShuffle(enemies.filter((e) => e.type !== FW_KING && e.type >= FW_KNIGHT));
      const candidateSqs = [
        ...enemyTargets.slice(0, 6).map((e) => e.sq),
        ...fwShuffle(empties.filter((e) => e.isCenter)).slice(0, 6).map((e) => e.sq),
      ];
      for (const m of movers.slice(0, 5)) {
        for (const tSq of candidateSqs) {
          if (tSq === m.sq) continue;
          const dist = Math.abs(Math.floor(tSq / 14) - m.r) + Math.abs((tSq % 14) - m.c);
          if (dist < 4) continue;
          const target = fwEngine.board[tSq];
          if (target !== FW_EMPTY && (fwSeatOf(target) === seat || fwTypeOf(target) === FW_KING)) continue;
          const isCap = target !== FW_EMPTY;
          const capPts = isCap ? FW_PIECE_POINTS[fwTypeOf(target)] : 0;
          const fromAlg = fwSqToAlg(m.sq);
          const toAlg = fwSqToAlg(tSq);
          const pName = FW_PIECE_NAMES[m.type];
          const res = commitCheatIfSafe(
            m.sq,
            tSq,
            m.type,
            `${TYPE_TO_CHAR[m.type]}${isCap ? 'x' : ''}${toAlg}`,
            `Cheat GPT teleported its ${pName} across the 4-Way board (${fromAlg}→${toAlg})!`,
            `Ignoring geometry and every piece in the way, ${seatLabel} (Cheat GPT) warped its ${pName} from ${fromAlg} straight to ${toAlg}${isCap ? ', deleting an opponent piece on arrival' : ''}.`,
            () => {
              fwEngine.board[tSq] = fwEngine.board[m.sq];
              fwEngine.board[m.sq] = FW_EMPTY;
              if (capPts > 0) fwEngine.scores[seat] += capPts;
            },
          );
          if (res) return res;
        }
      }
    }

    if (strat === 'early-promote') {
      const pawns = fwShuffle(friendly.filter((p) => p.type === FW_PAWN));
      for (const p of pawns.slice(0, 6)) {
        const alg = fwSqToAlg(p.sq);
        const res = commitCheatIfSafe(
          p.sq,
          p.sq,
          FW_QUEEN,
          `${alg}=Q`,
          `Cheat GPT promoted its Pawn on ${alg} into a Queen without crossing the board!`,
          `${seatLabel} (Cheat GPT) got impatient waiting for the 8th rank and instantaneously promoted its Pawn on ${alg} into a full Queen in place.`,
          () => {
            fwEngine.board[p.sq] = fwMakePiece(seat, FW_QUEEN);
          },
        );
        if (res) return res;
      }
    }

    if (strat === 'friendly-fire') {
      const hitters = fwShuffle(friendly.filter((p) => p.type !== FW_KING && p.type !== FW_PAWN));
      const ownPawns = fwShuffle(friendly.filter((p) => p.type === FW_PAWN));
      if (hitters.length > 0 && ownPawns.length > 0) {
        const h = hitters[0];
        const p = ownPawns[0];
        const fromAlg = fwSqToAlg(h.sq);
        const toAlg = fwSqToAlg(p.sq);
        const res = commitCheatIfSafe(
          h.sq,
          p.sq,
          h.type,
          `${TYPE_TO_CHAR[h.type]}x${toAlg}`,
          `Cheat GPT captured its OWN Pawn on ${toAlg} with its ${FW_PIECE_NAMES[h.type]}!`,
          `In a bizarre display of friendly fire, ${seatLabel} (Cheat GPT) jumped its ${FW_PIECE_NAMES[h.type]} from ${fromAlg} onto its own Pawn at ${toAlg}.`,
          () => {
            fwEngine.board[p.sq] = fwEngine.board[h.sq];
            fwEngine.board[h.sq] = FW_EMPTY;
          },
        );
        if (res) return res;
      }
    }
  }

  fwEngine.restore(baseSnap);
  return null;
}

/**
 * Selects a move for any of the 13 bot personalities in 4-Way Chess!
 */
export function chooseFourWayBotMove(
  fwEngine: FourWayEngine,
  fen: string,
  botId: BotId,
  modifiers: GameModifierId[] = [],
): BotMoveResponse | null {
  fwEngine.loadFen(fen, modifiers);
  const seat = fwEngine.turn;

  // Cheat GPT breaks the rules in 4-Way Chess!
  if (botId === 'cheat-gpt') {
    const inCheck = fwEngine.isInCheck(seat);
    const cheatChance = fwEngine.fullmove <= 1 ? 0.34 : inCheck ? 0.52 : 0.46;
    if (Math.random() < cheatChance) {
      const cheat = generateFourWayCheatMove(fwEngine, fen, modifiers);
      if (cheat) return cheat;
    }
    fwEngine.loadFen(fen, modifiers);
  }

  const isLowElo = botId === 'elo-100' || botId === 'elo-500' || botId === 'cheat-gpt';
  const depth = isLowElo ? 1 : 2;

  const personality =
    botId === 'mr-brilliant' || botId === 'witty-alien'
      ? { aggression: 1.45, kingHunt: 1.05, brilliantHunter: true }
      : botId === 'the-sinister' || botId === 'mittens'
        ? { aggression: 1.3, kingHunt: 1.65, sinisterTrap: true }
        : botId === 'draw-fish'
          ? { pacifist: 1.5, drawSeeker: true }
          : botId === 'bobby-fischer'
            ? { aggression: 0.75, kingHunt: 0.65 }
            : botId === 'levy-rozman'
              ? { aggression: 0.9, kingHunt: 0.7 }
              : botId === 'hikaru-nakamura'
                ? { aggression: 0.65, kingHunt: 0.5 }
                : undefined;

  const scored = fwEngine.scoreCandidateMoves(seat, depth, personality);
  if (scored.length === 0) return null;

  let chosen = scored[0];

  if (botId === 'worst-fish') {
    // Pick the absolute worst legal move (sorted by raw objective eval so it truly blunders material & king safety!)
    const byWorst = [...scored].sort((a, b) => a.rawScore - b.rawScore);
    const poolSize = Math.min(2, byWorst.length);
    chosen = Math.random() < 0.78 ? byWorst[0] : byWorst[Math.floor(Math.random() * poolSize)];
  } else if (botId === 'draw-fish') {
    // Draw-Fish seeks the quietest, most balanced move (closest to 0 relative eval, avoiding wild swings & knockouts)
    const nonMate = scored.filter((c) => c.eliminates === 0 && c.rawScore > -2500);
    const candidates = nonMate.length > 0 ? nonMate : scored;
    let bestDrawDist = Infinity;
    for (const c of candidates) {
      const dist = Math.abs(c.rawScore) + (c.givesCheck ? 90 : 0) - (c.move.isCastle ? 110 : 0);
      if (dist < bestDrawDist) {
        bestDrawDist = dist;
        chosen = c;
      }
    }
  } else if (botId === 'mr-brilliant' || botId === 'witty-alien') {
    // Prefer flashy sound sacrifices / multi-target forks / knockouts within 95cp of the best objective move
    const bestRaw = Math.max(...scored.map((c) => c.rawScore));
    const flashy = scored.filter(
      (c) =>
        (c.isSacrifice || c.forkTargets >= 2 || c.eliminates > 0) &&
        c.rawScore >= bestRaw - 95,
    );
    chosen = flashy[0] ?? scored[0];
  } else if (botId === 'mittens') {
    // Mittens picks the absolute strongest trapping/choking move with zero mercy
    chosen = scored[0];
  } else if (botId === 'the-sinister') {
    // Prefer venomous checks, King-zone strikes, and top tactical aggression
    const bestScore = scored[0].score;
    const pool = scored.filter((c) => bestScore - c.score <= 25).slice(0, 2);
    chosen = pool[Math.floor(Math.random() * Math.max(1, pool.length))] ?? scored[0];
  } else if (botId === 'cheat-gpt') {
    // When Cheat GPT plays a legal move, it plays loosely like a chaotic ~1050 Elo player
    const bestRaw = Math.max(...scored.map((c) => c.rawScore));
    const pool = scored.filter((c) => bestRaw - c.rawScore <= 260).slice(0, 8);
    chosen = pool[Math.floor(Math.random() * Math.max(1, pool.length))] ?? scored[0];
  } else if (botId === 'elo-100') {
    const pool = scored.slice(0, Math.min(scored.length, Math.max(6, Math.ceil(scored.length * 0.65))));
    chosen = pool[Math.floor(Math.random() * pool.length)];
  } else if (botId === 'elo-500') {
    const pool = scored.slice(0, Math.min(scored.length, Math.max(4, Math.ceil(scored.length * 0.35))));
    chosen = pool[Math.floor(Math.random() * pool.length)];
  } else if (botId === 'elo-1000') {
    const bestScore = scored[0].score;
    const pool = scored.filter((c) => bestScore - c.score <= 220).slice(0, 6);
    chosen = pool[Math.floor(Math.random() * Math.max(1, pool.length))] ?? scored[0];
  } else if (botId === 'elo-1500') {
    const bestScore = scored[0].score;
    const pool = scored.filter((c) => bestScore - c.score <= 110).slice(0, 4);
    chosen = pool[Math.floor(Math.random() * Math.max(1, pool.length))] ?? scored[0];
  } else if (botId === 'elo-2000') {
    const bestScore = scored[0].score;
    const pool = scored.filter((c) => bestScore - c.score <= 45).slice(0, 3);
    chosen = pool[Math.floor(Math.random() * Math.max(1, pool.length))] ?? scored[0];
  } else if (botId === 'elo-2500' || botId === 'bobby-fischer' || botId === 'hikaru-nakamura') {
    const bestScore = scored[0].score;
    const pool = scored.filter((c) => bestScore - c.score <= 18).slice(0, 2);
    chosen = pool[Math.floor(Math.random() * Math.max(1, pool.length))] ?? scored[0];
  } else if (botId === 'levy-rozman') {
    const bestScore = scored[0].score;
    const pool = scored.filter((c) => bestScore - c.score <= 36).slice(0, 3);
    chosen = pool[Math.floor(Math.random() * Math.max(1, pool.length))] ?? scored[0];
  }
  // Stockfish and Magnus Carlsen always take scored[0]

  fwEngine.applyMove(chosen.move);
  const evalAfter = fwEngine.computeEvalScore();

  // Hikaru predictive premove in 4-Way Chess: anticipate the table and queue a 0.1s move
  let predictedPremove: BotPredictedPremove | undefined;
  if (botId === 'hikaru-nakamura' && Math.random() < 0.45 && !fwEngine.eliminated[seat]) {
    const snap = fwEngine.snapshot();
    // Simulate active opponents' quick top moves until it returns to Hikaru's seat
    let lastOppUci = '';
    for (let step = 0; step < 3 && fwEngine.turn !== seat; step++) {
      const oppScored = fwEngine.scoreCandidateMoves(fwEngine.turn, 1);
      if (oppScored.length === 0) break;
      lastOppUci = fwMoveToUci(oppScored[0].move);
      fwEngine.applyMove(oppScored[0].move);
    }
    if (fwEngine.turn === seat && !fwEngine.eliminated[seat]) {
      const myNext = fwEngine.scoreCandidateMoves(seat, 1);
      if (myNext.length > 0) {
        const pm = myNext[0].move;
        predictedPremove = {
          predictedOpponentUci: lastOppUci,
          uci: fwMoveToUci(pm),
          from: fwSqToAlg(pm.from),
          to: fwSqToAlg(pm.to),
          promotion: pm.promo ? (TYPE_TO_SYM[pm.promo] as AnyPieceSymbol) : undefined,
        };
      }
    }
    fwEngine.restore(snap);
  }

  return {
    kind: 'normal',
    uci: fwMoveToUci(chosen.move),
    evalAfter,
    predictedPremove,
  };
}

export interface FourWayMoveAnalysis {
  classification: MoveClassification;
  evalBefore: EvalScore;
  evalAfter: EvalScore;
  bestMoveSan?: string;
  comment: string;
  detailedExplanation: string;
  pvSan?: string[];
}

export function analyzeFourWayMove(
  fwEngine: FourWayEngine,
  fenBefore: string,
  uci: string,
  san: string,
  fenAfter: string,
  modifiers: GameModifierId[] = [],
): FourWayMoveAnalysis {
  fwEngine.loadFen(fenBefore, modifiers);
  const moverSeat = fwEngine.turn;
  const wasInCheckBefore = fwEngine.isInCheck(moverSeat);
  const moverLabel = SEAT_LABELS[SEAT_CHAR[moverSeat]];
  const evalBefore = fwEngine.computeEvalScore();

  const scored = fwEngine.scoreCandidateMoves(moverSeat, 2);
  const best = scored[0];
  const played = scored.find((c) => fwMoveToUci(c.move) === uci);

  // Get SAN of best move
  let bestSan: string | undefined;
  if (best) {
    const snap = fwEngine.snapshot();
    bestSan = fwEngine.applyMove(best.move).san;
    fwEngine.restore(snap);
  }

  fwEngine.loadFen(fenAfter, modifiers);
  const evalAfter = fwEngine.computeEvalScore();

  const bestScore = best?.score ?? 0;
  const playedScore = played?.score ?? bestScore;
  const loss = Math.max(0, bestScore - playedScore);
  const isTopMove = best && fwMoveToUci(best.move) === uci;
  const hasRealChoice = scored.length >= 2;
  const secondScore = scored[1]?.score ?? bestScore;
  const onlyGoodGap = hasRealChoice ? bestScore - secondScore : 0;

  let classification: MoveClassification = 'good';
  if (played && played.eliminates > 0) {
    classification =
      hasRealChoice && (played.eliminates >= 2 || (played.isSacrifice && onlyGoodGap >= 200))
        ? 'brilliant'
        : 'great';
  } else if (
    hasRealChoice &&
    isTopMove &&
    played &&
    played.isSacrifice &&
    !wasInCheckBefore &&
    onlyGoodGap >= 180 &&
    bestScore > -150 &&
    bestScore < 650
  ) {
    classification = 'brilliant';
  } else if (hasRealChoice && isTopMove && onlyGoodGap >= 150) {
    classification = 'great';
  } else if (isTopMove || loss <= 18) {
    classification = 'best';
  } else if (loss <= 55) {
    classification = 'excellent';
  } else if (loss <= 110) {
    classification = 'good';
  } else if (loss <= 200) {
    classification = 'inaccuracy';
  } else if (loss <= 360) {
    classification = 'mistake';
  } else if (best && best.eliminates > 0 && (!played || played.eliminates === 0)) {
    classification = 'miss';
  } else {
    classification = 'blunder';
  }

  let comment = `${san} is a solid 4-Way move for ${moverLabel}.`;
  let detailed = `${moverLabel} played ${san}.`;

  if (played && played.eliminates > 0) {
    comment = `${san} eliminates an opponent (+${played.eliminates * 20} pts)!`;
    detailed = `${moverLabel} delivered checkmate with ${san}, knocking an opponent out of the 4-Way arena and scoring +${played.eliminates * 20} elimination points.`;
  } else if (classification === 'brilliant') {
    comment = `${san} is a brilliant 4-Way strike!`;
    detailed = `${moverLabel} found the standout tactical blow ${san}, outplaying all three opponents by navigating cross-board threats.`;
  } else if (classification === 'great') {
    comment = `${san} is a great find in the 4-player crossfire.`;
    detailed = `${moverLabel} found ${san}, the clearest way to stay ahead while keeping pieces safe from all three opponents.`;
  } else if (classification === 'best') {
    comment = `${san} is the strongest move for ${moverLabel}.`;
    detailed = `${moverLabel} played the engine's top 4-Way choice ${san}, balancing material, center control, and protection against all three opponents.`;
  } else if (classification === 'excellent') {
    comment = `${san} is an excellent move.`;
    detailed = `${moverLabel} played ${san}, staying very close to the optimal line${bestSan && bestSan !== san ? ` (${bestSan})` : ''}.`;
  } else if (classification === 'inaccuracy') {
    comment = `${san} is a slight inaccuracy${bestSan ? `; ${bestSan} was cleaner` : ''}.`;
    detailed = `${moverLabel}'s ${san} loosens coordination in the 4-Way arena.${bestSan ? ` ${bestSan} kept better control and safer pieces.` : ''}`;
  } else if (classification === 'mistake') {
    comment = `${san} is a mistake${bestSan ? ` — ${bestSan} was much stronger` : ''}.`;
    detailed = `${moverLabel} gave opponents tactical counterplay with ${san}.${bestSan ? ` Playing ${bestSan} avoided cross-board threats.` : ''}`;
  } else if (classification === 'miss') {
    comment = `${san} missed a knockout${bestSan ? ` (${bestSan})` : ''}!`;
    detailed = `${moverLabel} played ${san} instead of ${bestSan ?? 'a decisive strike'}, missing an immediate elimination opportunity.`;
  } else if (classification === 'blunder') {
    comment = `${san} blunders into enemy crossfire${bestSan ? ` — ${bestSan} was best` : ''}!`;
    detailed = `${moverLabel}'s ${san} exposes valuable material or King safety to the other players.${bestSan ? ` ${bestSan} kept ${moverLabel} safe.` : ''}`;
  }

  return {
    classification,
    evalBefore,
    evalAfter,
    bestMoveSan: bestSan,
    comment,
    detailedExplanation: detailed,
    pvSan: bestSan ? [bestSan] : undefined,
  };
}
