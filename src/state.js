import {
  ARCADE, SIMULATION, RACE, QUALITY, TRACKS, CHARS, VEHICLES,
} from './constants.js';

const PREFS_KEY = 'super-kart-v5-prefs';

function loadPrefs() {
  let savedQ = null;
  let savedGhost = true;
  try {
    savedQ = localStorage.getItem('super-kart-v3-quality');
    savedGhost = localStorage.getItem('super-kart-v3-ghost') !== 'off';
  } catch (e) { }

  let raw = {};
  let hasSavedQuality = Boolean(QUALITY[savedQ]);
  try {
    const parsed = JSON.parse(localStorage.getItem(PREFS_KEY) || '{}');
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) raw = parsed;
    if (QUALITY[raw.q]) hasSavedQuality = true;
  } catch (e) { }

  const clampIdx = (v, arr) => Number.isInteger(v) && v >= 0 && v < arr.length ? v : 0;
  const driving = raw.driving === SIMULATION ? SIMULATION : ARCADE;
  const selectedClass = {
    arcade: Number.isInteger(raw.selectedClass?.arcade) ? Math.max(0, Math.min(2, raw.selectedClass.arcade)) : 0,
    simulation: Number.isInteger(raw.selectedClass?.simulation) ? Math.max(0, Math.min(2, raw.selectedClass.simulation)) : 0,
  };

  return {
    autoQ: !hasSavedQuality,
    settings: {
      char: clampIdx(raw.char, CHARS),
      veh: clampIdx(raw.veh, VEHICLES),
      track: clampIdx(raw.track, TRACKS),
      cc: selectedClass[driving],
      selectedClass,
      mode: ['race', 'cup', 'trial'].includes(raw.mode) ? raw.mode : RACE,
      driving,
      q: QUALITY[raw.q] ? raw.q : (QUALITY[savedQ] ? savedQ : 'mid'),
      bgm: typeof raw.bgm === 'boolean' ? raw.bgm : true,
      sfx: typeof raw.sfx === 'boolean' ? raw.sfx : true,
      ghost: typeof raw.ghost === 'boolean' ? raw.ghost : savedGhost,
      cornerAssist: typeof raw.cornerAssist === 'boolean' ? raw.cornerAssist : true,
      abs: typeof raw.abs === 'boolean' ? raw.abs : true,
      tcs: typeof raw.tcs === 'boolean' ? raw.tcs : true,
      steerAssist: typeof raw.steerAssist === 'boolean' ? raw.steerAssist : true,
      camMode: Number.isInteger(raw.camMode) && raw.camMode >= 0 && raw.camMode <= 3 ? raw.camMode : 0,
      autoAccel: typeof raw.autoAccel === 'boolean' ? raw.autoAccel : false,
      touchControls: ['auto', 'on', 'off'].includes(raw.touchControls) ? raw.touchControls : 'auto',
    },
  };
}

const initial = loadPrefs();

export const store = {
  renderer: null,
  scene: null,
  camera: null,
  sun: null,
  skyMesh: null,
  envRT: null,
  track: null,
  theme: null,
  karts: [],
  player: null,
  projectiles: [],
  boxes: [],
  dashes: [],
  anims: [],
  state: 'menu',
  stateBefore: 'race',
  raceTime: 0,
  countT: 0,
  finishShowT: 0,
  raceLite: false,
  manualRaceQuality: false,
  prScale: 1,
  autoQ: initial.autoQ,
  gpuName: '',
  softGPU: false,
  reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
  settings: initial.settings,
  cup: {
    active: false,
    round: 0,
    totalRounds: TRACKS.length,
    roster: [],
    standings: {},
    lastPoints: {},
  },
  onLapCallback: null,
  onPlayerFinishCallback: null,
};

export const settings = store.settings;
export const Q = () => QUALITY[settings.q];
export const arcadeMode = () => settings.driving === ARCADE;
export const simulationMode = () => settings.driving === SIMULATION;
export const isDriving = () => store.state === 'race' || store.state === 'countdown';

export function savePrefs() {
  try {
    settings.selectedClass[settings.driving] = settings.cc;
    localStorage.setItem(PREFS_KEY, JSON.stringify({
      ...settings,
    }));
    localStorage.setItem('super-kart-v3-quality', settings.q);
    localStorage.setItem('super-kart-v3-ghost', settings.ghost ? 'on' : 'off');
  } catch (e) { }
}

const activeTimers = new Set();

export function scheduleRaceTimer(fn, ms) {
  const id = setTimeout(() => {
    activeTimers.delete(id);
    fn();
  }, ms);
  activeTimers.add(id);
  return id;
}

export function clearRaceTimers() {
  for (const id of activeTimers) clearTimeout(id);
  activeTimers.clear();
}
