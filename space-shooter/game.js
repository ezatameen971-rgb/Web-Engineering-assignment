/*
  Beetle Belt - a small space shooter in plain JavaScript and <canvas>.

  How it works, in one paragraph:
  All game data lives in one object called `state`. About 60 times a second
  frame() calls update(dt), which moves things and checks collisions, and then
  draw(), which paints the current state. `dt` is the time in seconds since the
  last frame, so the game runs at the same speed on fast and slow screens.
*/

// ---------- 1. Settings ----------

const WIDTH = 480;   // the game world is always 480 x 720 units,
const HEIGHT = 720;  // however large the canvas is on screen
const MAX_LIVES = 5;
const BOSS_EVERY = 5;
const SCORES_KEY = 'beetle-belt-scores';
const SOUND_KEY = 'beetle-belt-sound';
const PICKS_KEY = 'beetle-belt-picks';

const BEETLES = {
  grub:    { hp: 1, radius: 17, points: 50,  shell: '#ff7a62', shade: '#c43d4b' },
  darter:  { hp: 1, radius: 14, points: 80,  shell: '#ffd66b', shade: '#d98a3d' },
  spitter: { hp: 3, radius: 19, points: 120, shell: '#f3a6c0', shade: '#b8527f' },
  splitter: { hp: 2, radius: 21, points: 100, shell: '#5fc4c9', shade: '#23788a' },  // breaks into two mites
  mite:    { hp: 1, radius: 11, points: 40,  shell: '#9be3dc', shade: '#3f9aa3' },
  boss:    { hp: 60, radius: 62, points: 2000, shell: '#e2504a', shade: '#8f2540', boss: true },
  moth:    { hp: 75, radius: 54, points: 3000, shell: '#ffe0b8', shade: '#c98a6b', boss: true },
};
const SHIPS = {
  comet: { lives: 3, speed: 330, fireDelay: 0.2,  damage: 1, radius: 11, fin: '#ff7a62', finShade: '#c43d4b', wide: 1,
           about: 'Balanced: good speed, three lives.' },
  swift: { lives: 2, speed: 440, fireDelay: 0.15, damage: 1, radius: 9,  fin: '#6fd3f2', finShade: '#2f8fb3', wide: 0.8,
           about: 'Very fast, quick shots, only two lives.' },
  tank:  { lives: 5, speed: 250, fireDelay: 0.3,  damage: 2, radius: 13, fin: '#ffd66b', finShade: '#d98a3d', wide: 1.25,
           about: 'Slow, double damage, five lives.' },
};
const LEVELS = {     // dives and reload: longer waits for higher numbers, bolts: bullet speed, points: score
  easy:   { dives: 1.8, reload: 1.8, bolts: 0.85, points: 0.5 },
  normal: { dives: 1,   reload: 1,   bolts: 1,    points: 1 },
  hard:   { dives: 0.6, reload: 0.7, bolts: 1.2,  points: 2 },
};
const isBoss = beetle => Boolean(BEETLES[beetle.type].boss);
const PODS = {
  spread: { color: '#ff7a62', letter: 'S' },
  rapid:  { color: '#ffd66b', letter: 'R' },
  shield: { color: '#6fd3f2', letter: 'O' },
  repair: { color: '#9ff0d0', letter: '+' },
  wing:   { color: '#f3a6c0', letter: 'W' },
};

const calm = matchMedia('(prefers-reduced-motion: reduce)');
const $ = id => document.getElementById(id);
const canvas = $('game');
const ctx = canvas.getContext('2d');

// ---------- 2. State ----------

const picks = { ship: 'comet', level: 'normal' };   // what the player chose in the menu
let state = newGame();
state.mode = 'menu';

function newGame() {
  return {
    mode: 'playing',            // menu, playing, paused or over
    shipType: picks.ship,
    level: picks.level,
    time: 0,
    score: 0,
    streak: 0,                  // kills since the last hit
    lives: SHIPS[picks.ship].lives,
    wave: 0,
    waveDelay: 0,               // countdown before the next wave appears
    waveReady: false,
    diveTimer: 3,
    shake: 0,
    nova: 0,                    // blast charge, 0 to 100
    novaRing: 0,                // size of the blast ring while it is spreading
    ship: { x: WIDTH / 2, y: HEIGHT - 90, radius: SHIPS[picks.ship].radius, cooldown: 0, safe: 0, spread: 1, rapid: 0, shield: false, wing: 0, wingCooldown: 0 },
    shots: [], bolts: [], beetles: [], pods: [], sparks: [],
  };
}

const multiplier = () => Math.min(5, 1 + Math.floor(state.streak / 8));
const random = (min, max) => min + Math.random() * (max - min);
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

// ---------- 3. Input ----------

const keys = new Set();
let drag = null;   // { x, y } of the finger or mouse while it is held down

const MOVE_KEYS = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'KeyA', 'KeyD', 'KeyW', 'KeyS', 'Space'];

