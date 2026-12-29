/*
  graphics.js - everything you see. It reads the game state and never changes it.

  HDR sky       makeSky(): brightness above 1 is allowed, and the sky lights the scene
  Soft shadows  setShadows(): blurred shadow edges
  Motion blur   POST_SHADER: blurs each pixel along the way it moved since the last frame
  Instancing    makeInstances(): thousands of objects, one draw call for each kind
*/
const COLORS = {
  sand: 0xcf7550, sandDark: 0x8e3f33, rock: 0x6d4550, cream: 0xfff1dc, coral: 0xff6a50,
  grub: 0x2fb7b0, spitter: 0xffc545, boss: 0xc92f45, crystal: 0x5ff0d0,
};

function makeGraphics(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, powerPreference: 'high-performance' });
  if (!renderer.capabilities.isWebGL2 || !renderer.extensions.get('EXT_color_buffer_float')) throw new Error('WebGL 2 with float colours is needed');
  renderer.shadowMap.enabled = true;
  renderer.info.autoReset = false;               // we count all draw calls of a frame

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(62, 1, 0.3, 900);
  camera.position.set(0, 7, -12);
  scene.fog = new THREE.Fog(0xe89a7c, 90, 420);

  // ---------- HDR sky ----------
  const sunDirection = new Vector3(-0.6, 0.34, 0.66).normalize();
  const sky = makeSky(sunDirection);
  scene.add(sky);

  // Image based lighting: the sky is rendered to a small map that lights every object
  const skyOnly = new THREE.Scene();
  skyOnly.add(makeSky(sunDirection, true));
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(skyOnly, 0.02).texture;

  // ---------- Sun with soft shadows ----------
  const sun = new THREE.DirectionalLight(0xffd0a4, 1.9);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -36, right: 36, top: 36, bottom: -36, near: 1, far: 220 });
  sun.shadow.normalBias = 0.06;
  sun.shadow.bias = -0.0004;
  scene.add(sun, sun.target);

  function setShadows(soft) {
    renderer.shadowMap.type = soft ? THREE.PCFShadowMap : THREE.BasicShadowMap;
    sun.shadow.radius = soft ? 2.6 : 0;
    scene.traverse(object => { if (object.material) object.material.needsUpdate = true; });
  }

  scene.add(makeGround());

  // ---------- Instancing ----------
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.05 });
  const glow = strength => new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 1, 1).multiplyScalar(strength) });
  const rockMaterial = new THREE.MeshStandardMaterial({ roughness: 0.95, flatShading: true });
  const crystalMaterial = new THREE.MeshStandardMaterial({ roughness: 0.15, metalness: 0.1, flatShading: true, emissive: 0x2fd6b4, emissiveIntensity: 0.9 });

  function makeInstances(geometry, itsMaterial, count, shadow = true) {
    const mesh = new THREE.InstancedMesh(geometry, itsMaterial, count);
    mesh.setColorAt(0, new THREE.Color(1, 1, 1));       // creates the colour list
    mesh.castShadow = mesh.receiveShadow = shadow;
    mesh.frustumCulled = false;
    scene.add(mesh);
    return mesh;
  }

  const dummy = new THREE.Object3D();
  const tint = new THREE.Color();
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

  // Scenery that never moves: pebbles, boulders and crystals
  const pebbles = makeInstances(new THREE.DodecahedronGeometry(1), rockMaterial, 2600);
  const crystals = makeInstances(new THREE.ConeGeometry(0.5, 2.4, 5), crystalMaterial, 420);
  const boulders = makeInstances(new THREE.DodecahedronGeometry(1, 1), rockMaterial, BOULDERS.length);
  const spot = () => { const a = seeded() * Math.PI * 2, r = Math.sqrt(seeded()) * 205; return [Math.cos(a) * r, Math.sin(a) * r]; };
  for (let i = 0; i < 2600; i++) {
    const [x, z] = spot(), size = 0.08 + seeded() ** 4 * 0.75;
    dummy.rotation.set(seeded() * 6, seeded() * 6, seeded() * 6);
    place(pebbles, i, x, groundHeight(x, z) + size * 0.2, z, [size, size * 0.7, size], i % 3 ? COLORS.sandDark : COLORS.rock);
  }
  for (let i = 0; i < 420; i += 6) {                     // six crystals in every cluster
    const [cx, cz] = spot();
    for (let k = 0; k < 6; k++) {
      const x = cx + (seeded() - 0.5) * 2.4, z = cz + (seeded() - 0.5) * 2.4, size = 0.3 + seeded() * 0.75;
      dummy.rotation.set((seeded() - 0.5) * 0.9, seeded() * 6, (seeded() - 0.5) * 0.9);
      place(crystals, i + k, x, groundHeight(x, z) + size * 0.7, z, size, 0x3fa595);
    }
  }
  BOULDERS.forEach((rock, i) => {
    dummy.rotation.set(rock.turn, rock.turn * 2, 0);
    place(boulders, i, rock.x, groundHeight(rock.x, rock.z) + rock.radius * 0.35, rock.z, rock.radius * 1.08, COLORS.rock);
  });
  finish(pebbles, 2600); finish(crystals, 420); finish(boulders, BOULDERS.length);

  // Things that move get new positions every frame, still one draw call per kind
  const beetles = makeInstances(beetleGeometry(), material, 90);
  const shots = makeInstances(new THREE.CapsuleGeometry(0.1, 1.3, 3, 6).rotateX(Math.PI / 2), glow(5), 90, false);
  const orbs = makeInstances(new THREE.SphereGeometry(0.42, 12, 8), glow(3.5), 160, false);
  const sparks = makeInstances(new THREE.TetrahedronGeometry(0.22), glow(1), 420, false);
  const pods = makeInstances(new THREE.OctahedronGeometry(0.8), new THREE.MeshStandardMaterial({ roughness: 0.2, emissive: 0xffffff, emissiveIntensity: 0.35 }), 12);
  const instanced = [pebbles, crystals, boulders, beetles, shots, orbs, sparks, pods];

  // ---------- Rover ----------
  const rover = makeRoverModel(material);
  scene.add(rover.body, ...rover.wheels, ...rover.struts);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(1, 0.012, 6, 90).rotateX(Math.PI / 2), glow(3));
  ring.material.color.set(COLORS.crystal).multiplyScalar(4);
  ring.visible = false;
  scene.add(ring);

  // ---------- HDR picture, then one finishing pass ----------
  const target = new THREE.WebGLRenderTarget(4, 4, {
    type: THREE.HalfFloatType, samples: 4, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter,
  });
  target.depthTexture = new THREE.DepthTexture(4, 4, THREE.UnsignedIntType);
  const uniforms = {
    picture: { value: target.texture }, depth: { value: target.depthTexture },
    toWorld: { value: new THREE.Matrix4() }, before: { value: new THREE.Matrix4() },
    roverInverse: { value: new THREE.Matrix4() }, roverBefore: { value: new THREE.Matrix4() },
    blur: { value: 0 }, hurt: { value: 0 }, aspect: { value: 1 },
  };
  const post = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
    uniforms, depthTest: false, depthWrite: false, toneMapped: false,
    vertexShader: 'varying vec2 at; void main() { at = uv; gl_Position = vec4(position.xy, 0., 1.); }',
    fragmentShader: POST_SHADER,
  }));
  post.frustumCulled = false;
  const postScene = new THREE.Scene();
  postScene.add(post);
  const postCamera = new THREE.Camera();

  let quality = 1, width = 1, height = 1;
  function resize() {
    width = canvas.clientWidth || 1;
    height = canvas.clientHeight || 1;
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 1.75) * quality);
    renderer.setSize(width, height, false);
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    target.setSize(size.x, size.y);
    camera.aspect = width / height;
    camera.fov = width < height ? 78 : 62;
    camera.updateProjectionMatrix();
    uniforms.aspect.value = camera.aspect;
  }

  const viewProjection = new THREE.Matrix4();
  const look = new Vector3();
  let first = true;

  function moveCamera(state, dt) {
    const { position, rotation, velocity } = state.rover;
    const ahead = new Vector3(0, 0, 1).applyQuaternion(rotation).setY(0).normalize();
    const goal = position.clone().addScaledVector(ahead, -10.5).add(new Vector3(0, 4.5, 0));
    const follow = first ? 1 : 1 - Math.exp(-5 * dt);
    camera.position.lerp(goal, follow).addScaledVector(velocity, first ? 0 : dt * 0.55);
    camera.position.y = Math.max(camera.position.y, groundHeight(camera.position.x, camera.position.z) + 1.6);
    look.lerp(position.clone().addScaledVector(ahead, 9).add(new Vector3(0, 3, 0)), first ? 1 : 1 - Math.exp(-9 * dt));
    camera.lookAt(look);
    if (state.shake > 0) camera.rotateZ((Math.random() - 0.5) * state.shake * 0.05);
    first = false;
  }

  function draw(state, dt, options) {
    if (dt > 0 || first) moveCamera(state, dt);
    drawRover(state);
    drawSwarm(state);

    // The shadow area follows the rover in whole steps, so that edges do not shimmer
    const step = 72 / 2048 * 8;
    sun.target.position.set(Math.round(state.rover.position.x / step) * step, 0, Math.round(state.rover.position.z / step) * step);
    sun.position.copy(sun.target.position).addScaledVector(sunDirection, 110);
    sky.position.copy(camera.position);

    camera.updateMatrixWorld();
    viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    uniforms.toWorld.value.copy(viewProjection).invert();
    uniforms.roverInverse.value.copy(rover.body.matrixWorld).invert();
    // Blur as a 1/60 second exposure would, whatever the frame rate is
    uniforms.blur.value = options.blur && dt > 0 ? Math.min(1.4, 1 / 60 / dt) : 0;
    uniforms.hurt.value = state.hurt;

    renderer.info.reset();
    renderer.setRenderTarget(target);
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
    renderer.render(postScene, postCamera);
    uniforms.before.value.copy(viewProjection);          // remembered for the next frame
    uniforms.roverBefore.value.copy(rover.body.matrixWorld);
  }

  function drawRover(state) {
    const { position, rotation, wheels, steer } = state.rover;
    rover.body.visible = state.health > 0;
    rover.body.position.copy(position);
    rover.body.quaternion.copy(rotation);
    rover.turret.rotation.y = state.turret;
    wheels.forEach((wheel, i) => {
      const model = rover.wheels[i], strut = rover.struts[i];
      const down = new Vector3(0, -1, 0).applyQuaternion(rotation);
      const top = wheel.mount.clone().applyQuaternion(rotation).add(position);
      model.position.copy(top).addScaledVector(down, wheel.length);
      model.quaternion.copy(rotation)
        .multiply(new Quaternion().setFromAxisAngle(UP, i < 2 ? steer : 0))
        .multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), wheel.angle));
      // The spring is as long as the space between body and wheel
      const inside = new Vector3(Math.sign(wheel.mount.x) * -0.32, 0.4, 0).applyQuaternion(rotation);
      strut.position.copy(top).add(inside);
      strut.quaternion.copy(rotation);
      strut.scale.set(1, wheel.length + 0.4, 1);
      model.visible = strut.visible = state.health > 0;
    });
    rover.body.updateMatrixWorld(true);
  }

  function drawSwarm(state) {
    const normal = new Vector3();
    const facing = new Quaternion();
    state.beetles.forEach((beetle, i) => {
      const kind = BEETLES[beetle.type];
      groundNormal(beetle.x, beetle.z, normal);
      dummy.quaternion.setFromUnitVectors(UP, normal).multiply(facing.setFromAxisAngle(UP, beetle.heading));
      dummy.quaternion.multiply(facing.setFromAxisAngle(new Vector3(0, 0, 1), Math.sin(state.time * 11 + beetle.phase) * 0.09));
      const hop = Math.abs(Math.sin(state.time * 9 + beetle.phase)) * 0.12 * kind.size;
      const rise = Math.min(1, beetle.age * 1.5);         // digs itself out of the sand
      place(beetles, i, beetle.x, groundHeight(beetle.x, beetle.z) + hop - (1 - rise) * 2 * kind.size, beetle.z, kind.size, COLORS[beetle.type]);
      if (beetle.flash > 0) beetles.setColorAt(i, tint.setRGB(1.6, 1.3, 1.2));
    });
    finish(beetles, state.beetles.length);

    const forward = new Vector3(0, 0, 1), way = new Vector3();
    const fill = (mesh, list, each) => { const n = Math.min(list.length, mesh.instanceMatrix.count); for (let i = 0; i < n; i++) each(list[i], i); finish(mesh, n); };
    fill(shots, state.shots, (s, i) => {
      dummy.quaternion.setFromUnitVectors(forward, way.set(s.vx, s.vy, s.vz).normalize());
      place(shots, i, s.x, s.y, s.z, 1, COLORS.crystal);
    });
    dummy.quaternion.identity();
    fill(orbs, state.orbs, (o, i) => place(orbs, i, o.x, o.y, o.z, 1, 0xff2f6a));
    fill(sparks, state.sparks, (s, i) => {
      dummy.rotation.set(s.life * 9, s.life * 7, 0);
      place(sparks, i, s.x, s.y, s.z, s.size * Math.min(1, s.life * 2.5), s.color);
      if (s.bright) sparks.setColorAt(i, tint.multiplyScalar(4));
    });
    dummy.rotation.set(0, state.time * 2, 0);
    fill(pods, state.pods, (p, i) => place(pods, i, p.x, groundHeight(p.x, p.z) + 1.5 + Math.sin(state.time * 3) * 0.2, p.z, 1, PODS[p.kind].color));

    ring.visible = state.ring > 0;
    ring.position.copy(state.rover.position);
    ring.scale.set(state.ring || 1, 12, state.ring || 1);
  }

  return {
    draw, resize, setShadows,
    setQuality(value) { quality = value; resize(); },
    getQuality: () => quality,
    restart() { first = true; },
    // Objects shown and the draw calls they took, for the start screen
    stats: () => ({ objects: instanced.reduce((sum, mesh) => sum + mesh.count, 0), calls: renderer.info.render.calls }),
  };
}

