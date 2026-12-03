import type { ChessVariant } from '../types/chess';

export interface VariantProfile {
  id: ChessVariant;
  name: string;
  shortName: string;
  boardSize: 4 | 8 | 14 | 16;
  cols: number;
  rows: number;
  playableSquares?: number;
  tagline: string;
  rulesSummary: string;
  accent: string;
}

export const CHESS_VARIANTS: VariantProfile[] = [
  {
    id: 'standard',
    name: 'Standard Chess',
    shortName: 'Standard',
    boardSize: 8,
    cols: 8,
    rows: 8,
    tagline: 'Classic 8×8 rules',
    rulesSummary: 'Traditional tournament chess with classic opening theory, castling, and en passant.',
    accent: '#C69C53',
  },
  {
    id: 'random',
    name: 'Random Chess',
    shortName: 'Random',
    boardSize: 8,
    cols: 8,
    rows: 8,
    tagline: 'Mirrored random back rank',
    rulesSummary:
      'Back-rank pieces are randomly shuffled into the exact same mirrored arrangement for both White and Black.',
    accent: '#54A7DE',
  },
  {
    id: 'fischer',
    name: "Fischer's Chess",
    shortName: 'Fischer 960',
    boardSize: 8,
    cols: 8,
    rows: 8,
    tagline: 'Chess960 castling rules',
    rulesSummary:
      'Randomized back rank with opposite-colored bishops and the King placed between the two rooks so castling works on both flanks.',
    accent: '#81B64C',
  },
  {
    id: 'tinyhouse',
    name: 'Tiny House Chess',
    shortName: 'Tiny House',
    boardSize: 4,
    cols: 4,
    rows: 4,
    tagline: '4×4 board · Drops · Fairy pieces',
    rulesSummary:
      'Ultra-compact 4×4 board with King, Wazir (1 orthogonal), Fers (1 diagonal), Horse (blockable L-jump), and Pawn. Captured pieces enter your reserve to drop back onto empty squares; checkmate wins and stalemate is a draw.',
    accent: '#E08E45',
  },
  {
    id: 'echo',
    name: 'Echo Chess',
    shortName: 'Echo',
    boardSize: 8,
    cols: 8,
    rows: 8,
    tagline: 'Capturers morph into prey',
    rulesSummary:
      'Whenever a non-King piece makes a capture, it transforms into the type of piece it just captured—turning every trade into a tactical puzzle.',
    accent: '#A970E8',
  },
  {
    id: 'backrooms',
    name: 'Backrooms Chess',
    shortName: 'Backrooms',
    boardSize: 8,
    cols: 8,
    rows: 8,
    tagline: 'Uncanny pieces · Warped moves',
    rulesSummary:
      'Eerie 8×8 chess with slightly wrong pieces and warped movement: Pawns capture straight ahead (1–2 on 1st move), diagonally forward, or straight behind; 2-headed Knights also leap 2 squares diagonally; Bishops skip distance 2; Rooks capture 1 step diagonally; Queens move like Rook + 1 diagonal; Kings cannot step diagonally backward.',
    accent: '#C9B458',
  },
  {
    id: 'fourway',
    name: '4-Way Chess',
    shortName: '4-Way',
    boardSize: 14,
    cols: 14,
    rows: 14,
    playableSquares: 160,
    tagline: '4 players · 160-sq cross · Grayscale',
    rulesSummary:
      'Four-player free-for-all on a 14×14 cross board (White, Light Grey, Black, Dark Grey) moving clockwise. Pawns promote on their 8th rank; checkmated players are eliminated until the last King stands.',
    accent: '#A8ADB8',
  },
  {
    id: 'custom',
    name: 'Custom Chess',
    shortName: 'Custom',
    boardSize: 8,
    cols: 8,
    rows: 8,
    tagline: 'Empty board · Place any pieces',
    rulesSummary:
      'Starts on an empty 8×8 board with a built-in editor. Place any piece of either color anywhere before starting to create unfair bot battles, endgames, or custom puzzles.',
    accent: '#D97757',
  },
  {
    id: 'chess128',
    name: '128-Square Chess',
    shortName: '128-Sq (16×8)',
    boardSize: 16,
    cols: 16,
    rows: 8,
    tagline: '16×8 double-wide · 64 pieces',
    rulesSummary:
      'Double-wide 16×8 battlefield (128 squares, files a–p) with 32 pieces per side: 1 King, 3 Queens, 4 Rooks, 4 Bishops, 4 Knights, and 16 Pawns.',
    accent: '#38B6A8',
  },
  {
    id: 'chess256',
    name: '256-Square Chess',
    shortName: '256-Sq (16×16)',
    boardSize: 16,
    cols: 16,
    rows: 16,
    tagline: '16×16 mega board · 4-step pawns',
    rulesSummary:
      'Colossal 16×16 arena (256 squares, a1–p16) combining four full boards. Each side commands 32 pieces, and unmoved pawns can charge up to 4 squares forward on their first move.',
    accent: '#E06B8B',
  },
];

