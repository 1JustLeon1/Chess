import crypto from 'node:crypto';
import { WebSocket } from 'ws';
import { BOT_MAP } from './src/data/bots.ts';
import { MODIFIER_MAP, sanitizeModifiersForVariant } from './src/data/modifiers.ts';
import { VARIANT_MAP } from './src/data/variants.ts';
import { BigBoardEngine } from './src/engine/bigBoardEngine.ts';
import { FastChessEngine } from './src/engine/fastEngine.ts';
import { FourWayEngine } from './src/engine/fourWayEngine.ts';
import { getFourWayTurnFromFen, getTurnFromFen } from './src/engine/gameSession.ts';
import { TinyhouseEngine } from './src/engine/tinyhouseEngine.ts';
import type {
  BotId,
  BotPredictedPremove,
  ChessVariant,
  EvalScore,
  GameModifierId,
} from './src/types/chess.ts';
import type {
  MultiplayerRoomState,
  MultiplayerRoomSummary,
  MultiplayerSeat,
  MultiplayerSeatKey,
  ServerToClientMessage,
} from './src/types/multiplayer.ts';

export const PORT = Number(process.env.PORT) || 3000;
export const IS_DEV = process.env.NODE_ENV === 'development';
export const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const MAX_ROOMS = 60;
export const ROOM_IDLE_TTL_MS = 1000 * 60 * 25;
export const EMPTY_ROOM_TTL_MS = 1000 * 60 * 3;
export const TWO_PLAYER_SEATS: MultiplayerSeatKey[] = ['w', 'b'];
export const FOUR_WAY_SEATS: MultiplayerSeatKey[] = ['w', 'l', 'b', 'd'];

export interface ServerPlayer {
  id: string;
  token: string;
  name: string;
  ws: WebSocket | null;
  connected: boolean;
  lastSeen: number;
}

export interface ServerRoom {
  state: MultiplayerRoomState;
  players: Map<string, ServerPlayer>;
  botTimer: ReturnType<typeof setTimeout> | null;
  botPremoves: Partial<Record<MultiplayerSeatKey, BotPredictedPremove>>;
  emptySince: number | null;
}

export interface SocketSession {
  ws: WebSocket;
  roomCode: string | null;
  playerId: string | null;
  msgCount: number;
  windowStart: number;
}

export const rooms = new Map<string, ServerRoom>();
export const sessions = new Map<WebSocket, SocketSession>();

// Reusable server-side engines for bot-filled seats in multiplayer
export const srvFast = new FastChessEngine();
export const srvTh = new TinyhouseEngine();
export const srvBig = new BigBoardEngine();
export const srvFw = new FourWayEngine();

export function randomId(bytes = 12): string {
  return crypto.randomBytes(bytes).toString('hex');
}

export function generateJoinCode(): string {
  for (let attempt = 0; attempt < 32; attempt++) {
    const bytes = crypto.randomBytes(6);
    let code = '';
    for (let i = 0; i < 6; i++) {
      code += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
    }
    if (!rooms.has(code)) return code;
  }
  return randomId(3).toUpperCase();
}

export function sanitizeName(raw: unknown): string {
  if (typeof raw !== 'string') return 'Player';
  const cleaned = raw.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, 20);
  return cleaned.length > 0 ? cleaned : 'Player';
}

export function normalizeCode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const code = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return code.length === 6 ? code : null;
}

export function isValidVariant(raw: unknown): raw is ChessVariant {
  return typeof raw === 'string' && Object.prototype.hasOwnProperty.call(VARIANT_MAP, raw);
}

export function isValidBotId(raw: unknown): raw is BotId {
  return (
    typeof raw === 'string' &&
    Object.prototype.hasOwnProperty.call(BOT_MAP, raw)
  );
}

export function sanitizeModList(raw: unknown, variant: ChessVariant): GameModifierId[] {
  if (!Array.isArray(raw)) return [];
  const valid = raw.filter(
    (m): m is GameModifierId =>
      typeof m === 'string' && Object.prototype.hasOwnProperty.call(MODIFIER_MAP, m),
  );
  return sanitizeModifiersForVariant(valid, variant);
}

export function activeSeatsForVariant(variant: ChessVariant): MultiplayerSeatKey[] {
  return variant === 'fourway' ? FOUR_WAY_SEATS : TWO_PLAYER_SEATS;
}

export function initialEvalFor(variant: ChessVariant): EvalScore {
  if (variant === 'fourway') {
    return { cp: 0, mate: null, fourWayShares: { w: 25, l: 25, b: 25, d: 25 } };
  }
  return { cp: variant === 'tinyhouse' || variant === 'custom' ? 0 : 15, mate: null };
}

