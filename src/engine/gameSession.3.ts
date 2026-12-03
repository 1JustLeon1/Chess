import type { Color } from 'chess.js';
import type { AnyPieceSymbol, ChessVariant, FourWayColor, GameModifierId, GameOverState } from '../types/chess.ts';
import { isBigBoardVariant } from '../data/variants.ts';
import {
  FW_EMPTY, FW_FILES, FW_RANKS, fwSeatOf, fwSeatToColor, fwSqToAlg, fwTypeOf, isFourWayPlayable,
} from './fourWayEngine.ts';
import {
  EMPTY, type Standard8x8Variant,
} from './fastEngine.ts';
import {
  BIG_EMPTY, BIG_FILES, BIG_RANKS_16, BIG_RANKS_8,
} from './bigBoardEngine.ts';
import {
  TH_EMPTY, TH_FILES, TH_RANKS,
} from './tinyhouseEngine.ts';
import {
  FILES_8, RANKS_8, PIECE_8_MAP, PIECE_TH_MAP,
  ui8Engine, uiThEngine, uiBigEngine, uiFwEngine,
  simplifyVariantFen, getTurnFromFen, getFourWayTurnFromFen, parseVariantBoard,
  type BoardCellView,
} from './gameSession.1.ts';
import { getVariantLegalMoves } from './gameSession.2.ts';

