/*
  graphics.js - places and draws everything. It reads the game state and never changes it.

  HDR           the picture is stored with brightness above 1, POST_SHADER turns it into screen colours
  Motion blur   each pixel is blurred along the way it moved since the last frame
  Haze          far things take the colour of the sky, more towards the sun
  Instancing    thousands of objects, one draw call for each kind and area
  Visibility    areas behind the camera or too far away are not drawn at all
*/
const DETAIL = {        // what each graphics setting costs
  low:    { pixels: 1,    shadow: 1024, samples: 0, wind: 160,  pebbles: 60,  far: 0 },
  medium: { pixels: 1.35, shadow: 1024, samples: 2, wind: 420,  pebbles: 95,  far: 1 },
  high:   { pixels: 1.75, shadow: 2048, samples: 4, wind: 1000, pebbles: 150, far: 1 },
};
const TRACKS = 900, DUST = 260, SPARKS = 420;

function makeGraphics() {
  const renderer = new THREE.WebGLRenderer({ canvas, powerPreference: 'high-performance' });
  if (!renderer.capabilities.isWebGL2 || !renderer.extensions.get('EXT_color_buffer_float')) throw new Error('WebGL 2 with float colours is needed');
  renderer.shadowMap.enabled = true;
  renderer.info.autoReset = false;               // we count all draw calls of a frame

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(62, 1, 0.3, 900);

  // ---------- Light: sky, sun and one lamp for flashes ----------
  const sunDirection = new Vector3(-0.6, 0.34, 0.66).normalize();
  const sky = makeSky(sunDirection);
  scene.add(sky);
  const skyOnly = new THREE.Scene();              // the sky is rendered to a small map that lights every object
  skyOnly.add(makeSky(sunDirection, true));
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(skyOnly, 0.02).texture;
  pmrem.dispose();

  const sun = new THREE.DirectionalLight(0xffd0a4, 2.3);
  sun.castShadow = true;
  Object.assign(sun.shadow.camera, { left: -36, right: 36, top: 36, bottom: -36, near: 1, far: 220 });
  sun.shadow.normalBias = 0.06;
  sun.shadow.bias = -0.0004;
  const flash = new THREE.PointLight(0x7affdc, 0, 60, 1.6);
  scene.add(sun, sun.target, flash);

  function setShadows(soft) {
    renderer.shadowMap.type = soft ? THREE.PCFShadowMap : THREE.BasicShadowMap;
    sun.shadow.radius = soft ? 2.6 : 0;
    scene.traverse(object => { if (object.material) object.material.needsUpdate = true; });
  }

  scene.add(makeGround(sandSurface()), makeMountains());

  // ---------- Instancing ----------
  const dummy = new THREE.Object3D(), tint = new THREE.Color(), zero = new Vector3();
  const glow = strength => new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 1, 1).multiplyScalar(strength) });

  function makeInstances(geometry, material, count, shadow = true) {
    const mesh = new THREE.InstancedMesh(geometry, material, count);
    mesh.setColorAt(0, new THREE.Color(1, 1, 1));       // creates the colour list
    mesh.castShadow = mesh.receiveShadow = shadow;
    mesh.frustumCulled = false;
    mesh.count = 0;
    scene.add(mesh);
    return mesh;
  }
  function place(mesh, index, x, y, z, scale, color) {   // uses dummy.quaternion for the rotation
    dummy.position.set(x, y, z);
    if (Array.isArray(scale)) dummy.scale.set(...scale); else dummy.scale.setScalar(scale);
    dummy.updateMatrix();
    mesh.setMatrixAt(index, dummy.matrix);
    if (color !== undefined) mesh.setColorAt(index, tint.set(color));
  }
  function finish(mesh, count) {
    mesh.count = count;
    mesh.instanceMatrix.needsUpdate = true;
    mesh.instanceColor.needsUpdate = true;
  }

  // Scenery is sorted into square areas. Each area is one object that can be hidden.
  const areas = [], AREA = 70;
  function scatter(geometry, material, things, far, shadow = true) {
    const groups = new Map();
    for (const thing of things) {
      const key = `${Math.floor(thing.x / AREA)},${Math.floor(thing.z / AREA)}`;
      groups.set(key, [...(groups.get(key) ?? []), thing]);
    }
    for (const group of groups.values()) {
      const shape = new THREE.BufferGeometry();          // shares the points, but knows how large its area is
      shape.index = geometry.index;
      Object.assign(shape.attributes, geometry.attributes);
      const x = (Math.floor(group[0].x / AREA) + 0.5) * AREA, z = (Math.floor(group[0].z / AREA) + 0.5) * AREA;
      shape.boundingSphere = new THREE.Sphere(new Vector3(x, 2, z), AREA * 0.75);
      const mesh = makeInstances(shape, material, group.length, shadow);
      group.forEach((t, i) => { dummy.rotation.set(t.rx ?? 0, t.ry ?? 0, t.rz ?? 0); place(mesh, i, t.x, t.y, t.z, t.scale, t.color); });
      finish(mesh, group.length);
      mesh.frustumCulled = true;
      areas.push({ mesh, x, z, far, shadow });
    }
  }
  const rockSkin = rockSurface();
  const rockMaterial = new THREE.MeshStandardMaterial({ roughness: 0.9, ...rockSkin, normalScale: new THREE.Vector2(1.3, 1.3) });
  const pebbleMaterial = new THREE.MeshStandardMaterial({ roughness: 0.95 });
  const crystalMaterial = new THREE.MeshPhysicalMaterial({ roughness: 0.12, clearcoat: 1, flatShading: true, emissive: 0x2fd6b4, emissiveIntensity: 0.55 });
  const metal = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, metalness: 0.75 });
  const spot = () => { const a = seeded() * Math.PI * 2, r = Math.sqrt(seeded()) * 200; return [Math.cos(a) * r, Math.sin(a) * r]; };
  const tones = [0xa5654c, 0x8a5145, 0x74484a, 0xb87a58];

  scatter(rockGeometry(7, 0.3, 0.75), pebbleMaterial, Array.from({ length: 3000 }, (_, i) => {
    const [x, z] = spot(), size = 0.05 + seeded() ** 4 * 0.42;
    return { x, z, y: groundHeight(x, z) + size * 0.25, rx: seeded(), ry: seeded() * 6, rz: seeded(), scale: size, color: tones[i % 4] };
  }), 'pebbles');
  scatter(rockGeometry(14, 0.22), rockMaterial, STONES.map((s, i) => ({ x: s.x, z: s.z, y: groundHeight(s.x, s.z) - 0.05, ry: s.turn, scale: [s.radius, s.height + 0.09, s.radius], color: tones[i % 4] })), 170);
  scatter(rockGeometry(30, 0.2), rockMaterial, BOULDERS.map((r, i) => ({ x: r.x, z: r.z, y: r.y, rx: r.turn, ry: r.turn * 2, scale: r.radius * 1.06, color: tones[i % 3] })), 400);
  scatter(debrisGeometry(), metal, Array.from({ length: 70 }, () => {
    const [x, z] = spot(), size = 0.4 + seeded() * 0.9;
    return { x, z, y: groundHeight(x, z) - 0.05, rx: (seeded() - 0.5) * 0.7, ry: seeded() * 6, rz: (seeded() - 0.5) * 0.7, scale: size, color: 0xffffff };
  }), 120);
  const crystals = [];
  for (let i = 0; i < 60; i++) {                         // five crystals in every cluster
    const [cx, cz] = spot();
    for (let k = 0; k < 5; k++) {
      const x = cx + (seeded() - 0.5) * 2.2, z = cz + (seeded() - 0.5) * 2.2, size = 0.3 + seeded() * 0.7;
      crystals.push({ x, z, y: groundHeight(x, z) + size * 0.7, rx: (seeded() - 0.5) * 0.9, ry: seeded() * 6, rz: (seeded() - 0.5) * 0.9, scale: size, color: 0x3fa595 });
    }
  }
  scatter(new THREE.ConeGeometry(0.45, 2.4, 6), crystalMaterial, crystals, 230);

  // Things that move get new positions every frame, still one draw call for each kind
  const beetleShape = beetleGeometry();
  const mood = new THREE.InstancedBufferAttribute(new Float32Array(90 * 3), 3).setUsage(THREE.DynamicDrawUsage);   // steps, crouching, glow
  beetleShape.setAttribute('mood', mood);
  const beetles = makeInstances(beetleShape, beetleMaterial(), 90);
  const shots = makeInstances(new THREE.CapsuleGeometry(0.09, 1.5, 3, 6).rotateX(Math.PI / 2), glow(5), 90, false);
  const orbs = makeInstances(new THREE.SphereGeometry(0.42, 12, 8), glow(3.5), 160, false);
  const sparks = makeInstances(new THREE.TetrahedronGeometry(0.2), glow(1), SPARKS, false);
  const pods = makeInstances(new THREE.OctahedronGeometry(0.8), new THREE.MeshPhysicalMaterial({ roughness: 0.15, clearcoat: 1, emissive: 0xffffff, emissiveIntensity: 0.35 }), 12);
  const bars = makeInstances(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ depthTest: true }), 180, false);
  const dust = makeDust(DUST), wind = makeWind(1000), dome = makeDome();
  scene.add(dust, wind, dome);

  // Tyre tracks: flat pieces on the sand. The oldest piece is used again for the newest.
  const tracks = makeInstances(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), trackMaterial(), TRACKS, false);
  tracks.receiveShadow = true;
  let trackIndex = 0;
  const lastTrack = [null, null];

  // ---------- Rover ----------
  const wheelMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, metalness: 0.05 });
  const rover = makeRoverModel(wheelMaterial);
  scene.add(rover.body, ...rover.wheels, ...rover.struts);

  // ---------- HDR picture, then one finishing pass ----------
  const target = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
  target.depthTexture = new THREE.DepthTexture(4, 4, THREE.UnsignedIntType);
  const uniforms = {
    picture: { value: target.texture }, depth: { value: target.depthTexture },
    toWorld: { value: new THREE.Matrix4() }, before: { value: new THREE.Matrix4() },
    roverInverse: { value: new THREE.Matrix4() }, roverBefore: { value: new THREE.Matrix4() },
    eye: { value: camera.position }, sun: { value: sunDirection },
    blur: { value: 0 }, focus: { value: 0 }, hurt: { value: 0 }, aspect: { value: 1 }, nova: { value: 0 },
  };
  const post = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
    uniforms, depthTest: false, depthWrite: false, toneMapped: false,
    vertexShader: 'varying vec2 at; void main() { at = uv; gl_Position = vec4(position.xy, 0., 1.); }',
    fragmentShader: POST_SHADER,
  }));
  post.frustumCulled = false;
  const postScene = new THREE.Scene(), postCamera = new THREE.Camera();
  postScene.add(post);

  let quality = 1, detail = DETAIL.high;
  function resize() {
    const width = canvas.clientWidth || 1, height = canvas.clientHeight || 1;
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, detail.pixels) * quality);
    renderer.setSize(width, height, false);
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    target.setSize(size.x, size.y);
    camera.aspect = uniforms.aspect.value = width / height;
  }
  function setDetail(name) {
    detail = DETAIL[name] ?? DETAIL.high;
    quality = 1;
    sun.shadow.mapSize.set(detail.shadow, detail.shadow);
    sun.shadow.map?.dispose();
    sun.shadow.map = null;
    target.samples = detail.samples;
    target.dispose();
    wind.geometry.setDrawRange(0, detail.wind);
    resize();
  }

  // ---------- Camera ----------
  const eye = { yaw: 0, distance: 9.5, fov: 62, height: 0, cinema: 0, foeYaw: 0, lift: 0, ready: false };
  const focusPoint = new Vector3(), direction = new Vector3(), goal = new Vector3(), lookAt = new Vector3(), ahead = new Vector3();
  const angleTo = (from, to) => Math.atan2(Math.sin(to - from), Math.cos(to - from));
  const ease = (rate, dt) => eye.ready ? 1 - Math.exp(-rate * dt) : 1;

  function moveCamera(state, dt) {
    const { viewPosition: position, viewRotation: rotation, speed, jolt } = state.rover;
    ahead.set(0, 0, 1).applyQuaternion(rotation);
    const roverYaw = Math.atan2(ahead.x, ahead.z);
    eye.yaw += angleTo(eye.yaw, roverYaw) * ease(3.6, dt);

    // The player's own view, which goes back behind the rover after a moment
    if (cameraTurn.id === null) cameraTurn.idle += dt;
    if (cameraTurn.idle > 1.3) {
      const back = Math.exp(-2.6 * dt);
      cameraTurn.yaw = angleTo(0, cameraTurn.yaw) * back;
      cameraTurn.pitch *= back;
    }

    // When a wave arrives, look a little towards the nearest beetle
    eye.cinema += ((state.cinema > 0 && cameraTurn.idle > 1 ? 1 : 0) - eye.cinema) * ease(3, dt);
    const foe = state.cinema > 0 ? nearestBeetle(state) : null;
    if (foe) eye.foeYaw = clamp(angleTo(eye.yaw, Math.atan2(foe.x - position.x, foe.z - position.z)), -0.7, 0.7);
    const yaw = eye.yaw + cameraTurn.yaw + eye.foeYaw * eye.cinema * 0.55;
    const pitch = 0.25 + cameraTurn.pitch + eye.cinema * 0.05;

    const quick = Math.min(1, Math.abs(speed) / 33);
    const wantDistance = 10.2 + quick * 2.2 + state.boost * 1.1 - eye.cinema * 1.2;
    eye.height += (position.y - eye.height) * ease(7, dt);              // softer than the rover's own bouncing
    focusPoint.set(position.x, eye.height + 1.5, position.z);
    direction.set(-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch));

    // Come closer if a boulder is in the way
    let free = wantDistance;
    for (const rock of BOULDERS) {
      goal.set(rock.x, rock.y, rock.z).sub(focusPoint);
      const along = goal.dot(direction), reach = rock.radius * 1.15 + 0.6, miss = goal.lengthSq() - along * along;
      if (along > 0 && miss < reach * reach) free = Math.min(free, Math.max(3, along - Math.sqrt(reach * reach - miss)));
    }
    eye.distance += (free - eye.distance) * ease(free < eye.distance ? 14 : 2.5, dt);
    goal.copy(focusPoint).addScaledVector(direction, eye.distance);
    let lift = 0;                                                          // and never go below the sand
    for (const part of [0.5, 0.75, 1]) {
      const x = focusPoint.x + (goal.x - focusPoint.x) * part, z = focusPoint.z + (goal.z - focusPoint.z) * part;
      lift = Math.max(lift, (groundHeight(x, z) + 1.1 - (focusPoint.y + (goal.y - focusPoint.y) * part)) / part);
    }
    eye.lift += (lift - eye.lift) * ease(lift > eye.lift ? 16 : 3, dt);
    goal.y += Math.max(eye.lift, groundHeight(goal.x, goal.z) + 0.7 - goal.y);
    for (const rock of BOULDERS) {                                         // squeezed against a boulder: slide around it
      ahead.set(goal.x - rock.x, goal.y - rock.y, goal.z - rock.z);
      const room = rock.radius * 1.15 + 0.4, gap = ahead.length();
      if (gap < room) goal.addScaledVector(ahead, (room - gap) / (gap || 1));
    }
    camera.position.copy(goal);

    lookAt.copy(focusPoint);
    lookAt.x += Math.sin(yaw) * 9;
    lookAt.z += Math.cos(yaw) * 9;
    lookAt.y += -0.5 - cameraTurn.pitch * 5;
    camera.lookAt(lookAt);
    if (!calm) {
      const rough = jolt * Math.min(1, quick * 2) * 0.05 + state.shake * 0.12 + state.boost * 0.012, t = state.time;
      camera.position.y += Math.sin(t * 37) * rough;
      camera.position.x += Math.sin(t * 29 + 1) * rough * 0.7;
      camera.rotateZ(Math.sin(t * 23) * rough * 0.12 - state.rover.steer * quick * 0.06);
    }
    const wantFov = options.fov + (camera.aspect < 1 ? 14 : 0) + quick * 5 + state.boost * 7 - eye.cinema * 7;
    eye.fov += (wantFov - eye.fov) * ease(4, dt);
    camera.fov = eye.fov;
    camera.updateProjectionMatrix();
    eye.ready = true;
  }

  // ---------- One frame ----------
  const viewProjection = new THREE.Matrix4();
  function draw(state, dt) {
    if (dt > 0 || !eye.ready) moveCamera(state, dt);
    const position = state.rover.viewPosition;
    drawRover(state);
    addTracks(state);
    drawSwarm(state);
    drawDust(state);

    for (const area of areas) {                          // hide what is far away
      const distance = Math.hypot(area.x - camera.position.x, area.z - camera.position.z) - AREA * 0.7;
      area.mesh.visible = distance < (area.far === 'pebbles' ? detail.pebbles : area.far);
      area.mesh.castShadow = area.shadow && Math.hypot(area.x - position.x, area.z - position.z) < 45 + AREA * 0.7 && (area.far !== 'pebbles' || detail.far > 0);
    }

    // The shadow area follows the rover in whole steps, so that edges do not shimmer
    const step = 72 / detail.shadow * 8;
    sun.target.position.set(Math.round(position.x / step) * step, 0, Math.round(position.z / step) * step);
    sun.position.copy(sun.target.position).addScaledVector(sunDirection, 110);
    sky.position.copy(camera.position);
    sky.material.uniforms.time.value = state.time;
    wind.material.uniforms.time.value = state.time;
    wind.material.uniforms.eye.value.copy(camera.position);
    wind.material.uniforms.scale.value = dust.material.uniforms.scale.value = target.height / (2 * Math.tan(camera.fov * Math.PI / 360));

    camera.updateMatrixWorld();
    viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    uniforms.toWorld.value.copy(viewProjection).invert();
    uniforms.roverInverse.value.copy(rover.body.matrixWorld).invert();
    // Blur as a 1/60 second exposure would, whatever the frame rate is
    uniforms.blur.value = options.blur && dt > 0 ? Math.min(1.4, 1 / 60 / dt) : 0;
    uniforms.focus.value = options.focus ? 1 : 0;
    uniforms.hurt.value = state.hurt;
    uniforms.nova.value = state.ring > 0 ? Math.max(0, 1 - state.ring / 25) : 0;

    renderer.info.reset();
    renderer.setRenderTarget(target);
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
    renderer.render(postScene, postCamera);
    uniforms.before.value.copy(viewProjection);          // remembered for the next frame
    uniforms.roverBefore.value.copy(rover.body.matrixWorld);
  }

  const down = new Vector3(), topPoint = new Vector3(), inside = new Vector3(), turned = new Quaternion(), sideAxis = new Vector3(1, 0, 0), frontAxis = new Vector3(0, 0, 1);
  function drawRover(state) {
    const { viewPosition: position, viewRotation: rotation, wheels, steer, braking } = state.rover, shown = state.health > 0;
    rover.body.visible = shown;
    rover.body.position.copy(position);
    rover.body.quaternion.copy(rotation);
    rover.turret.rotation.y = state.turret;
    rover.brakeLamp.color.setRGB(...(braking ? [9, 0.5, 0.3] : [0.35, 0.02, 0.02]));
    for (const flame of rover.flames) {
      flame.visible = state.boost > 0.03;
      flame.scale.set(0.6 + state.boost * 0.6, 0.6 + state.boost * 0.6, state.boost * (1.5 + Math.sin(state.time * 70) * 0.25));
    }
    down.set(0, -1, 0).applyQuaternion(rotation);
    wheels.forEach((wheel, i) => {
      const model = rover.wheels[i], strut = rover.struts[i];
      topPoint.copy(wheel.mount).applyQuaternion(rotation).add(position);
      model.position.copy(topPoint).addScaledVector(down, wheel.length);
      model.quaternion.copy(rotation).multiply(turned.setFromAxisAngle(UP, i < 2 ? steer : 0)).multiply(turned.setFromAxisAngle(sideAxis, wheel.angle));
      // The spring is as long as the space between body and wheel
      inside.set(Math.sign(wheel.mount.x) * -0.32, 0.4, 0).applyQuaternion(rotation);
      strut.position.copy(topPoint).add(inside);
      strut.quaternion.copy(rotation);
      strut.scale.set(1, wheel.length + 0.4, 1);
      model.visible = strut.visible = shown;
    });
    rover.body.updateMatrixWorld(true);

    dome.visible = state.ring > 0;
    dome.position.copy(position);
    dome.scale.set(state.ring || 1, Math.min(18, (state.ring || 1) * 0.6), state.ring || 1);
    dome.material.uniforms.power.value = Math.max(0, 1 - state.ring / 62);
    flash.position.set(position.x, position.y + 3, position.z);
    flash.intensity = state.ring > 0 ? 5 * Math.max(0, 1 - state.ring / 55) : state.novaWind > 0 ? (1 - state.novaWind / 0.4) * 2 : 0;
  }

  const normal = new Vector3(), from = new Vector3(), basis = new THREE.Matrix4(), xAxis = new Vector3(), zAxis = new Vector3();
  function addTracks(state) {
    if (state.time < 0.05) { finish(tracks, 0); trackIndex = 0; lastTrack.fill(null); return; }
    [2, 3].forEach((number, i) => {
      const wheel = state.rover.wheels[number];
      topPoint.copy(wheel.mount).applyQuaternion(state.rover.rotation).add(state.rover.position);
      const last = lastTrack[i];
      if (!wheel.load) { lastTrack[i] = null; return; }                    // no track while in the air
      if (!last) { lastTrack[i] = { x: topPoint.x, z: topPoint.z }; return; }
      const dx = topPoint.x - last.x, dz = topPoint.z - last.z, length = Math.hypot(dx, dz);
      if (length < 0.55) return;
      if (length < 4) {
        const x = last.x + dx / 2, z = last.z + dz / 2;
        groundNormal(x, z, normal);
        zAxis.set(dx, 0, dz).projectOnPlane(normal).normalize();
        xAxis.crossVectors(normal, zAxis);
        dummy.quaternion.setFromRotationMatrix(basis.makeBasis(xAxis, normal, zAxis));
        place(tracks, trackIndex % TRACKS, x, groundHeight(x, z) + 0.035, z, [0.5, 1, length * 1.06], 0xffffff);
        trackIndex += 1;
        finish(tracks, Math.min(trackIndex, TRACKS));
      }
      lastTrack[i] = { x: topPoint.x, z: topPoint.z };
    });
  }

  function drawSwarm(state) {
    let barCount = 0;
    const count = Math.min(90, state.beetles.length);
    for (let i = 0; i < count; i++) {
      const beetle = state.beetles[i], kind = BEETLES[beetle.type], ground = groundHeight(beetle.x, beetle.z);
      const dying = beetle.hp <= 0 ? 1 - beetle.dead / DYING : 0;           // 0 alive, up to 1 gone
      const rise = clamp(beetle.age * 1.5, 0, 1);                            // digs itself out of the sand
      groundNormal(beetle.x, beetle.z, normal);
      dummy.quaternion.setFromUnitVectors(UP, normal).multiply(turned.setFromAxisAngle(UP, beetle.heading));
      dummy.quaternion.multiply(turned.setFromAxisAngle(frontAxis, dying ? Math.min(1, dying * 2.2) * Math.PI * beetle.side : Math.sin(beetle.walk) * 0.05));
      if (beetle.lift > 0) dummy.quaternion.multiply(turned.setFromAxisAngle(sideAxis, -beetle.lift * 0.15));
      const height = dying ? Math.sin(Math.min(1, dying * 2) * Math.PI) * 1.6 * kind.size + kind.size * (dying < 0.5 ? dying * 2.4 : 1.2 - (dying - 0.5) * 4) : beetle.lift - (1 - rise) * 2.2 * kind.size;
      place(beetles, i, beetle.x, ground + height, beetle.z, kind.size, COLORS[beetle.type]);
      if (beetle.flash > 0) beetles.setColorAt(i, tint.setRGB(1.6, 1.3, 1.2));
      mood.setXYZ(i, beetle.walk, beetle.crouch, beetle.hp > 0 ? beetle.crouch : 0);

      if (beetle.hp <= 0 || beetle.hp >= beetle.maxHp || kind.style === 'boss' || barCount > 176) continue;
      const part = beetle.hp / beetle.maxHp, wide = 1.7, y = ground + beetle.lift + kind.size * 2.3;
      dummy.quaternion.copy(camera.quaternion);
      place(bars, barCount++, beetle.x, y, beetle.z, [wide + 0.12, 0.26, 1], 0x06252d);
      from.set(-(1 - part) * wide / 2, 0, 0.03).applyQuaternion(camera.quaternion);
      place(bars, barCount++, beetle.x + from.x, y + from.y, beetle.z + from.z, [wide * part, 0.15, 1], 0xff7a62);
    }
    finish(beetles, count);
    mood.needsUpdate = true;
    finish(bars, barCount);

    const fill = (mesh, list, each) => { const n = Math.min(list.length, mesh.instanceMatrix.count); for (let i = 0; i < n; i++) each(list[i], i); finish(mesh, n); };
    fill(shots, state.shots, (s, i) => { dummy.quaternion.setFromUnitVectors(frontAxis, from.set(s.vx, s.vy, s.vz).normalize()); place(shots, i, s.x, s.y, s.z, 1, COLORS.crystal); });
    dummy.quaternion.identity();
    fill(orbs, state.orbs, (o, i) => place(orbs, i, o.x, o.y, o.z, 1 + Math.sin(state.time * 20 + i) * 0.12, 0xff2f6a));
    fill(sparks, state.sparks, (s, i) => {
      dummy.rotation.set(s.life * 9, s.life * 7, 0);
      place(sparks, i, s.x, s.y, s.z, s.size * Math.min(1, s.life * 2.5), s.color);
      if (s.bright) sparks.setColorAt(i, tint.multiplyScalar(4));
    });
    dummy.rotation.set(0, state.time * 2, 0);
    fill(pods, state.pods, (p, i) => place(pods, i, p.x, groundHeight(p.x, p.z) + 1.5 + Math.sin(state.time * 3) * 0.2, p.z, 1, PODS[p.kind].color));
  }

  function drawDust(state) {
    const { position, look } = dust.geometry.attributes, count = Math.min(DUST, state.dust.length);
    for (let i = 0; i < count; i++) {
      const puff = state.dust[i], age = 1 - puff.life / puff.total;
      position.setXYZ(i, puff.x, puff.y, puff.z);
      look.setXY(i, puff.size * (0.5 + age * 1.6), puff.alpha * Math.min(1, age * 8) * (1 - age));
    }
    position.needsUpdate = look.needsUpdate = true;
    dust.geometry.setDrawRange(0, count);
  }

  // Prepare every shader now, so that the first Nova or boost does not stutter
  function warmUp() {
    dome.visible = true;
    for (const flame of rover.flames) flame.visible = true;
    renderer.compile(scene, camera);
    dome.visible = false;
  }

  return {
    draw, look: moveCamera, resize, setShadows, setDetail, warmUp, camera,
    setQuality(value) { quality = value; resize(); },
    getQuality: () => quality,
    restart() { eye.ready = false; Object.assign(cameraTurn, { yaw: 0, pitch: 0, idle: 9 }); },
    stats() {
      let shown = 0, all = 0;
      for (const { mesh } of areas) { all += mesh.count; if (mesh.visible) shown += mesh.count; }
      return { all, shown, calls: renderer.info.render.calls, triangles: renderer.info.render.triangles };
    },
  };
}

