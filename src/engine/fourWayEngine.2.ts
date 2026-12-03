import type { GameModifierId } from '../types/chess.ts';
import { FOURWAY_INITIAL_FEN } from '../data/variants.ts';
import {
  BISHOP_DIRS,
  CASTLE_DEFS,
  CHAR_TO_SEAT,
  CHAR_TO_TYPE,
  FW_BISHOP,
  FW_EMPTY,
  FW_KING,
  FW_KNIGHT,
  FW_PAWN,
  FW_PIECE_CP,
  FW_QUEEN,
  FW_ROOK,
  KNIGHT_OFFS,
  PAWN_SPEC,
  QUEEN_DIRS,
  ROOK_DIRS,
  SEAT_CHAR,
  TYPE_TO_CHAR,
  fwAlgToSq,
  fwMakePiece,
  fwSeatOf,
  fwSqToAlg,
  fwTypeOf,
  isFourWayPlayable,
  type FourWayEpEntry,
  type FourWayMove,
  type FourWaySnapshot,
} from './fourWayEngine.1.ts';

export class FourWayBase {
  public board = new Int8Array(196);
  public turn = 0; // 0=w, 1=l, 2=b, 3=d
  public castling = 0xff;
  public ep: FourWayEpEntry[] = [];
  public eliminated: [boolean, boolean, boolean, boolean] = [false, false, false, false];
  public scores: [number, number, number, number] = [0, 0, 0, 0];
  public halfmove = 0;
  public fullmove = 1;
  public kingSq: [number, number, number, number] = [-1, -1, -1, -1];
  public modifiers: GameModifierId[] = [];
  public historyFens: string[] = [];

  public isCaptureKing(): boolean {
    return this.modifiers.includes('capture-king');
  }
  protected isPawnBackward(): boolean {
    return this.modifiers.includes('pawn-backward');
  }
  protected isNoPromotion(): boolean {
    return this.modifiers.includes('no-promotion');
  }
  protected isRandomPromotion(): boolean {
    return this.modifiers.includes('random-promotion');
  }
  protected maxSlideRange(): number {
    return this.modifiers.includes('max-range-3') ? 3 : 13;
  }

  public snapshot(): FourWaySnapshot {
    return {
      board: new Int8Array(this.board),
      turn: this.turn,
      castling: this.castling,
      ep: this.ep.map((e) => ({ ...e })),
      eliminated: [...this.eliminated] as [boolean, boolean, boolean, boolean],
      scores: [...this.scores] as [number, number, number, number],
      halfmove: this.halfmove,
      fullmove: this.fullmove,
      kingSq: [...this.kingSq] as [number, number, number, number],
    };
  }

  public restore(s: FourWaySnapshot): void {
    this.board.set(s.board);
    this.turn = s.turn;
    this.castling = s.castling;
    this.ep = s.ep.map((e) => ({ ...e }));
    this.eliminated = [...s.eliminated] as [boolean, boolean, boolean, boolean];
    this.scores = [...s.scores] as [number, number, number, number];
    this.halfmove = s.halfmove;
    this.fullmove = s.fullmove;
    this.kingSq = [...s.kingSq] as [number, number, number, number];
  }

