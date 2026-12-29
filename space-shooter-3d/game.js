/*
  Beetle Belt 3D - the rules of the game: input, beetles, shots, waves and screens.
  physics.js moves the rover and graphics.js draws everything.
*/

// ---------- 1. Settings ----------

const BEETLES = {
  grub:    { size: 1,    radius: 1.2, hp: 2,  speed: 13,  points: 50,   damage: 12 },
  spitter: { size: 1.15, radius: 1.4, hp: 3,  speed: 10,  points: 100,  damage: 10 },
  boss:    { size: 4.2,  radius: 5,   hp: 70, speed: 9,   points: 2000, damage: 25 },
};
const PODS = { repair: { color: 0x9ff0d0 }, rapid: { color: 0xffd66b } };
const STEP = 1 / 120;            // the suspension is calculated 120 times a second
const RAM_SPEED = 14;            // faster than this, the rover runs small beetles over
const BEST_KEY = 'beetle-belt-3d-best';
const OPTIONS_KEY = 'beetle-belt-3d-options';

// Random numbers from a fixed start, so the landscape is the same in every game
let seed = 7;
function seeded() { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }
const BOULDERS = Array.from({ length: 34 }, () => {
  const angle = seeded() * Math.PI * 2, distance = 40 + seeded() * 105;
  return { x: Math.cos(angle) * distance, z: Math.sin(angle) * distance, radius: 1.6 + seeded() * 2.8, turn: seeded() * 6 };
}).filter(rock => Math.abs(rock.x) > 9 || rock.z < 0);     // keep the way ahead of the start free

const $ = id => document.getElementById(id);
const canvas = $('game');
const random = (min, max) => min + Math.random() * (max - min);
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

function load(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}
function save(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* play on without saving */ }
}

const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const options = { shadows: true, springs: true, blur: !calm, sound: true, ...load(OPTIONS_KEY, {}) };

// ---------- 2. State ----------

function newGame() {
  return {
    mode: 'playing', time: 0, score: 0, health: 100, wave: 0, waveDelay: 2, waveReady: false,
    nova: 0, ring: 0, rapid: 0, cooldown: 0, safe: 0, hurt: 0, shake: 0, turret: 0, leftover: 0,
    rover: newRover(),
    beetles: [], shots: [], orbs: [], sparks: [], pods: [],
  };
}
let state = newGame();
state.mode = 'menu';

// ---------- 3. Input ----------

const keys = new Set();
const stick = { id: null, startX: 0, startY: 0, x: 0, y: 0 };
const held = { boost: false };
const GAME_KEYS = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'ShiftLeft', 'ShiftRight'];

addEventListener('keydown', event => {
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  if (state.mode === 'playing' && GAME_KEYS.includes(event.code)) {
    keys.add(event.code);
    event.preventDefault();
  } else if (event.repeat) event.preventDefault();
  if (event.repeat) return;
  if (event.code === 'KeyP' || event.code === 'Escape') state.mode === 'paused' ? play() : pause();
  if (event.code === 'KeyX') useNova();
  if (event.code === 'KeyM') setOption('sound', !options.sound);
});
addEventListener('keyup', event => keys.delete(event.code));
addEventListener('blur', pause);
document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });

// Touch or mouse: drag anywhere like a joystick. The gun then fires by itself.
canvas.addEventListener('pointerdown', event => {
  if (state.mode !== 'playing' || stick.id !== null) return;
  canvas.setPointerCapture(event.pointerId);
  Object.assign(stick, { id: event.pointerId, startX: event.clientX, startY: event.clientY, x: 0, y: 0 });
});
canvas.addEventListener('pointermove', event => {
  if (event.pointerId !== stick.id) return;
  stick.x = clamp((event.clientX - stick.startX) / 60, -1, 1);
  stick.y = clamp((event.clientY - stick.startY) / 60, -1, 1);
});
function dropStick(event) { if (!event || event.pointerId === stick.id) Object.assign(stick, { id: null, x: 0, y: 0 }); }
for (const name of ['pointerup', 'pointercancel']) canvas.addEventListener(name, dropStick);

