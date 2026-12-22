'use strict';

/** Computer players. Each turn a bot only chooses a direction, so it moves by the same rules as people. */
const { SIZE, STEPS, indexOf } = require('./game');

const LEVELS = ['easy', 'medium', 'hard'];
const BOT_NAMES = ['Mochi', 'Bean', 'Pickle', 'Waffle', 'Nacho', 'Pudding', 'Sprout'];
const DIRECTIONS = Object.keys(STEPS);
// How often each level stands still, which makes the easier bots slower
const HESITATION = { easy: 0.55, medium: 0.1, hard: 0 };

const inside = (x, y) => x >= 0 && y >= 0 && x < SIZE && y < SIZE;
const pick = (list, random) => list[Math.floor(random() * list.length)];

/** Every rectangular lap that starts where the bot stands and stays on the board. */
function laps(bot, sizes) {
  const found = [];
  for (const width of sizes) {
    for (const height of sizes) {
      for (const stepX of [1, -1]) {
        for (const stepY of [1, -1]) {
          const farX = bot.x + width * stepX;
          const farY = bot.y + height * stepY;
          if (!inside(farX, farY)) continue;
          const sideways = stepX > 0 ? ['right', 'left'] : ['left', 'right'];
          const upright = stepY > 0 ? ['down', 'up'] : ['up', 'down'];
          found.push({
            left: Math.min(bot.x, farX),
            top: Math.min(bot.y, farY),
            width,
            height,
            moves: [
              ...Array(width).fill(sideways[0]),
              ...Array(height).fill(upright[0]),
              ...Array(width).fill(sideways[1]),
              ...Array(height).fill(upright[1]),
            ],
          });
        }
      }
    }
  }
  return found;
}

/** Tiles gained for each step walked. Ground taken from a rival counts for more. */
function value(board, seat, lap) {
  let gain = 0;
  for (let y = lap.top; y <= lap.top + lap.height; y += 1) {
    for (let x = lap.left; x <= lap.left + lap.width; x += 1) {
      const owner = board[indexOf(x, y)];
      if (owner !== seat) gain += owner === 0 ? 1 : 1.6;
    }
  }
  return gain / lap.moves.length;
}

/** The way to the closest tile the bot does not own yet. */
function towardsOpenGround(board, bot, random) {
  let best = null;
  for (let y = 0; y < SIZE; y += 1) {
    for (let x = 0; x < SIZE; x += 1) {
      if (board[indexOf(x, y)] === bot.seat) continue;
      const distance = Math.abs(x - bot.x) + Math.abs(y - bot.y);
      if (!best || distance < best.distance) best = { x, y, distance };
    }
  }
  if (!best) return pick(DIRECTIONS, random);
  if (best.x !== bot.x) return best.x > bot.x ? 'right' : 'left';
  return best.y > bot.y ? 'down' : 'up';
}

function chooseDirection(board, bot, random = Math.random) {
  if (random() < HESITATION[bot.level]) return null;

  // Easy bots just wander, turning now and then
  if (bot.level === 'easy') {
    if (!bot.heading || random() < 0.2) bot.heading = pick(DIRECTIONS, random);
    return bot.heading;
  }

  if (!bot.plan?.length) {
    if (bot.level === 'medium') {
      // Medium bots pick any small lap that gains something, without looking for the best one
      const useful = laps(bot, [3, 4, 5]).filter((lap) => value(board, bot.seat, lap) > 0.2);
      bot.plan = useful.length ? [...pick(useful, random).moves] : [towardsOpenGround(board, bot, random)];
    } else {
      // Hard bots weigh up every lap and take the most rewarding one
      let best = null;
      for (const lap of laps(bot, [2, 3, 4, 5, 6, 7])) {
        const worth = value(board, bot.seat, lap);
        if (!best || worth > best.worth) best = { worth, moves: lap.moves };
      }
      // Too little to gain nearby, so head somewhere fresh before looping again
      bot.plan = best.worth > 0.5 ? [...best.moves] : [towardsOpenGround(board, bot, random)];
    }
  }
  return bot.plan.shift();
}

module.exports = { LEVELS, BOT_NAMES, chooseDirection };
