import {
  AI_DRIVERS, CC, DRIFT_COLORS, G, ITEMS, LAPS, RACE_CARS, SIX_GEARS, TRIAL,
  angDiff, clamp, lerp, rand, rollItem, smooth, wrapIndex,
} from './constants.js';
import { Q, scheduleRaceTimer, settings, simulationMode, store } from './state.js';
import { Sound } from './audio.js';
import { emitV3, impactV3 } from './effects.js';
import { buildCar } from './vehicles.js';
import { beginTrialLap, finishTrialLap, invalidateTimeTrial, recordTrialSector } from './trial.js';

export function stdMesh(color, o = {}) {
  if (Q().pbr) return new THREE.MeshStandardMaterial({ color, roughness: 0.8, metalness: 0, ...o });
  const { roughness, metalness, envMapIntensity, ...r } = o;
  return new THREE.MeshLambertMaterial({ color, ...r });
}

export class Kart {
  constructor(ch, veh, isPlayer) {
    this.ch = ch;
    this.v = veh;
    this.name = ch.name;
    this.isPlayer = isPlayer;
    this.m = buildCar(veh.id, ch, isPlayer ? (Q().shadow === 0 ? 1 : 2) : 0, false, isPlayer);
    if (this.m.headlightGroup) {
      this.m.headlightGroup.visible = Boolean(store.theme?.night);
    }
    store.scene.add(this.m.group);

    this.pos = new THREE.Vector3();
    this.heading = 0;
    this.speed = 0;
    this.y = 0;
    this.vy = 0;
    this.gy = 0;
    this.pitch = 0;
    this.suspPitch = 0;
    this.suspHeave = 0;
    this.suspVel = 0;
    this.prevSpeed = 0;
    this.idx = 0;
    this.lat = 0;
    this.lap = 0;
    this.courseProgress = 0;
    this.nextGate = 0;
    this.finished = false;
    this.finishTime = 0;
    this.item = null;
    this.itemCount = 0;
    this.roulette = 0;
    this.boost = 0;
    this.star = 0;
    this.spin = 0;
    this.spinAng = 0;
    this.ghost = 0;
    this.stall = 0;
    this.drift = 0;
    this.driftCharge = 0;
    this.statSpeed = 1;
    this.steerVis = 0;
    this.aiLane = 0;
    this.aiLaneTarget = 0;
    this.aiItemT = 0;
    this.stuck = 0;
    this.revT = 0;
    this.skill = 1;
    this.aiThinkT = 0;
    this.aiPassT = 0;
    this.aiSpeed = 0;
    this.aiCurve = 0;
    this.aiDriftDir = 0;
    this.driver = AI_DRIVERS[store.karts.length % AI_DRIVERS.length];
    this.sideSpeed = 0;
    this.slip = 0;
    this.driftIntent = 0;
    this.impactCooldown = 0;
    this.skidWheels = null;
    this.pose = { x: 0, y: 0, z: 0, heading: 0 };
    this.lapTimes = [];
    this.previousRecord = null;
    this.firstPress = null;
    this.bestLap = null;
    this.lapStart = 0;
    this.wheelRot = 0;
    this.resetHold = 0;
    this.brakePedal = 0;
    this.draft = 0;
    this.brakeHint = false;
    this._lastLvl = 0;
    if (simulationMode()) initializeSimKart(this);
  }
}

export function initializeSimKart(k) {
  k.spec = RACE_CARS[k.v.id];
  k.steerAngle = 0;
  k.yawRate = 0;
  k.longAccel = 0;
  k.latAccel = 0;
  k.tyreUse = 0;
  k.brakePedal = 0;
  k.brakePressure = 0;
  k.reverseDelay = 0;
  k.absAssist = false;
  k.cornerAssist = false;
  k.tcsAssist = false;
  k.brakeHint = false;
  k.gear = 1;
  k.rpm = 1100;
  k.resetHold = 0;
}

export function simSteeringLimit(speed) {
  return lerp(0.55, 0.125, smooth(6, 70, Math.abs(speed)));
}

export function currentMax(k) {
  return (k.spec ? k.spec.vmax : CC[settings.cc].max * k.v.spd) * k.statSpeed;
}

export function snapshotKart(k) {
  const pose = k.pose;
  pose.x = k.pos.x;
  pose.y = k.gy + k.y;
  pose.z = k.pos.z;
  pose.heading = k.heading;
}

export function project(o, isKart) {
  const { N, P, R } = store.track;
  const prevIdx = o.idx;
  let best = Infinity, bi = prevIdx, nearestOffset = 0;
  for (let offset = -9; offset <= 9; offset++) {
    const i = (prevIdx + offset + N) % N;
    const dx = o.pos.x - P[i].x, dz = o.pos.z - P[i].z, distance = dx * dx + dz * dz;
    if (distance < best) { best = distance; bi = i; nearestOffset = offset; }
  }
  o.idx = bi;
  o.lat = (o.pos.x - P[bi].x) * R[bi].x + (o.pos.z - P[bi].z) * R[bi].z;
  if (!isKart || o.finished) return;
  o.courseProgress += nearestOffset;
  if (o.courseProgress < o.nextGate) return;
  const quarter = Math.round(o.nextGate * 4 / N);
  o.nextGate = Math.round((quarter + 1) * N / 4);
  if (quarter % 4 !== 0) {
    if (o.isPlayer && settings.mode === TRIAL) recordTrialSector(o, quarter % 4);
    return;
  }
  o.lap++;
  onLap(o);
}