addEventListener('keydown', event => {
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  if (state.mode === 'playing' && MOVE_KEYS.includes(event.code)) {
    keys.add(event.code);
    event.preventDefault();     // stop the page from scrolling
  } else if (event.repeat) {
    event.preventDefault();     // a held Space must not press the Play again button
  }
  if (event.repeat) return;
  if (event.code === 'KeyP' || event.code === 'Escape') togglePause();
  if (event.code === 'KeyM') toggleSound();
  if (event.code === 'KeyX') useNova();
});
addEventListener('keyup', event => keys.delete(event.code));

canvas.addEventListener('pointerdown', event => {
  if (state.mode !== 'playing') return;
  canvas.setPointerCapture(event.pointerId);
  drag = { x: event.clientX, y: event.clientY };
});
canvas.addEventListener('pointermove', event => {
  if (!drag || state.mode !== 'playing') return;
  // Move the ship by as much as the finger moved, so it is never hidden under it
  const unitsPerPixel = WIDTH / canvas.getBoundingClientRect().width;
  state.ship.x += (event.clientX - drag.x) * unitsPerPixel * 1.2;
  state.ship.y += (event.clientY - drag.y) * unitsPerPixel * 1.2;
  keepShipInside();
  drag = { x: event.clientX, y: event.clientY };
});
for (const name of ['pointerup', 'pointercancel']) canvas.addEventListener(name, () => { drag = null; });

addEventListener('blur', pause);
document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });

function keepShipInside() {
  state.ship.x = clamp(state.ship.x, 22, WIDTH - 22);
  state.ship.y = clamp(state.ship.y, HEIGHT * 0.4, HEIGHT - 32);
}

// ---------- 4. Sound (made in code, no audio files) ----------

let audio = null;
const SOUND_MODES = { all: 'All sound', effects: 'No music', off: 'Sound off' };
let sound = load(SOUND_KEY, load('beetle-belt-muted', false) === true ? 'off' : 'all');
if (!Object.hasOwn(SOUND_MODES, sound)) sound = 'all';

function beep(from, to, seconds, type = 'square', volume = 0.05) {
  if (sound === 'off' || !audio) return;
  playTone(from, to, audio.currentTime, seconds, type, volume);
}

function playTone(from, to, now, seconds, type, volume) {
  const tone = audio.createOscillator();
  const gain = audio.createGain();
  tone.type = type;
  tone.frequency.setValueAtTime(from, now);
  tone.frequency.exponentialRampToValueAtTime(to, now + seconds);
  gain.gain.setValueAtTime(volume, now);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + seconds);
  tone.connect(gain).connect(audio.destination);
  tone.start(now);
  tone.stop(now + seconds);
}

// Background music: four chords, played one note at a time. Each frame we plan the
// notes for the next moment, so the rhythm stays steady even if a frame is late.
const CHORDS = [[110, 131, 165], [87, 110, 131], [131, 165, 196], [98, 123, 147]];   // Am F C G, in Hz
const MELODY = [0, 2, 1, 2, 0, 2, 1, 2];
let nextNote = 0;
let noteCount = 0;

function playMusic() {
  if (sound !== 'all' || !audio || audio.state !== 'running') return;
  if (nextNote < audio.currentTime) nextNote = audio.currentTime + 0.03;
  while (nextNote < audio.currentTime + 0.15) {
    const chord = CHORDS[Math.floor(noteCount / 16) % CHORDS.length];
    const note = chord[MELODY[noteCount % 8]] * (noteCount % 16 < 8 ? 2 : 4);
    playTone(note, note, nextNote, 0.16, 'triangle', 0.035);
    if (noteCount % 4 === 0) playTone(chord[0], chord[0], nextNote, 0.3, 'sine', 0.09);
    if (noteCount % 8 === 4) playTone(160, 50, nextNote, 0.09, 'square', 0.02);
    noteCount += 1;
    nextNote += state.beetles.some(isBoss) ? 0.13 : 0.18;   // faster in a boss fight
  }
}

function unlockAudio() {        // browsers only allow sound after a click
  try {
    audio ??= new AudioContext();
    audio.resume().catch(() => {});
  } catch { audio = null; }
}

function toggleSound() {
  const modes = Object.keys(SOUND_MODES);
  sound = modes[(modes.indexOf(sound) + 1) % modes.length];
  save(SOUND_KEY, sound);
  showSound();
}
function showSound() { $('soundButton').textContent = SOUND_MODES[sound]; }

// ---------- 5. Saving (localStorage can be blocked, so always try/catch) ----------

function load(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}
function save(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* play on without saving */ }
}

let scores = load(SCORES_KEY, []);
if (!Array.isArray(scores)) scores = [];

function addScore(score, wave, level) {
  const isBest = score > 0 && score > (scores[0]?.score ?? 0);
  if (score > 0) scores.push({ score, wave, level });
  scores.sort((a, b) => b.score - a.score);
  scores = scores.slice(0, 5);
  save(SCORES_KEY, scores);
  showScores();
  return isBest;
}

function showScores() {
  $('scores').replaceChildren(...(scores.length ? scores : [null]).map(entry => {
    const item = document.createElement('li');
    if (!entry) { item.textContent = 'Play a round to set the first one.'; return item; }
    const points = document.createElement('b');
    points.textContent = Number(entry.score).toLocaleString();
    item.append(points, `Wave ${entry.wave}, ${entry.level ?? 'normal'}`);
    return item;
  }));
}

