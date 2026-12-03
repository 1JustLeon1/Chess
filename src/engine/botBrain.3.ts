import type {
  AnyPieceSymbol,
  BotId,
  BotMoveResponse,
  BotPredictedPremove,
  EvalScore,
  GameModifierId,
  MoveClassification,
} from '../types/chess.ts';
import {
  BigBoardEngine,
  BIG_FLAG_CAPTURE,
  BIG_FLAG_QCASTLE,
  BIG_MATE_SCORE,
  bigMoveFlags,
  bigMoveFrom,
  bigMoveTo,
  bigSqToAlg,
  generateBigBoardCheatMove,
  type BigBoardVariant,
  type BigRootMoveEval,
} from './bigBoardEngine.ts';
import { simplifyFen } from './openings.ts';
import {
  PIECE_NAMES_8X8,
  PIECE_VALUES,
  REPETITION_AVOIDING_BOTS,
  buildSeenPositions,
  gaussianRandom,
  pickWithNoise,
  scoreToEval,
  sideLabel,
  winProbability,
} from './botBrain.1.ts';
import {
  forkCountLabel,
  formatEvalReadable,
  formatListNatural,
  type MoveAnalysisResult,
} from './botBrain.5.ts';

// ============================================================================
// BIG BOARD BOT AI (128-SQUARE 16x8 & 256-SQUARE 16x16 — ALL 12 BOTS)
// ============================================================================

function filterRepetitionMovesBigBoard(
  big: BigBoardEngine,
  root: BigRootMoveEval[],
  seenPositions: Map<string, number>,
  botId: BotId,
): BigRootMoveEval[] {
  if (!REPETITION_AVOIDING_BOTS.has(botId) || root.length <= 1) return root;
  const nonRepeating: BigRootMoveEval[] = [];
  for (const r of root) {
    if (big.makeMove(r.move)) {
      const nextKey = big.toFen().split(/\s+/).slice(0, 4).join(' ');
      big.unmakeMove(r.move);
      if ((seenPositions.get(nextKey) ?? 0) === 0) {
        nonRepeating.push(r);
      }
    }
  }
  return nonRepeating.length > 0 ? nonRepeating : root;
}

