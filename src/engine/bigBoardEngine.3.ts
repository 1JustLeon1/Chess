import {
  BIG_EMPTY, BIG_PAWN, BIG_KNIGHT, BIG_BISHOP, BIG_ROOK, BIG_QUEEN, BIG_KING,
  BIG_MATE_SCORE, BIG_FLAG_CAPTURE, BIG_FLAG_EP, BIG_FLAG_CASTLE, BIG_FLAG_ADJ_CASTLE, BIG_FLAG_QCASTLE,
  PIECE_VALUES, PIECE_SAN, BIG_FILES,
  Z_PIECE_HI, Z_PIECE_LO, Z_SIDE_HI, Z_SIDE_LO,
  Z_CASTLE_HI, Z_CASTLE_LO, Z_QCASTLE_HI, Z_QCASTLE_LO, Z_EP_HI, Z_EP_LO,
  bigMoveFrom, bigMoveTo, bigMovePromo, bigMoveFlags, bigSqToAlg,
} from './bigBoardEngine.1.ts';
import { BigBoardBase } from './bigBoardEngine.2.ts';

export class BigBoardRules extends BigBoardBase {
  public makeMove(m: number): boolean {
    const from = bigMoveFrom(m);
    const to = bigMoveTo(m);
    const promo = bigMovePromo(m);
    const flags = bigMoveFlags(m);

    const movedPiece = this.board[from];
    if (movedPiece === BIG_EMPTY) return false;
    const moverSide = this.turn;
    const pieceSide = movedPiece > 0 ? 1 : -1;
    let captured = this.board[to];

    this.undoStack.push({
      captured,
      movedPiece,
      castling: this.castling,
      qCastling: this.qCastling,
      epSquare: this.epSquare,
      halfmove: this.halfmove,
      fullmove: this.fullmove,
      wkSq: this.wkSq,
      bkSq: this.bkSq,
      hashHi: this.hashHi,
      hashLo: this.hashLo,
      prevTurn: this.turn,
      prevSubMovesLeft: this.subMovesLeft,
    });

    if ((flags & BIG_FLAG_ADJ_CASTLE) !== 0) {
      // Swap King or Royal Queen with adjacent Rook
      const rookPiece = this.board[to];
      this.board[to] = movedPiece;
      this.board[from] = rookPiece;
      if (movedPiece === BIG_KING) {
        this.wkSq = to;
        this.castling &= ~3;
      } else if (movedPiece === -BIG_KING) {
        this.bkSq = to;
        this.castling &= ~12;
      } else if (movedPiece === BIG_QUEEN) {
        this.qCastling &= ~3;
      } else if (movedPiece === -BIG_QUEEN) {
        this.qCastling &= ~12;
      }
      this.epSquare = -1;
      this.halfmove++;
    } else if ((flags & BIG_FLAG_QCASTLE) !== 0) {
      const homeRow = pieceSide === 1 ? this.rows - 1 : 0;
      const isKs = (to & 15) > (from & 15);
      const rookFrom = to;
      const qDest = (homeRow << 4) | (isKs ? 10 : 4);
      const rookTo = (homeRow << 4) | (isKs ? 9 : 5);
      const rookPiece = this.board[rookFrom];
      this.board[from] = BIG_EMPTY;
      this.board[rookFrom] = BIG_EMPTY;
      this.board[qDest] = movedPiece;
      this.board[rookTo] = rookPiece;
      if (pieceSide === 1) {
        this.qCastling &= ~3;
        this.castling &= isKs ? ~1 : ~2;
      } else {
        this.qCastling &= ~12;
        this.castling &= isKs ? ~4 : ~8;
      }
      this.epSquare = -1;
      this.halfmove++;
    } else if ((flags & BIG_FLAG_CASTLE) !== 0) {
      const homeRow = pieceSide === 1 ? this.rows - 1 : 0;
      const isKs = (to & 15) > (from & 15);
      const rookFrom = (homeRow << 4) | (isKs ? 15 : 0);
      const rookTo = (homeRow << 4) | (isKs ? 10 : 6);
      this.board[from] = BIG_EMPTY;
      this.board[to] = movedPiece;
      this.board[rookTo] = this.board[rookFrom];
      this.board[rookFrom] = BIG_EMPTY;
      if (pieceSide === 1) {
        this.wkSq = to;
        this.castling &= ~3;
        this.qCastling &= isKs ? ~1 : ~2;
      } else {
        this.bkSq = to;
        this.castling &= ~12;
        this.qCastling &= isKs ? ~4 : ~8;
      }
      this.epSquare = -1;
      this.halfmove++;
    } else {
      if ((flags & BIG_FLAG_EP) !== 0) {
        const capRow = from >> 4;
        const capSq = (capRow << 4) | (to & 15);
        captured = this.board[capSq];
        this.board[capSq] = BIG_EMPTY;
        this.undoStack[this.undoStack.length - 1].captured = captured;
      }

      this.board[from] = BIG_EMPTY;
      const placed = promo > 0 ? pieceSide * promo : movedPiece;
      this.board[to] = placed;

      if (movedPiece === BIG_KING) {
        this.wkSq = to;
        this.castling &= ~3;
      } else if (movedPiece === -BIG_KING) {
        this.bkSq = to;
        this.castling &= ~12;
      }
      if (captured === BIG_KING) {
        this.wkSq = -1;
        this.castling &= ~3;
      } else if (captured === -BIG_KING) {
        this.bkSq = -1;
        this.castling &= ~12;
      }

      // Clear castling rights if home Queen or corner rook moves / is captured
      const wRow = this.rows - 1;
      if (movedPiece === BIG_QUEEN && from === ((wRow << 4) | 7)) this.qCastling &= ~3;
      if (movedPiece === -BIG_QUEEN && from === 7) this.qCastling &= ~12;
      if (from === ((wRow << 4) | 15) || to === ((wRow << 4) | 15)) {
        this.castling &= ~1;
        this.qCastling &= ~1;
      }
      if (from === ((wRow << 4) | 0) || to === ((wRow << 4) | 0)) {
        this.castling &= ~2;
        this.qCastling &= ~2;
      }
      if (from === 15 || to === 15) {
        this.castling &= ~4;
        this.qCastling &= ~4;
      }
      if (from === 0 || to === 0) {
        this.castling &= ~8;
        this.qCastling &= ~8;
      }

      // En passant square when pawn leaps 2+ squares
      const dr = (to >> 4) - (from >> 4);
      if (Math.abs(movedPiece) === BIG_PAWN && Math.abs(dr) >= 2 && (from & 15) === (to & 15)) {
        const stepDir = dr > 0 ? 1 : -1;
        this.epSquare = (((to >> 4) - stepDir) << 4) | (to & 15);
      } else {
        this.epSquare = -1;
      }

      if (Math.abs(movedPiece) === BIG_PAWN || captured !== BIG_EMPTY) {
        this.halfmove = 0;
      } else {
        this.halfmove++;
      }
    }

    // Legality check: mover's own royal(s) cannot be left in check
    if (!this.isNoCheckMode() && this.isRoyalInCheck(moverSide)) {
      this.unmakeMove(m);
      return false;
    }

    // Double-move turn transition
    if (this.modDoubleMove && this.subMovesLeft > 1) {
      const gaveCheck = !this.isNoCheckMode() && this.isRoyalInCheck(-moverSide);
      const terminal = this.isTerminalWin(moverSide);
      if (gaveCheck || terminal) {
        this.turn = -moverSide;
        this.subMovesLeft = 2;
        if (moverSide === -1) this.fullmove++;
      } else {
        this.subMovesLeft = 1;
      }
    } else {
      this.turn = -moverSide;
      this.subMovesLeft = this.modDoubleMove ? 2 : 1;
      if (moverSide === -1) this.fullmove++;
    }

    this.recomputeHash();
    return true;
  }

