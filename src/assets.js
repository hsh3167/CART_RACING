import { TAU, fbm, mulberry32, rand } from './constants.js';
import { Q } from './state.js';

export const TEX = {};
const sharedTextures = new Set();
const pbrBaseCache = new Map();
const pbrRepeatCache = new Map();
const envCache = new Map();
const envRTCache = new Map();
const envInflight = new Map();

export function clearEnvCache() {
  for (const rt of envRTCache.values()) rt.dispose();
  envRTCache.clear();
  envCache.clear();
  envInflight.clear();
}

export function canvasTex(w, h, draw, srgb = true, trackShared = false) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.anisotropy = Q().anisotropy || 8;
  if (srgb) t.encoding = THREE.sRGBEncoding;
  if (trackShared) sharedTextures.add(t);
  return t;
}

export function cloneTex(t, rx = 1, ry = 1) {
  const c = t.clone();
  c.needsUpdate = true;
  c.repeat.set(rx, ry);
  return c;
}

export function shade(hex, l) {
  const c = new THREE.Color(hex);
  c.offsetHSL(0, 0, l / 255);
  return '#' + c.getHexString();
}

export function getSharedTextures() {
  for (const t of Object.values(TEX)) {
    if (t && t.isTexture) sharedTextures.add(t);
  }
  return sharedTextures;
}