export function chooseBigBoardBotMove(
  big: BigBoardEngine,
  fen: string,
  variant: BigBoardVariant,
  botId: BotId,
  historyFens?: string[],
  modifiers: GameModifierId[] = [],
  subMovesLeft?: number,
): BotMoveResponse | null {
  big.loadFen(fen, variant, historyFens, modifiers, subMovesLeft);
  const side = big.turn;
  const seenPositions = buildSeenPositions(fen, variant, historyFens);
  const isCaptureKing = modifiers.includes('capture-king');
  const isDouble = modifiers.includes('double-move');

  switch (botId) {
    case 'elo-100': {
      const root = big.searchAllRootMoves(1, 70);
      if (root.length === 0) return null;
      if (isCaptureKing && root.length > 1 && Math.random() < 0.72) {
        const nonKingCaps = root.filter((r) => r.score < BIG_MATE_SCORE - 200);
        const pool = nonKingCaps.length > 0 ? nonKingCaps : root;
        const pick = pool[Math.floor(Math.random() * pool.length)];
        return { kind: 'normal', uci: pick.uci, evalAfter: scoreToEval(pick.scoreWhite, pick.mate) };
      }
      const pick =
        Math.random() < 0.75
          ? root[Math.floor(Math.random() * root.length)]
          : root[Math.min(root.length - 1, Math.floor(root.length * (0.4 + Math.random() * 0.6)))];
      return { kind: 'normal', uci: pick.uci, evalAfter: scoreToEval(pick.scoreWhite, pick.mate) };
    }

    case 'elo-500': {
      const root = big.searchAllRootMoves(1, 90);
      if (root.length === 0) return null;
      const chosen = pickWithNoise(root, 360, BIG_MATE_SCORE);
      return { kind: 'normal', uci: chosen.uci, evalAfter: scoreToEval(chosen.scoreWhite, chosen.mate) };
    }

    case 'elo-1000': {
      const raw = big.searchAllRootMoves(1, 140);
      if (raw.length === 0) return null;
      const root = filterRepetitionMovesBigBoard(big, raw, seenPositions, botId);
      const chosen = pickWithNoise(root, 170, BIG_MATE_SCORE);
      return { kind: 'normal', uci: chosen.uci, evalAfter: scoreToEval(chosen.scoreWhite, chosen.mate) };
    }

    case 'elo-1500': {
      const raw = big.searchAllRootMoves(2, 220);
      if (raw.length === 0) return null;
      const root = filterRepetitionMovesBigBoard(big, raw, seenPositions, botId);
      const chosen = pickWithNoise(root, 65, BIG_MATE_SCORE);
      return { kind: 'normal', uci: chosen.uci, evalAfter: scoreToEval(chosen.scoreWhite, chosen.mate) };
    }

    case 'elo-2000': {
      const raw = big.searchAllRootMoves(2, 340);
      if (raw.length === 0) return null;
      const root = filterRepetitionMovesBigBoard(big, raw, seenPositions, botId);
      const chosen = pickWithNoise(root, 24, BIG_MATE_SCORE);
      return { kind: 'normal', uci: chosen.uci, evalAfter: scoreToEval(chosen.scoreWhite, chosen.mate) };
    }

    case 'elo-2500': {
      const raw = big.searchAllRootMoves(3, 460);
      if (raw.length === 0) return null;
      const root = filterRepetitionMovesBigBoard(big, raw, seenPositions, botId);
      const chosen = pickWithNoise(root, 8, BIG_MATE_SCORE);
      return { kind: 'normal', uci: chosen.uci, evalAfter: scoreToEval(chosen.scoreWhite, chosen.mate) };
    }

    case 'stockfish': {
      const raw = big.searchAllRootMoves(3, 620);
      if (raw.length === 0) return null;
      const root = filterRepetitionMovesBigBoard(big, raw, seenPositions, botId);
      const best = root[0];
      return { kind: 'normal', uci: best.uci, evalAfter: scoreToEval(best.scoreWhite, best.mate) };
    }

    case 'mittens': {
      const raw = big.searchAllRootMoves(3, 600);
      if (raw.length === 0) return null;
      const root = filterRepetitionMovesBigBoard(big, raw, seenPositions, botId);
      const best = root[0];
      return {
        kind: 'normal',
        uci: best.uci,
        evalAfter: scoreToEval(best.scoreWhite, best.mate),
        botTaunt: 'Meow. So many squares, and not a single safe one for you. Hehehe.',
      };
    }

    case 'witty-alien':
    case 'mr-brilliant': {
      const raw = big.searchAllRootMoves(3, 500);
      if (raw.length === 0) return null;
      const root = filterRepetitionMovesBigBoard(big, raw, seenPositions, botId);
      const bestScore = root[0].score;
      const candidates = root.filter((r) =>
        bestScore > BIG_MATE_SCORE - 200 ? r.score >= bestScore : bestScore - r.score <= 55,
      );
      let bestCand = candidates[0];
      let bestRank = -Infinity;
      for (const cand of candidates) {
        const fromSq = bigMoveFrom(cand.move);
        const toSq = bigMoveTo(cand.move);
        const movedVal = PIECE_VALUES[Math.abs(big.board[fromSq])] || 100;
        const capVal = PIECE_VALUES[Math.abs(big.board[toSq])] || 0;
        let sacBonus = 0;
        if (big.makeMove(cand.move)) {
          if (movedVal >= 300 && movedVal > capVal && big.isSquareAttacked(toSq, -side)) {
            sacBonus += 500 + movedVal * 0.4;
          }
          if (!big.isNoCheckMode() && big.isRoyalInCheck(-side)) sacBonus += 160;
          big.unmakeMove(cand.move);
        }
        const rank = sacBonus - Math.max(0, bestScore - cand.score) * 3.2;
        if (rank > bestRank) {
          bestRank = rank;
          bestCand = cand;
        }
      }
      return { kind: 'normal', uci: bestCand.uci, evalAfter: scoreToEval(bestCand.scoreWhite, bestCand.mate) };
    }

    case 'the-sinister': {
      const raw = big.searchAllRootMoves(3, 500);
      if (raw.length === 0) return null;
      const root = filterRepetitionMovesBigBoard(big, raw, seenPositions, botId);
      const bestScore = root[0].score;
      const candidates = root.filter((r) =>
        bestScore > BIG_MATE_SCORE - 200 ? r.score >= bestScore : bestScore - r.score <= 48,
      );
      let bestCand = candidates[0];
      let bestAgg = -Infinity;
      const oppKSq = side === 1 ? big.bkSq : big.wkSq;
      const oppKR = oppKSq >= 0 ? oppKSq >> 4 : 0;
      const oppKF = oppKSq >= 0 ? oppKSq & 15 : 8;
      for (const cand of candidates) {
        const toSq = bigMoveTo(cand.move);
        const isCap = (bigMoveFlags(cand.move) & BIG_FLAG_CAPTURE) !== 0;
        let agg = isCap ? 80 : 0;
        const distK = Math.abs((toSq >> 4) - oppKR) + Math.abs((toSq & 15) - oppKF);
        agg += Math.max(0, 14 - distK) * 8;
        if (big.makeMove(cand.move)) {
          if (!big.isNoCheckMode() && big.isRoyalInCheck(-side)) agg += 220;
          big.unmakeMove(cand.move);
        }
        const score = agg * 2.2 - Math.max(0, bestScore - cand.score) * 3.8;
        if (score > bestAgg) {
          bestAgg = score;
          bestCand = cand;
        }
      }
      return { kind: 'normal', uci: bestCand.uci, evalAfter: scoreToEval(bestCand.scoreWhite, bestCand.mate) };
    }

    case 'worst-fish': {
      const raw = big.searchAllRootMoves(2, 260);
      if (raw.length === 0) return null;
      const root = filterRepetitionMovesBigBoard(big, raw, seenPositions, botId);
      let chosen = root[root.length - 1];
      let worstGoal = -Infinity;
      for (const cand of root) {
        let goal =
          cand.score < -BIG_MATE_SCORE + 200
            ? 500_000 - (BIG_MATE_SCORE + cand.score) * 2000
            : cand.score > BIG_MATE_SCORE - 200
              ? -1_000_000
              : -cand.score * 2;
        const toSq = bigMoveTo(cand.move);
        const fromVal = PIECE_VALUES[Math.abs(big.board[bigMoveFrom(cand.move)])] || 100;
        if (big.makeMove(cand.move)) {
          if (big.isSquareAttacked(toSq, -side) && fromVal >= 300) goal += fromVal * 0.9;
          big.unmakeMove(cand.move);
        }
        if (goal > worstGoal) {
          worstGoal = goal;
          chosen = cand;
        }
      }
      return { kind: 'normal', uci: chosen.uci, evalAfter: scoreToEval(chosen.scoreWhite, chosen.mate) };
    }

    case 'draw-fish': {
      const root = big.searchAllRootMoves(2, 300);
      if (root.length === 0) return null;
      let chosen = root[0];
      let bestDist = Infinity;
      for (const cand of root) {
        let dist = Math.abs(cand.scoreWhite);
        if (Math.abs(cand.scoreWhite) > BIG_MATE_SCORE - 200) dist += 100_000;
        if (dist < bestDist) {
          bestDist = dist;
          chosen = cand;
        }
      }
      return { kind: 'normal', uci: chosen.uci, evalAfter: scoreToEval(chosen.scoreWhite, chosen.mate) };
    }

    case 'cheat-gpt': {
      const plyCount = historyFens ? historyFens.length : 0;
      const cheatChance = plyCount < 2 ? 0.25 : 0.44;
      if (!isDouble && Math.random() < cheatChance) {
        const cheat = generateBigBoardCheatMove(fen, variant, modifiers);
        if (cheat) return cheat;
      }
      const raw = big.searchAllRootMoves(1, 130);
      if (raw.length === 0) return null;
      const root = filterRepetitionMovesBigBoard(big, raw, seenPositions, botId);
      const chosen = pickWithNoise(root, 220, BIG_MATE_SCORE);
      return { kind: 'normal', uci: chosen.uci, evalAfter: scoreToEval(chosen.scoreWhite, chosen.mate) };
    }

    case 'bobby-fischer':
    case 'magnus-carlsen':
    case 'levy-rozman':
    case 'hikaru-nakamura': {
      const depth = botId === 'levy-rozman' ? 2 : 3;
      const budget = botId === 'magnus-carlsen' ? 460 : botId === 'levy-rozman' ? 260 : 380;
      const raw = big.searchAllRootMoves(depth, budget);
      if (raw.length === 0) return null;
      const root = filterRepetitionMovesBigBoard(big, raw, seenPositions, botId);
      const noise =
        botId === 'magnus-carlsen' ? 12 : botId === 'levy-rozman' ? 36 : 20;
      const chosen = pickWithNoise(root, noise, BIG_MATE_SCORE);

      let predictedPremove: BotPredictedPremove | undefined;
      if (botId === 'hikaru-nakamura' && !isDouble && !modifiers.includes('coin-flip-turn')) {
        const isCap = (bigMoveFlags(chosen.move) & BIG_FLAG_CAPTURE) !== 0;
        if (Math.random() < (isCap ? 0.66 : 0.46) && big.makeMove(chosen.move)) {
          if (big.turn !== side) {
            const oppTop = big.searchBestMove(1, 70);
            if (oppTop && big.makeMove(oppTop.move)) {
              if (big.turn === side) {
                const myTop = big.searchBestMove(1, 80);
                if (myTop) {
                  const rows = big.rows;
                  const fromAlg = bigSqToAlg(bigMoveFrom(myTop.move), rows);
                  const toAlg = bigSqToAlg(bigMoveTo(myTop.move), rows);
                  const promoChar = myTop.uci.slice(fromAlg.length + toAlg.length);
                  const promoSym =
                    promoChar === 'q' || promoChar === 'r' || promoChar === 'b' || promoChar === 'n'
                      ? (promoChar as AnyPieceSymbol)
                      : undefined;
                  predictedPremove = {
                    predictedOpponentUci: oppTop.uci,
                    uci: myTop.uci,
                    from: fromAlg,
                    to: toAlg,
                    promotion: promoSym,
                  };
                }
              }
              big.unmakeMove(oppTop.move);
            }
          }
          big.unmakeMove(chosen.move);
        }
      }

      return {
        kind: 'normal',
        uci: chosen.uci,
        evalAfter: scoreToEval(chosen.scoreWhite, chosen.mate),
        predictedPremove,
      };
    }

    default: {
      const root = big.searchAllRootMoves(3, 420);
      if (root.length === 0) return null;
      const chosen = root[0];
      return { kind: 'normal', uci: chosen.uci, evalAfter: scoreToEval(chosen.scoreWhite, chosen.mate) };
    }
  }
}

