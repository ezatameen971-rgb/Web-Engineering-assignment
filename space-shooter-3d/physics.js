/*
  physics.js - the ground, the rocks and how the rover moves over them.

  The rover body is one rigid box. Each wheel is a spring: we measure how far the
  wheel is pushed up by the ground and push the body back with
      force = stiffness x compression - damping x speed of the body at that wheel
  Four such pushes at four corners make the body bounce, lean in turns and
  dip when braking. Nothing here is scripted animation.
*/
const { Vector3, Quaternion } = THREE;

// Random numbers from a fixed start, so the landscape is the same in every game
let seed = 7;
function seeded() { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }

// ---------- Ground: one formula gives the height at any place ----------

const ARENA = 150;      // the crater rim starts here, and hitRim() turns the rover back

function groundHeight(x, z) {
  // Dunes: long waves with a gentle side and a steep side, bent by a second wave
  const along = x * 0.108 + z * 0.045 + 1.1 * Math.sin(z * 0.035) + 0.5 * Math.sin(x * 0.03 + z * 0.02);
  const dune = Math.sin(along + 0.6 * Math.sin(along)) * (1.35 + 0.75 * Math.sin(z * 0.031 + x * 0.012 + 1));
  const rim = (Math.hypot(x, z) - 178) / 15;
  const start = Math.min(1, (x * x + z * z) / 900);         // almost flat where the game begins
  return dune * (0.12 + 0.88 * start * start * (3 - 2 * start))
    + 0.9 * Math.sin(x * 0.041 + 2) * Math.cos(z * 0.052) * (0.3 + 0.7 * start)
    + 0.22 * Math.sin(x * 0.31 + z * 0.2)
    + 0.06 * Math.sin(x * 0.9) * Math.sin(z * 0.85)         // small bumps for the springs
    + 8 * Math.exp(-rim * rim);
}

function groundNormal(x, z, out = new Vector3()) {
  const e = 0.3;
  return out.set(
    groundHeight(x - e, z) - groundHeight(x + e, z), 2 * e,
    groundHeight(x, z - e) - groundHeight(x, z + e)).normalize();
}

// Boulders stop you
const BOULDERS = Array.from({ length: 38 }, () => {
  const angle = seeded() * Math.PI * 2, distance = 40 + seeded() * 105;
  return { x: Math.cos(angle) * distance, z: Math.sin(angle) * distance, radius: 1.6 + seeded() * 2.8, turn: seeded() * 6 };
}).filter(rock => Math.abs(rock.x) > 9 || rock.z < 0);     // keep the way ahead of the start free
for (const rock of BOULDERS) rock.y = groundHeight(rock.x, rock.z) + rock.radius * 0.35;

function insideBoulder(x, y, z, margin = 0) {
  for (const rock of BOULDERS) {
    const dx = x - rock.x, dy = y - rock.y, dz = z - rock.z, reach = rock.radius + margin;
    if (dx * dx + dy * dy + dz * dz < reach * reach) return true;
  }
  return false;
}

// Flat stones do not stop you: the wheels climb over them. A grid finds the near ones quickly.
const STONES = Array.from({ length: 300 }, () => {
  const angle = seeded() * Math.PI * 2, distance = 12 + Math.sqrt(seeded()) * 150;
  return { x: Math.cos(angle) * distance, z: Math.sin(angle) * distance, radius: 0.7 + seeded() * 0.8, height: 0.14 + seeded() * 0.24, turn: seeded() * 6 };
});
const CELL = 4;
const stoneGrid = new Map();
const cellKey = (x, z) => Math.floor(x / CELL) * 1000 + Math.floor(z / CELL);
for (const stone of STONES) {
  const keys = new Set([[-1, -1], [-1, 1], [1, -1], [1, 1]].map(([a, b]) => cellKey(stone.x + a * stone.radius, stone.z + b * stone.radius)));
  for (const key of keys) stoneGrid.set(key, [...(stoneGrid.get(key) ?? []), stone]);
}
function stoneHeight(x, z) {
  let height = 0;
  for (const stone of stoneGrid.get(cellKey(x, z)) ?? []) {
    const part = Math.hypot(x - stone.x, z - stone.z) / stone.radius;
    if (part < 1) height = Math.max(height, stone.height * (0.5 + 0.5 * Math.cos(part * Math.PI)));
  }
  return height;
}

// ---------- Rover ----------

const WHEEL_RADIUS = 0.5;
const TRAVEL = 0.75;                                   // how far a wheel can move
const GRAVITY = 9.8;
const INERTIA = new Vector3(1.1, 1.35, 0.7);           // how hard the box is to turn, per axis
const MOUNTS = [[1.05, -0.1, 1.4], [-1.05, -0.1, 1.4], [1.05, -0.1, -1.4], [-1.05, -0.1, -1.4]];
const HULL = [[0.9, -0.35, 1.7], [-0.9, -0.35, 1.7], [0.9, -0.35, -1.7], [-0.9, -0.35, -1.7], [0, 1.1, 0]].map(p => new Vector3(...p));
const BODY = new Vector3(1.3, 0.55, 1.9);              // half the size of the box that hits boulders
const TOP_SPEED = 22, BOOST_SPEED = 33, REVERSE_SPEED = 8;
const SPRINGS = {
  soft:  { stiffness: 12, damping: 1.7 },
  stiff: { stiffness: 60, damping: 5 },
};

