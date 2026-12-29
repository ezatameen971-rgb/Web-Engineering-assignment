/*
  physics.js - the ground and the rover's suspension.

  The rover body is one rigid box. Each wheel is a spring: we measure how far the
  wheel is pushed up by the ground and push the body back with
      force = stiffness x compression + damping x compression speed
  Four such pushes at four corners make the body bounce, lean in turns and
  dip when braking. Nothing here is scripted animation.
*/
const { Vector3, Quaternion } = THREE;

// ---------- Ground: one formula gives the height at any place ----------

const ARENA = 150;      // the crater rim starts here, and game.js turns the rover back

function groundHeight(x, z) {
  const rim = (Math.hypot(x, z) - 178) / 15;
  return 2.4 * Math.sin(x * 0.045) * Math.cos(z * 0.04)     // big dunes
    + 1.1 * Math.sin(x * 0.11 + 1) * Math.sin(z * 0.09)     // hills to jump from
    + 0.3 * Math.sin(x * 0.31 + z * 0.2)
    + 0.1 * Math.sin(x * 0.9) * Math.sin(z * 0.85)          // bumps for the springs
    + 8 * Math.exp(-rim * rim);
}

function groundNormal(x, z, out = new Vector3()) {
  const e = 0.3;
  return out.set(
    groundHeight(x - e, z) - groundHeight(x + e, z), 2 * e,
    groundHeight(x, z - e) - groundHeight(x, z + e)).normalize();
}

// ---------- Rover ----------

const WHEEL_RADIUS = 0.5;
const TRAVEL = 0.75;                                   // how far a wheel can move
const GRAVITY = 9.8;
const INERTIA = new Vector3(0.95, 1.15, 0.6);          // how hard the box is to turn, per axis
const MOUNTS = [[1.05, -0.1, 1.4], [-1.05, -0.1, 1.4], [1.05, -0.1, -1.4], [-1.05, -0.1, -1.4]];
const HULL = [[0.9, -0.35, 1.7], [-0.9, -0.35, 1.7], [0.9, -0.35, -1.7], [-0.9, -0.35, -1.7], [0, 1.1, 0]];
const SPRINGS = {
  soft:  { stiffness: 11, damping: 1.3 },
  stiff: { stiffness: 60, damping: 5 },
};

function newRover() {
  return {
    position: new Vector3(0, groundHeight(0, 0) + 2, 0),
    velocity: new Vector3(),
    rotation: new Quaternion(),
    spin: new Vector3(),                               // turning speed around x, y and z
    steer: 0,
    speed: 0,                                          // forward speed
    grounded: 0,                                       // wheels touching the ground
    wheels: MOUNTS.map(mount => ({ mount: new Vector3(...mount), length: TRAVEL, angle: 0, load: 0 })),
  };
}

const UP = new Vector3(0, 1, 0);

// input: { drive: -1..1, steer: -1..1 (1 is left), boost: true/false }
function stepRover(rover, input, dt, spring = SPRINGS.soft) {
  const { position, velocity, rotation, spin } = rover;
  const up = UP.clone().applyQuaternion(rotation);
  const forward = new Vector3(0, 0, 1).applyQuaternion(rotation);
  const force = new Vector3(0, -GRAVITY, 0);           // everything is per kilogram
  const torque = new Vector3();
  rover.speed = velocity.dot(forward);
  rover.grounded = 0;

  // Less steering at high speed, or the rover would spin out
  const lock = 0.6 / (1 + Math.abs(rover.speed) * 0.07);
  rover.steer += (input.steer * lock - rover.steer) * Math.min(1, dt * 8);

  const pushAt = (arm, push) => { force.add(push); torque.add(arm.clone().cross(push)); };
  const speedAt = arm => velocity.clone().add(spin.clone().cross(arm));

  rover.wheels.forEach((wheel, index) => {
    const arm = wheel.mount.clone().applyQuaternion(rotation);
    const x = position.x + arm.x, z = position.z + arm.z;
    const distance = (position.y + arm.y - groundHeight(x, z)) / Math.max(0.35, up.y);
    const compression = TRAVEL + WHEEL_RADIUS - distance;
    const steer = index < 2 ? rover.steer : 0;         // the first two wheels are in front
    wheel.load = 0;

    if (compression > 0 && up.y > 0.1) {
      rover.grounded += 1;
      const normal = groundNormal(x, z);
      const pointSpeed = speedAt(arm);

      // 1. The spring and its damper
      let load = spring.stiffness * compression - spring.damping * pointSpeed.dot(normal);
      load += Math.max(0, compression - 0.62) * 120;   // rubber stop at the end of the travel
      load = Math.max(0, Math.min(load, 45));
      wheel.load = load;
      const push = normal.clone().multiplyScalar(load);

      // 2. The tyre: rolls forwards, resists sliding sideways
      const rolling = new Vector3(Math.sin(steer), 0, Math.cos(steer)).applyQuaternion(rotation).projectOnPlane(normal).normalize();
      const sideways = normal.clone().cross(rolling);
      const rollSpeed = pointSpeed.dot(rolling);
      const topSpeed = input.boost ? 34 : 22;
      let drive = input.drive ? input.drive * (input.boost ? 7 : 4.5) : -rollSpeed * (Math.abs(rollSpeed) < 3 ? 2.5 : 0.25);   // rolls out, then parks
      if (input.drive && rollSpeed * input.drive > topSpeed * (input.drive < 0 ? 0.4 : 1)) drive = 0;
      if (input.drive * rollSpeed < 0) drive *= 1.8;   // braking is stronger than driving
      const slide = -pointSpeed.dot(sideways) * 5;
      const grip = 1.5 * load + 0.4;                   // more weight on a wheel, more grip
      const tyre = rolling.multiplyScalar(drive).addScaledVector(sideways, slide).clampLength(0, grip);
      force.add(push).add(tyre);
      torque.add(arm.clone().cross(push));
      torque.add(arm.clone().addScaledVector(up, -0.2).cross(tyre));
      wheel.angle += rollSpeed / WHEEL_RADIUS * dt;
    } else {
      wheel.angle += rover.speed / WHEEL_RADIUS * dt;
    }
    const target = Math.max(0.08, Math.min(TRAVEL, distance - WHEEL_RADIUS));
    wheel.length = up.y > 0.1 ? target : TRAVEL;
  });

  // 3. The body itself must not sink into the ground
  for (const corner of HULL) {
    const arm = new Vector3(...corner).applyQuaternion(rotation);
    const depth = groundHeight(position.x + arm.x, position.z + arm.z) - (position.y + arm.y);
    if (depth > 0) pushAt(arm, UP.clone().multiplyScalar(Math.max(0, Math.min(90, depth * 80 - speedAt(arm).y * 4))));
  }

  // 4. A gentle gyro, so that a bad landing rolls back onto its wheels
  torque.addScaledVector(up.clone().cross(UP), up.y < 0.3 ? 14 : 4);

  velocity.addScaledVector(force, dt);
  velocity.multiplyScalar(Math.exp(-0.05 * dt));
  const inverse = rotation.clone().invert();
  spin.add(torque.applyQuaternion(inverse).divide(INERTIA).applyQuaternion(rotation).multiplyScalar(dt));
  spin.multiplyScalar(Math.exp(-1.4 * dt)).clampLength(0, 7);

  position.addScaledVector(velocity, dt);
  const turn = spin.length() * dt;
  if (turn > 1e-7) rotation.premultiply(new Quaternion().setFromAxisAngle(spin.clone().normalize(), turn)).normalize();
}
