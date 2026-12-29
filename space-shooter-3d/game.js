/*
  Beetle Belt 3D - the rules of the game: waves, shooting, boost, Nova and screens.
  physics.js moves the rover, enemies.js moves the beetles, controls.js reads the player,
  sound.js makes the noise, world.js builds the scenery and graphics.js draws everything.
*/

// ---------- 1. Settings ----------

const PODS = { repair: { color: 0x9ff0d0 }, rapid: { color: 0xffd66b } };
const STEP = 1 / 120;            // the suspension is calculated 120 times a second
const DYING = 0.9;               // seconds a defeated beetle stays visible
const NOVA_REACH = 58, NOVA_COOLDOWN = 10;
const BEST_KEY = 'beetle-belt-3d-best';

// ---------- 2. State ----------

function newGame() {
  return {
    mode: 'playing', time: 0, score: 0, kills: 0, topSpeed: 0, health: 100,
    wave: 0, waveDelay: 2, waveReady: false, cinema: 0,
    energy: 100, energyRest: 0, boost: 0, boosting: false, askedBoost: false, tired: false,      // tired: used up, must recharge first
    nova: 0, novaCooldown: 0, novaWind: 0, ring: 0, novaReady: false,
    rapid: 0, cooldown: 0, safe: 0, hurt: 0, shake: 0, turret: 0, leftover: 0,
    rover: newRover(),
    beetles: [], shots: [], orbs: [], sparks: [], dust: [], pods: [],
  };
}
let state = newGame();
state.mode = 'menu';
let graphics = null;

// ---------- 3. Update ----------

function update(realTime) {
  // A short slow motion when a boss arrives
  const dt = realTime * (state.cinema > 0.8 && state.wave % 5 === 0 && !calm ? 0.45 : 1);
  const input = readInput(), { rover } = state;
  state.time += dt;
  for (const name of ['rapid', 'cooldown', 'safe', 'cinema', 'novaCooldown']) state[name] = Math.max(0, state[name] - dt);
  state.hurt = Math.max(0, state.hurt - dt * 2);
  state.shake = Math.max(0, state.shake - dt * 2);
  updateBoost(input, dt);
  moveRover(input, dt);
  updateNova(dt);
  makeDustClouds(input, dt);
  updateWave(dt);
  aimAndFire(input, dt);
  for (const beetle of state.beetles) updateBeetle(beetle, dt);
  moveThings(dt);
  collide();
  state.topSpeed = Math.max(state.topSpeed, Math.abs(rover.speed));

  state.beetles = state.beetles.filter(b => b.hp > 0 || b.dead > 0);
  state.shots = state.shots.filter(s => s.life > 0);
  state.orbs = state.orbs.filter(o => o.life > 0);
  state.pods = state.pods.filter(p => p.life > 0);
}

function moveRover(input, dt) {
  const { rover } = state;
  input.boost = state.boost;
  // Small equal steps keep the springs stable on slow and fast computers
  state.leftover += dt;
  while (state.leftover >= STEP) {
    stepRover(rover, input, STEP, options.springs ? SPRINGS.soft : SPRINGS.stiff);
    hitRim(rover, STEP);
    const hit = hitBoulders(rover);
    if (hit > 3) {
      state.shake = Math.min(1, hit * 0.06);
      sound.impact(hit);
      puff(rover.position.x, rover.position.y, rover.position.z, 5, 1.5);
      if (hit > 16) hurt(5);
    }
    state.leftover -= STEP;
  }
  smoothRover(rover);
}
// Draw between the last two steps, so that 60, 90 and 144 Hz screens all look smooth
function smoothRover(rover) {
  const part = state.leftover / STEP;
  rover.viewPosition.lerpVectors(rover.oldPosition, rover.position, part);
  rover.viewRotation.slerpQuaternions(rover.oldRotation, rover.rotation, part);
}

