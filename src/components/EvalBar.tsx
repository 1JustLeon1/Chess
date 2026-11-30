import type { Color } from 'chess.js';
import { getEvalBarColors, getFourWayPiecePalette } from '../data/colors';
import type { ChessColorId, EvalScore, FourWayColor } from '../types/chess';

interface EvalBarProps {
  evalScore: EvalScore;
  orientation: Color;
  gameOverWinner?: Color | 'draw' | null;
  whitePieceColor?: ChessColorId;
  blackPieceColor?: ChessColorId;
  whiteSquareColor?: ChessColorId;
  blackSquareColor?: ChessColorId;
  colorBrightness?: number;
}

/**
 * Smooth vertical evaluation bar showing White vs Black advantage,
 * or 4-player strength distribution in 4-Way Chess (White / Light Grey / Dark Grey / Black).
 */
export function EvalBar({
  evalScore,
  orientation,
  gameOverWinner,
  whitePieceColor = 'white',
  blackPieceColor = 'black',
  whiteSquareColor = 'white',
  blackSquareColor = 'black',
  colorBrightness = 100,
}: EvalBarProps) {
  if (evalScore.fourWayShares) {
    const order: FourWayColor[] = ['b', 'd', 'l', 'w'];
    const shares = evalScore.fourWayShares;
    return (
      <div
        className="relative w-7 sm:w-8 h-full rounded-md overflow-hidden select-none shrink-0 border border-[#E8E4DC]/16 flex flex-col bg-[#1B1916]"
        role="meter"
        aria-label="4-Way Chess player strength bar"
      >
        {order.map((seat) => {
          const pct = Math.max(0, shares[seat] ?? 0);
          const pal = getFourWayPiecePalette(seat, colorBrightness);
          const textCol = seat === 'w' || seat === 'l' ? '#181613' : '#FAF8F2';
          return (
            <div
              key={seat}
              className="w-full relative flex items-center justify-center overflow-hidden transition-[height] duration-500 ease-out"
              style={{
                height: `${pct}%`,
                backgroundColor: pal.pieceFill,
              }}
              title={`${pal.label}: ${pct}%`}
            >
              {pct >= 12 && (
                <span
                  className="font-mono-tabular text-[9px] font-bold leading-none pointer-events-none"
                  style={{ color: textCol }}
                >
                  {pct}
                </span>
              )}
            </div>
          );
        })}
      </div>
    );
  }

  const palette = getEvalBarColors({
    whitePieceColor,
    blackPieceColor,
    whiteSquareColor,
    blackSquareColor,
    colorBrightness,
  });

  // Calculate White fill percentage (0..100) using smooth sigmoid curve
  let whitePct = 50;
  let label = '0.0';
  let whiteWinning = evalScore.cp >= 0;

  if (gameOverWinner === 'w') {
    whitePct = 100;
    label = '1-0';
    whiteWinning = true;
  } else if (gameOverWinner === 'b') {
    whitePct = 0;
    label = '0-1';
    whiteWinning = false;
  } else if (gameOverWinner === 'draw') {
    whitePct = 50;
    label = '½-½';
    whiteWinning = true;
  } else if (evalScore.mate !== null) {
    if (evalScore.mate > 0 || (evalScore.mate === 0 && evalScore.cp > 0)) {
      whitePct = 100;
      label = evalScore.mate === 0 ? '1-0' : `M${evalScore.mate}`;
      whiteWinning = true;
    } else {
      whitePct = 0;
      label = evalScore.mate === 0 ? '0-1' : `M${Math.abs(evalScore.mate)}`;
      whiteWinning = false;
    }
  } else {
    const pawns = evalScore.cp / 100;
    // Smooth Chess.com-style sigmoid mapping (+4 pawns -> ~85%, +8 -> ~94%)
    const clamped = Math.max(-14, Math.min(14, pawns));
    whitePct = Math.max(4, Math.min(96, 50 + 50 * (2 / (1 + Math.exp(-0.42 * clamped)) - 1)));
    const absPawns = Math.abs(pawns);
    label = absPawns < 0.05 ? '0.0' : absPawns >= 10 ? absPawns.toFixed(0) : absPawns.toFixed(1);
    whiteWinning = evalScore.cp >= 0;
  }

  // If board orientation is White, White is at the bottom; if Black, White is at the top.
  const bottomPct = orientation === 'w' ? whitePct : 100 - whitePct;
  const bottomIsWhite = orientation === 'w';
  const showLabelAtBottom = (orientation === 'w' && whiteWinning) || (orientation === 'b' && !whiteWinning);

  const topFill = bottomIsWhite ? palette.blackFill : palette.whiteFill;
  const bottomFill = bottomIsWhite ? palette.whiteFill : palette.blackFill;
  const labelIsOnWhite =
    (showLabelAtBottom && bottomIsWhite) || (!showLabelAtBottom && !bottomIsWhite);
  const labelColor = labelIsOnWhite ? palette.whiteText : palette.blackText;

  return (
    <div
      className="relative w-7 sm:w-8 h-full rounded-md overflow-hidden select-none shrink-0 border border-[#E8E4DC]/16"
      style={{ backgroundColor: topFill }}
      role="meter"
      aria-label="Move evaluation bar"
      aria-valuemin={-1000}
      aria-valuemax={1000}
      aria-valuenow={Math.max(-1000, Math.min(1000, evalScore.cp))}
    >
      {/* Top half fill */}
      <div
        className="absolute inset-0 transition-colors duration-200"
        style={{ backgroundColor: topFill }}
      />

      {/* Bottom animated fill using compositor-friendly transform scaleY */}
      <div
        className="absolute inset-0 origin-bottom transition-[transform,background-color] duration-500 ease-[cubic-bezier(0.16,1,0.3,1)]"
        style={{
          backgroundColor: bottomFill,
          transform: `scaleY(${bottomPct / 100})`,
        }}
      />

      {/* Exact midpoint hairline */}
      <div className="absolute left-0 right-0 top-1/2 h-px bg-[#C69C53]/65 pointer-events-none" />

      {/* Evaluation numeric readout */}
      <span
        className={`absolute left-0 right-0 text-center font-mono-tabular text-[10px] font-bold tracking-tight pointer-events-none px-0.5 ${
          showLabelAtBottom ? 'bottom-1.5' : 'top-1.5'
        }`}
        style={{ color: labelColor }}
      >
        {label}
      </span>
    </div>
  );
}