export function analyzeBigBoardMove(
  big: BigBoardEngine,
  fenBefore: string,
  uci: string,
  san: string,
  variant: BigBoardVariant,
  historyFens?: string[],
  modifiers: GameModifierId[] = [],
  subMovesLeft?: number,
): MoveAnalysisResult {
  big.loadFen(fenBefore, variant, historyFens, modifiers, subMovesLeft);
  const moverSide = big.turn;
  const wasInCheckBefore = !big.isNoCheckMode() && big.isRoyalInCheck(moverSide);
  const rows = big.rows;
  const root = big.searchAllRootMoves(2, 180);

  if (root.length === 0) {
    return {
      classification: 'good',
      evalAfter: { cp: 0, mate: null },
      comment: `${san} played`,
      detailedExplanation: `${san} was played on the ${rows * 16}-square board.`,
    };
  }

  const bestItem = root[0];
  const secondItem = root.length > 1 ? root[1] : null;
  const playedItem = root.find((r) => r.uci === uci) ?? bestItem;

  const evalBefore = scoreToEval(bestItem.scoreWhite, bestItem.mate);
  const evalAfter = scoreToEval(playedItem.scoreWhite, playedItem.mate);
  const bestMoveSan = big.moveToSan(bestItem.move);

  const fromSq = bigMoveFrom(playedItem.move);
  const toSq = bigMoveTo(playedItem.move);
  const bFlags = bigMoveFlags(playedItem.move);
  const isBigQCastle = (bFlags & BIG_FLAG_QCASTLE) !== 0;
  const movedPiece = Math.abs(big.board[fromSq]);
  const capPiece = isBigQCastle ? 0 : Math.abs(big.board[toSq]);
  const movedName = PIECE_NAMES_8X8[movedPiece] || 'Piece';
  const toAlg = isBigQCastle
    ? bigSqToAlg(((moverSide === 1 ? rows - 1 : 0) << 4) | ((toSq & 15) > (fromSq & 15) ? 10 : 4), rows)
    : bigSqToAlg(toSq, rows);
  const fromAlg = bigSqToAlg(fromSq, rows);

  let isSac = false;
  let gaveCheck = false;
  let isTerminalWin = false;
  if (big.makeMove(playedItem.move)) {
    const oppLegal = big.turn !== moverSide ? big.generateLegalMoves() : [];
    isTerminalWin =
      big.isTerminalWin(moverSide) ||
      (!big.isNoCheckMode() && big.isRoyalInCheck(-moverSide) && big.turn !== moverSide && oppLegal.length === 0);
    gaveCheck = !big.isNoCheckMode() && big.isRoyalInCheck(-moverSide);
    const mvVal = big.modQueenIsRoyal && movedPiece === 6 ? 160 : PIECE_VALUES[movedPiece] || 100;
    const capVal = big.modQueenIsRoyal && capPiece === 6 ? 160 : PIECE_VALUES[capPiece] || 0;
    if (
      !isBigQCastle &&
      !(big.modQueenIsRoyal && movedPiece === 5) &&
      movedPiece !== 6 &&
      mvVal >= 300 &&
      big.turn !== moverSide
    ) {
      let minLegalAttVal = Infinity;
      for (let i = 0; i < oppLegal.length; i++) {
        const om = oppLegal[i];
        if ((bigMoveFlags(om) & BIG_FLAG_CAPTURE) === 0 || bigMoveTo(om) !== toSq) continue;
        const attType = Math.abs(big.board[bigMoveFrom(om)]);
        const attVal = big.modQueenIsRoyal && attType === 6 ? 160 : PIECE_VALUES[attType] || 20000;
        if (attVal < minLegalAttVal) minLegalAttVal = attVal;
      }
      if (minLegalAttVal < Infinity) {
        const defended = big.isSquareAttacked(toSq, moverSide);
        const immediateLoss = defended ? Math.max(0, mvVal - minLegalAttVal) : mvVal;
        if (immediateLoss - capVal >= 200) {
          isSac = true;
        }
      }
    }
    big.unmakeMove(playedItem.move);
  }

  if (isTerminalWin) {
    return {
      classification: 'best',
      evalBefore,
      evalAfter,
      bestMoveSan,
      comment: `${san} wins the game!`,
      detailedExplanation: `${movedName} moves from ${fromAlg} to ${toAlg}, ending the ${rows * 16}-square battle decisively!`,
    };
  }

  const cpLoss = Math.max(0, bestItem.score - playedItem.score);
  const wpBest = winProbability(bestItem.score);
  const wpPlayed = winProbability(playedItem.score);
  const wpLoss = Math.max(0, wpBest - wpPlayed);
  const bestWasMate = bestItem.score > BIG_MATE_SCORE - 200;
  const playedIsMate = playedItem.score > BIG_MATE_SCORE - 200;
  const hasRealChoice = root.length >= 2;
  const gapToSecond = secondItem ? bestItem.score - secondItem.score : 0;

  let classification: MoveClassification;
  let comment: string;
  let detailedExplanation: string;

  const isForcedMateSac =
    bestWasMate && playedIsMate && bestItem.score - playedItem.score <= 2 && (!secondItem || secondItem.score < 350);
  const isNotAlreadyCrushing = (bestItem.score < 380 && bestItem.score > -180) || isForcedMateSac;
  const passesCheckGuard = !wasInCheckBefore || (hasRealChoice && gapToSecond >= 120);

  if (bestWasMate && !playedIsMate) {
    classification = 'miss';
    comment = `${san} is a Miss — ${bestMoveSan} forced checkmate.`;
    detailedExplanation = `${movedName} to ${toAlg} gave up a forced checkmate; ${bestMoveSan} finished the game immediately.`;
  } else if (bestWasMate && playedIsMate && bestItem.score - playedItem.score >= 2) {
    const bestPlies = Math.max(1, BIG_MATE_SCORE - bestItem.score);
    const bestMoves = Math.ceil(bestPlies / 2);
    classification = bestMoves === 1 ? 'miss' : 'inaccuracy';
    comment = `${san} delays mate — ${bestMoveSan} forced mate in ${bestMoves}.`;
    detailedExplanation = `${movedName} to ${toAlg} still wins, but ${bestMoveSan} forced a faster checkmate in ${bestMoves}.`;
  } else if (
    isSac &&
    hasRealChoice &&
    passesCheckGuard &&
    isNotAlreadyCrushing &&
    cpLoss <= 20 &&
    wpLoss <= 0.015 &&
    playedItem.score >= -80
  ) {
    classification = 'brilliant';
    const why = explainBrilliantWhyBigBoard(
      fenBefore,
      playedItem.move,
      moverSide,
      movedName,
      toSq,
      variant,
      modifiers,
      subMovesLeft,
    );
    comment = `${san} is Brilliant! ${why.shortWhy}`;
    detailedExplanation = `Brilliant sacrifice! ${why.detailWhy}`;
  } else if (hasRealChoice && playedItem.uci === bestItem.uci && gapToSecond >= 150 && (gaveCheck || capPiece > 0)) {
    classification = 'great';
    comment = `${san} is Great — the only crisp move!`;
    detailedExplanation = `${movedName} from ${fromAlg} to ${toAlg} is the standout critical resource on the board (${formatEvalReadable(evalAfter)}).`;
  } else if (playedItem.uci === bestItem.uci || cpLoss <= 10) {
    classification = 'best';
    comment = `${san} is the Best move.`;
    detailedExplanation = `${movedName} from ${fromAlg} to ${toAlg} is the strongest continuation (${formatEvalReadable(evalAfter)}).`;
  } else if (wpLoss <= 0.025 || cpLoss <= 32) {
    classification = 'excellent';
    comment = `${san} is Excellent.`;
    detailedExplanation = `${movedName} to ${toAlg} keeps virtually all the advantage (${formatEvalReadable(evalAfter)}).`;
  } else if (wpLoss <= 0.06 || cpLoss <= 75) {
    classification = 'good';
    comment = `${san} is a Good move.`;
    detailedExplanation = `${movedName} to ${toAlg} is solid; ${bestMoveSan} was slightly sharper (${formatEvalReadable(evalAfter)}).`;
  } else if (wpLoss <= 0.12 || cpLoss <= 145) {
    classification = 'inaccuracy';
    comment = `${san} is an Inaccuracy (${bestMoveSan} was stronger).`;
    detailedExplanation = `${movedName} from ${fromAlg} to ${toAlg} concedes some initiative. ${bestMoveSan} kept a cleaner edge (${formatEvalReadable(evalAfter)}).`;
  } else if (wpLoss <= 0.22 || cpLoss <= 290) {
    classification = 'mistake';
    comment = `${san} is a Mistake (${bestMoveSan} was much better).`;
    detailedExplanation = `${movedName} to ${toAlg} weakens the position noticeably (${formatEvalReadable(evalBefore)} → ${formatEvalReadable(evalAfter)}). ${bestMoveSan} was the stronger reply.`;
  } else {
    classification = 'blunder';
    comment = `${san} is a Blunder! ${bestMoveSan} was needed.`;
    detailedExplanation = `${movedName} from ${fromAlg} to ${toAlg} drops major material or allows a decisive counterattack (${formatEvalReadable(evalBefore)} → ${formatEvalReadable(evalAfter)}). ${bestMoveSan} held the position together.`;
  }

  return {
    classification,
    evalBefore,
    evalAfter,
    bestMoveSan,
    comment,
    detailedExplanation,
  };
}