export function groundY(o) {
  const { Y, T, P, N, sp } = store.track;
  const i = o.idx;
  const s = ((o.pos.x - P[i].x) * T[i].x + (o.pos.z - P[i].z) * T[i].z) / sp;
  return s >= 0 ? lerp(Y[i], Y[(i + 1) % N], Math.min(s, 1)) : lerp(Y[i], Y[(i - 1 + N) % N], Math.min(-s, 1));
}

export function trackSlope(i) {
  const { Y, N, sp } = store.track;
  return (Y[(i + 3) % N] - Y[(i - 3 + N) % N]) / (6 * sp);
}

export const progress = k => k.courseProgress;

export function ranking() {
  return store.karts.slice().sort((a, b) => {
    if (a.finished && b.finished) return a.finishTime - b.finishTime;
    if (a.finished) return -1;
    if (b.finished) return 1;
    return progress(b) - progress(a);
  });
}

function onLap(k) {
  const lapTime = store.raceTime - k.lapStart;
  if (k.lap > LAPS) { k.finished = true; k.finishTime = store.raceTime; }
  const trial = k.isPlayer && settings.mode === TRIAL;
  let isNewBest = false;
  if (k.lap >= 2) {
    k.lapTimes.push(lapTime);
    if (trial) finishTrialLap(k, lapTime);
    else if (k.bestLap === null || lapTime < k.bestLap) {
      isNewBest = k.bestLap !== null;
      k.bestLap = lapTime;
    }
  }
  k.lapStart = store.raceTime;
  if (!k.isPlayer) return;
  if (k.finished) {
    store.onPlayerFinishCallback?.();
    return;
  }
  if (trial) beginTrialLap(k);
  store.onLapCallback?.(k, lapTime, isNewBest);
}

export function returnToCourse(k) {
  if (!k || k.finished || k.resetHold > 0) return;
  const track = store.track;
  const lanes = [0, -track.halfW * .35, track.halfW * .35, -track.halfW * .60, track.halfW * .60];
  const center = track.P[k.idx], right = track.R[k.idx];
  const slot = lanes.find(lane => {
    const x = center.x + right.x * lane, z = center.z + right.z * lane;
    return store.karts.every(other => other === k || (other.pos.x - x) ** 2 + (other.pos.z - z) ** 2 > 16);
  }) ?? 0;
  if (k.isPlayer) invalidateTimeTrial(k);
  k.pos.set(center.x + right.x * slot, 0, center.z + right.z * slot);
  k.heading = track.H[k.idx];
  k.lat = slot;
  k.gy = track.Y[k.idx];
  k.y = 0; k.vy = 0;
  k.speed = k.sideSpeed = k.slip = k.prevSpeed = 0;
  k.suspPitch = k.suspHeave = k.suspVel = 0;
  k.draft = 0;
  k.brakeHint = false;
  k.spin = k.spinAng = k.stall = 0;
  cancelDrift(k);
  if (k.spec) {
    k.yawRate = k.steerAngle = k.longAccel = k.latAccel = 0;
    k.brakePressure = k.reverseDelay = 0;
    k.absAssist = false;
    k.cornerAssist = false;
    k.tcsAssist = false;
  }
  k.stuck = 0;
  k.aiLane = k.aiLaneTarget = slot;
  k.resetHold = 0.9;
  k.ghost = 2.0;
  snapshotKart(k);
  if (k.isPlayer) store.onBannerCallback?.('차량을 코스로 복귀시켰습니다', 1000);
}

export function cancelDrift(k) {
  k.drift = 0;
  k.driftCharge = 0;
  k.driftIntent = 0;
  k._lastLvl = 0;
}

export function driftLevel(c) {
  return c > 2.55 ? 3 : c > 1.42 ? 2 : c > 0.58 ? 1 : 0;
}

export function releaseDrift(k) {
  const lvl = driftLevel(k.driftCharge);
  if (lvl) {
    k.boost = Math.max(k.boost, [0, 0.7, 1.2, 1.8][lvl]);
    emitV3(k, 5 + 3 * lvl, DRIFT_COLORS[lvl], 'boost');
    if (k.isPlayer) Sound.beep(300 + lvl * 150, 0.35, 'sawtooth', 0.07, 500);
  }
  cancelDrift(k);
}

export function updateSlipstream(k, dt) {
  if (k.finished || k.speed < 26 || store.karts.length < 2) {
    k.draft = Math.max(0, k.draft - 2.5 * dt);
    return;
  }
  const { N, sp } = store.track;
  let drafting = false;
  for (const other of store.karts) {
    if (other === k || other.finished) continue;
    const ahead = ((other.idx - k.idx + N) % N) * sp;
    if (ahead >= 4 && ahead <= 28 && Math.abs(other.lat - k.lat) < 2.6 && other.speed > 18) {
      drafting = true;
      break;
    }
  }
  k.draft = clamp(k.draft + (drafting ? 1.6 : -2.5) * dt, 0, 1);
}