function nearestBeetle(state) {
  const { position } = state.rover;
  let best = null, least = Infinity;
  for (const beetle of state.beetles) {
    if (beetle.hp <= 0) continue;
    const distance = Math.hypot(beetle.x - position.x, beetle.z - position.z) - (beetle.type === 'boss' ? 100 : 0);
    if (distance < least) { least = distance; best = beetle; }
  }
  return best;
}

// ---------- Materials with a small addition of our own ----------

// The legs step, the body crouches and the shell glows. The graphics chip moves the points.
function beetleMaterial() {
  const material = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.38, clearcoat: 0.6, clearcoatRoughness: 0.3 });
  material.onBeforeCompile = shader => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float leg; attribute vec3 mood; varying float warn;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        warn = mood.z;
        if (leg > .5) {
          float reach = clamp((abs(position.x) - .75) / .7, 0., 1.), turn = mood.x + leg;
          transformed.z += cos(turn) * .3 * reach;
          transformed.y += max(0., sin(turn)) * .34 * reach;
        } else {
          transformed.y -= mood.y * .32;
          transformed.z -= mood.y * .22;
        }`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float warn;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vec3(2.4, .35, .12) * warn * warn;');
  };
  return material;
}

function trackMaterial() {              // darker, pressed sand with the pattern of the tyre
  const size = 64, data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const u = Math.abs(x / size - 0.5) * 2, v2 = y / size, pattern = (v2 * 4 + u * 0.8) % 1 < 0.55 ? 1 : 0.45;
    data.set([70, 36, 25, 255 * 0.62 * pattern * clamp((1 - u) * 5, 0, 1)], (y * size + x) * 4);
  }
  const map = new THREE.DataTexture(data, size, size);
  Object.assign(map, { magFilter: THREE.LinearFilter, minFilter: THREE.LinearMipmapLinearFilter, generateMipmaps: true, anisotropy: 4, encoding: THREE.sRGBEncoding, needsUpdate: true });
  return new THREE.MeshStandardMaterial({ map, transparent: true, depthWrite: false, roughness: 1, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
}

// ---------- Finishing pass ----------

const POST_SHADER = `
  varying vec2 at;
  uniform sampler2D picture; uniform highp sampler2D depth;
  uniform highp mat4 toWorld, before, roverInverse, roverBefore;
  uniform highp vec3 eye; uniform vec3 sun;
  uniform float blur, focus, hurt, aspect, nova;

  vec3 filmic(vec3 x) { return clamp(x * (2.51 * x + .03) / (x * (2.43 * x + .59) + .14), 0., 1.); }

  void main() {
    // Where in the world is this pixel?
    highp float z = texture2D(depth, at).x;
    highp vec4 world = toWorld * vec4(vec3(at, z) * 2. - 1., 1.);
    world /= world.w;
    highp vec3 way = world.xyz - eye;
    float far = length(way);

    // Motion blur. If it is on the rover, it moved with the rover. Otherwise only the camera moved.
    highp vec4 local = roverInverse * world;
    bool onRover = all(lessThan(abs(local.xyz - vec3(0., .25, 0.)), vec3(1.6, 1.4, 2.6)));
    highp vec4 old = before * (onRover ? roverBefore * local : world);
    vec2 path = (at - (old.xy / old.w * .5 + .5)) * blur * .7;
    path *= min(1., .04 / max(length(path), 1e-5));
    vec3 c = textureLod(picture, at, 0.).rgb;
    float total = 1.;
    if (dot(path, path) > 1e-7) for (int i = 0; i < 8; i++) {
      vec2 p = at + path * (float(i) / 7. - .5);
      // Skip things in front, or the rover would smear over the ground behind it
      float behind = 1. - step(texture2D(depth, p).x, z - (1. - z) * .35);
      c += min(textureLod(picture, p, 0.).rgb, vec3(20.)) * behind;
      total += behind;
    }
    c = min(c / total, vec3(40.));

    // Depth of field: only the far distance becomes a little soft
    float soft = focus * smoothstep(110., 330., far) * step(z, .99999);
    if (soft > 0.) {
      vec3 sum = c; float n = 1.;
      for (int i = 0; i < 6; i++) {
        float a = float(i) * 1.047;
        vec2 p = at + vec2(cos(a) / aspect, sin(a)) * .0022 * soft;
        float behind = 1. - step(texture2D(depth, p).x, z - (1. - z) * .5);
        sum += min(textureLod(picture, p, 1.).rgb, vec3(8.)) * behind; n += behind;
      }
      c = sum / n;
    }

    // Haze: the air between here and there, brighter towards the sun and thicker near the ground
    if (z < .99999) {
      float s = max(dot(way / far, sun), 0.);
      float haze = (1. - exp(-pow(far / 400., 1.5))) * exp(-max(world.y - 6., 0.) * .012);
      c = mix(c, ${HORIZON} * (.92 + pow(s, 8.) * 1.5), haze);
    }

    // Glow around anything brighter than white, read from the small copies of the picture
    vec3 light = vec3(0.);
    for (int i = 0; i < 8; i++) {
      float a = float(i) * .7854;
      vec2 o = vec2(cos(a) / aspect, sin(a));
      light += max(min(textureLod(picture, at + o * .008, 3.).rgb, 12.) - 1.2, 0.) * .5;
      light += max(min(textureLod(picture, at + o * .028, 5.).rgb, 12.) - 1.1, 0.) * .5;
    }
    c += light / 8. * .3 + vec3(.3, 1., .8) * nova * nova * .22;

    vec2 e = at - .5;
    c *= 1. - dot(e, e) * .45;
    c = mix(c, vec3(1., .06, .08), hurt * smoothstep(.1, .5, dot(e, e)) * .7);
    c = filmic(c * .85);
    c = mix(vec3(dot(c, vec3(.3, .59, .11))), c, 1.08);
    gl_FragColor = vec4(mix(c * 12.92, 1.055 * pow(max(c, 0.), vec3(1. / 2.4)) - .055, step(.0031308, c)), 1.);
  }`;