export function makeTextures() {
  const rep = t => { t.wrapS = t.wrapT = THREE.RepeatWrapping; return t; };

  TEX.detail = rep(canvasTex(256, 256, (g, w, h) => {
    const img = g.createImageData(w, h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const n = fbm(x / 16, y / 16) * 0.5 + Math.random() * 0.5;
        const v = 205 + n * 50;
        img.data[i * 4] = v;
        img.data[i * 4 + 1] = v;
        img.data[i * 4 + 2] = v;
        img.data[i * 4 + 3] = 255;
      }
    }
    g.putImageData(img, 0, 0);
  }, true, true));

  TEX.dash = rep(canvasTex(16, 64, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    g.fillStyle = '#fff';
    g.fillRect(0, 0, w, h / 2);
  }, true, true));

  TEX.fence = rep(canvasTex(64, 64, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    g.strokeStyle = 'rgba(210,210,210,0.9)';
    g.lineWidth = 2;
    for (let i = -64; i < 128; i += 12) {
      g.beginPath(); g.moveTo(i, 0); g.lineTo(i + 64, 64); g.stroke();
      g.beginPath(); g.moveTo(i + 64, 0); g.lineTo(i, 64); g.stroke();
    }
    g.fillStyle = '#999';
    g.fillRect(0, 0, 3, h);
  }, true, true));

  const brands = [
    ['TURBO COLA', '#e53935', '#fff'],
    ['NITRO OIL', '#212121', '#ffeb3b'],
    ['APEX TYRES', '#ffeb3b', '#111'],
    ['VELOCITY', '#1565c0', '#fff'],
    ['SUPER FUEL', '#2e7d32', '#fff'],
    ['HYPER DRIVE', '#6a1b9a', '#fff'],
    ['GRAND PRIX', '#ffffff', '#d32f2f'],
    ['KART-X', '#ff6f00', '#fff'],
  ];
  TEX.brands = brands;

  TEX.ads = rep(canvasTex(2048, 128, (g, w, h) => {
    brands.forEach((b, i) => {
      const x = i * w / 8;
      g.fillStyle = b[1]; g.fillRect(x, 0, w / 8, h);
      g.fillStyle = b[2]; g.font = 'bold italic 54px Arial Black, Arial, sans-serif';
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(b[0], x + w / 16, h / 2 + 4);
      g.fillStyle = 'rgba(255,255,255,0.25)'; g.fillRect(x, 0, w / 8, 8);
      g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(x, h - 10, w / 8, 10);
    });
  }, true, true));

  const bricks = (base, mortar, v) => rep(canvasTex(256, 128, (g, w, h) => {
    g.fillStyle = mortar; g.fillRect(0, 0, w, h);
    for (let r = 0; r < 4; r++) {
      for (let c = -1; c < 5; c++) {
        g.fillStyle = shade(base, rand(-v, v));
        g.fillRect(c * 64 + (r % 2) * 32 + 2, r * 32 + 2, 60, 28);
      }
    }
  }, true, true));
  TEX.stone = bricks('#6d6490', '#2c2544', 14);
  TEX.adobe = bricks('#c98a52', '#8d5a30', 16);

  TEX.blob = canvasTex(128, 256, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    g.save();
    g.setTransform(1, 0, 0, h / w, 0, 0);
    const outer = g.createRadialGradient(w / 2, w / 2, w * 0.08, w / 2, w / 2, w * 0.5);
    outer.addColorStop(0, 'rgba(0,0,0,0.44)');
    outer.addColorStop(0.65, 'rgba(0,0,0,0.22)');
    outer.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = outer;
    g.fillRect(0, 0, w, w);
    g.restore();

    const roundRectPath = (x, y, rw, rh, r) => {
      g.beginPath();
      g.moveTo(x + r, y);
      g.lineTo(x + rw - r, y);
      g.quadraticCurveTo(x + rw, y, x + rw, y + r);
      g.lineTo(x + rw, y + rh - r);
      g.quadraticCurveTo(x + rw, y + rh, x + rw - r, y + rh);
      g.lineTo(x + r, y + rh);
      g.quadraticCurveTo(x, y + rh, x, y + rh - r);
      g.lineTo(x, y + r);
      g.quadraticCurveTo(x, y, x + r, y);
      g.closePath();
    };
    g.filter = 'blur(5px)';
    g.fillStyle = 'rgba(0,0,0,0.68)';
    roundRectPath(w * 0.17, h * 0.09, w * 0.66, h * 0.82, w * 0.14);
    g.fill();
    g.filter = 'blur(2px)';
    g.fillStyle = 'rgba(0,0,0,0.88)';
    roundRectPath(w * 0.22, h * 0.13, w * 0.56, h * 0.74, w * 0.11);
    g.fill();
    g.filter = 'none';

    for (const cx of [w * 0.20, w * 0.80]) {
      for (const cy of [h * 0.21, h * 0.79]) {
        g.save();
        g.translate(cx, cy);
        g.scale(1, 1.35);
        const r = w * 0.13;
        const gr = g.createRadialGradient(0, 0, r * 0.2, 0, 0, r);
        gr.addColorStop(0, 'rgba(0,0,0,0.96)');
        gr.addColorStop(0.55, 'rgba(0,0,0,0.72)');
        gr.addColorStop(1, 'rgba(0,0,0,0)');
        g.fillStyle = gr;
        g.beginPath();
        g.arc(0, 0, r, 0, TAU);
        g.fill();
        g.restore();
      }
    }
  }, true, true);

  TEX.checker = canvasTex(256, 32, g => {
    for (let x = 0; x < 16; x++) {
      for (let y = 0; y < 2; y++) {
        g.fillStyle = (x + y) % 2 ? '#111' : '#fff';
        g.fillRect(x * 16, y * 16, 16, 16);
      }
    }
  }, true, true);

  TEX.cloud = canvasTex(256, 128, (g, w, h) => {
    for (let i = 0; i < 26; i++) {
      const x = rand(50, w - 50), y = rand(50, h - 30), r = rand(18, 42);
      const gr = g.createRadialGradient(x, y, 0, x, y, r);
      gr.addColorStop(0, 'rgba(255,255,255,0.9)');
      gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr;
      g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill();
    }
  }, true, true);

  TEX.qbox = canvasTex(128, 128, (g, w, h) => {
    const gr = g.createLinearGradient(0, 0, w, h);
    ['#ff5252', '#ffeb3b', '#69f0ae', '#40c4ff', '#e040fb'].forEach((c, i) => gr.addColorStop(i / 4, c));
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
    g.strokeStyle = '#fff'; g.lineWidth = 8; g.strokeRect(4, 4, w - 8, h - 8);
    g.font = 'bold 90px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.strokeStyle = '#333'; g.lineWidth = 6; g.strokeText('?', w / 2, h / 2 + 6);
    g.fillStyle = '#fff'; g.fillText('?', w / 2, h / 2 + 6);
  }, true, true);

  TEX.arrow = canvasTex(64, 128, (g, w, h) => {
    const gr = g.createLinearGradient(0, 0, 0, h);
    gr.addColorStop(0, '#ffeb3b'); gr.addColorStop(1, '#ff9800');
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
    g.fillStyle = '#fff';
    for (let k = 0; k < 2; k++) {
      const y = 20 + k * 54;
      g.beginPath();
      g.moveTo(8, y + 34); g.lineTo(32, y); g.lineTo(56, y + 34);
      g.lineTo(46, y + 40); g.lineTo(32, y + 20); g.lineTo(18, y + 40);
      g.fill();
    }
  }, true, true);

  TEX.windows = rep(canvasTex(256, 128, (g, w, h) => {
    g.fillStyle = '#e8e8e8'; g.fillRect(0, 0, w, h);
    for (let y = 0; y < 3; y++) {
      for (let x = 0; x < 8; x++) {
        g.fillStyle = Math.random() < 0.3 ? '#9fd3ff' : '#2f4f6f';
        g.fillRect(6 + x * 31, 10 + y * 40, 24, 28);
      }
    }
  }, true, true));

  // New procedural PBR textures for vehicles & night headlights
  TEX.carbonDiff = rep(canvasTex(64, 64, (g, w, h) => {
    g.fillStyle = '#141920';
    g.fillRect(0, 0, w, h);
    const cell = 8;
    for (let y = 0; y < h; y += cell) {
      for (let x = 0; x < w; x += cell) {
        const alt = ((x / cell) + (y / cell)) % 2 === 0;
        g.fillStyle = alt ? '#1f2630' : '#10141a';
        g.fillRect(x, y, cell, cell);
        g.fillStyle = alt ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.22)';
        g.fillRect(x, y, cell, 2);
      }
    }
  }, true, true));
  TEX.carbonDiff.repeat.set(8, 8);

  TEX.carbonBump = rep(canvasTex(64, 64, (g, w, h) => {
    g.fillStyle = '#808080';
    g.fillRect(0, 0, w, h);
    const cell = 8;
    for (let y = 0; y < h; y += cell) {
      for (let x = 0; x < w; x += cell) {
        const alt = ((x / cell) + (y / cell)) % 2 === 0;
        g.fillStyle = alt ? '#c8c8c8' : '#404040';
        g.fillRect(x + 1, y + 1, cell - 2, cell - 2);
      }
    }
  }, false, true));
  TEX.carbonBump.repeat.set(8, 8);

  TEX.carbonRough = rep(canvasTex(64, 64, (g, w, h) => {
    g.fillStyle = '#707070';
    g.fillRect(0, 0, w, h);
    const cell = 8;
    for (let y = 0; y < h; y += cell) {
      for (let x = 0; x < w; x += cell) {
        const alt = ((x / cell) + (y / cell)) % 2 === 0;
        g.fillStyle = alt ? '#454545' : '#a8a8a8';
        g.fillRect(x, y, cell, cell);
      }
    }
  }, false, true));
  TEX.carbonRough.repeat.set(8, 8);

  TEX.tyreBump = rep(canvasTex(128, 128, (g, w, h) => {
    const r = mulberry32(421);
    g.fillStyle = '#8c8c8c';
    g.fillRect(0, 0, w, h);
    for (let i = 0; i < 600; i++) {
      const v = Math.floor(110 + r() * 50);
      g.fillStyle = `rgb(${v},${v},${v})`;
      g.fillRect(r() * w, r() * h, 2, 2);
    }
    g.fillStyle = '#303030';
    for (let y = 0; y < h; y += 16) {
      g.fillRect(0, y, w, 3);
    }
    for (const x of [w * 0.25, w * 0.5, w * 0.75]) {
      g.fillRect(x - 2, 0, 4, h);
    }
  }, false, true));
  TEX.tyreBump.repeat.set(1, 3);

  TEX.discMap = canvasTex(128, 128, (g, w, h) => {
    const cx = w / 2, cy = h / 2;
    g.fillStyle = '#586475';
    g.fillRect(0, 0, w, h);
    for (let r = 20; r < 60; r += 3) {
      g.strokeStyle = r % 6 === 0 ? '#788699' : '#434e5e';
      g.lineWidth = 1.4;
      g.beginPath(); g.arc(cx, cy, r, 0, TAU); g.stroke();
    }
    g.fillStyle = '#181e26';
    for (let a = 0; a < 12; a++) {
      const ang = (a / 12) * TAU;
      for (const rad of [30, 42, 52]) {
        g.beginPath();
        g.arc(cx + Math.cos(ang + rad * 0.015) * rad, cy + Math.sin(ang + rad * 0.015) * rad, 2.2, 0, TAU);
        g.fill();
      }
    }
  }, true, true);

  TEX.headlightBeam = canvasTex(128, 256, (g, w, h) => {
    const gr = g.createLinearGradient(0, h, 0, 0);
    gr.addColorStop(0, 'rgba(235, 246, 255, 0.72)');
    gr.addColorStop(0.45, 'rgba(210, 232, 255, 0.28)');
    gr.addColorStop(1, 'rgba(180, 215, 255, 0)');
    g.fillStyle = gr;
    g.fillRect(0, 0, w, h);
    const mask = g.createRadialGradient(w / 2, h * 0.88, 6, w / 2, h * 0.28, w * 0.6);
    mask.addColorStop(0, 'rgba(255,255,255,1)');
    mask.addColorStop(1, 'rgba(255,255,255,0)');
    g.globalCompositeOperation = 'destination-in';
    g.fillStyle = mask;
    g.fillRect(0, 0, w, h);
    g.globalCompositeOperation = 'source-over';
  }, true, true);
}

