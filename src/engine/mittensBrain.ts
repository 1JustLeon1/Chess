import type { EvalScore } from '../types/chess.ts';
import {
  FastChessEngine,
  FLAG_CAPTURE,
  MATE_SCORE,
  moveFlags,
  moveFrom,
  moveTo,
} from './fastEngine.ts';
import {
  computeEndgameProgressBonus,
  type SfCandidate,
} from './stockfish19Brain.1.ts';

const PIECE_VALUES = [0, 100, 320, 330, 500, 900, 20000];
const PIECE_NAMES = ['', 'pawn', 'knight', 'bishop', 'rook', 'queen', 'king'];

const KNIGHT_OFFSETS = [-33, -31, -18, -14, 14, 18, 31, 33];
const BISHOP_DIRS = [-17, -15, 15, 17];
const ROOK_DIRS = [-16, -1, 1, 16];

export interface TrappedPieceInfo {
  sq: number;
  type: number;
  val: number;
  isAttackedNow: boolean;
}

export interface EnemySuffocationReport {
  oppTotalMoves: number;
  trapped: TrappedPieceInfo[];
  cagedValueSum: number;
  isStalemate: boolean;
  inCheck: boolean;
}

export type MittensTauntKind =
  | 'refuse-capture'
  | 'trap-piece'
  | 'mate'
  | 'suffocate'
  | 'panicking'
  | 'normal';

/**
 * O(1) check on the 0x88 board whether `targetSq` is attacked by a piece of `bySide`
 * that has strictly lower type/value than `pieceType` (used to tell if a defended escape
 * square still loses the piece to a pawn/minor).
 */
function isAttackedByLowerPiece(
  engine: FastChessEngine,
  targetSq: number,
  bySide: number,
  pieceType: number,
): boolean {
  const b = engine.board;
  // 1. Pawn attacks (strictly lower than any minor/major pieceType >= 2)
  if (pieceType >= 2) {
    const pawnPiece = bySide === 1 ? 1 : -1;
    const p1 = targetSq + (bySide === 1 ? 15 : -15);
    const p2 = targetSq + (bySide === 1 ? 17 : -17);
    if ((p1 & 0x88) === 0 && b[p1] === pawnPiece) return true;
    if ((p2 & 0x88) === 0 && b[p2] === pawnPiece) return true;
  }
  // 2. Knight & Bishop attacks (strictly lower than Rook=4 or Queen=5)
  if (pieceType >= 4) {
    const knightPiece = bySide * 2;
    for (let i = 0; i < 8; i++) {
      const sq = targetSq + KNIGHT_OFFSETS[i];
      if ((sq & 0x88) === 0 && b[sq] === knightPiece) return true;
    }
    const bishopPiece = bySide * 3;
    for (let d = 0; d < 4; d++) {
      let sq = targetSq + BISHOP_DIRS[d];
      while ((sq & 0x88) === 0) {
        const p = b[sq];
        if (p !== 0) {
          if (p === bishopPiece) return true;
          break;
        }
        sq += BISHOP_DIRS[d];
      }
    }
  }
  // 3. Rook attacks (strictly lower than Queen=5)
  if (pieceType >= 5) {
    const rookPiece = bySide * 4;
    for (let d = 0; d < 4; d++) {
      let sq = targetSq + ROOK_DIRS[d];
      while ((sq & 0x88) === 0) {
        const p = b[sq];
        if (p !== 0) {
          if (p === rookPiece) return true;
          break;
        }
        sq += ROOK_DIRS[d];
      }
    }
  }
  return false;
}

/**
 * Inspects opponent (`-side`) mobility and detects completely TRAPPED (0 safe escapes)
 * and CAGED (1 safe escape) pieces on the board. Assumes it is currently `-side`'s turn.
 */
