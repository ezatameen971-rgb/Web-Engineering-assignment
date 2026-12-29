/*
  enemies.js - how the beetles think.

  Every beetle is always in one mode:
    search   has not noticed the rover, walks towards where it was last heard
    chase    has noticed it and moves into its own favourite place
    windup   stands still, crouches and glows: the warning before an attack
    lunge    jumps in the direction it chose during the windup
    recover  catches its breath, a good moment to hit it
    stagger  was hit by the rover and slides away
*/
const BEETLES = {
  // Runs straight at you, spread out so that they come from several sides
  grub:    { style: 'chaser',  size: 1,    radius: 1.2, hp: 2,  speed: 12, points: 50,   damage: 10, detect: 46, windup: 0.45, lunge: 25, lungeTime: 0.45 },
  // Keeps its distance, walks sideways and shoots only with a clear view
  spitter: { style: 'shooter', size: 1.15, radius: 1.4, hp: 3,  speed: 10, points: 100,  damage: 8,  detect: 58, windup: 0.6 },
  // Circles around you and attacks from behind
  stalker: { style: 'flanker', size: 0.85, radius: 1.1, hp: 3,  speed: 18, points: 120,  damage: 12, detect: 62, windup: 0.35, lunge: 31, lungeTime: 0.5 },
  boss:    { style: 'boss',    size: 4.2,  radius: 5,   hp: 70, speed: 8,  points: 2000, damage: 25, detect: 200, windup: 0.9, lunge: 24, lungeTime: 0.9 },
};

function addBeetle(type, waveNumber = state.wave) {
  const { position } = state.rover;
  let x, z, tries = 0;
  do {                                  // somewhere around the rover, inside the arena, not in a rock
    const angle = random(0, Math.PI * 2), distance = random(42, 74);
    x = position.x + Math.cos(angle) * distance;
    z = position.z + Math.sin(angle) * distance;
  } while ((Math.hypot(x, z) > ARENA || insideBoulder(x, groundHeight(x, z), z, 2)) && ++tries < 60);
  const hp = Math.round(BEETLES[type].hp * (1 + (waveNumber - 1) * 0.07));
  state.beetles.push({
    type, hp, maxHp: hp, x, z, vx: 0, vz: 0, heading: Math.atan2(position.x - x, position.z - z),
    mode: 'search', timer: 0, side: Math.random() < 0.5 ? -1 : 1, fire: random(1, 3), attack: 0,
    phase: random(0, 6), walk: random(0, 6), age: random(-1.2, 0), lift: 0, crouch: 0, flash: 0, hop: 0, rammed: 0, dead: 0,
  });
  return state.beetles.at(-1);
}

const alive = beetle => beetle.hp > 0;
const enter = (beetle, mode, timer = 0) => { beetle.mode = mode; beetle.timer = timer; };

function notice(beetle) {               // and tell the others nearby
  if (beetle.mode !== 'search') return;
  enter(beetle, 'chase');
  beetle.hop = 0.4;
  sound.alert();
  for (const other of state.beetles) {
    if (other.mode === 'search' && other.age > 0 && Math.hypot(other.x - beetle.x, other.z - beetle.z) < 20) { enter(other, 'chase'); other.hop = 0.5; }
  }
}

// Only a few may attack at the same time, otherwise it would be unfair
function mayAttack() {
  let busy = 0;
  for (const beetle of state.beetles) if (alive(beetle) && (beetle.mode === 'windup' || beetle.mode === 'lunge')) busy += 1;
  return busy < 2 + Math.floor(state.wave / 3);
}

function clearView(beetle) {            // no boulder between beetle and rover
  const { position } = state.rover;
  for (let part = 0.15; part < 0.95; part += 0.1) {
    const x = beetle.x + (position.x - beetle.x) * part, z = beetle.z + (position.z - beetle.z) * part;
    if (insideBoulder(x, groundHeight(x, z) + 1, z)) return false;
  }
  return true;
}

const way = { x: 0, z: 0 };             // where the beetle wants to go, set by think()

