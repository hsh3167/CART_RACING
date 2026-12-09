import { clamp, mulberry32 } from './constants.js';
import { scheduleRaceTimer, settings } from './state.js';

let bannerFn = () => {};
let optBtnFn = () => {};
export function setAudioCallbacks(bannerCb, optBtnCb) {
  bannerFn = bannerCb;
  optBtnFn = optBtnCb;
}
function toast(txt) { bannerFn(txt, 900); }

export const Sound = {
  ctx: null,
  on: settings.sfx,
  master: null,
  sfx: null,
  eng: null,
  engSub: null,
  engGain: null,
  filt: null,
  skidSrc: null,
  skidFilt: null,
  skidGain: null,
  noiseBuf: null,
  shiftDip: 0,
  lastShellWarn: 0,

  init() {
    if (this.ctx) return;
    try {
      const c = this.ctx = new (window.AudioContext || window.webkitAudioContext)();
      this.master = c.createGain();
      this.master.connect(c.destination);
      this.sfx = c.createGain();
      this.sfx.gain.value = this.on ? 0.9 : 0;
      this.sfx.connect(this.master);

      // Multi-harmonic engine synth (fundamental sawtooth + harmonic triangle)
      this.eng = c.createOscillator();
      this.eng.type = 'sawtooth';
      this.engSub = c.createOscillator();
      this.engSub.type = 'triangle';
      const subGain = c.createGain();
      subGain.gain.value = 0.55;

      this.filt = c.createBiquadFilter();
      this.filt.type = 'lowpass';
      this.filt.frequency.value = 500;
      this.filt.Q.value = 2.2;

      this.engGain = c.createGain();
      this.engGain.gain.value = 0;

      this.eng.connect(this.filt);
      this.engSub.connect(subGain);
      subGain.connect(this.filt);
      this.filt.connect(this.engGain);
      this.engGain.connect(this.sfx);
      this.eng.start();
      this.engSub.start();

      // Continuous noise buffer for tire screech & crashes
      const sr = c.sampleRate;
      const nb = c.createBuffer(1, sr * 2, sr);
      const data = nb.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
      this.noiseBuf = nb;

      this.skidSrc = c.createBufferSource();
      this.skidSrc.buffer = nb;
      this.skidSrc.loop = true;
      this.skidFilt = c.createBiquadFilter();
      this.skidFilt.type = 'bandpass';
      this.skidFilt.frequency.value = 1450;
      this.skidFilt.Q.value = 4.2;
      this.skidGain = c.createGain();
      this.skidGain.gain.value = 0;
      this.skidSrc.connect(this.skidFilt);
      this.skidFilt.connect(this.skidGain);
      this.skidGain.connect(this.sfx);
      this.skidSrc.start();

      Music.setup(c, this.master);
    } catch (e) {
      this.ctx = null;
    }
  },

  engine(speed, active, rpm, tyreSlip = 0, grounded = true) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const baseFreq = rpm ? 32 + rpm / 37 : 48 + Math.abs(speed) * 2.35;
    const dipMul = this.shiftDip > t ? 0.72 : 1;
    this.eng.frequency.setTargetAtTime(baseFreq, t, 0.045);
    this.engSub.frequency.setTargetAtTime(baseFreq * 1.98, t, 0.045);
    this.filt.frequency.setTargetAtTime((320 + Math.abs(speed) * 14 + (rpm ? rpm * 0.08 : 0)) * dipMul, t, 0.08);
    this.engGain.gain.setTargetAtTime(active ? 0.036 * dipMul : 0, t, 0.08);

    // Tire skid audio driven by tyreUse / drift slip
    const screech = active && grounded && Math.abs(speed) > 10 ? clamp(tyreSlip, 0, 1) : 0;
    this.skidFilt.frequency.setTargetAtTime(1250 + screech * 620, t, 0.06);
    this.skidGain.gain.setTargetAtTime(screech * 0.055, t, 0.05);
  },

  shift(up = true) {
    if (!this.ctx || !this.on) return;
    const t = this.ctx.currentTime;
    this.shiftDip = t + 0.09;
    if (up) this.beep(130, 0.06, 'triangle', 0.035, -35);
  },

  crash(force = 15) {
    if (!this.ctx || !this.on) return;
    const t = this.ctx.currentTime;
    const amt = clamp(force / 30, 0.2, 1);
    const s = this.ctx.createBufferSource();
    s.buffer = this.noiseBuf;
    const f = this.ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.setValueAtTime(520 + amt * 450, t);
    f.frequency.exponentialRampToValueAtTime(120, t + 0.16);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.14 * amt, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.17);
    s.connect(f); f.connect(g); g.connect(this.sfx);
    s.start(t, Math.random(), 0.18);
    this.beep(110 - amt * 35, 0.11, 'triangle', 0.08 * amt, -45);
  },

  shellWarning() {
    if (!this.ctx || !this.on) return;
    const now = performance.now();
    if (now - this.lastShellWarn < 380) return;
    this.lastShellWarn = now;
    this.beep(980, 0.06, 'square', 0.045);
    scheduleRaceTimer(() => this.beep(1320, 0.07, 'square', 0.045), 75);
  },

  beep(freq, dur = 0.12, type = 'square', vol = 0.08, slide = 0) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.linearRampToValueAtTime(Math.max(20, freq + slide), t + dur);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(this.sfx);
    o.start(t); o.stop(t + dur + 0.02);
  },

  toggle() {
    this.on = !this.on;
    settings.sfx = this.on;
    if (this.sfx) this.sfx.gain.value = this.on ? 0.9 : 0;
    toast(this.on ? '🔊 효과음 ON' : '🔇 효과음 OFF');
    optBtnFn();
  },
};