  public unmakeMove(m: number) {
    const st = this.undoStack.pop();
    if (!st) return;

    const from = bigMoveFrom(m);
    const to = bigMoveTo(m);
    const flags = bigMoveFlags(m);

    if ((flags & BIG_FLAG_ADJ_CASTLE) !== 0) {
      const movedPiece = this.board[to];
      const rookPiece = this.board[from];
      this.board[from] = movedPiece;
      this.board[to] = rookPiece;
    } else if ((flags & BIG_FLAG_QCASTLE) !== 0) {
      const pieceSide = st.movedPiece > 0 ? 1 : -1;
      const homeRow = pieceSide === 1 ? this.rows - 1 : 0;
      const isKs = (to & 15) > (from & 15);
      const qDest = (homeRow << 4) | (isKs ? 10 : 4);
      const rookTo = (homeRow << 4) | (isKs ? 9 : 5);
      const rookPiece = this.board[rookTo];
      this.board[qDest] = BIG_EMPTY;
      this.board[rookTo] = BIG_EMPTY;
      this.board[from] = st.movedPiece;
      this.board[to] = rookPiece;
    } else if ((flags & BIG_FLAG_CASTLE) !== 0) {
      const pieceSide = st.movedPiece > 0 ? 1 : -1;
      const homeRow = pieceSide === 1 ? this.rows - 1 : 0;
      const isKs = (to & 15) > (from & 15);
      const rookFrom = (homeRow << 4) | (isKs ? 15 : 0);
      const rookTo = (homeRow << 4) | (isKs ? 10 : 6);
      this.board[from] = st.movedPiece;
      this.board[to] = BIG_EMPTY;
      this.board[rookFrom] = this.board[rookTo];
      this.board[rookTo] = BIG_EMPTY;
    } else if ((flags & BIG_FLAG_EP) !== 0) {
      this.board[from] = st.movedPiece;
      this.board[to] = BIG_EMPTY;
      const capSq = ((from >> 4) << 4) | (to & 15);
      this.board[capSq] = st.captured;
    } else {
      this.board[from] = st.movedPiece;
      this.board[to] = st.captured;
    }

    this.castling = st.castling;
    this.qCastling = st.qCastling;
    this.epSquare = st.epSquare;
    this.halfmove = st.halfmove;
    this.fullmove = st.fullmove;
    this.wkSq = st.wkSq;
    this.bkSq = st.bkSq;
    this.hashHi = st.hashHi;
    this.hashLo = st.hashLo;
    this.turn = st.prevTurn;
    this.subMovesLeft = st.prevSubMovesLeft;
  }

