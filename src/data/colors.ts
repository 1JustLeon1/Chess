import type { ChessColorId } from '../types/chess';

export interface ChessColorOption {
  id: ChessColorId;
  label: string;
  swatch: string;
  /** Fill color when rendered as a board square */
  squareFill: string;
  /** High-contrast coordinate text color when rendered on this square */
  squareCoord: string;
  /** Main SVG fill when rendered as a chess piece */
  pieceFill: string;
  /** Outer outline stroke for the piece */
  pieceStroke: string;
  /** Inner contour detail lines for the piece */
  pieceDetail: string;
  /** Subtle secondary shading for depth */
  pieceShade: string;
  /** Optional subtle light halo so dark pieces remain crisp even on dark squares */
  needsLightHalo: boolean;
}

export const CHESS_COLORS: ChessColorOption[] = [
  {
    id: 'black',
    label: 'Black',
    swatch: '#262320',
    squareFill: '#45413C',
    squareCoord: '#E8E4DC',
    pieceFill: '#201D1A',
    pieceStroke: '#0E0D0B',
    pieceDetail: '#D8D2C5',
    pieceShade: '#36322D',
    needsLightHalo: true,
  },
  {
    id: 'white',
    label: 'White',
    swatch: '#F6F3EC',
    squareFill: '#F0ECE2',
    squareCoord: '#544F48',
    pieceFill: '#FAF8F2',
    pieceStroke: '#1E1B18',
    pieceDetail: '#2B2723',
    pieceShade: '#E2DDD2',
    needsLightHalo: false,
  },
  {
    id: 'maroon',
    label: 'Maroon',
    swatch: '#7B1E2E',
    squareFill: '#74202F',
    squareCoord: '#F5E6E8',
    pieceFill: '#7D1F30',
    pieceStroke: '#2E0910',
    pieceDetail: '#F0C7CE',
    pieceShade: '#962A3D',
    needsLightHalo: true,
  },
  {
    id: 'red',
    label: 'Red',
    swatch: '#C93030',
    squareFill: '#BD3838',
    squareCoord: '#FFF0F0',
    pieceFill: '#D43535',
    pieceStroke: '#380C0C',
    pieceDetail: '#FFD4D4',
    pieceShade: '#E85151',
    needsLightHalo: false,
  },
  {
    id: 'brown',
    label: 'Brown',
    swatch: '#8B5A36',
    squareFill: '#9B6B46',
    squareCoord: '#F5ECE2',
    pieceFill: '#875431',
    pieceStroke: '#2B180B',
    pieceDetail: '#E9D2BE',
    pieceShade: '#A26B44',
    needsLightHalo: true,
  },
  {
    id: 'orange',
    label: 'Orange',
    swatch: '#DC6B24',
    squareFill: '#D56E2C',
    squareCoord: '#261306',
    pieceFill: '#E06D22',
    pieceStroke: '#3D1A05',
    pieceDetail: '#FFE1C7',
    pieceShade: '#F08843',
    needsLightHalo: false,
  },
  {
    id: 'tangerine',
    label: 'Tangerine',
    swatch: '#F4932E',
    squareFill: '#EE9B42',
    squareCoord: '#2D1704',
    pieceFill: '#F5962E',
    pieceStroke: '#3D2004',
    pieceDetail: '#452405',
    pieceShade: '#D97B1A',
    needsLightHalo: false,
  },
  {
    id: 'yellow',
    label: 'Yellow',
    swatch: '#DDA62B',
    squareFill: '#DFB145',
    squareCoord: '#2E2105',
    pieceFill: '#E2AC30',
    pieceStroke: '#3A2A06',
    pieceDetail: '#422F06',
    pieceShade: '#C48E1B',
    needsLightHalo: false,
  },
  {
    id: 'camel',
    label: 'Camel',
    swatch: '#D4B483',
    squareFill: '#DEC398',
    squareCoord: '#4B3920',
    pieceFill: '#D6B686',
    pieceStroke: '#3C2D18',
    pieceDetail: '#45341C',
    pieceShade: '#BE9D6B',
    needsLightHalo: false,
  },
  {
    id: 'lime',
    label: 'Lime',
    swatch: '#8FC93A',
    squareFill: '#9ACA52',
    squareCoord: '#1F3008',
    pieceFill: '#92CE3B',
    pieceStroke: '#243807',
    pieceDetail: '#2A4208',
    pieceShade: '#78B027',
    needsLightHalo: false,
  },
  {
    id: 'green',
    label: 'Green',
    swatch: '#4E8C4B',
    squareFill: '#5E9459',
    squareCoord: '#F0F7EE',
    pieceFill: '#498B45',
    pieceStroke: '#122B11',
    pieceDetail: '#D7F0D5',
    pieceShade: '#5FA35B',
    needsLightHalo: false,
  },
  {
    id: 'pistachio',
    label: 'Pistachio',
    swatch: '#AAC98A',
    squareFill: '#B9D39D',
    squareCoord: '#2A3A1B',
    pieceFill: '#AFCF8D',
    pieceStroke: '#2C3D1B',
    pieceDetail: '#344720',
    pieceShade: '#94B671',
    needsLightHalo: false,
  },
  {
    id: 'dark-green',
    label: 'Dark Green',
    swatch: '#1F5733',
    squareFill: '#245B38',
    squareCoord: '#E4F2E8',
    pieceFill: '#1D5431',
    pieceStroke: '#091F11',
    pieceDetail: '#BFE3CB',
    pieceShade: '#2C6E44',
    needsLightHalo: true,
  },
  {
    id: 'teal',
    label: 'Teal',
    swatch: '#1E7E7E',
    squareFill: '#277F7F',
    squareCoord: '#E3F5F5',
    pieceFill: '#1C8080',
    pieceStroke: '#082929',
    pieceDetail: '#C5EFEF',
    pieceShade: '#2C9999',
    needsLightHalo: true,
  },
  {
    id: 'cyan',
    label: 'Cyan',
    swatch: '#32B8C6',
    squareFill: '#4DC0CC',
    squareCoord: '#0B2F33',
    pieceFill: '#33BCCB',
    pieceStroke: '#0A3236',
    pieceDetail: '#0D3C42',
    pieceShade: '#229EAB',
    needsLightHalo: false,
  },
  {
    id: 'light-blue',
    label: 'Light Blue',
    swatch: '#8CCEF0',
    squareFill: '#A3D6F2',
    squareCoord: '#1A3A4F',
    pieceFill: '#90D1F2',
    pieceStroke: '#183A4E',
    pieceDetail: '#1D465E',
    pieceShade: '#70B9DF',
    needsLightHalo: false,
  },
  {
    id: 'blue',
    label: 'Blue',
    swatch: '#1B4B7A',
    squareFill: '#245280',
    squareCoord: '#E4EFFA',
    pieceFill: '#1B4B7A',
    pieceStroke: '#081B2E',
    pieceDetail: '#C2DCF5',
    pieceShade: '#2A639C',
    needsLightHalo: true,
  },
  {
    id: 'purple',
    label: 'Purple',
    swatch: '#6E3B99',
    squareFill: '#6F4296',
    squareCoord: '#F1E8FA',
    pieceFill: '#723C9E',
    pieceStroke: '#240E36',
    pieceDetail: '#E4CFF5',
    pieceShade: '#8952B5',
    needsLightHalo: true,
  },
  {
    id: 'magenta',
    label: 'Magenta',
    swatch: '#C42E85',
    squareFill: '#BD3A86',
    squareCoord: '#FCEAF4',
    pieceFill: '#CA2D89',
    pieceStroke: '#3D0A28',
    pieceDetail: '#FCD0EA',
    pieceShade: '#E048A0',
    needsLightHalo: false,
  },
  {
    id: 'pink',
    label: 'Pink',
    swatch: '#EB86B5',
    squareFill: '#EE9BC2',
    squareCoord: '#4A1830',
    pieceFill: '#EE88B8',
    pieceStroke: '#45152C',
    pieceDetail: '#521A34',
    pieceShade: '#D66B9D',
    needsLightHalo: false,
  },
  {
    id: 'coral',
    label: 'Coral',
    swatch: '#F88379',
    squareFill: '#F88379',
    squareCoord: '#4A1814',
    pieceFill: '#F88379',
    pieceStroke: '#4D1813',
    pieceDetail: '#5C1E18',
    pieceShade: '#E0685E',
    needsLightHalo: false,
  },
];