function newRover() {
  const position = new Vector3(0, groundHeight(0, 0) + 1.3, 0);
  return {
    position, velocity: new Vector3(), rotation: new Quaternion(), spin: new Vector3(),
    // Where to draw it: between the last two physics steps, so that motion is smooth on any screen
    viewPosition: position.clone(), viewRotation: new Quaternion(), oldPosition: position.clone(), oldRotation: new Quaternion(),
    steer: 0, throttle: 0, braking: false,
    speed: 0,                                          // forward speed in metres per second
    grounded: 0,                                       // wheels touching the ground
    jolt: 0,                                           // how rough the ride is right now
    sliding: 0,                                        // sideways speed of the tyres
    wheels: MOUNTS.map(mount => ({ mount: new Vector3(...mount), length: TRAVEL, angle: 0, load: 2.4 })),
  };
}

const UP = new Vector3(0, 1, 0);
const clampNumber = (value, min, max) => Math.max(min, Math.min(max, value));

// Vectors that are used again in every step. Making new ones 120 times a second causes stutter.
const v = Object.fromEntries(['up', 'forward', 'force', 'torque', 'arm', 'point', 'normal', 'push', 'rolling', 'sideways', 'tyre', 'low', 'part'].map(name => [name, new Vector3()]));
const inverse = new Quaternion(), turnStep = new Quaternion();

function speedAt(rover, arm, out) { return out.copy(rover.spin).cross(arm).add(rover.velocity); }
function turnBy(rover, torque, amount) {               // torque becomes turning speed
  inverse.copy(rover.rotation).invert();
  rover.spin.add(torque.applyQuaternion(inverse).divide(INERTIA).applyQuaternion(rover.rotation).multiplyScalar(amount));
}

// input: { drive: -1..1, steer: -1..1 (1 is left), boost: 0..1, brake: true/false }
function stepRover(rover, input, dt, spring = SPRINGS.soft) {
  const { position, velocity, rotation, spin } = rover;
  const boost = Number(input.boost) || 0;
  rover.oldPosition.copy(position);
  rover.oldRotation.copy(rotation);
  v.up.copy(UP).applyQuaternion(rotation);
  v.forward.set(0, 0, 1).applyQuaternion(rotation);
  v.force.set(0, -GRAVITY, 0);                         // everything is per kilogram
  v.torque.set(0, 0, 0);
  rover.speed = velocity.dot(v.forward);
  rover.grounded = 0;
  rover.sliding = 0;

  // The motor needs a moment to build up power, and the front wheels to turn.
  // There is less steering at high speed, or the rover would spin out.
  rover.throttle += (input.drive - rover.throttle) * Math.min(1, dt * (input.drive ? 3.5 : 8));
  const lock = 0.6 / (1 + Math.abs(rover.speed) * 0.075);
  rover.steer += (input.steer * lock - rover.steer) * Math.min(1, dt * 7);
  // Pressing against the driving direction brakes first and then reverses
  rover.braking = Boolean(input.brake) || (Math.abs(input.drive) > 0.1 && rover.speed * input.drive < -1);
  const top = rover.throttle < 0 ? REVERSE_SPEED : TOP_SPEED + (BOOST_SPEED - TOP_SPEED) * boost;
  const power = 2.7 + 1.9 * boost;

  rover.wheels.forEach((wheel, index) => {
    v.arm.copy(wheel.mount).applyQuaternion(rotation);
    const x = position.x + v.arm.x, z = position.z + v.arm.z;
    const distance = (position.y + v.arm.y - groundHeight(x, z) - stoneHeight(x, z)) / Math.max(0.35, v.up.y);
    const compression = TRAVEL + WHEEL_RADIUS - distance;
    const front = index < 2, steer = front ? rover.steer : 0;
    const oldLoad = wheel.load;
    wheel.load = 0;

    if (compression > 0 && v.up.y > 0.1) {
      rover.grounded += 1;
      groundNormal(x, z, v.normal);
      speedAt(rover, v.arm, v.point);

      // 1. The spring and its damper
      let load = spring.stiffness * compression - spring.damping * v.point.dot(v.normal);
      load += Math.max(0, compression - 0.62) * 120;   // rubber stop at the end of the travel
      load = clampNumber(load, 0, 45);
      wheel.load = load;
      v.push.copy(v.normal).multiplyScalar(load);
      v.force.add(v.push);
      v.torque.add(v.part.copy(v.arm).cross(v.push));

      // 2. The tyre: rolls forwards, resists sliding sideways
      v.rolling.set(Math.sin(steer), 0, Math.cos(steer)).applyQuaternion(rotation).projectOnPlane(v.normal).normalize();
      v.sideways.copy(v.normal).cross(v.rolling);
      const rollSpeed = v.point.dot(v.rolling), sideSpeed = v.point.dot(v.sideways);
      let drive;
      if (rover.braking) drive = -clampNumber(rollSpeed * 6, -3.8, 3.8);
      else if (Math.abs(rover.throttle) > 0.05 && input.drive) {
        const part = rollSpeed * Math.sign(rover.throttle) / top;          // the motor gets weaker near top speed
        drive = rover.throttle * power * clampNumber(1 - part * Math.abs(part), -0.6, 1);
      } else drive = -rollSpeed * (Math.abs(rollSpeed) < 3 ? 2.5 : 0.18);   // rolls out, then parks
      const grip = (1.35 * load + 0.4) * (front ? 1 : 1.12);                // more weight on a wheel, more grip
      v.tyre.copy(v.rolling).multiplyScalar(drive).addScaledVector(v.sideways, -sideSpeed * 5).clampLength(0, grip);
      rover.sliding = Math.max(rover.sliding, Math.abs(sideSpeed));
      v.force.add(v.tyre);
      v.torque.add(v.low.copy(v.arm).addScaledVector(v.up, -0.2).cross(v.tyre));
      wheel.angle += (rover.braking && input.brake && Math.abs(rollSpeed) > 6 ? rollSpeed * 0.35 : rollSpeed) / WHEEL_RADIUS * dt;
    } else {
      wheel.angle += (rover.speed + rover.throttle * 6) / WHEEL_RADIUS * dt;   // spins faster in the air
    }
    rover.jolt += Math.abs(wheel.load - oldLoad) * 0.02;
    wheel.length = v.up.y > 0.1 ? clampNumber(distance - WHEEL_RADIUS, 0.08, TRAVEL) : TRAVEL;
  });
  rover.jolt = Math.min(1, rover.jolt * Math.exp(-6 * dt));

  // 3. The body itself must not sink into the ground
  for (const corner of HULL) {
    v.arm.copy(corner).applyQuaternion(rotation);
    const depth = groundHeight(position.x + v.arm.x, position.z + v.arm.z) - (position.y + v.arm.y);
    if (depth <= 0) continue;
    v.push.set(0, clampNumber(depth * 80 - speedAt(rover, v.arm, v.point).y * 4, 0, 90), 0);
    v.force.add(v.push);
    v.torque.add(v.part.copy(v.arm).cross(v.push));
  }

  // 4. A gentle gyro, so that a bad landing rolls back onto its wheels
  v.torque.addScaledVector(v.part.copy(v.up).cross(UP), v.up.y < 0.3 ? 14 : 4);

  velocity.addScaledVector(v.force, dt).multiplyScalar(Math.exp(-0.04 * dt));
  turnBy(rover, v.torque, dt);
  spin.multiplyScalar(Math.exp(-1.5 * dt)).clampLength(0, 7);

  position.addScaledVector(velocity, dt);
  const turn = spin.length() * dt;
  if (turn > 1e-7) rotation.premultiply(turnStep.setFromAxisAngle(v.part.copy(spin).normalize(), turn)).normalize();
}

