import type { Color, PieceSymbol } from 'chess.js';
import type { BoardSquare, CustomEditorTool, GameModifierId } from '../types/chess.ts';
import { FastChessEngine } from './fastEngine.ts';

export interface CustomCell {
  color: Color;
  type: PieceSymbol;
}

export interface CustomBoardValidation {
  valid: boolean;
  error: string | null;
  wPieces: number;
  bPieces: number;
  wMat: number;
  bMat: number;
  wKings: number;
  bKings: number;
  wQueens: number;
  bQueens: number;
}

const PIECE_MAT: Record<PieceSymbol, number> = {
  p: 1,
  n: 3,
  b: 3,
  r: 5,
  q: 9,
  k: 0,
};

const FILES = 'abcdefgh';

export const CUSTOM_KINGS_ONLY_FEN = '4k3/8/8/8/8/8/8/4K3 w - - 0 1';

const validatorEngine = new FastChessEngine();

function squareToRC(sq: BoardSquare): [number, number] | null {
  if (sq.length !== 2) return null;
  const f = FILES.indexOf(sq[0]);
  const rank = parseInt(sq[1], 10);
  if (f < 0 || f > 7 || Number.isNaN(rank) || rank < 1 || rank > 8) return null;
  return [8 - rank, f];
}

export function parseCustomGrid(fen: string): {
  grid: Array<Array<CustomCell | null>>;
  turn: Color;
} {
  const parts = fen.trim().split(/\s+/);
  const rows = (parts[0] || '8/8/8/8/8/8/8/8').split('/');
  const grid: Array<Array<CustomCell | null>> = Array.from({ length: 8 }, () =>
    Array<CustomCell | null>(8).fill(null),
  );

  for (let r = 0; r < 8; r++) {
    const rowStr = rows[r] || '8';
    let c = 0;
    for (const ch of rowStr) {
      if (ch >= '1' && ch <= '8') {
        c += parseInt(ch, 10);
      } else if (c < 8) {
        const lower = ch.toLowerCase();
        if (lower === 'p' || lower === 'n' || lower === 'b' || lower === 'r' || lower === 'q' || lower === 'k') {
          grid[r][c] = {
            color: ch === ch.toUpperCase() ? 'w' : 'b',
            type: lower,
          };
          c++;
        }
      }
    }
  }

  const turn: Color = parts[1] === 'b' ? 'b' : 'w';
  return { grid, turn };
}

/**
 * Serializes an 8x8 custom grid into a valid FEN, automatically granting standard
 * castling rights when King + Rook occupy their classic starting squares.
 */
export function buildCustomFen(grid: Array<Array<CustomCell | null>>, turn: Color): string {
  const ranks: string[] = [];
  for (let r = 0; r < 8; r++) {
    let rowStr = '';
    let empty = 0;
    for (let c = 0; c < 8; c++) {
      const cell = grid[r][c];
      if (!cell) {
        empty++;
      } else {
        if (empty > 0) {
          rowStr += String(empty);
          empty = 0;
        }
        rowStr += cell.color === 'w' ? cell.type.toUpperCase() : cell.type;
      }
    }
    if (empty > 0) rowStr += String(empty);
    ranks.push(rowStr || '8');
  }

  let castling = '';
  if (grid[7][4]?.color === 'w' && grid[7][4]?.type === 'k') {
    if (grid[7][7]?.color === 'w' && grid[7][7]?.type === 'r') castling += 'K';
    if (grid[7][0]?.color === 'w' && grid[7][0]?.type === 'r') castling += 'Q';
  }
  if (grid[0][4]?.color === 'b' && grid[0][4]?.type === 'k') {
    if (grid[0][7]?.color === 'b' && grid[0][7]?.type === 'r') castling += 'k';
    if (grid[0][0]?.color === 'b' && grid[0][0]?.type === 'r') castling += 'q';
  }

  return `${ranks.join('/')} ${turn} ${castling || '-'} - 0 1`;
}

export function setCustomFenTurn(fen: string, turn: Color): string {
  const { grid } = parseCustomGrid(fen);
  return buildCustomFen(grid, turn);
}

/**
 * Applies an editor action (click / drag-paint / erase) to a single square.
 * - Keeps at most 1 King per side unless Total Extinction is enabled (replaces the old King cleanly).
 * - Prevents placing Pawns on rank 1 or rank 8.
 * - On direct click (not drag-paint), clicking a square holding the exact same piece toggles it off.
 */