function updateBeetle(beetle, dt) {
  const kind = BEETLES[beetle.type];
  beetle.age += dt;
  beetle.flash = Math.max(0, beetle.flash - dt);
  beetle.hop = Math.max(0, beetle.hop - dt);
  beetle.rammed = Math.max(0, beetle.rammed - dt);
  if (!alive(beetle)) {                 // flies up, turns over and sinks into the sand
    beetle.dead -= dt;
    beetle.x += beetle.vx * dt;
    beetle.z += beetle.vz * dt;
    beetle.vx *= 1 - 2 * dt;
    beetle.vz *= 1 - 2 * dt;
    return;
  }
  if (beetle.age < 0) return;

  const { position } = state.rover, dx = position.x - beetle.x, dz = position.z - beetle.z, distance = Math.hypot(dx, dz) || 1;
  beetle.timer -= dt;
  beetle.fire -= dt;
  let speed = think(beetle, kind, dx, dz, distance) * (1 + Math.min(0.55, state.wave * 0.035));

  if (beetle.mode === 'chase' || beetle.mode === 'search') avoid(beetle, kind);
  const length = Math.hypot(way.x, way.z);
  const agility = beetle.mode === 'stagger' ? 1.5 : beetle.mode === 'lunge' ? 14 : kind.style === 'flanker' ? 5 : 3.5;
  const wantX = length ? way.x / length * speed : 0, wantZ = length ? way.z / length * speed : 0, turn = Math.min(1, dt * agility);
  beetle.vx += (wantX - beetle.vx) * turn;
  beetle.vz += (wantZ - beetle.vz) * turn;
  beetle.x += beetle.vx * dt;
  beetle.z += beetle.vz * dt;
  leaveRocks(beetle, kind);

  // What you see: legs move as fast as it walks, it crouches before an attack and jumps in it
  const moving = Math.hypot(beetle.vx, beetle.vz);
  beetle.walk += moving * dt * 1.7 / kind.size;
  beetle.crouch += ((beetle.mode === 'windup' ? 1 : 0) - beetle.crouch) * Math.min(1, dt * 9);
  beetle.lift = beetle.mode === 'lunge' ? Math.sin(Math.PI * clamp(beetle.timer / kind.lungeTime, 0, 1)) * 1.3 * Math.sqrt(kind.size)
    : beetle.hop > 0 ? Math.sin(Math.PI * Math.min(1, beetle.hop / 0.4)) * 0.8 : 0;
  const facing = beetle.mode === 'stagger' ? beetle.heading : kind.style === 'shooter' || beetle.mode === 'windup' || moving < 1 ? Math.atan2(dx, dz) : Math.atan2(beetle.vx, beetle.vz);
  beetle.heading += Math.atan2(Math.sin(facing - beetle.heading), Math.cos(facing - beetle.heading)) * Math.min(1, dt * 8);
}

