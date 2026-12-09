import {
  $, AI_CLASSES, CAMERA_MODES, CC, CHARS, CUP, CUP_POINTS, DRIFT_COLORS, ITEMS,
  LAPS, PHYSICS_DT, QUALITY, Q_ORDER, RACE, RACE_CARS, SIM_AI_CLASSES, THEMES, TRACKS, TRIAL, VEHICLES,
  angDiff, clamp, fmt, lerp, shuffled, smooth, wrapIndex,
} from './constants.js';
import {
  Q, arcadeMode, clearRaceTimers, isDriving, savePrefs, scheduleRaceTimer,
  settings, simulationMode, store,
} from './state.js';
import { clearEnvCache, loadHDRI, makeTextures, preloadCoreAssets } from './assets.js';
import { PostFX } from './postfx.js';
import { Music, Sound, setAudioCallbacks } from './audio.js';
import { buildCar } from './vehicles.js';
import {
  cameraShake, decayCameraShake, disposeScene, effects, emitV3, initEffects,
  recordSkid, setSpeedEffect, speedEffect, updateEffects,
} from './effects.js';
import { buildTrack, buildWorld, gridSlot, makeSky } from './circuit.js';
import {
  Kart, currentMax, driftLevel, groundY, hasIncomingRedShell, progress,
  ranking, resolveKartContacts, returnToCourse, snapshotKart, updateKart, updateProjectiles,
} from './physics.js';
import { aiInput } from './ai.js';
import {
  beginTrialLap, drawTrialGhost, initTimeTrial, invalidateTimeTrial,
  readTrialRecords, recordDelta, sampleTrialLap, trialSectorLabel,
} from './trial.js';
import {
  clearTouchInput, initTouchControls, readTouchInput, updateTouchVisibility,
} from './touch.js';

// ================= 전역 런타임 변수 =================
let physicsLag = 0, hudLag = 0, minimapLag = 0;
let camHeading = 0, lookBack = false, lastCount = null;
let jumpQueued = false, itemQueued = false, itemBackQueued = false;
let fpsFrames = 0, fpsTime = 0, lowFpsWindows = 0;
const FRAME_GAP_LIMIT = 0.25;
const frameSamples = [];
let frameWriteIndex = 0, frameStalls = 0, consecutiveStalls = 0;
let lastT = performance.now();

// ================= 입력 =================
const keys = {};
const KEY_HOP = ['Space', 'ShiftLeft', 'ShiftRight'];
const KEY_ITEM = ['KeyE', 'KeyQ', 'KeyF'];
const KEY_BRAKE = ['ArrowDown', 'KeyS', 'KeyZ'];
const isHeld = group => group.some(key => keys[key]);

addEventListener('keydown', e => {
  const code = e.code;
  if (store.state !== 'menu' && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(code)
    && !e.target.closest?.('button')) e.preventDefault();
  if (isDriving() && !e.repeat && !e.target.closest?.('button')) {
    if (KEY_HOP.includes(code) && !isHeld(KEY_HOP)) jumpQueued = true;
    if (KEY_ITEM.includes(code) && !isHeld(KEY_ITEM) && !itemQueued) {
      itemQueued = true;
      itemBackQueued = isHeld(KEY_BRAKE);
    }
  }
  keys[code] = true;
  firstInteract();
  if (e.repeat) return;
  if (code === 'Escape' || code === 'KeyP') togglePause();
  if (code === 'KeyM') { Sound.toggle(); savePrefs(); }
  if (code === 'KeyB') { Music.toggle(); savePrefs(); }
  if (code === 'KeyV' && isDriving()) cycleCameraMode();
  if (code === 'KeyR' && store.state === 'race') returnToCourse(store.player);
  if (code === 'Enter' && store.state === 'menu' && !e.target.closest?.('button')) startRace();
});

addEventListener('keyup', e => { keys[e.code] = false; });

function clearQueuedInput() {
  jumpQueued = itemQueued = itemBackQueued = false;
}

function clearInput() {
  for (const key in keys) keys[key] = false;
  clearQueuedInput();
  clearTouchInput();
}

addEventListener('blur', clearInput);
addEventListener('visibilitychange', () => {
  if (document.hidden && isDriving()) togglePause('hidden');
  lastT = performance.now();
  physicsLag = 0;
});
addEventListener('pointerdown', () => firstInteract());

let interacted = false;
function firstInteract() {
  if (interacted) return;
  interacted = true;
  Sound.init();
  if (Sound.ctx && Sound.ctx.state === 'suspended') Sound.ctx.resume();
  if (store.state === 'menu') Music.play('menu');
}

let padPausePrev = false, padHopPrev = false, padItemPrev = false, padCamPrev = false;
function readInput() {
  const k = keys;
  const touch = readTouchInput();
  let steer = (k.ArrowRight || k.KeyD ? 1 : 0) - (k.ArrowLeft || k.KeyA ? 1 : 0);
  if (touch.steer !== 0) steer = touch.steer;
  let accel = !!(k.ArrowUp || k.KeyW || k.KeyX) || touch.accel;
  let brake = isHeld(KEY_BRAKE) || touch.brake;
  let hop = isHeld(KEY_HOP) || touch.hop;
  let back = !!(k.KeyC) || touch.back;
  let throttle = accel ? 1 : 0;
  let brakeAmount = brake ? 1 : 0;
  const pads = navigator.getGamepads ? navigator.getGamepads() : [];
  let padPaused = false, padHop = false, padItem = false, padCam = false;
  for (const gp of pads) {
    if (!gp) continue;
    const b = i => gp.buttons[i] && gp.buttons[i].pressed;
    const ax = gp.axes[0] || 0;
    if (Math.abs(ax) > 0.2) steer = ax;
    if (b(14)) steer = -1;
    if (b(15)) steer = 1;
    throttle = Math.max(throttle, b(0) ? 1 : 0, gp.buttons[7]?.value || 0);
    brakeAmount = Math.max(brakeAmount, b(1) || gp.axes[1] > 0.6 ? 1 : 0, gp.buttons[6]?.value || 0);
    accel ||= throttle > 0.04;
    brake ||= brakeAmount > 0.04;
    padHop = Boolean(b(5));
    padItem = Boolean(b(4) || b(3));
    padCam = Boolean(b(2) && b(3));
    hop ||= padHop;
    back = back || (b(2) && !b(3));
    padPaused = Boolean(b(9));
    break;
  }
  if (padPaused && !padPausePrev) togglePause();
  if (padCam && !padCamPrev && isDriving()) cycleCameraMode();
  padPausePrev = padPaused;
  padCamPrev = padCam;
  const inp = {
    steer: clamp(steer, -1, 1),
    accel,
    brake,
    throttle,
    brakeAmount,
    hop,
    back,
    hopPressed: (padHop && !padHopPrev) || touch.hopPressed,
    itemPressed: (padItem && !padItemPrev) || touch.itemPressed,
  };
  padHopPrev = padHop;
  padItemPrev = padItem;
  return inp;
}

// ================= HUD & 배너 =================
function banner(txt, ms) {
  const b = $('banner');
  b.textContent = txt;
  b.classList.add('show');
  clearTimeout(b._t);
  b._t = scheduleRaceTimer(() => b.classList.remove('show'), ms);
}
function toast(txt) { banner(txt, 900); }

setAudioCallbacks(banner, updateOptBtns);
store.onBannerCallback = banner;

store.onLapCallback = (k, lapTime, isNewBest) => {
  const bestSuffix = k.lap >= 3 && isNewBest && settings.mode !== TRIAL ? ` · ⚡ 최고 랩 ${fmt(lapTime)}` : '';
  if (k.lap === LAPS) {
    banner('🔔 마지막 랩!' + bestSuffix, 2000);
    Sound.beep(880, 0.15);
    scheduleRaceTimer(() => Sound.beep(1100, 0.25), 160);
    Music.setRate(1.07);
  } else if (k.lap > 1) {
    banner('LAP ' + k.lap + '/' + LAPS + bestSuffix, 1400);
    Sound.beep(760, 0.15);
  }
};

store.onPlayerFinishCallback = playerFinished;

function cycleCameraMode() {
  settings.camMode = (settings.camMode + 1) % CAMERA_MODES.length;
  savePrefs();
  toast('📷 시점: ' + CAMERA_MODES[settings.camMode]);
  updateAssistButtons();
}

// ================= 레이스 & 챔피언십 =================
function resetCupState() {
  store.cup = {
    active: false,
    round: 0,
    totalRounds: TRACKS.length,
    roster: [],
    standings: {},
    lastPoints: {},
  };
}

function simVehiclePool(pv) {
  if (!simulationMode()) return shuffled(VEHICLES);
  const myVmax = RACE_CARS[pv.id].vmax;
  const matched = VEHICLES.filter(v => Math.abs(RACE_CARS[v.id].vmax - myVmax) <= 10);
  return shuffled(matched.length >= 2 ? matched : VEHICLES);
}

function initCup() {
  const pc = CHARS[settings.char], pv = VEHICLES[settings.veh];
  const others = shuffled(CHARS.filter((_, i) => i !== settings.char)).slice(0, 7);
  const vehPool = simVehiclePool(pv);
  const roster = [
    { ch: pc, veh: pv, isPlayer: true },
    ...others.map((ch, idx) => ({ ch, veh: vehPool[idx % vehPool.length], isPlayer: false })),
  ];
  const standings = {};
  for (const r of roster) standings[r.ch.name] = 0;
  store.cup = {
    active: true,
    round: 0,
    totalRounds: TRACKS.length,
    roster,
    standings,
    lastPoints: {},
  };
  settings.track = 0;
}

