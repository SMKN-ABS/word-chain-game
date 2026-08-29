import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { WebSocketServer, WebSocket } from 'ws';

const PORT = Number(process.env.PORT || process.env.ROOM_PORT || 3001);
const DIST_DIR = resolve(fileURLToPath(new URL('.', import.meta.url)), 'dist');
const MIME_TYPES = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
};
const rooms = new Map();

function makePlayerId() {
  return `player-${randomUUID().slice(0, 8)}`;
}

function send(client, message) {
  if (client.ws.readyState === WebSocket.OPEN) {
    client.ws.send(JSON.stringify(message));
  }
}

function roomPlayers(room) {
  return [...room.clients.values()].map(({ id, name, score }) => ({ id, name, score }));
}

function broadcast(room, message) {
  room.clients.forEach((client) => send(client, message));
}

function broadcastPlayers(room) {
  broadcast(room, { type: 'players', players: roomPlayers(room) });
}

function leaveRoom(client) {
  if (!client.roomId) {
    return;
  }

  const room = rooms.get(client.roomId);
  if (!room) {
    return;
  }

  room.clients.delete(client.id);
  if (client.id === room.hostId || room.clients.size === 0) {
    room.clients.forEach((otherClient) => send(otherClient, {
      type: 'roomError',
      message: 'The room host left the game.',
    }));
    rooms.delete(client.roomId);
    return;
  }

  broadcastPlayers(room);
}

function handleMessage(client, message) {
  if (!message || typeof message.type !== 'string') {
    return;
  }

  if (message.type === 'create') {
    const roomId = String(message.roomId || '').toUpperCase();
    if (!/^[A-Z0-9]{6}$/.test(roomId) || rooms.has(roomId)) {
      send(client, { type: 'roomError', message: 'That room is unavailable. Create another room.' });
      return;
    }

    client.id = makePlayerId();
    client.roomId = roomId;
    client.name = String(message.name || 'Host').trim().slice(0, 18) || 'Host';
    client.score = 0;
    const room = {
      hostId: client.id,
      clients: new Map([[client.id, client]]),
      state: null,
    };
    rooms.set(roomId, room);
    send(client, { type: 'roomReady', role: 'host', playerId: client.id, players: roomPlayers(room) });
    return;
  }

  if (message.type === 'join') {
    const roomId = String(message.roomId || '').toUpperCase();
    const room = rooms.get(roomId);
    if (!room) {
      send(client, { type: 'roomError', message: 'Room not found. Ask the host for a new invite link.' });
      return;
    }
    if (room.state?.isPlaying) {
      send(client, { type: 'roomError', message: 'This game has already started. Join the next room.' });
      return;
    }
    if (room.clients.size >= 10) {
      send(client, { type: 'roomError', message: 'This room is full.' });
      return;
    }

    client.id = makePlayerId();
    client.roomId = roomId;
    client.name = String(message.name || `Player ${room.clients.size + 1}`).trim().slice(0, 18)
      || `Player ${room.clients.size + 1}`;
    client.score = 0;
    room.clients.set(client.id, client);
    send(client, { type: 'roomReady', role: 'guest', playerId: client.id, players: roomPlayers(room) });
    broadcastPlayers(room);
    if (room.state) {
      send(client, { type: 'gameState', state: room.state });
    }
    return;
  }

  if (!client.roomId || !client.id) {
    return;
  }

  const room = rooms.get(client.roomId);
  if (!room) {
    send(client, { type: 'roomError', message: 'This room is no longer available.' });
    return;
  }

  if (message.type === 'rename') {
    client.name = String(message.name || '').trim().slice(0, 18) || client.name;
    broadcastPlayers(room);
    return;
  }

  if (message.type === 'sync' && client.id === room.hostId) {
    room.state = message.state;
    broadcast(room, { type: 'gameState', state: room.state });
    return;
  }

  if (message.type === 'action' && client.id !== room.hostId) {
    send([...room.clients.values()].find(({ id }) => id === room.hostId), {
      type: 'playerAction',
      action: message.action,
      playerId: client.id,
      word: message.word,
    });
  }
}

const server = createServer((request, response) => {
  if (request.url === '/health') {
    response.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    response.end('ok');
    return;
  }

  const requestPath = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
  const relativePath = requestPath === '/' ? 'index.html' : requestPath.slice(1);
  const filePath = normalize(join(DIST_DIR, relativePath));
  const isInsideDist = filePath === DIST_DIR || filePath.startsWith(`${DIST_DIR}/`);
  const resolvedPath = isInsideDist && existsSync(filePath) && statSync(filePath).isFile()
    ? filePath
    : join(DIST_DIR, 'index.html');

  if (!existsSync(resolvedPath)) {
    response.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' });
    response.end('Frontend has not been built yet. Run npm run build first.');
    return;
  }

  response.writeHead(200, {
    'Content-Type': MIME_TYPES[extname(resolvedPath)] || 'application/octet-stream',
  });
  createReadStream(resolvedPath).pipe(response);
});
const webSocketServer = new WebSocketServer({ server });

webSocketServer.on('connection', (ws) => {
  const client = { ws, id: null, roomId: null, name: '', score: 0 };
  ws.on('message', (rawMessage) => {
    try {
      handleMessage(client, JSON.parse(rawMessage.toString()));
    } catch {
      send(client, { type: 'roomError', message: 'The room sent an invalid message.' });
    }
  });
  ws.on('close', () => leaveRoom(client));
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Word Chain room server listening on ws://0.0.0.0:${PORT}`);
});
