'use strict';

/** The rules of Turf, with no networking, so they are easy to test. */
const SIZE = 28;
const MAX_PLAYERS = 8;
const STEPS = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
// Starting spots spread around the board: corners first, then the middle of each side
const SPAWNS = [[3, 3], [24, 24], [24, 3], [3, 24], [14, 3], [14, 24], [3, 14], [24, 14]];

/** A board is one owner number per tile, where 0 means unclaimed. */
const createBoard = () => new Array(SIZE * SIZE).fill(0);
const indexOf = (x, y) => y * SIZE + x;

/** Give a player every tile that their own tiles have completely fenced in. */
function captureEnclosed(board, seat) {
  const reachable = new Set();
  const waiting = [];
  const visit = (x, y) => {
    if (x < 0 || y < 0 || x >= SIZE || y >= SIZE) return;
    const index = indexOf(x, y);
    if (board[index] === seat || reachable.has(index)) return;
    reachable.add(index);
    waiting.push([x, y]);
  };

  // Flood in from the edges: anything the flood cannot reach is inside a loop
  for (let i = 0; i < SIZE; i += 1) {
    visit(i, 0);
    visit(i, SIZE - 1);
    visit(0, i);
    visit(SIZE - 1, i);
  }
  while (waiting.length) {
    const [x, y] = waiting.pop();
    for (const [dx, dy] of Object.values(STEPS)) visit(x + dx, y + dy);
  }

  let captured = 0;
  for (let index = 0; index < board.length; index += 1) {
    if (board[index] !== seat && !reachable.has(index)) {
      board[index] = seat;
      captured += 1;
    }
  }
  return captured;
}

/** Put a player on their starting spot with a small patch of turf. */
function spawn(board, player) {
  [player.x, player.y] = SPAWNS[player.seat - 1];
  player.direction = null;
  for (let dy = -1; dy <= 1; dy += 1) {
    for (let dx = -1; dx <= 1; dx += 1) board[indexOf(player.x + dx, player.y + dy)] = player.seat;
  }
}

/** Move everyone one tile, painting as they go. Returns the seats that fenced in an area. */
function tick(board, players) {
  const captures = [];
  for (const player of players) {
    if (!player.direction) continue;
    const [dx, dy] = STEPS[player.direction];
    // Walking into the edge simply stops at the edge
    player.x = Math.min(SIZE - 1, Math.max(0, player.x + dx));
    player.y = Math.min(SIZE - 1, Math.max(0, player.y + dy));
    const index = indexOf(player.x, player.y);
    if (board[index] === player.seat) continue;
    board[index] = player.seat;
    if (captureEnclosed(board, player.seat) > 0) captures.push(player.seat);
  }
  return captures;
}

/** Tile counts for each player, biggest territory first. */
function scores(board, players) {
  return players
    .map(({ seat, name }) => ({ seat, name, tiles: board.filter((owner) => owner === seat).length }))
    .sort((a, b) => b.tiles - a.tiles);
}

module.exports = { SIZE, MAX_PLAYERS, STEPS, createBoard, indexOf, captureEnclosed, spawn, tick, scores };