export function banner2(text, bg, fg) {
  return canvasTex(1024, 128, (g, w, h) => {
    g.fillStyle = bg; g.fillRect(0, 0, w, h);
    g.fillStyle = fg; g.font = 'bold italic 76px Arial Black, Arial, sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(text, w / 2, h / 2 + 4);
  });
}

function loadTex(url, srgb) {
  return new Promise((resolve, reject) => {
    const loader = new THREE.TextureLoader();
    loader.load(
      url,
      tex => {
        tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
        tex.encoding = srgb ? THREE.sRGBEncoding : THREE.LinearEncoding;
        tex.anisotropy = Q().anisotropy || 4;
        sharedTextures.add(tex);
        resolve(tex);
      },
      undefined,
      err => reject(err || new Error('Failed to load ' + url)),
    );
  });
}

export async function loadPBRSet(name, rx = 1, ry = 1) {
  if (!name) return null;
  let basePromise = pbrBaseCache.get(name);
  if (!basePromise) {
    basePromise = Promise.all([
      loadTex(`assets/textures/${name}_diff.jpg`, true),
      loadTex(`assets/textures/${name}_nor.jpg`, false),
      loadTex(`assets/textures/${name}_rough.jpg`, false),
    ]).then(([map, normalMap, roughnessMap]) => ({ map, normalMap, roughnessMap }))
      .catch(() => null);
    pbrBaseCache.set(name, basePromise);
  }
  const base = await basePromise;
  if (!base) return null;
  const key = `${name}:${rx.toFixed(2)}:${ry.toFixed(2)}`;
  if (pbrRepeatCache.has(key)) return pbrRepeatCache.get(key);
  const cloned = {
    map: cloneTex(base.map, rx, ry),
    normalMap: cloneTex(base.normalMap, rx, ry),
    roughnessMap: cloneTex(base.roughnessMap, rx, ry),
  };
  cloned.map.encoding = THREE.sRGBEncoding;
  cloned.normalMap.encoding = THREE.LinearEncoding;
  cloned.roughnessMap.encoding = THREE.LinearEncoding;
  for (const t of Object.values(cloned)) {
    t.anisotropy = Q().anisotropy || 4;
    sharedTextures.add(t);
  }
  pbrRepeatCache.set(key, cloned);
  return cloned;
}