function readInput() {
  const on = (...codes) => codes.some(code => keys.has(code)) ? 1 : 0;
  let drive = on('ArrowUp', 'KeyW') - on('ArrowDown', 'KeyS');
  let steer = on('ArrowLeft', 'KeyA') - on('ArrowRight', 'KeyD');
  if (stick.id !== null) {
    drive = Math.abs(stick.y) > 0.15 ? -stick.y : 0;
    steer = -stick.x;
  }
  return { drive, steer, boost: Boolean(on('ShiftLeft', 'ShiftRight') || held.boost), fire: Boolean(on('Space') || stick.id !== null) };
}

// ---------- 4. Sound ----------

let audio = null, engine = null;

function unlockAudio() {
  try {
    if (!audio) {
      audio = new AudioContext();
      const tone = audio.createOscillator(), volume = audio.createGain();
      tone.type = 'triangle';
      volume.gain.value = 0;
      tone.connect(volume).connect(audio.destination);
      tone.start();
      engine = { tone, volume };
    }
    audio.resume().catch(() => {});
  } catch { audio = null; }
}
function beep(from, to, seconds, type = 'square', volume = 0.05) {
  if (!options.sound || !audio) return;
  const tone = audio.createOscillator(), gain = audio.createGain(), now = audio.currentTime;
  tone.type = type;
  tone.frequency.setValueAtTime(from, now);
  tone.frequency.exponentialRampToValueAtTime(to, now + seconds);
  gain.gain.setValueAtTime(volume, now);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + seconds);
  tone.connect(gain).connect(audio.destination);
  tone.start(now);
  tone.stop(now + seconds);
}
function engineSound() {
  if (!engine) return;
  const running = state.mode === 'playing' && options.sound;
  engine.tone.frequency.setTargetAtTime(48 + Math.abs(state.rover.speed) * 4, audio.currentTime, 0.08);
  engine.volume.gain.setTargetAtTime(running ? 0.05 : 0, audio.currentTime, 0.08);
}

// ---------- 5. Update ----------

function update(dt) {
  const input = readInput();
  state.time += dt;
  for (const name of ['rapid', 'cooldown', 'safe']) state[name] = Math.max(0, state[name] - dt);
  state.hurt = Math.max(0, state.hurt - dt * 2);
  state.shake = Math.max(0, state.shake - dt * 2);
  if (state.ring > 0) state.ring = state.ring > 75 ? 0 : state.ring + 110 * dt;

  // Small equal steps keep the springs stable on slow and fast computers
  state.leftover += dt;
  while (state.leftover >= STEP) {
    stepRover(state.rover, input, STEP, options.springs ? SPRINGS.soft : SPRINGS.stiff);
    hitBoulders();
    state.leftover -= STEP;
  }
  wheelDust(input);
  updateWave(dt);
  aimAndFire(input, dt);
  for (const beetle of state.beetles) updateBeetle(beetle, dt);
  moveThings(dt);
  collide();

  state.beetles = state.beetles.filter(b => b.hp > 0);
  state.shots = state.shots.filter(s => s.life > 0);
  state.orbs = state.orbs.filter(o => o.life > 0);
  state.sparks = state.sparks.filter(s => s.life > 0).slice(-420);
  state.pods = state.pods.filter(p => p.life > 0);
}

function hitBoulders() {
  const { position, velocity } = state.rover;
  const outside = Math.hypot(position.x, position.z) - ARENA - 8;
  if (outside > 0) {                    // the rim gets too loose to climb
    const push = Math.min(30, outside * 3) * STEP / (outside + ARENA + 8);
    velocity.x -= position.x * push;
    velocity.z -= position.z * push;
  }
  for (const rock of BOULDERS) {
    const dx = position.x - rock.x, dz = position.z - rock.z, gap = Math.hypot(dx, dz), reach = rock.radius + 1.3;
    if (gap >= reach || position.y > groundHeight(rock.x, rock.z) + rock.radius * 1.4 + 0.6) continue;
    const nx = dx / (gap || 1), nz = dz / (gap || 1), into = velocity.x * nx + velocity.z * nz;
    position.x += nx * (reach - gap);
    position.z += nz * (reach - gap);
    if (into < 0) {
      velocity.x -= nx * into * 1.4;
      velocity.z -= nz * into * 1.4;
      if (into < -6) { state.shake = 0.6; beep(90, 40, 0.2, 'square', 0.06); }
    }
  }
}

