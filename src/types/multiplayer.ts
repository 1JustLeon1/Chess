import type {
  BotId,
  ChessVariant,
  EvalScore,
  FourWayColor,
  GameModifierId,
  GameOverState,
  MoveRecord,
} from './chess';

export type MultiplayerSeatKey = FourWayColor; // 'w' | 'l' | 'b' | 'd' (2P uses 'w' and 'b')

export type MultiplayerRoomStatus = 'lobby' | 'playing' | 'finished';

export interface MultiplayerSeat {
  seat: MultiplayerSeatKey;
  kind: 'open' | 'human' | 'bot';
  playerId?: string;
  playerName?: string;
  botId?: BotId;
  connected?: boolean;
}

export interface MultiplayerSpectator {
  id: string;
  name: string;
  connected: boolean;
}

export interface MultiplayerRoomSummary {
  code: string;
  hostName: string;
  variant: ChessVariant;
  modifiers: GameModifierId[];
  status: MultiplayerRoomStatus;
  humanCount: number;
  filledSeats: number;
  maxSeats: number;
  isPrivate: boolean;
  createdAt: number;
}

export interface MultiplayerRoomState {
  code: string;
  hostId: string;
  isPrivate: boolean;
  variant: ChessVariant;
  modifiers: GameModifierId[];
  status: MultiplayerRoomStatus;
  seats: Record<MultiplayerSeatKey, MultiplayerSeat>;
  spectators: MultiplayerSpectator[];
  customEditorFen: string;
  initialFen: string;
  liveFen: string;
  subMovesLeft: number;
  moves: MoveRecord[];
  evalScore: EvalScore;
  gameOver: GameOverState | null;
  coinFlipNotice: string | null;
  drawOfferFrom: MultiplayerSeatKey | null;
  createdAt: number;
  updatedAt: number;
}

export type ClientToServerMessage =
  | { type: 'lobby:list' }
  | {
      type: 'lobby:create';
      playerName: string;
      variant: ChessVariant;
      modifiers: GameModifierId[];
      isPrivate: boolean;
    }
  | {
      type: 'lobby:join';
      code: string;
      playerName: string;
      playerToken?: string;
    }
  | { type: 'lobby:leave' }
  | {
      type: 'lobby:update_settings';
      variant?: ChessVariant;
      modifiers?: GameModifierId[];
      isPrivate?: boolean;
    }
  | {
      type: 'lobby:select_seat';
      seat: MultiplayerSeatKey | 'spectator';
    }
  | {
      type: 'lobby:set_seat_bot';
      seat: MultiplayerSeatKey;
      botId: BotId | null;
    }
  | { type: 'lobby:swap_seats' }
  | {
      type: 'lobby:set_custom_fen';
      fen: string;
    }
  | { type: 'lobby:start' }
  | {
      type: 'game:move';
      uci: string;
    }
  | { type: 'game:resign' }
  | { type: 'game:offer_draw' }
  | {
      type: 'game:respond_draw';
      accept: boolean;
    }
  | { type: 'game:rematch' }
  | { type: 'game:return_lobby' }
  | { type: 'ping' };

export type ServerToClientMessage =
  | {
      type: 'rooms:list';
      rooms: MultiplayerRoomSummary[];
    }
  | {
      type: 'room:joined';
      room: MultiplayerRoomState;
      playerId: string;
      playerToken: string;
    }
  | {
      type: 'room:state';
      room: MultiplayerRoomState;
    }
  | {
      type: 'room:left';
      reason?: string;
    }
  | {
      type: 'error';
      message: string;
    }
  | { type: 'pong' };