// ---------- 6. Waves ----------

function announceWave() {
  state.wave += 1;
  state.waveDelay = 1.8;
  state.waveReady = false;
}

function spawnWave() {
  state.waveReady = true;
  state.diveTimer = 2.5;
  if (state.wave % BOSS_EVERY === 0) {
    const number = state.wave / BOSS_EVERY;       // the two bosses take turns
    const type = number % 2 ? 'boss' : 'moth';
    addBeetle(type, WIDTH / 2, 150, 0, BEETLES[type].hp + (number - 1) * 25);
    return;
  }
  const rows = Math.min(5, 2 + Math.floor(state.wave / 2));
  const columns = Math.min(7, 5 + Math.floor(state.wave / 3));
  for (let row = 0; row < rows; row++) {
    let type = 'grub';
    if (row === 0 && state.wave >= 2) type = 'spitter';
    if (row === 1 && state.wave >= 3) type = 'darter';
    for (let column = 0; column < columns; column++) {
      if (row === 2) type = column % 2 ? 'splitter' : 'grub';
      const x = WIDTH / 2 + (column - (columns - 1) / 2) * 56;
      addBeetle(type, x, 90 + row * 48, row * 0.35 + column * 0.07);
    }
  }
}

function addBeetle(type, homeX, homeY, delay, hp = BEETLES[type].hp) {
  state.beetles.push({
    type, homeX, homeY, delay, hp, maxHp: hp,
    x: homeX, y: -80, vx: 0,
    mode: 'enter',              // enter, hold or dive
    fire: random(1.5, 4),
    pattern: 0,                 // which attack the boss uses next
    flash: 0,
  });
}

// ---------- 7. Update ----------

function update(dt) {
  state.time += dt;
  state.shake = Math.max(0, state.shake - dt * 30);
  if (state.novaRing > 0) state.novaRing += 1300 * dt;
  if (state.novaRing > 900) state.novaRing = 0;
  updateShip(dt);

  if (!state.waveReady) {
    state.waveDelay -= dt;
    if (state.waveDelay <= 0) spawnWave();
  } else if (state.beetles.length === 0) {
    announceWave();
  }

  updateDives(dt);
  for (const beetle of state.beetles) updateBeetle(beetle, dt);

  for (const item of [...state.shots, ...state.bolts]) {
    item.x += item.vx * dt;
    item.y += item.vy * dt;
  }
  for (const pod of state.pods) pod.y += 110 * dt;
  for (const spark of state.sparks) {
    spark.x += spark.vx * dt;
    spark.y += spark.vy * dt;
    spark.life -= dt;
  }

  checkCollisions();

  // Forget everything that is finished or has left the screen
  const onScreen = item => !item.gone && item.x > -30 && item.x < WIDTH + 30 && item.y > -30 && item.y < HEIGHT + 30;
  state.shots = state.shots.filter(onScreen);
  state.bolts = state.bolts.filter(onScreen);
  state.pods = state.pods.filter(onScreen);
  state.beetles = state.beetles.filter(beetle => beetle.hp > 0);
  state.sparks = state.sparks.filter(spark => spark.life > 0);
}

function updateShip(dt) {
  const ship = state.ship;
  const pressed = (...codes) => codes.some(code => keys.has(code)) ? 1 : 0;
  let dx = pressed('ArrowRight', 'KeyD') - pressed('ArrowLeft', 'KeyA');
  let dy = pressed('ArrowDown', 'KeyS') - pressed('ArrowUp', 'KeyW');
  if (dx && dy) { dx *= 0.707; dy *= 0.707; }   // same speed on diagonals
  const { speed, fireDelay, damage } = SHIPS[state.shipType];
  ship.x += dx * speed * dt;
  ship.y += dy * speed * dt;
  keepShipInside();

  ship.safe = Math.max(0, ship.safe - dt);
  ship.rapid = Math.max(0, ship.rapid - dt);
  ship.cooldown -= dt;
  if ((keys.has('Space') || drag) && ship.cooldown <= 0) {
    ship.cooldown = ship.rapid > 0 ? fireDelay / 2 : fireDelay;
    for (let i = 0; i < ship.spread; i++) {
      const side = i - (ship.spread - 1) / 2;   // -1, 0, 1 for three shots
      state.shots.push({ x: ship.x + side * 9, y: ship.y - 22, vx: side * 70, vy: -620, radius: 4, damage });
    }
    beep(720, 320, 0.08, 'square', 0.025);
  }

  // The wingman flies on the side with more room and fires by itself
  ship.wing = Math.max(0, ship.wing - dt);
  ship.wingCooldown -= dt;
  if (ship.wing > 0 && ship.wingCooldown <= 0) {
    ship.wingCooldown = 0.3;
    state.shots.push({ x: wingX(), y: ship.y - 4, vx: 0, vy: -620, radius: 4, damage: 1 });
  }
}

const wingX = () => state.ship.x + (state.ship.x > WIDTH / 2 ? -40 : 40);

