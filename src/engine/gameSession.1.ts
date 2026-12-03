import type { Color } from 'chess.js';
import type { AnyPieceSymbol, ChessVariant, FourWayColor, GameModifierId, GameOverState } from '../types/chess.ts';
import {
  FW_EMPTY,
  FW_FILES,
  FW_RANKS,
  FourWayEngine,
  fwMoveToUci,
  fwSeatOf,
  fwSeatToColor,
  fwSqToAlg,
  fwTypeOf,
  isFourWayPlayable,
} from './fourWayEngine.ts';
import {
  FastChessEngine,
  EMPTY,
  FLAG_ADJ_CASTLE,
  FLAG_CAPTURE,
  FLAG_CASTLE,
  FLAG_EP,
  FLAG_QCASTLE,
  moveFlags,
  moveFrom,
  movePromo,
  moveTo,
  moveToUci,
  sqToAlg,
  type Standard8x8Variant,
} from './fastEngine.ts';
import { isBigBoardVariant } from '../data/variants.ts';
import {
  BIG_EMPTY,
  BIG_FILES,
  BIG_FLAG_ADJ_CASTLE,
  BIG_FLAG_CAPTURE,
  BIG_FLAG_CASTLE,
  BIG_FLAG_EP,
  BIG_FLAG_QCASTLE,
  BIG_RANKS_16,
  BIG_RANKS_8,
  BigBoardEngine,
  bigMoveFlags,
  bigMoveFrom,
  bigMovePromo,
  bigMoveTo,
  bigMoveToUci,
  bigSqToAlg,
} from './bigBoardEngine.ts';
import {
  TH_EMPTY,
  TH_FILES,
  TH_RANKS,
  TinyhouseEngine,
  thMoveFrom,
  thMoveIsCapture,
  thMoveIsDrop,
  thMovePromo,
  thMoveTo,
  thMoveToUci,
  thSqToAlg,
} from './tinyhouseEngine.ts';

export const FILES_8 = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] as const;
export const RANKS_8 = ['8', '7', '6', '5', '4', '3', '2', '1'] as const;

export const PIECE_8_MAP: AnyPieceSymbol[] = ['p', 'p', 'n', 'b', 'r', 'q', 'k'];
export const PIECE_TH_MAP: AnyPieceSymbol[] = ['p', 'p', 'f', 'w', 'u', 'k'];

export const PROMO_CHAR_UPPER: Record<number, string> = {
  2: 'N',
  3: 'B',
  4: 'R',
  5: 'Q',
};

export const TH_PROMO_CHAR_UPPER: Record<number, string> = {
  2: 'F',
  3: 'W',
  4: 'U',
};

export interface BoardCellView {
  type: AnyPieceSymbol;
  color: Color;
  /** True 4-Way Chess seat color ('w' | 'l' | 'b' | 'd') when variant === 'fourway' */
  fourWayColor?: FourWayColor;
  square: string;
}

export interface ParsedVariantBoard {
  size: 4 | 8 | 14 | 16;
  cols: number;
  rows: number;
  files: readonly string[];
  ranks: readonly string[];
  grid: Array<Array<BoardCellView | null>>;
  turn: Color;
  fourWayTurn?: FourWayColor;
  fourWayEliminated?: Record<FourWayColor, boolean>;
  fourWayScores?: Record<FourWayColor, number>;
  inCheck: boolean;
  checkedKingSquare: string | null;
  /** All attacked royal squares (King + Royal Queen when queen-is-royal is active) */
  attackedRoyalSquares: string[];
  pockets: { w: AnyPieceSymbol[]; b: AnyPieceSymbol[] };
}

export interface VariantLegalMove {
  uci: string;
  from: string; // square like 'e2' or 'drop:w'
  to: string; // destination square like 'e4' (or rook square for Fischer / Swap castling)
  /** Alternate visual click target for Chess960 castling (e.g. g1/c1 in addition to clicking rook) */
  castleKingTarget?: string;
  san: string;
  piece: AnyPieceSymbol;
  captured?: AnyPieceSymbol;
  promotion?: AnyPieceSymbol;
  isDrop?: boolean;
  isCastle?: boolean;
  isAdjCastle?: boolean;
  movedOpponentPiece?: boolean;
  isRandomPromo?: boolean;
  isBishopPromo?: boolean;
}

export interface AppliedVariantMove {
  fenAfter: string;
  move: VariantLegalMove;
  inCheckAfter: boolean;
  nextSubMovesLeft: number;
  coinFlipExtraTurn: boolean;
  randomPromotedTo?: AnyPieceSymbol;
  eliminatedPlayers?: FourWayColor[];
}

