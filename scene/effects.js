import * as THREE from "../vendor/three.module.min.js";
import { seededRandom } from "./rocks.js";

const CAPACITY = 1100;
const CHUNKS = 180;
const MAX_RINGS = 8;
const KIND = { glow: 0, smoke: 1, spark: 2, fire: 3 };

const SPRITE_VERTEX = `
  attribute vec3 iPosition;
  attribute vec4 iShape;
  attribute vec4 iColor;
  attribute vec3 iInfo;
  varying vec2 vUv;
  varying vec4 vColor;
  varying vec3 vInfo;
  void main() {
    vUv = uv;
    vColor = iColor;
    vInfo = iInfo;
    vec2 p = position.xy * iShape.xy;
    float c = cos(iShape.z);
    float s = sin(iShape.z);
    vec3 world = iPosition + vec3(p.x * c - p.y * s, p.x * s + p.y * c, 0.0);
    gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
  }
`;

const SPRITE_FRAGMENT = `
  varying vec2 vUv;
  varying vec4 vColor;
  varying vec3 vInfo;
  uniform sampler2D uNoise;
  void main() {
    vec2 p = vUv * 2.0 - 1.0;
    float r = length(p);
    float kind = vInfo.x;
    float age = vInfo.y;
    float seed = vInfo.z;
    vec3 color = vec3(0.0);
    float cover = 0.0;
    if (kind < 0.5) {
      float g = exp(-r * r * 5.0) * (1.0 - smoothstep(0.6, 1.0, r));
      color = vColor.rgb * g * vColor.a;
    } else if (kind < 1.5) {
      vec4 n = texture2D(uNoise, p * 0.2 + seed + age * 0.05);
      vec4 m = texture2D(uNoise, p * 0.09 - seed);
      float density = 1.0 - smoothstep(0.1, 1.0, r + (n.r - 0.5) * 0.9 + (m.a - 0.5) * 0.7);
      density *= smoothstep(age * 0.75 - 0.1, age * 0.75 + 0.4, n.a * 0.6 + m.r * 0.55);
      float lit = clamp(0.62 + (n.g - 0.5) * -1.3 + (n.b - 0.5) * 1.3 + dot(p, vec2(-0.3, 0.28)), 0.12, 1.5);
      cover = density * vColor.a;
      color = vColor.rgb * lit * cover;
    } else if (kind < 2.5) {
      float body = exp(-p.y * p.y * 7.0) * (1.0 - smoothstep(0.1, 1.0, abs(p.y)));
      float taper = smoothstep(-1.0, 0.75, p.x) * (1.0 - smoothstep(0.8, 1.0, p.x));
      color = vColor.rgb * body * taper * vColor.a;
    } else {
      vec4 n = texture2D(uNoise, p * 0.17 + seed);
      vec4 m = texture2D(uNoise, p * 0.34 - seed - age * 0.12);
      float shape = 1.0 - r + (n.a - 0.5) * 1.1 + (m.r - 0.5) * 0.6;
      float heat = clamp(shape * 1.7 - age * 1.55, 0.0, 1.0);
      vec3 flame = mix(vec3(1.4, 0.13, 0.015), vec3(5.0, 1.5, 0.22), smoothstep(0.1, 0.5, heat));
      flame = mix(flame, vec3(9.0, 6.2, 3.4), smoothstep(0.5, 1.0, heat));
      float edge = 1.0 - smoothstep(0.75, 1.0, r);
      cover = smoothstep(0.0, 0.25, shape - age * 0.45) * edge * vColor.a * (1.0 - age);
      color = flame * smoothstep(0.02, 0.25, heat) * edge * vColor.a * vColor.rgb;
    }
    gl_FragColor = vec4(color, cover);
  }
`;