function wheelDust(input) {
  const { rover } = state;
  if (!rover.grounded || Math.abs(rover.speed) < 6 || Math.random() > (input.boost ? 0.9 : 0.4)) return;
  const wheel = rover.wheels[2 + Math.floor(Math.random() * 2)];
  const at = wheel.mount.clone().applyQuaternion(rover.rotation).add(rover.position);
  state.sparks.push({
    x: at.x, y: groundHeight(at.x, at.z) + 0.1, z: at.z, size: random(0.25, 0.7), color: COLORS.sand, life: random(0.3, 0.7),
    vx: random(-1, 1), vy: random(1, 3.5), vz: random(-1, 1),
  });
}

function updateWave(dt) {
  if (state.waveReady && state.beetles.length === 0) {
    state.waveReady = false;
    state.waveDelay = 3;
    state.health = Math.min(100, state.health + 8);
  }
  if (state.waveReady) return;
  state.waveDelay -= dt;
  if (state.waveDelay > 0) return;
  state.wave += 1;
  state.waveReady = true;
  const isBoss = state.wave % 5 === 0;
  if (isBoss) addBeetle('boss', BEETLES.boss.hp + state.wave * 6);
  const count = isBoss ? 4 : Math.min(40, 4 + state.wave * 2);
  for (let i = 0; i < count; i++) addBeetle(state.wave > 1 && i % 4 === 0 ? 'spitter' : 'grub');
  say(isBoss ? 'Big beetle!' : `Wave ${state.wave}`);
  beep(220, 440, 0.3, 'triangle', 0.1);
}

function addBeetle(type, hp = BEETLES[type].hp) {
  const { position } = state.rover;
  let x, z, tries = 0;
  do {                                  // somewhere around the rover, inside the arena
    const angle = random(0, Math.PI * 2), distance = random(38, 70);
    x = position.x + Math.cos(angle) * distance;
    z = position.z + Math.sin(angle) * distance;
  } while (Math.hypot(x, z) > ARENA && ++tries < 50);
  state.beetles.push({ type, hp, maxHp: hp, x, z, heading: 0, vx: 0, vz: 0, fire: random(1, 3.5), phase: random(0, 6), age: random(-1, 0), flash: 0 });
}

function updateBeetle(beetle, dt) {
  const kind = BEETLES[beetle.type], { position } = state.rover;
  beetle.age += dt;
  beetle.flash = Math.max(0, beetle.flash - dt);
  if (beetle.age < 0) return;
  const dx = position.x - beetle.x, dz = position.z - beetle.z, distance = Math.hypot(dx, dz) || 1;

  // Chase the rover. Spitters keep away and circle around it.
  let wayX = dx / distance, wayZ = dz / distance;
  if (beetle.type === 'spitter' && distance < 24) {
    const away = distance < 17 ? -1 : 0;
    [wayX, wayZ] = [wayX * away - wayZ, wayZ * away + wayX];
  }
  for (const other of state.beetles) {          // do not all stand in one place
    if (other === beetle) continue;
    const ox = beetle.x - other.x, oz = beetle.z - other.z, gap = Math.hypot(ox, oz), room = (kind.radius + BEETLES[other.type].radius) * 1.3;
    if (gap < room && gap > 0.01) { wayX += ox / gap * 0.9; wayZ += oz / gap * 0.9; }
  }
  for (const rock of BOULDERS) {
    const ox = beetle.x - rock.x, oz = beetle.z - rock.z, gap = Math.hypot(ox, oz) || 1;
    if (gap < rock.radius + kind.radius + 1) { wayX += ox / gap * 1.6; wayZ += oz / gap * 1.6; }
  }
  const length = Math.hypot(wayX, wayZ) || 1, speed = kind.speed + Math.min(9, state.wave * 0.6), turn = Math.min(1, dt * 3);
  beetle.vx += (wayX / length * speed - beetle.vx) * turn;
  beetle.vz += (wayZ / length * speed - beetle.vz) * turn;
  beetle.x += beetle.vx * dt;
  beetle.z += beetle.vz * dt;
  beetle.heading = beetle.type === 'grub' ? Math.atan2(beetle.vx, beetle.vz) : Math.atan2(dx, dz);

  beetle.fire -= dt;
  if (beetle.fire > 0 || distance > 60) return;
  if (beetle.type === 'spitter') { beetle.fire = random(1.8, 3.4) * Math.max(0.5, 1 - state.wave * 0.03); spit(beetle, 0, 26); }
  if (beetle.type === 'boss') {
    beetle.fire = beetle.hp < beetle.maxHp / 2 ? 1.1 : 1.7;
    for (let i = -3; i <= 3; i++) spit(beetle, i * 0.2, 24);
  }
}