function startRace(keepCup = false) {
  if (store.state === 'loading') return;
  if (settings.mode === CUP && !keepCup) {
    initCup();
  } else if (settings.mode !== CUP) {
    resetCupState();
  }
  clearRaceTimers();
  store.state = 'loading';
  firstInteract();
  ['menu', 'results', 'pause'].forEach(id => $(id).classList.add('hidden'));
  $('loading').classList.remove('hidden');
  setTimeout(() => {
    try { buildRace(); }
    catch (error) { showGameError(error); toMenu(); }
  }, 40);
}

const previewCache = {};

function buildRace() {
  clearRaceTimers();
  store.raceLite = store.manualRaceQuality = false;
  resetFrameStats();
  frameStalls = 0;
  consecutiveStalls = 0;
  applyQuality();
  if (Sound.ctx) Music.render(TRACKS[settings.track].music);
  physicsLag = hudLag = minimapLag = 0;
  clearQueuedInput();
  clearTouchInput();
  lookBack = false;
  disposeScene(store.scene);
  store.envRT?.dispose();
  store.envRT = null;

  const def = TRACKS[settings.track];
  const track = previewCache[def.name] || (previewCache[def.name] = buildTrack(def));
  store.track = track;
  buildWorld(track);
  initEffects();
  PostFX.init(store.renderer, store.scene, store.camera, store.theme.night);

  const trial = settings.mode === TRIAL;
  $('posWrap').classList.toggle('hidden', trial);
  $('itemBox').classList.toggle('hidden', trial || simulationMode());
  $('arcadeGauge')?.classList.toggle('hidden', simulationMode());
  $('simTelemetry').classList.toggle('hidden', arcadeMode());
  $('shellWarn')?.classList.add('hidden');
  $('draftTag')?.classList.add('hidden');
  $('modeTag').textContent = (simulationMode() ? '고급 · 레이싱' : '초급 · 아케이드')
    + (settings.mode === CUP ? ` · 컵 ${store.cup.round + 1}/${store.cup.totalRounds}` : '');
  $('center').classList.remove('show');
  $('banner').classList.remove('show');

  store.karts = [];
  store.projectiles = [];
  store.finishShowT = 0;

  let order;
  if (trial) {
    order = [{ ch: CHARS[settings.char], veh: VEHICLES[settings.veh], isPlayer: true }];
  } else if (settings.mode === CUP && store.cup.active && store.cup.roster.length === 8) {
    const sorted = store.cup.roster.slice().sort((a, b) => (store.cup.standings[a.ch.name] || 0) - (store.cup.standings[b.ch.name] || 0));
    order = sorted;
  } else {
    const pc = CHARS[settings.char], pv = VEHICLES[settings.veh];
    const others = shuffled(CHARS.filter((_, i) => i !== settings.char)).slice(0, 7);
    const vehPool = simVehiclePool(pv);
    const gridOffset = arcadeMode() ? 3 : [3, 4, 5][settings.cc];
    const raw = [...others.slice(0, gridOffset), pc, ...others.slice(gridOffset)];
    let vi = 0;
    order = raw.map(ch => ({ ch, veh: ch === pc ? pv : vehPool[vi++ % vehPool.length], isPlayer: ch === pc }));
  }

  order.forEach((entry, i) => {
    const k = new Kart(entry.ch, entry.veh, entry.isPlayer);
    if (trial) {
      // Spawn cleanly on the start line so L1 + L2 + L3 === finishTime!
      k.pos.set(track.P[0].x, 0, track.P[0].z);
      k.heading = track.H[0];
      k.idx = 0;
      k.lat = 0;
      k.gy = track.Y[0];
      k.lap = 1;
      k.courseProgress = 0;
      k.nextGate = Math.round(track.N / 4);
    } else {
      const slot = gridSlot(track, i);
      const idx = slot.idx, lat = slot.lat;
      k.pos.set(track.P[idx].x + track.R[idx].x * lat, 0, track.P[idx].z + track.R[idx].z * lat);
      k.heading = track.H[idx];
      k.idx = idx;
      k.lat = lat;
      k.gy = track.Y[idx];
      k.courseProgress = idx - track.N;
      k.aiLane = k.aiLaneTarget = lat;
    }
    k.skill = (simulationMode() ? SIM_AI_CLASSES[settings.cc].pace : CC[settings.cc].ai + (TRACKS[settings.track].hard || 0))
      * k.driver.pace;
    k.aiThinkT = trial ? 0 : -i * 0.012;
    if (entry.isPlayer) {
      store.player = k;
      if (trial) initTimeTrial(k);
    }
    snapshotKart(k);
    store.karts.push(k);
    updateVisuals(k, 0, 0);
  });

  const player = store.player;
  camHeading = player.heading;
  store.camera.fov = 66;
  store.camera.updateProjectionMatrix();
  store.camera.position.set(player.pos.x - Math.sin(camHeading) * 14.5, player.gy + 6.7, player.pos.z - Math.cos(camHeading) * 14.5);
  store.camera.lookAt(player.pos.x + Math.sin(camHeading) * 8, player.gy + 1.5, player.pos.z + Math.cos(camHeading) * 8);
  chasePosition.copy(store.camera.position);
  wasLookingBack = false;
  skidTime = 0;
  store.raceTime = 0;
  store.countT = -4.0;
  store.state = 'countdown';
  lastCount = null;
  Music.stop();
  drawMinimapBase();
  store.renderer.compile(store.scene, store.camera);
  renderScene(0, performance.now() / 1000);
  $('loading').classList.add('hidden');
  $('hud').classList.remove('hidden');
  updateTouchVisibility();
  updateHUD(0);
  updateFrameHUD();
  drawMinimap();
  lastT = performance.now();
}

function playerFinished() {
  const rk = ranking().indexOf(store.player) + 1;
  const finishLabel = settings.mode === TRIAL ? fmt(store.player.finishTime) : rk + '위';
  $('center').innerHTML = '<div class="finish">FINISH!</div><div class="fin2">' + finishLabel + '</div>';
  $('center').classList.add('show');
  Music.stop();
  (rk <= 3 ? [523, 659, 784, 1047, 784, 1047] : [523, 494, 440, 392]).forEach((f, i) => {
    scheduleRaceTimer(() => Sound.beep(f, 0.22, 'square', 0.08), i * 160);
  });
  store.finishShowT = 3.5;
}

function showResults() {
  store.state = 'results';
  updateTouchVisibility();
  $('center').classList.remove('show');
  Music.play('menu');
  if (settings.mode === TRIAL) { showTrialResults(); return; }

  const track = store.track;
  const rk = ranking();
  const isCup = settings.mode === CUP && store.cup.active;
  const cup = store.cup;

  if (isCup) {
    cup.lastPoints = {};
    rk.forEach((k, i) => {
      const pts = CUP_POINTS[i] ?? 0;
      cup.lastPoints[k.name] = pts;
      cup.standings[k.name] = (cup.standings[k.name] || 0) + pts;
    });
  }

  $('resNote').textContent = isCup
    ? `챔피언십 ${cup.round + 1}/${cup.totalRounds} 라운드 (${TRACKS[settings.track].name}) · * 미완주 예상 기록`
    : '* 아직 완주하지 않은 레이서의 예상 기록';

  const rows = rk.map((k, i) => {
    let t;
    if (k.finished) t = fmt(k.finishTime);
    else {
      const remain = LAPS * track.N - progress(k);
      const estSpeed = Math.max(15, currentMax(k) * 0.85);
      t = fmt(store.raceTime + remain / track.N * track.len / estSpeed) + '*';
    }
    const ptsCol = isCup ? `<td>+${cup.lastPoints[k.name]} (${cup.standings[k.name]}점)</td>` : '';
    return `<tr class="${k.isPlayer ? 'me' : ''}"><td>${i + 1}</td><td><span class="dot" style="background:#${k.m.baseColor.getHexString()}"></span>${k.ch.emoji} ${k.name}${k.isPlayer ? ' (나)' : ''}</td><td>${k.v.icon} ${k.v.name}</td><td>${t}</td>${ptsCol}</tr>`;
  }).join('');

  const my = rk.indexOf(store.player) + 1;
  if (isCup && cup.round >= cup.totalRounds - 1) {
    const finalOrder = Object.entries(cup.standings).sort((a, b) => b[1] - a[1]);
    const cupRank = finalOrder.findIndex(([name]) => name === store.player.name) + 1;
    $('resTitle').textContent = cupRank === 1 ? '🏆 챔피언십 종합 우승!' : cupRank <= 3 ? `🏅 챔피언십 최종 ${cupRank}위!` : `챔피언십 최종 ${cupRank}위`;
    $('nextRoundBtn').classList.add('hidden');
    $('retryBtn').textContent = '새 챔피언십';
  } else if (isCup) {
    $('resTitle').textContent = `라운드 ${cup.round + 1} · ${my}위`;
    $('nextRoundBtn').textContent = `다음 라운드 (${cup.round + 2}/${cup.totalRounds}) →`;
    $('nextRoundBtn').classList.remove('hidden');
    $('retryBtn').textContent = '처음부터';
  } else {
    $('resTitle').textContent = my === 1 ? '🏆 우승!' : my <= 3 ? `🏅 ${my}위 입상!` : `${my}위`;
    $('nextRoundBtn').classList.add('hidden');
    $('retryBtn').textContent = '다시 하기';
  }

  $('resTable').innerHTML = `<tr><th>순위</th><th>레이서</th><th>머신</th><th>기록</th>${isCup ? '<th>포인트</th>' : ''}</tr>` + rows;
  const p = store.player;
  $('resBest').textContent = p.bestLap ? '최고 랩 ' + fmt(p.bestLap) + ' · ' + p.lapTimes.map((time, i) => 'L' + (i + 1) + ' ' + fmt(time)).join('  /  ') : '';
  $('results').classList.remove('hidden');
}