  public loadFen(
    fen: string = FOURWAY_INITIAL_FEN,
    modifiers: GameModifierId[] = [],
    historyFens?: string[],
  ): void {
    this.modifiers = modifiers;
    this.historyFens = historyFens ?? [];
    this.board.fill(FW_EMPTY);
    this.kingSq = [-1, -1, -1, -1];
    this.ep = [];
    this.eliminated = [false, false, false, false];
    this.scores = [0, 0, 0, 0];

    const parts = fen.trim().split(/\s+/);
    const ranks = (parts[0] || '').split('/');
    for (let r = 0; r < 14 && r < ranks.length; r++) {
      const tokens = ranks[r].split(',');
      let c = 0;
      for (const tok of tokens) {
        if (!tok) continue;
        if (/^\d+$/.test(tok)) {
          c += parseInt(tok, 10);
        } else if (tok.length === 2) {
          const seat = CHAR_TO_SEAT[tok[0]];
          const type = CHAR_TO_TYPE[tok[1]];
          if (seat !== undefined && type !== undefined && c < 14) {
            const sq = r * 14 + c;
            this.board[sq] = fwMakePiece(seat, type);
            if (type === FW_KING) this.kingSq[seat] = sq;
          }
          c++;
        }
      }
    }

    this.turn = CHAR_TO_SEAT[parts[1] ?? 'w'] ?? 0;

    this.castling = 0;
    const castleStr = parts[2] ?? '-';
    if (castleStr !== '-') {
      for (let s = 0; s < 4; s++) {
        for (const def of CASTLE_DEFS[s]) {
          if (castleStr.includes(def.token)) this.castling |= def.bit;
        }
      }
    }

    const epStr = parts[3] ?? '-';
    if (epStr !== '-') {
      for (const item of epStr.split(',')) {
        const [sqAlg, vicAlg, ownCh] = item.split(':');
        const sq = fwAlgToSq(sqAlg);
        const victimSq = fwAlgToSq(vicAlg);
        const owner = CHAR_TO_SEAT[ownCh];
        if (sq >= 0 && victimSq >= 0 && owner !== undefined) {
          this.ep.push({ sq, victimSq, owner });
        }
      }
    }

    const elimStr = parts[4] ?? '-';
    if (elimStr !== '-') {
      for (const ch of elimStr) {
        const s = CHAR_TO_SEAT[ch];
        if (s !== undefined) this.eliminated[s] = true;
      }
    }

    const scoreStr = parts[5] ?? '0,0,0,0';
    const scParts = scoreStr.split(',').map((n) => parseInt(n, 10) || 0);
    for (let s = 0; s < 4; s++) {
      this.scores[s] = scParts[s] ?? 0;
    }

    this.halfmove = parseInt(parts[6] ?? '0', 10) || 0;
    this.fullmove = parseInt(parts[7] ?? '1', 10) || 1;
  }

  public toFen(): string {
    const rankStrs: string[] = [];
    for (let r = 0; r < 14; r++) {
      const tokens: string[] = [];
      let emptyRun = 0;
      for (let c = 0; c < 14; c++) {
        const cell = this.board[r * 14 + c];
        if (cell === FW_EMPTY) {
          emptyRun++;
        } else {
          if (emptyRun > 0) {
            tokens.push(String(emptyRun));
            emptyRun = 0;
          }
          tokens.push(`${SEAT_CHAR[fwSeatOf(cell)]}${TYPE_TO_CHAR[fwTypeOf(cell)]}`);
        }
      }
      if (emptyRun > 0) tokens.push(String(emptyRun));
      rankStrs.push(tokens.join(','));
    }

    let castleStr = '';
    for (let s = 0; s < 4; s++) {
      for (const def of CASTLE_DEFS[s]) {
        if (this.castling & def.bit) castleStr += def.token;
      }
    }
    if (!castleStr) castleStr = '-';

    const epStr =
      this.ep.length > 0
        ? this.ep.map((e) => `${fwSqToAlg(e.sq)}:${fwSqToAlg(e.victimSq)}:${SEAT_CHAR[e.owner]}`).join(',')
        : '-';

    let elimStr = '';
    for (let s = 0; s < 4; s++) {
      if (this.eliminated[s]) elimStr += SEAT_CHAR[s];
    }
    if (!elimStr) elimStr = '-';

    const scoreStr = this.scores.join(',');
    return `${rankStrs.join('/')} ${SEAT_CHAR[this.turn]} ${castleStr} ${epStr} ${elimStr} ${scoreStr} ${this.halfmove} ${this.fullmove}`;
  }

  public getAliveSeats(): number[] {
    const out: number[] = [];
    for (let s = 0; s < 4; s++) {
      if (!this.eliminated[s]) out.push(s);
    }
    return out;
  }

  public nextAliveSeat(fromSeat: number): number {
    for (let i = 1; i <= 4; i++) {
      const cand = (fromSeat + i) % 4;
      if (!this.eliminated[cand]) return cand;
    }
    return fromSeat;
  }

