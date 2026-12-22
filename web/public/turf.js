'use strict';

const SIZE = 28;
const MAX_PLAYERS = 8;
// Matches the colours used by the replay. Seat 0 is unclaimed ground
const COLOURS = ['#2a1d44', '#ff6b6b', '#4dd4ac', '#ffd166', '#6ea8fe', '#f78fd2', '#ff9f45', '#b69cff', '#a8e05f'];
// Pixel critters: k is the outline, c the player's colour, w the muzzle
const CRITTERS = [
  ['k......k', 'kk....kk', 'kckkkkck', 'kcccccck', 'kckcckck', 'kccwwcck', '.kwwwwk.', '..kkkk..'], // cat
  ['.kk..kk.', 'kwkkkkwk', 'kkccccck', 'kcccccck', 'kcccccck', 'kwwwwwwk', '.kcccck.', '..kkkk..'], // frog
  ['.k....k.', 'kck..kck', 'kck..kck', 'kcckkcck', 'kckcckck', 'kccwwcck', '.kcccck.', '..kkkk..'], // bunny
  ['kk....kk', 'kckkkkck', 'kcccccck', 'kckcckck', 'kccwwcck', 'kcwkkwck', '.kwwwwk.', '..kkkk..'], // bear
];
const SWIPE_PIXELS = 18;
const KEYS = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', w: 'up', s: 'down', a: 'left', d: 'right' };

const $ = (selector) => document.querySelector(selector);
const board = $('#board');
const paint = board.getContext('2d');
const tile = board.width / SIZE;
const stillPreferred = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

let socket = null;
let state = null;
// Short-lived squares that burst out when someone captures an area or wins
let sparks = [];
let previousBoard = '';
let toastTimer;

function toast(message) {
  $('#toast').textContent = message;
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

/** A player's critter, with the shape chosen by their seat. */
function drawCritter(player) {
  const rows = CRITTERS[(player.seat - 1) % CRITTERS.length];
  const size = tile * 2.3;
  const pixel = size / 8;
  const left = (player.x + 0.5) * tile - size / 2;
  const top = (player.y + 0.5) * tile - size / 2;
  rows.forEach((row, y) => {
    [...row].forEach((letter, x) => {
      if (letter === '.') return;
      paint.fillStyle = letter === 'c' ? COLOURS[player.seat] : letter === 'w' ? '#fff6e9' : '#180f2b';
      paint.fillRect(left + x * pixel, top + y * pixel, pixel + 0.5, pixel + 0.5);
    });
  });
  if (player.seat === state.you) {
    paint.fillStyle = '#fff6e9';
    paint.font = `600 ${tile * 0.8}px 'Pixelify Sans', monospace`;
    paint.textAlign = 'center';
    paint.fillText('you', (player.x + 0.5) * tile, Math.max(tile, top - 2));
  }
}

function frame() {
  if (state) {
    for (let index = 0; index < SIZE * SIZE; index += 1) {
      const owner = Number(state.board[index]);
      paint.fillStyle = COLOURS[owner];
      paint.fillRect((index % SIZE) * tile, Math.floor(index / SIZE) * tile, tile, tile);
      // A thin gap between tiles keeps the grid readable
      paint.fillStyle = 'rgb(24 15 43 / 28%)';
      paint.fillRect((index % SIZE) * tile, Math.floor(index / SIZE) * tile, tile, 1);
      paint.fillRect((index % SIZE) * tile, Math.floor(index / SIZE) * tile, 1, tile);
    }
    state.players.forEach(drawCritter);
    sparks = sparks.filter((spark) => spark.life > 0);
    for (const spark of sparks) {
      paint.globalAlpha = spark.life;
      paint.fillStyle = spark.colour;
      paint.fillRect(spark.x, spark.y, 6, 6);
      spark.x += spark.dx;
      spark.y += spark.dy;
      spark.life -= 0.025;
    }
    paint.globalAlpha = 1;
  }
  requestAnimationFrame(frame);
}

function update(next) {
  const phaseChanged = state?.phase !== next.phase;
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
  $('#countdown').textContent = seconds || '';
  $('#start').hidden = !(phase === 'lobby' && isHost);
  $('#results').hidden = phase !== 'results';
  $('#again').hidden = !isHost;
  // Only the host manages bots, and only between rounds
  const canManage = isHost && (phase === 'lobby' || phase === 'results');
  $('#bots').hidden = !canManage || players.length >= MAX_PLAYERS;
  // The arrows are only useful while playing
  $('.pad').classList.toggle('idle', phase === 'lobby' || phase === 'results');
  $('#waiting').hidden = isHost;

  $('#scores').replaceChildren(
    ...scores.map((score) => {
      const share = Math.round((score.tiles / (SIZE * SIZE)) * 100);
      const row = element('li', `${score.name} ${share}%`, score.seat === you ? 'me' : '');
      row.style.setProperty('--seat', COLOURS[score.seat]);
      const level = players.find((player) => player.seat === score.seat)?.level;
      if (level) {
        row.append(element('small', ` ${level} bot`));
        if (canManage) {
          const removeButton = element('button', '×');
          removeButton.setAttribute('aria-label', `Remove ${score.name}`);
          removeButton.addEventListener('click', () => send({ type: 'removeBot', seat: score.seat }));
          row.append(removeButton);
        }
      }
      return row;
    }),
  );

  if (phase === 'results') {
    const best = scores[0];
    const tied = scores.filter((score) => score.tiles === best.tiles).length > 1;
    $('#winner').textContent = tied ? "It's a tie!" : `${best.name} takes it!`;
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
  button.addEventListener('pointerdown', () => turn(button.dataset.direction));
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

showLeaders();
requestAnimationFrame(frame);
