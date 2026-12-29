/*
  controls.js - keyboard, joystick, camera swipes, buttons and the settings.
  The game asks readInput() once a frame and does not care where the input came from.
*/
const $ = id => document.getElementById(id);
const canvas = $('game');
const random = (min, max) => min + Math.random() * (max - min);
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

const OPTIONS_KEY = 'beetle-belt-3d-options';
const touchFirst = matchMedia('(pointer: coarse)').matches;
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

const DEFAULTS = {
  shadows: true, springs: true, blur: !calm, focus: !touchFirst, sound: true, autoFire: touchFirst, floating: true,
  detail: touchFirst ? 'medium' : 'high',
  steering: 1, cameraSpeed: 1, fov: 62, volume: 0.8, stickSize: 128, stickX: 20, stickY: 20,
};
const options = { ...DEFAULTS };
for (const [name, value] of Object.entries(load(OPTIONS_KEY, {}) ?? {})) {
  if (typeof value === typeof DEFAULTS[name]) options[name] = value;      // ignore anything unknown
}

function load(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}
function save(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* play on without saving */ }
}

// ---------- Keyboard ----------

const keys = new Set();
const GAME_KEYS = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'ShiftLeft', 'ShiftRight', 'KeyB', 'KeyC'];

addEventListener('keydown', event => {
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  if (state.mode === 'playing' && GAME_KEYS.includes(event.code)) {
    keys.add(event.code);
    event.preventDefault();
  } else if (event.repeat && event.target.type !== 'range') event.preventDefault();
  if (event.repeat) return;
  if (event.code === 'KeyP' || event.code === 'Escape') state.mode === 'paused' ? play() : pause();
  if (event.code === 'KeyX') useNova();
  if (event.code === 'KeyM') setOption('sound', !options.sound);
});
addEventListener('keyup', event => keys.delete(event.code));

// ---------- Joystick on the left, camera on the right. Each finger has its own job. ----------

const stick = { id: null, x: 0, y: 0, baseX: 0, baseY: 0 };
const cameraTurn = { id: null, yaw: 0, pitch: 0, idle: 9, lastX: 0, lastY: 0 };
const held = { boost: false, brake: false, fire: false };

canvas.addEventListener('pointerdown', event => {
  if (state.mode !== 'playing') return;
  if (event.pointerType === 'touch') document.body.classList.add('touch');
  if (event.clientX < innerWidth / 2 && stick.id === null) {
    canvas.setPointerCapture(event.pointerId);
    stick.id = event.pointerId;
    const home = $('stick').getBoundingClientRect();
    stick.baseX = options.floating ? event.clientX : home.x + home.width / 2;
    stick.baseY = options.floating ? event.clientY : home.y + home.height / 2;
    moveStick(event);
  } else if (event.clientX >= innerWidth / 2 && cameraTurn.id === null) {
    canvas.setPointerCapture(event.pointerId);
    Object.assign(cameraTurn, { id: event.pointerId, lastX: event.clientX, lastY: event.clientY, idle: 0 });
  }
});
canvas.addEventListener('pointermove', event => {
  if (event.pointerId === stick.id) moveStick(event);
  if (event.pointerId === cameraTurn.id) {
    const speed = 0.0055 * options.cameraSpeed;
    cameraTurn.yaw -= (event.clientX - cameraTurn.lastX) * speed;
    cameraTurn.pitch = clamp(cameraTurn.pitch + (event.clientY - cameraTurn.lastY) * speed, -0.25, 0.9);
    Object.assign(cameraTurn, { lastX: event.clientX, lastY: event.clientY, idle: 0 });
  }
});
for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(name, event => {
    if (event.pointerId === stick.id) dropStick();
    if (event.pointerId === cameraTurn.id) cameraTurn.id = null;
  });
}
canvas.addEventListener('contextmenu', event => event.preventDefault());

