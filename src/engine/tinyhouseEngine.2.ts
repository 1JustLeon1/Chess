import type { GameModifierId } from '../types/chess.ts';
import { modifierKeySignature } from '../data/modifiers.ts';
import {
  TH_EMPTY, TH_WP, TH_WF, TH_WW, TH_WU, TH_WK,
  TH_BP, TH_BF, TH_BW, TH_BU, TH_BK,
  TH_BOARD_VALUE, TH_CHAR_TO_PIECE, TH_PIECE_TO_UPPER,
  TH_Z_BOARD_H1, TH_Z_BOARD_H2, TH_Z_HAND_H1, TH_Z_HAND_H2,
  TH_Z_SIDE_H1, TH_Z_SIDE_H2, TH_Z_SUBMOVE_H1, TH_Z_SUBMOVE_H2,
  thBoardZIdx, thHandZIdx, TH_TT_SIZE,
  HORSE_STEPS, WAZIR_DIRS, FERS_DIRS, KING_DIRS,
  encodeThMove, thMoveFrom, thMoveTo, thMovePromo, thMoveIsDrop, thMoveIsCapture,
  thSqToAlg, thAlgToSq,
  type ThUndoState,
} from './tinyhouseEngine.1.ts';

export class TinyhouseEngineBase {
  public modifiers = new Set<GameModifierId>();
  protected modifierSig = '';
  public subMovesLeft = 1;

  public board = new Int8Array(16);
  // Pockets indexed by piece type 1..4 (0 unused)
  public whiteHand = new Uint8Array(5);
  public blackHand = new Uint8Array(5);
  public turn = 1; // 1 = White, -1 = Black
  public halfmove = 0;
  public fullmove = 1;
  public wkSq = 12; // a1
  public bkSq = 3;  // d4
  public h1 = 0;
  public h2 = 0;

  protected undoStack: ThUndoState[] = [];
  protected repHashes: number[] = [];

  protected ttH1 = new Uint32Array(TH_TT_SIZE);
  protected ttH2 = new Uint32Array(TH_TT_SIZE);
  protected ttScore = new Int32Array(TH_TT_SIZE);
  protected ttMove = new Int32Array(TH_TT_SIZE);
  protected ttDepth = new Int8Array(TH_TT_SIZE);
  protected ttFlag = new Uint8Array(TH_TT_SIZE);

  public nodes = 0;
  protected deadline = 0;
  protected stopped = false;

  constructor() {
    this.loadFen('fuwk/3p/P3/KWUF[] w - - 0 1');
  }

  public hasMod(id: GameModifierId): boolean {
    return this.modifiers.has(id);
  }

  public isNoCheckMode(): boolean {
    return this.modifiers.has('capture-king') || this.modifiers.has('extinction');
  }

  public clearTables() {
    this.ttFlag.fill(0);
  }

  public loadFen(
    fen: string,
    historyFens?: string[],
    modifiers?: GameModifierId[],
    subMovesLeft?: number,
  ) {
    if (modifiers !== undefined) {
      const nextSig = modifierKeySignature(modifiers);
      if (nextSig !== this.modifierSig) {
        this.modifierSig = nextSig;
        this.modifiers = new Set(modifiers);
        this.clearTables();
      }
    }

    this.board.fill(TH_EMPTY);
    this.whiteHand.fill(0);
    this.blackHand.fill(0);
    this.undoStack.length = 0;
    this.repHashes.length = 0;
    this.wkSq = -1;
    this.bkSq = -1;

    const parts = fen.trim().split(/\s+/);
    let placementPart = parts[0] || 'fuwk/3p/P3/KWUF[]';
    let pocketStr = '';
    const bracketStart = placementPart.indexOf('[');
    if (bracketStart !== -1) {
      const bracketEnd = placementPart.indexOf(']', bracketStart);
      pocketStr = bracketEnd !== -1 ? placementPart.slice(bracketStart + 1, bracketEnd) : '';
      placementPart = placementPart.slice(0, bracketStart);
    }

    const rows = placementPart.split('/');
    for (let r = 0; r < 4 && r < rows.length; r++) {
      let f = 0;
      for (const ch of rows[r]) {
        if (ch >= '1' && ch <= '4') {
          f += parseInt(ch, 10);
        } else {
          const p = TH_CHAR_TO_PIECE[ch] ?? TH_EMPTY;
          const sq = (r << 2) | f;
          this.board[sq] = p;
          if (p === TH_WK) this.wkSq = sq;
          else if (p === TH_BK) this.bkSq = sq;
          f++;
        }
      }
    }

    for (const ch of pocketStr) {
      const p = TH_CHAR_TO_PIECE[ch];
      if (!p) continue;
      if (p > 0 && p <= 4) this.whiteHand[p]++;
      else if (p < 0 && -p <= 4) this.blackHand[-p]++;
    }

    this.turn = parts[1] === 'b' ? -1 : 1;
    this.subMovesLeft =
      subMovesLeft !== undefined
        ? subMovesLeft
        : this.modifiers.has('double-move')
          ? 2
          : 1;
    this.halfmove = parts[4] ? parseInt(parts[4], 10) : 0;
    this.fullmove = parts[5] ? parseInt(parts[5], 10) : 1;

    this.computeHash();

    if (historyFens && historyFens.length > 0) {
      for (const hf of historyFens) {
        this.repHashes.push(this.hashFenQuick(hf));
      }
    }
    this.repHashes.push((this.h1 ^ this.h2) >>> 0);
  }