export function evaluateVariantGameOver(
  fen: string,
  variant: ChessVariant,
  visitedFens?: string[],
  modifiers: GameModifierId[] = [],
): GameOverState | null {
  const hasCaptureKing = modifiers.includes('capture-king');
  const hasExtinction = modifiers.includes('extinction');
  const hasRoyalQueen = modifiers.includes('queen-is-royal');
  const hasBishopPromo = modifiers.includes('bishop-promotion');

  if (variant === 'fourway') {
    uiFwEngine.loadFen(fen, modifiers, visitedFens);
    const res = uiFwEngine.checkGameOver();
    if (!res) return null;
    const compatWinner: Color | 'draw' =
      res.winner === 'draw' ? 'draw' : res.winner === 'w' || res.winner === 'l' ? 'w' : 'b';
    return {
      winner: compatWinner,
      fourWayWinner: res.winner,
      fourWayStandings: res.standings,
      reason: res.reason,
      headline: res.headline,
      detail: res.detail,
    };
  }

  if (variant === 'tinyhouse') {
    uiThEngine.loadFen(fen, undefined, modifiers);

    if (hasCaptureKing) {
      if (uiThEngine.wkSq === -1) {
        return {
          winner: 'b',
          reason: 'king-captured',
          headline: 'Black wins — White King captured!',
          detail: 'The White King was captured off the board.',
        };
      }
      if (uiThEngine.bkSq === -1) {
        return {
          winner: 'w',
          reason: 'king-captured',
          headline: 'White wins — Black King captured!',
          detail: 'The Black King was captured off the board.',
        };
      }
    }

    if (hasExtinction) {
      if (uiThEngine.countAllPieces(1) === 0) {
        return {
          winner: 'b',
          reason: 'extinction',
          headline: 'Black wins by Total Extinction!',
          detail: 'Every single White piece has been wiped off the board and reserve.',
        };
      }
      if (uiThEngine.countAllPieces(-1) === 0) {
        return {
          winner: 'w',
          reason: 'extinction',
          headline: 'White wins by Total Extinction!',
          detail: 'Every single Black piece has been wiped off the board and reserve.',
        };
      }
    }

    const legal = uiThEngine.generateLegalMoves();
    const inCheck = uiThEngine.isInCheck(uiThEngine.turn);

    if (legal.length === 0) {
      if (hasCaptureKing || hasExtinction) {
        return {
          winner: 'draw',
          reason: 'stalemate',
          headline: 'Draw by stalemate',
          detail: 'Neither side can make a legal move.',
        };
      }
      const winner: Color = uiThEngine.turn === 1 ? 'b' : 'w';
      if (inCheck) {
        return {
          winner,
          reason: 'checkmate',
          headline: winner === 'w' ? 'White wins by checkmate' : 'Black wins by checkmate',
          detail: 'The king has no legal escape.',
        };
      }
      return {
        winner: 'draw',
        reason: 'stalemate',
        headline: 'Draw by stalemate',
        detail: 'The side to move has no legal moves and is not in check.',
      };
    }

    if (visitedFens && visitedFens.length >= 5) {
      const curKey = simplifyVariantFen(fen, 'tinyhouse');
      let hits = 0;
      for (const f of visitedFens) {
        if (simplifyVariantFen(f, 'tinyhouse') === curKey) hits++;
      }
      if (hits >= 3) {
        return {
          winner: 'draw',
          reason: 'repetition',
          headline: 'Draw by repetition',
          detail: 'The exact same Tiny House position occurred three times.',
        };
      }
    }

    if (uiThEngine.halfmove >= 100) {
      return {
        winner: 'draw',
        reason: 'fifty-move',
        headline: 'Draw by 50-move rule',
        detail: 'Fifty moves played without a pawn move or capture.',
      };
    }

    return null;
  }

  if (isBigBoardVariant(variant)) {
    uiBigEngine.loadFen(fen, variant, undefined, modifiers);

    if (hasCaptureKing) {
      if (uiBigEngine.wkSq === -1) {
        return {
          winner: 'b',
          reason: 'king-captured',
          headline: 'Black wins — White King captured!',
          detail: 'The White King was captured directly on the board.',
        };
      }
      if (uiBigEngine.bkSq === -1) {
        return {
          winner: 'w',
          reason: 'king-captured',
          headline: 'White wins — Black King captured!',
          detail: 'The Black King was captured directly on the board.',
        };
      }
    }

    if (hasExtinction) {
      if (uiBigEngine.countPieces(1) === 0) {
        return {
          winner: 'b',
          reason: 'extinction',
          headline: 'Black wins by Total Extinction!',
          detail: 'All White pieces have been eliminated from the board.',
        };
      }
      if (uiBigEngine.countPieces(-1) === 0) {
        return {
          winner: 'w',
          reason: 'extinction',
          headline: 'White wins by Total Extinction!',
          detail: 'All Black pieces have been eliminated from the board.',
        };
      }
    }

    const legal = uiBigEngine.generateLegalMoves();
    const sideToMove = uiBigEngine.turn;

    if (legal.length === 0) {
      if (hasCaptureKing || hasExtinction) {
        return {
          winner: 'draw',
          reason: 'stalemate',
          headline: 'Draw by stalemate',
          detail: 'No legal moves remain on the board.',
        };
      }
      const winner: Color = sideToMove === 1 ? 'b' : 'w';
      if (hasRoyalQueen) {
        if (uiBigEngine.isRoyalInCheck(sideToMove)) {
          return {
            winner,
            reason: 'queen-trapped',
            headline:
              winner === 'w'
                ? 'White wins — Royal Queen checkmated!'
                : 'Black wins — Royal Queen checkmated!',
            detail: `${sideToMove === 1 ? 'White' : 'Black'}'s Royal Queen is under attack with no legal escape.`,
          };
        }
        return {
          winner: 'draw',
          reason: 'stalemate',
          headline: 'Draw by stalemate',
          detail: 'The side to move has no legal moves and its Royal Queen is not in check.',
        };
      }
      if (uiBigEngine.isKingAttacked(sideToMove)) {
        return {
          winner,
          reason: 'checkmate',
          headline: winner === 'w' ? 'White wins by checkmate' : 'Black wins by checkmate',
          detail: 'The king has no legal escape.',
        };
      }
      return {
        winner: 'draw',
        reason: 'stalemate',
        headline: 'Draw by stalemate',
        detail: 'The side to move has no legal moves and is not in check.',
      };
    }

    if (visitedFens && visitedFens.length >= 5) {
      const curKey = simplifyVariantFen(fen, variant);
      let hits = 0;
      for (const f of visitedFens) {
        if (simplifyVariantFen(f, variant) === curKey) hits++;
      }
      if (hits >= 3) {
        return {
          winner: 'draw',
          reason: 'repetition',
          headline: 'Draw by repetition',
          detail: 'The exact same position occurred three times.',
        };
      }
    }

    if (!hasCaptureKing && !hasExtinction) {
      let nonKings = 0;
      let minorsOnly = true;
      let hasBishop = false;
      const total = uiBigEngine.rows << 4;
      for (let sq = 0; sq < total; sq++) {
        const absP = Math.abs(uiBigEngine.board[sq]);
        if (absP === 0 || absP === 6) continue;
        nonKings++;
        if (absP === 3) hasBishop = true;
        if (absP !== 2 && absP !== 3) minorsOnly = false;
      }
      if (nonKings === 0 || (nonKings === 1 && minorsOnly && !(hasBishop && hasBishopPromo))) {
        return {
          winner: 'draw',
          reason: 'insufficient',
          headline: 'Draw by insufficient material',
          detail: 'Neither side has enough material to force checkmate.',
        };
      }
    }

    if (uiBigEngine.halfmove >= 100) {
      return {
        winner: 'draw',
        reason: 'fifty-move',
        headline: 'Draw by 50-move rule',
        detail: 'Fifty moves played without a pawn move or capture.',
      };
    }

    return null;
  }

  ui8Engine.loadFen(fen, undefined, variant as Standard8x8Variant, modifiers);

  if (hasCaptureKing) {
    if (ui8Engine.wkSq === -1) {
      return {
        winner: 'b',
        reason: 'king-captured',
        headline: 'Black wins — White King captured!',
        detail: 'The White King was captured directly on the board.',
      };
    }
    if (ui8Engine.bkSq === -1) {
      return {
        winner: 'w',
        reason: 'king-captured',
        headline: 'White wins — Black King captured!',
        detail: 'The Black King was captured directly on the board.',
      };
    }
  }

  if (hasExtinction) {
    if (ui8Engine.countPieces(1) === 0) {
      return {
        winner: 'b',
        reason: 'extinction',
        headline: 'Black wins by Total Extinction!',
        detail: 'All White pieces have been eliminated from the board.',
      };
    }
    if (ui8Engine.countPieces(-1) === 0) {
      return {
        winner: 'w',
        reason: 'extinction',
        headline: 'White wins by Total Extinction!',
        detail: 'All Black pieces have been eliminated from the board.',
      };
    }
  }

  const legal = ui8Engine.generateLegalMoves();
  const sideToMove = ui8Engine.turn;

  if (legal.length === 0) {
    if (hasCaptureKing || hasExtinction) {
      return {
        winner: 'draw',
        reason: 'stalemate',
        headline: 'Draw by stalemate',
        detail: 'No legal moves remain on the board.',
      };
    }
    const winner: Color = sideToMove === 1 ? 'b' : 'w';
    if (hasRoyalQueen) {
      if (ui8Engine.isRoyalQueenAttacked(sideToMove)) {
        return {
          winner,
          reason: 'queen-trapped',
          headline:
            winner === 'w'
              ? 'White wins — Royal Queen checkmated!'
              : 'Black wins — Royal Queen checkmated!',
          detail: `${sideToMove === 1 ? 'White' : 'Black'}'s Royal Queen is under attack with no legal escape.`,
        };
      }
      return {
        winner: 'draw',
        reason: 'stalemate',
        headline: 'Draw by stalemate',
        detail: 'The side to move has no legal moves and its Royal Queen is not in check.',
      };
    }
    if (ui8Engine.isKingAttacked(sideToMove)) {
      return {
        winner,
        reason: 'checkmate',
        headline: winner === 'w' ? 'White wins by checkmate' : 'Black wins by checkmate',
        detail: 'The king has no legal escape.',
      };
    }
    return {
      winner: 'draw',
      reason: 'stalemate',
      headline: 'Draw by stalemate',
      detail: 'The side to move has no legal moves and is not in check.',
    };
  }

  if (visitedFens && visitedFens.length >= 5) {
    const curKey = simplifyVariantFen(fen, variant);
    let hits = 0;
    for (const f of visitedFens) {
      if (simplifyVariantFen(f, variant) === curKey) hits++;
    }
    if (hits >= 3) {
      return {
        winner: 'draw',
        reason: 'repetition',
        headline: 'Draw by repetition',
        detail: 'The exact same position occurred three times.',
      };
    }
  }

  // Insufficient material check (skip when Capture-King or Extinction is active since Kings can capture each other!)
  if (!hasCaptureKing && !hasExtinction) {
    let nonKings = 0;
    let minorsOnly = true;
    let hasBishop = false;
    for (let r = 0; r < 8; r++) {
      for (let f = 0; f < 8; f++) {
        const absP = Math.abs(ui8Engine.board[(r << 4) | f]);
        if (absP === 0 || absP === 6) continue;
        nonKings++;
        if (absP === 3) hasBishop = true;
        if (absP !== 2 && absP !== 3) minorsOnly = false;
      }
    }
    if (nonKings === 0 || (nonKings === 1 && minorsOnly && !(hasBishop && hasBishopPromo))) {
      return {
        winner: 'draw',
        reason: 'insufficient',
        headline: 'Draw by insufficient material',
        detail: 'Neither side has enough material to force checkmate.',
      };
    }
  }

  if (ui8Engine.halfmove >= 100) {
    return {
      winner: 'draw',
      reason: 'fifty-move',
      headline: 'Draw by 50-move rule',
      detail: 'Fifty moves played without a pawn move or capture.',
    };
  }

  return null;
}

