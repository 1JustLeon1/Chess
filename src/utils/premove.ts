import type { Chess, Color, Square } from 'chess.js';

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] as const;

function toSquare(file: number, rank: number): Square | null {
  if (file < 0 || file > 7 || rank < 0 || rank > 7) return null;
  return `${FILES[file]}${rank + 1}` as Square;
}

function fromSquare(sq: Square): [number, number] {
  const file = sq.charCodeAt(0) - 97;
  const rank = parseInt(sq[1], 10) - 1;
  return [file, rank];
}

/**
 * Generates all squares a player's piece could potentially move to as a premove
 * on the opponent's turn (ignoring intervening pieces except friendly king castling rules).
 */
export function getPremoveTargets(chess: Chess, square: Square, playerColor: Color): Square[] {
  const piece = chess.get(square);
  if (!piece || piece.color !== playerColor) return [];

  const [f, r] = fromSquare(square);
  const targets: Square[] = [];

  const add = (nf: number, nr: number) => {
    const s = toSquare(nf, nr);
    if (s) targets.push(s);
  };

  switch (piece.type) {
    case 'p': {
      const dir = playerColor === 'w' ? 1 : -1;
      const startRank = playerColor === 'w' ? 1 : 6;
      add(f, r + dir);
      if (r === startRank) add(f, r + 2 * dir);
      // Diagonal captures (including en passant possibilities)
      add(f - 1, r + dir);
      add(f + 1, r + dir);
      break;
    }
    case 'n': {
      const jumps = [
        [-2, -1], [-2, 1], [-1, -2], [-1, 2],
        [1, -2], [1, 2], [2, -1], [2, 1],
      ];
      for (const [df, dr] of jumps) add(f + df, r + dr);
      break;
    }
    case 'b': {
      const dirs = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
      for (const [df, dr] of dirs) {
        for (let step = 1; step < 8; step++) {
          const s = toSquare(f + df * step, r + dr * step);
          if (!s) break;
          targets.push(s);
        }
      }
      break;
    }
    case 'r': {
      const dirs = [[-1, 0], [1, 0], [0, -1], [0, 1]];
      for (const [df, dr] of dirs) {
        for (let step = 1; step < 8; step++) {
          const s = toSquare(f + df * step, r + dr * step);
          if (!s) break;
          targets.push(s);
        }
      }
      break;
    }
    case 'q': {
      const dirs = [
        [-1, -1], [-1, 1], [1, -1], [1, 1],
        [-1, 0], [1, 0], [0, -1], [0, 1],
      ];
      for (const [df, dr] of dirs) {
        for (let step = 1; step < 8; step++) {
          const s = toSquare(f + df * step, r + dr * step);
          if (!s) break;
          targets.push(s);
        }
      }
      break;
    }
    case 'k': {
      for (let df = -1; df <= 1; df++) {
        for (let dr = -1; dr <= 1; dr++) {
          if (df === 0 && dr === 0) continue;
          add(f + df, r + dr);
        }
      }
      // Allow castling premoves if king is on home square
      const homeRank = playerColor === 'w' ? 0 : 7;
      if (f === 4 && r === homeRank) {
        const rights = chess.getCastlingRights(playerColor);
        if (rights.k) add(6, homeRank);
        if (rights.q) add(2, homeRank);
      }
      break;
    }
  }

  return targets;
}

export function isPremovePromotion(chess: Chess, from: Square, to: Square, playerColor: Color): boolean {
  const piece = chess.get(from);
  if (!piece || piece.type !== 'p' || piece.color !== playerColor) return false;
  return (playerColor === 'w' && to[1] === '8') || (playerColor === 'b' && to[1] === '1');
}
