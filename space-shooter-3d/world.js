/*
  world.js - builds the things you see: textures, sand, rocks, mountains, sky and models.
  Everything is made in code once at the start. graphics.js then places and draws it.
*/
const COLORS = {
  sand: 0xc98254, sandDark: 0x8f4c34, rock: 0x7a5048, cream: 0xf1e2cb, coral: 0xe2573d,
  grub: 0x27a9a2, spitter: 0xf2b134, stalker: 0x7a4fd0, boss: 0xb8283e, crystal: 0x5ff0d0, dust: 0xd9a27c,
};
const HORIZON = 'vec3(.80, .38, .21)';       // the far haze and the lower sky share this colour

// ---------- Noise, for natural shapes ----------

function lattice(x, z) { const n = Math.sin(x * 127.1 + z * 311.7) * 43758.5453; return n - Math.floor(n); }
function noise(x, z) {
  const ix = Math.floor(x), iz = Math.floor(z), smooth = t => t * t * (3 - 2 * t), a = smooth(x - ix), b = smooth(z - iz);
  return (lattice(ix, iz) * (1 - a) + lattice(ix + 1, iz) * a) * (1 - b) + (lattice(ix, iz + 1) * (1 - a) + lattice(ix + 1, iz + 1) * a) * b;
}
function layeredNoise(x, z, layers = 4) {
  let sum = 0, size = 0.5;
  for (let i = 0; i < layers; i++) { sum += noise(x, z) * size; x = x * 2.03 + 17; z = z * 2.03 + 9; size *= 0.5; }
  return sum;
}

// ---------- Textures: a height picture becomes a normal map (bumps) and a colour map (grain) ----------

function makeSurface(heightAt, bump, contrast, repeat) {
  const size = 256, heights = new Float32Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) heights[y * size + x] = heightAt(x / size, y / size);
  const normals = new Uint8Array(size * size * 4), grain = new Uint8Array(size * size * 4);
  const at = (x, y) => heights[((y + size) % size) * size + (x + size) % size];
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = (y * size + x) * 4, dx = (at(x - 1, y) - at(x + 1, y)) * bump, dy = (at(x, y - 1) - at(x, y + 1)) * bump, l = Math.hypot(dx, dy, 1);
    normals.set([(dx / l * 0.5 + 0.5) * 255, (dy / l * 0.5 + 0.5) * 255, (1 / l * 0.5 + 0.5) * 255, 255], i);
    const tone = clamp(255 * (1 - contrast + at(x, y) * contrast), 0, 255);
    grain.set([tone, tone, tone, 255], i);
  }
  const texture = data => {
    const result = new THREE.DataTexture(data, size, size);
    Object.assign(result, { wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, magFilter: THREE.LinearFilter, minFilter: THREE.LinearMipmapLinearFilter, generateMipmaps: true, anisotropy: 8, needsUpdate: true });
    result.repeat.set(repeat, repeat);
    return result;
  };
  return { normalMap: texture(normals), map: texture(grain) };
}
// Noise that repeats without a visible edge
function tiled(x, y, cells) {
  const wrap = n => ((n % cells) + cells) % cells, smooth = t => t * t * (3 - 2 * t);
  const px = x * cells, py = y * cells, ix = Math.floor(px), iy = Math.floor(py), a = smooth(px - ix), b = smooth(py - iy);
  const l = (i, j) => lattice(wrap(i) + cells * 3, wrap(j) + 5);
  return (l(ix, iy) * (1 - a) + l(ix + 1, iy) * a) * (1 - b) + (l(ix, iy + 1) * (1 - a) + l(ix + 1, iy + 1) * a) * b;
}
const sandSurface = () => makeSurface((x, y) => {
  const bend = tiled(x, y, 4) * 1.1 + tiled(x, y, 9) * 0.35;
  const ripple = Math.sin((x * 9 + y * 2 + bend) * Math.PI * 2);                 // wind ripples
  return 0.34 + ripple * 0.13 * (0.4 + tiled(x, y, 3)) + tiled(x, y, 60) * 0.12 + tiled(x, y, 128) * 0.28;
}, 2.6, 0.42, 72);
const rockSurface = () => makeSurface((x, y) => {
  const cracks = Math.abs(tiled(x, y, 7) - 0.5) * 2;
  return Math.min(1, cracks * 2.2) * 0.4 + tiled(x, y, 16) * 0.3 + tiled(x, y, 60) * 0.3;
}, 5, 0.5, 2);

