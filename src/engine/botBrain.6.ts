import type {
  EvalScore,
  GameModifierId,
  MoveClassification,
} from '../types/chess.ts';
import {
  TinyhouseEngine,
  TH_BOARD_VALUE,
  TH_MATE_SCORE,
  TH_PIECE_NAME,
  thMoveFrom,
  thMoveIsCapture,
  thMoveIsDrop,
  thMovePromo,
  thMoveTo,
  thMoveToUci,
  thSqToAlg,
} from './tinyhouseEngine.ts';
import {
  scoreToEval,
  sideLabel,
  winProbability,
} from './botBrain.1.ts';
import {
  evaluateTinyhouseSacrifice,
  findLowestAttackerTinyhouse,
  getDirectAttackedEnemiesTinyhouse,
} from './botBrain.2.ts';
import {
  forkCountLabel,
  formatEvalReadable,
  formatListNatural,
  type MoveAnalysisResult,
} from './botBrain.5.ts';

// ============================================================================
// TINY HOUSE 4x4 MOVE CLASSIFICATION & BOARD-GROUNDED EXPLANATIONS
// ============================================================================

function explainBrilliantWhyTinyhouse(
  fenBefore: string,
  playedMove: number,
  moverSide: number,
  sacPieceName: string,
  sacSqAlg: string,
  modifiers: GameModifierId[] = [],
  subMovesLeft?: number,
): { shortWhy: string; detailWhy: string } {
  const moverLbl = sideLabel(moverSide);
  const oppLbl = sideLabel(-moverSide);
  const probe = new TinyhouseEngine();
  probe.loadFen(fenBefore, undefined, modifiers, subMovesLeft);

  if (!probe.makeMove(playedMove)) {
    return {
      shortWhy: `${moverLbl} sacrifices the ${sacPieceName} on ${sacSqAlg} for a decisive attack.`,
      detailWhy: `${moverLbl} offers the ${sacPieceName} on ${sacSqAlg} to unleash a decisive tactical strike.`,
    };
  }

  const oppLegal = probe.generateLegalMoves();
  const acceptMoves = oppLegal.filter((m) => !thMoveIsDrop(m) && thSqToAlg(thMoveTo(m)) === sacSqAlg);
  if (acceptMoves.length === 0) {
    const inCheck = !probe.isNoCheckMode() && probe.isInCheck(-moverSide);
    return inCheck
      ? {
          shortWhy: `${oppLbl} cannot even take the ${sacPieceName} because ${oppLbl}'s King is in check.`,
          detailWhy: `${moverLbl} leaves the ${sacPieceName} en prise on ${sacSqAlg}, and ${oppLbl} cannot legally take it because ${oppLbl}'s King is in check.`,
        }
      : {
          shortWhy: `${oppLbl} cannot legally capture the ${sacPieceName} on ${sacSqAlg} without exposing the King.`,
          detailWhy: `${moverLbl} places the ${sacPieceName} on ${sacSqAlg}, where ${oppLbl} cannot legally capture it because the would-be capturer is pinned to the King.`,
        };
  }

  acceptMoves.sort((a, b) => {
    const tA = Math.abs(probe.board[thMoveFrom(a)]);
    const tB = Math.abs(probe.board[thMoveFrom(b)]);
    const vA = tA === 5 ? 20000 : (TH_BOARD_VALUE[tA] ?? 999);
    const vB = tB === 5 ? 20000 : (TH_BOARD_VALUE[tB] ?? 999);
    return vA - vB;
  });
  const acceptMove = acceptMoves[0];
  const acceptSan = probe.moveToSan(acceptMove);
  probe.makeMove(acceptMove);

  const refBest = probe.searchAllRootMoves(4, 90)[0];
  if (!refBest) {
    return {
      shortWhy: `If ${oppLbl} takes the ${sacPieceName}, ${moverLbl} breaks through decisively.`,
      detailWhy: `If ${oppLbl} takes the ${sacPieceName} on ${sacSqAlg} (${acceptSan}), ${moverLbl}'s attack breaks straight through.`,
    };
  }

  const pMove = refBest.move;
  const pSan = probe.moveToSan(pMove);
  const pIsDrop = thMoveIsDrop(pMove);
  const pFrom = thMoveFrom(pMove);
  const pTo = thMoveTo(pMove);
  const pType = pIsDrop ? pFrom - 15 : Math.abs(probe.board[pFrom]);
  const pName = TH_PIECE_NAME[pType] || 'Piece';
  const pCapType = !pIsDrop && thMoveIsCapture(pMove) ? Math.abs(probe.board[pTo]) : 0;
  const pPromo = thMovePromo(pMove);
  const refEval = scoreToEval(refBest.scoreWhite, refBest.mate);

  probe.makeMove(pMove);
  const afterType = Math.abs(probe.board[pTo]);
  const afterName = TH_PIECE_NAME[afterType] || pName;
  const givesCheck = !probe.isNoCheckMode() && probe.isInCheck(-moverSide);
  const oppAfter = probe.turn !== moverSide ? probe.generateLegalMoves() : [1];
  const isImmediateWin =
    probe.isTerminalWin(moverSide) || (!probe.isNoCheckMode() && givesCheck && oppAfter.length === 0);

  if (isImmediateWin) {
    return {
      shortWhy: `If ${oppLbl} takes the ${sacPieceName}, ${moverLbl} delivers checkmate with ${pSan}!`,
      detailWhy: `If ${oppLbl} takes the ${sacPieceName} on ${sacSqAlg} (${acceptSan}), ${moverLbl} immediately delivers checkmate with ${pSan}!`,
    };
  }

  const attacked = getDirectAttackedEnemiesTinyhouse(probe, pTo, moverSide).filter(
    (t) =>
      t.pieceType === 5 ||
      t.pieceType === 4 ||
      t.pieceType === 3 ||
      (TH_BOARD_VALUE[t.pieceType] ?? 0) > (TH_BOARD_VALUE[afterType] ?? 0),
  );
  attacked.sort((a, b) => (b.pieceType === 5 ? 20000 : TH_BOARD_VALUE[b.pieceType] ?? 0) - (a.pieceType === 5 ? 20000 : TH_BOARD_VALUE[a.pieceType] ?? 0));

  if (attacked.length >= 2) {
    const mappedForLabel = attacked.map((t) => ({
      pieceType: t.pieceType === 5 ? 6 : t.pieceType === 4 ? 5 : t.pieceType,
      sq: t.sq,
    }));
    const adj = forkCountLabel(mappedForLabel);
    const targetNames = attacked
      .slice(0, 4)
      .map((t) => `${TH_PIECE_NAME[t.pieceType]} on ${thSqToAlg(t.sq)}`);
    const mateSuffix =
      refBest.score > TH_MATE_SCORE - 200
        ? ` (forcing a win in ${refBest.mate ? Math.abs(refBest.mate) : 2})`
        : '';
    return {
      shortWhy: `If ${oppLbl} takes the ${sacPieceName}, ${moverLbl} has a ${adj}${afterName} fork (${pSan})${mateSuffix}!`,
      detailWhy: `If ${oppLbl} takes the ${sacPieceName} on ${sacSqAlg} (${acceptSan}), ${moverLbl} has a ${adj}${afterName} fork with ${pSan}, attacking ${oppLbl}'s ${formatListNatural(targetNames)}${mateSuffix}!`,
    };
  }

  if (refBest.score > TH_MATE_SCORE - 200) {
    const mNum = refBest.mate ? Math.abs(refBest.mate) : 2;
    return {
      shortWhy: `If ${oppLbl} takes the ${sacPieceName}, ${moverLbl} forces checkmate in ${mNum} with ${pSan}!`,
      detailWhy: `If ${oppLbl} takes the ${sacPieceName} on ${sacSqAlg} (${acceptSan}), ${moverLbl} forces checkmate in ${mNum} starting with ${pSan}!`,
    };
  }

  if (pPromo > 0) {
    const promoName = TH_PIECE_NAME[pPromo] || 'Queen';
    return {
      shortWhy: `If ${oppLbl} takes the ${sacPieceName}, ${moverLbl} promotes to a ${promoName} with ${pSan}!`,
      detailWhy: `If ${oppLbl} takes the ${sacPieceName} on ${sacSqAlg} (${acceptSan}), ${moverLbl} promotes into a ${promoName} with ${pSan}!`,
    };
  }

  if (pCapType >= 3) {
    const capName = TH_PIECE_NAME[pCapType];
    return {
      shortWhy: `If ${oppLbl} takes the ${sacPieceName}, ${moverLbl} wins ${oppLbl}'s ${capName} with ${pSan}!`,
      detailWhy: `If ${oppLbl} takes the ${sacPieceName} on ${sacSqAlg} (${acceptSan}), ${moverLbl} immediately wins ${oppLbl}'s ${capName} on ${thSqToAlg(pTo)} with ${pSan}!`,
    };
  }

  return {
    shortWhy: `If ${oppLbl} takes the ${sacPieceName}, ${moverLbl} punishes it with ${pSan}${givesCheck ? ' with check' : ''} (${formatEvalReadable(refEval)}).`,
    detailWhy: `If ${oppLbl} takes the ${sacPieceName} on ${sacSqAlg} (${acceptSan}), ${moverLbl} strikes back with ${pSan}${givesCheck ? ', checking the King' : ''} for a decisive advantage (${formatEvalReadable(refEval)}).`,
  };
}

