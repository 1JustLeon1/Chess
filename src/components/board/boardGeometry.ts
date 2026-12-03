import type { Color } from 'chess.js';
import type { AnyPieceSymbol, BoardSquare, FourWayColor } from '../../types/chess';

export interface DragState {
  from: BoardSquare;
  piece: AnyPieceSymbol;
  color: Color;
  fourWayColor?: FourWayColor;
  startX: number;
  startY: number;
  x: number;
  y: number;
  active: boolean;
}

export interface PendingPromotion {
  from: BoardSquare;
  to: BoardSquare;
  options: AnyPieceSymbol[];
  pieceColor: Color;
  fourWayColor?: FourWayColor;
}

export interface BrilliantGeometry {
  key: string;
  toRow: number;
  toCol: number;
  dxPct: number;
  dyPct: number;
  stepMs: number;
}

export function fwDisplayToBoard(
  visRow: number,
  visCol: number,
  orient: FourWayColor,
): [number, number] {
  switch (orient) {
    case 'l':
      return [visCol, 13 - visRow];
    case 'b':
      return [13 - visRow, 13 - visCol];
    case 'd':
      return [13 - visCol, visRow];
    default:
      return [visRow, visCol];
  }
}

export function fwBoardToDisplay(r: number, c: number, orient: FourWayColor): [number, number] {
  switch (orient) {
    case 'l':
      return [13 - c, r];
    case 'b':
      return [13 - r, 13 - c];
    case 'd':
      return [c, 13 - r];
    default:
      return [r, c];
  }
}

export function computePromoPosition(
  pendingPromo: PendingPromotion | null,
  orientation: Color,
  fourWayOrientation: FourWayColor,
  isFourWay: boolean,
  files: readonly string[],
  ranks: readonly string[],
  cols: number,
  rows: number,
): { col: number; isTop: boolean } | null {
  if (!pendingPromo) return null;
  const fIdx = files.indexOf(pendingPromo.to[0]);
  const rIdx = ranks.indexOf(pendingPromo.to.slice(1));
  if (isFourWay && fIdx >= 0 && rIdx >= 0) {
    const [visRow, visCol] = fwBoardToDisplay(rIdx, fIdx, fourWayOrientation);
    return { col: visCol, isTop: visRow < 7 };
  }
  const col = orientation === 'w' ? fIdx : cols - 1 - fIdx;
  const topRank = String(rows);
  const targetRank = pendingPromo.to.slice(1);
  const isTop =
    (orientation === 'w' && targetRank === topRank) || (orientation === 'b' && targetRank === '1');
  return { col, isTop };
}

export function computeBrilliantGeometry(
  brilliantAnim: { key: string; from: BoardSquare; to: BoardSquare } | null,
  displayFiles: readonly string[],
  displayRanks: readonly string[],
  files: readonly string[],
  ranks: readonly string[],
  size: number,
  isBig: boolean,
  isFourWay: boolean,
  fourWayOrientation: FourWayColor,
): BrilliantGeometry | null {
  if (!brilliantAnim) return null;
  let toRow: number;
  let toCol: number;
  let fromRow: number;
  let fromCol: number;

  if (isFourWay) {
    const tF = files.indexOf(brilliantAnim.to[0]);
    const tR = ranks.indexOf(brilliantAnim.to.slice(1));
    if (tF < 0 || tR < 0) return null;
    [toRow, toCol] = fwBoardToDisplay(tR, tF, fourWayOrientation);
    const fF = files.indexOf(brilliantAnim.from[0]);
    const fR = ranks.indexOf(brilliantAnim.from.slice(1));
    [fromRow, fromCol] =
      fF >= 0 && fR >= 0 ? fwBoardToDisplay(fR, fF, fourWayOrientation) : [toRow, toCol];
  } else {
    toCol = displayFiles.indexOf(brilliantAnim.to[0]);
    toRow = displayRanks.indexOf(brilliantAnim.to.slice(1));
    if (toCol < 0 || toRow < 0) return null;
    fromCol = displayFiles.indexOf(brilliantAnim.from[0]);
    fromRow = displayRanks.indexOf(brilliantAnim.from.slice(1));
  }

  const pieceStepPct = isBig ? 108.7 : 116.3;
  const dxPct = fromCol >= 0 ? Math.round((fromCol - toCol) * pieceStepPct) : 0;
  const dyPct = fromRow >= 0 ? Math.round((fromRow - toRow) * pieceStepPct) : 0;
  const stepMs = isBig ? 36 : size === 4 ? 105 : 64;
  return { key: brilliantAnim.key, toRow, toCol, dxPct, dyPct, stepMs };
}

export interface MoveSlideItem {
  key: string;
  to: BoardSquare;
  dxPct: number;
  dyPct: number;
  durationMs: number;
  isCapture: boolean;
  isDrop: boolean;
  isDragSnap: boolean;
}

