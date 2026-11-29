import { Chess } from 'chess.js';

export interface OpeningLine {
  name: string;
  style: 'mainline' | 'sharp' | 'solid';
  moves: string[];
}

export interface BookMoveOption {
  uci: string;
  san: string;
  name: string;
  style: 'mainline' | 'sharp' | 'solid';
  weight: number;
}

export interface BookEntry {
  name: string;
  nextMoves: BookMoveOption[];
}

const OPENING_LINES: OpeningLine[] = [
  // Open Games (1.e4 e5)
  { name: 'Italian Game · Giuoco Piano', style: 'mainline', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'c3', 'Nf6', 'd3', 'd6', 'O-O', 'O-O'] },
  { name: 'Italian Game · Two Knights Defense', style: 'sharp', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nf6', 'Ng5', 'd5', 'exd5', 'Na5', 'Bb5+', 'c6', 'dxc6', 'bxc6'] },
  { name: 'Italian Game · Evans Gambit', style: 'sharp', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'b4', 'Bxb4', 'c3', 'Ba5', 'd4', 'exd4', 'O-O'] },
  { name: 'Ruy Lopez · Morphy Defense', style: 'mainline', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'Nf6', 'O-O', 'Be7', 'Re1', 'b5', 'Bb3', 'd6', 'c3', 'O-O'] },
  { name: 'Ruy Lopez · Berlin Defense', style: 'solid', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'Nf6', 'O-O', 'Nxe4', 'd4', 'Nd6', 'Bxc6', 'dxc6', 'dxe5', 'Nf5', 'Qxd8+', 'Kxd8'] },
  { name: 'Ruy Lopez · Marshall Attack', style: 'sharp', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'Nf6', 'O-O', 'Be7', 'Re1', 'b5', 'Bb3', 'O-O', 'c3', 'd5'] },
  { name: 'Scotch Game', style: 'sharp', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'd4', 'exd4', 'Nxd4', 'Nf6', 'Nxc6', 'bxc6', 'e5', 'Qe7', 'Qe2', 'Nd5'] },
  { name: 'Scotch Gambit', style: 'sharp', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'd4', 'exd4', 'Bc4', 'Nf6', 'e5', 'd5', 'Bb5', 'Ne4'] },
  { name: 'Petrov Defense · Classical', style: 'solid', moves: ['e4', 'e5', 'Nf3', 'Nf6', 'Nxe5', 'd6', 'Nf3', 'Nxe4', 'd4', 'd5', 'Bd3', 'Nc6', 'O-O', 'Be7'] },
  { name: 'Four Knights Game · Symmetrical', style: 'solid', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Nc3', 'Nf6', 'Bb5', 'Bb4', 'O-O', 'O-O', 'd3', 'd6'] },
  { name: 'Vienna Gambit', style: 'sharp', moves: ['e4', 'e5', 'Nc3', 'Nf6', 'f4', 'd5', 'fxe5', 'Nxe4', 'Nf3', 'Be7', 'd4', 'O-O'] },
  { name: 'Vienna Game · Max Lange', style: 'sharp', moves: ['e4', 'e5', 'Nc3', 'Nc6', 'Bc4', 'Nf6', 'd3', 'Bc5', 'f4', 'd6'] },
  { name: "King's Gambit Accepted", style: 'sharp', moves: ['e4', 'e5', 'f4', 'exf4', 'Nf3', 'g5', 'h4', 'g4', 'Ne5', 'Nf6', 'Bc4', 'd5'] },
  { name: "King's Gambit · Falkbeer Countergambit", style: 'sharp', moves: ['e4', 'e5', 'f4', 'd5', 'exd5', 'e4', 'd3', 'Nf6', 'dxe4', 'Nxe4'] },
  { name: 'Philidor Defense', style: 'solid', moves: ['e4', 'e5', 'Nf3', 'd6', 'd4', 'exd4', 'Nxd4', 'Nf6', 'Nc3', 'Be7'] },

  // Sicilian Defense (1.e4 c5)
  { name: 'Sicilian Defense · Najdorf', style: 'sharp', moves: ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'a6', 'Be3', 'e5', 'Nb3', 'Be6', 'f3'] },
  { name: 'Sicilian Defense · English Attack', style: 'sharp', moves: ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'a6', 'f3', 'e6', 'Be3', 'b5', 'Qd2'] },
  { name: 'Sicilian Defense · Dragon', style: 'sharp', moves: ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'g6', 'Be3', 'Bg7', 'f3', 'O-O', 'Qd2', 'Nc6'] },
  { name: 'Sicilian Defense · Sveshnikov', style: 'sharp', moves: ['e4', 'c5', 'Nf3', 'Nc6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'e5', 'Ndb5', 'd6', 'Bg5', 'a6', 'Na3', 'b5'] },
  { name: 'Sicilian Defense · Classical', style: 'mainline', moves: ['e4', 'c5', 'Nf3', 'Nc6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'd6', 'Bc4', 'e6', 'Be3', 'Be7'] },
  { name: 'Sicilian Defense · Rossolimo', style: 'solid', moves: ['e4', 'c5', 'Nf3', 'Nc6', 'Bb5', 'g6', 'O-O', 'Bg7', 'Re1', 'e5', 'Bxc6', 'dxc6'] },
  { name: 'Sicilian Defense · Alapin', style: 'solid', moves: ['e4', 'c5', 'c3', 'Nf6', 'e5', 'Nd5', 'd4', 'cxd4', 'Nf3', 'Nc6', 'cxd4', 'd6'] },
  { name: 'Sicilian Defense · Closed', style: 'mainline', moves: ['e4', 'c5', 'Nc3', 'Nc6', 'g3', 'g6', 'Bg2', 'Bg7', 'd3', 'd6', 'f4', 'e6'] },
  { name: 'Sicilian Defense · Smith-Morra Gambit', style: 'sharp', moves: ['e4', 'c5', 'd4', 'cxd4', 'c3', 'dxc3', 'Nxc3', 'Nc6', 'Nf3', 'd6', 'Bc4', 'e6'] },

  // Semi-Open Defenses
  { name: 'French Defense · Advance', style: 'mainline', moves: ['e4', 'e6', 'd4', 'd5', 'e5', 'c5', 'c3', 'Nc6', 'Nf3', 'Qb6', 'a3', 'c4'] },
  { name: 'French Defense · Classical', style: 'mainline', moves: ['e4', 'e6', 'd4', 'd5', 'Nc3', 'Nf6', 'Bg5', 'Be7', 'e5', 'Nfd7', 'Bxe7', 'Qxe7'] },
  { name: 'French Defense · Winawer', style: 'sharp', moves: ['e4', 'e6', 'd4', 'd5', 'Nc3', 'Bb4', 'e5', 'c5', 'a3', 'Bxc3+', 'bxc3', 'Ne7', 'Qg4'] },
  { name: 'French Defense · Exchange', style: 'solid', moves: ['e4', 'e6', 'd4', 'd5', 'exd5', 'exd5', 'Nf3', 'Nf6', 'Bd3', 'Bd6', 'O-O', 'O-O'] },
  { name: 'Caro-Kann Defense · Classical', style: 'solid', moves: ['e4', 'c6', 'd4', 'd5', 'Nc3', 'dxe4', 'Nxe4', 'Bf5', 'Ng3', 'Bg6', 'h4', 'h6', 'Nf3', 'Nd7'] },
  { name: 'Caro-Kann Defense · Advance', style: 'mainline', moves: ['e4', 'c6', 'd4', 'd5', 'e5', 'Bf5', 'Nf3', 'e6', 'Be2', 'c5', 'Be3', 'cxd4', 'Nxd4'] },
  { name: 'Caro-Kann Defense · Exchange', style: 'solid', moves: ['e4', 'c6', 'd4', 'd5', 'exd5', 'cxd5', 'Bd3', 'Nc6', 'c3', 'Nf6', 'Bf4', 'Bg4'] },
  { name: 'Scandinavian Defense', style: 'mainline', moves: ['e4', 'd5', 'exd5', 'Qxd5', 'Nc3', 'Qa5', 'd4', 'Nf6', 'Nf3', 'Bf5', 'Bc4', 'e6'] },
  { name: 'Pirc Defense · Austrian Attack', style: 'sharp', moves: ['e4', 'd6', 'd4', 'Nf6', 'Nc3', 'g6', 'f4', 'Bg7', 'Nf3', 'O-O', 'Bd3', 'Na6'] },
  { name: 'Alekhine Defense', style: 'sharp', moves: ['e4', 'Nf6', 'e5', 'Nd5', 'd4', 'd6', 'Nf3', 'Bg4', 'Be2', 'e6', 'O-O', 'Be7'] },

  // Closed Games (1.d4 d5)
  { name: "Queen's Gambit Declined", style: 'mainline', moves: ['d4', 'd5', 'c4', 'e6', 'Nc3', 'Nf6', 'Bg5', 'Be7', 'e3', 'O-O', 'Nf3', 'h6', 'Bh4', 'b6'] },
  { name: "Queen's Gambit Declined · Exchange", style: 'solid', moves: ['d4', 'd5', 'c4', 'e6', 'Nc3', 'Nf6', 'cxd5', 'exd5', 'Bg5', 'Be7', 'e3', 'c6', 'Bd3', 'Nbd7'] },
  { name: "Queen's Gambit Accepted", style: 'mainline', moves: ['d4', 'd5', 'c4', 'dxc4', 'Nf3', 'Nf6', 'e3', 'e6', 'Bxc4', 'c5', 'O-O', 'a6'] },
  { name: 'Slav Defense · Mainline', style: 'solid', moves: ['d4', 'd5', 'c4', 'c6', 'Nf3', 'Nf6', 'Nc3', 'dxc4', 'a4', 'Bf5', 'e3', 'e6', 'Bxc4', 'Bb4'] },
  { name: 'Slav Defense · Exchange', style: 'solid', moves: ['d4', 'd5', 'c4', 'c6', 'cxd5', 'cxd5', 'Nc3', 'Nf6', 'Bf4', 'Nc6', 'e3', 'Bf5'] },
  { name: 'Semi-Slav Defense', style: 'sharp', moves: ['d4', 'd5', 'c4', 'c6', 'Nf3', 'Nf6', 'Nc3', 'e6', 'e3', 'Nbd7', 'Bd3', 'dxc4', 'Bxc4', 'b5'] },
  { name: 'London System', style: 'solid', moves: ['d4', 'd5', 'Bf4', 'Nf6', 'e3', 'e6', 'Nd2', 'c5', 'c3', 'Nc6', 'Ngf3', 'Bd6', 'Bg3', 'O-O'] },
  { name: 'London System · Jobava', style: 'sharp', moves: ['d4', 'd5', 'Nc3', 'Nf6', 'Bf4', 'e6', 'e3', 'Bd6', 'Bg3', 'O-O', 'Bd3'] },
  { name: 'Catalan Opening', style: 'mainline', moves: ['d4', 'Nf6', 'c4', 'e6', 'g3', 'd5', 'Bg2', 'Be7', 'Nf3', 'O-O', 'O-O', 'dxc4', 'Qc2'] },

  // Indian Defenses (1.d4 Nf6)
  { name: "King's Indian Defense · Classical", style: 'sharp', moves: ['d4', 'Nf6', 'c4', 'g6', 'Nc3', 'Bg7', 'e4', 'd6', 'Nf3', 'O-O', 'Be2', 'e5', 'O-O', 'Nc6', 'd5', 'Ne7'] },
  { name: "King's Indian Defense · Sämisch", style: 'sharp', moves: ['d4', 'Nf6', 'c4', 'g6', 'Nc3', 'Bg7', 'e4', 'd6', 'f3', 'O-O', 'Be3', 'e5', 'd5', 'c6'] },
  { name: 'Nimzo-Indian Defense', style: 'mainline', moves: ['d4', 'Nf6', 'c4', 'e6', 'Nc3', 'Bb4', 'e3', 'O-O', 'Bd3', 'd5', 'Nf3', 'c5', 'O-O'] },
  { name: 'Grünfeld Defense · Exchange', style: 'sharp', moves: ['d4', 'Nf6', 'c4', 'g6', 'Nc3', 'd5', 'cxd5', 'Nxd5', 'e4', 'Nxc3', 'bxc3', 'Bg7', 'Bc4', 'c5'] },
  { name: 'Benoni Defense · Modern', style: 'sharp', moves: ['d4', 'Nf6', 'c4', 'c5', 'd5', 'e6', 'Nc3', 'exd5', 'cxd5', 'd6', 'e4', 'g6', 'Nf3', 'Bg7'] },
  { name: 'Dutch Defense · Leningrad', style: 'sharp', moves: ['d4', 'f5', 'g3', 'Nf6', 'Bg2', 'g6', 'Nf3', 'Bg7', 'O-O', 'O-O', 'c4', 'd6'] },
  { name: "Queen's Indian Defense", style: 'solid', moves: ['d4', 'Nf6', 'c4', 'e6', 'Nf3', 'b6', 'g3', 'Ba6', 'b3', 'Bb4+', 'Bd2', 'Be7', 'Bg2'] },
  { name: 'Trompowsky Attack', style: 'sharp', moves: ['d4', 'Nf6', 'Bg5', 'Ne4', 'Bf4', 'd5', 'e3', 'c5', 'Bd3', 'Nf6'] },

  // Flank Openings (1.c4, 1.Nf3)
  { name: 'English Opening · Symmetrical', style: 'solid', moves: ['c4', 'c5', 'Nc3', 'Nc6', 'g3', 'g6', 'Bg2', 'Bg7', 'Nf3', 'Nf6', 'O-O', 'O-O'] },
  { name: 'English Opening · Reversed Sicilian', style: 'mainline', moves: ['c4', 'e5', 'Nc3', 'Nf6', 'Nf3', 'Nc6', 'g3', 'd5', 'cxd5', 'Nxd5', 'Bg2', 'Nb6'] },
  { name: 'Réti Opening', style: 'solid', moves: ['Nf3', 'd5', 'g3', 'Nf6', 'Bg2', 'c6', 'O-O', 'Bf5', 'd3', 'e6'] },
  { name: "King's Indian Attack", style: 'mainline', moves: ['Nf3', 'd5', 'g3', 'Nf6', 'Bg2', 'e6', 'O-O', 'Be7', 'd3', 'O-O', 'Nbd2'] },
];

export function simplifyFen(fen: string): string {
  const parts = fen.split(' ');
  // Piece placement, side to move, castling rights, en passant
  return `${parts[0]} ${parts[1]} ${parts[2]} ${parts[3]}`;
}

let cachedBook: Map<string, BookEntry> | null = null;
let cachedPositionNames: Map<string, string> | null = null;

function buildBook() {
  if (cachedBook && cachedPositionNames) return;
  cachedBook = new Map<string, BookEntry>();
  cachedPositionNames = new Map<string, string>();

  const chess = new Chess();
  for (const line of OPENING_LINES) {
    chess.reset();
    for (let i = 0; i < line.moves.length; i++) {
      const fenBefore = simplifyFen(chess.fen());
      const san = line.moves[i];
      let moveObj;
      try {
        moveObj = chess.move(san);
      } catch {
        break;
      }
      if (!moveObj) break;

      const uci = `${moveObj.from}${moveObj.to}${moveObj.promotion ?? ''}`;
      const fenAfter = simplifyFen(chess.fen());

      // Record opening name for the resulting position
      if (!cachedPositionNames.has(fenAfter) || i >= 3) {
        cachedPositionNames.set(fenAfter, line.name);
      }

      let entry = cachedBook.get(fenBefore);
      if (!entry) {
        entry = { name: line.name, nextMoves: [] };
        cachedBook.set(fenBefore, entry);
      }

      const existing = entry.nextMoves.find((m) => m.uci === uci);
      if (existing) {
        existing.weight += 1;
        if (line.style === 'sharp') existing.style = 'sharp';
      } else {
        entry.nextMoves.push({
          uci,
          san: moveObj.san,
          name: line.name,
          style: line.style,
          weight: 1,
        });
      }
    }
  }
}

export function getBookOptions(fen: string): BookMoveOption[] {
  buildBook();
  const key = simplifyFen(fen);
  return cachedBook?.get(key)?.nextMoves ?? [];
}

export function getOpeningNameForFen(fen: string): string | null {
  buildBook();
  const key = simplifyFen(fen);
  return cachedPositionNames?.get(key) ?? null;
}

export function isBookMove(fenBefore: string, uci: string): { isBook: boolean; openingName?: string } {
  buildBook();
  const key = simplifyFen(fenBefore);
  const entry = cachedBook?.get(key);
  if (!entry) return { isBook: false };
  const match = entry.nextMoves.find((m) => m.uci === uci);
  if (match) {
    return { isBook: true, openingName: match.name };
  }
  return { isBook: false };
}