function updateBoost(input, dt) {
  const can = input.wantsBoost && !state.tired && state.energy > 0 && input.drive >= 0 && !input.brake;
  if (can && !state.boosting) sound.boost();
  if (input.wantsBoost && !state.askedBoost && state.tired) sound.denied();      // once for each press
  state.askedBoost = input.wantsBoost;
  state.boosting = can;
  if (can) {
    if (!input.drive) input.drive = 1;                 // the Boost button alone also drives forwards
    state.energy = Math.max(0, state.energy - 26 * dt);
    state.energyRest = 0.7;                            // a short rest before it recharges
    if (state.energy <= 0) state.tired = true;
  } else {
    state.energyRest = Math.max(0, state.energyRest - dt);
    if (state.energyRest <= 0) state.energy = Math.min(100, state.energy + 15 * dt);
    if (state.tired && state.energy >= 30) { state.tired = false; sound.ready(); }
  }
  state.boost += ((can ? 1 : 0) - state.boost) * Math.min(1, dt * (can ? 3 : 2.2));      // builds up and fades smoothly
  if (state.boost < 0.01) state.boost = 0;
}

// ---------- 4. Dust, sparks and explosions ----------

function puff(x, y, z, count, size, speed = 2, alpha = 0.55) {
  for (let i = 0; i < count; i++) {
    const life = random(0.6, 1.5);
    state.dust.push({ x: x + random(-0.4, 0.4), y, z: z + random(-0.4, 0.4), vx: random(-speed, speed) + 0.8, vy: random(0.4, 1.2) * speed * 0.6, vz: random(-speed, speed), size: size * random(0.7, 1.4), alpha: alpha * random(0.6, 1), life, total: life });
  }
}
let dustDebt = 0;
function makeDustClouds(input, dt) {
  const { rover } = state, speed = Math.abs(rover.speed);
  if (rover.grounded) dustDebt += dt * (speed > 3 ? Math.min(26, speed * 0.7) + state.boost * 34 + Math.min(20, rover.sliding * 4) : 0);
  while (dustDebt > 1) {
    dustDebt -= 1;
    const wheel = rover.wheels[2 + Math.floor(Math.random() * 2)];
    if (!wheel.load) continue;
    const at = wheel.mount.clone().applyQuaternion(rover.rotation).add(rover.position);
    puff(at.x, groundHeight(at.x, at.z) + 0.25, at.z, 1, 0.9 + state.boost * 0.7, 1 + speed * 0.03, 0.3 + speed * 0.012 + state.boost * 0.2);
  }
  if (state.boost > 0.3 && Math.random() < dt * 60) {        // glowing bits from the exhaust
    const back = new Vector3(random(-0.4, 0.4), 0.3, -2.4).applyQuaternion(rover.rotation).add(rover.position);
    state.sparks.push({ x: back.x, y: back.y, z: back.z, vx: rover.velocity.x * 0.4 + random(-1, 1), vy: random(0, 2), vz: rover.velocity.z * 0.4 + random(-1, 1), size: random(0.3, 0.7), life: random(0.2, 0.45), color: 0x5fd8ff, bright: true });
  }
}
function burst(x, y, z, color, count) {
  for (let i = 0; i < count; i++) {
    const angle = random(0, Math.PI * 2), speed = random(2, 13);
    state.sparks.push({ x, y, z, color, bright: i % 3 === 0, size: random(0.7, 2.2), life: random(0.4, 1), vx: Math.cos(angle) * speed, vy: random(3, 13), vz: Math.sin(angle) * speed });
  }
}
function moveThings(dt) {
  const move = thing => { thing.x += thing.vx * dt; thing.y += thing.vy * dt; thing.z += thing.vz * dt; thing.life -= dt; };
  for (const spark of state.sparks) { move(spark); spark.vy -= 14 * dt; }
  for (const cloud of state.dust) { move(cloud); cloud.vy *= 1 - dt; cloud.vx *= 1 - dt * 0.8; cloud.vz *= 1 - dt * 0.8; }
  for (const list of [state.shots, state.orbs]) for (const thing of list) {
    move(thing);
    if (thing.y > groundHeight(thing.x, thing.z) && !insideBoulder(thing.x, thing.y, thing.z)) continue;
    thing.life = 0;                                   // sand and boulders stop shots
    puff(thing.x, thing.y, thing.z, 1, 0.8);
  }
  for (const pod of state.pods) pod.life -= dt;
  state.sparks = state.sparks.filter(s => s.life > 0).slice(-420);
  state.dust = state.dust.filter(d => d.life > 0).slice(-260);
}

