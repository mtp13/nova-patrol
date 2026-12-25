import * as THREE from "../vendor/three.module.min.js";
import { createPass } from "./passes.js";

const DOWN_FRAGMENT = `
  varying vec2 vUv;
  uniform sampler2D uMap;
  uniform vec2 uTexel;
  uniform float uFirst;
  vec3 tap(float x, float y) {
    vec3 c = texture2D(uMap, vUv + vec2(x, y) * uTexel).rgb;
    if (uFirst > 0.5) {
      c = min(c, vec3(24.0));
      float level = max(c.r, max(c.g, c.b));
      c *= max(level - 0.85, 0.0) / max(level, 0.0001);
      c /= 1.0 + max(c.r, max(c.g, c.b)) * 0.12;
    }
    return c;
  }
  void main() {
    vec3 sum = tap(0.0, 0.0) * 0.125;
    sum += (tap(-1.0, -1.0) + tap(1.0, -1.0) + tap(-1.0, 1.0) + tap(1.0, 1.0)) * 0.125;
    sum += (tap(-2.0, 0.0) + tap(2.0, 0.0) + tap(0.0, -2.0) + tap(0.0, 2.0)) * 0.0625;
    sum += (tap(-2.0, -2.0) + tap(2.0, -2.0) + tap(-2.0, 2.0) + tap(2.0, 2.0)) * 0.03125;
    gl_FragColor = vec4(sum, 1.0);
  }
`;

const UP_FRAGMENT = `
  varying vec2 vUv;
  uniform sampler2D uMap;
  uniform vec2 uTexel;
  vec3 tap(float x, float y) {
    return texture2D(uMap, vUv + vec2(x, y) * uTexel).rgb;
  }
  void main() {
    vec3 sum = tap(0.0, 0.0) * 4.0;
    sum += (tap(-1.0, 0.0) + tap(1.0, 0.0) + tap(0.0, -1.0) + tap(0.0, 1.0)) * 2.0;
    sum += tap(-1.0, -1.0) + tap(1.0, -1.0) + tap(-1.0, 1.0) + tap(1.0, 1.0);
    gl_FragColor = vec4(sum / 16.0 * 0.92, 1.0);
  }
`;

const FINAL_FRAGMENT = `
  varying vec2 vUv;
  uniform sampler2D uScene;
  uniform sampler2D uBloom;
  uniform vec2 uSize;
  uniform vec4 uWaves[4];
  uniform float uTime;
  uniform float uExposure;
  uniform float uFreeze;
  uniform vec4 uFlash;

  vec3 tonemap(vec3 x) {
    x *= uExposure;
    return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
  }

  float hash(vec2 p) {
    vec3 q = fract(vec3(p.xyx) * 0.1031);
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
  }

  void main() {
    vec2 push = vec2(0.0);
    for (int i = 0; i < 4; i++) {
      vec4 wave = uWaves[i];
      vec2 d = vUv * uSize - wave.xy;
      float dist = length(d) + 0.001;
      float width = 10.0 + wave.z * 0.12;
      float t = (dist - wave.z) / width;
      float ring = exp(-t * t);
      push -= d / dist * ring * wave.w;
    }
    vec2 offset = push / uSize;
    vec3 color = vec3(
      texture2D(uScene, vUv + offset * 1.25).r,
      texture2D(uScene, vUv + offset).g,
      texture2D(uScene, vUv + offset * 0.75).b
    );
    color += texture2D(uBloom, vUv + offset).rgb * 0.34;
    vec2 c = vUv - 0.5;
    float edgeDist = dot(c, c);
    color *= 1.0 - edgeDist * 0.65;
    if (uFreeze > 0.001) {
      float angle = atan(c.y, c.x);
      float crystal = 0.5 + 0.5 * sin(angle * 18.0 + uTime * 1.4) * cos(angle * 11.0 - uTime * 0.8);
      float frost = smoothstep(0.14, 0.52, edgeDist + crystal * 0.07);
      color = mix(color, color * vec3(0.76, 0.96, 1.15), uFreeze * 0.4);
      color += vec3(0.08, 0.42, 0.72) * frost * uFreeze * 0.42;
    }
    if (uFlash.a > 0.001) {
      color += uFlash.rgb * uFlash.a;
    }
    color = tonemap(color);
    float luma = dot(color, vec3(0.2126, 0.7152, 0.0722));
    color = mix(vec3(luma), color, 1.14);
    color = mix(color * 12.92, 1.055 * pow(max(color, 0.0), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, color));
    color += (hash(gl_FragCoord.xy + fract(uTime) * 91.0) - 0.5) * 0.02;
    gl_FragColor = vec4(color, 1.0);
  }
`;