function showTrialResults() {
  const player = store.player;
  const previous = player.trialBaseline;
  const result = player.newOverallTotal || player.newOverallLap ? '🏆 종합 신기록!'
    : player.newMachineTotal || player.newMachineLap ? '🏆 머신 신기록!' : '타임어택 완주';
  $('resTitle').textContent = result;
  $('nextRoundBtn').classList.add('hidden');
  $('retryBtn').textContent = '다시 하기';
  const rows = player.lapTimes.map((time, i) => {
    const valid = player.trialLapValidity[i];
    return '<tr><td>' + (i + 1) + '</td><td>' + fmt(time) + '</td><td>'
      + (valid ? recordDelta(time, previous.lap).trim() || '—' : '기록 제외') + '</td></tr>';
  });
  $('resTable').innerHTML = '<tr><th>랩</th><th>기록</th><th>머신 최고 랩 대비</th></tr>' + rows.join('');
  $('resBest').textContent = '완주 ' + fmt(player.finishTime)
    + (player.trialRunValid ? recordDelta(player.finishTime, previous.total) : ' · 기록 제외')
    + '\n유효 최고 랩 ' + (player.bestLap === null ? '—' : fmt(player.bestLap));
  const notes = [];
  if (!player.trialRunValid) notes.push('주행 중단 또는 차량 복귀가 포함된 완주 기록과 해당 랩을 제외했습니다.');
  if (player.recordUnavailable) notes.push('브라우저 저장소에 새 기록을 저장하지 못했습니다.');
  else if (player.ghostUnavailable) notes.push('새 기록은 저장했습니다. 고스트 데이터 저장 공간이 부족합니다.');
  $('resNote').textContent = notes.join(' ');
  $('results').classList.remove('hidden');
}

function toMenu() {
  clearRaceTimers();
  clearTouchInput();
  store.state = 'menu';
  store.raceLite = false;
  resetCupState();
  resetFrameStats();
  store.prScale = 1;
  applyQuality();
  updateModeUI();
  updateTouchVisibility();
  $('speedLines').style.opacity = 0;
  ['results', 'pause', 'hud'].forEach(id => $(id).classList.add('hidden'));
  $('menu').classList.remove('hidden');
  Sound.engine(0, false);
  Music.play('menu');
}

function togglePause(reason = 'manual') {
  if (!isDriving() && store.state !== 'paused') return;
  physicsLag = 0;
  lastT = performance.now();
  clearInput();
  if (isDriving()) {
    clearRaceTimers();
    if (store.state === 'race' && reason === 'hidden') invalidateTimeTrial(store.player);
    store.stateBefore = store.state;
    store.state = 'paused';
    $('pauseReason').textContent = reason === 'stall' ? '연속 프레임 지연으로 주행을 멈췄습니다.'
      : reason === 'hidden' ? '게임 화면을 떠나 주행을 멈췄습니다.' : '';
    if (store.stateBefore === 'race' && settings.mode === TRIAL && !store.player.trialRunValid) {
      $('pauseReason').textContent += ' 이번 완주와 중단된 랩은 최고 기록에서 제외됩니다.';
    }
    updateRaceQualityLabel();
    updateAssistButtons();
    updateTouchVisibility();
    $('pause').classList.remove('hidden');
    $('resumeBtn').focus();
    Sound.engine(0, false);
  } else {
    store.state = store.stateBefore;
    $('pause').classList.add('hidden');
    $('resumeBtn').blur();
    updateTouchVisibility();
    fpsFrames = 0;
    fpsTime = 0;
  }
}

// ================= HUD =================
let rouletteFlip = 0;
const HC = {};
function setT(id, v) { if (HC[id] !== v) { HC[id] = v; $(id).textContent = v; } }
function setH(id, v) { if (HC['h' + id] !== v) { HC['h' + id] = v; $(id).innerHTML = v; } }

function updateHUD(dt) {
  const player = store.player;
  if (!player) return;
  if (settings.mode !== TRIAL) {
    const pos = ranking().indexOf(player) + 1;
    setT('pos', pos);
    if (HC.posC !== pos) { HC.posC = pos; $('pos').className = 'p' + Math.min(pos, 4); }
  }
  setT('lap', `LAP ${clamp(player.lap, 1, LAPS)}/${LAPS}`);
  const elapsed = player.finished ? player.finishTime : store.raceTime;
  setT('time', fmt(elapsed));
  const lapTime = player.finished ? player.lapTimes.at(-1) : Math.max(0, store.raceTime - player.lapStart);
  setT('lapClock', player.lap > 0 && !player.finished ? '현재 랩 ' + fmt(lapTime) : '');
  const lastLap = player.lapTimes.at(-1);
  const trial = settings.mode === TRIAL;
  const benchmark = trial ? player.trialBaseline.lap : null;
  const lastLapValid = !trial || player.trialLapValidity.at(-1);
  const comparison = lastLap === undefined ? '' : '직전 랩 ' + fmt(lastLap)
    + (lastLapValid ? recordDelta(lastLap, benchmark) : ' · 기록 제외');
  setT('lapCompare', comparison || (benchmark === null ? '' : '머신 최고 랩 ' + fmt(benchmark)));
  setT('sectorCompare', trial ? trialSectorLabel(player) : '');
  setT('speed', Math.round(Math.abs(player.speed) * (simulationMode() ? 3.6 : 4.2)));

  if (player.spec) {
    setT('gear', player.speed < -0.15 ? 'R' : String(player.gear));
    setT('rpm', Math.round(player.rpm / 50) * 50 + ' RPM');
    $('rpmFill').style.width = clamp(player.rpm / 8500 * 100, 0, 100).toFixed(1) + '%';
    $('rpmFill').classList.toggle('redline', player.rpm > 7350);

    const tyreUse = clamp(player.tyreUse || 0, 0, 1);
    const tyreFill = $('tyreFill');
    if (tyreFill) {
      tyreFill.style.width = (tyreUse * 100).toFixed(0) + '%';
      tyreFill.classList.toggle('hot', tyreUse > 0.88);
      tyreFill.classList.toggle('warn', tyreUse > 0.65 && tyreUse <= 0.88);
    }

    const abs = $('absStatus');
    abs.classList.toggle('active', player.absAssist);
    abs.classList.toggle('off', !settings.abs);
    abs.textContent = settings.abs ? 'ABS' : 'ABS OFF';
    abs.title = settings.abs ? (player.absAssist ? '제동력을 조절하고 있습니다' : '제동 보조 사용 가능') : 'ABS 꺼짐';
    const tcs = $('tcsStatus');
    if (tcs) {
      tcs.classList.toggle('active', player.tcsAssist);
      tcs.classList.toggle('off', !settings.tcs);
      tcs.textContent = settings.tcs ? 'TCS' : 'TCS OFF';
      tcs.title = settings.tcs ? (player.tcsAssist ? '구동력 제어 중 (미끄럼 방지)' : '트랙션 컨트롤 사용 가능') : 'TCS 꺼짐';
    }
    const bw = $('brakeWarn');
    if (bw) bw.hidden = !player.brakeHint;
    $('cornerStatus').hidden = !player.cornerAssist;
  } else {
    const fill = $('arcadeGaugeFill');
    const lbl = $('arcadeGaugeLabel');
    if (fill && lbl) {
      let pct = 0, txt = 'BOOST READY', col = '#657b91';
      if (player.star > 0) {
        pct = clamp(player.star / 7.5 * 100, 0, 100);
        txt = '⭐ STAR POWER';
        col = '#ffe24c';
      } else if (player.boost > 0) {
        pct = clamp(player.boost / 1.8 * 100, 0, 100);
        txt = '🔥 BOOST';
        col = '#ff9100';
      } else if (player.drift) {
        const lvl = driftLevel(player.driftCharge);
        pct = clamp(player.driftCharge / 2.65 * 100, 0, 100);
        txt = lvl ? 'DRIFT Lv' + lvl : 'DRIFTING';
        col = ['#9ec7ff', '#40c4ff', '#ff9100', '#e040fb'][lvl];
      } else if ((player.draft || 0) > 0.15) {
        pct = clamp(player.draft * 100, 0, 100);
        txt = '💨 SLIPSTREAM';
        col = '#7fe3ff';
      }
      fill.style.width = pct.toFixed(0) + '%';
      fill.style.background = col;
      setT('arcadeGaugeLabel', txt);
    }
  }

  const dtTag = $('draftTag');
  if (dtTag) dtTag.classList.toggle('hidden', !(store.state === 'race' && (player.draft || 0) > 0.35));

  if (player.roulette > 0) {
    rouletteFlip -= dt;
    if (rouletteFlip <= 0) {
      rouletteFlip = 0.07;
      const ks = Object.keys(ITEMS);
      setH('itemIcon', ITEMS[ks[Math.floor(Math.random() * ks.length)]].icon);
    }
  } else {
    setH('itemIcon', player.item ? ITEMS[player.item].icon + (player.itemCount > 1 ? `<span class="cnt">×${player.itemCount}</span>` : '') : '');
  }

  const incoming = arcadeMode() && store.state === 'race' && hasIncomingRedShell(player);
  const sw = $('shellWarn');
  if (sw) sw.classList.toggle('hidden', !incoming);
  if (incoming) Sound.shellWarning();

  const t = store.track.T[player.idx];
  const fdot = (Math.sin(player.heading) * t.x + Math.cos(player.heading) * t.z) * Math.sign(player.speed);
  const wr = store.state === 'race' && fdot < -0.4 && Math.abs(player.speed) > 5 && !player.finished;
  if (HC.wrong !== wr) { HC.wrong = wr; $('wrong').classList.toggle('show', wr); }
}