// ---------- 5. Waves ----------

const beetlesLeft = () => state.beetles.reduce((sum, beetle) => sum + (beetle.hp > 0), 0);

function updateWave(dt) {
  if (state.waveReady && beetlesLeft() === 0) {
    state.waveReady = false;
    state.waveDelay = 4.2;
    state.health = Math.min(100, state.health + 10);
    state.energy = 100;
    state.tired = false;
    const bonus = state.wave * 50;
    state.score += bonus;
    say(`Wave ${state.wave} completed`, `+${bonus} points, rover repaired a little`);
    sound.complete();
  }
  if (state.waveReady) return;
  state.waveDelay -= dt;
  if (state.waveDelay <= 0) startWave();
}

function startWave() {
  const wave = state.wave += 1, isBoss = wave % 5 === 0;
  state.waveReady = true;
  state.cinema = isBoss ? 3 : 1.8;
  if (isBoss) addBeetle('boss');
  const count = isBoss ? 3 + Math.floor(wave / 5) : Math.min(34, 4 + Math.floor(wave * 1.6));
  for (let i = 0; i < count; i++) {
    let type = 'grub';
    if (wave > 1 && i % 4 === 1) type = 'spitter';
    if (wave > 2 && i % 4 === 3) type = 'stalker';
    addBeetle(type);
  }
  const news = { 2: 'Spitters shoot from a distance', 3: 'Stalkers attack from behind' }[wave];
  say(isBoss ? 'Big beetle!' : `Wave ${wave}`, isBoss ? 'Move away when it glows' : news ?? `${count} beetles`);
  sound.wave(isBoss);
}

// ---------- 6. Shooting ----------

const aim = { forward: new Vector3(), muzzle: new Vector3(), way: new Vector3(), local: new Vector3(), turn: new Quaternion() };

// The gun finds the best beetle: near, and roughly in front of the rover
function aimAndFire(input, dt) {
  const { position, rotation } = state.rover, { forward, muzzle, way: aimWay, local } = aim;
  forward.set(0, 0, 1).applyQuaternion(rotation);
  let best = null, bestCost = Infinity, near = Infinity;
  for (const beetle of state.beetles) {
    if (beetle.age < 0 || beetle.hp <= 0) continue;
    const dx = beetle.x - position.x, dz = beetle.z - position.z, distance = Math.hypot(dx, dz) || 1;
    if (distance > 65) continue;
    const cost = distance * (1.7 - (dx * forward.x + dz * forward.z) / distance);
    if (cost < bestCost) { bestCost = cost; best = beetle; near = distance; }
  }
  muzzle.set(0, 0.88, -0.62).applyQuaternion(rotation).add(position);
  aimWay.copy(forward);
  if (best) {                           // aim at where it will be when the shot arrives
    const time = Math.hypot(best.x - muzzle.x, best.z - muzzle.z) / 75, x = best.x + best.vx * time, z = best.z + best.vz * time;
    aimWay.set(x, groundHeight(x, z) + best.lift + BEETLES[best.type].size * 0.8, z).sub(muzzle).normalize();
  }
  local.copy(aimWay).applyQuaternion(aim.turn.copy(rotation).invert());
  const difference = Math.atan2(local.x, local.z) - state.turret;
  state.turret += Math.atan2(Math.sin(difference), Math.cos(difference)) * Math.min(1, dt * 16);

  const wants = keys.has('Space') || held.fire || (input.fire && best && near < 55);      // automatic fire needs a target
  if (!wants || state.cooldown > 0) return;
  state.cooldown = state.rapid > 0 ? 0.07 : 0.14;
  muzzle.addScaledVector(aimWay, 1.6);
  state.shots.push({ x: muzzle.x, y: muzzle.y, z: muzzle.z, vx: aimWay.x * 75, vy: aimWay.y * 75, vz: aimWay.z * 75, life: 1 });
  sound.shot();
}

