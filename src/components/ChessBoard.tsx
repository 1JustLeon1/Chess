import { useEffect, useMemo, useRef, useState } from 'react';
import type { Color } from 'chess.js';
import { getAdjustedChessColor } from '../data/colors';
import {
  getVariantLegalMoves,
  getVariantPremoveTargets,
  parseVariantBoard,
} from '../engine/gameSession';
import { isFourWayPlayable } from '../engine/fourWayEngine';
import type {
  AnyPieceSymbol,
  BoardSquare,
  ChessColorId,
  ChessVariant,
  FourWayColor,
  GameModifierId,
  MoveClassification,
  Premove,
} from '../types/chess';
import { ChessPiece } from './ChessPiece';
import { MoveBadge } from './MoveBadge';

interface ChessBoardProps {
  fen: string;
  variant: ChessVariant;
  modifiers?: GameModifierId[];
  subMovesLeft?: number;
  orientation: Color;
  fourWayOrientation?: FourWayColor;
  playerColor: Color;
  fourWayPlayerColor?: FourWayColor;
  isPlayerTurn: boolean;
  isLiveView: boolean;
  isGameOver: boolean;
  whitePieceColor: ChessColorId;
  blackPieceColor: ChessColorId;
  whiteSquareColor: ChessColorId;
  blackSquareColor: ChessColorId;
  colorBrightness?: number;
  showLegalMoves: boolean;
  allowPremoves: boolean;
  showMoveRatings: boolean;
  selectedDropPiece?: AnyPieceSymbol | null;
  onClearDropPiece?: () => void;
  lastMove: { ply?: number; from: BoardSquare; to: BoardSquare; classification?: MoveClassification } | null;
  premove: Premove | null;
  onPlayerMove: (from: BoardSquare, to: BoardSquare, promotion?: AnyPieceSymbol) => void;
  onSetPremove: (pm: Premove | null) => void;
}