// ---------- Sky shader. Colours are linear light: the sun is about 60 times white ----------

function makeSky(sunDirection, forLighting = false) {
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(forLighting ? 50 : 600, 48, 32), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, toneMapped: false, fog: false,
    uniforms: { sun: { value: sunDirection }, forLighting: { value: forLighting ? 1 : 0 } },
    vertexShader: 'varying vec3 way; void main() { way = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
    fragmentShader: `
      varying vec3 way; uniform vec3 sun; uniform float forLighting;
      float hash(vec3 p) { return fract(sin(dot(p, vec3(12.99, 78.23, 37.72))) * 43758.5); }
      void main() {
        vec3 d = normalize(way);
        float h = max(d.y, 0.);
        vec3 c = mix(vec3(.86, .35, .2), vec3(.12, .3, .33), smoothstep(0., .28, h));
        c = mix(c, vec3(.012, .075, .1), smoothstep(.15, .85, h));
        c = mix(c, vec3(.42, .17, .11), smoothstep(0., -.12, d.y));

        vec3 cell = floor(d * 130.);                              // stars
        c += step(.9965, hash(cell)) * smoothstep(.25, .6, h) * 1.3 * smoothstep(.5, .1, length(fract(d * 130.) - .5));

        vec3 centre = normalize(vec3(.52, .2, .8));              // ringed planet
        vec3 side = normalize(cross(vec3(0., 1., 0.), centre)), top = cross(centre, side);
        vec2 p = vec2(dot(d, side), dot(d, top)) / .24;
        if (dot(d, centre) > 0.) {
          float r = length(p);
          vec3 n = vec3(p, sqrt(max(0., 1. - r * r)));
          float lit = clamp(dot(n, normalize(vec3(.75, .45, .5))), 0., 1.);
          vec3 bands = mix(vec3(1., .3, .19), vec3(1., .52, .34), smoothstep(-.3, .3, sin(p.y * 9. + sin(p.x * 3.) * .5)));
          float disc = smoothstep(1.01, .99, r);
          c = mix(c, bands * (.12 + lit * 1.1) + c * .3, disc);
          vec2 q = mat2(.94, .34, -.34, .94) * p; q.y *= 4.2;
          float band = length(q);
          float ringed = smoothstep(1.3, 1.34, band) * smoothstep(2.05, 2., band) * (1. - .8 * smoothstep(.03, 0., abs(band - 1.72)));
          if (q.y > 0.) ringed *= 1. - disc;                      // the far half is behind the planet
          c = mix(c, vec3(1.25, .95, .7), ringed * .8);
        }

        float s = max(dot(d, sun), 0.);
        c += vec3(1., .5, .25) * (pow(s, 12.) * .5 + pow(s, 180.) * 2.);
        c += vec3(1., .82, .6) * smoothstep(.9992, .9996, s) * 60. * (1. - forLighting);   // the lamp adds this itself
        gl_FragColor = vec4(c, 1.);
      }`,
  }));
  mesh.frustumCulled = false;
  mesh.renderOrder = -1;
  return mesh;
}

