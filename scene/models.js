import * as THREE from "../vendor/three.module.min.js";
import { seededRandom } from "./rocks.js";

function canvasTexture(width, height, draw, color = true) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  draw(canvas.getContext("2d"), width, height);
  const texture = new THREE.CanvasTexture(canvas);
  if (color) texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = 8;
  return texture;
}

function drawPanels(base, line, spread, seed = 42) {
  return (ctx, width, height) => {
    const random = seededRandom(seed);
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, width, height);
    for (let i = 0; i < 95; i++) {
      const w = 20 + random() * 90;
      const h = 14 + random() * 60;
      const tone = Math.floor(random() * 255);
      ctx.fillStyle = `rgba(${tone}, ${tone}, ${tone}, ${spread * random()})`;
      ctx.fillRect(random() * width, random() * height, w, h);
    }
    ctx.strokeStyle = line;
    ctx.lineWidth = 2;
    for (let i = 0; i < 28; i++) {
      const x = Math.round(random() * width);
      const y = Math.round(random() * height);
      ctx.strokeRect(x, y, 30 + random() * 110, 20 + random() * 80);
    }
    ctx.fillStyle = line;
    for (let i = 0; i < 180; i++) {
      ctx.fillRect(random() * width, random() * height, 2, 2);
    }
  };
}

function applyFreeze(material, freezeUniform) {
  material.customProgramCacheKey = () => "pbr-freeze";
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uFreeze = freezeUniform;
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        uniform float uFreeze;`,
      )
      .replace(
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>
        if (uFreeze > 0.001) {
          float iceRim = pow(max(1.0 - clamp(abs(dot(normalize(normal), normalize(vViewPosition))), 0.0, 1.0), 0.0), 2.1);
          totalEmissiveRadiance += vec3(0.28, 0.98, 1.75) * (0.14 + iceRim * 1.35) * uFreeze;
        }`,
      );
  };
  return material;
}

function setFlash(root, flashing, flashMat) {
  root.traverse((obj) => {
    if (!obj.isMesh) return;
    if (obj.userData.noFlash) return;
    if (obj.userData.baseMat === undefined) obj.userData.baseMat = obj.material;
    const next = flashing ? flashMat : obj.userData.baseMat;
    if (obj.material !== next) obj.material = next;
  });
}

function shapeFrom(points) {
  const shape = new THREE.Shape();
  points.forEach(([x, y], i) =>
    i === 0 ? shape.moveTo(x, y) : shape.lineTo(x, y),
  );
  shape.closePath();
  return shape;
}

function extrude(points, depth, bevel = 0.25) {
  const geometry = new THREE.ExtrudeGeometry(shapeFrom(points), {
    depth,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 2,
  });
  geometry.translate(0, 0, -depth / 2);
  return geometry;
}

function latheUp(profile, segments = 32, squashZ = 1) {
  const geometry = new THREE.LatheGeometry(
    profile.map(([y, r]) => new THREE.Vector2(r, y)),
    segments,
  );
  geometry.scale(1, 1, squashZ);
  return geometry;
}

function mirrorX(parent, mesh) {
  const other = new THREE.Group();
  other.add(mesh.clone());
  other.scale.x = -1;
  parent.add(mesh, other);
}

function additive(vertexShader, fragmentShader, uniforms, extra = {}) {
  return new THREE.ShaderMaterial({
    vertexShader,
    fragmentShader,
    uniforms,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    ...extra,
  });
}

const FRESNEL_VERTEX = `
  varying vec3 vN;
  varying vec3 vV;
  varying vec3 vP;
  void main() {
    vec4 view = modelViewMatrix * vec4(position, 1.0);
    vN = normalize(normalMatrix * normal);
    vV = normalize(-view.xyz);
    vP = position;
    gl_Position = projectionMatrix * view;
  }
`;

const SHIELD_FRAGMENT = `
  varying vec3 vN;
  varying vec3 vV;
  varying vec3 vP;
  uniform vec3 uColor;
  uniform float uTime;
  uniform float uPower;
  float hexEdge(vec2 p) {
    p *= vec2(1.0, 1.1547);
    vec2 cell = vec2(1.0, 1.7320508);
    vec2 a = mod(p, cell) - cell * 0.5;
    vec2 b = mod(p - cell * 0.5, cell) - cell * 0.5;
    vec2 g = dot(a, a) < dot(b, b) ? a : b;
    g = abs(g);
    return max(dot(g, vec2(0.5, 0.8660254)), g.x);
  }
  void main() {
    float rim = pow(max(1.0 - clamp(dot(normalize(vN), normalize(vV)), 0.0, 1.0), 0.0), 2.3);
    vec2 uv = vP.xy * (1.0 + 0.35 * dot(vP.xy, vP.xy)) * 4.2;
    float grid = smoothstep(0.4, 0.5, hexEdge(uv));
    float sweep = pow(max(0.5 + 0.5 * sin(vP.y * 5.0 - uTime * 4.2), 0.0), 5.0);
    float glow = rim * 1.8 + grid * (0.14 + sweep * 0.65) + 0.03;
    gl_FragColor = vec4(uColor * glow * uPower, 1.0);
  }
`;

const PLUME_VERTEX = `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const PLUME_FRAGMENT = `
  varying vec2 vUv;
  uniform sampler2D uNoise;
  uniform float uTime;
  uniform float uThrust;
  uniform vec3 uCoreColor;
  uniform vec3 uOuterColor;
  void main() {
    float along = clamp(1.0 - vUv.y, 0.0, 1.0);
    float across = abs(vUv.x - 0.5) * 2.0;
    float n = texture2D(uNoise, vec2(vUv.x * 0.32, vUv.y * 0.38 + uTime * 2.2)).r;
    float width = max(mix(0.66, 0.14, along) + (n - 0.5) * 0.38 * along, 0.03);
    float body = 1.0 - smoothstep(width * 0.15, width, across);
    float fade = pow(max(1.0 - along, 0.0), 1.4) * smoothstep(0.0, 0.06, along + 0.04);
    float core = (1.0 - smoothstep(0.0, width * 0.5, across)) * pow(max(1.0 - along, 0.0), 2.3);
    float shocks = pow(max(0.5 + 0.5 * cos(along * 30.0), 0.0), 3.0) * core;
    vec3 color = uOuterColor * body * fade * 1.8;
    color += uCoreColor * (core + shocks * 0.7);
    gl_FragColor = vec4(color * uThrust, 1.0);
  }
`;

const MEGA_AURA_FRAGMENT = `
  varying vec3 vN;
  varying vec3 vV;
  varying vec3 vP;
  uniform float uTime;
  uniform float uPower;
  void main() {
    float facing = clamp(abs(dot(normalize(vN), normalize(vV))), 0.0, 1.0);
    float rim = pow(max(1.0 - facing, 0.0), 1.8);
    float swirl = 0.5 + 0.5 * sin(vP.x * 8.0 + uTime * 11.0) * cos(vP.y * 8.0 - uTime * 9.0);
    vec3 color = mix(vec3(2.4, 0.6, 5.2), vec3(5.6, 3.8, 7.2), swirl * 0.6 + rim * 0.4);
    gl_FragColor = vec4(color * (0.35 + rim * 1.5) * uPower, 1.0);
  }