function getDirectAttackedEnemiesBigBoard(
  big: BigBoardEngine,
  fromSq: number,
  moverSide: number,
): Array<{ pieceType: number; sq: number }> {
  const b = big.board;
  const rows = big.rows;
  const maxStep = big.modMaxRange3 ? 3 : 15;
  const pieceType = Math.abs(b[fromSq]);
  const targets: Array<{ pieceType: number; sq: number }> = [];
  if (pieceType === 0) return targets;
  const r0 = fromSq >> 4;
  const f0 = fromSq & 15;

  const pushIfEnemy = (r: number, f: number) => {
    if (r < 0 || r >= rows || f < 0 || f >= 16) return;
    const sq = (r << 4) | f;
    const p = b[sq];
    if (p !== 0 && p * moverSide < 0) {
      targets.push({ pieceType: Math.abs(p), sq });
    }
  };

  if (pieceType === 1) {
    const dr = moverSide === 1 ? -1 : 1;
    pushIfEnemy(r0 + dr, f0 - 1);
    pushIfEnemy(r0 + dr, f0 + 1);
  } else if (pieceType === 2) {
    for (const [dr, df] of [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]]) {
      pushIfEnemy(r0 + dr, f0 + df);
    }
  } else if (pieceType === 6) {
    for (let dr = -1; dr <= 1; dr++) {
      for (let df = -1; df <= 1; df++) {
        if (dr !== 0 || df !== 0) pushIfEnemy(r0 + dr, f0 + df);
      }
    }
  } else {
    const dirs =
      pieceType === 3
        ? [[-1, -1], [-1, 1], [1, -1], [1, 1]]
        : pieceType === 4
          ? [[-1, 0], [1, 0], [0, -1], [0, 1]]
          : [[-1, -1], [-1, 1], [1, -1], [1, 1], [-1, 0], [1, 0], [0, -1], [0, 1]];
    for (const [dr, df] of dirs) {
      let r = r0 + dr;
      let f = f0 + df;
      let step = 1;
      while (r >= 0 && r < rows && f >= 0 && f < 16 && step <= maxStep) {
        const sq = (r << 4) | f;
        if (b[sq] !== 0) {
          pushIfEnemy(r, f);
          break;
        }
        r += dr;
        f += df;
        step++;
      }
    }
  }
  return targets;
}