  public toFen(): string {
    const rows: string[] = [];
    for (let r = 0; r < 4; r++) {
      let rowStr = '';
      let empty = 0;
      for (let f = 0; f < 4; f++) {
        const p = this.board[(r << 2) | f];
        if (p === TH_EMPTY) {
          empty++;
        } else {
          if (empty > 0) {
            rowStr += empty;
            empty = 0;
          }
          const ch = TH_PIECE_TO_UPPER[Math.abs(p)];
          rowStr += p > 0 ? ch : ch.toLowerCase();
        }
      }
      if (empty > 0) rowStr += empty;
      rows.push(rowStr);
    }

    let pocket = '';
    for (const t of [4, 3, 2, 1]) {
      for (let i = 0; i < this.whiteHand[t]; i++) pocket += TH_PIECE_TO_UPPER[t];
    }
    for (const t of [4, 3, 2, 1]) {
      for (let i = 0; i < this.blackHand[t]; i++) pocket += TH_PIECE_TO_UPPER[t].toLowerCase();
    }

    return `${rows.join('/')}[${pocket}] ${this.turn === 1 ? 'w' : 'b'} - - ${this.halfmove} ${this.fullmove}`;
  }

  public simplifyFenKey(): string {
    const parts = this.toFen().split(' ');
    return `${parts[0]} ${parts[1]}`;
  }

