import type {
  ChessVariant,
  EvalScore,
  GameModifierId,
  MoveClassification,
} from '../types/chess.ts';
import {
  describe8x8MoveOnBoard,
  evaluateSacrificeAndTactics,
  explainBrilliantWhy8x8,
  findExposedPieceOnBoard8x8,
  formatEvalReadable,
  sideLabel,
  uciLineToSan8x8,
  type MoveAnalysisResult,
} from './botBrain.ts';
import {
  FastChessEngine,
  FLAG_CASTLE,
  MATE_SCORE,
  moveFlags,
  moveFrom,
  movePromo,
  moveTo,
  moveToUci,
  sqToAlg,
  type Standard8x8Variant,
} from './fastEngine.ts';
import { getOpeningNameForFen, isBookMove } from './openings.ts';
import {
  sfWinProbability,
  type Sf19Adapter,
  type Sf19Line,
} from './stockfish19Types.ts';

export interface SfCandidate {
  move: number;
  uci: string;
  sfUci: string;
  score: number;
  scoreWhite: number;
  mate: number | null;
  mateMover: number | null;
  pv: string[];
  depth: number;
}

export function toV8(variant: ChessVariant): Standard8x8Variant {
  if (variant === 'fischer' || variant === 'random' || variant === 'custom') {
    return variant;
  }
  return 'standard';
}

export function findLegalMoveForUci(
  legalMoves: number[],
  uci: string,
  v8: Standard8x8Variant,
): number | null {
  const norm = uci.trim().toLowerCase();
  for (let i = 0; i < legalMoves.length; i++) {
    const m = legalMoves[i];
    if (moveToUci(m, v8) === norm) return m;
  }
  // Fallback for standard vs Chess960 castling notation (e.g. e1g1 vs e1h1)
  if (norm.length === 4) {
    const fromAlg = norm.slice(0, 2);
    const toFile = norm.charCodeAt(2) - 97;
    const fromFile = norm.charCodeAt(0) - 97;
    for (let i = 0; i < legalMoves.length; i++) {
      const m = legalMoves[i];
      if ((moveFlags(m) & FLAG_CASTLE) === 0) continue;
      if (sqToAlg(moveFrom(m)) !== fromAlg) continue;
      const mToFile = moveTo(m) & 7;
      if ((toFile > fromFile && mToFile > fromFile) || (toFile < fromFile && mToFile < fromFile)) {
        return m;
      }
    }
  }
  return null;
}

export function buildCandidates(
  lines: Sf19Line[],
  legalMoves: number[],
  v8: Standard8x8Variant,
): SfCandidate[] {
  const seen = new Set<number>();
  const out: SfCandidate[] = [];
  for (const line of lines) {
    const m = findLegalMoveForUci(legalMoves, line.uci, v8);
    if (m === null || seen.has(m)) continue;
    seen.add(m);
    out.push({
      move: m,
      uci: moveToUci(m, v8),
      sfUci: line.uci,
      score: line.score,
      scoreWhite: line.scoreWhite,
      mate: line.mate,
      mateMover: line.mateMover,
      pv: line.pv,
      depth: line.depth,
    });
  }
  out.sort((a, b) => b.score - a.score);
  return out;
}

// ============================================================================
// CHESS.COM-ACCURATE MOVE ANALYSIS & CLASSIFICATION (STOCKFISH 19)
// ============================================================================