// ---------- Finishing pass: motion blur, glow, then HDR squeezed into screen colours ----------

const POST_SHADER = `
  varying vec2 at;
  uniform sampler2D picture; uniform highp sampler2D depth;
  uniform highp mat4 toWorld, before, roverInverse, roverBefore;
  uniform float blur, hurt, aspect;

  vec3 filmic(vec3 x) { return clamp(x * (2.51 * x + .03) / (x * (2.43 * x + .59) + .14), 0., 1.); }

  void main() {
    // Where in the world is this pixel?
    highp float z = texture2D(depth, at).x;
    highp vec4 world = toWorld * vec4(vec3(at, z) * 2. - 1., 1.);
    world /= world.w;

    // If it is on the rover, it moved with the rover. Otherwise only the camera moved.
    highp vec4 local = roverInverse * world;
    bool onRover = all(lessThan(abs(local.xyz - vec3(0., .1, 0.)), vec3(1.6, 1.7, 2.4)));
    highp vec4 old = before * (onRover ? roverBefore * local : world);
    vec2 path = (at - (old.xy / old.w * .5 + .5)) * blur * .8;
    path *= min(1., .045 / max(length(path), 1e-5));

    vec3 c = textureLod(picture, at, 0.).rgb;
    float total = 1.;
    if (blur > 0.) for (int i = 0; i < 10; i++) {
      vec2 p = at + path * (float(i) / 9. - .5);
      // Skip things in front, or the rover would smear over the ground behind it
      float front = step(texture2D(depth, p).x, z - (1. - z) * .35);
      c += min(textureLod(picture, p, 0.).rgb, vec3(20.)) * (1. - front);
      total += 1. - front;
    }
    c = min(c / total, vec3(40.));

    // Glow around anything brighter than white, read from the small copies of the picture
    vec3 light = vec3(0.);
    for (int i = 0; i < 8; i++) {
      float a = float(i) * .7854;
      vec2 o = vec2(cos(a) / aspect, sin(a));
      light += max(min(textureLod(picture, at + o * .008, 3.).rgb, 12.) - 1.1, 0.) * .5;
      light += max(min(textureLod(picture, at + o * .028, 5.).rgb, 12.) - 1., 0.) * .5;
    }
    c += light / 8. * .35;

    vec2 e = at - .5;
    c *= 1. - dot(e, e) * .5;
    c = mix(c, vec3(1., .06, .08), hurt * smoothstep(.1, .5, dot(e, e)) * .7);
    c = filmic(c * .82);
    gl_FragColor = vec4(mix(c * 12.92, 1.055 * pow(c, vec3(1. / 2.4)) - .055, step(.0031308, c)), 1.);
  }`;