export function stepHandling(k, inp, dt, onRoad, grounded) {
  const track = store.track;
  const speed = Math.abs(k.speed);
  const turnControl = 1 - 0.50 * smooth(16, 78, speed);
  const response = k.drift ? 12 : lerp(13, 8.5, smooth(15, 65, speed));
  k.steerVis = lerp(k.steerVis, inp.steer, 1 - Math.exp(-response * dt));
  const aheadIdx = (k.idx + Math.round(10 / track.sp)) % track.N;
  const targetHeading = Math.atan2(
    Math.sin(track.H[k.idx]) + Math.sin(track.H[aheadIdx]),
    Math.cos(track.H[k.idx]) + Math.cos(track.H[aheadIdx]),
  );
  const courseTurn = angDiff(k.heading, targetHeading);
  const headingAssist = Math.abs(courseTurn) < 0.045
    ? 0 : -Math.sign(courseTurn) * Math.min(0.22, (Math.abs(courseTurn) - 0.045) * 0.38);
  const edgeOver = Math.max(0, Math.abs(k.lat) - track.halfW * 0.58);
  const latAssist = -Math.sign(k.lat) * Math.min(0.18, edgeOver * 0.032);
  const assist = settings.steerAssist && k.isPlayer && !k.drift && grounded && k.speed > 6 && Math.abs(courseTurn) < 0.72
    ? clamp(headingAssist + latAssist, -0.24, 0.24) * (1 - Math.abs(inp.steer) * 0.78) : 0;
  const turn = k.drift
    ? k.drift * (1.28 + 0.76 * k.steerVis * k.drift)
    : (k.steerVis + assist) * (k.isPlayer ? 2.03 : 2.46) * turnControl;
  const surface = onRoad ? 1 : 0.68 + k.v.off * 0.25;
  const traction = (grounded ? 1 : 0.34) * surface;
  const direction = k.speed < 0 ? -1 : 1;
  const yaw = -turn * clamp(speed / 15, 0, 1) * k.v.hnd * dt * direction * (grounded ? 1 : 0.62);
  k.heading = Math.atan2(Math.sin(k.heading + yaw), Math.cos(k.heading + yaw));

  const sinYaw = Math.sin(yaw), cosYaw = Math.cos(yaw);
  const side = k.sideSpeed * cosYaw + k.speed * sinYaw;
  k.speed = k.speed * cosYaw - k.sideSpeed * sinYaw;
  const target = k.drift ? -k.drift * speed * (0.108 + 0.045 * k.steerVis * k.drift) : 0;
  const grip = (k.drift ? 98 : 185) * k.v.hnd * traction;
  const correction = (target - side) * (1 - Math.exp(-(k.drift ? 9 : 22) * traction * dt));
  k.sideSpeed = side + clamp(correction, -grip * dt, grip * dt);
  k.slip = Math.atan2(k.sideSpeed, Math.max(3, Math.abs(k.speed)));
  const sx = Math.sin(k.heading), cz = Math.cos(k.heading);
  k.pos.x += (sx * k.speed - cz * k.sideSpeed) * dt;
  k.pos.z += (cz * k.speed + sx * k.sideSpeed) * dt;
}

export function resolveTrackWall(k) {
  const track = store.track;
  const limit = track.wallD - 1.7;
  if (Math.abs(k.lat) <= limit) return;
  const side = Math.sign(k.lat), over = Math.abs(k.lat) - limit;
  const normal = track.R[k.idx], nx = normal.x * side, nz = normal.z * side;
  k.pos.x -= nx * over;
  k.pos.z -= nz * over;
  k.lat = side * limit;
  const sin = Math.sin(k.heading), cos = Math.cos(k.heading);
  const vx = sin * k.speed - cos * k.sideSpeed, vz = cos * k.speed + sin * k.sideSpeed;
  const into = vx * nx + vz * nz;
  if (into <= 0) return;
  const bounce = into > 9 ? 0.2 : 0;
  const retention = clamp(0.99 - into * 0.0065, 0.68, 0.98);
  const tangentX = (vx - into * nx) * retention, tangentZ = (vz - into * nz) * retention;
  const outX = tangentX - bounce * into * nx, outZ = tangentZ - bounce * into * nz;
  k.speed = outX * sin + outZ * cos;
  k.sideSpeed = -outX * cos + outZ * sin;
  if (into < 7) return;
  const tangent = track.H[k.idx];
  const target = Math.abs(angDiff(k.heading, tangent)) < Math.PI / 2 ? tangent : tangent + Math.PI;
  const turn = angDiff(k.heading, target) * clamp(into * 0.006, 0.05, 0.2);
  k.heading += turn;
  if (k.spec) k.yawRate *= 0.40;
  k.speed = outX * Math.sin(k.heading) + outZ * Math.cos(k.heading);
  k.sideSpeed = -outX * Math.cos(k.heading) + outZ * Math.sin(k.heading);
  if (into > 17) cancelDrift(k);
  impactV3(k, into);
}

export function resolveKartContacts() {
  const karts = store.karts;
  for (let i = 0; i < karts.length; i++) {
    const a = karts[i];
    if (a.finished || a.resetHold > 0 || a.ghost > 0) continue;
    for (let j = i + 1; j < karts.length; j++) {
      const b = karts[j];
      if (b.finished || b.resetHold > 0 || b.ghost > 0 || Math.abs(a.gy + a.y - b.gy - b.y) > 1.3) continue;
      const dx = b.pos.x - a.pos.x, dz = b.pos.z - a.pos.z, d2 = dx * dx + dz * dz;
      if (d2 >= 10.89 || d2 < 1e-9) continue;
      const d = Math.sqrt(d2), nx = dx / d, nz = dz / d;
      const push = (3.3 - d) * 0.5;
      a.pos.x -= nx * push; a.pos.z -= nz * push;
      b.pos.x += nx * push; b.pos.z += nz * push;
      if (a.star > 0 && b.star <= 0) hitKart(b);
      else if (b.star > 0 && a.star <= 0) hitKart(a);
      const af = nx * Math.sin(a.heading) + nz * Math.cos(a.heading);
      const ar = -nx * Math.cos(a.heading) + nz * Math.sin(a.heading);
      const bf = nx * Math.sin(b.heading) + nz * Math.cos(b.heading);
      const br = -nx * Math.cos(b.heading) + nz * Math.sin(b.heading);
      const closing = a.speed * af + a.sideSpeed * ar - b.speed * bf - b.sideSpeed * br;
      if (closing <= 0) continue;
      const impulse = closing * 0.59;
      a.speed -= af * impulse; a.sideSpeed -= ar * impulse;
      b.speed += bf * impulse; b.sideSpeed += br * impulse;
      if (closing > 5) { impactV3(a, closing); impactV3(b, closing); }
    }
  }
}