export async function classifyMoveWithStockfish19(
  sf: Sf19Adapter,
  _sharedEngine: FastChessEngine,
  fenBefore: string,
  uci: string,
  san: string,
  fenAfter: string,
  ply: number,
  historyFens?: string[],
  variant: ChessVariant = 'standard',
  modifiers: GameModifierId[] = [],
): Promise<MoveAnalysisResult | null> {
  const engine = new FastChessEngine();
  const v8 = toV8(variant);
  const isChess960 = variant === 'fischer';

  engine.loadFen(fenBefore, historyFens, v8, modifiers);
  const moverSide = engine.turn;
  const moverLbl = sideLabel(moverSide);
  const oppLbl = sideLabel(-moverSide);
  const legalMoves = engine.generateLegalMoves();
  const playedMove = findLegalMoveForUci(legalMoves, uci, v8);
  if (playedMove === null || legalMoves.length === 0) return null;

  const canonicalPlayedUci = moveToUci(playedMove, v8);
  const wasInCheck = engine.isInCheck(moverSide);
  const isForced = legalMoves.length === 1;

  // Check if fenAfter is immediate checkmate or stalemate (instant, no search)
  const afterProbe = new FastChessEngine();
  afterProbe.loadFen(fenAfter, historyFens, v8, modifiers);
  const afterLegal = afterProbe.generateLegalMoves();
  const isCheckmateAfter = afterLegal.length === 0 && afterProbe.isInCheck(-moverSide);
  const isStalemateAfter = afterLegal.length === 0 && !afterProbe.isInCheck(-moverSide);

  // Run Stockfish 19 Multi-PV 5 on fenBefore (deep & Chess.com-accurate: ~420ms, up to depth 16)
  const preRes = await sf.analyze(fenBefore, {
    multiPv: Math.min(5, legalMoves.length),
    depth: 16,
    movetimeMs: 420,
    isChess960,
  });
  if (!preRes || preRes.lines.length === 0) return null;

  const candidates = buildCandidates(preRes.lines, legalMoves, v8);
  if (candidates.length === 0) return null;

  const bestCand = candidates[0];
  const secondCand = candidates[1] ?? null;

  // Locate played move in Stockfish 19's top 5 lines — or query it specifically if outside top 5
  let playedCand = candidates.find((c) => c.move === playedMove) ?? null;

  if (!playedCand) {
    if (isCheckmateAfter) {
      playedCand = {
        move: playedMove,
        uci: canonicalPlayedUci,
        sfUci: canonicalPlayedUci,
        score: MATE_SCORE - 1,
        scoreWhite: moverSide === 1 ? MATE_SCORE - 1 : -(MATE_SCORE - 1),
        mate: moverSide === 1 ? 1 : -1,
        mateMover: 1,
        pv: [canonicalPlayedUci],
        depth: preRes.depth,
      };
    } else if (isStalemateAfter) {
      playedCand = {
        move: playedMove,
        uci: canonicalPlayedUci,
        sfUci: canonicalPlayedUci,
        score: 0,
        scoreWhite: 0,
        mate: null,
        mateMover: null,
        pv: [canonicalPlayedUci],
        depth: preRes.depth,
      };
    } else {
      // Evaluate the exact played move via Stockfish 19 `searchmoves`
      const smRes = await sf.analyze(fenBefore, {
        multiPv: 1,
        depth: 13,
        movetimeMs: 180,
        isChess960,
        searchMoves: [canonicalPlayedUci],
      });
      if (smRes && smRes.lines.length > 0) {
        const ln = smRes.lines[0];
        playedCand = {
          move: playedMove,
          uci: canonicalPlayedUci,
          sfUci: ln.uci,
          score: ln.score,
          scoreWhite: ln.scoreWhite,
          mate: ln.mate,
          mateMover: ln.mateMover,
          pv: ln.pv,
          depth: ln.depth,
        };
      } else {
        // Fallback: evaluate fenAfter directly with Stockfish 19
        const afterRes = await sf.analyze(fenAfter, {
          multiPv: 1,
          depth: 13,
          movetimeMs: 180,
          isChess960,
        });
        if (!afterRes || afterRes.lines.length === 0) return null;
        const aLn = afterRes.lines[0];
        const moverScore = -aLn.score;
        const moverMate = aLn.mateMover !== null ? -aLn.mateMover : null;
        playedCand = {
          move: playedMove,
          uci: canonicalPlayedUci,
          sfUci: canonicalPlayedUci,
          score: moverScore,
          scoreWhite: aLn.scoreWhite,
          mate: aLn.mate,
          mateMover: moverMate,
          pv: [canonicalPlayedUci, ...aLn.pv],
          depth: aLn.depth,
        };
      }
    }
  }

  // If Stockfish 19 evaluated the played move slightly higher than bestCand (rare depth quirk), normalize
  const bestScore = Math.max(bestCand.score, playedCand.score);
  const playedScore = playedCand.score;
  const cpLoss = Math.max(0, bestScore - playedScore);

  const wpBest = sfWinProbability(bestScore);
  const wpPlayed = sfWinProbability(playedScore);
  const wpLoss = Math.max(0, wpBest - wpPlayed);

  const bestIsWinningMate = bestCand.mateMover !== null && bestCand.mateMover > 0;
  const playedIsWinningMate =
    isCheckmateAfter || (playedCand.mateMover !== null && playedCand.mateMover > 0);
  const playedAllowsMate =
    !isCheckmateAfter && playedCand.mateMover !== null && playedCand.mateMover < 0;
  const bestAvoidedMate = bestCand.mateMover === null || bestCand.mateMover > 0;
  const secondIsWinningMate = Boolean(secondCand?.mateMover && secondCand.mateMover > 0);

  const bestMateIn = bestIsWinningMate ? bestCand.mateMover! : null;
  const playedMateIn = isCheckmateAfter
    ? 1
    : playedCand.mateMover !== null && playedCand.mateMover > 0
      ? playedCand.mateMover
      : null;
  const mateMoveDelay =
    bestMateIn !== null && playedMateIn !== null ? Math.max(0, playedMateIn - bestMateIn) : 0;

  const playedIsExactBest = playedCand.move === bestCand.move;

  const evalBefore: EvalScore = {
    cp: Math.max(-30000, Math.min(30000, bestCand.scoreWhite)),
    mate: bestCand.mate,
  };
  const evalAfter: EvalScore = isCheckmateAfter
    ? { cp: moverSide === 1 ? MATE_SCORE : -MATE_SCORE, mate: 0 }
    : isStalemateAfter
      ? { cp: 0, mate: null }
      : {
          cp: Math.max(-30000, Math.min(30000, playedCand.scoreWhite)),
          mate: playedCand.mate,
        };

  const bestMoveSan = engine.moveToSan(bestCand.move);
  const bookCheck =
    variant === 'standard' && modifiers.length === 0 && ply <= 20
      ? isBookMove(fenBefore, canonicalPlayedUci)
      : { isBook: false };
  const isBook = bookCheck.isBook;
  const openingName =
    variant === 'standard' && modifiers.length === 0
      ? bookCheck.openingName ?? getOpeningNameForFen(fenAfter) ?? getOpeningNameForFen(fenBefore) ?? undefined
      : undefined;

  // Board-grounded move description & verified legal-capture sacrifice check
  const playedDesc = describe8x8MoveOnBoard(fenBefore, canonicalPlayedUci, v8, modifiers);
  const bestDesc = describe8x8MoveOnBoard(fenBefore, bestCand.uci, v8, modifiers);
  const sacInfo = evaluateSacrificeAndTactics(engine, playedMove, moverSide);

  // Convert Stockfish 19's exact PV lines to SAN
  const bestPvInfo = uciLineToSan8x8(fenBefore, bestCand.pv.slice(0, 6), v8, modifiers);
  const afterPvUcis =
    playedCand.pv[0] === playedCand.sfUci ? playedCand.pv.slice(1, 7) : playedCand.pv.slice(0, 6);
  const afterPvInfo =
    !isCheckmateAfter && !isStalemateAfter
      ? uciLineToSan8x8(fenAfter, afterPvUcis, v8, modifiers)
      : { sanLine: [] as string[], mateSquare: null, firstReplyDetail: null };

  // Decide classification with Chess.com Expected Points accuracy
  let classification: MoveClassification;
  let comment: string;
  let detailedExplanation: string;
  let pvSan: string[] | undefined =
    bestPvInfo.sanLine.length > 0 ? bestPvInfo.sanLine : undefined;

  const mateClause =
    playedMateIn !== null && !isCheckmateAfter
      ? `forcing checkmate in ${playedMateIn}`
      : undefined;

  const isUniqueGreat =
    !isForced &&
    secondCand !== null &&
    (wpBest - sfWinProbability(secondCand.score) >= 0.14 ||
      (playedScore >= 120 && secondCand.score <= -80) ||
      (playedIsWinningMate && !secondIsWinningMate));

  const isTrueBrilliant =
    !isForced &&
    !wasInCheck &&
    !isCheckmateAfter &&
    sacInfo.isSacrifice &&
    sacInfo.sacValue >= 165 &&
    (playedIsExactBest || (cpLoss <= 38 && wpLoss <= 0.028)) &&
    playedScore >= -60 &&
    (bestScore < 720 || (playedIsWinningMate && !secondIsWinningMate));

  if (isBook && openingName && !playedAllowsMate && !isTrueBrilliant) {
    classification = 'book';
    comment = `${san} is a book move — ${openingName}.`;
    detailedExplanation = `${moverLbl} plays ${san} (${playedDesc.actionPhrase}), following established opening theory in the ${openingName} (${formatEvalReadable(evalBefore)} → ${formatEvalReadable(evalAfter)}).`;
  } else if (isCheckmateAfter) {
    classification = 'best';
    comment = `${san} is the best engine move`;
    detailedExplanation = `${moverLbl} delivers checkmate with ${san} (${playedDesc.actionPhrase}), leaving ${oppLbl}'s King with no legal escape.`;
    pvSan = [san];
  } else if (isTrueBrilliant) {
    classification = 'brilliant';
    const sacWhy = explainBrilliantWhy8x8(
      fenAfter,
      moverSide,
      sacInfo.sacPieceName ?? playedDesc.pieceName,
      sacInfo.sacSquare ?? playedDesc.toSq,
      sacInfo.attackerSquare,
      v8,
      modifiers,
      undefined,
      mateClause,
    );
    comment = `Brilliant!! ${sacWhy.shortWhy}`;
    detailedExplanation = `${moverLbl} plays the brilliant sacrifice ${san} (${playedDesc.actionPhrase})! ${sacWhy.detailWhy} Evaluation: ${formatEvalReadable(evalBefore)} → ${formatEvalReadable(evalAfter)}.`;
    if (afterPvInfo.sanLine.length > 0) pvSan = [san, ...afterPvInfo.sanLine];
  } else if (bestIsWinningMate && !playedIsWinningMate) {
    classification = playedScore < 150 ? 'blunder' : 'miss';
    const bestLineStr = bestPvInfo.sanLine.length > 0 ? ` (${bestPvInfo.sanLine.join(' ')})` : '';
    comment =
      classification === 'blunder'
        ? `Blunder — throws away forced mate in ${bestMateIn} (${bestMoveSan}).`
        : `Missed mate in ${bestMateIn}! ${bestMoveSan} forced checkmate.`;
    detailedExplanation = `${moverLbl} played ${san} (${playedDesc.actionPhrase}), missing a forced checkmate in ${bestMateIn} starting with ${bestMoveSan} (${bestDesc.actionPhrase})${bestLineStr}. Evaluation shifts from M${bestMateIn} to ${formatEvalReadable(evalAfter)}.`;
  } else if (bestIsWinningMate && playedIsWinningMate && mateMoveDelay >= 1) {
    classification =
      mateMoveDelay === 1 ? 'excellent' : mateMoveDelay === 2 ? 'good' : 'inaccuracy';
    const bestLineStr = bestPvInfo.sanLine.length > 0 ? ` (${bestPvInfo.sanLine.join(' ')})` : '';
    comment = `${bestMoveSan} mates faster (M${bestMateIn} vs M${playedMateIn}).`;
    detailedExplanation = `${moverLbl} played ${san} (${playedDesc.actionPhrase}), which still forces mate in ${playedMateIn}, but ${bestMoveSan} (${bestDesc.actionPhrase})${bestLineStr} mated faster in ${bestMateIn} (M${bestMateIn} → M${playedMateIn}).`;
  } else if (bestAvoidedMate && playedAllowsMate) {
    classification = 'blunder';
    const oppMateIn = Math.abs(playedCand.mateMover!);
    const punish = afterPvInfo.firstReplyDetail ? ` ${afterPvInfo.firstReplyDetail}.` : '';
    comment = `Blunder! Allows ${oppLbl} forced mate in ${oppMateIn}.`;
    detailedExplanation = `${moverLbl} played ${san} (${playedDesc.actionPhrase}), walking into a forced checkmate in ${oppMateIn} for ${oppLbl}.${punish} Playing ${bestMoveSan} (${bestDesc.actionPhrase}) kept the game alive (${formatEvalReadable(evalBefore)} → M${oppMateIn} for ${oppLbl}).`;
    if (afterPvInfo.sanLine.length > 0) pvSan = afterPvInfo.sanLine;
  } else if (isUniqueGreat && (playedIsExactBest || (cpLoss <= 12 && wpLoss <= 0.008))) {
    classification = 'great';
    const secondSan = secondCand ? engine.moveToSan(secondCand.move) : null;
    comment = playedIsWinningMate
      ? `Great move! Only winning line — forces mate in ${playedMateIn}.`
      : `Great move! ${san} is the only move that keeps the advantage.`;
    detailedExplanation = `${moverLbl} finds the only strong move ${san} (${playedDesc.actionPhrase}), keeping ${formatEvalReadable(evalAfter)}.${secondSan ? ` Alternatives like ${secondSan} dropped sharply in evaluation.` : ''}`;
    if (afterPvInfo.sanLine.length > 0) pvSan = [san, ...afterPvInfo.sanLine];
  } else if (
    playedIsExactBest ||
    (!bestIsWinningMate && cpLoss <= 6 && wpLoss <= 0.006) ||
    (bestIsWinningMate && playedIsWinningMate && mateMoveDelay === 0)
  ) {
    classification = 'best';
    comment = `${san} is the best engine move`;
    detailedExplanation = `${san} is the best engine move (${formatEvalReadable(evalBefore)} → ${formatEvalReadable(evalAfter)}).`;
    if (afterPvInfo.sanLine.length > 0) pvSan = [san, ...afterPvInfo.sanLine];
  } else if (wpLoss <= 0.02) {
    classification = 'excellent';
    comment = `Strong move. ${bestMoveSan} was marginally more accurate.`;
    detailedExplanation = `${moverLbl} plays ${san} (${playedDesc.actionPhrase}), keeping nearly all of the position's value (${formatEvalReadable(evalBefore)} → ${formatEvalReadable(evalAfter)}), just slightly behind ${bestMoveSan} (${bestDesc.actionPhrase}).`;
  } else if (wpLoss <= 0.05) {
    classification = 'good';
    comment = `Solid choice, though ${bestMoveSan} gave slightly more.`;
    detailedExplanation = `${moverLbl} plays ${san} (${playedDesc.actionPhrase}), a solid move that concedes only a small edge (${formatEvalReadable(evalBefore)} → ${formatEvalReadable(evalAfter)}) compared to ${bestMoveSan} (${bestDesc.actionPhrase}).`;
  } else if (wpLoss <= 0.10) {
    classification = 'inaccuracy';
    comment = `Inaccuracy — ${bestMoveSan} was stronger (${formatEvalReadable(evalBefore)} → ${formatEvalReadable(evalAfter)}).`;
    detailedExplanation = `${moverLbl} played ${san} (${playedDesc.actionPhrase}), an inaccuracy that concedes ground (${formatEvalReadable(evalBefore)} → ${formatEvalReadable(evalAfter)}). ${bestMoveSan} (${bestDesc.actionPhrase}) was stronger.`;
  } else if (wpLoss <= 0.20) {
    const isMissedWin = wpBest >= 0.68 && bestScore >= 250 && playedScore >= -50;
    classification = isMissedWin ? 'miss' : 'mistake';
    const exposed = findExposedPieceOnBoard8x8(fenAfter, moverSide, v8, modifiers);
    const extraDetail = exposed
      ? ` ${exposed}.`
      : afterPvInfo.firstReplyDetail
        ? ` ${afterPvInfo.firstReplyDetail}.`
        : '';
    comment = isMissedWin
      ? `Miss — ${bestMoveSan} won a decisive advantage.`
      : `Mistake — ${bestMoveSan} was much better (${formatEvalReadable(evalBefore)} → ${formatEvalReadable(evalAfter)}).`;
    detailedExplanation = `${moverLbl} played ${san} (${playedDesc.actionPhrase}), shifting the evaluation from ${formatEvalReadable(evalBefore)} to ${formatEvalReadable(evalAfter)}.${extraDetail} Better was ${bestMoveSan} (${bestDesc.actionPhrase}).`;
  } else {
    const isMissedCrushingWin = bestScore >= 350 && playedScore >= 40;
    classification = isMissedCrushingWin ? 'miss' : 'blunder';
    const exposed = findExposedPieceOnBoard8x8(fenAfter, moverSide, v8, modifiers);
    const extraDetail = exposed
      ? ` ${exposed}.`
      : afterPvInfo.firstReplyDetail
        ? ` ${afterPvInfo.firstReplyDetail}.`
        : '';
    comment = isMissedCrushingWin
      ? `Big miss! ${bestMoveSan} kept a winning edge.`
      : `Blunder! Evaluation drops from ${formatEvalReadable(evalBefore)} to ${formatEvalReadable(evalAfter)}.`;
    detailedExplanation = `${moverLbl} played ${san} (${playedDesc.actionPhrase}), a major setback as the evaluation shifts from ${formatEvalReadable(evalBefore)} to ${formatEvalReadable(evalAfter)}.${extraDetail} Best was ${bestMoveSan} (${bestDesc.actionPhrase}).`;
  }

  return {
    classification,
    evalBefore,
    evalAfter,
    bestMoveSan: playedIsExactBest ? undefined : bestMoveSan,
    openingName,
    comment,
    detailedExplanation,
    pvSan,
  };
}

