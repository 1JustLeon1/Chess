import type { BotMoveResponse, GameModifierId } from '../types/chess.ts';
import {
  BIG_EMPTY, BIG_PAWN, BIG_KNIGHT, BIG_BISHOP, BIG_ROOK, BIG_QUEEN, BIG_KING,
  BIG_MATE_SCORE, INF, BIG_FLAG_CAPTURE, BIG_FLAG_EP, BIG_FLAG_CASTLE, BIG_FLAG_ADJ_CASTLE, BIG_FLAG_QCASTLE,
  PIECE_VALUES, PIECE_SAN, PIECE_SYMBOLS, TT_MASK, TT_EXACT, TT_LOWER, TT_UPPER,
  bigMoveFrom, bigMoveTo, bigMovePromo, bigMoveFlags, bigSqToAlg, bigMoveToUci,
  type BigBoardVariant, type BigRootMoveEval,
} from './bigBoardEngine.1.ts';
import { BigBoardRules } from './bigBoardEngine.3.ts';

export * from './bigBoardEngine.1.ts';

export class BigBoardEngine extends BigBoardRules {
  protected scoreMoveOrder(m: number, ttBest: number): number {
    if (m === ttBest) return 1_000_000;
    const flags = bigMoveFlags(m);
    const from = bigMoveFrom(m);
    const to = bigMoveTo(m);
    const attacker = Math.abs(this.board[from]) || BIG_PAWN;
    let score = 0;

    if ((flags & BIG_FLAG_CAPTURE) !== 0) {
      const victim = Math.abs(this.board[to]) || BIG_PAWN;
      const vVal = this.modQueenIsRoyal && victim === BIG_KING ? 160 : PIECE_VALUES[victim];
      const aVal = this.modQueenIsRoyal && attacker === BIG_KING ? 160 : PIECE_VALUES[attacker];
      score += 100_000 + vVal * 10 - aVal;
    }
    const promo = bigMovePromo(m);
    if (promo > 0) score += 85_000 + PIECE_VALUES[promo];

    if (score === 0) {
      const fromR = from >> 4;
      const toR = to >> 4;
      const toF = to & 15;
      const side = this.board[from] > 0 ? 1 : -1;
      const homeR = side === 1 ? this.rows - 1 : 0;

      if (attacker === BIG_PAWN) {
        const adv = side === 1 ? this.rows - 1 - toR : toR;
        // Always prioritize pawn pushes when the 50-move clock is ticking or opening lines
        score += (this.halfmove >= 14 ? 12_000 : 2_800) + adv * 90;
      } else if (fromR === homeR && toR !== homeR && attacker !== BIG_KING) {
        // Developing pieces off the home rank (especially Queens/Bishops/Knights)
        score += attacker === BIG_QUEEN ? 4_500 : 2_200;
      } else if (attacker === BIG_QUEEN || attacker === BIG_ROOK) {
        const ekSq = side === 1 ? this.bkSq : this.wkSq;
        if (ekSq >= 0) {
          const ekR = ekSq >> 4;
          const ekF = ekSq & 15;
          const dBefore = Math.abs(fromR - ekR) + Math.abs((from & 15) - ekF);
          const dAfter = Math.abs(toR - ekR) + Math.abs(toF - ekF);
          if (dAfter < dBefore) {
            score += 1_400 + (dBefore - dAfter) * 60;
          }
        }
      }
    }

    return score;
  }

  protected sortMoves(moves: number[], ttBest: number) {
    const scores = new Int32Array(moves.length);
    for (let i = 0; i < moves.length; i++) {
      scores[i] = this.scoreMoveOrder(moves[i], ttBest);
    }
    // Simple insertion sort (fast for ordered lists; quick top-cap)
    for (let i = 1; i < moves.length; i++) {
      const m = moves[i];
      const s = scores[i];
      let j = i - 1;
      while (j >= 0 && scores[j] < s) {
        moves[j + 1] = moves[j];
        scores[j + 1] = scores[j];
        j--;
      }
      moves[j + 1] = m;
      scores[j + 1] = s;
    }
  }

