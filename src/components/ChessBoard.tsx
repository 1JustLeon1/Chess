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
  CustomEditorTool,
  FourWayColor,
  GameModifierId,
  MoveClassification,
  Premove,
} from '../types/chess';
import {
  computeBrilliantGeometry,
  computeMoveAnimationPayload,
  computePromoPosition,
  fwDisplayToBoard,
  type BoardPieceSummary,
  type CapturedGhostItem,
  type DragState,
  type MoveSlideItem,
  type PendingPromotion,
} from './board/boardGeometry';
import { BoardOverlays } from './board/BoardOverlays';
import { BoardSquareCell } from './ChessBoard.1';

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
  editorMode?: boolean;
  editorTool?: CustomEditorTool;
  onEditorSquareAction?: (sq: BoardSquare, mode: 'click' | 'paint' | 'erase') => void;
  onEditorMovePiece?: (from: BoardSquare, to: BoardSquare | null) => void;
  onPlayerMove: (from: BoardSquare, to: BoardSquare, promotion?: AnyPieceSymbol) => void;
  onSetPremove: (pm: Premove | null) => void;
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
  editorMode = false,
  editorTool,
  onEditorSquareAction,
  onEditorMovePiece,
  onPlayerMove,
  onSetPremove,
}: ChessBoardProps) {
  const boardRef = useRef<HTMLDivElement>(null);
  const [selectedSquare, setSelectedSquare] = useState<BoardSquare | null>(null);
  const [pendingPromo, setPendingPromo] = useState<PendingPromotion | null>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  const editorPaintRef = useRef<{ active: boolean; mode: 'paint' | 'erase'; lastSq: string | null }>({
    active: false,
    mode: 'paint',
    lastSq: null,
  });
  const [brilliantAnim, setBrilliantAnim] = useState<{
    key: string;
    from: BoardSquare;
    to: BoardSquare;
  } | null>(null);
  const lastBrilliantKeyRef = useRef<string | null>(null);
  const [moveSlides, setMoveSlides] = useState<Map<BoardSquare, MoveSlideItem>>(() => new Map());
  const [capturedGhost, setCapturedGhost] = useState<CapturedGhostItem | null>(null);
  const prevPieceMapRef = useRef<Map<string, BoardPieceSummary> | null>(null);
  const lastAnimatedMoveKeyRef = useRef<string | null>(null);
  const lastDraggedMoveRef = useRef<{ from: BoardSquare; to: BoardSquare; ts: number } | null>(null);

  // Stop editor drag-painting on global pointerup/cancel
  useEffect(() => {
    if (!editorMode) {
      editorPaintRef.current.active = false;
      return;
    }
    const stopPaint = () => {
      editorPaintRef.current.active = false;
      editorPaintRef.current.lastSq = null;
    };
    window.addEventListener('pointerup', stopPaint);
    window.addEventListener('pointercancel', stopPaint);
    return () => {
      window.removeEventListener('pointerup', stopPaint);
      window.removeEventListener('pointercancel', stopPaint);
    };
  }, [editorMode]);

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
            if (editorMode) {
              onEditorMovePiece?.(drag.from, targetSq);
            } else {
              lastDraggedMoveRef.current = { from: drag.from, to: targetSq, ts: Date.now() };
              tryExecuteOrQueue(drag.from, targetSq);
            }
          }
        } else if (editorMode) {
          // Dropping a piece outside the board in editor mode deletes it cleanly
          onEditorMovePiece?.(drag.from, null);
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
    if (editorMode) return;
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
    if (editorMode) {
      if (e.button === 0 && editorTool?.kind === 'move') {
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
      }
      return;
    }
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

  const handleEditorSquarePointerDown = (e: React.PointerEvent, sq: BoardSquare) => {
    if (!editorMode) return;
    if (e.button === 2) {
      e.preventDefault();
      onEditorSquareAction?.(sq, 'erase');
      editorPaintRef.current = { active: true, mode: 'erase', lastSq: sq };
      return;
    }
    if (e.button !== 0) return;
    if (editorTool?.kind === 'move') return;

    const actionMode = editorTool?.kind === 'erase' ? 'erase' : 'click';
    onEditorSquareAction?.(sq, actionMode);
    editorPaintRef.current = {
      active: true,
      mode: editorTool?.kind === 'erase' ? 'erase' : 'paint',
      lastSq: sq,
    };
  };

  const handleEditorSquarePointerEnter = (sq: BoardSquare) => {
    if (!editorMode || !editorPaintRef.current.active) return;
    if (editorPaintRef.current.lastSq === sq) return;
    editorPaintRef.current.lastSq = sq;
    onEditorSquareAction?.(sq, editorPaintRef.current.mode);
  };

  const handleContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    if (editorMode) return;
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

  const promoPosition = useMemo(
    () =>
      computePromoPosition(
        pendingPromo,
        orientation,
        fourWayOrientation,
        isFourWay,
        parsed.files,
        parsed.ranks,
        parsed.cols,
        parsed.rows,
      ),
    [pendingPromo, orientation, fourWayOrientation, isFourWay, parsed.files, parsed.ranks, parsed.cols, parsed.rows],
  );

  const pieceColorFor = (c: Color): ChessColorId => (c === 'w' ? whitePieceColor : blackPieceColor);
  const colPct = 100 / parsed.cols;
  const rowPct = 100 / parsed.rows;

  const brilliantGeo = useMemo(
    () =>
      computeBrilliantGeometry(
        brilliantAnim,
        displayFiles,
        displayRanks,
        parsed.files,
        parsed.ranks,
        parsed.size,
        isBig,
        isFourWay,
        fourWayOrientation,
      ),
    [brilliantAnim, displayFiles, displayRanks, parsed.size, parsed.files, parsed.ranks, isBig, isFourWay, fourWayOrientation],
  );

  const isBrilliantMove = showMoveRatings && lastMove?.classification === 'brilliant';
  const lastMoveKey = lastMove ? `${lastMove.ply ?? ''}|${lastMove.from}|${lastMove.to}` : undefined;

  useEffect(() => {
    const prevPieces = prevPieceMapRef.current;
    prevPieceMapRef.current = pieceBySquare;

    if (editorMode || !lastMove?.to || !prevPieces) {
      if (!lastMove?.to || editorMode) {
        lastAnimatedMoveKeyRef.current = null;
        setMoveSlides(new Map());
        setCapturedGhost(null);
      }
      return;
    }

    const animKey = `${lastMove.ply ?? ''}|${lastMove.from}|${lastMove.to}|${fen}`;
    if (lastAnimatedMoveKeyRef.current === animKey) return;
    lastAnimatedMoveKeyRef.current = animKey;

    const dragInfo = lastDraggedMoveRef.current;
    const isDragSnap = Boolean(
      dragInfo &&
        dragInfo.from === lastMove.from &&
        dragInfo.to === lastMove.to &&
        Date.now() - dragInfo.ts < 650,
    );
    if (isDragSnap) {
      lastDraggedMoveRef.current = null;
    }

    const payload = computeMoveAnimationPayload({
      key: animKey,
      from: lastMove.from,
      to: lastMove.to,
      prevPieces,
      nextPieces: pieceBySquare,
      isDragSnap,
      displayFiles,
      displayRanks,
      files: parsed.files,
      ranks: parsed.ranks,
      isBig,
      isFourWay,
      fourWayOrientation,
    });

    setMoveSlides(payload.slides);
    setCapturedGhost(payload.capturedGhost);

    const timer = window.setTimeout(() => {
      setMoveSlides((cur) => (cur === payload.slides ? new Map() : cur));
      setCapturedGhost((cur) => (cur?.key === animKey ? null : cur));
    }, 340);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastMove?.ply, lastMove?.from, lastMove?.to, fen, editorMode]);

  return (
    <div
      ref={boardRef}
      onContextMenu={handleContextMenu}
      className={`relative ${isWide ? 'aspect-[2/1]' : 'aspect-square'} w-full rounded-lg overflow-hidden select-none touch-none ${
        editorMode
          ? 'border-2 border-[#C69C53]/80 shadow-[0_14px_38px_rgba(0,0,0,0.5)]'
          : isFourWay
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
            const isSelected = !editorMode && selectedSquare === sq;
            const isLastFrom = !editorMode && lastMove?.from === sq;
            const isLastTo = !editorMode && lastMove?.to === sq;
            const isPremoveSq = !editorMode && (premove?.from === sq || premove?.to === sq);
            const isLegalTarget = !editorMode && legalTargets.has(sq);
            const isAttackedRoyal = !editorMode && parsed.attackedRoyalSquares.includes(sq);
            const isBeingDragged = drag?.active && drag.from === sq;

            const baseBg = isLight ? lightSq.squareFill : darkSq.squareFill;
            const coordColor = isLight ? lightSq.squareCoord : darkSq.squareCoord;

            return (
              <BoardSquareCell
                key={sq}
                sq={sq}
                file={file}
                rank={rank}
                rowIdx={rowIdx}
                colIdx={colIdx}
                rows={parsed.rows}
                boardSize={parsed.size}
                isLight={isLight}
                isBig={isBig}
                baseBg={baseBg}
                coordColor={coordColor}
                piece={piece}
                pieceColorId={piece ? pieceColorFor(piece.color) : whitePieceColor}
                colorBrightness={colorBrightness}
                variant={variant}
                editorMode={editorMode}
                editorTool={editorTool}
                isSelected={isSelected}
                isLastFrom={isLastFrom}
                isLastTo={isLastTo}
                isPremoveSq={isPremoveSq}
                isLegalTarget={isLegalTarget}
                isAttackedRoyal={isAttackedRoyal}
                isBeingDragged={Boolean(isBeingDragged)}
                isBrilliantMove={isBrilliantMove}
                isPlayerTurn={isPlayerTurn}
                isLiveView={isLiveView}
                isGameOver={isGameOver}
                allowPremoves={allowPremoves}
                showLegalMoves={showLegalMoves}
                showMoveRatings={showMoveRatings}
                selectedDropPiece={selectedDropPiece}
                canSelect={piece ? canSelectPiece(piece) : false}
                lastMoveClassification={lastMove?.classification}
                lastMoveKey={lastMoveKey}
                moveSlide={moveSlides.get(sq)}
                capturedGhost={
                  capturedGhost && capturedGhost.sq === sq
                    ? {
                        key: capturedGhost.key,
                        piece: capturedGhost.piece,
                        colorId: pieceColorFor(capturedGhost.piece.color),
                      }
                    : null
                }
                brilliantGeo={brilliantGeo}
                onSquareClick={handleSquareClick}
                onEditorSquarePointerDown={handleEditorSquarePointerDown}
                onEditorSquarePointerEnter={handleEditorSquarePointerEnter}
                onPiecePointerDown={handlePiecePointerDown}
              />
            );
          }),
        )}
      </div>

      <BoardOverlays
        brilliantGeo={brilliantGeo}
        pendingPromo={pendingPromo}
        promoPosition={promoPosition}
        drag={drag}
        cols={parsed.cols}
        colPct={colPct}
        rowPct={rowPct}
        isBig={isBig}
        isWide={isWide}
        variant={variant}
        colorBrightness={colorBrightness}
        pieceColorFor={pieceColorFor}
        onCancelPromo={() => setPendingPromo(null)}
        onPickPromo={(from, to, p) => {
          setPendingPromo(null);
          onPlayerMove(from, to, p);
        }}
      />
    </div>
  );
}