function spit(beetle, turn, speed) {
  const { position, velocity } = state.rover, size = BEETLES[beetle.type].size;
  const y = groundHeight(beetle.x, beetle.z) + size, flat = Math.hypot(position.x - beetle.x, position.z - beetle.z) || 1;
  const lead = flat / speed * 0.6;      // aims partly ahead of a moving rover, so steering still helps
  const angle = Math.atan2(position.x + velocity.x * lead - beetle.x, position.z + velocity.z * lead - beetle.z) + turn;
  state.orbs.push({ x: beetle.x, y, z: beetle.z, vx: Math.sin(angle) * speed, vy: (position.y - y) / flat * speed, vz: Math.cos(angle) * speed, life: 4 });
  beep(320, 160, 0.15, 'sine', 0.03);
}

// The gun finds the best beetle: near, and roughly in front of the rover
function aimAndFire(input, dt) {
  const { position, rotation } = state.rover;
  const forward = new Vector3(0, 0, 1).applyQuaternion(rotation);
  let best = null, bestCost = Infinity;
  for (const beetle of state.beetles) {
    if (beetle.age < 0) continue;
    const dx = beetle.x - position.x, dz = beetle.z - position.z, distance = Math.hypot(dx, dz) || 1;
    if (distance > 65) continue;
    const cost = distance * (1.7 - (dx * forward.x + dz * forward.z) / distance);
    if (cost < bestCost) { bestCost = cost; best = beetle; }
  }
  const muzzle = new Vector3(0, 0.85, -0.45).applyQuaternion(rotation).add(position);
  const way = forward.clone();
  if (best) {                           // aim at where it will be when the shot arrives
    const time = Math.hypot(best.x - muzzle.x, best.z - muzzle.z) / 75;
    const x = best.x + best.vx * time, z = best.z + best.vz * time;
    way.set(x, groundHeight(x, z) + BEETLES[best.type].size * 0.8, z).sub(muzzle).normalize();
  }
  const local = way.clone().applyQuaternion(rotation.clone().invert());
  const difference = Math.atan2(local.x, local.z) - state.turret;
  state.turret += Math.atan2(Math.sin(difference), Math.cos(difference)) * Math.min(1, dt * 16);

  if (!input.fire || state.cooldown > 0) return;
  state.cooldown = state.rapid > 0 ? 0.07 : 0.14;
  muzzle.addScaledVector(way, 1.6);
  state.shots.push({ x: muzzle.x, y: muzzle.y, z: muzzle.z, vx: way.x * 75, vy: way.y * 75, vz: way.z * 75, life: 1 });
  beep(620, 260, 0.07, 'square', 0.02);
}