// Every so often one beetle leaves the formation and dives at the player
function updateDives(dt) {
  state.diveTimer -= dt;
  if (state.diveTimer > 0) return;
  state.diveTimer = Math.max(0.6, 2.6 - state.wave * 0.14) * LEVELS[state.level].dives;
  const waiting = state.beetles.filter(beetle => beetle.mode === 'hold' && !isBoss(beetle));
  if (waiting.length === 0) return;
  const darters = waiting.filter(beetle => beetle.type === 'darter');
  const group = darters.length && Math.random() < 0.6 ? darters : waiting;
  group[Math.floor(Math.random() * group.length)].mode = 'dive';
}

function updateBeetle(beetle, dt) {
  beetle.flash = Math.max(0, beetle.flash - dt);
  if (beetle.delay > 0) { beetle.delay -= dt; return; }

  const boss = isBoss(beetle);
  const sway = Math.sin(state.time * (boss ? 0.8 : 1.2)) * (boss ? 140 : 34);

  if (beetle.mode === 'dive') {
    const speed = (beetle.type === 'darter' ? 330 : 220) + state.wave * 6;
    beetle.vx += clamp(state.ship.x - beetle.x, -90, 90) * 3 * dt;
    beetle.vx = clamp(beetle.vx, -150, 150);
    beetle.x = clamp(beetle.x + beetle.vx * dt, 16, WIDTH - 16);
    beetle.y += speed * dt;
    if (beetle.y > HEIGHT + 40) {       // missed: fly back in from the top
      beetle.y = -50;
      beetle.vx = 0;
      beetle.mode = 'enter';
    }
    return;
  }

  // enter and hold: glide towards the home position, which sways left and right
  const pull = 1 - Math.exp(-(boss ? 2 : 4) * dt);
  beetle.x += (beetle.homeX + sway - beetle.x) * pull;
  beetle.y += (beetle.homeY - beetle.y) * pull;
  if (Math.abs(beetle.y - beetle.homeY) < 4) beetle.mode = 'hold';
  if (beetle.mode !== 'hold') return;

  beetle.fire -= dt / LEVELS[state.level].reload;
  if (beetle.fire > 0) return;
  if (beetle.type === 'moth') {
    mothAttack(beetle);
  } else if (boss) {
    bossAttack(beetle);
  } else if (beetle.type === 'spitter') {
    beetle.fire = random(2.4, 5) * Math.max(0.5, 1 - state.wave * 0.03);
    shootAt(beetle, angleToShip(beetle), 210);
  }
}

const angleToShip = beetle => Math.atan2(state.ship.y - beetle.y, state.ship.x - beetle.x);

function shootAt(beetle, angle, speed) {
  speed *= LEVELS[state.level].bolts;
  state.bolts.push({
    x: beetle.x, y: beetle.y + BEETLES[beetle.type].radius * 0.6,
    vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, radius: 6,
  });
}

// The boss repeats three attacks, and speeds up at half health
function bossAttack(boss) {
  const angry = boss.hp < boss.maxHp / 2;
  const attack = boss.pattern % 3;
  if (attack === 0) {                     // a fan aimed at the player
    for (let i = -2; i <= 2; i++) shootAt(boss, angleToShip(boss) + i * 0.24, 220);
  } else if (attack === 1) {              // a full ring
    const count = angry ? 18 : 14;
    for (let i = 0; i < count; i++) shootAt(boss, boss.pattern * 0.2 + i / count * Math.PI * 2, 170);
  } else {                                // three fast shots in a line
    for (let i = 0; i < 3; i++) shootAt(boss, angleToShip(boss), 250 + i * 55);
  }
  boss.pattern += 1;
  boss.fire = angry ? 0.9 : 1.4;
  beep(180, 90, 0.18, 'sawtooth', 0.04);
}

// The moth: a turning spiral, then a curtain with a gap, then two small helpers
function mothAttack(moth) {
  const step = moth.pattern % 14;
  moth.pattern += 1;
  if (step < 11) {
    for (let arm = 0; arm < 3; arm++) shootAt(moth, moth.pattern * 0.3 + arm / 3 * Math.PI * 2, 165);
    moth.fire = step === 10 ? 1.3 : 0.2;
  } else if (step === 12) {
    for (const side of [-1, 1]) {
      addBeetle('mite', moth.x + side * 60, 110, 0);
      Object.assign(state.beetles.at(-1), { x: moth.x + side * 60, y: moth.y, mode: 'dive' });
    }
    moth.fire = 1.6;
  } else {
    const gap = Math.floor(random(1, 8));
    const speed = 170 * LEVELS[state.level].bolts;
    for (let i = 0; i < 10; i++) {
      if (i !== gap && i !== gap + 1) state.bolts.push({ x: 24 + i * 48, y: 70, vx: 0, vy: speed, radius: 6 });
    }
    moth.fire = 1.6;
  }
  beep(520, 260, 0.1, 'sine', 0.03);
}

// ---------- 8. Collisions ----------

// Two circles touch when their centres are closer than both radii together
function touching(a, b, radiusB = b.radius) {
  return Math.hypot(a.x - b.x, a.y - b.y) < a.radius + radiusB;
}

