import * as THREE from "../vendor/three.module.min.js";
import { createPass, FULLSCREEN_VERTEX, fullscreenTriangle } from "./passes.js";

const NEBULA_FRAGMENT = `
  varying vec2 vUv;
  uniform float uAspect;
  uniform float uSeed;
  uniform vec3 uDeep;
  uniform vec3 uMid;
  uniform vec3 uHot;

  float hash(vec2 p) {
    vec3 q = fract(vec3(p.xyx) * 0.1031);
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
    return mix(
      mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
      mix(hash(i + vec2(0.0, 1.0)), hash(i + 1.0), u.x),
      u.y
    );
  }

  float fbm(vec2 p) {
    float sum = 0.0;
    float amp = 0.5;
    mat2 turn = mat2(0.8, 0.6, -0.6, 0.8);
    for (int i = 0; i < 7; i++) {
      sum += noise(p) * amp;
      p = turn * p * 2.03 + 17.0;
      amp *= 0.52;
    }
    return sum;
  }

  float ridge(vec2 p) {
    float sum = 0.0;
    float amp = 0.5;
    for (int i = 0; i < 6; i++) {
      float n = 1.0 - abs(noise(p) * 2.0 - 1.0);
      sum += n * n * amp;
      p = p * 2.1 + 9.0;
      amp *= 0.5;
    }
    return sum;
  }

  vec3 stars(vec2 p, float scale, float density, float size) {
    vec2 g = p * scale;
    vec2 cell = floor(g);
    float pick = hash(cell + uSeed);
    if (pick > density) return vec3(0.0);
    vec2 offset = vec2(hash(cell + 3.1), hash(cell + 7.7)) * 0.7 + 0.15;
    float d = length(fract(g) - offset);
    float power = pow(max(hash(cell + 11.3), 0.0), 5.0) * 3.0 + 0.18;
    float warm = hash(cell + 19.9);
    vec3 tint = mix(vec3(0.6, 0.76, 1.0), vec3(1.0, 0.78, 0.56), warm * warm);
    return tint * power * exp(-d * d / (size * size));
  }

  void main() {
    vec2 p = (vUv - 0.5) * vec2(uAspect, 1.0);
    vec2 q = p * 1.5 + uSeed * 13.7;
    vec2 warp = vec2(fbm(q + 1.7), fbm(q + 8.3));
    vec2 warp2 = vec2(fbm(q + warp * 2.2 + 3.1), fbm(q + warp * 2.2 + 5.9));
    float cloud = fbm(q + warp2 * 1.9);
    float filaments = ridge(q * 1.3 + warp * 1.4);

    vec2 axis = normalize(vec2(0.85, 0.55));
    float across = dot(p, vec2(-axis.y, axis.x)) + (warp.x - 0.5) * 0.7;
    float band = exp(-across * across * 4.5);

    float body = smoothstep(0.38, 0.86, cloud) * (0.25 + band);
    vec3 color = vec3(0.0018, 0.003, 0.008);
    color += uDeep * (0.05 + band * 0.18) * smoothstep(0.2, 0.7, warp2.x);
    color += uMid * body * 0.5;
    color += uHot * pow(max(body, 0.0), 2.0) * filaments * 1.05;
    color += mix(uMid, vec3(1.0), 0.35) * pow(max(filaments, 0.0), 5.0) * body * 0.45;

    float dust = smoothstep(0.5, 0.78, fbm(q * 1.9 + warp * 2.0 + 21.0));
    color *= 1.0 - dust * 0.88 * band;
    color = pow(max(color * 1.3, vec3(0.0)), vec3(1.32)) * 0.68;

    float veil = 1.0 - dust * 0.8 * band;
    color += stars(p, 230.0, 0.1 + band * 0.2, 0.2) * 0.14 * veil;
    color += stars(p + 4.0, 120.0, 0.05, 0.14) * 0.42 * veil;
    color += stars(p + 9.0, 46.0, 0.032, 0.07) * 1.5;
    gl_FragColor = vec4(color, 1.0);
  }
`;