// ---------- Ground, mountains and rocks ----------

function makeGround(surface) {
  const geometry = new THREE.PlaneGeometry(440, 440, touchFirst ? 210 : 280, touchFirst ? 210 : 280).rotateX(-Math.PI / 2);
  const { position, normal } = geometry.attributes, colors = new Float32Array(position.count * 3);
  const light = new THREE.Color(COLORS.sand), dark = new THREE.Color(COLORS.sandDark), c = new THREE.Color(), n = new Vector3();
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i), z = position.getZ(i), y = groundHeight(x, z);
    position.setY(i, y);
    groundNormal(x, z, n);
    normal.setXYZ(i, n.x, n.y, n.z);
    const patches = layeredNoise(x * 0.03 + 50, z * 0.03 + 50) - 0.45;             // large, uneven patches of colour
    c.copy(light).lerp(dark, clamp(0.22 - y * 0.08 + patches * 1.1 + (1 - n.y) * 2, 0, 0.9)).multiplyScalar(1.45);
    colors.set([c.r, c.g, c.b], i * 3);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.computeBoundingSphere();
  const ground = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.93, ...surface, normalScale: new THREE.Vector2(0.9, 0.9) }));
  ground.receiveShadow = true;
  return ground;
}

function makeMountains() {              // a wide ring of ridges outside the arena
  const around = 240, rows = 18, geometry = new THREE.PlaneGeometry(1, 1, around, rows), { position } = geometry.attributes;
  const colors = new Float32Array(position.count * 3), c = new THREE.Color(), low = new THREE.Color(COLORS.sandDark), high = new THREE.Color(0xb07a63);
  for (let i = 0; i < position.count; i++) {
    const column = i % (around + 1), row = Math.floor(i / (around + 1)), angle = column / around * Math.PI * 2, r = 208 + (row / rows) ** 1.25 * 360;
    const x = Math.cos(angle) * r, z = Math.sin(angle) * r, rise = clamp((r - 235) / 150, 0, 1);
    const ridge = 1 - Math.abs(2 * layeredNoise(x * 0.011 + 80, z * 0.011 + 80, 5) - 0.97), rough = layeredNoise(x * 0.05 + 9, z * 0.05 + 9, 3);
    const height = rise * rise * (3 - 2 * rise) * (ridge ** 3 * 74 + rough * 14 - 12);
    position.setXYZ(i, x, height + (r < 240 ? Math.min(groundHeight(x, z), 1) - 1 : -1), z);
    c.copy(low).lerp(high, clamp(height / 60 + rough * 0.5 - 0.1, 0, 1));
    colors.set([c.r, c.g, c.b], i * 3);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  return new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, side: THREE.DoubleSide }));
}

function rockGeometry(detail, rough, flat = 1) {      // a ball, pushed in and out by noise
  const geometry = new THREE.SphereGeometry(1, detail, Math.round(detail * 0.6)), { position } = geometry.attributes, p = new Vector3();
  for (let i = 0; i < position.count; i++) {
    p.fromBufferAttribute(position, i);
    const large = noise(p.x * 1.3 + p.y * 0.9 + 20, p.z * 1.3 - p.y * 0.7 + 20), edges = Math.abs(noise(p.x * 2.6 + p.y + 40, p.z * 2.6 - p.y + 40) - 0.5) * 2;
    p.multiplyScalar(1 + (large - 0.55) * rough * 1.6 + (edges - 0.4) * rough * 0.7);
    position.setXYZ(i, p.x, p.y * flat, p.z);
  }
  geometry.computeVertexNormals();
  return geometry;
}

function debrisGeometry() {             // a torn plate with pipes, from an older rover
  const box = new THREE.BoxGeometry(1, 1, 1), tube = new THREE.CylinderGeometry(1, 1, 1, 8);
  return joinParts([
    [box, 0xb9b3aa, 0, 0.12, 0, 0.12, 0, 0.1, 1.5, 0.05, 1], [box, COLORS.coral, 0.55, 0.2, 0.2, 0.1, 0.3, 0.5, 0.7, 0.05, 0.6],
    [tube, 0x3a3f45, -0.4, 0.22, -0.2, 0.2, 0, 1.3, 0.06, 1.5, 0.06], [tube, 0x3a3f45, 0.2, 0.15, 0.5, 1.4, 0.4, 0, 0.04, 1, 0.04],
  ]);
}

// ---------- Sky. Colours are linear light: the sun is about 60 times white ----------

