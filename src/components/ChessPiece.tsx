import type { Color } from 'chess.js';
import { getAdjustedChessColor, getFourWayPiecePalette } from '../data/colors';
import type { AnyPieceSymbol, ChessColorId, FourWayColor } from '../types/chess';

interface ChessPieceProps {
  type: AnyPieceSymbol;
  color: Color;
  fourWayColor?: FourWayColor;
  colorId?: ChessColorId;
  brightness?: number;
  backrooms?: boolean;
  className?: string;
}

/**
 * Tournament-standard Staunton vector chess pieces (8x8 + Tiny House fairy pieces:
 * Wazir 'w', Fers 'f', Xiangqi Horse 'u', uncanny Backrooms Chess pieces, and
 * 4-Way Chess White / Light Grey / Dark Grey / Black brightness-calibrated pieces).
 */
export function ChessPiece({
  type,
  color,
  fourWayColor,
  colorId,
  brightness = 100,
  backrooms = false,
  className = 'w-full h-full',
}: ChessPieceProps) {
  const palette = fourWayColor
    ? getFourWayPiecePalette(fourWayColor, brightness)
    : getAdjustedChessColor(colorId, color === 'w' ? 'white' : 'black', brightness);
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
      {/* Backrooms Chess: Uncanny / slightly off pieces */}
      {backrooms && type === 'p' && (
        <g fill={fill} stroke={stroke} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
          {/* Crooked, elongated base & collar with rear notch */}
          <path d="M11.5 39.5h22c0-7.2-3.9-11.2-6.8-12.5 1.3-1.2 2-2.9 1.6-4.7-.4-1.8-1.7-3.1-3.3-3.7-2.6-.9-5.8-.5-7.4 1.4-1.3 1.5-1.5 3.8-.3 5.5.4.6.9 1.1 1.4 1.5-2.9 1.3-7.2 5.2-7.2 12.5z" />
          {/* Primary head slightly off-center */}
          <circle cx="22.1" cy="16.4" r="3.9" />
          {/* Smaller uncanny second head fused slightly tilted above */}
          <circle cx="23.5" cy="9.6" r="2.8" />
          {/* Unblinking hollow eye staring forward */}
          <circle cx="22.1" cy="16.4" r="1.25" fill={detail} stroke="none" opacity="0.88" />
          <path d="M13.5 37h18" stroke={detail} strokeWidth="1.2" opacity="0.7" />
          <path d="M19 25.6l3.5 1.6 3.5-1.6" fill="none" stroke={detail} strokeWidth="1.15" opacity="0.75" />
        </g>
      )}

      {backrooms && type === 'r' && (
        <g fill={fill} stroke={stroke} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
          {/* Base slightly shifted */}
          <path d="M8.5 39h27.5l-.6-3H9.3l-.8 3z" />
          <path d="M12 36l.4-4h20.4l.4 4H12z" />
          {/* Crooked leaning tower body */}
          <path d="M14.2 17.5l-.8 12h18.4l-.8-12H14.2z" />
          <path d="M13.4 29.5L12 32h21l-1.2-2.5" />
          {/* Uneven 4-tooth battlements with protruding diagonal corner fangs */}
          <path d="M9.5 14l-1-4.5 4.8 2.2 1.2-3.2 4.2 2.4 2-3.4 3.6 3 2.8-2.8 3.2 3.1 5.2-2.1-1.2 5.3-3.1 3.5H14.2L9.5 14z" />
          {/* Eerie Backrooms vertical hallway doorway cutout */}
          <rect x="20.4" y="21.2" width="4.2" height="8.3" rx="0.6" fill={detail} stroke="none" opacity="0.72" />
          <path d="M10.5 14.3h23.6" fill="none" stroke={detail} strokeWidth="1.2" opacity="0.75" />
          <path d="M14 29.5h17.4" fill="none" stroke={detail} strokeWidth="1.1" opacity="0.65" />
        </g>
      )}

      {backrooms && type === 'n' && (
        <g fill={fill} stroke={stroke} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
          {/* Pedestal base */}
          <path d="M10.5 39h24v-3.5h-24V39z" />
          {/* Twin-necked body splitting into TWO horse heads facing opposite directions */}
          <path d="M13.5 35.5c.6-5.2 2.6-8.4 4.8-11.2-2.2.8-4.8 2.7-7.4 3.2-2.1.4-3.7-.7-3.4-2.5.2-1.1 1.4-1.3 1.4-2.2-1.3.1-3.1-.4-2.8-2.9.3-2.5 4.1-7.4 6.1-9.3.8-.8 1.2-2.3 1-3.4 1.3-.4 2.8 1.4 3.4 2.5 1.1-.4 2.4-.5 3.6.1.9.5 1.7 1.4 2.3 2.5.6-1.4 1.5-2.6 2.6-3.3 1.3-.8 2.7-.7 3.8-.2.6-1.2 2.1-2.8 3.4-2.3-.2 1.2.2 2.6 1 3.5 2 2 5.7 6.9 5.9 9.5.2 2.4-1.5 2.9-2.8 2.8 0 .9 1.2 1.1 1.4 2.2.3 1.8-1.3 2.9-3.4 2.5-2.6-.5-5.1-2.3-7.3-3.1 2.1 2.8 4.1 6.1 4.6 11.4H13.5z" />
          {/* Subtle central seam shading between the fused twin necks */}
          <path d="M22.5 13.8v12.4" fill="none" stroke={detail} strokeWidth="1.3" opacity="0.7" />
          {/* Left head eye & nostril */}
          <circle cx="13.8" cy="15.8" r="1.15" fill={detail} stroke="none" />
          <circle cx="8.9" cy="21.6" r="0.65" fill={detail} stroke="none" />
          {/* Right head eye & nostril (slightly higher, eerie asymmetry) */}
          <circle cx="31.3" cy="14.9" r="1.15" fill={detail} stroke="none" />
          <circle cx="36.2" cy="20.8" r="0.65" fill={detail} stroke="none" />
          <path d="M13 35.5h19" fill="none" stroke={detail} strokeWidth="1.2" opacity="0.75" />
        </g>
      )}

      {backrooms && type === 'b' && (
        <g fill={fill} stroke={stroke} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
          {/* Base ribbons */}
          <path d="M9 36.2c3.39-.97 10.11.43 13.5-2 3.39 2.43 10.11 1.03 13.5 2 0 0 1.65.54 3 2-.68.97-1.65.99-3 .5-3.39-.97-10.11.46-13.5-1-3.39 1.46-10.11.03-13.5 1-1.354.49-2.323.47-3-.5 1.354-1.94 3-2 3-2z" />
          {/* Lower half of miter cleanly sliced horizontally */}
          <path d="M15 32.2c2.5 2.4 12.5 2.4 15 0 .5-1.4 0-2 0-2 0-2.3-2.3-3.7-2.3-3.7 1.3-.7 2.2-1.8 2.6-3.3H14.7c.4 1.5 1.3 2.6 2.6 3.3 0 0-2.3 1.4-2.3 3.7 0 0-.5.6 0 2z" />
          {/* Upper half of miter FLOATING and glitched slightly to the right (void skip!) */}
          <path d="M16.6 19.6h15.2c.2-4.6-2-8.5-7.6-10.6-5.6 2.1-7.8 6-7.6 10.6z" />
          {/* Slightly off-center finial + tiny orbiting glitch dot */}
          <circle cx="24.2" cy="6.8" r="2.2" />
          <circle cx="17.8" cy="8.2" r="1.15" />
          {/* Upside-down cross on the floating upper head */}
          <path d="M24.2 12.2v5.2M21.8 15.8h4.8" fill="none" stroke={detail} strokeWidth="1.3" />
          <path d="M17.2 26.4h10.6M15.2 30.2h14.6" fill="none" stroke={detail} strokeWidth="1.2" opacity="0.75" />
        </g>
      )}

      {backrooms && type === 'q' && (
        <g fill={fill} stroke={stroke} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
          {/* Uneven, subtly crooked 6-orb crown (one pair fused, spires bent/boxy like a fortress) */}
          <circle cx="7.5" cy="13.5" r="2.1" />
          <circle cx="13.8" cy="10.2" r="2.1" />
          <circle cx="19.5" cy="8.8" r="1.9" />
          <circle cx="23.2" cy="7.9" r="2.1" />
          <circle cx="31.5" cy="10.5" r="2.1" />
          <circle cx="38" cy="12.6" r="2.1" />
          {/* Boxier, asymmetrical crown body */}
          <path d="M9.5 26.5c8-1.2 18-1.2 26 0l2.2-12-6.2 9.5-.4-11.5-5.6 10.8-2.3-13.2-3.4 13.1-1-12.3-5.2 11.8-6-7.8 1.9 11.6z" />
          <path d="M9.5 26.5c0 2 1.4 2 2.4 3.8 1 1.4 1 1 .5 3.3-1.5 1-1.5 2.4-1.5 2.4-1.4 1.5.5 2.5.5 2.5 6.3 1 16 1 22.2 0 0 0 1.5-1 0-2.5 0 0 .5-1.4-1-2.4-.5-2.3-.5-1.9.5-3.3 1-1.8 2.4-1.8 2.4-3.8-8-1.2-18-1.2-26 0z" />
          {/* Uncanny narrow slit eye on collar */}
          <ellipse cx="22.5" cy="29.6" rx="3.4" ry="1.35" fill="none" stroke={detail} strokeWidth="1.2" opacity="0.85" />
          <circle cx="22.5" cy="29.6" r="0.95" fill={detail} stroke="none" opacity="0.9" />
          <path d="M12 34c6-.9 15-.9 21 0" fill="none" stroke={detail} strokeWidth="1.2" opacity="0.75" />
        </g>
      )}

      {backrooms && type === 'k' && (
        <g fill={fill} stroke={stroke} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
          {/* Crooked double-barred patriarchal cross leaning right */}
          <g transform="rotate(9 22.5 11.5)">
            <path d="M22.5 12V4.5M19.4 7h6.2M20.2 9.8h4.6" fill="none" strokeWidth="1.75" />
          </g>
          {/* Off-kilter central spire */}
          <path d="M22.5 25s4.2-7.5 3.3-10.7c0 0-.8-2.4-2.8-2.4s-3.3 2.5-3.3 2.5c-1.3 3.1 2.8 10.6 2.8 10.6" />
          {/* Unevenly swelled crown lobes (left taller/narrow, right drooping lower) + clipped lower corners */}
          <path d="M12.5 36.8c5.2 2.9 14.8 2.9 20 0l1.2-2.2v-5.2s8.6-3.4 6.5-8.9c-2.6-5.8-12.7-4.5-16.5 3.2V26.5v-3.8c-2.4-8.5-11.5-11.9-15.6-5.2-3.4 5.6 3.5 10.2 3.5 10.2v6.9l.9 2.2z" />
          <path d="M12 29.8c5.2-2.7 15.8-2.7 21 0M12 33.4c5.2-2.5 15.8-2.5 21 0" fill="none" stroke={detail} strokeWidth="1.25" opacity="0.8" />
        </g>
      )}

      {!backrooms && type === 'p' && (
        <g fill={fill} stroke={stroke} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
          <path d="M22.5 9c-2.21 0-4 1.79-4 4 0 .89.29 1.71.78 2.38C17.33 16.5 16 18.59 16 21c0 2.03.94 3.84 2.41 5.03-3 1.06-7.41 5.55-7.41 13.47h23c0-7.92-4.41-12.41-7.41-13.47 1.47-1.19 2.41-3 2.41-5.03 0-2.41-1.33-4.5-3.28-5.62.49-.67.78-1.49.78-2.38 0-2.21-1.79-4-4-4z" />
          <path d="M13 37.5h19" stroke={detail} strokeWidth="1.25" opacity="0.7" />
        </g>
      )}

      {!backrooms && type === 'r' && (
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

      {!backrooms && type === 'n' && (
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

      {!backrooms && type === 'b' && (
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

      {!backrooms && type === 'q' && (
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

      {!backrooms && type === 'k' && (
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