  public pushRepetition() {
    this.repHi.push(this.hashHi);
    this.repLo.push(this.hashLo);
  }

  public popRepetition() {
    this.repHi.pop();
    this.repLo.pop();
  }

  public isRepetition(): boolean {
    const n = this.repHi.length;
    for (let i = n - 2; i >= 0; i--) {
      if (this.repHi[i] === this.hashHi && this.repLo[i] === this.hashLo) return true;
    }
    return false;
  }

  public generateLegalMoves(): number[] {
    const pseudo = this.generatePseudoMoves(false);
    const legal: number[] = [];
    for (let i = 0; i < pseudo.length; i++) {
      const m = pseudo[i];
      if (this.makeMove(m)) {
        this.unmakeMove(m);
        legal.push(m);
      }
    }
    return legal;
  }

  public moveToSan(m: number): string {
    const from = bigMoveFrom(m);
    const to = bigMoveTo(m);
    const promo = bigMovePromo(m);
    const flags = bigMoveFlags(m);
    const piece = this.board[from];
    const abs = Math.abs(piece);
    const toAlg = bigSqToAlg(to, this.rows);

    let san = '';
    if ((flags & BIG_FLAG_ADJ_CASTLE) !== 0) {
      san = abs === BIG_QUEEN ? `Q-O-O(${toAlg})` : `O-O(${toAlg})`;
    } else if ((flags & BIG_FLAG_QCASTLE) !== 0) {
      san = (to & 15) > (from & 15) ? 'Q-O-O' : 'Q-O-O-O';
    } else if ((flags & BIG_FLAG_CASTLE) !== 0) {
      san = (to & 15) > (from & 15) ? 'O-O' : 'O-O-O';
    } else {
      const isCap = (flags & BIG_FLAG_CAPTURE) !== 0;
      if (abs === BIG_PAWN) {
        san = isCap ? `${BIG_FILES[from & 15]}x${toAlg}` : toAlg;
      } else {
        san = `${PIECE_SAN[abs]}${isCap ? 'x' : ''}${toAlg}`;
      }
      if (promo > 0) {
        san += `=${PIECE_SAN[promo]}`;
      }
    }

    if (this.makeMove(m)) {
      if (this.isTerminalWin(-this.turn)) {
        san += '#';
      } else if (!this.isNoCheckMode() && this.isRoyalInCheck(this.turn)) {
        const oppLegal = this.generateLegalMoves();
        san += oppLegal.length === 0 ? '#' : '+';
      }
      this.unmakeMove(m);
    }

    return san;
  }