const SKY_FRAGMENT = `
  varying vec2 vUv;
  uniform sampler2D uFrom;
  uniform sampler2D uTo;
  uniform float uMix;
  uniform vec2 uShift;
  uniform vec2 uSun;
  uniform float uAspect;
  void main() {
    vec2 uv = (vUv - 0.5) * 0.9 + 0.5 + uShift;
    vec3 color = mix(texture2D(uFrom, uv).rgb, texture2D(uTo, uv).rgb, uMix);
    vec2 d = (vUv - uSun) * vec2(uAspect, 1.0);
    float r = length(d);
    vec3 warm = vec3(1.0, 0.86, 0.68);
    color += warm * 0.00055 / (r * r + 0.00032);
    color += warm * 0.015 * exp(-r * 3.8);
    color += warm * 0.16 * exp(-abs(d.y) * 280.0) * exp(-abs(d.x) * 5.8);
    gl_FragColor = vec4(color, 1.0);
  }
`;

const STAR_VERTEX = `
  attribute float aSize;
  attribute vec3 aColor;
  attribute vec2 aTwinkle;
  uniform float uTime;
  uniform float uPixels;
  uniform float uStill;
  uniform vec2 uDrift;
  uniform vec2 uSpan;
  varying vec3 vColor;
  void main() {
    vec2 p = mod(position.xy * uSpan + uDrift * position.z, uSpan) - uSpan * 0.5;
    float wave = 0.72 + 0.28 * sin(uTime * aTwinkle.x + aTwinkle.y);
    vColor = aColor * mix(wave, 0.85, uStill);
    gl_Position = vec4(p / uSpan * 2.0, 0.9999, 1.0);
    gl_PointSize = aSize * uPixels;
  }
`;

const STAR_FRAGMENT = `
  varying vec3 vColor;
  void main() {
    vec2 p = gl_PointCoord * 2.0 - 1.0;
    float r = length(p);
    float core = exp(-r * r * 40.0) * 2.2;
    float halo = exp(-r * 6.5) * 0.32;
    float spikes = exp(-abs(p.x) * 30.0) * exp(-abs(p.y) * 5.0)
      + exp(-abs(p.y) * 30.0) * exp(-abs(p.x) * 5.0);
    float a = (core + halo + spikes * 0.5) * (1.0 - smoothstep(0.7, 1.0, r));
    gl_FragColor = vec4(vColor * a, 1.0);
  }
`;

