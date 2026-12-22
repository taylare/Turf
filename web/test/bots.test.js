'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createBoard, spawn, tick, scores } = require('../game');
const { LEVELS, chooseDirection } = require('../bots');

/** A repeatable stand-in for Math.random. */
function seeded(seed) {
  return () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
}

/** Let one bot play alone for a round and count its tiles, averaged over several games. */
function averageTiles(level) {
  let total = 0;
  for (let game = 1; game <= 10; game += 1) {
    const random = seeded(game * 977);
    const board = createBoard();
    const bot = { seat: 1, name: level, level };
    spawn(board, bot);
    for (let step = 0; step < 300; step += 1) {
      bot.direction = chooseDirection(board, bot, random);
      tick(board, [bot]);
    }
    total += scores(board, [bot])[0].tiles;
  }
  return total / 10;
}

test('each level claims more ground than the one below', () => {
  const [easy, medium, hard] = LEVELS.map(averageTiles);
  console.log({ easy, medium, hard });
  assert.ok(medium > easy);
  assert.ok(hard > medium * 1.2);
});
