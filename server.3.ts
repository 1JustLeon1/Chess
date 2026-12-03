import type { Color } from 'chess.js';
import { BOT_MAP } from './src/data/bots.ts';
import { FOURWAY_SEAT_MAP } from './src/data/colors.ts';
import { sanitizeModifiersForVariant } from './src/data/modifiers.ts';
import { CUSTOM_EMPTY_FEN, createInitialFenForVariant } from './src/data/variants.ts';
import { CUSTOM_KINGS_ONLY_FEN } from './src/engine/customBoard.ts';
import type { ChessVariant } from './src/types/chess.ts';
import type {
  ClientToServerMessage,
  MultiplayerRoomState,
  MultiplayerSeatKey,
} from './src/types/multiplayer.ts';
import {
  FOUR_WAY_SEATS,
  MAX_ROOMS,
  activeSeatsForVariant,
  broadcastPublicRoomList,
  broadcastRoomState,
  clearRoomBotTimer,
  createEmptySeats,
  findPlayerSeat,
  generateJoinCode,
  getCurrentTurnSeat,
  getPublicRoomList,
  initialEvalFor,
  isValidBotId,
  isValidVariant,
  normalizeCode,
  randomId,
  removePlayerFromSeats,
  rooms,
  sanitizeModList,
  sanitizeName,
  sendJson,
  srvFw,
  syncRoomPresence,
  type ServerPlayer,
  type ServerRoom,
  type SocketSession,
} from './server.1.ts';
import {
  commitServerMove,
  handlePlayerDisconnect,
  scheduleServerBotTurnIfNeeded,
  startRoomMatch,
} from './server.2.ts';