let mmBase = null, mmTf = null;
function drawMinimapBase() {
  const track = store.track;
  const c = $('minimap'), W = c.width, Hh = c.height, b = track.bounds, pad = 14;
  const s = Math.min((W - pad * 2) / (b.maxX - b.minX), (Hh - pad * 2) / (b.maxZ - b.minZ));
  const ox = (W - (b.maxX - b.minX) * s) / 2, oz = (Hh - (b.maxZ - b.minZ) * s) / 2;
  mmTf = (x, z) => [ox + (x - b.minX) * s, oz + (z - b.minZ) * s];
  const off = document.createElement('canvas'); off.width = W; off.height = Hh;
  const o = off.getContext('2d');
  o.lineJoin = 'round';
  const path = () => {
    o.beginPath();
    track.P.forEach((p, i) => { const [x, y] = mmTf(p.x, p.z); i ? o.lineTo(x, y) : o.moveTo(x, y); });
    o.closePath();
  };
  path(); o.strokeStyle = 'rgba(0,0,0,0.55)'; o.lineWidth = 11; o.stroke();
  path(); o.strokeStyle = 'rgba(255,255,255,0.95)'; o.lineWidth = 6; o.stroke();
  const [sx, sy] = mmTf(track.P[0].x, track.P[0].z);
  o.fillStyle = '#111'; o.fillRect(sx - 4, sy - 4, 8, 8);
  o.fillStyle = '#fff'; o.fillRect(sx - 4, sy - 4, 4, 4); o.fillRect(sx, sy, 4, 4);
  mmBase = off;
}

function drawMinimap() {
  const player = store.player;
  const c = $('minimap'), g = c.getContext('2d');
  g.clearRect(0, 0, c.width, c.height);
  g.drawImage(mmBase, 0, 0);
  for (const p of store.projectiles) {
    const [x, y] = mmTf(p.pos.x, p.pos.z);
    g.fillStyle = p.type === 'banana' ? '#ffeb3b' : p.type === 'red' ? '#f44' : '#2ecc40';
    g.fillRect(x - 2, y - 2, 4, 4);
  }
  for (const k of store.karts) {
    if (k === player) continue;
    const [x, y] = mmTf(k.pos.x, k.pos.z);
    g.beginPath(); g.arc(x, y, 4.5, 0, Math.PI * 2);
    g.fillStyle = '#' + k.m.baseColor.getHexString(); g.fill();
    g.strokeStyle = '#000'; g.lineWidth = 1.5; g.stroke();
  }
  const [x, y] = mmTf(player.pos.x, player.pos.z);
  g.save(); g.translate(x, y); g.rotate(-player.heading + Math.PI);
  g.beginPath(); g.moveTo(0, 8); g.lineTo(6, -6); g.lineTo(-6, -6); g.closePath();
  g.fillStyle = '#' + player.m.baseColor.getHexString(); g.fill();
  g.strokeStyle = '#fff'; g.lineWidth = 2.5; g.stroke();
  g.restore();
}

// ================= 루프 & 렌더 =================
function updateVisuals(k, dt, t, alpha = 1) {
  const m = k.m, pose = k.pose;
  m.group.position.set(lerp(pose.x, k.pos.x, alpha), lerp(pose.y, k.gy + k.y, alpha), lerp(pose.z, k.pos.z, alpha));
  m.group.rotation.y = pose.heading + angDiff(pose.heading, k.heading) * alpha + k.spinAng;
  m.group.rotation.x = -k.pitch;

  // Move only the sprung chassis (m.body) on suspension so wheels remain planted flat on tarmac
  m.body.rotation.x = -(k.suspPitch || 0) + (k.y > 0 ? -0.07 : 0);
  const roll = k.spec ? -clamp(k.latAccel / 9.81, -1.7, 1.7) * 0.032
    : k.drift ? k.drift * 0.085 : k.steerVis * 0.048 * clamp(k.speed / 40, 0, 1);
  m.body.rotation.z = lerp(m.body.rotation.z, roll, 1 - Math.exp(-13 * dt));

  if (dt > 0) {
    k.suspVel = (k.suspVel || 0) + (-(k.suspHeave || 0) * 95 - (k.suspVel || 0) * 14) * dt;
    k.suspHeave = clamp((k.suspHeave || 0) + k.suspVel * dt, -0.10, 0.04);
  }
  const onRoad = !store.track || Math.abs(k.lat) <= store.track.halfW + 1.8;
  const downforceSquat = -0.028 * smooth(22, 85, Math.abs(k.speed));
  const roadRipple = k.y <= 0.01
    ? (onRoad ? Math.sin(k.wheelRot * 1.9) * 0.005 * clamp(Math.abs(k.speed) / 40, 0, 1)
      : Math.sin(k.wheelRot * 2.6) * 0.020 * clamp(Math.abs(k.speed) / 25, 0, 1))
    : 0;
  m.body.position.y = (k.suspHeave || 0) + downforceSquat + roadRipple;

  const air = Math.max(0, k.y);
  m.shadowBlob.position.y = -air + 0.024;
  const shadowScale = 1 + air * 0.14;
  m.shadowBlob.scale.set(shadowScale, shadowScale, 1);
  const baseShadowOp = (store.raceLite || Q().shadow === 0 || store.theme?.night) ? 0.84 : 0.62;
  m.shadowBlob.material.opacity = baseShadowOp * Math.max(0.25, 1 - air * 0.42);
  k.wheelRot += k.speed * dt;
  for (const w of m.wheels) {
    w.spin.rotation.x = k.wheelRot / w.radius;
    if (w.front) w.steer.rotation.y = -(k.spec ? k.steerAngle : k.steerVis * 0.35);
  }
  m.brakeLight.emissiveIntensity = 0.65 + (k.brakePedal || 0) * 2.95;
  if (m.brakeDisc) {
    const heat = (k.brakePedal || 0) * clamp(Math.abs(k.speed) / 45, 0, 1);
    m.brakeDisc.emissiveIntensity = lerp(m.brakeDisc.emissiveIntensity || 0, heat * 1.4, 1 - Math.exp(-6 * dt));
  }

  const lvl = k.drift ? driftLevel(k.driftCharge) : 0;
  m.sparks.forEach(s => {
    s.visible = !!k.drift && k.y <= 0.1;
    if (s.visible) {
      s.material.color.setHex(DRIFT_COLORS[lvl]);
      s.scale.setScalar((lvl ? 0.75 + lvl * 0.32 : 0.45) * (0.7 + Math.random() * 0.6));
      s.rotation.y = t * 24;
      s.rotation.x = t * 17;
      s.material.opacity = lvl ? 0.95 : 0.55;
    }
  });
  m.flame.visible = k.boost > 0 || k.star > 0;
  if (m.flame.visible) {
    m.flame.scale.set(1, 0.8 + Math.random() * 0.6, 1);
    m.flame.material.color.setHex(Math.random() < 0.5 ? 0xff9100 : 0xffea00);
  }
  if (k.star > 0) m.paint.color.setHSL((t * 3) % 1, 1, 0.55);
  else m.paint.color.copy(m.baseColor);
  m.group.visible = (k.ghost > 0 && k.spin <= 0) ? (Math.floor(t * 20) % 2 === 0) : true;
}

function loop(now) {
  requestAnimationFrame(loop);
  const elapsed = Math.max(0, (now - lastT) / 1000);
  const dt = Math.min(0.05, elapsed);
  const t = now / 1000;
  lastT = now;
  if (document.hidden || store.state === 'loading') return;

  if (store.state === 'menu' || !store.track) {
    if (t - previousMenuFrame >= 1 / 32) {
      previousMenuFrame = t;
      renderMenuBG(t);
    }
    return;
  }

  if (store.state === 'race' && !store.player.finished && elapsed > FRAME_GAP_LIMIT) {
    frameStalls++;
    consecutiveStalls++;
    if (consecutiveStalls >= 3 && Q().shadow > 0 && !store.raceLite && !store.manualRaceQuality) setRaceLite(true);
    if (elapsed > 2.5 || consecutiveStalls >= 6) {
      recordFrame(elapsed);
      updateFrameHUD();
      togglePause('stall');
      return;
    }
  } else {
    consecutiveStalls = 0;
  }

  const wasPaused = store.state === 'paused';
  const currentFrameInput = readInput();
  if (wasPaused || store.state === 'paused') return;
  if (store.state === 'race' && elapsed > 0) fpsTick(elapsed);

  jumpQueued ||= currentFrameInput.hopPressed;
  if (!itemQueued && currentFrameInput.itemPressed) {
    itemQueued = true;
    itemBackQueued = currentFrameInput.brake;
  }
  physicsLag += dt;
  while (physicsLag + 1e-9 >= PHYSICS_DT) {
    physicsLag -= PHYSICS_DT;
    for (const k of store.karts) snapshotKart(k);
    if (store.state === 'results') stepAIOnly(PHYSICS_DT);
    else {
      currentFrameInput.hopPressed = jumpQueued;
      currentFrameInput.itemPressed = itemQueued;
      currentFrameInput.itemBack = itemBackQueued || currentFrameInput.brake;
      clearQueuedInput();
      step(PHYSICS_DT, t, currentFrameInput);
    }
  }

  const alpha = clamp(physicsLag / PHYSICS_DT, 0, 1);
  for (const k of store.karts) updateVisuals(k, dt, t, alpha);
  if (!store.raceLite) for (const a of store.anims) a(dt, t);
  animateRace(dt, t);
  updateEffects(dt);
  hudLag += dt;
  minimapLag += dt;
  if (hudLag >= 0.075) { updateHUD(hudLag); hudLag = 0; }
  if (minimapLag >= 0.10) { drawMinimap(); minimapLag = 0; }
  renderScene(dt, t);
}

