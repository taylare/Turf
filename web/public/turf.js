'use strict';

const SIZE = 28;
const MAX_PLAYERS = 8;
// Matches the colours used by the replay. Seat 0 is unclaimed ground
const COLOURS = ['#2a1d44', '#ff6b6b', '#4dd4ac', '#ffd166', '#6ea8fe', '#f78fd2', '#ff9f45', '#b69cff', '#a8e05f'];
const SWIPE_PIXELS = 18;
const KEYS = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', w: 'up', s: 'down', a: 'left', d: 'right' };

const $ = (selector) => document.querySelector(selector);
const board = $('#board');
const paint = board.getContext('2d');
const tile = board.width / SIZE;
// Matches the server clock, so critters glide from one tile to the next
const STEP_MS = 140;
const POP_MS = 220;
// When to warn that the round is nearly over
const WARNING_SECONDS = 15;
const stillPreferred = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

let socket = null;
let state = null;
// Short-lived squares that burst out when someone captures an area or wins
let sparks = [];
let previousBoard = '';
// Where each critter was drawn coming from, and when each tile last changed hands
let glides = new Map();
let paintedAt = new Array(SIZE * SIZE).fill(0);
let scoresShown = '';
// When the current countdown finishes, on this device's clock
let countdownEndsAt = 0;
let toastTimer;