  public evaluate(): number {
    if (this.modExtinction) {
      let wc = 0;
      let bc = 0;
      const total = this.rows << 4;
      for (let sq = 0; sq < total; sq++) {
        const p = this.board[sq];
        if (p > 0) wc++;
        else if (p < 0) bc++;
      }
      if (bc === 0) return BIG_MATE_SCORE;
      if (wc === 0) return -BIG_MATE_SCORE;
    } else if (this.modCaptureKing) {
      if (this.bkSq < 0) return BIG_MATE_SCORE;
      if (this.wkSq < 0) return -BIG_MATE_SCORE;
    }

    if (this.halfmove >= 100) return 0;

    let score = 0;
    let wMat = 0;
    let bMat = 0;
    let wCount = 0;
    let bCount = 0;
    let wBishops = 0;
    let bBishops = 0;
    const total = this.rows << 4;
    const centerR = (this.rows - 1) * 0.5;
    const centerF = 7.5;
    const wHomeR = this.rows - 1;
    const bHomeR = 0;

    // Collect heavy piece squares for endgame mop-up & royal-box cutting
    const wHeavies: number[] = [];
    const bHeavies: number[] = [];
    let wQueenSq = -1;
    let bQueenSq = -1;

    for (let sq = 0; sq < total; sq++) {
      const p = this.board[sq];
      if (p === BIG_EMPTY) continue;
      const side = p > 0 ? 1 : -1;
      const abs = Math.abs(p);
      const r = sq >> 4;
      const f = sq & 15;
      // Under Royal Queen, the King is a regular capturable piece slightly stronger than a Pawn (~160cp)
      const mat = this.modQueenIsRoyal && abs === BIG_KING ? 160 : PIECE_VALUES[abs];

      if (side === 1) {
        wCount++;
        if (abs !== BIG_KING || this.modQueenIsRoyal) wMat += mat;
        if (abs === BIG_BISHOP) wBishops++;
        if (abs === BIG_QUEEN && wQueenSq < 0) wQueenSq = sq;
        if (abs === BIG_QUEEN || abs === BIG_ROOK) wHeavies.push(sq);
      } else {
        bCount++;
        if (abs !== BIG_KING || this.modQueenIsRoyal) bMat += mat;
        if (abs === BIG_BISHOP) bBishops++;
        if (abs === BIG_QUEEN && bQueenSq < 0) bQueenSq = sq;
        if (abs === BIG_QUEEN || abs === BIG_ROOK) bHeavies.push(sq);
      }

      let pst = 0;
      const distCenter = Math.abs(r - centerR) + Math.abs(f - centerF);
      const homeR = side === 1 ? wHomeR : bHomeR;
      const adv = side === 1 ? this.rows - 1 - r : r;
      const advRatio = adv / (this.rows - 1);

      if (abs === BIG_PAWN) {
        // Non-linear advancement curve so pushing pawns and marching toward promotion is actively rewarded
        const maxBonus = this.rows === 16 ? 155 : 115;
        pst = Math.round(advRatio * advRatio * maxBonus + advRatio * 28) - Math.round(Math.abs(f - centerF) * 1.5);
      } else if (abs === BIG_KNIGHT) {
        pst = Math.round(32 - distCenter * 3.2) - (r === homeR ? 18 : 0);
      } else if (abs === BIG_BISHOP) {
        pst = Math.round(26 - distCenter * 2.1) - (r === homeR ? 16 : 0);
      } else if (abs === BIG_ROOK) {
        pst = Math.round(advRatio * 16);
      } else if (abs === BIG_QUEEN) {
        pst = Math.round(22 - distCenter * 1.6) - (r === homeR ? 16 : 0);
        // Penalize a Queen trapped on her home rank behind own pawns so the bot pushes pawns to unleash her!
        if (r === homeR) {
          const frontR = side === 1 ? r - 1 : r + 1;
          const ownPawn = side === 1 ? BIG_PAWN : -BIG_PAWN;
          let blocked = 0;
          let slots = 0;
          for (let df = -1; df <= 1; df++) {
            const nf = f + df;
            if (nf >= 0 && nf < 16) {
              slots++;
              if (this.board[(frontR << 4) | nf] === ownPawn) blocked++;
            }
          }
          if (blocked >= slots) pst -= 32;
          else if (blocked >= 2) pst -= 14;
        }
      } else if (abs === BIG_KING) {
        if (this.modQueenIsRoyal) {
          // Non-royal King fights actively like a minor piece / strong pawn
          pst = Math.round(18 - distCenter * 1.6);
        } else {
          // Prefer king sheltered on home rank during middlegame
          const homeDist = side === 1 ? this.rows - 1 - r : r;
          pst = -homeDist * 7;
        }
      }

      score += side * (mat + pst);
    }

    if (wBishops >= 2) score += 35;
    if (bBishops >= 2) score -= 35;

    if (this.modExtinction) {
      score += (wCount - bCount) * 80;
    }

    // Decisive endgame & heavy-piece mop-up: push losing Royal piece to the edge/corner,
    // bring winning Queens & Rooks close to shrink its escape box, and force mate!
    const diff = wMat - bMat;
    const wTargetSq = this.modQueenIsRoyal ? wQueenSq : this.wkSq;
    const bTargetSq = this.modQueenIsRoyal ? bQueenSq : this.bkSq;
    if (wTargetSq >= 0 && bTargetSq >= 0) {
      if (diff >= 500 && (bCount <= 8 || bMat <= 1200)) {
        const br = bTargetSq >> 4;
        const bf = bTargetSq & 15;
        const wr = wTargetSq >> 4;
        const wf = wTargetSq & 15;
        const edgeDist = Math.abs(br - centerR) + Math.abs(bf - centerF);
        const minRankEdge = Math.min(br, this.rows - 1 - br);
        const minFileEdge = Math.min(bf, 15 - bf);
        const cornerPush = (Math.floor(this.rows / 2) - minRankEdge) + (7 - minFileEdge);
        score += Math.round(edgeDist * 20 + cornerPush * 14);

        // Reward winning Queens & Rooks closing in on the losing King and cutting off its rank/file
        for (let i = 0; i < wHeavies.length; i++) {
          const hSq = wHeavies[i];
          const hr = hSq >> 4;
          const hf = hSq & 15;
          const isQ = Math.abs(this.board[hSq]) === BIG_QUEEN;
          const dist = Math.abs(hr - br) + Math.abs(hf - bf);
          score += Math.round(Math.max(0, 24 - dist) * (isQ ? 9 : 6));
          // Ladder-mate cutoff bonus: standing on an adjacent rank or file
          if (Math.abs(hr - br) === 1 || Math.abs(hf - bf) === 1) {
            score += isQ ? 22 : 16;
          }
        }

        // Reward shrinking the enemy King's 8-square escape box
        let controlled = 0;
        for (let dr = -1; dr <= 1; dr++) {
          for (let df = -1; df <= 1; df++) {
            if (dr === 0 && df === 0) continue;
            const nr = br + dr;
            const nf = bf + df;
            if (nr < 0 || nr >= this.rows || nf < 0 || nf >= 16) {
              controlled++;
            } else if (this.isSquareAttacked((nr << 4) | nf, 1)) {
              controlled++;
            }
          }
        }
        score += controlled * 16;

        if (bCount <= 5) {
          const kingDist = Math.abs(wr - br) + Math.abs(wf - bf);
          score += Math.round(Math.max(0, 30 - kingDist) * 6);
        }
      } else if (diff <= -500 && (wCount <= 8 || wMat <= 1200)) {
        const br = bTargetSq >> 4;
        const bf = bTargetSq & 15;
        const wr = wTargetSq >> 4;
        const wf = wTargetSq & 15;
        const edgeDist = Math.abs(wr - centerR) + Math.abs(wf - centerF);
        const minRankEdge = Math.min(wr, this.rows - 1 - wr);
        const minFileEdge = Math.min(wf, 15 - wf);
        const cornerPush = (Math.floor(this.rows / 2) - minRankEdge) + (7 - minFileEdge);
        score -= Math.round(edgeDist * 20 + cornerPush * 14);

        for (let i = 0; i < bHeavies.length; i++) {
          const hSq = bHeavies[i];
          const hr = hSq >> 4;
          const hf = hSq & 15;
          const isQ = Math.abs(this.board[hSq]) === BIG_QUEEN;
          const dist = Math.abs(hr - wr) + Math.abs(hf - wf);
          score -= Math.round(Math.max(0, 24 - dist) * (isQ ? 9 : 6));
          if (Math.abs(hr - wr) === 1 || Math.abs(hf - wf) === 1) {
            score -= isQ ? 22 : 16;
          }
        }

        let controlled = 0;
        for (let dr = -1; dr <= 1; dr++) {
          for (let df = -1; df <= 1; df++) {
            if (dr === 0 && df === 0) continue;
            const nr = wr + dr;
            const nf = wf + df;
            if (nr < 0 || nr >= this.rows || nf < 0 || nf >= 16) {
              controlled++;
            } else if (this.isSquareAttacked((nr << 4) | nf, -1)) {
              controlled++;
            }
          }
        }
        score -= controlled * 16;

        if (wCount <= 5) {
          const kingDist = Math.abs(wr - br) + Math.abs(wf - bf);
          score -= Math.round(Math.max(0, 30 - kingDist) * 6);
        }
      }
    }

    // 50-move rule damping: smoothly scale winning scores toward 0 as halfmove rises toward 100.
    // Any pawn push or capture immediately resets halfmove to 0 and recovers the full advantage,
    // breaking horizontal rook/piece shuffles long before a 50-move draw!
    if (this.halfmove >= 14) {
      const damp = Math.max(0.05, (100 - this.halfmove) / 86);
      score = Math.round(score * damp);
    }

    return score * this.turn;
  }

}