function collide() {
  const { position } = state.rover;
  for (const beetle of state.beetles) {
    if (beetle.age < 0 || beetle.hp <= 0) continue;
    const kind = BEETLES[beetle.type], y = groundHeight(beetle.x, beetle.z) + kind.size * 0.8 + beetle.lift;
    for (const shot of state.shots) {
      if (shot.life <= 0 || Math.hypot(shot.x - beetle.x, shot.y - y, shot.z - beetle.z) > kind.radius + 0.7) continue;
      shot.life = 0;
      beetle.hp -= 1;
      beetle.flash = 0.06;
      if (kind.style !== 'boss') { beetle.vx += shot.vx * 0.035; beetle.vz += shot.vz * 0.035; }     // pushed back a little
      burst(shot.x, shot.y, shot.z, COLORS[beetle.type], 2);
      sound.hitBeetle();
      if (beetle.hp <= 0) { kill(beetle); break; }
    }
    if (beetle.hp > 0) meetRover(beetle);
  }
  for (const orb of state.orbs) {
    if (orb.life > 0 && Math.hypot(orb.x - position.x, orb.y - position.y, orb.z - position.z) < 1.7) { orb.life = 0; hurt(8); }
  }
  for (const pod of state.pods) {
    if (Math.hypot(pod.x - position.x, pod.z - position.z) > 2.8) continue;
    pod.life = 0;
    if (pod.kind === 'repair') state.health = Math.min(100, state.health + 25); else state.rapid = 8;
    say(pod.kind === 'repair' ? 'Repaired' : 'Rapid fire', '', true);
    sound.pickup();
  }
}

function kill(beetle, charge = true) {
  const big = beetle.type === 'boss', y = groundHeight(beetle.x, beetle.z) + 1;
  beetle.hp = 0;
  beetle.dead = DYING;
  beetle.lift = 0;
  state.kills += 1;
  state.score += BEETLES[beetle.type].points;
  if (charge) state.nova = Math.min(100, state.nova + (big ? 40 : 6));
  burst(beetle.x, y, beetle.z, COLORS[beetle.type], big ? 120 : 18);
  puff(beetle.x, y, beetle.z, big ? 26 : 6, big ? 5 : 1.8, big ? 7 : 3);
  if (big || Math.random() < 0.13) {
    state.pods.push({ x: beetle.x, z: beetle.z, kind: big || Math.random() < 0.5 ? 'repair' : 'rapid', life: 25 });
    state.pods = state.pods.slice(-12);
  }
  sound.defeat(big);
}

function hurt(amount) {
  if (state.safe > 0 || state.mode !== 'playing') return;
  state.health = Math.max(0, state.health - amount);
  state.safe = 0.5;
  state.hurt = 1;
  state.shake = 0.8;
  sound.hurt();
  if (state.health <= 0) gameOver();
}

// ---------- 7. Nova: gather light, then a wave that hits each beetle as it passes ----------

function useNova() {
  if (state.mode !== 'playing' || state.novaWind > 0 || state.ring > 0) return;
  if (state.nova < 100 || state.novaCooldown > 0) return sound.denied();
  state.novaWind = 0.4;
  sound.novaCharge();
}