export const CHESS_COLOR_MAP: Record<ChessColorId, ChessColorOption> = CHESS_COLORS.reduce(
  (acc, c) => {
    acc[c.id] = c;
    return acc;
  },
  {} as Record<ChessColorId, ChessColorOption>,
);

export function getChessColor(id: ChessColorId | undefined, fallback: ChessColorId): ChessColorOption {
  if ((id as string) === 'rose') return CHESS_COLOR_MAP.coral;
  if (id && CHESS_COLOR_MAP[id]) return CHESS_COLOR_MAP[id];
  return CHESS_COLOR_MAP[fallback];
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  const num = parseInt(full, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  return (
    '#' +
    [clamp(r), clamp(g), clamp(b)]
      .map((c) => c.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()
  );
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case rn:
        h = (gn - bn) / d + (gn < bn ? 6 : 0);
        break;
      case gn:
        h = (bn - rn) / d + 2;
        break;
      case bn:
        h = (rn - gn) / d + 4;
        break;
    }
    h /= 6;
  }
  return [h, s, l];
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  if (s === 0) {
    const v = l * 255;
    return [v, v, v];
  }
  const hue2rgb = (p: number, q: number, t: number) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [
    hue2rgb(p, q, h + 1 / 3) * 255,
    hue2rgb(p, q, h) * 255,
    hue2rgb(p, q, h - 1 / 3) * 255,
  ];
}