function moveStick(event) {
  const reach = options.stickSize * 0.4;
  let x = (event.clientX - stick.baseX) / reach, y = (event.clientY - stick.baseY) / reach;
  const length = Math.hypot(x, y);
  if (length > 1) { x /= length; y /= length; }
  stick.x = x;
  stick.y = y;
  drawStick();
}
function dropStick() { Object.assign(stick, { id: null, x: 0, y: 0 }); drawStick(); }
function drawStick() {
  const element = $('stick'), active = stick.id !== null;
  element.classList.toggle('active', active);
  element.style.translate = '';
  if (active && options.floating) {
    const home = element.getBoundingClientRect();
    element.style.translate = `${stick.baseX - home.x - home.width / 2}px ${stick.baseY - home.y - home.height / 2}px`;
  }
  $('knob').style.translate = `${stick.x * options.stickSize * 0.3}px ${stick.y * options.stickSize * 0.3}px`;
}

function releaseAll() {
  keys.clear();
  Object.assign(held, { boost: false, brake: false, fire: false });
  for (const button of document.querySelectorAll('.actions button')) button.classList.remove('down');
  dropStick();
  cameraTurn.id = null;
}

function holdButton(id, name) {
  const button = $(id);
  const set = on => { held[name] = on; button.classList.toggle('down', on); };
  button.addEventListener('pointerdown', event => { set(true); try { button.setPointerCapture(event.pointerId); } catch { /* finger already gone */ } });
  for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) button.addEventListener(event, () => set(false));
}

// Small movements of the thumb do nothing, then the effect grows slowly at first
function curve(value) {
  const size = Math.abs(value);
  return size < 0.12 ? 0 : Math.sign(value) * ((size - 0.12) / 0.88) ** 1.35;
}

function readInput() {
  const on = (...codes) => codes.some(code => keys.has(code)) ? 1 : 0;
  let drive = on('ArrowUp', 'KeyW') - on('ArrowDown', 'KeyS');
  let steer = on('ArrowLeft', 'KeyA') - on('ArrowRight', 'KeyD');
  if (stick.id !== null) {
    drive = clamp(-curve(stick.y) * 1.15, -1, 1);
    steer = -curve(stick.x);
  }
  return {
    drive, steer: clamp(steer * options.steering, -1.3, 1.3),
    wantsBoost: Boolean(on('ShiftLeft', 'ShiftRight') || held.boost),
    brake: Boolean(on('KeyB', 'KeyC') || held.brake),
    fire: Boolean(on('Space') || held.fire || options.autoFire),
  };
}

// ---------- Settings ----------

function setOption(name, value) {
  options[name] = value;
  save(OPTIONS_KEY, options);
  applyOption(name);
}

function applyOption(name) {
  const box = $(`option-${name}`), value = options[name];
  if (box.type === 'checkbox') box.checked = value; else box.value = value;
  if (name === 'shadows') graphics?.setShadows(value);
  if (name === 'detail') graphics?.setDetail(value);
  if (name === 'volume' || name === 'sound') sound.setVolume(options.sound ? options.volume : 0);
  if (name === 'autoFire') $('fireButton').hidden = value;
  if (name === 'stickSize') $('hud').style.setProperty('--stick', `${value}px`);
  if (name === 'stickX') $('hud').style.setProperty('--stick-x', `${value}px`);
  if (name === 'stickY') $('hud').style.setProperty('--stick-y', `${value}px`);
}

let previewTimer = 0;
function setupControls() {
  if (touchFirst) document.body.classList.add('touch');
  holdButton('boostButton', 'boost');
  holdButton('brakeButton', 'brake');
  holdButton('fireButton', 'fire');
  $('novaButton').addEventListener('pointerdown', useNova);
  for (const button of document.querySelectorAll('.actions button')) {
    button.addEventListener('mousedown', event => event.preventDefault());        // keep the keyboard on the game
    button.addEventListener('contextmenu', event => event.preventDefault());
  }
  for (const name of Object.keys(options)) {
    const box = $(`option-${name}`);
    applyOption(name);
    box.addEventListener(box.type === 'range' ? 'input' : 'change', () => {
      setOption(name, box.type === 'checkbox' ? box.checked : box.type === 'range' ? Number(box.value) : box.value);
      if (!name.startsWith('stick')) return;
      document.body.classList.add('preview');      // show the joystick for a moment while it changes
      clearTimeout(previewTimer);
      previewTimer = setTimeout(() => document.body.classList.remove('preview'), 1400);
    });
  }
  $('resetSettings').addEventListener('click', () => { for (const name of Object.keys(DEFAULTS)) setOption(name, DEFAULTS[name]); });
}