function updateNova(dt) {
  const { position } = state.rover;
  if (state.novaWind > 0) {
    state.novaWind -= dt;
    for (let i = 0; i < 4; i++) {        // light flies towards the rover
      const angle = random(0, 6.3), away = random(4, 8);
      state.sparks.push({ x: position.x + Math.sin(angle) * away, y: position.y + random(0, 3), z: position.z + Math.cos(angle) * away, vx: -Math.sin(angle) * away * 3.5, vy: 3, vz: -Math.cos(angle) * away * 3.5, size: 0.8, life: 0.28, color: COLORS.crystal, bright: true });
    }
    if (state.novaWind <= 0) {
      Object.assign(state, { novaWind: 0, nova: 0, novaCooldown: NOVA_COOLDOWN, ring: 1, shake: 1, orbs: [], novaReady: false });
      for (const beetle of state.beetles) beetle.novaHit = false;
      puff(position.x, position.y, position.z, 30, 3, 12);
      sound.nova();
    }
  }
  if (state.ring > 0) {
    state.ring += 75 * dt;
    for (const beetle of state.beetles) {
      const dx = beetle.x - position.x, dz = beetle.z - position.z, distance = Math.hypot(dx, dz) || 1;
      if (beetle.novaHit || beetle.hp <= 0 || distance > state.ring || distance > NOVA_REACH) continue;
      const big = beetle.type === 'boss';
      Object.assign(beetle, { novaHit: true, flash: 0.2, age: Math.max(beetle.age, 0.7), hp: beetle.hp - 20 });
      if (!big) { beetle.vx = dx / distance * 18; beetle.vz = dz / distance * 18; }
      if (beetle.hp <= 0) kill(beetle, false);
    }
    if (state.ring > NOVA_REACH + 4) state.ring = 0;
  }
  const ready = state.nova >= 100 && state.novaCooldown <= 0;
  if (ready && !state.novaReady) sound.ready();
  state.novaReady = ready;
}

// ---------- 8. Screens ----------

let best = Number(load(BEST_KEY, 0)) || 0;
const setText = (id, text) => { if ($(id).textContent !== String(text)) $(id).textContent = text; };

let sayTimer = 0;
function say(title, detail = '', small = false) {
  setText('messageTitle', title);
  setText('messageDetail', detail);
  const box = $('message');
  box.classList.remove('on');
  void box.offsetWidth;                 // starts the animation again
  box.classList.toggle('small', small);
  box.classList.add('on');
  clearTimeout(sayTimer);
  sayTimer = setTimeout(() => box.classList.remove('on'), small ? 1200 : 2400);
}

function showScreen(title, text, button) {
  setText('title', title);
  setText('text', text);
  setText('startButton', button);
  $('screen').hidden = false;
  $('hud').hidden = true;
  $('restartButton').hidden = state.mode !== 'paused';
  $('results').hidden = state.mode !== 'over';
  $('help').hidden = state.mode === 'over';
  $('message').classList.remove('on');
  showSettings(false);
}
function showSettings(on) {
  $('main').hidden = on;
  $('settings').hidden = !on;
  $('screen').scrollTop = 0;
}

function play() {
  if ($('startButton').disabled || !graphics) return;
  sound.unlock();
  if (state.mode !== 'paused') { state = newGame(); graphics.restart(); }
  state.mode = 'playing';
  $('screen').hidden = true;
  $('hud').hidden = false;
  releaseAll();
  canvas.focus({ preventScroll: true });
}
function restart() { state.mode = 'over'; play(); }
function pause() {
  if (state.mode !== 'playing') return;
  state.mode = 'paused';
  releaseAll();
  showScreen('Paused', 'Change effects and controls in Settings, then resume to see the difference.', 'Resume');
  $('startButton').focus({ preventScroll: true });
}
function gameOver() {
  state.mode = 'over';
  const isBest = state.score > best, { position } = state.rover;
  if (isBest) { best = state.score; save(BEST_KEY, best); }
  burst(position.x, position.y, position.z, COLORS.coral, 60);
  puff(position.x, position.y, position.z, 30, 3.5, 5);
  sound.defeat(true);
  releaseAll();
  showScreen('Game over', isBest ? 'New best score!' : `Your best is ${best.toLocaleString()}.`, 'Restart');
  setText('resultScore', state.score.toLocaleString());
  setText('resultWave', state.wave);
  setText('resultKills', state.kills);
  setText('resultSpeed', `${Math.round(state.topSpeed * 3.6)} km/h`);
  $('startButton').disabled = true;     // so that a held Space key does not restart at once
  setTimeout(() => { $('startButton').disabled = false; $('startButton').focus({ preventScroll: true }); }, 800);
}

