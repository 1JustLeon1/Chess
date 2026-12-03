import type {
  ChessVariant,
  EvalScore,
  GameModifierId,
  MoveClassification,
} from '../types/chess.ts';
import { isBigBoardVariant } from '../data/variants.ts';
import { BigBoardEngine, type BigBoardVariant } from './bigBoardEngine.ts';
import {
  FastChessEngine,
  MATE_SCORE,
  type Standard8x8Variant,
} from './fastEngine.ts';
import { FourWayEngine, analyzeFourWayMove } from './fourWayEngine.ts';
import { isBookMove } from './openings.ts';
import { TinyhouseEngine } from './tinyhouseEngine.ts';
import {
  evaluateSacrificeAndTactics,
  scoreToEval,
  sideLabel,
  winProbability,
} from './botBrain.1.ts';
import { analyzeBigBoardMove } from './botBrain.3.ts';
import {
  describe8x8MoveOnBoard,
  explainBrilliantWhy8x8,
  findExposedPieceOnBoard8x8,
  formatEvalReadable,
  uciLineToSan8x8,
  type MoveAnalysisResult,
} from './botBrain.5.ts';
import { analyzeTinyhouseMove } from './botBrain.6.ts';

// ============================================================================
// UNIFIED MOVE ANALYSIS ENTRYPOINT
// ============================================================================

