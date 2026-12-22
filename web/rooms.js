'use strict';

const crypto = require('node:crypto');
const { MAX_PLAYERS, STEPS, createBoard, spawn, tick, scores } = require('./game');

const TICK_MS = 140;
const COUNTDOWN_MS = 3000;
const ROUND_MS = 90_000;
const MAX_ROOMS = 200;
// How often a picture of the board is kept for the replay
const TICKS_PER_FRAME = 5;
// Room codes skip letters and numbers that look alike
const CODE_LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

const newCode = () => Array.from({ length: 4 }, () => CODE_LETTERS[crypto.randomInt(CODE_LETTERS.length)]).join('');

/** Keeps every game in memory and runs its clock. */
function createRooms({ saveRound = async () => null, tickMs = TICK_MS, countdownMs = COUNTDOWN_MS, roundMs = ROUND_MS } = {}) {
  const rooms = new Map();

  const send = (socket, message) => {
    if (socket.readyState === 1) socket.send(JSON.stringify(message));
  };

  function broadcast(room, extra = {}) {
    for (const player of room.players) {
      send(player.socket, {
        type: 'state',
        code: room.code,
        phase: room.phase,
        you: player.seat,
        host: room.players[0].seat,
        board: room.board.join(''),
        players: room.players.map(({ seat, name, x, y }) => ({ seat, name, x, y })),
        scores: scores(room.board, room.players),
        msLeft: Math.max(0, room.endsAt - Date.now()),
        replay: room.replay,
        ...extra,
      });
    }
  }

  function join(socket, { name, code }) {
    const cleanName = String(name || '').trim().slice(0, 14);
    if (!cleanName) return send(socket, { type: 'error', message: 'Add your name first.' });

    let room = rooms.get(String(code || '').toUpperCase());
    if (code && !room) return send(socket, { type: 'error', message: 'No game has that code.' });
    if (!room) {
      if (rooms.size >= MAX_ROOMS) return send(socket, { type: 'error', message: 'Too many games right now.' });
      let fresh = newCode();
      while (rooms.has(fresh)) fresh = newCode();
      room = { code: fresh, phase: 'lobby', players: [], board: createBoard(), endsAt: 0, timer: null, replay: null };
      rooms.set(fresh, room);
    }
    if (room.players.length >= MAX_PLAYERS) return send(socket, { type: 'error', message: 'That game is full.' });
    if (room.phase === 'countdown' || room.phase === 'playing') {
      return send(socket, { type: 'error', message: 'A round is under way. Try again when it ends.' });
    }

    // Each player takes the lowest free seat, which also decides their colour
    let seat = 1;
    while (room.players.some((player) => player.seat === seat)) seat += 1;
    const player = { seat, name: cleanName, socket };
    room.players.push(player);
    spawn(room.board, player);
    socket.turf = { room, player };
    broadcast(room);
  }

  function start(room, player) {
    if (player !== room.players[0] || room.phase === 'countdown' || room.phase === 'playing') return;
    room.board = createBoard();
    room.replay = null;
    room.players.forEach((each) => spawn(room.board, each));
    room.phase = 'countdown';
    room.endsAt = Date.now() + countdownMs;
    broadcast(room);
    room.timer = setTimeout(() => play(room), countdownMs);
  }

  function play(room) {
    const frames = [room.board.join('')];
    let count = 0;
    room.phase = 'playing';
    room.endsAt = Date.now() + roundMs;
    room.timer = setInterval(() => {
      const captures = tick(room.board, room.players);
      count += 1;
      if (count % TICKS_PER_FRAME === 0) frames.push(room.board.join(''));
      if (Date.now() >= room.endsAt) return finish(room, frames);
      broadcast(room, { captures });
    }, tickMs);
  }

  async function finish(room, frames) {
    clearInterval(room.timer);
    room.phase = 'results';
    frames.push(room.board.join(''));
    const results = scores(room.board, room.players);
    broadcast(room);
    // The replay is a bonus: the game carries on if the Python service is down
    const replay = await saveRound({ frames, results }).catch(() => null);
    if (replay && room.phase === 'results') {
      room.replay = replay;
      broadcast(room);
    }
  }

  function leave(socket) {
    if (!socket.turf) return;
    const { room, player } = socket.turf;
    room.players = room.players.filter((each) => each !== player);
    room.board = room.board.map((owner) => (owner === player.seat ? 0 : owner));
    if (room.players.length === 0) {
      // One of these applies, and clearing a timer of the other kind is harmless
      clearTimeout(room.timer);
      clearInterval(room.timer);
      rooms.delete(room.code);
    } else {
      broadcast(room);
    }
  }

  /** Handle one message from a phone or laptop. Anything unexpected is ignored. */
  function receive(socket, text) {
    let message;
    try {
      message = JSON.parse(text);
    } catch {
      return;
    }
    if (message?.type === 'join' && !socket.turf) return join(socket, message);
    if (!socket.turf) return;
    const { room, player } = socket.turf;
    if (message?.type === 'start') start(room, player);
    if (message?.type === 'turn' && room.phase === 'playing' && Object.hasOwn(STEPS, message.direction)) {
      player.direction = message.direction;
    }
  }

  return { receive, leave };
}

module.exports = { createRooms };
