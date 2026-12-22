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
  assert.equal((await joined).you, 2);

  const finished = host.until((message) => message.replay);
  host.say({ type: 'start' });
  assert.equal((await finished).phase, 'results');
  assert.equal(saved[0].results.length, 2);

  host.socket.close();
  guest.socket.close();
  server.close();
});