function toast(message, style = '') {
  $('#toast').textContent = message;
  $('#toast').className = style;
  $('#toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($('#toast').hidden = true), 3500);
}

function element(tag, text, className) {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
}

const send = (message) => socket?.readyState === WebSocket.OPEN && socket.send(JSON.stringify(message));
const turn = (direction) => send({ type: 'turn', direction });

function burst(x, y, colour, count) {
  if (stillPreferred) return;
  for (let i = 0; i < count; i += 1) {
    const angle = Math.random() * Math.PI * 2;
    const speed = 1 + Math.random() * 5;
    sparks.push({ x, y, dx: Math.cos(angle) * speed, dy: Math.sin(angle) * speed, life: 1, colour });
  }
}

const ownerAt = (x, y) => (x < 0 || y < 0 || x >= SIZE || y >= SIZE ? 0 : Number(state.board[y * SIZE + x]));

/** Owned ground is drawn as raised slabs: a light top edge and a darker front face. */
function drawBoard(now) {
  for (let y = 0; y < SIZE; y += 1) {
    for (let x = 0; x < SIZE; x += 1) {
      const owner = ownerAt(x, y);
      // Unclaimed ground is a quiet checkerboard
      paint.fillStyle = (x + y) % 2 ? '#2a1d44' : '#2e2149';
      paint.fillRect(x * tile, y * tile, tile, tile);
      if (!owner) continue;

      // Newly painted tiles grow into place
      const age = stillPreferred ? 1 : Math.min(1, (now - paintedAt[y * SIZE + x]) / POP_MS);
      const inset = ((1 - age) * tile) / 2;
      const colour = COLOURS[owner];
      paint.fillStyle = colour;
      paint.fillRect(x * tile + inset, y * tile + inset, tile - inset * 2, tile - inset * 2);
      if (age < 1) continue;
      if (ownerAt(x, y - 1) !== owner) {
        paint.fillStyle = Critters.mix(colour, 0.4);
        paint.fillRect(x * tile, y * tile, tile, tile * 0.18);
      }
      if (ownerAt(x, y + 1) !== owner) {
        paint.fillStyle = Critters.mix(colour, -0.4);
        paint.fillRect(x * tile, (y + 0.72) * tile, tile, tile * 0.28);
      }
    }
  }
}

/** The position to draw a critter at, part of the way between two tiles. */
function glide(player, now) {
  const move = glides.get(player.seat);
  if (!move) return player;
  const share = stillPreferred ? 1 : Math.min(1, (now - move.at) / STEP_MS);
  return { x: move.fromX + (player.x - move.fromX) * share, y: move.fromY + (player.y - move.fromY) * share };
}

function drawCrown(centreX, top) {
  const unit = tile * 0.16;
  paint.fillStyle = '#ffd166';
  // Three points on a band
  for (const [x, y, w, h] of [[-4, 0, 2, 4], [-1, -1, 2, 5], [2, 0, 2, 4], [-4, 3, 8, 2]]) {
    paint.fillRect(centreX + x * unit, top + y * unit, w * unit, h * unit);
  }
}

function drawCritter(player, now, leader) {
  const spot = glide(player, now);
  const size = tile * 3.3;
  const centreX = (spot.x + 0.5) * tile;
  const floor = (spot.y + 1.35) * tile;
  const moving = now - (glides.get(player.seat)?.at || 0) < STEP_MS * 1.5;
  const hop = stillPreferred || !moving ? 0 : Math.abs(Math.sin(now / 90 + player.seat)) * tile * 0.3;
  // Everyone blinks now and then, each at their own moment
  const blinking = (now + player.seat * 730) % 3200 < 130;

  paint.fillStyle = 'rgb(10 5 25 / 35%)';
  paint.beginPath();
  paint.ellipse(centreX, floor - tile * 0.1, size * 0.3, size * 0.09, 0, 0, Math.PI * 2);
  paint.fill();
  paint.imageSmoothingEnabled = false;
  const top = floor - size - hop;
  paint.drawImage(Critters.sprite(player.animal, COLOURS[player.seat], blinking), centreX - size / 2, top, size, size);

  // Names keep their place on screen even beside the top edge
  const label = player.seat === state.you ? 'you' : player.name;
  paint.font = `600 ${tile * 0.85}px 'Pixelify Sans', monospace`;
  paint.textAlign = 'center';
  paint.lineWidth = 3;
  paint.strokeStyle = '#1b1030';
  const labelY = Math.max(tile, top - 1);
  paint.strokeText(label, centreX, labelY);
  paint.fillStyle = '#fff6e9';
  paint.fillText(label, centreX, labelY);
  if (leader) drawCrown(centreX, Math.max(0, labelY - tile * 1.8));
}

/** The server only sends the countdown once, so the numbers are counted here. */
function showCountdown(now) {
  const seconds = String(Math.max(1, Math.ceil((countdownEndsAt - now) / 1000)));
  if ($('#countdown').textContent !== seconds) $('#countdown').textContent = seconds;
}

function frame(now) {
  if (state) {
    if (state.phase === 'countdown') showCountdown(now);
    drawBoard(now);
    const [first, second] = state.scores;
    const leader = state.phase === 'playing' && second && first.tiles > second.tiles ? first.seat : null;
    // Critters lower on the board are drawn last so they overlap the ones behind
    [...state.players].sort((a, b) => a.y - b.y).forEach((player) => drawCritter(player, now, player.seat === leader));
    sparks = sparks.filter((spark) => spark.life > 0);
    for (const spark of sparks) {
      paint.globalAlpha = spark.life;
      paint.fillStyle = spark.colour;
      paint.fillRect(spark.x, spark.y, 7, 7);
      spark.x += spark.dx;
      spark.y += spark.dy;
      // A little gravity makes the burst fall like confetti
      spark.dy += 0.12;
      spark.life -= 0.022;
    }
    paint.globalAlpha = 1;
  }
  requestAnimationFrame(frame);
}

/** A critter as an ordinary picture, for use outside the board. */
function portrait(seat, animal, className) {
  const image = element('img', '', className);
  image.src = Critters.sprite(animal, COLOURS[seat]).toDataURL();
  image.alt = '';
  return image;
}

function update(next) {
  const phaseChanged = state?.phase !== next.phase;
  const warningMs = WARNING_SECONDS * 1000;
  const nearlyOver = state?.phase === 'playing' && next.phase === 'playing' && state.msLeft > warningMs && next.msLeft <= warningMs;
  if (nearlyOver) toast(`${WARNING_SECONDS} seconds left!`, 'flash');
  const now = performance.now();
  // Remember where everyone was, so their next step can be animated
  for (const player of next.players) {
    const before = state?.players.find((each) => each.seat === player.seat);
    if (before && (before.x !== player.x || before.y !== player.y)) {
      // A jump of more than one tile is a new round starting, not a step
      const stepped = Math.abs(before.x - player.x) + Math.abs(before.y - player.y) === 1;
      glides.set(player.seat, { fromX: stepped ? before.x : player.x, fromY: stepped ? before.y : player.y, at: now });
    }
  }
  for (let index = 0; index < SIZE * SIZE; index += 1) {
    if (state && state.board[index] !== next.board[index]) paintedAt[index] = now;
  }
  state = next;
  const { phase, scores, players, you, host, msLeft } = state;
  const isHost = you === host;
  const seconds = Math.ceil(msLeft / 1000);

  // Celebrate a capture around the player who made it
  for (const seat of state.captures || []) {
    const player = players.find((each) => each.seat === seat);
    if (player && previousBoard) burst((player.x + 0.5) * tile, (player.y + 0.5) * tile, COLOURS[seat], 40);
  }
  previousBoard = state.board;

  $('#home').hidden = true;
  $('#game').hidden = false;
  $('#invite').hidden = false;
  $('#status').textContent = { lobby: `Game ${state.code}`, countdown: 'Get ready', playing: 'Grab it!', results: 'Time' }[phase];
  $('#timer').textContent = phase === 'playing' ? `${seconds}s` : '';
  $('#countdown').hidden = phase !== 'countdown';
  if (phase === 'countdown') {
    countdownEndsAt = now + msLeft;
    showCountdown(now);
  }
  $('#start').hidden = !(phase === 'lobby' && isHost);
  $('#results').hidden = phase !== 'results';
  $('#again').hidden = !isHost;
  // Only the host manages bots, and only between rounds
  const canManage = isHost && (phase === 'lobby' || phase === 'results');
  $('#bots').hidden = !canManage || players.length >= MAX_PLAYERS;
  // Phones switch to a one-screen layout while a round is on, starting from the top
  if (phaseChanged) window.scrollTo(0, 0);
  document.body.classList.toggle('in-round', phase === 'countdown' || phase === 'playing');
  // The arrows are only useful while playing
  $('.pad').classList.toggle('idle', phase === 'lobby' || phase === 'results');
  $('#waiting').hidden = isHost;

  // The score cards are only rebuilt when something on them changes
  const signature = JSON.stringify([scores, players.map((player) => [player.level, player.animal]), canManage, you]);
  if (signature !== scoresShown) {
    scoresShown = signature;
    $('#scores').replaceChildren(
      ...scores.map((score) => {
        const share = Math.round((score.tiles / (SIZE * SIZE)) * 100);
        const row = element('li', '', score.seat === you ? 'me' : '');
        row.style.setProperty('--seat', COLOURS[score.seat]);
        row.style.setProperty('--share', `${share}%`);
        const { level, animal } = players.find((player) => player.seat === score.seat);
        const who = element('span', score.name, 'who');
        if (level) who.append(element('small', ` ${level} bot`));
        row.append(portrait(score.seat, animal), who, element('strong', `${share}%`));
        if (level && canManage) {
          const removeButton = element('button', '×');
          removeButton.setAttribute('aria-label', `Remove ${score.name}`);
          removeButton.addEventListener('click', () => send({ type: 'removeBot', seat: score.seat }));
          row.append(removeButton);
        }
        return row;
      }),
    );
  }

  if (phase === 'results') {
    const best = scores[0];
    const tied = scores.filter((score) => score.tiles === best.tiles).length > 1;
    $('#winner').textContent = tied ? "It's a tie!" : `${best.name} takes it!`;
    $('#champions').replaceChildren(
      ...scores.filter((score) => score.tiles === best.tiles).map((score) => portrait(score.seat, players.find((player) => player.seat === score.seat).animal)),
    );
    if (phaseChanged && !tied) {
      for (let i = 0; i < 5; i += 1) burst(Math.random() * board.width, Math.random() * board.height, COLOURS[best.seat], 30);
    }
  }
  $('#replay').hidden = !state.replay || phase !== 'results';
  if (state.replay && $('#replay').getAttribute('src') !== `/replays/${state.replay}`) {
    $('#replay').src = `/replays/${state.replay}`;
  }
}

function connect(name, code) {
  socket = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/play`);
  socket.addEventListener('open', () => send({ type: 'join', name, code }));
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(event.data);
    if (message.type === 'error') {
      toast(message.message);
      socket.close();
      socket = null;
    } else {
      update(message);
    }
  });
  socket.addEventListener('close', () => {
    if (state) toast('Connection lost. Refresh the page to join again.');
  });
}

async function showLeaders() {
  const response = await fetch('/leaderboard').catch(() => null);
  if (!response?.ok) return;
  const rows = await response.json();
  $('#leaders').replaceChildren(
    ...rows.map((row) => {
      const item = element('li', '');
      item.append(element('span', row.name), element('span', `${row.wins} ${row.wins === 1 ? 'win' : 'wins'}`));
      return item;
    }),
  );
}

$('#code').value = new URLSearchParams(location.search).get('game') || '';
$('#join').addEventListener('submit', (event) => {
  event.preventDefault();
  if (!socket || socket.readyState === WebSocket.CLOSED) connect($('#name').value, $('#code').value.trim());
});
$('#start').addEventListener('click', () => send({ type: 'start' }));
for (const button of document.querySelectorAll('[data-level]')) {
  button.addEventListener('click', () => send({ type: 'addBot', level: button.dataset.level }));
}
$('#again').addEventListener('click', () => send({ type: 'start' }));
$('#invite').addEventListener('click', () => {
  const link = `${location.origin}/?game=${state.code}`;
  navigator.clipboard.writeText(link).then(
    () => toast('Invite link copied.'),
    () => toast(`Tell your friends the code ${state.code}.`),
  );
});

document.addEventListener('keydown', (event) => {
  const direction = KEYS[event.key];
  if (!direction || $('#game').hidden) return;
  event.preventDefault();
  turn(direction);
});
for (const button of document.querySelectorAll('[data-direction]')) {
  button.addEventListener('pointerdown', () => {
    turn(button.dataset.direction);
    button.classList.add('pressed');
  });
  for (const type of ['pointerup', 'pointercancel', 'pointerleave']) {
    button.addEventListener(type, () => button.classList.remove('pressed'));
  }
}

// The iPhone magnifier appears when a finger rests on the screen. Cancelling the touch stops it,
// and steering still works because it listens for pointer events
$('#game').addEventListener(
  'touchstart',
  (event) => {
    if (document.body.classList.contains('in-round')) event.preventDefault();
  },
  { passive: false },
);

// A long press on the game must not start selecting or open a menu
for (const type of ['contextmenu', 'selectstart', 'dblclick']) {
  $('#game').addEventListener(type, (event) => event.preventDefault());
}

// Swiping on the board steers too, and one long swipe can turn several times
let swipeFrom = null;
board.addEventListener('pointerdown', (event) => (swipeFrom = [event.clientX, event.clientY]));
board.addEventListener('pointermove', (event) => {
  if (!swipeFrom) return;
  const dx = event.clientX - swipeFrom[0];
  const dy = event.clientY - swipeFrom[1];
  if (Math.max(Math.abs(dx), Math.abs(dy)) < SWIPE_PIXELS) return;
  turn(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : dy > 0 ? 'down' : 'up');
  swipeFrom = [event.clientX, event.clientY];
});
window.addEventListener('pointerup', () => (swipeFrom = null));

// The whole cast bobs along on the start screen
$('#parade').replaceChildren(...Critters.ANIMALS.map((_, index) => portrait(index + 1, index)));
showLeaders();
requestAnimationFrame(frame);