export function computeSquareDeltaPct(
  from: BoardSquare,
  to: BoardSquare,
  displayFiles: readonly string[],
  displayRanks: readonly string[],
  files: readonly string[],
  ranks: readonly string[],
  isBig: boolean,
  isFourWay: boolean,
  fourWayOrientation: FourWayColor,
): { dxPct: number; dyPct: number; dist: number } | null {
  if (!from || !to || from.startsWith('drop:')) return null;
  let toRow: number;
  let toCol: number;
  let fromRow: number;
  let fromCol: number;

  if (isFourWay) {
    const tF = files.indexOf(to[0]);
    const tR = ranks.indexOf(to.slice(1));
    const fF = files.indexOf(from[0]);
    const fR = ranks.indexOf(from.slice(1));
    if (tF < 0 || tR < 0 || fF < 0 || fR < 0) return null;
    [toRow, toCol] = fwBoardToDisplay(tR, tF, fourWayOrientation);
    [fromRow, fromCol] = fwBoardToDisplay(fR, fF, fourWayOrientation);
  } else {
    toCol = displayFiles.indexOf(to[0]);
    toRow = displayRanks.indexOf(to.slice(1));
    fromCol = displayFiles.indexOf(from[0]);
    fromRow = displayRanks.indexOf(from.slice(1));
    if (toCol < 0 || toRow < 0 || fromCol < 0 || fromRow < 0) return null;
  }

  const pieceStepPct = isBig ? 108.7 : 116.3;
  const dxPct = Math.round((fromCol - toCol) * pieceStepPct);
  const dyPct = Math.round((fromRow - toRow) * pieceStepPct);
  const dist = Math.hypot(fromCol - toCol, fromRow - toRow);
  return { dxPct, dyPct, dist };
}

export interface BoardPieceSummary {
  type: AnyPieceSymbol;
  color: Color;
  fourWayColor?: FourWayColor;
}

export interface CapturedGhostItem {
  key: string;
  sq: BoardSquare;
  piece: BoardPieceSummary;
}

export function computeMoveAnimationPayload(params: {
  key: string;
  from: BoardSquare;
  to: BoardSquare;
  prevPieces: Map<string, BoardPieceSummary>;
  nextPieces: Map<string, BoardPieceSummary>;
  isDragSnap: boolean;
  displayFiles: readonly string[];
  displayRanks: readonly string[];
  files: readonly string[];
  ranks: readonly string[];
  isBig: boolean;
  isFourWay: boolean;
  fourWayOrientation: FourWayColor;
}): {
  slides: Map<BoardSquare, MoveSlideItem>;
  capturedGhost: CapturedGhostItem | null;
} {
  const {
    key,
    from,
    to,
    prevPieces,
    nextPieces,
    isDragSnap,
    displayFiles,
    displayRanks,
    files,
    ranks,
    isBig,
    isFourWay,
    fourWayOrientation,
  } = params;

  const slides = new Map<BoardSquare, MoveSlideItem>();
  let capturedGhost: CapturedGhostItem | null = null;

  if (from.startsWith('drop:')) {
    slides.set(to, {
      key,
      to,
      dxPct: 0,
      dyPct: 0,
      durationMs: 185,
      isCapture: false,
      isDrop: true,
      isDragSnap: false,
    });
    return { slides, capturedGhost };
  }

  const prevAtFrom = prevPieces.get(from);
  const prevAtTo = prevPieces.get(to);

  const isEnemy = (a: BoardPieceSummary | undefined, b: BoardPieceSummary | undefined): boolean => {
    if (!a || !b) return false;
    if (isFourWay) return a.fourWayColor !== b.fourWayColor;
    return a.color !== b.color;
  };

  if (prevAtTo && isEnemy(prevAtFrom, prevAtTo)) {
    capturedGhost = { key, sq: to, piece: prevAtTo };
  } else if (prevAtFrom?.type === 'p' && from[0] !== to[0]) {
    const epSq = `${to[0]}${from.slice(1)}`;
    const epPiece = prevPieces.get(epSq);
    if (epPiece && isEnemy(prevAtFrom, epPiece) && !nextPieces.has(epSq)) {
      capturedGhost = { key, sq: epSq, piece: epPiece };
    }
  }

  const isCapture = Boolean(capturedGhost);
  const delta = computeSquareDeltaPct(
    from,
    to,
    displayFiles,
    displayRanks,
    files,
    ranks,
    isBig,
    isFourWay,
    fourWayOrientation,
  );

  if (delta) {
    const durationMs = Math.round(Math.min(210, Math.max(138, 120 + delta.dist * 16)));
    slides.set(to, {
      key,
      to,
      dxPct: isDragSnap ? 0 : delta.dxPct,
      dyPct: isDragSnap ? 0 : delta.dyPct,
      durationMs,
      isCapture,
      isDrop: false,
      isDragSnap,
    });
  }

  // Detect castling rook slide (standard & Chess960)
  if (prevAtFrom?.type === 'k') {
    const sameSide = (p: BoardPieceSummary | undefined) =>
      Boolean(
        p &&
          p.type === 'r' &&
          p.color === prevAtFrom.color &&
          (!isFourWay || p.fourWayColor === prevAtFrom.fourWayColor),
      );
    let rookFrom: BoardSquare | null = null;
    let rookTo: BoardSquare | null = null;
    for (const [sq, p] of prevPieces.entries()) {
      if (sq === from) continue;
      if (sameSide(p) && !sameSide(nextPieces.get(sq))) {
        rookFrom = sq;
        break;
      }
    }
    for (const [sq, p] of nextPieces.entries()) {
      if (sq === to) continue;
      if (sameSide(p) && !sameSide(prevPieces.get(sq))) {
        rookTo = sq;
        break;
      }
    }
    if (rookFrom && rookTo && rookFrom !== rookTo) {
      const rookDelta = computeSquareDeltaPct(
        rookFrom,
        rookTo,
        displayFiles,
        displayRanks,
        files,
        ranks,
        isBig,
        isFourWay,
        fourWayOrientation,
      );
      if (rookDelta) {
        const rookDur = Math.round(Math.min(215, Math.max(145, 125 + rookDelta.dist * 16)));
        slides.set(rookTo, {
          key: `${key}-castle`,
          to: rookTo,
          dxPct: rookDelta.dxPct,
          dyPct: rookDelta.dyPct,
          durationMs: rookDur,
          isCapture: false,
          isDrop: false,
          isDragSnap: false,
        });
      }
    }
  }

  return { slides, capturedGhost };
}