  public isSquareAttackedBy(sq: number, attackerSeat: number): boolean {
    if (this.eliminated[attackerSeat]) return false;
    const r = Math.floor(sq / 14);
    const c = sq % 14;
    const maxR = this.maxSlideRange();

    const nPiece = fwMakePiece(attackerSeat, FW_KNIGHT);
    for (let i = 0; i < 8; i++) {
      const nr = r + KNIGHT_OFFS[i][0];
      const nc = c + KNIGHT_OFFS[i][1];
      if (isFourWayPlayable(nr, nc) && this.board[nr * 14 + nc] === nPiece) return true;
    }

    const pPiece = fwMakePiece(attackerSeat, FW_PAWN);
    const spec = PAWN_SPEC[attackerSeat];
    for (let i = 0; i < spec.caps.length; i++) {
      const pr = r - spec.caps[i][0];
      const pc = c - spec.caps[i][1];
      if (isFourWayPlayable(pr, pc) && this.board[pr * 14 + pc] === pPiece) return true;
    }

    const kPiece = fwMakePiece(attackerSeat, FW_KING);
    for (let i = 0; i < 8; i++) {
      const kr = r + QUEEN_DIRS[i][0];
      const kc = c + QUEEN_DIRS[i][1];
      if (isFourWayPlayable(kr, kc) && this.board[kr * 14 + kc] === kPiece) return true;
    }

    const bPiece = fwMakePiece(attackerSeat, FW_BISHOP);
    const qPiece = fwMakePiece(attackerSeat, FW_QUEEN);
    for (let i = 0; i < 4; i++) {
      const dr = BISHOP_DIRS[i][0];
      const dc = BISHOP_DIRS[i][1];
      for (let step = 1; step <= maxR; step++) {
        const nr = r + dr * step;
        const nc = c + dc * step;
        if (!isFourWayPlayable(nr, nc)) break;
        const cell = this.board[nr * 14 + nc];
        if (cell !== FW_EMPTY) {
          if (cell === bPiece || cell === qPiece) return true;
          break;
        }
      }
    }

    const rPiece = fwMakePiece(attackerSeat, FW_ROOK);
    for (let i = 0; i < 4; i++) {
      const dr = ROOK_DIRS[i][0];
      const dc = ROOK_DIRS[i][1];
      for (let step = 1; step <= maxR; step++) {
        const nr = r + dr * step;
        const nc = c + dc * step;
        if (!isFourWayPlayable(nr, nc)) break;
        const cell = this.board[nr * 14 + nc];
        if (cell !== FW_EMPTY) {
          if (cell === rPiece || cell === qPiece) return true;
          break;
        }
      }
    }

    return false;
  }

  public getOpponentAttacker(sq: number, defenderSeat: number): number {
    for (let i = 1; i <= 3; i++) {
      const opp = (defenderSeat + i) % 4;
      if (!this.eliminated[opp] && this.isSquareAttackedBy(sq, opp)) {
        return opp;
      }
    }
    return -1;
  }

  public isSquareAttackedByAnyOpponent(sq: number, defenderSeat: number): boolean {
    return this.getOpponentAttacker(sq, defenderSeat) !== -1;
  }

  public isInCheck(seat: number): boolean {
    if (this.eliminated[seat]) return false;
    const kSq = this.kingSq[seat];
    if (kSq < 0) return false;
    return this.isSquareAttackedByAnyOpponent(kSq, seat);
  }