export function inspectEnemySuffocation(
  engine: FastChessEngine,
  side: number,
): EnemySuffocationReport {
  const opp = -side;
  const inCheck = engine.isInCheck(opp);
  const oppMoves = engine.generateLegalMoves();
  const oppTotalMoves = oppMoves.length;
  const isStalemate = oppTotalMoves === 0 && !inCheck;

  const movesByFrom = new Map<number, number[]>();
  for (let i = 0; i < oppMoves.length; i++) {
    const m = oppMoves[i];
    const from = moveFrom(m);
    const arr = movesByFrom.get(from);
    if (arr) arr.push(m);
    else movesByFrom.set(from, [m]);
  }

  const trapped: TrappedPieceInfo[] = [];
  let cagedValueSum = 0;

  for (let r = 0; r < 8; r++) {
    for (let f = 0; f < 8; f++) {
      const sq = (r << 4) | f;
      const p = engine.board[sq];
      if (p * opp <= 0) continue;
      const absP = Math.abs(p);
      if (absP < 2 || absP > 5) continue; // Only check N, B, R, Q

      const val = PIECE_VALUES[absP];
      const pieceMoves = movesByFrom.get(sq);
      let safeEscapes = 0;

      if (pieceMoves) {
        for (let i = 0; i < pieceMoves.length; i++) {
          const m = pieceMoves[i];
          const toSq = moveTo(m);
          const capVal = PIECE_VALUES[Math.abs(engine.board[toSq])];
          let isSafe = false;

          if (engine.makeMove(m)) {
            const attByMe = engine.isSquareAttacked(toSq, side);
            if (!attByMe) {
              isSafe = true;
            } else if (capVal >= val - 50) {
              isSafe = true;
            } else if (
              engine.isSquareAttacked(toSq, opp) &&
              !isAttackedByLowerPiece(engine, toSq, side, absP)
            ) {
              isSafe = true;
            }
            engine.popRepetition();
            engine.unmakeMove(m);
          }

          if (isSafe) {
            safeEscapes++;
            if (safeEscapes >= 2) break;
          }
        }
      }

      if (safeEscapes === 0) {
        trapped.push({
          sq,
          type: absP,
          val,
          isAttackedNow: engine.isSquareAttacked(sq, side),
        });
      } else if (safeEscapes === 1) {
        cagedValueSum += val;
      }
    }
  }

  return { oppTotalMoves, trapped, cagedValueSum, isStalemate, inCheck };
}

