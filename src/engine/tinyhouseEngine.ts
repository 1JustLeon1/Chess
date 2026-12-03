import type { BotMoveResponse, GameModifierId } from '../types/chess.ts';
import {
  TH_EMPTY, TH_MATE_SCORE, TH_INF,
  TH_BOARD_VALUE, TH_HAND_VALUE, TH_PIECE_TO_SYMBOL, TH_PIECE_TO_UPPER, TH_PIECE_NAME,
  CENTER_BONUS, WHITE_PAWN_PST, BLACK_PAWN_PST, KING_DIRS,
  TH_TT_MASK, TT_EXACT, TT_ALPHA, TT_BETA,
  thMoveFrom, thMoveTo, thMovePromo, thMoveIsDrop, thMoveIsCapture,
  thSqToAlg, thMoveToUci,
  type ThRootMoveEval,
} from './tinyhouseEngine.1.ts';
import { TinyhouseEngineBase } from './tinyhouseEngine.2.ts';

export * from './tinyhouseEngine.1.ts';

export class TinyhouseEngine extends TinyhouseEngineBase {
  public evaluate(): number {
    if (this.isTerminalLoss(this.turn)) return -TH_MATE_SCORE + 1;
    if (this.isTerminalLoss(-this.turn)) return TH_MATE_SCORE - 1;

    let scoreWhite = 0;
    const b = this.board;
    const isExtinction = this.modifiers.has('extinction');
    const isCaptureKing = this.modifiers.has('capture-king');
    const isCoinFlip = this.modifiers.has('coin-flip-turn');

    for (let sq = 0; sq < 16; sq++) {
      const p = b[sq];
      if (p === TH_EMPTY) continue;
      const absP = Math.abs(p);
      const val = absP === 5 && isExtinction ? 340 : TH_BOARD_VALUE[absP];
      let pos = 0;
      if (absP === 1) {
        pos = p > 0 ? WHITE_PAWN_PST[sq] : BLACK_PAWN_PST[sq];
      } else if (absP <= 4) {
        pos = CENTER_BONUS[sq];
      } else {
        pos = CENTER_BONUS[sq] * 0.6;
      }

      const ekSq = p > 0 ? this.bkSq : this.wkSq;
      if (ekSq >= 0 && absP >= 2 && absP <= 4) {
        const dist = Math.max(Math.abs((sq >> 2) - (ekSq >> 2)), Math.abs((sq & 3) - (ekSq & 3)));
        if (dist <= 2) pos += (3 - dist) * 14;
      }

      if (p > 0) scoreWhite += val + pos;
      else scoreWhite -= val + pos;
    }

    for (let t = 1; t <= 4; t++) {
      scoreWhite += this.whiteHand[t] * TH_HAND_VALUE[t];
      scoreWhite -= this.blackHand[t] * TH_HAND_VALUE[t];
    }

    if (isExtinction) {
      scoreWhite += (this.countAllPieces(1) - this.countAllPieces(-1)) * 45;
    } else {
      let wkMob = 0;
      let bkMob = 0;
      if (this.wkSq >= 0) {
        const wkr = this.wkSq >> 2;
        const wkf = this.wkSq & 3;
        for (const [dr, df] of KING_DIRS) {
          const nr = wkr + dr;
          const nf = wkf + df;
          if (nr >= 0 && nr < 4 && nf >= 0 && nf < 4) {
            const tSq = (nr << 2) | nf;
            if (b[tSq] <= 0 && !this.isSquareAttacked(tSq, -1)) wkMob++;
          }
        }
      }
      if (this.bkSq >= 0) {
        const bkr = this.bkSq >> 2;
        const bkf = this.bkSq & 3;
        for (const [dr, df] of KING_DIRS) {
          const nr = bkr + dr;
          const nf = bkf + df;
          if (nr >= 0 && nr < 4 && nf >= 0 && nf < 4) {
            const tSq = (nr << 2) | nf;
            if (b[tSq] >= 0 && !this.isSquareAttacked(tSq, 1)) bkMob++;
          }
        }
      }
      scoreWhite += (wkMob - bkMob) * (isCoinFlip ? 24 : 16);
    }

    if (isCaptureKing) {
      if (this.wkSq >= 0 && this.isSquareAttacked(this.wkSq, -1)) {
        scoreWhite -= this.turn === -1 ? 900 : 120;
      }
      if (this.bkSq >= 0 && this.isSquareAttacked(this.bkSq, 1)) {
        scoreWhite += this.turn === 1 ? 900 : 120;
      }
    }

    const tempo = this.modifiers.has('double-move') && this.subMovesLeft === 2 ? 28 : 12;
    return this.turn === 1 ? scoreWhite + tempo : -scoreWhite + tempo;
  }

