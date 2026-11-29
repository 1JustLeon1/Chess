import type { Color } from 'chess.js';
import { getAdjustedChessColor } from '../data/colors';
import type { AnyPieceSymbol, ChessColorId } from '../types/chess';

interface ChessPieceProps {
  type: AnyPieceSymbol;
  color: Color;
  colorId?: ChessColorId;
  brightness?: number;
  className?: string;
}

/**
 * Tournament-standard Staunton vector chess pieces (8x8 + Tiny House fairy pieces:
 * Wazir 'w', Fers 'f', Xiangqi Horse 'u') supporting all 21 custom piece colors
 * with calibrated strokes, brightness adjustment, inner detail lines, and subtle halo contrast.
 */
export function ChessPiece({
  type,
  color,
  colorId,
  brightness = 100,
  className = 'w-full h-full',
}: ChessPieceProps) {
  const palette = getAdjustedChessColor(colorId, color === 'w' ? 'white' : 'black', brightness);
  const fill = palette.pieceFill;
  const stroke = palette.pieceStroke;
  const detail = palette.pieceDetail;
  const shade = palette.pieceShade;

  const shadowClass = palette.needsLightHalo
    ? 'drop-shadow-[0_0_1.3px_rgba(248,244,236,0.55)] drop-shadow-[0_1.5px_1.5px_rgba(0,0,0,0.45)]'
    : 'drop-shadow-[0_1.5px_1.5px_rgba(0,0,0,0.34)]';

  return (
    <svg
      viewBox="0 0 45 45"
      className={`${className} select-none pointer-events-none ${shadowClass}`}
      aria-hidden="true"
    >
      {type === 'p' && (
        <g fill={fill} stroke={stroke} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
          <path d="M22.5 9c-2.21 0-4 1.79-4 4 0 .89.29 1.71.78 2.38C17.33 16.5 16 18.59 16 21c0 2.03.94 3.84 2.41 5.03-3 1.06-7.41 5.55-7.41 13.47h23c0-7.92-4.41-12.41-7.41-13.47 1.47-1.19 2.41-3 2.41-5.03 0-2.41-1.33-4.5-3.28-5.62.49-.67.78-1.49.78-2.38 0-2.21-1.79-4-4-4z" />
          <path d="M13 37.5h19" stroke={detail} strokeWidth="1.25" opacity="0.7" />
        </g>
      )}

      {type === 'r' && (
        <g fill={fill} stroke={stroke} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
          <path d="M9 39h27v-3H9v3zM12 36v-4h21v4H12zM11 14V9h4v2h5V9h5v2h5V9h4v5" />
          <path d="M34 14l-3 3H14l-3-3" />
          <path d="M31 17v12.5H14V17" />
          <path d="M31 29.5l1.5 2.5h-20l1.5-2.5" />
          <path d="M11 14h23" fill="none" stroke={detail} strokeWidth="1.25" opacity="0.75" />
          <path d="M14 29.5h17" fill="none" stroke={detail} strokeWidth="1.15" opacity="0.7" />
          <path d="M14 17h17" fill="none" stroke={detail} strokeWidth="1.15" opacity="0.7" />
        </g>
      )}

      {type === 'n' && (
        <g fill={fill} stroke={stroke} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
          <path d="M22 10c10.5 1 16.5 8 16 29H15c0-9 10-6.5 8-21" />
          <path d="M24 18c.38 2.91-5.55 7.37-8 9-3 2-2.82 4.34-5 4-1.042-.94 1.41-3.04 0-3-1 0 .19 1.23-1 2-1 0-4.003 1-4-4 0-2 6-12 6-12s1.89-1.9 2-3.5c-.73-.994-.5-2-.5-3 1-1 3 2.5 3 2.5h2s.78-1.992 2.5-3c1 0 1 3 1 3" />
          <circle cx="9.5" cy="25.5" r="0.65" fill={detail} stroke={detail} />
          <ellipse
            cx="15"
            cy="15.5"
            rx="0.9"
            ry="1.5"
            transform="rotate(30 15 15.5)"
            fill={detail}
            stroke={detail}
          />
          <path
            d="M24.55 10.4l-.45 1.45.5.15c3.15 1 5.65 2.49 7.9 6.75S35.75 29.06 35.25 39l-.05.5h2.25l.05-.5c.5-10.06-.88-16.85-3.25-21.34-2.37-4.49-5.79-6.64-9.19-7.16l-.51-.1z"
            fill={shade}
            stroke="none"
            opacity="0.75"
          />
        </g>
      )}

      {type === 'b' && (
        <g fill={fill} stroke={stroke} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
          <path d="M9 36c3.39-.97 10.11.43 13.5-2 3.39 2.43 10.11 1.03 13.5 2 0 0 1.65.54 3 2-.68.97-1.65.99-3 .5-3.39-.97-10.11.46-13.5-1-3.39 1.46-10.11.03-13.5 1-1.354.49-2.323.47-3-.5 1.354-1.94 3-2 3-2z" />
          <path d="M15 32c2.5 2.5 12.5 2.5 15 0 .5-1.5 0-2 0-2 0-2.5-2.5-4-2.5-4 5.5-1.5 6-11.5-5-15.5-11 4-10.5 14-5 15.5 0 0-2.5 1.5-2.5 4 0 0-.5.5 0 2z" />
          <circle cx="22.5" cy="8" r="2.5" />
          <path
            d="M17.5 26h10M15 30h15m-7.5-14.5v5M20 18h5"
            fill="none"
            stroke={detail}
            strokeWidth="1.35"
          />
        </g>
      )}

      {type === 'q' && (
        <g fill={fill} stroke={stroke} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="6" cy="12" r="2.3" />
          <circle cx="14" cy="9" r="2.3" />
          <circle cx="22.5" cy="8" r="2.3" />
          <circle cx="31" cy="9" r="2.3" />
          <circle cx="39" cy="12" r="2.3" />
          <path d="M9 26c8.5-1.5 21-1.5 27 0l2.5-12.5L31 25l-.3-14.1-5.2 13.6-3-14.5-3 14.5-5.2-13.6L14 25 6.5 13.5 9 26z" />
          <path d="M9 26c0 2 1.5 2 2.5 4 1 1.5 1 1 .5 3.5-1.5 1-1.5 2.5-1.5 2.5-1.5 1.5.5 2.5.5 2.5 6.5 1 16.5 1 23 0 0 0 1.5-1 0-2.5 0 0 .5-1.5-1-2.5-.5-2.5-.5-2 .5-3.5 1-2 2.5-2 2.5-4-8.5-1.5-18.5-1.5-27 0z" />
          <path d="M11.5 30c3.5-1 18.5-1 22 0M12 33.5c6-1 15-1 21 0" fill="none" stroke={detail} strokeWidth="1.25" opacity="0.8" />
        </g>
      )}

      {type === 'k' && (
        <g fill={fill} stroke={stroke} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
          <path d="M22.5 11.63V6M20 8h5" fill="none" strokeWidth="1.8" />
          <path d="M22.5 25s4.5-7.5 3-10.5c0 0-1-2.5-3-2.5s-3 2.5-3 2.5c-1.5 3 3 10.5 3 10.5" />
          <path d="M11.5 37c5.5 3.5 15.5 3.5 21 0v-7s9-4.5 6-10.5c-4-6.5-13.5-3.5-16 4V27v-3.5c-3.5-7.5-13-10.5-16-4-3 6 5 10 5 10V37z" />
          <path d="M11.5 30c5.5-3 15.5-3 21 0M11.5 33.5c5.5-3 15.5-3 21 0M11.5 37c5.5-3 15.5-3 21 0" fill="none" stroke={detail} strokeWidth="1.25" opacity="0.8" />
        </g>
      )}

      {/* Tiny House Fairy Piece: Wazir ('w') — 1-step orthogonal citadel */}
      {type === 'w' && (
        <g fill={fill} stroke={stroke} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
          <path d="M10 39h25v-3.5H10V39z" />
          <path d="M13 35.5L15.5 28h14L32 35.5H13z" />
          <path d="M19 9h7v6h6v7h-6v6h-7v-6h-6v-7h6V9z" />
          <path d="M22.5 13v11M17 18.5h11" fill="none" stroke={detail} strokeWidth="1.4" opacity="0.85" />
          <path d="M15 32.5h15" fill="none" stroke={detail} strokeWidth="1.2" opacity="0.7" />
        </g>
      )}

      {/* Tiny House Fairy Piece: Fers ('f') — 1-step diagonal counselor diamond */}
      {type === 'f' && (
        <g fill={fill} stroke={stroke} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
          <path d="M10.5 39h24v-3.5h-24V39z" />
          <path d="M14 35.5c2-4 3-7 4-9h9c1 2 2 5 4 9H14z" />
          <path d="M22.5 7.5L32.5 17.5L22.5 27.5L12.5 17.5Z" />
          <path d="M18.5 13.5l8 8M26.5 13.5l-8 8" fill="none" stroke={detail} strokeWidth="1.4" opacity="0.85" />
          <circle cx="22.5" cy="17.5" r="2.2" fill={detail} stroke="none" opacity="0.8" />
          <path d="M15.5 33h14" fill="none" stroke={detail} strokeWidth="1.2" opacity="0.7" />
        </g>
      )}

      {/* Tiny House Fairy Piece: Xiangqi Horse ('u') — blockable orthogonal+diagonal charger */}
      {type === 'u' && (
        <g fill={fill} stroke={stroke} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
          <path d="M10 39h25v-3.5H10V39z" />
          <path d="M14 35.5c1-7 4.5-10.5 7-13.5-2.5 1-6.5 2.5-8.5 1-1.8-1.4-1.5-4.8.8-7.5 2.4-2.8 5.8-5.5 8.5-7 1.2 1.8 1.5 3.3 1.5 3.3 5.5 1.2 9.7 5.5 10.7 13.7.4 3.5.3 6.7-.5 10H14z" />
          <circle cx="17.5" cy="16.5" r="1.1" fill={detail} stroke={detail} />
          <path d="M25 14c3.5 2.5 5.5 7 5.8 15.5" fill="none" stroke={detail} strokeWidth="1.35" opacity="0.8" />
          <path d="M13.5 35.5h19" fill="none" stroke={detail} strokeWidth="1.2" opacity="0.75" />
        </g>
      )}
    </svg>
  );
}
