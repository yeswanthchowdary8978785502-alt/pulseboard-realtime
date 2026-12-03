'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { attachWebSocketServer } = require('./lib/ws');

const PUBLIC_DIR = path.join(__dirname, 'public');
const DEFAULT_ROOMS = ['general', 'engineering', 'random'];
const AVATAR_COLORS = ['#6366f1', '#ec4899', '#14b8a6', '#f59e0b', '#3b82f6', '#10b981'];
const MAX_HISTORY = 100;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
};

function sanitizeText(value, maxLength = 500) {
  return String(value || '')
    .trim()
    .slice(0, maxLength);
}

function sanitizeRoom(value) {
  const cleaned = String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9-_]/g, '')
    .slice(0, 24);
  return cleaned || 'general';
}

function pickColor(seed) {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return AVATAR_COLORS[hash % AVATAR_COLORS.length];
}

/**
 * Create an HTTP + WebSocket server for real-time chat and shared tasks.
 */
function createAppServer() {
  const clients = new Map();
  const rooms = new Map();

  function getOrCreateRoom(roomName) {
    const name = sanitizeRoom(roomName);
    if (!rooms.has(name)) {
      rooms.set(name, { messages: [], tasks: [] });
    }
    return { name, state: rooms.get(name) };
  }

  for (const roomName of DEFAULT_ROOMS) {
    getOrCreateRoom(roomName);
  }

  function getRoomUsers(roomName) {
    const users = [];
    for (const client of clients.values()) {
      if (client.room === roomName && client.joined) {
        users.push({ id: client.id, name: client.name, color: client.color });
      }
    }
    return users;
  }

  function sendJson(ws, payload) {
    ws.send(JSON.stringify(payload));
  }

  function broadcastToRoom(roomName, payload, excludeId = null) {
    const encoded = JSON.stringify(payload);
    for (const client of clients.values()) {
      if (client.room === roomName && client.joined && client.id !== excludeId) {
        client.ws.send(encoded);
      }
    }
  }

  function recordAndBroadcastSystem(roomName, text) {
    const { state } = getOrCreateRoom(roomName);
    const msg = {
      id: crypto.randomUUID(),
      type: 'system',
      text,
      timestamp: Date.now(),
      room: roomName,
    };
    state.messages.push(msg);
    if (state.messages.length > MAX_HISTORY) state.messages.shift();
    broadcastToRoom(roomName, { type: 'message', message: msg });
  }

  function sendRoomSnapshot(client) {
    const { name, state } = getOrCreateRoom(client.room);
    sendJson(client.ws, {
      type: 'init',
      self: { id: client.id, name: client.name, color: client.color, room: name },
      rooms: Array.from(rooms.keys()),
      messages: state.messages,
      tasks: state.tasks,
      users: getRoomUsers(name),
    });
  }

  const server = http.createServer((req, res) => {
    const urlPath = (req.url || '/').split('?')[0];

    if (req.method === 'GET' && urlPath === '/api/health') {
      const body = JSON.stringify({
        ok: true,
        clients: clients.size,
        rooms: Array.from(rooms.keys()),
      });
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(body);
      return;
    }

    if (req.method !== 'GET') {
      res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Method Not Allowed');
      return;
    }

    const relativePath = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
    const resolvedPath = path.resolve(PUBLIC_DIR, relativePath);

    if (!resolvedPath.startsWith(PUBLIC_DIR + path.sep)) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Forbidden');
      return;
    }

    fs.readFile(resolvedPath, (err, content) => {
      if (err) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not Found');
        return;
      }
      const ext = path.extname(resolvedPath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
      res.end(content);
    });
  });

  attachWebSocketServer(server, (ws) => {
    const client = {
      id: crypto.randomUUID(),
      ws,
      name: 'Guest',
      color: AVATAR_COLORS[0],
      room: 'general',
      joined: false,
    };
    clients.set(client.id, client);

    ws.on('message', (raw) => {
      let data;
      try {
        data = JSON.parse(raw);
      } catch {
        return;
      }

      if (!data || typeof data.type !== 'string') return;

      if (data.type === 'join') {
        const name = sanitizeText(data.name, 28) || `Guest-${client.id.slice(0, 4)}`;
        const room = sanitizeRoom(data.room);
        getOrCreateRoom(room);

        client.name = name;
        client.color = pickColor(name);
        client.room = room;
        client.joined = true;

        sendRoomSnapshot(client);
        broadcastToRoom(room, { type: 'presence', users: getRoomUsers(room) });
        recordAndBroadcastSystem(room, `${client.name} joined #${room}`);
        return;
      }

      if (!client.joined) return;

      if (data.type === 'room:switch') {
        const nextRoom = sanitizeRoom(data.room);
        if (nextRoom === client.room) return;

        const prevRoom = client.room;
        getOrCreateRoom(nextRoom);
        client.room = nextRoom;

        broadcastToRoom(prevRoom, { type: 'presence', users: getRoomUsers(prevRoom) });
        recordAndBroadcastSystem(prevRoom, `${client.name} left #${prevRoom}`);

        sendRoomSnapshot(client);
        broadcastToRoom(nextRoom, { type: 'presence', users: getRoomUsers(nextRoom) });
        recordAndBroadcastSystem(nextRoom, `${client.name} joined #${nextRoom}`);
        return;
      }

      if (data.type === 'chat') {
        const text = sanitizeText(data.text, 500);
        if (!text) return;

        const { state } = getOrCreateRoom(client.room);
        const msg = {
          id: crypto.randomUUID(),
          type: 'chat',
          author: client.name,
          authorId: client.id,
          color: client.color,
          text,
          timestamp: Date.now(),
          room: client.room,
        };
        state.messages.push(msg);
        if (state.messages.length > MAX_HISTORY) state.messages.shift();
        broadcastToRoom(client.room, { type: 'message', message: msg });
        return;
      }

      if (data.type === 'typing') {
        broadcastToRoom(
          client.room,
          {
            type: 'typing',
            userId: client.id,
            name: client.name,
            isTyping: Boolean(data.isTyping),
          },
          client.id
        );
        return;
      }

      if (data.type === 'task:add') {
        const text = sanitizeText(data.text, 140);
        if (!text) return;

        const { state } = getOrCreateRoom(client.room);
        state.tasks.push({
          id: crypto.randomUUID(),
          text,
          done: false,
          author: client.name,
          createdAt: Date.now(),
        });
        broadcastToRoom(client.room, { type: 'tasks', tasks: state.tasks });
        return;
      }

      if (data.type === 'task:toggle') {
        const { state } = getOrCreateRoom(client.room);
        const task = state.tasks.find((item) => item.id === data.id);
        if (!task) return;
        task.done = !task.done;
        broadcastToRoom(client.room, { type: 'tasks', tasks: state.tasks });
        return;
      }

      if (data.type === 'task:delete') {
        const { state } = getOrCreateRoom(client.room);
        const nextTasks = state.tasks.filter((item) => item.id !== data.id);
        if (nextTasks.length === state.tasks.length) return;
        state.tasks = nextTasks;
        broadcastToRoom(client.room, { type: 'tasks', tasks: state.tasks });
      }
    });

    ws.on('close', () => {
      const wasJoined = client.joined;
      const room = client.room;
      const name = client.name;
      clients.delete(client.id);

      if (wasJoined) {
        broadcastToRoom(room, { type: 'presence', users: getRoomUsers(room) });
        recordAndBroadcastSystem(room, `${name} left #${room}`);
      }
    });
  });

  function closeAll(callback) {
    for (const client of clients.values()) {
      client.ws.close();
    }
    server.close(callback);
  }

  return { server, closeAll };
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 3000;
  const { server } = createAppServer();
  server.listen(port, () => {
    console.log(`PulseBoard server running at http://localhost:${port}`);
  });
}

module.exports = { createAppServer };
