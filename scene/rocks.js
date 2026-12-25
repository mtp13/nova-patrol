import * as THREE from "../vendor/three.module.min.js";

const VARIANTS = 5;
const DETAIL = { big: 36, small: 18 };
const TEXTURE_SCALE = { big: 0.56, small: 0.34 };

export function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function createNoise3(random) {
  const perm = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [perm[i], perm[j]] = [perm[j], perm[i]];
  }
  const p = perm.concat(perm);
  const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
  const mix = (a, b, t) => a + (b - a) * t;
  const grad = (hash, x, y, z) => {
    const h = hash & 15;
    const u = h < 8 ? x : y;
    const v = h < 4 ? y : h === 12 || h === 14 ? x : z;
    return (h & 1 ? -u : u) + (h & 2 ? -v : v);
  };
  return (x, y, z) => {
    const fx = Math.floor(x);
    const fy = Math.floor(y);
    const fz = Math.floor(z);
    const X = fx & 255;
    const Y = fy & 255;
    const Z = fz & 255;
    x -= fx;
    y -= fy;
    z -= fz;
    const u = fade(x);
    const v = fade(y);
    const w = fade(z);
    const A = p[X] + Y;
    const B = p[X + 1] + Y;
    const AA = p[A] + Z;
    const AB = p[A + 1] + Z;
    const BA = p[B] + Z;
    const BB = p[B + 1] + Z;
    return mix(
      mix(
        mix(grad(p[AA], x, y, z), grad(p[BA], x - 1, y, z), u),
        mix(grad(p[AB], x, y - 1, z), grad(p[BB], x - 1, y - 1, z), u),
        v,
      ),
      mix(
        mix(grad(p[AA + 1], x, y, z - 1), grad(p[BA + 1], x - 1, y, z - 1), u),
        mix(
          grad(p[AB + 1], x, y - 1, z - 1),
          grad(p[BB + 1], x - 1, y - 1, z - 1),
          u,
        ),
        v,
      ),
      w,
    );
  };
}

function randomDirection(random) {
  return new THREE.Vector3(
    random() * 2 - 1,
    random() * 2 - 1,
    random() * 2 - 1,
  ).normalize();
}

function createSurface(seed) {
  const random = seededRandom(seed * 7919);
  const noise = createNoise3(random);
  const stretch = [
    0.84 + random() * 0.28,
    0.84 + random() * 0.28,
    0.84 + random() * 0.28,
  ];
  const craters = Array.from({ length: 20 }, (_, i) => ({
    direction: randomDirection(random),
    size: i < 3 ? 0.42 + random() * 0.2 : 0.1 + random() ** 2 * 0.26,
  }));
  const cuts = Array.from({ length: 5 }, () => ({
    direction: randomDirection(random),
    depth: 0.8 + random() * 0.12,
  }));

  return (x, y, z) => {
    let radius =
      1 +
      noise(x * 1.3, y * 1.3, z * 1.3) * 0.3 +
      noise(x * 2.7 + 5, y * 2.7, z * 2.7) * 0.15;
    for (const cut of cuts) {
      const d = x * cut.direction.x + y * cut.direction.y + z * cut.direction.z;
      if (d > 0.3) {
        const limit = cut.depth / d;
        const over = radius - limit;
        if (over > -0.05)
          radius -= ((over + 0.05) * (over + 0.05)) / (over + 0.15);
      }
    }
    let relief = 0;
    let frequency = 4.2;
    let amplitude = 0.05;
    for (let octave = 0; octave < 4; octave++) {
      const n = noise(x * frequency, y * frequency + octave * 9, z * frequency);
      relief += (0.45 - Math.abs(n) * 1.6) * amplitude;
      frequency *= 2.1;
      amplitude *= 0.5;
    }
    for (const crater of craters) {
      const dx = x - crater.direction.x;
      const dy = y - crater.direction.y;
      const dz = z - crater.direction.z;
      const t = Math.sqrt(dx * dx + dy * dy + dz * dz) / crater.size;
      if (t > 1.6) continue;
      const rim = Math.exp(-(((t - 1) / 0.2) ** 2)) * 0.075;
      const bowl = t < 1 ? (t * t - 1) * 0.24 : 0;
      relief += (rim + bowl) * crater.size;
    }
    const r = radius + relief;
    return [x * r * stretch[0], y * r * stretch[1], z * r * stretch[2], relief];
  };
}

const FACES = [
  (u, v) => [1, v, -u],
  (u, v) => [-1, v, u],
  (u, v) => [u, 1, -v],
  (u, v) => [u, -1, v],
  (u, v) => [u, v, 1],
  (u, v) => [-u, v, -1],
];