export function analyzeAndClassifyMove(
  engine: FastChessEngine,
  fenBefore: string,
  uci: string,
  san: string,
  fenAfter: string,
  ply: number,
  historyFens?: string[],
  variant: ChessVariant = 'standard',
  thEngine?: TinyhouseEngine,
  modifiers: GameModifierId[] = [],
  subMovesLeft?: number,
  bigEngine?: BigBoardEngine,
  fwEngine?: FourWayEngine,
): MoveAnalysisResult {
  if (variant === 'fourway') {
    const fw = fwEngine ?? new FourWayEngine();
    return analyzeFourWayMove(fw, fenBefore, uci, san, fenAfter, modifiers);
  }
  if (variant === 'tinyhouse') {
    const th = thEngine ?? new TinyhouseEngine();
    return analyzeTinyhouseMove(th, fenBefore, uci, san, fenAfter, historyFens, modifiers, subMovesLeft);
  }
  if (isBigBoardVariant(variant)) {
    const big = bigEngine ?? new BigBoardEngine();
    return analyzeBigBoardMove(big, fenBefore, uci, san, variant, historyFens, modifiers, subMovesLeft);
  }

  const v8 = variant as Standard8x8Variant;
  const details = describe8x8MoveOnBoard(fenBefore, uci, v8, modifiers, subMovesLeft);
  const moverLbl = sideLabel(details.moverSide);
  const oppLbl = sideLabel(-details.moverSide);

  // Only classify Standard opening book moves when NO modifiers are active!
  if (variant === 'standard' && modifiers.length === 0 && ply <= 18) {
    const bookCheck = isBookMove(fenBefore, uci);
    if (bookCheck.isBook) {
      engine.loadFen(fenAfter, historyFens, v8, modifiers);
      const quick = engine.searchAllRootMoves(2, 90);
      const evalAfter: EvalScore =
        quick.length > 0
          ? scoreToEval(quick[0].scoreWhite, quick[0].mate)
          : { cp: engine.evaluate() * engine.turn, mate: null };
      const openingLabel = bookCheck.openingName ? ` in the ${bookCheck.openingName}` : '';
      return {
        classification: 'book',
        evalAfter,
        openingName: bookCheck.openingName,
        comment: `${san} is a Book move${bookCheck.openingName ? ` · ${bookCheck.openingName}` : ''}`,
        detailedExplanation: `${details.actionPhrase}. This is an established opening book move${openingLabel}, developing smoothly and fighting for key central squares (evaluation ${formatEvalReadable(evalAfter)}).`,
      };
    }
  }

  engine.loadFen(fenBefore, historyFens, v8, modifiers, subMovesLeft);
  const moverSide = engine.turn;
  const wasInCheckBefore = !engine.isNoCheckMode() && engine.isRoyalInCheck(moverSide);
  const root = engine.searchAllRootMoves(4, 240);

  if (root.length === 0) {
    return {
      classification: 'good',
      evalAfter: { cp: 0, mate: null },
      comment: `${san} played`,
      detailedExplanation: `${details.actionPhrase}.`,
    };
  }

  const bestItem = root[0];
  const secondItem = root.length > 1 ? root[1] : null;
  const playedItem = root.find((r) => r.uci === uci) ?? bestItem;

  const evalBefore = scoreToEval(bestItem.scoreWhite, bestItem.mate);
  const evalAfter = scoreToEval(playedItem.scoreWhite, playedItem.mate);

  const bestMoveSan = engine.moveToSan(bestItem.move);
  const secondMoveSan = secondItem ? engine.moveToSan(secondItem.move) : undefined;
  const bestMoveDesc =
    bestItem.uci !== playedItem.uci ? describe8x8MoveOnBoard(fenBefore, bestItem.uci, v8, modifiers, subMovesLeft) : null;

  if (details.terminalWinReason) {
    const labelMap = {
      'king-captured': 'King Capture Victory',
      extinction: 'Total Extinction',
      'queen-trapped': 'Royal Queen Trap',
    };
    const title = labelMap[details.terminalWinReason];
    return {
      classification: 'best',
      evalBefore,
      evalAfter: { cp: moverSide === 1 ? MATE_SCORE : -MATE_SCORE, mate: 0 },
      bestMoveSan,
      comment: `${san} wins by ${title}!`,
      detailedExplanation: `${details.actionPhrase}, winning immediately via ${title}!`,
    };
  }

  if (details.isCheckmate) {
    return {
      classification: 'best',
      evalBefore,
      evalAfter: { cp: moverSide === 1 ? MATE_SCORE : -MATE_SCORE, mate: 0 },
      bestMoveSan,
      comment: `${san} delivers Checkmate!`,
      detailedExplanation: `${details.actionPhrase}, delivering immediate checkmate on ${details.toSq}! ${oppLbl}'s King has no legal escape squares.`,
    };
  }

  // Extract continuation PV after the played move to name exact threats & replies
  engine.loadFen(fenAfter, historyFens, v8, modifiers);
  engine.searchBestMove(4, 55);
  const afterPvUcis = engine.extractPv(8);
  const {
    sanLine: afterPvSan,
    mateSquare: afterMateSq,
    firstReplyDetail,
  } = uciLineToSan8x8(fenAfter, afterPvUcis, v8, modifiers);
  const fullPvSan = [san, ...afterPvSan];

  const bestCp = bestItem.score;
  const playedCp = playedItem.score;
  const cpLoss = Math.max(0, bestCp - playedCp);
  const wpBest = winProbability(bestCp);
  const wpPlayed = winProbability(playedCp);
  const wpLoss = Math.max(0, wpBest - wpPlayed);

  // Extract best-move continuation if the played move missed something big
  let bestPvMateSq: string | null = null;
  let bestPvLine: string[] = [];
  if (bestItem.uci !== playedItem.uci && (cpLoss >= 70 || wpLoss > 0.08)) {
    engine.loadFen(fenBefore, historyFens, v8, modifiers, subMovesLeft);
    if (engine.makeMove(bestItem.move)) {
      const fenAfterBest = engine.toFen();
      const nextSubBest = engine.subMovesLeft;
      engine.popRepetition();
      engine.unmakeMove(bestItem.move);

      engine.loadFen(fenAfterBest, historyFens, v8, modifiers, nextSubBest);
      engine.searchBestMove(4, 45);
      const bestAfterUcis = engine.extractPv(6);
      const converted = uciLineToSan8x8(fenAfterBest, bestAfterUcis, v8, modifiers, nextSubBest);
      bestPvMateSq = converted.mateSquare;
      bestPvLine = [bestMoveSan, ...converted.sanLine];
    }
  }

  // Re-load fenBefore to inspect exact piece/square sacrifice details
  engine.loadFen(fenBefore, historyFens, v8, modifiers, subMovesLeft);
  const sacInfo = evaluateSacrificeAndTactics(engine, playedItem.move, moverSide);

  const exposedPiecePhrase =
    cpLoss >= 75 ? findExposedPieceOnBoard8x8(fenAfter, moverSide, v8, modifiers) : null;

  const moverMates =
    evalAfter.mate !== null && ((moverSide === 1 && evalAfter.mate > 0) || (moverSide === -1 && evalAfter.mate < 0));
  const oppMates =
    evalAfter.mate !== null && ((moverSide === 1 && evalAfter.mate < 0) || (moverSide === -1 && evalAfter.mate > 0));
  const mateMovesAbs = evalAfter.mate !== null ? Math.abs(evalAfter.mate) : null;

  const mateClause = moverMates && mateMovesAbs
    ? `leading to a forced checkmate in ${mateMovesAbs}${afterMateSq ? ` on ${afterMateSq}` : ''}`
    : '';

  const forkClause =
    details.forkTargets.length >= 2
      ? ` It creates a fork attacking ${details.forkTargets[0]} and ${details.forkTargets[1]}.`
      : '';

  const oppReplyClause = firstReplyDetail
    ? ` Strongest response: ${firstReplyDetail}${afterPvSan.length >= 2 ? `, followed by ${afterPvSan[1]}` : ''}.`
    : afterPvSan.length > 0
      ? ` Strongest reply is ${afterPvSan[0]}${afterPvSan.length >= 2 ? `, followed by ${afterPvSan[1]}` : ''}.`
      : '';

  // 1. BRILLIANT — strictly requires a genuine, non-forced, sound legal-capture sacrifice!
  const hasRealChoice = root.length >= 2;
  const gapToSecond = secondItem ? bestCp - secondItem.score : 0;
  const isForcedMateSac =
    bestCp > MATE_SCORE - 200 && playedCp >= bestCp - 2 && (!secondItem || secondItem.score < 350);
  const isNotAlreadyCrushing = (bestCp < 380 && bestCp > -180) || isForcedMateSac;
  const passesCheckGuard =
    !wasInCheckBefore || (sacInfo.isMovedPieceSac && hasRealChoice && gapToSecond >= 120);
  const passesStandoutGuard = sacInfo.isMovedPieceSac
    ? gapToSecond >= 25 || isForcedMateSac || sacInfo.sacValue >= 280
    : gapToSecond >= 90 || isForcedMateSac;
  if (
    sacInfo.isSacrifice &&
    hasRealChoice &&
    passesCheckGuard &&
    isNotAlreadyCrushing &&
    passesStandoutGuard &&
    playedCp >= -80 &&
    wpLoss <= 0.015 &&
    cpLoss <= 20
  ) {
    const exactSacPiece = sacInfo.sacPieceName ?? details.pieceName;
    const exactSacSq = sacInfo.sacSquare ?? details.toSq;
    const why = explainBrilliantWhy8x8(
      fenAfter,
      moverSide,
      exactSacPiece,
      exactSacSq,
      sacInfo.attackerSquare,
      v8,
      modifiers,
      subMovesLeft,
      mateClause,
    );

    return {
      classification: 'brilliant',
      evalBefore,
      evalAfter,
      bestMoveSan,
      comment: `${san} is Brilliant! ${why.shortWhy}`,
      detailedExplanation: `Brilliant sacrifice! ${why.detailWhy}${/fork|checkmate/i.test(why.detailWhy) ? '' : forkClause}`,
      pvSan: fullPvSan,
    };
  }

  // 1b. MISSED OR DELAYED FORCED MATE (must run BEFORE Best/Excellent so shuffling M3 when M2 exists is never rated Best!)
  const bestIsWinningMate = bestCp > MATE_SCORE - 200;
  const playedIsWinningMate = playedCp > MATE_SCORE - 200;
  const matePlyDelay = bestIsWinningMate && playedIsWinningMate ? Math.max(0, bestCp - playedCp) : 0;

  if (bestIsWinningMate && (!playedIsWinningMate || matePlyDelay >= 2)) {
    const bestMateMoves = bestItem.mate !== null ? Math.abs(bestItem.mate) : null;
    const playedMateMoves = playedItem.mate !== null ? Math.abs(playedItem.mate) : null;
    const missedIdea = bestMoveDesc
      ? `${bestMoveSan} (${bestMoveDesc.actionPhrase})`
      : bestMoveSan;

    // Missing forced checkmate completely, missing Mate in 1, or delaying mate by 2+ full moves => Miss
    if (!playedIsWinningMate || bestMateMoves === 1 || matePlyDelay >= 4) {
      const detailedExplanation =
        playedIsWinningMate && bestMateMoves && playedMateMoves
          ? `${san} misses a much faster forced checkmate! Instead of ${details.actionPhrase} (mate in ${playedMateMoves}), playing ${missedIdea} forced checkmate in ${bestMateMoves}${bestPvMateSq ? ` on ${bestPvMateSq}` : ''}.`
          : `${san} misses a forced checkmate! Instead of ${details.actionPhrase}, playing ${missedIdea} would have forced checkmate${bestMateMoves ? ` in ${bestMateMoves}` : ''}${bestPvMateSq ? ` on ${bestPvMateSq}` : ''}.`;

      return {
        classification: 'miss',
        evalBefore,
        evalAfter,
        bestMoveSan,
        comment: bestMateMoves
          ? `${san} is a Miss — ${bestMoveSan} forced mate in ${bestMateMoves}.`
          : `${san} is a Miss — ${bestMoveSan} forced checkmate.`,
        detailedExplanation,
        pvSan: bestPvLine.length > 0 ? bestPvLine : fullPvSan,
      };
    }

    // Delayed a forced mate by 1 move (e.g. M2 -> M3) => Inaccuracy (never Best!)
    const detailedExplanation = `${details.actionPhrase}, which delays forced checkmate${bestMateMoves && playedMateMoves ? ` from M${bestMateMoves} to M${playedMateMoves}` : ''}. Playing ${missedIdea} mated faster.`;
    return {
      classification: 'inaccuracy',
      evalBefore,
      evalAfter,
      bestMoveSan,
      comment: bestMateMoves
        ? `${san} is an Inaccuracy — ${bestMoveSan} forced mate in ${bestMateMoves}.`
        : `${san} is an Inaccuracy — ${bestMoveSan} mated faster.`,
      detailedExplanation,
      pvSan: bestPvLine.length > 0 ? bestPvLine : fullPvSan,
    };
  }

  // 2. GREAT
  if (secondItem && (playedItem.uci === bestItem.uci || (!bestIsWinningMate && wpLoss <= 0.012))) {
    const wpSecond = winProbability(secondItem.score);
    const gapWp = wpBest - wpSecond;
    const gapCp = bestCp - secondItem.score;
    if ((gapWp >= 0.14 || gapCp >= 190) && bestCp > -250) {
      const secondDiffPawns = (gapCp / 100).toFixed(1);
      const detailedExplanation = mateClause
        ? `${san} is a great move — the only winning move on the board! ${details.actionPhrase}, ${mateClause}!${forkClause}`
        : `${san} is a great move and the only critical continuation. ${details.actionPhrase}.${forkClause} Any alternative${secondMoveSan ? ` such as ${secondMoveSan}` : ''} gives away roughly ${secondDiffPawns} pawns of advantage.`;

      return {
        classification: 'great',
        evalBefore,
        evalAfter,
        bestMoveSan,
        comment: `${san} is Great — the only critical move.`,
        detailedExplanation,
        pvSan: fullPvSan,
      };
    }
  }

  // 3. BEST
  if (
    playedItem.uci === bestItem.uci ||
    (bestIsWinningMate && playedIsWinningMate && matePlyDelay === 0) ||
    (!bestIsWinningMate && cpLoss <= 6 && wpLoss <= 0.006)
  ) {
    const detailedExplanation = mateClause
      ? `${san} is the top engine choice! ${details.actionPhrase}, ${mateClause}!${forkClause}`
      : `${san} is the best move. ${details.actionPhrase}, holding the evaluation at ${formatEvalReadable(evalAfter)}.${forkClause}${oppReplyClause}`;

    return {
      classification: 'best',
      evalBefore,
      evalAfter,
      bestMoveSan,
      comment: mateClause ? `${san} is Best — ${mateClause}.` : `${san} is the Best move.`,
      detailedExplanation,
      pvSan: fullPvSan,
    };
  }

  // 4. EXCELLENT
  if (wpLoss <= 0.025 || cpLoss <= 24) {
    const detailedExplanation = mateClause
      ? `${san} is an excellent move — ${details.actionPhrase}, ${mateClause}!`
      : `${san} is an excellent move. ${details.actionPhrase}, staying nearly equal to ${bestMoveSan} (evaluation ${formatEvalReadable(evalAfter)}).${forkClause}`;

    return {
      classification: 'excellent',
      evalBefore,
      evalAfter,
      bestMoveSan,
      comment: `${san} is an Excellent move.`,
      detailedExplanation,
      pvSan: fullPvSan,
    };
  }

  // 5. GOOD
  if (wpLoss <= 0.06 || cpLoss <= 58) {
    const altNote =
      bestMoveSan && bestMoveSan !== san && bestMoveDesc
        ? ` Playing ${bestMoveSan} (${bestMoveDesc.pieceName} to ${bestMoveDesc.toSq}) was slightly more precise.`
        : '';
    const detailedExplanation = `${san} is a solid move. ${details.actionPhrase}, keeping the position at ${formatEvalReadable(evalAfter)}.${altNote}`;

    return {
      classification: 'good',
      evalBefore,
      evalAfter,
      bestMoveSan,
      comment: `${san} is a Good move.`,
      detailedExplanation,
      pvSan: fullPvSan,
    };
  }

  // 6. MISS
  const missedMate = bestCp > MATE_SCORE - 200 && playedCp < MATE_SCORE - 200 && playedCp > -100;
  const missedWin = bestCp >= 280 && playedCp < 110 && playedCp >= -80;
  if (missedMate || missedWin) {
    const missedMateMoves = bestItem.mate !== null ? Math.abs(bestItem.mate) : null;
    const missedIdea = bestMoveDesc
      ? `${bestMoveSan} (${bestMoveDesc.actionPhrase})`
      : bestMoveSan;
    const detailedExplanation = missedMate
      ? `${san} misses a forced checkmate! Instead of ${details.actionPhrase}, playing ${missedIdea} would have forced checkmate${missedMateMoves ? ` in ${missedMateMoves}` : ''}${bestPvMateSq ? ` on ${bestPvMateSq}` : ''}.`
      : `${san} misses a winning tactic. While ${details.actionPhrase} leaves the board at ${formatEvalReadable(evalAfter)}, playing ${missedIdea} would have won a decisive advantage (${formatEvalReadable(evalBefore)}).`;

    return {
      classification: 'miss',
      evalBefore,
      evalAfter,
      bestMoveSan,
      comment: `${san} is a Miss — ${bestMoveSan} was winning.`,
      detailedExplanation,
      pvSan: bestPvLine.length > 0 ? bestPvLine : fullPvSan,
    };
  }

  // 7. INACCURACY
  if (wpLoss <= 0.12 && !(playedCp < -MATE_SCORE + 200 && bestCp > -MATE_SCORE + 200)) {
    const exposedText = exposedPiecePhrase ? `, ${exposedPiecePhrase}` : '';
    const detailedExplanation = `${details.actionPhrase} — a slight inaccuracy${exposedText} (shifting from ${formatEvalReadable(evalBefore)} to ${formatEvalReadable(evalAfter)}).${oppReplyClause} Playing ${bestMoveSan}${bestMoveDesc ? ` (${bestMoveDesc.pieceName} to ${bestMoveDesc.toSq})` : ''} kept stronger control.`;

    return {
      classification: 'inaccuracy',
      evalBefore,
      evalAfter,
      bestMoveSan,
      comment: `${san} is an Inaccuracy — ${bestMoveSan} was stronger.`,
      detailedExplanation,
      pvSan: fullPvSan,
    };
  }

  // 8. MISTAKE
  if (wpLoss <= 0.22 && !(playedCp < -MATE_SCORE + 200 && bestCp > -MATE_SCORE + 200)) {
    const exposedText = exposedPiecePhrase ? `, ${exposedPiecePhrase}` : '';
    const detailedExplanation = `${details.actionPhrase} — a mistake${exposedText} that swings the evaluation from ${formatEvalReadable(evalBefore)} to ${formatEvalReadable(evalAfter)}.${firstReplyDetail ? ` Now ${firstReplyDetail}.` : ''} Playing ${bestMoveSan}${bestMoveDesc ? ` (${bestMoveDesc.actionPhrase})` : ''} would have avoided the damage.`;

    return {
      classification: 'mistake',
      evalBefore,
      evalAfter,
      bestMoveSan,
      comment: `${san} is a Mistake — ${bestMoveSan} was best.`,
      detailedExplanation,
      pvSan: fullPvSan,
    };
  }

  // 9. BLUNDER
  const blunderReason = oppMates && mateMovesAbs
    ? `It walks straight into a forced checkmate in ${mateMovesAbs}${afterMateSq ? ` on ${afterMateSq}` : ''}${firstReplyDetail ? `, starting with ${firstReplyDetail}` : ''}!`
    : exposedPiecePhrase && firstReplyDetail
      ? `It blunders by ${exposedPiecePhrase} — ${firstReplyDetail}, swinging the evaluation from ${formatEvalReadable(evalBefore)} to ${formatEvalReadable(evalAfter)}.`
      : firstReplyDetail
        ? `Now ${firstReplyDetail}, swinging the evaluation from ${formatEvalReadable(evalBefore)} to ${formatEvalReadable(evalAfter)}.`
        : `It drops the evaluation sharply from ${formatEvalReadable(evalBefore)} to ${formatEvalReadable(evalAfter)}.`;

  const detailedExplanation = `${details.actionPhrase} — a blunder! ${blunderReason} Playing ${bestMoveSan}${bestMoveDesc ? ` (${bestMoveDesc.pieceName} to ${bestMoveDesc.toSq})` : ''} was much safer.`;

  return {
    classification: 'blunder',
    evalBefore,
    evalAfter,
    bestMoveSan,
    comment: oppMates && mateMovesAbs
      ? `${san} is a Blunder — allows mate in ${mateMovesAbs}.`
      : `${san} is a Blunder — ${bestMoveSan} was much better.`,
    detailedExplanation,
    pvSan: fullPvSan,
  };
}
