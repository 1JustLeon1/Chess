import type { GameModifierId } from '../types/chess.ts';
import {
  BIG_EMPTY, BIG_PAWN, BIG_KNIGHT, BIG_BISHOP, BIG_ROOK, BIG_QUEEN, BIG_KING,
  BIG_FLAG_CAPTURE, BIG_FLAG_EP, BIG_FLAG_CASTLE, BIG_FLAG_ADJ_CASTLE, BIG_FLAG_QCASTLE,
  KNIGHT_DIRS, BISHOP_DIRS, ROOK_DIRS, KING_DIRS,
  Z_PIECE_HI, Z_PIECE_LO, Z_SIDE_HI, Z_SIDE_LO,
  Z_CASTLE_HI, Z_CASTLE_LO, Z_QCASTLE_HI, Z_QCASTLE_LO, Z_EP_HI, Z_EP_LO,
  TT_SIZE, encodeBigMove, bigSqToAlg, bigAlgToSq,
  type BigBoardVariant, type BigUndoState,
} from './bigBoardEngine.1.ts';

export class BigBoardBase {
  public variant: BigBoardVariant = 'chess128';
  public rows = 8;
  public readonly cols = 16;
  public board = new Int8Array(256);
  public turn = 1; // 1 = White, -1 = Black
  public castling = 0; // bit 0: K, 1: Q, 2: k, 3: q
  public qCastling = 0; // Queen castling rights under queen-is-royal (bit 0: K, 1: Q, 2: k, 3: q)
  public epSquare = -1;
  public halfmove = 0;
  public fullmove = 1;
  public wkSq = -1;
  public bkSq = -1;
  public hashHi = 0;
  public hashLo = 0;

  // Modifiers
  public modCaptureKing = false;
  public modExtinction = false;
  public modQueenIsRoyal = false;
  public modDoubleMove = false;
  public modNoPromotion = false;
  public modRandomPromotion = false;
  public modPawnBackward = false;
  public modAdjacentCastle = false;
  public modMaxRange3 = false;
  public modBishopPromotion = false;
  public modControlOpponent = false;
  public subMovesLeft = 1;

  protected undoStack: BigUndoState[] = [];
  protected repHi: number[] = [];
  protected repLo: number[] = [];

  protected ttKeyHi = new Uint32Array(TT_SIZE);
  protected ttKeyLo = new Uint32Array(TT_SIZE);
  protected ttDepth = new Int8Array(TT_SIZE);
  protected ttFlag = new Uint8Array(TT_SIZE);
  protected ttScore = new Int32Array(TT_SIZE);
  protected ttMove = new Int32Array(TT_SIZE);

  protected nodes = 0;
  protected stopTime = 0;
  protected aborted = false;

  public clearTables() {
    this.ttKeyHi.fill(0);
    this.ttKeyLo.fill(0);
    this.ttDepth.fill(0);
    this.ttFlag.fill(0);
    this.ttScore.fill(0);
    this.ttMove.fill(0);
  }

  public isNoCheckMode(): boolean {
    return this.modCaptureKing || this.modExtinction;
  }

  public setModifiers(modifiers: GameModifierId[] = [], subMovesLeft?: number) {
    this.modCaptureKing = modifiers.includes('capture-king');
    this.modExtinction = modifiers.includes('extinction');
    this.modQueenIsRoyal = modifiers.includes('queen-is-royal');
    this.modDoubleMove = modifiers.includes('double-move');
    this.modNoPromotion = modifiers.includes('no-promotion');
    this.modRandomPromotion = modifiers.includes('random-promotion');
    this.modPawnBackward = modifiers.includes('pawn-backward');
    this.modAdjacentCastle = modifiers.includes('adjacent-castle');
    this.modMaxRange3 = modifiers.includes('max-range-3');
    this.modBishopPromotion = modifiers.includes('bishop-promotion');
    this.modControlOpponent = modifiers.includes('control-opponent');
    this.subMovesLeft = this.modDoubleMove ? Math.max(1, Math.min(2, subMovesLeft ?? 2)) : 1;
  }