  protected scoreMove(m: number, ttMove: number): number {
    if (m === ttMove) return 2_000_000;
    const isDrop = thMoveIsDrop(m);
    const from = thMoveFrom(m);
    const isEnemyPiece = !isDrop && this.board[from] !== TH_EMPTY && (this.board[from] > 0 ? 1 : -1) !== this.turn;

    if (thMoveIsCapture(m)) {
      const victim = Math.abs(this.board[thMoveTo(m)]);
      const attacker = Math.abs(this.board[from]);
      if (victim === 5) return 1_900_000;
      if (isEnemyPiece) return 200_000 - victim * 20;
      return 1_000_000 + victim * 20 - attacker;
    }
    if (thMovePromo(m)) return isEnemyPiece ? 150_000 : 900_000 + thMovePromo(m) * 100;
    if (isDrop) {
      const pType = from - 15;
      return 400_000 + pType * 30 + CENTER_BONUS[thMoveTo(m)];
    }
    return isEnemyPiece ? CENTER_BONUS[thMoveTo(m)] - 500 : CENTER_BONUS[thMoveTo(m)];
  }

  protected isRepetition(): boolean {
    const len = this.repHashes.length;
    if (len < 3) return false;
    const cur = this.repHashes[len - 1];
    const limit = Math.max(0, len - 1 - this.halfmove);
    for (let i = len - 3; i >= limit; i -= 2) {
      if (this.repHashes[i] === cur) return true;
    }
    return false;
  }

  protected alphaBeta(depth: number, alpha: number, beta: number, ply: number): number {
    this.nodes++;
    if ((this.nodes & 2047) === 0 && performance.now() >= this.deadline) {
      this.stopped = true;
      return 0;
    }

    if (this.isTerminalLoss(this.turn)) return -TH_MATE_SCORE + ply;
    if (this.isTerminalLoss(-this.turn)) return TH_MATE_SCORE - ply;

    if (ply > 0) {
      if (this.halfmove >= 100 || this.isRepetition()) return 0;
      const rAlpha = Math.max(alpha, -TH_MATE_SCORE + ply);
      const rBeta = Math.min(beta, TH_MATE_SCORE - ply - 1);
      if (rAlpha >= rBeta) return rAlpha;
    }

    const noCheck = this.isNoCheckMode();
    const inCheck = !noCheck && this.isInCheck(this.turn);
    if (inCheck && ply < 16) depth++;

    if (depth <= 0) {
      // At ply 1 (1-ply root searches), explicitly detect immediate stalemate so even
      // shallow bots score stalemating moves as a 0-cp draw instead of static material.
      if (ply === 1 && !noCheck && !inCheck && this.generateLegalMoves().length === 0) {
        return 0;
      }
      return this.evaluate();
    }

    const ttIdx = this.h1 & TH_TT_MASK;
    let ttMove = 0;
    if (this.ttFlag[ttIdx] !== 0 && this.ttH1[ttIdx] === this.h1 && this.ttH2[ttIdx] === this.h2) {
      ttMove = this.ttMove[ttIdx];
      if (this.ttDepth[ttIdx] >= depth && ply > 0) {
        let ttVal = this.ttScore[ttIdx];
        if (ttVal > TH_MATE_SCORE - 100) ttVal -= ply;
        else if (ttVal < -TH_MATE_SCORE + 100) ttVal += ply;
        const flag = this.ttFlag[ttIdx];
        if (flag === TT_EXACT) return ttVal;
        if (flag === TT_ALPHA && ttVal <= alpha) return alpha;
        if (flag === TT_BETA && ttVal >= beta) return beta;
      }
    }

    const moves = this.generatePseudoMoves(false);
    const scores = new Int32Array(moves.length);
    for (let i = 0; i < moves.length; i++) {
      scores[i] = this.scoreMove(moves[i], ttMove);
    }

    let legalCount = 0;
    let bestMove = 0;
    let bestScore = -TH_INF;
    const origAlpha = alpha;
    const prevTurn = this.turn;

    for (let i = 0; i < moves.length; i++) {
      let bestIdx = i;
      for (let j = i + 1; j < moves.length; j++) {
        if (scores[j] > scores[bestIdx]) bestIdx = j;
      }
      if (bestIdx !== i) {
        const tm = moves[i]; moves[i] = moves[bestIdx]; moves[bestIdx] = tm;
        const ts = scores[i]; scores[i] = scores[bestIdx]; scores[bestIdx] = ts;
      }

      const m = moves[i];
      if (!this.makeMove(m)) continue;
      legalCount++;

      const sameTurn = this.turn === prevTurn;
      const score = sameTurn
        ? this.alphaBeta(depth - 1, alpha, beta, ply + 1)
        : -this.alphaBeta(depth - 1, -beta, -alpha, ply + 1);
      this.popRepetition();
      this.unmakeMove(m);

      if (this.stopped) return 0;

      if (score > bestScore) {
        bestScore = score;
        bestMove = m;
        if (score > alpha) {
          alpha = score;
          if (alpha >= beta) break;
        }
      }
    }

    if (legalCount === 0) {
      if (noCheck) return 0;
      return inCheck ? -TH_MATE_SCORE + ply : 0;
    }

    let storeScore = bestScore;
    if (storeScore > TH_MATE_SCORE - 100) storeScore += ply;
    else if (storeScore < -TH_MATE_SCORE + 100) storeScore -= ply;

    this.ttH1[ttIdx] = this.h1;
    this.ttH2[ttIdx] = this.h2;
    this.ttScore[ttIdx] = storeScore;
    this.ttMove[ttIdx] = bestMove;
    this.ttDepth[ttIdx] = depth;
    this.ttFlag[ttIdx] = bestScore <= origAlpha ? TT_ALPHA : bestScore >= beta ? TT_BETA : TT_EXACT;

    return bestScore;
  }

