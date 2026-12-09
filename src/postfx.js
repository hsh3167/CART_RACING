import { Q, store } from './state.js';

const FinalOutputShader = {
  uniforms: {
    tDiffuse: { value: null },
    uVignette: { value: 0 },
  },
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform float uVignette;
    varying vec2 vUv;
    void main() {
      vec4 texel = texture2D(tDiffuse, vUv);
      vec3 c = texel.rgb;
      if (uVignette > 0.001) {
        vec2 d = vUv - 0.5;
        float vig = smoothstep(0.32, 0.85, dot(d, d) * 1.45);
        c *= 1.0 - vig * uVignette;
      }
      gl_FragColor = vec4(c, texel.a);
      #include <tonemapping_fragment>
      #include <encodings_fragment>
    }
  `,
};

class PostFXController {
  constructor() {
    this.composer = null;
    this.renderPass = null;
    this.bloomPass = null;
    this.outputPass = null;
    this.target = null;
    this.available = false;
    this.isNight = false;
  }

  init(renderer, scene, camera, isNight = false) {
    this.dispose();
    this.isNight = isNight;
    if (!renderer || !scene || !camera || typeof THREE.EffectComposer !== 'function'
      || typeof THREE.UnrealBloomPass !== 'function' || typeof THREE.ShaderPass !== 'function') {
      this.available = false;
      return;
    }

    const q = Q();
    if (!q.bloom) {
      this.available = false;
      return;
    }
    const size = renderer.getSize(new THREE.Vector2());
    const pr = renderer.getPixelRatio();
    const w = Math.max(1, Math.floor(size.x * pr));
    const h = Math.max(1, Math.floor(size.y * pr));
    const isWebGL2 = renderer.capabilities.isWebGL2;
    const type = isWebGL2 ? THREE.HalfFloatType : THREE.UnsignedByteType;

    try {
      this.target = new THREE.WebGLRenderTarget(w, h, {
        type,
        format: THREE.RGBAFormat,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        samples: 0,
      });
      this.composer = new THREE.EffectComposer(renderer, this.target);
      this.composer.setPixelRatio(pr);
      this.composer.setSize(size.x, size.y);

      this.renderPass = new THREE.RenderPass(scene, camera);
      this.composer.addPass(this.renderPass);

      this.bloomPass = new THREE.UnrealBloomPass(
        new THREE.Vector2(Math.max(1, Math.floor(size.x * 0.5)), Math.max(1, Math.floor(size.y * 0.5))),
        isNight ? 0.62 : 0.38,
        isNight ? 0.45 : 0.34,
        isNight ? 0.78 : 0.92,
      );
      this.composer.addPass(this.bloomPass);

      this.outputPass = new THREE.ShaderPass(FinalOutputShader);
      this.composer.addPass(this.outputPass);
      this.available = true;
    } catch (err) {
      this.dispose();
      this.available = false;
    }
  }

  resize(w, h, pr) {
    if (!this.composer) return;
    this.composer.setPixelRatio(pr);
    this.composer.setSize(w, h);
    if (this.bloomPass) {
      this.bloomPass.resolution.set(Math.max(1, Math.floor(w * 0.5)), Math.max(1, Math.floor(h * 0.5)));
    }
  }

  setBoost(amount) {
    if (!this.outputPass) return;
    this.outputPass.uniforms.uVignette.value = store.reducedMotion ? 0 : Math.max(0, Math.min(0.45, amount));
  }

  render(renderer, scene, camera) {
    const q = Q();
    if (!this.available || !this.composer || !q.bloom || store.raceLite) {
      renderer.render(scene, camera);
      return;
    }
    this.renderPass.scene = scene;
    this.renderPass.camera = camera;
    this.composer.render();
  }

  dispose() {
    this.bloomPass?.dispose?.();
    this.composer?.dispose?.();
    this.target?.dispose?.();
    this.composer = null;
    this.renderPass = null;
    this.bloomPass = null;
    this.outputPass = null;
    this.target = null;
    this.available = false;
  }
}

export const PostFX = new PostFXController();