function checkCollisions() {
  const ship = state.ship;

  for (const beetle of state.beetles) {
    const radius = BEETLES[beetle.type].radius;
    for (const shot of state.shots) {
      if (shot.gone || beetle.hp <= 0 || !touching(shot, beetle, radius)) continue;
      shot.gone = true;
      beetle.hp -= shot.damage ?? 1;
      beetle.flash = 0.07;
      if (beetle.hp <= 0) killBeetle(beetle);
    }
    if (beetle.hp > 0 && ship.safe <= 0 && touching(ship, beetle, radius * 0.8)) {
      if (!isBoss(beetle)) { beetle.hp = 0; burst(beetle.x, beetle.y, BEETLES[beetle.type].shell, 14); }
      hitShip();
    }
  }

  for (const bolt of state.bolts) {
    if (ship.safe <= 0 && touching(ship, bolt)) { bolt.gone = true; hitShip(); }
  }

  for (const pod of state.pods) {
    if (touching(ship, pod, 22)) { pod.gone = true; collect(pod); }
  }
}

function killBeetle(beetle) {
  const info = BEETLES[beetle.type];
  state.score += Math.round(info.points * multiplier() * LEVELS[state.level].points);
  state.streak += 1;
  state.nova = Math.min(100, state.nova + (isBoss(beetle) ? 40 : 4));
  burst(beetle.x, beetle.y, info.shell, isBoss(beetle) ? 70 : 14);
  beep(260, 60, 0.2, 'triangle', 0.12);

  if (isBoss(beetle)) {
    state.bolts = [];
    state.shake = 14;
    dropPod(beetle.x - 40, beetle.y, 'repair');
    dropPod(beetle.x + 40, beetle.y, 'spread');
  } else if (beetle.type === 'splitter') {
    for (const side of [-1, 1]) {
      addBeetle('mite', beetle.homeX + side * 14, beetle.homeY, 0);
      const mite = state.beetles.at(-1);
      Object.assign(mite, { x: beetle.x + side * 14, y: beetle.y, vx: side * 140, mode: 'dive' });
    }
  } else if (Math.random() < 0.1) {
    const kinds = ['spread', 'spread', 'rapid', 'rapid', 'shield', 'shield', 'wing', 'wing', 'repair'];
    dropPod(beetle.x, beetle.y, kinds[Math.floor(Math.random() * kinds.length)]);
  }
}

// Nova blast: clears every bullet, destroys small beetles and hurts the boss
function useNova() {
  if (state.mode !== 'playing' || state.nova < 100) return;
  state.bolts = [];
  for (const beetle of [...state.beetles]) {   // a copy, because splitters add new beetles
    if (beetle.y < -20) continue;              // not on screen yet
    beetle.hp -= isBoss(beetle) ? 15 : 5;
    beetle.flash = 0.2;
    if (beetle.hp <= 0) killBeetle(beetle);
  }
  state.nova = 0;                              // last, so that these kills do not recharge it
  state.novaRing = 1;
  state.shake = 12;
  beep(90, 700, 0.5, 'sawtooth', 0.08);
}

const dropPod = (x, y, kind) => state.pods.push({ x: clamp(x, 24, WIDTH - 24), y, kind });

function collect(pod) {
  const ship = state.ship;
  if (pod.kind === 'spread') ship.spread = Math.min(4, ship.spread + 1);
  if (pod.kind === 'rapid') ship.rapid = 8;
  if (pod.kind === 'shield') ship.shield = true;
  if (pod.kind === 'wing') ship.wing = 12;
  if (pod.kind === 'repair') state.lives = Math.min(MAX_LIVES, state.lives + 1);
  state.score += 100;
  burst(pod.x, pod.y, PODS[pod.kind].color, 12);
  beep(440, 990, 0.2, 'sine', 0.1);
}

function hitShip() {
  const ship = state.ship;
  if (ship.safe > 0) return;            // already hit during this frame
  state.streak = 0;
  state.shake = 9;
  burst(ship.x, ship.y, '#fff1dc', 22);
  beep(200, 40, 0.4, 'sawtooth', 0.1);
  if (ship.shield) {
    ship.shield = false;
    ship.safe = 1;
    return;
  }
  state.lives -= 1;
  ship.spread = 1;
  ship.safe = 2.2;
  if (state.lives <= 0) gameOver();
}

function burst(x, y, color, count) {
  for (let i = 0; i < (calm.matches ? count / 3 : count); i++) {
    const angle = random(0, Math.PI * 2);
    const speed = random(40, 240);
    state.sparks.push({ x, y, color, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, life: random(0.25, 0.7), size: random(2, 5) });
  }
}

// ---------- 9. Drawing ----------

const stars = Array.from({ length: 70 }, () => ({ x: random(0, WIDTH), y: random(0, HEIGHT), depth: random(0.2, 1) }));
const backdrop = document.createElement('canvas');   // painted once, then copied every frame
let scale = 1;

function resize() {
  const pixels = Math.round(canvas.clientWidth * Math.min(devicePixelRatio || 1, 2));
  if (!pixels) return;
  scale = pixels / WIDTH;
  canvas.width = backdrop.width = pixels;
  canvas.height = backdrop.height = Math.round(HEIGHT * scale);
  paintBackdrop();
  draw();
}

