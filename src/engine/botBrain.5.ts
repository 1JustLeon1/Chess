import type {
  EvalScore,
  GameModifierId,
  MoveClassification,
} from '../types/chess.ts';
import {
  FastChessEngine,
  FLAG_ADJ_CASTLE,
  FLAG_CAPTURE,
  FLAG_CASTLE,
  FLAG_EP,
  FLAG_QCASTLE,
  MATE_SCORE,
  moveFlags,
  moveFrom,
  movePromo,
  moveTo,
  moveToUci,
  sqToAlg,
  type Standard8x8Variant,
} from './fastEngine.ts';
import {
  PIECE_NAMES_8X8,
  PIECE_VALUES,
  findLowestAttacker8x8,
  getDirectAttackedEnemies8x8,
  pieceVal8x8,
  resolveMoveDest8x8,
  scoreToEval,
  sideLabel,
} from './botBrain.1.ts';

// ============================================================================
// BOARD-GROUNDED MOVE CLASSIFICATION & EXPLANATIONS (ALL 5 VARIANTS)
// ============================================================================

export interface MoveAnalysisResult {
  classification: MoveClassification;
  evalBefore?: EvalScore;
  evalAfter: EvalScore;
  bestMoveSan?: string;
  openingName?: string;
  comment: string;
  detailedExplanation: string;
  pvSan?: string[];
}

export function formatEvalReadable(ev: EvalScore): string {
  if (ev.mate !== null) {
    if (ev.mate === 0) return 'Checkmate';
    return `${ev.mate > 0 ? 'White' : 'Black'} wins in ${Math.abs(ev.mate)}`;
  }
  const pawns = ev.cp / 100;
  if (Math.abs(pawns) < 0.25) return '0.0 (equal)';
  return `${pawns > 0 ? '+' : ''}${pawns.toFixed(1)}`;
}

