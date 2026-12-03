import { useCallback, useEffect, useRef, useState } from 'react';
import type { BotId, ChessVariant, GameModifierId } from '../types/chess';
import type {
  ClientToServerMessage,
  MultiplayerRoomState,
  MultiplayerRoomSummary,
  MultiplayerSeatKey,
  ServerToClientMessage,
} from '../types/multiplayer';

const NICKNAME_STORAGE_KEY = 'grandmaster-arena-nickname-v1';

function loadNickname(): string {
  try {
    const saved = localStorage.getItem(NICKNAME_STORAGE_KEY);
    if (saved && saved.trim()) return saved.trim().slice(0, 20);
  } catch {
    // Ignore storage errors
  }
  return `Player${Math.floor(100 + Math.random() * 900)}`;
}

/** Extracts a clean uppercase 6-char room code from plain text, hyphenated codes, or full invite URLs. */
export function extractJoinCode(raw: string): string {
  const trimmed = raw.trim();
  const urlMatch = trimmed.match(/[?&]join=([A-Za-z0-9]{1,12})/i);
  const source = urlMatch ? urlMatch[1] : trimmed;
  return source.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
}

function resolveAppUrl(relPath: string): string {
  const base = (import.meta.env.BASE_URL || '/').replace(/\/+$/, '');
  const cleanRel = relPath.replace(/^\/+/, '');
  return `${base}/${cleanRel}`;
}