/**
 * Smoothly shifts color brightness in HSL space around 100% (range 50–150).
 * Preserves vivid hues while capping saturation by original RGB chroma so near-neutral
 * colors like ivory white never turn yellow-ish when darkened (or muddy when lightened).
 */
export function adjustHexBrightness(hex: string, brightnessPercent = 100): string {
  if (Math.abs(brightnessPercent - 100) < 0.5) return hex;
  const clamped = Math.max(40, Math.min(160, brightnessPercent));
  const delta = (clamped - 100) / 100; // -0.6 .. +0.6
  const [r, g, b] = hexToRgb(hex);
  const origChroma = (Math.max(r, g, b) - Math.min(r, g, b)) / 255;
  const [h, s, l] = rgbToHsl(r, g, b);
  const nextL = Math.max(
    0.03,
    Math.min(
      0.98,
      delta >= 0 ? l + (1 - l) * (delta * 0.72) : l * (1 + delta * 0.78),
    ),
  );
  // Prevent HSL saturation explosion on near-white/near-black colors when lightness moves toward 0.5
  const maxChromaAtNextL = Math.max(0.001, 1 - Math.abs(2 * nextL - 1));
  const nextS = Math.min(s, origChroma / maxChromaAtNextL);
  const [nr, ng, nb] = hslToRgb(h, nextS, nextL);
  return rgbToHex(nr, ng, nb);
}

/** Relative luminance (0..1) for crisp accessible foreground contrast selection */
export function getRelativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function getContrastTextColor(bgHex: string): string {
  return getRelativeLuminance(bgHex) > 0.34 ? '#181613' : '#FAF8F2';
}

export function getAdjustedChessColor(
  id: ChessColorId | undefined,
  fallback: ChessColorId,
  brightnessPercent = 100,
): ChessColorOption {
  const base = getChessColor(id, fallback);
  if (Math.abs(brightnessPercent - 100) < 0.5) return base;

  const swatch = adjustHexBrightness(base.swatch, brightnessPercent);
  const squareFill = adjustHexBrightness(base.squareFill, brightnessPercent);
  const pieceFill = adjustHexBrightness(base.pieceFill, brightnessPercent);
  const pieceShade = adjustHexBrightness(base.pieceShade, brightnessPercent);
  const pieceLum = getRelativeLuminance(pieceFill);

  return {
    ...base,
    swatch,
    squareFill,
    squareCoord: getContrastTextColor(squareFill),
    pieceFill,
    pieceShade,
    pieceDetail: pieceLum > 0.36 ? '#1F1B17' : '#F4EFE6',
    needsLightHalo: pieceLum < 0.16,
  };
}

export interface EvalBarPalette {
  whiteFill: string;
  whiteText: string;
  blackFill: string;
  blackText: string;
}

/**
 * Matches the evaluation bar to the user's selected White & Black colors (plus brightness).
 * Prioritizes custom piece colors if customized, otherwise follows custom square colors.
 */