/** Describes what a specific move does on an 8x8 board using exact piece names, squares, and active modifiers */
export function describe8x8MoveOnBoard(
  fen: string,
  uci: string,
  variant: Standard8x8Variant,
  modifiers: GameModifierId[] = [],
  subMovesLeft?: number,
): {
  san: string;
  moverSide: number;
  pieceName: string;
  fromSq: string;
  toSq: string;
  capturedName: string | null;
  promoName: string | null;
  echoMorphedTo: string | null;
  isCastle: boolean;
  isAdjCastle: boolean;
  movedOpponent: boolean;
  givesCheck: boolean;
  isCheckmate: boolean;
  terminalWinReason: 'king-captured' | 'extinction' | 'queen-trapped' | null;
  forkTargets: string[];
  actionPhrase: string;
} {
  const probe = new FastChessEngine();
  probe.loadFen(fen, undefined, variant, modifiers, subMovesLeft);
  const moverSide = probe.turn;
  const moverLbl = sideLabel(moverSide);
  const oppLbl = sideLabel(-moverSide);
  const legal = probe.generateLegalMoves();
  const matched = legal.find((m) => moveToUci(m, variant) === uci);

  if (!matched) {
    return {
      san: uci,
      moverSide,
      pieceName: 'piece',
      fromSq: uci.slice(0, 2),
      toSq: uci.slice(2, 4),
      capturedName: null,
      promoName: null,
      echoMorphedTo: null,
      isCastle: false,
      isAdjCastle: false,
      movedOpponent: false,
      givesCheck: false,
      isCheckmate: false,
      terminalWinReason: null,
      forkTargets: [],
      actionPhrase: `${moverLbl} plays ${uci}`,
    };
  }

  const san = probe.moveToSan(matched);
  const from = moveFrom(matched);
  const to = moveTo(matched);
  const flags = moveFlags(matched);
  const promo = movePromo(matched);
  const isAdjCastle = (flags & FLAG_ADJ_CASTLE) !== 0;
  const isQCastle = (flags & FLAG_QCASTLE) !== 0;
  const isCastle = (flags & FLAG_CASTLE) !== 0;
  const isEp = (flags & FLAG_EP) !== 0;
  const isCap = (flags & FLAG_CAPTURE) !== 0;
  const rawPiece = probe.board[from];
  const movedOpponent = rawPiece !== 0 && (rawPiece > 0 ? 1 : -1) !== moverSide;
  const pieceType = Math.abs(rawPiece);
  const capType = isCastle || isQCastle || isAdjCastle ? 0 : isEp ? 1 : isCap ? Math.abs(probe.board[to]) : 0;

  const pieceName = PIECE_NAMES_8X8[pieceType] || 'Piece';
  const fromSq = sqToAlg(from);
  const capturedName = capType ? PIECE_NAMES_8X8[capType] : null;
  const promoName = promo ? PIECE_NAMES_8X8[promo] : null;

  probe.makeMove(matched);
  const destSqNum = resolveMoveDest8x8(probe, from, to, flags, moverSide);
  const toSq = sqToAlg(destSqNum);
  const afterPieceType = Math.abs(probe.board[destSqNum]);
  const echoMorphedTo =
    variant === 'echo' && isCap && pieceType !== 6 && capType !== 6 && afterPieceType !== pieceType
      ? PIECE_NAMES_8X8[afterPieceType]
      : null;

  let terminalWinReason: 'king-captured' | 'extinction' | 'queen-trapped' | null = null;
  if (probe.hasMod('capture-king') && probe.isTerminalWin(moverSide)) {
    terminalWinReason = 'king-captured';
  } else if (probe.hasMod('extinction') && probe.isTerminalWin(moverSide)) {
    terminalWinReason = 'extinction';
  }

  const isRQ = probe.hasMod('queen-is-royal');
  const givesCheck = !probe.isNoCheckMode() && probe.isRoyalInCheck(-moverSide);
  const oppHasNoMoves = probe.turn !== moverSide && probe.generateLegalMoves().length === 0;
  const isCheckmate = givesCheck && oppHasNoMoves && !isRQ && probe.isKingAttacked(-moverSide);
  if (!terminalWinReason && givesCheck && oppHasNoMoves && isRQ && probe.isRoyalQueenAttacked(-moverSide)) {
    terminalWinReason = 'queen-trapped';
  }

  const forkTargets: string[] = [];
  if (!isCastle && !isQCastle && !isAdjCastle && !movedOpponent) {
    const moverVal = pieceVal8x8(afterPieceType, isRQ) || 100;
    const attacked = getDirectAttackedEnemies8x8(probe, destSqNum, moverSide);
    for (const t of attacked) {
      const tVal = pieceVal8x8(t.pieceType, isRQ);
      const isRoyalTarget = isRQ ? t.pieceType === 5 : t.pieceType === 6;
      if (isRoyalTarget || (tVal >= 320 && (tVal > moverVal || tVal >= 500 || !probe.isSquareAttacked(t.sq, -moverSide)))) {
        forkTargets.push(`${oppLbl}'s ${PIECE_NAMES_8X8[t.pieceType]} on ${sqToAlg(t.sq)}`);
      }
    }
  }

  let actionPhrase = `${moverLbl}'s ${pieceName} moves from ${fromSq} to ${toSq}`;
  if (movedOpponent) {
    actionPhrase = capturedName
      ? `${moverLbl} takes control of ${oppLbl}'s ${pieceName} on ${fromSq} and moves it to ${toSq} (capturing ${moverLbl}'s ${capturedName})`
      : `${moverLbl} takes control of ${oppLbl}'s ${pieceName} on ${fromSq} and moves it to ${toSq}`;
  } else if (isAdjCastle) {
    actionPhrase = `${moverLbl} executes a Swap Castle (${san}), switching the ${pieceName} on ${fromSq} with the adjacent Rook on ${toSq}`;
  } else if (isQCastle) {
    actionPhrase =
      san.startsWith('Q-O-O-O')
        ? `${moverLbl} castles the Royal Queen queenside (${san}), tucking the Queen onto ${toSq} and activating the Rook`
        : `${moverLbl} castles the Royal Queen kingside (${san}), moving the Queen to ${toSq} and activating the Rook`;
  } else if (isCastle) {
    actionPhrase =
      san.startsWith('O-O-O')
        ? `${moverLbl} castles queenside (${san}), moving the King to ${toSq} and activating the Rook`
        : `${moverLbl} castles kingside (${san}), tucking the King onto ${toSq} and activating the Rook`;
  } else if (echoMorphedTo && capturedName) {
    const direction = PIECE_VALUES[afterPieceType] > PIECE_VALUES[pieceType] ? 'transforming up into' : 'morphing into';
    actionPhrase = `${moverLbl}'s ${pieceName} on ${fromSq} captures ${oppLbl}'s ${capturedName} on ${toSq}, ${direction} a ${moverLbl} ${echoMorphedTo}`;
  } else if (promoName && pieceType === 3) {
    actionPhrase = capturedName
      ? `${moverLbl}'s Bishop on ${fromSq} captures ${oppLbl}'s ${capturedName} on ${toSq} and ascends into a ${promoName}`
      : `${moverLbl}'s Bishop reaches the back rank on ${toSq} and ascends into a ${promoName}`;
  } else if (promoName && capturedName) {
    actionPhrase = `${moverLbl}'s Pawn on ${fromSq} captures ${oppLbl}'s ${capturedName} on ${toSq} and promotes into a ${promoName}`;
  } else if (promoName) {
    actionPhrase = `${moverLbl}'s Pawn advances from ${fromSq} to ${toSq} and promotes into a ${promoName}`;
  } else if (capturedName) {
    actionPhrase = `${moverLbl}'s ${pieceName} on ${fromSq} captures ${oppLbl}'s ${capturedName} on ${toSq}`;
  }

  if (givesCheck && !isCheckmate && !terminalWinReason) {
    actionPhrase += isRQ && probe.isRoyalQueenAttacked(-moverSide)
      ? `, checking ${oppLbl}'s Royal Queen`
      : ' with check';
  }

  return {
    san,
    moverSide,
    pieceName,
    fromSq,
    toSq,
    capturedName,
    promoName,
    echoMorphedTo,
    isCastle: isCastle || isQCastle,
    isAdjCastle,
    movedOpponent,
    givesCheck,
    isCheckmate,
    terminalWinReason,
    forkTargets,
    actionPhrase,
  };
}

