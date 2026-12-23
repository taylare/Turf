'use strict';

const crypto = require('node:crypto');
const { MAX_PLAYERS, STEPS, createBoard, spawn, tick, scores } = require('./game');
const { LEVELS, BOT_NAMES, chooseDirection } = require('./bots');

const TICK_MS = 140;
const COUNTDOWN_MS = 3000;
const ROUND_MS = 90_000;
const MAX_ROOMS = 200;
// How many critters the browser knows how to draw
const ANIMAL_COUNT = 8;
// How often a picture of the board is kept for the replay
const TICKS_PER_FRAME = 5;
// Room codes skip letters and numbers that look alike
const CODE_LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

const newCode = () => Array.from({ length: 4 }, () => CODE_LETTERS[crypto.randomInt(CODE_LETTERS.length)]).join('');

/** A random free seat, avoiding the last one if possible. The seat decides the colour and starting corner. */
function pickSeat(taken, previous) {
  const free = Array.from({ length: MAX_PLAYERS }, (_, index) => index + 1).filter((seat) => !taken.has(seat));
  const different = free.filter((seat) => seat !== previous);
  const choices = different.length ? different : free;
  return choices[crypto.randomInt(choices.length)];
}

/** A random critter nobody else at the table has, and ideally not the same one again. */
function pickAnimal(room, player) {
  const taken = new Set(room.players.filter((each) => each !== player).map((each) => each.animal));
  const free = Array.from({ length: ANIMAL_COUNT }, (_, index) => index).filter((index) => !taken.has(index));
  const different = free.filter((index) => index !== player.animal);
  const choices = different.length ? different : free;
  return choices[crypto.randomInt(choices.length)];
}

/** Keeps every game in memory and runs its clock. */
function createRooms({ saveRound = async () => null, tickMs = TICK_MS, countdownMs = COUNTDOWN_MS, roundMs = ROUND_MS } = {}) {
  const rooms = new Map();

  const send = (socket, message) => {
    // Bots have no connection to send to
    if (socket?.readyState === 1) socket.send(JSON.stringify(message));
  };

  // The first person at the table runs the game, never a bot
  const hostOf = (room) => room.players.find((player) => !player.level);

  function broadcast(room, extra = {}) {
    for (const player of room.players) {
      send(player.socket, {
        type: 'state',
        code: room.code,
        phase: room.phase,
        you: player.seat,
        host: hostOf(room).seat,
        board: room.board.join(''),
        players: room.players.map(({ seat, name, animal, x, y, level = null }) => ({ seat, name, animal, x, y, level })),
        scores: scores(room.board, room.players),
        msLeft: Math.max(0, room.endsAt - Date.now()),
        replay: room.replay,
        ...extra,
      });
    }
  }

  const isRunning = (room) => room.phase === 'countdown' || room.phase === 'playing';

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
    if (isRunning(room)) {
      return send(socket, { type: 'error', message: 'A round is under way. Try again when it ends.' });
    }
    if (room.players.length >= MAX_PLAYERS) {
      const bot = room.players.findLast((player) => player.level);
      if (!bot) return send(socket, { type: 'error', message: 'That game is full.' });
      remove(room, bot);
    }

    const player = seatPlayer(room, { name: cleanName, socket });
    socket.turf = { room, player };
    broadcast(room);
  }

  /** Add a player in a random free seat. */
  function seatPlayer(room, details) {
    const player = { seat: pickSeat(new Set(room.players.map((each) => each.seat))), ...details };
    room.players.push(player);
    player.animal = pickAnimal(room, player);
    spawn(room.board, player);
    return player;
  }

  function addBot(room, level) {
    if (!LEVELS.includes(level) || room.players.length >= MAX_PLAYERS) return;
    const taken = new Set(room.players.map((player) => player.name));
    const name = BOT_NAMES.find((each) => !taken.has(each)) || 'Bot';
    seatPlayer(room, { name, level });
    broadcast(room);
  }

  /** Take a player out and hand their tiles back. */
  function remove(room, player) {
    room.players = room.players.filter((each) => each !== player);
    room.board = room.board.map((owner) => (owner === player.seat ? 0 : owner));
  }

  function start(room, player) {
    if (player !== hostOf(room) || isRunning(room)) return;
    room.board = createBoard();
    room.replay = null;
    // A rematch deals new looks. The first round keeps what everyone saw while waiting
    const rematch = room.phase === 'results';
    const taken = new Set();
    room.players.forEach((each) => {
      if (rematch) {
        each.seat = pickSeat(taken, each.seat);
        taken.add(each.seat);
        each.animal = pickAnimal(room, each);
      }
      spawn(room.board, each);
      // Bots forget what they were doing last round
      each.plan = [];
    });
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
      for (const bot of room.players.filter((player) => player.level)) {
        bot.direction = chooseDirection(room.board, bot);
      }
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
    // Wins only count between people, so bots are marked for the leaderboard to skip
    const bots = new Set(room.players.filter((player) => player.level).map((player) => player.seat));
    // The replay is a bonus: the game carries on if the Python service is down
    const replay = await saveRound({ frames, results: results.map((result) => ({ ...result, bot: bots.has(result.seat) })) }).catch(() => null);
    if (replay && room.phase === 'results') {
      room.replay = replay;
      broadcast(room);
    }
  }

  function leave(socket) {
    if (!socket.turf) return;
    const { room, player } = socket.turf;
    remove(room, player);
    // A game with only bots left has nobody watching, so it is closed
    if (!hostOf(room)) {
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
    if (player === hostOf(room) && !isRunning(room)) {
      if (message?.type === 'addBot') addBot(room, message.level);
      if (message?.type === 'removeBot') {
        const bot = room.players.find((each) => each.level && each.seat === message.seat);
        if (!bot) return;
        remove(room, bot);
        broadcast(room);
      }
    }
    if (message?.type === 'turn' && room.phase === 'playing' && Object.hasOwn(STEPS, message.direction)) {
      player.direction = message.direction;
    }
  }

  return { receive, leave };
}

module.exports = { createRooms };