function makeSky(sunDirection, forLighting = false) {
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(forLighting ? 50 : 800, 48, 32), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, toneMapped: false, fog: false,
    uniforms: { sun: { value: sunDirection }, forLighting: { value: forLighting ? 1 : 0 }, time: { value: 0 } },
    vertexShader: 'varying vec3 way; void main() { way = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
    fragmentShader: `
      varying vec3 way; uniform vec3 sun; uniform float forLighting, time;
      float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
      float hash3(vec3 p) { return fract(sin(dot(p, vec3(12.99, 78.23, 37.72))) * 43758.5); }
      float noise(vec2 p) {
        vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
        return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
      }
      float layers(vec2 p) { float s = 0., a = .5; for (int i = 0; i < 4; i++) { s += a * noise(p); p = p * 2.03 + 7.1; a *= .5; } return s; }
      const vec3 centre = normalize(vec3(.52, .23, .8)), light = normalize(vec3(.8, .42, .42));

      // Fine bands with gaps, like the rings of Saturn
      float ringAt(float r) {
        float edge = smoothstep(1.32, 1.38, r) * smoothstep(2.12, 2.04, r);
        float bands = .62 + .38 * noise(vec2(r * 34., 3.)) - .25 * noise(vec2(r * 90., 8.));
        return edge * bands * (1. - .92 * smoothstep(.035, .012, abs(r - 1.78)));
      }

      void main() {
        vec3 d = normalize(way);
        float h = max(d.y, 0.), s = max(dot(d, sun), 0.);
        vec3 c = mix(${HORIZON}, vec3(.16, .31, .33), smoothstep(0., .26, h));
        c = mix(c, vec3(.014, .08, .11), smoothstep(.12, .8, h));
        c = mix(c, vec3(.42, .19, .12), smoothstep(0., -.12, d.y));

        vec3 cell = floor(d * 150.);                                // stars
        c += step(.9968, hash3(cell)) * smoothstep(.25, .6, h) * 1.4 * smoothstep(.45, .05, length(fract(d * 150.) - .5));

        vec3 side = normalize(cross(vec3(0., 1., 0.), centre)), top = cross(centre, side);
        vec2 p = vec2(dot(d, side), dot(d, top)) / .235;            // ringed planet
        float r = length(p);
        if (dot(d, centre) > 0. && r < 2.4) {
          vec3 n = vec3(p, sqrt(max(0., 1. - r * r)));
          float disc = smoothstep(1.006, .992, r);
          // Bands of cloud follow the round surface and are torn by storms
          vec2 turned = mat2(.94, .34, -.34, .94) * p;
          vec2 map = vec2(asin(clamp(turned.x / max(.05, sqrt(max(.003, 1. - turned.y * turned.y))), -1., 1.)) * 1.6, asin(clamp(turned.y, -1., 1.)));
          float storm = layers(vec2(map.x * 2.2 + time * .004, map.y * 7.)) - .47;
          float band = map.y * 8.5 + storm * 2.1;
          vec3 surface = mix(vec3(.62, .2, .12), vec3(1., .62, .4), smoothstep(-.7, .7, sin(band)));
          surface = mix(surface, vec3(.95, .8, .62), smoothstep(.55, 1., sin(band * .53 + 1.)) * .7);
          surface *= .82 + .36 * layers(vec2(map.x * 5., map.y * 26.));
          float sunlit = dot(n, light), day = smoothstep(-.12, .75, sunlit);
          // The ring throws a thin shadow on the planet
          vec2 shade = turned + vec2(-.1, .2) * n.z; shade.y *= 4.4;
          surface *= 1. - .55 * ringAt(length(shade) * 1.02 + .28) * step(shade.y, 0.);
          float rim = pow(1. - n.z, 3.);
          vec3 planet = surface * (.02 + day * 1.05) + vec3(1., .5, .3) * rim * day * .8;
          c = mix(c, planet + c * (.35 + .3 * rim), disc);           // some haze of our own air in front of it
          c += vec3(1., .45, .25) * .3 * smoothstep(1.16, 1., r) * (1. - disc) * smoothstep(-.4, .6, dot(normalize(vec3(p, .2)), light));

          vec2 q = turned; q.y *= 4.4;
          float ring = ringAt(length(q));
          if (q.y > 0.) ring *= 1. - disc;                           // the far half is behind the planet
          vec2 across = vec2(dot(p, normalize(light.xy)), dot(p, normalize(vec2(-light.y, light.x))));
          float dark = smoothstep(1.02, .92, abs(across.y)) * smoothstep(0., -.3, across.x) * step(0., q.y);   // shadow of the planet
          c = mix(c, vec3(1.12, .84, .62) * (1. - .85 * dark), ring * .82);
        }

        vec2 high = d.xz / (h + .12);                                // thin, high clouds of dust
        float cloud = smoothstep(.5, .85, layers(high * vec2(.8, 2.1) + time * .006)) * smoothstep(.02, .2, h) * smoothstep(.75, .3, h);
        c = mix(c, vec3(1., .6, .42) * (.6 + pow(s, 6.) * 1.4), cloud * .42);
        c = mix(c, ${HORIZON} * (1. + pow(s, 8.) * 1.6), smoothstep(.12, 0., h) * .75);

        c += vec3(1., .5, .25) * (pow(s, 12.) * .45 + pow(s, 180.) * 1.8);
        c += vec3(1., .82, .6) * smoothstep(.9992, .9996, s) * 60. * (1. - forLighting);   // the lamp adds this itself
        gl_FragColor = vec4(c, 1.);
      }`,
  }));
  mesh.frustumCulled = false;
  mesh.renderOrder = 5;                 // drawn last, so nothing is calculated for hidden sky
  return mesh;
}