export function createEmptySeats(): Record<MultiplayerSeatKey, MultiplayerSeat> {
  return {
    w: { seat: 'w', kind: 'open' },
    l: { seat: 'l', kind: 'open' },
    b: { seat: 'b', kind: 'open' },
    d: { seat: 'd', kind: 'open' },
  };
}

export function sendJson(ws: WebSocket | null, payload: ServerToClientMessage): void {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  try {
    ws.send(JSON.stringify(payload));
  } catch {
    // Ignore transient socket write failures
  }
}

export function roomSummaryOf(room: ServerRoom): MultiplayerRoomSummary {
  const s = room.state;
  const seatKeys = activeSeatsForVariant(s.variant);
  const host = room.players.get(s.hostId);
  let filledSeats = 0;
  let humanCount = 0;
  for (const key of seatKeys) {
    const seat = s.seats[key];
    if (seat.kind !== 'open') filledSeats++;
    if (seat.kind === 'human') humanCount++;
  }
  return {
    code: s.code,
    hostName: host?.name ?? 'Host',
    variant: s.variant,
    modifiers: s.modifiers,
    status: s.status,
    humanCount,
    filledSeats,
    maxSeats: seatKeys.length,
    isPrivate: s.isPrivate,
    createdAt: s.createdAt,
  };
}

export function getPublicRoomList(): MultiplayerRoomSummary[] {
  const list: MultiplayerRoomSummary[] = [];
  for (const room of rooms.values()) {
    if (room.state.isPrivate) continue;
    let hasConnected = false;
    for (const p of room.players.values()) {
      if (p.connected) {
        hasConnected = true;
        break;
      }
    }
    if (!hasConnected) continue;
    list.push(roomSummaryOf(room));
  }
  list.sort((a, b) => {
    if (a.status !== b.status) {
      if (a.status === 'lobby') return -1;
      if (b.status === 'lobby') return 1;
    }
    return b.createdAt - a.createdAt;
  });
  return list;
}

export function broadcastPublicRoomList(): void {
  const payload: ServerToClientMessage = { type: 'rooms:list', rooms: getPublicRoomList() };
  for (const sess of sessions.values()) {
    if (!sess.roomCode) {
      sendJson(sess.ws, payload);
    }
  }
}

export function syncRoomPresence(room: ServerRoom): void {
  const s = room.state;
  const seatKeys = activeSeatsForVariant(s.variant);
  const seatedIds = new Set<string>();

  for (const key of FOUR_WAY_SEATS) {
    const seat = s.seats[key];
    if (seat.kind === 'human' && seat.playerId) {
      const p = room.players.get(seat.playerId);
      if (!p || !seatKeys.includes(key)) {
        s.seats[key] = { seat: key, kind: 'open' };
      } else {
        seat.playerName = p.name;
        seat.connected = p.connected;
        seatedIds.add(p.id);
      }
    } else if (!seatKeys.includes(key)) {
      s.seats[key] = { seat: key, kind: 'open' };
    }
  }

  s.spectators = [];
  for (const p of room.players.values()) {
    if (!seatedIds.has(p.id)) {
      s.spectators.push({ id: p.id, name: p.name, connected: p.connected });
    }
  }

  let anyConnected = false;
  for (const p of room.players.values()) {
    if (p.connected) {
      anyConnected = true;
      break;
    }
  }
  room.emptySince = anyConnected ? null : room.emptySince ?? Date.now();
  s.updatedAt = Date.now();
}

export function broadcastRoomState(room: ServerRoom): void {
  syncRoomPresence(room);
  const msg: ServerToClientMessage = { type: 'room:state', room: room.state };
  for (const p of room.players.values()) {
    if (p.connected && p.ws) {
      sendJson(p.ws, msg);
    }
  }
}

export function clearRoomBotTimer(room: ServerRoom): void {
  if (room.botTimer) {
    clearTimeout(room.botTimer);
    room.botTimer = null;
  }
}

export function findPlayerSeat(room: ServerRoom, playerId: string): MultiplayerSeatKey | null {
  const keys = activeSeatsForVariant(room.state.variant);
  for (const key of keys) {
    const seat = room.state.seats[key];
    if (seat.kind === 'human' && seat.playerId === playerId) return key;
  }
  return null;
}

export function removePlayerFromSeats(room: ServerRoom, playerId: string): void {
  for (const key of FOUR_WAY_SEATS) {
    const seat = room.state.seats[key];
    if (seat.kind === 'human' && seat.playerId === playerId) {
      room.state.seats[key] = { seat: key, kind: 'open' };
    }
  }
}

export function getCurrentTurnSeat(state: MultiplayerRoomState): MultiplayerSeatKey {
  if (state.variant === 'fourway') {
    return getFourWayTurnFromFen(state.liveFen);
  }
  return getTurnFromFen(state.liveFen);
}