  public lowestAttackerCp(sq: number, attackerSeat: number): number {
    if (this.eliminated[attackerSeat]) return 0;
    const r = Math.floor(sq / 14);
    const c = sq % 14;
    const maxR = this.maxSlideRange();

    const pPiece = fwMakePiece(attackerSeat, FW_PAWN);
    const spec = PAWN_SPEC[attackerSeat];
    for (const [dr, dc] of spec.caps) {
      const pr = r - dr;
      const pc = c - dc;
      if (isFourWayPlayable(pr, pc) && this.board[pr * 14 + pc] === pPiece) return FW_PIECE_CP[FW_PAWN];
    }

    const nPiece = fwMakePiece(attackerSeat, FW_KNIGHT);
    for (const [dr, dc] of KNIGHT_OFFS) {
      const nr = r + dr;
      const nc = c + dc;
      if (isFourWayPlayable(nr, nc) && this.board[nr * 14 + nc] === nPiece) return FW_PIECE_CP[FW_KNIGHT];
    }

    const bPiece = fwMakePiece(attackerSeat, FW_BISHOP);
    const qPiece = fwMakePiece(attackerSeat, FW_QUEEN);
    let qFound = false;
    for (const [dr, dc] of BISHOP_DIRS) {
      for (let step = 1; step <= maxR; step++) {
        const nr = r + dr * step;
        const nc = c + dc * step;
        if (!isFourWayPlayable(nr, nc)) break;
        const cell = this.board[nr * 14 + nc];
        if (cell !== FW_EMPTY) {
          if (cell === bPiece) return FW_PIECE_CP[FW_BISHOP];
          if (cell === qPiece) qFound = true;
          break;
        }
      }
    }

    const rPiece = fwMakePiece(attackerSeat, FW_ROOK);
    for (const [dr, dc] of ROOK_DIRS) {
      for (let step = 1; step <= maxR; step++) {
        const nr = r + dr * step;
        const nc = c + dc * step;
        if (!isFourWayPlayable(nr, nc)) break;
        const cell = this.board[nr * 14 + nc];
        if (cell !== FW_EMPTY) {
          if (cell === rPiece) return FW_PIECE_CP[FW_ROOK];
          if (cell === qPiece) qFound = true;
          break;
        }
      }
    }

    if (qFound) return FW_PIECE_CP[FW_QUEEN];

    const kPiece = fwMakePiece(attackerSeat, FW_KING);
    for (const [dr, dc] of QUEEN_DIRS) {
      const kr = r + dr;
      const kc = c + dc;
      if (isFourWayPlayable(kr, kc) && this.board[kr * 14 + kc] === kPiece) return FW_PIECE_CP[FW_KING];
    }

    return 0;
  }