// Reusable scratch engine instances for synchronous UI queries (fast, zero allocations)
export const ui8Engine = new FastChessEngine();
export const uiThEngine = new TinyhouseEngine();
export const uiBigEngine = new BigBoardEngine();
export const uiFwEngine = new FourWayEngine();

export function simplifyVariantFen(fen: string, variant: ChessVariant): string {
  const parts = fen.trim().split(/\s+/);
  if (variant === 'tinyhouse') {
    return `${parts[0] ?? ''} ${parts[1] ?? 'w'}`;
  }
  if (variant === 'fourway') {
    return `${parts[0] ?? ''} ${parts[1] ?? 'w'} ${parts[4] ?? '-'}`;
  }
  return parts.slice(0, 4).join(' ');
}

export function getTurnFromFen(fen: string): Color {
  const parts = fen.trim().split(/\s+/);
  return parts[1] === 'b' ? 'b' : 'w';
}

export function getFourWayTurnFromFen(fen: string): FourWayColor {
  const parts = fen.trim().split(/\s+/);
  const t = parts[1];
  if (t === 'w' || t === 'l' || t === 'b' || t === 'd') return t;
  return 'w';
}

export function setFenTurn(fen: string, turn: Color): string {
  const parts = fen.trim().split(/\s+/);
  parts[1] = turn;
  return parts.join(' ');
}

