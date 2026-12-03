import type { Color } from 'chess.js';
import type {
  AnyPieceSymbol,
  BoardSquare,
  ChessColorId,
  ChessVariant,
  CustomEditorTool,
  FourWayColor,
  MoveClassification,
} from '../types/chess';
import { ChessPiece } from './ChessPiece';
import { MoveBadge } from './MoveBadge';
import type { BoardPieceSummary, BrilliantGeometry, MoveSlideItem } from './board/boardGeometry';

export interface BoardSquareCellProps {
  sq: BoardSquare;
  file: string;
  rank: string;
  rowIdx: number;
  colIdx: number;
  rows: number;
  boardSize: number;
  isLight: boolean;
  isBig: boolean;
  baseBg: string;
  coordColor: string;
  piece: { type: AnyPieceSymbol; color: Color; fourWayColor?: FourWayColor } | undefined;
  pieceColorId: ChessColorId;
  colorBrightness: number;
  variant: ChessVariant;
  editorMode: boolean;
  editorTool?: CustomEditorTool;
  isSelected: boolean;
  isLastFrom: boolean;
  isLastTo: boolean;
  isPremoveSq: boolean;
  isLegalTarget: boolean;
  isAttackedRoyal: boolean;
  isBeingDragged: boolean;
  isBrilliantMove: boolean;
  isPlayerTurn: boolean;
  isLiveView: boolean;
  isGameOver: boolean;
  allowPremoves: boolean;
  showLegalMoves: boolean;
  showMoveRatings: boolean;
  selectedDropPiece: AnyPieceSymbol | null;
  canSelect: boolean;
  lastMoveClassification?: MoveClassification;
  lastMoveKey?: string;
  moveSlide?: MoveSlideItem;
  capturedGhost?: {
    key: string;
    piece: BoardPieceSummary;
    colorId: ChessColorId;
  } | null;
  brilliantGeo: BrilliantGeometry | null;
  onSquareClick: (sq: BoardSquare) => void;
  onEditorSquarePointerDown: (e: React.PointerEvent, sq: BoardSquare) => void;
  onEditorSquarePointerEnter: (sq: BoardSquare) => void;
  onPiecePointerDown: (
    e: React.PointerEvent,
    sq: BoardSquare,
    piece: AnyPieceSymbol,
    color: Color,
    fourWayColor?: FourWayColor,
  ) => void;
}

