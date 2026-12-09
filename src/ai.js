import { AI_CLASSES, SIM_AI_CLASSES, angDiff, clamp, lerp, rand, smooth } from './constants.js';
import { settings, store } from './state.js';
import { currentMax, driftLevel, returnToCourse, simSteeringLimit, ranking } from './physics.js';

export function planAI(k) {
  const { N, sp, halfW, curvature } = store.track;
  const profile = k.driver;
  const level = (k.spec ? SIM_AI_CLASSES : AI_CLASSES)[settings.cc];
  // Remove arbitrary 51 + cc*4 speed cap in simulation so Pro/Elite AI scale naturally with vehicle vmax.
  const top = k.spec ? currentMax(k) * [0.88, 0.95, 1.0][settings.cc] : currentMax(k);
  const speed = Math.max(0, k.speed);
  let targetSpeed = top, curve = 0;
  const sight = clamp(speed * speed / (2 * level.brake) + 24, 30, k.spec ? 420 : 125);
  for (let d = 5; d <= sight; d += 5) {
    const c = curvature[(k.idx + Math.round(d / sp)) % N];
    const tyreFactor = k.spec ? k.spec.mu / 1.29 : k.v.hnd;
    const cornerSpeed = Math.sqrt(level.grip * profile.grip * tyreFactor / Math.max(0.0004, Math.abs(c)));
    targetSpeed = Math.min(targetSpeed, Math.sqrt(cornerSpeed ** 2 + 2 * level.brake * Math.max(0, d - 9)));
    if (d <= 35) curve += c / 7;
  }
  k.aiCurve = curve;
  if (k.spec && store.raceTime < 1.8) {
    k.aiSpeed = targetSpeed;
    return;
  }
  const apex = clamp(-curve * 60, -1, 1) * halfW * profile.apex * (k.spec ? 0.43 : 1);
  let desired = apex;
  let blocker = null, frontGap = Infinity;
  for (const other of store.karts) {
    if (other === k || other.finished) continue;
    const ahead = (other.idx - k.idx + N) % N * sp;
    if (ahead > 0 && ahead < frontGap && ahead < (12 + speed * 0.65) * profile.attack * level.pass
      && other.speed < speed + 2 && Math.abs(other.lat - k.lat) < 4.4) {
      blocker = other;
      frontGap = ahead;
    }
  }

  const edge = k.spec ? halfW * 0.62 : halfW - 2.6;
  const lanes = [apex, -edge * 0.67, edge * 0.67, 0];
  let costBest = Infinity;
  for (const lane of lanes) {
    let cost = Math.abs(lane - apex) * (0.31 + Math.abs(curve) * 12)
      + Math.abs(lane - k.aiLaneTarget) * (k.aiPassT > 0 ? 0.79 : 0.23)
      - lane * profile.side * 0.014;
    for (const other of store.karts) {
      if (other === k || other.finished) continue;
      const samples = (other.idx - k.idx + N) % N;
      const dist = (samples > N / 2 ? samples - N : samples) * sp;
      if (dist < -8 || dist > 26 + speed * 0.42) continue;
      const width = Math.max(0, 4.9 - Math.abs(lane - other.lat));
      const closing = Math.max(0, speed - other.speed);
      cost += width * (dist < 0 ? 0.45 : 0.35 + closing * 0.08) * (1 - Math.min(1, Math.abs(dist) / 65));
    }
    if (blocker) cost += Math.max(0, 5.6 - Math.abs(lane - blocker.lat)) * 2.6;
    for (const p of store.projectiles) {
      if (p.type !== 'banana') continue;
      const dist = (p.idx - k.idx + N) % N * sp;
      if (dist < 35) cost += Math.max(0, 4.5 - Math.abs(lane - p.lat)) * 2.2;
    }
    if (cost < costBest) { costBest = cost; desired = lane; }
  }
  if (!blocker && k.aiPassT <= 0 && !k.item && k.roulette <= 0 && Math.abs(curve) < 0.018) {
    let itemCost = Infinity;
    for (const b of store.boxes) {
      if (!b.active) continue;
      const d = (b.idx - k.idx + N) % N * sp;
      if (d < 8 || d > 40) continue;
      const c = Math.abs(k.lat - b.lat) + d * 0.06;
      if (c < itemCost) { itemCost = c; desired = b.lat; }
    }
  }
  if (k.spec && Math.abs(curve) > 0.0085) desired = apex;
  if (blocker && Math.abs(desired - k.aiLaneTarget) > 1) k.aiPassT = 0.65 + 0.25 * profile.attack;
  if (blocker && frontGap < 12 && Math.abs(k.lat - blocker.lat) < 3.5) {
    targetSpeed = Math.min(targetSpeed, Math.max(12, blocker.speed + (frontGap - 6) * 1.55));
  }
  if (Math.abs(k.lat) > halfW - 0.5) targetSpeed = Math.min(targetSpeed, top * (k.spec ? 0.46 : 0.67));
  k.aiLaneTarget = clamp(desired, -edge, edge);
  k.aiSpeed = clamp(targetSpeed, top * 0.28, top);
}