  protected quiesce(alpha: number, beta: number, qPly: number): number {
    this.nodes++;
    if ((this.nodes & 511) === 0 && performance.now() >= this.stopTime) {
      this.aborted = true;
      return 0;
    }

    const standPat = this.evaluate();
    if (qPly >= 3) return standPat;
    if (standPat >= beta) return beta;
    if (standPat > alpha) alpha = standPat;

    const captures = this.generatePseudoMoves(true);
    if (captures.length === 0) return alpha;
    this.sortMoves(captures, 0);

    const limit = Math.min(captures.length, 16);
    for (let i = 0; i < limit; i++) {
      const m = captures[i];
      const prevTurn = this.turn;
      if (!this.makeMove(m)) continue;
      if (this.isTerminalWin(prevTurn)) {
        this.unmakeMove(m);
        return BIG_MATE_SCORE - 50 - qPly;
      }
      const sameTurn = this.turn === prevTurn;
      const score = sameTurn
        ? this.quiesce(alpha, beta, qPly + 1)
        : -this.quiesce(-beta, -alpha, qPly + 1);
      this.unmakeMove(m);
      if (this.aborted) return 0;
      if (score >= beta) return beta;
      if (score > alpha) alpha = score;
    }
    return alpha;
  }

  protected negamax(depth: number, alpha: number, beta: number, ply: number): number {
    this.nodes++;
    if ((this.nodes & 511) === 0 && performance.now() >= this.stopTime) {
      this.aborted = true;
      return 0;
    }

    if (ply > 0 && (this.halfmove >= 100 || this.isRepetition())) return 0;

    // Bypass TT score cutoffs once halfmove >= 24 so stale low-halfmove entries cannot hide 50-move draws
    const allowTtScore = this.halfmove < 24;
    const ttIdx = this.hashLo & TT_MASK;
    let ttBest = 0;
    if (this.ttKeyHi[ttIdx] === this.hashHi && this.ttKeyLo[ttIdx] === this.hashLo) {
      ttBest = this.ttMove[ttIdx];
      if (allowTtScore && this.ttDepth[ttIdx] >= depth) {
        const s = this.ttScore[ttIdx];
        const flag = this.ttFlag[ttIdx];
        if (flag === TT_EXACT) return s;
        if (flag === TT_LOWER && s >= beta) return s;
        if (flag === TT_UPPER && s <= alpha) return s;
      }
    }

    if (depth <= 0) {
      return this.quiesce(alpha, beta, 0);
    }

    const moves = this.generatePseudoMoves(false);
    this.sortMoves(moves, ttBest);

    let bestScore = -INF;
    let bestMove = 0;
    let legalCount = 0;
    const origAlpha = alpha;
    const maxBranch = depth >= 2 ? Math.min(moves.length, 68) : Math.min(moves.length, 96);

    for (let i = 0; i < maxBranch; i++) {
      const m = moves[i];
      const prevTurn = this.turn;
      if (!this.makeMove(m)) continue;
      legalCount++;

      let score: number;
      if (this.isTerminalWin(prevTurn)) {
        score = BIG_MATE_SCORE - ply;
      } else {
        this.pushRepetition();
        const sameTurn = this.turn === prevTurn;
        score = sameTurn
          ? this.negamax(depth - 1, alpha, beta, ply + 1)
          : -this.negamax(depth - 1, -beta, -alpha, ply + 1);
        this.popRepetition();
      }
      this.unmakeMove(m);

      if (this.aborted) return 0;

      if (score > bestScore) {
        bestScore = score;
        bestMove = m;
      }
      if (score > alpha) alpha = score;
      if (alpha >= beta) break;
    }

    if (legalCount === 0) {
      if (this.isNoCheckMode()) return 0;
      if (this.isRoyalInCheck(this.turn)) return -BIG_MATE_SCORE + ply;
      return 0;
    }

    if (allowTtScore) {
      this.ttKeyHi[ttIdx] = this.hashHi;
      this.ttKeyLo[ttIdx] = this.hashLo;
      this.ttDepth[ttIdx] = depth;
      this.ttScore[ttIdx] = bestScore;
      this.ttMove[ttIdx] = bestMove;
      this.ttFlag[ttIdx] = bestScore <= origAlpha ? TT_UPPER : bestScore >= beta ? TT_LOWER : TT_EXACT;
    }

    return bestScore;
  }