function paintBackdrop() {
  const b = backdrop.getContext('2d');
  b.setTransform(scale, 0, 0, scale, 0, 0);
  const sky = b.createLinearGradient(0, 0, 0, HEIGHT);
  sky.addColorStop(0, '#06252d');
  sky.addColorStop(1, '#0f4d59');
  b.fillStyle = sky;
  b.fillRect(0, 0, WIDTH, HEIGHT);

  // Distant planet, kept dim so that bullets stay easy to see
  b.globalAlpha = 0.34;
  const planet = b.createLinearGradient(-60, 480, 240, 800);
  planet.addColorStop(0, '#ff9a7a');
  planet.addColorStop(1, '#8f2540');
  b.fillStyle = planet;
  b.beginPath(); b.arc(60, 700, 210, 0, Math.PI * 2); b.fill();
  b.strokeStyle = '#ffe9cf';
  b.lineWidth = 7;
  b.beginPath(); b.ellipse(60, 700, 330, 62, -0.35, 0, Math.PI * 2); b.stroke();
  b.fillStyle = '#2a7f8a';
  b.beginPath(); b.arc(400, 190, 38, 0, Math.PI * 2); b.fill();
  b.fillStyle = '#0b3a44';
  b.beginPath(); b.arc(414, 200, 33, 0, Math.PI * 2); b.fill();
}

function circle(x, y, radius, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fill();
}
function oval(x, y, rx, ry, color, angle = 0) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, angle, 0, Math.PI * 2);
  ctx.fill();
}
function shape(color, points) {
  ctx.fillStyle = color;
  ctx.beginPath();
  for (const [x, y] of points) ctx.lineTo(x, y);
  ctx.closePath();
  ctx.fill();
}

function draw() {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(backdrop, 0, 0);
  const shake = calm.matches ? 0 : state.shake;
  ctx.setTransform(scale, 0, 0, scale, random(-shake, shake) * scale, random(-shake, shake) * scale);

  const drift = calm.matches ? 0 : state.time * 60;
  for (const star of stars) {
    ctx.globalAlpha = 0.25 + star.depth * 0.5;
    circle(star.x, (star.y + drift * star.depth) % HEIGHT, star.depth * 1.6, '#fff1dc');
  }
  ctx.globalAlpha = 1;

  for (const pod of state.pods) drawPod(pod);
  for (const shot of state.shots) oval(shot.x, shot.y, 3, 10, '#9ff0d0');
  for (const beetle of state.beetles) drawBeetle(beetle);
  if (state.mode !== 'menu' && state.mode !== 'over') drawShip();
  for (const bolt of state.bolts) {
    circle(bolt.x, bolt.y, 7.5, '#ff4f6d');
    circle(bolt.x, bolt.y, 4, '#fff1dc');
  }
  for (const spark of state.sparks) {
    ctx.globalAlpha = Math.min(1, spark.life * 3);
    circle(spark.x, spark.y, spark.size, spark.color);
  }
  ctx.globalAlpha = 1;

  if (state.novaRing > 0) {
    ctx.strokeStyle = '#9ff0d0';
    ctx.lineWidth = 10;
    ctx.globalAlpha = 1 - state.novaRing / 900;
    ctx.beginPath(); ctx.arc(state.ship.x, state.ship.y, state.novaRing, 0, Math.PI * 2); ctx.stroke();
    ctx.globalAlpha = 1;
  }

  if (state.mode === 'playing' && !state.waveReady) drawBanner();
  drawBossBar();
}

function drawShip() {
  const ship = state.ship;
  if (ship.wing > 2 || Math.floor(ship.wing * 8) % 2) {          // blinks before it leaves
    const x = wingX();
    shape('#b8527f', [[x, ship.y - 8], [x + 14, ship.y + 14], [x - 14, ship.y + 14]]);
    oval(x, ship.y + 3, 6, 13, '#f3a6c0');
    circle(x, ship.y, 3, '#0b3a44');
  }
  if (ship.safe > 0 && Math.floor(ship.safe * 10) % 2) return;   // blink after a hit
  ctx.save();
  ctx.translate(ship.x, ship.y);
  const { fin, finShade, wide } = SHIPS[state.shipType];
  ctx.scale(wide, 1);
  const flame = 26 + (calm.matches ? 4 : Math.sin(state.time * 40) * 5);
  shape('#ffd66b', [[-6, 14], [0, flame + 6], [6, 14]]);
  shape(fin, [[-7, -2], [-21, 16], [-19, 20], [-6, 14]]);
  shape(finShade, [[7, -2], [21, 16], [19, 20], [6, 14]]);
  ctx.fillStyle = '#fff1dc';
  ctx.beginPath();
  ctx.moveTo(0, -25);
  ctx.bezierCurveTo(12, -12, 11, 8, 7, 17);
  ctx.lineTo(-7, 17);
  ctx.bezierCurveTo(-11, 8, -12, -12, 0, -25);
  ctx.fill();
  ctx.fillStyle = '#d9b9a0';                                     // shaded right side
  ctx.beginPath();
  ctx.moveTo(0, -25);
  ctx.bezierCurveTo(12, -12, 11, 8, 7, 17);
  ctx.lineTo(3, 17);
  ctx.bezierCurveTo(6, 4, 6, -12, 0, -25);
  ctx.fill();
  circle(0, -5, 5.5, '#0b3a44');
  circle(-1.5, -6.5, 2, '#6fd3f2');
  if (ship.shield) {
    ctx.strokeStyle = '#6fd3f2';
    ctx.lineWidth = 3;
    ctx.beginPath(); ctx.ellipse(0, 0, 32 / wide, 32, 0, 0, Math.PI * 2); ctx.stroke();
  }
  ctx.restore();
}

