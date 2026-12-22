'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { SIZE, createBoard, indexOf, spawn, tick, scores } = require('../game');

test('closing a loop captures everything inside it, rivals included', () => {
  const board = createBoard();
  const player = { seat: 1, name: 'Jye', x: 10, y: 10, direction: null };
  board[indexOf(10, 10)] = 1;
  board[indexOf(12, 12)] = 2;

  // Walk the outline of a 5 by 5 square
  for (const direction of ['right', 'down', 'left', 'up']) {
    player.direction = direction;
    for (let step = 0; step < 4; step += 1) tick(board, [player]);
  }

  assert.equal(scores(board, [player])[0].tiles, 25);
  assert.equal(board[indexOf(12, 12)], 1);
});

test('the edge of the board stops a player', () => {
  const board = createBoard();
  const player = { seat: 2, name: 'Demi' };
  spawn(board, player);
  player.direction = 'right';
  for (let step = 0; step < SIZE * 2; step += 1) tick(board, [player]);

  assert.equal(player.x, SIZE - 1);
});