export function BoardSquareCell({
  sq,
  file,
  rank,
  rowIdx,
  colIdx,
  rows,
  boardSize,
  isLight,
  isBig,
  baseBg,
  coordColor,
  piece,
  pieceColorId,
  colorBrightness,
  variant,
  editorMode,
  editorTool,
  isSelected,
  isLastFrom,
  isLastTo,
  isPremoveSq,
  isLegalTarget,
  isAttackedRoyal,
  isBeingDragged,
  isBrilliantMove,
  isPlayerTurn,
  isLiveView,
  isGameOver,
  allowPremoves,
  showLegalMoves,
  showMoveRatings,
  selectedDropPiece,
  canSelect,
  lastMoveClassification,
  lastMoveKey,
  moveSlide,
  capturedGhost,
  brilliantGeo,
  onSquareClick,
  onEditorSquarePointerDown,
  onEditorSquarePointerEnter,
  onPiecePointerDown,
}: BoardSquareCellProps) {
  const brilliantDist = brilliantGeo
    ? Math.hypot(rowIdx - brilliantGeo.toRow, colIdx - brilliantGeo.toCol)
    : 0;
  const waveDelayMs = brilliantGeo
    ? Math.round(525 + brilliantDist * brilliantGeo.stepMs)
    : 0;

  return (
    <div
      role="gridcell"
      data-square={sq}
      onClick={() => onSquareClick(sq)}
      onPointerDown={(e) => {
        if (editorMode) {
          onEditorSquarePointerDown(e, sq);
        }
        if (piece) onPiecePointerDown(e, sq, piece.type, piece.color, piece.fourWayColor);
      }}
      onPointerEnter={() => {
        if (editorMode) onEditorSquarePointerEnter(sq);
      }}
      className={`relative flex items-center justify-center ${
        isLastTo && brilliantGeo ? 'z-[30]' : moveSlide ? 'z-[20]' : ''
      } ${
        editorMode
          ? editorTool?.kind === 'move'
            ? piece
              ? 'cursor-grab active:cursor-grabbing'
              : 'cursor-default'
            : 'cursor-crosshair hover:brightness-110'
          : isLegalTarget
            ? 'cursor-pointer'
            : piece &&
                canSelect &&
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
        <div className="absolute inset-0 bg-[#E5C13D]/35 transition-colors duration-150 pointer-events-none" />
      ) : null}

      {isLastTo && moveSlide && !brilliantGeo && (
        <div
          key={`land-${moveSlide.key}`}
          className="absolute inset-0 pointer-events-none square-land-flash z-[1]"
          style={{
            background: moveSlide.isCapture
              ? 'radial-gradient(circle, rgba(255,224,130,0.55) 0%, rgba(229,193,61,0.18) 65%, transparent 100%)'
              : 'radial-gradient(circle, rgba(255,244,196,0.42) 0%, transparent 72%)',
          }}
        />
      )}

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
              : boardSize === 4
                ? 'top-0.5 left-1 text-xs'
                : 'top-0.5 left-1 text-[10px] sm:text-[11px]'
          }`}
          style={{ color: coordColor }}
        >
          {rank}
        </span>
      )}

      {rowIdx === rows - 1 && (
        <span
          className={`absolute font-mono-tabular font-semibold leading-none pointer-events-none z-[2] ${
            isBig
              ? 'bottom-0 right-0.5 text-[7px] sm:text-[8px]'
              : boardSize === 4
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

      {capturedGhost && !brilliantGeo && (
        <>
          <div
            key={`ghost-${capturedGhost.key}`}
            className={`${isBig ? 'w-[92%] h-[92%]' : 'w-[86%] h-[86%]'} absolute pointer-events-none z-[4] captured-piece-pop`}
          >
            <ChessPiece
              type={capturedGhost.piece.type}
              color={capturedGhost.piece.color}
              fourWayColor={capturedGhost.piece.fourWayColor}
              colorId={capturedGhost.colorId}
              brightness={colorBrightness}
              backrooms={variant === 'backrooms'}
            />
          </div>
          <div
            key={`cring-${capturedGhost.key}`}
            className="absolute w-[84%] h-[84%] rounded-full border-2 border-[#F7DC6F]/80 pointer-events-none z-[16] capture-ring-burst"
          />
        </>
      )}

      {piece && (
        <div
          key={
            isLastTo && brilliantGeo
              ? `bpiece-${brilliantGeo.key}`
              : moveSlide && !brilliantGeo
                ? `mslide-${moveSlide.key}`
                : undefined
          }
          className={`${isBig ? 'w-[92%] h-[92%]' : 'w-[86%] h-[86%]'} relative transition-opacity duration-100 ${
            isLastTo && brilliantGeo
              ? 'z-[25] brilliant-piece-slam'
              : moveSlide && !brilliantGeo
                ? moveSlide.isDrop
                  ? 'z-[18] piece-drop-pop'
                  : moveSlide.isDragSnap
                    ? 'z-[18] piece-drag-snap'
                    : moveSlide.isCapture
                      ? 'z-[18] piece-capture-glide'
                      : 'z-[18] piece-glide'
                : 'z-[5]'
          } ${isBeingDragged ? 'opacity-25' : 'opacity-100'}`}
          style={
            isLastTo && brilliantGeo
              ? ({
                  '--b-dx': `${brilliantGeo.dxPct}%`,
                  '--b-dy': `${brilliantGeo.dyPct}%`,
                } as React.CSSProperties)
              : moveSlide && !brilliantGeo && !moveSlide.isDrop && !moveSlide.isDragSnap
                ? ({
                    '--m-dx': `${moveSlide.dxPct}%`,
                    '--m-dy': `${moveSlide.dyPct}%`,
                    '--m-dur': `${moveSlide.durationMs}ms`,
                  } as React.CSSProperties)
                : undefined
          }
        >
          <ChessPiece
            type={piece.type}
            color={piece.color}
            fourWayColor={piece.fourWayColor}
            colorId={pieceColorId}
            brightness={colorBrightness}
            backrooms={variant === 'backrooms'}
          />
        </div>
      )}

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

      {showMoveRatings && isLastTo && lastMoveClassification && (
        <div
          key={
            brilliantGeo
              ? `bbadge-${brilliantGeo.key}`
              : `mbadge-${lastMoveKey ?? sq}-${lastMoveClassification}`
          }
          className={`absolute pointer-events-none ${
            isBig ? 'top-0 right-0 scale-[0.62] origin-top-right' : 'top-0.5 right-0.5'
          } ${brilliantGeo ? 'z-[28] brilliant-badge-pop' : 'z-20 move-badge-pop'}`}
        >
          <MoveBadge classification={lastMoveClassification} size="board" />
        </div>
      )}
    </div>
  );
}