const RING_VERTEX = `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const RING_FRAGMENT = `
  varying vec2 vUv;
  uniform sampler2D uNoise;
  uniform vec3 uColor;
  uniform float uAge;
  uniform float uThickness;
  uniform float uPower;
  void main() {
    vec2 p = vUv * 2.0 - 1.0;
    float r = length(p);
    float angle = atan(p.y, p.x);
    float n = texture2D(uNoise, vec2(angle * 0.35 + uAge * 0.2, r * 0.6 - uAge * 0.4)).r;
    float front = mix(0.06, 0.92, 1.0 - pow(max(1.0 - uAge, 0.0), 2.2));
    float d = abs(r - front + (n - 0.5) * uThickness * 0.45);
    float band = exp(-d * d / max(uThickness * uThickness * 0.42, 0.00018));
    float inner = smoothstep(front - uThickness * 2.2, front, r) * (1.0 - smoothstep(front, front + uThickness * 0.4, r)) * 0.14;
    float fade = pow(max(1.0 - uAge, 0.0), 1.4) * (1.0 - smoothstep(0.88, 1.0, r));
    vec3 col = uColor * (band * 1.4 + inner) * fade * uPower;
    gl_FragColor = vec4(col, 1.0);
  }
`;

const range = (low, high) => low + Math.random() * (high - low);
const hexRgb = (hex) => {
  const c = new THREE.Color(hex);
  return [c.r, c.g, c.b];
};

export function createEffects(scene, noise, post, toX, toY) {
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(
      [-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0],
      3,
    ),
  );
  geometry.setAttribute(
    "uv",
    new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2),
  );
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  const attribute = (name, size) => {
    const buffer = new THREE.InstancedBufferAttribute(
      new Float32Array(CAPACITY * size),
      size,
    );
    buffer.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute(name, buffer);
    return buffer;
  };
  const iPosition = attribute("iPosition", 3);
  const iShape = attribute("iShape", 4);
  const iColor = attribute("iColor", 4);
  const iInfo = attribute("iInfo", 3);
  const sprites = new THREE.Mesh(
    geometry,
    new THREE.ShaderMaterial({
      vertexShader: SPRITE_VERTEX,
      fragmentShader: SPRITE_FRAGMENT,
      uniforms: { uNoise: { value: noise.texture } },
      transparent: true,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
    }),
  );
  sprites.frustumCulled = false;
  sprites.renderOrder = 10;
  scene.add(sprites);

  const ringGeo = new THREE.PlaneGeometry(2, 2);
  const ringSlots = Array.from({ length: MAX_RINGS }, () => {
    const uniforms = {
      uNoise: { value: noise.texture },
      uColor: { value: new THREE.Color(1, 1, 1) },
      uAge: { value: 1 },
      uThickness: { value: 0.08 },
      uPower: { value: 1 },
    };
    const mesh = new THREE.Mesh(
      ringGeo,
      new THREE.ShaderMaterial({
        vertexShader: RING_VERTEX,
        fragmentShader: RING_FRAGMENT,
        uniforms,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    mesh.visible = false;
    mesh.renderOrder = 12;
    scene.add(mesh);
    return { mesh, uniforms, age: 1, duration: 1 };
  });
  let nextRing = 0;

  const random = seededRandom(5);
  const shard = new THREE.IcosahedronGeometry(1, 1);
  const vertices = shard.getAttribute("position");
  const jitter = new Map();
  for (let i = 0; i < vertices.count; i++) {
    const key = [vertices.getX(i), vertices.getY(i), vertices.getZ(i)]
      .map((v) => v.toFixed(3))
      .join();
    if (!jitter.has(key)) jitter.set(key, 0.6 + random() * 0.65);
    const k = jitter.get(key);
    vertices.setXYZ(
      i,
      vertices.getX(i) * k * 1.2,
      vertices.getY(i) * k,
      vertices.getZ(i) * k * 0.8,
    );
  }
  shard.computeVertexNormals();
  const chunkMesh = new THREE.InstancedMesh(
    shard,
    new THREE.MeshStandardMaterial({ roughness: 0.48, metalness: 0.62 }),
    CHUNKS,
  );
  chunkMesh.frustumCulled = false;
  chunkMesh.count = 0;
  chunkMesh.setColorAt(0, new THREE.Color(1, 1, 1));
  scene.add(chunkMesh);

  const lights = Array.from({ length: 4 }, () => {
    const light = new THREE.PointLight(0xffffff, 0, 520, 1.5);
    scene.add(light);
    return { light, age: 1, duration: 1, power: 0 };
  });
  let nextLight = 0;

  let particles = [];
  let chunks = [];
  const matrix = new THREE.Matrix4();
  const quaternion = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  const position = new THREE.Vector3();

  function emit(options) {
    if (particles.length >= CAPACITY) return;
    particles.push({
      kind: KIND.glow,
      z: 14,
      vx: 0,
      vy: 0,
      drag: 0,
      age: 0,
      size: 10,
      grow: 0,
      angle: Math.random() * 7,
      turn: 0,
      color: [1, 1, 1],
      alpha: 1,
      seed: Math.random(),
      delay: 0,
      ...options,
    });
  }

  function spawnRing(gx, gy, radius, color, thickness, duration, power = 1.4) {
    const slot = ringSlots[nextRing];
    nextRing = (nextRing + 1) % ringSlots.length;
    slot.mesh.position.set(toX(gx), toY(gy), 24);
    slot.mesh.scale.setScalar(radius);
    slot.mesh.visible = true;
    slot.uniforms.uColor.value.setRGB(...color);
    slot.uniforms.uAge.value = 0;
    slot.uniforms.uThickness.value = thickness;
    slot.uniforms.uPower.value = power;
    slot.age = 0;
    slot.duration = duration;
  }

  function flashLight(x, y, color, power, duration) {
    const slot = lights[nextLight];
    nextLight = (nextLight + 1) % lights.length;
    slot.light.position.set(x, y, 58);
    slot.light.color.setRGB(...color);
    Object.assign(slot, { age: 0, duration, power });
  }

  function sparks(x, y, count, speed, color, life) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = speed * (0.25 + Math.random() ** 1.5);
      emit({
        kind: KIND.spark,
        x,
        y,
        vx: Math.cos(a) * v,
        vy: Math.sin(a) * v,
        drag: 1.7,
        life: life * range(0.5, 1.25),
        size: range(1.8, 3.6),
        color,
      });
    }
  }

  function dust(x, y, count, radius, tint, spread, life) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = Math.random() * spread;
      const light = range(0.5, 1);
      emit({
        kind: KIND.smoke,
        x: x + Math.cos(a) * radius * 0.35 * Math.random(),
        y: y + Math.sin(a) * radius * 0.35 * Math.random(),
        z: range(4, 22),
        vx: Math.cos(a) * v,
        vy: Math.sin(a) * v,
        drag: 1.9,
        life: life * range(0.6, 1.2),
        size: radius * range(0.9, 1.6),
        grow: radius * range(0.8, 1.8),
        turn: range(-0.5, 0.5),
        color: tint.map((c) => c * light),
        alpha: 0.48,
      });
    }
  }

  function debris(x, y, count, radius, speed, color, drift = { x: 0, y: 0 }) {
    for (let i = 0; i < count && chunks.length < CHUNKS; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = speed * range(0.3, 1.15);
      chunks.push({
        x: x + Math.cos(a) * radius * 0.4,
        y: y + Math.sin(a) * radius * 0.4,
        z: range(-radius, radius) * 0.4,
        vx: Math.cos(a) * v + drift.x,
        vy: Math.sin(a) * v + drift.y,
        vz: range(-60, 100),
        size: radius * range(0.06, 0.19),
        axis: new THREE.Vector3(
          Math.random() - 0.5,
          Math.random() - 0.5,
          Math.random() - 0.5,
        ).normalize(),
        angle: Math.random() * 7,
        spin: range(-9, 9),
        age: 0,
        life: range(0.65, 1.6),
        color,
      });
    }
  }

  function fireball(x, y, size, count = 10, tint = [1, 1, 1], delayBase = 0) {
    emit({
      x,
      y,
      z: 28,
      life: 0.16,
      size: size * 5.2,
      color: [7, 5.8, 4.6],
      delay: delayBase,
    });
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = Math.random() * size * 2.4;
      emit({
        kind: KIND.fire,
        x: x + Math.cos(a) * size * 0.3,
        y: y + Math.sin(a) * size * 0.3,
        z: range(8, 26),
        vx: Math.cos(a) * v,
        vy: Math.sin(a) * v,
        drag: 2.5,
        life: range(0.4, 0.9),
        size: size * range(1.1, 2.0),
        grow: size * 1.2,
        turn: range(-1, 1),
        color: tint,
        delay: delayBase + Math.random() * 0.12,
      });
    }
    dust(
      x,
      y,
      Math.round(count * 0.6),
      size * 0.9,
      [0.16, 0.15, 0.18],
      size * 1.9,
      1.35,
    );
  }

  return {
    enemyExplode(gx, gy, colorHex, radius, reduced) {
      const x = toX(gx);
      const y = toY(gy);
      const rgb = hexRgb(colorHex);
      const share = reduced ? 0.3 : 1;
      const sparkColor = rgb.map((c) => 0.9 + c * 5.4);
      if (!reduced) {
        fireball(
          x,
          y,
          radius * 1.05,
          Math.min(12, Math.round(5 + radius * 0.3)),
        );
        if (radius >= 16) {
          post.shockwave(gx, gy, radius * 3.8, radius * 0.24, 0.45);
          spawnRing(
            gx,
            gy,
            radius * 3.2,
            rgb.map((c) => 0.6 + c * 2.2),
            0.11,
            0.42,
            1.05,
          );
        }
      } else {
        dust(
          x,
          y,
          4,
          radius,
          rgb.map((c) => c * 0.55),
          radius * 1.3,
          0.8,
        );
      }
      flashLight(
        x,
        y,
        rgb.map((c) => 0.35 + c * 0.65),
        radius * 120 * share,
        0.38,
      );
      sparks(
        x,
        y,
        Math.round((12 + radius * 0.65) * share),
        200 + radius * 5,
        sparkColor,
        0.65,
      );
      debris(
        x,
        y,
        Math.round((6 + radius * 0.35) * share),
        radius,
        80 + radius * 3.2,
        rgb.map((c) => 0.25 + c * 0.7),
      );
    },
    bossExplode(gx, gy, colorHex, reduced) {
      const x = toX(gx);
      const y = toY(gy);
      const rgb = hexRgb(colorHex);
      if (reduced) {
        sparks(x, y, 16, 220, [6, 3.2, 1.2], 0.8);
        dust(x, y, 8, 52, [0.4, 0.28, 0.28], 100, 1.2);
        return;
      }
      fireball(x, y, 46, 18, [1, 1, 1], 0);
      fireball(x - 36, y - 16, 28, 10, [1.0, 0.85, 0.7], 0.14);
      fireball(x + 38, y + 18, 30, 10, [1.0, 0.75, 0.8], 0.28);
      fireball(x + 12, y - 28, 34, 12, [1.0, 0.9, 0.7], 0.42);
      sparks(x, y, 90, 520, [7.2, 4.2, 1.5], 1.15);
      sparks(
        x,
        y,
        45,
        420,
        rgb.map((c) => 1.5 + c * 6.5),
        1.0,
      );
      debris(x, y, 44, 58, 250, [0.48, 0.52, 0.62]);
      debris(
        x,
        y,
        22,
        46,
        210,
        rgb.map((c) => 0.35 + c * 0.7),
      );
      flashLight(x, y, [1, 0.72, 0.4], 7500, 1.0);
      spawnRing(gx, gy, 290, [1.8, 0.95, 0.28], 0.05, 0.85, 1.15);
      spawnRing(
        gx,
        gy,
        220,
        rgb.map((c) => 0.3 + c * 1.4),
        0.06,
        0.65,
        1.0,
      );
      post.shockwave(gx, gy, 420, 26, 0.9);
    },
    rockBreak(rock, theme, reduced) {
      const x = toX(rock.x);
      const y = toY(rock.y);
      const radius = rock.r;
      const share = reduced ? 0.3 : 1;
      const { dust: tint, glow } = theme.rock;
      const hot = glow[0] + glow[2] > 0.8;
      const sparkColor = hot ? glow.map((c) => c * 1.6 + 0.4) : [5, 3.2, 1.6];
      if (!reduced) {
        emit({
          x,
          y,
          z: 24,
          life: 0.13,
          size: radius * 4,
          color: [4, 3.2, 2.4],
        });
        post.shockwave(rock.x, rock.y, radius * 3.2, radius * 0.18, 0.45);
      }
      flashLight(x, y, hot ? glow : [1, 0.78, 0.5], radius * 85 * share, 0.35);
      sparks(
        x,
        y,
        Math.round((8 + radius * 0.5) * share),
        190 + radius * 4,
        sparkColor,
        0.55,
      );
      dust(
        x,
        y,
        Math.round((4 + radius * 0.2) * share),
        radius,
        tint.map((c) => c * 0.58),
        radius * 1.8,
        1.1,
      );
      debris(
        x,
        y,
        Math.round((5 + radius * 0.4) * share),
        radius,
        70 + radius * 2.5,
        tint.map((c) => c * 0.82),
        { x: (rock.vx || 0) * 0.5, y: -(rock.vy || 0) * 0.5 },
      );
    },
    playerExplode(gx, gy, fatal, reduced) {
      const x = toX(gx);
      const y = toY(gy);
      if (reduced) {
        sparks(x, y, 8, 180, [1.5, 4.5, 6.5], 0.55);
        return;
      }
      fireball(x, y, fatal ? 32 : 20, fatal ? 14 : 8);
      sparks(x, y, fatal ? 52 : 28, fatal ? 460 : 320, [1.5, 5.2, 7.6], 0.9);
      debris(x, y, fatal ? 28 : 14, 24, 210, [0.7, 0.82, 0.95]);
      flashLight(x, y, [0.45, 0.82, 1], fatal ? 5500 : 3200, 0.6);
      spawnRing(gx, gy, fatal ? 170 : 105, [0.4, 1.35, 2.2], 0.06, 0.55, 1.1);
      post.shockwave(gx, gy, fatal ? 240 : 150, fatal ? 20 : 12, 0.6);
    },
    hitSpark(gx, gy, colorHex, mega, reduced) {
      const x = toX(gx);
      const y = toY(gy);
      if (mega) {
        sparks(x, y, reduced ? 3 : 10, 220, [4.2, 1.4, 6.2], 0.34);
        emit({ x, y, z: 20, life: 0.1, size: 32, color: [2.2, 0.75, 3.8] });
        flashLight(x, y, [0.85, 0.35, 1], 1800, 0.16);
      } else {
        sparks(
          x,
          y,
          reduced ? 2 : 5,
          140,
          colorHex
            ? hexRgb(colorHex).map((c) => 1.5 + c * 4.5)
            : [5.5, 5.8, 7.0],
          0.2,
        );
        emit({ x, y, z: 18, life: 0.06, size: 18, color: [3.5, 4.5, 6.2] });
      }
    },
    muzzle(gx, gy, color = [0.9, 2.8, 5.4], size = 24) {
      emit({
        x: toX(gx),
        y: toY(gy),
        z: 14,
        life: 0.065,
        size,
        color,
      });
    },
    exhaust(gx, gy) {
      for (const ox of [-5.8, 5.8]) {
        const v = range(80, 160);
        emit({
          x: toX(gx) + ox,
          y: toY(gy) - 22,
          z: -2,
          vx: range(-14, 14),
          vy: -v,
          drag: 2.2,
          life: range(0.2, 0.42),
          size: range(4, 7.5),
          grow: 10,
          color: [0.35, 0.55, 0.95],
          alpha: 0.42,
        });
      }
    },
    carrierLaunch(gx, gy, reduced) {
      const x = toX(gx);
      const y = toY(gy);
      emit({ x, y, z: 22, life: 0.22, size: 52, color: [5.5, 3.8, 0.9] });
      sparks(x, y, reduced ? 4 : 12, 160, [6.2, 4.5, 1.1], 0.4);
    },
    powerupPulse(gx, gy, colorHex, reduced) {
      const x = toX(gx);
      const y = toY(gy);
      const rgb = hexRgb(colorHex);
      emit({
        x,
        y,
        z: 22,
        life: 0.32,
        size: 42,
        grow: 90,
        color: rgb.map((c) => c * 2.5),
      });
      flashLight(x, y, rgb, reduced ? 1200 : 3200, 0.35);
      sparks(
        x,
        y,
        reduced ? 5 : 22,
        230,
        rgb.map((c) => 0.9 + c * 3.8),
        0.52,
      );
      if (!reduced) {
        spawnRing(
          gx,
          gy,
          95,
          rgb.map((c) => 0.4 + c * 1.9),
          0.07,
          0.42,
          1.1,
        );
      }
    },
    shieldBreak(gx, gy, reduced) {
      const x = toX(gx);
      const y = toY(gy);
      flashLight(x, y, [0.2, 1, 0.65], 3600, 0.42);
      sparks(x, y, reduced ? 8 : 34, 290, [0.5, 4.2, 2.6], 0.62);
      if (!reduced) {
        spawnRing(gx, gy, 125, [0.25, 1.9, 1.2], 0.06, 0.48, 1.15);
        post.shockwave(gx, gy, 170, 12, 0.45);
      }
    },
    bombBlast(gx, gy, width, height, reduced) {
      const x = toX(gx);
      const y = toY(gy);
      const reach = Math.hypot(width, height);
      flashLight(x, y, [1, 0.8, 0.42], 6500, 0.72);
      if (reduced) {
        sparks(x, y, 20, 260, [4.8, 3.1, 0.9], 0.7);
        return;
      }
      emit({
        x,
        y,
        z: 32,
        life: 0.2,
        size: 80,
        grow: 140,
        color: [2.8, 1.8, 0.6],
      });
      spawnRing(gx, gy, reach * 0.9, [2.1, 0.95, 0.2], 0.036, 0.78, 1.1);
      spawnRing(gx, gy, reach * 0.58, [2.6, 1.9, 0.7], 0.028, 0.56, 1.0);
      sparks(x, y, 90, 680, [4.8, 2.8, 0.7], 0.92);
      sparks(x, y, 40, 540, [5.4, 1.3, 0.5], 0.78);
      post.shockwave(gx, gy, reach * 0.86, 26, 0.8);
    },
    freezeBurst(gx, gy, width, height, reduced) {
      const x = toX(gx);
      const y = toY(gy);
      const reach = Math.hypot(width, height);
      flashLight(x, y, [0.35, 0.85, 1], 4800, 0.58);
      if (reduced) {
        sparks(x, y, 16, 220, [1.0, 3.6, 5.4], 0.7);
        return;
      }
      emit({
        x,
        y,
        z: 30,
        life: 0.18,
        size: 72,
        grow: 130,
        color: [0.5, 1.7, 2.9],
      });
      spawnRing(gx, gy, reach * 0.9, [0.35, 1.55, 2.6], 0.036, 0.84, 1.05);
      spawnRing(gx, gy, reach * 0.62, [1.0, 2.2, 2.9], 0.028, 0.62, 0.95);
      sparks(x, y, 64, 560, [1.0, 4.0, 5.8], 0.92);
      post.shockwave(gx, gy, reach * 0.85, 20, 0.72);
    },
    megaTrail(gx, gy) {
      if (Math.random() > 0.6) return;
      emit({
        kind: KIND.spark,
        x: toX(gx) + range(-6, 6),
        y: toY(gy) + range(-14, 14),
        z: 18,
        vx: range(-55, 55),
        vy: range(-80, -20),
        drag: 2.0,
        life: range(0.16, 0.3),
        size: range(1.6, 2.8),
        color: [5.4, 1.8, 8.6],
      });
    },
    freezeMotes(width, height, dt, reduced) {
      if (reduced || dt <= 0) return;
      if (Math.random() > Math.min(1, dt * 36)) return;
      emit({
        kind: KIND.glow,
        x: toX(range(0, width)),
        y: toY(range(0, height)),
        z: range(6, 26),
        vx: range(-12, 12),
        vy: range(-24, -8),
        drag: 0.3,
        life: range(0.8, 1.6),
        size: range(4, 10),
        color: [1.5, 4.8, 7.6],
        alpha: 0.65,
      });
    },
    bossDamageSmoke(boss, dt, reduced) {
      if (reduced || dt <= 0 || boss.hp >= boss.maxHp / 2) return;
      if (Math.random() > Math.min(1, dt * 22)) return;
      const ox = range(-38, 38);
      const oy = range(-20, 20);
      emit({
        kind: KIND.smoke,
        x: toX(boss.x + ox),
        y: toY(boss.y + oy),
        z: 16,
        vx: range(-22, 22),
        vy: range(15, 45),
        drag: 1.5,
        life: range(0.5, 0.9),
        size: range(12, 22),
        grow: 18,
        color: [0.22, 0.12, 0.14],
        alpha: 0.55,
      });
      if (Math.random() < 0.55) {
        sparks(
          toX(boss.x + ox),
          toY(boss.y + oy),
          2,
          180,
          [8.2, 1.4, 0.6],
          0.35,
        );
      }
    },
    update(dt) {
      let count = 0;
      const next = [];
      for (const p of particles) {
        if (p.delay > 0) {
          p.delay -= dt;
          next.push(p);
          continue;
        }
        p.age += dt / p.life;
        if (p.age >= 1) continue;
        next.push(p);
        const slow = Math.exp(-p.drag * dt);
        p.vx *= slow;
        p.vy *= slow;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.size += p.grow * dt * (1 - p.age);
        p.angle += p.turn * dt;
        const speed = Math.hypot(p.vx, p.vy);
        const isSpark = p.kind === KIND.spark;
        const long = isSpark ? p.size * 2 + speed * 0.06 : p.size;
        const fade =
          p.kind === KIND.fire
            ? 1
            : p.kind === KIND.smoke
              ? (1 - p.age) * Math.min(1, p.age * 9)
              : (1 - p.age) ** 1.5;
        iPosition.setXYZ(count, p.x, p.y, p.z);
        iShape.setXYZW(
          count,
          long,
          p.size,
          isSpark ? Math.atan2(p.vy, p.vx) : p.angle,
          0,
        );
        iColor.setXYZW(count, ...p.color, p.alpha * fade);
        iInfo.setXYZ(count, p.kind, p.age, p.seed);
        count += 1;
      }
      particles = next;
      geometry.instanceCount = count;
      for (const buffer of [iPosition, iShape, iColor, iInfo]) {
        buffer.needsUpdate = true;
      }

      for (const slot of ringSlots) {
        if (slot.age >= 1) continue;
        slot.age = Math.min(1, slot.age + dt / slot.duration);
        slot.uniforms.uAge.value = slot.age;
        if (slot.age >= 1) slot.mesh.visible = false;
      }

      chunks = chunks.filter((c) => (c.age += dt / c.life) < 1);
      const tint = new THREE.Color();
      chunks.forEach((c, i) => {
        c.x += c.vx * dt;
        c.y += c.vy * dt;
        c.z += c.vz * dt;
        c.angle += c.spin * dt;
        const shrink = Math.min(1, (1 - c.age) * 3);
        matrix.compose(
          position.set(c.x, c.y, c.z),
          quaternion.setFromAxisAngle(c.axis, c.angle),
          scale.setScalar(c.size * shrink),
        );
        chunkMesh.setMatrixAt(i, matrix);
        chunkMesh.setColorAt(i, tint.setRGB(...c.color));
      });
      chunkMesh.count = chunks.length;
      chunkMesh.instanceMatrix.needsUpdate = true;
      if (chunkMesh.instanceColor) chunkMesh.instanceColor.needsUpdate = true;

      for (const slot of lights) {
        slot.age = Math.min(1, slot.age + dt / slot.duration);
        slot.light.intensity = slot.power * (1 - slot.age) ** 2;
      }
    },
  };
}