const SONG_DEFS = {
  menu: { seed: 11, root: 60, bpm: 116, minor: false, prog: [0, 4, 5, 3, 0, 4, 3, 4], style: 'pop', arp: true },
  t0: { seed: 23, root: 62, bpm: 142, minor: false, prog: [0, 3, 4, 0, 5, 3, 4, 4], style: 'rock', arp: false },
  t1: { seed: 37, root: 57, bpm: 128, minor: true, prog: [0, 0, 5, 4, 0, 3, 6, 4], style: 'rock', arp: true },
  t2: { seed: 53, root: 59, bpm: 150, minor: true, prog: [0, 5, 2, 6, 0, 5, 3, 4], style: 'dance', arp: true },
  t3: { seed: 77, root: 64, bpm: 160, minor: false, prog: [0, 4, 5, 3, 0, 4, 3, 4], style: 'dance', arp: true },
  t4: { seed: 91, root: 62, bpm: 152, minor: true, prog: [0, 6, 5, 6, 0, 3, 4, 4], style: 'rock', arp: true },
  t5: { seed: 109, root: 60, bpm: 146, minor: false, prog: [0, 5, 3, 4, 0, 2, 5, 4], style: 'pop', arp: true },
  t6: { seed: 127, root: 65, bpm: 156, minor: false, prog: [0, 4, 3, 4, 5, 3, 4, 0], style: 'rock', arp: true },
  t7: { seed: 149, root: 67, bpm: 154, minor: false, prog: [0, 3, 5, 4, 0, 4, 3, 4], style: 'rock', arp: false },
  t8: { seed: 173, root: 58, bpm: 158, minor: true, prog: [0, 5, 6, 4, 0, 3, 5, 4], style: 'dance', arp: true },
};
const SONGS = {};