export const VARIANT_MAP: Record<ChessVariant, VariantProfile> = CHESS_VARIANTS.reduce(
  (acc, v) => {
    acc[v.id] = v;
    return acc;
  },
  {} as Record<ChessVariant, VariantProfile>,
);

export const STANDARD_INITIAL_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
export const CUSTOM_EMPTY_FEN = '8/8/8/8/8/8/8/8 w - - 0 1';
export const TINYHOUSE_INITIAL_FEN = 'fuwk/3p/P3/KWUF[] w - - 0 1';
export const CHESS128_INITIAL_FEN =
  'rnbqnbrqkrbnqbnr/pppppppppppppppp/16/16/16/16/PPPPPPPPPPPPPPPP/RNBQNBRQKRBNQBNR w KQkq - 0 1';
export const CHESS256_INITIAL_FEN =
  'rnbqnbrqkrbnqbnr/pppppppppppppppp/16/16/16/16/16/16/16/16/16/16/16/16/PPPPPPPPPPPPPPPP/RNBQNBRQKRBNQBNR w KQkq - 0 1';
export const FOURWAY_INITIAL_FEN =
  '3,bR,bN,bB,bK,bQ,bB,bN,bR,3/3,bP,bP,bP,bP,bP,bP,bP,bP,3/14/lR,lP,10,dP,dR/lN,lP,10,dP,dN/lB,lP,10,dP,dB/lK,lP,10,dP,dQ/lQ,lP,10,dP,dK/lB,lP,10,dP,dB/lN,lP,10,dP,dN/lR,lP,10,dP,dR/14/3,wP,wP,wP,wP,wP,wP,wP,wP,3/3,wR,wN,wB,wQ,wK,wB,wN,wR,3 w wKwQlKlQbKbQdKdQ - - 0,0,0,0 0 1';

const FILE_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];

/**
 * Generates a completely shuffled back rank mirrored for both players (Random Chess).
 * Castling is enabled only if King lands on e-file with Rooks on a/h-files.
 */
export function generateRandomChessFen(): string {
  const pieces = ['r', 'n', 'b', 'q', 'k', 'b', 'n', 'r'];
  // Ensure we don't accidentally deal the exact standard setup every time
  let backRank = '';
  for (let attempt = 0; attempt < 10; attempt++) {
    const arr = [...pieces];
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    backRank = arr.join('');
    if (backRank !== 'rnbqkbnr') break;
  }

  let castling = '';
  if (backRank[4] === 'k') {
    if (backRank[7] === 'r') castling += 'K';
    if (backRank[0] === 'r') castling += 'Q';
    if (backRank[7] === 'r') castling += 'k';
    if (backRank[0] === 'r') castling += 'q';
  }

  const whiteRank = backRank.toUpperCase();
  return `${backRank}/pppppppp/8/8/8/8/PPPPPPPP/${whiteRank} w ${castling || '-'} - 0 1`;
}