function drawBeetle(beetle) {
  const { radius, shell, shade } = BEETLES[beetle.type];
  const white = beetle.flash > 0;
  const step = calm.matches ? 0 : Math.sin(state.time * 12 + beetle.homeX) * 2;
  ctx.save();
  ctx.translate(beetle.x, beetle.y);
  if (beetle.mode === 'dive') ctx.rotate(-beetle.vx / 400);
  ctx.scale(radius / 18, radius / 18);     // every beetle is drawn at radius 18

  if (beetle.type === 'moth') {
    const flap = calm.matches ? 1 : 0.88 + Math.sin(state.time * 7) * 0.12;
    for (const side of [-1, 1]) {
      const tone = white ? '#fff' : side < 0 ? shell : '#f0bd97';      // lit and shaded wing
      oval(side * 17 * flap, 8, 12 * flap, 8, white ? '#fff' : shade, side * 0.6);
      oval(side * 20 * flap, -6, 19 * flap, 12, tone, side * -0.4);
      circle(side * 23 * flap, -7, 6, '#c43d4b');
      circle(side * 23 * flap, -7, 3, '#ffd66b');
    }
    oval(0, 0, 5.5, 17, white ? '#fff' : '#8a5a55');
    for (const y of [-9, -4, 1]) oval(0, y, 5, 1.2, shell);
    for (const side of [-1, 1]) {
      circle(side * 4, 14, 4, '#fff1dc');
      circle(side * 3.4, 15, 2, '#031a20');
    }
    ctx.restore();
    return;
  }

  ctx.strokeStyle = '#031a20';
  ctx.lineWidth = 2.5;
  ctx.lineCap = 'round';
  ctx.beginPath();
  for (const side of [-1, 1]) {
    for (const y of [-7, 0, 7]) {          // six legs
      ctx.moveTo(side * 12, y);
      ctx.lineTo(side * 19, y - 3 + step * side);
      ctx.lineTo(side * 22, y + 4 + step * side);
    }
    ctx.moveTo(side * 4, 16);              // antennae, or horns on the boss
    ctx.quadraticCurveTo(side * 6, 25, side * 11, 25);
  }
  ctx.stroke();
  if (beetle.type === 'boss') {
    for (const side of [-1, 1]) shape('#ffe9cf', [[side * 4, 14], [side * 15, 17], [side * 9, 31], [side * 9, 21]]);
  }

  oval(0, 12, 9, 7, '#031a20');                                   // head
  oval(0, -1, 15, 16, white ? '#fff' : shade);                    // shell in shade
  if (!white) {
    oval(-2.5, -2.5, 12, 13, shell);                              // lit side
    oval(-6, -8, 4, 2.5, 'rgba(255,255,255,.55)', -0.6);          // shine
    for (const [x, y] of [[-6, 3], [6, 3], [6, -6]]) circle(x, y, 2.4, shade);
  }
  ctx.strokeStyle = '#031a20';
  ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.moveTo(0, -16); ctx.lineTo(0, 9); ctx.stroke();
  for (const side of [-1, 1]) {
    circle(side * 5, 14, 3.6, '#fff1dc');
    circle(side * 4.4, 15, 1.7, '#031a20');
  }
  ctx.restore();
}

function drawPod(pod) {
  const { color, letter } = PODS[pod.kind];
  circle(pod.x, pod.y, 15, '#fff1dc');
  circle(pod.x, pod.y, 12, color);
  ctx.fillStyle = '#031a20';
  ctx.font = '700 15px Figtree, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(letter, pod.x, pod.y + 1);
}

function drawBanner() {
  const bossNumber = state.wave % BOSS_EVERY ? 0 : state.wave / BOSS_EVERY;
  const title = !bossNumber ? `Wave ${state.wave}` : bossNumber % 2 ? 'Big beetle!' : 'Giant moth!';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#fff1dc';
  ctx.font = '40px "Bowlby One", Impact, sans-serif';
  ctx.fillText(title, WIDTH / 2, HEIGHT * 0.4);
}

function drawBossBar() {
  const boss = state.beetles.find(isBoss);
  if (!boss) return;
  ctx.fillStyle = '#031a20';
  ctx.fillRect(60, 48, WIDTH - 120, 10);
  ctx.fillStyle = '#ff7a62';
  ctx.fillRect(62, 50, (WIDTH - 124) * Math.max(0, boss.hp / boss.maxHp), 6);
}

// ---------- 10. Screens and HUD ----------

const setText = (id, text) => { if ($(id).textContent !== text) $(id).textContent = text; };