  public generatePseudoMoves(seat: number = this.turn): FourWayMove[] {
    const moves: FourWayMove[] = [];
    if (this.eliminated[seat]) return moves;

    const maxR = this.maxSlideRange();
    const spec = PAWN_SPEC[seat];
    const noPromo = this.isNoPromotion();
    const randPromo = this.isRandomPromotion();
    const pawnBack = this.isPawnBackward();

    const pushPawnMove = (
      from: number,
      to: number,
      isCapture: boolean,
      isDoublePush = false,
      isEp = false,
      epVictimSq = -1,
    ) => {
      const tr = Math.floor(to / 14);
      const tc = to % 14;
      if (!noPromo && spec.isPromo(tr, tc)) {
        const promos = randPromo ? [FW_QUEEN] : [FW_QUEEN, FW_ROOK, FW_BISHOP, FW_KNIGHT];
        for (const promo of promos) {
          moves.push({
            from, to, promo, isCapture, isEp, epVictimSq,
            isCastle: false, castleRookFrom: -1, castleRookTo: -1, isDoublePush: false,
          });
        }
      } else {
        moves.push({
          from, to, promo: 0, isCapture, isEp, epVictimSq,
          isCastle: false, castleRookFrom: -1, castleRookTo: -1, isDoublePush,
        });
      }
    };

    for (let sq = 0; sq < 196; sq++) {
      const cell = this.board[sq];
      if (cell === FW_EMPTY || fwSeatOf(cell) !== seat) continue;

      const r = Math.floor(sq / 14);
      const c = sq % 14;
      const type = fwTypeOf(cell);

      if (type === FW_PAWN) {
        const fr = r + spec.dr;
        const fc = c + spec.dc;
        if (isFourWayPlayable(fr, fc)) {
          const fSq = fr * 14 + fc;
          if (this.board[fSq] === FW_EMPTY) {
            pushPawnMove(sq, fSq, false, false);
            if (spec.isStart(r, c)) {
              const f2r = r + spec.dr * 2;
              const f2c = c + spec.dc * 2;
              if (isFourWayPlayable(f2r, f2c)) {
                const f2Sq = f2r * 14 + f2c;
                if (this.board[f2Sq] === FW_EMPTY) {
                  pushPawnMove(sq, f2Sq, false, true);
                }
              }
            }
          }
        }

        if (pawnBack) {
          const br = r - spec.dr;
          const bc = c - spec.dc;
          if (isFourWayPlayable(br, bc)) {
            const bSq = br * 14 + bc;
            if (this.board[bSq] === FW_EMPTY) {
              moves.push({
                from: sq, to: bSq, promo: 0, isCapture: false, isEp: false, epVictimSq: -1,
                isCastle: false, castleRookFrom: -1, castleRookTo: -1, isDoublePush: false,
              });
            }
          }
        }

        for (const [cdr, cdc] of spec.caps) {
          const cr = r + cdr;
          const cc = c + cdc;
          if (!isFourWayPlayable(cr, cc)) continue;
          const cSq = cr * 14 + cc;
          const target = this.board[cSq];
          if (target !== FW_EMPTY && fwSeatOf(target) !== seat) {
            pushPawnMove(sq, cSq, true, false);
          } else if (target === FW_EMPTY && this.ep.length > 0) {
            for (const e of this.ep) {
              if (e.sq === cSq && e.owner !== seat && !this.eliminated[e.owner]) {
                const vic = this.board[e.victimSq];
                if (vic !== FW_EMPTY && fwSeatOf(vic) === e.owner && fwTypeOf(vic) === FW_PAWN) {
                  pushPawnMove(sq, cSq, true, false, true, e.victimSq);
                }
              }
            }
          }
        }
      } else if (type === FW_KNIGHT) {
        for (const [dr, dc] of KNIGHT_OFFS) {
          const nr = r + dr;
          const nc = c + dc;
          if (!isFourWayPlayable(nr, nc)) continue;
          const nSq = nr * 14 + nc;
          const target = this.board[nSq];
          if (target === FW_EMPTY || fwSeatOf(target) !== seat) {
            moves.push({
              from: sq, to: nSq, promo: 0, isCapture: target !== FW_EMPTY,
              isEp: false, epVictimSq: -1, isCastle: false, castleRookFrom: -1, castleRookTo: -1, isDoublePush: false,
            });
          }
        }
      } else if (type === FW_BISHOP || type === FW_ROOK || type === FW_QUEEN) {
        const dirs = type === FW_BISHOP ? BISHOP_DIRS : type === FW_ROOK ? ROOK_DIRS : QUEEN_DIRS;
        for (const [dr, dc] of dirs) {
          for (let step = 1; step <= maxR; step++) {
            const nr = r + dr * step;
            const nc = c + dc * step;
            if (!isFourWayPlayable(nr, nc)) break;
            const nSq = nr * 14 + nc;
            const target = this.board[nSq];
            if (target === FW_EMPTY) {
              moves.push({
                from: sq, to: nSq, promo: 0, isCapture: false,
                isEp: false, epVictimSq: -1, isCastle: false, castleRookFrom: -1, castleRookTo: -1, isDoublePush: false,
              });
            } else {
              if (fwSeatOf(target) !== seat) {
                moves.push({
                  from: sq, to: nSq, promo: 0, isCapture: true,
                  isEp: false, epVictimSq: -1, isCastle: false, castleRookFrom: -1, castleRookTo: -1, isDoublePush: false,
                });
              }
              break;
            }
          }
        }
      } else if (type === FW_KING) {
        for (const [dr, dc] of QUEEN_DIRS) {
          const nr = r + dr;
          const nc = c + dc;
          if (!isFourWayPlayable(nr, nc)) continue;
          const nSq = nr * 14 + nc;
          const target = this.board[nSq];
          if (target === FW_EMPTY || fwSeatOf(target) !== seat) {
            moves.push({
              from: sq, to: nSq, promo: 0, isCapture: target !== FW_EMPTY,
              isEp: false, epVictimSq: -1, isCastle: false, castleRookFrom: -1, castleRookTo: -1, isDoublePush: false,
            });
          }
        }

        const rookPiece = fwMakePiece(seat, FW_ROOK);
        for (const def of CASTLE_DEFS[seat]) {
          if ((this.castling & def.bit) === 0) continue;
          if (sq !== def.kingFrom) continue;
          if (this.board[def.rookFrom] !== rookPiece) continue;
          let pathClear = true;
          for (const esq of def.emptySqs) {
            if (this.board[esq] !== FW_EMPTY) {
              pathClear = false;
              break;
            }
          }
          if (!pathClear) continue;

          if (!this.isCaptureKing()) {
            let safe = true;
            for (const ssq of def.safeSqs) {
              if (this.isSquareAttackedByAnyOpponent(ssq, seat)) {
                safe = false;
                break;
              }
            }
            if (!safe) continue;
          }

          moves.push({
            from: def.kingFrom,
            to: def.kingTo,
            promo: 0,
            isCapture: false,
            isEp: false,
            epVictimSq: -1,
            isCastle: true,
            castleRookFrom: def.rookFrom,
            castleRookTo: def.rookTo,
            isDoublePush: false,
          });
        }
      }
    }

    return moves;
  }

