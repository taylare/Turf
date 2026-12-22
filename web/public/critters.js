'use strict';

/**
 * Pixel critters, built from simple shapes and then outlined and shaded.
 * The server picks each player's animal, which wears their seat colour.
 */
const Critters = (() => {
  const GRID = 24;
  const INK = '#1b1030';
  const CREAM = '#fff6e9';
  const PINK = '#ff8fab';
  const AMBER = '#ff9f1c';
  const ANIMALS = ['cat', 'frog', 'bunny', 'bear', 'fox', 'panda', 'chick', 'koala'];

  /** Mix a #rrggbb colour towards black (negative amount) or white (positive). */
  function mix(hex, amount) {
    const target = amount < 0 ? 0 : 255;
    const share = Math.abs(amount);
    const channels = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
    return `#${channels.map((c) => Math.round(c + (target - c) * share).toString(16).padStart(2, '0')).join('')}`;
  }

  // Shape tests: is the middle of this pixel inside the shape?
  const oval = (cx, cy, rx, ry) => (x, y) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1;
  const triangle = (a, b, c) => (x, y) => {
    const side = (p, q) => (x - q[0]) * (p[1] - q[1]) - (p[0] - q[0]) * (y - q[1]);
    const signs = [side(a, b), side(b, c), side(c, a)];
    return !(signs.some((v) => v < 0) && signs.some((v) => v > 0));
  };
  /** Both the shape and its mirror image, for ears, eyes and feet. */
  const pair = (shape) => (x, y) => shape(x, y) || shape(GRID - x, y);

  /** The parts of each animal, listed from back to front. */
  function partsFor(animal, colour) {
    const light = mix(colour, 0.55);
    const dark = mix(colour, -0.45);
    const ears = {
      cat: [[pair(triangle([3.5, 12], [4.5, 2], [11, 7])), colour], [pair(triangle([5.5, 9], [6, 4.5], [9, 7])), PINK]],
      frog: [[pair(oval(7, 6.5, 3.8, 3.8)), colour]],
      bunny: [[pair(oval(8, 5, 2.4, 5.6)), colour], [pair(oval(8, 5, 1, 4)), PINK]],
      bear: [[pair(oval(5.5, 6.5, 3.4, 3.4)), colour], [pair(oval(5.5, 6.5, 1.6, 1.6)), light]],
      fox: [[pair(triangle([2.5, 13], [3, 1], [11.5, 7])), colour], [pair(triangle([3, 4], [3, 1], [6, 3.5])), INK]],
      panda: [[pair(oval(5.5, 6.5, 3.5, 3.5)), '#33284d']],
      chick: [[triangle([9, 7], [11, 1.5], [13, 7]), colour], [triangle([12, 7], [15.5, 3], [15, 8]), colour]],
      koala: [[pair(oval(4, 9, 4.2, 4.2)), colour], [pair(oval(4, 9, 2.4, 2.4)), light]],
    };
    const face = {
      cat: [[oval(12, 16.5, 4, 2.6), CREAM], [triangle([11, 15], [13, 15], [12, 16.5]), PINK]],
      frog: [[oval(12, 18, 6, 2.6), light], [(x, y) => y > 17 && y < 18 && x > 9 && x < 15, INK]],
      bunny: [[oval(12, 16.8, 3.6, 2.4), CREAM], [oval(12, 15.6, 1.2, 0.9), PINK], [(x, y) => x > 11 && x < 13 && y > 17.5 && y < 19, '#ffffff']],
      bear: [[oval(12, 16.6, 4, 3), light], [oval(12, 15.4, 1.6, 1.1), INK]],
      fox: [[pair(triangle([4, 13], [11, 17], [6, 19])), CREAM], [oval(12, 17, 3.6, 2.6), CREAM], [oval(12, 15.6, 1.4, 1), INK]],
      panda: [[pair(oval(8, 13.4, 2.8, 3.2)), '#33284d'], [oval(12, 17, 3.6, 2.4), CREAM], [oval(12, 16, 1.3, 0.9), INK]],
      chick: [[oval(12, 18, 5, 2.6), light], [triangle([9.5, 15], [14.5, 15], [12, 18.5]), AMBER]],
      koala: [[oval(12, 15.6, 2.2, 3), '#3d2f5c'], [(x, y) => x > 10 && x < 12 && y > 13.5 && y < 14.5, '#8d7fb0']],
    };
    return {
      behind: [[pair(oval(8, 22, 2.6, 1.6)), dark], ...ears[animal]],
      head: [[oval(12, 14.5, 9, 7.8), colour]],
      front: face[animal],
    };
  }

  /** Draw one critter on its own small canvas. */
  function build(animal, colour, blinking) {
    const cells = new Array(GRID * GRID).fill(null);
    const fill = (shape, paint) => {
      for (let y = 0; y < GRID; y += 1) {
        for (let x = 0; x < GRID; x += 1) {
          if (shape(x + 0.5, y + 0.5)) cells[y * GRID + x] = typeof paint === 'function' ? paint(x, y) : paint;
        }
      }
    };
    const parts = partsFor(animal, colour);
    parts.behind.forEach(([shape, paint]) => fill(shape, paint));
    // Light comes from the top left, so the head is brighter there and darker underneath
    parts.head.forEach(([shape, paint]) =>
      fill(shape, (x, y) => {
        if (!shape(x + 2, y + 3)) return mix(paint, -0.22);
        if (!shape(x - 1.5, y - 1.5)) return mix(paint, 0.28);
        return paint;
      }),
    );
    parts.front.forEach(([shape, paint]) => fill(shape, paint));

    // Eyes and rosy cheeks are placed pixel by pixel so they stay crisp
    const eyeTop = animal === 'frog' ? 5 : 12;
    for (const left of animal === 'frog' ? [6, 16] : [7, 15]) {
      if (blinking) {
        fill((x, y) => x > left && x < left + 2 && y > eyeTop + 2 && y < eyeTop + 3, INK);
      } else {
        fill((x, y) => x > left && x < left + 2 && y > eyeTop && y < eyeTop + 3, INK);
        fill((x, y) => x > left && x < left + 1 && y > eyeTop && y < eyeTop + 1, '#ffffff');
      }
    }
    fill(pair((x, y) => x > 4 && x < 6 && y > 16 && y < 17), PINK);

    const canvas = document.createElement('canvas');
    canvas.width = GRID + 2;
    canvas.height = GRID + 2;
    const paint = canvas.getContext('2d');
    const at = (x, y) => (x >= 0 && y >= 0 && x < GRID && y < GRID ? cells[y * GRID + x] : null);
    // A one pixel outline around the whole shape makes it stand out from any ground
    for (let y = -1; y <= GRID; y += 1) {
      for (let x = -1; x <= GRID; x += 1) {
        const own = at(x, y);
        const beside = at(x - 1, y) || at(x + 1, y) || at(x, y - 1) || at(x, y + 1);
        if (!own && !beside) continue;
        paint.fillStyle = own || INK;
        paint.fillRect(x + 1, y + 1, 1, 1);
      }
    }
    return canvas;
  }

  const cache = new Map();

  /** The picture of an animal (by its place in the list) in a colour, built once and reused. */
  function sprite(animal, colour, blinking = false) {
    const key = `${animal}:${colour}:${blinking}`;
    if (!cache.has(key)) cache.set(key, build(ANIMALS[animal % ANIMALS.length], colour, blinking));
    return cache.get(key);
  }

  return { sprite, mix, ANIMALS };
})();