function resolveWsUrl(): string {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}${resolveAppUrl('ws')}`;
}

export interface UseMultiplayerResult {
  connected: boolean;
  connecting: boolean;
  refreshing: boolean;
  joining: boolean;
  creating: boolean;
  lastRefreshedAt: number | null;
  playerName: string;
  setPlayerName: (name: string) => void;
  publicRooms: MultiplayerRoomSummary[];
  room: MultiplayerRoomState | null;
  playerId: string | null;
  mySeat: MultiplayerSeatKey | null;
  isHost: boolean;
  error: string | null;
  clearError: () => void;
  refreshRooms: () => Promise<void>;
  createRoom: (variant: ChessVariant, modifiers: GameModifierId[], isPrivate: boolean) => void;
  joinRoom: (code: string) => void;
  leaveRoom: () => void;
  updateRoomSettings: (patch: {
    variant?: ChessVariant;
    modifiers?: GameModifierId[];
    isPrivate?: boolean;
  }) => void;
  selectSeat: (seat: MultiplayerSeatKey | 'spectator') => void;
  setSeatBot: (seat: MultiplayerSeatKey, botId: BotId | null) => void;
  swapSeats: () => void;
  setCustomFen: (fen: string) => void;
  startMatch: () => void;
  sendMove: (uci: string) => void;
  resign: () => void;
  offerDraw: () => void;
  respondDraw: (accept: boolean) => void;
  requestRematch: () => void;
  returnToLobby: () => void;
}

export function useMultiplayer(enabled: boolean): UseMultiplayerResult {
  const [connected, setConnected] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [joining, setJoining] = useState(false);
  const [creating, setCreating] = useState(false);
  const [lastRefreshedAt, setLastRefreshedAt] = useState<number | null>(null);
  const [playerName, setPlayerNameState] = useState<string>(loadNickname);
  const [publicRooms, setPublicRooms] = useState<MultiplayerRoomSummary[]>([]);
  const [room, setRoom] = useState<MultiplayerRoomState | null>(null);
  const [playerId, setPlayerId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const heartbeatIntervalRef = useRef<number | null>(null);
  const pongTimeoutRef = useRef<number | null>(null);
  const pendingActionTimerRef = useRef<number | null>(null);
  const retryDelayRef = useRef<number>(800);
  const enabledRef = useRef<boolean>(enabled);
  const playerNameRef = useRef<string>(playerName);
  const activeCodeRef = useRef<string | null>(null);
  const playerTokenRef = useRef<string | null>(null);
  const pendingSendQueueRef = useRef<ClientToServerMessage[]>([]);

  enabledRef.current = enabled;

  const clearPendingActionTimer = useCallback(() => {
    if (pendingActionTimerRef.current !== null) {
      window.clearTimeout(pendingActionTimerRef.current);
      pendingActionTimerRef.current = null;
    }
  }, []);

  const clearHeartbeat = useCallback(() => {
    if (heartbeatIntervalRef.current !== null) {
      window.clearInterval(heartbeatIntervalRef.current);
      heartbeatIntervalRef.current = null;
    }
    if (pongTimeoutRef.current !== null) {
      window.clearTimeout(pongTimeoutRef.current);
      pongTimeoutRef.current = null;
    }
  }, []);

  const setPlayerName = useCallback((name: string) => {
    const trimmed = name.slice(0, 20);
    setPlayerNameState(trimmed);
    playerNameRef.current = trimmed;
    try {
      localStorage.setItem(NICKNAME_STORAGE_KEY, trimmed);
    } catch {
      // Ignore storage errors
    }
  }, []);

  const clearError = useCallback(() => setError(null), []);

  const sendRaw = useCallback((msg: ClientToServerMessage) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      try {
        ws.send(JSON.stringify(msg));
        return;
      } catch {
        // Fall through to queue + reconnect
      }
    }
    // Avoid stacking duplicate lobby:list / lobby:join / lobby:create commands while connecting
    if (msg.type === 'lobby:list' || msg.type === 'lobby:join' || msg.type === 'lobby:create') {
      pendingSendQueueRef.current = pendingSendQueueRef.current.filter((q) => q.type !== msg.type);
    }
    pendingSendQueueRef.current.push(msg);
  }, []);

  const connect = useCallback(
    (forceNew = false) => {
      if (forceNew && wsRef.current) {
        try {
          wsRef.current.close();
        } catch {
          // Ignore close errors
        }
        wsRef.current = null;
      }

      if (
        wsRef.current &&
        (wsRef.current.readyState === WebSocket.OPEN ||
          wsRef.current.readyState === WebSocket.CONNECTING)
      ) {
        return;
      }

      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }

      const url = resolveWsUrl();
      setConnecting(true);

      try {
        const ws = new WebSocket(url);
        wsRef.current = ws;

        ws.onopen = () => {
          if (wsRef.current !== ws) {
            ws.close();
            return;
          }
          setConnected(true);
          setConnecting(false);
          retryDelayRef.current = 800;

          // Keep socket alive across Cloud Run / proxy idle timeouts
          clearHeartbeat();
          heartbeatIntervalRef.current = window.setInterval(() => {
            if (ws.readyState !== WebSocket.OPEN) return;
            try {
              ws.send(JSON.stringify({ type: 'ping' } satisfies ClientToServerMessage));
            } catch {
              ws.close();
              return;
            }
            if (pongTimeoutRef.current !== null) {
              window.clearTimeout(pongTimeoutRef.current);
            }
            pongTimeoutRef.current = window.setTimeout(() => {
              if (wsRef.current === ws) {
                ws.close();
              }
            }, 7000);
          }, 20_000);

          // Automatically rejoin active room after transient disconnect
          if (activeCodeRef.current && playerTokenRef.current) {
            ws.send(
              JSON.stringify({
                type: 'lobby:join',
                code: activeCodeRef.current,
                playerName: playerNameRef.current.trim() || 'Player',
                playerToken: playerTokenRef.current,
              } satisfies ClientToServerMessage),
            );
          } else {
            ws.send(JSON.stringify({ type: 'lobby:list' } satisfies ClientToServerMessage));
          }

          // Flush queued commands
          if (pendingSendQueueRef.current.length > 0) {
            const queued = pendingSendQueueRef.current.splice(0);
            for (const q of queued) {
              ws.send(JSON.stringify(q));
            }
          }
        };

        ws.onmessage = (event) => {
          let msg: ServerToClientMessage;
          try {
            msg = JSON.parse(String(event.data)) as ServerToClientMessage;
          } catch {
            return;
          }

          if (pongTimeoutRef.current !== null) {
            window.clearTimeout(pongTimeoutRef.current);
            pongTimeoutRef.current = null;
          }

          switch (msg.type) {
            case 'pong':
              break;
            case 'rooms:list':
              setPublicRooms(msg.rooms);
              setLastRefreshedAt(Date.now());
              break;
            case 'room:joined':
              clearPendingActionTimer();
              activeCodeRef.current = msg.room.code;
              playerTokenRef.current = msg.playerToken;
              setPlayerId(msg.playerId);
              setRoom(msg.room);
              setJoining(false);
              setCreating(false);
              setError(null);
              break;
            case 'room:state':
              setRoom(msg.room);
              break;
            case 'room:left':
              clearPendingActionTimer();
              activeCodeRef.current = null;
              playerTokenRef.current = null;
              setRoom(null);
              setPlayerId(null);
              setJoining(false);
              setCreating(false);
              break;
            case 'error':
              clearPendingActionTimer();
              setJoining(false);
              setCreating(false);
              setError(msg.message);
              break;
          }
        };

        ws.onclose = () => {
          clearHeartbeat();
          if (wsRef.current === ws) {
            wsRef.current = null;
          }
          setConnected(false);
          setConnecting(false);
          if (enabledRef.current || activeCodeRef.current) {
            const wait = retryDelayRef.current;
            retryDelayRef.current = Math.min(6000, Math.round(wait * 1.5));
            reconnectTimerRef.current = window.setTimeout(() => connect(false), wait);
          }
        };

        ws.onerror = () => {
          // Handled by onclose reconnect flow
        };
      } catch {
        setConnecting(false);
        setConnected(false);
      }
    },
    [clearHeartbeat, clearPendingActionTimer],
  );

  useEffect(() => {
    if (enabled || room) {
      connect(false);
    }
    return () => {
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
    };
  }, [enabled, room, connect]);

  // Close socket cleanly on page unmount
  useEffect(() => {
    return () => {
      clearHeartbeat();
      clearPendingActionTimer();
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
      }
      wsRef.current?.close();
      wsRef.current = null;
    };
  }, [clearHeartbeat, clearPendingActionTimer]);

  const refreshRooms = useCallback(async () => {
    setRefreshing(true);
    connect(false);
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      sendRaw({ type: 'lobby:list' });
    }

    const startedAt = Date.now();
    try {
      const res = await fetch(resolveAppUrl('api/rooms'), {
        cache: 'no-store',
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) {
        throw new Error(`Server returned HTTP ${res.status}`);
      }
      const data = (await res.json()) as { rooms?: MultiplayerRoomSummary[] };
      if (Array.isArray(data.rooms)) {
        setPublicRooms(data.rooms);
        setLastRefreshedAt(Date.now());
      }
    } catch {
      if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
        setError('Could not reach the multiplayer server. Please try again in a moment.');
      }
    } finally {
      // Keep brief visual spin (~250ms minimum) so user always gets crisp feedback
      const elapsed = Date.now() - startedAt;
      const wait = Math.max(0, 260 - elapsed);
      window.setTimeout(() => setRefreshing(false), wait);
    }
  }, [connect, sendRaw]);

  const startActionTimeout = useCallback(
    (kind: 'join' | 'create') => {
      clearPendingActionTimer();
      pendingActionTimerRef.current = window.setTimeout(() => {
        pendingActionTimerRef.current = null;
        setJoining(false);
        setCreating(false);
        // Tear down any wedged socket so the next retry starts fresh
        connect(true);
        setError(
          kind === 'join'
            ? 'Connection timed out while joining. Please check the code and try again.'
            : 'Connection timed out while creating the lobby. Please try again.',
        );
      }, 6000);
    },
    [clearPendingActionTimer, connect],
  );

  const createRoom = useCallback(
    (variant: ChessVariant, modifiers: GameModifierId[], isPrivate: boolean) => {
      setError(null);
      setCreating(true);
      connect(false);
      sendRaw({
        type: 'lobby:create',
        playerName: playerNameRef.current.trim() || 'Player',
        variant,
        modifiers,
        isPrivate,
      });
      startActionTimeout('create');
    },
    [connect, sendRaw, startActionTimeout],
  );

  const joinRoom = useCallback(
    (code: string) => {
      const cleaned = extractJoinCode(code);
      if (cleaned.length !== 6) {
        setError('Enter a 6-character join code (letters and numbers).');
        return;
      }
      setError(null);
      setJoining(true);
      connect(false);
      sendRaw({
        type: 'lobby:join',
        code: cleaned,
        playerName: playerNameRef.current.trim() || 'Player',
      });
      startActionTimeout('join');
    },
    [connect, sendRaw, startActionTimeout],
  );

  const leaveRoom = useCallback(() => {
    clearPendingActionTimer();
    activeCodeRef.current = null;
    playerTokenRef.current = null;
    setRoom(null);
    setPlayerId(null);
    setJoining(false);
    setCreating(false);
    setError(null);
    sendRaw({ type: 'lobby:leave' });
  }, [clearPendingActionTimer, sendRaw]);

  const updateRoomSettings = useCallback(
    (patch: { variant?: ChessVariant; modifiers?: GameModifierId[]; isPrivate?: boolean }) => {
      sendRaw({ type: 'lobby:update_settings', ...patch });
    },
    [sendRaw],
  );

  const selectSeat = useCallback(
    (seat: MultiplayerSeatKey | 'spectator') => {
      sendRaw({ type: 'lobby:select_seat', seat });
    },
    [sendRaw],
  );

  const setSeatBot = useCallback(
    (seat: MultiplayerSeatKey, botId: BotId | null) => {
      sendRaw({ type: 'lobby:set_seat_bot', seat, botId });
    },
    [sendRaw],
  );

  const swapSeats = useCallback(() => {
    sendRaw({ type: 'lobby:swap_seats' });
  }, [sendRaw]);

  const setCustomFen = useCallback(
    (fen: string) => {
      sendRaw({ type: 'lobby:set_custom_fen', fen });
    },
    [sendRaw],
  );

  const startMatch = useCallback(() => {
    setError(null);
    sendRaw({ type: 'lobby:start' });
  }, [sendRaw]);

  const sendMove = useCallback(
    (uci: string) => {
      sendRaw({ type: 'game:move', uci });
    },
    [sendRaw],
  );

  const resign = useCallback(() => {
    sendRaw({ type: 'game:resign' });
  }, [sendRaw]);

  const offerDraw = useCallback(() => {
    sendRaw({ type: 'game:offer_draw' });
  }, [sendRaw]);

  const respondDraw = useCallback(
    (accept: boolean) => {
      sendRaw({ type: 'game:respond_draw', accept });
    },
    [sendRaw],
  );

  const requestRematch = useCallback(() => {
    setError(null);
    sendRaw({ type: 'game:rematch' });
  }, [sendRaw]);

  const returnToLobby = useCallback(() => {
    setError(null);
    sendRaw({ type: 'game:return_lobby' });
  }, [sendRaw]);

  let mySeat: MultiplayerSeatKey | null = null;
  if (room && playerId) {
    const keys: MultiplayerSeatKey[] =
      room.variant === 'fourway' ? ['w', 'l', 'b', 'd'] : ['w', 'b'];
    for (const k of keys) {
      if (room.seats[k].kind === 'human' && room.seats[k].playerId === playerId) {
        mySeat = k;
        break;
      }
    }
  }

  return {
    connected,
    connecting,
    refreshing,
    joining,
    creating,
    lastRefreshedAt,
    playerName,
    setPlayerName,
    publicRooms,
    room,
    playerId,
    mySeat,
    isHost: Boolean(room && playerId && room.hostId === playerId),
    error,
    clearError,
    refreshRooms,
    createRoom,
    joinRoom,
    leaveRoom,
    updateRoomSettings,
    selectSeat,
    setSeatBot,
    swapSeats,
    setCustomFen,
    startMatch,
    sendMove,
    resign,
    offerDraw,
    respondDraw,
    requestRematch,
    returnToLobby,
  };
}
