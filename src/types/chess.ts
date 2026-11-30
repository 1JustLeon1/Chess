import type { Color, PieceSymbol } from 'chess.js';

export type ChessVariant =
  | 'standard'
  | 'random'
  | 'fischer'
  | 'tinyhouse'
  | 'echo'
  | 'backrooms'
  | 'fourway'
  | 'chess128'
  | 'chess256';

/** Four-Way Chess player colors in clockwise turn order: White (Bottom) -> Light Grey (Left) -> Black (Top) -> Dark Grey (Right) */
export type FourWayColor = 'w' | 'l' | 'b' | 'd';

export type FourWaySideChoice = FourWayColor | 'random';

export type FourWaySeatBots = Record<FourWayColor, BotId>;

export type GameModifierId =
  | 'capture-king'
  | 'extinction'
  | 'control-opponent'
  | 'queen-is-royal'
  | 'double-move'
  | 'no-promotion'
  | 'random-promotion'
  | 'pawn-backward'
  | 'adjacent-castle'
  | 'max-range-3'
  | 'bishop-promotion'
  | 'coin-flip-turn';

/** Standard chess pieces plus Tiny House fairy pieces: w=Wazir, f=Fers, u=Xiangqi Horse */
export type AnyPieceSymbol = PieceSymbol | 'w' | 'f' | 'u';

export type BoardSquare = string;

export type BotId =
  | 'elo-100'
  | 'elo-500'
  | 'elo-1000'
  | 'elo-1500'
  | 'elo-2000'
  | 'elo-2500'
  | 'stockfish'
  | 'mr-brilliant'
  | 'the-sinister'
  | 'worst-fish'
  | 'draw-fish'
  | 'cheat-gpt'
  | 'custom-ai';

export type BotCategory = 'standard' | 'special' | 'custom';

export type CustomTargetQuality =
  | 'normal'
  | 'best'
  | 'excellent'
  | 'good'
  | 'inaccuracy'
  | 'mistake'
  | 'blunder'
  | 'brilliant'
  | 'draw'
  | 'worst';

export interface CustomPieceWeights {
  /** 0..3: strongly protect & refuse to lose/trade this piece */
  protect: number;
  /** -1.5..3: strongly prefer moving, developing, and playing tactics with this piece */
  favorite: number;
  /** 0..3: prioritize capturing or attacking the opponent's pieces of this type */
  huntEnemy: number;
  /** 0..3: actively look to sacrifice this piece for initiative/tactics */
  sacrifice: number;
}

export interface CustomBotConfig {
  prompt: string;
  name: string;
  autoName: string;
  targetElo: number;
  eloLabel: string;
  targetQuality: CustomTargetQuality;
  pieces: Record<PieceSymbol, CustomPieceWeights>;
  /** 0..3: seek direct forks and 1-move fork setups */
  forkWeight: number;
  /** 0..3: prioritize checks and king harassment */
  checkWeight: number;
  /** -1.5..3: negative = defensive/solid, positive = sharp/attacking */
  aggression: number;
  /** -2..2: negative = avoid trades, positive = simplify/trade pieces */
  tradePreference: number;
  /** -1.5..2: negative = flank/rim/weird, positive = center control/outposts */
  centerControl: number;
  /** -2..2: negative = refuse castling / king walk, positive = castle early */
  castlingPreference: number;
  /** 0..2.5: push passed pawns and promote aggressively */
  promotionGreed: number;
  /** Prefer underpromoting to a Knight when promoting */
  preferUnderpromoKnight: boolean;
  /** 0..0.45: optional illegal move probability if user explicitly asks for cheating */
  cheatChance: number;
  /** Skip opening book so custom playstyle shows from move 1 */
  skipBook: boolean;
  /** Highlighted piece emblem for avatar */
  emblemPiece: PieceSymbol;
  /** Accent color matching the bot's personality */
  emblemAccent: string;
  /** Short role label */
  role: string;
  /** Short style label */
  openingStyle: string;
  /** Human-readable parsed directives shown in the UI */
  traits: string[];
}

export interface BotProfile {
  id: BotId;
  name: string;
  category: BotCategory;
  eloLabel: string;
  numericElo: number;
  role: string;
  description: string;
  avatarImage?: string;
  emblemPiece?: PieceSymbol;
  emblemAccent: string;
  openingStyle: string;
}