function genSong(def) {
  const R = mulberry32(def.seed);
  const scale = def.minor ? [0, 2, 3, 5, 7, 8, 10] : [0, 2, 4, 5, 7, 9, 11];
  const d2m = (deg, base) => {
    const o = Math.floor(deg / 7);
    const i = ((deg % 7) + 7) % 7;
    return base + o * 12 + scale[i];
  };
  const chords = def.prog.map(d => [d, d + 2, d + 4]);
  const bars = 8;
  const mel = new Array(bars * 16).fill(null);
  const rhythms = [
    [0, 3, 6, 8, 10, 12, 14],
    [0, 2, 4, 6, 8, 11, 12, 14],
    [0, 4, 6, 8, 12, 14],
    [0, 3, 6, 10, 12],
    [0, 2, 3, 6, 8, 10, 11, 14],
    [0, 6, 8, 10, 12, 13, 14],
    [0, 2, 4, 8, 10, 12],
  ];
  const phrase = () => {
    const r1 = rhythms[Math.floor(R() * rhythms.length)];
    const r2 = rhythms[Math.floor(R() * rhythms.length)];
    const steps = [...r1, ...r2.map(s => s + 16)];
    let deg = 7 + [0, 2, 4][Math.floor(R() * 3)];
    return steps.map((s, i) => {
      deg = clamp(deg + [-2, -1, -1, 1, 1, 2, 0, 3, -3][Math.floor(R() * 9)], 4, 14);
      return { s, deg, len: (i < steps.length - 1 ? steps[i + 1] : 32) - s };
    });
  };
  const A = phrase(), B = phrase(), C = phrase();
  [A, B, A, C].forEach((ph, pi) => ph.forEach(n => {
    const bar = pi * 2 + Math.floor(n.s / 16);
    let deg = n.deg;
    if (n.s % 8 === 0) {
      let best = deg, bd = 99;
      for (const c of chords[bar]) {
        for (const o of [0, 7, 14]) {
          const cd = c + o;
          if (Math.abs(cd - deg) < bd) { bd = Math.abs(cd - deg); best = cd; }
        }
      }
      deg = best;
    }
    mel[pi * 32 + n.s] = { deg, len: Math.min(n.len, 8) };
  }));
  return { bpm: def.bpm, bars, root: def.root, chords, mel, style: def.style, arp: def.arp, d2m };
}