interface DragState {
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

interface PendingPromotion {
  from: BoardSquare;
  to: BoardSquare;
  options: AnyPieceSymbol[];
  pieceColor: Color;
  fourWayColor?: FourWayColor;
}

function fwDisplayToBoard(visRow: number, visCol: number, orient: FourWayColor): [number, number] {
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

function fwBoardToDisplay(r: number, c: number, orient: FourWayColor): [number, number] {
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

export function ChessBoard({
  fen,
  variant,
  modifiers = [],
  subMovesLeft = 1,
  orientation,
  fourWayOrientation = 'w',
  playerColor,
  fourWayPlayerColor = 'w',
  isPlayerTurn,
  isLiveView,
  isGameOver,
  whitePieceColor,
  blackPieceColor,
  whiteSquareColor,
  blackSquareColor,
  colorBrightness = 100,
  showLegalMoves,
  allowPremoves,
  showMoveRatings,
  selectedDropPiece = null,
  onClearDropPiece,
  lastMove,
  premove,
  onPlayerMove,
  onSetPremove,
}: ChessBoardProps) {
  const boardRef = useRef<HTMLDivElement>(null);
  const [selectedSquare, setSelectedSquare] = useState<BoardSquare | null>(null);
  const [pendingPromo, setPendingPromo] = useState<PendingPromotion | null>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  const [brilliantAnim, setBrilliantAnim] = useState<{
    key: string;
    from: BoardSquare;
    to: BoardSquare;
  } | null>(null);
  const lastBrilliantKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (showMoveRatings && lastMove?.classification === 'brilliant') {
      const key = `${lastMove.ply ?? ''}|${lastMove.from}|${lastMove.to}|${fen}`;
      if (lastBrilliantKeyRef.current !== key) {
        lastBrilliantKeyRef.current = key;
        setBrilliantAnim({ key, from: lastMove.from, to: lastMove.to });
      }
    } else {
      setBrilliantAnim(null);
      lastBrilliantKeyRef.current = null;
    }
  }, [showMoveRatings, lastMove?.ply, lastMove?.from, lastMove?.to, lastMove?.classification, fen]);

  useEffect(() => {
    if (!brilliantAnim) return;
    const timer = window.setTimeout(() => {
      setBrilliantAnim((cur) => (cur?.key === brilliantAnim.key ? null : cur));
    }, 2450);
    return () => window.clearTimeout(timer);
  }, [brilliantAnim]);

  const canControlOpponent = modifiers.includes('control-opponent');
  const lightSq = getAdjustedChessColor(whiteSquareColor, 'white', colorBrightness);
  const darkSq = getAdjustedChessColor(blackSquareColor, 'black', colorBrightness);

  const parsed = useMemo(() => parseVariantBoard(fen, variant, modifiers), [fen, variant, modifiers]);
  const allLegalMoves = useMemo(
    () =>
      isLiveView && !isGameOver && isPlayerTurn
        ? getVariantLegalMoves(fen, variant, modifiers, subMovesLeft)
        : [],
    [fen, variant, modifiers, subMovesLeft, isLiveView, isGameOver, isPlayerTurn],
  );

  // Build quick lookup map square -> piece
  const pieceBySquare = useMemo(() => {
    const map = new Map<string, { type: AnyPieceSymbol; color: Color; fourWayColor?: FourWayColor }>();
    for (const row of parsed.grid) {
      for (const cell of row) {
        if (cell) map.set(cell.square, { type: cell.type, color: cell.color, fourWayColor: cell.fourWayColor });
      }
    }
    return map;
  }, [parsed]);

  useEffect(() => {
    setSelectedSquare(null);
    setPendingPromo(null);
    setDrag(null);
  }, [fen, variant, modifiers, subMovesLeft, isLiveView]);

  // Clear board selection if a reserve drop piece gets selected
  useEffect(() => {
    if (selectedDropPiece) {
      setSelectedSquare(null);
      setPendingPromo(null);
    }
  }, [selectedDropPiece]);

  const legalTargets = useMemo<Set<string>>(() => {
    if (!isLiveView || isGameOver) return new Set();

    // Active Tiny House drop piece
    if (variant === 'tinyhouse' && selectedDropPiece) {
      const fromKey = `drop:${selectedDropPiece}`;
      if (isPlayerTurn) {
        return new Set(allLegalMoves.filter((m) => m.from === fromKey).map((m) => m.to));
      }
      if (allowPremoves) {
        return new Set(getVariantPremoveTargets(fen, variant, fromKey, playerColor, modifiers));
      }
      return new Set();
    }

    if (!selectedSquare) return new Set();

    if (isPlayerTurn) {
      const targets = new Set<string>();
      for (const m of allLegalMoves) {
        if (m.from === selectedSquare) {
          targets.add(m.to);
          if (m.castleKingTarget) targets.add(m.castleKingTarget);
        }
      }
      return targets;
    }

    if (allowPremoves) {
      return new Set(
        getVariantPremoveTargets(fen, variant, selectedSquare, playerColor, modifiers, fourWayPlayerColor),
      );
    }

    return new Set();
  }, [
    selectedSquare,
    selectedDropPiece,
    isLiveView,
    isGameOver,
    isPlayerTurn,
    allowPremoves,
    allLegalMoves,
    fen,
    variant,
    modifiers,
    playerColor,
    fourWayPlayerColor,
  ]);

  const canSelectPiece = (piece: { color: Color; fourWayColor?: FourWayColor }) => {
    if (variant === 'fourway') {
      return piece.fourWayColor === fourWayPlayerColor;
    }
    return piece.color === playerColor || canControlOpponent;
  };

  const tryExecuteOrQueue = (from: BoardSquare, to: BoardSquare): boolean => {
    if (!isLiveView || isGameOver || from === to) return false;

    if (isPlayerTurn) {
      const matches = allLegalMoves.filter(
        (m) => m.from === from && (m.to === to || m.castleKingTarget === to),
      );
      if (matches.length === 0) return false;

      // Only open promotion picker when there are 2+ distinct promotion choices
      const promoOptions: AnyPieceSymbol[] = [];
      for (const m of matches) {
        if (m.promotion && !m.isRandomPromo && !promoOptions.includes(m.promotion)) {
          promoOptions.push(m.promotion);
        }
      }
      if (promoOptions.length > 1) {
        const src = pieceBySquare.get(from);
        const pieceColor = src?.color ?? playerColor;
        setPendingPromo({ from, to, options: promoOptions, pieceColor, fourWayColor: src?.fourWayColor });
        setSelectedSquare(null);
        return true;
      }

      setSelectedSquare(null);
      onClearDropPiece?.();
      onPlayerMove(from, to, promoOptions[0]);
      return true;
    }

    if (allowPremoves) {
      const pmTargets = getVariantPremoveTargets(fen, variant, from, playerColor, modifiers, fourWayPlayerColor);
      if (pmTargets.includes(to)) {
        const isDrop = from.startsWith('drop:');
        const movingPiece = isDrop ? undefined : pieceBySquare.get(from);
        const movingColor = movingPiece?.color ?? playerColor;
        const targetRank = to.slice(1);
        const lastRankForMover = movingColor === 'w' ? String(parsed.rows) : '1';
        const isNoPromo = modifiers.includes('no-promotion');
        const isRandPromo = modifiers.includes('random-promotion');
        const isBishopPromoMod = modifiers.includes('bishop-promotion');

        const isPawnPromo =
          !isDrop &&
          !isNoPromo &&
          !isRandPromo &&
          movingPiece?.type === 'p' &&
          targetRank === lastRankForMover;
        const isBishopPromo =
          !isDrop &&
          isBishopPromoMod &&
          movingPiece?.type === 'b' &&
          targetRank === lastRankForMover;

        const promo: AnyPieceSymbol | undefined = isPawnPromo
          ? variant === 'tinyhouse'
            ? 'u'
            : 'q'
          : isBishopPromo
            ? 'q'
            : undefined;

        onSetPremove({
          from,
          to,
          promotion: promo,
          dropPiece: isDrop ? (from.slice(5) as AnyPieceSymbol) : undefined,
        });
        setSelectedSquare(null);
        onClearDropPiece?.();
        return true;
      }
    }

    return false;
  };

  useEffect(() => {
    if (!drag) return;

    const handleMove = (e: PointerEvent) => {
      const dx = e.clientX - drag.startX;
      const dy = e.clientY - drag.startY;
      const movedEnough = drag.active || Math.hypot(dx, dy) > 5;
      setDrag((prev) =>
        prev ? { ...prev, x: e.clientX, y: e.clientY, active: movedEnough } : null,
      );
    };

    const handleUp = (e: PointerEvent) => {
      if (drag.active && boardRef.current) {
        const rect = boardRef.current.getBoundingClientRect();
        const relX = e.clientX - rect.left;
        const relY = e.clientY - rect.top;
        const cols = parsed.cols;
        const rows = parsed.rows;
        if (relX >= 0 && relX <= rect.width && relY >= 0 && relY <= rect.height) {
          const col = Math.min(cols - 1, Math.max(0, Math.floor((relX / rect.width) * cols)));
          const row = Math.min(rows - 1, Math.max(0, Math.floor((relY / rect.height) * rows)));
          let fileIdx: number;
          let rankIdx: number;
          if (variant === 'fourway') {
            const [br, bc] = fwDisplayToBoard(row, col, fourWayOrientation);
            if (!isFourWayPlayable(br, bc)) {
              setDrag(null);
              return;
            }
            rankIdx = br;
            fileIdx = bc;
          } else {
            fileIdx = orientation === 'w' ? col : cols - 1 - col;
            rankIdx = orientation === 'w' ? row : rows - 1 - row;
          }
          const targetSq = `${parsed.files[fileIdx]}${parsed.ranks[rankIdx]}`;
          if (targetSq !== drag.from) {
            tryExecuteOrQueue(drag.from, targetSq);
          }
        }
      }
      setDrag(null);
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);
    };
  });

