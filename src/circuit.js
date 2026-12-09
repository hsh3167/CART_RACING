import { TAU, THEMES, clamp, fbm, lerp, mulberry32, rand, smooth, wrapIndex } from './constants.js';
import { Q, arcadeMode, settings, simulationMode, store } from './state.js';
import { TEX, banner2, canvasTex, cloneTex, loadHDRI, loadPBRSet, shade } from './assets.js';
import { disposeScene } from './effects.js';
import { mergeGeo } from './vehicles.js';

export function std(color, o = {}) {
  if (Q().pbr) return new THREE.MeshStandardMaterial({ color, roughness: 0.8, metalness: 0, ...o });
  const { roughness, metalness, envMapIntensity, normalMap, normalScale, roughnessMap, bumpMap, bumpScale, ...r } = o;
  return new THREE.MeshLambertMaterial({ color, ...r });
}

export function prepareRacingLine(tr) {
  const { N, H, sp } = tr;
  const span = Math.max(2, Math.round(7 / sp));
  tr.curvature = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    tr.curvature[i] = angDiffLocal(H[wrapIndex(i - span, N)], H[wrapIndex(i + span, N)]) / (2 * span * sp);
  }
}

function angDiffLocal(a, b) {
  let d = b - a;
  while (d > Math.PI) d -= TAU;
  while (d < -Math.PI) d += TAU;
  return d;
}

export function buildTrack(def) {
  const pts = def.pts.map(p => new THREE.Vector3(p[0] * def.scale, 0, p[1] * def.scale));
  const curve = new THREE.CatmullRomCurve3(pts, true, 'centripetal');
  let N = 1400;
  let P = curve.getSpacedPoints(N); P.pop();
  for (let it = 0; it < def.smooth; it++) {
    P = P.map((p, i) => {
      const a = P[(i - 1 + N) % N], b = P[(i + 1) % N];
      return new THREE.Vector3((a.x + 2 * p.x + b.x) / 4, 0, (a.z + 2 * p.z + b.z) / 4);
    });
  }
  const curve2 = new THREE.CatmullRomCurve3(P.filter((_, i) => i % 4 === 0), true);
  const len = curve2.getLength();
  N = Math.round(clamp(len / 2, 1000, 2000));
  P = curve2.getSpacedPoints(N); P.pop();
  const T = [], R = [], H = [], S = [];
  let acc = 0;
  for (let i = 0; i < N; i++) {
    const a = P[(i - 1 + N) % N], b = P[(i + 1) % N];
    const t = new THREE.Vector3().subVectors(b, a).normalize();
    T.push(t);
    R.push(new THREE.Vector3(-t.z, 0, t.x));
    H.push(Math.atan2(t.x, t.z));
    S.push(acc);
    acc += P[i].distanceTo(P[(i + 1) % N]);
  }
  let Y = new Array(N).fill(0);
  if (def.elev) {
    for (let i = 0; i < N; i++) {
      let sw = 0, sh = 0;
      pts.forEach((p, j) => {
        const d2 = (P[i].x - p.x) ** 2 + (P[i].z - p.z) ** 2 + 1;
        const w = 1 / (d2 * d2);
        sw += w; sh += w * def.elev[j];
      });
      Y[i] = sh / sw;
    }
    for (let it = 0; it < 200; it++) {
      Y = Y.map((y, i) => (Y[(i - 1 + N) % N] + 2 * y + Y[(i + 1) % N]) / 4);
    }
  }
  const tr = { def, N, P, T, R, H, S, Y, sp: len / N, halfW: def.halfW, off: def.off, wallD: def.halfW + def.off, len };
  let minX = 1e9, maxX = -1e9, minZ = 1e9, maxZ = -1e9;
  for (const p of P) {
    minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
    minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z);
  }
  tr.bounds = { minX, maxX, minZ, maxZ, cx: (minX + maxX) / 2, cz: (minZ + maxZ) / 2 };
  const cs = 40, map = new Map();
  for (let i = 0; i < N; i++) {
    const key = (Math.floor(P[i].x / cs) + 5000) * 10000 + Math.floor(P[i].z / cs) + 5000;
    let a = map.get(key);
    if (!a) map.set(key, a = []);
    a.push(i);
  }
  tr.hash = { cs, map };
  prepareRacingLine(tr);
  return tr;
}

export function nearest(tr, x, z, rad = 2) {
  const { cs, map } = tr.hash;
  const cx = Math.floor(x / cs), cz = Math.floor(z / cs);
  let best = Infinity, bi = -1;
  for (let dx = -rad; dx <= rad; dx++) {
    for (let dz = -rad; dz <= rad; dz++) {
      const a = map.get((cx + dx + 5000) * 10000 + cz + dz + 5000);
      if (!a) continue;
      for (const i of a) {
        const ex = x - tr.P[i].x, ez = z - tr.P[i].z, d = ex * ex + ez * ez;
        if (d < best) { best = d; bi = i; }
      }
    }
  }
  return { d: Math.sqrt(best), i: bi };
}

function makeTerrainFn(tr, th) {
  const G = [];
  for (let i = 0; i < tr.N; i += 25) G.push({ x: tr.P[i].x, z: tr.P[i].z, y: tr.Y[i] });
  const b = tr.bounds, rad0 = Math.max(b.maxX - b.minX, b.maxZ - b.minZ) * 0.5 + 350;
  return (x, z) => {
    const nr = nearest(tr, x, z, 2);
    let sw = 0, sh = 0;
    for (const g of G) {
      const w = 1 / ((x - g.x) ** 2 + (z - g.z) ** 2 + 900);
      sw += w; sh += w * g.y;
    }
    const r = Math.hypot(x - b.cx, z - b.cz);
    const mt = smooth(rad0, rad0 + 600, r) * th.mount * (0.55 + 0.45 * fbm(x * 0.004 + 7, z * 0.004));
    const base = sh / sw + fbm(x * 0.006, z * 0.006) * th.hills + th.hills * 0.4 + mt;
    if (nr.i < 0) return base;
    return lerp(tr.Y[nr.i] - 0.35, base, smooth(tr.wallD + 3, tr.wallD + 70, nr.d));
  };
}

