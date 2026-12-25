import * as THREE from "../vendor/three.module.min.js";
import { createEffects } from "./effects.js";
import {
  createBoss,
  createEnemies,
  createMaterials,
  createPlayer,
  createPowerups,
  createWingman,
} from "./models.js";
import { createNoise } from "./passes.js";
import { createPost } from "./post.js";
import { createRocks } from "./rocks.js";
import { createSky } from "./sky.js";
import { THEMES } from "./themes.js";

const FIELD_OF_VIEW = 28;
const SUN = new THREE.Vector3(-0.68, 0.56, 0.48).normalize();
const MAX_PLAYER_BOLTS = 96;
const MAX_MEGA_BOLTS = 24;
const MAX_ENEMY_BOLTS = 160;
const MIN_QUALITY = 0.5;

const MEGA_SHEATH_VERTEX = `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
  }
`;

const MEGA_SHEATH_FRAGMENT = `
  varying vec2 vUv;
  uniform float uTime;
  void main() {
    float across = abs(vUv.x - 0.5) * 2.0;
    float along = vUv.y;
    float wave = sin(along * 22.0 - uTime * 36.0) * 0.16;
    float ribbon = exp(-pow(abs((vUv.x - 0.5) * 2.0 - wave) * 4.6, 2.0));
    float ribbon2 = exp(-pow(abs((vUv.x - 0.5) * 2.0 + wave) * 4.6, 2.0));
    float body = exp(-across * across * 6.0) * (1.0 - smoothstep(0.55, 1.0, across));
    float taper = smoothstep(0.0, 0.14, along) * (1.0 - smoothstep(0.84, 1.0, along));
    vec3 color = vec3(1.5, 0.28, 3.8) * body * 1.1
      + vec3(3.6, 1.2, 5.8) * (ribbon + ribbon2) * 0.65;
    gl_FragColor = vec4(color * taper, 1.0);
  }
`;

function bakeEnvironment(renderer, scene) {
  const studio = new THREE.Scene();
  const panel = (color, x, y, z, size) => {
    const mesh = new THREE.Mesh(
      new THREE.SphereGeometry(size, 24, 16),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(...color) }),
    );
    mesh.position.set(x, y, z);
    studio.add(mesh);
  };
  studio.add(
    new THREE.Mesh(
      new THREE.SphereGeometry(50, 32, 16),
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(0.055, 0.06, 0.085),
        side: THREE.BackSide,
      }),
    ),
  );
  panel([40, 36, 30], -22, 18, 16, 4);
  panel([2.1, 2.6, 3.6], 26, -14, 8, 11);
  panel([1.5, 0.75, 2.1], 6, 26, -6, 9);
  panel([0.8, 1.2, 1.8], -10, -24, 14, 9);
  const generator = new THREE.PMREMGenerator(renderer);
  scene.environment = generator.fromScene(studio, 0.02).texture;
  generator.dispose();
  for (const { geometry, material } of studio.children) {
    geometry.dispose();
    material.dispose();
  }
}

