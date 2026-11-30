import type { Color } from 'chess.js';
import type { AnyPieceSymbol, ChessVariant, FourWayColor, GameModifierId, GameOverState } from '../types/chess';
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
} from './fourWayEngine';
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
} from './fastEngine';
import { isBigBoardVariant } from '../data/variants';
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
} from './bigBoardEngine';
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
} from './tinyhouseEngine';

const FILES_8 = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] as const;
const RANKS_8 = ['8', '7', '6', '5', '4', '3', '2', '1'] as const;

const PIECE_8_MAP: AnyPieceSymbol[] = ['p', 'p', 'n', 'b', 'r', 'q', 'k'];
const PIECE_TH_MAP: AnyPieceSymbol[] = ['p', 'p', 'f', 'w', 'u', 'k'];

const PROMO_CHAR_UPPER: Record<number, string> = {
  2: 'N',
  3: 'B',
  4: 'R',
  5: 'Q',
};

const TH_PROMO_CHAR_UPPER: Record<number, string> = {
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
const ui8Engine = new FastChessEngine();
const uiThEngine = new TinyhouseEngine();
const uiBigEngine = new BigBoardEngine();
const uiFwEngine = new FourWayEngine();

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

function setFenTurn(fen: string, turn: Color): string {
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

export function getVariantLegalMoves(
  fen: string,
  variant: ChessVariant,
  modifiers: GameModifierId[] = [],
  subMovesLeft = 1,
): VariantLegalMove[] {
  const isRandPromo = modifiers.includes('random-promotion');

  if (variant === 'fourway') {
    uiFwEngine.loadFen(fen, modifiers);
    const moves = uiFwEngine.generateLegalMoves();
    return moves.map((m) => {
      const cell = uiFwEngine.board[m.from];
      const piece = PIECE_8_MAP[fwTypeOf(cell)];
      const capCell = m.isEp ? uiFwEngine.board[m.epVictimSq] : uiFwEngine.board[m.to];
      const captured = m.isCapture && capCell !== FW_EMPTY ? PIECE_8_MAP[fwTypeOf(capCell)] : undefined;
      return {
        uci: fwMoveToUci(m),
        from: fwSqToAlg(m.from),
        to: fwSqToAlg(m.to),
        san: `${fwSqToAlg(m.from)}-${fwSqToAlg(m.to)}`,
        piece,
        captured,
        promotion: m.promo ? PIECE_8_MAP[m.promo] : undefined,
        isCastle: m.isCastle,
        isRandomPromo: isRandPromo && m.promo > 0,
      };
    });
  }

  if (variant === 'tinyhouse') {
    uiThEngine.loadFen(fen, undefined, modifiers, subMovesLeft);
    const activeTurn = uiThEngine.turn;
    const moves = uiThEngine.generateLegalMoves();
    return moves.map((m) => {
      const isDrop = thMoveIsDrop(m);
      const fromRaw = thMoveFrom(m);
      const toSq = thMoveTo(m);
      const promo = thMovePromo(m);
      const isCap = thMoveIsCapture(m);
      const rawBoardPiece = isDrop ? 0 : uiThEngine.board[fromRaw];
      const movedOpponentPiece = !isDrop && rawBoardPiece !== TH_EMPTY && (rawBoardPiece > 0 ? 1 : -1) !== activeTurn;
      const piece = isDrop
        ? PIECE_TH_MAP[fromRaw - 15]
        : PIECE_TH_MAP[Math.abs(rawBoardPiece)];
      const captured = isCap && !isDrop ? PIECE_TH_MAP[Math.abs(uiThEngine.board[toSq])] : undefined;
      return {
        uci: thMoveToUci(m),
        from: isDrop ? `drop:${piece}` : thSqToAlg(fromRaw),
        to: thSqToAlg(toSq),
        san: uiThEngine.moveToSan(m),
        piece,
        captured,
        promotion: promo ? PIECE_TH_MAP[promo] : undefined,
        isDrop,
        movedOpponentPiece,
        isRandomPromo: isRandPromo && promo > 0,
      };
    });
  }

  if (isBigBoardVariant(variant)) {
    uiBigEngine.loadFen(fen, variant, undefined, modifiers, subMovesLeft);
    const activeTurn = uiBigEngine.turn;
    const rows = uiBigEngine.rows;
    const moves = uiBigEngine.generateLegalMoves();
    return moves.map((m) => {
      const fromSq = bigMoveFrom(m);
      const toSq = bigMoveTo(m);
      const flags = bigMoveFlags(m);
      const promo = bigMovePromo(m);
      const isAdjCastle = (flags & BIG_FLAG_ADJ_CASTLE) !== 0;
      const isQCastle = (flags & BIG_FLAG_QCASTLE) !== 0;
      const isCastle = (flags & BIG_FLAG_CASTLE) !== 0;
      const isEp = (flags & BIG_FLAG_EP) !== 0;
      const isCap = (flags & BIG_FLAG_CAPTURE) !== 0;

      const rawPiece = uiBigEngine.board[fromSq];
      const movedOpponentPiece = rawPiece !== BIG_EMPTY && (rawPiece > 0 ? 1 : -1) !== activeTurn;
      const absPiece = Math.abs(rawPiece);
      const piece = PIECE_8_MAP[absPiece];
      const captured =
        isCastle || isQCastle || isAdjCastle
          ? undefined
          : isEp
            ? 'p'
            : isCap && uiBigEngine.board[toSq] !== BIG_EMPTY
              ? PIECE_8_MAP[Math.abs(uiBigEngine.board[toSq])]
              : undefined;

      return {
        uci: bigMoveToUci(m, rows),
        from: bigSqToAlg(fromSq, rows),
        to: bigSqToAlg(toSq, rows),
        san: uiBigEngine.moveToSan(m),
        piece,
        captured,
        promotion: promo ? PIECE_8_MAP[promo] : undefined,
        isCastle: isCastle || isQCastle || isAdjCastle,
        isAdjCastle,
        movedOpponentPiece,
        isRandomPromo: isRandPromo && absPiece === 1 && promo > 0,
        isBishopPromo: absPiece === 3 && promo > 0,
      };
    });
  }

  const v8 = variant as Standard8x8Variant;
  ui8Engine.loadFen(fen, undefined, v8, modifiers, subMovesLeft);
  const activeTurn = ui8Engine.turn;
  const moves = ui8Engine.generateLegalMoves();
  return moves.map((m) => {
    const fromSq = moveFrom(m);
    const toSq = moveTo(m);
    const flags = moveFlags(m);
    const promo = movePromo(m);
    const isAdjCastle = (flags & FLAG_ADJ_CASTLE) !== 0;
    const isQCastle = (flags & FLAG_QCASTLE) !== 0;
    const isCastle = (flags & FLAG_CASTLE) !== 0;
    const isEp = (flags & FLAG_EP) !== 0;
    const isCap = (flags & FLAG_CAPTURE) !== 0;

    const rawPiece = ui8Engine.board[fromSq];
    const movedOpponentPiece = rawPiece !== EMPTY && (rawPiece > 0 ? 1 : -1) !== activeTurn;
    const absPiece = Math.abs(rawPiece);
    const piece = PIECE_8_MAP[absPiece];
    const captured =
      isCastle || isQCastle || isAdjCastle
        ? undefined
        : isEp
          ? 'p'
          : isCap && ui8Engine.board[toSq] !== EMPTY
            ? PIECE_8_MAP[Math.abs(ui8Engine.board[toSq])]
            : undefined;

    let displayTo = sqToAlg(toSq);
    let castleKingTarget: string | undefined;
    if (isCastle) {
      const isKingside = (toSq & 7) > (fromSq & 7);
      const rank = fromSq & 0x70;
      const kTargetAlg = sqToAlg(rank | (isKingside ? 6 : 2));
      if (variant === 'fischer') {
        displayTo = sqToAlg(toSq);
        castleKingTarget = kTargetAlg;
      } else {
        displayTo = kTargetAlg;
      }
    }

    return {
      uci: moveToUci(m, v8),
      from: sqToAlg(fromSq),
      to: displayTo,
      castleKingTarget,
      san: ui8Engine.moveToSan(m),
      piece,
      captured,
      promotion: promo ? PIECE_8_MAP[promo] : undefined,
      isCastle: isCastle || isQCastle || isAdjCastle,
      isAdjCastle,
      movedOpponentPiece,
      isRandomPromo: isRandPromo && absPiece === 1 && promo > 0,
      isBishopPromo: absPiece === 3 && promo > 0,
    };
  });
}

export function applyVariantMoveByUci(
  fen: string,
  variant: ChessVariant,
  uci: string,
  modifiers: GameModifierId[] = [],
  subMovesLeft = 1,
): AppliedVariantMove | null {
  const isRandPromo = modifiers.includes('random-promotion');
  const isCoinFlip = modifiers.includes('coin-flip-turn');

  if (variant === 'fourway') {
    uiFwEngine.loadFen(fen, modifiers);
    const legal = uiFwEngine.generateLegalMoves();
    const matched = legal.find((m) => fwMoveToUci(m) === uci);
    if (!matched) return null;

    const movingCell = uiFwEngine.board[matched.from];
    const piece = PIECE_8_MAP[fwTypeOf(movingCell)];
    let promo = matched.promo;
    let randomPromotedTo: AnyPieceSymbol | undefined;

    if (isRandPromo && promo > 0) {
      const pool = [5, 4, 3, 2];
      promo = pool[Math.floor(Math.random() * pool.length)];
      randomPromotedTo = PIECE_8_MAP[promo];
      matched.promo = promo;
    }

    const applied = uiFwEngine.applyMove(matched);
    const fenAfter = uiFwEngine.toFen();
    const inCheckAfter = !modifiers.includes('capture-king') && uiFwEngine.isInCheck(uiFwEngine.turn);

    return {
      fenAfter,
      inCheckAfter,
      nextSubMovesLeft: 1,
      coinFlipExtraTurn: false,
      randomPromotedTo,
      eliminatedPlayers: applied.eliminatedNow,
      move: {
        uci: fwMoveToUci(matched),
        from: fwSqToAlg(matched.from),
        to: fwSqToAlg(matched.to),
        san: applied.san,
        piece,
        captured: applied.capturedPiece,
        promotion: promo ? PIECE_8_MAP[promo] : undefined,
        isCastle: matched.isCastle,
        isRandomPromo: isRandPromo && promo > 0,
      },
    };
  }

  if (variant === 'tinyhouse') {
    uiThEngine.loadFen(fen, undefined, modifiers, subMovesLeft);
    const moverSide = uiThEngine.turn;
    const moverColor: Color = moverSide === 1 ? 'w' : 'b';
    const legal = uiThEngine.generateLegalMoves();
    const matched = legal.find((m) => thMoveToUci(m) === uci);
    if (matched === undefined) return null;

    const isDrop = thMoveIsDrop(matched);
    const fromRaw = thMoveFrom(matched);
    const toSq = thMoveTo(matched);
    let promo = thMovePromo(matched);
    const isCap = thMoveIsCapture(matched);
    const rawBoardPiece = isDrop ? 0 : uiThEngine.board[fromRaw];
    const movedOpponentPiece = !isDrop && rawBoardPiece !== TH_EMPTY && (rawBoardPiece > 0 ? 1 : -1) !== moverSide;
    const pieceSide = rawBoardPiece > 0 ? 1 : -1;
    const piece = isDrop
      ? PIECE_TH_MAP[fromRaw - 15]
      : PIECE_TH_MAP[Math.abs(rawBoardPiece)];
    const captured = isCap && !isDrop ? PIECE_TH_MAP[Math.abs(uiThEngine.board[toSq])] : undefined;
    let san = uiThEngine.moveToSan(matched);

    if (!uiThEngine.makeMove(matched)) return null;

    // Handle Random Promotion roll on Tiny House (u/w/f)
    let randomPromotedTo: AnyPieceSymbol | undefined;
    if (isRandPromo && !isDrop && promo > 0) {
      const pool = [4, 3, 2].sort(() => Math.random() - 0.5);
      for (const candidate of pool) {
        uiThEngine.board[toSq] = pieceSide === 1 ? candidate : -candidate;
        if (uiThEngine.isNoCheckMode() || !uiThEngine.isInCheck(moverSide)) {
          promo = candidate;
          randomPromotedTo = PIECE_TH_MAP[candidate];
          break;
        }
      }
      if (randomPromotedTo) {
        san = san.replace(/=[FWU]/, `=${TH_PROMO_CHAR_UPPER[promo]}`);
      }
    }

    let fenAfter = uiThEngine.toFen();
    const nextSubMovesLeft = uiThEngine.subMovesLeft;
    let coinFlipExtraTurn = false;

    if (isCoinFlip && !evaluateVariantGameOver(fenAfter, variant, undefined, modifiers)) {
      if (Math.random() < 0.5) {
        fenAfter = setFenTurn(fenAfter, moverColor);
        coinFlipExtraTurn = true;
      }
    }

    const inCheckAfter = parseVariantBoard(fenAfter, variant, modifiers).inCheck;

    return {
      fenAfter,
      inCheckAfter,
      nextSubMovesLeft,
      coinFlipExtraTurn,
      randomPromotedTo,
      move: {
        uci: thMoveToUci(matched),
        from: isDrop ? `drop:${piece}` : thSqToAlg(fromRaw),
        to: thSqToAlg(toSq),
        san,
        piece,
        captured,
        promotion: promo ? PIECE_TH_MAP[promo] : undefined,
        isDrop,
        movedOpponentPiece,
        isRandomPromo: isRandPromo && promo > 0,
      },
    };
  }

  if (isBigBoardVariant(variant)) {
    uiBigEngine.loadFen(fen, variant, undefined, modifiers, subMovesLeft);
    const moverSide = uiBigEngine.turn;
    const moverColor: Color = moverSide === 1 ? 'w' : 'b';
    const rows = uiBigEngine.rows;
    const legal = uiBigEngine.generateLegalMoves();
    const matched = legal.find((m) => bigMoveToUci(m, rows) === uci);
    if (matched === undefined) return null;

    const fromSq = bigMoveFrom(matched);
    const toSq = bigMoveTo(matched);
    const flags = bigMoveFlags(matched);
    let promo = bigMovePromo(matched);
    const isAdjCastle = (flags & BIG_FLAG_ADJ_CASTLE) !== 0;
    const isQCastle = (flags & BIG_FLAG_QCASTLE) !== 0;
    const isCastle = (flags & BIG_FLAG_CASTLE) !== 0;
    const isEp = (flags & BIG_FLAG_EP) !== 0;
    const isCap = (flags & BIG_FLAG_CAPTURE) !== 0;

    const rawPiece = uiBigEngine.board[fromSq];
    const movedOpponentPiece = rawPiece !== BIG_EMPTY && (rawPiece > 0 ? 1 : -1) !== moverSide;
    const pieceSide = rawPiece > 0 ? 1 : -1;
    const absPiece = Math.abs(rawPiece);
    const piece = PIECE_8_MAP[absPiece];
    const captured =
      isCastle || isQCastle || isAdjCastle
        ? undefined
        : isEp
          ? 'p'
          : isCap && uiBigEngine.board[toSq] !== BIG_EMPTY
            ? PIECE_8_MAP[Math.abs(uiBigEngine.board[toSq])]
            : undefined;
    let san = uiBigEngine.moveToSan(matched);

    let visualTo = bigSqToAlg(toSq, rows);
    if (isQCastle) {
      const isKs = (toSq & 15) > (fromSq & 15);
      const homeRow = pieceSide === 1 ? rows - 1 : 0;
      visualTo = bigSqToAlg((homeRow << 4) | (isKs ? 10 : 4), rows);
    }

    if (!uiBigEngine.makeMove(matched)) return null;

    // Handle Random Promotion roll on big boards
    let randomPromotedTo: AnyPieceSymbol | undefined;
    if (isRandPromo && absPiece === 1 && promo > 0) {
      const pool = [5, 4, 3, 2].sort(() => Math.random() - 0.5);
      for (const candidate of pool) {
        uiBigEngine.board[toSq] = pieceSide === 1 ? candidate : -candidate;
        if (uiBigEngine.isNoCheckMode() || !uiBigEngine.isRoyalInCheck(moverSide)) {
          promo = candidate;
          randomPromotedTo = PIECE_8_MAP[candidate];
          break;
        }
      }
      if (randomPromotedTo) {
        san = san.replace(/=[NBRQ]/, `=${PROMO_CHAR_UPPER[promo]}`);
      }
    }

    let fenAfter = uiBigEngine.toFen();
    const nextSubMovesLeft = uiBigEngine.subMovesLeft;
    let coinFlipExtraTurn = false;

    if (isCoinFlip && !evaluateVariantGameOver(fenAfter, variant, undefined, modifiers)) {
      if (Math.random() < 0.5) {
        fenAfter = setFenTurn(fenAfter, moverColor);
        coinFlipExtraTurn = true;
      }
    }

    const inCheckAfter = parseVariantBoard(fenAfter, variant, modifiers).inCheck;

    return {
      fenAfter,
      inCheckAfter,
      nextSubMovesLeft,
      coinFlipExtraTurn,
      randomPromotedTo,
      move: {
        uci: bigMoveToUci(matched, rows),
        from: bigSqToAlg(fromSq, rows),
        to: visualTo,
        san,
        piece,
        captured,
        promotion: promo ? PIECE_8_MAP[promo] : undefined,
        isCastle: isCastle || isQCastle || isAdjCastle,
        isAdjCastle,
        movedOpponentPiece,
        isRandomPromo: isRandPromo && absPiece === 1 && promo > 0,
        isBishopPromo: absPiece === 3 && promo > 0,
      },
    };
  }

  const v8 = variant as Standard8x8Variant;
  ui8Engine.loadFen(fen, undefined, v8, modifiers, subMovesLeft);
  const moverSide = ui8Engine.turn;
  const moverColor: Color = moverSide === 1 ? 'w' : 'b';
  const legal = ui8Engine.generateLegalMoves();
  const matched = legal.find((m) => moveToUci(m, v8) === uci);
  if (matched === undefined) return null;

  const fromSq = moveFrom(matched);
  const toSq = moveTo(matched);
  const flags = moveFlags(matched);
  let promo = movePromo(matched);
  const isAdjCastle = (flags & FLAG_ADJ_CASTLE) !== 0;
  const isQCastle = (flags & FLAG_QCASTLE) !== 0;
  const isCastle = (flags & FLAG_CASTLE) !== 0;
  const isEp = (flags & FLAG_EP) !== 0;
  const isCap = (flags & FLAG_CAPTURE) !== 0;

  const rawPiece = ui8Engine.board[fromSq];
  const movedOpponentPiece = rawPiece !== EMPTY && (rawPiece > 0 ? 1 : -1) !== moverSide;
  const pieceSide = rawPiece > 0 ? 1 : -1;
  const absPiece = Math.abs(rawPiece);
  const piece = PIECE_8_MAP[absPiece];
  const captured =
    isCastle || isQCastle || isAdjCastle
      ? undefined
      : isEp
        ? 'p'
        : isCap && ui8Engine.board[toSq] !== EMPTY
          ? PIECE_8_MAP[Math.abs(ui8Engine.board[toSq])]
          : undefined;
  let san = ui8Engine.moveToSan(matched);

  let visualTo = sqToAlg(toSq);
  if (isCastle) {
    const isKingside = (toSq & 7) > (fromSq & 7);
    const rank = fromSq & 0x70;
    visualTo = sqToAlg(rank | (isKingside ? 6 : 2));
  } else if (isQCastle) {
    const isKingside = (toSq & 7) > (fromSq & 7);
    const rank = fromSq & 0x70;
    visualTo = sqToAlg(rank | (isKingside ? 5 : 1));
  }

  if (!ui8Engine.makeMove(matched)) return null;

  // Handle Random Promotion roll on 8x8 (Q, R, B, N)
  let randomPromotedTo: AnyPieceSymbol | undefined;
  if (isRandPromo && absPiece === 1 && promo > 0) {
    const pool = [5, 4, 3, 2].sort(() => Math.random() - 0.5);
    for (const candidate of pool) {
      ui8Engine.board[toSq] = pieceSide === 1 ? candidate : -candidate;
      if (ui8Engine.isNoCheckMode() || !ui8Engine.isRoyalInCheck(moverSide)) {
        promo = candidate;
        randomPromotedTo = PIECE_8_MAP[candidate];
        break;
      }
    }
    if (randomPromotedTo) {
      san = san.replace(/=[NBRQ]/, `=${PROMO_CHAR_UPPER[promo]}`);
    }
  }

  let fenAfter = ui8Engine.toFen();
  const nextSubMovesLeft = ui8Engine.subMovesLeft;
  let coinFlipExtraTurn = false;

  if (isCoinFlip && !evaluateVariantGameOver(fenAfter, variant, undefined, modifiers)) {
    if (Math.random() < 0.5) {
      fenAfter = setFenTurn(fenAfter, moverColor);
      coinFlipExtraTurn = true;
    }
  }

  const inCheckAfter = parseVariantBoard(fenAfter, variant, modifiers).inCheck;

  return {
    fenAfter,
    inCheckAfter,
    nextSubMovesLeft,
    coinFlipExtraTurn,
    randomPromotedTo,
    move: {
      uci: moveToUci(matched, v8),
      from: sqToAlg(fromSq),
      to: visualTo,
      san,
      piece,
      captured,
      promotion: promo ? PIECE_8_MAP[promo] : undefined,
      isCastle: isCastle || isQCastle || isAdjCastle,
      isAdjCastle,
      movedOpponentPiece,
      isRandomPromo: isRandPromo && absPiece === 1 && promo > 0,
      isBishopPromo: absPiece === 3 && promo > 0,
    },
  };
}

/**
 * Resolves a player's board click/drag (from -> to, optional promotion or dropPiece) into a legal UCI move.
 */
export function findMatchingLegalUci(
  fen: string,
  variant: ChessVariant,
  from: string,
  to: string,
  promotion?: AnyPieceSymbol,
  modifiers: GameModifierId[] = [],
  subMovesLeft = 1,
): VariantLegalMove | null {
  const legal = getVariantLegalMoves(fen, variant, modifiers, subMovesLeft);
  const matches = legal.filter(
    (m) => m.from === from && (m.to === to || m.castleKingTarget === to),
  );
  if (matches.length === 0) return null;
  if (promotion) {
    const exact = matches.find((m) => m.promotion === promotion);
    if (exact) return exact;
  }
  return matches[0];
}

export function evaluateVariantGameOver(
  fen: string,
  variant: ChessVariant,
  visitedFens?: string[],
  modifiers: GameModifierId[] = [],
): GameOverState | null {
  const hasCaptureKing = modifiers.includes('capture-king');
  const hasExtinction = modifiers.includes('extinction');
  const hasRoyalQueen = modifiers.includes('queen-is-royal');
  const hasBishopPromo = modifiers.includes('bishop-promotion');

  if (variant === 'fourway') {
    uiFwEngine.loadFen(fen, modifiers, visitedFens);
    const res = uiFwEngine.checkGameOver();
    if (!res) return null;
    const compatWinner: Color | 'draw' =
      res.winner === 'draw' ? 'draw' : res.winner === 'w' || res.winner === 'l' ? 'w' : 'b';
    return {
      winner: compatWinner,
      fourWayWinner: res.winner,
      fourWayStandings: res.standings,
      reason: res.reason,
      headline: res.headline,
      detail: res.detail,
    };
  }

  if (variant === 'tinyhouse') {
    uiThEngine.loadFen(fen, undefined, modifiers);

    if (hasCaptureKing) {
      if (uiThEngine.wkSq === -1) {
        return {
          winner: 'b',
          reason: 'king-captured',
          headline: 'Black wins — White King captured!',
          detail: 'The White King was captured off the board.',
        };
      }
      if (uiThEngine.bkSq === -1) {
        return {
          winner: 'w',
          reason: 'king-captured',
          headline: 'White wins — Black King captured!',
          detail: 'The Black King was captured off the board.',
        };
      }
    }

    if (hasExtinction) {
      if (uiThEngine.countAllPieces(1) === 0) {
        return {
          winner: 'b',
          reason: 'extinction',
          headline: 'Black wins by Total Extinction!',
          detail: 'Every single White piece has been wiped off the board and reserve.',
        };
      }
      if (uiThEngine.countAllPieces(-1) === 0) {
        return {
          winner: 'w',
          reason: 'extinction',
          headline: 'White wins by Total Extinction!',
          detail: 'Every single Black piece has been wiped off the board and reserve.',
        };
      }
    }

    const legal = uiThEngine.generateLegalMoves();
    const inCheck = uiThEngine.isInCheck(uiThEngine.turn);

    if (legal.length === 0) {
      if (hasCaptureKing || hasExtinction) {
        return {
          winner: 'draw',
          reason: 'stalemate',
          headline: 'Draw by stalemate',
          detail: 'Neither side can make a legal move.',
        };
      }
      const winner: Color = uiThEngine.turn === 1 ? 'b' : 'w';
      if (inCheck) {
        return {
          winner,
          reason: 'checkmate',
          headline: winner === 'w' ? 'White wins by checkmate' : 'Black wins by checkmate',
          detail: 'The king has no legal escape.',
        };
      }
      return {
        winner: 'draw',
        reason: 'stalemate',
        headline: 'Draw by stalemate',
        detail: 'The side to move has no legal moves and is not in check.',
      };
    }

    if (visitedFens && visitedFens.length >= 5) {
      const curKey = simplifyVariantFen(fen, 'tinyhouse');
      let hits = 0;
      for (const f of visitedFens) {
        if (simplifyVariantFen(f, 'tinyhouse') === curKey) hits++;
      }
      if (hits >= 3) {
        return {
          winner: 'draw',
          reason: 'repetition',
          headline: 'Draw by repetition',
          detail: 'The exact same Tiny House position occurred three times.',
        };
      }
    }

    if (uiThEngine.halfmove >= 100) {
      return {
        winner: 'draw',
        reason: 'fifty-move',
        headline: 'Draw by 50-move rule',
        detail: 'Fifty moves played without a pawn move or capture.',
      };
    }

    return null;
  }

  if (isBigBoardVariant(variant)) {
    uiBigEngine.loadFen(fen, variant, undefined, modifiers);

    if (hasCaptureKing) {
      if (uiBigEngine.wkSq === -1) {
        return {
          winner: 'b',
          reason: 'king-captured',
          headline: 'Black wins — White King captured!',
          detail: 'The White King was captured directly on the board.',
        };
      }
      if (uiBigEngine.bkSq === -1) {
        return {
          winner: 'w',
          reason: 'king-captured',
          headline: 'White wins — Black King captured!',
          detail: 'The Black King was captured directly on the board.',
        };
      }
    }

    if (hasExtinction) {
      if (uiBigEngine.countPieces(1) === 0) {
        return {
          winner: 'b',
          reason: 'extinction',
          headline: 'Black wins by Total Extinction!',
          detail: 'All White pieces have been eliminated from the board.',
        };
      }
      if (uiBigEngine.countPieces(-1) === 0) {
        return {
          winner: 'w',
          reason: 'extinction',
          headline: 'White wins by Total Extinction!',
          detail: 'All Black pieces have been eliminated from the board.',
        };
      }
    }

    const legal = uiBigEngine.generateLegalMoves();
    const sideToMove = uiBigEngine.turn;

    if (legal.length === 0) {
      if (hasCaptureKing || hasExtinction) {
        return {
          winner: 'draw',
          reason: 'stalemate',
          headline: 'Draw by stalemate',
          detail: 'No legal moves remain on the board.',
        };
      }
      const winner: Color = sideToMove === 1 ? 'b' : 'w';
      if (hasRoyalQueen) {
        if (uiBigEngine.isRoyalInCheck(sideToMove)) {
          return {
            winner,
            reason: 'queen-trapped',
            headline:
              winner === 'w'
                ? 'White wins — Royal Queen checkmated!'
                : 'Black wins — Royal Queen checkmated!',
            detail: `${sideToMove === 1 ? 'White' : 'Black'}'s Royal Queen is under attack with no legal escape.`,
          };
        }
        return {
          winner: 'draw',
          reason: 'stalemate',
          headline: 'Draw by stalemate',
          detail: 'The side to move has no legal moves and its Royal Queen is not in check.',
        };
      }
      if (uiBigEngine.isKingAttacked(sideToMove)) {
        return {
          winner,
          reason: 'checkmate',
          headline: winner === 'w' ? 'White wins by checkmate' : 'Black wins by checkmate',
          detail: 'The king has no legal escape.',
        };
      }
      return {
        winner: 'draw',
        reason: 'stalemate',
        headline: 'Draw by stalemate',
        detail: 'The side to move has no legal moves and is not in check.',
      };
    }

    if (visitedFens && visitedFens.length >= 5) {
      const curKey = simplifyVariantFen(fen, variant);
      let hits = 0;
      for (const f of visitedFens) {
        if (simplifyVariantFen(f, variant) === curKey) hits++;
      }
      if (hits >= 3) {
        return {
          winner: 'draw',
          reason: 'repetition',
          headline: 'Draw by repetition',
          detail: 'The exact same position occurred three times.',
        };
      }
    }

    if (!hasCaptureKing && !hasExtinction) {
      let nonKings = 0;
      let minorsOnly = true;
      let hasBishop = false;
      const total = uiBigEngine.rows << 4;
      for (let sq = 0; sq < total; sq++) {
        const absP = Math.abs(uiBigEngine.board[sq]);
        if (absP === 0 || absP === 6) continue;
        nonKings++;
        if (absP === 3) hasBishop = true;
        if (absP !== 2 && absP !== 3) minorsOnly = false;
      }
      if (nonKings === 0 || (nonKings === 1 && minorsOnly && !(hasBishop && hasBishopPromo))) {
        return {
          winner: 'draw',
          reason: 'insufficient',
          headline: 'Draw by insufficient material',
          detail: 'Neither side has enough material to force checkmate.',
        };
      }
    }

    if (uiBigEngine.halfmove >= 100) {
      return {
        winner: 'draw',
        reason: 'fifty-move',
        headline: 'Draw by 50-move rule',
        detail: 'Fifty moves played without a pawn move or capture.',
      };
    }

    return null;
  }

  ui8Engine.loadFen(fen, undefined, variant as Standard8x8Variant, modifiers);

  if (hasCaptureKing) {
    if (ui8Engine.wkSq === -1) {
      return {
        winner: 'b',
        reason: 'king-captured',
        headline: 'Black wins — White King captured!',
        detail: 'The White King was captured directly on the board.',
      };
    }
    if (ui8Engine.bkSq === -1) {
      return {
        winner: 'w',
        reason: 'king-captured',
        headline: 'White wins — Black King captured!',
        detail: 'The Black King was captured directly on the board.',
      };
    }
  }

  if (hasExtinction) {
    if (ui8Engine.countPieces(1) === 0) {
      return {
        winner: 'b',
        reason: 'extinction',
        headline: 'Black wins by Total Extinction!',
        detail: 'All White pieces have been eliminated from the board.',
      };
    }
    if (ui8Engine.countPieces(-1) === 0) {
      return {
        winner: 'w',
        reason: 'extinction',
        headline: 'White wins by Total Extinction!',
        detail: 'All Black pieces have been eliminated from the board.',
      };
    }
  }

  const legal = ui8Engine.generateLegalMoves();
  const sideToMove = ui8Engine.turn;

  if (legal.length === 0) {
    if (hasCaptureKing || hasExtinction) {
      return {
        winner: 'draw',
        reason: 'stalemate',
        headline: 'Draw by stalemate',
        detail: 'No legal moves remain on the board.',
      };
    }
    const winner: Color = sideToMove === 1 ? 'b' : 'w';
    if (hasRoyalQueen) {
      if (ui8Engine.isRoyalQueenAttacked(sideToMove)) {
        return {
          winner,
          reason: 'queen-trapped',
          headline:
            winner === 'w'
              ? 'White wins — Royal Queen checkmated!'
              : 'Black wins — Royal Queen checkmated!',
          detail: `${sideToMove === 1 ? 'White' : 'Black'}'s Royal Queen is under attack with no legal escape.`,
        };
      }
      return {
        winner: 'draw',
        reason: 'stalemate',
        headline: 'Draw by stalemate',
        detail: 'The side to move has no legal moves and its Royal Queen is not in check.',
      };
    }
    if (ui8Engine.isKingAttacked(sideToMove)) {
      return {
        winner,
        reason: 'checkmate',
        headline: winner === 'w' ? 'White wins by checkmate' : 'Black wins by checkmate',
        detail: 'The king has no legal escape.',
      };
    }
    return {
      winner: 'draw',
      reason: 'stalemate',
      headline: 'Draw by stalemate',
      detail: 'The side to move has no legal moves and is not in check.',
    };
  }

  if (visitedFens && visitedFens.length >= 5) {
    const curKey = simplifyVariantFen(fen, variant);
    let hits = 0;
    for (const f of visitedFens) {
      if (simplifyVariantFen(f, variant) === curKey) hits++;
    }
    if (hits >= 3) {
      return {
        winner: 'draw',
        reason: 'repetition',
        headline: 'Draw by repetition',
        detail: 'The exact same position occurred three times.',
      };
    }
  }

  // Insufficient material check (skip when Capture-King or Extinction is active since Kings can capture each other!)
  if (!hasCaptureKing && !hasExtinction) {
    let nonKings = 0;
    let minorsOnly = true;
    let hasBishop = false;
    for (let r = 0; r < 8; r++) {
      for (let f = 0; f < 8; f++) {
        const absP = Math.abs(ui8Engine.board[(r << 4) | f]);
        if (absP === 0 || absP === 6) continue;
        nonKings++;
        if (absP === 3) hasBishop = true;
        if (absP !== 2 && absP !== 3) minorsOnly = false;
      }
    }
    if (nonKings === 0 || (nonKings === 1 && minorsOnly && !(hasBishop && hasBishopPromo))) {
      return {
        winner: 'draw',
        reason: 'insufficient',
        headline: 'Draw by insufficient material',
        detail: 'Neither side has enough material to force checkmate.',
      };
    }
  }

  if (ui8Engine.halfmove >= 100) {
    return {
      winner: 'draw',
      reason: 'fifty-move',
      headline: 'Draw by 50-move rule',
      detail: 'Fifty moves played without a pawn move or capture.',
    };
  }

  return null;
}

const MAT_VAL_ANY: Record<AnyPieceSymbol, number> = {
  p: 1,
  f: 2,
  w: 3,
  u: 3,
  n: 3,
  b: 3,
  r: 5,
  q: 9,
  k: 0,
};

export function computeVariantMaterial(
  fen: string,
  variant: ChessVariant,
  modifiers: GameModifierId[] = [],
): {
  capturedByWhite: AnyPieceSymbol[];
  capturedByBlack: AnyPieceSymbol[];
  whiteDiff: number;
  pockets: { w: AnyPieceSymbol[]; b: AnyPieceSymbol[] };
} {
  const parsed = parseVariantBoard(fen, variant, modifiers);

  if (variant === 'fourway') {
    return {
      capturedByWhite: [],
      capturedByBlack: [],
      whiteDiff: 0,
      pockets: { w: [], b: [] },
    };
  }

  if (variant === 'tinyhouse') {
    let whiteMat = 0;
    let blackMat = 0;
    for (const row of parsed.grid) {
      for (const cell of row) {
        if (!cell) continue;
        if (cell.color === 'w') whiteMat += MAT_VAL_ANY[cell.type];
        else blackMat += MAT_VAL_ANY[cell.type];
      }
    }
    for (const p of parsed.pockets.w) whiteMat += MAT_VAL_ANY[p];
    for (const p of parsed.pockets.b) blackMat += MAT_VAL_ANY[p];

    return {
      capturedByWhite: [],
      capturedByBlack: [],
      whiteDiff: whiteMat - blackMat,
      pockets: parsed.pockets,
    };
  }

  const isBig = isBigBoardVariant(variant);
  const startCounts: Record<Color, Record<string, number>> = isBig
    ? {
        w: { q: 3, r: 4, b: 4, n: 4, p: 16, k: 1 },
        b: { q: 3, r: 4, b: 4, n: 4, p: 16, k: 1 },
      }
    : {
        w: { q: 1, r: 2, b: 2, n: 2, p: 8, k: 1 },
        b: { q: 1, r: 2, b: 2, n: 2, p: 8, k: 1 },
      };
  const current: Record<Color, Record<string, number>> = {
    w: { q: 0, r: 0, b: 0, n: 0, p: 0, k: 0 },
    b: { q: 0, r: 0, b: 0, n: 0, p: 0, k: 0 },
  };

  const isRoyalQueen = modifiers.includes('queen-is-royal');
  const isBackrooms = variant === 'backrooms';
  const backroomsVals: Record<string, number> = { p: 1, n: 5, b: 3, r: 6, q: 7, k: 0 };
  let whiteMat = 0;
  let blackMat = 0;
  for (const row of parsed.grid) {
    for (const cell of row) {
      if (!cell) continue;
      current[cell.color][cell.type] = (current[cell.color][cell.type] ?? 0) + 1;
      const val =
        isRoyalQueen && cell.type === 'k'
          ? 1.5
          : isBackrooms
            ? (backroomsVals[cell.type] ?? MAT_VAL_ANY[cell.type])
            : MAT_VAL_ANY[cell.type];
      if (cell.color === 'w') whiteMat += val;
      else blackMat += val;
    }
  }

  const order: AnyPieceSymbol[] = isRoyalQueen
    ? ['q', 'r', 'b', 'n', 'k', 'p']
    : ['q', 'r', 'b', 'n', 'p'];
  const capturedByWhite: AnyPieceSymbol[] = [];
  const capturedByBlack: AnyPieceSymbol[] = [];

  for (const p of order) {
    const missingB = Math.max(0, startCounts.b[p] - current.b[p]);
    for (let i = 0; i < missingB; i++) capturedByWhite.push(p);
    const missingW = Math.max(0, startCounts.w[p] - current.w[p]);
    for (let i = 0; i < missingW; i++) capturedByBlack.push(p);
  }

  return {
    capturedByWhite,
    capturedByBlack,
    whiteDiff: Math.round((whiteMat - blackMat) * 10) / 10,
    pockets: { w: [], b: [] },
  };
}

/**
 * Generates premove target squares for any piece on any variant & modifier set.
 */
export function getVariantPremoveTargets(
  fen: string,
  variant: ChessVariant,
  from: string,
  playerColor: Color,
  modifiers: GameModifierId[] = [],
  fourWayPlayerColor?: FourWayColor,
): string[] {
  const parsed = parseVariantBoard(fen, variant, modifiers);
  const maxRange = modifiers.includes('max-range-3') ? 3 : Math.max(parsed.rows, parsed.cols) - 1;
  const pawnBack = modifiers.includes('pawn-backward');
  const controlOpp = modifiers.includes('control-opponent');

  // Tiny House reserve drop premove
  if (variant === 'tinyhouse' && from.startsWith('drop:')) {
    const dropType = from.slice(5) as AnyPieceSymbol;
    const targets: string[] = [];
    for (let r = 0; r < 4; r++) {
      if (dropType === 'p' && (r === 0 || r === 3)) continue;
      for (let f = 0; f < 4; f++) {
        targets.push(`${TH_FILES[f]}${TH_RANKS[r]}`);
      }
    }
    return targets;
  }

  let cell: BoardCellView | null = null;
  let r0 = -1;
  let f0 = -1;
  for (let r = 0; r < parsed.rows; r++) {
    for (let f = 0; f < parsed.cols; f++) {
      const c = parsed.grid[r][f];
      if (c && c.square === from) {
        cell = c;
        r0 = r;
        f0 = f;
      }
    }
  }
  if (!cell) return [];
  if (variant === 'fourway') {
    if (fourWayPlayerColor && cell.fourWayColor !== fourWayPlayerColor) return [];
    const targets: string[] = [];
    const addFw = (r: number, f: number) => {
      if (isFourWayPlayable(r, f)) targets.push(`${FW_FILES[f]}${FW_RANKS[r]}`);
    };
    const seat = cell.fourWayColor ?? 'w';
    switch (cell.type) {
      case 'p': {
        const dr = seat === 'w' ? -1 : seat === 'b' ? 1 : 0;
        const dc = seat === 'l' ? 1 : seat === 'd' ? -1 : 0;
        addFw(r0 + dr, f0 + dc);
        if ((seat === 'w' && r0 === 12) || (seat === 'b' && r0 === 1) || (seat === 'l' && f0 === 1) || (seat === 'd' && f0 === 12)) {
          addFw(r0 + dr * 2, f0 + dc * 2);
        }
        if (pawnBack) addFw(r0 - dr, f0 - dc);
        if (dr !== 0) {
          addFw(r0 + dr, f0 - 1);
          addFw(r0 + dr, f0 + 1);
        } else {
          addFw(r0 - 1, f0 + dc);
          addFw(r0 + 1, f0 + dc);
        }
        break;
      }
      case 'n':
        for (const [dr, df] of [[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]]) addFw(r0 + dr, f0 + df);
        break;
      case 'b':
        for (const [dr, df] of [[-1,-1],[-1,1],[1,-1],[1,1]]) {
          for (let s = 1; s <= maxRange; s++) addFw(r0 + dr * s, f0 + df * s);
        }
        break;
      case 'r':
        for (const [dr, df] of [[-1,0],[1,0],[0,-1],[0,1]]) {
          for (let s = 1; s <= maxRange; s++) addFw(r0 + dr * s, f0 + df * s);
        }
        break;
      case 'q':
        for (const [dr, df] of [[-1,-1],[-1,1],[1,-1],[1,1],[-1,0],[1,0],[0,-1],[0,1]]) {
          for (let s = 1; s <= maxRange; s++) addFw(r0 + dr * s, f0 + df * s);
        }
        break;
      case 'k':
        for (let dr = -1; dr <= 1; dr++) {
          for (let df = -1; df <= 1; df++) {
            if (dr === 0 && df === 0) continue;
            addFw(r0 + dr, f0 + df);
          }
        }
        break;
    }
    return targets;
  }
  if (cell.color !== playerColor && !controlOpp) return [];

  const pieceColor = cell.color;
  const targets: string[] = [];
  const add = (r: number, f: number) => {
    if (r >= 0 && r < parsed.rows && f >= 0 && f < parsed.cols) {
      targets.push(`${parsed.files[f]}${parsed.ranks[r]}`);
    }
  };

  const isBackrooms = variant === 'backrooms';
  switch (cell.type) {
    case 'p': {
      const dr = pieceColor === 'w' ? -1 : 1;
      add(r0 + dr, f0);
      add(r0 + dr, f0 - 1);
      add(r0 + dr, f0 + 1);
      if (pawnBack || isBackrooms) add(r0 - dr, f0);
      if (variant !== 'tinyhouse') {
        const startRow = pieceColor === 'w' ? parsed.rows - 2 : 1;
        if (r0 === startRow) {
          const maxSteps = variant === 'chess256' ? (modifiers.includes('max-range-3') ? 3 : 4) : 2;
          for (let step = 2; step <= maxSteps; step++) {
            add(r0 + step * dr, f0);
          }
        }
      }
      break;
    }
    case 'f': {
      for (const [dr, df] of [[-1, -1], [-1, 1], [1, -1], [1, 1]]) add(r0 + dr, f0 + df);
      break;
    }
    case 'w': {
      for (const [dr, df] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) add(r0 + dr, f0 + df);
      break;
    }
    case 'u':
    case 'n': {
      const kJumps: Array<[number, number]> = [
        [-2, -1], [-2, 1], [-1, -2], [-1, 2],
        [1, -2], [1, 2], [2, -1], [2, 1],
      ];
      if (isBackrooms) {
        kJumps.push([-2, -2], [-2, 2], [2, -2], [2, 2]);
      }
      for (const [dr, df] of kJumps) {
        add(r0 + dr, f0 + df);
      }
      break;
    }
    case 'b': {
      for (const [dr, df] of [[-1, -1], [-1, 1], [1, -1], [1, 1]]) {
        for (let s = 1; s <= maxRange; s++) {
          if (isBackrooms && s === 2) continue;
          add(r0 + dr * s, f0 + df * s);
        }
      }
      break;
    }
    case 'r': {
      for (const [dr, df] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
        for (let s = 1; s <= maxRange; s++) add(r0 + dr * s, f0 + df * s);
      }
      if (isBackrooms) {
        for (const [dr, df] of [[-1, -1], [-1, 1], [1, -1], [1, 1]]) add(r0 + dr, f0 + df);
      }
      break;
    }
    case 'q': {
      if (isBackrooms) {
        for (const [dr, df] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
          for (let s = 1; s <= maxRange; s++) add(r0 + dr * s, f0 + df * s);
        }
        for (const [dr, df] of [[-1, -1], [-1, 1], [1, -1], [1, 1]]) add(r0 + dr, f0 + df);
      } else {
        for (const [dr, df] of [
          [-1, -1], [-1, 1], [1, -1], [1, 1],
          [-1, 0], [1, 0], [0, -1], [0, 1],
        ]) {
          for (let s = 1; s <= maxRange; s++) add(r0 + dr * s, f0 + df * s);
        }
      }
      if (modifiers.includes('queen-is-royal')) {
        const homeRow = pieceColor === 'w' ? parsed.rows - 1 : 0;
        if (r0 === homeRow) {
          add(homeRow, 0);
          add(homeRow, parsed.cols - 1);
        }
      }
      break;
    }
    case 'k': {
      if (isBackrooms) {
        const fwd = pieceColor === 'w' ? -1 : 1;
        for (const [dr, df] of [
          [fwd, -1], [fwd, 0], [fwd, 1],
          [0, -1], [0, 1], [-fwd, 0],
        ]) {
          add(r0 + dr, f0 + df);
        }
      } else {
        for (let dr = -1; dr <= 1; dr++) {
          for (let df = -1; df <= 1; df++) {
            if (dr === 0 && df === 0) continue;
            add(r0 + dr, f0 + df);
          }
        }
      }
      if (isBigBoardVariant(variant)) {
        const homeRow = pieceColor === 'w' ? parsed.rows - 1 : 0;
        if (r0 === homeRow && f0 === 8) {
          add(homeRow, 11);
          add(homeRow, 5);
        }
      } else if (variant !== 'tinyhouse') {
        const homeRow = pieceColor === 'w' ? 7 : 0;
        if (r0 === homeRow) {
          add(homeRow, 6);
          add(homeRow, 2);
        }
      }
      break;
    }
  }

  return targets;
}
