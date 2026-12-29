/*
  sound.js - every sound is made in code: tones for the motor and the beetles,
  filtered noise for wheels, boost and explosions. There are no audio files.
*/
const sound = {
  audio: null, master: null, noise: null, loops: null, volume: 0,

  unlock() {                            // browsers only allow sound after a click
    try {
      if (!this.audio) this.build();
      this.audio.resume().catch(() => {});
    } catch { this.audio = null; }
  },

  build() {
    const audio = this.audio = new AudioContext();
    this.master = audio.createGain();
    this.master.gain.value = this.volume;
    this.master.connect(audio.createDynamicsCompressor()).connect(audio.destination);
    this.noise = audio.createBuffer(1, audio.sampleRate, audio.sampleRate);
    const data = this.noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;

    const gain = () => { const g = audio.createGain(); g.gain.value = 0; g.connect(this.master); return g; };
    const filter = (type, frequency, to) => { const f = audio.createBiquadFilter(); f.type = type; f.frequency.value = frequency; f.connect(to); return f; };
    const hiss = to => { const s = audio.createBufferSource(); s.buffer = this.noise; s.loop = true; s.connect(to); s.start(); };
    const motorGain = gain(), motorFilter = filter('lowpass', 400, motorGain);
    const tones = ['sawtooth', 'square'].map(type => { const t = audio.createOscillator(); t.type = type; t.connect(motorFilter); t.start(); return t; });
    const wheels = gain(), boost = gain(), slide = gain(), wind = gain();
    hiss(filter('lowpass', 260, wheels));
    const boostFilter = filter('bandpass', 700, boost); hiss(boostFilter);
    hiss(filter('bandpass', 1900, slide));
    hiss(filter('bandpass', 420, wind));
    this.loops = { motorGain, motorFilter, tones, wheels, boost, boostFilter, slide, wind };
  },

  setVolume(volume) {
    this.volume = volume;
    if (this.audio) this.master.gain.setTargetAtTime(volume, this.audio.currentTime, 0.03);
  },

  // Called every frame: the running sounds follow the rover
  drive(rover, boost, running) {
    if (!this.audio) return;
    const now = this.audio.currentTime, l = this.loops, speed = Math.abs(rover.speed);
    const set = (param, value, time = 0.07) => param.setTargetAtTime(value, now, time);
    const gear = Math.min(3, Math.floor(speed / 7)), inGear = speed / 7 - gear;      // the pitch rises and drops with each gear
    const pitch = 42 + gear * 7 + inGear * 30 + Math.abs(rover.throttle) * 8 + boost * 16;
    set(l.tones[0].frequency, pitch);
    set(l.tones[1].frequency, pitch * 0.502);
    set(l.motorFilter.frequency, 220 + speed * 16 + Math.abs(rover.throttle) * 260 + boost * 500);
    set(l.motorGain.gain, running ? 0.045 + Math.abs(rover.throttle) * 0.035 : 0);
    set(l.wheels.gain, running && rover.grounded ? Math.min(0.3, speed * 0.008 + rover.jolt * 0.2) : 0);
    set(l.boost.gain, running ? boost * 0.2 : 0);
    set(l.boostFilter.frequency, 500 + boost * 900);
    set(l.slide.gain, running && rover.grounded && speed > 4 ? Math.min(0.1, Math.max(0, rover.sliding - 1.5) * 0.03 + (rover.braking ? 0.05 : 0)) : 0);
    set(l.wind.gain, running ? 0.012 + speed * 0.001 : 0.008);
  },

  tone(from, to, seconds, type = 'square', volume = 0.05, delay = 0) {
    if (!this.audio || !this.volume) return;
    const start = this.audio.currentTime + delay, tone = this.audio.createOscillator(), gain = this.audio.createGain();
    tone.type = type;
    tone.frequency.setValueAtTime(from, start);
    tone.frequency.exponentialRampToValueAtTime(to, start + seconds);
    gain.gain.setValueAtTime(volume, start);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + seconds);
    tone.connect(gain).connect(this.master);
    tone.start(start);
    tone.stop(start + seconds);
  },
  crash(seconds, frequency, volume) {   // a short piece of noise
    if (!this.audio || !this.volume) return;
    const now = this.audio.currentTime, source = this.audio.createBufferSource(), filter = this.audio.createBiquadFilter(), gain = this.audio.createGain();
    source.buffer = this.noise;
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(frequency, now);
    filter.frequency.exponentialRampToValueAtTime(60, now + seconds);
    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + seconds);
    source.connect(filter).connect(gain).connect(this.master);
    source.start(now, Math.random() * 0.5);
    source.stop(now + seconds);
  },

  shot() { this.tone(620, 240, 0.07, 'square', 0.025); },
  spit() { this.tone(340, 150, 0.18, 'sine', 0.07); },
  alert() { this.tone(500, 900, 0.09, 'triangle', 0.06); this.tone(700, 1200, 0.09, 'triangle', 0.05, 0.1); },
  windup(big) { this.tone(big ? 70 : 160, big ? 240 : 520, big ? 0.8 : 0.4, 'sawtooth', big ? 0.09 : 0.035); },
  hitBeetle() { this.tone(190, 120, 0.05, 'square', 0.02); },
  defeat(big) { this.crash(big ? 1.2 : 0.3, big ? 1500 : 1100, big ? 0.5 : 0.22); this.tone(420, 60, big ? 0.9 : 0.25, 'triangle', 0.13); },
  impact(speed) { this.crash(0.25, 500, Math.min(0.5, speed * 0.03)); this.tone(90, 38, 0.2, 'sine', Math.min(0.35, speed * 0.02)); },
  hurt() { this.crash(0.3, 900, 0.3); this.tone(200, 50, 0.3, 'sawtooth', 0.08); },
  pickup() { this.tone(440, 990, 0.2, 'sine', 0.12); },
  boost() { this.crash(0.4, 2600, 0.16); },
  denied() { this.tone(140, 110, 0.12, 'square', 0.04); },
  novaCharge() { this.tone(80, 900, 0.4, 'sawtooth', 0.07); },
  nova() { this.crash(1.4, 3000, 0.5); this.tone(160, 30, 1.2, 'sine', 0.35); },
  ready() { this.tone(660, 660, 0.09, 'sine', 0.08); this.tone(990, 990, 0.16, 'sine', 0.08, 0.1); },
  wave(boss) { this.tone(boss ? 110 : 220, boss ? 82 : 330, 0.5, 'triangle', 0.14); },
  complete() { [523, 659, 784].forEach((f, i) => this.tone(f, f, 0.22, 'triangle', 0.1, i * 0.12)); },
};