function shiftTransmission(k, speed, throttle, dt) {
  const prevGear = k.gear;
  const last = SIX_GEARS.length;
  const limit = k.spec.vmax * SIX_GEARS[k.gear - 1];
  if (k.gear < last && speed > limit * 0.95) k.gear++;
  else if (k.gear > 1 && speed < k.spec.vmax * SIX_GEARS[k.gear - 2] * 0.77) k.gear--;
  if (k.isPlayer && k.gear !== prevGear && store.state === 'race') {
    Sound.shift(k.gear > prevGear);
  }
  const inGear = speed / (k.spec.vmax * SIX_GEARS[k.gear - 1]);
  const target = clamp(1000 + inGear * 7150 + throttle * 280, 1000, 8500);
  k.rpm = lerp(k.rpm, target, 1 - Math.exp(-15 * dt));
}

function tyreForce(slip, longitudinalDemand, grip) {
  const lateralDemand = Math.tanh(slip * 9.5) * grip;
  const demand = Math.hypot(longitudinalDemand, lateralDemand);
  const ratio = Math.min(1, grip / Math.max(1, demand));
  return [longitudinalDemand * ratio, lateralDemand * ratio, Math.min(1, demand / Math.max(1, grip))];
}

function assistedBrake(k, demand, frontLimit, rearLimit, frontSlip, rearSlip, steer) {
  if (demand <= 0) return [0, 0, false];
  if (!settings.abs) {
    const bias = frontLimit / (frontLimit + rearLimit);
    const total = Math.min(demand, (frontLimit + rearLimit) * 1.05);
    const front = clamp(total * bias, 0, frontLimit * 1.05);
    return [front, total - front, false];
  }
  const corner = smooth(0.014, 0.115, Math.abs(k.steerAngle));
  const support = k.isPlayer ? Math.max(corner, Math.abs(steer)) * smooth(6, 20, k.speed) : 0;
  const frontReserve = Math.max(0.54 * corner, 0.78 * support, (support > 0 ? 0.93 : 0.87) * Math.abs(Math.tanh(frontSlip * 9.5)));
  const rearReserve = Math.max(0.23 * corner, 0.36 * support, 0.86 * Math.abs(Math.tanh(rearSlip * 9.5)));
  const frontCap = frontLimit * Math.sqrt(0.96 ** 2 - frontReserve ** 2);
  const rearCap = rearLimit * Math.sqrt(0.96 ** 2 - rearReserve ** 2);
  const total = Math.min(demand, frontCap + rearCap);
  const bias = clamp(frontLimit / (frontLimit + rearLimit) - 0.12 * support, 0.38, 0.74);
  const front = clamp(total * bias, Math.max(0, total - rearCap), frontCap);
  return [front, total - front, demand - total > k.spec.mass * 0.06];
}

function cornerSpeedLimit(k) {
  const { curvature, sp, N } = store.track;
  if (!curvature) return Infinity;
  const decel = 4.6;
  const sight = Math.min(N * sp * 0.45, k.speed ** 2 / (2 * decel) + 22);
  const stride = Math.max(1, Math.round(Math.max(5, sight / 48) / sp));
  const reach = Math.ceil(sight / sp);
  const lateralBudget = 6.2 * k.spec.mu / RACE_CARS.gt.mu;
  let limitSquared = Infinity;
  for (let offset = 0; offset <= reach; offset += stride) {
    const bend = Math.abs(curvature[(k.idx + offset) % N]);
    const cornerSpeedSquared = lateralBudget / Math.max(0.0004, bend);
    const distance = Math.max(0, offset * sp - 12);
    limitSquared = Math.min(limitSquared, cornerSpeedSquared + 2 * decel * distance);
  }
  return Math.sqrt(limitSquared);
}