// Sets `way` and returns the speed. This is the whole decision making.
function think(beetle, kind, dx, dz, distance) {
  const { position, velocity } = state.rover;
  way.x = dx / distance;
  way.z = dz / distance;

  if (beetle.mode === 'search') {
    if (distance < kind.detect || beetle.hp < beetle.maxHp) notice(beetle);
    return kind.speed * 0.55;
  }
  if (beetle.mode === 'windup') {
    if (beetle.timer <= 0) attack(beetle, kind, distance);
    return 0;
  }
  if (beetle.mode === 'lunge') {
    way.x = beetle.wayX;
    way.z = beetle.wayZ;
    if (beetle.timer <= 0) enter(beetle, 'recover', 0.8);
    return kind.lunge;
  }
  if (beetle.mode === 'recover' || beetle.mode === 'stagger') {
    if (beetle.timer <= 0) enter(beetle, 'chase');
    return 0;
  }

  // chase: go to where the rover will be, not to where it is now
  const time = Math.min(1.2, distance / 25);
  let goalX = position.x + velocity.x * time, goalZ = position.z + velocity.z * time;
  const begin = () => { enter(beetle, 'windup', kind.windup); sound.windup(kind.style === 'boss'); };

  if (kind.style === 'chaser') {
    const spread = Math.sin(beetle.phase) * Math.min(12, Math.max(0, distance - 9) * 0.5);    // come from the sides
    goalX += -way.z * spread;
    goalZ += way.x * spread;
    if (distance < 9 && mayAttack()) begin();
  }
  if (kind.style === 'shooter') {
    if (distance < 30) {
      const push = distance < 16 ? -1.2 : distance > 25 ? 0.8 : 0;                            // hold the distance and walk sideways
      goalX = beetle.x + way.x * push * 9 - way.z * beetle.side * 9;
      goalZ = beetle.z + way.z * push * 9 + way.x * beetle.side * 9;
    }
    if (beetle.fire <= 0 && distance < 48) {
      if (!clearView(beetle)) { beetle.fire = 0.5; beetle.side *= -1; } else if (mayAttack()) begin();
    }
  }
  if (kind.style === 'flanker') {
    const angle = Math.atan2(-dx, -dz) + beetle.side * 0.75;                                  // a step further around the circle
    goalX = position.x + Math.sin(angle) * 14 + velocity.x * 0.5;
    goalZ = position.z + Math.cos(angle) * 14 + velocity.z * 0.5;
    const forward = v.part.set(0, 0, 1).applyQuaternion(state.rover.rotation);
    const behind = (forward.x * dx + forward.z * dz) / distance > 0.35;
    if (distance < 19 && beetle.fire <= 0 && (behind || beetle.fire < -3) && mayAttack()) begin();
  }
  if (kind.style === 'boss' && beetle.fire <= 0 && distance < 70) begin();

  way.x = goalX - beetle.x;
  way.z = goalZ - beetle.z;
  return kind.speed;
}

function attack(beetle, kind, distance) {
  const { position, velocity } = state.rover;
  const lunge = () => {
    const x = position.x + velocity.x * 0.25 - beetle.x, z = position.z + velocity.z * 0.25 - beetle.z, length = Math.hypot(x, z) || 1;
    beetle.wayX = x / length;
    beetle.wayZ = z / length;
    beetle.fire = random(2, 4);
    enter(beetle, 'lunge', kind.lungeTime);
  };
  if (kind.style === 'chaser' || kind.style === 'flanker') return lunge();
  if (kind.style === 'shooter') {
    spit(beetle, 0, 26);
    if (state.wave > 5) for (const side of [-0.14, 0.14]) spit(beetle, side, 26);
    beetle.fire = random(1.8, 3.2) * Math.max(0.55, 1 - state.wave * 0.03);
    beetle.side = Math.random() < 0.3 ? -beetle.side : beetle.side;
    return enter(beetle, 'recover', 0.3);
  }
  // The boss takes turns: a fan of shots, a charge, and a ring of shots
  const angry = beetle.hp < beetle.maxHp / 2;
  const turn = beetle.attack++ % 3;
  if (turn === 1 && distance < 40) return lunge();
  if (turn === 2) for (let i = 0; i < 18; i++) spit(beetle, i / 18 * Math.PI * 2, 17);
  else for (let i = -3; i <= 3; i++) spit(beetle, i * 0.17, 24);
  state.shake = Math.max(state.shake, 0.4);
  beetle.fire = angry ? 0.7 : 1.5;
  enter(beetle, 'recover', 0.4);
}

function spit(beetle, turn, speed) {
  const { position, velocity } = state.rover, size = BEETLES[beetle.type].size;
  const y = groundHeight(beetle.x, beetle.z) + size, flat = Math.hypot(position.x - beetle.x, position.z - beetle.z) || 1;
  const lead = flat / speed * 0.6;      // aims partly ahead of a moving rover, so steering still helps
  const angle = Math.atan2(position.x + velocity.x * lead - beetle.x, position.z + velocity.z * lead - beetle.z) + turn;
  state.orbs.push({ x: beetle.x, y, z: beetle.z, vx: Math.sin(angle) * speed, vy: (position.y - y) / flat * speed, vz: Math.cos(angle) * speed, life: 4 });
  sound.spit();
}