const LEVELS = 6;

export function createPost() {
  const hdr = { type: THREE.HalfFloatType, depthBuffer: false };
  const scene = new THREE.WebGLRenderTarget(4, 4, {
    type: THREE.HalfFloatType,
    samples: 4,
  });
  const mips = Array.from(
    { length: LEVELS },
    () => new THREE.WebGLRenderTarget(4, 4, hdr),
  );
  const down = createPass(DOWN_FRAGMENT, {
    uMap: { value: null },
    uTexel: { value: new THREE.Vector2() },
    uFirst: { value: 0 },
  });
  const up = createPass(
    UP_FRAGMENT,
    { uMap: { value: null }, uTexel: { value: new THREE.Vector2() } },
    { blending: THREE.AdditiveBlending, transparent: true },
  );
  const waves = Array.from({ length: 4 }, () => ({
    x: 0,
    y: 0,
    age: 1,
    duration: 1,
    reach: 0,
    strength: 0,
  }));
  const final = createPass(FINAL_FRAGMENT, {
    uScene: { value: scene.texture },
    uBloom: { value: mips[0].texture },
    uSize: { value: new THREE.Vector2(1, 1) },
    uWaves: { value: waves.map(() => new THREE.Vector4()) },
    uTime: { value: 0 },
    uExposure: { value: 1.12 },
    uFreeze: { value: 0 },
    uFlash: { value: new THREE.Vector4(1, 1, 1, 0) },
  });
  let nextWave = 0;

  return {
    target: scene,
    resize(width, height, worldWidth, worldHeight, samples) {
      if (scene.samples !== samples) {
        scene.samples = samples;
        scene.dispose();
      }
      scene.setSize(width, height);
      mips.forEach((mip, i) => {
        const scale = 2 ** (i + 1);
        mip.setSize(
          Math.max(2, Math.floor(width / scale)),
          Math.max(2, Math.floor(height / scale)),
        );
      });
      final.uniforms.uSize.value.set(worldWidth, worldHeight);
    },
    shockwave(x, y, reach, strength, duration) {
      waves[nextWave] = { x, y, age: 0, duration, reach, strength };
      nextWave = (nextWave + 1) % waves.length;
    },
    render(renderer, time, dt, freeze = 0, flash = null) {
      const height = final.uniforms.uSize.value.y;
      waves.forEach((wave, i) => {
        wave.age = Math.min(1, wave.age + dt / wave.duration);
        const spread = 1 - (1 - wave.age) ** 2;
        final.uniforms.uWaves.value[i].set(
          wave.x,
          height - wave.y,
          wave.reach * spread,
          wave.strength * (1 - wave.age) ** 1.5,
        );
      });
      final.uniforms.uFreeze.value = freeze;
      if (flash && flash.power > 0.001) {
        final.uniforms.uFlash.value.set(
          flash.color[0],
          flash.color[1],
          flash.color[2],
          flash.power,
        );
      } else {
        final.uniforms.uFlash.value.set(1, 1, 1, 0);
      }
      let source = scene;
      mips.forEach((mip, i) => {
        down.uniforms.uMap.value = source.texture;
        down.uniforms.uTexel.value.set(1 / source.width, 1 / source.height);
        down.uniforms.uFirst.value = i === 0 ? 1 : 0;
        down.render(renderer, mip);
        source = mip;
      });
      for (let i = LEVELS - 1; i > 0; i--) {
        up.uniforms.uMap.value = mips[i].texture;
        up.uniforms.uTexel.value.set(1 / mips[i].width, 1 / mips[i].height);
        up.render(renderer, mips[i - 1]);
      }
      final.uniforms.uTime.value = time;
      final.render(renderer, null);
    },
  };
}