// ---------- Models, built from simple shapes ----------

// Joins coloured shapes into one geometry, so that a model needs one draw call
function joinParts(parts) {
  const position = [], normal = [], color = [];
  const c = new THREE.Color();
  for (const [shape, tone, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1] of parts) {
    const piece = shape.clone().applyMatrix4(new THREE.Matrix4().compose(
      new Vector3(x, y, z), new Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new Vector3(sx, sy, sz))).toNonIndexed();
    for (const value of piece.attributes.position.array) position.push(value);
    for (const value of piece.attributes.normal.array) normal.push(value);
    c.set(tone);
    for (let i = 0; i < piece.attributes.position.count; i++) color.push(c.r, c.g, c.b);
  }
  const joined = new THREE.BufferGeometry();
  joined.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  joined.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  joined.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
  return joined;
}

function beetleGeometry() {       // white parts take the colour of each beetle
  const ball = new THREE.SphereGeometry(1, 14, 10), leg = new THREE.CylinderGeometry(0.07, 0.05, 1, 5);
  const dark = 0x1a1a24, parts = [
    [ball, 0xffffff, 0.06, 0.75, -0.15, 0, 0, 0, 0.92, 0.72, 1.12],
    [ball, 0xffffff, -0.06, 0.75, -0.15, 0, 0, 0, 0.92, 0.72, 1.12],
    [new THREE.BoxGeometry(0.05, 0.1, 2), dark, 0, 1.44, -0.2, 0, 0, 0, 1, 1, 0.55],
    [ball, dark, 0, 0.62, 0.95, 0, 0, 0, 0.55, 0.45, 0.45],
    [ball, dark, 0, 0.45, -0.1, 0, 0, 0, 0.85, 0.3, 1.05],
  ];
  for (const s of [-1, 1]) {
    parts.push([ball, 0xfff1dc, s * 0.3, 0.85, 1.22, 0, 0, 0, 0.2, 0.2, 0.2], [ball, 0x050508, s * 0.3, 0.87, 1.36, 0, 0, 0, 0.11, 0.11, 0.1]);
    parts.push([new THREE.ConeGeometry(0.1, 0.7, 6), 0xffe0b8, s * 0.28, 0.5, 1.6, 1.5, 0, s * 0.35]);
    for (const [x, y, z] of [[0.45, 1.25, 0.2], [0.55, 1.2, -0.5]]) parts.push([ball, dark, s * x, y, z, 0, 0, 0, 0.17, 0.1, 0.17]);
    for (const z of [-0.7, 0, 0.65]) {
      parts.push([leg, dark, s * 1.05, 0.6, z, 0, 0, s * 1.15, 1, 0.75, 1], [leg, dark, s * 1.45, 0.28, z, 0, 0, s * 0.35, 1, 0.7, 1]);
    }
  }
  return joinParts(parts);
}