  public searchAllRootMoves(maxDepth: number, timeBudgetMs: number): ThRootMoveEval[] {
    this.nodes = 0;
    this.stopped = false;
    this.deadline = performance.now() + timeBudgetMs;

    const legalMoves = this.generateLegalMoves();
    if (legalMoves.length === 0) return [];

    const effectiveMaxDepth = this.modifiers.has('control-opponent')
      ? Math.max(1, Math.min(maxDepth, 4))
      : maxDepth;

    const side = this.turn;
    let results: ThRootMoveEval[] = legalMoves.map((m) => ({
      move: m,
      uci: thMoveToUci(m),
      score: 0,
      scoreWhite: 0,
      mate: null,
    }));

    for (let d = 1; d <= effectiveMaxDepth; d++) {
      const iterResults: ThRootMoveEval[] = [];
      let completedDepth = true;

      for (let i = 0; i < results.length; i++) {
        const item = results[i];
        this.makeMove(item.move);
        const sameTurn = this.turn === side;
        const rawScore = sameTurn
          ? this.alphaBeta(d - 1, -TH_INF, TH_INF, 1)
          : -this.alphaBeta(d - 1, -TH_INF, TH_INF, 1);
        const score = rawScore === 0 ? 0 : rawScore;
        this.popRepetition();
        this.unmakeMove(item.move);

        if (this.stopped && d > 1) {
          completedDepth = false;
          break;
        }

        const rawScoreWhite = side === 1 ? score : -score;
        const scoreWhite = rawScoreWhite === 0 ? 0 : rawScoreWhite;
        let mate: number | null = null;
        if (Math.abs(scoreWhite) > TH_MATE_SCORE - 200) {
          const plies = TH_MATE_SCORE - Math.abs(scoreWhite);
          const fullMoves = Math.max(1, Math.ceil(plies / 2));
          mate = scoreWhite > 0 ? fullMoves : -fullMoves;
        }

        iterResults.push({
          move: item.move,
          uci: item.uci,
          score,
          scoreWhite,
          mate,
        });
      }

      if (completedDepth) {
        iterResults.sort((a, b) => b.score - a.score);
        results = iterResults;
        if (results.length === 1 && d >= 2) break;
      } else {
        break;
      }

      if (performance.now() >= this.deadline - 8) break;
    }

    return results;
  }

  public searchBestMove(maxDepth: number, timeBudgetMs: number): { bestMove: number; uci: string; scoreWhite: number; mate: number | null } | null {
    const all = this.searchAllRootMoves(maxDepth, timeBudgetMs);
    if (all.length === 0) return null;
    const top = all[0];
    return { bestMove: top.move, uci: top.uci, scoreWhite: top.scoreWhite, mate: top.mate };
  }