function showHud() {
  setText('score', state.score.toLocaleString());
  setText('combo', `×${multiplier()}`);
  setText('wave', `Wave ${Math.max(1, state.wave)}`);
  const ready = state.nova >= 100;
  setText('novaText', ready ? 'Nova!' : `${state.nova}%`);
  $('novaButton').classList.toggle('ready', ready);
  $('novaButton').style.setProperty('--charge', `${state.nova}%`);
  const lives = $('lives');
  if (lives.childElementCount !== state.lives) {
    lives.replaceChildren(...Array.from({ length: state.lives }, () => document.createElement('i')));
    lives.setAttribute('aria-label', `${state.lives} lives`);
  }
}

function showOverlay(title, text, button) {
  $('overlayTitle').textContent = title;
  $('overlayText').textContent = text;
  $('startButton').textContent = button;
  showHelp(state.mode === 'paused');
  $('helpButton').hidden = state.mode === 'paused';
  $('overlay').hidden = false;
  $('pauseButton').disabled = state.mode !== 'paused';
  $('pauseButton').textContent = state.mode === 'paused' ? 'Resume' : 'Pause';
}

// The overlay shows either the ship and level choice or the help text
function showHelp(on) {
  $('help').hidden = !on;
  $('picks').hidden = on;
  $('helpButton').textContent = on ? 'Back' : 'How to play';
}

function showPicks() {
  for (const input of document.querySelectorAll('#picks input')) input.checked = picks[input.name] === input.value;
  setText('shipAbout', SHIPS[picks.ship].about);
}

function play() {                 // start a new game, or carry on after a pause
  unlockAudio();
  if (state.mode !== 'paused') {
    state = newGame();
    announceWave();
  }
  state.mode = 'playing';
  keys.clear();
  drag = null;
  $('overlay').hidden = true;
  $('pauseButton').disabled = false;
  $('pauseButton').textContent = 'Pause';
  canvas.focus({ preventScroll: true });
}

function pause() {
  if (state.mode !== 'playing') return;
  state.mode = 'paused';
  showOverlay('Paused', 'Take a breath. The beetles will wait.', 'Resume');
  $('startButton').focus({ preventScroll: true });
}
function togglePause() { state.mode === 'paused' ? play() : pause(); }

function gameOver() {
  state.mode = 'over';
  const isBest = addScore(state.score, state.wave, state.level);
  const result = `${state.score.toLocaleString()} points, wave ${state.wave}.`;
  const best = isBest ? 'That is your new best!' : `Your best is ${(scores[0]?.score ?? 0).toLocaleString()}.`;
  showOverlay(isBest ? 'New best score!' : 'Game over', `${result} ${best}`, 'Play again');
  // A short wait, so that a player still hitting Space sees the score first
  $('startButton').disabled = true;
  setTimeout(() => {
    $('startButton').disabled = false;
    $('startButton').focus({ preventScroll: true });
  }, 800);
}

$('startButton').addEventListener('click', play);
$('helpButton').addEventListener('click', () => showHelp($('help').hidden));
$('picks').addEventListener('change', event => {
  picks[event.target.name] = event.target.value;
  save(PICKS_KEY, picks);
  showPicks();
});
$('picks').addEventListener('keydown', event => {
  if (event.key === 'Enter' && !event.repeat && !$('startButton').disabled) play();
});
// pointerdown, because a second finger never causes a click while the first one flies
$('novaButton').addEventListener('pointerdown', useNova);
$('novaButton').addEventListener('click', useNova);
$('novaButton').addEventListener('mousedown', event => event.preventDefault());   // keep focus on the game
$('pauseButton').addEventListener('click', togglePause);
$('soundButton').addEventListener('click', () => {
  toggleSound();
  if (state.mode === 'playing') canvas.focus({ preventScroll: true });
});

// ---------- 11. Main loop ----------

let lastTime = 0;

function frame(now) {
  const dt = Math.min((now - lastTime) / 1000, 1 / 30);   // never jump after a slow frame
  lastTime = now;
  if (state.mode === 'playing') { update(dt); playMusic(); }
  draw();
  showHud();
  requestAnimationFrame(frame);
}

function boot(saved) {
  const old = load(PICKS_KEY, {});
  if (Object.hasOwn(SHIPS, old.ship)) picks.ship = old.ship;
  if (Object.hasOwn(LEVELS, old.level)) picks.level = old.level;
  showPicks();
  if (saved?.ship) {              // the hosted page was updated mid-game: carry on, paused
    const fresh = newGame();      // fills in anything an older version did not have
    state = { ...fresh, shipType: 'comet', level: 'normal', ...saved, ship: { ...fresh.ship, ...saved.ship } };
    if (state.mode === 'playing') pause();
    else if (state.mode === 'paused') showOverlay('Paused', 'Take a breath. The beetles will wait.', 'Resume');
    else state.mode = 'menu';
  }
  showSound();
  showScores();
  new ResizeObserver(resize).observe(canvas);
  requestAnimationFrame(now => { lastTime = now; frame(now); });
}

// claude.hot only exists when the game is hosted on claude.ai; elsewhere it just boots
const hot = window.claude?.hot;
hot?.snapshot?.(() => state);
if (hot?.ready) hot.ready(boot); else boot(hot?.data);