function buildRock(seed, detail) {
  const surface = createSurface(seed);
  const positions = [];
  const normals = [];
  const cavity = [];
  const index = [];
  const direction = new THREE.Vector3();
  const side = new THREE.Vector3();
  const up = new THREE.Vector3();
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const epsilon = 1.1 / detail;

  const sample = (offsetSide, offsetUp, target) => {
    const x = direction.x + side.x * offsetSide + up.x * offsetUp;
    const y = direction.y + side.y * offsetSide + up.y * offsetUp;
    const z = direction.z + side.z * offsetSide + up.z * offsetUp;
    const l = 1 / Math.hypot(x, y, z);
    const [px, py, pz] = surface(x * l, y * l, z * l);
    return target.set(px, py, pz);
  };

  for (const face of FACES) {
    const base = positions.length / 3;
    for (let j = 0; j <= detail; j++) {
      for (let i = 0; i <= detail; i++) {
        const u = Math.tan(((i / detail) * 2 - 1) * (Math.PI / 4));
        const v = Math.tan(((j / detail) * 2 - 1) * (Math.PI / 4));
        direction.set(...face(u, v)).normalize();
        const [x, y, z, relief] = surface(
          direction.x,
          direction.y,
          direction.z,
        );
        positions.push(x, y, z);
        side.set(0, 1, 0);
        if (Math.abs(direction.y) > 0.9) side.set(1, 0, 0);
        side.cross(direction).normalize();
        up.crossVectors(direction, side);
        sample(epsilon, 0, a).sub(sample(-epsilon, 0, b));
        const slope = a.clone();
        sample(0, epsilon, a).sub(sample(0, -epsilon, b));
        slope.cross(a).normalize();
        normals.push(slope.x, slope.y, slope.z);
        cavity.push(THREE.MathUtils.clamp(0.72 + relief * 6.5, 0.08, 1));
      }
    }
    const row = detail + 1;
    for (let j = 0; j < detail; j++) {
      for (let i = 0; i < detail; i++) {
        const k = base + j * row + i;
        index.push(k, k + 1, k + row, k + 1, k + row + 1, k + row);
      }
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(positions, 3),
  );
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute("cavity", new THREE.Float32BufferAttribute(cavity, 1));
  geometry.setIndex(index);
  geometry.computeBoundingSphere();
  return geometry;
}

function createRockMaterial(noise, shared, scale, freezeUniform) {
  const material = new THREE.MeshStandardMaterial({
    metalness: 0.04,
    envMapIntensity: 0.45,
  });
  material.customProgramCacheKey = () => `rock-${scale}`;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, shared, {
      uNoise: { value: noise.texture },
      uScale: { value: scale },
      uFreeze: freezeUniform,
    });
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
        attribute float cavity;
        varying vec3 vObjPos;
        varying vec3 vObjNormal;
        varying float vCavity;`,
      )
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        vObjPos = position;
        vObjNormal = normal;
        vCavity = cavity;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        uniform mat3 normalMatrix;
        uniform sampler2D uNoise;
        uniform float uScale;
        uniform vec3 uDark;
        uniform vec3 uLight;
        uniform vec3 uAccent;
        uniform float uAccentAmount;
        uniform vec3 uGlow;
        uniform vec2 uRoughness;
        uniform float uPulse;
        uniform float uFreeze;
        varying vec3 vObjPos;
        varying vec3 vObjNormal;
        varying float vCavity;`,
      )
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        vec3 objN = normalize(vObjNormal);
        vec3 w = pow(abs(objN), vec3(5.0));
        w /= max(w.x + w.y + w.z, 0.0001);
        vec4 tx = texture2D(uNoise, vObjPos.yz * uScale);
        vec4 ty = texture2D(uNoise, vObjPos.zx * uScale + 0.33);
        vec4 tz = texture2D(uNoise, vObjPos.xy * uScale + 0.67);
        vec4 broad = texture2D(uNoise, vObjPos.yz * uScale * 0.31) * w.x
          + texture2D(uNoise, vObjPos.zx * uScale * 0.31 + 0.4) * w.y
          + texture2D(uNoise, vObjPos.xy * uScale * 0.31 + 0.8) * w.z;
        float grain = tx.r * w.x + ty.r * w.y + tz.r * w.z;
        float blotch = tx.a * w.x + ty.a * w.y + tz.a * w.z;
        float shade = smoothstep(0.22, 0.82, grain * 0.55 + broad.a * 0.5);
        vec3 stone = mix(uDark, uLight, shade * (0.35 + 0.65 * vCavity));
        stone = mix(stone, uAccent, smoothstep(0.5, 0.68, blotch) * uAccentAmount);
        diffuseColor.rgb = stone * mix(0.3, 1.0, smoothstep(0.1, 0.75, vCavity));`,
      )
      .replace(
        "#include <roughnessmap_fragment>",
        `#include <roughnessmap_fragment>
        roughnessFactor = mix(uRoughness.x, uRoughness.y, smoothstep(0.3, 0.8, grain));`,
      )
      .replace(
        "#include <normal_fragment_maps>",
        `#include <normal_fragment_maps>
        vec3 bump = vec3(0.0, tx.g - 0.5, tx.b - 0.5) * w.x
          + vec3(ty.b - 0.5, 0.0, ty.g - 0.5) * w.y
          + vec3(tz.g - 0.5, tz.b - 0.5, 0.0) * w.z;
        normal = normalize(normalMatrix * normalize(objN - bump * 1.7));`,
      )
      .replace(
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>
        float vein = 1.0 - smoothstep(0.0, 0.03, abs(broad.r - 0.42 + (blotch - 0.5) * 0.12));
        float pit = 1.0 - smoothstep(0.12, 0.5, vCavity);
        totalEmissiveRadiance += uGlow * (vein * vein + pit * 0.2)
          * (0.45 + 0.75 * blotch) * uPulse;
        if (uFreeze > 0.001) {
          float iceRim = pow(max(1.0 - clamp(abs(dot(normalize(normal), normalize(vViewPosition))), 0.0, 1.0), 0.0), 2.1);
          totalEmissiveRadiance += vec3(0.28, 0.95, 1.65) * (0.12 + iceRim * 1.1) * uFreeze;
        }`,
      );
  };
  return material;
}