// Look ahead: walk around boulders on the nearer side and keep space between beetles
function avoid(beetle, kind) {
  const length = Math.hypot(way.x, way.z) || 1;
  way.x /= length;
  way.z /= length;
  const wantX = way.x, wantZ = way.z;
  for (const rock of BOULDERS) {
    const dx = rock.x - beetle.x, dz = rock.z - beetle.z, ahead = dx * wantX + dz * wantZ;
    if (ahead < 0 || ahead > 14 + rock.radius) continue;
    const beside = dx * -wantZ + dz * wantX, room = rock.radius + kind.radius + 1;     // how far the path misses the middle
    if (Math.abs(beside) > room) continue;
    const strength = (1 - Math.abs(beside) / room) * 2 + 0.4, direction = beside > 0 ? -1 : 1;
    way.x += -wantZ * direction * strength;
    way.z += wantX * direction * strength;
  }
  for (const other of state.beetles) {
    if (other === beetle || !alive(other)) continue;
    const dx = beetle.x - other.x, dz = beetle.z - other.z, room = (kind.radius + BEETLES[other.type].radius) * 1.4, gap = Math.hypot(dx, dz);
    if (gap > room || gap < 0.01) continue;
    way.x += dx / gap * 0.8;
    way.z += dz / gap * 0.8;
  }
}

function leaveRocks(beetle, kind) {     // whatever happened, never stand inside a boulder
  for (const rock of BOULDERS) {
    const dx = beetle.x - rock.x, dz = beetle.z - rock.z, room = rock.radius + kind.radius * 0.8, gap = Math.hypot(dx, dz) || 0.01;
    if (gap >= room) continue;
    beetle.x = rock.x + dx / gap * room;
    beetle.z = rock.z + dz / gap * room;
    if (beetle.mode === 'lunge') { enter(beetle, 'stagger', 1); beetle.vx = beetle.vz = 0; }
  }
}

function meetRover(beetle) {
  const { position, velocity } = state.rover, kind = BEETLES[beetle.type];
  const dx = position.x - beetle.x, dz = position.z - beetle.z, gap = Math.hypot(dx, dz) || 0.01, reach = kind.radius + 1.4;
  if (gap > reach || position.y - groundHeight(beetle.x, beetle.z) > kind.size * 1.6 + 1.4) return;
  const nx = dx / gap, nz = dz / gap, towards = -(velocity.x * nx + velocity.z * nz), speed = Math.hypot(velocity.x, velocity.z);
  const big = kind.style === 'boss';

  if (towards > 6 && beetle.rammed <= 0) {              // the rover hits the beetle
    beetle.rammed = 0.5;
    beetle.flash = 0.1;
    beetle.hp -= Math.floor(speed / 3.5);
    beetle.vx = velocity.x * (big ? 0.1 : 1.15);
    beetle.vz = velocity.z * (big ? 0.1 : 1.15);
    velocity.multiplyScalar(big ? 0.35 : 0.9);
    state.shake = Math.max(state.shake, 0.35);
    sound.impact(speed);
    if (!alive(beetle)) return kill(beetle);
    if (!big) enter(beetle, 'stagger', 0.9);
    return;
  }
  if (beetle.mode === 'lunge') {                        // the beetle hits the rover
    hurt(kind.damage);
    velocity.x += nx * (big ? 9 : 2.5);
    velocity.z += nz * (big ? 9 : 2.5);
    enter(beetle, 'recover', 1.1);
    beetle.vx = -nx * 6;
    beetle.vz = -nz * 6;
  } else if (beetle.rammed <= 0 && beetle.mode !== 'stagger' && speed < 5) hurt(5);    // bites a standing rover
  const push = reach - gap;                             // two bodies cannot share one place
  if (big) { position.x += nx * push * 0.5; position.z += nz * push * 0.5; } else { beetle.x -= nx * push; beetle.z -= nz * push; }
}