export function handleWsMessage(sess: SocketSession, raw: string): void {
  // Simple per-socket rate limit: 45 messages / 2 seconds
  const now = Date.now();
  if (now - sess.windowStart > 2000) {
    sess.windowStart = now;
    sess.msgCount = 0;
  }
  sess.msgCount++;
  if (sess.msgCount > 45) {
    sendJson(sess.ws, { type: 'error', message: 'Too many requests — slow down a moment.' });
    return;
  }

  let msg: ClientToServerMessage;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || typeof parsed.type !== 'string') return;
    msg = parsed as ClientToServerMessage;
  } catch {
    return;
  }

  switch (msg.type) {
    case 'ping': {
      sendJson(sess.ws, { type: 'pong' });
      return;
    }

    case 'lobby:list': {
      sendJson(sess.ws, { type: 'rooms:list', rooms: getPublicRoomList() });
      return;
    }

    case 'lobby:create': {
      if (rooms.size >= MAX_ROOMS) {
        sendJson(sess.ws, {
          type: 'error',
          message: 'Server lobby limit reached. Join an existing room or try again shortly.',
        });
        return;
      }
      if (sess.roomCode) {
        handlePlayerDisconnect(sess, true);
      }

      const playerName = sanitizeName(msg.playerName);
      const variant: ChessVariant = isValidVariant(msg.variant) ? msg.variant : 'standard';
      const modifiers = sanitizeModList(msg.modifiers, variant);
      const isPrivate = Boolean(msg.isPrivate);
      const code = generateJoinCode();
      const playerId = randomId(10);
      const playerToken = randomId(18);
      const initFen =
        variant === 'custom' ? CUSTOM_EMPTY_FEN : createInitialFenForVariant(variant);

      const seats = createEmptySeats();
      seats.w = {
        seat: 'w',
        kind: 'human',
        playerId,
        playerName,
        connected: true,
      };

      const state: MultiplayerRoomState = {
        code,
        hostId: playerId,
        isPrivate,
        variant,
        modifiers,
        status: 'lobby',
        seats,
        spectators: [],
        customEditorFen: CUSTOM_KINGS_ONLY_FEN,
        initialFen: initFen,
        liveFen: initFen,
        subMovesLeft: modifiers.includes('double-move') ? 2 : 1,
        moves: [],
        evalScore: initialEvalFor(variant),
        gameOver: null,
        coinFlipNotice: null,
        drawOfferFrom: null,
        createdAt: now,
        updatedAt: now,
      };

      const player: ServerPlayer = {
        id: playerId,
        token: playerToken,
        name: playerName,
        ws: sess.ws,
        connected: true,
        lastSeen: now,
      };

      const room: ServerRoom = {
        state,
        players: new Map([[playerId, player]]),
        botTimer: null,
        botPremoves: {},
        emptySince: null,
      };

      rooms.set(code, room);
      sess.roomCode = code;
      sess.playerId = playerId;

      sendJson(sess.ws, { type: 'room:joined', room: state, playerId, playerToken });
      broadcastPublicRoomList();
      return;
    }

    case 'lobby:join': {
      const code = normalizeCode(msg.code);
      if (!code) {
        sendJson(sess.ws, { type: 'error', message: 'Enter a valid 6-character join code.' });
        return;
      }
      const room = rooms.get(code);
      if (!room) {
        sendJson(sess.ws, { type: 'error', message: `No active lobby found with code ${code}.` });
        return;
      }

      const playerName = sanitizeName(msg.playerName);

      if (typeof msg.playerToken === 'string' && msg.playerToken.length >= 16) {
        const existing = [...room.players.values()].find((p) => p.token === msg.playerToken);
        if (existing) {
          if (sess.roomCode && sess.roomCode !== code) {
            handlePlayerDisconnect(sess, true);
          }
          existing.ws = sess.ws;
          existing.connected = true;
          existing.lastSeen = now;
          existing.name = playerName;
          sess.roomCode = code;
          sess.playerId = existing.id;
          room.emptySince = null;
          syncRoomPresence(room);
          sendJson(sess.ws, {
            type: 'room:joined',
            room: room.state,
            playerId: existing.id,
            playerToken: existing.token,
          });
          broadcastRoomState(room);
          broadcastPublicRoomList();
          return;
        }
      }

      if (sess.roomCode) {
        handlePlayerDisconnect(sess, true);
      }

      const playerId = randomId(10);
      const playerToken = randomId(18);
      const player: ServerPlayer = {
        id: playerId,
        token: playerToken,
        name: playerName,
        ws: sess.ws,
        connected: true,
        lastSeen: now,
      };
      room.players.set(playerId, player);
      room.emptySince = null;

      if (room.state.status === 'lobby') {
        const seatKeys = activeSeatsForVariant(room.state.variant);
        const openKey = seatKeys.find((k) => room.state.seats[k].kind === 'open');
        if (openKey) {
          room.state.seats[openKey] = {
            seat: openKey,
            kind: 'human',
            playerId,
            playerName,
            connected: true,
          };
        }
      }

      sess.roomCode = code;
      sess.playerId = playerId;
      syncRoomPresence(room);
      sendJson(sess.ws, {
        type: 'room:joined',
        room: room.state,
        playerId,
        playerToken,
      });
      broadcastRoomState(room);
      broadcastPublicRoomList();
      return;
    }

    case 'lobby:leave': {
      handlePlayerDisconnect(sess, true);
      sendJson(sess.ws, { type: 'room:left' });
      sendJson(sess.ws, { type: 'rooms:list', rooms: getPublicRoomList() });
      return;
    }

    case 'lobby:update_settings': {
      if (!sess.roomCode || !sess.playerId) return;
      const room = rooms.get(sess.roomCode);
      if (!room || room.state.status !== 'lobby') return;
      if (room.state.hostId !== sess.playerId) {
        sendJson(sess.ws, { type: 'error', message: 'Only the lobby host can change match settings.' });
        return;
      }

      const nextVariant =
        msg.variant !== undefined && isValidVariant(msg.variant)
          ? msg.variant
          : room.state.variant;
      const nextMods =
        msg.modifiers !== undefined
          ? sanitizeModList(msg.modifiers, nextVariant)
          : sanitizeModifiersForVariant(room.state.modifiers, nextVariant);

      if (msg.isPrivate !== undefined) {
        room.state.isPrivate = Boolean(msg.isPrivate);
      }
      room.state.variant = nextVariant;
      room.state.modifiers = nextMods;
      room.state.subMovesLeft = nextMods.includes('double-move') ? 2 : 1;

      if (nextVariant !== 'fourway') {
        room.state.seats.l = { seat: 'l', kind: 'open' };
        room.state.seats.d = { seat: 'd', kind: 'open' };
      }

      broadcastRoomState(room);
      broadcastPublicRoomList();
      return;
    }

    case 'lobby:select_seat': {
      if (!sess.roomCode || !sess.playerId) return;
      const room = rooms.get(sess.roomCode);
      if (!room || room.state.status !== 'lobby') return;
      const player = room.players.get(sess.playerId);
      if (!player) return;

      if (msg.seat === 'spectator') {
        removePlayerFromSeats(room, player.id);
        broadcastRoomState(room);
        broadcastPublicRoomList();
        return;
      }

      const allowed = activeSeatsForVariant(room.state.variant);
      if (!allowed.includes(msg.seat)) return;
      const target = room.state.seats[msg.seat];

      if (target.kind === 'human' && target.playerId !== player.id) {
        sendJson(sess.ws, { type: 'error', message: 'That seat is already taken.' });
        return;
      }
      if (target.kind === 'bot' && room.state.hostId !== player.id) {
        sendJson(sess.ws, { type: 'error', message: 'That seat is assigned to a bot.' });
        return;
      }

      removePlayerFromSeats(room, player.id);
      room.state.seats[msg.seat] = {
        seat: msg.seat,
        kind: 'human',
        playerId: player.id,
        playerName: player.name,
        connected: true,
      };
      broadcastRoomState(room);
      broadcastPublicRoomList();
      return;
    }

    case 'lobby:set_seat_bot': {
      if (!sess.roomCode || !sess.playerId) return;
      const room = rooms.get(sess.roomCode);
      if (!room || room.state.status !== 'lobby') return;
      if (room.state.hostId !== sess.playerId) {
        sendJson(sess.ws, { type: 'error', message: 'Only the host can assign bots to seats.' });
        return;
      }
      const allowed = activeSeatsForVariant(room.state.variant);
      if (!allowed.includes(msg.seat)) return;
      const current = room.state.seats[msg.seat];
      if (current.kind === 'human') {
        sendJson(sess.ws, { type: 'error', message: 'A human player is currently sitting there.' });
        return;
      }
      if (msg.botId === null) {
        room.state.seats[msg.seat] = { seat: msg.seat, kind: 'open' };
      } else if (isValidBotId(msg.botId)) {
        room.state.seats[msg.seat] = { seat: msg.seat, kind: 'bot', botId: msg.botId };
      }
      broadcastRoomState(room);
      broadcastPublicRoomList();
      return;
    }

    case 'lobby:swap_seats': {
      if (!sess.roomCode || !sess.playerId) return;
      const room = rooms.get(sess.roomCode);
      if (!room || room.state.status !== 'lobby') return;
      if (room.state.hostId !== sess.playerId) return;
      if (room.state.variant === 'fourway') return;

      const prevW = { ...room.state.seats.w, seat: 'b' as MultiplayerSeatKey };
      const prevB = { ...room.state.seats.b, seat: 'w' as MultiplayerSeatKey };
      room.state.seats.w = prevB;
      room.state.seats.b = prevW;
      broadcastRoomState(room);
      return;
    }

    case 'lobby:set_custom_fen': {
      if (!sess.roomCode || !sess.playerId) return;
      const room = rooms.get(sess.roomCode);
      if (!room || room.state.status !== 'lobby') return;
      if (room.state.hostId !== sess.playerId) return;
      if (typeof msg.fen !== 'string' || msg.fen.length > 140) return;

      const parts = msg.fen.trim().split(/\s+/);
      if (parts.length < 2 || parts[0].split('/').length !== 8) return;

      room.state.customEditorFen = msg.fen.trim();
      broadcastRoomState(room);
      return;
    }

    case 'lobby:start': {
      if (!sess.roomCode || !sess.playerId) return;
      const room = rooms.get(sess.roomCode);
      if (!room || room.state.status !== 'lobby') return;
      if (room.state.hostId !== sess.playerId) {
        sendJson(sess.ws, { type: 'error', message: 'Only the host can start the match.' });
        return;
      }
      const err = startRoomMatch(room);
      if (err) {
        sendJson(sess.ws, { type: 'error', message: err });
      }
      return;
    }

    case 'game:move': {
      if (!sess.roomCode || !sess.playerId) return;
      const room = rooms.get(sess.roomCode);
      if (!room || room.state.status !== 'playing' || room.state.gameOver) return;
      if (typeof msg.uci !== 'string' || msg.uci.length < 4 || msg.uci.length > 12) return;

      const playerSeat = findPlayerSeat(room, sess.playerId);
      const turnSeat = getCurrentTurnSeat(room.state);
      if (!playerSeat || playerSeat !== turnSeat) {
        sendJson(sess.ws, { type: 'error', message: 'It is not your turn.' });
        return;
      }

      const ok = commitServerMove(room, msg.uci);
      if (!ok) {
        sendJson(sess.ws, { type: 'error', message: 'Illegal move rejected by server.' });
        sendJson(sess.ws, { type: 'room:state', room: room.state });
      }
      return;
    }

    case 'game:resign': {
      if (!sess.roomCode || !sess.playerId) return;
      const room = rooms.get(sess.roomCode);
      if (!room || room.state.status !== 'playing' || room.state.gameOver) return;
      const seat = findPlayerSeat(room, sess.playerId);
      if (!seat) return;

      const s = room.state;
      const playerName = room.players.get(sess.playerId)?.name ?? 'Player';

      if (s.variant === 'fourway') {
        srvFw.loadFen(s.liveFen, s.modifiers);
        const seatIdx = FOUR_WAY_SEATS.indexOf(seat);
        if (seatIdx < 0 || srvFw.eliminated[seatIdx]) return;

        srvFw.eliminated[seatIdx] = true;
        srvFw.clearPlayerArmy(seatIdx);
        if (srvFw.turn === seatIdx) {
          srvFw.finalizeTurnAfterMutation(seatIdx);
        }
        s.liveFen = srvFw.toFen();
        s.evalScore = srvFw.computeEvalScore();

        const over = srvFw.checkGameOver();
        if (over) {
          clearRoomBotTimer(room);
          room.botPremoves = {};
          s.gameOver = {
            winner:
              over.winner === 'draw'
                ? 'draw'
                : over.winner === 'w' || over.winner === 'l'
                  ? 'w'
                  : 'b',
            fourWayWinner: over.winner,
            fourWayStandings: over.standings,
            reason: 'resignation',
            headline: over.headline,
            detail: `${playerName} (${FOURWAY_SEAT_MAP[seat].label}) resigned.`,
          };
          s.status = 'finished';
        }
        broadcastRoomState(room);
        broadcastPublicRoomList();
        if (!over) scheduleServerBotTurnIfNeeded(room);
        return;
      }

      clearRoomBotTimer(room);
      room.botPremoves = {};
      const winner: Color = seat === 'w' ? 'b' : 'w';
      const winnerName =
        s.seats[winner].kind === 'human'
          ? s.seats[winner].playerName ?? (winner === 'w' ? 'White' : 'Black')
          : s.seats[winner].botId
            ? BOT_MAP[s.seats[winner].botId!].name
            : winner === 'w'
              ? 'White'
              : 'Black';
      s.gameOver = {
        winner,
        reason: 'resignation',
        headline: `${winnerName} wins by resignation`,
        detail: `${playerName} (${seat === 'w' ? 'White' : 'Black'}) resigned.`,
      };
      s.status = 'finished';
      s.drawOfferFrom = null;
      broadcastRoomState(room);
      broadcastPublicRoomList();
      return;
    }

    case 'game:offer_draw': {
      if (!sess.roomCode || !sess.playerId) return;
      const room = rooms.get(sess.roomCode);
      if (!room || room.state.status !== 'playing' || room.state.gameOver) return;
      if (room.state.variant === 'fourway') return;
      const seat = findPlayerSeat(room, sess.playerId);
      if (!seat) return;
      const opp: MultiplayerSeatKey = seat === 'w' ? 'b' : 'w';
      if (room.state.seats[opp].kind !== 'human') return;

      room.state.drawOfferFrom = seat;
      broadcastRoomState(room);
      return;
    }

    case 'game:respond_draw': {
      if (!sess.roomCode || !sess.playerId) return;
      const room = rooms.get(sess.roomCode);
      if (!room || room.state.status !== 'playing' || room.state.gameOver) return;
      const seat = findPlayerSeat(room, sess.playerId);
      if (!seat || !room.state.drawOfferFrom || room.state.drawOfferFrom === seat) return;

      if (msg.accept) {
        clearRoomBotTimer(room);
        room.botPremoves = {};
        room.state.gameOver = {
          winner: 'draw',
          reason: 'stalemate',
          headline: 'Draw by mutual agreement',
          detail: 'Both players agreed to a draw.',
        };
        room.state.status = 'finished';
        room.state.drawOfferFrom = null;
        broadcastRoomState(room);
        broadcastPublicRoomList();
      } else {
        room.state.drawOfferFrom = null;
        broadcastRoomState(room);
      }
      return;
    }

    case 'game:rematch': {
      if (!sess.roomCode || !sess.playerId) return;
      const room = rooms.get(sess.roomCode);
      if (!room || room.state.status !== 'finished') return;
      if (room.state.hostId !== sess.playerId) {
        sendJson(sess.ws, { type: 'error', message: 'Only the lobby host can launch a rematch.' });
        return;
      }
      if (room.state.variant !== 'fourway') {
        const prevW = { ...room.state.seats.w, seat: 'b' as MultiplayerSeatKey };
        const prevB = { ...room.state.seats.b, seat: 'w' as MultiplayerSeatKey };
        room.state.seats.w = prevB;
        room.state.seats.b = prevW;
      }
      const err = startRoomMatch(room);
      if (err) {
        sendJson(sess.ws, { type: 'error', message: err });
      }
      return;
    }

    case 'game:return_lobby': {
      if (!sess.roomCode || !sess.playerId) return;
      const room = rooms.get(sess.roomCode);
      if (!room) return;
      if (room.state.hostId !== sess.playerId) {
        sendJson(sess.ws, { type: 'error', message: 'Only the host can return the room to the lobby.' });
        return;
      }
      clearRoomBotTimer(room);
      room.botPremoves = {};
      room.state.status = 'lobby';
      room.state.gameOver = null;
      room.state.moves = [];
      room.state.drawOfferFrom = null;
      room.state.coinFlipNotice = null;
      broadcastRoomState(room);
      broadcastPublicRoomList();
      return;
    }
  }
}
