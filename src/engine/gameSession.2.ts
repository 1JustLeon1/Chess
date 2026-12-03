import type { Color } from 'chess.js';
import type { AnyPieceSymbol, ChessVariant, FourWayColor, GameModifierId } from '../types/chess.ts';
import { isBigBoardVariant } from '../data/variants.ts';
import {
  FW_EMPTY, FourWayEngine, fwMoveToUci, fwSeatOf, fwSeatToColor, fwSqToAlg, fwTypeOf,
} from './fourWayEngine.ts';
import {
  FastChessEngine, EMPTY, FLAG_ADJ_CASTLE, FLAG_CAPTURE, FLAG_CASTLE, FLAG_EP, FLAG_QCASTLE,
  moveFlags, moveFrom, movePromo, moveTo, moveToUci, sqToAlg, type Standard8x8Variant,
} from './fastEngine.ts';
import {
  BIG_EMPTY, BIG_FLAG_ADJ_CASTLE, BIG_FLAG_CAPTURE, BIG_FLAG_CASTLE, BIG_FLAG_EP, BIG_FLAG_QCASTLE,
  BigBoardEngine, bigMoveFlags, bigMoveFrom, bigMovePromo, bigMoveTo, bigMoveToUci, bigSqToAlg,
} from './bigBoardEngine.ts';
import {
  TH_EMPTY, TinyhouseEngine, thMoveFrom, thMoveIsCapture, thMoveIsDrop, thMovePromo, thMoveTo, thMoveToUci, thSqToAlg,
} from './tinyhouseEngine.ts';
import {
  PIECE_8_MAP, PIECE_TH_MAP, PROMO_CHAR_UPPER, TH_PROMO_CHAR_UPPER,
  ui8Engine, uiThEngine, uiBigEngine, uiFwEngine,
  setFenTurn, getTurnFromFen, getFourWayTurnFromFen, parseVariantBoard,
  type VariantLegalMove, type AppliedVariantMove,
} from './gameSession.1.ts';
import { evaluateVariantGameOver } from './gameSession.3.ts';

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