// ---------- Soft dust clouds and sand in the wind. The graphics chip does all the work. ----------

const DUST_FRAGMENT = `
  varying vec4 tone;
  void main() {
    vec2 p = gl_PointCoord - .5;
    float a = smoothstep(.5, 0., length(p));
    gl_FragColor = vec4(tone.rgb, tone.a * a * a);
  }`;

function makeDust(count) {              // clouds that the game creates: behind wheels, boost, hits
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3).setUsage(THREE.DynamicDrawUsage));
  geometry.setAttribute('look', new THREE.BufferAttribute(new Float32Array(count * 2), 2).setUsage(THREE.DynamicDrawUsage));
  const color = new THREE.Color(COLORS.dust);
  const points = new THREE.Points(geometry, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, uniforms: { scale: { value: 500 }, color: { value: color } },
    vertexShader: `attribute vec2 look; uniform float scale; uniform vec3 color; varying vec4 tone;
      void main() { vec4 p = modelViewMatrix * vec4(position, 1.); gl_Position = projectionMatrix * p;
        gl_PointSize = min(look.x * scale / max(.5, -p.z), 220.); tone = vec4(color * 1.5, look.y * smoothstep(1., 4., -p.z)); }`,
    fragmentShader: DUST_FRAGMENT,
  }));
  points.frustumCulled = false;
  return points;
}

function makeWind(count) {              // grains and veils that blow past, always around the camera
  const geometry = new THREE.BufferGeometry(), start = new Float32Array(count * 3), kind = new Float32Array(count);
  for (let i = 0; i < count; i++) { start.set([Math.random(), Math.random(), Math.random()], i * 3); kind[i] = i % 14 ? 0 : 1; }
  geometry.setAttribute('position', new THREE.BufferAttribute(start, 3));
  geometry.setAttribute('kind', new THREE.BufferAttribute(kind, 1));
  const points = new THREE.Points(geometry, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { scale: { value: 500 }, time: { value: 0 }, eye: { value: new Vector3() }, color: { value: new THREE.Color(COLORS.dust) } },
    vertexShader: `attribute float kind; uniform float scale, time; uniform vec3 eye, color; varying vec4 tone;
      void main() {
        vec3 box = vec3(70., 9., 70.);
        vec3 moved = position * box + vec3(7.5, 0., 3.) * time * (.7 + position.y * .8);
        moved.y += sin(time * 1.3 + position.x * 40.) * .5;
        vec3 at = mod(moved - eye, box) - box * .5 + eye;            // leaves on one side, returns on the other
        at.y = eye.y - 4.5 + position.y * position.y * 9.;
        vec4 p = modelViewMatrix * vec4(at, 1.); gl_Position = projectionMatrix * p;
        float far = length(at.xz - eye.xz), fade = smoothstep(35., 22., far) * smoothstep(1.5, 5., -p.z);
        gl_PointSize = clamp(mix(.07, 5.5, kind) * scale / max(1., -p.z), 1.5, 260.);
        tone = vec4(color * mix(1.7, 1.1, kind), mix(.55, .055, kind) * fade);
      }`,
    fragmentShader: DUST_FRAGMENT,
  }));
  points.frustumCulled = false;
  return points;
}