function step(dt, _t, pInp = readInput()) {
  lookBack = pInp.back;
  if (store.state === 'countdown') {
    store.countT += dt;
    const n = Math.ceil(-store.countT - 1);
    if (store.countT < -1 && n !== lastCount && n >= 1 && n <= 3) {
      lastCount = n; showCount(String(n)); Sound.beep(440, 0.2, 'square', 0.09);
      if (arcadeMode() && n === 3) banner('"2" 타이밍에 가속(↑)으로 로켓 스타트!', 1300);
      const L = store.scene.userData.startLights;
      if (L) L.forEach((l, i) => l.material.color.setHex(i < Math.round((4 - n) * 5 / 3) ? 0xff1744 : 0x330000));
    }
    const player = store.player;
    if (arcadeMode() && pInp.accel && player.firstPress === null) player.firstPress = store.countT;
    if (!pInp.accel) player.firstPress = null;
    if (store.countT >= -1) {
      store.state = 'race';
      showCount('GO!');
      Sound.beep(880, 0.5, 'square', 0.1);
      const L = store.scene.userData.startLights;
      if (L) L.forEach(l => l.material.color.setHex(0x00e676));
      scheduleRaceTimer(() => $('center').classList.remove('show'), 700);
      Music.play(TRACKS[settings.track].music);
      if (settings.mode === TRIAL) {
        player.lapStart = 0;
        beginTrialLap(player);
      }
      if (arcadeMode() && pInp.accel && player.firstPress !== null) {
        if (player.firstPress > -2.3 && player.firstPress < -1.2) {
          player.boost = 1.05; player.speed = Math.max(player.speed, 6); banner('🚀 로켓 스타트!', 1200);
        } else if (player.firstPress <= -3.0) {
          player.stall = 1.2; banner('💨 엔진 과열...', 1000);
        }
      }
      if (arcadeMode()) for (const k of store.karts) if (!k.isPlayer && Math.random() < 0.25) k.boost = 0.55;
      store.countT = 0;
    }
    return;
  }
  store.raceTime += dt;
  const pp = progress(store.player), level = AI_CLASSES[settings.cc];
  for (const k of store.karts) {
    if (k.finished) continue;
    if (!k.isPlayer) {
      const correction = clamp((pp - progress(k)) / store.track.N, -1, 1) * level.catchUp;
      k.statSpeed = k.skill * (simulationMode() ? 1 : 1 + correction);
    }
    updateKart(k, k.isPlayer && !window.__autopilot ? pInp : aiInput(k, dt), dt);
  }
  if (settings.mode === TRIAL) sampleTrialLap(store.player);
  resolveKartContacts();
  updateProjectiles(dt);
  for (const b of store.boxes) {
    if (b.active) continue;
    b.t -= dt;
    if (b.t <= 0) { b.active = true; b.mesh.visible = true; b.mesh.scale.setScalar(0.1); }
  }
  if (store.finishShowT > 0) {
    store.finishShowT -= dt;
    if (store.finishShowT <= 0) showResults();
  }
}

function stepAIOnly(dt) {
  if (settings.mode === TRIAL || store.karts.every(k => k.finished)) return;
  store.raceTime += dt;
  for (const k of store.karts) if (!k.finished) updateKart(k, aiInput(k, dt), dt);
}

let skidTime = 0;
function animateRace(dt, t) {
  const lowQ = Q().shadow === 0;
  for (const b of store.boxes) {
    if (!b.active) continue;
    b.mesh.rotation.y += dt * 1.5;
    b.mesh.rotation.x += dt * 0.8;
    b.mesh.position.y = b.y0 + Math.sin(t * 2 + b.ph) * 0.3;
    const s = b.mesh.scale.x;
    if (s < 1) b.mesh.scale.setScalar(Math.min(1, s + dt * 2));
  }
  for (const d of store.dashes) d.mat.emissiveIntensity = 0.65 + 0.35 * Math.sin(t * 10);
  if (store.state === 'race') {
    skidTime += dt;
    if (skidTime >= 0.041) {
      skidTime = 0;
      for (const k of store.karts) {
        if (k.finished) continue;
        if (k.isPlayer || !lowQ) recordSkid(k);
        if (k.drift && Math.abs(k.slip) > 0.08 && (k.isPlayer || !lowQ)) {
          emitV3(k, 3, DRIFT_COLORS[driftLevel(k.driftCharge)], 'drift');
        }
        if (k.boost > 0 && (k.isPlayer || !lowQ)) emitV3(k, 2, 0xffaa38, 'boost');
      }
    }
  }
  const p = store.player;
  const slipAmt = p.spec
    ? smooth(0.72, 0.99, p.tyreUse || 0)
    : Math.max(p.drift ? 0.5 : 0, smooth(0.11, 0.35, Math.abs(p.slip)));
  Sound.engine(p.speed, store.state === 'race' && !p.finished, p.rpm, slipAmt, p.y <= 0.05);
}

function showCount(s) {
  const c = $('center');
  c.innerHTML = `<div class="count">${s}</div>`;
  c.classList.remove('show');
  void c.offsetWidth;
  c.classList.add('show');
}

const chasePosition = new THREE.Vector3();
let wasLookingBack = false;
function renderScene(dt, t) {
  const k = store.player;
  const camera = store.camera;
  const position = k.m.group.position;
  const aligned = k.heading - k.slip * 0.72;
  camHeading += angDiff(camHeading, aligned) * (1 - Math.exp(-(k.drift ? 5.2 : 8.5) * dt));
  const back = lookBack ? -1 : 1;
  const fx = Math.sin(camHeading) * back, fz = Math.cos(camHeading) * back;
  const boosting = k.boost > 0 || k.star > 0;
  const pace = clamp(k.speed / 82, 0, 1);

  const mode = settings.camMode; // 0: 체이스, 1: 원거리, 2: 후드, 3: 범퍼
  let tx, tz, height, lookX, lookY, lookZ, baseFov = 65;

  if ((mode === 2 || mode === 3) && !lookBack) {
    const hFx = Math.sin(k.heading), hFz = Math.cos(k.heading);
    const fwdOff = mode === 2 ? 0.55 : 2.15;
    const camH = mode === 2 ? 1.55 : 0.78;
    tx = position.x + hFx * fwdOff;
    tz = position.z + hFz * fwdOff;
    height = position.y + camH;
    lookX = position.x + hFx * 28;
    lookY = position.y + (mode === 2 ? 1.25 : 0.85) - Math.sin(k.pitch) * 12;
    lookZ = position.z + hFz * 28;
    chasePosition.set(tx, height, tz);
    baseFov = mode === 3 ? 72 : 68;
  } else {
    const farMul = mode === 1 ? 1.38 : 1;
    const dist = ((k.spec ? 9.8 : 11.1) * farMul) + (boosting ? 2.4 : 0) + pace * 2.1;
    tx = position.x - fx * dist;
    tz = position.z - fz * dist;
    const camG = Math.max(k.gy, groundY({ pos: { x: tx, z: tz }, idx: k.idx }));
    height = camG + (k.spec ? 3.8 : 4.5) * (mode === 1 ? 1.22 : 1) - 0.55 * pace + k.y * 0.44;
    const blend = 1 - Math.exp(-(store.state === 'countdown' ? 3.2 : 17) * dt);
    if (wasLookingBack !== lookBack) chasePosition.set(tx, height, tz);
    else {
      chasePosition.x = lerp(chasePosition.x, tx, blend);
      chasePosition.z = lerp(chasePosition.z, tz, blend);
      chasePosition.y = lerp(chasePosition.y, height, blend);
    }
    lookX = position.x + fx * (5 + pace * 3.5);
    lookY = position.y + 1.6;
    lookZ = position.z + fz * (5 + pace * 3.5);
    baseFov = mode === 1 ? 69 : 65;
  }

  wasLookingBack = lookBack;
  camera.position.copy(chasePosition);
  decayCameraShake(Math.exp(-9 * dt));
  if (!store.reducedMotion) {
    camera.position.x += Math.sin(t * 103) * cameraShake * 0.48;
    camera.position.y += Math.cos(t * 127) * cameraShake * 0.30;
  }
  camera.lookAt(lookX, lookY, lookZ);
  const camSlip = Math.abs(k.slip) < 0.035 ? 0 : k.slip - Math.sign(k.slip) * 0.035;
  if (!store.reducedMotion && back > 0 && mode < 2) camera.rotateZ(clamp(-camSlip * 0.09, -0.034, 0.034));

  const fov = baseFov + (store.reducedMotion ? 0 : (boosting ? 10 : 0) + pace * 7);
  const nextFov = lerp(camera.fov, fov, 1 - Math.exp(-5 * dt));
  if (Math.abs(nextFov - camera.fov) > 0.015) { camera.fov = nextFov; camera.updateProjectionMatrix(); }

  if (arcadeMode() && !store.reducedMotion && Q().shadow > 0 && !store.raceLite) {
    const target = store.state === 'race' && !lookBack ? (boosting ? 0.48 : 0.16 * smooth(0.7, 1, pace)) : 0;
    setSpeedEffect(lerp(speedEffect, target, 1 - Math.exp(-7 * dt)));
    $('speedLines').style.opacity = speedEffect.toFixed(2);
  }
  PostFX.setBoost(store.state === 'race' && !lookBack ? (boosting ? 0.26 : 0.11 * smooth(0.65, 1, pace)) : 0);

  store.skyMesh.position.copy(camera.position);
  store.sun.target.position.set(position.x + fx * 20, k.gy, position.z + fz * 20);
  store.sun.position.copy(store.sun.target.position).addScaledVector(store.sun.userData.dir, 400);
  if (settings.mode === TRIAL) drawTrialGhost(k);
  PostFX.render(store.renderer, store.scene, camera);
}

// ================= 메뉴 & 인터랙티브 차고 =================
let menuScene = null, menuCar = null, menuCam = null, menuEnv = null, menuKey = '';
let previousMenuFrame = -Infinity;
let setupPage = 'track';
const setupPanels = { track: 'setupTrack', vehicle: 'setupVehicle', driver: 'setupDriver' };
const classOptions = () => simulationMode() ? SIM_AI_CLASSES : CC;