const shown = {};                       // what the page shows now, so that only changes are written
function setStyle(id, name, value) {
  if (shown[id + name] === value) return;
  shown[id + name] = value;
  $(id).style.setProperty(name, value);
}
function showHud() {
  setText('score', state.score.toLocaleString());
  setText('wave', `Wave ${Math.max(1, state.wave)}`);
  setText('left', state.waveReady ? `${beetlesLeft()} left` : 'Get ready');
  setText('speed', Math.round(Math.abs(state.rover.speed) * 3.6));
  setStyle('health', 'scale', `${state.health / 100} 1`);
  setStyle('energy', 'scale', `${(state.energy / 100).toFixed(2)} 1`);
  $('healthBar').setAttribute('aria-valuenow', Math.round(state.health));
  $('energyBar').setAttribute('aria-valuenow', Math.round(state.energy));
  $('healthBar').classList.toggle('low', state.health <= 30);
  $('energyBar').classList.toggle('tired', state.tired);

  const boost = $('boostButton'), nova = $('novaButton'), waiting = state.novaCooldown > 0;
  boost.classList.toggle('off', state.tired);
  setStyle('boostButton', '--charge', `${Math.round(state.energy)}%`);
  setText('boostText', state.tired ? 'Charging' : 'Boost');
  nova.classList.toggle('ready', state.novaReady);
  setStyle('novaButton', '--charge', `${Math.round(waiting ? 100 - state.novaCooldown / NOVA_COOLDOWN * 100 : state.nova)}%`);
  setText('novaText', state.novaReady ? 'Nova!' : waiting ? `${Math.ceil(state.novaCooldown)} s` : `${state.nova}%`);

  const boss = state.beetles.find(b => b.type === 'boss' && b.hp > 0);
  $('bossBar').hidden = !boss;
  if (boss) setStyle('bossHealth', 'scale', `${(boss.hp / boss.maxHp).toFixed(3)} 1`);
  $('hud').classList.toggle('cinema', state.cinema > 0);
}

const radar = $('radar').getContext('2d');
const radarForward = new Vector3();
function drawRadar() {                  // up on the radar is the way the rover looks
  const { position, rotation } = state.rover;
  radarForward.set(0, 0, 1).applyQuaternion(rotation);
  const turn = Math.atan2(radarForward.x, radarForward.z), cos = Math.cos(turn), sin = Math.sin(turn);
  radar.clearRect(0, 0, 120, 120);
  radar.strokeStyle = 'rgba(255,241,220,.25)';
  radar.beginPath(); radar.arc(60, 60, 28, 0, 7); radar.stroke();
  const dot = (x, z, size, color) => {
    let dx = x - position.x, dz = z - position.z;
    const shrink = Math.min(1, 75 / (Math.hypot(dx, dz) || 1)) * 0.72;
    dx *= shrink; dz *= shrink;
    radar.fillStyle = color;
    radar.beginPath();
    radar.arc(60 - (dx * cos - dz * sin), 60 - (dx * sin + dz * cos), size, 0, 7);
    radar.fill();
  };
  for (const pod of state.pods) dot(pod.x, pod.z, 4, '#9ff0d0');
  for (const beetle of state.beetles) {
    if (beetle.hp > 0) dot(beetle.x, beetle.z, beetle.type === 'boss' ? 8 : beetle.mode === 'windup' ? 6 : 4, { spitter: '#ffd66b', stalker: '#b79bff' }[beetle.type] ?? '#ff7a62');
  }
  radar.fillStyle = '#fff1dc';
  radar.beginPath(); radar.moveTo(60, 52); radar.lineTo(66, 67); radar.lineTo(54, 67); radar.fill();
}