function moveThings(dt) {
  for (const thing of [...state.shots, ...state.orbs, ...state.sparks]) {
    thing.x += thing.vx * dt;
    thing.y += thing.vy * dt;
    thing.z += thing.vz * dt;
    thing.life -= dt;
  }
  for (const spark of state.sparks) spark.vy -= 14 * dt;
  for (const thing of [...state.shots, ...state.orbs]) if (thing.y < groundHeight(thing.x, thing.z)) thing.life = 0;
  for (const pod of state.pods) pod.life -= dt;
}

function collide() {
  const { position, velocity } = state.rover;
  for (const beetle of state.beetles) {
    const kind = BEETLES[beetle.type], y = groundHeight(beetle.x, beetle.z) + kind.size * 0.8;
    if (beetle.age < 0) continue;
    for (const shot of state.shots) {
      if (shot.life <= 0 || beetle.hp <= 0 || Math.hypot(shot.x - beetle.x, shot.y - y, shot.z - beetle.z) > kind.radius + 0.7) continue;
      shot.life = 0;
      beetle.hp -= 1;
      beetle.flash = 0.06;
      if (beetle.hp <= 0) kill(beetle);
    }
    const dx = position.x - beetle.x, dz = position.z - beetle.z, gap = Math.hypot(dx, dz);
    if (beetle.hp <= 0 || gap > kind.radius + 1.5 || position.y - y > kind.size + 1.6) continue;
    if (beetle.type !== 'boss' && Math.hypot(velocity.x, velocity.z) > RAM_SPEED) {
      velocity.multiplyScalar(0.93);
      kill(beetle);
      state.shake = Math.max(state.shake, 0.4);
    } else {
      hurt(kind.damage);
      velocity.x += dx / (gap || 1) * 5;
      velocity.z += dz / (gap || 1) * 5;
      if (beetle.type !== 'boss') { beetle.hp = 0; burst(beetle.x, y, beetle.z, COLORS[beetle.type], 16); }
    }
  }
  for (const orb of state.orbs) {
    if (orb.life > 0 && Math.hypot(orb.x - position.x, orb.y - position.y, orb.z - position.z) < 1.7) { orb.life = 0; hurt(8); }
  }
  for (const pod of state.pods) {
    if (Math.hypot(pod.x - position.x, pod.z - position.z) > 2.8) continue;
    pod.life = 0;
    if (pod.kind === 'repair') state.health = Math.min(100, state.health + 25); else state.rapid = 8;
    say(pod.kind === 'repair' ? 'Repaired' : 'Rapid fire');
    beep(440, 990, 0.2, 'sine', 0.1);
  }
}

function kill(beetle, charge = true) {
  const y = groundHeight(beetle.x, beetle.z) + 1;
  beetle.hp = 0;
  state.score += BEETLES[beetle.type].points;
  if (charge) state.nova = Math.min(100, state.nova + (beetle.type === 'boss' ? 40 : 5));
  burst(beetle.x, y, beetle.z, COLORS[beetle.type], beetle.type === 'boss' ? 120 : 20);
  if (beetle.type === 'boss' || Math.random() < 0.12) {
    state.pods.push({ x: beetle.x, z: beetle.z, kind: beetle.type === 'boss' || Math.random() < 0.5 ? 'repair' : 'rapid', life: 25 });
    state.pods = state.pods.slice(-12);
  }
  beep(240, 50, 0.2, 'triangle', 0.12);
}

function hurt(amount) {
  if (state.safe > 0 || state.mode !== 'playing') return;
  state.health = Math.max(0, state.health - amount);
  state.safe = 0.5;
  state.hurt = 1;
  state.shake = 0.8;
  beep(180, 40, 0.3, 'sawtooth', 0.09);
  if (state.health <= 0) gameOver();
}

function useNova() {
  if (state.mode !== 'playing' || state.nova < 100) return;
  state.nova = 0;
  state.ring = 1;
  state.shake = 1;
  state.orbs = [];
  const { position } = state.rover;
  for (const beetle of state.beetles) {
    if (Math.hypot(beetle.x - position.x, beetle.z - position.z) > 55) continue;
    beetle.hp -= 20;
    beetle.flash = 0.2;
    if (beetle.hp <= 0) kill(beetle, false);
  }
  beep(80, 700, 0.6, 'sawtooth', 0.08);
}

