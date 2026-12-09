export const $ = id => document.getElementById(id);
export const TAU = Math.PI * 2;
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const rand = (a, b) => a + Math.random() * (b - a);
export const smooth = (e0, e1, x) => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};
export function angDiff(a, b) {
  let d = b - a;
  while (d > Math.PI) d -= TAU;
  while (d < -Math.PI) d += TAU;
  return d;
}
export function mulberry32(a) {
  return function () {
    a |= 0;
    a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
export function hash2(x, z) {
  const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453;
  return s - Math.floor(s);
}
export function vnoise(x, z) {
  const xi = Math.floor(x), zi = Math.floor(z), xf = x - xi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), v = zf * zf * (3 - 2 * zf);
  return lerp(
    lerp(hash2(xi, zi), hash2(xi + 1, zi), u),
    lerp(hash2(xi, zi + 1), hash2(xi + 1, zi + 1), u),
    v,
  ) * 2 - 1;
}
export const fbm = (x, z) => vnoise(x, z) * 0.55 + vnoise(x * 2.07, z * 2.07) * 0.3 + vnoise(x * 4.3, z * 4.3) * 0.15;
export function wrapIndex(i, n) { return ((i % n) + n) % n; }
export function fmt(time) {
  const ms = Math.round(Math.max(0, time) * 1000);
  return Math.floor(ms / 60000) + ':' + String(Math.floor(ms / 1000) % 60).padStart(2, '0')
    + '.' + String(ms % 1000).padStart(3, '0');
}
export function shuffled(values) {
  const result = values.slice();
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

export const LAPS = 3;
export const PHYSICS_DT = 1 / 120;
export const G = 9.81;

export const ARCADE = 'arcade';
export const SIMULATION = 'simulation';
export const RACE = 'race';
export const CUP = 'cup';
export const TRIAL = 'trial';
export const CUP_POINTS = [15, 12, 10, 8, 6, 4, 2, 1];
export const CAMERA_MODES = ['체이스', '원거리', '후드', '범퍼'];

export const CC = [
  { name: '50cc', max: 48, acc: 30, ai: 0.86 },
  { name: '100cc', max: 60, acc: 36, ai: 0.93 },
  { name: '150cc', max: 72, acc: 42, ai: 0.98 },
];

export const SIM_AI_CLASSES = [
  { name: '클럽', grip: 4.9, brake: 4.8, pace: 0.78, pass: 0.72 },
  { name: '프로', grip: 6.3, brake: 6.1, pace: 0.89, pass: 0.95 },
  { name: '엘리트', grip: 7.6, brake: 7.3, pace: 0.98, pass: 1.15 },
];

// SI units. Aerodynamic areas combine the coefficient with reference area.
export const RACE_CARS = {
  f1:     { mass: 810,  kw: 575, wheelbase: 3.18, front: 0.46, cg: 0.32, mu: 1.39, aero: 1.40, drag: 0.82, vmax: 82, rearDrive: 1 },
  lmp:    { mass: 950,  kw: 510, wheelbase: 3.05, front: 0.46, cg: 0.38, mu: 1.36, aero: 1.18, drag: 0.70, vmax: 84, rearDrive: 0.78 },
  gt:     { mass: 1330, kw: 398, wheelbase: 2.73, front: 0.51, cg: 0.49, mu: 1.28, aero: 0.66, drag: 0.82, vmax: 75, rearDrive: 1 },
  muscle: { mass: 1590, kw: 490, wheelbase: 2.82, front: 0.55, cg: 0.54, mu: 1.15, aero: 0.21, drag: 0.94, vmax: 79, rearDrive: 1 },
  rally:  { mass: 1210, kw: 292, wheelbase: 2.58, front: 0.56, cg: 0.55, mu: 1.25, aero: 0.45, drag: 0.85, vmax: 65, rearDrive: 0.52 },
  buggy:  { mass: 990,  kw: 255, wheelbase: 2.46, front: 0.45, cg: 0.61, mu: 1.13, aero: 0.02, drag: 1.07, vmax: 57, rearDrive: 0.65 },
};
export const SIX_GEARS = [0.21, 0.34, 0.48, 0.64, 0.82, 1];

export const CHARS = [
  { name: '레오', emoji: '😎', look: 'helmet', color: 0xe53935, accent: 0xffffff, suit: 0xb71c1c },
  { name: '미아', emoji: '👩', look: 'hair', color: 0x1e88e5, accent: 0xffeb3b, suit: 0x0d47a1, hair: 0x6d4c41 },
  { name: '곰돌', emoji: '🐻', look: 'bear', color: 0x8d6e63, accent: 0xffcc80, suit: 0x5d4037 },
  { name: '냥냥', emoji: '🐱', look: 'cat', color: 0xff9800, accent: 0x212121, suit: 0xe65100 },
  { name: '로보', emoji: '🤖', look: 'robot', color: 0x90a4ae, accent: 0x00e5ff, suit: 0x455a64 },
  { name: '조이', emoji: '👽', look: 'alien', color: 0x64dd17, accent: 0x6a1b9a, suit: 0x33691e },
  { name: '펭구', emoji: '🐧', look: 'penguin', color: 0x263238, accent: 0xffa000, suit: 0x37474f },
  { name: '디노', emoji: '🦖', look: 'dino', color: 0x2e7d32, accent: 0xffeb3b, suit: 0x1b5e20 },
  { name: '카게', emoji: '🥷', look: 'ninja', color: 0x212121, accent: 0xd50000, suit: 0x111111 },
  { name: '판다', emoji: '🐼', look: 'panda', color: 0xf5f5f5, accent: 0x111111, suit: 0x424242 },
];

export const VEHICLES = [
  { id: 'f1', name: '포뮬러 F1', icon: '🏎️', spd: 1.05, acc: 1.0, hnd: 1.1, off: 0.40, desc: '최고속 · 코너링' },
  { id: 'lmp', name: '르망 프로토', icon: '🏁', spd: 1.06, acc: 0.95, hnd: 1.0, off: 0.42, desc: '최고속 특화' },
  { id: 'gt', name: 'GT 스포츠카', icon: '🚗', spd: 1.02, acc: 1.03, hnd: 1.02, off: 0.45, desc: '밸런스형' },
  { id: 'muscle', name: '머슬카', icon: '🚙', spd: 1.07, acc: 1.07, hnd: 0.86, off: 0.45, desc: '파워 · 둔한 핸들' },
  { id: 'rally', name: '랠리카', icon: '🚘', spd: 0.98, acc: 1.08, hnd: 1.05, off: 0.70, desc: '오프로드 강함' },
  { id: 'buggy', name: '샌드 버기', icon: '🛻', spd: 0.95, acc: 1.15, hnd: 1.03, off: 0.85, desc: '가속 · 오프로드' },
];

export const THEMES = {
  meadow: {
    skyTop: 0x2a74d8, skyHor: 0xcfeaff, fog: 0xcfe6f7, fogNear: 300, fogFar: 1700, sun: 0xfff1d6, sunI: 2.2, hemiS: 0xe3f2ff, hemiG: 0x55803f, hemiI: 0.75,
    low: 0x62c150, high: 0x3e8c34, rock: 0x8c8f78, snow: true, hills: 22, mount: 320, verge: 0x4fae3f, road: 0x8a8a92, curbA: 0xe53935, curbB: 0xffffff, wall: 'ads', sunDir: [0.5, 0.75, 0.35],
    terrainTex: 'grass', env: 'day',
  },
  desert: {
    skyTop: 0x3c6fb8, skyHor: 0xffc58a, fog: 0xf5c090, fogNear: 250, fogFar: 1500, sun: 0xffd2a0, sunI: 2.4, hemiS: 0xffe0c0, hemiG: 0xb07a40, hemiI: 0.7,
    low: 0xe7c27f, high: 0xd29a55, rock: 0xa65a2e, snow: false, hills: 28, mount: 260, verge: 0xd8aa66, road: 0x9c8672, curbA: 0xff7043, curbB: 0xfff3e0, wall: 'adobe', sunDir: [-0.6, 0.35, -0.6],
    terrainTex: 'sand', env: 'sunset',
  },
  castle: {
    skyTop: 0x050818, skyHor: 0x2a2468, fog: 0x1b1a48, fogNear: 180, fogFar: 1100, sun: 0xaab4ff, sunI: 0.9, hemiS: 0x8090ff, hemiG: 0x2a2050, hemiI: 0.65,
    low: 0x2f2858, high: 0x3d3272, rock: 0x201b40, snow: false, hills: 20, mount: 240, verge: 0x3a2f66, road: 0x5a5a78, curbA: 0xab47bc, curbB: 0x4fc3f7, wall: 'stone', night: true, sunDir: [0.3, 0.8, -0.5],
    terrainTex: null, env: 'night',
  },
  monza: {
    skyTop: 0x2f78d6, skyHor: 0xd8ecff, fog: 0xd6e6f2, fogNear: 350, fogFar: 1900, sun: 0xfff4e0, sunI: 2.3, hemiS: 0xe6f2ff, hemiG: 0x507a3c, hemiI: 0.75,
    low: 0x5aac46, high: 0x3f8a36, rock: 0x7d7d6c, snow: true, hills: 10, mount: 380, verge: 0x4ea83e, road: 0x7c7c86, curbA: 0xd32f2f, curbB: 0xffffff, wall: 'ads', fence: true, sunDir: [0.4, 0.7, 0.55],
    terrainTex: 'grass', env: 'day',
  },
  spa: {
    skyTop: 0x5b86b8, skyHor: 0xdfe6ec, fog: 0xc9d3db, fogNear: 200, fogFar: 1300, sun: 0xfff0dc, sunI: 1.9, hemiS: 0xe0e8f0, hemiG: 0x40603a, hemiI: 0.85,
    low: 0x4e9540, high: 0x2f6a2c, rock: 0x6c6c5e, snow: false, hills: 45, mount: 300, verge: 0x46883a, road: 0x76767f, curbA: 0xd32f2f, curbB: 0xffffff, wall: 'ads', fence: true, sunDir: [-0.3, 0.6, 0.6],
    terrainTex: 'grass', env: 'day',
  },
  monaco: {
    skyTop: 0x1a6fd6, skyHor: 0xcbeaff, fog: 0xc8e4f7, fogNear: 300, fogFar: 1750, sun: 0xfff5e0, sunI: 2.35, hemiS: 0xe2f4ff, hemiG: 0x3b6c8c, hemiI: 0.8,
    low: 0x1e7ab8, high: 0x5c855e, rock: 0x9b9588, snow: false, hills: 20, mount: 290, verge: 0x5c6670, road: 0x6f737d, curbA: 0xe53935, curbB: 0xffffff, wall: 'ads', fence: true, sunDir: [0.55, 0.72, 0.4],
    terrainTex: null, env: 'day',
  },
  silverstone: {
    skyTop: 0x3d74bd, skyHor: 0xdce7f0, fog: 0xd0dde8, fogNear: 320, fogFar: 1850, sun: 0xfff2dc, sunI: 2.1, hemiS: 0xe4edf6, hemiG: 0x486e3b, hemiI: 0.82,
    low: 0x559d45, high: 0x3f7e34, rock: 0x7a7e72, snow: false, hills: 8, mount: 110, verge: 0x488c3d, road: 0x747780, curbA: 0xc62828, curbB: 0xf4f4f4, wall: 'ads', fence: true, sunDir: [0.35, 0.65, 0.65],
    terrainTex: 'grass', env: 'day',
  },
  redbullring: {
    skyTop: 0x1d62cf, skyHor: 0xcfe8ff, fog: 0xc9e1f5, fogNear: 280, fogFar: 1750, sun: 0xfff6e5, sunI: 2.35, hemiS: 0xe5f3ff, hemiG: 0x447438, hemiI: 0.78,
    low: 0x52a642, high: 0x347430, rock: 0x7b7e76, snow: true, hills: 36, mount: 440, verge: 0x45923a, road: 0x787a82, curbA: 0xd50000, curbB: 0xffffff, wall: 'ads', fence: true, sunDir: [0.45, 0.78, 0.4],
    terrainTex: 'grass', env: 'day',
  },
  singapore: {
    skyTop: 0x050a1a, skyHor: 0x162850, fog: 0x101c3a, fogNear: 200, fogFar: 1350, sun: 0x9cbcff, sunI: 1.05, hemiS: 0x7d9be0, hemiG: 0x202840, hemiI: 0.72,
    low: 0x102842, high: 0x1e2c44, rock: 0x2a334a, snow: false, hills: 6, mount: 120, verge: 0x323a48, road: 0x565c6c, curbA: 0xe53935, curbB: 0xf8f9fb, wall: 'ads', fence: true, night: true, sunDir: [0.25, 0.85, -0.45],
    terrainTex: null, env: 'night',
  },
};

export const TRACKS = [
  {
    name: '버섯 초원 서킷', desc: '★☆☆☆☆ 입문', theme: 'meadow', scale: 1.6, halfW: 13, off: 9, smooth: 150, music: 't0',
    pts: [[0, 0], [120, 0], [200, -20], [245, -90], [215, -170], [135, -195], [60, -155], [-5, -175], [-85, -215], [-175, -185], [-215, -105], [-185, -30], [-100, 0]],
    elev: [0, 0, 2, 6, 8, 5, 2, 0, 3, 6, 4, 1, 0],
    boxes: [0.16, 0.46, 0.74], dashes: [[0.30, -5], [0.60, 5], [0.88, 0]],
  },
  {
    name: '선셋 사막 캐년', desc: '★★☆☆☆ 헤어핀', theme: 'desert', scale: 1.6, halfW: 12, off: 9, smooth: 150, music: 't1',
    pts: [[0, 0], [150, 10], [260, -40], [285, -140], [225, -215], [160, -160], [115, -175], [90, -250], [-20, -295], [-150, -265], [-195, -180], [-115, -150], [-100, -90], [-195, -45], [-140, 25]],
    elev: [0, 0, 3, 8, 12, 10, 8, 5, 2, 0, 3, 6, 5, 2, 0],
    boxes: [0.12, 0.42, 0.70], dashes: [[0.25, 4], [0.55, -4], [0.84, 0]],
  },
  {
    name: '별빛 캐슬 (야간)', desc: '★★★☆☆ 테크니컬', theme: 'castle', scale: 1.6, halfW: 12, off: 8, smooth: 150, music: 't2',
    pts: [[0, 0], [140, 0], [220, 60], [305, 25], [325, -80], [255, -155], [150, -130], [60, -205], [-60, -225], [-155, -165], [-120, -85], [-205, -30], [-155, 55], [-60, 60]],
    elev: [0, 0, 4, 8, 6, 2, 0, 3, 7, 10, 6, 3, 1, 0],
    boxes: [0.10, 0.38, 0.66, 0.9], dashes: [[0.22, 0], [0.52, 4], [0.80, -4]],
  },
  {
    name: '몬차 스피드 서킷', desc: '★★★★☆ 난이도 상 · 초고속 직선과 시케인', theme: 'monza', f1: true, scale: 1.35, halfW: 12, off: 7, smooth: 60, music: 't3', hard: 0.03,
    pts: [[0, 200], [0, -300], [0, -365], [12, -378], [34, -385], [40, -405], [36, -440], [40, -520], [80, -600], [160, -640], [215, -642], [235, -660], [258, -668], [280, -655], [330, -640], [358, -610], [372, -560], [368, -505], [355, -470], [330, -380], [292, -280], [292, -235], [275, -210], [255, -185], [250, -140], [220, -50], [180, 100], [160, 200], [150, 280], [110, 330], [50, 320], [10, 270]],
    elev: null,
    boxes: [0.08, 0.30, 0.52, 0.72, 0.9], dashes: [[0.03, 4], [0.62, -4], [0.8, 0]],
  },
  {
    name: '스파 아르덴 서킷', desc: '★★★★★ 난이도 최상 · 오 루즈 & 큰 고저차', theme: 'spa', f1: true, scale: 1.1, halfW: 12, off: 7, smooth: 60, music: 't4', hard: 0.04,
    pts: [[0, 200], [0, -40], [10, -90], [45, -105], [75, -80], [85, 0], [85, 150], [90, 240], [120, 275], [125, 315], [160, 350], [300, 400], [480, 450], [520, 462], [540, 485], [565, 490], [590, 515], [595, 550], [590, 610], [570, 640], [540, 625], [500, 600], [460, 610], [430, 650], [425, 700], [410, 740], [380, 760], [340, 800], [280, 800], [180, 760], [80, 650], [20, 520], [-20, 400], [-25, 340], [5, 300], [5, 265]],
    elev: [9, 12, 13, 13, 12, 8, 3, 0, 5, 13, 19, 25, 29, 29, 28, 27, 25, 23, 19, 17, 16, 14, 12, 9, 7, 6, 5, 4, 4, 5, 7, 8, 9, 9, 9, 9],
    boxes: [0.10, 0.33, 0.55, 0.78], dashes: [[0.28, 0], [0.86, 4]],
  },
  {
    name: '모나코 시가지 서킷', desc: '★★★★★ 난이도 최상 · 좁은 시가지와 헤어핀', theme: 'monaco', f1: true, scale: 1.22, halfW: 11, off: 5, smooth: 65, music: 't5', hard: 0.04,
    pts: [[0, 140], [0, -90], [18, -175], [80, -220], [165, -260], [260, -285], [350, -270], [395, -210], [375, -140], [305, -125], [270, -70], [325, -25], [405, 10], [415, 80], [355, 120], [285, 85], [240, 95], [275, 175], [340, 235], [305, 295], [215, 295], [140, 265], [115, 215], [75, 200], [50, 255], [75, 315], [30, 350], [-25, 325], [-18, 255], [0, 200]],
    elev: [1, 1, 3, 8, 14, 17, 16, 13, 10, 7, 5, 3, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
    boxes: [0.10, 0.34, 0.60, 0.82], dashes: [[0.04, 0], [0.56, -3], [0.88, 3]],
  },
  {
    name: '실버스톤 GP 서킷', desc: '★★★★☆ 난이도 상 · 고속 S커브와 광폭 서킷', theme: 'silverstone', f1: true, scale: 1.15, halfW: 13, off: 8, smooth: 60, music: 't6', hard: 0.03,
    pts: [[0, 140], [0, -130], [25, -215], [90, -240], [150, -200], [165, -140], [120, -95], [145, -35], [235, -10], [355, 10], [435, -25], [460, -90], [405, -135], [345, -120], [325, -190], [380, -260], [470, -290], [555, -250], [575, -175], [615, -130], [585, -65], [620, 10], [595, 125], [535, 240], [460, 330], [365, 350], [265, 310], [185, 265], [145, 310], [80, 315], [20, 275], [0, 215]],
    elev: null,
    boxes: [0.10, 0.32, 0.55, 0.78], dashes: [[0.24, 0], [0.68, -4], [0.92, 4]],
  },
  {
    name: '레드불 링 서킷', desc: '★★★☆☆ 난이도 중상 · 알프스 급경사와 고속 코너', theme: 'redbullring', f1: true, scale: 1.35, halfW: 12.5, off: 7.5, smooth: 55, music: 't7', hard: 0.025,
    pts: [[0, 140], [0, -130], [6, -205], [65, -225], [165, -205], [285, -170], [390, -120], [425, -55], [380, -5], [275, 10], [185, 25], [145, 85], [195, 140], [280, 140], [335, 190], [305, 255], [220, 285], [125, 295], [45, 270], [4, 215]],
    elev: [4, 10, 14, 15, 19, 25, 29, 28, 23, 17, 13, 10, 7, 5, 3, 1, 0, 1, 2, 3],
    boxes: [0.14, 0.40, 0.66, 0.88], dashes: [[0.22, 0], [0.74, -4]],
  },
  {
    name: '싱가포르 마리나 베이 (야간)', desc: '★★★★★ 난이도 최상 · 야간 시가지와 연속 코너', theme: 'singapore', f1: true, scale: 1.3, halfW: 11.5, off: 5.5, smooth: 60, music: 't8', hard: 0.04,
    pts: [[0, 150], [0, -130], [-18, -200], [30, -235], [75, -205], [120, -240], [215, -250], [325, -245], [395, -205], [410, -135], [350, -90], [285, -95], [260, -35], [320, 15], [405, 35], [455, 100], [440, 180], [375, 225], [305, 205], [260, 255], [195, 265], [145, 225], [105, 270], [40, 280], [0, 225]],
    elev: null,
    boxes: [0.12, 0.36, 0.62, 0.85], dashes: [[0.05, 0], [0.52, 3], [0.90, -3]],
  },
];

export const ITEMS = {
  mushroom: { icon: '🍄' },
  banana: { icon: '🍌' },
  green: { icon: '<span class="shell g"></span>' },
  red: { icon: '<span class="shell r"></span>' },
  star: { icon: '⭐' },
};

export function rollItem(rank, total) {
  const r = rank / Math.max(1, total - 1);
  let table;
  if (r < 0.2) table = [['banana', 45], ['green', 40], ['mushroom', 15]];
  else if (r < 0.6) table = [['green', 25], ['red', 30], ['mushroom', 25], ['banana', 15], ['star', 5]];
  else table = [['red', 30], ['mushroom3', 30], ['star', 22], ['mushroom', 18]];
  let s = table.reduce((a, b) => a + b[1], 0);
  let x = Math.random() * s;
  for (const [n, w] of table) {
    if ((x -= w) < 0) return n;
  }
  return table[0][0];
}

export const DRIFT_COLORS = [0xffe2a1, 0x40c4ff, 0xff9100, 0xe040fb];

export const AI_DRIVERS = [
  { pace: 1.025, grip: 1.06, attack: 1.2, apex: 0.56, side: 1 },
  { pace: 0.985, grip: 0.96, attack: 0.65, apex: 0.29, side: -1 },
  { pace: 1.015, grip: 1.12, attack: 1.05, apex: 0.57, side: -1 },
  { pace: 1.035, grip: 0.91, attack: 1.35, apex: 0.38, side: 1 },
  { pace: 1.0, grip: 1.03, attack: 0.9, apex: 0.45, side: -1 },
  { pace: 0.975, grip: 1.02, attack: 0.78, apex: 0.34, side: 1 },
  { pace: 1.006, grip: 1.08, attack: 0.94, apex: 0.49, side: 1 },
  { pace: 0.995, grip: 0.98, attack: 1.14, apex: 0.35, side: -1 },
  { pace: 1.018, grip: 1.01, attack: 1.27, apex: 0.51, side: 1 },
  { pace: 0.991, grip: 1.09, attack: 0.82, apex: 0.48, side: -1 },
];

export const AI_CLASSES = [
  { grip: 90, brake: 28, catchUp: 0.018, pass: 0.75 },
  { grip: 105, brake: 37, catchUp: 0.027, pass: 1 },
  { grip: 120, brake: 45, catchUp: 0.035, pass: 1.2 },
];

export const QUALITY = {
  low: {
    name: '저사양', pr: 0.7, aa: false, shadow: 0, pbr: false, carPbr: false,
    pbrMaps: false, hdri: false, bloom: false, headlightSpot: false, anisotropy: 2,
    deco: 0.2, clouds: 0, cell: 30, crowd: 60, fog: 0.55, treeShadow: false, fence: false, tone: false,
  },
  mid: {
    name: '보통', pr: 1.0, aa: true, shadow: 1024, pbr: false, carPbr: true,
    pbrMaps: true, hdri: true, bloom: false, headlightSpot: false, anisotropy: 4,
    deco: 0.6, clouds: 16, cell: 17, crowd: 220, fog: 0.85, treeShadow: false, fence: true,
  },
  high: {
    name: '고화질', pr: 1.2, aa: true, shadow: 1024, pbr: false, carPbr: true,
    pbrMaps: true, hdri: true, bloom: true, headlightSpot: false, anisotropy: 8,
    deco: 1.0, clouds: 28, cell: 16, crowd: 320, fog: 1.0, treeShadow: false, fence: true,
  },
};
export const Q_ORDER = ['low', 'mid', 'high'];