export function updateSimulation(k, input, dt) {
  const track = store.track;
  if (k.ghost > 0) k.ghost -= dt;
  if (k.resetHold > 0) { k.resetHold -= dt; return; }
  updateSlipstream(k, dt);
  const p = k.spec, m = p.mass, l = p.wheelbase;
  const u = k.speed, v = k.sideSpeed, r = k.yawRate;
  const speed = Math.abs(u), a = l * (1 - p.front), b = l * p.front;
  const brake = input.brake ? clamp(input.brakeAmount ?? 1, 0, 1) : 0;
  const accelerator = input.accel && !brake ? clamp(input.throttle ?? 1, 0, 1) : 0;
  const fdot = Math.sin(k.heading) * track.T[k.idx].x + Math.cos(k.heading) * track.T[k.idx].z;
  const slope = trackSlope(k.idx) * fdot;
  const shoulder = smooth(track.halfW - 0.4, track.halfW + 3.2, Math.abs(k.lat));
  const rawCornerSpeed = k.isPlayer && !k.finished && u > 12 && fdot > 0.65 && shoulder < 0.4
    ? cornerSpeedLimit(k) : Infinity;
  k.brakeHint = u > rawCornerSpeed + 2.2;
  const cornerSpeed = settings.cornerAssist && accelerator > 0 ? rawCornerSpeed : Infinity;
  const excess = u - cornerSpeed;
  const throttle = accelerator * (1 - smooth(-1.8, 0.8, excess));
  const autoBrake = settings.cornerAssist ? 0.78 * smooth(0.2, 4.5, excess) : 0;
  const brakeTarget = Math.max(brake, autoBrake);
  k.brakePedal = brake;
  k.cornerAssist = settings.cornerAssist && (accelerator - throttle > 0.06);
  const turnInput = k.isPlayer ? Math.abs(input.steer) * smooth(8, 22, u) : 0;
  const applyRate = lerp(22, 11, turnInput);
  k.brakePressure = lerp(k.brakePressure, brakeTarget, 1 - Math.exp(-(brakeTarget > k.brakePressure ? applyRate : 29) * dt));
  k.reverseDelay = brake > 0.1 && speed < 0.36 ? k.reverseDelay + dt : 0;
  shiftTransmission(k, speed, throttle, dt);

  let grip = p.mu * lerp(1, 0.65 + k.v.off * 0.18, shoulder);
  if (k.isPlayer) grip *= 1.08;
  const aero = 0.6125 * p.aero * speed ** 2;
  const steeringLimit = simSteeringLimit(u);
  const gripAngle = Math.atan(l * grip * (G + aero / m) / Math.max(1, speed ** 2));
  const playerLimit = k.isPlayer
    ? Math.min(steeringLimit, gripAngle + lerp(0.142, 0.091, smooth(15, 55, speed)))
    : steeringLimit;
  const steerRate = k.isPlayer ? lerp(11.5, 7.5, smooth(14, 62, speed)) : 12;
  k.steerAngle = lerp(k.steerAngle, input.steer * playerLimit, 1 - Math.exp(-steerRate * dt));
  k.steerVis = k.steerAngle / 0.53;
  const loadShift = clamp(m * k.longAccel * p.cg / l, -m * G * 0.24, m * G * 0.24);
  const frontLimit = (m * G * p.front - loadShift + aero * 0.43) * grip;
  const rearLimit = (m * G * (1 - p.front) + loadShift + aero * 0.57) * grip;
  const reverse = input.reverse !== false && brake > 0 && (u < -0.15 || k.reverseDelay > (k.isPlayer ? 0.38 : 0.25));
  const power = p.kw * 1000 * lerp(0.6, 1, smooth(1400, 5200, k.rpm));
  const top = currentMax(k) * (1 + 0.045 * k.draft);
  const forward = Math.max(2.4, u);
  const frontSlip = k.steerAngle - Math.atan2(v + a * r, forward);
  const rearSlip = -Math.atan2(v - b * r, forward);
  const driveThrottle = k.isPlayer ? throttle * (1 - smooth(0.025, 0.16, k.brakePressure)) : throttle;
  let engine = Math.min(m * (6.8 + p.kw / m * 3.4), power / Math.max(9, speed))
    * driveThrottle * (1 - smooth(top * 0.93, top * 1.04, u));
  if (settings.tcs && k.isPlayer && driveThrottle > 0.05) {
    const tcsCut = smooth(0.075, 0.22, Math.max(Math.abs(rearSlip), Math.abs(k.slip)));
    engine *= 1 - 0.62 * tcsCut;
    k.tcsAssist = tcsCut > 0.08 && speed > 6;
  } else {
    k.tcsAssist = false;
  }
  const reverseDrive = reverse && u > -7 ? -m * 2.5 * brake : 0;
  const brakeForce = reverse ? 0 : Math.min(m * 14.1 * k.brakePressure, m * speed / dt);
  const [frontBrake, rearBrake, limiting] = assistedBrake(k, brakeForce, frontLimit, rearLimit, frontSlip, rearSlip, input.steer);
  k.absAssist = settings.abs && brake > 0.04 && speed > 2 && limiting;
  const drive = engine + reverseDrive;
  const frontDemand = drive * (1 - p.rearDrive) - frontBrake * Math.sign(u);
  const rearDemand = drive * p.rearDrive - rearBrake * Math.sign(u);
  const [frontX, frontY, frontUse] = tyreForce(frontSlip, frontDemand, frontLimit);
  const [rearX, rearY, rearUse] = tyreForce(rearSlip, rearDemand, rearLimit);
  const sin = Math.sin(k.steerAngle), cos = Math.cos(k.steerAngle);
  const fyFront = frontY * cos + frontX * sin;
  const fxFront = frontX * cos - frontY * sin;
  const drag = (0.6125 * p.drag * (1 - 0.28 * k.draft) * speed ** 2 + m * (0.145 + shoulder * (0.42 + 0.025 * speed)))
    * clamp(u / 0.5, -1, 1);
  const inertia = m * (l * 0.48) ** 2;
  k.longAccel = (fxFront + rearX - drag) / m - G * slope;
  k.latAccel = (fyFront + rearY) / m;
  k.tyreUse = Math.max(frontUse, rearUse);

  const slow = 1 - smooth(3, 8, u);
  const roadYaw = u * Math.tan(k.steerAngle) / l;
  const fastYaw = r + (a * fyFront - b * rearY) / inertia * dt;
  k.yawRate = lerp(clamp(fastYaw, -2.8, 2.8), roadYaw, slow);
  k.sideSpeed = lerp(v + (k.latAccel - u * r) * dt, b * roadYaw, slow);
  if (settings.tcs && k.isPlayer && speed > 10 && Math.abs(k.slip) > 0.13) {
    const stab = smooth(0.13, 0.35, Math.abs(k.slip));
    k.yawRate = lerp(k.yawRate, roadYaw, stab * 0.35);
    k.sideSpeed *= 1 - stab * Math.min(0.25, 3.5 * dt);
  }
  k.speed = u + (k.longAccel + v * r * (1 - slow)) * dt;
  if (!reverse && (brake > 0 || k.brakePressure > 0.04) && Math.sign(k.speed) !== Math.sign(u)) k.speed = 0;
  if (brake > 0 && !reverse && Math.abs(u) < 0.3 && !throttle) k.speed = 0;
  if (speed < 0.18 && !throttle && !brake && Math.abs(slope) < 0.02) k.speed = 0;
  k.heading = Math.atan2(Math.sin(k.heading - k.yawRate * dt), Math.cos(k.heading - k.yawRate * dt));
  k.slip = Math.atan2(k.sideSpeed, Math.max(4, Math.abs(k.speed)));
  const x = Math.sin(k.heading), z = Math.cos(k.heading);
  k.pos.x += (x * k.speed - z * k.sideSpeed) * dt;
  k.pos.z += (z * k.speed + x * k.sideSpeed) * dt;

  if (k.impactCooldown > 0) k.impactCooldown -= dt;
  project(k, true);
  resolveTrackWall(k);
  k.gy = groundY(k);
  k.pitch = lerp(k.pitch, Math.atan(slope), 1 - Math.exp(-16 * dt));
  k.suspPitch = lerp(k.suspPitch, clamp(k.longAccel / G, -1.5, 1.0) * 0.036, 1 - Math.exp(-10 * dt));
}