export function loadHDRI(renderer, envName) {
  if (!renderer || typeof THREE.RGBELoader !== 'function') return Promise.resolve(null);
  if (envCache.has(envName)) return Promise.resolve(envCache.get(envName));
  if (envInflight.has(envName)) return envInflight.get(envName);

  const job = new Promise(resolve => {
    const loader = new THREE.RGBELoader();
    loader.load(
      `assets/env/${envName}.hdr`,
      hdrTex => {
        if (envInflight.get(envName) !== job) {
          hdrTex.dispose();
          resolve(null);
          return;
        }
        try {
          const pm = new THREE.PMREMGenerator(renderer);
          pm.compileEquirectangularShader();
          const rt = pm.fromEquirectangular(hdrTex);
          hdrTex.dispose();
          pm.dispose();
          envRTCache.set(envName, rt);
          envCache.set(envName, rt.texture);
          resolve(rt.texture);
        } catch (err) {
          hdrTex.dispose();
          resolve(null);
        }
      },
      undefined,
      () => resolve(null),
    );
  });
  envInflight.set(envName, job);
  return job;
}

export function preloadCoreAssets(renderer) {
  if (!Q().pbrMaps && !Q().hdri) return;
  if (Q().pbrMaps) {
    loadPBRSet('asphalt', 1, 1);
  }
  if (Q().hdri && renderer) {
    loadHDRI(renderer, 'day');
  }
}