/**
 * Generates an authentic Fischer Random (Chess960) starting position using Shredder-FEN castling files:
 * - Bishops strictly on opposite square colors (one even file, one odd file)
 * - King strictly between the two Rooks so castling works on both sides
 * - Mirrored for White and Black
 */
export function generateFischerChessFen(): string {
  let backRankArr: string[] = new Array(8).fill('');

  for (let attempt = 0; attempt < 20; attempt++) {
    const arr: string[] = new Array(8).fill('');

    // 1. Place one bishop on a dark square (files 0,2,4,6) and one on a light square (files 1,3,5,7)
    const darkFiles = [0, 2, 4, 6];
    const lightFiles = [1, 3, 5, 7];
    arr[darkFiles[Math.floor(Math.random() * 4)]] = 'b';
    arr[lightFiles[Math.floor(Math.random() * 4)]] = 'b';

    // 2. Place Queen on one of the 6 remaining empty squares
    const empty1 = arr.map((v, i) => (v === '' ? i : -1)).filter((i) => i !== -1);
    arr[empty1[Math.floor(Math.random() * empty1.length)]] = 'q';

    // 3. Place the 2 Knights on 2 of the 5 remaining empty squares
    const empty2 = arr.map((v, i) => (v === '' ? i : -1)).filter((i) => i !== -1);
    const n1Idx = Math.floor(Math.random() * empty2.length);
    arr[empty2[n1Idx]] = 'n';
    empty2.splice(n1Idx, 1);
    const n2Idx = Math.floor(Math.random() * empty2.length);
    arr[empty2[n2Idx]] = 'n';

    // 4. The 3 remaining squares MUST be Rook - King - Rook in order!
    const empty3 = arr.map((v, i) => (v === '' ? i : -1)).filter((i) => i !== -1);
    arr[empty3[0]] = 'r';
    arr[empty3[1]] = 'k';
    arr[empty3[2]] = 'r';

    if (arr.join('') !== 'rnbqkbnr') {
      backRankArr = arr;
      break;
    }
    backRankArr = arr;
  }

  const rookFiles: number[] = [];
  for (let f = 0; f < 8; f++) {
    if (backRankArr[f] === 'r') rookFiles.push(f);
  }
  const qFile = rookFiles[0];
  const kFile = rookFiles[1];
  // Shredder-FEN castling string: uppercase for White rook files (kingside then queenside), lowercase for Black
  const castling =
    FILE_LETTERS[kFile] +
    FILE_LETTERS[qFile] +
    FILE_LETTERS[kFile].toLowerCase() +
    FILE_LETTERS[qFile].toLowerCase();

  const blackRank = backRankArr.join('');
  const whiteRank = blackRank.toUpperCase();
  return `${blackRank}/pppppppp/8/8/8/8/PPPPPPPP/${whiteRank} w ${castling} - 0 1`;
}

export function createInitialFenForVariant(variant: ChessVariant): string {
  switch (variant) {
    case 'standard':
    case 'echo':
    case 'backrooms':
      return STANDARD_INITIAL_FEN;
    case 'random':
      return generateRandomChessFen();
    case 'fischer':
      return generateFischerChessFen();
    case 'tinyhouse':
      return TINYHOUSE_INITIAL_FEN;
    case 'fourway':
      return FOURWAY_INITIAL_FEN;
    case 'custom':
      return CUSTOM_EMPTY_FEN;
    case 'chess128':
      return CHESS128_INITIAL_FEN;
    case 'chess256':
      return CHESS256_INITIAL_FEN;
  }
}

export function isBigBoardVariant(variant: ChessVariant): variant is 'chess128' | 'chess256' {
  return variant === 'chess128' || variant === 'chess256';
}
