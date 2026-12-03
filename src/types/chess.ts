import type { Color, PieceSymbol } from 'chess.js';

export type ChessVariant =
  | 'standard'
  | 'random'
  | 'fischer'
  | 'tinyhouse'
  | 'echo'
  | 'backrooms'
  | 'fourway'
  | 'custom'
  | 'chess128'
  | 'chess256';

export type CustomEditorTool =
  | { kind: 'place'; color: Color; piece: PieceSymbol }
  | { kind: 'erase' }
  | { kind: 'move' };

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
  | 'bobby-fischer'
  | 'magnus-carlsen'
  | 'levy-rozman'
  | 'hikaru-nakamura'
  | 'witty-alien'
  | 'mittens';

export type BotCategory = 'standard' | 'masters' | 'special';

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

export interface BotPredictedPremove {
  /** The opponent UCI move the bot predicted would be played next */
  predictedOpponentUci: string;
  /** The bot's queued premove UCI */
  uci: string;
  from: BoardSquare;
  to: BoardSquare;
  promotion?: AnyPieceSymbol;
  dropPiece?: AnyPieceSymbol;
}

export type BotMoveResponse =
  | {
      kind: 'normal';
      uci: string;
      evalAfter: EvalScore;
      predictedPremove?: BotPredictedPremove;
      botTaunt?: string;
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
  /** True when a bot (e.g. Hikaru Nakamura) snapped this move as a 0.1s premove */
  isBotPremove?: boolean;
  /** True if the opponent played the exact move the bot predicted for its premove */
  premovePredictionHit?: boolean;
  /** Optional in-character bot remark (e.g. Mittens's psychological taunts) */
  botTaunt?: string;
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
  | 'coral';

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
