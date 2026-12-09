import { $ } from './constants.js';
import { arcadeMode, isDriving, settings } from './state.js';

const touchState = {
  left: false,
  right: false,
  accel: false,
  brake: false,
  hop: false,
  hopQueued: false,
  itemQueued: false,
  back: false,
  steerPtr: null,
};

let callbacks = {
  onPause: () => {},
  onCam: () => {},
  onReset: () => {},
  onAutoAccelToggle: () => {},
};

export function isCoarsePointer() {
  return matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0;
}

export function shouldShowTouch() {
  if (!isDriving()) return false;
  if (settings.touchControls === 'on') return true;
  if (settings.touchControls === 'off') return false;
  return isCoarsePointer();
}

export function updateTouchVisibility() {
  const root = $('touchControls');
  if (!root) return;
  const visible = shouldShowTouch();
  root.classList.toggle('hidden', !visible);
  document.body.classList.toggle('touch-active', visible);
  const driftBtn = $('tDrift');
  const itemBtn = $('tItem');
  const arcade = arcadeMode();
  if (driftBtn) driftBtn.classList.toggle('hidden', !arcade);
  if (itemBtn) itemBtn.classList.toggle('hidden', !arcade);
  const autoBtn = $('tAutoAccel');
  if (autoBtn) {
    autoBtn.setAttribute('aria-pressed', String(settings.autoAccel));
    autoBtn.classList.toggle('active', settings.autoAccel);
  }
}

export function clearTouchInput() {
  touchState.left = false;
  touchState.right = false;
  touchState.accel = false;
  touchState.brake = false;
  touchState.hop = false;
  touchState.hopQueued = false;
  touchState.itemQueued = false;
  touchState.back = false;
  touchState.steerPtr = null;
  document.querySelectorAll('#touchControls .tbtn.pressed').forEach(el => el.classList.remove('pressed'));
}

export function initTouchControls(cbs) {
  callbacks = { ...callbacks, ...cbs };
  const root = $('touchControls');
  if (!root) return;

  const steerZone = $('tSteerZone');
  const leftBtn = $('tLeft');
  const rightBtn = $('tRight');

  const updateSteerFromX = clientX => {
    const rect = steerZone.getBoundingClientRect();
    const mid = rect.left + rect.width * 0.5;
    touchState.left = clientX < mid;
    touchState.right = clientX >= mid;
    leftBtn.classList.toggle('pressed', touchState.left);
    rightBtn.classList.toggle('pressed', touchState.right);
  };

  steerZone.addEventListener('pointerdown', e => {
    e.preventDefault();
    touchState.steerPtr = e.pointerId;
    steerZone.setPointerCapture?.(e.pointerId);
    updateSteerFromX(e.clientX);
  });
  steerZone.addEventListener('pointermove', e => {
    if (e.pointerId !== touchState.steerPtr) return;
    e.preventDefault();
    updateSteerFromX(e.clientX);
  });
  const endSteer = e => {
    if (e.pointerId !== touchState.steerPtr) return;
    touchState.steerPtr = null;
    touchState.left = false;
    touchState.right = false;
    leftBtn.classList.remove('pressed');
    rightBtn.classList.remove('pressed');
  };
  steerZone.addEventListener('pointerup', endSteer);
  steerZone.addEventListener('pointercancel', endSteer);

  const bindHold = (id, key, onDown) => {
    const el = $(id);
    if (!el) return;
    el.addEventListener('pointerdown', e => {
      e.preventDefault();
      el.setPointerCapture?.(e.pointerId);
      touchState[key] = true;
      el.classList.add('pressed');
      if (onDown) onDown();
    });
    const up = e => {
      e.preventDefault();
      touchState[key] = false;
      el.classList.remove('pressed');
    };
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  };

  bindHold('tAccel', 'accel');
  bindHold('tBrake', 'brake');
  bindHold('tDrift', 'hop', () => { touchState.hopQueued = true; });
  bindHold('tBack', 'back');

  const itemBtn = $('tItem');
  if (itemBtn) {
    itemBtn.addEventListener('pointerdown', e => {
      e.preventDefault();
      touchState.itemQueued = true;
      itemBtn.classList.add('pressed');
    });
    const up = () => itemBtn.classList.remove('pressed');
    itemBtn.addEventListener('pointerup', up);
    itemBtn.addEventListener('pointercancel', up);
  }

  $('tAutoAccel')?.addEventListener('click', () => {
    callbacks.onAutoAccelToggle();
    updateTouchVisibility();
  });
  $('tCam')?.addEventListener('click', () => callbacks.onCam());
  $('tReset')?.addEventListener('click', () => callbacks.onReset());
  $('tPause')?.addEventListener('click', () => callbacks.onPause());

  if (isCoarsePointer() && !localStorage.getItem('super-kart-v5-prefs')) {
    settings.autoAccel = true;
  }
}

export function readTouchInput() {
  const active = shouldShowTouch();
  if (!active) return { steer: 0, accel: false, brake: false, hop: false, hopPressed: false, itemPressed: false, back: false };
  const hopPressed = touchState.hopQueued;
  const itemPressed = touchState.itemQueued;
  touchState.hopQueued = false;
  touchState.itemQueued = false;
  const steer = (touchState.right ? 1 : 0) - (touchState.left ? 1 : 0);
  const accel = (touchState.accel || settings.autoAccel) && !touchState.brake;
  return {
    steer,
    accel,
    brake: touchState.brake,
    hop: touchState.hop,
    hopPressed,
    itemPressed,
    back: touchState.back,
  };
}