  public loadFen(
    fen: string,
    variant: BigBoardVariant,
    historyFens?: string[],
    modifiers: GameModifierId[] = [],
    subMovesLeft?: number,
  ) {
    this.variant = variant;
    this.rows = variant === 'chess256' ? 16 : 8;
    this.setModifiers(modifiers, subMovesLeft);

    this.board.fill(BIG_EMPTY);
    this.undoStack = [];
    this.wkSq = -1;
    this.bkSq = -1;

    const parts = fen.trim().split(/\s+/);
    const rankStrs = (parts[0] ?? '').split('/');
    for (let r = 0; r < this.rows && r < rankStrs.length; r++) {
      const rowStr = rankStrs[r];
      let f = 0;
      let i = 0;
      while (i < rowStr.length && f < 16) {
        const ch = rowStr[i];
        if (ch >= '0' && ch <= '9') {
          let num = 0;
          while (i < rowStr.length && rowStr[i] >= '0' && rowStr[i] <= '9') {
            num = num * 10 + (rowStr.charCodeAt(i) - 48);
            i++;
          }
          f += num;
          continue;
        }
        const sq = (r << 4) | f;
        const p = this.charToPiece(ch);
        if (p !== BIG_EMPTY) {
          this.board[sq] = p;
          if (p === BIG_KING) this.wkSq = sq;
          else if (p === -BIG_KING) this.bkSq = sq;
        }
        f++;
        i++;
      }
    }

    this.turn = parts[1] === 'b' ? -1 : 1;

    this.castling = 0;
    this.qCastling = 0;
    const rawC = parts[2] ?? '-';
    const cParts = rawC.split('|');
    const kStr = cParts[0] ?? '-';
    if (kStr.includes('K')) this.castling |= 1;
    if (kStr.includes('Q')) this.castling |= 2;
    if (kStr.includes('k')) this.castling |= 4;
    if (kStr.includes('q')) this.castling |= 8;

    if (this.modQueenIsRoyal) {
      if (cParts.length > 1) {
        const qStr = cParts[1] ?? '-';
        if (qStr.includes('K')) this.qCastling |= 1;
        if (qStr.includes('Q')) this.qCastling |= 2;
        if (qStr.includes('k')) this.qCastling |= 4;
        if (qStr.includes('q')) this.qCastling |= 8;
      } else {
        const wRow = this.rows - 1;
        if (this.board[(wRow << 4) | 7] === BIG_QUEEN) {
          if (kStr.includes('K') && this.board[(wRow << 4) | 15] === BIG_ROOK) this.qCastling |= 1;
          if (kStr.includes('Q') && this.board[(wRow << 4) | 0] === BIG_ROOK) this.qCastling |= 2;
        }
        if (this.board[7] === -BIG_QUEEN) {
          if (kStr.includes('k') && this.board[15] === -BIG_ROOK) this.qCastling |= 4;
          if (kStr.includes('q') && this.board[0] === -BIG_ROOK) this.qCastling |= 8;
        }
      }
    }

    const epStr = parts[3] ?? '-';
    this.epSquare = epStr !== '-' ? bigAlgToSq(epStr, this.rows) : -1;
    this.halfmove = parseInt(parts[4] ?? '0', 10) || 0;
    this.fullmove = parseInt(parts[5] ?? '1', 10) || 1;

    this.recomputeHash();

    this.repHi = [];
    this.repLo = [];
    if (historyFens && historyFens.length > 0) {
      const tmp = new BigBoardBase();
      for (const hf of historyFens) {
        tmp.loadFen(hf, variant, undefined, modifiers);
        this.repHi.push(tmp.hashHi);
        this.repLo.push(tmp.hashLo);
      }
    } else {
      this.repHi.push(this.hashHi);
      this.repLo.push(this.hashLo);
    }
  }