// The Nova dome: bright at its edge, clear in the middle
function makeDome() {
  const dome = new THREE.Mesh(new THREE.SphereGeometry(1, 40, 20, 0, Math.PI * 2, 0, Math.PI * 0.6), new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, uniforms: { power: { value: 0 } },
    vertexShader: 'varying vec3 n, e; varying float up; void main() { vec4 p = modelViewMatrix * vec4(position, 1.); n = normalMatrix * normal; e = -p.xyz; up = position.y; gl_Position = projectionMatrix * p; }',
    fragmentShader: `varying vec3 n, e; varying float up; uniform float power;
      void main() { float rim = pow(1. - abs(dot(normalize(n), normalize(e))), 3.); float ground = smoothstep(.16, 0., abs(up - .02));
        gl_FragColor = vec4(vec3(.25, 1., .8) * (rim * 1.6 + ground * 2.4) * power, 1.); }`,
  }));
  dome.frustumCulled = false;
  dome.visible = false;
  return dome;
}

// ---------- Models, built from simple shapes ----------

// Joins coloured shapes into one geometry, so that a model needs one draw call
function joinParts(parts) {
  const position = [], normal = [], color = [], step = [];
  const c = new THREE.Color();
  for (const [shape, tone, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1, leg = 0] of parts) {
    const piece = shape.clone().applyMatrix4(new THREE.Matrix4().compose(
      new Vector3(x, y, z), new Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new Vector3(sx, sy, sz))).toNonIndexed();
    for (const value of piece.attributes.position.array) position.push(value);
    for (const value of piece.attributes.normal.array) normal.push(value);
    c.set(tone);
    for (let i = 0; i < piece.attributes.position.count; i++) { color.push(c.r, c.g, c.b); step.push(leg); }
  }
  const joined = new THREE.BufferGeometry();
  joined.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  joined.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  joined.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
  joined.setAttribute('leg', new THREE.Float32BufferAttribute(step, 1));      // which leg a point belongs to, 0 is the body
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
    for (const [i, z] of [-0.7, 0, 0.65].entries()) {
      const step = 1 + ((i + (s > 0 ? 1 : 0)) % 2) * Math.PI;        // neighbouring legs take turns, as insects walk
      parts.push([leg, dark, s * 1.05, 0.6, z, 0, 0, s * 1.15, 1, 0.75, 1, step], [leg, dark, s * 1.45, 0.28, z, 0, 0, s * 0.35, 1, 0.7, 1, step]);
    }
  }
  return joinParts(parts);
}

