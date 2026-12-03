import type { Color } from 'chess.js';
import type { AnyPieceSymbol, BoardSquare, ChessColorId, ChessVariant } from '../../types/chess';
import { ChessPiece } from '../ChessPiece';
import type { BrilliantGeometry, DragState, PendingPromotion } from './boardGeometry';

interface BoardOverlaysProps {
  brilliantGeo: BrilliantGeometry | null;
  pendingPromo: PendingPromotion | null;
  promoPosition: { col: number; isTop: boolean } | null;
  drag: DragState | null;
  cols: number;
  colPct: number;
  rowPct: number;
  isBig: boolean;
  isWide: boolean;
  variant: ChessVariant;
  colorBrightness: number;
  pieceColorFor: (c: Color) => ChessColorId;
  onCancelPromo: () => void;
  onPickPromo: (from: BoardSquare, to: BoardSquare, promo: AnyPieceSymbol) => void;
}

export function BoardOverlays({
  brilliantGeo,
  pendingPromo,
  promoPosition,
  drag,
  cols,
  colPct,
  rowPct,
  isBig,
  isWide,
  variant,
  colorBrightness,
  pieceColorFor,
  onCancelPromo,
  onPickPromo,
}: BoardOverlaysProps) {
  return (
    <>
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

      {/* Inline Promotion Picker */}
      {pendingPromo && promoPosition && (
        <div className="absolute inset-0 z-30 bg-black/45" onClick={onCancelPromo}>
          <div
            className="absolute bg-[#201E1B] border border-[#C69C53]/60 rounded-lg shadow-2xl overflow-hidden flex flex-col"
            style={{
              width: `${colPct}%`,
              minWidth: isBig ? '36px' : undefined,
              left: isBig && promoPosition.col >= cols - 1 ? undefined : `${promoPosition.col * colPct}%`,
              right: isBig && promoPosition.col >= cols - 1 ? 0 : undefined,
              top: promoPosition.isTop ? 0 : undefined,
              bottom: promoPosition.isTop ? undefined : 0,
            }}
            onClick={(e) => e.stopPropagation()}
          >
            {(promoPosition.isTop ? pendingPromo.options : [...pendingPromo.options].reverse()).map(
              (p) => (
                <button
                  key={p}
                  type="button"
                  aria-label={`Promote to ${p}`}
                  onClick={() => onPickPromo(pendingPromo.from, pendingPromo.to, p)}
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
              ),
            )}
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
    </>
  );
}