export function applyCustomEditorSquare(
  fen: string,
  sq: BoardSquare,
  tool: CustomEditorTool,
  modifiers: GameModifierId[] = [],
  mode: 'click' | 'paint' | 'erase' = 'click',
): string {
  const rc = squareToRC(sq);
  if (!rc) return fen;
  const [r, c] = rc;

  const { grid, turn } = parseCustomGrid(fen);

  if (mode === 'erase' || tool.kind === 'erase') {
    if (!grid[r][c]) return fen;
    grid[r][c] = null;
    return buildCustomFen(grid, turn);
  }

  if (tool.kind !== 'place') return fen;

  // Pawns cannot live on rank 1 (row 7) or rank 8 (row 0)
  if (tool.piece === 'p' && (r === 0 || r === 7)) {
    return fen;
  }

  const existing = grid[r][c];
  if (
    mode === 'click' &&
    existing &&
    existing.color === tool.color &&
    existing.type === tool.piece
  ) {
    grid[r][c] = null;
    return buildCustomFen(grid, turn);
  }

  // Enforce unique King per color outside Total Extinction so check/checkmate rules always work cleanly
  if (tool.piece === 'k' && !modifiers.includes('extinction')) {
    for (let rr = 0; rr < 8; rr++) {
      for (let cc = 0; cc < 8; cc++) {
        if (grid[rr][cc]?.color === tool.color && grid[rr][cc]?.type === 'k') {
          grid[rr][cc] = null;
        }
      }
    }
  }

  grid[r][c] = { color: tool.color, type: tool.piece };
  return buildCustomFen(grid, turn);
}

/**
 * Moves a piece from `from` to `to` while editing. If `to` is null (dropped off-board), removes it.
 */
export function moveCustomEditorPiece(
  fen: string,
  from: BoardSquare,
  to: BoardSquare | null,
): string {
  const fromRC = squareToRC(from);
  if (!fromRC) return fen;
  const [fr, fc] = fromRC;
  const { grid, turn } = parseCustomGrid(fen);
  const moving = grid[fr][fc];
  if (!moving) return fen;

  if (!to) {
    grid[fr][fc] = null;
    return buildCustomFen(grid, turn);
  }

  const toRC = squareToRC(to);
  if (!toRC) return fen;
  const [tr, tc] = toRC;
  if (tr === fr && tc === fc) return fen;

  // Don't move a pawn onto rank 1 or 8
  if (moving.type === 'p' && (tr === 0 || tr === 7)) {
    return fen;
  }

  grid[fr][fc] = null;
  grid[tr][tc] = moving;
  return buildCustomFen(grid, turn);
}

/**
 * Validates whether a custom board setup is playable with the active modifiers.
 */
export function validateCustomBoard(
  fen: string,
  modifiers: GameModifierId[] = [],
): CustomBoardValidation {
  const { grid, turn } = parseCustomGrid(fen);
  let wPieces = 0;
  let bPieces = 0;
  let wMat = 0;
  let bMat = 0;
  let wKings = 0;
  let bKings = 0;
  let wQueens = 0;
  let bQueens = 0;
  let illegalRankPawn = false;

  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const cell = grid[r][c];
      if (!cell) continue;
      if (cell.color === 'w') {
        wPieces++;
        wMat += PIECE_MAT[cell.type];
        if (cell.type === 'k') wKings++;
        if (cell.type === 'q') wQueens++;
      } else {
        bPieces++;
        bMat += PIECE_MAT[cell.type];
        if (cell.type === 'k') bKings++;
        if (cell.type === 'q') bQueens++;
      }
      if (cell.type === 'p' && (r === 0 || r === 7)) {
        illegalRankPawn = true;
      }
    }
  }

  const base = { wPieces, bPieces, wMat, bMat, wKings, bKings, wQueens, bQueens };

  if (illegalRankPawn) {
    return { ...base, valid: false, error: 'Pawns cannot start on rank 1 or rank 8.' };
  }

  const isExtinction = modifiers.includes('extinction');
  const isCaptureKing = modifiers.includes('capture-king');
  const isRoyalQueen = modifiers.includes('queen-is-royal');

  if (isExtinction) {
    if (wPieces === 0 || bPieces === 0) {
      return { ...base, valid: false, error: 'Place at least one White piece and one Black piece.' };
    }
  } else if (isRoyalQueen) {
    if (wQueens === 0 || bQueens === 0) {
      return {
        ...base,
        valid: false,
        error: 'Royal Queen mode requires at least one White Queen and one Black Queen.',
      };
    }
  } else {
    if (wKings !== 1 || bKings !== 1) {
      return {
        ...base,
        valid: false,
        error:
          wKings === 0 && bKings === 0
            ? 'Place a White King and a Black King to start.'
            : wKings !== 1
              ? 'White needs exactly one King.'
              : 'Black needs exactly one King.',
      };
    }
  }

  validatorEngine.loadFen(fen, undefined, 'custom', modifiers);

  // In standard check-enforced rules, the opponent (non-mover) cannot already be in check
  if (!isExtinction && !isCaptureKing) {
    const oppSide = turn === 'w' ? -1 : 1;
    if (validatorEngine.isInCheck(oppSide)) {
      const oppName = oppSide === 1 ? 'White' : 'Black';
      const royalName = isRoyalQueen ? 'Queen' : 'King';
      return {
        ...base,
        valid: false,
        error: `${oppName}’s ${royalName} is already in check — move a piece or let ${oppName} move first.`,
      };
    }
  }

  const legal = validatorEngine.generateLegalMoves();
  if (legal.length === 0) {
    const moverName = turn === 'w' ? 'White' : 'Black';
    return {
      ...base,
      valid: false,
      error: `${moverName} has no legal moves in this starting position.`,
    };
  }

  return { ...base, valid: true, error: null };
}