/**
 * Dynamic Alien Gambit / Martian Gambit Radar for Witty Alien.
 * Ensures that even if the opponent deviates from exact book move orders
 * (e.g. Caro-Kann sidelines, French sidelines, Scandinavian, Two Knights, or reversed Black setups),
 * Witty Alien STILL plays Ng5 -> Nxf7!! / Ne6!! whenever the signature pattern appears in the opening!
 */
export function findWittyAlienGambitUci(
  engine: FastChessEngine,
  legalMoves: number[],
  side: number,
  plyCount: number,
  v8: Standard8x8Variant,
): string | null {
  if (plyCount > 18) return null;

  const findUci = (uci: string): number | null => {
    for (const m of legalMoves) {
      if (moveToUci(m, v8) === uci) return m;
    }
    return null;
  };

  // Helper: verify move doesn't allow instant mate in 1
  const isSafeFromInstantMate = (m: number): boolean => {
    if (!engine.makeMove(m)) return false;
    const oppMoves = engine.generateLegalMoves();
    let allowsMate1 = false;
    for (const om of oppMoves) {
      if (engine.makeMove(om)) {
        if (engine.generateLegalMoves().length === 0 && engine.isInCheck(side)) {
          allowsMate1 = true;
        }
        engine.popRepetition();
        engine.unmakeMove(om);
        if (allowsMate1) break;
      }
    }
    engine.popRepetition();
    engine.unmakeMove(m);
    return !allowsMate1;
  };

  if (side === 1) {
    const bkSq = engine.bkSq;
    // Black King still on e8 (sq index 4 on rank 8 -> row 0, col 4 => 4)
    const blackKingOnE8 = bkSq === 4;
    // f7 pawn (row 1, col 5 => 21 in 0x88: row*16 + col = 16+5 = 21)
    const f7HasBlackPawn = engine.board[21] === -1;
    // h6 pawn (row 2, col 7 => 32+7 = 39)
    const h6HasBlackPawn = engine.board[39] === -1;
    // g6 bishop (row 2, col 6 => 32+6 = 38)
    const g6HasBlackBishop = engine.board[38] === -3;
    // d8 queen (row 0, col 3 => 3)
    const d8HasBlackQueen = engine.board[3] === -5;

    // 1. SIGNATURE ALIEN GAMBIT: Knight on g5 -> Nxf7!! when Black King is on e8 and f7 has a pawn!
    // Trigger immediately if h6 was played (kicking the knight!) OR if f7 is attacked by Bc4 too (Fried Liver!)
    const nxf7 = findUci('g5f7');
    if (nxf7 !== null && blackKingOnE8 && f7HasBlackPawn && isSafeFromInstantMate(nxf7)) {
      const c4HasWhiteBishop = engine.board[66] === 3;
      if (h6HasBlackPawn || c4HasWhiteBishop || plyCount >= 10) {
        return 'g5f7';
      }
    }

    // 2. SIGNATURE MARTIAN GAMBIT / KARPOV TRAP: Knight on g5 -> Ne6!!
    // Trigger when h6 kicks the knight and Black has Bg6 or Qd8 (Martian Gambit / Queen trap!)
    const ne6 = findUci('g5e6');
    if (ne6 !== null && blackKingOnE8 && (h6HasBlackPawn || g6HasBlackBishop) && (g6HasBlackBishop || d8HasBlackQueen) && isSafeFromInstantMate(ne6)) {
      return 'g5e6';
    }

    // 3. ALIEN SETUP: Knight on e4 -> Ng5! (e4g5) when e4 knight isn't trivially taken for free on g5!
    const e4g5 = findUci('e4g5');
    if (e4g5 !== null && blackKingOnE8 && f7HasBlackPawn && plyCount >= 6 && plyCount <= 12) {
      if (engine.makeMove(e4g5)) {
        // g5 = row 3 * 16 + 6 = 54
        const g5Attacked = engine.isSquareAttacked(54, -1);
        engine.popRepetition();
        engine.unmakeMove(e4g5);
        if (!g5Attacked && isSafeFromInstantMate(e4g5)) {
          return 'e4g5';
        }
      }
    }

    // 4. FRIED LIVER / TWO KNIGHTS SETUP: Knight on f3 -> Ng5! (f3g5) when Bc4 is already targeting f7!
    const f3g5 = findUci('f3g5');
    if (f3g5 !== null && blackKingOnE8 && f7HasBlackPawn && engine.board[66] === 3 && plyCount >= 6 && plyCount <= 10) {
      if (engine.makeMove(f3g5)) {
        const g5Attacked = engine.isSquareAttacked(54, -1);
        engine.popRepetition();
        engine.unmakeMove(f3g5);
        if (!g5Attacked && isSafeFromInstantMate(f3g5)) {
          return 'f3g5';
        }
      }
    }
  } else {
    // Reversed Alien Gambit for Black! If Black gets a knight to g4 and White plays h3 with King on e1: Nxf2!!
    const wkSq = engine.wkSq;
    const whiteKingOnE1 = wkSq === 116; // row 7 * 16 + 4 = 116
    const f2HasWhitePawn = engine.board[101] === 1; // row 6 * 16 + 5 = 101
    const h3HasWhitePawn = engine.board[87] === 1; // row 5 * 16 + 7 = 87
    const c5HasBlackBishop = engine.board[50] === -3; // row 3 * 16 + 2 = 50
    const nxf2 = findUci('g4f2');
    if (nxf2 !== null && whiteKingOnE1 && f2HasWhitePawn && (h3HasWhitePawn || c5HasBlackBishop) && isSafeFromInstantMate(nxf2)) {
      return 'g4f2';
    }
  }

  return null;
}