export type MoveClassification =
  | 'brilliant'
  | 'great'
  | 'best'
  | 'excellent'
  | 'good'
  | 'book'
  | 'inaccuracy'
  | 'mistake'
  | 'miss'
  | 'blunder'
  | 'cheat';

export interface EvalScore {
  /** Centipawns from White's perspective (+ favors White, - favors Black) */
  cp: number;
  /** Forced mate in N full moves from White's perspective (+ White mates, - Black mates) */
  mate: number | null;
  /** Optional 4-player strength shares (0..100 summing to 100) for Four-Way Chess */
  fourWayShares?: Record<FourWayColor, number>;
}

export type BotMoveResponse =
  | {
      kind: 'normal';
      uci: string;
      evalAfter: EvalScore;
    }
  | {
      kind: 'cheat';
      fenAfter: string;
      from: BoardSquare;
      to: BoardSquare;
      san: string;
      piece: AnyPieceSymbol;
      comment: string;
      detailedExplanation: string;
      evalAfter: EvalScore;
    };

export interface MoveRecord {
  ply: number;
  san: string;
  uci: string;
  from: BoardSquare;
  to: BoardSquare;
  color: Color;
  /** True mover color in Four-Way Chess ('w' | 'l' | 'b' | 'd') */
  fourWayColor?: FourWayColor;
  /** Any players eliminated on this ply (Four-Way Chess) */
  eliminatedPlayers?: FourWayColor[];
  piece: AnyPieceSymbol;
  captured?: AnyPieceSymbol;
  promotion?: AnyPieceSymbol;
  isDrop?: boolean;
  movedOpponentPiece?: boolean;
  coinFlipExtraTurn?: boolean;
  subMovesLeftAfter?: number;
  fenBefore: string;
  fenAfter: string;
  evalBefore?: EvalScore;
  evalAfter: EvalScore;
  classification?: MoveClassification;
  bestMoveSan?: string;
  openingName?: string;
  comment?: string;
  detailedExplanation?: string;
  pvSan?: string[];
  isCheatMove?: boolean;
}

export interface Premove {
  from: BoardSquare;
  to: BoardSquare;
  promotion?: AnyPieceSymbol;
  dropPiece?: AnyPieceSymbol;
}

export type ChessColorId =
  | 'black'
  | 'white'
  | 'maroon'
  | 'red'
  | 'brown'
  | 'orange'
  | 'tangerine'
  | 'yellow'
  | 'camel'
  | 'lime'
  | 'green'
  | 'pistachio'
  | 'dark-green'
  | 'teal'
  | 'cyan'
  | 'light-blue'
  | 'blue'
  | 'purple'
  | 'magenta'
  | 'pink'
  | 'rose';

export interface GameSettings {
  soundEnabled: boolean;
  showLegalMoves: boolean;
  allowPremoves: boolean;
  showEvalBar: boolean;
  showMoveRatings: boolean;
  /** Target bot think delay in seconds (0 = instant, default 2.5 = 2-3s, max 10) */
  botMoveDelaySec: number;
  whitePieceColor: ChessColorId;
  blackPieceColor: ChessColorId;
  whiteSquareColor: ChessColorId;
  blackSquareColor: ChessColorId;
  /** Brightness percentage for piece, board, and evaluation bar colors (50–150, default 100) */
  colorBrightness: number;
}

export type PlaySideChoice = 'w' | 'b' | 'random';

export type MatchMode = 'human-vs-bot' | 'bot-vs-bot';

export type GameResultReason =
  | 'checkmate'
  | 'king-captured'
  | 'extinction'
  | 'queen-trapped'
  | 'stalemate'
  | 'repetition'
  | 'insufficient'
  | 'fifty-move'
  | 'resignation';

export interface FourWayStanding {
  color: FourWayColor;
  rank: number;
  score: number;
  alive: boolean;
}

export interface GameOverState {
  winner: Color | 'draw';
  fourWayWinner?: FourWayColor | 'draw';
  fourWayStandings?: FourWayStanding[];
  reason: GameResultReason;
  headline: string;
  detail: string;
}