  public isMoveLegal(m: FourWayMove, seat: number = this.turn): boolean {
    if (this.isCaptureKing()) return true;

    const moving = this.board[m.from];
    const captured = this.board[m.to];
    const prevKingSq = this.kingSq[seat];
    let epCapPiece = FW_EMPTY;

    this.board[m.from] = FW_EMPTY;
    this.board[m.to] = m.promo ? fwMakePiece(seat, m.promo) : moving;
    if (m.isEp && m.epVictimSq >= 0) {
      epCapPiece = this.board[m.epVictimSq];
      this.board[m.epVictimSq] = FW_EMPTY;
    }
    if (m.isCastle) {
      this.board[m.castleRookTo] = this.board[m.castleRookFrom];
      this.board[m.castleRookFrom] = FW_EMPTY;
    }
    if (fwTypeOf(moving) === FW_KING) {
      this.kingSq[seat] = m.to;
    }

    const illegal = this.isInCheck(seat);

    this.board[m.from] = moving;
    this.board[m.to] = captured;
    if (m.isEp && m.epVictimSq >= 0) {
      this.board[m.epVictimSq] = epCapPiece;
    }
    if (m.isCastle) {
      this.board[m.castleRookFrom] = this.board[m.castleRookTo];
      this.board[m.castleRookTo] = FW_EMPTY;
    }
    this.kingSq[seat] = prevKingSq;

    return !illegal;
  }

  public generateLegalMoves(seat: number = this.turn): FourWayMove[] {
    if (this.eliminated[seat]) return [];
    const pseudo = this.generatePseudoMoves(seat);
    if (this.isCaptureKing()) return pseudo;
    const legal: FourWayMove[] = [];
    for (let i = 0; i < pseudo.length; i++) {
      if (this.isMoveLegal(pseudo[i], seat)) legal.push(pseudo[i]);
    }
    return legal;
  }

  public hasAnyLegalMove(seat: number = this.turn): boolean {
    if (this.eliminated[seat]) return false;
    const pseudo = this.generatePseudoMoves(seat);
    if (this.isCaptureKing()) return pseudo.length > 0;
    for (let i = 0; i < pseudo.length; i++) {
      if (this.isMoveLegal(pseudo[i], seat)) return true;
    }
    return false;
  }

  public clearPlayerArmy(seat: number): void {
    for (let sq = 0; sq < 196; sq++) {
      if (this.board[sq] !== FW_EMPTY && fwSeatOf(this.board[sq]) === seat) {
        this.board[sq] = FW_EMPTY;
      }
    }
    this.kingSq[seat] = -1;
    for (const def of CASTLE_DEFS[seat]) {
      this.castling &= ~def.bit;
    }
    this.ep = this.ep.filter((e) => e.owner !== seat);
  }
}