// ---------- 9. Main loop ----------

let lastTime = 0, slow = 0, frames = 0;

// If the device cannot keep up, draw fewer pixels
function adaptQuality(seconds) {
  if (seconds > 0.25) return;           // one long pause, for example another tab
  slow = seconds > 1 / 42 ? slow + 1 : Math.max(0, slow - 1);
  if (slow > 40 && graphics.getQuality() > 0.45) { graphics.setQuality(graphics.getQuality() * 0.82); slow = 0; }
}

function frame(now) {
  requestAnimationFrame(frame);
  const seconds = (now - lastTime) / 1000, dt = clamp(seconds, 0.001, 1 / 20);
  lastTime = now;
  frames += 1;
  if (state.mode === 'playing') { update(dt); adaptQuality(seconds); }
  if (state.mode === 'menu') { state.time += dt; state.leftover += dt; while (state.leftover >= STEP) { stepRover(state.rover, { drive: 0, steer: 0 }, STEP); state.leftover -= STEP; } smoothRover(state.rover); }
  if (state.mode === 'over') { state.time += dt; state.hurt = 0; moveThings(dt); }
  graphics.draw(state, state.mode === 'paused' ? 0 : dt);
  sound.drive(state.rover, state.boost, state.mode === 'playing');
  if (state.mode === 'playing') {
    showHud();
    if (frames % 3 === 0) drawRadar();
  } else if (frames % 20 === 0) {
    const { shown: seen, all, calls, triangles } = graphics.stats();
    setText('stats', `Drawing ${seen.toLocaleString()} of ${all.toLocaleString()} rocks and crystals, ${calls} draw calls, ${Math.round(triangles / 1000).toLocaleString()}k triangles`);
  }
}

function boot(saved) {
  setupControls();
  $('startButton').addEventListener('click', play);
  $('restartButton').addEventListener('click', restart);
  $('pauseButton').addEventListener('click', pause);
  $('settingsButton').addEventListener('click', () => { showSettings(true); $('backButton').focus({ preventScroll: true }); });
  $('backButton').addEventListener('click', () => { showSettings(false); $('settingsButton').focus({ preventScroll: true }); });
  addEventListener('blur', pause);
  document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });
  try {
    graphics = makeGraphics();
  } catch (error) {
    console.warn(error);
    setText('text', 'This game needs WebGL 2, and this browser or device does not offer it. Try a current Chrome, Edge, Firefox or Safari with hardware acceleration on.');
    $('startButton').hidden = true;
    return;
  }
  graphics.setDetail(options.detail);
  graphics.setShadows(options.shadows);
  graphics.warmUp();
  new ResizeObserver(graphics.resize).observe(canvas);
  if (saved?.wave > 0) {                // the hosted page was updated mid-game: go on from that wave
    state = Object.assign(newGame(), { score: saved.score, health: saved.health, wave: saved.wave - 1, nova: saved.nova, kills: saved.kills ?? 0 });
    pause();
  }
  requestAnimationFrame(now => { lastTime = now; frame(now); });
}

// claude.hot only exists when the game is hosted on claude.ai; elsewhere it just boots
const hot = window.claude?.hot;
hot?.snapshot?.(() => ['playing', 'paused'].includes(state.mode) ? { score: state.score, health: state.health, wave: state.wave, nova: state.nova, kills: state.kills } : {});
if (hot?.ready) hot.ready(boot); else boot(hot?.data);
