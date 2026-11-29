import { useEffect, useMemo, useRef, useState } from 'react';
import type { Color } from 'chess.js';
import { getAdjustedChessColor } from '../data/colors';
import {
  getVariantLegalMoves,
  getVariantPremoveTargets,
  parseVariantBoard,
} from '../engine/gameSession';
import type {
  AnyPieceSymbol,
  BoardSquare,
  ChessColorId,
  ChessVariant,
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
  playerColor: Color;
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
  lastMove: { from: BoardSquare; to: BoardSquare; classification?: MoveClassification } | null;
  premove: Premove | null;
  onPlayerMove: (from: BoardSquare, to: BoardSquare, promotion?: AnyPieceSymbol) => void;
  onSetPremove: (pm: Premove | null) => void;
}

interface DragState {
  from: BoardSquare;
  piece: AnyPieceSymbol;
  color: Color;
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
}

export function ChessBoard({
  fen,
  variant,
  modifiers = [],
  subMovesLeft = 1,
  orientation,
  playerColor,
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
    const map = new Map<string, { type: AnyPieceSymbol; color: Color }>();
    for (const row of parsed.grid) {
      for (const cell of row) {
        if (cell) map.set(cell.square, { type: cell.type, color: cell.color });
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
      return new Set(getVariantPremoveTargets(fen, variant, selectedSquare, playerColor, modifiers));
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
  ]);

  const canSelectColor = (color: Color) => color === playerColor || canControlOpponent;

  const tryExecuteOrQueue = (from: BoardSquare, to: BoardSquare): boolean => {
    if (!isLiveView || isGameOver || from === to) return false;

    if (isPlayerTurn) {
      const matches = allLegalMoves.filter(
        (m) => m.from === from && (m.to === to || m.castleKingTarget === to),
      );
      if (matches.length === 0) return false;

      // Only open promotion picker when there are 2+ distinct promotion choices
      // (auto-skips picker for no-promotion and random-promotion; shows Q/R for bishop-promotion)
      const promoOptions: AnyPieceSymbol[] = [];
      for (const m of matches) {
        if (m.promotion && !m.isRandomPromo && !promoOptions.includes(m.promotion)) {
          promoOptions.push(m.promotion);
        }
      }
      if (promoOptions.length > 1) {
        const pieceColor = pieceBySquare.get(from)?.color ?? playerColor;
        setPendingPromo({ from, to, options: promoOptions, pieceColor });
        setSelectedSquare(null);
        return true;
      }

      setSelectedSquare(null);
      onClearDropPiece?.();
      onPlayerMove(from, to, promoOptions[0]);
      return true;
    }

    if (allowPremoves) {
      const pmTargets = getVariantPremoveTargets(fen, variant, from, playerColor, modifiers);
      if (pmTargets.includes(to)) {
        const isDrop = from.startsWith('drop:');
        const movingPiece = isDrop ? undefined : pieceBySquare.get(from);
        const movingColor = movingPiece?.color ?? playerColor;
        const targetRank = to[1];
        const lastRankForMover = movingColor === 'w' ? (parsed.size === 4 ? '4' : '8') : '1';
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
        const size = parsed.size;
        if (relX >= 0 && relX <= rect.width && relY >= 0 && relY <= rect.height) {
          const col = Math.min(size - 1, Math.max(0, Math.floor((relX / rect.width) * size)));
          const row = Math.min(size - 1, Math.max(0, Math.floor((relY / rect.height) * size)));
          const fileIdx = orientation === 'w' ? col : size - 1 - col;
          const rankIdx = orientation === 'w' ? row : size - 1 - row;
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

    if (piece && canSelectColor(piece.color) && (isPlayerTurn || allowPremoves)) {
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
  ) => {
    if (e.button !== 0 || !isLiveView || isGameOver) return;
    if (!canSelectColor(color)) return;
    if (!isPlayerTurn && !allowPremoves) return;

    // If a source piece is already selected and `sq` is one of its legal targets
    // (Fischer castling onto Rook, Swap Castle onto adjacent Rook, or capturing an enemy piece under Puppet Master),
    // let handleSquareClick execute the move instead of starting a drag on `sq`!
    if (selectedSquare && selectedSquare !== sq && legalTargets.has(sq)) {
      return;
    }

    onClearDropPiece?.();
    setSelectedSquare(sq);
    setDrag({
      from: sq,
      piece,
      color,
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

  const promoPosition = useMemo(() => {
    if (!pendingPromo) return null;
    const fIdx = parsed.files.indexOf(pendingPromo.to[0]);
    const col = orientation === 'w' ? fIdx : parsed.size - 1 - fIdx;
    const topRank = parsed.size === 4 ? '4' : '8';
    const isTop =
      (orientation === 'w' && pendingPromo.to[1] === topRank) ||
      (orientation === 'b' && pendingPromo.to[1] === '1');
    return { col, isTop };
  }, [pendingPromo, orientation, parsed.files, parsed.size]);

  const pieceColorFor = (c: Color): ChessColorId => (c === 'w' ? whitePieceColor : blackPieceColor);
  const gridClass = parsed.size === 4 ? 'grid-cols-4 grid-rows-4' : 'grid-cols-8 grid-rows-8';
  const colPct = 100 / parsed.size;

  return (
    <div
      ref={boardRef}
      onContextMenu={handleContextMenu}
      className="relative aspect-square w-full rounded-lg overflow-hidden select-none touch-none border border-[#E8E4DC]/12 shadow-[0_14px_38px_rgba(0,0,0,0.5)]"
      role="grid"
      aria-label="Chessboard"
    >
      <div className={`grid ${gridClass} w-full h-full`}>
        {displayRanks.map((rank, rowIdx) =>
          displayFiles.map((file, colIdx) => {
            const sq = `${file}${rank}`;
            const fileNum = parsed.files.indexOf(file);
            const rankNum = parseInt(rank, 10);
            const isLight = (fileNum + rankNum) % 2 === 1;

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

            return (
              <div
                key={sq}
                role="gridcell"
                data-square={sq}
                onClick={() => handleSquareClick(sq)}
                onPointerDown={(e) => {
                  if (piece) handlePiecePointerDown(e, sq, piece.type, piece.color);
                }}
                className={`relative flex items-center justify-center ${
                  isLegalTarget
                    ? 'cursor-pointer'
                    : piece &&
                        canSelectColor(piece.color) &&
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
                    className={`absolute top-0.5 left-1 font-mono-tabular font-semibold leading-none pointer-events-none z-[2] ${
                      parsed.size === 4 ? 'text-xs' : 'text-[10px] sm:text-[11px]'
                    }`}
                    style={{ color: coordColor }}
                  >
                    {rank}
                  </span>
                )}

                {rowIdx === parsed.size - 1 && (
                  <span
                    className={`absolute bottom-0.5 right-1 font-mono-tabular font-semibold leading-none pointer-events-none z-[2] ${
                      parsed.size === 4 ? 'text-xs' : 'text-[10px] sm:text-[11px]'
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
                        className={`w-[86%] h-[86%] rounded-full border-[5px] sm:border-[6px] ${
                          isPlayerTurn ? 'border-black/28' : 'border-[#C93B3B]/55'
                        }`}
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
                    className={`w-[86%] h-[86%] relative z-[5] transition-opacity duration-100 ${
                      isBeingDragged ? 'opacity-25' : 'opacity-100'
                    }`}
                  >
                    <ChessPiece
                      type={piece.type}
                      color={piece.color}
                      colorId={pieceColorFor(piece.color)}
                      brightness={colorBrightness}
                    />
                  </div>
                )}

                {showMoveRatings && isLastTo && lastMove?.classification && (
                  <div className="absolute top-0.5 right-0.5 z-20 pointer-events-none">
                    <MoveBadge classification={lastMove.classification} size="board" />
                  </div>
                )}
              </div>
            );
          }),
        )}
      </div>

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
              left: `${promoPosition.col * colPct}%`,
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
                  colorId={pieceColorFor(pendingPromo.pieceColor)}
                  brightness={colorBrightness}
                />
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Floating dragged piece */}
      {drag?.active && (
        <div
          className="fixed z-50 pointer-events-none w-16 h-16 -translate-x-1/2 -translate-y-1/2 scale-110"
          style={{ left: drag.x, top: drag.y }}
        >
          <ChessPiece
            type={drag.piece}
            color={drag.color}
            colorId={pieceColorFor(drag.color)}
            brightness={colorBrightness}
          />
        </div>
      )}
    </div>
  );
}