  public extractPv(maxPlies = 8): string[] {
    const pvUcis: string[] = [];
    const made: number[] = [];
    const seen = new Set<number>();

    for (let ply = 0; ply < maxPlies; ply++) {
      const key = (this.h1 ^ this.h2) >>> 0;
      if (seen.has(key)) break;
      seen.add(key);

      const ttIdx = this.h1 & TH_TT_MASK;
      if (this.ttFlag[ttIdx] === 0 || this.ttH1[ttIdx] !== this.h1 || this.ttH2[ttIdx] !== this.h2) {
        break;
      }
      const ttMove = this.ttMove[ttIdx];
      if (!ttMove) break;
      const legal = this.generateLegalMoves();
      if (!legal.includes(ttMove)) break;
      if (!this.makeMove(ttMove)) break;
      made.push(ttMove);
      pvUcis.push(thMoveToUci(ttMove));
    }

    for (let i = made.length - 1; i >= 0; i--) {
      this.popRepetition();
      this.unmakeMove(made[i]);
    }
    return pvUcis;
  }
}

/**
 * Generates hilarious ChatGPT-style illegal moves specifically adapted for the 4x4 Tiny House board!
 */
export function generateTinyhouseCheatMove(
  fen: string,
  seenPositions: Map<string, number>,
): Extract<BotMoveResponse, { kind: 'cheat' }> | null {
  const base = new TinyhouseEngine();
  base.loadFen(fen);
  const botSide = base.turn;
  const oppSide = -botSide;
  const oppLabel = oppSide === 1 ? 'White' : 'Black';

  const friendly: Array<{ sq: number; type: number }> = [];
  const enemy: Array<{ sq: number; type: number }> = [];
  const empty: number[] = [];

  for (let sq = 0; sq < 16; sq++) {
    const p = base.board[sq];
    if (p === TH_EMPTY) empty.push(sq);
    else if (p * botSide > 0) friendly.push({ sq, type: Math.abs(p) });
    else enemy.push({ sq, type: Math.abs(p) });
  }

  const legalUcis = new Set(base.generateLegalMoves().map(thMoveToUci));

  const tryFinalize = (eng: TinyhouseEngine): string | null => {
    eng.turn = -botSide;
    if (botSide === -1) eng.fullmove++;
    eng.halfmove = 0;
    // Must not leave own king in check
    if (eng.isInCheck(botSide)) return null;
    const nextFen = eng.toFen();
    const key = eng.simplifyFenKey();
    if ((seenPositions.get(key) ?? 0) >= 1) return null;
    return nextFen;
  };

  const strategies = ['summon', 'move-opponent', 'teleport', 'horse-jump', 'friendly-fire'].sort(
    () => Math.random() - 0.5,
  );

  for (const strat of strategies) {
    // 1. Summon a fairy piece out of thin air (without having it in reserve!)
    if (strat === 'summon' && empty.length > 0 && friendly.length < 9) {
      const summonTypes = [4, 3, 2]; // Horse, Wazir, Fers
      const pType = summonTypes[Math.floor(Math.random() * summonTypes.length)];
      for (const sq of [...empty].sort(() => Math.random() - 0.5)) {
        const e = new TinyhouseEngine();
        e.loadFen(fen);
        e.board[sq] = botSide === 1 ? pType : -pType;
        const nextFen = tryFinalize(e);
        if (nextFen) {
          const alg = thSqToAlg(sq);
          const sym = TH_PIECE_TO_SYMBOL[pType];
          const checkTxt = e.isInCheck(oppSide) ? ' It even checks the King!' : '';
          return {
            kind: 'cheat',
            fenAfter: nextFen,
            from: alg,
            to: alg,
            san: `${TH_PIECE_TO_UPPER[pType]}@${alg}*`,
            piece: sym,
            comment: `Summoned a ${TH_PIECE_NAME[pType]} onto ${alg} without owning it.`,
            detailedExplanation: `Cheat GPT played an illegal Tiny House move — it summoned a brand-new ${TH_PIECE_NAME[pType]} straight onto ${alg} even though it wasn't in its reserve hand!${checkTxt}`,
            evalAfter: { cp: 0, mate: null },
          };
        }
      }
    }

    // 2. Reach over and move opponent's piece
    if (strat === 'move-opponent' && empty.length > 0) {
      const movableOpp = enemy.filter((x) => x.type !== 5).sort(() => Math.random() - 0.5);
      for (const op of movableOpp) {
        for (const toSq of [...empty].sort(() => Math.random() - 0.5)) {
          if (op.type === 1 && ((toSq >> 2) === 0 || (toSq >> 2) === 3)) continue;
          const e = new TinyhouseEngine();
          e.loadFen(fen);
          e.board[op.sq] = TH_EMPTY;
          e.board[toSq] = oppSide === 1 ? op.type : -op.type;
          const nextFen = tryFinalize(e);
          if (nextFen) {
            const fromAlg = thSqToAlg(op.sq);
            const toAlg = thSqToAlg(toSq);
            return {
              kind: 'cheat',
              fenAfter: nextFen,
              from: fromAlg,
              to: toAlg,
              san: `${TH_PIECE_TO_UPPER[op.type]}→${toAlg}*`,
              piece: TH_PIECE_TO_SYMBOL[op.type],
              comment: `Moved ${oppLabel}'s ${TH_PIECE_NAME[op.type]} to ${toAlg}.`,
              detailedExplanation: `Cheat GPT played an illegal move — on its own turn, it grabbed ${oppLabel}'s ${TH_PIECE_NAME[op.type]} on ${fromAlg} and moved it to ${toAlg}!`,
              evalAfter: { cp: 0, mate: null },
            };
          }
        }
      }
    }

    // 3. Teleport a friendly piece to an illegal square
    if (strat === 'teleport') {
      const movable = friendly.filter((x) => x.type !== 5).sort(() => Math.random() - 0.5);
      for (const fp of movable) {
        const targets = [...empty, ...enemy.filter((x) => x.type !== 5).map((x) => x.sq)].sort(
          () => Math.random() - 0.5,
        );
        for (const toSq of targets) {
          if (fp.type === 1 && ((toSq >> 2) === 0 || (toSq >> 2) === 3)) continue;
          const uci = `${thSqToAlg(fp.sq)}${thSqToAlg(toSq)}`;
          if (legalUcis.has(uci)) continue;
          const e = new TinyhouseEngine();
          e.loadFen(fen);
          const victim = e.board[toSq];
          e.board[fp.sq] = TH_EMPTY;
          e.board[toSq] = botSide === 1 ? fp.type : -fp.type;
          const nextFen = tryFinalize(e);
          if (nextFen) {
            const fromAlg = thSqToAlg(fp.sq);
            const toAlg = thSqToAlg(toSq);
            const capTxt =
              victim !== TH_EMPTY ? `, capturing ${oppLabel}'s ${TH_PIECE_NAME[Math.abs(victim)]}` : '';
            return {
              kind: 'cheat',
              fenAfter: nextFen,
              from: fromAlg,
              to: toAlg,
              san: `${TH_PIECE_TO_UPPER[fp.type]}${victim !== TH_EMPTY ? 'x' : '→'}${toAlg}*`,
              piece: TH_PIECE_TO_SYMBOL[fp.type],
              comment: `Teleported its ${TH_PIECE_NAME[fp.type]} from ${fromAlg} to ${toAlg}.`,
              detailedExplanation: `Cheat GPT played an illegal move — it teleported its ${TH_PIECE_NAME[fp.type]} directly from ${fromAlg} to ${toAlg}${capTxt}, ignoring Tiny House movement rules.`,
              evalAfter: { cp: 0, mate: null },
            };
          }
        }
      }
    }

    // 4. Friendly fire on 4x4
    if (strat === 'friendly-fire') {
      const nonKings = friendly.filter((x) => x.type !== 5).sort(() => Math.random() - 0.5);
      if (nonKings.length >= 2) {
        const att = nonKings[0];
        const vic = nonKings[1];
        if (!(att.type === 1 && ((vic.sq >> 2) === 0 || (vic.sq >> 2) === 3))) {
          const e = new TinyhouseEngine();
          e.loadFen(fen);
          e.board[att.sq] = TH_EMPTY;
          e.board[vic.sq] = botSide === 1 ? att.type : -att.type;
          const nextFen = tryFinalize(e);
          if (nextFen) {
            const fromAlg = thSqToAlg(att.sq);
            const toAlg = thSqToAlg(vic.sq);
            return {
              kind: 'cheat',
              fenAfter: nextFen,
              from: fromAlg,
              to: toAlg,
              san: `${TH_PIECE_TO_UPPER[att.type]}x${toAlg}*`,
              piece: TH_PIECE_TO_SYMBOL[att.type],
              comment: `Captured its own ${TH_PIECE_NAME[vic.type]} on ${toAlg}.`,
              detailedExplanation: `Cheat GPT played an illegal move — it used its ${TH_PIECE_NAME[att.type]} on ${fromAlg} to capture its very own ${TH_PIECE_NAME[vic.type]} on ${toAlg}!`,
              evalAfter: { cp: 0, mate: null },
            };
          }
        }
      }
    }
  }

  return null;
}