  const handleSquareClick = (sq: BoardSquare) => {
    if (!isLiveView || isGameOver) return;
    if (pendingPromo) {
      setPendingPromo(null);
      return;
    }

    // Handle Tiny House reserve drop click
    if (variant === 'tinyhouse' && selectedDropPiece) {
      if (tryExecuteOrQueue(`drop:${selectedDropPiece}`, sq)) {
        return;
      }
      onClearDropPiece?.();
    }

    const piece = pieceBySquare.get(sq);

    if (selectedSquare) {
      if (selectedSquare === sq) {
        setSelectedSquare(null);
        return;
      }
      if (tryExecuteOrQueue(selectedSquare, sq)) {
        return;
      }
    }

    if (piece && canSelectPiece(piece) && (isPlayerTurn || allowPremoves)) {
      setSelectedSquare(sq);
    } else {
      setSelectedSquare(null);
      if (premove) onSetPremove(null);
    }
  };

  const handlePiecePointerDown = (
    e: React.PointerEvent,
    sq: BoardSquare,
    piece: AnyPieceSymbol,
    color: Color,
    fourWayColor?: FourWayColor,
  ) => {
    if (e.button !== 0 || !isLiveView || isGameOver) return;
    if (!canSelectPiece({ color, fourWayColor })) return;
    if (!isPlayerTurn && !allowPremoves) return;

    if (selectedSquare && selectedSquare !== sq && legalTargets.has(sq)) {
      return;
    }

    onClearDropPiece?.();
    setSelectedSquare(sq);
    setDrag({
      from: sq,
      piece,
      color,
      fourWayColor,
      startX: e.clientX,
      startY: e.clientY,
      x: e.clientX,
      y: e.clientY,
      active: false,
    });
  };