export function updateKart(k, inp, dt) {
  if (k.spec) { updateSimulation(k, inp, dt); return; }
  if (k.ghost > 0) k.ghost -= dt;
  if (k.resetHold > 0) { k.resetHold -= dt; return; }
  updateSlipstream(k, dt);
  const track = store.track;
  k.brakePedal = Number(inp.brake);
  const cc = CC[settings.cc];
  let maxS = currentMax(k);
  const onRoad = Math.abs(k.lat) <= track.halfW + 1.8;
  if (k.impactCooldown > 0) k.impactCooldown -= dt;
  if (k.stall > 0) { k.stall -= dt; inp = { ...inp, accel: false }; }
  if (k.spin > 0) {
    k.spin -= dt; k.spinAng += dt * 13;
    inp = { steer: 0, accel: false, brake: false, hop: false, hopPressed: false };
    cancelDrift(k);
    k.speed *= Math.pow(0.25, dt);
    if (k.spin <= 0) k.spinAng = 0;
  }
  const boosting = k.boost > 0 || k.star > 0;
  if (!onRoad && !boosting) maxS *= lerp(0.64, 0.87, k.v.off);
  maxS *= 1 + 0.075 * k.draft;
  if (k.boost > 0) { maxS *= 1.38; k.boost -= dt; }
  if (k.star > 0) { maxS *= k.boost > 0 ? 1.0 : 1.22; k.star -= dt; }
  const launchRamp = lerp(0.55, 1.0, smooth(0, 14, Math.abs(k.speed)));
  const acc = cc.acc * k.v.acc * launchRamp * (boosting ? 1.55 : 1) * (1 + 0.22 * k.draft);
  if ((inp.accel && !inp.brake) || boosting) {
    const thrust = boosting ? Math.max(1.0, inp.throttle ?? 1) : (inp.throttle ?? 1);
    if (k.speed < maxS) {
      k.speed = Math.min(maxS, k.speed + acc * thrust * dt * (k.speed < 0 ? 2.5 : 1) * (1 - 0.32 * Math.max(0, k.speed) / maxS));
    }
  } else if (inp.brake) {
    if (k.speed > 0) k.speed = Math.max(0, k.speed - 60 * (inp.brakeAmount ?? 1) * dt);
    else if (inp.reverse !== false) k.speed = Math.max(-16, k.speed - 22 * dt);
  } else if (!boosting) {
    const f = Math.min(Math.abs(k.speed), 14 * dt);
    k.speed -= Math.sign(k.speed) * f;
  }
  if (k.speed > maxS) k.speed = maxS + (k.speed - maxS) * Math.exp(-2.5 * dt);
  const fdot = Math.sin(k.heading) * track.T[k.idx].x + Math.cos(k.heading) * track.T[k.idx].z;
  const slope = trackSlope(k.idx) * fdot;
  if (!boosting) k.speed -= slope * 14 * dt;
  if (inp.hopPressed && k.y <= 0 && k.spin <= 0) {
    k.vy = 7.5; k.y = 0.001;
    k.driftIntent = Math.abs(inp.steer) > 0.22 ? Math.sign(inp.steer) : 0;
    if (k.isPlayer) Sound.beep(320, 0.07, 'triangle', 0.06, 200);
  }
  if (k.y > 0) {
    k.vy -= 38 * dt; k.y += k.vy * dt;
    if (inp.hop && !k.driftIntent && Math.abs(inp.steer) > 0.22) k.driftIntent = Math.sign(inp.steer);
    if (k.y <= 0) {
      k.y = 0; k.vy = 0;
      k.suspVel = Math.min(k.suspVel, -1.35);
      if (inp.hop && k.driftIntent && k.speed > 18 && k.spin <= 0) k.drift = k.driftIntent;
      k.driftIntent = 0;
    }
  }
  if (k.drift) {
    if (k.speed < 12) cancelDrift(k);
    else if (!inp.hop) releaseDrift(k);
    else {
      const slip = smooth(0.06, 0.22, Math.abs(k.slip));
      k.driftCharge += dt * (onRoad ? 1 : 0.30) * (0.45 + 1.12 * slip);
      const lvl = driftLevel(k.driftCharge);
      if (k.isPlayer && lvl !== k._lastLvl && lvl > 0) Sound.beep(500 + lvl * 250, 0.08, 'triangle', 0.05);
      k._lastLvl = lvl;
    }
  }
  stepHandling(k, inp, dt, onRoad, k.y <= 0);
  project(k, true);
  resolveTrackWall(k);
  k.gy = groundY(k);
  const rawAccel = (k.speed - k.prevSpeed) / Math.max(dt, 1e-4);
  k.prevSpeed = k.speed;
  k.suspPitch = lerp(k.suspPitch, clamp(rawAccel / G, -1.3, 1.0) * 0.032, 1 - Math.exp(-10 * dt));
  k.pitch = lerp(k.pitch, Math.atan(slope), 1 - Math.exp(-16 * dt));

  for (const d of store.dashes) {
    const di = (k.idx - d.idx + track.N) % track.N;
    if ((di < 5 || di > track.N - 3) && Math.abs(k.lat - d.lat) < 3.2 && k.y < 0.5 && k.boost < 0.9) {
      k.boost = 1.1;
      if (k.isPlayer) Sound.beep(600, 0.3, 'sawtooth', 0.07, 600);
    }
  }
  for (const b of store.boxes) {
    if (!b.active) continue;
    const dx = k.pos.x - b.x, dz = k.pos.z - b.z;
    if (dx * dx + dz * dz < 10) {
      b.active = false; b.t = 3; b.mesh.visible = false;
      if (!k.item && k.roulette <= 0) {
        k.roulette = k.isPlayer ? 1.3 : 0.9;
        if (k.isPlayer) Sound.beep(1200, 0.08, 'square', 0.05);
      }
    }
  }
  if (k.roulette > 0) {
    k.roulette -= dt;
    if (k.roulette <= 0) {
      const it = rollItem(ranking().indexOf(k), store.karts.length);
      k.itemCount = it === 'mushroom3' ? 3 : 1;
      k.item = it === 'mushroom3' ? 'mushroom' : it;
      k.aiItemT = rand(1.0, 5.0);
      if (k.isPlayer) Sound.beep(1500, 0.15, 'triangle', 0.08);
    }
  }
  if (inp.itemPressed && k.item && k.spin <= 0) useItem(k, inp);
}