const MAT_VAL_ANY: Record<AnyPieceSymbol, number> = {
  p: 1,
  f: 2,
  w: 3,
  u: 3,
  n: 3,
  b: 3,
  r: 5,
  q: 9,
  k: 0,
};

export function computeVariantMaterial(
  fen: string,
  variant: ChessVariant,
  modifiers: GameModifierId[] = [],
  initialFen?: string,
): {
  capturedByWhite: AnyPieceSymbol[];
  capturedByBlack: AnyPieceSymbol[];
  whiteDiff: number;
  pockets: { w: AnyPieceSymbol[]; b: AnyPieceSymbol[] };
} {
  const parsed = parseVariantBoard(fen, variant, modifiers);

  if (variant === 'fourway') {
    return {
      capturedByWhite: [],
      capturedByBlack: [],
      whiteDiff: 0,
      pockets: { w: [], b: [] },
    };
  }

  if (variant === 'tinyhouse') {
    let whiteMat = 0;
    let blackMat = 0;
    for (const row of parsed.grid) {
      for (const cell of row) {
        if (!cell) continue;
        if (cell.color === 'w') whiteMat += MAT_VAL_ANY[cell.type];
        else blackMat += MAT_VAL_ANY[cell.type];
      }
    }
    for (const p of parsed.pockets.w) whiteMat += MAT_VAL_ANY[p];
    for (const p of parsed.pockets.b) blackMat += MAT_VAL_ANY[p];

    return {
      capturedByWhite: [],
      capturedByBlack: [],
      whiteDiff: whiteMat - blackMat,
      pockets: parsed.pockets,
    };
  }

  const isBig = isBigBoardVariant(variant);
  let startCounts: Record<Color, Record<string, number>>;
  if (variant === 'custom') {
    startCounts = {
      w: { q: 0, r: 0, b: 0, n: 0, p: 0, k: 0 },
      b: { q: 0, r: 0, b: 0, n: 0, p: 0, k: 0 },
    };
    const baseBoard = initialFen ? parseVariantBoard(initialFen, variant, modifiers) : parsed;
    for (const row of baseBoard.grid) {
      for (const cell of row) {
        if (!cell) continue;
        startCounts[cell.color][cell.type] = (startCounts[cell.color][cell.type] ?? 0) + 1;
      }
    }
  } else {
    startCounts = isBig
      ? {
          w: { q: 3, r: 4, b: 4, n: 4, p: 16, k: 1 },
          b: { q: 3, r: 4, b: 4, n: 4, p: 16, k: 1 },
        }
      : {
          w: { q: 1, r: 2, b: 2, n: 2, p: 8, k: 1 },
          b: { q: 1, r: 2, b: 2, n: 2, p: 8, k: 1 },
        };
  }
  const current: Record<Color, Record<string, number>> = {
    w: { q: 0, r: 0, b: 0, n: 0, p: 0, k: 0 },
    b: { q: 0, r: 0, b: 0, n: 0, p: 0, k: 0 },
  };

  const isRoyalQueen = modifiers.includes('queen-is-royal');
  const isBackrooms = variant === 'backrooms';
  const backroomsVals: Record<string, number> = { p: 1, n: 5, b: 3, r: 6, q: 7, k: 0 };
  let whiteMat = 0;
  let blackMat = 0;
  for (const row of parsed.grid) {
    for (const cell of row) {
      if (!cell) continue;
      current[cell.color][cell.type] = (current[cell.color][cell.type] ?? 0) + 1;
      const val =
        isRoyalQueen && cell.type === 'k'
          ? 1.5
          : isBackrooms
            ? (backroomsVals[cell.type] ?? MAT_VAL_ANY[cell.type])
            : MAT_VAL_ANY[cell.type];
      if (cell.color === 'w') whiteMat += val;
      else blackMat += val;
    }
  }

  const order: AnyPieceSymbol[] = isRoyalQueen
    ? ['q', 'r', 'b', 'n', 'k', 'p']
    : ['q', 'r', 'b', 'n', 'p'];
  const capturedByWhite: AnyPieceSymbol[] = [];
  const capturedByBlack: AnyPieceSymbol[] = [];

  for (const p of order) {
    const missingB = Math.max(0, startCounts.b[p] - current.b[p]);
    for (let i = 0; i < missingB; i++) capturedByWhite.push(p);
    const missingW = Math.max(0, startCounts.w[p] - current.w[p]);
    for (let i = 0; i < missingW; i++) capturedByBlack.push(p);
  }

  return {
    capturedByWhite,
    capturedByBlack,
    whiteDiff: Math.round((whiteMat - blackMat) * 10) / 10,
    pockets: { w: [], b: [] },
  };
}