export function parseVariantBoard(
  fen: string,
  variant: ChessVariant,
  modifiers: GameModifierId[] = [],
): ParsedVariantBoard {
  if (variant === 'fourway') {
    uiFwEngine.loadFen(fen, modifiers);
    const grid: Array<Array<BoardCellView | null>> = [];
    for (let r = 0; r < 14; r++) {
      const row: Array<BoardCellView | null> = [];
      for (let c = 0; c < 14; c++) {
        const cell = uiFwEngine.board[r * 14 + c];
        if (!isFourWayPlayable(r, c) || cell === FW_EMPTY) {
          row.push(null);
        } else {
          const fwColor = fwSeatToColor(fwSeatOf(cell));
          row.push({
            type: PIECE_8_MAP[fwTypeOf(cell)],
            color: fwColor === 'w' || fwColor === 'l' ? 'w' : 'b',
            fourWayColor: fwColor,
            square: `${FW_FILES[c]}${FW_RANKS[r]}`,
          });
        }
      }
      grid.push(row);
    }

    const fwTurn = fwSeatToColor(uiFwEngine.turn);
    const attackedRoyals: string[] = [];
    if (!modifiers.includes('capture-king')) {
      for (let s = 0; s < 4; s++) {
        if (!uiFwEngine.eliminated[s] && uiFwEngine.isInCheck(s) && uiFwEngine.kingSq[s] >= 0) {
          attackedRoyals.push(fwSqToAlg(uiFwEngine.kingSq[s]));
        }
      }
    }
    const turnInCheck = !modifiers.includes('capture-king') && uiFwEngine.isInCheck(uiFwEngine.turn);
    const turnKingSq = uiFwEngine.kingSq[uiFwEngine.turn];

    return {
      size: 14,
      cols: 14,
      rows: 14,
      files: FW_FILES,
      ranks: FW_RANKS,
      grid,
      turn: fwTurn === 'w' || fwTurn === 'l' ? 'w' : 'b',
      fourWayTurn: fwTurn,
      fourWayEliminated: {
        w: uiFwEngine.eliminated[0],
        l: uiFwEngine.eliminated[1],
        b: uiFwEngine.eliminated[2],
        d: uiFwEngine.eliminated[3],
      },
      fourWayScores: {
        w: uiFwEngine.scores[0],
        l: uiFwEngine.scores[1],
        b: uiFwEngine.scores[2],
        d: uiFwEngine.scores[3],
      },
      inCheck: turnInCheck,
      checkedKingSquare: turnInCheck && turnKingSq >= 0 ? fwSqToAlg(turnKingSq) : null,
      attackedRoyalSquares: attackedRoyals,
      pockets: { w: [], b: [] },
    };
  }

  if (variant === 'tinyhouse') {
    uiThEngine.loadFen(fen, undefined, modifiers);
    const grid: Array<Array<BoardCellView | null>> = [];
    for (let r = 0; r < 4; r++) {
      const row: Array<BoardCellView | null> = [];
      for (let f = 0; f < 4; f++) {
        const p = uiThEngine.board[(r << 2) | f];
        if (p === TH_EMPTY) {
          row.push(null);
        } else {
          row.push({
            type: PIECE_TH_MAP[Math.abs(p)],
            color: p > 0 ? 'w' : 'b',
            square: `${TH_FILES[f]}${TH_RANKS[r]}`,
          });
        }
      }
      grid.push(row);
    }

    const wPocket: AnyPieceSymbol[] = [];
    const bPocket: AnyPieceSymbol[] = [];
    for (const t of [4, 3, 2, 1]) {
      for (let i = 0; i < uiThEngine.whiteHand[t]; i++) wPocket.push(PIECE_TH_MAP[t]);
      for (let i = 0; i < uiThEngine.blackHand[t]; i++) bPocket.push(PIECE_TH_MAP[t]);
    }

    const turn: Color = uiThEngine.turn === 1 ? 'w' : 'b';
    const inCheck = uiThEngine.isInCheck(uiThEngine.turn);
    const kSq = uiThEngine.turn === 1 ? uiThEngine.wkSq : uiThEngine.bkSq;
    const checkedKingSquare = inCheck && kSq >= 0 ? thSqToAlg(kSq) : null;

    return {
      size: 4,
      cols: 4,
      rows: 4,
      files: TH_FILES,
      ranks: TH_RANKS,
      grid,
      turn,
      inCheck,
      checkedKingSquare,
      attackedRoyalSquares: checkedKingSquare ? [checkedKingSquare] : [],
      pockets: { w: wPocket, b: bPocket },
    };
  }

  if (isBigBoardVariant(variant)) {
    uiBigEngine.loadFen(fen, variant, undefined, modifiers);
    const rows = uiBigEngine.rows;
    const ranks = rows === 16 ? BIG_RANKS_16 : BIG_RANKS_8;
    const grid: Array<Array<BoardCellView | null>> = [];
    for (let r = 0; r < rows; r++) {
      const row: Array<BoardCellView | null> = [];
      for (let f = 0; f < 16; f++) {
        const p = uiBigEngine.board[(r << 4) | f];
        if (p === BIG_EMPTY) {
          row.push(null);
        } else {
          row.push({
            type: PIECE_8_MAP[Math.abs(p)],
            color: p > 0 ? 'w' : 'b',
            square: `${BIG_FILES[f]}${ranks[r]}`,
          });
        }
      }
      grid.push(row);
    }

    const turn: Color = uiBigEngine.turn === 1 ? 'w' : 'b';
    const attackedRoyals = uiBigEngine
      .getAttackedRoyalSquares(uiBigEngine.turn)
      .map((sq) => bigSqToAlg(sq, rows));
    const inCheck = attackedRoyals.length > 0;
    const kSq = uiBigEngine.turn === 1 ? uiBigEngine.wkSq : uiBigEngine.bkSq;
    const checkedKingSquare =
      !uiBigEngine.isNoCheckMode() && !uiBigEngine.modQueenIsRoyal && kSq >= 0 && uiBigEngine.isKingAttacked(uiBigEngine.turn)
        ? bigSqToAlg(kSq, rows)
        : attackedRoyals[0] ?? null;

    return {
      size: 16,
      cols: 16,
      rows,
      files: BIG_FILES,
      ranks,
      grid,
      turn,
      inCheck,
      checkedKingSquare,
      attackedRoyalSquares: attackedRoyals,
      pockets: { w: [], b: [] },
    };
  }

  ui8Engine.loadFen(fen, undefined, variant as Standard8x8Variant, modifiers);
  const grid: Array<Array<BoardCellView | null>> = [];
  for (let r = 0; r < 8; r++) {
    const row: Array<BoardCellView | null> = [];
    for (let f = 0; f < 8; f++) {
      const p = ui8Engine.board[(r << 4) | f];
      if (p === EMPTY) {
        row.push(null);
      } else {
        row.push({
          type: PIECE_8_MAP[Math.abs(p)],
          color: p > 0 ? 'w' : 'b',
          square: `${FILES_8[f]}${RANKS_8[r]}`,
        });
      }
    }
    grid.push(row);
  }

  const turn: Color = ui8Engine.turn === 1 ? 'w' : 'b';
  const attackedRoyals = ui8Engine.getAttackedRoyalSquares(ui8Engine.turn).map(sqToAlg);
  const inCheck = attackedRoyals.length > 0;
  const kSq = ui8Engine.turn === 1 ? ui8Engine.wkSq : ui8Engine.bkSq;
  const checkedKingSquare =
    !ui8Engine.isNoCheckMode() && !modifiers.includes('queen-is-royal') && kSq >= 0 && ui8Engine.isKingAttacked(ui8Engine.turn)
      ? sqToAlg(kSq)
      : attackedRoyals[0] ?? null;

  return {
    size: 8,
    cols: 8,
    rows: 8,
    files: FILES_8,
    ranks: RANKS_8,
    grid,
    turn,
    inCheck,
    checkedKingSquare,
    attackedRoyalSquares: attackedRoyals,
    pockets: { w: [], b: [] },
  };
}