let garageYaw = -0.80, garagePitch = 0.22, garageVel = 0, garageDragging = false;
let garageLastX = 0, garageLastY = 0, garageLastInteract = -10;

function initGarageInteraction() {
  const el = $('garage');
  if (!el) return;
  el.addEventListener('pointerdown', e => {
    if (e.target.closest('button')) return;
    garageDragging = true;
    garageLastX = e.clientX;
    garageLastY = e.clientY;
    garageVel = 0;
    garageLastInteract = performance.now() / 1000;
    el.classList.add('grabbing');
    el.setPointerCapture?.(e.pointerId);
  });
  el.addEventListener('pointermove', e => {
    if (!garageDragging) return;
    const dx = e.clientX - garageLastX;
    const dy = e.clientY - garageLastY;
    garageLastX = e.clientX;
    garageLastY = e.clientY;
    garageYaw += dx * 0.011;
    garagePitch = clamp(garagePitch + dy * 0.006, 0.06, 0.62);
    garageVel = dx * 0.08;
    garageLastInteract = performance.now() / 1000;
  });
  const endDrag = () => {
    if (!garageDragging) return;
    garageDragging = false;
    el.classList.remove('grabbing');
  };
  el.addEventListener('pointerup', endDrag);
  el.addEventListener('pointercancel', endDrag);
}

function renderMenuBG(t) {
  const renderer = store.renderer;
  const q = Q();
  if (!menuScene) {
    menuScene = new THREE.Scene();
    menuScene.background = new THREE.Color(0x101b2a);
    menuScene.fog = new THREE.FogExp2(0x101b2a, 0.045);
    const th = {
      skyTop: 0x2f78d6, skyHor: 0xd8ecff, fog: 0xd6e6f2, sun: 0xfff4e0,
      sunDir: [0.5, 0.35, 0.7], night: false,
    };
    if (q.carPbr) {
      const pm = new THREE.PMREMGenerator(renderer);
      const es = new THREE.Scene();
      es.add(makeSky(th));
      menuEnv = pm.fromScene(es, 0.04);
      menuScene.environment = menuEnv.texture;
      pm.dispose();
      disposeScene(es);
      if (q.hdri) {
        const targetMenuScene = menuScene;
        loadHDRI(renderer, 'day').then(hdrTex => {
          if (hdrTex && menuScene === targetMenuScene) {
            targetMenuScene.environment = hdrTex;
          }
        });
      }
    }
    menuScene.add(new THREE.HemisphereLight(0xd9eeff, 0x64708b, 1.10));
    const light = (color, intensity, x, y, z) => {
      const dl = new THREE.DirectionalLight(color, intensity);
      dl.position.set(x, y, z);
      menuScene.add(dl);
      return dl;
    };
    const keyLight = light(0xffefd7, 2.8, 2.9, 7.4, 6);
    keyLight.castShadow = q.shadow > 0;
    keyLight.shadow.mapSize.set(1024, 1024);
    Object.assign(keyLight.shadow.camera, { left: -5, right: 5, top: 5, bottom: -5 });
    light(0x7aafff, 1.9, -3.8, 2.7, -4.1);
    light(0x73f7df, 1.28, 3.5, 3.5, -4.5);
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(120, 120), new THREE.MeshLambertMaterial({ color: 0x263349 }));
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -.238; floor.receiveShadow = true;
    menuScene.add(floor);
    const platform = new THREE.Mesh(new THREE.CylinderGeometry(3.55, 3.65, .2, 80), new THREE.MeshStandardMaterial({ color: 0x39465b, metalness: .42, roughness: .58 }));
    platform.position.y = -.128; platform.receiveShadow = true;
    menuScene.add(platform);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(3.53, .033, 6, 90), new THREE.MeshBasicMaterial({ color: 0xacd25a }));
    ring.rotation.x = Math.PI / 2; ring.position.y = -.028; menuScene.add(ring);
    for (const x of [-4.45, 4.45]) {
      const strip = new THREE.Mesh(new THREE.BoxGeometry(.06, .03, 11), new THREE.MeshBasicMaterial({ color: 0x465d7c }));
      strip.position.set(x, -.214, -.14);
      menuScene.add(strip);
    }
    menuCam = new THREE.PerspectiveCamera(38, 1, 0.1, 100);
  }
  const key = [settings.driving, settings.char, settings.veh, settings.q].join(':');
  if (menuKey !== key) {
    menuKey = key;
    if (menuCar) { menuScene.remove(menuCar.group); disposeScene(menuCar.group); }
    menuCar = buildCar(VEHICLES[settings.veh].id, CHARS[settings.char], 2, true);
    menuScene.add(menuCar.group);
  }
  if (!garageDragging) {
    if (Math.abs(garageVel) > 0.001) {
      garageYaw += garageVel * 0.03;
      garageVel *= 0.90;
    } else if (!store.reducedMotion && t - garageLastInteract > 3.5) {
      garageYaw += 0.008;
    }
  }
  menuCar.group.rotation.y = garageYaw;

  const rect = $('garage').getBoundingClientRect();
  if (!rect.width || !rect.height || rect.bottom <= 0 || rect.top >= innerHeight) return;
  menuCam.aspect = rect.width / rect.height;
  const distance = menuCam.aspect < 1 ? 10.3 / Math.max(.66, menuCam.aspect) : 10.2;
  menuCam.position.set(0, 1.5 + garagePitch * 11, distance);
  menuCam.lookAt(0, .65, 0);
  menuCam.updateProjectionMatrix();
  const viewportY = innerHeight - rect.bottom;
  const lower = Math.max(0, viewportY), upper = Math.min(innerHeight, viewportY + rect.height);
  renderer.setClearColor(0x0b1018);
  renderer.clear();
  renderer.setViewport(rect.left, viewportY, rect.width, rect.height);
  renderer.setScissor(rect.left, lower, rect.width, upper - lower);
  renderer.setScissorTest(true);
  renderer.render(menuScene, menuCam);
  renderer.setScissorTest(false);
  renderer.setViewport(0, 0, innerWidth, innerHeight);
}

function selectSetup(page) {
  setupPage = page;
  for (const button of document.querySelectorAll('[data-setup]')) {
    const selected = button.dataset.setup === page;
    button.setAttribute('aria-pressed', String(selected));
    $(setupPanels[button.dataset.setup]).classList.toggle('hidden', !selected);
  }
}

function buildMenu() {
  $('chars').innerHTML = CHARS.map((c, i) => '<button class="card char" data-i="' + i + '"><span class="emo">' + c.emoji + '</span><b>' + c.name + '</b></button>').join('');
  $('vehs').innerHTML = VEHICLES.map((v, i) => '<button class="card veh" data-i="' + i + '"><b>' + v.icon + ' ' + v.name + '</b><small>' + v.desc + '</small></button>').join('');
  $('tracks').innerHTML = TRACKS.map((tr, i) => '<button class="card trk" data-i="' + i + '">'
    + (tr.f1 ? '<span class="trk-badge">F1</span>' : '')
    + '<canvas width="120" height="48" data-t="' + i + '"></canvas><b>' + tr.name + '</b></button>').join('');
  $('tracks').querySelectorAll('canvas').forEach(cv => drawTrackPreview(cv, TRACKS[+cv.dataset.t]));
  $('driveModes').innerHTML = '<button class="drive-card" data-drive="arcade"><small>초급자</small><b>아케이드</b></button>'
    + '<button class="drive-card" data-drive="simulation"><small>고급자</small><b>레이싱 시뮬레이션</b></button>';
  $('modes').innerHTML = '<button class="format" data-mode="race">그랑프리</button>'
    + '<button class="format" data-mode="cup">챔피언십 (' + TRACKS.length + '코스)</button>'
    + '<button class="format" data-mode="trial">타임어택</button>';

  for (const button of document.querySelectorAll('[data-setup]')) button.onclick = () => selectSetup(button.dataset.setup);
  for (const button of document.querySelectorAll('[data-drive]')) {
    button.onclick = () => {
      settings.selectedClass[settings.driving] = settings.cc;
      settings.driving = button.dataset.drive;
      settings.cc = settings.selectedClass[settings.driving];
      savePrefs();
      buildClassChoices();
      updateModeUI();
    };
  }
  for (const button of document.querySelectorAll('[data-mode]')) {
    button.onclick = () => {
      settings.mode = button.dataset.mode;
      savePrefs();
      updateModeUI();
    };
  }
  const bind = (id, key) => $(id).querySelectorAll('button').forEach(button => {
    button.onclick = () => {
      settings[key] = Number(button.dataset.i);
      savePrefs();
      updateModeUI();
    };
  });
  bind('chars', 'char'); bind('vehs', 'veh'); bind('tracks', 'track');
  buildClassChoices();
  selectSetup(setupPage);
  updateModeUI();
}

function buildClassChoices() {
  $('ccs').innerHTML = classOptions().map((c, i) => '<button class="card cc" data-i="' + i + '"><b>' + c.name + '</b></button>').join('');
  $('ccs').querySelectorAll('button').forEach(button => {
    button.onclick = () => {
      settings.cc = Number(button.dataset.i);
      savePrefs();
      updateModeUI();
    };
  });
}