// ================= 아이템 =================
function makeProjMesh(type) {
  const g = new THREE.Group();
  if (type === 'banana') {
    const m = new THREE.Mesh(new THREE.TorusGeometry(0.7, 0.28, 10, 16, Math.PI * 1.1), stdMesh(0xffeb3b, { roughness: 0.4 }));
    m.rotation.z = Math.PI * 0.95; m.position.y = 0.9; m.castShadow = true; g.add(m);
    const tip = new THREE.Mesh(new THREE.SphereGeometry(0.15, 6, 6), stdMesh(0x5d4037));
    tip.position.set(0.7, 0.95, 0); g.add(tip);
  } else {
    const sh = new THREE.Mesh(
      new THREE.SphereGeometry(0.9, 18, 12, 0, Math.PI * 2, 0, Math.PI / 2),
      stdMesh(type === 'green' ? 0x2ecc40 : 0xe53935, { roughness: 0.25, metalness: 0.1, emissive: type === 'red' ? 0x550000 : 0x003311 }),
    );
    sh.position.y = 0.5; sh.castShadow = true; g.add(sh);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.9, 0.22, 8, 18), stdMesh(0xffffff));
    rim.rotation.x = Math.PI / 2; rim.position.y = 0.5; g.add(rim);
    const bot = new THREE.Mesh(new THREE.CylinderGeometry(0.85, 0.7, 0.4, 16), stdMesh(0xfff3c4));
    bot.position.y = 0.3; g.add(bot);
  }
  store.scene.add(g);
  return g;
}

export function spawnProj(type, owner, x, z, ang, speed) {
  const p = {
    type, owner, pos: new THREE.Vector3(x, 0, z), ang, speed,
    life: type === 'banana' ? 1e9 : (type === 'red' ? 12 : 10),
    age: 0, idx: owner.idx, lat: 0, mesh: makeProjMesh(type), target: null, bounces: 0,
  };
  project(p, false);
  if (type === 'banana') {
    const bs = store.projectiles.filter(q => q.type === 'banana');
    if (bs.length > 24) removeProj(bs[0]);
  }
  if (type === 'red') {
    const rk = ranking(), i = rk.indexOf(owner);
    p.target = i > 0 ? rk[i - 1] : null;
  }
  store.projectiles.push(p);
  return p;
}

export function removeProj(p) {
  const i = store.projectiles.indexOf(p);
  if (i < 0) return;
  store.projectiles.splice(i, 1);
  store.scene.remove(p.mesh);
  p.mesh.traverse(obj => {
    if (obj.geometry) obj.geometry.dispose();
    if (obj.material) for (const m of [obj.material].flat()) m.dispose();
  });
}