function burst(x, y, z, color, count) {
  for (let i = 0; i < count; i++) {
    const angle = random(0, Math.PI * 2), speed = random(2, 13);
    state.sparks.push({ x, y, z, color, bright: i % 3 === 0, size: random(0.7, 2.2), life: random(0.4, 1), vx: Math.cos(angle) * speed, vy: random(3, 13), vz: Math.sin(angle) * speed });
  }
}

// ---------- 6. Screens ----------

let best = Number(load(BEST_KEY, 0)) || 0;
const setText = (id, text) => { if ($(id).textContent !== String(text)) $(id).textContent = text; };

let sayTimer = 0;
function say(text) {
  setText('message', text);
  $('message').classList.add('on');
  clearTimeout(sayTimer);
  sayTimer = setTimeout(() => $('message').classList.remove('on'), 1800);
}

function showScreen(title, text, button) {
  setText('title', title);
  setText('text', text);
  setText('startButton', button);
  $('screen').hidden = false;
  $('hud').hidden = state.mode !== 'paused';
}

function play() {
  if ($('startButton').disabled) return;
  unlockAudio();
  if (state.mode !== 'paused') { state = newGame(); graphics?.restart(); }
  state.mode = 'playing';
  keys.clear();
  held.boost = false;
  dropStick();
  $('screen').hidden = true;
  $('hud').hidden = false;
  canvas.focus({ preventScroll: true });
}
function pause() {
  if (state.mode !== 'playing') return;
  state.mode = 'paused';
  showScreen('Paused', 'Switch an effect off and resume to see what it does.', 'Resume');
  $('startButton').focus({ preventScroll: true });
}
function gameOver() {
  state.mode = 'over';
  const isBest = state.score > best;
  if (isBest) { best = state.score; save(BEST_KEY, best); }
  burst(state.rover.position.x, state.rover.position.y, state.rover.position.z, COLORS.coral, 60);
  showScreen(isBest ? 'New best score!' : 'Rover down', `${state.score.toLocaleString()} points, wave ${state.wave}. Your best is ${best.toLocaleString()}.`, 'Play again');
  $('startButton').disabled = true;     // so that a held Space key does not restart at once
  setTimeout(() => { $('startButton').disabled = false; $('startButton').focus({ preventScroll: true }); }, 800);
}

function setOption(name, value) {
  options[name] = value;
  save(OPTIONS_KEY, options);
  $(`option-${name}`).checked = value;
  if (name === 'shadows') graphics?.setShadows(value);
}

function showHud() {
  setText('score', state.score.toLocaleString());
  setText('wave', `Wave ${Math.max(1, state.wave)}`);
  setText('speed', `${Math.round(Math.abs(state.rover.speed) * 3.6)} km/h`);
  $('health').style.width = `${state.health}%`;
  $('healthBar').setAttribute('aria-valuenow', state.health);
  setText('novaText', state.nova >= 100 ? 'Nova!' : `${state.nova}%`);
  $('novaButton').classList.toggle('ready', state.nova >= 100);
  $('novaButton').style.setProperty('--charge', `${state.nova}%`);
  const boss = state.beetles.find(b => b.type === 'boss');
  $('bossBar').hidden = !boss;
  if (boss) $('bossHealth').style.width = `${Math.max(0, boss.hp / boss.maxHp * 100)}%`;
  drawRadar();
}

