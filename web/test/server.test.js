'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('../server');

/** Connect like a browser would and wait for a message that matches. */
async function connect(url) {
  const socket = new WebSocket(url);
  await new Promise((resolve) => socket.addEventListener('open', resolve));
  const say = (message) => socket.send(JSON.stringify(message));
  const until = (matches) =>
    new Promise((resolve) => {
      socket.addEventListener('message', function listen(event) {
        const message = JSON.parse(event.data);
        if (!matches(message)) return;
        socket.removeEventListener('message', listen);
        resolve(message);
      });
    });
  return { socket, say, until };
}

test('two players share a room and play a round to the end', async () => {
  const saved = [];
  const server = createServer({
    tickMs: 10,
    countdownMs: 20,
    roundMs: 150,
    saveRound: async (round) => (saved.push(round), 'abc.gif'),
  }).listen(0);
  const url = `ws://127.0.0.1:${server.address().port}/play`;

  const host = await connect(url);
  const lobby = host.until((message) => message.type === 'state');
  host.say({ type: 'join', name: 'Lachlan' });
  const { code } = await lobby;

  const guest = await connect(url);
  const joined = guest.until((message) => message.players?.length === 2);
  guest.say({ type: 'join', name: 'Tracey', code });
  const { you, host: hostSeat } = await joined;
  assert.notEqual(you, hostSeat);

  const looks = (message) => message.players.map(({ seat, animal }) => ({ seat, animal }));
  const before = looks(await joined);
  const started = host.until((message) => message.phase === 'countdown');
  const finished = host.until((message) => message.replay);
  host.say({ type: 'start' });
  // Pressing start must not swap anyone's critter or colour
  assert.deepEqual(looks(await started), before);
  assert.equal((await finished).phase, 'results');
  assert.equal(saved[0].results.length, 2);

  host.socket.close();
  guest.socket.close();
  server.close();
});

test('the host can add and remove bots, and they play the round', async () => {
  const saved = [];
  const server = createServer({
    tickMs: 5,
    countdownMs: 10,
    roundMs: 200,
    saveRound: async (round) => (saved.push(round), 'abc.gif'),
  }).listen(0);
  const host = await connect(`ws://127.0.0.1:${server.address().port}/play`);
  const lobby = host.until((message) => message.type === 'state');
  host.say({ type: 'join', name: 'Joseph' });
  await lobby;

  const filled = host.until((message) => message.players?.length === 3);
  host.say({ type: 'addBot', level: 'hard' });
  host.say({ type: 'addBot', level: 'easy' });
  const { players } = await filled;
  assert.deepEqual(players.map((player) => player.level), [null, 'hard', 'easy']);

  const trimmed = host.until((message) => message.players?.length === 2);
  host.say({ type: 'removeBot', seat: players[2].seat });
  await trimmed;

  const finished = host.until((message) => message.replay);
  host.say({ type: 'start' });
  const { scores } = await finished;
  assert.ok(scores.find((score) => score.name === 'Mochi').tiles > 9);
  assert.deepEqual(saved[0].results.map((result) => result.bot).sort(), [false, true]);

  host.socket.close();
  server.close();
});