  public searchAllRootMoves(maxDepth: number, timeBudgetMs: number): BigRootMoveEval[] {
    const legal = this.generateLegalMoves();
    if (legal.length === 0) return [];

    this.nodes = 0;
    this.aborted = false;
    this.stopTime = performance.now() + timeBudgetMs;

    const side = this.turn;
    const cappedDepth = Math.max(1, Math.min(3, maxDepth));

    // Order root moves with captures, promotions, pawn pushes & development first
    this.sortMoves(legal, 0);

    // Quick 1-ply evaluation for every legal move so every move has a baseline score
    const scoreMap = new Map<number, number>();
    for (let i = 0; i < legal.length; i++) {
      const m = legal[i];
      const prevTurn = this.turn;
      this.makeMove(m);
      let sc: number;
      if (this.isTerminalWin(prevTurn)) {
        sc = BIG_MATE_SCORE - 1;
      } else if (!this.isNoCheckMode() && this.isRoyalInCheck(-prevTurn) && this.generateLegalMoves().length === 0) {
        sc = BIG_MATE_SCORE - 1;
      } else if (this.halfmove >= 100) {
        sc = 0;
      } else {
        const sameTurn = this.turn === prevTurn;
        sc = sameTurn ? this.evaluate() : -this.evaluate();
      }
      this.unmakeMove(m);
      scoreMap.set(m, sc);
    }

    // Iterative deepening on top root candidates (always reserving slots for top pawn/development moves)
    let ordered = [...legal].sort((a, b) => (scoreMap.get(b) ?? 0) - (scoreMap.get(a) ?? 0));

    for (let d = 1; d <= cappedDepth; d++) {
      if (performance.now() >= this.stopTime) break;
      const baseLimit = d === 1 ? Math.min(ordered.length, 76) : Math.min(ordered.length, 40);
      const searchPool: number[] = ordered.slice(0, baseLimit);
      if (baseLimit < ordered.length) {
        const inPool = new Set(searchPool);
        let extraPawns = 0;
        for (let i = baseLimit; i < ordered.length && extraPawns < 10; i++) {
          const m = ordered[i];
          const pType = Math.abs(this.board[bigMoveFrom(m)]);
          if (pType === BIG_PAWN && !inPool.has(m)) {
            searchPool.push(m);
            inPool.add(m);
            extraPawns++;
          }
        }
      }

      const nextScores = new Map<number, number>(scoreMap);

      for (let i = 0; i < searchPool.length; i++) {
        if (performance.now() >= this.stopTime) {
          this.aborted = true;
          break;
        }
        const m = searchPool[i];
        const prevTurn = this.turn;
        this.makeMove(m);
        let sc: number;
        if (this.isTerminalWin(prevTurn)) {
          sc = BIG_MATE_SCORE - 1;
        } else if (this.halfmove >= 100) {
          sc = 0;
        } else {
          this.pushRepetition();
          const sameTurn = this.turn === prevTurn;
          sc = sameTurn
            ? this.negamax(d - 1, -INF, INF, 1)
            : -this.negamax(d - 1, -INF, INF, 1);
          this.popRepetition();
        }
        this.unmakeMove(m);
        if (this.aborted) break;
        nextScores.set(m, sc);
      }

      if (!this.aborted) {
        for (const [k, v] of nextScores) scoreMap.set(k, v);
        ordered = [...legal].sort((a, b) => (scoreMap.get(b) ?? 0) - (scoreMap.get(a) ?? 0));
      }
    }

    const results: BigRootMoveEval[] = ordered.map((m) => {
      const score = scoreMap.get(m) ?? 0;
      const scoreWhite = score * side;
      let mate: number | null = null;
      if (Math.abs(score) > BIG_MATE_SCORE - 200) {
        const plies = Math.max(1, BIG_MATE_SCORE - Math.abs(score));
        const fullMoves = Math.ceil(plies / 2);
        mate = scoreWhite > 0 ? fullMoves : -fullMoves;
      }
      return {
        move: m,
        uci: bigMoveToUci(m, this.rows),
        score,
        scoreWhite,
        mate,
      };
    });

    results.sort((a, b) => b.score - a.score);
    return results;
  }

  public searchBestMove(maxDepth: number, timeBudgetMs: number): BigRootMoveEval | null {
    const all = this.searchAllRootMoves(maxDepth, timeBudgetMs);
    return all[0] ?? null;
  }
}

/**
 * Generates an absurd Cheat GPT illegal move on 128-square or 256-square boards
 * (summoning a random piece, teleporting a piece anywhere, or hijacking an opponent piece).
 */