  protected charToPiece(ch: string): number {
    switch (ch) {
      case 'P': return BIG_PAWN;
      case 'N': return BIG_KNIGHT;
      case 'B': return BIG_BISHOP;
      case 'R': return BIG_ROOK;
      case 'Q': return BIG_QUEEN;
      case 'K': return BIG_KING;
      case 'p': return -BIG_PAWN;
      case 'n': return -BIG_KNIGHT;
      case 'b': return -BIG_BISHOP;
      case 'r': return -BIG_ROOK;
      case 'q': return -BIG_QUEEN;
      case 'k': return -BIG_KING;
      default: return BIG_EMPTY;
    }
  }

  protected pieceToChar(p: number): string {
    const abs = Math.abs(p);
    const chars = ['', 'p', 'n', 'b', 'r', 'q', 'k'];
    const ch = chars[abs] ?? '';
    return p > 0 ? ch.toUpperCase() : ch;
  }

  public toFen(): string {
    const rankStrs: string[] = [];
    for (let r = 0; r < this.rows; r++) {
      let row = '';
      let empty = 0;
      for (let f = 0; f < 16; f++) {
        const p = this.board[(r << 4) | f];
        if (p === BIG_EMPTY) {
          empty++;
        } else {
          if (empty > 0) {
            row += empty.toString();
            empty = 0;
          }
          row += this.pieceToChar(p);
        }
      }
      if (empty > 0) row += empty.toString();
      rankStrs.push(row);
    }

    let cStr = '';
    if (this.castling & 1) cStr += 'K';
    if (this.castling & 2) cStr += 'Q';
    if (this.castling & 4) cStr += 'k';
    if (this.castling & 8) cStr += 'q';
    if (!cStr) cStr = '-';

    if (this.modQueenIsRoyal) {
      let qStr = '';
      if (this.qCastling & 1) qStr += 'K';
      if (this.qCastling & 2) qStr += 'Q';
      if (this.qCastling & 4) qStr += 'k';
      if (this.qCastling & 8) qStr += 'q';
      if (!qStr) qStr = '-';
      cStr = `${cStr}|${qStr}`;
    }

    const epStr = this.epSquare >= 0 ? bigSqToAlg(this.epSquare, this.rows) : '-';
    return `${rankStrs.join('/')} ${this.turn === 1 ? 'w' : 'b'} ${cStr} ${epStr} ${this.halfmove} ${this.fullmove}`;
  }

  protected recomputeHash() {
    let hi = 0;
    let lo = 0;
    const total = this.rows << 4;
    for (let sq = 0; sq < total; sq++) {
      const p = this.board[sq];
      if (p !== BIG_EMPTY) {
        const idx = sq * 13 + (p + 6);
        hi = (hi ^ Z_PIECE_HI[idx]) >>> 0;
        lo = (lo ^ Z_PIECE_LO[idx]) >>> 0;
      }
    }
    if (this.turn === -1) {
      hi = (hi ^ Z_SIDE_HI) >>> 0;
      lo = (lo ^ Z_SIDE_LO) >>> 0;
    }
    hi = (hi ^ Z_CASTLE_HI[this.castling & 15]) >>> 0;
    lo = (lo ^ Z_CASTLE_LO[this.castling & 15]) >>> 0;
    if (this.modQueenIsRoyal) {
      hi = (hi ^ Z_QCASTLE_HI[this.qCastling & 15]) >>> 0;
      lo = (lo ^ Z_QCASTLE_LO[this.qCastling & 15]) >>> 0;
    }
    const epIdx = this.epSquare >= 0 ? this.epSquare : 256;
    hi = (hi ^ Z_EP_HI[epIdx]) >>> 0;
    lo = (lo ^ Z_EP_LO[epIdx]) >>> 0;
    this.hashHi = hi;
    this.hashLo = lo;
  }