const PLANET_VERTEX = `
  varying vec3 vNormalW;
  varying vec3 vPos;
  varying vec3 vWorld;
  void main() {
    vPos = position;
    vNormalW = normalize(mat3(modelMatrix) * normal);
    vec4 world = modelMatrix * vec4(position, 1.0);
    vWorld = world.xyz;
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

const PLANET_FRAGMENT = `
  varying vec3 vNormalW;
  varying vec3 vPos;
  varying vec3 vWorld;
  uniform sampler2D uNoise;
  uniform vec3 uLight;
  uniform vec3 uA;
  uniform vec3 uB;
  uniform vec3 uC;
  uniform vec3 uHaze;
  uniform float uTime;
  void main() {
    vec3 n = normalize(vNormalW);
    float lon = atan(vPos.z, vPos.x) / 6.28318;
    float lat = vPos.y;
    vec2 uv = vec2(lon * 2.0, lat * 0.7);
    vec4 slow = textureGrad(uNoise, uv + vec2(uTime * 0.002, 0.0), vec2(0.004), vec2(0.004));
    float polar = 1.0 - smoothstep(0.6, 0.97, abs(lat));
    float swirl = ((slow.a - 0.5) * 0.12 + (slow.r - 0.5) * 0.05) * polar;
    vec4 fine = textureGrad(
      uNoise,
      vec2(lon * 4.0 + swirl * 1.6 - uTime * 0.004, lat * 2.2 + swirl),
      vec2(0.004), vec2(0.004)
    );
    vec4 curl = textureGrad(
      uNoise,
      vec2(lon * 14.0 + swirl * 5.0 - uTime * 0.007, lat * 7.0 + fine.a * 0.35),
      vec2(0.003), vec2(0.003)
    );
    swirl += ((fine.r - 0.5) * 0.035 + (curl.r - 0.5) * 0.028) * polar;
    float bands = 0.5 + 0.5 * sin((lat + swirl * 0.5) * 21.0 + sin(lat * 9.0) * 2.0);
    float thin = 0.5 + 0.5 * sin((lat + swirl * 0.8) * 58.0);
    vec3 color = mix(uB, uA, smoothstep(0.1, 0.8, bands));
    float streaks = mix(0.5, fine.r, polar);
    color = mix(color, uC, smoothstep(0.35, 1.1, thin * 0.55 + streaks * 0.6) * 0.4);
    color *= 0.55 + mix(0.5, fine.a, polar) * 0.5 + mix(0.5, curl.a * 0.5 + curl.r * 0.5, polar) * 0.38;
    vec2 eye = vec2(fract(lon - uTime * 0.0006 + 0.08) - 0.5, (lat + 0.3) * 0.32);
    float storm = length(eye * vec2(1.0, 1.4));
    color = mix(color, uC * vec3(1.05, 0.72, 0.55), (1.0 - smoothstep(0.02, 0.055, storm + swirl * 0.06)) * 0.7);

    float sun = dot(n, uLight);
    float day = smoothstep(-0.1, 0.95, sun);
    vec3 view = normalize(cameraPosition - vWorld);
    float edge = pow(max(1.0 - clamp(dot(n, view), 0.0, 1.0), 0.0), 2.6);
    vec3 lit = color * day * 0.28;
    lit += uHaze * edge * smoothstep(-0.3, 0.7, sun) * 0.55;
    lit += uHaze * pow(max(1.0 - abs(sun), 0.0), 9.0) * 0.045;
    gl_FragColor = vec4(lit, 1.0);
  }
`;

const HALO_FRAGMENT = `
  varying vec3 vNormalW;
  varying vec3 vPos;
  varying vec3 vWorld;
  uniform vec3 uLight;
  uniform vec3 uHaze;
  void main() {
    vec3 view = normalize(cameraPosition - vWorld);
    float facing = max(-dot(normalize(vNormalW), view), 0.0);
    float glow = pow(max(smoothstep(0.0, 0.42, facing), 0.0), 2.6);
    float sun = smoothstep(-0.45, 0.7, dot(normalize(vNormalW), uLight));
    gl_FragColor = vec4(uHaze * glow * sun * 0.26, 1.0);
  }
`;

const RING_FRAGMENT = `
  varying vec3 vNormalW;
  varying vec3 vPos;
  varying vec3 vWorld;
  uniform sampler2D uNoise;
  uniform vec3 uTint;
  uniform vec3 uLight;
  uniform vec3 uCenter;
  uniform float uRadius;
  void main() {
    float r = length(vPos.xy);
    float t = (r - 1.32) / 0.98;
    float lanes = textureGrad(uNoise, vec2(t * 0.9, 0.31), vec2(0.004), vec2(0.0)).r;
    float fine = textureGrad(uNoise, vec2(t * 4.3, 0.77), vec2(0.004), vec2(0.0)).a;
    float density = smoothstep(0.18, 0.75, lanes * 0.75 + fine * 0.4);
    density *= smoothstep(0.0, 0.05, t) * (1.0 - smoothstep(0.86, 1.0, t));
    density *= 1.0 - (1.0 - smoothstep(0.0, 0.03, abs(t - 0.62))) * 0.92;
    vec3 rel = (vWorld - uCenter) / uRadius;
    float along = dot(rel, uLight);
    float miss = length(rel - uLight * along);
    float shadow = along < 0.0 ? smoothstep(0.93, 1.05, miss) : 1.0;
    vec3 color = uTint * (0.55 + fine * 0.5) * (0.02 + shadow * 0.2);
    gl_FragColor = vec4(color, density * 0.8);
  }