/** Converts an 8x8 UCI PV into SAN lines & detects the mating square without chess.js */
export function uciLineToSan8x8(
  startFen: string,
  uciMoves: string[],
  variant: Standard8x8Variant,
  modifiers: GameModifierId[] = [],
  subMovesLeft?: number,
): { sanLine: string[]; mateSquare: string | null; firstReplyDetail: string | null } {
  const sanLine: string[] = [];
  let mateSquare: string | null = null;
  let firstReplyDetail: string | null = null;

  const probe = new FastChessEngine();
  probe.loadFen(startFen, undefined, variant, modifiers, subMovesLeft);

  for (let idx = 0; idx < uciMoves.length; idx++) {
    const u = uciMoves[idx];
    const legal = probe.generateLegalMoves();
    const m = legal.find((lm) => moveToUci(lm, variant) === u);
    if (!m) break;

    if (idx === 0) {
      const repSide = probe.turn;
      const repLbl = sideLabel(repSide);
      const victimLbl = sideLabel(-repSide);
      const f = moveFrom(m);
      const t = moveTo(m);
      const fl = moveFlags(m);
      const pType = Math.abs(probe.board[f]);
      const capType = (fl & FLAG_EP) !== 0 ? 1 : (fl & FLAG_CAPTURE) !== 0 ? Math.abs(probe.board[t]) : 0;
      const san0 = probe.moveToSan(m);
      if (capType > 0) {
        firstReplyDetail = `${repLbl}'s ${PIECE_NAMES_8X8[pType]} on ${sqToAlg(f)} can capture ${victimLbl}'s ${PIECE_NAMES_8X8[capType]} on ${sqToAlg(t)} (${san0})`;
      } else {
        firstReplyDetail = `${repLbl} can strike back with ${san0} (${PIECE_NAMES_8X8[pType]} to ${sqToAlg(t)})`;
      }
    }

    const san = probe.moveToSan(m);
    sanLine.push(san);
    probe.makeMove(m);

    if (probe.isTerminalLoss(probe.turn) || (!probe.isNoCheckMode() && probe.isRoyalInCheck(probe.turn) && probe.generateLegalMoves().length === 0)) {
      const destSq = resolveMoveDest8x8(probe, moveFrom(m), moveTo(m), moveFlags(m), -probe.turn);
      mateSquare = sqToAlg(destSq);
      break;
    }
  }

  return { sanLine, mateSquare, firstReplyDetail };
}

/** Finds any newly hanging piece of `moverSide` that the opponent can LEGALLY capture on `fenAfter` */
export function findExposedPieceOnBoard8x8(
  fenAfter: string,
  moverSide: number,
  variant: Standard8x8Variant,
  modifiers: GameModifierId[] = [],
): string | null {
  const probe = new FastChessEngine();
  probe.loadFen(fenAfter, undefined, variant, modifiers);
  if (probe.turn === moverSide) return null;
  const oppLegal = probe.generateLegalMoves();
  if (oppLegal.length === 0) return null;

  const isRQ = probe.hasMod('queen-is-royal');
  const moverLbl = sideLabel(moverSide);
  const oppLbl = sideLabel(-moverSide);
  let worstHanging: { val: number; text: string } | null = null;

  for (let r = 0; r < 8; r++) {
    for (let f = 0; f < 8; f++) {
      const sq = (r << 4) | f;
      const p = probe.board[sq];
      if (p === 0 || p * moverSide <= 0) continue;
      const pType = Math.abs(p);
      if (pType === 6 && !probe.isNoCheckMode() && !isRQ) continue;
      if (pType === 5 && isRQ) continue;
      const val = pType === 6 ? (isRQ ? 160 : 1200) : PIECE_VALUES[pType];

      // Find lowest-value LEGAL opponent capture onto `sq`
      let att: { sq: number; pieceType: number; val: number } | null = null;
      for (let i = 0; i < oppLegal.length; i++) {
        const om = oppLegal[i];
        const fl = moveFlags(om);
        if ((fl & FLAG_CAPTURE) === 0 || (fl & FLAG_EP) !== 0) continue;
        if (moveTo(om) !== sq) continue;
        const oFrom = moveFrom(om);
        const attType = Math.abs(probe.board[oFrom]);
        const attVal = pieceVal8x8(attType, isRQ);
        if (!att || attVal < att.val) {
          att = { sq: oFrom, pieceType: attType, val: attVal };
        }
      }
      if (!att) continue;
      const defended = probe.isSquareAttacked(sq, moverSide);
      if ((!defended && val >= 320) || att.val < val - 150) {
        const netRisk = defended ? val - att.val : val;
        if (!worstHanging || netRisk > worstHanging.val) {
          worstHanging = {
            val: netRisk,
            text: `leaving ${moverLbl}'s ${PIECE_NAMES_8X8[pType]} on ${sqToAlg(sq)} vulnerable to ${oppLbl}'s ${PIECE_NAMES_8X8[att.pieceType]} on ${sqToAlg(att.sq)}`,
          };
        }
      }
    }
  }
  return worstHanging?.text ?? null;
}