  protected hashFenQuick(fen: string): number {
    const parts = fen.trim().split(/\s+/);
    const key = `${parts[0]} ${parts[1]}`;
    let h = 2166136261;
    for (let i = 0; i < key.length; i++) {
      h ^= key.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  protected computeHash() {
    let h1 = 0;
    let h2 = 0;
    for (let sq = 0; sq < 16; sq++) {
      const p = this.board[sq];
      if (p !== TH_EMPTY) {
        const idx = thBoardZIdx(p, sq);
        h1 ^= TH_Z_BOARD_H1[idx];
        h2 ^= TH_Z_BOARD_H2[idx];
      }
    }
    for (let t = 1; t <= 4; t++) {
      const wi = thHandZIdx(0, t, this.whiteHand[t]);
      h1 ^= TH_Z_HAND_H1[wi];
      h2 ^= TH_Z_HAND_H2[wi];
      const bi = thHandZIdx(1, t, this.blackHand[t]);
      h1 ^= TH_Z_HAND_H1[bi];
      h2 ^= TH_Z_HAND_H2[bi];
    }
    if (this.turn === -1) {
      h1 ^= TH_Z_SIDE_H1;
      h2 ^= TH_Z_SIDE_H2;
    }
    if (this.subMovesLeft === 2) {
      h1 ^= TH_Z_SUBMOVE_H1;
      h2 ^= TH_Z_SUBMOVE_H2;
    }
    this.h1 = h1 >>> 0;
    this.h2 = h2 >>> 0;
  }

  public countAllPieces(side: number): number {
    let count = 0;
    for (let sq = 0; sq < 16; sq++) {
      const p = this.board[sq];
      if (side === 1 ? p > 0 : p < 0) count++;
    }
    const hand = side === 1 ? this.whiteHand : this.blackHand;
    for (let t = 1; t <= 4; t++) count += hand[t];
    return count;
  }

  public isTerminalLoss(side: number): boolean {
    if (this.modifiers.has('capture-king')) {
      return (side === 1 ? this.wkSq : this.bkSq) === -1;
    }
    if (this.modifiers.has('extinction')) {
      return this.countAllPieces(side) === 0;
    }
    return false;
  }

  public isTerminalWin(side: number): boolean {
    return this.isTerminalLoss(-side);
  }

  public isSquareAttacked(sq: number, bySide: number): boolean {
    if (sq < 0 || sq >= 16) return false;
    const b = this.board;
    const r = sq >> 2;
    const f = sq & 3;

    // Pawn attacks
    const pawn = bySide === 1 ? TH_WP : TH_BP;
    const pr = bySide === 1 ? r + 1 : r - 1;
    if (pr >= 0 && pr < 4) {
      if (f > 0 && b[(pr << 2) | (f - 1)] === pawn) return true;
      if (f < 3 && b[(pr << 2) | (f + 1)] === pawn) return true;
    }

    // Wazir (orthogonal 1) & King
    const wazir = bySide === 1 ? TH_WW : TH_BW;
    const king = bySide === 1 ? TH_WK : TH_BK;
    for (const [dr, df] of WAZIR_DIRS) {
      const nr = r + dr;
      const nf = f + df;
      if (nr >= 0 && nr < 4 && nf >= 0 && nf < 4) {
        const p = b[(nr << 2) | nf];
        if (p === wazir || p === king) return true;
      }
    }

    // Fers (diagonal 1) & King
    const fers = bySide === 1 ? TH_WF : TH_BF;
    for (const [dr, df] of FERS_DIRS) {
      const nr = r + dr;
      const nf = f + df;
      if (nr >= 0 && nr < 4 && nf >= 0 && nf < 4) {
        const p = b[(nr << 2) | nf];
        if (p === fers || p === king) return true;
      }
    }

    // Xiangqi Horse attacks: check every enemy horse on board and whether its leg is clear!
    const horse = bySide === 1 ? TH_WU : TH_BU;
    for (let hSq = 0; hSq < 16; hSq++) {
      if (b[hSq] !== horse) continue;
      const hr = hSq >> 2;
      const hf = hSq & 3;
      const dr = r - hr;
      const df = f - hf;
      if ((Math.abs(dr) === 2 && Math.abs(df) === 1) || (Math.abs(dr) === 1 && Math.abs(df) === 2)) {
        const legR = hr + (Math.abs(dr) === 2 ? Math.sign(dr) : 0);
        const legF = hf + (Math.abs(df) === 2 ? Math.sign(df) : 0);
        if (b[(legR << 2) | legF] === TH_EMPTY) {
          return true;
        }
      }
    }

    return false;
  }

  public isKingAttacked(side: number): boolean {
    const kSq = side === 1 ? this.wkSq : this.bkSq;
    if (kSq === -1) return false;
    return this.isSquareAttacked(kSq, -side);
  }

  public isInCheck(side: number): boolean {
    if (this.isNoCheckMode()) return false;
    return this.isKingAttacked(side);
  }

  public lowestAttackerValue(sq: number, bySide: number): number {
    const b = this.board;
    const r = sq >> 2;
    const f = sq & 3;

    // Pawn
    const pawn = bySide === 1 ? TH_WP : TH_BP;
    const pr = bySide === 1 ? r + 1 : r - 1;
    if (pr >= 0 && pr < 4) {
      if (f > 0 && b[(pr << 2) | (f - 1)] === pawn) return TH_BOARD_VALUE[1];
      if (f < 3 && b[(pr << 2) | (f + 1)] === pawn) return TH_BOARD_VALUE[1];
    }

    // Fers
    const fers = bySide === 1 ? TH_WF : TH_BF;
    for (const [dr, df] of FERS_DIRS) {
      const nr = r + dr;
      const nf = f + df;
      if (nr >= 0 && nr < 4 && nf >= 0 && nf < 4 && b[(nr << 2) | nf] === fers) {
        return TH_BOARD_VALUE[2];
      }
    }

    // Wazir
    const wazir = bySide === 1 ? TH_WW : TH_BW;
    for (const [dr, df] of WAZIR_DIRS) {
      const nr = r + dr;
      const nf = f + df;
      if (nr >= 0 && nr < 4 && nf >= 0 && nf < 4 && b[(nr << 2) | nf] === wazir) {
        return TH_BOARD_VALUE[3];
      }
    }

    // Horse
    const horse = bySide === 1 ? TH_WU : TH_BU;
    for (let hSq = 0; hSq < 16; hSq++) {
      if (b[hSq] !== horse) continue;
      const hr = hSq >> 2;
      const hf = hSq & 3;
      const dr = r - hr;
      const df = f - hf;
      if ((Math.abs(dr) === 2 && Math.abs(df) === 1) || (Math.abs(dr) === 1 && Math.abs(df) === 2)) {
        const legR = hr + (Math.abs(dr) === 2 ? Math.sign(dr) : 0);
        const legF = hf + (Math.abs(df) === 2 ? Math.sign(df) : 0);
        if (b[(legR << 2) | legF] === TH_EMPTY) return TH_BOARD_VALUE[4];
      }
    }

    // King
    const king = bySide === 1 ? TH_WK : TH_BK;
    for (const [dr, df] of KING_DIRS) {
      const nr = r + dr;
      const nf = f + df;
      if (nr >= 0 && nr < 4 && nf >= 0 && nf < 4 && b[(nr << 2) | nf] === king) {
        return 10000;
      }
    }

    return 0;
  }

  public generatePseudoMoves(capturesOnly = false): number[] {
    if (this.isTerminalLoss(1) || this.isTerminalLoss(-1)) return [];

    const moves: number[] = [];
    const b = this.board;
    const noCheck = this.isNoCheckMode();
    const noPromo = this.modifiers.has('no-promotion');
    const randPromo = this.modifiers.has('random-promotion');
    const pawnBack = this.modifiers.has('pawn-backward');
    const controlOpp = this.modifiers.has('control-opponent');

    const sidesToGen = controlOpp ? [this.turn, -this.turn] : [this.turn];

    for (let sIdx = 0; sIdx < sidesToGen.length; sIdx++) {
      const side = sidesToGen[sIdx];

      const canCaptureTarget = (target: number): boolean => {
        if (target === TH_EMPTY) return false;
        if (side === 1 ? target > 0 : target < 0) return false;
        if (!noCheck && Math.abs(target) === 5) return false;
        return true;
      };

      const emitPawnMove = (fromSq: number, toSq: number, isCap: boolean, isPromoRow: boolean) => {
        if (isPromoRow) {
          if (noPromo) {
            moves.push(encodeThMove(fromSq, toSq, 0, false, isCap));
          } else if (randPromo) {
            moves.push(encodeThMove(fromSq, toSq, 3, false, isCap)); // Wazir expected avg during search
          } else {
            moves.push(encodeThMove(fromSq, toSq, 4, false, isCap));
            moves.push(encodeThMove(fromSq, toSq, 3, false, isCap));
            moves.push(encodeThMove(fromSq, toSq, 2, false, isCap));
          }
        } else {
          moves.push(encodeThMove(fromSq, toSq, 0, false, isCap));
        }
      };

      // 1. Board piece moves
      for (let sq = 0; sq < 16; sq++) {
        const p = b[sq];
        if (p === TH_EMPTY || (side === 1 ? p < 0 : p > 0)) continue;
        const absP = Math.abs(p);
        const r = sq >> 2;
        const f = sq & 3;

        if (absP === 1) {
          const nr = side === 1 ? r - 1 : r + 1;
          const promoRow = side === 1 ? 0 : 3;
          if (nr >= 0 && nr < 4) {
            const fwd = (nr << 2) | f;
            if (b[fwd] === TH_EMPTY) {
              if (nr === promoRow) {
                if (!capturesOnly || !noPromo) {
                  emitPawnMove(sq, fwd, false, true);
                }
              } else if (!capturesOnly) {
                moves.push(encodeThMove(sq, fwd, 0, false, false));
              }
            }
            for (const df of [-1, 1]) {
              const nf = f + df;
              if (nf < 0 || nf >= 4) continue;
              const capSq = (nr << 2) | nf;
              if (canCaptureTarget(b[capSq])) {
                emitPawnMove(sq, capSq, true, nr === promoRow);
              }
            }
          }
          // Modifier: Pawns can move 1 square straight backwards onto an empty square
          if (!capturesOnly && pawnBack) {
            const br = side === 1 ? r + 1 : r - 1;
            if (br >= 0 && br < 4) {
              const backSq = (br << 2) | f;
              if (b[backSq] === TH_EMPTY) {
                moves.push(encodeThMove(sq, backSq, 0, false, false));
              }
            }
          }
        } else if (absP === 2) {
          for (const [dr, df] of FERS_DIRS) {
            const nr = r + dr;
            const nf = f + df;
            if (nr < 0 || nr >= 4 || nf < 0 || nf >= 4) continue;
            const to = (nr << 2) | nf;
            const target = b[to];
            if (target === TH_EMPTY) {
              if (!capturesOnly) moves.push(encodeThMove(sq, to, 0, false, false));
            } else if (canCaptureTarget(target)) {
              moves.push(encodeThMove(sq, to, 0, false, true));
            }
          }
        } else if (absP === 3) {
          for (const [dr, df] of WAZIR_DIRS) {
            const nr = r + dr;
            const nf = f + df;
            if (nr < 0 || nr >= 4 || nf < 0 || nf >= 4) continue;
            const to = (nr << 2) | nf;
            const target = b[to];
            if (target === TH_EMPTY) {
              if (!capturesOnly) moves.push(encodeThMove(sq, to, 0, false, false));
            } else if (canCaptureTarget(target)) {
              moves.push(encodeThMove(sq, to, 0, false, true));
            }
          }
        } else if (absP === 4) {
          for (const [ldr, ldf, d1r, d1f, d2r, d2f] of HORSE_STEPS) {
            const lr = r + ldr;
            const lf = f + ldf;
            if (lr < 0 || lr >= 4 || lf < 0 || lf >= 4) continue;
            if (b[(lr << 2) | lf] !== TH_EMPTY) continue;

            for (const [dr, df] of [[d1r, d1f], [d2r, d2f]]) {
              const nr = r + dr;
              const nf = f + df;
              if (nr < 0 || nr >= 4 || nf < 0 || nf >= 4) continue;
              const to = (nr << 2) | nf;
              const target = b[to];
              if (target === TH_EMPTY) {
                if (!capturesOnly) moves.push(encodeThMove(sq, to, 0, false, false));
              } else if (canCaptureTarget(target)) {
                moves.push(encodeThMove(sq, to, 0, false, true));
              }
            }
          }
        } else if (absP === 5) {
          for (const [dr, df] of KING_DIRS) {
            const nr = r + dr;
            const nf = f + df;
            if (nr < 0 || nr >= 4 || nf < 0 || nf >= 4) continue;
            const to = (nr << 2) | nf;
            const target = b[to];
            if (target === TH_EMPTY) {
              if (!capturesOnly) moves.push(encodeThMove(sq, to, 0, false, false));
            } else if (canCaptureTarget(target)) {
              moves.push(encodeThMove(sq, to, 0, false, true));
            }
          }
        }
      }
    }

    // 2. Reserve / Crazyhouse drops (for the active side's reserve)
    if (!capturesOnly) {
      const hand = this.turn === 1 ? this.whiteHand : this.blackHand;
      for (let t = 4; t >= 1; t--) {
        if (hand[t] === 0) continue;
        for (let sq = 0; sq < 16; sq++) {
          if (b[sq] !== TH_EMPTY) continue;
          const r = sq >> 2;
          if (t === 1 && (r === 0 || r === 3)) continue;
          moves.push(encodeThMove(15 + t, sq, 0, true, false));
        }
      }
    }

    return moves;
  }

  public makeMove(move: number): boolean {
    const from = thMoveFrom(move);
    const to = thMoveTo(move);
    const promo = thMovePromo(move);
    const isDrop = thMoveIsDrop(move);
    const side = this.turn;
    const b = this.board;
    const origPiece = isDrop ? (side === 1 ? from - 15 : -(from - 15)) : b[from];
    if (!isDrop && origPiece === TH_EMPTY) return false;
    const pieceSide = origPiece > 0 ? 1 : -1;
    const captured = isDrop ? TH_EMPTY : b[to];

    this.undoStack.push({
      origPiece,
      captured,
      halfmove: this.halfmove,
      fullmove: this.fullmove,
      h1: this.h1,
      h2: this.h2,
      wkSq: this.wkSq,
      bkSq: this.bkSq,
      prevTurn: this.turn,
      prevSubMovesLeft: this.subMovesLeft,
    });

    let h1 = this.h1;
    let h2 = this.h2;

    if (this.subMovesLeft === 2) {
      h1 ^= TH_Z_SUBMOVE_H1;
      h2 ^= TH_Z_SUBMOVE_H2;
    }

    if (isDrop) {
      const pType = from - 15;
      const hand = side === 1 ? this.whiteHand : this.blackHand;
      const sideIdx = side === 1 ? 0 : 1;
      const oldIdx = thHandZIdx(sideIdx, pType, hand[pType]);
      h1 ^= TH_Z_HAND_H1[oldIdx];
      h2 ^= TH_Z_HAND_H2[oldIdx];
      hand[pType]--;
      const newIdx = thHandZIdx(sideIdx, pType, hand[pType]);
      h1 ^= TH_Z_HAND_H1[newIdx];
      h2 ^= TH_Z_HAND_H2[newIdx];

      const placed = side === 1 ? pType : -pType;
      b[to] = placed;
      const toZ = thBoardZIdx(placed, to);
      h1 ^= TH_Z_BOARD_H1[toZ];
      h2 ^= TH_Z_BOARD_H2[toZ];
      this.halfmove = pType === 1 ? 0 : this.halfmove + 1;
    } else {
      const piece = origPiece;
      const fromZ = thBoardZIdx(piece, from);
      h1 ^= TH_Z_BOARD_H1[fromZ];
      h2 ^= TH_Z_BOARD_H2[fromZ];
      b[from] = TH_EMPTY;

      if (captured !== TH_EMPTY) {
        const capZ = thBoardZIdx(captured, to);
        h1 ^= TH_Z_BOARD_H1[capZ];
        h2 ^= TH_Z_BOARD_H2[capZ];

        if (captured === TH_WK) this.wkSq = -1;
        else if (captured === TH_BK) this.bkSq = -1;

        const capType = Math.abs(captured);
        if (capType >= 1 && capType <= 4) {
          const hand = pieceSide === 1 ? this.whiteHand : this.blackHand;
          const sideIdx = pieceSide === 1 ? 0 : 1;
          const oldIdx = thHandZIdx(sideIdx, capType, hand[capType]);
          h1 ^= TH_Z_HAND_H1[oldIdx];
          h2 ^= TH_Z_HAND_H2[oldIdx];
          hand[capType]++;
          const newIdx = thHandZIdx(sideIdx, capType, hand[capType]);
          h1 ^= TH_Z_HAND_H1[newIdx];
          h2 ^= TH_Z_HAND_H2[newIdx];
        }
      }

      const placed = promo ? (pieceSide === 1 ? promo : -promo) : piece;
      b[to] = placed;
      const toZ = thBoardZIdx(placed, to);
      h1 ^= TH_Z_BOARD_H1[toZ];
      h2 ^= TH_Z_BOARD_H2[toZ];

      if (piece === TH_WK) this.wkSq = to;
      else if (piece === TH_BK) this.bkSq = to;

      this.halfmove = Math.abs(piece) === 1 || captured !== TH_EMPTY ? 0 : this.halfmove + 1;
    }

    if (!this.isNoCheckMode() && this.isInCheck(side)) {
      this.unmakeMove(move);
      return false;
    }

    let nextTurn = -side;
    let nextSub = this.modifiers.has('double-move') ? 2 : 1;

    if (this.modifiers.has('double-move')) {
      const terminalReached = this.isTerminalLoss(-side) || this.isTerminalLoss(side);
      if (!terminalReached && this.subMovesLeft > 1) {
        if (!this.isNoCheckMode() && this.isInCheck(-side)) {
          nextTurn = -side;
          nextSub = 2;
        } else {
          nextTurn = side;
          nextSub = this.subMovesLeft - 1;
        }
      }
    }

    if (side === -1 && nextTurn === 1) this.fullmove++;
    this.turn = nextTurn;
    this.subMovesLeft = nextSub;

    if (nextTurn !== side) {
      h1 ^= TH_Z_SIDE_H1;
      h2 ^= TH_Z_SIDE_H2;
    }
    if (nextSub === 2) {
      h1 ^= TH_Z_SUBMOVE_H1;
      h2 ^= TH_Z_SUBMOVE_H2;
    }
    this.h1 = h1 >>> 0;
    this.h2 = h2 >>> 0;

    this.repHashes.push((this.h1 ^ this.h2) >>> 0);
    return true;
  }

  public unmakeMove(move: number) {
    const state = this.undoStack.pop()!;
    const from = thMoveFrom(move);
    const to = thMoveTo(move);
    const isDrop = thMoveIsDrop(move);

    this.turn = state.prevTurn;
    this.subMovesLeft = state.prevSubMovesLeft;
    this.fullmove = state.fullmove;
    const side = state.prevTurn;
    const pieceSide = state.origPiece > 0 ? 1 : -1;
    const b = this.board;

    if (isDrop) {
      const pType = from - 15;
      const hand = side === 1 ? this.whiteHand : this.blackHand;
      hand[pType]++;
      b[to] = TH_EMPTY;
    } else {
      b[from] = state.origPiece;
      b[to] = state.captured;
      if (state.captured !== TH_EMPTY) {
        const capType = Math.abs(state.captured);
        if (capType >= 1 && capType <= 4) {
          const hand = pieceSide === 1 ? this.whiteHand : this.blackHand;
          hand[capType]--;
        }
      }
    }

    this.halfmove = state.halfmove;
    this.h1 = state.h1;
    this.h2 = state.h2;
    this.wkSq = state.wkSq;
    this.bkSq = state.bkSq;
  }

  public popRepetition() {
    this.repHashes.pop();
  }

  public generateLegalMoves(): number[] {
    if (this.isTerminalLoss(1) || this.isTerminalLoss(-1)) return [];
    const pseudo = this.generatePseudoMoves(false);
    const legal: number[] = [];
    for (let i = 0; i < pseudo.length; i++) {
      const m = pseudo[i];
      if (this.makeMove(m)) {
        legal.push(m);
        this.popRepetition();
        this.unmakeMove(m);
      }
    }
    return legal;
  }

  public moveToSan(move: number): string {
    const from = thMoveFrom(move);
    const to = thMoveTo(move);
    const promo = thMovePromo(move);
    const isDrop = thMoveIsDrop(move);
    const isCap = thMoveIsCapture(move);
    const toAlg = thSqToAlg(to);
    const movedOpp = !isDrop && this.board[from] !== TH_EMPTY && (this.board[from] > 0 ? 1 : -1) !== this.turn;

    let base = '';
    if (isDrop) {
      const pType = from - 15;
      base = `${TH_PIECE_TO_UPPER[pType]}@${toAlg}`;
    } else {
      const piece = Math.abs(this.board[from]);
      const fromAlg = thSqToAlg(from);
      if (piece === 1) {
        base = isCap ? `${fromAlg[0]}x${toAlg}` : toAlg;
        if (promo) base += `=${TH_PIECE_TO_UPPER[promo]}`;
      } else {
        base = `${TH_PIECE_TO_UPPER[piece]}${isCap ? 'x' : ''}${toAlg}`;
      }
    }

    if (movedOpp) {
      base = `[${base}]`;
    }

    const moverSide = this.turn;
    if (this.makeMove(move)) {
      if (this.isTerminalLoss(-moverSide)) {
        base += '#';
      } else if (!this.isNoCheckMode() && this.turn !== moverSide) {
        const nextLegal = this.generateLegalMoves();
        const oppInCheck = this.isInCheck(this.turn);
        if (nextLegal.length === 0 && oppInCheck) {
          base += '#';
        } else if (oppInCheck) {
          base += '+';
        }
      }
      this.popRepetition();
      this.unmakeMove(move);
    }
    return base;
  }

}