/**
 * Generates premove target squares for any piece on any variant & modifier set.
 */
export function getVariantPremoveTargets(
  fen: string,
  variant: ChessVariant,
  from: string,
  playerColor: Color,
  modifiers: GameModifierId[] = [],
  fourWayPlayerColor?: FourWayColor,
): string[] {
  const parsed = parseVariantBoard(fen, variant, modifiers);
  const maxRange = modifiers.includes('max-range-3') ? 3 : Math.max(parsed.rows, parsed.cols) - 1;
  const pawnBack = modifiers.includes('pawn-backward');
  const controlOpp = modifiers.includes('control-opponent');

  // Tiny House reserve drop premove
  if (variant === 'tinyhouse' && from.startsWith('drop:')) {
    const dropType = from.slice(5) as AnyPieceSymbol;
    const targets: string[] = [];
    for (let r = 0; r < 4; r++) {
      if (dropType === 'p' && (r === 0 || r === 3)) continue;
      for (let f = 0; f < 4; f++) {
        targets.push(`${TH_FILES[f]}${TH_RANKS[r]}`);
      }
    }
    return targets;
  }

  let cell: BoardCellView | null = null;
  let r0 = -1;
  let f0 = -1;
  for (let r = 0; r < parsed.rows; r++) {
    for (let f = 0; f < parsed.cols; f++) {
      const c = parsed.grid[r][f];
      if (c && c.square === from) {
        cell = c;
        r0 = r;
        f0 = f;
      }
    }
  }
  if (!cell) return [];
  if (variant === 'fourway') {
    if (fourWayPlayerColor && cell.fourWayColor !== fourWayPlayerColor) return [];
    const targets: string[] = [];
    const addFw = (r: number, f: number) => {
      if (isFourWayPlayable(r, f)) targets.push(`${FW_FILES[f]}${FW_RANKS[r]}`);
    };
    const seat = cell.fourWayColor ?? 'w';
    switch (cell.type) {
      case 'p': {
        const dr = seat === 'w' ? -1 : seat === 'b' ? 1 : 0;
        const dc = seat === 'l' ? 1 : seat === 'd' ? -1 : 0;
        addFw(r0 + dr, f0 + dc);
        if ((seat === 'w' && r0 === 12) || (seat === 'b' && r0 === 1) || (seat === 'l' && f0 === 1) || (seat === 'd' && f0 === 12)) {
          addFw(r0 + dr * 2, f0 + dc * 2);
        }
        if (pawnBack) addFw(r0 - dr, f0 - dc);
        if (dr !== 0) {
          addFw(r0 + dr, f0 - 1);
          addFw(r0 + dr, f0 + 1);
        } else {
          addFw(r0 - 1, f0 + dc);
          addFw(r0 + 1, f0 + dc);
        }
        break;
      }
      case 'n':
        for (const [dr, df] of [[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]]) addFw(r0 + dr, f0 + df);
        break;
      case 'b':
        for (const [dr, df] of [[-1,-1],[-1,1],[1,-1],[1,1]]) {
          for (let s = 1; s <= maxRange; s++) addFw(r0 + dr * s, f0 + df * s);
        }
        break;
      case 'r':
        for (const [dr, df] of [[-1,0],[1,0],[0,-1],[0,1]]) {
          for (let s = 1; s <= maxRange; s++) addFw(r0 + dr * s, f0 + df * s);
        }
        break;
      case 'q':
        for (const [dr, df] of [[-1,-1],[-1,1],[1,-1],[1,1],[-1,0],[1,0],[0,-1],[0,1]]) {
          for (let s = 1; s <= maxRange; s++) addFw(r0 + dr * s, f0 + df * s);
        }
        break;
      case 'k':
        for (let dr = -1; dr <= 1; dr++) {
          for (let df = -1; df <= 1; df++) {
            if (dr === 0 && df === 0) continue;
            addFw(r0 + dr, f0 + df);
          }
        }
        break;
    }
    return targets;
  }
  if (cell.color !== playerColor && !controlOpp) return [];

  const pieceColor = cell.color;
  const targets: string[] = [];
  const add = (r: number, f: number) => {
    if (r >= 0 && r < parsed.rows && f >= 0 && f < parsed.cols) {
      targets.push(`${parsed.files[f]}${parsed.ranks[r]}`);
    }
  };

  const isBackrooms = variant === 'backrooms';
  switch (cell.type) {
    case 'p': {
      const dr = pieceColor === 'w' ? -1 : 1;
      add(r0 + dr, f0);
      add(r0 + dr, f0 - 1);
      add(r0 + dr, f0 + 1);
      if (pawnBack || isBackrooms) add(r0 - dr, f0);
      if (variant !== 'tinyhouse') {
        const startRow = pieceColor === 'w' ? parsed.rows - 2 : 1;
        if (r0 === startRow) {
          const maxSteps = variant === 'chess256' ? (modifiers.includes('max-range-3') ? 3 : 4) : 2;
          for (let step = 2; step <= maxSteps; step++) {
            add(r0 + step * dr, f0);
          }
        }
      }
      break;
    }
    case 'f': {
      for (const [dr, df] of [[-1, -1], [-1, 1], [1, -1], [1, 1]]) add(r0 + dr, f0 + df);
      break;
    }
    case 'w': {
      for (const [dr, df] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) add(r0 + dr, f0 + df);
      break;
    }
    case 'u':
    case 'n': {
      const kJumps: Array<[number, number]> = [
        [-2, -1], [-2, 1], [-1, -2], [-1, 2],
        [1, -2], [1, 2], [2, -1], [2, 1],
      ];
      if (isBackrooms) {
        kJumps.push([-2, -2], [-2, 2], [2, -2], [2, 2]);
      }
      for (const [dr, df] of kJumps) {
        add(r0 + dr, f0 + df);
      }
      break;
    }
    case 'b': {
      for (const [dr, df] of [[-1, -1], [-1, 1], [1, -1], [1, 1]]) {
        for (let s = 1; s <= maxRange; s++) {
          if (isBackrooms && s === 2) continue;
          add(r0 + dr * s, f0 + df * s);
        }
      }
      break;
    }
    case 'r': {
      for (const [dr, df] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
        for (let s = 1; s <= maxRange; s++) add(r0 + dr * s, f0 + df * s);
      }
      if (isBackrooms) {
        for (const [dr, df] of [[-1, -1], [-1, 1], [1, -1], [1, 1]]) add(r0 + dr, f0 + df);
      }
      break;
    }
    case 'q': {
      if (isBackrooms) {
        for (const [dr, df] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
          for (let s = 1; s <= maxRange; s++) add(r0 + dr * s, f0 + df * s);
        }
        for (const [dr, df] of [[-1, -1], [-1, 1], [1, -1], [1, 1]]) add(r0 + dr, f0 + df);
      } else {
        for (const [dr, df] of [
          [-1, -1], [-1, 1], [1, -1], [1, 1],
          [-1, 0], [1, 0], [0, -1], [0, 1],
        ]) {
          for (let s = 1; s <= maxRange; s++) add(r0 + dr * s, f0 + df * s);
        }
      }
      if (modifiers.includes('queen-is-royal')) {
        const homeRow = pieceColor === 'w' ? parsed.rows - 1 : 0;
        if (r0 === homeRow) {
          add(homeRow, 0);
          add(homeRow, parsed.cols - 1);
        }
      }
      break;
    }
    case 'k': {
      if (isBackrooms) {
        const fwd = pieceColor === 'w' ? -1 : 1;
        for (const [dr, df] of [
          [fwd, -1], [fwd, 0], [fwd, 1],
          [0, -1], [0, 1], [-fwd, 0],
        ]) {
          add(r0 + dr, f0 + df);
        }
      } else {
        for (let dr = -1; dr <= 1; dr++) {
          for (let df = -1; df <= 1; df++) {
            if (dr === 0 && df === 0) continue;
            add(r0 + dr, f0 + df);
          }
        }
      }
      if (isBigBoardVariant(variant)) {
        const homeRow = pieceColor === 'w' ? parsed.rows - 1 : 0;
        if (r0 === homeRow && f0 === 8) {
          add(homeRow, 11);
          add(homeRow, 5);
        }
      } else if (variant !== 'tinyhouse') {
        const homeRow = pieceColor === 'w' ? 7 : 0;
        if (r0 === homeRow) {
          add(homeRow, 6);
          add(homeRow, 2);
        }
      }
      break;
    }
  }

  return targets;
}

