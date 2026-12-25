import * as THREE from "../vendor/three.module.min.js";

const quadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

export const FULLSCREEN_VERTEX = `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

export function fullscreenTriangle() {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3),
  );
  geometry.setAttribute(
    "uv",
    new THREE.Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2),
  );
  return geometry;
}

export function createPass(fragmentShader, uniforms, options = {}) {
  const material = new THREE.ShaderMaterial({
    vertexShader: FULLSCREEN_VERTEX,
    fragmentShader,
    uniforms,
    depthTest: false,
    depthWrite: false,
    ...options,
  });
  const mesh = new THREE.Mesh(fullscreenTriangle(), material);
  mesh.frustumCulled = false;
  return {
    uniforms,
    render(renderer, target) {
      renderer.setRenderTarget(target);
      renderer.render(mesh, quadCamera);
    },
  };
}

const NOISE_FRAGMENT = `
  varying vec2 vUv;

  vec2 hash(vec2 p) {
    p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
    return fract(sin(p) * 43758.5453) * 2.0 - 1.0;
  }

  float tiledNoise(vec2 p, float period) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
    vec2 a = mod(i, period);
    vec2 b = mod(i + 1.0, period);
    return mix(
      mix(dot(hash(a), f), dot(hash(vec2(b.x, a.y)), f - vec2(1.0, 0.0)), u.x),
      mix(
        dot(hash(vec2(a.x, b.y)), f - vec2(0.0, 1.0)),
        dot(hash(b), f - 1.0),
        u.x
      ),
      u.y
    );
  }

  float fbm(vec2 p, float period) {
    float sum = 0.0;
    float amp = 0.5;
    for (int i = 0; i < 6; i++) {
      sum += tiledNoise(p * period, period) * amp;
      period *= 2.0;
      amp *= 0.55;
    }
    return sum;
  }

  float rough(vec2 p) {
    float ridges = 1.0 - abs(fbm(p + 0.37, 6.0)) * 2.4;
    return fbm(p, 8.0) * 0.7 + ridges * 0.28;
  }

  void main() {
    float e = 1.0 / 512.0;
    float h = rough(vUv);
    float dx = rough(vUv + vec2(e, 0.0)) - rough(vUv - vec2(e, 0.0));
    float dy = rough(vUv + vec2(0.0, e)) - rough(vUv - vec2(0.0, e));
    gl_FragColor = vec4(
      clamp(h * 0.9 + 0.32, 0.0, 1.0),
      clamp(dx * 4.0 + 0.5, 0.0, 1.0),
      clamp(dy * 4.0 + 0.5, 0.0, 1.0),
      clamp(fbm(vUv + 0.71, 4.0) * 0.95 + 0.5, 0.0, 1.0)
    );
  }
`;

export function createNoise() {
  const target = new THREE.WebGLRenderTarget(512, 512, {
    depthBuffer: false,
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
    wrapS: THREE.RepeatWrapping,
    wrapT: THREE.RepeatWrapping,
    anisotropy: 4,
  });
  const pass = createPass(NOISE_FRAGMENT, {});
  return {
    texture: target.texture,
    bake(renderer) {
      pass.render(renderer, target);
      renderer.setRenderTarget(null);
    },
  };
}