export function aiInput(k, dt) {
  const { N, P, R, sp, halfW } = store.track;
  const inp = { steer: 0, accel: true, brake: false, hop: false, hopPressed: false, itemPressed: false, itemBack: false };
  k.aiThinkT -= dt;
  k.aiPassT -= dt;
  if (k.aiThinkT <= 0) {
    planAI(k);
    k.aiThinkT += 0.11;
  }
  k.aiLane = lerp(k.aiLane, k.aiLaneTarget, 1 - Math.exp(-dt * (k.spec ? 1.18 : 2.45 + k.driver.attack * .45)));
  const lookDist = k.spec ? 16 + Math.abs(k.speed) * 0.46 : 9 + Math.abs(k.speed) * 0.30;
  const look = Math.round(lookDist / sp);
  const ti = (k.idx + look) % N;
  const tx = P[ti].x + R[ti].x * k.aiLane;
  const tz = P[ti].z + R[ti].z * k.aiLane;
  const d = angDiff(k.heading - k.slip * (k.spec ? 0.52 : 0.58), Math.atan2(tx - k.pos.x, tz - k.pos.z));
  if (k.spec) {
    const speed = Math.max(4, k.speed);
    const near = (k.idx + Math.round((5 + speed * .18) / sp)) % N;
    const lineError = Math.atan2(k.aiLane - k.lat, 12 + speed * .53);
    const headingError = angDiff(k.heading, store.track.H[near] - lineError);
    const yawLimit = Math.min(1.3, k.spec.mu * 9.81 * .86 / speed);
    const yaw = clamp(-headingError * 1.64 - k.aiCurve * speed * .25, -yawLimit, yawLimit);
    const angle = Math.atan2(k.spec.wheelbase * yaw, speed) + (yaw - k.yawRate) * .087 + k.slip * .25;
    inp.steer = clamp(angle / simSteeringLimit(k.speed), -1, 1);
  } else {
    inp.steer = clamp(-d * 2.7 - k.aiCurve * Math.abs(k.speed) * 0.23, -1, 1);
  }

  // Arcade AI drifting on corners
  if (!k.spec && k.spin <= 0 && k.revT <= 0) {
    const driftSkill = [0.25, 0.65, 1.0][settings.cc];
    if (!k.drift && k.y <= 0 && store.raceTime > 1.8 && Math.abs(k.aiCurve) > 0.011
      && k.speed > 26 && Math.abs(k.lat) < halfW * 0.72 && Math.abs(inp.steer) > 0.45 && Math.random() < driftSkill * 0.15) {
      inp.hopPressed = true;
      inp.hop = true;
      k.aiDriftDir = Math.sign(inp.steer);
    } else if (k.y > 0 && k.driftIntent) {
      inp.hop = true;
    } else if (k.drift) {
      const keepDrifting = Math.abs(k.aiCurve) > 0.0055 && driftLevel(k.driftCharge) < (settings.cc === 2 ? 2 : 1) + 1
        && Math.abs(k.lat) < halfW * 0.88;
      inp.hop = keepDrifting;
    }
  }

  let target = Math.abs(d) > 0.63 ? Math.min(k.aiSpeed, k.spec ? 13 : currentMax(k) * 0.44) : k.aiSpeed;
  if (k.spec) {
    const offLine = smooth(halfW * .42, halfW * .91, Math.abs(k.lat));
    const headingError = smooth(.15, .72, Math.abs(angDiff(k.heading, store.track.H[k.idx])));
    target = Math.min(target, lerp(currentMax(k), 14, Math.max(offLine, headingError)));
  }
  const error = target - k.speed;
  inp.accel = error > -0.45;
  inp.throttle = clamp(0.27 + error * 0.16, 0.05, 1);
  if (k.spec) inp.throttle *= 1 - 0.56 * Math.max(smooth(0.14, 0.75, Math.abs(inp.steer)), smooth(0.06, 0.28, Math.abs(k.slip)));
  inp.brake = error < -1.35 && (k.boost <= 0 || error < -9);
  inp.brakeAmount = clamp(-error * (k.spec ? 0.13 : 0.1), 0.19, 1);
  inp.reverse = false;
  if (k.spec) {
    const pointingAway = Math.abs(angDiff(k.heading, store.track.H[k.idx])) > 1.55;
    const stalled = store.raceTime > 2.5 && k.resetHold <= 0 && Math.abs(k.speed) < 3.5;
    k.stuck = pointingAway || stalled ? k.stuck + dt : 0;
    if (k.stuck > 1.55) returnToCourse(k);
  } else {
    if (store.state === 'race' && store.raceTime > 1 && k.spin <= 0 && k.revT <= 0 && Math.abs(k.speed) < 4) k.stuck += dt;
    else k.stuck = 0;
    if (k.stuck > 0.9) { k.revT = 0.7; k.stuck = 0; }
  }
  if (k.revT > 0) {
    k.revT -= dt;
    inp.accel = false; inp.brake = true; inp.brakeAmount = 1; inp.reverse = true; inp.steer = -inp.steer;
  }
  if (k.item) {
    k.aiItemT -= dt;
    if (k.aiItemT <= 0) {
      let use = true;
      let fireBack = false;
      const rk = ranking();
      const myRank = rk.indexOf(k);
      let closeBehind = false;
      for (const o of store.karts) {
        if (o === k || o.finished) continue;
        const backDist = ((k.idx - o.idx + N) % N) * sp;
        if (backDist > 2 && backDist < 20 && Math.abs(o.lat - k.lat) < 4.2) {
          closeBehind = true;
          break;
        }
      }
      if (k.item === 'green' || k.item === 'red') {
        if (closeBehind || (k.item === 'red' && myRank === 0)) {
          use = true;
          fireBack = true;
        } else if (k.item === 'green') {
          use = k.aiItemT < -6;
          for (const o of store.karts) {
            if (o === k || o.finished) continue;
            const dx = o.pos.x - k.pos.x, dz = o.pos.z - k.pos.z;
            if (Math.hypot(dx, dz) < 55 && Math.abs(angDiff(k.heading, Math.atan2(dx, dz))) < 0.2) {
              use = true;
              break;
            }
          }
        }
      }
      if (k.item === 'mushroom' && (Math.abs(k.aiCurve) > 0.009 || k.aiSpeed < currentMax(k) * 0.9)) use = false;
      if (use) {
        inp.itemPressed = true;
        inp.itemBack = fireBack;
        k.aiItemT = rand(0.4, 1.5);
      }
    }
  }
  return inp;
}
