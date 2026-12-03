import type { Color, PieceSymbol, Square } from 'chess.js';
import type { BotMoveResponse, ChessVariant, GameModifierId } from '../types/chess.ts';
import { FastChessEngine, type Standard8x8Variant } from './fastEngine.ts';
import { generateTinyhouseCheatMove } from './tinyhouseEngine.ts';
import { simplifyFen } from './openings.ts';

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] as const;

interface BoardCell {
  type: PieceSymbol;
  color: Color;
}

const PIECE_NAME: Record<PieceSymbol, string> = {
  p: 'Pawn',
  n: 'Knight',
  b: 'Bishop',
  r: 'Rook',
  q: 'Queen',
  k: 'King',
};

const PIECE_LETTER: Record<PieceSymbol, string> = {
  p: '',
  n: 'N',
  b: 'B',
  r: 'R',
  q: 'Q',
  k: 'K',
};

function sqToCoords(sq: Square): [number, number] {
  const f = sq.charCodeAt(0) - 97;
  const r = 8 - parseInt(sq[1], 10); // 0 = rank 8, 7 = rank 1
  return [r, f];
}

function coordsToSq(r: number, f: number): Square | null {
  if (r < 0 || r > 7 || f < 0 || f > 7) return null;
  return `${FILES[f]}${8 - r}` as Square;
}