export function formatListNatural(items: string[]): string {
  if (items.length === 0) return '';
  if (items.length === 1) return items[0];
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(', ')}, and ${items[items.length - 1]}`;
}

export function forkCountLabel(targets: Array<{ pieceType: number; sq: number }>): string {
  if (targets.length === 2) {
    const hasK = targets.some((t) => t.pieceType === 6);
    const hasQ = targets.some((t) => t.pieceType === 5);
    return hasK && hasQ ? 'royal ' : '';
  }
  if (targets.length === 3) return 'three-way ';
  if (targets.length === 4) return 'four-way ';
  return `${targets.length}-way `;
}

/** Finds valuable enemy pieces directly attacked from `fromSq` on a 16x8 or 16x16 big board */

// ============================================================================
// 8x8 BRILLIANT SACRIFICE REFUTATION EXPLAINER
// ============================================================================

function detectPinOrSkewer8x8(
  engine: FastChessEngine,
  fromSq: number,
  moverSide: number,
): { kind: 'pin' | 'skewer'; frontType: number; frontSq: number; backType: number; backSq: number } | null {
  const b = engine.board;
  const pieceType = Math.abs(b[fromSq]);
  if (pieceType !== 3 && pieceType !== 4 && pieceType !== 5) return null;
  const maxStep = engine.hasMod('max-range-3') ? 3 : 7;
  const isBackrooms = engine.variant === 'backrooms';
  const isRQ = engine.hasMod('queen-is-royal');
  const dirs =
    pieceType === 3
      ? [-17, -15, 15, 17]
      : pieceType === 4 || (isBackrooms && pieceType === 5)
        ? [-16, 16, -1, 1]
        : [-17, -15, 15, 17, -16, 16, -1, 1];

  let best: { score: number; kind: 'pin' | 'skewer'; frontType: number; frontSq: number; backType: number; backSq: number } | null = null;
  for (const d of dirs) {
    let sq = fromSq + d;
    let step = 1;
    let front: { type: number; sq: number } | null = null;
    while ((sq & 0x88) === 0 && step <= maxStep) {
      const p = b[sq];
      if (p !== 0) {
        if (p * moverSide > 0) break; // blocked by own piece
        // Backrooms Bishop cannot attack or pin a piece standing at distance 2
        if (isBackrooms && pieceType === 3 && step === 2) break;
        const t = Math.abs(p);
        if (!front) {
          front = { type: t, sq };
        } else {
          const backVal = t === 6 && !isRQ ? 20000 : pieceVal8x8(t, isRQ, isBackrooms);
          const frontVal = front.type === 6 && !isRQ ? 20000 : pieceVal8x8(front.type, isRQ, isBackrooms);
          if (t === 6 && !isRQ && frontVal >= 290 && !engine.isNoCheckMode()) {
            const sc = frontVal + 500;
            if (!best || sc > best.score) {
              best = { score: sc, kind: 'pin', frontType: front.type, frontSq: front.sq, backType: t, backSq: sq };
            }
          } else if (front.type === 6 && !isRQ && backVal >= 450) {
            const sc = backVal + 600;
            if (!best || sc > best.score) {
              best = { score: sc, kind: 'skewer', frontType: front.type, frontSq: front.sq, backType: t, backSq: sq };
            }
          } else if (frontVal >= 480 && backVal >= 480 && frontVal >= backVal) {
            const sc = backVal + 200;
            if (!best || sc > best.score) {
              best = { score: sc, kind: 'skewer', frontType: front.type, frontSq: front.sq, backType: t, backSq: sq };
            }
          } else if (backVal >= 650 && frontVal >= 290 && frontVal < backVal) {
            const sc = frontVal + 150;
            if (!best || sc > best.score) {
              best = { score: sc, kind: 'pin', frontType: front.type, frontSq: front.sq, backType: t, backSq: sq };
            }
          }
          break;
        }
      }
      sq += d;
      step++;
    }
  }
  return best
    ? { kind: best.kind, frontType: best.frontType, frontSq: best.frontSq, backType: best.backType, backSq: best.backSq }
    : null;
}

function getForkTargets8x8(
  probe: FastChessEngine,
  fromSq: number,
  moverSide: number,
  moverPieceType: number,
): Array<{ pieceType: number; sq: number }> {
  const isRQ = probe.hasMod('queen-is-royal');
  const isBackrooms = probe.variant === 'backrooms';
  const moverVal = pieceVal8x8(moverPieceType, isRQ, isBackrooms) || 100;
  const targets = getDirectAttackedEnemies8x8(probe, fromSq, moverSide).filter((t) => {
    const tVal = pieceVal8x8(t.pieceType, isRQ, isBackrooms);
    return (
      t.pieceType === 6 ||
      tVal >= 480 ||
      tVal > moverVal ||
      (tVal >= 290 && !probe.isSquareAttacked(t.sq, -moverSide))
    );
  });
  targets.sort(
    (a, b) =>
      (b.pieceType === 6 && !isRQ ? 20000 : pieceVal8x8(b.pieceType, isRQ, isBackrooms)) -
      (a.pieceType === 6 && !isRQ ? 20000 : pieceVal8x8(a.pieceType, isRQ, isBackrooms)),
  );
  return targets;
}

export function explainBrilliantWhy8x8(
  fenAfter: string,
  moverSide: number,
  sacPieceName: string,
  sacSqAlg: string,
  attackerSqAlg: string | null,
  variant: Standard8x8Variant,
  modifiers: GameModifierId[] = [],
  subMovesLeft?: number,
  mateClause?: string,
): { shortWhy: string; detailWhy: string } {
  const moverLbl = sideLabel(moverSide);
  const oppLbl = sideLabel(-moverSide);
  const probe = new FastChessEngine();
  probe.loadFen(fenAfter, undefined, variant, modifiers, subMovesLeft);

  // Special case: Double Move or similar modifier where mover still has a turn
  if (probe.turn === moverSide) {
    const nextBest = probe.searchAllRootMoves(3, 85)[0];
    if (nextBest) {
      const nSan = probe.moveToSan(nextBest.move);
      return {
        shortWhy: `${moverLbl} sacrifices the ${sacPieceName} to follow up immediately with ${nSan}!`,
        detailWhy: `${moverLbl} leaves the ${sacPieceName} on ${sacSqAlg} to strike immediately with ${nSan}!`,
      };
    }
  }

  const isRQ = probe.hasMod('queen-is-royal');
  const royalName = isRQ ? 'Royal Queen' : 'King';
  const oppLegal = probe.generateLegalMoves();
  const acceptMoves = oppLegal.filter(
    (m) => (moveFlags(m) & (FLAG_CASTLE | FLAG_QCASTLE)) === 0 && sqToAlg(moveTo(m)) === sacSqAlg,
  );

  if (acceptMoves.length === 0) {
    const inCheck = !probe.isNoCheckMode() && probe.isRoyalInCheck(-moverSide);
    if (inCheck) {
      return {
        shortWhy: `${oppLbl} cannot even take the ${sacPieceName} because ${oppLbl}'s ${royalName} is in check${mateClause ? `, ${mateClause}` : ''}.`,
        detailWhy: `${moverLbl} leaves the ${sacPieceName} en prise on ${sacSqAlg}, and ${oppLbl} cannot legally take it because ${oppLbl}'s ${royalName} is in check${mateClause ? `, ${mateClause}` : ''}.`,
      };
    }
    return {
      shortWhy: `${oppLbl} cannot legally take the ${sacPieceName} on ${sacSqAlg} because the attacker is pinned to the ${royalName}.`,
      detailWhy: `${moverLbl} puts the ${sacPieceName} on ${sacSqAlg}, where ${oppLbl} cannot legally capture it because the would-be capturer is pinned to the ${royalName}${mateClause ? `, ${mateClause}` : ''}.`,
    };
  }

  // Prefer the known lowest attacker if legal, otherwise lowest-value legal capturer
  acceptMoves.sort((a, b) => {
    const aMatch = attackerSqAlg && sqToAlg(moveFrom(a)) === attackerSqAlg ? 0 : 1;
    const bMatch = attackerSqAlg && sqToAlg(moveFrom(b)) === attackerSqAlg ? 0 : 1;
    if (aMatch !== bMatch) return aMatch - bMatch;
    const tA = Math.abs(probe.board[moveFrom(a)]);
    const tB = Math.abs(probe.board[moveFrom(b)]);
    const vA = pieceVal8x8(tA, isRQ) || 999;
    const vB = pieceVal8x8(tB, isRQ) || 999;
    return vA - vB;
  });

  const acceptMove = acceptMoves[0];
  const acceptSan = probe.moveToSan(acceptMove);
  probe.makeMove(acceptMove);

  const refBest = probe.searchAllRootMoves(4, 115)[0];
  if (!refBest) {
    return {
      shortWhy: `If ${oppLbl} takes the ${sacPieceName}, ${moverLbl} breaks through${mateClause ? `, ${mateClause}` : ' decisively'}.`,
      detailWhy: `If ${oppLbl} takes the ${sacPieceName} on ${sacSqAlg} (${acceptSan}), ${moverLbl}'s attack breaks straight through${mateClause ? `, ${mateClause}` : ''}.`,
    };
  }

  const pMove = refBest.move;
  const pSan = probe.moveToSan(pMove);
  const pFrom = moveFrom(pMove);
  const pTo = moveTo(pMove);
  const pFlags = moveFlags(pMove);
  const pPromo = movePromo(pMove);
  const pType = Math.abs(probe.board[pFrom]);
  const pName = PIECE_NAMES_8X8[pType] || 'Piece';
  const pCapType =
    (pFlags & FLAG_EP) !== 0
      ? 1
      : (pFlags & FLAG_CAPTURE) !== 0
        ? Math.abs(probe.board[pTo])
        : 0;
  const refEval = scoreToEval(refBest.scoreWhite, refBest.mate);

  probe.makeMove(pMove);
  const pDest = resolveMoveDest8x8(probe, pFrom, pTo, pFlags, moverSide);
  const afterType = Math.abs(probe.board[pDest]);
  const afterName = PIECE_NAMES_8X8[afterType] || pName;
  const givesCheck = !probe.isNoCheckMode() && probe.isRoyalInCheck(-moverSide);
  const oppReplies = probe.turn !== moverSide ? probe.generateLegalMoves() : [1];
  const isImmediateMate =
    probe.isTerminalWin(moverSide) || (givesCheck && oppReplies.length === 0);

  // 1. Immediate checkmate / terminal win
  if (isImmediateMate) {
    return {
      shortWhy: `If ${oppLbl} takes the ${sacPieceName}, ${moverLbl} delivers checkmate with ${pSan}!`,
      detailWhy: `If ${oppLbl} takes the ${sacPieceName} on ${sacSqAlg} (${acceptSan}), ${moverLbl} delivers immediate checkmate with ${pSan}!`,
    };
  }

  // 2. Multi-way / Royal Fork on the immediate refutation move
  const isPCastle = (pFlags & (FLAG_CASTLE | FLAG_QCASTLE)) !== 0;
  const rawAttacked = !isPCastle ? getDirectAttackedEnemies8x8(probe, pDest, moverSide) : [];
  const forkTargets = !isPCastle ? getForkTargets8x8(probe, pDest, moverSide, afterType) : [];
  if (forkTargets.length >= 2) {
    const adj = forkCountLabel(forkTargets);
    const targetNames = forkTargets
      .slice(0, 4)
      .map((t) => `${PIECE_NAMES_8X8[t.pieceType]} on ${sqToAlg(t.sq)}`);
    const mateSuffix =
      refBest.score > MATE_SCORE - 200
        ? ` and forces checkmate in ${refBest.mate ? Math.abs(refBest.mate) : 2}`
        : '';
    return {
      shortWhy: `If ${oppLbl} takes the ${sacPieceName}, ${moverLbl} has a ${adj}${afterName} fork (${pSan})${mateSuffix}!`,
      detailWhy: `If ${oppLbl} takes the ${sacPieceName} on ${sacSqAlg} (${acceptSan}), ${moverLbl} has a ${adj}${afterName} fork with ${pSan}, simultaneously attacking ${oppLbl}'s ${formatListNatural(targetNames)}${mateSuffix}!`,
    };
  }

  // 3. Forced checkmate in N
  if (refBest.score > MATE_SCORE - 200) {
    const mNum = refBest.mate ? Math.abs(refBest.mate) : 2;
    return {
      shortWhy: `If ${oppLbl} takes the ${sacPieceName}, ${moverLbl} forces checkmate in ${mNum} with ${pSan}!`,
      detailWhy: `If ${oppLbl} takes the ${sacPieceName} on ${sacSqAlg} (${acceptSan}), ${moverLbl} forces checkmate in ${mNum} starting with ${pSan}!`,
    };
  }

  // 4. Discovered check (opponent royal is in check, but NOT directly from the moved piece's new square)
  const royalTargetType = isRQ ? 5 : 6;
  const directCheckByMovedPiece = rawAttacked.some((t) => t.pieceType === royalTargetType);
  if (givesCheck && !directCheckByMovedPiece && !isPCastle) {
    const capExtra =
      pCapType >= 3 ? ` while capturing ${oppLbl}'s ${PIECE_NAMES_8X8[pCapType]}` : '';
    return {
      shortWhy: `If ${oppLbl} takes the ${sacPieceName}, ${moverLbl} unleashes a discovered check with ${pSan}${capExtra}!`,
      detailWhy: `If ${oppLbl} takes the ${sacPieceName} on ${sacSqAlg} (${acceptSan}), ${moverLbl} unleashes a discovered check with ${pSan}${capExtra}!`,
    };
  }

  // 5. Pawn promotion
  if (pPromo > 0) {
    const promoName = PIECE_NAMES_8X8[pPromo] || 'Queen';
    return {
      shortWhy: `If ${oppLbl} takes the ${sacPieceName}, ${moverLbl} promotes to a ${promoName} with ${pSan}!`,
      detailWhy: `If ${oppLbl} takes the ${sacPieceName} on ${sacSqAlg} (${acceptSan}), ${moverLbl} promotes a pawn into a ${promoName} with ${pSan}!`,
    };
  }

  // 6. Direct Queen win
  if (pCapType === 5) {
    return {
      shortWhy: `If ${oppLbl} takes the ${sacPieceName}, ${moverLbl} wins ${oppLbl}'s Queen with ${pSan}!`,
      detailWhy: `If ${oppLbl} takes the ${sacPieceName} on ${sacSqAlg} (${acceptSan}), ${moverLbl} immediately wins ${oppLbl}'s Queen on ${sqToAlg(pTo)} with ${pSan}!`,
    };
  }

  // 7. 2-move tactical follow-up (e.g. check -> Queen win, check -> multi-way fork, check -> promotion/mate)
  if (probe.turn === -moverSide && oppReplies.length > 0) {
    const oppDef = probe.searchAllRootMoves(2, 45)[0];
    if (oppDef && probe.makeMove(oppDef.move)) {
      const followBest = probe.searchAllRootMoves(2, 45)[0];
      if (followBest && probe.turn === moverSide) {
        const fMove = followBest.move;
        const fSan = probe.moveToSan(fMove);
        const fFrom = moveFrom(fMove);
        const fTo = moveTo(fMove);
        const fFlags = moveFlags(fMove);
        const fPromo = movePromo(fMove);
        const fType = Math.abs(probe.board[fFrom]);
        const fCapType =
          (fFlags & FLAG_EP) !== 0
            ? 1
            : (fFlags & FLAG_CAPTURE) !== 0
              ? Math.abs(probe.board[fTo])
              : 0;

        probe.makeMove(fMove);
        const fDest = resolveMoveDest8x8(probe, fFrom, fTo, fFlags, moverSide);
        const fAfterType = Math.abs(probe.board[fDest]);
        const fAfterName = PIECE_NAMES_8X8[fAfterType] || PIECE_NAMES_8X8[fType] || 'Piece';
        const fCheck = !probe.isNoCheckMode() && probe.isRoyalInCheck(-moverSide);
        const fMate =
          probe.isTerminalWin(moverSide) ||
          (fCheck && probe.turn !== moverSide && probe.generateLegalMoves().length === 0);

        if (fMate) {
          return {
            shortWhy: `If ${oppLbl} takes the ${sacPieceName}, ${moverLbl} plays ${pSan} followed by ${fSan}, delivering checkmate!`,
            detailWhy: `If ${oppLbl} takes the ${sacPieceName} on ${sacSqAlg} (${acceptSan}), ${moverLbl} plays ${pSan} and follows up with ${fSan}, checkmating ${oppLbl}!`,
          };
        }

        const fForks = (fFlags & (FLAG_CASTLE | FLAG_QCASTLE)) === 0 ? getForkTargets8x8(probe, fDest, moverSide, fAfterType) : [];
        if (fForks.length >= 2) {
          const adj = forkCountLabel(fForks);
          const targetNames = fForks
            .slice(0, 4)
            .map((t) => `${PIECE_NAMES_8X8[t.pieceType]} on ${sqToAlg(t.sq)}`);
          return {
            shortWhy: `If ${oppLbl} takes the ${sacPieceName}, ${moverLbl} plays ${pSan} into a ${adj}${fAfterName} fork (${fSan})!`,
            detailWhy: `If ${oppLbl} takes the ${sacPieceName} on ${sacSqAlg} (${acceptSan}), ${moverLbl} plays ${pSan} followed by a ${adj}${fAfterName} fork (${fSan}), attacking ${oppLbl}'s ${formatListNatural(targetNames)}!`,
          };
        }

        if (fPromo > 0) {
          const promoName = PIECE_NAMES_8X8[fPromo] || 'Queen';
          return {
            shortWhy: `If ${oppLbl} takes the ${sacPieceName}, ${moverLbl} plays ${pSan} and promotes to a ${promoName} (${fSan})!`,
            detailWhy: `If ${oppLbl} takes the ${sacPieceName} on ${sacSqAlg} (${acceptSan}), ${moverLbl} plays ${pSan} and promotes a pawn into a ${promoName} with ${fSan}!`,
          };
        }

        if (fCapType >= 4 && fCapType > pCapType) {
          const capName = PIECE_NAMES_8X8[fCapType];
          return {
            shortWhy: `If ${oppLbl} takes the ${sacPieceName}, ${moverLbl} plays ${pSan} followed by ${fSan}, winning ${oppLbl}'s ${capName}!`,
            detailWhy: `If ${oppLbl} takes the ${sacPieceName} on ${sacSqAlg} (${acceptSan}), ${moverLbl} plays ${pSan} followed by ${fSan}, winning ${oppLbl}'s ${capName} on ${sqToAlg(fTo)}!`,
          };
        }
      }
      // Restore probe to state right after pMove for pin/skewer check below
      probe.loadFen(fenAfter, undefined, variant, modifiers, subMovesLeft);
      probe.makeMove(acceptMove);
      probe.makeMove(pMove);
    }
  }

  // 8. Direct Rook win
  if (pCapType === 4) {
    return {
      shortWhy: `If ${oppLbl} takes the ${sacPieceName}, ${moverLbl} wins ${oppLbl}'s Rook with ${pSan}!`,
      detailWhy: `If ${oppLbl} takes the ${sacPieceName} on ${sacSqAlg} (${acceptSan}), ${moverLbl} immediately wins ${oppLbl}'s Rook on ${sqToAlg(pTo)} with ${pSan}!`,
    };
  }

  // 9. Pin or Skewer created by pMove
  const pinSkewer = detectPinOrSkewer8x8(probe, pDest, moverSide);
  if (pinSkewer) {
    const frontName = PIECE_NAMES_8X8[pinSkewer.frontType];
    const backName = PIECE_NAMES_8X8[pinSkewer.backType];
    const frontAlg = sqToAlg(pinSkewer.frontSq);
    const backAlg = sqToAlg(pinSkewer.backSq);
    if (pinSkewer.kind === 'skewer') {
      return {
        shortWhy: `If ${oppLbl} takes the ${sacPieceName}, ${moverLbl} skewers ${oppLbl}'s ${frontName} and ${backName} with ${pSan}!`,
        detailWhy: `If ${oppLbl} takes the ${sacPieceName} on ${sacSqAlg} (${acceptSan}), ${moverLbl} plays ${pSan}, skewering ${oppLbl}'s ${frontName} on ${frontAlg} and ${backName} on ${backAlg}!`,
      };
    }
    return {
      shortWhy: `If ${oppLbl} takes the ${sacPieceName}, ${moverLbl} pins ${oppLbl}'s ${frontName} to the ${backName} with ${pSan}!`,
      detailWhy: `If ${oppLbl} takes the ${sacPieceName} on ${sacSqAlg} (${acceptSan}), ${moverLbl} plays ${pSan}, pinning ${oppLbl}'s ${frontName} on ${frontAlg} to the ${backName} on ${backAlg}!`,
    };
  }

  // 10. Minor piece capture or concrete crushing continuation
  if (pCapType >= 2) {
    const capName = PIECE_NAMES_8X8[pCapType];
    return {
      shortWhy: `If ${oppLbl} takes the ${sacPieceName}, ${moverLbl} wins ${oppLbl}'s ${capName} with ${pSan} (${formatEvalReadable(refEval)}).`,
      detailWhy: `If ${oppLbl} takes the ${sacPieceName} on ${sacSqAlg} (${acceptSan}), ${moverLbl} wins ${oppLbl}'s ${capName} on ${sqToAlg(pTo)} with ${pSan} for a winning position (${formatEvalReadable(refEval)}).`,
    };
  }

  return {
    shortWhy: `If ${oppLbl} takes the ${sacPieceName}, ${moverLbl} punishes it with ${pSan}${givesCheck ? ' with check' : ''} (${formatEvalReadable(refEval)}).`,
    detailWhy: `If ${oppLbl} takes the ${sacPieceName} on ${sacSqAlg} (${acceptSan}), ${moverLbl} strikes back with ${pSan}${givesCheck ? ', checking the King' : ''} to seize a decisive advantage (${formatEvalReadable(refEval)}).`,
  };
}