  const handleContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    setSelectedSquare(null);
    setPendingPromo(null);
    onClearDropPiece?.();
    if (premove) onSetPremove(null);
  };

  const displayRanks = orientation === 'w' ? parsed.ranks : [...parsed.ranks].reverse();
  const displayFiles = orientation === 'w' ? parsed.files : [...parsed.files].reverse();

  const isFourWay = variant === 'fourway';
  const isBig = parsed.cols >= 14;
  const isWide = parsed.cols === 16 && parsed.rows === 8;

  const promoPosition = useMemo(() => {
    if (!pendingPromo) return null;
    const fIdx = parsed.files.indexOf(pendingPromo.to[0]);
    const rIdx = parsed.ranks.indexOf(pendingPromo.to.slice(1));
    if (isFourWay && fIdx >= 0 && rIdx >= 0) {
      const [visRow, visCol] = fwBoardToDisplay(rIdx, fIdx, fourWayOrientation);
      return { col: visCol, isTop: visRow < 7 };
    }
    const col = orientation === 'w' ? fIdx : parsed.cols - 1 - fIdx;
    const topRank = String(parsed.rows);
    const targetRank = pendingPromo.to.slice(1);
    const isTop =
      (orientation === 'w' && targetRank === topRank) ||
      (orientation === 'b' && targetRank === '1');
    return { col, isTop };
  }, [pendingPromo, orientation, fourWayOrientation, isFourWay, parsed.files, parsed.ranks, parsed.cols, parsed.rows]);

  const pieceColorFor = (c: Color): ChessColorId => (c === 'w' ? whitePieceColor : blackPieceColor);
  const colPct = 100 / parsed.cols;
  const rowPct = 100 / parsed.rows;

  const brilliantGeo = useMemo(() => {
    if (!brilliantAnim) return null;
    let toRow: number;
    let toCol: number;
    let fromRow: number;
    let fromCol: number;
    if (isFourWay) {
      const tF = parsed.files.indexOf(brilliantAnim.to[0]);
      const tR = parsed.ranks.indexOf(brilliantAnim.to.slice(1));
      if (tF < 0 || tR < 0) return null;
      [toRow, toCol] = fwBoardToDisplay(tR, tF, fourWayOrientation);
      const fF = parsed.files.indexOf(brilliantAnim.from[0]);
      const fR = parsed.ranks.indexOf(brilliantAnim.from.slice(1));
      [fromRow, fromCol] = fF >= 0 && fR >= 0 ? fwBoardToDisplay(fR, fF, fourWayOrientation) : [toRow, toCol];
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
    const stepMs = isBig ? 36 : parsed.size === 4 ? 105 : 64;
    return {
      key: brilliantAnim.key,
      toRow,
      toCol,
      dxPct,
      dyPct,
      stepMs,
    };
  }, [brilliantAnim, displayFiles, displayRanks, parsed.size, parsed.files, parsed.ranks, isBig, isFourWay, fourWayOrientation]);

  const isBrilliantMove = showMoveRatings && lastMove?.classification === 'brilliant';

  return (
    <div
      ref={boardRef}
      onContextMenu={handleContextMenu}
      className={`relative ${isWide ? 'aspect-[2/1]' : 'aspect-square'} w-full rounded-lg overflow-hidden select-none touch-none ${
        isFourWay
          ? 'bg-[#1A1815] border border-[#E8E4DC]/10 shadow-[0_14px_38px_rgba(0,0,0,0.45)]'
          : 'border border-[#E8E4DC]/12 shadow-[0_14px_38px_rgba(0,0,0,0.5)]'
      } ${brilliantGeo ? 'brilliant-board-impact' : ''}`}
      role="grid"
      aria-label="Chessboard"
    >
      <div
        className="grid w-full h-full"
        style={{
          gridTemplateColumns: `repeat(${parsed.cols}, minmax(0, 1fr))`,
          gridTemplateRows: `repeat(${parsed.rows}, minmax(0, 1fr))`,
        }}
      >
        {Array.from({ length: parsed.rows }).map((_, rowIdx) =>
          Array.from({ length: parsed.cols }).map((__, colIdx) => {
            let file: string;
            let rank: string;
            let isLight: boolean;

            if (isFourWay) {
              const [br, bc] = fwDisplayToBoard(rowIdx, colIdx, fourWayOrientation);
              if (!isFourWayPlayable(br, bc)) {
                return (
                  <div
                    key={`void-${rowIdx}-${colIdx}`}
                    aria-hidden="true"
                    className="bg-transparent pointer-events-none"
                  />
                );
              }
              file = parsed.files[bc];
              rank = parsed.ranks[br];
              isLight = (br + bc) % 2 === 1;
            } else {
              file = displayFiles[colIdx];
              rank = displayRanks[rowIdx];
              const fileNum = parsed.files.indexOf(file);
              const rankNum = parseInt(rank, 10);
              isLight = (fileNum + rankNum) % 2 === 1;
            }

            const sq = `${file}${rank}`;
            const piece = pieceBySquare.get(sq);
            const isSelected = selectedSquare === sq;
            const isLastFrom = lastMove?.from === sq;
            const isLastTo = lastMove?.to === sq;
            const isPremoveSq = premove?.from === sq || premove?.to === sq;
            const isLegalTarget = legalTargets.has(sq);
            const isAttackedRoyal = parsed.attackedRoyalSquares.includes(sq);
            const isBeingDragged = drag?.active && drag.from === sq;

            const baseBg = isLight ? lightSq.squareFill : darkSq.squareFill;
            const coordColor = isLight ? lightSq.squareCoord : darkSq.squareCoord;

            const brilliantDist = brilliantGeo
              ? Math.hypot(rowIdx - brilliantGeo.toRow, colIdx - brilliantGeo.toCol)
              : 0;
            const waveDelayMs = brilliantGeo
              ? Math.round(525 + brilliantDist * brilliantGeo.stepMs)
              : 0;

            return (
              <div
                key={sq}
                role="gridcell"
                data-square={sq}
                onClick={() => handleSquareClick(sq)}
                onPointerDown={(e) => {
                  if (piece) handlePiecePointerDown(e, sq, piece.type, piece.color, piece.fourWayColor);
                }}
                className={`relative flex items-center justify-center ${
                  isLegalTarget
                    ? 'cursor-pointer'
                    : piece &&
                        canSelectPiece(piece) &&
                        isLiveView &&
                        !isGameOver &&
                        (isPlayerTurn || allowPremoves)
                      ? 'cursor-grab active:cursor-grabbing'
                      : 'cursor-default'
                }`}
                style={{ backgroundColor: baseBg }}
              >
                {isSelected ? (
                  <div className="absolute inset-0 bg-[#F4D03F]/45 ring-2 ring-inset ring-[#F9E79F]/85 pointer-events-none" />
                ) : isBrilliantMove && isLastTo ? (
                  <div className="absolute inset-0 bg-[#26C6BE]/68 pointer-events-none" />
                ) : isBrilliantMove && isLastFrom ? (
                  <div className="absolute inset-0 bg-[#1BADA6]/48 pointer-events-none" />
                ) : isLastFrom || isLastTo ? (
                  <div className="absolute inset-0 bg-[#E5C13D]/35 pointer-events-none" />
                ) : null}

                {isPremoveSq && (
                  <div className="absolute inset-0 bg-[#D14343]/50 pointer-events-none" />
                )}

                {isAttackedRoyal && (
                  <div
                    className="absolute inset-0 pointer-events-none"
                    style={{
                      background:
                        'radial-gradient(circle, rgba(220,38,38,0.85) 0%, rgba(220,38,38,0.45) 52%, transparent 78%)',
                    }}
                  />
                )}

                {colIdx === 0 && (
                  <span
                    className={`absolute font-mono-tabular font-semibold leading-none pointer-events-none z-[2] ${
                      isBig
                        ? 'top-0 left-0.5 text-[7px] sm:text-[8px]'
                        : parsed.size === 4
                          ? 'top-0.5 left-1 text-xs'
                          : 'top-0.5 left-1 text-[10px] sm:text-[11px]'
                    }`}
                    style={{ color: coordColor }}
                  >
                    {rank}
                  </span>
                )}

                {rowIdx === parsed.rows - 1 && (
                  <span
                    className={`absolute font-mono-tabular font-semibold leading-none pointer-events-none z-[2] ${
                      isBig
                        ? 'bottom-0 right-0.5 text-[7px] sm:text-[8px]'
                        : parsed.size === 4
                          ? 'bottom-0.5 right-1 text-xs'
                          : 'bottom-0.5 right-1 text-[10px] sm:text-[11px]'
                    }`}
                    style={{ color: coordColor }}
                  >
                    {file}
                  </span>
                )}

                {showLegalMoves && isLegalTarget && (
                  <div className="absolute inset-0 flex items-center justify-center pointer-events-none z-10">
                    {piece ? (
                      <div
                        className={`${
                          isBig
                            ? 'w-[90%] h-[90%] rounded-full border-[2px] sm:border-[3px]'
                            : 'w-[86%] h-[86%] rounded-full border-[5px] sm:border-[6px]'
                        } ${isPlayerTurn ? 'border-black/28' : 'border-[#C93B3B]/55'}`}
                      />
                    ) : (
                      <div
                        className={`w-[30%] h-[30%] rounded-full ${
                          selectedDropPiece
                            ? 'bg-[#C69C53]/80 ring-2 ring-[#F9E79F]/70'
                            : isPlayerTurn
                              ? 'bg-black/28 ring-1 ring-white/20'
                              : 'bg-[#C93B3B]/55'
                        }`}
                      />
                    )}
                  </div>
                )}

                {piece && (
                  <div
                    key={isLastTo && brilliantGeo ? `bpiece-${brilliantGeo.key}` : undefined}
                    className={`${isBig ? 'w-[92%] h-[92%]' : 'w-[86%] h-[86%]'} relative transition-opacity duration-100 ${
                      isLastTo && brilliantGeo
                        ? 'z-[25] brilliant-piece-slam'
                        : 'z-[5]'
                    } ${isBeingDragged ? 'opacity-25' : 'opacity-100'}`}
                    style={
                      isLastTo && brilliantGeo
                        ? ({
                            '--b-dx': `${brilliantGeo.dxPct}%`,
                            '--b-dy': `${brilliantGeo.dyPct}%`,
                          } as React.CSSProperties)
                        : undefined
                    }
                  >
                    <ChessPiece
                      type={piece.type}
                      color={piece.color}
                      fourWayColor={piece.fourWayColor}
                      colorId={pieceColorFor(piece.color)}
                      brightness={colorBrightness}
                      backrooms={variant === 'backrooms'}
                    />
                  </div>
                )}

                {/* Per-square dark spotlight veil that clears right as the teal shockwave hits */}
                {brilliantGeo && !isLastFrom && !isLastTo && (
                  <div
                    key={`bdim-${brilliantGeo.key}`}
                    className="absolute inset-0 z-[12] pointer-events-none brilliant-dim-in"
                  >
                    <div
                      className="w-full h-full bg-[#090B0E]/60 brilliant-dim-out"
                      style={{ animationDelay: `${waveDelayMs}ms` }}
                    />
                  </div>
                )}

                {/* Per-square radial Brilliant Teal shockwave flash */}
                {brilliantGeo && brilliantDist > 0.01 && (
                  <div
                    key={`bwave-${brilliantGeo.key}`}
                    className="absolute inset-0 z-[14] pointer-events-none brilliant-wave-flash"
                    style={{
                      animationDelay: `${waveDelayMs}ms`,
                      backgroundColor: isLight
                        ? 'rgba(72, 229, 221, 0.72)'
                        : 'rgba(27, 173, 166, 0.78)',
                    }}
                  />
                )}

                {showMoveRatings && isLastTo && lastMove?.classification && (
                  <div
                    key={brilliantGeo ? `bbadge-${brilliantGeo.key}` : undefined}
                    className={`absolute pointer-events-none ${
                      isBig ? 'top-0 right-0 scale-[0.62] origin-top-right' : 'top-0.5 right-0.5'
                    } ${brilliantGeo ? 'z-[28] brilliant-badge-pop' : 'z-20'}`}
                  >
                    <MoveBadge classification={lastMove.classification} size="board" />
                  </div>
                )}
              </div>
            );
          }),
        )}
      </div>

      {/* Floating BRILLIANT !! Callout Banner */}
      {brilliantGeo && (
        <div
          key={`bbanner-${brilliantGeo.key}`}
          className="absolute z-[32] pointer-events-none brilliant-banner-life flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#1BADA6] text-white shadow-[0_6px_24px_rgba(27,173,166,0.75),0_2px_8px_rgba(0,0,0,0.45)] border border-[#8BF7F0]/60 whitespace-nowrap"
          style={{
            left: `${Math.max(18, Math.min(82, (brilliantGeo.toCol + 0.5) * colPct))}%`,
            top:
              brilliantGeo.toRow === 0
                ? `${(brilliantGeo.toRow + 1) * rowPct + 1.5}%`
                : `${Math.max(1.5, brilliantGeo.toRow * rowPct - (isWide ? 9.5 : 5.2))}%`,
          }}
        >
          <span className="font-mono-tabular text-[11px] sm:text-xs font-extrabold tracking-[0.12em] leading-none drop-shadow-[0_1px_1px_rgba(0,0,0,0.3)]">
            BRILLIANT
          </span>
          <span className="inline-flex items-center justify-center px-1 py-0.5 rounded-[3px] border border-white/85 bg-white/15 font-mono-tabular text-[10px] font-black leading-none tracking-tighter">
            !!
          </span>
        </div>
      )}

      {/* Inline Promotion Picker (8x8 Pawn Q/R/B/N, Tiny House U/W/F, or Bishop Ascension Q/R) */}
      {pendingPromo && promoPosition && (
        <div
          className="absolute inset-0 z-30 bg-black/45"
          onClick={() => setPendingPromo(null)}
        >
          <div
            className="absolute bg-[#201E1B] border border-[#C69C53]/60 rounded-lg shadow-2xl overflow-hidden flex flex-col"
            style={{
              width: `${colPct}%`,
              minWidth: isBig ? '36px' : undefined,
              left:
                isBig && promoPosition.col >= parsed.cols - 1
                  ? undefined
                  : `${promoPosition.col * colPct}%`,
              right: isBig && promoPosition.col >= parsed.cols - 1 ? 0 : undefined,
              top: promoPosition.isTop ? 0 : undefined,
              bottom: promoPosition.isTop ? undefined : 0,
            }}
            onClick={(e) => e.stopPropagation()}
          >
            {(promoPosition.isTop ? pendingPromo.options : [...pendingPromo.options].reverse()).map((p) => (
              <button
                key={p}
                type="button"
                aria-label={`Promote to ${p}`}
                onClick={() => {
                  const { from, to } = pendingPromo;
                  setPendingPromo(null);
                  onPlayerMove(from, to, p);
                }}
                className="aspect-square w-full p-1.5 hover:bg-[#34302B] transition-colors flex items-center justify-center"
              >
                <ChessPiece
                  type={p}
                  color={pendingPromo.pieceColor}
                  fourWayColor={pendingPromo.fourWayColor}
                  colorId={pieceColorFor(pendingPromo.pieceColor)}
                  brightness={colorBrightness}
                  backrooms={variant === 'backrooms'}
                />
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Floating dragged piece */}
      {drag?.active && (
        <div
          className={`fixed z-50 pointer-events-none ${
            isBig ? 'w-10 h-10 sm:w-12 sm:h-12' : 'w-16 h-16'
          } -translate-x-1/2 -translate-y-1/2 scale-110`}
          style={{ left: drag.x, top: drag.y }}
        >
          <ChessPiece
            type={drag.piece}
            color={drag.color}
            fourWayColor={drag.fourWayColor}
            colorId={pieceColorFor(drag.color)}
            brightness={colorBrightness}
            backrooms={variant === 'backrooms'}
          />
        </div>
      )}
    </div>
  );
}