export function getEvalBarColors(options: {
  whitePieceColor: ChessColorId;
  blackPieceColor: ChessColorId;
  whiteSquareColor: ChessColorId;
  blackSquareColor: ChessColorId;
  colorBrightness: number;
}): EvalBarPalette {
  const { whitePieceColor, blackPieceColor, whiteSquareColor, blackSquareColor, colorBrightness } = options;

  const whiteFill =
    whitePieceColor !== 'white'
      ? getAdjustedChessColor(whitePieceColor, 'white', colorBrightness).pieceFill
      : whiteSquareColor !== 'white'
        ? getAdjustedChessColor(whiteSquareColor, 'white', colorBrightness).squareFill
        : adjustHexBrightness('#EFECE4', colorBrightness);

  const blackFill =
    blackPieceColor !== 'black'
      ? getAdjustedChessColor(blackPieceColor, 'black', colorBrightness).pieceFill
      : blackSquareColor !== 'black'
        ? getAdjustedChessColor(blackSquareColor, 'black', colorBrightness).squareFill
        : adjustHexBrightness('#2C2926', colorBrightness);

  return {
    whiteFill,
    whiteText: getContrastTextColor(whiteFill),
    blackFill,
    blackText: getContrastTextColor(blackFill),
  };
}

export interface FourWaySeatMeta {
  id: 'w' | 'l' | 'b' | 'd';
  label: string;
  shortLabel: string;
  positionLabel: string;
  swatch: string;
  accent: string;
}

export const FOURWAY_SEATS: FourWaySeatMeta[] = [
  { id: 'w', label: 'White', shortLabel: 'W', positionLabel: 'Bottom', swatch: '#FAF8F2', accent: '#F2EFE8' },
  { id: 'l', label: 'Light Grey', shortLabel: 'LG', positionLabel: 'Left', swatch: '#B8BDC6', accent: '#C4C9D2' },
  { id: 'b', label: 'Black', shortLabel: 'B', positionLabel: 'Top', swatch: '#1E1B18', accent: '#757068' },
  { id: 'd', label: 'Dark Grey', shortLabel: 'DG', positionLabel: 'Right', swatch: '#585D66', accent: '#808794' },
];

export const FOURWAY_SEAT_MAP: Record<'w' | 'l' | 'b' | 'd', FourWaySeatMeta> = {
  w: FOURWAY_SEATS[0],
  l: FOURWAY_SEATS[1],
  b: FOURWAY_SEATS[2],
  d: FOURWAY_SEATS[3],
};

/**
 * Calibrated 4-tier grayscale piece palettes for 4-Way Chess:
 * - White ('w'): bright ivory (~97% L)
 * - Light Grey ('l'): crisp bright silver (~74% L) — brightness-shifted down from white
 * - Dark Grey ('d'): deep graphite (~37% L) — brightness-shifted up from black, with light detail strokes
 * - Black ('b'): deep obsidian (~10% L)
 * All 4 dynamically scale with the user's brightness setting while keeping clear contrast between adjacent tiers.
 */
export function getFourWayPiecePalette(
  seat: 'w' | 'l' | 'b' | 'd',
  brightnessPercent = 100,
): ChessColorOption {
  if (seat === 'w') {
    return getAdjustedChessColor('white', 'white', brightnessPercent);
  }
  if (seat === 'b') {
    return getAdjustedChessColor('black', 'black', brightnessPercent);
  }

  if (seat === 'l') {
    const baseFill = adjustHexBrightness('#B8BDC6', brightnessPercent);
    const baseShade = adjustHexBrightness('#989EA9', brightnessPercent);
    const lum = getRelativeLuminance(baseFill);
    return {
      id: 'white',
      label: 'Light Grey',
      swatch: baseFill,
      squareFill: baseFill,
      squareCoord: '#1B1D22',
      pieceFill: baseFill,
      pieceStroke: '#1A1C20',
      pieceDetail: lum > 0.32 ? '#202328' : '#EEF1F6',
      pieceShade: baseShade,
      needsLightHalo: false,
    };
  }

  // Dark Grey ('d'): distinct graphite shade with crisp light interior lines so it never blends with Black or Light Grey
  const baseFill = adjustHexBrightness('#585D66', brightnessPercent);
  const baseShade = adjustHexBrightness('#43474F', brightnessPercent);
  const lum = getRelativeLuminance(baseFill);
  return {
    id: 'black',
    label: 'Dark Grey',
    swatch: baseFill,
    squareFill: baseFill,
    squareCoord: '#F2F4F8',
    pieceFill: baseFill,
    pieceStroke: '#121418',
    pieceDetail: lum > 0.42 ? '#1A1D22' : '#E2E6EE',
    pieceShade: baseShade,
    needsLightHalo: true,
  };
}