function updateAssistButtons() {
  const sim = simulationMode();
  const cBtn = $('optCornerAssist');
  const aBtn = $('optAbs');
  const tBtn = $('optTcs');
  const sBtn = $('optSteerAssist');
  if (cBtn) {
    cBtn.classList.toggle('hidden', !sim);
    cBtn.textContent = '코너 보조 ' + (settings.cornerAssist ? 'ON' : 'OFF');
    cBtn.setAttribute('aria-pressed', String(settings.cornerAssist));
  }
  if (aBtn) {
    aBtn.classList.toggle('hidden', !sim);
    aBtn.textContent = 'ABS ' + (settings.abs ? 'ON' : 'OFF');
    aBtn.setAttribute('aria-pressed', String(settings.abs));
  }
  if (tBtn) {
    tBtn.classList.toggle('hidden', !sim);
    tBtn.textContent = 'TCS ' + (settings.tcs ? 'ON' : 'OFF');
    tBtn.setAttribute('aria-pressed', String(settings.tcs));
  }
  if (sBtn) {
    sBtn.classList.toggle('hidden', sim);
    sBtn.textContent = '조향 보조 ' + (settings.steerAssist ? 'ON' : 'OFF');
    sBtn.setAttribute('aria-pressed', String(settings.steerAssist));
  }
  const pcBtn = $('pauseCornerAssist');
  const paBtn = $('pauseAbs');
  const ptBtn = $('pauseTcs');
  const psBtn = $('pauseSteerAssist');
  const pCam = $('pauseCam');
  if (pcBtn) {
    pcBtn.classList.toggle('hidden', !sim);
    pcBtn.textContent = '코너 자동 감속: ' + (settings.cornerAssist ? 'ON' : 'OFF');
    pcBtn.setAttribute('aria-pressed', String(settings.cornerAssist));
  }
  if (paBtn) {
    paBtn.classList.toggle('hidden', !sim);
    paBtn.textContent = 'ABS 제동 보조: ' + (settings.abs ? 'ON' : 'OFF');
    paBtn.setAttribute('aria-pressed', String(settings.abs));
  }
  if (ptBtn) {
    ptBtn.classList.toggle('hidden', !sim);
    ptBtn.textContent = 'TCS 트랙션 보조: ' + (settings.tcs ? 'ON' : 'OFF');
    ptBtn.setAttribute('aria-pressed', String(settings.tcs));
  }
  if (psBtn) {
    psBtn.classList.toggle('hidden', sim);
    psBtn.textContent = '주행 조향 보조: ' + (settings.steerAssist ? 'ON' : 'OFF');
    psBtn.setAttribute('aria-pressed', String(settings.steerAssist));
  }
  if (pCam) pCam.textContent = '시점: ' + CAMERA_MODES[settings.camMode];
}

function updateModeUI() {
  const trial = settings.mode === TRIAL, cup = settings.mode === CUP, sim = simulationMode();
  for (const button of document.querySelectorAll('[data-drive]')) button.setAttribute('aria-pressed', String(button.dataset.drive === settings.driving));
  for (const button of document.querySelectorAll('[data-mode]')) button.setAttribute('aria-pressed', String(button.dataset.mode === settings.mode));
  for (const [id, key] of [['chars', 'char'], ['vehs', 'veh'], ['tracks', 'track'], ['ccs', 'cc']]) {
    $(id).querySelectorAll('button').forEach(button => {
      const selected = Number(button.dataset.i) === settings[key];
      button.classList.toggle('sel', selected);
      button.setAttribute('aria-pressed', String(selected));
    });
  }
  $('setupTrack').classList.toggle('cup-locked', cup);
  $('modeDescription').textContent = sim
    ? '동급 차량 매칭 · 선택형 코너 보조 / ABS / TCS · 아이템 없는 순수 레이싱'
    : '쉬운 조향 · 3단계 드리프트 부스트 · 아이템 배틀';
  $('ccTitle').textContent = sim ? 'AI 난이도' : '엔진 클래스';
  $('ccSetup').classList.toggle('hidden', trial && sim);
  $('startLabel').textContent = trial ? '타임어택 시작' : cup ? '챔피언십 시작' : '레이스 시작';
  $('raceSummary').textContent = (cup ? TRACKS.length + '개 서킷 투어 · 8대 출전' : TRACKS[settings.track].name + ' · ' + (trial ? '단독 주행' : '8대 출전')) + ' · 3랩';

  const vehicle = VEHICLES[settings.veh], spec = RACE_CARS[vehicle.id];
  $('carName').textContent = vehicle.name;
  $('carCategory').textContent = vehicle.desc;
  $('carPaint').style.background = new THREE.Color(CHARS[settings.char].color).getStyle();
  $('carSpecs').textContent = sim
    ? spec.mass.toLocaleString('ko-KR') + ' kg  ·  ' + spec.kw + ' kW  ·  ' + (spec.rearDrive === 1 ? '후륜구동' : '사륜구동')
    : '최고속 ' + Math.round(CC[settings.cc].max * vehicle.spd * 4.2) + ' km/h  ·  ' + CHARS[settings.char].name;

  $('controlsHelp').innerHTML = '<kbd>↑</kbd> 가속 · <kbd>↓</kbd> 제동/후진 · <kbd>←</kbd> <kbd>→</kbd> 조향 · <kbd>V</kbd> 시점 · <kbd>R</kbd> 복귀 · <kbd>Esc</kbd> 일시정지'
    + (sim ? '<br>게임패드 <kbd>RT</kbd> 가속 · <kbd>LT</kbd> 제동 · 자동 변속 · 위 버튼으로 코너 보조·ABS·TCS ON/OFF 가능'
      : '<br><kbd>Space</kbd> 점프/드리프트 · <kbd>E</kbd> 아이템 · <kbd>↓</kbd> + <kbd>E</kbd> 후방 발사')
    + '<br><kbd>C</kbd> 뒤돌아보기 · <kbd>B</kbd> 음악 · <kbd>M</kbd> 효과음';

  const record = $('menuRecord');
  record.classList.toggle('hidden', !trial);
  $('optGhost').classList.toggle('hidden', !trial);
  if (trial) {
    const { overall, machine, legacy } = readTrialRecords();
    const time = value => value === null ? '—' : fmt(value);
    const leader = (value, id) => value === null ? '—' : time(value) + ' (' + (VEHICLES.find(v => v.id === id)?.name || '—') + ')';
    const lines = [
      '종합 · 완주 ' + leader(overall.total, overall.totalMachine) + ' · 최고 랩 ' + leader(overall.lap, overall.lapMachine),
      vehicle.name + ' · 완주 ' + time(machine.total) + ' · 최고 랩 ' + time(machine.lap),
    ];
    if (legacy.lap !== null || legacy.total !== null) lines.push((sim ? '이전 V4' : '이전 V3') + ' · 완주 ' + time(legacy.total) + ' · 최고 랩 ' + time(legacy.lap));
    record.textContent = lines.join('\n');
  }
  updateAssistButtons();
  updateOptBtns();
}

function updateOptBtns() {
  if (!$('optBgm')) return;
  $('optBgm').textContent = '음악 ' + (Music.on ? 'ON' : 'OFF');
  $('optSnd').textContent = '효과음 ' + (Sound.on ? 'ON' : 'OFF');
  $('optHq').textContent = '그래픽 ' + Q().name;
  $('optGhost').textContent = '고스트 ' + (settings.ghost ? 'ON' : 'OFF');
  $('optGhost').setAttribute('aria-pressed', String(settings.ghost));
  const tBtn = $('optTouch');
  if (tBtn) {
    const label = settings.touchControls === 'auto' ? '자동' : settings.touchControls === 'on' ? 'ON' : 'OFF';
    tBtn.textContent = '터치 ' + label;
  }
}

function drawTrackPreview(cv, def) {
  const tr = previewCache[def.name] || (previewCache[def.name] = buildTrack(def));
  const th = THEMES[def.theme];
  const g = cv.getContext('2d'), W = cv.width, H = cv.height, b = tr.bounds;
  const gr = g.createLinearGradient(0, 0, 0, H);
  gr.addColorStop(0, '#' + new THREE.Color(th.skyHor).getHexString());
  gr.addColorStop(1, '#' + new THREE.Color(th.low).getHexString());
  g.fillStyle = gr; g.fillRect(0, 0, W, H);
  const s = Math.min((W - 16) / (b.maxX - b.minX), (H - 16) / (b.maxZ - b.minZ));
  const ox = (W - (b.maxX - b.minX) * s) / 2, oz = (H - (b.maxZ - b.minZ) * s) / 2;
  g.beginPath();
  tr.P.forEach((p, i) => { const x = ox + (p.x - b.minX) * s, y = oz + (p.z - b.minZ) * s; i ? g.lineTo(x, y) : g.moveTo(x, y); });
  g.closePath();
  g.lineJoin = 'round'; g.strokeStyle = '#222'; g.lineWidth = 4; g.stroke();
  g.strokeStyle = '#eef9ab'; g.lineWidth = 1.6; g.stroke();
}

// ================= 그래픽 품질 & 성능 =================
function basePR() { return Math.min(devicePixelRatio || 1, Q().pr); }
function applyQuality() {
  const q = Q();
  const ratio = basePR() * store.prScale;
  if (store.renderer.getPixelRatio() !== ratio) store.renderer.setPixelRatio(ratio);
  store.renderer.shadowMap.enabled = q.shadow > 0 && !store.raceLite;
  store.renderer.setSize(innerWidth, innerHeight);
  PostFX.resize(innerWidth, innerHeight, ratio);
}