function makeRoverModel(material) {
  const box = new THREE.BoxGeometry(1, 1, 1), tube = new THREE.CylinderGeometry(1, 1, 1, 18), ball = new THREE.SphereGeometry(1, 18, 12);
  const { cream, coral } = COLORS, dark = 0x20303a, teal = 0x1b6f78;
  const shine = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.3, clearcoat: 0.55, clearcoatRoughness: 0.25 });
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
    [box, cream, 0, 0.62, 0.35, 0, 0, 0, 1.15, 0.42, 1.0],                          // cabin
    [box, dark, 0, 0.86, 0.32, 0, 0, 0, 1.2, 0.07, 1.1],
    [box, dark, 0, -0.02, 1.95, 0, 0, 0, 1.5, 0.16, 0.14],                          // bumper
    [box, teal, 0, 0.5, -1.0, 0.0, 0, 0, 1.45, 0.06, 0.36],
    [box, dark, 0, 0.45, -1.35, 0, 0, 0, 1.3, 0.35, 0.5],
    [tube, dark, 0.55, 0.95, -1.35, 0, 0, 0, 0.025, 1.3, 0.025],
    [ball, coral, 0.55, 1.6, -1.35, 0, 0, 0, 0.09, 0.09, 0.09],
  ];
  for (const s of [-1, 1]) {
    for (const z of [1.4, -1.4]) for (let i = -2; i <= 2; i++) {                     // round mudguards
      parts.push([box, i ? coral : cream, s * 1.12, 0.12 + Math.cos(i * 0.5) * 0.52, z + Math.sin(i * 0.5) * 0.72, i * 0.5, 0, 0, 0.5, 0.05, 0.38]);
    }
    parts.push([tube, dark, s * 0.72, 0.62, 0.95, -0.7, 0, 0, 0.035, 0.75, 0.035], [tube, dark, s * 0.72, 0.7, -0.2, 0, 0, 0, 0.035, 0.5, 0.035]);   // frame
    parts.push([box, dark, s * 0.82, 0.08, 0, 0, 0, 0, 0.12, 0.12, 1.5], [box, cream, s * 0.78, 0.28, -1.0, 0, 0, 0, 0.2, 0.3, 0.7]);
    parts.push([ball, 0xfffbe0, s * 0.5, 0.12, 1.82, 0, 0, 0, 0.14, 0.14, 0.1], [tube, dark, s * 0.35, 0.3, -1.68, 1.57, 0, 0, 0.13, 0.35, 0.13]);
  }
  const body = mesh(parts);
  // Sand sticks to the lower half
  const paint = body.geometry.attributes.color, points = body.geometry.attributes.position, c = new THREE.Color(), sand = new THREE.Color(COLORS.sand);
  for (let i = 0; i < paint.count; i++) {
    c.fromBufferAttribute(paint, i).lerp(sand, clamp(0.42 - points.getY(i) * 0.75, 0, 0.55));
    paint.setXYZ(i, c.r, c.g, c.b);
  }
  const plain = (geometry, material, x, y, z) => { const part = new THREE.Mesh(geometry, material); part.position.set(x, y, z); body.add(part); return part; };
  const glass = new THREE.MeshPhysicalMaterial({ color: 0x0a2a33, roughness: 0.06, metalness: 0.6, clearcoat: 1 });
  plain(new THREE.BoxGeometry(1.04, 0.36, 0.04).rotateX(-0.5), glass, 0, 0.62, 0.92);
  plain(new THREE.BoxGeometry(1.17, 0.24, 0.7), glass, 0, 0.66, 0.36);
  const lamp = new THREE.MeshBasicMaterial({ color: new THREE.Color(7, 6, 4.4) }), brakeLamp = new THREE.MeshBasicMaterial();
  for (const s of [-1, 1]) {
    plain(new THREE.SphereGeometry(0.1, 10, 8), lamp, s * 0.5, 0.14, 1.88);
    plain(new THREE.BoxGeometry(0.26, 0.09, 0.05), brakeLamp, s * 0.55, 0.3, -1.63);
  }
  const flameMaterial = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.2, 3.6, 4.4), transparent: true, opacity: 0.75, blending: THREE.AdditiveBlending, depthWrite: false });
  const flames = [-1, 1].map(s => plain(new THREE.ConeGeometry(0.13, 1, 10, 1, true).rotateX(-Math.PI / 2).translate(0, 0, -0.5), flameMaterial, s * 0.35, 0.3, -1.84));
  const turret = mesh([
    [tube, dark, 0, 0, 0, 0, 0, 0, 0.42, 0.2, 0.42], [ball, coral, 0, 0.2, 0, 0, 0, 0, 0.4, 0.3, 0.45],
    [tube, cream, 0.17, 0.24, 0.75, 1.57, 0, 0, 0.075, 1.1, 0.075], [tube, cream, -0.17, 0.24, 0.75, 1.57, 0, 0, 0.075, 1.1, 0.075],
  ]);
  turret.position.set(0, 0.62, -0.62);
  body.add(turret);

  const wheelParts = [[tube, 0x17171d, 0, 0, 0, 0, 0, 1.5708, 0.5, 0.42, 0.5], [tube, cream, 0, 0, 0, 0, 0, 1.5708, 0.27, 0.46, 0.27], [tube, coral, 0, 0, 0, 0, 0, 1.5708, 0.1, 0.5, 0.1]];
  for (let i = 0; i < 14; i++) {        // tread
    const a = i / 14 * Math.PI * 2;
    wheelParts.push([box, 0x2b2b33, 0, Math.cos(a) * 0.5, Math.sin(a) * 0.5, a, 0, 0, 0.42, 0.06, 0.1]);
  }
  const springParts = [[tube, dark, 0, -0.5, 0, 0, 0, 0, 0.045, 1, 0.045]];
  for (let i = 0; i < 7; i++) springParts.push([new THREE.TorusGeometry(0.11, 0.025, 5, 12), 0xffd66b, 0, -0.1 - i * 0.13, 0, 1.45, 0, 0]);
  return {
    body, turret, flames, brakeLamp,
    wheels: MOUNTS.map(() => mesh(wheelParts, material)),
    struts: MOUNTS.map(() => mesh(springParts)),
  };
}

