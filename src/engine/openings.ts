import { Chess } from 'chess.js';
import { OPENING_LINES, type OpeningLine } from './openings.1.ts';

export type { OpeningLine };

export interface BookMoveOption {
  uci: string;
  san: string;
  name: string;
  fenAfter: string;
  style: 'mainline' | 'sharp' | 'solid';
  weight: number;
  tags: Set<'alien-white' | 'alien-black'>;
}

export interface BookEntry {
  name: string;
  nextMoves: BookMoveOption[];
}

export function simplifyFen(fen: string): string {
  const parts = fen.split(' ');
  // Piece placement, side to move, castling rights, en passant
  return `${parts[0]} ${parts[1]} ${parts[2]} ${parts[3]}`;
}

let cachedBook: Map<string, BookEntry> | null = null;
let cachedPositionNames: Map<string, string> | null = null;
let cachedExactPositions: Set<string> | null = null;

function buildBook() {
  if (cachedBook && cachedPositionNames && cachedExactPositions) return;
  cachedBook = new Map<string, BookEntry>();
  cachedPositionNames = new Map<string, string>();
  cachedExactPositions = new Set<string>();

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
      const isLineEndpoint = i === line.moves.length - 1;

      // Preserve exact short/parent names (e.g. 1.e4 -> "King's Pawn Opening",
      // 1.e4 c6 -> "Caro-Kann Defense") so deeper lines never mislabel early plies.
      if (isLineEndpoint) {
        cachedPositionNames.set(fenAfter, line.name);
        cachedExactPositions.add(fenAfter);
      } else if (!cachedPositionNames.has(fenAfter)) {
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
        if (line.tags) {
          for (const t of line.tags) existing.tags.add(t);
        }
      } else {
        entry.nextMoves.push({
          uci,
          san: moveObj.san,
          name: line.name,
          fenAfter,
          style: line.style,
          weight: 1,
          tags: new Set(line.tags ?? []),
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
    const resolvedName = cachedPositionNames?.get(match.fenAfter) ?? match.name;
    return { isBook: true, openingName: resolvedName };
  }
  return { isBook: false };
}

/**
 * Specialized opening repertoire selector for Witty Alien (CM Volen Dyulgerov).
 * Actively steers into the Alien Gambit (1.e4 c6 2.d4 d5 3.Nc3 dxe4 4.Nxe4 Nf6 5.Ng5 h6 6.Nxf7!),
 * Martian Gambit (7.Ne6!), Scandinavian Alien Gambit, Fried Liver, Danish/Evans/Halloween Gambits as White,
 * and the Elephant Gambit / Stafford Gambit / Traxler / Englund / Budapest / Benko Gambits as Black.
 */
export function getWittyAlienBookMove(fen: string, side: number): BookMoveOption | null {
  buildBook();
  const options = getBookOptions(fen);
  if (options.length === 0) return null;

  const targetTag = side === 1 ? 'alien-white' : 'alien-black';

  // Priority 1: ALWAYS slam the signature Alien (Nxf7!), Martian (Ne6!), or Fried Liver (Nxf7!) sacrifice!
  const signatureSacMoves = new Set(['g5f7', 'g5e6', 'g4f2', 'g4e3']);
  const exactSignature = options.find((o) => signatureSacMoves.has(o.uci));
  if (exactSignature) return exactSignature;

  // Priority 2: Always play Ng5 setup move whenever an Alien/Martian/Fried Liver line has it!
  const ng5Setup = options.find((o) => o.tags.has(targetTag) && (o.uci === 'e4g5' || o.uci === 'f3g5'));
  if (ng5Setup) return ng5Setup;

  // Priority 3: Tagged Witty Alien repertoire moves
  const tagged = options.filter((o) => o.tags.has(targetTag));
  if (tagged.length > 0) {
    if (side === 1) {
      // On move 1 as White, always play 1.e4
      const e4 = tagged.find((o) => o.uci === 'e2e4');
      if (e4 && options.length >= 10) return e4;
      // Against Caro-Kann / French / Scandinavian, ALWAYS prefer Nc3 (Alien Gambit move order!)
      const nc3 = tagged.find(
        (o) =>
          o.uci === 'b1c3' &&
          (o.name.includes('Caro-Kann') || o.name.includes('Alien') || o.name.includes('French') || o.name.includes('Scandinavian')),
      );
      if (nc3) return nc3;
      // Against 1.e4 e5, prefer Nf3 (heading for Fried Liver / Two Knights / Evans) or Nc3/d4
      const alienDirect = tagged.find(
        (o) => o.name.includes('Alien Gambit') || o.name.includes('Martian Gambit'),
      );
      if (alienDirect) return alienDirect;
    }
    return tagged[Math.floor(Math.random() * tagged.length)];
  }

  // Priority 4: Any sharp gambit line in the opening book
  const sharp = options.filter((o) => o.style === 'sharp');
  if (sharp.length > 0 && Math.random() < 0.8) {
    return sharp[Math.floor(Math.random() * sharp.length)];
  }

  return null;
}