  public countPieces(side: number): number {
    let count = 0;
    const total = this.rows << 4;
    for (let sq = 0; sq < total; sq++) {
      const p = this.board[sq];
      if (p !== BIG_EMPTY && (p > 0 ? 1 : -1) === side) count++;
    }
    return count;
  }

  public isTerminalWin(winnerSide: number): boolean {
    if (this.modExtinction) {
      return this.countPieces(-winnerSide) === 0;
    }
    if (this.modCaptureKing) {
      return (winnerSide === 1 ? this.bkSq : this.wkSq) < 0;
    }
    return false;
  }

  public isSquareAttacked(sq: number, bySide: number): boolean {
    const r0 = sq >> 4;
    const f0 = sq & 15;
    const maxSlide = this.modMaxRange3 ? 3 : 15;

    // 1. Pawns attacking sq
    const pawnDirFromSq = bySide === 1 ? 1 : -1;
    const pr = r0 + pawnDirFromSq;
    if (pr >= 0 && pr < this.rows) {
      const attackerPawn = bySide * BIG_PAWN;
      if (f0 > 0 && this.board[(pr << 4) | (f0 - 1)] === attackerPawn) return true;
      if (f0 < 15 && this.board[(pr << 4) | (f0 + 1)] === attackerPawn) return true;
    }

    // 2. Knights
    const attackerKnight = bySide * BIG_KNIGHT;
    for (let i = 0; i < 8; i++) {
      const nr = r0 + KNIGHT_DIRS[i][0];
      const nf = f0 + KNIGHT_DIRS[i][1];
      if (nr >= 0 && nr < this.rows && nf >= 0 && nf < 16) {
        if (this.board[(nr << 4) | nf] === attackerKnight) return true;
      }
    }

    // 3. King
    const attackerKing = bySide * BIG_KING;
    for (let i = 0; i < 8; i++) {
      const kr = r0 + KING_DIRS[i][0];
      const kf = f0 + KING_DIRS[i][1];
      if (kr >= 0 && kr < this.rows && kf >= 0 && kf < 16) {
        if (this.board[(kr << 4) | kf] === attackerKing) return true;
      }
    }

    // 4. Diagonal sliders (Bishop / Queen)
    const attackerBishop = bySide * BIG_BISHOP;
    const attackerQueen = bySide * BIG_QUEEN;
    for (let d = 0; d < 4; d++) {
      const dr = BISHOP_DIRS[d][0];
      const df = BISHOP_DIRS[d][1];
      for (let s = 1; s <= maxSlide; s++) {
        const nr = r0 + dr * s;
        const nf = f0 + df * s;
        if (nr < 0 || nr >= this.rows || nf < 0 || nf >= 16) break;
        const p = this.board[(nr << 4) | nf];
        if (p !== BIG_EMPTY) {
          if (p === attackerBishop || p === attackerQueen) return true;
          break;
        }
      }
    }

    // 5. Orthogonal sliders (Rook / Queen)
    const attackerRook = bySide * BIG_ROOK;
    for (let d = 0; d < 4; d++) {
      const dr = ROOK_DIRS[d][0];
      const df = ROOK_DIRS[d][1];
      for (let s = 1; s <= maxSlide; s++) {
        const nr = r0 + dr * s;
        const nf = f0 + df * s;
        if (nr < 0 || nr >= this.rows || nf < 0 || nf >= 16) break;
        const p = this.board[(nr << 4) | nf];
        if (p !== BIG_EMPTY) {
          if (p === attackerRook || p === attackerQueen) return true;
          break;
        }
      }
    }

    return false;
  }

  public isKingAttacked(side: number): boolean {
    const kSq = side === 1 ? this.wkSq : this.bkSq;
    if (kSq < 0) return false;
    return this.isSquareAttacked(kSq, -side);
  }