export function createRocks(
  scene,
  noise,
  themes,
  freezeUniform,
  hitFlashMaterial,
) {
  const shared = {
    uDark: { value: new THREE.Color() },
    uLight: { value: new THREE.Color() },
    uAccent: { value: new THREE.Color() },
    uAccentAmount: { value: 0.5 },
    uGlow: { value: new THREE.Vector3() },
    uRoughness: { value: new THREE.Vector2() },
    uPulse: { value: 1 },
  };
  const geometries = {};
  const materials = {};
  const pools = {};
  for (const tier of Object.keys(DETAIL)) {
    geometries[tier] = Array.from({ length: VARIANTS }, (_, i) =>
      buildRock(i + 1, DETAIL[tier]),
    );
    materials[tier] = createRockMaterial(
      noise,
      shared,
      TEXTURE_SCALE[tier],
      freezeUniform,
    );
    pools[tier] = geometries[tier].map(() => ({ meshes: [], used: 0 }));
  }
  const motion = new WeakMap();
  const turn = new THREE.Quaternion();

  function place(tier, variant, x, y, radius, orientation, flashing) {
    const pool = pools[tier][variant];
    let mesh = pool.meshes[pool.used];
    if (!mesh) {
      mesh = new THREE.Mesh(geometries[tier][variant], materials[tier]);
      pool.meshes.push(mesh);
      scene.add(mesh);
    }
    pool.used += 1;
    mesh.visible = true;
    mesh.material = flashing ? hitFlashMaterial : materials[tier];
    mesh.position.set(x, y, 0);
    mesh.scale.setScalar(radius);
    mesh.quaternion.copy(orientation);
  }

  return {
    setTheme(index) {
      const { rock } = themes[index % themes.length];
      shared.uDark.value.setHex(rock.dark);
      shared.uLight.value.setHex(rock.light);
      shared.uAccent.value.setHex(rock.accent);
      shared.uAccentAmount.value = rock.accentAmount;
      shared.uGlow.value.fromArray(rock.glow);
      shared.uRoughness.value.fromArray(rock.roughness);
    },
    update(rocks, toX, toY, time, dt, still) {
      shared.uPulse.value = still ? 1 : 0.85 + 0.25 * Math.sin(time * 1.7);
      for (const tier of Object.keys(pools)) {
        for (const pool of pools[tier]) pool.used = 0;
      }
      for (const rock of rocks) {
        let spin = motion.get(rock);
        if (!spin) {
          spin = {
            axis: randomDirection(Math.random),
            orientation: new THREE.Quaternion().random(),
            variant: Math.floor(Math.random() * VARIANTS),
          };
          motion.set(rock, spin);
        }
        if (!still && dt > 0) {
          turn.setFromAxisAngle(spin.axis, (rock.spin || 1) * dt);
          spin.orientation.premultiply(turn);
        }
        place(
          rock.big ? "big" : "small",
          spin.variant,
          toX(rock.x),
          toY(rock.y),
          rock.r * 1.04,
          spin.orientation,
          rock.flash > 0,
        );
      }
      for (const tier of Object.keys(pools)) {
        for (const pool of pools[tier]) {
          for (let i = pool.used; i < pool.meshes.length; i++) {
            pool.meshes[i].visible = false;
          }
        }
      }
    },
  };
}