`;

const ORB_FRAGMENT = `
  varying vec3 vN;
  varying vec3 vV;
  varying vec3 vP;
  uniform vec3 uColor;
  void main() {
    vec3 n = normalize(vN);
    float facing = clamp(dot(n, normalize(vV)), 0.0, 1.0);
    float rim = pow(max(1.0 - facing, 0.0), 2.2);
    vec3 h = normalize(normalize(vec3(-0.6, 0.65, 0.6)) + vec3(0.0, 0.0, 1.0));
    float shine = pow(max(dot(n, h), 0.0), 90.0) * 3.0;
    vec3 color = uColor * (0.5 + 0.55 * facing) + uColor * rim * 1.6 + shine;
    gl_FragColor = vec4(color, 1.0);
  }
`;

export function createMaterials(freezeUniform) {
  const hullMap = canvasTexture(
    512,
    512,
    drawPanels("#eef2f6", "#738090", 0.14, 42),
  );
  const darkMap = canvasTexture(
    512,
    512,
    drawPanels("#4b5563", "#1e242c", 0.22, 99),
  );
  const bumpMap = canvasTexture(
    512,
    512,
    drawPanels("#ffffff", "#2c2c2c", 0.12, 42),
    false,
  );
  const hitFlashMaterial = new THREE.MeshBasicMaterial({
    color: new THREE.Color(2.4, 2.5, 2.9),
  });
  const labelTextures = [];

  return {
    hullMap,
    darkMap,
    bumpMap,
    hitFlashMaterial,
    freezeUniform,
    labelTextures,
    refreshTextures() {
      hullMap.needsUpdate = true;
      darkMap.needsUpdate = true;
      bumpMap.needsUpdate = true;
      for (const tex of labelTextures) tex.needsUpdate = true;
    },
    enemyMetal(colorHex, roughness = 0.3, metalness = 0.78) {
      return applyFreeze(
        new THREE.MeshPhysicalMaterial({
          color: colorHex,
          map: hullMap,
          bumpMap,
          bumpScale: 1.2,
          metalness,
          roughness,
          clearcoat: 0.55,
          clearcoatRoughness: 0.2,
          envMapIntensity: 1.35,
        }),
        freezeUniform,
      );
    },
    enemyDark(colorHex = 0x2f3744) {
      return applyFreeze(
        new THREE.MeshStandardMaterial({
          color: colorHex,
          map: darkMap,
          bumpMap,
          bumpScale: 1.1,
          metalness: 0.88,
          roughness: 0.38,
          envMapIntensity: 1.25,
        }),
        freezeUniform,
      );
    },
  };
}

export function createPlayer(noise, mats) {
  const hull = new THREE.MeshPhysicalMaterial({
    map: mats.hullMap,
    bumpMap: mats.bumpMap,
    bumpScale: 1.4,
    metalness: 0.38,
    roughness: 0.3,
    clearcoat: 0.75,
    clearcoatRoughness: 0.14,
    envMapIntensity: 1.35,
  });
  const paint = new THREE.MeshPhysicalMaterial({
    color: 0x0b78e8,
    metalness: 0.55,
    roughness: 0.25,
    clearcoat: 1,
    clearcoatRoughness: 0.08,
    envMapIntensity: 1.45,
  });
  const dark = new THREE.MeshStandardMaterial({
    color: 0x353c48,
    map: mats.darkMap,
    metalness: 0.9,
    roughness: 0.35,
    envMapIntensity: 1.25,
  });
  const glass = new THREE.MeshPhysicalMaterial({
    color: 0x071a30,
    emissive: 0x0a4a78,
    emissiveIntensity: 0.85,
    metalness: 0.2,
    roughness: 0.04,
    clearcoat: 1,
    clearcoatRoughness: 0.02,
    envMapIntensity: 2.6,
  });
  const conduitMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(0.3, 1.8, 3.2),
  });
  const nozzleMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(2.2, 3.5, 6.5),
  });
  const stripMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(0.5, 2.8, 5.8),
  });
  const redLight = new THREE.MeshBasicMaterial({
    color: new THREE.Color(6, 0.3, 0.3),
  });
  const greenLight = new THREE.MeshBasicMaterial({
    color: new THREE.Color(0.3, 6, 0.9),
  });

  const model = new THREE.Group();
  const add = (geometry, material, x = 0, y = 0, z = 0) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    model.add(mesh);
    return mesh;
  };

  add(
    latheUp(
      [
        [-13, 0.01],
        [-12.2, 2.7],
        [-8.5, 3.7],
        [-2.5, 4.1],
        [3.5, 3.6],
        [9.5, 2.4],
        [14.5, 1.3],
        [18, 0.52],
        [19.8, 0.01],
      ],
      32,
      0.72,
    ),
    hull,
  );
  add(
    latheUp(
      [
        [11.2, 2.08],
        [12, 2.04],
        [15.2, 1.24],
        [15.8, 1.08],
      ],
      28,
      0.74,
    ),
    paint,
  );
  const canopy = add(new THREE.SphereGeometry(1, 28, 18), glass, 0, 4.2, 1.8);
  canopy.scale.set(1.85, 4.6, 1.9);
  const spine = add(
    new THREE.CapsuleGeometry(0.95, 7.5, 6, 12),
    dark,
    0,
    -5.4,
    2.5,
  );
  spine.rotation.x = 0;

  mirrorX(
    model,
    new THREE.Mesh(
      extrude(
        [
          [2.4, 5.2],
          [13.6, -3.8],
          [15.2, -9.2],
          [13.8, -10.8],
          [2.4, -8.5],
        ],
        0.55,
        0.3,
      ),
      hull,
    ),
  );
  mirrorX(
    model,
    new THREE.Mesh(
      extrude(
        [
          [7.2, 1.4],
          [11.2, -1.6],
          [11.8, -9.0],
          [7.9, -8.6],
        ],
        0.8,
        0.26,
      ),
      paint,
    ),
  );
  mirrorX(
    model,
    new THREE.Mesh(
      extrude(
        [
          [1.6, 12.2],
          [4.8, 8.2],
          [4.8, 6.4],
          [1.6, 6.2],
        ],
        0.32,
        0.2,
      ),
      paint,
    ),
  );

  const nacelle = new THREE.Mesh(
    latheUp(
      [
        [-13.5, 1.5],
        [-13.2, 2.0],
        [-9.8, 2.38],
        [-3.8, 2.3],
        [0, 1.65],
        [1.5, 0.85],
        [1.9, 0.01],
      ],
      24,
      1,
    ),
    dark,
  );
  nacelle.position.set(5.4, 0, 0.3);
  mirrorX(model, nacelle);

  const intakeRing = new THREE.Mesh(
    new THREE.TorusGeometry(2.34, 0.17, 8, 28),
    stripMat,
  );
  intakeRing.rotation.x = Math.PI / 2;
  intakeRing.position.set(5.4, -7.2, 0.3);
  mirrorX(model, intakeRing);

  const disc = new THREE.Mesh(new THREE.SphereGeometry(1.5, 16, 12), nozzleMat);
  disc.scale.y = 0.38;
  disc.position.set(5.4, -13.2, 0.3);
  mirrorX(model, disc);

  const fin = new THREE.Mesh(
    extrude(
      [
        [0, -4.0],
        [4.5, -9.5],
        [4.5, -12.1],
        [0, -11.4],
      ],
      0.3,
      0.18,
    ),
    paint,
  );
  fin.rotation.y = Math.PI / 2 - 0.5;
  fin.position.set(5.4, 0, 2.2);
  mirrorX(model, fin);

  const barrel = new THREE.Mesh(
    new THREE.CylinderGeometry(0.42, 0.56, 8.2, 12),
    dark,
  );
  barrel.position.set(9.8, 1.5, -0.2);
  mirrorX(model, barrel);

  const conduit = new THREE.Mesh(
    new THREE.CapsuleGeometry(0.32, 6.2, 4, 8),
    conduitMat,
  );
  conduit.position.set(7.6, -2.5, 0.9);
  mirrorX(model, conduit);

  add(new THREE.SphereGeometry(0.66, 10, 8), redLight, -15.3, -8.8, 0.2);
  add(new THREE.SphereGeometry(0.66, 10, 8), greenLight, 15.3, -8.8, 0.2);

  const plumeUniforms = {
    uNoise: { value: noise.texture },
    uTime: { value: 0 },
    uThrust: { value: 1 },
    uCoreColor: { value: new THREE.Color(3.4, 4.8, 6.4) },
    uOuterColor: { value: new THREE.Color(0.18, 0.55, 2.8) },
  };
  const plumeMat = additive(PLUME_VERTEX, PLUME_FRAGMENT, plumeUniforms, {
    side: THREE.DoubleSide,
  });
  const plumeGeo = new THREE.PlaneGeometry(1, 1);
  plumeGeo.translate(0, -0.5, 0);
  const plumes = [-5.4, 5.4].map((x) => {
    const p = new THREE.Mesh(plumeGeo, plumeMat);
    p.position.set(x, -13.2, 0.3);
    p.userData.noFlash = true;
    model.add(p);
    return p;
  });

  const megaUniforms = {
    uTime: { value: 0 },
    uPower: { value: 0 },
  };
  const megaOrb = new THREE.Mesh(
    new THREE.SphereGeometry(1, 20, 16),
    additive(FRESNEL_VERTEX, MEGA_AURA_FRAGMENT, megaUniforms),
  );
  megaOrb.position.set(0, 20.4, 0.2);
  megaOrb.scale.setScalar(5.5);
  megaOrb.visible = false;
  const megaCore = new THREE.Mesh(
    new THREE.SphereGeometry(1.9, 14, 12),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(8, 5, 10) }),
  );
  megaCore.position.set(0, 20.4, 0.2);
  megaCore.visible = false;
  model.add(megaOrb, megaCore);

  const shieldUniforms = {
    uColor: { value: new THREE.Color(0.14, 1.45, 0.88) },
    uTime: { value: 0 },
    uPower: { value: 1 },
  };
  const shield = new THREE.Mesh(
    new THREE.SphereGeometry(1, 40, 28),
    additive(FRESNEL_VERTEX, SHIELD_FRAGMENT, shieldUniforms),
  );
  shield.scale.setScalar(26);
  const shieldRing = new THREE.Mesh(
    new THREE.TorusGeometry(26.4, 0.6, 10, 48),
    new THREE.MeshBasicMaterial({
      color: new THREE.Color(0.2, 2.1, 1.35),
      transparent: true,
      opacity: 0.7,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  shieldRing.rotation.x = Math.PI * 0.35;
  shieldRing.visible = false;
  shield.visible = false;

  model.scale.setScalar(1.08);
  const group = new THREE.Group();
  group.add(model, shield, shieldRing);

  let prevX = null;
  let prevY = null;
  let roll = 0;
  let pitch = 0;

  return {
    group,
    update(player, time, dt, still) {
      if (prevX === null) {
        prevX = player.x;
        prevY = player.y;
      }
      const vx =
        dt > 0 ? THREE.MathUtils.clamp((player.x - prevX) / dt, -500, 500) : 0;
      const vy =
        dt > 0 ? THREE.MathUtils.clamp((player.y - prevY) / dt, -500, 500) : 0;
      prevX = player.x;
      prevY = player.y;

      const ease = dt > 0 ? 1 - Math.exp(-dt * 9) : 1;
      roll += (THREE.MathUtils.clamp(vx / 340, -1, 1) * 0.52 - roll) * ease;
      pitch += (THREE.MathUtils.clamp(vy / 360, -1, 1) * 0.2 - pitch) * ease;
      model.rotation.y = roll;
      model.rotation.x = pitch;

      const rapidBoost = player.rapid > 0 ? 1.25 : 1;
      const forwardBoost = vy < -40 ? 1.3 : vy > 40 ? 0.78 : 1;
      const flicker = still ? 1 : 0.9 + Math.random() * 0.2;
      plumeUniforms.uTime.value = time;
      plumeUniforms.uThrust.value = 0.95 * rapidBoost * forwardBoost * flicker;
      if (player.mega > 0) {
        plumeUniforms.uOuterColor.value.setRGB(1.4, 0.32, 3.2);
        plumeUniforms.uCoreColor.value.setRGB(5.8, 3.6, 7.6);
      } else if (player.rapid > 0) {
        plumeUniforms.uOuterColor.value.setRGB(2.6, 0.72, 0.16);
        plumeUniforms.uCoreColor.value.setRGB(6.2, 4.4, 2.2);
      } else {
        plumeUniforms.uOuterColor.value.setRGB(0.18, 0.55, 2.8);
        plumeUniforms.uCoreColor.value.setRGB(3.4, 4.8, 6.4);
      }
      for (const p of plumes) {
        p.scale.set(
          5.8 * rapidBoost,
          (18 + (forwardBoost - 0.78) * 18) * rapidBoost * flicker,
          1,
        );
      }

      const wLevel = Math.max(0, (player.weapon || 1) - 1);
      if (player.mega > 0) {
        conduitMat.color.setRGB(3.6, 0.9, 6.4);
        stripMat.color.setRGB(3.2, 0.8, 6.0);
      } else {
        conduitMat.color.setRGB(
          0.25 + wLevel * 0.2,
          1.4 + wLevel * 1.1,
          2.8 + wLevel * 1.4,
        );
        stripMat.color.setRGB(0.5, 2.8, 5.8);
      }

      const megaOn = player.mega > 0;
      megaOrb.visible = megaOn;
      megaCore.visible = megaOn;
      if (megaOn) {
        megaUniforms.uTime.value = time;
        const pulse = still ? 1 : 0.9 + Math.sin(time * 20) * 0.22;
        megaUniforms.uPower.value = pulse;
        megaOrb.scale.setScalar(5.8 * pulse);
        megaCore.scale.setScalar(1 + Math.sin(time * 26) * 0.15);
      }

      const blink = still || Math.sin(time * 6) > -0.25 ? 1 : 0.12;
      redLight.color.setRGB(6 * blink, 0.3 * blink, 0.3 * blink);
      greenLight.color.setRGB(0.3 * blink, 6 * blink, 0.9 * blink);

      const hasShield = player.shield > 0;
      const fadingShield =
        hasShield &&
        player.shield < 2 &&
        !still &&
        Math.floor(time * 8) % 2 === 0;
      const invBlink =
        !hasShield &&
        player.inv > 0 &&
        !still &&
        Math.floor(time * 15) % 2 === 0;
      model.visible = !invBlink;

      shield.visible =
        (hasShield && !fadingShield) || (player.inv > 0 && !invBlink);
      shieldRing.visible = hasShield && !fadingShield;
      shieldUniforms.uTime.value = still ? 0 : time;
      if (hasShield) {
        shieldUniforms.uColor.value.setRGB(0.14, 1.45, 0.88);
        shieldUniforms.uPower.value = player.shield < 2 ? 0.6 : 0.85;
        if (!still) {
          shieldRing.rotation.z += dt * 2.4;
          shieldRing.rotation.y += dt * 1.1;
        }
      } else if (player.inv > 0) {
        shieldUniforms.uColor.value.setRGB(0.22, 0.8, 1.9);
        shieldUniforms.uPower.value = 0.45;
      }
    },
  };
}

export function createWingman(noise) {
  const hull = new THREE.MeshPhysicalMaterial({
    color: 0xdbeafe,
    metalness: 0.92,
    roughness: 0.18,
    clearcoat: 0.9,
    clearcoatRoughness: 0.08,
    envMapIntensity: 1.6,
  });
  const cyanArmor = new THREE.MeshPhysicalMaterial({
    color: 0x06b6d4,
    metalness: 0.65,
    roughness: 0.24,
    clearcoat: 0.9,
    envMapIntensity: 1.5,
  });
  const dark = new THREE.MeshStandardMaterial({
    color: 0x263240,
    metalness: 0.88,
    roughness: 0.36,
    envMapIntensity: 1.3,
  });
  const eyeMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(1.2, 5.5, 7.2),
  });

  const model = new THREE.Group();
  const core = new THREE.Mesh(
    latheUp(
      [
        [-5.2, 0.01],
        [-4.2, 3.2],
        [-1.0, 4.6],
        [2.5, 4.2],
        [4.8, 2.8],
        [5.8, 0.01],
      ],
      20,
      0.85,
    ),
    hull,
  );
  const collar = new THREE.Mesh(
    new THREE.TorusGeometry(4.4, 0.65, 10, 24),
    dark,
  );
  collar.rotation.x = Math.PI / 2;
  collar.position.y = -0.5;
  const eye = new THREE.Mesh(new THREE.SphereGeometry(1.75, 14, 10), eyeMat);
  eye.scale.set(1.25, 0.72, 0.85);
  eye.position.set(0, 3.8, 1.3);
  model.add(core, collar, eye);

  const wing = new THREE.Mesh(
    extrude(
      [
        [3.6, 2.8],
        [8.4, -2.0],
        [7.4, -4.6],
        [3.6, -2.8],
      ],
      0.6,
      0.2,
    ),
    cyanArmor,
  );
  mirrorX(model, wing);
  const pod = new THREE.Mesh(
    new THREE.CylinderGeometry(0.65, 0.85, 5.2, 10),
    dark,
  );
  pod.position.set(6.4, 0.4, 0.2);
  mirrorX(model, pod);
  const tip = new THREE.Mesh(new THREE.SphereGeometry(0.55, 8, 8), eyeMat);
  tip.position.set(6.4, 3.1, 0.2);
  mirrorX(model, tip);

  const gyro = new THREE.Group();
  const gyroRing = new THREE.Mesh(
    new THREE.TorusGeometry(9.6, 0.36, 8, 36),
    hull,
  );
  gyro.add(gyroRing);
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2;
    const node = new THREE.Mesh(new THREE.SphereGeometry(0.75, 10, 8), eyeMat);
    node.position.set(Math.cos(a) * 9.6, Math.sin(a) * 9.6, 0);
    gyro.add(node);
  }
  gyro.rotation.x = 0.55;

  const plumeUniforms = {
    uNoise: { value: noise.texture },
    uTime: { value: 0 },
    uThrust: { value: 1 },
    uCoreColor: { value: new THREE.Color(2.4, 6.0, 7.6) },
    uOuterColor: { value: new THREE.Color(0.08, 0.85, 2.8) },
  };
  const plumeGeo = new THREE.PlaneGeometry(1, 1);
  plumeGeo.translate(0, -0.5, 0);
  const plume = new THREE.Mesh(
    plumeGeo,
    additive(PLUME_VERTEX, PLUME_FRAGMENT, plumeUniforms, {
      side: THREE.DoubleSide,
    }),
  );
  plume.position.set(0, -4.8, 0);
  plume.scale.set(4.5, 11, 1);

  const group = new THREE.Group();
  group.add(model, gyro, plume);
  group.visible = false;

  return {
    group,
    update(wingman, time, dt, still) {
      if (!still) {
        gyro.rotation.z += dt * 3.8;
        gyro.rotation.y += dt * 1.4;
      }
      model.rotation.y = Math.sin(time * 4.5) * -0.45;
      plumeUniforms.uTime.value = time;
      const flicker = still ? 1 : 0.88 + Math.random() * 0.24;
      plumeUniforms.uThrust.value = flicker;
      plume.scale.set(4.4, 11.5 * flicker, 1);
      eyeMat.color.setRGB(1.1 * (0.9 + Math.sin(time * 9) * 0.15), 5.2, 6.8);
      group.scale.setScalar(wingman.scale || 1.05);
    },
  };
}

function buildEnemyModel(type, noise, mats) {
  const group = new THREE.Group();
  const dark = mats.enemyDark();
  const add = (parent, geo, mat, x = 0, y = 0, z = 0) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    parent.add(m);
    return m;
  };
  const glowMat = (r, g, b) =>
    new THREE.MeshBasicMaterial({ color: new THREE.Color(r, g, b) });

  switch (type) {
    case "scout": {
      const armor = mats.enemyMetal(0x5eead4, 0.26, 0.8);
      const visor = glowMat(0.8, 5.8, 5.2);
      add(
        group,
        latheUp(
          [
            [-13.5, 0.01],
            [-12.2, 2.2],
            [-5.0, 3.6],
            [4.5, 3.1],
            [11.0, 1.4],
            [12.2, 0.01],
          ],
          18,
          0.68,
        ),
        armor,
      );
      mirrorX(
        group,
        new THREE.Mesh(
          extrude(
            [
              [2.2, 6.0],
              [13.8, 9.2],
              [12.0, 4.2],
              [5.8, -5.8],
              [2.0, -3.6],
            ],
            0.9,
            0.22,
          ),
          armor,
        ),
      );
      add(group, new THREE.BoxGeometry(2.4, 14.0, 2.8), dark, 0, 2.0, 1.2);
      add(group, new THREE.BoxGeometry(5.6, 1.4, 1.2), visor, 0, -5.4, 2.1);
      for (const x of [-3.4, 3.4]) {
        const t = add(
          group,
          new THREE.SphereGeometry(1.3, 10, 8),
          visor,
          x,
          9.4,
          0.2,
        );
        t.userData.noFlash = true;
      }
      group.userData = { visor };
      break;
    }
    case "zig": {
      const armor = mats.enemyMetal(0xf472b6, 0.24, 0.82);
      const coreMat = glowMat(5.8, 1.5, 7.2);
      const hull = new THREE.Mesh(
        extrude(
          [
            [0, -15.5],
            [13.5, -1.0],
            [0, 15.0],
            [-13.5, -1.0],
          ],
          2.2,
          0.6,
        ),
        armor,
      );
      group.add(hull);
      mirrorX(
        group,
        new THREE.Mesh(
          extrude(
            [
              [4.2, 5.5],
              [14.2, 11.5],
              [12.2, 4.5],
              [6.2, 1.2],
            ],
            0.8,
            0.22,
          ),
          dark,
        ),
      );
      add(group, new THREE.TorusGeometry(4.9, 0.9, 10, 20), dark, 0, 0, 1.4);
      const eye = add(
        group,
        new THREE.SphereGeometry(3.4, 16, 12),
        coreMat,
        0,
        0,
        1.5,
      );
      eye.userData.noFlash = true;
      group.userData = { eye };
      break;
    }
    case "bot": {
      const armor = mats.enemyMetal(0x34d399, 0.3, 0.78);
      const trim = mats.enemyMetal(0x1f8a5e, 0.34, 0.82);
      const redEye = glowMat(5.2, 0.38, 0.25);
      const chest = new THREE.Mesh(
        extrude(
          [
            [-11, 10],
            [11, 10],
            [13.5, 2],
            [10, -8],
            [-10, -8],
            [-13.5, 2],
          ],
          8.2,
          1.0,
        ),
        armor,
      );
      group.add(chest);
      const cowl = new THREE.Mesh(
        extrude(
          [
            [-8.5, 1],
            [8.5, 1],
            [7.2, -9],
            [-7.2, -9],
          ],
          6.0,
          0.7,
        ),
        dark,
      );
      cowl.position.set(0, -1, 4.6);
      group.add(cowl);
      for (const side of [-1, 1]) {
        const pauldron = new THREE.Mesh(
          extrude(
            [
              [0, 8],
              [6.8, 5],
              [7.2, -4],
              [0, -2],
            ],
            6.5,
            0.8,
          ),
          trim,
        );
        pauldron.scale.x = side;
        pauldron.position.set(side * 10.2, 2.2, 1.4);
        group.add(pauldron);
        add(
          group,
          new THREE.BoxGeometry(4.6, 10.5, 5.2),
          dark,
          side * 13.4,
          -5.5,
          0.6,
        );
        add(
          group,
          new THREE.CylinderGeometry(1.15, 1.5, 11, 10),
          dark,
          side * 12.6,
          -12.2,
          0.6,
        );
        add(
          group,
          new THREE.SphereGeometry(1.05, 8, 8),
          redEye,
          side * 12.6,
          -17.8,
          0.6,
        ).userData.noFlash = true;
        add(
          group,
          new THREE.CylinderGeometry(2.4, 1.8, 5.2, 10),
          dark,
          side * 5.8,
          12.0,
          -0.4,
        );
        add(
          group,
          new THREE.SphereGeometry(1.6, 10, 8),
          glowMat(0.8, 3.8, 1.5),
          side * 5.8,
          14.6,
          -0.4,
        ).userData.noFlash = true;
        add(
          group,
          new THREE.BoxGeometry(3.8, 2.0, 1.2),
          redEye,
          side * 3.4,
          -4.6,
          8.1,
        ).userData.noFlash = true;
      }
      add(group, new THREE.BoxGeometry(11.5, 1.6, 1.4), dark, 0, 5.5, 5.1);
      add(group, new THREE.BoxGeometry(11.5, 1.6, 1.4), dark, 0, 2.8, 5.1);
      group.userData = { redEye };
      break;
    }
    case "carrier": {
      const armor = mats.enemyMetal(0x9d6ce6, 0.28, 0.8);
      const bayGlow = glowMat(3.4, 2.3, 0.45);
      const beaconMat = glowMat(4.0, 0.8, 4.8);
      const hull = new THREE.Mesh(
        extrude(
          [
            [-28, 2],
            [-18, 18],
            [-8, 20],
            [8, 20],
            [18, 18],
            [28, 2],
            [23, -15],
            [12, -11],
            [-12, -11],
            [-23, -15],
          ],
          8.0,
          1.0,
        ),
        dark,
      );
      group.add(hull);
      for (const side of [-1, 1]) {
        const sponson = new THREE.Mesh(
          extrude(
            [
              [10, 14],
              [24, 6],
              [26, -6],
              [20, -16],
              [11, -13],
            ],
            4.2,
            0.7,
          ),
          armor,
        );
        sponson.scale.x = side;
        sponson.position.z = 4.6;
        group.add(sponson);
        add(
          group,
          new THREE.BoxGeometry(4.8, 14, 1.4),
          dark,
          side * 17.5,
          -2,
          7.1,
        );
        add(
          group,
          new THREE.SphereGeometry(1.3, 10, 8),
          beaconMat,
          side * 27.6,
          1,
          2,
        ).userData.noFlash = true;
      }
      add(group, new THREE.BoxGeometry(16, 11, 6.2), dark, 0, 9.5, 6.4);
      add(group, new THREE.BoxGeometry(13, 3.2, 1.6), armor, 0, 10.5, 9.8);
      add(
        group,
        new THREE.BoxGeometry(10.5, 1.2, 1.2),
        bayGlow,
        0,
        5.5,
        9.7,
      ).userData.noFlash = true;
      add(group, new THREE.BoxGeometry(16, 10, 3.6), dark, 0, -5.5, 3.6);
      for (const rx of [-5.2, 5.2]) {
        const rail = add(
          group,
          new THREE.BoxGeometry(1.2, 9.5, 1.2),
          bayGlow,
          rx,
          -6.2,
          5.8,
        );
        rail.userData.noFlash = true;
      }
      const bayBar = add(
        group,
        new THREE.BoxGeometry(8.6, 1.4, 1.2),
        bayGlow,
        0,
        -10.2,
        5.6,
      );
      bayBar.userData.noFlash = true;
      const plumes = [];
      const pUni = {
        uNoise: { value: noise.texture },
        uTime: { value: 0 },
        uThrust: { value: 0.85 },
        uCoreColor: { value: new THREE.Color(3.4, 1.8, 5.2) },
        uOuterColor: { value: new THREE.Color(1.0, 0.2, 2.6) },
      };
      const pMat = additive(PLUME_VERTEX, PLUME_FRAGMENT, pUni, {
        side: THREE.DoubleSide,
      });
      const pGeo = new THREE.PlaneGeometry(1, 1);
      pGeo.translate(0, -0.5, 0);
      for (const x of [-16, -6, 6, 16]) {
        add(
          group,
          new THREE.CylinderGeometry(2.4, 1.8, 4.5, 12),
          dark,
          x,
          20,
          0,
        );
        const plume = new THREE.Mesh(pGeo, pMat);
        plume.position.set(x, 22, 0);
        plume.rotation.z = Math.PI;
        plume.scale.set(4.8, 12, 1);
        plume.userData.noFlash = true;
        group.add(plume);
        plumes.push(plume);
      }
      group.userData = { bayGlow, beaconMat, pUni, plumes };
      break;
    }
    case "mech": {
      const armor = mats.enemyMetal(0xf97316, 0.28, 0.82);
      const visor = glowMat(4.6, 3.1, 0.35);
      const frame = new THREE.Mesh(
        extrude(
          [
            [-14, 14],
            [0, 19],
            [14, 14],
            [21, -2],
            [16, -13],
            [6, -16],
            [-6, -16],
            [-16, -13],
            [-21, -2],
          ],
          7.6,
          0.9,
        ),
        dark,
      );
      group.add(frame);
      const chest = new THREE.Mesh(
        extrude(
          [
            [-11, 9],
            [0, 13],
            [11, 9],
            [13, -6],
            [6, -12],
            [-6, -12],
            [-13, -6],
          ],
          3.8,
          0.7,
        ),
        armor,
      );
      chest.position.z = 4.6;
      group.add(chest);
      add(group, new THREE.BoxGeometry(15.5, 6.2, 3.4), dark, 0, -4.5, 6.6);
      add(
        group,
        new THREE.BoxGeometry(11.5, 2.1, 1.3),
        visor,
        0,
        -4.5,
        8.6,
      ).userData.noFlash = true;
      for (const side of [-1, 1]) {
        const wingPod = new THREE.Mesh(
          new THREE.BoxGeometry(7.2, 13.5, 7.6),
          armor,
        );
        wingPod.position.set(side * 19.6, -1.5, 1.8);
        group.add(wingPod);
        for (const dx of [-2.0, 0, 2.0]) {
          add(
            group,
            new THREE.CylinderGeometry(0.75, 0.95, 10.5, 8),
            dark,
            side * 19.6 + dx,
            -12.5,
            1.8,
          );
          add(
            group,
            new THREE.SphereGeometry(0.72, 8, 6),
            visor,
            side * 19.6 + dx,
            -17.8,
            1.8,
          ).userData.noFlash = true;
        }
        add(
          group,
          new THREE.CylinderGeometry(2.4, 1.9, 5.5, 10),
          dark,
          side * 7.2,
          17.5,
          0,
        );
        add(
          group,
          new THREE.SphereGeometry(1.75, 10, 8),
          visor,
          side * 7.2,
          20.3,
          0,
        ).userData.noFlash = true;
      }
      group.userData = { visor };
      break;
    }
    case "gunner": {
      const armor = mats.enemyMetal(0xfacc15, 0.26, 0.84);
      const glow = glowMat(4.0, 3.0, 0.45);
      const hexPts = [];
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        hexPts.push([Math.cos(a) * 18, Math.sin(a) * 18]);
      }
      group.add(new THREE.Mesh(extrude(hexPts, 6.2, 1.0), armor));
      add(group, new THREE.TorusGeometry(13.5, 1.5, 8, 18), dark, 0, 0, 3.8);
      const turret = new THREE.Group();
      turret.position.set(0, 0, 5.6);
      add(turret, new THREE.SphereGeometry(6.8, 18, 14), dark, 0, 0, 0);
      add(
        turret,
        new THREE.CylinderGeometry(2.3, 3.0, 16.5, 12),
        dark,
        0,
        -10.2,
        0,
      );
      const ring = add(
        turret,
        new THREE.TorusGeometry(2.5, 0.55, 8, 16),
        glow,
        0,
        -17.6,
        0,
      );
      ring.rotation.x = Math.PI / 2;
      ring.userData.noFlash = true;
      add(
        turret,
        new THREE.SphereGeometry(2.1, 12, 10),
        glow,
        0,
        0,
        6.1,
      ).userData.noFlash = true;
      group.add(turret);
      group.userData = { turret, glow };
      break;
    }
    case "diver": {
      const armor = mats.enemyMetal(0xfb923c, 0.24, 0.82);
      const flameMat = glowMat(7.5, 3.2, 0.4);
      add(
        group,
        latheUp(
          [
            [-17.5, 0.01],
            [-12.5, 2.3],
            [-3.5, 3.6],
            [6.5, 3.0],
            [11.8, 1.4],
            [12.5, 0.01],
          ],
          18,
          0.7,
        ),
        armor,
      );
      mirrorX(
        group,
        new THREE.Mesh(
          extrude(
            [
              [2.0, 2.0],
              [12.5, 11.2],
              [9.8, 13.0],
              [3.5, 6.2],
              [8.8, -6.5],
              [2.2, -3.5],
            ],
            0.9,
            0.22,
          ),
          dark,
        ),
      );
      const intake = add(
        group,
        new THREE.SphereGeometry(1.9, 10, 8),
        flameMat,
        0,
        -10.5,
        2.0,
      );
      intake.userData.noFlash = true;

      const pUni = {
        uNoise: { value: noise.texture },
        uTime: { value: 0 },
        uThrust: { value: 0.9 },
        uCoreColor: { value: new THREE.Color(7.8, 4.8, 1.2) },
        uOuterColor: { value: new THREE.Color(4.5, 0.8, 0.1) },
      };
      const pGeo = new THREE.PlaneGeometry(1, 1);
      pGeo.translate(0, -0.5, 0);
      const plume = new THREE.Mesh(
        pGeo,
        additive(PLUME_VERTEX, PLUME_FRAGMENT, pUni, {
          side: THREE.DoubleSide,
        }),
      );
      plume.position.set(0, 12.2, 0.2);
      plume.rotation.z = Math.PI;
      plume.scale.set(6, 16, 1);
      plume.userData.noFlash = true;
      group.add(plume);

      const lockRing = new THREE.Group();
      const ringMesh = new THREE.Mesh(
        new THREE.TorusGeometry(20.5, 0.75, 8, 40),
        new THREE.MeshBasicMaterial({
          color: new THREE.Color(5.5, 1.9, 0.2),
          transparent: true,
          opacity: 0.9,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        }),
      );
      ringMesh.userData.noFlash = true;
      lockRing.add(ringMesh);
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
        const b = new THREE.Mesh(
          new THREE.BoxGeometry(5.5, 1.5, 1.2),
          flameMat,
        );
        b.position.set(Math.cos(a) * 20.5, Math.sin(a) * 20.5, 0.5);
        b.rotation.z = a + Math.PI / 2;
        b.userData.noFlash = true;
        lockRing.add(b);
      }
      lockRing.visible = false;
      lockRing.position.z = 3;
      group.add(lockRing);

      group.userData = { lockRing, plume, pUni, flameMat };
      break;
    }
  }
  return group;
}

export function createEnemies(scene, noise, mats) {
  const types = ["scout", "zig", "bot", "carrier", "mech", "gunner", "diver"];
  const pools = new Map(types.map((t) => [t, { items: [], used: 0 }]));

  function take(type) {
    const pool = pools.get(type);
    let item = pool.items[pool.used];
    if (!item) {
      item = buildEnemyModel(type, noise, mats);
      pool.items.push(item);
      scene.add(item);
    }
    pool.used += 1;
    item.visible = true;
    return item;
  }

  return {
    update(enemies, player, toX, toY, time, dt, still) {
      for (const pool of pools.values()) pool.used = 0;
      for (const e of enemies) {
        if (e.type === "rock" || e.type === "boss") continue;
        const model = take(e.type);
        model.position.set(toX(e.x), toY(e.y), 0);
        model.rotation.set(0, 0, 0);
        setFlash(model, e.flash > 0, mats.hitFlashMaterial);

        switch (e.type) {
          case "scout":
            model.rotation.y = still
              ? 0
              : Math.sin(time * 5 + e.x * 0.05) * 0.22;
            break;
          case "zig":
            model.rotation.y = Math.cos(e.phase || 0) * 0.55;
            if (!still)
              model.userData.eye.scale.setScalar(1 + Math.sin(time * 8) * 0.14);
            break;
          case "bot":
            model.rotation.y = still
              ? 0
              : Math.sin(time * 3 + e.x * 0.03) * 0.14;
            break;
          case "carrier": {
            const { bayGlow, pUni } = model.userData;
            const charging = e.spawnCd < 0.5;
            const pulse = charging ? 1.55 : 0.9 + Math.sin(time * 5) * 0.2;
            bayGlow.color.setRGB(3.6 * pulse, 2.4 * pulse, 0.45 * pulse);
            pUni.uTime.value = time;
            pUni.uThrust.value = still ? 0.9 : 0.85 + Math.random() * 0.25;
            model.rotation.y =
              THREE.MathUtils.clamp((e.vx || 0) / 140, -1, 1) * 0.22;
            break;
          }
          case "mech":
            model.rotation.y =
              THREE.MathUtils.clamp((e.vx || 0) / 160, -1, 1) * 0.25;
            break;
          case "gunner":
            if (player) {
              const targetAngle =
                Math.atan2(-(player.y - e.y), player.x - e.x) + Math.PI / 2;
              model.userData.turret.rotation.z = targetAngle;
            }
            break;
          case "diver": {
            const { lockRing, plume, pUni } = model.userData;
            pUni.uTime.value = time;
            if (e.mode === "dive") {
              model.rotation.z = Math.atan2(-e.vy, e.vx) + Math.PI / 2;
              lockRing.visible = false;
              plume.scale.set(8.5, still ? 34 : 30 + Math.random() * 14, 1);
              pUni.uThrust.value = 1.65;
            } else if (e.mode === "wait") {
              lockRing.visible = true;
              const s = still ? 1 : 1 + Math.sin(time * 22) * 0.14;
              lockRing.scale.setScalar(s);
              if (!still) lockRing.rotation.z += dt * 4.2;
              plume.scale.set(6, 15, 1);
              pUni.uThrust.value = 1.05;
            } else {
              lockRing.visible = false;
              plume.scale.set(5, 12, 1);
              pUni.uThrust.value = 0.75;
            }
            break;
          }
        }
      }
      for (const pool of pools.values()) {
        for (let i = pool.used; i < pool.items.length; i++) {
          pool.items[i].visible = false;
        }
      }
    },
  };
}

export function createBoss(scene, noise, mats) {
  const hullDark = mats.enemyDark(0x282d38);
  const armorMat = mats.enemyMetal(0xa78bfa, 0.25, 0.85);
  const coreMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(4.2, 2.8, 0.45),
  });
  const slitMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(3.4, 1.9, 0.35),
  });
  const ringMat = new THREE.MeshStandardMaterial({
    color: 0xcbd5e1,
    metalness: 0.94,
    roughness: 0.22,
    envMapIntensity: 1.35,
  });

  const group = new THREE.Group();
  const body = new THREE.Mesh(
    extrude(
      [
        [0, -40],
        [26, -22],
        [58, -28],
        [48, 8],
        [26, 28],
        [0, 18],
        [-26, 28],
        [-48, 8],
        [-58, -28],
        [-26, -22],
      ],
      11,
      1.6,
    ),
    hullDark,
  );
  group.add(body);

  const upperArmor = new THREE.Mesh(
    extrude(
      [
        [0, -32],
        [22, -16],
        [50, -21],
        [40, 5],
        [20, 22],
        [0, 13],
        [-20, 22],
        [-40, 5],
        [-50, -21],
        [-22, -16],
      ],
      4.5,
      1.1,
    ),
    armorMat,
  );
  upperArmor.position.z = 5.4;
  group.add(upperArmor);

  for (const side of [-1, 1]) {
    const mandible = new THREE.Mesh(
      extrude(
        [
          [side * 16, -22],
          [side * 28, -42],
          [side * 20, -46],
          [side * 10, -28],
        ],
        6.5,
        0.9,
      ),
      armorMat,
    );
    mandible.position.z = 1.5;
    group.add(mandible);

    const battery = new THREE.Mesh(new THREE.BoxGeometry(15, 22, 9), hullDark);
    battery.position.set(side * 38, -24, 3.2);
    group.add(battery);
    for (const dx of [-3.6, 0, 3.6]) {
      const barrel = new THREE.Mesh(
        new THREE.CylinderGeometry(1.3, 1.7, 18, 10),
        hullDark,
      );
      barrel.position.set(side * 38 + dx, -37, 3.2);
      group.add(barrel);
      const muzzle = new THREE.Mesh(
        new THREE.TorusGeometry(1.15, 0.35, 8, 14),
        slitMat,
      );
      muzzle.rotation.x = Math.PI / 2;
      muzzle.position.set(side * 38 + dx, -46.0, 3.2);
      muzzle.userData.noFlash = true;
      group.add(muzzle);
    }

    const pylon = new THREE.Mesh(new THREE.BoxGeometry(10, 28, 11), armorMat);
    pylon.position.set(side * 48, 2, 4);
    group.add(pylon);
    const beacon = new THREE.Mesh(
      new THREE.SphereGeometry(2.2, 10, 8),
      slitMat,
    );
    beacon.position.set(side * 55, -24, 4.5);
    beacon.userData.noFlash = true;
    group.add(beacon);
  }

  const bridge = new THREE.Mesh(new THREE.BoxGeometry(34, 16, 10), hullDark);
  bridge.position.set(0, 12, 11);
  group.add(bridge);
  const bridgeSlit = new THREE.Mesh(new THREE.BoxGeometry(24, 2.5, 2), slitMat);
  bridgeSlit.position.set(0, 5, 16);
  bridgeSlit.userData.noFlash = true;
  group.add(bridgeSlit);

  const well = new THREE.Mesh(
    new THREE.CylinderGeometry(12.5, 11.5, 5, 24),
    hullDark,
  );
  well.rotation.x = Math.PI / 2;
  well.position.set(0, -6, 6.8);
  group.add(well);

  const core = new THREE.Mesh(new THREE.SphereGeometry(8.5, 22, 18), coreMat);
  core.position.set(0, -6, 9.2);
  core.userData.noFlash = true;
  group.add(core);

  const ringA = new THREE.Mesh(
    new THREE.TorusGeometry(13.2, 1.15, 10, 32),
    ringMat,
  );
  ringA.position.set(0, -6, 9.5);
  ringA.userData.noFlash = true;
  const ringB = new THREE.Mesh(
    new THREE.TorusGeometry(10.8, 0.85, 8, 28),
    ringMat,
  );
  ringB.position.set(0, -6, 10.6);
  ringB.rotation.x = 0.65;
  ringB.userData.noFlash = true;
  group.add(ringA, ringB);

  const plumeUniforms = {
    uNoise: { value: noise.texture },
    uTime: { value: 0 },
    uThrust: { value: 1.1 },
    uCoreColor: { value: new THREE.Color(7.5, 4.4, 1.8) },
    uOuterColor: { value: new THREE.Color(3.6, 0.45, 2.2) },
  };
  const plumeMat = additive(PLUME_VERTEX, PLUME_FRAGMENT, plumeUniforms, {
    side: THREE.DoubleSide,
  });
  const plumeGeo = new THREE.PlaneGeometry(1, 1);
  plumeGeo.translate(0, -0.5, 0);
  const plumes = [-28, -11, 11, 28].map((x) => {
    const nozzle = new THREE.Mesh(
      new THREE.CylinderGeometry(3.8, 3.0, 6, 14),
      hullDark,
    );
    nozzle.position.set(x, 26, 0);
    group.add(nozzle);
    const plume = new THREE.Mesh(plumeGeo, plumeMat);
    plume.position.set(x, 28, 0);
    plume.rotation.z = Math.PI;
    plume.scale.set(9.5, 24, 1);
    plume.userData.noFlash = true;
    group.add(plume);
    return plume;
  });

  group.visible = false;
  scene.add(group);

  let prevX = null;
  let roll = 0;

  return {
    group,
    update(boss, toX, toY, time, dt, still) {
      if (!boss) {
        group.visible = false;
        prevX = null;
        return;
      }
      group.visible = true;
      group.position.set(toX(boss.x), toY(boss.y), 0);
      if (prevX === null) prevX = boss.x;
      const vx =
        dt > 0 ? THREE.MathUtils.clamp((boss.x - prevX) / dt, -400, 400) : 0;
      prevX = boss.x;
      const ease = dt > 0 ? 1 - Math.exp(-dt * 5) : 1;
      roll += (THREE.MathUtils.clamp(vx / 260, -1, 1) * 0.28 - roll) * ease;
      group.rotation.y = roll;
      group.rotation.x = still ? 0 : Math.sin(time * 1.4) * 0.08;

      armorMat.color.set(boss.color);
      setFlash(group, boss.flash > 0, mats.hitFlashMaterial);

      const angry = boss.hp < boss.maxHp / 2;
      const pulse = still ? 1 : 0.86 + Math.sin(time * (angry ? 14 : 6)) * 0.24;
      core.scale.setScalar(pulse);
      if (angry) {
        coreMat.color.setRGB(5.2 * pulse, 0.42 * pulse, 0.32 * pulse);
        slitMat.color.setRGB(4.4 * pulse, 0.38 * pulse, 0.28 * pulse);
        plumeUniforms.uCoreColor.value.setRGB(5.2, 0.9, 0.55);
        plumeUniforms.uOuterColor.value.setRGB(3.2, 0.16, 0.3);
      } else {
        coreMat.color.setRGB(4.0 * pulse, 2.8 * pulse, 0.45 * pulse);
        slitMat.color.setRGB(3.4 * pulse, 2.0 * pulse, 0.4 * pulse);
        plumeUniforms.uCoreColor.value.setRGB(4.0, 2.4, 5.2);
        plumeUniforms.uOuterColor.value.setRGB(1.5, 0.3, 2.8);
      }
      if (!still) {
        ringA.rotation.z += dt * (angry ? 4.2 : 1.7);
        ringB.rotation.y -= dt * (angry ? 5.1 : 2.3);
        ringB.rotation.z += dt * (angry ? 3.2 : 1.1);
      }
      plumeUniforms.uTime.value = time;
      const flicker = still ? 1 : 0.9 + Math.random() * 0.2;
      plumeUniforms.uThrust.value = (angry ? 1.45 : 1.05) * flicker;
      for (const p of plumes) {
        p.scale.set(angry ? 11.5 : 9.5, (angry ? 32 : 23) * flicker, 1);
      }
    },
  };
}

export function createPowerups(scene, powerupsMap, mats) {
  const orbGeometry = new THREE.SphereGeometry(0.82, 32, 22);
  const ringGeometry = new THREE.TorusGeometry(1.12, 0.09, 12, 56);
  const labelGeometry = new THREE.PlaneGeometry(1.25, 1.25);
  const chrome = new THREE.MeshStandardMaterial({
    color: 0xd0dce8,
    metalness: 0.96,
    roughness: 0.22,
    envMapIntensity: 1.25,
  });
  const kits = new Map(
    Object.entries(powerupsMap).map(([id, def]) => {
      const labelTex = canvasTexture(128, 128, (ctx) => {
        ctx.font = '700 92px "Roboto Mono", monospace';
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillStyle = "#05060f";
        ctx.fillText(def.label, 64, 70);
      });
      mats.labelTextures.push(labelTex);
      return [
        id,
        {
          orb: new THREE.ShaderMaterial({
            vertexShader: FRESNEL_VERTEX,
            fragmentShader: ORB_FRAGMENT,
            uniforms: { uColor: { value: new THREE.Color(def.color) } },
          }),
          label: new THREE.MeshBasicMaterial({
            transparent: true,
            depthWrite: false,
            map: labelTex,
          }),
          items: [],
          used: 0,
        },
      ];
    }),
  );

  function build(kit) {
    const group = new THREE.Group();
    const label = new THREE.Mesh(labelGeometry, kit.label);
    label.position.z = 0.88;
    const rings = [0, 1].map(() => new THREE.Mesh(ringGeometry, chrome));
    group.add(new THREE.Mesh(orbGeometry, kit.orb), label, ...rings);
    scene.add(group);
    const item = { group, rings };
    kit.items.push(item);
    return item;
  }

  for (const kit of kits.values()) build(kit).group.visible = false;

  return {
    update(powerups, toX, toY, time, still) {
      for (const kit of kits.values()) kit.used = 0;
      for (const powerup of powerups) {
        const kit = kits.get(powerup.kind);
        if (!kit) continue;
        const item = kit.items[kit.used] ?? build(kit);
        kit.used += 1;
        const { group, rings } = item;
        const t = still ? 0.6 : powerup.t || time;
        group.visible = true;
        group.position.set(toX(powerup.x), toY(powerup.y), 0);
        group.scale.setScalar(powerup.r * 1.15 * (1 + 0.08 * Math.sin(t * 6)));
        rings[0].rotation.set(
          1.15 + 0.25 * Math.sin(t * 2.1),
          0.55 * Math.sin(t * 2.7),
          t * 0.8,
        );
        rings[1].rotation.set(
          0.35 * Math.sin(t * 2.4),
          0.35 * Math.cos(t * 2.4),
          -t * 1.1,
        );
      }
      for (const kit of kits.values()) {
        for (let i = kit.used; i < kit.items.length; i++) {
          kit.items[i].group.visible = false;
        }
      }
    },
  };
}