  public getAttackedRoyalSquares(side: number): number[] {
    if (this.isNoCheckMode()) return [];
    const res: number[] = [];
    if (this.modQueenIsRoyal) {
      // Under Royal Queen, ONLY the Queen is royal — checks on the King do not matter!
      const qVal = side * BIG_QUEEN;
      const total = this.rows << 4;
      for (let sq = 0; sq < total; sq++) {
        if (this.board[sq] === qVal && this.isSquareAttacked(sq, -side)) {
          res.push(sq);
        }
      }
      return res;
    }
    const kSq = side === 1 ? this.wkSq : this.bkSq;
    if (kSq >= 0 && this.isSquareAttacked(kSq, -side)) {
      res.push(kSq);
    }
    return res;
  }

  public isRoyalInCheck(side: number): boolean {
    if (this.isNoCheckMode()) return false;
    if (this.modQueenIsRoyal) {
      const qVal = side * BIG_QUEEN;
      const total = this.rows << 4;
      for (let sq = 0; sq < total; sq++) {
        if (this.board[sq] === qVal && this.isSquareAttacked(sq, -side)) return true;
      }
      return false;
    }
    return this.isKingAttacked(side);
  }

  public isOnlyRoyalQueenAttacked(side: number): boolean {
    if (!this.modQueenIsRoyal || this.isNoCheckMode()) return false;
    return this.isRoyalInCheck(side);
  }