function makeRoverModel(material) {
  const box = new THREE.BoxGeometry(1, 1, 1), tube = new THREE.CylinderGeometry(1, 1, 1, 18), ball = new THREE.SphereGeometry(1, 18, 12);
  const { cream, coral } = COLORS, dark = 0x20303a, teal = 0x1b6f78;
  const shine = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.28, metalness: 0.35 });
  const mesh = (parts, itsMaterial = shine) => {
    const result = new THREE.Mesh(joinParts(parts), itsMaterial);
    result.castShadow = result.receiveShadow = true;
    return result;
  };
  const parts = [
    [box, dark, 0, -0.12, 0, 0, 0, 0, 1.25, 0.3, 3.2],
    [box, cream, 0, 0.22, -0.1, 0, 0, 0, 1.6, 0.45, 2.7],
    [box, cream, 0, 0.12, 1.45, 0.42, 0, 0, 1.45, 0.34, 0.8],
    [box, coral, 0, 0.46, -0.2, 0, 0, 0, 0.5, 0.05, 2.4],
    [ball, teal, 0, 0.46, 0.72, 0, 0, 0, 0.56, 0.44, 0.7],
    [box, dark, 0, 0.45, -1.35, 0, 0, 0, 1.3, 0.35, 0.5],
    [tube, dark, 0.55, 0.95, -1.35, 0, 0, 0, 0.025, 1.3, 0.025],
    [ball, coral, 0.55, 1.6, -1.35, 0, 0, 0, 0.09, 0.09, 0.09],
  ];
  for (const s of [-1, 1]) {
    for (const z of [1.4, -1.4]) parts.push([box, coral, s * 1.02, 0.52, z, 0, 0, s * -0.12, 0.62, 0.1, 1.25]);     // mudguards
    parts.push([ball, 0xfffbe0, s * 0.5, 0.12, 1.82, 0, 0, 0, 0.14, 0.14, 0.1], [tube, dark, s * 0.35, 0.3, -1.68, 1.57, 0, 0, 0.13, 0.35, 0.13]);
  }
  const body = mesh(parts);
  const turret = mesh([
    [tube, dark, 0, 0, 0, 0, 0, 0, 0.42, 0.2, 0.42], [ball, coral, 0, 0.2, 0, 0, 0, 0, 0.4, 0.3, 0.45],
    [tube, cream, 0.17, 0.24, 0.75, 1.57, 0, 0, 0.075, 1.1, 0.075], [tube, cream, -0.17, 0.24, 0.75, 1.57, 0, 0, 0.075, 1.1, 0.075],
  ]);
  turret.position.set(0, 0.6, -0.45);
  body.add(turret);

  const wheelParts = [[tube, 0x17171d, 0, 0, 0, 0, 0, 1.5708, 0.5, 0.42, 0.5], [tube, cream, 0, 0, 0, 0, 0, 1.5708, 0.27, 0.46, 0.27], [tube, coral, 0, 0, 0, 0, 0, 1.5708, 0.1, 0.5, 0.1]];
  for (let i = 0; i < 14; i++) {        // tread
    const a = i / 14 * Math.PI * 2;
    wheelParts.push([box, 0x2b2b33, 0, Math.cos(a) * 0.5, Math.sin(a) * 0.5, a, 0, 0, 0.42, 0.06, 0.1]);
  }
  const springParts = [[tube, dark, 0, -0.5, 0, 0, 0, 0, 0.045, 1, 0.045]];
  for (let i = 0; i < 7; i++) springParts.push([new THREE.TorusGeometry(0.11, 0.025, 5, 12), 0xffd66b, 0, -0.1 - i * 0.13, 0, 1.45, 0, 0]);
  return {
    body, turret,
    wheels: MOUNTS.map(() => mesh(wheelParts, material)),
    struts: MOUNTS.map(() => mesh(springParts)),
  };
}

function makeGround() {
  const geometry = new THREE.PlaneGeometry(440, 440, 280, 280).rotateX(-Math.PI / 2);
  const { position, normal } = geometry.attributes;
  const colors = new Float32Array(position.count * 3);
  const light = new THREE.Color(COLORS.sand), dark = new THREE.Color(COLORS.sandDark), c = new THREE.Color(), n = new Vector3();
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i), z = position.getZ(i), y = groundHeight(x, z);
    position.setY(i, y);
    groundNormal(x, z, n);
    normal.setXYZ(i, n.x, n.y, n.z);
    const wave = Math.sin(x * 0.7 + Math.sin(z * 0.16) * 3) * 0.12;        // wind lines in the sand
    c.copy(light).lerp(dark, Math.max(0, Math.min(1, 0.35 - y * 0.09 + wave + (1 - n.y) * 2)));
    colors.set([c.r, c.g, c.b], i * 3);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.computeBoundingSphere();
  const ground = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.96 }));
  ground.receiveShadow = true;
  return ground;
}