function createRenderer() {
  if (store.renderer) {
    const oldRenderer = store.renderer;
    store.renderer = null;
    PostFX.dispose();
    disposeScene(store.scene);
    disposeScene(menuScene);
    store.envRT?.dispose(); menuEnv?.dispose();
    clearEnvCache();
    oldRenderer.domElement.remove();
    oldRenderer.dispose();
    oldRenderer.forceContextLoss();
    store.scene = store.track = menuScene = menuCar = store.envRT = menuEnv = null;
  }
  const q = Q();
  const renderer = new THREE.WebGLRenderer({ antialias: q.aa, powerPreference: 'high-performance' });
  renderer.outputEncoding = THREE.sRGBEncoding;
  renderer.toneMapping = q.tone === false ? THREE.LinearToneMapping : THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  store.renderer = renderer;
  store.prScale = 1;
  applyQuality();
  renderer.domElement.addEventListener('webglcontextlost', event => {
    if (!store.renderer || event.target !== store.renderer.domElement) return;
    if (isDriving()) togglePause();
    showGameError(new Error('그래픽 장치 연결이 끊겼습니다.'));
  });
  renderer.domElement.className = 'game-canvas';
  document.body.prepend(renderer.domElement);
  menuScene = null; menuKey = '';
  try {
    const gl = renderer.getContext(), ext = gl.getExtension('WEBGL_debug_renderer_info');
    store.gpuName = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
  } catch (e) { store.gpuName = '?'; }
  store.softGPU = /swiftshader|llvmpipe|software|basic render|microsoft basic/i.test(store.gpuName);
  const w = $('gpuWarn'); if (w) w.classList.toggle('hidden', !store.softGPU);
  const gi = $('gpuInfo'); if (gi) gi.textContent = 'GPU: ' + store.gpuName.replace(/ANGLE \(|\)$/g, '').slice(0, 90);
}

function setQuality(qName) {
  settings.q = qName;
  savePrefs();
  createRenderer();
  preloadCoreAssets(store.renderer);
  updateOptBtns();
}

function updateRaceQualityLabel() {
  $('pauseQuality').textContent = store.raceLite ? '주행 그래픽: 저사양' : '주행 그래픽: ' + Q().name;
  $('pauseQuality').setAttribute('aria-pressed', String(store.raceLite || Q().shadow === 0));
  $('pauseQuality').disabled = Q().shadow === 0;
}

function setRaceLite(enabled, manual = false) {
  if (!store.scene || Q().shadow === 0) return;
  store.raceLite = enabled;
  store.manualRaceQuality ||= manual;
  lowFpsWindows = 0;
  for (const scenery of store.scene.userData.optionalScenery) scenery.visible = !enabled;
  store.sun.castShadow = !enabled && Q().shadow > 0;
  store.prScale = enabled ? Math.min(store.prScale, 0.65) : Math.min(1, Math.max(store.prScale, 0.65));
  $('speedLines').style.opacity = 0;
  applyQuality();
  updateRaceQualityLabel();
  updateFrameHUD();
  if (store.state === 'paused') renderScene(0, performance.now() / 1000);
}

function resetFrameStats() {
  fpsFrames = fpsTime = lowFpsWindows = frameWriteIndex = 0;
  frameSamples.length = 0;
}

function recordFrame(dt) {
  frameSamples[frameWriteIndex] = dt * 1000;
  frameWriteIndex = (frameWriteIndex + 1) % 240;
}

function frameStats() {
  const sorted = frameSamples.slice().sort((a, b) => a - b);
  const percentile = p => sorted[Math.ceil(sorted.length * p) - 1] || 0;
  const total = sorted.reduce((sum, time) => sum + time, 0);
  return {
    fps: total ? sorted.length * 1000 / total : 0,
    p95: percentile(0.95), p99: percentile(0.99), stalls: frameStalls,
  };
}

function updateFrameHUD() {
  const { fps, p95, p99, stalls } = frameStats();
  const quality = store.raceLite ? '저사양' : Q().name;
  $('fps').textContent = (fps ? Math.round(fps) + ' FPS · ' : '') + quality
    + (store.prScale < 1 ? ' · 해상도 ' + Math.round(store.prScale * 100) + '%' : '');
  $('frameLatency').textContent = p95 ? 'P95 ' + Math.round(p95) + ' ms · P99 ' + Math.round(p99) + ' ms'
    + (stalls ? ' · 지연 ' + stalls + '회' : '') : '';
}

function fpsTick(dt) {
  recordFrame(dt);
  fpsFrames++; fpsTime += dt;
  if (fpsTime < 1.5) return;
  const fps = fpsFrames / fpsTime; fpsFrames = 0; fpsTime = 0;
  if (store.state === 'race' && !store.player.finished) {
    const maxScale = store.raceLite ? 0.65 : 1;
    const next = fps < 42 ? Math.max(0.4, store.prScale - (fps < 27 ? 0.15 : 0.08))
      : fps > 57 ? Math.min(maxScale, store.prScale + 0.04) : store.prScale;
    if (next !== store.prScale) { store.prScale = next; applyQuality(); }
    lowFpsWindows = fps < 35 && store.prScale <= 0.4 ? lowFpsWindows + 1 : 0;
    if (lowFpsWindows >= 2 && Q().shadow > 0 && !store.raceLite && !store.manualRaceQuality) setRaceLite(true);
  }
  updateFrameHUD();
}

// ================= 초기화 =================
function showGameError(error) {
  console.error(error);
  const alert = $('bootError');
  alert.textContent = '게임을 실행할 수 없습니다. 그래픽 가속을 확인한 뒤 페이지를 새로고침하세요.';
  alert.classList.remove('hidden');
  $('loading').classList.add('hidden');
}

function init() {
  THREE.ColorManagement.legacyMode = false;
  createRenderer();
  if (store.autoQ && store.softGPU) setQuality('low');
  store.camera = new THREE.PerspectiveCamera(66, innerWidth / innerHeight, 0.5, 6000);
  addEventListener('resize', () => {
    const pr = basePR() * store.prScale;
    store.renderer.setSize(innerWidth, innerHeight);
    PostFX.resize(innerWidth, innerHeight, pr);
    store.camera.aspect = innerWidth / innerHeight;
    store.camera.updateProjectionMatrix();
  });

  makeTextures();
  preloadCoreAssets(store.renderer);
  buildMenu();
  initGarageInteraction();
  initTouchControls({
    onPause: () => togglePause(),
    onCam: () => cycleCameraMode(),
    onReset: () => returnToCourse(store.player),
    onAutoAccelToggle: () => {
      settings.autoAccel = !settings.autoAccel;
      savePrefs();
      toast('자동 가속 ' + (settings.autoAccel ? 'ON' : 'OFF'));
    },
  });

  $('startBtn').onclick = () => startRace(false);
  $('retryBtn').onclick = () => startRace(false);
  $('nextRoundBtn').onclick = () => {
    if (!store.cup.active) return;
    store.cup.round++;
    settings.track = store.cup.round;
    startRace(true);
  };
  $('menuBtn').onclick = toMenu;
  $('resumeBtn').onclick = () => togglePause();
  $('restartBtn').onclick = () => startRace(store.cup.active);
  $('quitBtn').onclick = toMenu;
  $('pauseQuality').onclick = () => setRaceLite(!store.raceLite, true);
  $('pauseCam')?.addEventListener('click', cycleCameraMode);
  $('pauseCornerAssist')?.addEventListener('click', () => {
    settings.cornerAssist = !settings.cornerAssist;
    savePrefs();
    updateAssistButtons();
  });
  $('pauseAbs')?.addEventListener('click', () => {
    settings.abs = !settings.abs;
    savePrefs();
    updateAssistButtons();
  });
  $('pauseTcs')?.addEventListener('click', () => {
    settings.tcs = !settings.tcs;
    savePrefs();
    updateAssistButtons();
  });
  $('pauseSteerAssist')?.addEventListener('click', () => {
    settings.steerAssist = !settings.steerAssist;
    savePrefs();
    updateAssistButtons();
  });

  $('optGhost').onclick = () => {
    settings.ghost = !settings.ghost;
    savePrefs();
    updateOptBtns();
  };
  $('optBgm').onclick = () => { firstInteract(); Music.toggle(); savePrefs(); };
  $('optSnd').onclick = () => { firstInteract(); Sound.toggle(); savePrefs(); };
  $('optHq').onclick = () => { setQuality(Q_ORDER[(Q_ORDER.indexOf(settings.q) + 1) % 3]); };
  $('optCornerAssist')?.addEventListener('click', () => {
    settings.cornerAssist = !settings.cornerAssist;
    savePrefs();
    updateAssistButtons();
  });
  $('optAbs')?.addEventListener('click', () => {
    settings.abs = !settings.abs;
    savePrefs();
    updateAssistButtons();
  });
  $('optTcs')?.addEventListener('click', () => {
    settings.tcs = !settings.tcs;
    savePrefs();
    updateAssistButtons();
  });
  $('optSteerAssist')?.addEventListener('click', () => {
    settings.steerAssist = !settings.steerAssist;
    savePrefs();
    updateAssistButtons();
  });
  $('optTouch')?.addEventListener('click', () => {
    const order = ['auto', 'on', 'off'];
    settings.touchControls = order[(order.indexOf(settings.touchControls) + 1) % 3];
    savePrefs();
    updateOptBtns();
  });

  const changeCar = direction => {
    settings.veh = wrapIndex(settings.veh + direction, VEHICLES.length);
    savePrefs();
    updateModeUI();
  };
  $('carPrev').onclick = () => changeCar(-1);
  $('carNext').onclick = () => changeCar(1);

  requestAnimationFrame(loop);
}

window.__game = {
  get physicsDt() { return PHYSICS_DT; },
  get raceLite() { return store.raceLite; },
  frameStats,
  get marks() { return effects?.marks.count || 0; },
  get state() { return store.state; },
  get player() { return store.player; },
  get karts() { return store.karts; },
  get raceTime() { return store.raceTime; },
  get track() { return store.track; },
  get projectiles() { return store.projectiles; },
  get camMode() { return settings.camMode; },
  get cup() { return store.cup; },
  startRace, buildRace, settings, keys, step, ranking, Music, PostFX,
  renderScene, setQuality, cycleCameraMode,
  renderer: () => store.renderer,
  scene: () => store.scene,
};

try { init(); } catch (error) { showGameError(error); }