  public generatePseudoMoves(capturesOnly = false): number[] {
    const moves: number[] = [];
    const activeTurn = this.turn;
    const maxSlide = this.modMaxRange3 ? 3 : 15;
    const total = this.rows << 4;
    const pawnMaxFirstStep = this.rows === 16 ? (this.modMaxRange3 ? 3 : 4) : 2;
    const canCaptureKing = this.isNoCheckMode() || this.modQueenIsRoyal;
    const canCaptureQueen = this.isNoCheckMode() || !this.modQueenIsRoyal;
    const canCapTarget = (target: number): boolean => {
      const absT = Math.abs(target);
      if (absT === BIG_KING && !canCaptureKing) return false;
      if (absT === BIG_QUEEN && !canCaptureQueen) return false;
      return true;
    };

    for (let sq = 0; sq < total; sq++) {
      const p = this.board[sq];
      if (p === BIG_EMPTY) continue;
      const pieceSide = p > 0 ? 1 : -1;
      if (pieceSide !== activeTurn && !this.modControlOpponent) continue;

      const abs = Math.abs(p);
      const r0 = sq >> 4;
      const f0 = sq & 15;

      if (abs === BIG_PAWN) {
        const dr = pieceSide === 1 ? -1 : 1;
        const promoRow = pieceSide === 1 ? 0 : this.rows - 1;
        const startRow = pieceSide === 1 ? this.rows - 2 : 1;
        const nr = r0 + dr;

        // Forward pushes
        if (!capturesOnly && nr >= 0 && nr < this.rows) {
          const fwd1 = (nr << 4) | f0;
          if (this.board[fwd1] === BIG_EMPTY) {
            if (nr === promoRow && !this.modNoPromotion) {
              if (this.modRandomPromotion) {
                moves.push(encodeBigMove(sq, fwd1, BIG_QUEEN, 0));
              } else {
                moves.push(encodeBigMove(sq, fwd1, BIG_QUEEN, 0));
                moves.push(encodeBigMove(sq, fwd1, BIG_ROOK, 0));
                moves.push(encodeBigMove(sq, fwd1, BIG_BISHOP, 0));
                moves.push(encodeBigMove(sq, fwd1, BIG_KNIGHT, 0));
              }
            } else {
              moves.push(encodeBigMove(sq, fwd1, 0, 0));
              if (r0 === startRow) {
                for (let step = 2; step <= pawnMaxFirstStep; step++) {
                  const sr = r0 + dr * step;
                  if (sr < 0 || sr >= this.rows) break;
                  const sSq = (sr << 4) | f0;
                  if (this.board[sSq] !== BIG_EMPTY) break;
                  moves.push(encodeBigMove(sq, sSq, 0, 0));
                }
              }
            }
          }
        }

        // Backward pawn step modifier
        if (!capturesOnly && this.modPawnBackward) {
          const br = r0 - dr;
          if (br > 0 && br < this.rows - 1) {
            const bSq = (br << 4) | f0;
            if (this.board[bSq] === BIG_EMPTY) {
              moves.push(encodeBigMove(sq, bSq, 0, 0));
            }
          }
        }

        // Diagonal captures & en passant
        if (nr >= 0 && nr < this.rows) {
          for (const df of [-1, 1]) {
            const nf = f0 + df;
            if (nf < 0 || nf > 15) continue;
            const tSq = (nr << 4) | nf;
            const target = this.board[tSq];
            if (target !== BIG_EMPTY && (target > 0 ? 1 : -1) !== pieceSide) {
              if (!canCapTarget(target)) continue;
              if (nr === promoRow && !this.modNoPromotion) {
                if (this.modRandomPromotion) {
                  moves.push(encodeBigMove(sq, tSq, BIG_QUEEN, BIG_FLAG_CAPTURE));
                } else {
                  moves.push(encodeBigMove(sq, tSq, BIG_QUEEN, BIG_FLAG_CAPTURE));
                  moves.push(encodeBigMove(sq, tSq, BIG_ROOK, BIG_FLAG_CAPTURE));
                  moves.push(encodeBigMove(sq, tSq, BIG_BISHOP, BIG_FLAG_CAPTURE));
                  moves.push(encodeBigMove(sq, tSq, BIG_KNIGHT, BIG_FLAG_CAPTURE));
                }
              } else {
                moves.push(encodeBigMove(sq, tSq, 0, BIG_FLAG_CAPTURE));
              }
            } else if (tSq === this.epSquare && pieceSide === activeTurn) {
              moves.push(encodeBigMove(sq, tSq, 0, BIG_FLAG_CAPTURE | BIG_FLAG_EP));
            }
          }
        }
      } else if (abs === BIG_KNIGHT) {
        for (let i = 0; i < 8; i++) {
          const nr = r0 + KNIGHT_DIRS[i][0];
          const nf = f0 + KNIGHT_DIRS[i][1];
          if (nr < 0 || nr >= this.rows || nf < 0 || nf > 15) continue;
          const tSq = (nr << 4) | nf;
          const target = this.board[tSq];
          if (target === BIG_EMPTY) {
            if (!capturesOnly) moves.push(encodeBigMove(sq, tSq, 0, 0));
          } else if ((target > 0 ? 1 : -1) !== pieceSide) {
            if (!canCapTarget(target)) continue;
            moves.push(encodeBigMove(sq, tSq, 0, BIG_FLAG_CAPTURE));
          }
        }
      } else if (abs === BIG_BISHOP || abs === BIG_ROOK || abs === BIG_QUEEN) {
        const dirs =
          abs === BIG_BISHOP ? BISHOP_DIRS : abs === BIG_ROOK ? ROOK_DIRS : KING_DIRS;
        const bishopPromoRow = pieceSide === 1 ? 0 : this.rows - 1;
        for (let d = 0; d < dirs.length; d++) {
          const dr = dirs[d][0];
          const df = dirs[d][1];
          for (let s = 1; s <= maxSlide; s++) {
            const nr = r0 + dr * s;
            const nf = f0 + df * s;
            if (nr < 0 || nr >= this.rows || nf < 0 || nf > 15) break;
            const tSq = (nr << 4) | nf;
            const target = this.board[tSq];
            const isBishopPromo =
              abs === BIG_BISHOP && this.modBishopPromotion && nr === bishopPromoRow;
            if (target === BIG_EMPTY) {
              if (!capturesOnly) {
                if (isBishopPromo) {
                  moves.push(encodeBigMove(sq, tSq, BIG_QUEEN, 0));
                  moves.push(encodeBigMove(sq, tSq, BIG_ROOK, 0));
                } else {
                  moves.push(encodeBigMove(sq, tSq, 0, 0));
                }
              }
            } else {
              if ((target > 0 ? 1 : -1) !== pieceSide) {
                if (canCapTarget(target)) {
                  if (isBishopPromo) {
                    moves.push(encodeBigMove(sq, tSq, BIG_QUEEN, BIG_FLAG_CAPTURE));
                    moves.push(encodeBigMove(sq, tSq, BIG_ROOK, BIG_FLAG_CAPTURE));
                  } else {
                    moves.push(encodeBigMove(sq, tSq, 0, BIG_FLAG_CAPTURE));
                  }
                }
              }
              break;
            }
          }
        }

        // Royal Queen castling on 16-wide board (Queen on h1/h16 castles with a-file or p-file Rook)
        if (abs === BIG_QUEEN && !capturesOnly && pieceSide === activeTurn && this.modQueenIsRoyal) {
          const homeRow = pieceSide === 1 ? this.rows - 1 : 0;
          const queenStart = (homeRow << 4) | 7;
          const friendlyRook = pieceSide * BIG_ROOK;
          if (sq === queenStart) {
            const ksMask = pieceSide === 1 ? 1 : 4;
            const qsMask = pieceSide === 1 ? 2 : 8;
            const qSafe = this.isNoCheckMode() || !this.isSquareAttacked(sq, -pieceSide);

            // Kingside Queen castle: Q h->k (7->10), R p->j (15->9), encoded to = rookSq (15)
            if ((this.qCastling & ksMask) !== 0 && this.board[(homeRow << 4) | 15] === friendlyRook && qSafe) {
              let clear = true;
              for (let f = 8; f <= 14; f++) {
                if (this.board[(homeRow << 4) | f] !== BIG_EMPTY) {
                  clear = false;
                  break;
                }
              }
              if (
                clear &&
                (this.isNoCheckMode() ||
                  (!this.isSquareAttacked((homeRow << 4) | 8, -pieceSide) &&
                    !this.isSquareAttacked((homeRow << 4) | 9, -pieceSide) &&
                    !this.isSquareAttacked((homeRow << 4) | 10, -pieceSide)))
              ) {
                moves.push(encodeBigMove(sq, (homeRow << 4) | 15, 0, BIG_FLAG_QCASTLE));
              }
            }

            // Queenside Queen castle: Q h->e (7->4), R a->f (0->5), encoded to = rookSq (0)
            if ((this.qCastling & qsMask) !== 0 && this.board[(homeRow << 4) | 0] === friendlyRook && qSafe) {
              let clear = true;
              for (let f = 1; f <= 6; f++) {
                if (this.board[(homeRow << 4) | f] !== BIG_EMPTY) {
                  clear = false;
                  break;
                }
              }
              if (
                clear &&
                (this.isNoCheckMode() ||
                  (!this.isSquareAttacked((homeRow << 4) | 6, -pieceSide) &&
                    !this.isSquareAttacked((homeRow << 4) | 5, -pieceSide) &&
                    !this.isSquareAttacked((homeRow << 4) | 4, -pieceSide)))
              ) {
                moves.push(encodeBigMove(sq, (homeRow << 4) | 0, 0, BIG_FLAG_QCASTLE));
              }
            }
          }

          if (this.modAdjacentCastle) {
            if (f0 > 0 && this.board[(r0 << 4) | (f0 - 1)] === friendlyRook) {
              moves.push(encodeBigMove(sq, (r0 << 4) | (f0 - 1), 0, BIG_FLAG_ADJ_CASTLE));
            }
            if (f0 < 15 && this.board[(r0 << 4) | (f0 + 1)] === friendlyRook) {
              moves.push(encodeBigMove(sq, (r0 << 4) | (f0 + 1), 0, BIG_FLAG_ADJ_CASTLE));
            }
          }
        }
      } else if (abs === BIG_KING) {
        for (let i = 0; i < 8; i++) {
          const nr = r0 + KING_DIRS[i][0];
          const nf = f0 + KING_DIRS[i][1];
          if (nr < 0 || nr >= this.rows || nf < 0 || nf > 15) continue;
          const tSq = (nr << 4) | nf;
          const target = this.board[tSq];
          if (target === BIG_EMPTY) {
            if (!capturesOnly) moves.push(encodeBigMove(sq, tSq, 0, 0));
          } else if ((target > 0 ? 1 : -1) !== pieceSide) {
            if (!canCapTarget(target)) continue;
            moves.push(encodeBigMove(sq, tSq, 0, BIG_FLAG_CAPTURE));
          }
        }

        // Standard castling on 16-wide board (King i1 -> l1 / f1, corner Rook p1 -> k1 / a1 -> g1)
        if (!capturesOnly && pieceSide === activeTurn) {
          const homeRow = pieceSide === 1 ? this.rows - 1 : 0;
          const kingStart = (homeRow << 4) | 8;
          if (sq === kingStart) {
            const ksMask = pieceSide === 1 ? 1 : 4;
            const qsMask = pieceSide === 1 ? 2 : 8;
            const friendlyRook = pieceSide * BIG_ROOK;
            const skipKingAttack = this.isNoCheckMode() || this.modQueenIsRoyal;
            const checkOk = skipKingAttack || !this.isSquareAttacked(sq, -pieceSide);

            if ((this.castling & ksMask) !== 0 && this.board[(homeRow << 4) | 15] === friendlyRook && checkOk) {
              let clear = true;
              for (let f = 9; f <= 14; f++) {
                if (this.board[(homeRow << 4) | f] !== BIG_EMPTY) {
                  clear = false;
                  break;
                }
              }
              if (
                clear &&
                (skipKingAttack ||
                  (!this.isSquareAttacked((homeRow << 4) | 9, -pieceSide) &&
                    !this.isSquareAttacked((homeRow << 4) | 10, -pieceSide) &&
                    !this.isSquareAttacked((homeRow << 4) | 11, -pieceSide)))
              ) {
                moves.push(encodeBigMove(sq, (homeRow << 4) | 11, 0, BIG_FLAG_CASTLE));
              }
            }

            if ((this.castling & qsMask) !== 0 && this.board[(homeRow << 4) | 0] === friendlyRook && checkOk) {
              let clear = true;
              for (let f = 1; f <= 7; f++) {
                if (this.board[(homeRow << 4) | f] !== BIG_EMPTY) {
                  clear = false;
                  break;
                }
              }
              if (
                clear &&
                (skipKingAttack ||
                  (!this.isSquareAttacked((homeRow << 4) | 7, -pieceSide) &&
                    !this.isSquareAttacked((homeRow << 4) | 6, -pieceSide) &&
                    !this.isSquareAttacked((homeRow << 4) | 5, -pieceSide)))
              ) {
                moves.push(encodeBigMove(sq, (homeRow << 4) | 5, 0, BIG_FLAG_CASTLE));
              }
            }
          }

          // Adjacent Swap Castle modifier
          if (this.modAdjacentCastle) {
            const friendlyRook = pieceSide * BIG_ROOK;
            if (f0 > 0 && this.board[(r0 << 4) | (f0 - 1)] === friendlyRook) {
              moves.push(encodeBigMove(sq, (r0 << 4) | (f0 - 1), 0, BIG_FLAG_ADJ_CASTLE));
            }
            if (f0 < 15 && this.board[(r0 << 4) | (f0 + 1)] === friendlyRook) {
              moves.push(encodeBigMove(sq, (r0 << 4) | (f0 + 1), 0, BIG_FLAG_ADJ_CASTLE));
            }
          }
        }
      }
    }

    return moves;
  }

}