export const Music = {
  ctx: null,
  out: null,
  live: null,
  liveOut: null,
  on: settings.bgm,
  cur: null,
  curName: null,
  src: null,
  noise: null,
  pending: null,
  buffers: {},
  jobs: {},

  setup(c, dest) {
    this.live = c;
    this.liveOut = c.createGain();
    this.liveOut.gain.value = this.on ? 0.5 : 0;
    this.liveOut.connect(dest);
    if (this.pending) {
      const p = this.pending;
      this.pending = null;
      this.play(p);
    }
  },

  render(name) {
    if (this.buffers[name]) return Promise.resolve(this.buffers[name]);
    if (this.jobs[name]) return this.jobs[name];
    const song = SONGS[name] || (SONGS[name] = genSong(SONG_DEFS[name]));
    const sd = 60 / song.bpm / 4, steps = song.bars * 16, sr = 32000;
    const oc = new OfflineAudioContext(1, Math.ceil(steps * sd * sr), sr);
    this.ctx = oc;
    this.cur = song;
    this.out = oc.createGain();
    this.out.gain.value = 0.8;
    const comp = oc.createDynamicsCompressor();
    this.out.connect(comp);
    comp.connect(oc.destination);
    const nb = oc.createBuffer(1, sr, sr);
    const d = nb.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    this.noise = nb;
    for (let st = 0; st < steps; st++) this.playStep(st, st * sd, sd);
    this.ctx = null;
    this.out = null;
    this.cur = null;
    return this.jobs[name] = oc.startRendering().then(buf => { this.buffers[name] = buf; return buf; });
  },

  play(name) {
    if (!this.live) { this.pending = name; return; }
    if (this.curName === name) return;
    this.stop();
    this.curName = name;
    this.render(name).then(buf => {
      if (this.curName !== name) return;
      const s = this.live.createBufferSource();
      s.buffer = buf;
      s.loop = true;
      s.connect(this.liveOut);
      s.start();
      this.src = s;
    }).catch(() => { });
  },

  setRate(r) {
    if (this.src && this.live) this.src.playbackRate.setTargetAtTime(r, this.live.currentTime, 0.3);
  },

  stop() {
    this.curName = null;
    this.pending = null;
    if (this.src) {
      try { this.src.stop(); } catch (e) { }
      this.src = null;
    }
  },

  toggle() {
    this.on = !this.on;
    settings.bgm = this.on;
    if (this.liveOut) this.liveOut.gain.value = this.on ? 0.5 : 0;
    toast(this.on ? '🎵 BGM ON' : '🎵 BGM OFF');
    optBtnFn();
  },

  tone(freq, t, dur, type, vol, cut = 4000, det = 0) {
    const c = this.ctx, o = c.createOscillator(), g = c.createGain(), f = c.createBiquadFilter();
    o.type = type; o.frequency.value = freq; o.detune.value = det;
    f.type = 'lowpass'; f.frequency.value = cut;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.01);
    g.gain.setValueAtTime(vol, t + Math.max(0.02, dur * 0.6));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(f); f.connect(g); g.connect(this.out);
    o.start(t); o.stop(t + dur + 0.05);
  },

  drum(kind, t) {
    const c = this.ctx;
    if (kind === 'kick') {
      const o = c.createOscillator(), g = c.createGain();
      o.frequency.setValueAtTime(150, t);
      o.frequency.exponentialRampToValueAtTime(40, t + 0.15);
      g.gain.setValueAtTime(0.9, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
      o.connect(g); g.connect(this.out);
      o.start(t); o.stop(t + 0.3);
      return;
    }
    const s = c.createBufferSource();
    s.buffer = this.noise;
    const f = c.createBiquadFilter(), g = c.createGain();
    if (kind === 'snare') {
      f.type = 'bandpass'; f.frequency.value = 1800; f.Q.value = 0.8;
      g.gain.setValueAtTime(0.5, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
      this.tone(190, t, 0.08, 'triangle', 0.25);
    } else {
      f.type = 'highpass'; f.frequency.value = 7000;
      const l = kind === 'ohat' ? 0.15 : 0.04;
      g.gain.setValueAtTime(kind === 'ohat' ? 0.18 : 0.14, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + l);
    }
    s.connect(f); f.connect(g); g.connect(this.out);
    s.start(t, Math.random() * 0.5, 0.3);
  },

  playStep(step, t, sd) {
    const s = this.cur, bar = Math.floor(step / 16), st = step % 16;
    const ch = s.chords[bar], mf = m => 440 * Math.pow(2, (m - 69) / 12);
    if (s.style === 'dance') {
      if (st % 4 === 0) this.drum('kick', t);
      if (st === 4 || st === 12) this.drum('snare', t);
      if (st % 4 === 2) this.drum('ohat', t);
      else if (st % 2 === 1) this.drum('hat', t);
    } else if (s.style === 'rock') {
      if (st === 0 || st === 8 || st === 10) this.drum('kick', t);
      if (st === 4 || st === 12) this.drum('snare', t);
      if (st % 2 === 0) this.drum('hat', t);
      if (bar === 7 && st >= 12) this.drum('snare', t);
    } else {
      if (st === 0 || st === 10) this.drum('kick', t);
      if (st === 8) this.drum('snare', t);
      if (st % 4 === 2) this.drum('hat', t);
    }
    if (st === 0) {
      for (const d of ch) {
        const m = s.d2m(d, s.root - 12);
        this.tone(mf(m), t, sd * 16, 'sawtooth', 0.03, 1100, -8);
        this.tone(mf(m), t, sd * 16, 'sawtooth', 0.03, 1100, 8);
      }
    }
    if (st % 2 === 0) {
      const pat = s.style === 'pop' ? [0, 0, 7, 0, 12, 0, 7, 0] : [0, 0, 12, 0, 0, 12, 7, 12];
      const m = s.d2m(ch[0], s.root - 24) + pat[st / 2];
      this.tone(mf(m), t, sd * 1.8, 'sawtooth', 0.16, 500);
    }
    if (s.arp && st % 2 === 1) {
      const m = s.d2m(ch[(st >> 1) % 3], s.root + 12);
      this.tone(mf(m), t, sd * 0.9, 'triangle', 0.04, 5000);
    }
    const n = s.mel[step];
    if (n) {
      const m = s.d2m(n.deg, s.root);
      const dur = n.len * sd * 0.92;
      this.tone(mf(m), t, dur, 'square', 0.05, 2600, -6);
      this.tone(mf(m), t, dur, 'square', 0.036, 2600, 7);
    }
  },
};