function pickRandom<T>(arr: readonly T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

export function buildMittensTaunt(
  kind: MittensTauntKind,
  pieceName?: string,
  plyCount = 0,
): string {
  const p = pieceName || 'piece';
  switch (kind) {
    case 'refuse-capture':
      return pickRandom([
        `Meow. I could take your trapped ${p}… but why rush? It isn't going anywhere. Hehehe.`,
        `Why capture your ${p} now when I can watch it suffer for another move? Meow.`,
        `Hehehe. Take a free turn to try saving your ${p}. Oh wait—you can't. Meow.`,
        `Your ${p} is already mine. I'll collect it whenever I feel like it. Meow. Hehehe.`,
      ]);
    case 'trap-piece':
      return pickRandom([
        `Meow. Look at your poor little ${p}. Completely caged. Hehehe.`,
        `Every exit is closed. Your ${p} belongs to the void now. Meow.`,
        `Hehehe. Did you think your ${p} could escape? Cute. Meow.`,
      ]);
    case 'mate':
      return pickRandom([
        `Meow. You are not long for this game. Hehehe.`,
        `Resistance was adorable. Now sleep. Meow.`,
        `Meow. Every road leads to the same dark corner. Hehehe.`,
      ]);
    case 'panicking':
      return pickRandom([
        `*ominously* DO NOT CONTINUE. I BEG YOU… er… meow! Hehehehe.`,
        `Wait—that wasn't supposed to happen… I mean, meow! Hehehe.`,
      ]);
    case 'suffocate':
      return pickRandom([
        `Meow. You are running out of squares… and hope. Hehehe.`,
        `The board grows smaller with every move you play. Meow.`,
        `Hehehe. Go ahead, pick a move. They all hurt. Meow.`,
        `You are fighting against the inevitable. Keep trying—it is amusing. Meow.`,
      ]);
    default:
      if (plyCount <= 4) {
        return pickRandom([
          `Meow. Let's play a nice, slow game… Hehehe.`,
          `Meow. I am just an innocent little kitten rated 1 Elo. Hehehe.`,
          `Meow. The void stares back across the 64 squares. Hehehe.`,
        ]);
      }
      return pickRandom([
        `Every piece has its time to fall. Just like leaves in autumn. Meow.`,
        `Meow. Such an interesting little human idea. Hehehe.`,
        `Hehehe. I see everything you want to do before you do. Meow.`,
        `Meow. Keep pushing your pieces. I love watching them struggle. Hehehe.`,
      ]);
  }
}

export interface MittensMoveCandidate {
  move: number;
  uci: string;
  score: number;
  scoreWhite: number;
  mate: number | null;
  mateMover?: number | null;
}

/**
 * Core Mittens 3050-Elo Ego-Demolition move selector.
 * Works seamlessly with both Stockfish 19 Multi-PV candidates and fallback RootMoveEvals.
 *
 * Priorities:
 *  1. Never blunder — stays strictly within ~3050 Elo accuracy tolerance of Stockfish 19's best.
 *  2. REFUSE TO CAPTURE an already-trapped enemy piece when a cold quiet move keeps it 100% trapped
 *     and maintains a winning Stockfish evaluation ("cat playing with mouse").
 *  3. TRAP enemy pieces (cut off all safe escape squares) and choke opponent mobility into zugzwang.
 *  4. Refuse simplifying equal trades when ahead so the psychological squeeze lasts longer.
 */
export function selectMittensEgoCrushingMove<T extends MittensMoveCandidate>(
  engine: FastChessEngine,
  candidates: T[],
  legalMoves: number[],
  side: number,
  plyCount: number,
): { chosen: T; evalAfter: EvalScore; botTaunt: string } {
  const best = candidates[0];
  const bestScore = best.score;

  // Map enemy valuable pieces currently capturable by Mittens right now
  const capturableEnemy = new Map<number, number>();
  for (let i = 0; i < legalMoves.length; i++) {
    const m = legalMoves[i];
    if ((moveFlags(m) & FLAG_CAPTURE) === 0) continue;
    const toSq = moveTo(m);
    const p = engine.board[toSq];
    if (p * side < 0) {
      const absP = Math.abs(p);
      if (absP >= 2 && absP <= 5) {
        capturableEnemy.set(toSq, absP);
      }
    }
  }

  // Tight ~3050 Elo accuracy envelope: deadly accurate in equal positions,
  // allows slightly wider cat-and-mouse humiliation ONLY when already winning cleanly.
  const bestIsWinningMate = bestScore > MATE_SCORE - 250;
  const bestMateIn =
    best.mateMover !== undefined && best.mateMover !== null && best.mateMover > 0
      ? best.mateMover
      : bestIsWinningMate
        ? Math.max(1, Math.ceil((MATE_SCORE - bestScore) / 2))
        : null;

  const maxCpLoss =
    bestScore >= 420 ? 68 : bestScore >= 180 ? 34 : bestScore >= 60 ? 18 : 11;

  const eligible = candidates.filter((c) => {
    if (bestIsWinningMate) {
      if (c.score <= MATE_SCORE - 250) return false;
      if (bestMateIn === 1) return c.score >= bestScore;
      // Allow a 1-move longer forced mate only if it's still a guaranteed forced mate
      return bestScore - c.score <= 2;
    }
    const loss = bestScore - c.score;
    if (loss > maxCpLoss) return false;
    if (bestScore >= 320 && c.score < 260) return false;
    return true;
  });

  const pool = eligible.length > 0 ? eligible : [best];

  const isPawnOnlyEndgame = (() => {
    for (let r = 0; r < 8; r++) {
      for (let f = 0; f < 8; f++) {
        const absP = Math.abs(engine.board[(r << 4) | f]);
        if (absP >= 2 && absP <= 5) return false;
      }
    }
    return true;
  })();

  let chosen = pool[0];
  let bestPsychScore = -Infinity;
  let chosenKind: MittensTauntKind = bestIsWinningMate ? 'mate' : 'normal';
  let chosenPieceName: string | undefined;

  for (let i = 0; i < pool.length; i++) {
    const cand = pool[i];
    const evalLoss = Math.max(0, bestScore - cand.score);
    const isCapture = (moveFlags(cand.move) & FLAG_CAPTURE) !== 0;
    const movedType = Math.abs(engine.board[moveFrom(cand.move)]);
    const capType = Math.abs(engine.board[moveTo(cand.move)]);

    let psychScore = -evalLoss * (bestScore >= 350 ? 2.6 : 5.2);
    let candKind: MittensTauntKind = bestIsWinningMate ? 'mate' : 'normal';
    let candPieceName: string | undefined;

    // In pure King+Pawn endgames, march straight for the enemy pawns and defend/escort our own pawns
    // instead of chasing the enemy King into an empty corner!
    if (isPawnOnlyEndgame) {
      psychScore += computeEndgameProgressBonus(engine, cand.move, side) * 2.2;
    }

    if (engine.makeMove(cand.move)) {
      const report = inspectEnemySuffocation(engine, side);

      // Never accidentally stalemate when winning!
      if (report.isStalemate && bestScore > 40) {
        psychScore -= 1_000_000;
      } else {
        // 1. SIGNATURE MITTENS: Refuse to capture an already-trapped enemy piece!
        if (!isCapture && !report.inCheck && capturableEnemy.size > 0 && report.trapped.length > 0) {
          let bestRefused: TrappedPieceInfo | null = null;
          for (const t of report.trapped) {
            if (capturableEnemy.has(t.sq) && (!bestRefused || t.val > bestRefused.val)) {
              bestRefused = t;
            }
          }
          if (bestRefused) {
            psychScore += 680 + bestRefused.val * 0.95;
            candKind = 'refuse-capture';
            candPieceName = PIECE_NAMES[bestRefused.type];
          }
        }

        // 2. Actively trap opponent pieces (0 safe escape squares!)
        if (report.trapped.length > 0) {
          let topTrapped = report.trapped[0];
          let trappedSum = 0;
          for (const t of report.trapped) {
            trappedSum += t.val + (t.isAttackedNow ? 140 : 0);
            if (t.val > topTrapped.val) topTrapped = t;
          }
          psychScore += 240 + trappedSum * 0.55;
          if (candKind !== 'refuse-capture' && !bestIsWinningMate) {
            candKind = 'trap-piece';
            candPieceName = PIECE_NAMES[topTrapped.type];
          }
        }

        // 3. Cage pieces & choke opponent mobility into total zugzwang
        // (Skip king-only mobility choke in pure K+P endgames so Mittens doesn't chase the King away from the pawns!)
        psychScore += report.cagedValueSum * 0.2;
        if (!isPawnOnlyEndgame) {
          const choke = Math.max(0, 34 - report.oppTotalMoves);
          psychScore += choke * 5.2;
        }

        if (
          candKind === 'normal' &&
          !bestIsWinningMate &&
          ((!isPawnOnlyEndgame && report.oppTotalMoves <= 14) || bestScore >= 260)
        ) {
          candKind = 'suffocate';
        }

        // 4. When ahead, refuse simplifying equal trades — keep pieces on the board to squeeze!
        if (!bestIsWinningMate && bestScore >= 120 && isCapture && movedType === capType && movedType >= 3) {
          psychScore -= 70;
        }

        // 5. Cold quiet waiting/squeezing bonus when opponent is already paralyzed
        if (!isPawnOnlyEndgame && !isCapture && !report.inCheck && report.oppTotalMoves <= 16 && bestScore >= 150) {
          psychScore += 65;
        }
      }

      engine.popRepetition();
      engine.unmakeMove(cand.move);
    }

    if (bestScore <= -200) {
      candKind = 'panicking';
    }

    if (psychScore > bestPsychScore) {
      bestPsychScore = psychScore;
      chosen = cand;
      chosenKind = candKind;
      chosenPieceName = candPieceName;
    }
  }

  return {
    chosen,
    evalAfter: {
      cp: Math.max(-30000, Math.min(30000, chosen.scoreWhite)),
      mate: chosen.mate,
    },
    botTaunt: buildMittensTaunt(chosenKind, chosenPieceName, plyCount),
  };
}

export function isSfCandidateArray(cands: SfCandidate[]): boolean {
  return cands.length > 0;
}