const radar = $('radar').getContext('2d');
function drawRadar() {                  // up on the radar is the way the camera looks
  const forward = new Vector3(0, 0, 1).applyQuaternion(state.rover.rotation), turn = Math.atan2(forward.x, forward.z);
  radar.clearRect(0, 0, 120, 120);
  const dot = (x, z, size, color) => {
    let dx = x - state.rover.position.x, dz = z - state.rover.position.z;
    const far = Math.hypot(dx, dz), shrink = Math.min(1, 75 / (far || 1)) * 0.72;
    dx *= shrink; dz *= shrink;
    radar.fillStyle = color;
    radar.beginPath();
    radar.arc(60 - (dx * Math.cos(turn) - dz * Math.sin(turn)), 60 - (dx * Math.sin(turn) + dz * Math.cos(turn)), size, 0, 7);
    radar.fill();
  };
  for (const pod of state.pods) dot(pod.x, pod.z, 3.5, '#9ff0d0');
  for (const beetle of state.beetles) dot(beetle.x, beetle.z, beetle.type === 'boss' ? 7 : 3, beetle.type === 'spitter' ? '#ffd66b' : '#ff7a62');
  radar.fillStyle = '#fff1dc';
  radar.beginPath(); radar.moveTo(60, 53); radar.lineTo(65, 66); radar.lineTo(55, 66); radar.fill();
}

// ---------- 7. Main loop ----------

let graphics = null, lastTime = 0, slow = 0, fast = 0;

// If the computer cannot keep up, draw fewer pixels
function adaptQuality(seconds) {
  slow = seconds > 1 / 40 ? slow + 1 : Math.max(0, slow - 2);
  if (slow > 45 && graphics.getQuality() > 0.45) { graphics.setQuality(graphics.getQuality() * 0.8); slow = 0; }
}

function frame(now) {
  requestAnimationFrame(frame);
  const seconds = (now - lastTime) / 1000, dt = clamp(seconds, 0.001, 1 / 20);
  lastTime = now;
  if (state.mode === 'playing') { update(dt); adaptQuality(seconds); }
  if (state.mode === 'menu') { state.leftover += dt; while (state.leftover >= STEP) { stepRover(state.rover, { drive: 0, steer: 0 }, STEP); state.leftover -= STEP; } }
  if (state.mode === 'over') { moveThings(dt); state.sparks = state.sparks.filter(s => s.life > 0); state.hurt = 0; }
  graphics.draw(state, state.mode === 'paused' ? 0 : dt, options);
  if (state.mode !== 'playing') {
    const { objects, calls } = graphics.stats();
    setText('stats', `Instancing: ${objects.toLocaleString()} objects, ${calls} draw calls`);
  }
  showHud();
  engineSound();
}

$('startButton').addEventListener('click', play);
$('pauseButton').addEventListener('click', pause);
for (const event of ['pointerdown', 'click']) $('novaButton').addEventListener(event, useNova);
$('boostButton').addEventListener('pointerdown', event => { held.boost = true; $('boostButton').setPointerCapture(event.pointerId); });
for (const event of ['pointerup', 'pointercancel']) $('boostButton').addEventListener(event, () => { held.boost = false; });
for (const id of ['novaButton', 'boostButton']) $(id).addEventListener('mousedown', event => event.preventDefault());
for (const name of Object.keys(options)) {
  const box = $(`option-${name}`);
  if (!box) continue;
  box.checked = options[name];
  box.addEventListener('change', () => setOption(name, box.checked));
}

function boot(saved) {
  try {
    graphics = makeGraphics(canvas);
  } catch (error) {
    console.warn(error);
    setText('text', 'This game needs WebGL 2, and this browser or device does not offer it. Try a current Chrome, Edge, Firefox or Safari with hardware acceleration on.');
    $('startButton').hidden = true;
    return;
  }
  graphics.setShadows(options.shadows);
  new ResizeObserver(graphics.resize).observe(canvas);
  graphics.resize();
  if (saved?.wave > 0) {                // the hosted page was updated mid-game: go on from that wave
    state = Object.assign(newGame(), { score: saved.score, health: saved.health, wave: saved.wave - 1, nova: saved.nova, mode: 'playing' });
    pause();
  }
  requestAnimationFrame(now => { lastTime = now; frame(now); });
}

// claude.hot only exists when the game is hosted on claude.ai; elsewhere it just boots
const hot = window.claude?.hot;
hot?.snapshot?.(() => ['playing', 'paused'].includes(state.mode) ? { score: state.score, health: state.health, wave: state.wave, nova: state.nova } : {});
if (hot?.ready) hot.ready(boot); else boot(hot?.data);
