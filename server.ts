import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { WebSocketServer, WebSocket } from 'ws';
import {
  EMPTY_ROOM_TTL_MS,
  IS_DEV,
  PORT,
  ROOM_IDLE_TTL_MS,
  broadcastPublicRoomList,
  clearRoomBotTimer,
  getPublicRoomList,
  rooms,
  sendJson,
  sessions,
  type SocketSession,
} from './server.1.ts';
import { handlePlayerDisconnect } from './server.2.ts';
import { handleWsMessage } from './server.3.ts';

// Periodic cleanup of abandoned or idle rooms
setInterval(() => {
  const now = Date.now();
  let removed = false;
  for (const [code, room] of rooms.entries()) {
    const emptyExpired = room.emptySince !== null && now - room.emptySince > EMPTY_ROOM_TTL_MS;
    const idleExpired = now - room.state.updatedAt > ROOM_IDLE_TTL_MS;
    if (emptyExpired || idleExpired) {
      clearRoomBotTimer(room);
      rooms.delete(code);
      removed = true;
    }
  }
  if (removed) {
    broadcastPublicRoomList();
  }
}, 30_000).unref();

async function bootstrap() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '16kb' }));

  app.get('/api/rooms', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.json({ rooms: getPublicRoomList() });
  });

  app.get('/api/health', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, activeRooms: rooms.size });
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({
    server,
    path: '/ws',
    maxPayload: 32 * 1024,
  });

  const aliveSockets = new WeakSet<WebSocket>();

  // Keep WebSockets alive through Cloud Run / load balancer idle timeouts
  setInterval(() => {
    for (const ws of wss.clients) {
      if (!aliveSockets.has(ws)) {
        ws.terminate();
        continue;
      }
      aliveSockets.delete(ws);
      try {
        ws.ping();
      } catch {
        ws.terminate();
      }
    }
  }, 20_000).unref();

  wss.on('connection', (ws) => {
    aliveSockets.add(ws);
    ws.on('pong', () => {
      aliveSockets.add(ws);
    });

    const sess: SocketSession = {
      ws,
      roomCode: null,
      playerId: null,
      msgCount: 0,
      windowStart: Date.now(),
    };
    sessions.set(ws, sess);

    sendJson(ws, { type: 'rooms:list', rooms: getPublicRoomList() });

    ws.on('message', (data) => {
      aliveSockets.add(ws);
      const text = typeof data === 'string' ? data : data.toString('utf8');
      handleWsMessage(sess, text);
    });

    ws.on('close', () => {
      handlePlayerDisconnect(sess, false);
      sessions.delete(ws);
    });

    ws.on('error', () => {
      handlePlayerDisconnect(sess, false);
      sessions.delete(ws);
    });
  });

  const distDir = path.resolve(process.cwd(), 'dist');
  const hasBuiltDist = fs.existsSync(path.join(distDir, 'index.html'));

  if (IS_DEV || !hasBuiltDist) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, ws: false, hmr: false },
      appType: 'spa',
      plugins: [
        {
          name: 'disable-vite-client-hmr-ws',
          enforce: 'post',
          transform(code, id) {
            if (id.includes('vite/dist/client/client.mjs')) {
              return code.replace(
                'transport.connect(createHMRHandler(handleMessage));',
                '/* HMR WebSocket disabled in middlewareMode */',
              );
            }
            return null;
          },
        },
      ],
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Grandmaster Arena server listening on http://0.0.0.0:${PORT}`);
  });
}

bootstrap().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