export function useItem(k, inp) {
  const fx = Math.sin(k.heading), fz = Math.cos(k.heading), it = k.item;
  if (it === 'mushroom') {
    k.boost = Math.max(k.boost, 1.4);
    k.speed = Math.max(k.speed, currentMax(k) * 0.9);
    if (k.isPlayer) Sound.beep(400, 0.4, 'sawtooth', 0.08, 700);
  } else if (it === 'star') {
    k.star = 7.5;
    if (k.isPlayer) {
      Sound.beep(988, 0.12);
      scheduleRaceTimer(() => Sound.beep(1319, 0.2), 120);
    }
  } else if (it === 'banana') {
    spawnProj('banana', k, k.pos.x - fx * 4.2, k.pos.z - fz * 4.2, 0, 0);
    if (k.isPlayer) Sound.beep(300, 0.1, 'triangle', 0.07);
  } else {
    const back = inp.itemBack ?? inp.brake, dir = back ? -1 : 1;
    const p = spawnProj(
      it, k, k.pos.x + fx * 4 * dir, k.pos.z + fz * 4 * dir,
      back ? k.heading + Math.PI : k.heading,
      (it === 'red' ? 95 : 105) + Math.max(0, k.speed * dir) * 0.6,
    );
    if (back) { p.target = null; p.rearShot = true; }
    if (k.isPlayer) Sound.beep(it === 'red' ? 700 : 500, 0.15, 'square', 0.07, -200);
  }
  if (--k.itemCount <= 0) { k.item = null; k.itemCount = 0; }
}

export function hitKart(k) {
  if (k.star > 0 || k.ghost > 0 || k.resetHold > 0) return false;
  k.spin = 1.25; k.ghost = 2.2; k.boost = 0;
  cancelDrift(k);
  impactV3(k, 22);
  if (k.isPlayer) Sound.beep(200, 0.5, 'sawtooth', 0.1, -150);
  return true;
}

export function updateProjectiles(dt) {
  const track = store.track;
  const { N, P, R } = track;
  for (const p of store.projectiles.slice()) {
    if (!p.mesh.parent) continue;
    p.age += dt; p.life -= dt;
    if (p.life <= 0) { removeProj(p); continue; }
    if (p.type !== 'banana') {
      if (p.type === 'red' && !p.rearShot) {
        if (!p.target || p.target.finished || progress(p.target) < p.owner.courseProgress - N * 0.1) {
          const rk = ranking();
          const aheadKart = rk.find(k => !k.finished && k !== p.owner && ((k.idx - p.idx + N) % N) < N * 0.35);
          if (aheadKart) p.target = aheadKart;
        }
        let tx, tz, direct = false;
        const tg = p.target;
        if (tg && !tg.finished) {
          const d = Math.hypot(tg.pos.x - p.pos.x, tg.pos.z - p.pos.z), ahead = (tg.idx - p.idx + N) % N;
          if (d < 40 || (ahead < 20 && d < 60)) { tx = tg.pos.x; tz = tg.pos.z; direct = true; }
        }
        if (!direct) { const ti = (p.idx + 14) % N; tx = P[ti].x + R[ti].x * p.lat * 0.5; tz = P[ti].z + R[ti].z * p.lat * 0.5; }
        p.ang += clamp(angDiff(p.ang, Math.atan2(tx - p.pos.x, tz - p.pos.z)), -6 * dt, 6 * dt);
      }
      p.pos.x += Math.sin(p.ang) * p.speed * dt;
      p.pos.z += Math.cos(p.ang) * p.speed * dt;
      project(p, false);
      const limit = track.wallD - 1.0;
      if (Math.abs(p.lat) > limit) {
        const s = Math.sign(p.lat), r = R[p.idx], over = Math.abs(p.lat) - limit;
        p.pos.x -= r.x * over * s; p.pos.z -= r.z * over * s; p.lat = s * limit;
        if (p.type === 'green' || p.rearShot) {
          let dx = Math.sin(p.ang), dz = Math.cos(p.ang);
          const dot = dx * r.x + dz * r.z;
          dx -= 2 * dot * r.x; dz -= 2 * dot * r.z;
          p.ang = Math.atan2(dx, dz);
          if (++p.bounces > 7) { removeProj(p); continue; }
        }
      }
      p.mesh.rotation.y += dt * 12;
    }
    p.mesh.position.set(p.pos.x, groundY(p), p.pos.z);
    let hit = false;
    for (const k of store.karts) {
      if (k.finished || (k === p.owner && p.age < 0.5)) continue;
      const dx = k.pos.x - p.pos.x, dz = k.pos.z - p.pos.z;
      if (dx * dx + dz * dz < (p.type === 'banana' ? 6 : 7) && k.y < 1.5 && hitKart(k)) { hit = true; break; }
    }
    if (!hit) {
      for (const q of store.projectiles) {
        if (q === p || (q.type === 'banana' && p.type === 'banana')) continue;
        const dx = q.pos.x - p.pos.x, dz = q.pos.z - p.pos.z;
        if (dx * dx + dz * dz < 4) { removeProj(q); hit = true; break; }
      }
    }
    if (hit) removeProj(p);
  }
}

export function hasIncomingRedShell(player) {
  if (!player || player.finished || player.star > 0) return false;
  for (const p of store.projectiles) {
    if (p.type !== 'red' || p.rearShot || p.target !== player) continue;
    const d = Math.hypot(player.pos.x - p.pos.x, player.pos.z - p.pos.z);
    if (d < 95) return true;
  }
  return false;
}