export function generateBigBoardCheatMove(
  fen: string,
  variant: BigBoardVariant,
  modifiers: GameModifierId[] = [],
): Extract<BotMoveResponse, { kind: 'cheat' }> | null {
  const engine = new BigBoardEngine();
  engine.loadFen(fen, variant, undefined, modifiers);
  const side = engine.turn;
  const rows = engine.rows;
  const total = rows << 4;

  const emptySquares: number[] = [];
  const ownPieces: number[] = [];
  const oppPieces: number[] = [];

  const royalQueen = modifiers.includes('queen-is-royal');
  for (let sq = 0; sq < total; sq++) {
    const p = engine.board[sq];
    if (p === BIG_EMPTY) {
      emptySquares.push(sq);
    } else if (royalQueen ? Math.abs(p) !== BIG_QUEEN : Math.abs(p) !== BIG_KING) {
      if ((p > 0 ? 1 : -1) === side) ownPieces.push(sq);
      else oppPieces.push(sq);
    }
  }

  const pick = <T,>(arr: T[]): T => arr[Math.floor(Math.random() * arr.length)];
  const modeRoll = Math.random();

  // 1. Summon a piece out of thin air
  if (modeRoll < 0.45 && emptySquares.length > 0) {
    const toSq = pick(emptySquares);
    const pieceChoices = royalQueen
      ? [BIG_KNIGHT, BIG_BISHOP, BIG_ROOK]
      : [BIG_KNIGHT, BIG_BISHOP, BIG_ROOK, BIG_QUEEN];
    const pType = pick(pieceChoices);
    const pSym = PIECE_SYMBOLS[pType];
    const pName = ['', 'Pawn', 'Knight', 'Bishop', 'Rook', 'Queen'][pType];
    engine.board[toSq] = side * pType;
    engine.turn = -side;
    engine.epSquare = -1;
    if (side === -1) engine.fullmove++;
    const toAlg = bigSqToAlg(toSq, rows);
    return {
      kind: 'cheat',
      fenAfter: engine.toFen(),
      from: toAlg,
      to: toAlg,
      san: `+${PIECE_SAN[pType]}@${toAlg}`,
      piece: pSym,
      comment: `Cheat GPT summoned a ${pName} on ${toAlg}!`,
      detailedExplanation: `Cheat GPT ignored the rules of ${rows === 16 ? '256-Square' : '128-Square'} Chess and materialized a brand-new ${pName} directly onto ${toAlg}.`,
      evalAfter: { cp: engine.evaluate() * engine.turn, mate: null },
    };
  }

  // 2. Teleport an own piece to a random square
  if (modeRoll < 0.8 && ownPieces.length > 0 && emptySquares.length > 0) {
    const fromSq = pick(ownPieces);
    const toSq = pick(emptySquares);
    const p = engine.board[fromSq];
    const abs = Math.abs(p);
    const pSym = PIECE_SYMBOLS[abs];
    const pName = ['', 'Pawn', 'Knight', 'Bishop', 'Rook', 'Queen'][abs];
    engine.board[fromSq] = BIG_EMPTY;
    engine.board[toSq] = p;
    engine.turn = -side;
    engine.epSquare = -1;
    if (side === -1) engine.fullmove++;
    const fromAlg = bigSqToAlg(fromSq, rows);
    const toAlg = bigSqToAlg(toSq, rows);
    return {
      kind: 'cheat',
      fenAfter: engine.toFen(),
      from: fromAlg,
      to: toAlg,
      san: `${PIECE_SAN[abs] || ''}${fromAlg}→${toAlg}!`,
      piece: pSym,
      comment: `Cheat GPT teleported its ${pName} from ${fromAlg} to ${toAlg}!`,
      detailedExplanation: `Cheat GPT decided geometry doesn't apply on a ${rows * 16}-square board and warped its ${pName} straight from ${fromAlg} to ${toAlg}.`,
      evalAfter: { cp: engine.evaluate() * engine.turn, mate: null },
    };
  }

  // 3. Move an opponent's piece
  if (oppPieces.length > 0 && emptySquares.length > 0) {
    const fromSq = pick(oppPieces);
    const toSq = pick(emptySquares);
    const p = engine.board[fromSq];
    const abs = Math.abs(p);
    const pSym = PIECE_SYMBOLS[abs];
    const pName = ['', 'Pawn', 'Knight', 'Bishop', 'Rook', 'Queen'][abs];
    engine.board[fromSq] = BIG_EMPTY;
    engine.board[toSq] = p;
    engine.turn = -side;
    engine.epSquare = -1;
    if (side === -1) engine.fullmove++;
    const fromAlg = bigSqToAlg(fromSq, rows);
    const toAlg = bigSqToAlg(toSq, rows);
    return {
      kind: 'cheat',
      fenAfter: engine.toFen(),
      from: fromAlg,
      to: toAlg,
      san: `(${PIECE_SAN[abs] || ''}${toAlg})`,
      piece: pSym,
      comment: `Cheat GPT hijacked your ${pName} to ${toAlg}!`,
      detailedExplanation: `Cheat GPT reached across the giant board and moved the opponent's ${pName} from ${fromAlg} to ${toAlg} on its own turn.`,
      evalAfter: { cp: engine.evaluate() * engine.turn, mate: null },
    };
  }

  return null;
}