/**
 * Returns true when the position is a King+Pawn endgame or a very low-material endgame
 * (at most 1 non-pawn/non-king piece on the entire board).
 */
export function isLowMaterialEndgame(engine: FastChessEngine): boolean {
  let pieceCount = 0;
  for (let r = 0; r < 8; r++) {
    for (let f = 0; f < 8; f++) {
      const absP = Math.abs(engine.board[(r << 4) | f]);
      if (absP >= 2 && absP <= 5) {
        pieceCount++;
        if (pieceCount > 1) return false;
      }
    }
  }
  return true;
}

/**
 * Computes a purposeful endgame progress score for breaking ties among equal-eval moves
 * (especially 0.00 King+Pawn endgames where Stockfish evaluates every King step as 0):
 *  - Rewards capturing enemy pawns, pushing pawns toward promotion, and promoting
 *  - Rewards marching the King directly toward enemy pawns (to capture them) and our own pawns (to defend/escort them)
 *  - Penalizes wandering aimlessly away from the pawns into empty corners
 */
export function computeEndgameProgressBonus(
  engine: FastChessEngine,
  move: number,
  side: number,
): number {
  const from = moveFrom(move);
  const to = moveTo(move);
  const movedType = Math.abs(engine.board[from]);
  const capType = Math.abs(engine.board[to]);
  const promo = movePromo(move);

  let bonus = 0;
  if (promo > 0) bonus += 140;
  if (capType >= 1) bonus += 110 + capType * 20;

  const rFrom = from >> 4;
  const fFrom = from & 7;
  const rTo = to >> 4;
  const fTo = to & 7;

  if (movedType === 1) {
    // Advancing a pawn closer to promotion
    const progress = side === 1 ? rFrom - rTo : rTo - rFrom;
    bonus += 55 + progress * 12;
    return bonus;
  }

  if (movedType === 6) {
    const enemyPawns: Array<{ r: number; f: number }> = [];
    const myPawns: Array<{ r: number; f: number }> = [];

    for (let r = 0; r < 8; r++) {
      for (let f = 0; f < 8; f++) {
        const p = engine.board[(r << 4) | f];
        if (p === -side) enemyPawns.push({ r, f });
        else if (p === side) myPawns.push({ r, f });
      }
    }

    if (enemyPawns.length > 0) {
      let chebFrom = 99;
      let chebTo = 99;
      let manhFrom = 99;
      let manhTo = 99;
      for (let i = 0; i < enemyPawns.length; i++) {
        const ep = enemyPawns[i];
        const cf = Math.max(Math.abs(rFrom - ep.r), Math.abs(fFrom - ep.f));
        const ct = Math.max(Math.abs(rTo - ep.r), Math.abs(fTo - ep.f));
        const mf = Math.abs(rFrom - ep.r) + Math.abs(fFrom - ep.f);
        const mt = Math.abs(rTo - ep.r) + Math.abs(fTo - ep.f);
        if (cf < chebFrom) chebFrom = cf;
        if (ct < chebTo) chebTo = ct;
        if (mf < manhFrom) manhFrom = mf;
        if (mt < manhTo) manhTo = mt;
      }
      bonus += (chebFrom - chebTo) * 34 + (manhFrom - manhTo) * 12;
      if (chebTo === 1 && chebFrom > 1) bonus += 25;
    }

    if (myPawns.length > 0) {
      let chebFrom = 99;
      let chebTo = 99;
      let manhFrom = 99;
      let manhTo = 99;
      for (let i = 0; i < myPawns.length; i++) {
        const mp = myPawns[i];
        const cf = Math.max(Math.abs(rFrom - mp.r), Math.abs(fFrom - mp.f));
        const ct = Math.max(Math.abs(rTo - mp.r), Math.abs(fTo - mp.f));
        const mf = Math.abs(rFrom - mp.r) + Math.abs(fFrom - mp.f);
        const mt = Math.abs(rTo - mp.r) + Math.abs(fTo - mp.f);
        if (cf < chebFrom) chebFrom = cf;
        if (ct < chebTo) chebTo = ct;
        if (mf < manhFrom) manhFrom = mf;
        if (mt < manhTo) manhTo = mt;
      }
      bonus += (chebFrom - chebTo) * 18 + (manhFrom - manhTo) * 6;
    }

    if (enemyPawns.length === 0 && myPawns.length === 0) {
      const cFrom = Math.abs(rFrom - 3.5) + Math.abs(fFrom - 3.5);
      const cTo = Math.abs(rTo - 3.5) + Math.abs(fTo - 3.5);
      bonus += (cFrom - cTo) * 10;
    }
  }

  return bonus;
}

/**
 * Re-orders equally evaluated moves (within 5 cp of the top move) in low-material / King+Pawn
 * endgames so bots march directly toward enemy pawns and protect their own pawns instead of
 * wandering aimlessly in arbitrary Stockfish Multi-PV move-generation order.
 */
export function applyEndgameGoalTieBreak(
  engine: FastChessEngine,
  candidates: SfCandidate[],
  side: number,
): SfCandidate[] {
  if (candidates.length <= 1 || !isLowMaterialEndgame(engine)) {
    return candidates;
  }
  const bestScore = candidates[0].score;
  if (Math.abs(bestScore) > MATE_SCORE - 250) return candidates;

  const tied: SfCandidate[] = [];
  const rest: SfCandidate[] = [];
  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i];
    if (bestScore - c.score <= 5) tied.push(c);
    else rest.push(c);
  }
  if (tied.length <= 1) return candidates;

  tied.sort((a, b) => {
    const progA = computeEndgameProgressBonus(engine, a.move, side) + (a.score - bestScore) * 4;
    const progB = computeEndgameProgressBonus(engine, b.move, side) + (b.score - bestScore) * 4;
    return progB - progA;
  });

  return [...tied, ...rest];
}