export function analyzeTinyhouseMove(
  th: TinyhouseEngine,
  fenBefore: string,
  uci: string,
  san: string,
  fenAfter: string,
  historyFens?: string[],
  modifiers: GameModifierId[] = [],
  subMovesLeft?: number,
): MoveAnalysisResult {
  th.loadFen(fenBefore, historyFens, modifiers, subMovesLeft);
  const moverSide = th.turn;
  const moverLbl = sideLabel(moverSide);
  const oppLbl = sideLabel(-moverSide);
  const legalBefore = th.generateLegalMoves();
  const matchedMove = legalBefore.find((m) => thMoveToUci(m) === uci);

  let actionPhrase = `${moverLbl} plays ${san}`;
  let toSquare = uci.includes('@') ? uci.slice(2, 4) : uci.slice(2, 4);
  let pieceName = 'piece';
  let forkTargets: string[] = [];

  if (matchedMove !== undefined) {
    const isDrop = thMoveIsDrop(matchedMove);
    const to = thMoveTo(matchedMove);
    toSquare = thSqToAlg(to);
    const promo = thMovePromo(matchedMove);

    if (isDrop) {
      const pType = thMoveFrom(matchedMove) - 15;
      pieceName = TH_PIECE_NAME[pType] || 'piece';
      actionPhrase = `${moverLbl} drops a ${pieceName} from reserve onto ${toSquare}`;
    } else {
      const from = thMoveFrom(matchedMove);
      const fromAlg = thSqToAlg(from);
      const rawP = th.board[from];
      const movedOpp = rawP !== 0 && (rawP > 0 ? 1 : -1) !== moverSide;
      const pType = Math.abs(rawP);
      const capType = Math.abs(th.board[to]);
      pieceName = TH_PIECE_NAME[pType] || 'piece';
      if (movedOpp) {
        actionPhrase = `${moverLbl} takes control of ${oppLbl}'s ${pieceName} on ${fromAlg} and moves it to ${toSquare}`;
      } else if (promo && capType) {
        actionPhrase = `${moverLbl}'s Pawn on ${fromAlg} captures ${oppLbl}'s ${TH_PIECE_NAME[capType]} on ${toSquare} (adding it to reserve) and promotes to a ${TH_PIECE_NAME[promo]}`;
      } else if (promo) {
        actionPhrase = `${moverLbl}'s Pawn advances from ${fromAlg} to ${toSquare} and promotes to a ${TH_PIECE_NAME[promo]}`;
      } else if (capType) {
        actionPhrase = `${moverLbl}'s ${pieceName} on ${fromAlg} captures ${oppLbl}'s ${TH_PIECE_NAME[capType]} on ${toSquare}, adding a ${TH_PIECE_NAME[capType]} to ${moverLbl}'s reserve`;
      } else {
        actionPhrase = `${moverLbl}'s ${pieceName} moves from ${fromAlg} to ${toSquare}`;
      }
    }

    if (th.makeMove(matchedMove)) {
      if (th.isTerminalWin(moverSide)) {
        const winTitle = th.hasMod('capture-king') ? 'King Capture Victory' : 'Total Extinction';
        th.popRepetition();
        th.unmakeMove(matchedMove);
        return {
          classification: 'best',
          evalAfter: { cp: moverSide === 1 ? TH_MATE_SCORE : -TH_MATE_SCORE, mate: 0 },
          comment: `${san} seals ${winTitle}!`,
          detailedExplanation: `${actionPhrase}, winning immediately by ${winTitle}!`,
        };
      }

      const givesCheck = th.isInCheck(-moverSide);
      const oppLegal = th.turn !== moverSide ? th.generateLegalMoves() : [1];
      if (givesCheck && oppLegal.length > 0) actionPhrase += ' with check';

      const attacked = getDirectAttackedEnemiesTinyhouse(th, to, moverSide);
      for (const t of attacked) {
        if (t.pieceType >= 3 || t.pieceType === 5) {
          forkTargets.push(`${oppLbl}'s ${TH_PIECE_NAME[t.pieceType]} on ${thSqToAlg(t.sq)}`);
        }
      }

      if (oppLegal.length === 0 && givesCheck && !th.isNoCheckMode()) {
        th.popRepetition();
        th.unmakeMove(matchedMove);
        return {
          classification: 'best',
          evalAfter: { cp: moverSide === 1 ? TH_MATE_SCORE : -TH_MATE_SCORE, mate: 0 },
          comment: `${san} delivers Checkmate!`,
          detailedExplanation: `${actionPhrase}, delivering immediate checkmate on ${toSquare}! ${oppLbl}'s King has no escape squares.`,
        };
      }

      if (oppLegal.length === 0) {
        actionPhrase += ', resulting in a draw by stalemate';
      }

      th.popRepetition();
      th.unmakeMove(matchedMove);
    }
  }

  const wasInCheckBefore = !th.isNoCheckMode() && th.isInCheck(moverSide);
  const root = th.searchAllRootMoves(4, 220);
  if (root.length === 0) {
    return {
      classification: 'good',
      evalAfter: { cp: 0, mate: null },
      comment: `${san} played`,
      detailedExplanation: `${actionPhrase}.`,
    };
  }

  const bestItem = root[0];
  const secondItem = root.length > 1 ? root[1] : null;
  const playedItem = root.find((r) => r.uci === uci) ?? bestItem;

  const evalBefore = scoreToEval(bestItem.scoreWhite, bestItem.mate);
  const evalAfter = scoreToEval(playedItem.scoreWhite, playedItem.mate);

  const bestMoveSan = th.moveToSan(bestItem.move);
  const secondMoveSan = secondItem ? th.moveToSan(secondItem.move) : undefined;

  // Extract PV after played move
  th.loadFen(fenAfter, historyFens, modifiers);
  th.searchBestMove(4, 55);
  const afterPvUcis = th.extractPv(6);
  const afterPvSan: string[] = [];
  let firstReplyDetail: string | null = null;
  let afterMateSq: string | null = null;

  const pvProbe = new TinyhouseEngine();
  pvProbe.loadFen(fenAfter, undefined, modifiers);
  for (let i = 0; i < afterPvUcis.length; i++) {
    const u = afterPvUcis[i];
    const lm = pvProbe.generateLegalMoves().find((m) => thMoveToUci(m) === u);
    if (!lm) break;
    const s = pvProbe.moveToSan(lm);
    if (i === 0) {
      if (thMoveIsDrop(lm)) {
        const dp = TH_PIECE_NAME[thMoveFrom(lm) - 15];
        firstReplyDetail = `${oppLbl} can drop a ${dp} from reserve onto ${thSqToAlg(thMoveTo(lm))} (${s})`;
      } else if (thMoveIsCapture(lm)) {
        const attP = TH_PIECE_NAME[Math.abs(pvProbe.board[thMoveFrom(lm)])];
        const vicP = TH_PIECE_NAME[Math.abs(pvProbe.board[thMoveTo(lm)])];
        firstReplyDetail = `${oppLbl}'s ${attP} on ${thSqToAlg(thMoveFrom(lm))} can capture ${moverLbl}'s ${vicP} on ${thSqToAlg(thMoveTo(lm))} (${s})`;
      } else {
        const attP = TH_PIECE_NAME[Math.abs(pvProbe.board[thMoveFrom(lm)])];
        firstReplyDetail = `${oppLbl} can respond with ${s} (${attP} to ${thSqToAlg(thMoveTo(lm))})`;
      }
    }
    afterPvSan.push(s);
    pvProbe.makeMove(lm);
    if (
      pvProbe.isTerminalLoss(pvProbe.turn) ||
      (!pvProbe.isNoCheckMode() && pvProbe.isInCheck(pvProbe.turn) && pvProbe.generateLegalMoves().length === 0)
    ) {
      afterMateSq = thSqToAlg(thMoveTo(lm));
      break;
    }
  }

  const fullPvSan = [san, ...afterPvSan];
  const bestCp = bestItem.score;
  const playedCp = playedItem.score;
  const cpLoss = Math.max(0, bestCp - playedCp);
  const wpBest = winProbability(bestCp);
  const wpPlayed = winProbability(playedCp);
  const wpLoss = Math.max(0, wpBest - wpPlayed);

  th.loadFen(fenBefore, historyFens);
  const sacInfo = evaluateTinyhouseSacrifice(th, playedItem.move, moverSide);

  const moverWins =
    evalAfter.mate !== null && ((moverSide === 1 && evalAfter.mate > 0) || (moverSide === -1 && evalAfter.mate < 0));
  const oppWins =
    evalAfter.mate !== null && ((moverSide === 1 && evalAfter.mate < 0) || (moverSide === -1 && evalAfter.mate > 0));
  const mateMovesAbs = evalAfter.mate !== null ? Math.abs(evalAfter.mate) : null;

  const mateClause = moverWins && mateMovesAbs
    ? `forcing checkmate in ${mateMovesAbs}${afterMateSq ? ` on ${afterMateSq}` : ''}`
    : '';
  const forkClause =
    forkTargets.length >= 2
      ? ` It forks ${forkTargets[0]} and ${forkTargets[1]}.`
      : '';
  const replyClause = firstReplyDetail ? ` Strongest reply: ${firstReplyDetail}.` : '';

  const hasRealChoice = root.length >= 2;
  const gapToSecond = secondItem ? bestCp - secondItem.score : 0;
  const isForcedMateSac =
    bestCp > TH_MATE_SCORE - 200 && playedCp >= bestCp - 2 && (!secondItem || secondItem.score < 350);
  const isNotAlreadyCrushing = (bestCp < 380 && bestCp > -180) || isForcedMateSac;
  const passesCheckGuard = !wasInCheckBefore || (sacInfo.isMovedPieceSac && hasRealChoice && gapToSecond >= 120);
  if (
    sacInfo.isSacrifice &&
    hasRealChoice &&
    passesCheckGuard &&
    isNotAlreadyCrushing &&
    playedCp >= -80 &&
    wpLoss <= 0.018 &&
    cpLoss <= 22
  ) {
    const exactSacPiece = sacInfo.sacPieceName ?? pieceName;
    const exactSacSq = sacInfo.sacSquare ?? toSquare;
    const why = explainBrilliantWhyTinyhouse(
      fenBefore,
      playedItem.move,
      moverSide,
      exactSacPiece,
      exactSacSq,
      modifiers,
      subMovesLeft,
    );
    return {
      classification: 'brilliant',
      evalBefore,
      evalAfter,
      bestMoveSan,
      comment: `${san} is Brilliant! ${why.shortWhy}`,
      detailedExplanation: `Brilliant sacrifice! ${why.detailWhy}${/fork|checkmate|stalemate/i.test(why.detailWhy) ? '' : forkClause}`,
      pvSan: fullPvSan,
    };
  }

  const thBestIsMate = bestCp > TH_MATE_SCORE - 200;
  const thPlayedIsMate = playedCp > TH_MATE_SCORE - 200;
  const thMatePlyDelay = thBestIsMate && thPlayedIsMate ? Math.max(0, bestCp - playedCp) : 0;

  if (thBestIsMate && (!thPlayedIsMate || thMatePlyDelay >= 2)) {
    const bestM = bestItem.mate !== null ? Math.abs(bestItem.mate) : null;
    const playedM = playedItem.mate !== null ? Math.abs(playedItem.mate) : null;
    if (!thPlayedIsMate || bestM === 1 || thMatePlyDelay >= 4) {
      return {
        classification: 'miss',
        evalBefore,
        evalAfter,
        bestMoveSan,
        comment: bestM
          ? `${san} is a Miss — ${bestMoveSan} forced a win in ${bestM}.`
          : `${san} is a Miss — ${bestMoveSan} was winning faster.`,
        detailedExplanation:
          thPlayedIsMate && bestM && playedM
            ? `${actionPhrase}, which delays the forced win from ${bestM} moves to ${playedM} moves. Playing ${bestMoveSan} finished faster.`
            : `${actionPhrase}, missing a forced win${bestM ? ` in ${bestM}` : ''}! Playing ${bestMoveSan} sealed the game.`,
        pvSan: fullPvSan,
      };
    }
    return {
      classification: 'inaccuracy',
      evalBefore,
      evalAfter,
      bestMoveSan,
      comment: bestM
        ? `${san} is an Inaccuracy — ${bestMoveSan} forced a win in ${bestM}.`
        : `${san} is an Inaccuracy — ${bestMoveSan} won faster.`,
      detailedExplanation: `${actionPhrase}, delaying the forced win${bestM && playedM ? ` from ${bestM} to ${playedM} moves` : ''}. Playing ${bestMoveSan} was more clinical.`,
      pvSan: fullPvSan,
    };
  }

  if (secondItem && (playedItem.uci === bestItem.uci || wpLoss <= 0.015)) {
    const gapCp = bestCp - secondItem.score;
    const gapWp = wpBest - winProbability(secondItem.score);
    if ((gapWp >= 0.14 || gapCp >= 180) && bestCp > -250) {
      return {
        classification: 'great',
        evalBefore,
        evalAfter,
        bestMoveSan,
        comment: `${san} is Great — the only winning move on the 4×4 board.`,
        detailedExplanation: mateClause
          ? `${actionPhrase} — the only critical move, ${mateClause}!${forkClause}`
          : `${actionPhrase}. This is the only strong move here; alternatives like ${secondMoveSan ?? 'other lines'} drop roughly ${(gapCp / 100).toFixed(1)} points.${forkClause}`,
        pvSan: fullPvSan,
      };
    }
  }

  if (playedItem.uci === bestItem.uci || (!thBestIsMate && cpLoss <= 8 && wpLoss <= 0.008) || (thBestIsMate && thPlayedIsMate && thMatePlyDelay === 0)) {
    return {
      classification: 'best',
      evalBefore,
      evalAfter,
      bestMoveSan,
      comment: mateClause ? `${san} is Best — ${mateClause}.` : `${san} is the Best move.`,
      detailedExplanation: mateClause
        ? `${actionPhrase} — the top move, ${mateClause}!${forkClause}`
        : `${actionPhrase}, the strongest move on the board (${formatEvalReadable(evalAfter)}).${forkClause}${replyClause}`,
      pvSan: fullPvSan,
    };
  }

  if (wpLoss <= 0.03 || cpLoss <= 28) {
    return {
      classification: 'excellent',
      evalBefore,
      evalAfter,
      bestMoveSan,
      comment: `${san} is an Excellent move.`,
      detailedExplanation: `${actionPhrase}, nearly matching ${bestMoveSan} (${formatEvalReadable(evalAfter)}).${forkClause}`,
      pvSan: fullPvSan,
    };
  }

  if (wpLoss <= 0.065 || cpLoss <= 65) {
    return {
      classification: 'good',
      evalBefore,
      evalAfter,
      bestMoveSan,
      comment: `${san} is a Good move.`,
      detailedExplanation: `${actionPhrase}, keeping a solid 4×4 position (${formatEvalReadable(evalAfter)}).${bestMoveSan !== san ? ` ${bestMoveSan} was slightly sharper.` : ''}`,
      pvSan: fullPvSan,
    };
  }

  if (wpLoss <= 0.13 && !(playedCp < -TH_MATE_SCORE + 200 && bestCp > -TH_MATE_SCORE + 200)) {
    return {
      classification: 'inaccuracy',
      evalBefore,
      evalAfter,
      bestMoveSan,
      comment: `${san} is an Inaccuracy — ${bestMoveSan} was stronger.`,
      detailedExplanation: `${actionPhrase}, which lets the evaluation slip from ${formatEvalReadable(evalBefore)} to ${formatEvalReadable(evalAfter)}.${replyClause} Playing ${bestMoveSan} kept tighter control.`,
      pvSan: fullPvSan,
    };
  }

  if (wpLoss <= 0.24 && !(playedCp < -TH_MATE_SCORE + 200 && bestCp > -TH_MATE_SCORE + 200)) {
    return {
      classification: 'mistake',
      evalBefore,
      evalAfter,
      bestMoveSan,
      comment: `${san} is a Mistake — ${bestMoveSan} was best.`,
      detailedExplanation: `${actionPhrase}, shifting the position from ${formatEvalReadable(evalBefore)} to ${formatEvalReadable(evalAfter)}.${firstReplyDetail ? ` Now ${firstReplyDetail}.` : ''} Playing ${bestMoveSan} was much better.`,
      pvSan: fullPvSan,
    };
  }

  const blunderReason = oppWins && mateMovesAbs
    ? `It walks straight into forced checkmate in ${mateMovesAbs}${afterMateSq ? ` on ${afterMateSq}` : ''}!`
    : firstReplyDetail
      ? `Now ${firstReplyDetail}, swinging the evaluation from ${formatEvalReadable(evalBefore)} to ${formatEvalReadable(evalAfter)}.`
      : `It drops the evaluation from ${formatEvalReadable(evalBefore)} to ${formatEvalReadable(evalAfter)}.`;

  return {
    classification: 'blunder',
    evalBefore,
    evalAfter,
    bestMoveSan,
    comment: oppWins && mateMovesAbs
      ? `${san} is a Blunder — allows forced loss in ${mateMovesAbs}.`
      : `${san} is a Blunder — ${bestMoveSan} was much better.`,
    detailedExplanation: `${actionPhrase} — a serious blunder. ${blunderReason} Playing ${bestMoveSan} avoided the disaster.`,
    pvSan: fullPvSan,
  };
}