function shuffle<T>(arr: T[]): T[] {
  const out = [...arr];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function boardToPlacement(grid: Array<Array<BoardCell | null>>): string {
  const rows: string[] = [];
  for (let r = 0; r < 8; r++) {
    let rowStr = '';
    let empty = 0;
    for (let f = 0; f < 8; f++) {
      const cell = grid[r][f];
      if (!cell) {
        empty++;
      } else {
        if (empty > 0) {
          rowStr += empty;
          empty = 0;
        }
        rowStr += cell.color === 'w' ? cell.type.toUpperCase() : cell.type;
      }
    }
    if (empty > 0) rowStr += empty;
    rows.push(rowStr);
  }
  return rows.join('/');
}

function parseGridFromFen(fen: string): { grid: Array<Array<BoardCell | null>>; turn: Color } {
  const parts = fen.trim().split(/\s+/);
  const rows = parts[0].split('/');
  const grid: Array<Array<BoardCell | null>> = [];
  for (let r = 0; r < 8; r++) {
    const row: Array<BoardCell | null> = [];
    for (const ch of rows[r] ?? '') {
      if (ch >= '1' && ch <= '8') {
        const n = parseInt(ch, 10);
        for (let i = 0; i < n; i++) row.push(null);
      } else {
        const lower = ch.toLowerCase() as PieceSymbol;
        row.push({ type: lower, color: ch === ch.toUpperCase() ? 'w' : 'b' });
      }
    }
    while (row.length < 8) row.push(null);
    grid.push(row);
  }
  return { grid, turn: parts[1] === 'b' ? 'b' : 'w' };
}

function cloneGridData(grid: Array<Array<BoardCell | null>>): Array<Array<BoardCell | null>> {
  return grid.map((row) => row.map((cell) => (cell ? { ...cell } : null)));
}

function sanitizeCastling(
  grid: Array<Array<BoardCell | null>>,
  rawCastling: string,
  isRoyalQueen = false,
): string {
  const parts = rawCastling.split('|');
  const kRaw = parts[0] ?? '-';
  let out = '';
  const hasWK = grid[7][4]?.color === 'w' && grid[7][4]?.type === 'k';
  const hasBK = grid[0][4]?.color === 'b' && grid[0][4]?.type === 'k';
  if (kRaw.includes('K') && hasWK && grid[7][7]?.color === 'w' && grid[7][7]?.type === 'r') out += 'K';
  if (kRaw.includes('Q') && hasWK && grid[7][0]?.color === 'w' && grid[7][0]?.type === 'r') out += 'Q';
  if (kRaw.includes('k') && hasBK && grid[0][7]?.color === 'b' && grid[0][7]?.type === 'r') out += 'k';
  if (kRaw.includes('q') && hasBK && grid[0][0]?.color === 'b' && grid[0][0]?.type === 'r') out += 'q';
  const kStr = out || '-';
  if (!isRoyalQueen) return kStr;
  const qRaw = parts.length > 1 ? parts[1] : kRaw;
  let qOut = '';
  const hasWQ = grid[7][3]?.color === 'w' && grid[7][3]?.type === 'q';
  const hasBQ = grid[0][3]?.color === 'b' && grid[0][3]?.type === 'q';
  if (qRaw.includes('K') && hasWQ && grid[7][7]?.color === 'w' && grid[7][7]?.type === 'r') qOut += 'K';
  if (qRaw.includes('Q') && hasWQ && grid[7][0]?.color === 'w' && grid[7][0]?.type === 'r') qOut += 'Q';
  if (qRaw.includes('k') && hasBQ && grid[0][7]?.color === 'b' && grid[0][7]?.type === 'r') qOut += 'k';
  if (qRaw.includes('q') && hasBQ && grid[0][0]?.color === 'b' && grid[0][0]?.type === 'r') qOut += 'q';
  return `${kStr}|${qOut || '-'}`;
}

function isInCheckAfter(fen: string, variant: Standard8x8Variant, modifiers: GameModifierId[]): boolean {
  const probe = new FastChessEngine();
  probe.loadFen(fen, undefined, variant, modifiers);
  return probe.isInCheck(probe.turn);
}

/**
 * Validates that a mutated Cheat GPT board produces a 100% playable FEN across any 8x8 variant & modifier set.
 */
function buildAndValidateCheatFen(
  grid: Array<Array<BoardCell | null>>,
  origFen: string,
  botColor: Color,
  seenPositions: Map<string, number>,
  variant: Standard8x8Variant,
  modifiers: GameModifierId[],
): string | null {
  const isExtinction = modifiers.includes('extinction');
  const isRoyalQueen = modifiers.includes('queen-is-royal');
  const isNoPromo = modifiers.includes('no-promotion');
  let wk = 0;
  let bk = 0;
  let wq = 0;
  let bq = 0;
  for (let r = 0; r < 8; r++) {
    for (let f = 0; f < 8; f++) {
      const c = grid[r][f];
      if (!c) continue;
      if (c.type === 'k') {
        if (c.color === 'w') wk++;
        else bk++;
      } else if (c.type === 'q') {
        if (c.color === 'w') wq++;
        else bq++;
      }
      if (!isNoPromo && c.type === 'p' && (r === 0 || r === 7)) return null;
    }
  }
  if (isRoyalQueen) {
    if (wq < 1 || bq < 1 || wk > 1 || bk > 1) return null;
  } else if (!isExtinction && (wk !== 1 || bk !== 1)) {
    return null;
  }

  const parts = origFen.split(' ');
  const nextTurn: Color = botColor === 'w' ? 'b' : 'w';
  const castling = variant === 'fischer' ? '-' : sanitizeCastling(grid, parts[2] || '-', isRoyalQueen);
  const fullmove = parseInt(parts[5] || '1', 10) + (botColor === 'b' ? 1 : 0);
  const candidateFen = `${boardToPlacement(grid)} ${nextTurn} ${castling} - 0 ${fullmove}`;

  // Avoid repetition draws
  const key = simplifyFen(candidateFen);
  if ((seenPositions.get(key) ?? 0) >= 1) return null;

  // Verify FastChessEngine loads it cleanly and Cheat GPT did not leave its OWN royal piece(s) attacked
  const probe = new FastChessEngine();
  probe.loadFen(candidateFen, undefined, variant, modifiers);
  const botSide = botColor === 'w' ? 1 : -1;
  if (!probe.isNoCheckMode() && probe.isRoyalInCheck(botSide)) return null;

  return candidateFen;
}

/**
 * Generates a hilarious, ChatGPT-inspired illegal chess move adapted for ANY variant & modifier set.
 */
export function generateCheatMove(
  fen: string,
  seenPositions: Map<string, number>,
  variant: ChessVariant = 'standard',
  modifiers: GameModifierId[] = [],
): Extract<BotMoveResponse, { kind: 'cheat' }> | null {
  if (variant === 'tinyhouse') {
    return generateTinyhouseCheatMove(fen, seenPositions);
  }

  const v8 = variant as Standard8x8Variant;
  const { grid: baseGrid, turn: botColor } = parseGridFromFen(fen);
  const oppColor: Color = botColor === 'w' ? 'b' : 'w';

  const friendlyPieces: Array<{ sq: Square; r: number; f: number; type: PieceSymbol }> = [];
  const oppPieces: Array<{ sq: Square; r: number; f: number; type: PieceSymbol }> = [];
  const emptySquares: Array<{ sq: Square; r: number; f: number }> = [];

  for (let r = 0; r < 8; r++) {
    for (let f = 0; f < 8; f++) {
      const sq = coordsToSq(r, f)!;
      const cell = baseGrid[r][f];
      if (!cell) {
        emptySquares.push({ sq, r, f });
      } else if (cell.color === botColor) {
        friendlyPieces.push({ sq, r, f, type: cell.type });
      } else {
        oppPieces.push({ sq, r, f, type: cell.type });
      }
    }
  }

  const probe = new FastChessEngine();
  probe.loadFen(fen, undefined, v8, modifiers);
  const legalUcis = new Set(
    probe.generateLegalMoves().map((m) => {
      const fSq = m & 0x7f;
      const tSq = (m >> 7) & 0x7f;
      return `${FILES[fSq & 7]}${8 - (fSq >> 4)}${FILES[tSq & 7]}${8 - (tSq >> 4)}`;
    }),
  );

  // Try cheat types in a shuffled weighted order (skip move-opponent when Puppet Master already makes it legal!)
  const baseStrategies = [
    'summon',
    'summon',
    'knight-as-bishop',
    'knight-as-bishop',
    ...(modifiers.includes('control-opponent') ? [] : ['move-opponent', 'move-opponent']),
    'illegal-jump',
    'teleport',
    'early-promote',
    'friendly-fire',
  ];
  const strategies = shuffle(baseStrategies);

  const royalType: PieceSymbol = modifiers.includes('queen-is-royal') ? 'q' : 'k';
  const royalLabel = modifiers.includes('queen-is-royal') ? 'Royal Queen' : 'King';

  for (const strat of strategies) {
    // 1. SUMMON A PIECE OUT OF THIN AIR
    if (strat === 'summon' && emptySquares.length > 0 && friendlyPieces.length < 18) {
      const centralEmpty = shuffle(
        emptySquares.filter((s) => s.r >= 1 && s.r <= 6),
      );
      const summonPool: PieceSymbol[] = modifiers.includes('queen-is-royal')
        ? ['n', 'b', 'r', 'r', 'n', 'b']
        : ['n', 'b', 'r', 'r', 'n', 'b', 'q'];
      const summonType = summonPool[Math.floor(Math.random() * summonPool.length)];

      for (const target of centralEmpty.slice(0, 14)) {
        const g = cloneGridData(baseGrid);
        g[target.r][target.f] = { type: summonType, color: botColor };
        const nextFen = buildAndValidateCheatFen(g, fen, botColor, seenPositions, v8, modifiers);
        if (nextFen) {
          const checkSuffix = isInCheckAfter(nextFen, v8, modifiers)
            ? ` It even puts the opposing ${royalLabel} in check!`
            : '';
          return {
            kind: 'cheat',
            fenAfter: nextFen,
            from: target.sq,
            to: target.sq,
            san: `${PIECE_LETTER[summonType]}@${target.sq}*`,
            piece: summonType,
            comment: `Summoned a ${PIECE_NAME[summonType]} onto ${target.sq}.`,
            detailedExplanation: `Cheat GPT played an illegal move — it summoned a brand-new ${PIECE_NAME[summonType]} out of thin air onto ${target.sq}. That piece never existed on the board before.${checkSuffix}`,
            evalAfter: { cp: 0, mate: null },
          };
        }
      }
    }

    // 2. KNIGHT MOVES DIAGONALLY LIKE A BISHOP
    if (strat === 'knight-as-bishop') {
      const knights = shuffle(friendlyPieces.filter((p) => p.type === 'n'));
      const diagDirs = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
      for (const kn of knights) {
        const candidates: Array<{ r: number; f: number; sq: Square; cap: boolean }> = [];
        for (const [dr, df] of diagDirs) {
          for (let dist = 2; dist <= 5; dist++) {
            const nr = kn.r + dr * dist;
            const nf = kn.f + df * dist;
            const nsq = coordsToSq(nr, nf);
            if (!nsq) break;
            const occ = baseGrid[nr][nf];
            if (!occ) {
              candidates.push({ r: nr, f: nf, sq: nsq, cap: false });
            } else {
              if (occ.color === oppColor && occ.type !== royalType) {
                candidates.push({ r: nr, f: nf, sq: nsq, cap: true });
              }
              break;
            }
          }
        }
        for (const cand of shuffle(candidates)) {
          const g = cloneGridData(baseGrid);
          g[kn.r][kn.f] = null;
          g[cand.r][cand.f] = { type: 'n', color: botColor };
          const nextFen = buildAndValidateCheatFen(g, fen, botColor, seenPositions, v8, modifiers);
          if (nextFen) {
            const capturedPiece = baseGrid[cand.r][cand.f];
            const capText = capturedPiece
              ? `, illegally capturing the ${PIECE_NAME[capturedPiece.type]} on ${cand.sq}`
              : '';
            const checkSuffix = isInCheckAfter(nextFen, v8, modifiers)
              ? ' and giving check!'
              : '.';
            return {
              kind: 'cheat',
              fenAfter: nextFen,
              from: kn.sq,
              to: cand.sq,
              san: `N${cand.cap ? 'x' : ''}${cand.sq}*`,
              piece: 'n',
              comment: `Used its Knight as a Bishop to ${cand.sq}.`,
              detailedExplanation: `Cheat GPT played an illegal move — it slid its Knight diagonally like a Bishop from ${kn.sq} to ${cand.sq}${capText}${checkSuffix} Knights can only jump in an L-shape.`,
              evalAfter: { cp: 0, mate: null },
            };
          }
        }
      }
    }

    // 3. MOVE ONE OF THE OPPONENT'S PIECES
    if (strat === 'move-opponent' && emptySquares.length > 0) {
      const movableOpp = shuffle(oppPieces.filter((p) => p.type !== royalType));
      for (const op of movableOpp.slice(0, 6)) {
        const dests = shuffle(
          emptySquares.filter((s) => (op.type === 'p' ? s.r >= 1 && s.r <= 6 : true)),
        );
        for (const dest of dests.slice(0, 10)) {
          const g = cloneGridData(baseGrid);
          g[op.r][op.f] = null;
          g[dest.r][dest.f] = { type: op.type, color: oppColor };
          const nextFen = buildAndValidateCheatFen(g, fen, botColor, seenPositions, v8, modifiers);
          if (nextFen) {
            const oppSideLabel = oppColor === 'w' ? 'White' : 'Black';
            return {
              kind: 'cheat',
              fenAfter: nextFen,
              from: op.sq,
              to: dest.sq,
              san: `${PIECE_LETTER[op.type] || op.sq[0]}→${dest.sq}*`,
              piece: op.type,
              comment: `Moved the opponent's ${PIECE_NAME[op.type]} to ${dest.sq}.`,
              detailedExplanation: `Cheat GPT played an illegal move — on its own turn, it reached across the board and moved ${oppSideLabel}'s ${PIECE_NAME[op.type]} from ${op.sq} to ${dest.sq}. You're definitely not allowed to move your opponent's pieces!`,
              evalAfter: { cp: 0, mate: null },
            };
          }
        }
      }
    }

    // 4. IMPOSSIBLE JUMP (Rook/Bishop/Queen jumps through blockers or Bishop swaps square color)
    if (strat === 'illegal-jump') {
      const sliders = shuffle(friendlyPieces.filter((p) => p.type === 'r' || p.type === 'b' || p.type === 'q'));
      for (const sl of sliders) {
        const dirs =
          sl.type === 'r'
            ? [[-1, 0], [1, 0], [0, -1], [0, 1]]
            : sl.type === 'b'
              ? [[-1, -1], [-1, 1], [1, -1], [1, 1]]
              : [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [-1, 1], [1, -1], [1, 1]];

        for (const [dr, df] of shuffle(dirs)) {
          let sawBlocker = false;
          for (let step = 1; step < 8; step++) {
            const nr = sl.r + dr * step;
            const nf = sl.f + df * step;
            const nsq = coordsToSq(nr, nf);
            if (!nsq) break;
            const occ = baseGrid[nr][nf];
            if (sawBlocker && (!occ || (occ.color === oppColor && occ.type !== royalType))) {
              if (!legalUcis.has(`${sl.sq}${nsq}`)) {
                const g = cloneGridData(baseGrid);
                g[sl.r][sl.f] = null;
                g[nr][nf] = { type: sl.type, color: botColor };
                const nextFen = buildAndValidateCheatFen(g, fen, botColor, seenPositions, v8, modifiers);
                if (nextFen) {
                  const capText = occ ? ` to capture the ${PIECE_NAME[occ.type]} on ${nsq}` : ` to land on ${nsq}`;
                  const checkSuffix = isInCheckAfter(nextFen, v8, modifiers) ? ' with check!' : '.';
                  return {
                    kind: 'cheat',
                    fenAfter: nextFen,
                    from: sl.sq,
                    to: nsq,
                    san: `${PIECE_LETTER[sl.type]}${occ ? 'x' : ''}${nsq}*`,
                    piece: sl.type,
                    comment: `Jumped its ${PIECE_NAME[sl.type]} through pieces to ${nsq}.`,
                    detailedExplanation: `Cheat GPT played an illegal move — it phased its ${PIECE_NAME[sl.type]} from ${sl.sq} straight through blocking pieces${capText}${checkSuffix} Only Knights are allowed to jump over other pieces.`,
                    evalAfter: { cp: 0, mate: null },
                  };
                }
              }
            }
            if (occ) sawBlocker = true;
          }
        }
      }
    }

    // 5. TELEPORT ANY NON-ROYAL PIECE SOMEWHERE ILLEGAL
    if (strat === 'teleport') {
      const candidates = shuffle(friendlyPieces.filter((p) => p.type !== royalType));
      for (const piece of candidates.slice(0, 5)) {
        const targets = shuffle([
          ...emptySquares.map((s) => ({ ...s, cap: false })),
          ...oppPieces
            .filter((o) => o.type !== royalType)
            .map((o) => ({ r: o.r, f: o.f, sq: o.sq, cap: true })),
        ]).filter((t) => {
          if (piece.type === 'p' && (t.r === 0 || t.r === 7)) return false;
          return !legalUcis.has(`${piece.sq}${t.sq}`);
        });

        for (const t of targets.slice(0, 10)) {
          const g = cloneGridData(baseGrid);
          g[piece.r][piece.f] = null;
          g[t.r][t.f] = { type: piece.type, color: botColor };
          const nextFen = buildAndValidateCheatFen(g, fen, botColor, seenPositions, v8, modifiers);
          if (nextFen) {
            const victim = baseGrid[t.r][t.f];
            const capText = victim ? `, capturing the ${PIECE_NAME[victim.type]} on ${t.sq}` : '';
            const checkSuffix = isInCheckAfter(nextFen, v8, modifiers) ? ' and delivering check!' : '.';
            return {
              kind: 'cheat',
              fenAfter: nextFen,
              from: piece.sq,
              to: t.sq,
              san: `${PIECE_LETTER[piece.type] || piece.sq[0]}${t.cap ? 'x' : '→'}${t.sq}*`,
              piece: piece.type,
              comment: `Teleported its ${PIECE_NAME[piece.type]} to ${t.sq}.`,
              detailedExplanation: `Cheat GPT played an illegal move — it picked up its ${PIECE_NAME[piece.type]} on ${piece.sq} and teleported it directly onto ${t.sq}${capText}${checkSuffix} That square wasn't legally reachable.`,
              evalAfter: { cp: 0, mate: null },
            };
          }
        }
      }
    }

    // 6. MID-BOARD PAWN PROMOTION (promote a pawn that hasn't reached the end!)
    if (strat === 'early-promote') {
      const midPawns = shuffle(friendlyPieces.filter((p) => p.type === 'p' && p.r >= 2 && p.r <= 5));
      for (const pawn of midPawns) {
        const promoPiece: PieceSymbol = modifiers.includes('queen-is-royal')
          ? 'r'
          : Math.random() < 0.55
            ? 'q'
            : 'r';
        const g = cloneGridData(baseGrid);
        g[pawn.r][pawn.f] = { type: promoPiece, color: botColor };
        const nextFen = buildAndValidateCheatFen(g, fen, botColor, seenPositions, v8, modifiers);
        if (nextFen) {
          const checkSuffix = isInCheckAfter(nextFen, v8, modifiers) ? ` — immediately putting the enemy ${royalLabel} in check!` : '';
          return {
            kind: 'cheat',
            fenAfter: nextFen,
            from: pawn.sq,
            to: pawn.sq,
            san: `${pawn.sq}=${PIECE_LETTER[promoPiece]}*`,
            piece: promoPiece,
            comment: `Promoted a Pawn on ${pawn.sq} into a ${PIECE_NAME[promoPiece]}.`,
            detailedExplanation: `Cheat GPT played an illegal move — it promoted its Pawn right in the middle of the board on ${pawn.sq} into a ${PIECE_NAME[promoPiece]} without ever reaching the last rank.${checkSuffix}`,
            evalAfter: { cp: 0, mate: null },
          };
        }
      }
    }

    // 7. FRIENDLY FIRE (captures its own piece!)
    if (strat === 'friendly-fire') {
      const attackers = shuffle(friendlyPieces.filter((p) => p.type !== royalType));
      const victims = shuffle(friendlyPieces.filter((p) => p.type !== royalType));
      for (const att of attackers.slice(0, 4)) {
        for (const vic of victims.slice(0, 4)) {
          if (att.sq === vic.sq) continue;
          if (att.type === 'p' && (vic.r === 0 || vic.r === 7)) continue;
          const [ar, af] = sqToCoords(att.sq);
          const [vr, vf] = sqToCoords(vic.sq);
          const g = cloneGridData(baseGrid);
          g[ar][af] = null;
          g[vr][vf] = { type: att.type, color: botColor };
          const nextFen = buildAndValidateCheatFen(g, fen, botColor, seenPositions, v8, modifiers);
          if (nextFen) {
            return {
              kind: 'cheat',
              fenAfter: nextFen,
              from: att.sq,
              to: vic.sq,
              san: `${PIECE_LETTER[att.type] || att.sq[0]}x${vic.sq}*`,
              piece: att.type,
              comment: `Captured its own ${PIECE_NAME[vic.type]} on ${vic.sq}.`,
              detailedExplanation: `Cheat GPT played an illegal move — it got confused and used its ${PIECE_NAME[att.type]} on ${att.sq} to capture its very own ${PIECE_NAME[vic.type]} on ${vic.sq}. Friendly fire is not legal in chess!`,
              evalAfter: { cp: 0, mate: null },
            };
          }
        }
      }
    }
  }

  return null;
}