`;

export function createSky(scene, noise, lightDirection, themes) {
  const makeTarget = () =>
    new THREE.WebGLRenderTarget(4, 4, {
      type: THREE.HalfFloatType,
      depthBuffer: false,
    });
  let from = makeTarget();
  let to = makeTarget();
  let themeIndex = 0;
  let worldWidth = 1;
  let worldHeight = 1;

  const nebula = createPass(NEBULA_FRAGMENT, {
    uAspect: { value: 1 },
    uSeed: { value: 1 },
    uDeep: { value: new THREE.Color() },
    uMid: { value: new THREE.Color() },
    uHot: { value: new THREE.Color() },
  });

  const skyUniforms = {
    uFrom: { value: from.texture },
    uTo: { value: to.texture },
    uMix: { value: 1 },
    uShift: { value: new THREE.Vector2() },
    uSun: { value: new THREE.Vector2(0.24, 0.72) },
    uAspect: { value: 1 },
  };
  const backdrop = new THREE.Mesh(
    fullscreenTriangle(),
    new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERTEX,
      fragmentShader: SKY_FRAGMENT,
      uniforms: skyUniforms,
      depthTest: false,
      depthWrite: false,
    }),
  );
  backdrop.frustumCulled = false;
  backdrop.renderOrder = -100;
  scene.add(backdrop);

  const starCount = 180;
  const positions = [];
  const sizes = [];
  const colors = [];
  const twinkles = [];
  for (let i = 0; i < starCount; i++) {
    const depth = 0.22 + Math.random() * 0.78;
    positions.push(Math.random(), Math.random(), depth);
    sizes.push(4.5 + Math.pow(Math.random(), 4) * 26 * depth);
    const tint = new THREE.Color().setHSL(
      Math.random() < 0.7 ? 0.58 + Math.random() * 0.06 : 0.08,
      0.7,
      0.76,
    );
    colors.push(tint.r, tint.g, tint.b);
    twinkles.push(0.6 + Math.random() * 2, Math.random() * 7);
  }
  const starGeometry = new THREE.BufferGeometry();
  starGeometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(positions, 3),
  );
  starGeometry.setAttribute(
    "aSize",
    new THREE.Float32BufferAttribute(sizes, 1),
  );
  starGeometry.setAttribute(
    "aColor",
    new THREE.Float32BufferAttribute(colors, 3),
  );
  starGeometry.setAttribute(
    "aTwinkle",
    new THREE.Float32BufferAttribute(twinkles, 2),
  );
  const starUniforms = {
    uTime: { value: 0 },
    uPixels: { value: 1 },
    uStill: { value: 0 },
    uDrift: { value: new THREE.Vector2() },
    uSpan: { value: new THREE.Vector2(1, 1) },
  };
  const stars = new THREE.Points(
    starGeometry,
    new THREE.ShaderMaterial({
      vertexShader: STAR_VERTEX,
      fragmentShader: STAR_FRAGMENT,
      uniforms: starUniforms,
      blending: THREE.AdditiveBlending,
      depthTest: false,
      depthWrite: false,
    }),
  );
  stars.frustumCulled = false;
  stars.renderOrder = -99;
  scene.add(stars);

  const planetUniforms = {
    uNoise: { value: noise.texture },
    uLight: { value: lightDirection },
    uA: { value: new THREE.Color() },
    uB: { value: new THREE.Color() },
    uC: { value: new THREE.Color() },
    uHaze: { value: new THREE.Vector3() },
    uTime: { value: 0 },
  };
  const planet = new THREE.Group();
  const globe = new THREE.Mesh(
    new THREE.SphereGeometry(1, 96, 64),
    new THREE.ShaderMaterial({
      vertexShader: PLANET_VERTEX,
      fragmentShader: PLANET_FRAGMENT,
      uniforms: planetUniforms,
    }),
  );
  const halo = new THREE.Mesh(
    new THREE.SphereGeometry(1.09, 64, 48),
    new THREE.ShaderMaterial({
      vertexShader: PLANET_VERTEX,
      fragmentShader: HALO_FRAGMENT,
      uniforms: { uLight: planetUniforms.uLight, uHaze: planetUniforms.uHaze },
      side: THREE.BackSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      transparent: true,
    }),
  );
  const ringUniforms = {
    uNoise: { value: noise.texture },
    uTint: { value: new THREE.Color() },
    uLight: { value: lightDirection },
    uCenter: { value: planet.position },
    uRadius: { value: 1 },
  };
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(1.32, 2.3, 160, 1),
    new THREE.ShaderMaterial({
      vertexShader: PLANET_VERTEX,
      fragmentShader: RING_FRAGMENT,
      uniforms: ringUniforms,
      side: THREE.DoubleSide,
      transparent: true,
      depthWrite: false,
    }),
  );
  ring.rotation.x = Math.PI / 2;
  globe.renderOrder = -90;
  halo.renderOrder = -89;
  ring.renderOrder = -88;
  planet.add(globe, halo, ring);
  planet.rotation.set(0.42, 0, -0.36);
  scene.add(planet);

  const planetHome = new THREE.Vector3();
  let leanX = 0;

  function bake(renderer, target) {
    const theme = themes[themeIndex % themes.length];
    nebula.uniforms.uSeed.value = 1 + themeIndex * 1.13;
    nebula.uniforms.uDeep.value.setHex(theme.nebula[0]);
    nebula.uniforms.uMid.value.setHex(theme.nebula[1]);
    nebula.uniforms.uHot.value.setHex(theme.nebula[2]);
    nebula.render(renderer, target);
    renderer.setRenderTarget(null);
  }

  function paintPlanet() {
    const theme = themes[themeIndex % themes.length];
    planetUniforms.uA.value.setHex(theme.planet.a);
    planetUniforms.uB.value.setHex(theme.planet.b);
    planetUniforms.uC.value.setHex(theme.planet.c);
    planetUniforms.uHaze.value.fromArray(theme.planet.haze);
    ringUniforms.uTint.value.setHex(theme.ring);
    ring.visible = Boolean(theme.ringVisible);
    const [x, y, scale] = theme.place;
    const size = Math.min(worldWidth, worldHeight) * scale;
    planet.scale.setScalar(size);
    ringUniforms.uRadius.value = size;
    planetHome.set(worldWidth * x, worldHeight * y, -1200);
  }

  return {
    resize(renderer, width, height, pixels) {
      const aspect = width / height;
      const long = Math.min(2048, Math.max(width, height) * pixels);
      const w = Math.max(4, Math.round(aspect >= 1 ? long : long * aspect));
      const h = Math.max(4, Math.round(aspect >= 1 ? long / aspect : long));
      from.setSize(w, h);
      to.setSize(w, h);
      nebula.uniforms.uAspect.value = aspect;
      skyUniforms.uAspect.value = aspect;
      skyUniforms.uMix.value = 1;
      starUniforms.uSpan.value.set(width, height);
      starUniforms.uPixels.value = pixels;
      worldWidth = width;
      worldHeight = height;
      bake(renderer, to);
      paintPlanet();
    },
    setTheme(renderer, index) {
      const next = index % themes.length;
      if (next === themeIndex) return;
      themeIndex = next;
      [from, to] = [to, from];
      skyUniforms.uFrom.value = from.texture;
      skyUniforms.uTo.value = to.texture;
      skyUniforms.uMix.value = 0;
      bake(renderer, to);
      paintPlanet();
    },
    rebake(renderer) {
      bake(renderer, to);
      skyUniforms.uMix.value = 1;
    },
    update(time, dt, speedScale, playerOffsetX, still) {
      const fade = skyUniforms.uMix;
      fade.value = Math.min(1, fade.value + dt / 1.4);
      planetUniforms.uTime.value = time;
      starUniforms.uTime.value = time;
      starUniforms.uStill.value = still ? 1 : 0;
      if (!still) {
        const ease = 1 - Math.exp(-dt * 2.4);
        leanX += (playerOffsetX - leanX) * ease;
        starUniforms.uDrift.value.y -= dt * 115 * speedScale;
        starUniforms.uDrift.value.x = -leanX * 36;
      }
      skyUniforms.uShift.value.set(leanX * 0.016, 0);
      planet.position.copy(planetHome);
      planet.position.x -= leanX * 42;
      planet.position.y = planetHome.y;
    },
  };
}
