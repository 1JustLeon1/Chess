import type { ChessVariant, EvalScore, GameModifierId } from '../types/chess.ts';
import { FastChessEngine, MATE_SCORE } from './fastEngine.ts';

let sfFenValidator: FastChessEngine | null = null;
function getSfFenValidator(): FastChessEngine {
  if (!sfFenValidator) sfFenValidator = new FastChessEngine();
  return sfFenValidator;
}

export interface Sf19Line {
  multipv: number;
  depth: number;
  uci: string;
  pv: string[];
  /** Mover-perspective score (centipawns; MATE_SCORE - plies for forced mate) */
  score: number;
  /** White-perspective score (centipawns; ±(MATE_SCORE - plies) for forced mate) */
  scoreWhite: number;
  /** Forced mate in N full moves from White's perspective (+ White mates, - Black mates) */
  mate: number | null;
  /** Forced mate in N full moves from the mover's perspective (+ mover mates, - opponent mates) */
  mateMover: number | null;
}

export interface Sf19SearchOptions {
  multiPv?: number;
  depth?: number;
  movetimeMs?: number;
  isChess960?: boolean;
  searchMoves?: string[];
}

export interface Sf19SearchResult {
  bestMove: string;
  depth: number;
  lines: Sf19Line[];
}

export interface Sf19Adapter {
  analyze(fen: string, opts?: Sf19SearchOptions): Promise<Sf19SearchResult | null>;
  reset(): Promise<void>;
}

/**
 * Returns true if official Stockfish 19 can legally & accurately evaluate this position.
 * Covers Standard Chess, Fischer Random (Chess960), Random Chess, and valid Custom 8x8 boards
 * whenever no non-standard rule modifiers are active.
 */
export function canUseStockfish19(
  variant: ChessVariant,
  modifiers: GameModifierId[] = [],
  fen?: string,
): boolean {
  if (modifiers.length > 0) return false;
  if (
    variant !== 'standard' &&
    variant !== 'fischer' &&
    variant !== 'random' &&
    variant !== 'custom'
  ) {
    return false;
  }
  if (!fen) return true;

  const parts = fen.trim().split(/\s+/);
  const placement = parts[0];
  const activeColor = parts[1];
  if (!placement || (activeColor !== 'w' && activeColor !== 'b')) return false;
  const ranks = placement.split('/');
  if (ranks.length !== 8) return false;

  // Stockfish requires valid 8x8 ranks, exactly 1 king per side, <= 16 pieces per side,
  // and no pawns on the 1st or 8th rank (prevents C++ Position::set / NNUE exit(1) aborts).
  let wk = 0;
  let bk = 0;
  let wPieces = 0;
  let bPieces = 0;
  let wPawns = 0;
  let bPawns = 0;

  for (let r = 0; r < 8; r++) {
    const rankStr = ranks[r];
    let files = 0;
    for (let i = 0; i < rankStr.length; i++) {
      const ch = rankStr[i];
      if (ch >= '1' && ch <= '8') {
        files += ch.charCodeAt(0) - 48;
      } else if ('PNBRQK'.includes(ch)) {
        files++;
        wPieces++;
        if (ch === 'K') wk++;
        if (ch === 'P') {
          if (r === 0 || r === 7) return false;
          wPawns++;
        }
      } else if ('pnbrqk'.includes(ch)) {
        files++;
        bPieces++;
        if (ch === 'k') bk++;
        if (ch === 'p') {
          if (r === 0 || r === 7) return false;
          bPawns++;
        }
      } else {
        return false;
      }
    }
    if (files !== 8) return false;
  }

  if (wk !== 1 || bk !== 1) return false;
  if (wPieces > 16 || bPieces > 16 || wPawns > 8 || bPawns > 8) return false;

  // Reject illegal states where the side NOT to move is already in check (e.g. Cheat GPT / Custom editor)
  try {
    const v8 = variant === 'fischer' || variant === 'random' || variant === 'custom' ? variant : 'standard';
    const probe = getSfFenValidator();
    probe.loadFen(fen, undefined, v8, []);
    if (probe.isInCheck(-probe.turn)) return false;
  } catch {
    return false;
  }

  return true;
}

/**
 * Parses a single Stockfish UCI `info` line into a structured Sf19Line.
 * Ignores fail-low (`upperbound`) and fail-high (`lowerbound`) aspiration lines so scores are exact.
 */
export function parseStockfishInfoLine(line: string, moverSide: 1 | -1): Sf19Line | null {
  if (!line.startsWith('info ')) return null;
  if (line.includes(' upperbound') || line.includes(' lowerbound')) return null;

  const pvIdx = line.indexOf(' pv ');
  if (pvIdx === -1) return null;

  const header = line.slice(0, pvIdx);
  const pvPart = line.slice(pvIdx + 4).trim();
  if (!pvPart) return null;

  const pv = pvPart.split(/\s+/);
  const uci = pv[0];
  if (!uci || uci.length < 4) return null;

  const depthMatch = header.match(/\bdepth (\d+)/);
  if (!depthMatch) return null;
  const depth = parseInt(depthMatch[1], 10);

  const mpvMatch = header.match(/\bmultipv (\d+)/);
  const multipv = mpvMatch ? parseInt(mpvMatch[1], 10) : 1;

  const scoreMatch = header.match(/\bscore (cp|mate) (-?\d+)/);
  if (!scoreMatch) return null;

  const kind = scoreMatch[1];
  const rawVal = parseInt(scoreMatch[2], 10);

  let score: number;
  let mateMover: number | null = null;
  let mate: number | null = null;

  if (kind === 'mate') {
    mateMover = rawVal;
    const absMoves = Math.max(1, Math.abs(rawVal));
    const plies = absMoves * 2 - (rawVal > 0 ? 1 : 0);
    if (rawVal > 0) {
      score = MATE_SCORE - plies;
      mate = moverSide === 1 ? absMoves : -absMoves;
    } else if (rawVal < 0) {
      score = -MATE_SCORE + plies;
      mate = moverSide === 1 ? -absMoves : absMoves;
    } else {
      score = -MATE_SCORE;
      mate = 0;
    }
  } else {
    score = rawVal;
  }

  const scoreWhite = moverSide === 1 ? score : -score;
  return {
    multipv,
    depth,
    uci,
    pv,
    score,
    scoreWhite,
    mate,
    mateMover,
  };
}

export function sfLineToEvalScore(line: Sf19Line): EvalScore {
  return {
    cp: line.scoreWhite,
    mate: line.mate,
  };
}

/**
 * Calibrated logistic win probability (0..1) matching Chess.com / Lichess move accuracy curves.
 */
export function sfWinProbability(cp: number): number {
  if (cp > MATE_SCORE - 250) return 1;
  if (cp < -MATE_SCORE + 250) return 0;
  const clamped = Math.max(-2500, Math.min(2500, cp));
  return 1 / (1 + Math.exp(-0.00368208 * clamped));
}
