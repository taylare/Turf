'use strict';

const http = require('node:http');
const path = require('node:path');
const express = require('express');
const { WebSocketServer } = require('ws');
const { createRooms } = require('./rooms');

const PORT = Number(process.env.PORT || 3300);
const REPLAY_URL = process.env.REPLAY_URL || 'http://127.0.0.1:8300';

/** Ask the Python service to draw the replay and record the winner. */
async function saveRound(round) {
  const response = await fetch(`${REPLAY_URL}/rounds`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(round),
    signal: AbortSignal.timeout(20_000),
  });
  return response.ok ? (await response.json()).replay : null;
}

function createServer(options = {}) {
  const app = express();
  const server = http.createServer(app);
  const rooms = createRooms({ saveRound, ...options });
  app.use(express.static(path.join(__dirname, 'public')));

  // Replays and the leaderboard live in Python, so those requests are passed along
  app.get(['/replays/:name', '/leaderboard'], async (request, response) => {
    try {
      const reply = await fetch(`${REPLAY_URL}${request.path}`, { signal: AbortSignal.timeout(10_000) });
      response.status(reply.status).type(reply.headers.get('content-type') || 'text/plain');
      response.send(Buffer.from(await reply.arrayBuffer()));
    } catch {
      response.status(502).json({ error: 'Replays are not available right now.' });
    }
  });

  const sockets = new WebSocketServer({ server, path: '/play', maxPayload: 1024 });
  sockets.on('connection', (socket) => {
    socket.on('message', (data) => rooms.receive(socket, data.toString()));
    socket.on('close', () => rooms.leave(socket));
    socket.on('error', () => socket.terminate());
  });

  return server;
}

if (require.main === module) {
  createServer().listen(PORT, '127.0.0.1', () => console.log(`Turf is on http://127.0.0.1:${PORT}`));
}

module.exports = { createServer };