function ribbon(tr, a, b, yOff, mat, vScale, uFix) {
  const { N, P, R, Y, S } = tr;
  const pos = [], uv = [];
  for (let i = 0; i < N; i++) {
    const j = (i + 1) % N, p0 = P[i], p1 = P[j], r0 = R[i], r1 = R[j];
    const v0 = S[i] / vScale, v1 = (S[i] + p0.distanceTo(p1)) / vScale;
    const y0 = Y[i] + yOff, y1 = Y[j] + yOff;
    pos.push(
      p0.x + r0.x * a, y0, p0.z + r0.z * a, p0.x + r0.x * b, y0, p0.z + r0.z * b, p1.x + r1.x * a, y1, p1.z + r1.z * a,
      p0.x + r0.x * b, y0, p0.z + r0.z * b, p1.x + r1.x * b, y1, p1.z + r1.z * b, p1.x + r1.x * a, y1, p1.z + r1.z * a,
    );
    const ua = uFix ? a / uFix : 0, ub = uFix ? b / uFix : 1;
    uv.push(ua, v0, ub, v0, ua, v1, ub, v0, ub, v1, ua, v1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, mat);
  m.receiveShadow = true;
  return m;
}

function wallMesh(tr, d, y0, h, mat, uScale) {
  const { N, P, R, Y, S } = tr;
  const pos = [], uv = [];
  const ok = new Array(N);
  for (let i = 0; i < N; i++) {
    const x = P[i].x + R[i].x * d, z = P[i].z + R[i].z * d;
    ok[i] = nearest(tr, x, z, 1).d > Math.abs(d) - 1.2;
  }
  for (let i = 0; i < N; i++) {
    const j = (i + 1) % N;
    if (!ok[i] || !ok[j]) continue;
    const x0 = P[i].x + R[i].x * d, z0 = P[i].z + R[i].z * d, x1 = P[j].x + R[j].x * d, z1 = P[j].z + R[j].z * d;
    const a0 = Y[i] + y0, a1 = Y[j] + y0;
    pos.push(x0, a0, z0, x1, a1, z1, x0, a0 + h, z0, x0, a0 + h, z0, x1, a1, z1, x1, a1 + h, z1);
    const u0 = S[i] / uScale, u1 = (S[i] + P[i].distanceTo(P[j])) / uScale;
    uv.push(u0, 0, u1, 0, u0, 1, u0, 1, u1, 0, u1, 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, mat);
  m.castShadow = Q().treeShadow;
  m.receiveShadow = true;
  return m;
}

export function placeOnTrack(obj, tr, idx, lat, y = 0) {
  idx = ((idx % tr.N) + tr.N) % tr.N;
  obj.position.set(tr.P[idx].x + tr.R[idx].x * lat, tr.Y[idx] + y, tr.P[idx].z + tr.R[idx].z * lat);
  obj.rotation.y = tr.H[idx];
}

export function makeSky(th) {
  const sd = new THREE.Vector3(...th.sunDir).normalize();
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: {
      top: { value: new THREE.Color(th.skyTop) },
      hor: { value: new THREE.Color(th.skyHor) },
      bot: { value: new THREE.Color(th.fog) },
      sunCol: { value: new THREE.Color(th.sun) },
      sunDir: { value: sd },
      night: { value: th.night ? 1 : 0 },
    },
    vertexShader: 'varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: `uniform vec3 top, hor, bot, sunCol, sunDir; uniform float night; varying vec3 vP;
      void main(){ float h = vP.y; vec3 c = h > 0.0 ? mix(hor, top, pow(clamp(h,0.0,1.0), 0.5)) : mix(hor, bot, clamp(-h*8.0,0.0,1.0));
        float s = max(dot(normalize(vP), sunDir), 0.0);
        c += sunCol * (pow(s, 900.0) * 6.0 * (1.0-night) + pow(s, 14.0) * 0.35 * (1.0-night*0.7));
        gl_FragColor = vec4(c, 1.0);
        #include <tonemapping_fragment>
        #include <encodings_fragment>
      }`,
  });
  return new THREE.Mesh(new THREE.SphereGeometry(4500, 32, 16), mat);
}

function circuitTextures() {
  const tile = (w, h, draw, srgb = true) => {
    const texture = canvasTex(w, h, draw, srgb);
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.anisotropy = Q().anisotropy || 4;
    return texture;
  };
  const asphalt = tile(512, 512, (g, w, h) => {
    const random = mulberry32(920);
    const raster = g.createImageData(w, h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const base = 168 + 13 * random() + 9 * Math.sin(x / w * TAU) * Math.cos(y / h * TAU);
        const grit = random(), v = base + (grit < 0.11 ? -42 : grit > 0.89 ? 37 : (random() - 0.5) * 26);
        const i = (y * w + x) * 4;
        raster.data[i] = v; raster.data[i + 1] = v + 1; raster.data[i + 2] = v + 3; raster.data[i + 3] = 255;
      }
    }
    g.putImageData(raster, 0, 0);
    g.strokeStyle = '#282a2f28';
    g.lineWidth = 0.7;
    for (let k = 0; k < 60; k++) {
      const y = random() * h, x = random() * w;
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + 1 + random() * 7, y - 3); g.stroke();
    }
  });
  const rail = tile(256, 128, (g, w, h) => {
    const gradients = g.createLinearGradient(0, 0, 0, h);
    for (const [offset, color] of [[0,'#f0f2f4'],[.08,'#707b85'],[.15,'#b4bac0'],[.30,'#e2e7eb'],[.41,'#65717b'],[.49,'#9ca6af'],[.67,'#d0d6d9'],[.79,'#4b535b'],[.8,'#9b9c97'],[1,'#4f514f']]) gradients.addColorStop(offset, color);
    g.fillStyle = gradients; g.fillRect(0, 0, w, h);
    g.fillStyle = '#151d2770'; g.fillRect(w * 0.48, 0, w * 0.032, h);
    for (const y of [h * 0.24, h * 0.58]) {
      for (const x of [w * .08, w * .44, w * .55, w * .91]) {
        g.fillStyle = '#4a535b'; g.beginPath(); g.arc(x, y, 3, 0, TAU); g.fill();
        g.fillStyle = '#c8cdd2'; g.beginPath(); g.arc(x, y - 0.7, 1.5, 0, TAU); g.fill();
      }
    }
  });
  const railBump = tile(256, 128, (g, w, h) => {
    const gr = g.createLinearGradient(0, 0, 0, h);
    for (const [offset, color] of [[0,'#ffffff'],[.14,'#404040'],[.30,'#e0e0e0'],[.45,'#353535'],[.65,'#d0d0d0'],[.8,'#505050'],[1,'#303030']]) gr.addColorStop(offset, color);
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
  }, false);
  const gravel = tile(128, 128, (g, w, h) => {
    const random = mulberry32(279);
    g.fillStyle = '#9e9481'; g.fillRect(0, 0, w, h);
    const swatches = ['#776f63', '#918679', '#b5a894', '#c4b8a3', '#a79884'];
    for (let i = 0; i < 2900; i++) {
      g.fillStyle = swatches[Math.floor(random() * swatches.length)];
      g.fillRect(random() * w, random() * h, 0.7 + random() * 2, 0.7 + random() * 2);
    }
  });
  return { asphalt, rail, railBump, gravel };
}

function circuitCorners(tr) {
  const candidates = Array.from(tr.curvature, (curvature, idx) => ({ idx, curvature }));
  candidates.sort((a, b) => Math.abs(b.curvature) - Math.abs(a.curvature));
  const corners = [], separation = Math.round(155 / tr.sp);
  for (const candidate of candidates) {
    if (corners.length >= 7 || Math.abs(candidate.curvature) < .010) break;
    if (corners.some(c => Math.min(Math.abs(c.idx - candidate.idx), tr.N - Math.abs(c.idx - candidate.idx)) < separation)) continue;
    const side = Math.sign(candidate.curvature);
    let entry = candidate.idx;
    for (let i = 0; i < Math.ceil(95 / tr.sp); i++) {
      const previous = wrapIndex(entry - 1, tr.N);
      if (tr.curvature[previous] * side < Math.max(.0045, Math.abs(candidate.curvature) * .38)) break;
      entry = previous;
    }
    corners.push({ ...candidate, side, entry });
  }
  return corners;
}

function circuitRoad(tr, th, map, currentScene) {
  const q = Q();
  const geometry = new THREE.BufferGeometry();
  const position = [], uv = [], color = [], index = [];
  const offsets = q.shadow >= 2048 ? [-1,-.92,-.72,-.50,-.31,-.19,-.07,.07,.19,.31,.50,.72,.92,1] : [-1,-.76,-.48,-.23,0,.23,.48,.76,1];
  const row = offsets.length;
  const tone = new THREE.Color(th.road).multiplyScalar(1.22);
  const routeLength = tr.S[tr.N - 1] + tr.P[tr.N - 1].distanceTo(tr.P[0]);

  for (let k = 0; k <= tr.N; k++) {
    const i = k % tr.N, distance = k === tr.N ? routeLength : tr.S[i];
    const apex = clamp(-tr.curvature[i] * 53, -.49, .49);
    const section = .97 + .035 * Math.cos(distance * .083) + .025 * Math.sin(distance * .19);
    for (const off of offsets) {
      const lateral = off * tr.halfW;
      position.push(tr.P[i].x + tr.R[i].x * lateral, tr.Y[i], tr.P[i].z + tr.R[i].z * lateral);
      uv.push(lateral / 6.8, distance / 6.8);
      const trackLine = Math.exp(-((off - apex) ** 2) / .029);
      const tyre = Math.exp(-((off - apex - .08) ** 2) / .0025) + Math.exp(-((off - apex + .08) ** 2) / .0025);
      const brightness = section * (1 - .081 * trackLine - .07 * tyre - .095 * smooth(.65, 1, Math.abs(off)));
      color.push(tone.r * brightness, tone.g * brightness, tone.b * brightness);
    }
    if (k === tr.N) break;
    for (let j = 0; j < row - 1; j++) {
      const a = k * row + j, b = a + 1, c = a + row, d = c + 1;
      index.push(a, b, c, b, d, c);
    }
  }
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();

  const mat = q.pbrMaps
    ? new THREE.MeshStandardMaterial({ color: 0xffffff, map, vertexColors: true, roughness: .90, envMapIntensity: .65 })
    : std(0xffffff, { map, vertexColors: true, roughness: .90, envMapIntensity: .65 });
  const mesh = new THREE.Mesh(geometry, mat);
  mesh.receiveShadow = true;
  currentScene.add(mesh);

  if (q.pbrMaps) {
    loadPBRSet('asphalt', 1, 1).then(pbr => {
      if (!pbr || store.scene !== currentScene) return;
      mat.map = pbr.map;
      mat.normalMap = pbr.normalMap;
      mat.normalScale = new THREE.Vector2(0.85, 0.85);
      mat.roughnessMap = pbr.roughnessMap;
      mat.roughness = 0.94;
      mat.needsUpdate = true;
    });
  }
}

function circuitBand(tr, spans, material, height, repeat = 6) {
  const positions = [], uv = [];
  for (const { start, count, a, b } of spans) {
    for (let j = 0; j < count; j++) {
      const p = wrapIndex(start + j, tr.N), q = (p + 1) % tr.N;
      const end = Math.min(1, count - j);
      for (const [off, t] of [[a, 0], [b, 0], [a, end], [b, 0], [b, end], [a, end]]) {
        const x = lerp(tr.P[p].x + tr.R[p].x * off, tr.P[q].x + tr.R[q].x * off, t);
        const z = lerp(tr.P[p].z + tr.R[p].z * off, tr.P[q].z + tr.R[q].z * off, t);
        positions.push(x, lerp(tr.Y[p], tr.Y[q], t) + height, z);
        uv.push(off / repeat, (j + t) * tr.sp / repeat);
      }
    }
  }
  if (!positions.length) { material.dispose(); return; }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.computeVertexNormals();
  const mesh = new THREE.Mesh(geometry, material);
  mesh.receiveShadow = true;
  store.scene.add(mesh);
}

function buildCircuitSurfaces(tr, th, currentScene) {
  const q = Q();
  const assets = circuitTextures();
  const corners = circuitCorners(tr);
  circuitRoad(tr, th, assets.asphalt, currentScene);

  const curb = canvasTex(128, 256, (g, w, h) => {
    for (let i = 0; i < 6; i++) {
      const y = i * h / 6;
      g.fillStyle = '#' + new THREE.Color(i % 2 ? th.curbB : th.curbA).getHexString();
      g.fillRect(0, y, w, h / 6);
      g.fillStyle = '#171a2045'; g.fillRect(0, y, w, 1);
      for (let j = 0; j < 3; j++) g.fillRect(8 + j * 5, y + 4, 1, h / 6 - 7);
    }
    const bevel = g.createLinearGradient(0, 0, w, 0);
    bevel.addColorStop(0, '#10142165'); bevel.addColorStop(.10, '#fff3'); bevel.addColorStop(.44, '#fff0'); bevel.addColorStop(1, '#18213865');
    g.fillStyle = bevel; g.fillRect(0, 0, w, h);
  });
  curb.wrapT = THREE.RepeatWrapping;
  const curbBump = canvasTex(128, 256, (g, w, h) => {
    g.fillStyle = '#a0a0a0'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 6; i++) {
      const y = i * h / 6;
      g.fillStyle = '#383838'; g.fillRect(0, y, w, 2);
      for (let j = 0; j < 3; j++) g.fillRect(8 + j * 5, y + 4, 2, h / 6 - 7);
    }
  }, false);
  curbBump.wrapT = THREE.RepeatWrapping;

  const curbMaterial = std(0xffffff, { map: curb, bumpMap: curbBump, bumpScale: 0.04, roughness: .72 });
  const laneMaterial = std(0xf5f5eb, { roughness: .74, emissive: th.night ? 0x55585b : 0x0a0a09 });
  for (const side of [-1, 1]) {
    const edge = side * tr.halfW;
    const band = (a, b) => [Math.min(a, b), Math.max(a, b)];
    currentScene.add(ribbon(tr, ...band(edge, edge + side * 1.8), .032, curbMaterial, 12));
    currentScene.add(ribbon(tr, ...band(edge - side * .44, edge - side * .12), .018, laneMaterial, 10));
  }
  if (arcadeMode() && !tr.def.f1) {
    currentScene.add(ribbon(tr, -.15, .15, .016, std(0xefeee8, { map: TEX.dash, transparent: true, emissive: th.night ? 0x444466 : 0x000000 }), 18));
  }

  const gutter = corners.map(c => {
    const a = c.side * (tr.halfW + 1.8), b = c.side * (tr.wallD - .44);
    return { start: c.entry, count: Math.round(68 / tr.sp), a: Math.min(a, b), b: Math.max(a, b) };
  });
  const gravelMat = std(0xffffff, { map: assets.gravel, roughness: 1 });
  circuitBand(tr, gutter, gravelMat, .006);
  if (q.pbrMaps) {
    loadPBRSet('gravel', 1, 1).then(pbr => {
      if (!pbr || store.scene !== currentScene) return;
      gravelMat.map = pbr.map;
      if (gravelMat.isMeshStandardMaterial) {
        gravelMat.normalMap = pbr.normalMap;
        gravelMat.roughnessMap = pbr.roughnessMap;
      }
      gravelMat.needsUpdate = true;
    });
  }

  const painted = gutter.map(c => c.b < 0 ? { ...c, a: c.b - 1.23 } : { ...c, b: c.a + 1.23 });
  const accentByTheme = {
    desert: 0x964b33,
    silverstone: 0x1b4d3e,
    redbullring: 0x154c79,
    monaco: 0x1e5c8a,
    singapore: 0x1c3d68,
  };
  const accent = accentByTheme[tr.def.theme] ?? (th.night ? 0x373c7c : 0x195f63);
  circuitBand(tr, painted, std(accent, { roughness: .87, emissive: th.night ? 0x14151b : 0x000000 }), .022);

  const railMaterial = std(0xeeeeee, {
    map: assets.rail, bumpMap: assets.railBump, bumpScale: 0.035,
    roughness: .44, metalness: .38, side: THREE.DoubleSide,
  });
  const fenceMaterial = q.fence ? std(0xa8b2b9, { map: TEX.fence, transparent: true, alphaTest: .34, side: THREE.DoubleSide, roughness: .73 }) : null;
  for (const side of [-1, 1]) {
    currentScene.add(wallMesh(tr, side * tr.wallD, 0, 1.52, railMaterial, 5.4));
    if (fenceMaterial) {
      const fence = wallMesh(tr, side * (tr.wallD + .30), 1.51, 2.40, fenceMaterial, 4.0);
      fence.castShadow = false;
      currentScene.add(fence);
      currentScene.userData.optionalScenery.push(fence);
    }
  }
  return corners;
}

export function gridSlot(tr, i) {
  const row = Math.floor(i / 2), col = i % 2;
  return {
    idx: wrapIndex(tr.N - Math.round(12 / tr.sp) - row * Math.round(14 / tr.sp), tr.N),
    lat: (col ? 1 : -1) * tr.halfW * .42 + (row % 2 ? 1.5 : -1.5),
  };
}

function addGridPaint(tr) {
  const spans = [];
  for (let i = 0; i < 8; i++) {
    const { idx, lat } = gridSlot(tr, i);
    const start = idx - Math.round(4.2 / tr.sp);
    const count = Math.max(3, Math.round(7.4 / tr.sp));
    for (const side of [-1, 1]) {
      const a = lat + side * 2.12;
      spans.push({ start, count, a: a - .105, b: a + .105 });
    }
    spans.push({ start, count: 0.24 / tr.sp, a: lat - 2.20, b: lat + 2.20 });
  }
  circuitBand(tr, spans, std(0xf9f6e6, { roughness: .86, emissive: 0x161616 }), .033, 16);
}

function addBrakingBoards(tr, corners) {
  const pillar = [], boardGeo = new THREE.PlaneGeometry(2.05, 1.20);
  boardGeo.translate(0, 2.48, 0);
  for (const distance of [150, 100, 50]) {
    const boards = [];
    for (const corner of corners) {
      const idx = wrapIndex(corner.entry - Math.round(distance / tr.sp), tr.N);
      const side = [corner.side, -corner.side].find(s => {
        const lat = s * (tr.wallD + 1.13), p = tr.P[idx], r = tr.R[idx];
        return nearest(tr, p.x + r.x * lat, p.z + r.z * lat, 2).d > tr.wallD + .18;
      });
      if (!side) continue;
      const p = tr.P[idx], r = tr.R[idx], lat = side * (tr.wallD + 1.13);
      const spot = { x: p.x + r.x * lat, z: p.z + r.z * lat, y: tr.Y[idx], ry: tr.H[idx] + Math.PI, s: 1 };
      if (pillar.some(x => Math.hypot(spot.x - x.x, spot.z - x.z) < 5)) continue;
      boards.push(spot);
      pillar.push(spot);
    }
    if (!boards.length) continue;
    const texture = canvasTex(192, 112, (g, w, h) => {
      g.fillStyle = '#0b1622'; g.fillRect(0, 0, w, h);
      g.fillStyle = '#f5f2dd'; g.fillRect(4, 4, w - 8, h - 8);
      g.fillStyle = distance === 50 ? '#a62c26' : '#1c3444'; g.fillRect(4, h - 16, w - 8, 12);
      g.fillStyle = '#0e151a'; g.font = '900 72px Bahnschrift, Arial, sans-serif';
      g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(String(distance), w / 2, 47);
    });
    instanced(boardGeo, new THREE.MeshBasicMaterial({ map: texture }), boards, false);
  }
  if (pillar.length) {
    const posts = new THREE.BoxGeometry(.11, 2.6, .13);
    posts.translate(0, 1.29, 0);
    instanced(posts, std(0x4a5862, { roughness: .72 }), pillar, false);
  }
}

function addCircuitScenery(tr) {
  // Note: night/urban themes place tailored streetlamps and buildings in decorate().
  if (['castle', 'monaco', 'singapore'].includes(tr.def.theme)) return;
  const random = mulberry32(732 + tr.N);
  const spots = [];
  for (let meters = 30; meters < tr.len; meters += 31) {
    const idx = Math.round(meters / tr.sp) % tr.N;
    const side = random() < .5 ? -1 : 1;
    const lat = side * (tr.wallD + 28 + random() * 36), p = tr.P[idx], r = tr.R[idx];
    const x = p.x + r.x * lat, z = p.z + r.z * lat;
    if (nearest(tr, x, z, 2).d < tr.wallD + 10) continue;
    spots.push({ x, z, y: tr.terrainH(x, z), s: 0.80 + random() * .63, ry: random() * TAU });
  }
  if (tr.def.theme === 'desert') {
    const rock = new THREE.DodecahedronGeometry(2.8, 0);
    rock.scale(1.2, .56, .94); rock.translate(0, 1, 0);
    instanced(rock, std(0x84684c, { roughness: .98 }), spots, false);
  } else {
    const trunk = new THREE.CylinderGeometry(.24, .36, 3.5, 6); trunk.translate(0, 1.70, 0);
    const canopy = new THREE.ConeGeometry(2.37, 6.4, 8); canopy.translate(0, 4.4, 0);
    const top = new THREE.ConeGeometry(1.68, 4.2, 8); top.translate(0, 6.5, 0);
    instanced(trunk, std(0x654b36, { roughness: .97 }), spots, false);
    instanced(mergeGeo([canopy, top]), std(0x3b6241, { roughness: .93 }), spots, false);
  }
}

function addGarageFacade(group, location, night) {
  const side = Math.sign(location.lat);
  const photo = canvasTex(768, 112, (g, w, h) => {
    g.fillStyle = '#1b242c'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 7; i++) {
      const x = i * w / 7 + 5, bay = w / 7 - 10;
      g.fillStyle = '#53616a'; g.fillRect(x, 8, bay, h - 10);
      g.fillStyle = '#292f37';
      for (let y = 36; y < h; y += 7) g.fillRect(x, y, bay, 2);
      g.fillStyle = '#c4d2d5'; g.fillRect(x + 3, 10, bay - 6, 17);
      g.font = '700 14px Arial'; g.fillStyle = '#14202a'; g.textAlign = 'left';
      g.fillText('PIT ' + String(i + 1).padStart(2, '0'), x + 7, 23);
    }
    g.fillStyle = '#baac4b'; g.fillRect(1, h - 3, w - 2, 3);
  });
  const face = new THREE.Mesh(
    new THREE.PlaneGeometry(54, 3.1),
    std(0xffffff, { map: photo, roughness: .74, emissive: night ? 0x34343d : 0x000000, emissiveMap: photo }),
  );
  face.position.set(side * 6.02, 1.57, 0); face.rotation.y = side * Math.PI / 2; group.add(face);
  const canopy = new THREE.Mesh(new THREE.BoxGeometry(1.25, .18, 55), std(0x465a69, { roughness: .48, metalness: .2 }));
  canopy.position.set(side * 6.50, 3.13, 0); group.add(canopy);
}

function addGantry(tr, idx, tex, main) {
  const g = new THREE.Group();
  const postMaterial = std(0xa7b4c6, { metalness: 0.55, roughness: 0.45 });
  const edge = tr.wallD + 1.5;
  const height = main ? 13.8 : 12.4;
  const postGeo = new THREE.BoxGeometry(0.55, height, 0.55);
  for (const side of [-1, 1]) {
    const post = new THREE.Mesh(postGeo, postMaterial);
    post.position.set(side * edge, height / 2, 0);
    g.add(post);
  }
  const beam = new THREE.Mesh(new THREE.BoxGeometry(edge * 2 + 0.6, 0.38, 0.38), postMaterial);
  beam.position.y = height;
  g.add(beam);
  const signGeometry = new THREE.PlaneGeometry(main ? 8.6 : 10, 1.35);
  const signMaterial = new THREE.MeshBasicMaterial({ map: tex });
  for (const side of [-1, 1]) {
    const sign = new THREE.Mesh(signGeometry, signMaterial);
    sign.position.set(-tr.halfW * 0.85, height + 0.75, side * 0.02);
    sign.rotation.y = side < 0 ? Math.PI : 0;
    g.add(sign);
  }
  if (main) {
    const lights = [];
    const lightGeo = new THREE.SphereGeometry(0.35, 12, 8);
    for (let i = 0; i < 5; i++) {
      const light = new THREE.Mesh(lightGeo, new THREE.MeshBasicMaterial({ color: 0x330000 }));
      light.position.set((i - 2) * 0.89, height - 0.5, 0);
      g.add(light); lights.push(light);
    }
    store.scene.userData.startLights = lights;
  }
  placeOnTrack(g, tr, idx, 0, 0);
  store.scene.add(g);
}

function addGrandstand(tr, idx, side) {
  const rows = 8;
  const ry = tr.H[idx] + (side > 0 ? -Math.PI / 2 : Math.PI / 2);
  const pos = new THREE.Vector3(
    tr.P[idx].x + tr.R[idx].x * (side * (tr.wallD + 8)),
    tr.Y[idx] - 0.3,
    tr.P[idx].z + tr.R[idx].z * (side * (tr.wallD + 8)),
  );
  // Check track clearance BEFORE allocating geometries/crowd instances to avoid memory leaks.
  const tp = new THREE.Vector3(0, 0, rows * 1.6 + 2).applyAxisAngle(new THREE.Vector3(0, 1, 0), ry).add(pos);
  if (nearest(tr, tp.x, tp.z, 1).d < tr.wallD + 3) return;

  const g = new THREE.Group(), len = 60;
  const conc = std(0xbdbdbd, { roughness: 0.9 });
  for (let r = 0; r < rows; r++) {
    const s = new THREE.Mesh(new THREE.BoxGeometry(len, 1.1 * (r + 1), 1.6), conc);
    s.position.set(0, 0.55 * (r + 1), r * 1.6); s.castShadow = s.receiveShadow = true; g.add(s);
  }
  const n = Q().crowd;
  const im = new THREE.InstancedMesh(new THREE.BoxGeometry(0.6, 1.0, 0.5), std(0xffffff, { roughness: 0.8 }), n);
  const mtx = new THREE.Matrix4(), c = new THREE.Color();
  for (let i = 0; i < n; i++) {
    const r = Math.floor(Math.random() * rows);
    mtx.makeTranslation(rand(-len / 2 + 1, len / 2 - 1), 1.1 * (r + 1) + 0.5, r * 1.6 + rand(-0.3, 0.3));
    im.setMatrixAt(i, mtx);
    c.setHSL(Math.random(), rand(0.5, 0.9), rand(0.35, 0.65));
    im.setColorAt(i, c);
  }
  im.geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 5, 6), 32);
  g.add(im);
  const roofM = std(0xffffff, { metalness: 0.3, roughness: 0.4 });
  const roof = new THREE.Mesh(new THREE.BoxGeometry(len + 2, 0.4, rows * 1.6 + 3), roofM);
  roof.position.set(0, 1.1 * rows + 5, rows * 0.8 - 0.5); roof.castShadow = true; g.add(roof);
  for (let k = -2; k <= 2; k++) {
    const p = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 1.1 * rows + 5, 8), roofM);
    p.position.set(k * len / 4.3, (1.1 * rows + 5) / 2, rows * 1.6); g.add(p);
  }
  const ad = new THREE.Mesh(new THREE.PlaneGeometry(len, 2), std(0xffffff, { map: cloneTex(TEX.ads, 0.5, 1) }));
  ad.position.set(0, 1.1 * rows + 6.3, -0.8); ad.rotation.y = Math.PI; g.add(ad);
  g.position.copy(pos);
  g.rotation.y = ry;
  store.scene.add(g);
}

function pitLocation(tr) {
  for (const meters of [80, 110, 145, 180, 220]) {
    const idx = Math.round(meters / tr.sp) % tr.N;
    const { P, R, T, wallD } = tr;
    for (const offset of [18, 25]) {
      for (const side of [-1, 1]) {
        const lat = side * (wallD + offset);
        const x = P[idx].x + R[idx].x * lat, z = P[idx].z + R[idx].z * lat;
        let clearance = Infinity;
        for (let length = -30; length <= 30; length += 5) {
          for (const width of [-6, 0, 6]) {
            const dx = x + T[idx].x * length + R[idx].x * width;
            const dz = z + T[idx].z * length + R[idx].z * width;
            clearance = Math.min(clearance, nearest(tr, dx, dz, 2).d);
          }
        }
        if (clearance >= wallD + 3) return { idx, lat, clearance };
      }
    }
  }
  return null;
}

function addPits(tr, th) {
  const location = pitLocation(tr);
  if (!location) return;
  const g = new THREE.Group();
  const structure = std(0xf0f2f4), windows = std(0xd7e1eb, { map: cloneTex(TEX.windows, 4, 1) });
  const body = new THREE.Mesh(new THREE.BoxGeometry(12, 4.4, 58), [windows, windows, structure, structure, structure, structure]);
  body.position.y = 2.2;
  body.receiveShadow = true;
  g.add(body);
  const roof = new THREE.Mesh(new THREE.BoxGeometry(12, 0.55, 60), std(0x263238));
  roof.position.y = 4.65;
  g.add(roof);
  addGarageFacade(g, location, th.night);
  placeOnTrack(g, tr, location.idx, location.lat, -0.3);
  store.scene.add(g);
}

function scatter(tr, count, minD, fn, maxR = 700) {
  const b = tr.bounds;
  let placed = 0, tries = 0;
  while (placed < count && tries < count * 8) {
    tries++;
    const x = rand(b.minX - maxR, b.maxX + maxR), z = rand(b.minZ - maxR, b.maxZ + maxR);
    const nr = nearest(tr, x, z, 2);
    if (nr.i >= 0 && nr.d < tr.wallD + minD) continue;
    if (fn(x, tr.terrainH(x, z), z, nr) !== false) placed++;
  }
}

function instanced(geo, mat, list, shadow = true) {
  if (!list.length) return null;
  geo.computeBoundingSphere();
  const gr = geo.boundingSphere.radius + geo.boundingSphere.center.length();
  const cs = 650, cells = new Map();
  for (const o of list) {
    const k = Math.floor(o.x / cs) + ',' + Math.floor(o.z / cs);
    let a = cells.get(k);
    if (!a) cells.set(k, a = []);
    a.push(o);
  }
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), p = new THREE.Vector3(), s = new THREE.Vector3();
  const qSet = Q();
  for (const arr of cells.values()) {
    const g2 = new THREE.BufferGeometry();
    g2.index = geo.index;
    for (const n in geo.attributes) g2.setAttribute(n, geo.attributes[n]);
    const c = new THREE.Vector3();
    arr.forEach(o => c.add(p.set(o.x, o.y, o.z)));
    c.multiplyScalar(1 / arr.length);
    let r = 0;
    arr.forEach(o => { r = Math.max(r, c.distanceTo(p.set(o.x, o.y, o.z)) + gr * Math.max(o.s || 1, o.sy || 0, o.sx || 0)); });
    g2.boundingSphere = new THREE.Sphere(c, r);
    const im = new THREE.InstancedMesh(g2, mat, arr.length);
    arr.forEach((o, i) => {
      e.set(0, o.ry || 0, 0); q.setFromEuler(e); p.set(o.x, o.y, o.z);
      s.set(o.sx || o.s, o.sy || o.s, o.sz || o.s);
      m.compose(p, q, s); im.setMatrixAt(i, m);
      if (o.c) im.setColorAt(i, o.c);
    });
    im.castShadow = shadow && qSet.treeShadow;
    im.receiveShadow = qSet.shadow > 0;
    im.matrixAutoUpdate = false;
    store.scene.add(im);
  }
  return true;
}

function addBillboards(tr, n) {
  for (let k = 0; k < n; k++) {
    const idx = Math.floor((k + 0.5) / n * tr.N), side = k % 2 ? 1 : -1;
    const x = tr.P[idx].x + tr.R[idx].x * side * (tr.wallD + 18), z = tr.P[idx].z + tr.R[idx].z * side * (tr.wallD + 18);
    if (nearest(tr, x, z, 2).d < tr.wallD + 14) continue;
    const br = TEX.brands[k % TEX.brands.length];
    const g = new THREE.Group();
    const bt = banner2(...br);
    const bm = new THREE.MeshStandardMaterial({ map: bt, roughness: 0.5, emissive: 0xffffff, emissiveMap: bt, emissiveIntensity: 0.35 });
    const gm = std(0x888888);
    const board = new THREE.Mesh(new THREE.BoxGeometry(22, 5.5, 0.4), [gm, gm, gm, gm, bm, bm]);
    board.position.y = 8; board.castShadow = true; g.add(board);
    for (const s of [-1, 1]) {
      const p = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 8, 6), std(0x777777, { metalness: 0.6 }));
      p.position.set(s * 8, 4, 0); g.add(p);
    }
    g.position.set(x, tr.terrainH(x, z) - 0.2, z);
    const j = (idx + Math.round(60 / tr.sp)) % tr.N;
    g.lookAt(tr.P[j].x, g.position.y, tr.P[j].z);
    store.scene.add(g);
  }
}

function decorate(tr, th, kind) {
  const mult = Q().deco;
  const trunkG = new THREE.CylinderGeometry(0.35, 0.55, 4, 7); trunkG.translate(0, 2, 0);
  const pineG = new THREE.ConeGeometry(2.6, 7, 9); pineG.translate(0, 6.5, 0);
  const pine2G = new THREE.ConeGeometry(1.9, 5, 9); pine2G.translate(0, 9.5, 0);
  const leafG = new THREE.IcosahedronGeometry(3.2, 1); leafG.translate(0, 6.2, 0);
  const trunkM = std(0x6d4c41, { roughness: 1 }), leafM = std(0xffffff, { roughness: 0.9, flatShading: true });
  const trunks = [], leaves = [], pines = [], pines2 = [];
  const col = (h, s, l) => new THREE.Color().setHSL(h, s, l);
  const addTree = (x, y, z, type, s) => {
    trunks.push({ x, y, z, s });
    if (type === 'pine') {
      const c = col(rand(0.28, 0.36), rand(0.45, 0.6), rand(0.16, 0.26));
      pines.push({ x, y, z, s, c, ry: rand(0, TAU) }); pines2.push({ x, y, z, s, c });
    } else {
      leaves.push({ x, y, z, s, sy: s * rand(0.9, 1.25), c: col(rand(0.2, 0.33), rand(0.5, 0.7), rand(0.26, 0.42)), ry: rand(0, TAU) });
    }
  };
  if (kind === 'meadow') {
    const mushS = [], mushC = [], flowers = [];
    scatter(tr, 1400 * mult, 6, (x, y, z) => {
      const r = Math.random(), s = rand(0.8, 1.6);
      if (r < 0.1) { mushS.push({ x, y, z, s: s * 1.4 }); mushC.push({ x, y, z, s: s * 1.4, c: col(Math.random() < 0.7 ? 0.0 : 0.08, 0.8, 0.5) }); }
      else addTree(x, y, z, r < 0.35 ? 'pine' : 'leaf', s);
    });
    scatter(tr, 900 * mult, 3, (x, y, z) => {
      flowers.push({ x, y: y + 0.3, z, s: rand(0.25, 0.45), c: col([0, 0.14, 0.6, 0.83, 0.1][Math.floor(Math.random() * 5)], 0.85, 0.6) });
    }, 250);
    const stemG = new THREE.CylinderGeometry(0.9, 1.2, 3, 10); stemG.translate(0, 1.5, 0);
    const capG = new THREE.SphereGeometry(3, 16, 10, 0, TAU, 0, Math.PI / 2); capG.translate(0, 2.8, 0);
    instanced(stemG, std(0xfff8e1), mushS); instanced(capG, std(0xffffff, { roughness: 0.5 }), mushC);
    instanced(new THREE.IcosahedronGeometry(1, 0), std(0xffffff, { roughness: 0.7 }), flowers, false);
    for (let k = 0; k < 3; k++) scatter(tr, 1, 40, (x, y, z) => {
      const g = new THREE.Group(); g.position.set(x, y, z);
      const tw = new THREE.Mesh(new THREE.CylinderGeometry(2.5, 4, 18, 10), std(0xfafafa)); tw.position.y = 9; tw.castShadow = true; g.add(tw);
      const rf = new THREE.Mesh(new THREE.ConeGeometry(3.5, 5, 10), std(0xc62828)); rf.position.y = 20.5; g.add(rf);
      const hub = new THREE.Group(); hub.position.set(0, 17, 3.5); hub.userData.dyn = true; g.add(hub);
      for (let bl = 0; bl < 4; bl++) {
        const bm = new THREE.Mesh(new THREE.BoxGeometry(1.4, 12, 0.2), std(0x8d6e63));
        bm.position.y = 6; bm.castShadow = true;
        const p = new THREE.Group(); p.rotation.z = bl * Math.PI / 2; p.add(bm); hub.add(p);
      }
      g.rotation.y = rand(0, TAU); store.scene.add(g);
      store.anims.push(dt => { hub.rotation.z += dt * 0.8; });
    }, 300);
    for (let k = 0; k < 6; k++) {
      const g = new THREE.Group();
      const env = new THREE.Mesh(new THREE.SphereGeometry(6, 16, 12), std(col(Math.random(), 0.8, 0.55), { roughness: 0.6 }));
      env.scale.y = 1.2; g.add(env);
      const bsk = new THREE.Mesh(new THREE.BoxGeometry(2, 1.6, 2), std(0x795548)); bsk.position.y = -9.5; g.add(bsk);
      const bb = tr.bounds; g.userData.dyn = true;
      g.position.set(rand(bb.minX - 200, bb.maxX + 200), rand(80, 160), rand(bb.minZ - 200, bb.maxZ + 200));
      store.scene.add(g);
      const ph = rand(0, TAU), y0 = g.position.y;
      store.anims.push((dt, t) => { g.position.y = y0 + Math.sin(t * 0.3 + ph) * 6; g.position.x += dt * 1.5; });
    }
  } else if (kind === 'desert') {
    const cac = [], arms = [], rocks = [];
    scatter(tr, 900 * mult, 6, (x, y, z) => {
      const s = rand(0.8, 1.7);
      if (Math.random() < 0.6) {
        cac.push({ x, y, z, s, c: col(0.3, 0.45, rand(0.28, 0.38)) });
        arms.push({ x, y, z, s, ry: rand(0, TAU), c: col(0.3, 0.45, 0.33) });
      } else {
        rocks.push({ x, y: y + 0.5, z, s: s * rand(1.5, 4), sy: s * rand(1, 2.5), ry: rand(0, TAU), c: col(0.06, rand(0.4, 0.6), rand(0.32, 0.45)) });
      }
    });
    const cG = new THREE.CylinderGeometry(0.9, 1, 8, 10); cG.translate(0, 4, 0);
    const aG = new THREE.CylinderGeometry(0.55, 0.55, 3.5, 8); aG.translate(1.9, 5, 0);
    const aG2 = aG.clone(); aG2.rotateY(Math.PI); aG2.translate(0, -1.2, 0);
    instanced(cG, std(0xffffff, { roughness: 0.8 }), cac);
    instanced(mergeGeo([aG, aG2]), std(0xffffff, { roughness: 0.8 }), arms);
    instanced(new THREE.DodecahedronGeometry(1, 0), std(0xffffff, { roughness: 0.95, flatShading: true }), rocks);
    const stripe = canvasTex(64, 256, (g, w, h) => {
      for (let y = 0; y < h; y += 8) { g.fillStyle = shade('#b5653a', rand(-25, 25)); g.fillRect(0, y, w, 8); }
    });
    stripe.wrapS = THREE.RepeatWrapping; stripe.repeat.set(6, 1);
    for (let k = 0; k < 14; k++) scatter(tr, 1, 90, (x, y, z) => {
      const r = rand(40, 90), h = rand(60, 130);
      const m = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.85, r, h, 9), std(0xffffff, { map: stripe, flatShading: true, roughness: 0.95 }));
      m.position.set(x, y + h / 2 - 5, z); m.castShadow = true; m.receiveShadow = true; store.scene.add(m);
    }, 900);
  } else if (kind === 'castle') {
    const crys = [], crys2 = [], pillars = [], lamps = [];
    scatter(tr, 700 * mult, 6, (x, y, z) => {
      if (Math.random() < 0.6) (Math.random() < 0.5 ? crys : crys2).push({ x, y: y + 3, z, s: rand(1.5, 3.2), sy: rand(3, 7), ry: rand(0, TAU) });
      else { pillars.push({ x, y, z, s: 1 }); lamps.push({ x, y: y + 11, z, s: 1 }); }
    });
    instanced(new THREE.OctahedronGeometry(1, 0), std(0x80deea, { emissive: 0x26c6da, emissiveIntensity: 0.85, roughness: 0.2, metalness: 0.3, flatShading: true }), crys);
    instanced(new THREE.OctahedronGeometry(1, 0), std(0xf48fb1, { emissive: 0xec407a, emissiveIntensity: 0.85, roughness: 0.2, metalness: 0.3, flatShading: true }), crys2);
    const pG = new THREE.CylinderGeometry(1.1, 1.4, 10, 8); pG.translate(0, 5, 0);
    instanced(pG, std(0x5c5470, { roughness: 0.9 }), pillars);
    instanced(new THREE.SphereGeometry(1.1, 12, 8), new THREE.MeshBasicMaterial({ color: 0xfff6b5 }), lamps, false);

    const postG = new THREE.CylinderGeometry(0.2, 0.25, 8, 6); postG.translate(0, 4, 0);
    const posts = [], bulbs = [];
    for (let i = 0; i < tr.N; i += Math.round(40 / tr.sp)) {
      for (const s of [-1, 1]) {
        const d = s * (tr.wallD + 2), x = tr.P[i].x + tr.R[i].x * d, z = tr.P[i].z + tr.R[i].z * d;
        if (nearest(tr, x, z, 1).d < tr.wallD) continue;
        posts.push({ x, y: tr.Y[i], z, s: 1 });
        bulbs.push({ x, y: tr.Y[i] + 8.2, z, s: 0.65 });
      }
    }
    instanced(postG, std(0x333344, { metalness: 0.6 }), posts);
    instanced(new THREE.SphereGeometry(1, 10, 8), new THREE.MeshBasicMaterial({ color: 0xfffaed }), bulbs, false);

    let best = null;
    const bb = tr.bounds;
    for (let k = 0; k < 300; k++) {
      const x = rand(bb.minX, bb.maxX), z = rand(bb.minZ, bb.maxZ);
      const d = nearest(tr, x, z, 4).d;
      if (!best || d > best.d) best = { x, z, d };
    }
    const castle = new THREE.Group();
    const cm = std(0x9e9ac8, { emissive: 0x201838, roughness: 0.85 });
    const roof = std(0xd81b60, { emissive: 0x300010, roughness: 0.5 });
    const win = new THREE.MeshBasicMaterial({ color: 0xffe69a });
    const keep = new THREE.Mesh(new THREE.BoxGeometry(40, 40, 40), cm); keep.position.y = 20; castle.add(keep);
    for (const [dx, dz] of [[-24, -24], [24, -24], [-24, 24], [24, 24], [0, 0]]) {
      const h = dx === 0 ? 70 : 50;
      const tw = new THREE.Mesh(new THREE.CylinderGeometry(7, 8, h, 16), cm);
      tw.position.set(dx, h / 2, dz); tw.castShadow = true; castle.add(tw);
      const rf = new THREE.Mesh(new THREE.ConeGeometry(9, 18, 16), roof);
      rf.position.set(dx, h + 9, dz); castle.add(rf);
      for (let w = 0; w < 4; w++) {
        const wm = new THREE.Mesh(new THREE.PlaneGeometry(2, 3), win);
        const a = w * Math.PI / 2;
        wm.position.set(dx + Math.sin(a) * 8.1, h * 0.7, dz + Math.cos(a) * 8.1);
        wm.rotation.y = a; castle.add(wm);
      }
    }
    castle.position.set(best.x, tr.terrainH(best.x, best.z) - 2, best.z);
    castle.scale.setScalar(clamp((best.d - tr.wallD - 5) / 45, 0.4, 1.2));
    store.scene.add(castle);
  } else if (kind === 'monza') {
    scatter(tr, 2600 * mult, 7, (x, y, z) => { addTree(x, y, z, Math.random() < 0.2 ? 'pine' : 'leaf', rand(0.9, 1.7)); });
    addBillboards(tr, 16);
  } else if (kind === 'spa') {
    scatter(tr, 3600 * mult, 6, (x, y, z) => { addTree(x, y, z, Math.random() < 0.8 ? 'pine' : 'leaf', rand(1.0, 1.9)); });
    addBillboards(tr, 10);
  } else if (kind === 'monaco') {
    // Riviera pastel harbour apartment blocks
    const facadeTex = canvasTex(128, 256, (g, w, h) => {
      g.fillStyle = '#d8cec0'; g.fillRect(0, 0, w, h);
      for (let y = 12; y < h - 10; y += 22) {
        for (let x = 10; x < w - 10; x += 22) {
          g.fillStyle = '#2d3f4e'; g.fillRect(x, y, 12, 13);
          g.fillStyle = '#e7dfd4'; g.fillRect(x - 1, y + 12, 14, 2);
        }
      }
      g.fillStyle = '#8b6e58'; g.fillRect(0, 0, w, 6);
    });
    const bldgG = new THREE.BoxGeometry(1, 1, 1); bldgG.translate(0, 0.5, 0);
    const bldgs = [];
    const pastelColors = [0xf2dfc4, 0xf0c29e, 0xe8b49a, 0xded8cc, 0xf3e8d2, 0xd8b89b];
    scatter(tr, Math.round(280 * mult), 14, (x, y, z) => {
      const c = new THREE.Color(pastelColors[Math.floor(Math.random() * pastelColors.length)]);
      bldgs.push({
        x, y: y - 1, z,
        s: 1, sx: rand(12, 22), sy: rand(16, 44), sz: rand(12, 22),
        ry: rand(0, TAU), c,
      });
    }, 380);
    instanced(bldgG, std(0xffffff, { map: facadeTex, roughness: 0.85 }), bldgs);

    // Mediterranean palms along harbourside & hills
    const palmTrunkG = new THREE.CylinderGeometry(0.28, 0.52, 7.5, 6); palmTrunkG.translate(0, 3.75, 0);
    const palmFrond = new THREE.ConeGeometry(3.2, 2.2, 7); palmFrond.translate(0, 7.6, 0);
    const pTrunks = [], pCrowns = [];
    scatter(tr, Math.round(700 * mult), 6, (x, y, z) => {
      const s = rand(0.85, 1.35);
      pTrunks.push({ x, y, z, s });
      pCrowns.push({ x, y, z, s, ry: rand(0, TAU), c: col(rand(0.24, 0.32), rand(0.45, 0.65), rand(0.24, 0.34)) });
    }, 420);
    instanced(palmTrunkG, std(0x7c5a42, { roughness: 0.95 }), pTrunks);
    instanced(palmFrond, std(0xffffff, { roughness: 0.85, flatShading: true }), pCrowns);
    addBillboards(tr, 18);
  } else if (kind === 'silverstone') {
    scatter(tr, Math.round(1400 * mult), 14, (x, y, z) => { addTree(x, y, z, Math.random() < 0.15 ? 'pine' : 'leaf', rand(0.9, 1.55)); });
    // Scattered British airfield hangars / paddock buildings
    const hangars = [];
    const hangarG = new THREE.BoxGeometry(24, 9, 32); hangarG.translate(0, 4.5, 0);
    const hRoofG = new THREE.CylinderGeometry(12, 12, 32, 10, 1, false, 0, Math.PI);
    hRoofG.rotateZ(Math.PI / 2); hRoofG.rotateY(Math.PI / 2); hRoofG.scale(1, 0.42, 1); hRoofG.translate(0, 9, 0);
    const hangarRoofs = [];
    for (let k = 0; k < 6; k++) scatter(tr, 1, 45, (x, y, z) => {
      const ry = rand(0, TAU);
      hangars.push({ x, y: y - 0.5, z, s: 1, ry });
      hangarRoofs.push({ x, y: y - 0.5, z, s: 1, ry });
    }, 360);
    instanced(hangarG, std(0xd7dee5, { roughness: 0.72 }), hangars);
    instanced(hRoofG, std(0x4b5c6e, { roughness: 0.55, metalness: 0.3 }), hangarRoofs);
    addBillboards(tr, 18);
  } else if (kind === 'redbullring') {
    scatter(tr, Math.round(3200 * mult), 6, (x, y, z) => { addTree(x, y, z, Math.random() < 0.9 ? 'pine' : 'leaf', rand(1.0, 2.0)); });
    // Scattered Styrian Alpine chalets
    const chaletBodyG = new THREE.BoxGeometry(10, 6, 12); chaletBodyG.translate(0, 3, 0);
    const chaletRoofG = new THREE.ConeGeometry(9.5, 4.5, 4); chaletRoofG.rotateY(Math.PI / 4); chaletRoofG.translate(0, 8.2, 0);
    const cBodies = [], cRoofs = [];
    scatter(tr, Math.round(40 * mult), 28, (x, y, z) => {
      const s = rand(0.9, 1.35), ry = rand(0, TAU);
      cBodies.push({ x, y: y - 0.4, z, s, ry });
      cRoofs.push({ x, y: y - 0.4, z, s, ry });
    }, 520);
    instanced(chaletBodyG, std(0xece4d4, { roughness: 0.85 }), cBodies);
    instanced(chaletRoofG, std(0x7c3626, { roughness: 0.85 }), cRoofs);

    // Stylized Red Bull Ring Monument in largest open infield pocket
    let best = null;
    const bb = tr.bounds;
    for (let k = 0; k < 300; k++) {
      const x = rand(bb.minX, bb.maxX), z = rand(bb.minZ, bb.maxZ);
      const d = nearest(tr, x, z, 4).d;
      if (!best || d > best.d) best = { x, z, d };
    }
    if (best && best.d > tr.wallD + 22) {
      const mon = new THREE.Group();
      const base = new THREE.Mesh(new THREE.CylinderGeometry(18, 22, 4, 16), std(0x3a434e, { roughness: 0.7 }));
      base.position.y = 2; mon.add(base);
      const archM = std(0xd50000, { roughness: 0.35, metalness: 0.45 });
      const goldM = std(0xffc400, { roughness: 0.3, metalness: 0.65 });
      for (const ang of [-0.28, 0.28]) {
        const arch = new THREE.Mesh(new THREE.TorusGeometry(22, 2.1, 10, 28, Math.PI), archM);
        arch.position.y = 4; arch.rotation.y = ang; arch.castShadow = true; mon.add(arch);
      }
      const core = new THREE.Mesh(new THREE.SphereGeometry(5.5, 16, 12), goldM);
      core.position.y = 14; core.castShadow = true; mon.add(core);
      mon.position.set(best.x, tr.terrainH(best.x, best.z) - 0.5, best.z);
      mon.scale.setScalar(clamp((best.d - tr.wallD - 8) / 38, 0.55, 1.3));
      store.scene.add(mon);
    }
    addBillboards(tr, 14);
  } else if (kind === 'singapore') {
    // Illuminated Marina Bay skyscrapers (emissive night windows -> Bloom with 0 dynamic point lights)
    const winTex = canvasTex(128, 256, (g, w, h) => {
      g.fillStyle = '#0c1322'; g.fillRect(0, 0, w, h);
      for (let y = 8; y < h - 8; y += 14) {
        for (let x = 8; x < w - 8; x += 14) {
          const lit = ((x * 7 + y * 13) % 5) !== 0;
          g.fillStyle = lit ? ((x + y) % 3 === 0 ? '#8ae6ff' : '#ffe39a') : '#162238';
          g.fillRect(x, y, 8, 8);
        }
      }
    });
    const towerG = new THREE.BoxGeometry(1, 1, 1); towerG.translate(0, 0.5, 0);
    const towers = [];
    const skyColors = [0x9be7ff, 0xbfd4ff, 0xffe4b5, 0x80cbc4];
    scatter(tr, Math.round(240 * mult), 18, (x, y, z) => {
      towers.push({
        x, y: y - 1, z,
        s: 1, sx: rand(14, 26), sy: rand(26, 86), sz: rand(14, 26),
        ry: rand(0, TAU), c: new THREE.Color(skyColors[Math.floor(Math.random() * skyColors.length)]),
      });
    }, 520);
    instanced(towerG, std(0xffffff, { map: winTex, emissive: 0xffffff, emissiveMap: winTex, emissiveIntensity: 0.72, roughness: 0.5 }), towers);

    // Trackside F1 stadium floodlight poles
    const fPoleG = new THREE.CylinderGeometry(0.24, 0.34, 14, 6); fPoleG.translate(0, 7, 0);
    const fHeadG = new THREE.BoxGeometry(3.2, 1.1, 0.6); fHeadG.translate(0, 14.1, 0);
    const fPoles = [], fHeads = [];
    for (let i = 0; i < tr.N; i += Math.round(36 / tr.sp)) {
      for (const s of [-1, 1]) {
        const d = s * (tr.wallD + 2.4), x = tr.P[i].x + tr.R[i].x * d, z = tr.P[i].z + tr.R[i].z * d;
        if (nearest(tr, x, z, 1).d < tr.wallD + 0.5) continue;
        const ry = tr.H[i] + (s > 0 ? Math.PI / 2 : -Math.PI / 2);
        fPoles.push({ x, y: tr.Y[i], z, s: 1, ry });
        fHeads.push({ x, y: tr.Y[i], z, s: 1, ry });
      }
    }
    instanced(fPoleG, std(0x3a4352, { metalness: 0.6, roughness: 0.5 }), fPoles);
    instanced(fHeadG, new THREE.MeshBasicMaterial({ color: 0xfff8e6 }), fHeads, false);

    // Rotating Marina Bay Observation Wheel in largest open pocket
    let best = null;
    const bb = tr.bounds;
    for (let k = 0; k < 300; k++) {
      const x = rand(bb.minX, bb.maxX), z = rand(bb.minZ, bb.maxZ);
      const d = nearest(tr, x, z, 4).d;
      if (!best || d > best.d) best = { x, z, d };
    }
    if (best && best.d > tr.wallD + 24) {
      const wheelGrp = new THREE.Group();
      const legM = std(0x708090, { metalness: 0.6, roughness: 0.45 });
      for (const s of [-1, 1]) {
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.6, 52, 8), legM);
        leg.position.set(s * 14, 24, 0); leg.rotation.z = s * 0.28; wheelGrp.add(leg);
      }
      const rotor = new THREE.Group();
      rotor.position.y = 44; rotor.userData.dyn = true;
      const rim = new THREE.Mesh(new THREE.TorusGeometry(34, 0.95, 10, 40), new THREE.MeshBasicMaterial({ color: 0x62d9ff }));
      rotor.add(rim);
      const innerRim = new THREE.Mesh(new THREE.TorusGeometry(27, 0.55, 8, 32), new THREE.MeshBasicMaterial({ color: 0xffe082 }));
      rotor.add(innerRim);
      const spokeG = new THREE.BoxGeometry(0.4, 68, 0.4);
      const spokeM = std(0xb0c0d0, { metalness: 0.5 });
      for (let sp = 0; sp < 8; sp++) {
        const spoke = new THREE.Mesh(spokeG, spokeM);
        spoke.rotation.z = sp * Math.PI / 8;
        rotor.add(spoke);
      }
      const podG = new THREE.BoxGeometry(2.6, 2.2, 3.2);
      const podM = new THREE.MeshBasicMaterial({ color: 0x80e8ff });
      for (let p = 0; p < 16; p++) {
        const a = p * TAU / 16;
        const pod = new THREE.Mesh(podG, podM);
        pod.position.set(Math.cos(a) * 35.2, Math.sin(a) * 35.2, 0);
        rotor.add(pod);
      }
      wheelGrp.add(rotor);
      wheelGrp.position.set(best.x, tr.terrainH(best.x, best.z) - 1, best.z);
      wheelGrp.scale.setScalar(clamp((best.d - tr.wallD - 8) / 48, 0.55, 1.2));
      wheelGrp.rotation.y = Math.PI * 0.25;
      store.scene.add(wheelGrp);
      store.anims.push(dt => { rotor.rotation.z += dt * 0.14; });
    }
    addBillboards(tr, 16);
  }
  instanced(trunkG, trunkM, trunks);
  instanced(leafG, leafM, leaves);
  instanced(pineG, leafM, pines);
  instanced(pine2G, leafM, pines2);
}

export function buildWorld(tr) {
  const q = Q();
  const def = tr.def, th = THEMES[def.theme];
  store.theme = th;
  const currentScene = new THREE.Scene();
  store.scene = currentScene;
  currentScene.userData.optionalScenery = [];
  currentScene.fog = new THREE.Fog(th.fog, th.fogNear * q.fog, th.fogFar * q.fog);
  store.anims = [];
  store.camera.far = th.fogFar * q.fog + 200;
  store.camera.updateProjectionMatrix();

  const skyMesh = makeSky(th);
  skyMesh.userData.dyn = true;
  currentScene.add(skyMesh);
  skyMesh.scale.setScalar((th.fogFar * q.fog + 200) * 0.9 / 4500);
  store.skyMesh = skyMesh;

  if (q.carPbr || q.pbr) {
    const envScene = new THREE.Scene();
    envScene.add(makeSky(th));
    const pm = new THREE.PMREMGenerator(store.renderer);
    const fallbackEnv = pm.fromScene(envScene, 0.04);
    pm.dispose();
    disposeScene(envScene);
    store.envRT = fallbackEnv;
    currentScene.environment = fallbackEnv.texture;

    if (q.hdri && th.env) {
      loadHDRI(store.renderer, th.env).then(hdrTex => {
        if (!hdrTex || store.scene !== currentScene) return;
        currentScene.environment = hdrTex;
        if (store.envRT === fallbackEnv) {
          fallbackEnv.dispose();
          store.envRT = null;
        }
      });
    }
  }

  currentScene.add(new THREE.HemisphereLight(th.hemiS, th.hemiG, th.hemiI));
  const sun = new THREE.DirectionalLight(th.sun, th.sunI);
  sun.userData.dir = new THREE.Vector3(...th.sunDir).normalize();
  sun.castShadow = q.shadow > 0;
  sun.shadow.mapSize.set(q.shadow || 512, q.shadow || 512);
  const sr = q.shadow >= 2048 ? 110 : 70;
  Object.assign(sun.shadow.camera, { left: -sr, right: sr, top: sr, bottom: -sr, near: 10, far: 900 });
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.6;
  currentScene.add(sun);
  currentScene.add(sun.target);
  store.sun = sun;

  // 지형
  const terrainH = makeTerrainFn(tr, th);
  tr.terrainH = terrainH;
  const b = tr.bounds, pad = 1100;
  const W = b.maxX - b.minX + pad * 2, D = b.maxZ - b.minZ + pad * 2;
  const cell = q.cell;
  const sx = Math.min(300, Math.round(W / cell)), sz = Math.min(300, Math.round(D / cell));
  const tg = new THREE.PlaneGeometry(W, D, sx, sz);
  tg.rotateX(-Math.PI / 2);
  tg.translate(b.cx, 0, b.cz);
  const pa = tg.attributes.position, cols = new Float32Array(pa.count * 3);
  const cLow = new THREE.Color(th.low), cHigh = new THREE.Color(th.high), cRock = new THREE.Color(th.rock);
  const cSnow = new THREE.Color(0xf4f7fb), cV = new THREE.Color(th.verge), tmp = new THREE.Color();
  for (let i = 0; i < pa.count; i++) pa.setY(i, terrainH(pa.getX(i), pa.getZ(i)));
  tg.computeVertexNormals();
  const na = tg.attributes.normal;
  for (let i = 0; i < pa.count; i++) {
    const x = pa.getX(i), y = pa.getY(i), z = pa.getZ(i);
    tmp.copy(cLow).lerp(cHigh, clamp(0.5 + fbm(x * 0.01, z * 0.01) * 0.9, 0, 1));
    tmp.lerp(cRock, smooth(0.12, 0.35, 1 - na.getY(i)));
    const nr = nearest(tr, x, z, 1);
    if (nr.i >= 0) tmp.lerp(cV, 1 - smooth(tr.wallD + 2, tr.wallD + 30, nr.d));
    if (th.snow) tmp.lerp(cSnow, smooth(170, 230, y + fbm(x * 0.02, z * 0.02) * 20));
    cols[i * 3] = tmp.r; cols[i * 3 + 1] = tmp.g; cols[i * 3 + 2] = tmp.b;
  }
  tg.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  const terrainMap = cloneTex(TEX.detail, W / 18, D / 18);
  const terrainMaterial = !q.pbr
    ? new THREE.MeshLambertMaterial({ vertexColors: true, map: terrainMap })
    : new THREE.MeshStandardMaterial({ vertexColors: true, map: terrainMap, roughness: 0.95 });
  const terrain = new THREE.Mesh(tg, terrainMaterial);
  terrain.receiveShadow = true;
  currentScene.add(terrain);

  if (q.pbrMaps && th.terrainTex) {
    loadPBRSet(th.terrainTex, W / 24, D / 24).then(pbr => {
      if (!pbr || store.scene !== currentScene) return;
      terrainMaterial.map = pbr.map;
      if (terrainMaterial.isMeshStandardMaterial) {
        terrainMaterial.normalMap = pbr.normalMap;
        terrainMaterial.normalScale = new THREE.Vector2(0.7, 0.7);
        terrainMaterial.roughnessMap = pbr.roughnessMap;
      }
      terrainMaterial.needsUpdate = true;
    });
  }

  const vergeMat = std(th.verge, { map: cloneTex(TEX.detail), roughness: 0.95 });
  currentScene.add(ribbon(tr, -tr.wallD - 1.5, tr.wallD + 1.5, -0.04, vergeMat, 18, 18));
  if (q.pbrMaps && th.terrainTex) {
    loadPBRSet(th.terrainTex, 1, 1).then(pbr => {
      if (!pbr || store.scene !== currentScene) return;
      vergeMat.map = pbr.map;
      if (vergeMat.isMeshStandardMaterial) {
        vergeMat.normalMap = pbr.normalMap;
        vergeMat.roughnessMap = pbr.roughnessMap;
      }
      vergeMat.needsUpdate = true;
    });
  }

  const corners = buildCircuitSurfaces(tr, th, currentScene);
  addCircuitScenery(tr);
  addGridPaint(tr);
  if (simulationMode()) addBrakingBoards(tr, corners);

  // 출발선, 게이트, 관중석, 피트
  const sl = new THREE.Mesh(new THREE.PlaneGeometry(tr.halfW * 2, 3), std(0xffffff, { map: TEX.checker }));
  sl.rotation.x = -Math.PI / 2; sl.receiveShadow = true;
  const slg = new THREE.Group(); slg.add(sl); placeOnTrack(slg, tr, 0, 0, 0.05); currentScene.add(slg);
  currentScene.userData.startLights = null;
  addGantry(tr, 0, banner2('START  ·  FINISH', '#c62828', '#ffffff'), true);
  addGantry(tr, Math.floor(tr.N * 0.33), banner2(...TEX.brands[3]));
  addGantry(tr, Math.floor(tr.N * 0.66), banner2(...TEX.brands[1]));
  const gsCounts = { monza: 5, silverstone: 4, redbullring: 4, singapore: 4, spa: 3, monaco: 3 };
  const gsN = gsCounts[def.theme] ?? 2;
  const gsStep = Math.round(64 / tr.sp);
  for (let k = 0; k < gsN; k++) addGrandstand(tr, (tr.N - Math.round(50 / tr.sp) - k * gsStep + tr.N * 2) % tr.N, 1);
  if (def.theme === 'monza') for (let k = 0; k < 3; k++) addGrandstand(tr, Math.floor(tr.N * 0.1) + k * gsStep, -1);
  else if (def.theme === 'silverstone' || def.theme === 'redbullring' || def.theme === 'singapore') {
    for (let k = 0; k < 2; k++) addGrandstand(tr, Math.floor(tr.N * 0.12) + k * gsStep, -1);
  } else if (def.theme === 'spa' || def.theme === 'monaco') {
    addGrandstand(tr, Math.floor(tr.N * 0.14), -1);
  }
  addPits(tr, th);

  // 대시 패널
  store.dashes = [];
  for (const [f, lat] of arcadeMode() ? def.dashes : []) {
    const idx = Math.floor(f * tr.N);
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(5, 8),
      std(0xffffff, { map: TEX.arrow, emissive: 0xffaa00, emissiveIntensity: 0.75, roughness: 0.35 }),
    );
    m.rotation.x = -Math.PI / 2; m.rotation.z = Math.PI; m.receiveShadow = true;
    const g = new THREE.Group(); g.add(m); placeOnTrack(g, tr, idx, lat, 0.06); currentScene.add(g);
    store.dashes.push({ idx, lat, mat: m.material });
  }

  // 아이템 박스
  store.boxes = [];
  const boxMat = std(0xffffff, { map: TEX.qbox, transparent: true, opacity: 0.9, emissive: 0xffffff, emissiveMap: TEX.qbox, emissiveIntensity: 0.45, roughness: 0.2, metalness: 0.1 });
  const boxGeo = new THREE.BoxGeometry(2.2, 2.2, 2.2);
  for (const f of arcadeMode() && settings.mode !== 'trial' ? def.boxes : []) {
    const idx = Math.floor(f * tr.N), n = 4, span = tr.halfW * 0.65;
    for (let k = 0; k < n; k++) {
      const m = new THREE.Mesh(boxGeo, boxMat);
      const lat = -span + 2 * span * k / (n - 1);
      placeOnTrack(m, tr, idx, lat, 1.6);
      m.castShadow = true;
      currentScene.add(m);
      m.userData.dyn = true;
      store.boxes.push({ mesh: m, idx, lat, x: m.position.x, z: m.position.z, y0: m.position.y, active: true, t: 0, ph: k * 0.7 });
    }
  }

  const decorationStart = currentScene.children.length;
  decorate(tr, th, def.theme);
  currentScene.userData.optionalScenery.push(...currentScene.children.slice(decorationStart));
  currentScene.traverse(o => { if (o !== sun && o !== sun.target && !o.userData.dyn) { o.updateMatrix(); o.matrixAutoUpdate = false; } });

  // 하늘 장식
  if (!th.night) {
    const cm = new THREE.SpriteMaterial({ map: TEX.cloud, fog: false, transparent: true, opacity: 0.9, depthWrite: false, color: def.theme === 'desert' ? 0xffe0c0 : 0xffffff });
    for (let i = 0; i < q.clouds; i++) {
      const s = new THREE.Sprite(cm);
      const a = rand(0, TAU), r = rand(300, Math.min(2200, store.camera.far * 0.75));
      s.position.set(b.cx + Math.cos(a) * r, rand(250, 520), b.cz + Math.sin(a) * r);
      const w = rand(250, 600);
      s.scale.set(w, w * 0.45, 1);
      currentScene.add(s);
      currentScene.userData.optionalScenery.push(s);
    }
  } else {
    const sg = new THREE.BufferGeometry(), sp = [];
    for (let i = 0; i < 3000; i++) {
      const a = rand(0, TAU), e = rand(0.03, 1.5), r = 4000;
      sp.push(Math.cos(a) * Math.cos(e) * r, Math.sin(e) * r, Math.sin(a) * Math.cos(e) * r);
    }
    sg.setAttribute('position', new THREE.Float32BufferAttribute(sp, 3));
    skyMesh.add(new THREE.Points(sg, new THREE.PointsMaterial({ color: 0xffffff, size: 2.5, fog: false, sizeAttenuation: false })));
    const moon = new THREE.Mesh(new THREE.SphereGeometry(120, 24, 16), new THREE.MeshBasicMaterial({ color: 0xfff9c4, fog: false }));
    moon.position.copy(sun.userData.dir).multiplyScalar(3500);
    skyMesh.add(moon);
  }
}