function explainBrilliantWhyBigBoard(
  fenBefore: string,
  playedMove: number,
  moverSide: number,
  sacPieceName: string,
  sacSq: number,
  variant: BigBoardVariant,
  modifiers: GameModifierId[] = [],
  subMovesLeft?: number,
): { shortWhy: string; detailWhy: string } {
  const moverLbl = sideLabel(moverSide);
  const oppLbl = sideLabel(-moverSide);
  const probe = new BigBoardEngine();
  probe.loadFen(fenBefore, variant, undefined, modifiers, subMovesLeft);
  const rows = probe.rows;
  const sacAlg = bigSqToAlg(sacSq, rows);
  if (!probe.makeMove(playedMove)) {
    return {
      shortWhy: `${moverLbl} sacrifices the ${sacPieceName} on ${sacAlg} for a decisive attack.`,
      detailWhy: `${moverLbl} offers the ${sacPieceName} on ${sacAlg} to seize a decisive tactical attack.`,
    };
  }

  // Find opponent's capture of the sacrificed piece (preferring lowest-value capturer)
  const oppLegal = probe.generateLegalMoves();
  const acceptMoves = oppLegal.filter((m) => bigMoveTo(m) === sacSq);
  if (acceptMoves.length === 0) {
    const inCheck = !probe.isNoCheckMode() && probe.isRoyalInCheck(-moverSide);
    return inCheck
      ? {
          shortWhy: `${oppLbl} cannot even take the ${sacPieceName} because ${oppLbl}'s King is in check.`,
          detailWhy: `${moverLbl} leaves the ${sacPieceName} en prise on ${sacAlg}, and ${oppLbl} cannot legally capture it because ${oppLbl}'s King is in check.`,
        }
      : {
          shortWhy: `${oppLbl} cannot legally capture the ${sacPieceName} on ${sacAlg} without exposing the King.`,
          detailWhy: `${moverLbl} places the ${sacPieceName} on ${sacAlg}, where ${oppLbl} cannot legally take it because the would-be capturer is pinned to the King.`,
        };
  }

  acceptMoves.sort(
    (a, b) =>
      (PIECE_VALUES[Math.abs(probe.board[bigMoveFrom(a)])] ?? 999) -
      (PIECE_VALUES[Math.abs(probe.board[bigMoveFrom(b)])] ?? 999),
  );
  const acceptMove = acceptMoves[0];
  const acceptSan = probe.moveToSan(acceptMove);
  probe.makeMove(acceptMove);

  const refBest = probe.searchBestMove(2, 110);
  if (!refBest) {
    return {
      shortWhy: `If ${oppLbl} takes the ${sacPieceName}, ${moverLbl} breaks through decisively.`,
      detailWhy: `If ${oppLbl} takes the ${sacPieceName} on ${sacAlg} (${acceptSan}), ${moverLbl}'s attack breaks straight through.`,
    };
  }

  const pMove = refBest.move;
  const pSan = probe.moveToSan(pMove);
  const pFrom = bigMoveFrom(pMove);
  const pTo = bigMoveTo(pMove);
  const pType = Math.abs(probe.board[pFrom]);
  const pName = PIECE_NAMES_8X8[pType] || 'Piece';
  const pCapType = (bigMoveFlags(pMove) & BIG_FLAG_CAPTURE) !== 0 ? Math.abs(probe.board[pTo]) : 0;
  const pPromo = (pMove >>> 16) & 7;
  const refEval = scoreToEval(refBest.scoreWhite, refBest.mate);

  probe.makeMove(pMove);
  const isImmediateMate =
    probe.isTerminalWin(moverSide) ||
    (!probe.isNoCheckMode() && probe.isRoyalInCheck(-moverSide) && probe.generateLegalMoves().length === 0);

  if (isImmediateMate) {
    return {
      shortWhy: `If ${oppLbl} takes the ${sacPieceName}, ${moverLbl} delivers checkmate with ${pSan}!`,
      detailWhy: `If ${oppLbl} takes the ${sacPieceName} on ${sacAlg} (${acceptSan}), ${moverLbl} delivers immediate checkmate with ${pSan}!`,
    };
  }
  if (refBest.score > BIG_MATE_SCORE - 200) {
    const mNum = refBest.mate ? Math.abs(refBest.mate) : 2;
    return {
      shortWhy: `If ${oppLbl} takes the ${sacPieceName}, ${moverLbl} forces checkmate in ${mNum} with ${pSan}!`,
      detailWhy: `If ${oppLbl} takes the ${sacPieceName} on ${sacAlg} (${acceptSan}), ${moverLbl} forces checkmate in ${mNum} starting with ${pSan}!`,
    };
  }

  const attacked = getDirectAttackedEnemiesBigBoard(probe, pTo, moverSide).filter(
    (t) =>
      t.pieceType === 6 ||
      PIECE_VALUES[t.pieceType] >= 500 ||
      PIECE_VALUES[t.pieceType] > PIECE_VALUES[pType] ||
      (PIECE_VALUES[t.pieceType] >= 320 && !probe.isSquareAttacked(t.sq, -moverSide)),
  );
  if (attacked.length >= 2) {
    const adj = forkCountLabel(attacked);
    const targetNames = attacked
      .slice(0, 4)
      .map((t) => `${PIECE_NAMES_8X8[t.pieceType]} on ${bigSqToAlg(t.sq, rows)}`);
    return {
      shortWhy: `If ${oppLbl} takes the ${sacPieceName}, ${moverLbl} has a ${adj}${pName} fork (${pSan})!`,
      detailWhy: `If ${oppLbl} takes the ${sacPieceName} on ${sacAlg} (${acceptSan}), ${moverLbl} has a ${adj}${pName} fork with ${pSan}, attacking ${oppLbl}'s ${formatListNatural(targetNames)}!`,
    };
  }
  if (pPromo > 0) {
    const promoName = PIECE_NAMES_8X8[pPromo] || 'Queen';
    return {
      shortWhy: `If ${oppLbl} takes the ${sacPieceName}, ${moverLbl} promotes to a ${promoName} with ${pSan}!`,
      detailWhy: `If ${oppLbl} takes the ${sacPieceName} on ${sacAlg} (${acceptSan}), ${moverLbl} promotes a pawn into a ${promoName} with ${pSan}!`,
    };
  }
  if (pCapType >= 4) {
    const capName = PIECE_NAMES_8X8[pCapType];
    return {
      shortWhy: `If ${oppLbl} takes the ${sacPieceName}, ${moverLbl} wins ${oppLbl}'s ${capName} with ${pSan}!`,
      detailWhy: `If ${oppLbl} takes the ${sacPieceName} on ${sacAlg} (${acceptSan}), ${moverLbl} wins ${oppLbl}'s ${capName} on ${bigSqToAlg(pTo, rows)} with ${pSan}!`,
    };
  }
  const givesCheck = !probe.isNoCheckMode() && probe.isRoyalInCheck(-moverSide);
  return {
    shortWhy: `If ${oppLbl} takes the ${sacPieceName}, ${moverLbl} strikes with ${pSan}${givesCheck ? ' with check' : ''} (${formatEvalReadable(refEval)}).`,
    detailWhy: `If ${oppLbl} takes the ${sacPieceName} on ${sacAlg} (${acceptSan}), ${moverLbl} punishes it with ${pSan}${givesCheck ? ', checking the King' : ''} to seize a winning position (${formatEvalReadable(refEval)}).`,
  };
}