// The box against round boulders. The push acts where they touch, so a glancing
// hit turns the rover. Returns how hard the hardest hit was.
function hitBoulders(rover) {
  const { position, velocity, rotation, spin } = rover;
  let hardest = 0;
  for (const rock of BOULDERS) {
    const dx = rock.x - position.x, dy = rock.y - position.y, dz = rock.z - position.z, reach = rock.radius + 2.5;
    if (dx * dx + dy * dy + dz * dz > reach * reach) continue;
    inverse.copy(rotation).invert();
    v.point.set(dx, dy, dz).applyQuaternion(inverse);             // the boulder, seen from the rover
    v.arm.copy(v.point).clamp(v.low.copy(BODY).negate(), BODY);   // nearest place on the box
    v.normal.copy(v.arm).sub(v.point);
    const gap = v.normal.length();
    if (gap >= rock.radius) continue;
    if (gap < 0.01) v.normal.set(-dx, 0, -dz).normalize(); else v.normal.divideScalar(gap).applyQuaternion(rotation);
    v.arm.applyQuaternion(rotation);
    position.addScaledVector(v.normal, rock.radius - gap);
    const into = speedAt(rover, v.arm, v.push).dot(v.normal);
    if (into >= 0) continue;
    inverse.copy(rotation).invert();
    v.torque.copy(v.arm).cross(v.normal).applyQuaternion(inverse).divide(INERTIA).applyQuaternion(rotation);
    const push = -1.2 * into / (1 + v.part.copy(v.torque).cross(v.arm).dot(v.normal));
    velocity.addScaledVector(v.normal, push);
    spin.addScaledVector(v.torque, push * 0.7);
    hardest = Math.max(hardest, -into);
  }
  return hardest;
}

function hitRim(rover, dt) {            // the rim gets too loose to climb
  const { position, velocity } = rover, distance = Math.hypot(position.x, position.z), outside = distance - ARENA - 8;
  if (outside <= 0) return;
  const push = Math.min(30, outside * 3) * dt / distance;
  velocity.x -= position.x * push;
  velocity.z -= position.z * push;
}