export function createScene(canvas, powerupsMap) {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: false,
    alpha: false,
    powerPreference: "high-performance",
  });
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.autoClear = false;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(FIELD_OF_VIEW, 1, 100, 9000);
  const noise = createNoise();
  const post = createPost();
  const freezeUniform = { value: 0 };

  let width = 480;
  let height = 720;
  let cssWidth = 480;
  let cssHeight = 720;
  let dpr = 1;
  let quality = 1;
  let themeIndex = 0;
  let time = 0;
  let freezeVisual = 0;
  const speed = {
    skip: 3,
    frames: [],
    total: 0,
    before: 0,
    quality: 1,
    settled: false,
  };

  const toX = (x) => x - width / 2;
  const toY = (y) => height / 2 - y;

  noise.bake(renderer);
  bakeEnvironment(renderer, scene);
  scene.environmentIntensity = 0.62;

  const sun = new THREE.DirectionalLight(0xfff1de, 4.8);
  sun.position.copy(SUN);
  const rim = new THREE.DirectionalLight(THEMES[0].rim, 0.85);
  rim.position.set(0.8, -0.65, -0.15);
  scene.add(sun, rim);

  const engineLight = new THREE.PointLight(0x5fb4ff, 0, 260, 1.6);
  const boltLights = [0, 1].map(
    () => new THREE.PointLight(0x5cc4ff, 0, 260, 1.6),
  );
  const bossLight = new THREE.PointLight(0xfde047, 0, 420, 1.6);
  scene.add(engineLight, ...boltLights, bossLight);

  const sky = createSky(scene, noise, SUN, THEMES);
  const mats = createMaterials(freezeUniform);
  const rocks = createRocks(
    scene,
    noise,
    THEMES,
    freezeUniform,
    mats.hitFlashMaterial,
  );
  rocks.setTheme(0);
  const playerShip = createPlayer(noise, mats);
  const wingman = createWingman(noise);
  scene.add(playerShip.group, wingman.group);
  const enemies = createEnemies(scene, noise, mats);
  const boss = createBoss(scene, noise, mats);
  const powerups = createPowerups(scene, powerupsMap, mats);
  const effects = createEffects(scene, noise, post, toX, toY);

  const boltGeometry = new THREE.CapsuleGeometry(0.5, 1.0, 5, 10);
  boltGeometry.rotateZ(Math.PI / 2);
  const playerBolts = new THREE.InstancedMesh(
    boltGeometry,
    new THREE.MeshBasicMaterial({ color: new THREE.Color(1.8, 6.2, 11.5) }),
    MAX_PLAYER_BOLTS,
  );
  playerBolts.frustumCulled = false;
  playerBolts.count = 0;

  const megaCoreGeo = new THREE.CapsuleGeometry(0.5, 2.2, 6, 12);
  const megaCores = new THREE.InstancedMesh(
    megaCoreGeo,
    new THREE.MeshBasicMaterial({ color: new THREE.Color(4.5, 2.8, 6.2) }),
    MAX_MEGA_BOLTS,
  );
  megaCores.frustumCulled = false;
  megaCores.count = 0;

  const megaUniforms = { uTime: { value: 0 } };
  const megaSheathGeo = new THREE.PlaneGeometry(1, 1);
  const megaSheaths = new THREE.InstancedMesh(
    megaSheathGeo,
    new THREE.ShaderMaterial({
      vertexShader: MEGA_SHEATH_VERTEX,
      fragmentShader: MEGA_SHEATH_FRAGMENT,
      uniforms: megaUniforms,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
    MAX_MEGA_BOLTS,
  );
  megaSheaths.frustumCulled = false;
  megaSheaths.renderOrder = 8;
  megaSheaths.count = 0;

  const orbGeo = new THREE.SphereGeometry(1, 12, 10);
  const enemyOuter = new THREE.InstancedMesh(
    orbGeo,
    new THREE.MeshBasicMaterial({ color: 0xffffff }),
    MAX_ENEMY_BOLTS,
  );
  enemyOuter.frustumCulled = false;
  enemyOuter.count = 0;
  enemyOuter.setColorAt(0, new THREE.Color(1, 1, 1));

  const enemyCore = new THREE.InstancedMesh(
    orbGeo,
    new THREE.MeshBasicMaterial({ color: new THREE.Color(7.5, 7.2, 7.0) }),
    MAX_ENEMY_BOLTS,
  );
  enemyCore.frustumCulled = false;
  enemyCore.count = 0;

  scene.add(playerBolts, megaCores, megaSheaths, enemyOuter, enemyCore);

  const matrix = new THREE.Matrix4();
  const quaternion = new THREE.Quaternion();
  const axis = new THREE.Vector3(0, 0, 1);
  const place = new THREE.Vector3();
  const stretch = new THREE.Vector3();
  const tintColor = new THREE.Color();

  function applySize() {
    const pixels = dpr * quality;
    renderer.setPixelRatio(pixels);
    renderer.setSize(cssWidth, cssHeight, false);
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    post.resize(size.x, size.y, width, height, quality < 0.7 ? 0 : 4);
    sky.resize(renderer, width, height, size.x / width);
  }

  function setQuality(value) {
    quality = value;
    speed.skip = 3;
    speed.frames = [];
    speed.total = 0;
    applySize();
  }

  function watchSpeed(frameSeconds) {
    if (speed.settled) return;
    if (speed.skip > 0) {
      speed.skip -= 1;
      return;
    }
    speed.frames.push(frameSeconds);
    speed.total += Math.min(0.25, frameSeconds);
    if (speed.total < 1) return;
    speed.frames.sort((a, b) => a - b);
    const typical = speed.frames[speed.frames.length >> 1];
    speed.frames = [];
    speed.total = 0;
    if (speed.before && typical > speed.before * 0.92) {
      speed.settled = true;
      setQuality(speed.quality);
      return;
    }
    speed.before = 0;
    if (typical > 0.021 && quality > MIN_QUALITY) {
      speed.before = typical;
      speed.quality = quality;
      const step = THREE.MathUtils.clamp(Math.sqrt(0.016 / typical), 0.5, 0.85);
      setQuality(Math.max(MIN_QUALITY, quality * step));
    }
  }

  canvas.addEventListener("webglcontextrestored", () => {
    noise.bake(renderer);
    bakeEnvironment(renderer, scene);
    sky.rebake(renderer);
    mats.refreshTextures();
  });

  renderer.compile(scene, camera);

  return {
    resize(world, css, pixelRatio) {
      width = world.width;
      height = world.height;
      cssWidth = css.width;
      cssHeight = css.height;
      dpr = pixelRatio;
      camera.aspect = width / height;
      camera.position.z =
        height / 2 / Math.tan(THREE.MathUtils.degToRad(FIELD_OF_VIEW / 2));
      camera.updateProjectionMatrix();
      applySize();
    },
    setWave(wave) {
      themeIndex = (wave - 1) % THEMES.length;
      rocks.setTheme(themeIndex);
      sky.setTheme(renderer, themeIndex);
      rim.color.setHex(THEMES[themeIndex].rim);
    },
    rockBreak(rock, reduced) {
      effects.rockBreak(rock, THEMES[themeIndex], reduced);
    },
    enemyExplode: effects.enemyExplode,
    bossExplode: effects.bossExplode,
    playerExplode: effects.playerExplode,
    hitSpark: effects.hitSpark,
    muzzle: effects.muzzle,
    carrierLaunch: effects.carrierLaunch,
    powerupPulse: effects.powerupPulse,
    shieldBreak: effects.shieldBreak,
    bombBlast: effects.bombBlast,
    freezeBurst: effects.freezeBurst,
    render(view, frameSeconds, dt, reduced) {
      watchSpeed(frameSeconds);
      time += dt;
      megaUniforms.uTime.value = time;

      const freezeTarget = view.freeze > 0 ? Math.min(1, view.freeze * 1.4) : 0;
      if (dt > 0) {
        freezeVisual += (freezeTarget - freezeVisual) * (1 - Math.exp(-dt * 8));
      } else {
        freezeVisual = freezeTarget;
      }
      freezeUniform.value = freezeVisual;

      const isPlaying = view.state === "playing";
      const speedScale = isPlaying ? (view.freeze > 0 ? 0.35 : 1) : 0.25;
      const offsetX = view.player ? (view.player.x / width - 0.5) * 2 : 0;
      sky.update(time, dt, speedScale, offsetX, reduced);

      const rockList = [];
      let activeBoss = null;
      for (const e of view.enemies) {
        if (e.type === "rock") rockList.push(e);
        else if (e.type === "boss") activeBoss = e;
      }
      rocks.update(rockList, toX, toY, time, dt, reduced);
      enemies.update(view.enemies, view.player, toX, toY, time, dt, reduced);
      boss.update(activeBoss, toX, toY, time, dt, reduced);
      powerups.update(view.powerups, toX, toY, time, reduced);

      if (activeBoss) {
        bossLight.position.set(toX(activeBoss.x), toY(activeBoss.y) - 10, 72);
        const angry = activeBoss.hp < activeBoss.maxHp / 2;
        bossLight.color.setHex(angry ? 0xff2f2f : 0xfde047);
        bossLight.intensity = 1600;
        effects.bossDamageSmoke(activeBoss, dt, reduced);
      } else {
        bossLight.intensity = 0;
      }

      if (view.freeze > 0 && isPlaying) {
        effects.freezeMotes(width, height, dt, reduced);
      }

      const showPlayer =
        Boolean(view.player) && view.state !== "over" && view.state !== "menu";
      playerShip.group.visible = showPlayer;
      wingman.group.visible = showPlayer && Boolean(view.wingman);
      if (showPlayer) {
        const p = view.player;
        playerShip.group.position.set(toX(p.x), toY(p.y), 0);
        playerShip.update(p, time, dt, reduced);
        engineLight.position.set(toX(p.x), toY(p.y) - 30, 20);
        engineLight.color.setHex(
          p.mega > 0 ? 0xc084fc : p.rapid > 0 ? 0xfb923c : 0x5fb4ff,
        );
        engineLight.intensity = p.mega > 0 ? 1500 : p.rapid > 0 ? 1200 : 900;
        if (isPlaying && !reduced && dt > 0 && Math.random() < 0.55) {
          effects.exhaust(p.x, p.y);
        }
        if (view.wingman) {
          wingman.group.position.set(
            toX(view.wingman.x),
            toY(view.wingman.y),
            2,
          );
          wingman.update(view.wingman, time, dt, reduced);
        }
      } else {
        engineLight.intensity = 0;
      }

      let normalCount = 0;
      let megaCount = 0;
      const megaList = [];
      for (const b of view.bullets) {
        if (b.mega) {
          if (megaCount < MAX_MEGA_BOLTS) {
            const angle = Math.atan2(-b.vy, b.vx) - Math.PI / 2;
            matrix.compose(
              place.set(toX(b.x), toY(b.y), 2),
              quaternion.setFromAxisAngle(axis, angle),
              stretch.set(5.6, 26, 5.6),
            );
            megaCores.setMatrixAt(megaCount, matrix);
            matrix.compose(
              place.set(toX(b.x), toY(b.y), 4),
              quaternion.setFromAxisAngle(axis, angle),
              stretch.set(32, 92, 1),
            );
            megaSheaths.setMatrixAt(megaCount, matrix);
            megaCount += 1;
            megaList.push(b);
            if (!reduced && isPlaying) effects.megaTrail(b.x, b.y);
          }
        } else if (normalCount < MAX_PLAYER_BOLTS) {
          matrix.compose(
            place.set(toX(b.x), toY(b.y), 0),
            quaternion.setFromAxisAngle(axis, Math.atan2(-b.vy, b.vx)),
            stretch.set(14, 5.2, 5.2),
          );
          playerBolts.setMatrixAt(normalCount, matrix);
          normalCount += 1;
        }
      }
      playerBolts.count = normalCount;
      playerBolts.instanceMatrix.needsUpdate = true;
      megaCores.count = megaCount;
      megaCores.instanceMatrix.needsUpdate = true;
      megaSheaths.count = megaCount;
      megaSheaths.instanceMatrix.needsUpdate = true;

      let enemyBoltCount = 0;
      for (const b of view.enemyBullets) {
        if (enemyBoltCount >= MAX_ENEMY_BOLTS) break;
        const r = b.r || 5;
        matrix.compose(
          place.set(toX(b.x), toY(b.y), 2),
          quaternion.identity(),
          stretch.setScalar(r * 1.25),
        );
        enemyOuter.setMatrixAt(enemyBoltCount, matrix);
        tintColor.set(b.color || "#fde047").multiplyScalar(2.6);
        enemyOuter.setColorAt(enemyBoltCount, tintColor);
        matrix.compose(
          place.set(toX(b.x), toY(b.y), 5),
          quaternion.identity(),
          stretch.setScalar(r * 0.62),
        );
        enemyCore.setMatrixAt(enemyBoltCount, matrix);
        enemyBoltCount += 1;
      }
      enemyOuter.count = enemyBoltCount;
      enemyOuter.instanceMatrix.needsUpdate = true;
      if (enemyOuter.instanceColor) enemyOuter.instanceColor.needsUpdate = true;
      enemyCore.count = enemyBoltCount;
      enemyCore.instanceMatrix.needsUpdate = true;

      boltLights.forEach((light, i) => {
        if (megaList.length > i) {
          const b = megaList[megaList.length - 1 - i];
          light.color.setHex(0xc084fc);
          light.intensity = 1800;
          light.position.set(toX(b.x), toY(b.y), 32);
        } else {
          const b = view.bullets[view.bullets.length - 1 - i * 3];
          light.color.setHex(0x5cc4ff);
          light.intensity = b ? 750 : 0;
          if (b) light.position.set(toX(b.x), toY(b.y), 26);
        }
      });

      effects.update(dt);

      const shake = reduced ? 0 : view.shake * 14;
      camera.position.x = (Math.random() - 0.5) * shake;
      camera.position.y = (Math.random() - 0.5) * shake;

      const flash =
        !reduced && view.flash > 0.001
          ? { color: view.flashColor || [1, 1, 1], power: view.flash * 0.28 }
          : null;

      renderer.setRenderTarget(post.target);
      renderer.clear();
      renderer.render(scene, camera);
      post.render(renderer, time, dt, freezeVisual, flash);
    },
  };
}
