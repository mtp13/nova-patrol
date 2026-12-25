"use strict";

const RELAY_URL = "wss://nova-patrol-relay.workers.dev";
const ROOM_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function generateRoomCode(rng = Math.random) {
  let code = "";
  for (let i = 0; i < 4; i++) {
    code += ROOM_ALPHABET[Math.floor(rng() * ROOM_ALPHABET.length)];
  }
  return code;
}

function normalizeRoomCode(raw) {
  const cleaned = String(raw || "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
  return /^[A-Z2-9]{4}$/.test(cleaned) ? cleaned : null;
}

function rockShapeFromSeed(points, seed) {
  let s = seed | 0;
  const next = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
  return Array.from({ length: points }, (_, i) => ({
    a: (i / points) * Math.PI * 2,
    m: 0.75 + next() * 0.35,
  }));
}

function initNovaPatrol() {
  const W = 480;
  const H = 720;
  const TAU = Math.PI * 2;

  const canvas = document.getElementById("game");
  const ctx = canvas.getContext("2d");
  const overlay = document.getElementById("overlay");
  const overlayTitle = document.getElementById("overlay-title");
  const overlayBody = document.getElementById("overlay-body");
  const overlayBest = document.getElementById("overlay-best");
  const startBtn = document.getElementById("start-btn");
  const pauseBtn = document.getElementById("pause-btn");
  const muteBtn = document.getElementById("mute-btn");
  const bombBtn = document.getElementById("bomb-btn");
  const coopPanel = document.getElementById("coop-panel");
  const coopActions = document.getElementById("coop-actions");
  const hostBtn = document.getElementById("host-btn");
  const joinToggleBtn = document.getElementById("join-toggle-btn");
  const coopJoinForm = document.getElementById("coop-join-form");
  const roomCodeInput = document.getElementById("room-code-input");
  const joinBtn = document.getElementById("join-btn");
  const coopLobby = document.getElementById("coop-lobby");
  const lobbyCode = document.getElementById("lobby-code");
  const lobbyStatus = document.getElementById("lobby-status");
  const cancelCoopBtn = document.getElementById("cancel-coop-btn");
  const coopError = document.getElementById("coop-error");

  const rand = (a, b) => a + Math.random() * (b - a);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const dist2 = (a, b) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
  const hits = (a, b) => dist2(a, b) < (a.r + b.r) ** 2;

  function pickWeighted(table) {
    let total = 0;
    for (const [, w] of table) total += w;
    let roll = Math.random() * total;
    for (const [item, w] of table) {
      roll -= w;
      if (roll <= 0) return item;
    }
    return table[table.length - 1][0];
  }

  const store = {
    get(key, fallback) {
      try {
        const v = localStorage.getItem(key);
        return v === null ? fallback : v;
      } catch (err) {
        console.warn("localStorage read failed:", err);
        return fallback;
      }
    },
    set(key, value) {
      try {
        localStorage.setItem(key, String(value));
      } catch (err) {
        console.warn("localStorage write failed:", err);
      }
    },
  };

  const SOUNDS = {
    shoot: { wave: "square", f0: 900, f1: 500, d: 0.05, v: 0.015 },
    mega: { wave: "sawtooth", f0: 520, f1: 1100, d: 0.08, v: 0.03 },
    hit: { wave: "square", f0: 320, f1: 160, d: 0.05, v: 0.03 },
    boom: { wave: "sawtooth", f0: 220, f1: 40, d: 0.35, v: 0.07 },
    big: { wave: "sawtooth", f0: 160, f1: 25, d: 1.2, v: 0.15 },
    power: { wave: "triangle", f0: 400, f1: 1300, d: 0.25, v: 0.08 },
    freeze: { wave: "sine", f0: 1100, f1: 280, d: 0.45, v: 0.09 },
    hurt: { wave: "sawtooth", f0: 420, f1: 50, d: 0.6, v: 0.12 },
    bomb: { wave: "sawtooth", f0: 140, f1: 30, d: 0.9, v: 0.15 },
    wave: { wave: "triangle", f0: 500, f1: 1000, d: 0.4, v: 0.07 },
    dive: { wave: "sine", f0: 1200, f1: 300, d: 0.4, v: 0.04 },
    revive: { wave: "triangle", f0: 360, f1: 960, d: 0.35, v: 0.09 },
  };
  let audio = null;
  let muted = store.get("nova-patrol-muted", "0") === "1";

  function sound(name) {
    if (net.mode === "host") netEvents.push(["snd", name]);
    playLocalSound(name);
  }

  function playLocalSound(name) {
    if (muted) return;
    const s = SOUNDS[name];
    if (!s) return;
    try {
      audio ??= new (window.AudioContext || window.webkitAudioContext)();
      if (audio.state !== "running") {
        audio.resume().catch((err) => {
          console.warn("AudioContext resume failed:", err);
        });
      }
      const t = audio.currentTime;
      const osc = audio.createOscillator();
      const gain = audio.createGain();
      osc.type = s.wave;
      osc.frequency.setValueAtTime(s.f0, t);
      osc.frequency.exponentialRampToValueAtTime(s.f1, t + s.d);
      gain.gain.setValueAtTime(s.v, t);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + s.d);
      osc.connect(gain).connect(audio.destination);
      osc.start(t);
      osc.stop(t + s.d);
    } catch (err) {
      console.warn("Sound playback failed:", err);
    }
  }

  function updateMuteButton() {
    muteBtn.textContent = muted ? "🔇" : "🔊";
    muteBtn.setAttribute("aria-label", muted ? "Unmute sound" : "Mute sound");
  }

  const SHIP_STYLES = [
    {
      body: "#e0f2fe",
      glow: "#7dd3fc",
      cockpit: "#0ea5e9",
      bullet: "#bae6fd",
      bulletGlow: "#7dd3fc",
      label: "P1",
    },
    {
      body: "#ffedd5",
      glow: "#fb923c",
      cockpit: "#ea580c",
      bullet: "#fde68a",
      bulletGlow: "#fb923c",
      label: "P2",
    },
  ];

  const net = {
    mode: "solo",
    ws: null,
    room: "",
    peerConnected: false,
    sendTimer: 0,
    guestInput: { x: (W * 2) / 3, y: H - 90, hasTarget: false },
    pendingBomb: false,
  };
  let netEvents = [];

  let state = "menu";
  let best = Number(store.get("nova-patrol-best", "0")) || 0;
  let bestWave = Number(store.get("nova-patrol-best-wave", "0")) || 0;
  let players = [];
  let bullets = [];
  let enemyBullets = [];
  let enemies = [];
  let powerups = [];
  let particles = [];
  let floaters = [];
  let spawnQueue = [];
  let spawnTimer = 0;
  let wave = 1;
  let waveDone = false;
  let nextWaveTimer = 0;
  let banner = null;
  let combo = 1;
  let comboTimer = 0;
  let freezeTimer = 0;
  let shake = 0;
  let flash = 0;
  let time = 0;
  let rockSeedCounter = 1;
  const menuBodyHtml = overlayBody.innerHTML;

  const stars = Array.from({ length: 90 }, () => ({
    x: rand(0, W),
    y: rand(0, H),
    speed: rand(20, 140),
    size: rand(0.5, 2),
  }));

  function makePlayer(id, x) {
    return {
      id,
      x,
      y: H - 90,
      r: 12,
      lives: 3,
      inv: 0,
      fireCd: 0,
      wingCd: 0,
      weapon: 1,
      rapid: 0,
      shield: 0,
      mega: 0,
      wingman: 0,
      bombs: 1,
      score: 0,
    };
  }

  function localPlayer() {
    if (net.mode === "guest") return players[1] ?? players[0];
    return players[0];
  }

  function livingPlayers() {
    return players.filter((p) => p.lives > 0);
  }

  function totalScore() {
    return players.reduce((sum, p) => sum + p.score, 0);
  }

  function nearestLivingPlayer(x, y) {
    const alive = livingPlayers();
    if (!alive.length) return players[0];
    let bestP = alive[0];
    let bestD = dist2({ x, y }, bestP);
    for (let i = 1; i < alive.length; i++) {
      const d = dist2({ x, y }, alive[i]);
      if (d < bestD) {
        bestD = d;
        bestP = alive[i];
      }
    }
    return bestP;
  }

  function resetGame() {
    if (net.mode === "host") {
      players = [makePlayer(0, W / 3), makePlayer(1, (W * 2) / 3)];
      net.guestInput = { x: (W * 2) / 3, y: H - 90, hasTarget: false };
      net.pendingBomb = false;
    } else {
      players = [makePlayer(0, W / 2)];
    }
    bullets = [];
    enemyBullets = [];
    enemies = [];
    powerups = [];
    particles = [];
    floaters = [];
    netEvents = [];
    combo = 1;
    comboTimer = 0;
    freezeTimer = 0;
    shake = 0;
    flash = 0;
    startWave(1);
  }

  function showBanner(text, sub = "") {
    banner = { text, sub, t: 2.2 };
  }

  function startWave(n) {
    wave = n;
    waveDone = false;
    nextWaveTimer = 0;
    spawnQueue = [];
    spawnTimer = 2;

    if (net.mode === "host" && n > 1) {
      for (const p of players) {
        if (p.lives <= 0) {
          p.lives = 2;
          p.inv = 2.6;
          p.x = p.id === 0 ? W / 3 : (W * 2) / 3;
          p.y = H - 90;
          addFloater(
            p.x,
            p.y - 24,
            `${SHIP_STYLES[p.id].label} REVIVED!`,
            SHIP_STYLES[p.id].glow,
          );
          sound("revive");
        }
      }
    }

    const coopScale = players.length > 1 ? 1.35 : 1;
    if (n % 5 === 0) {
      showBanner(`WAVE ${n}`, "BOSS INCOMING!");
      spawnQueue.push({ type: "boss", gap: 0 });
    } else {
      showBanner(`WAVE ${n}`, n === 1 ? "Get ready!" : "");
      const table = [["scout", 9]];
      if (n >= 2) table.push(["zig", 6], ["bot", 5], ["squad", 2]);
      if (n >= 3) table.push(["rock", 4]);
      if (n >= 4) table.push(["gunner", 3 + n * 0.25], ["carrier", 2.5]);
      if (n >= 5) table.push(["mech", 3 + n * 0.25]);
      if (n >= 6) table.push(["diver", 4 + n * 0.25]);
      const count = Math.round((8 + n * 2) * coopScale);
      const gap = Math.max(0.24, (1.05 - n * 0.065) / coopScale);
      for (let i = 0; i < count; i++) {
        spawnQueue.push({ type: pickWeighted(table), gap });
      }
    }
    sound("wave");
  }

  function makeEnemy(type, x = rand(34, W - 34)) {
    const s = 1 + (wave - 1) * 0.045;
    switch (type) {
      case "scout":
        return {
          type,
          x,
          y: -20,
          r: 12,
          hp: 1,
          vy: rand(110, 150) * s,
          pts: 100,
          color: "#5eead4",
        };
      case "zig":
        return {
          type,
          x,
          y: -20,
          r: 13,
          hp: 2,
          baseX: clamp(x, 100, W - 100),
          phase: rand(0, TAU),
          amp: rand(40, 90),
          vy: 85 * s,
          pts: 150,
          color: "#f472b6",
        };
      case "bot":
        return {
          type,
          x: clamp(x, 42, W - 42),
          y: -26,
          r: 16,
          hp: 4,
          vy: 64 * s,
          fireCd: rand(1.1, 1.9),
          pts: 220,
          color: "#4ade80",
        };
      case "carrier":
        return {
          type,
          x: clamp(x, 60, W - 60),
          y: -36,
          r: 26,
          hp: 11,
          targetY: rand(85, 165),
          vx: Math.random() < 0.5 ? -55 : 55,
          spawnCd: 2.2,
          life: 0,
          pts: 500,
          color: "#c084fc",
        };
      case "mech":
        return {
          type,
          x: clamp(x, 48, W - 48),
          y: -30,
          r: 19,
          hp: 7,
          targetY: rand(80, 210),
          vx: Math.random() < 0.5 ? -85 : 85,
          fireCd: rand(1.3, 2.0),
          life: 0,
          pts: 400,
          color: "#f97316",
        };
      case "gunner":
        return {
          type,
          x,
          y: -24,
          r: 17,
          hp: 5,
          targetY: rand(70, 250),
          vx: Math.random() < 0.5 ? -70 : 70,
          fireCd: rand(1, 2),
          life: 0,
          pts: 300,
          color: "#facc15",
        };
      case "rock": {
        const seed = rockSeedCounter++;
        return {
          type,
          x,
          y: -30,
          r: 26,
          hp: 6,
          vx: rand(-40, 40),
          vy: rand(55, 85) * s,
          rot: 0,
          spin: rand(-2, 2),
          seed,
          shape: rockShapeFromSeed(10, seed),
          big: true,
          pts: 200,
          color: "#a8a29e",
        };
      }
      case "diver":
        return {
          type,
          x,
          y: -20,
          r: 13,
          hp: 2,
          mode: "enter",
          targetY: rand(70, 200),
          wait: rand(0.6, 1.4),
          vx: 0,
          vy: 0,
          pts: 250,
          color: "#fb923c",
        };
      case "boss": {
        const level = wave / 5;
        const coopMult = players.length > 1 ? 1.5 : 1;
        const hp = Math.round((75 + wave * 15) * coopMult);
        return {
          type,
          x: W / 2,
          y: -90,
          r: 46,
          hp,
          maxHp: hp,
          level,
          mode: "enter",
          t: 0,
          fireCd: 2,
          pattern: 0,
          pts: 5000 * level,
          color: ["#a78bfa", "#f87171", "#34d399", "#60a5fa"][(level - 1) % 4],
        };
      }
    }
    return null;
  }

  function spawn(type) {
    if (type === "squad") {
      const cx = rand(110, W - 110);
      for (let i = -2; i <= 2; i++) {
        const e = makeEnemy("scout", cx + i * 38);
        e.y = -20 - Math.abs(i) * 30;
        e.vy = 130 * (1 + (wave - 1) * 0.045);
        enemies.push(e);
      }
    } else {
      enemies.push(makeEnemy(type));
    }
  }

  function fireAt(e, speed, spread = 0, color = "#fde047") {
    const target = nearestLivingPlayer(e.x, e.y);
    const a = Math.atan2(target.y - e.y, target.x - e.x) + spread;
    enemyBullets.push({
      x: e.x,
      y: e.y,
      vx: Math.cos(a) * speed,
      vy: Math.sin(a) * speed,
      r: 5,
      color,
    });
  }

  function fireAngle(e, angle, speed, color = "#f9a8d4") {
    enemyBullets.push({
      x: e.x,
      y: e.y + 20,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      r: 6,
      color,
    });
  }

  const bulletSpeed = () => 170 + wave * 7;

  function updateEnemy(e, dt) {
    const s = 1 + (wave - 1) * 0.045;
    switch (e.type) {
      case "scout":
        e.y += e.vy * dt;
        break;
      case "zig":
        e.y += e.vy * dt;
        e.phase += dt * 3;
        e.x = e.baseX + Math.sin(e.phase) * e.amp;
        break;
      case "bot":
        e.y += e.vy * dt;
        e.fireCd -= dt;
        if (e.fireCd <= 0 && e.y > 20 && e.y < H - 180) {
          enemyBullets.push(
            {
              x: e.x - 10,
              y: e.y + 12,
              vx: 0,
              vy: bulletSpeed(),
              r: 5,
              color: "#86efac",
            },
            {
              x: e.x + 10,
              y: e.y + 12,
              vx: 0,
              vy: bulletSpeed(),
              r: 5,
              color: "#86efac",
            },
          );
          e.fireCd = Math.max(1.2, 2.2 - wave * 0.06);
        }
        break;
      case "carrier":
        e.life += dt;
        if (e.life > 16) {
          e.y += 120 * dt;
        } else if (e.y < e.targetY) {
          e.y += 75 * dt;
        } else {
          e.x += e.vx * dt;
          if (e.x < 44 || e.x > W - 44) {
            e.vx = -e.vx;
            e.x = clamp(e.x, 44, W - 44);
          }
          e.spawnCd -= dt;
          if (e.spawnCd <= 0 && enemies.length < 22) {
            const drone = makeEnemy("scout", e.x);
            drone.y = e.y + 20;
            enemies.push(drone);
            e.spawnCd = Math.max(1.7, 2.8 - wave * 0.07);
          }
        }
        break;
      case "mech":
        e.life += dt;
        if (e.life > 14) {
          e.y += 150 * dt;
        } else if (e.y < e.targetY) {
          e.y += 105 * dt;
        } else {
          e.x += e.vx * dt;
          if (e.x < 36 || e.x > W - 36) {
            e.vx = -e.vx;
            e.x = clamp(e.x, 36, W - 36);
          }
          e.fireCd -= dt;
          if (e.fireCd <= 0) {
            for (const off of [-0.18, 0, 0.18]) {
              fireAt(e, bulletSpeed() * 1.12, off, "#fb923c");
            }
            e.fireCd = Math.max(1.1, 2.1 - wave * 0.06);
          }
        }
        break;
      case "gunner":
        e.life += dt;
        if (e.life > 14) {
          e.y += 140 * dt;
        } else if (e.y < e.targetY) {
          e.y += 90 * dt;
        } else {
          e.x += e.vx * dt;
          if (e.x < 30 || e.x > W - 30) {
            e.vx = -e.vx;
            e.x = clamp(e.x, 30, W - 30);
          }
          e.fireCd -= dt;
          if (e.fireCd <= 0) {
            fireAt(e, bulletSpeed());
            if (wave >= 9) {
              fireAt(e, bulletSpeed(), 0.25);
              fireAt(e, bulletSpeed(), -0.25);
            }
            e.fireCd = Math.max(0.9, 2.3 - wave * 0.08);
          }
        }
        break;
      case "rock":
        e.x += e.vx * dt;
        e.y += e.vy * dt;
        e.rot += e.spin * dt;
        if (e.x < e.r || e.x > W - e.r) {
          e.vx = -e.vx;
          e.x = clamp(e.x, e.r, W - e.r);
        }
        break;
      case "diver":
        if (e.mode === "enter") {
          e.y += 140 * dt;
          if (e.y >= e.targetY) e.mode = "wait";
        } else if (e.mode === "wait") {
          e.wait -= dt;
          e.x += Math.sin(time * 10) * 30 * dt;
          if (e.wait <= 0) {
            const target = nearestLivingPlayer(e.x, e.y);
            const a = Math.atan2(target.y - e.y, target.x - e.x);
            const sp = 330 * s;
            e.vx = Math.cos(a) * sp;
            e.vy = Math.sin(a) * sp;
            e.mode = "dive";
            sound("dive");
          }
        } else {
          e.x += e.vx * dt;
          e.y += e.vy * dt;
        }
        break;
      case "boss":
        updateBoss(e, dt);
        break;
    }
  }

  function updateBoss(e, dt) {
    e.t += dt;
    if (e.mode === "enter") {
      e.y += 60 * dt;
      if (e.y >= 120) {
        e.mode = "fight";
        e.t = 0;
      }
      return;
    }
    const angry = e.hp < e.maxHp / 2;
    e.x = W / 2 + Math.sin(e.t * (angry ? 1.1 : 0.7)) * (W / 2 - 70);
    e.y = 120 + Math.sin(e.t * 1.7) * 20;
    e.fireCd -= dt;
    if (e.fireCd > 0) return;

    const sp = bulletSpeed();
    const pattern = e.pattern % (e.level >= 2 ? 4 : 3);
    if (pattern === 0) {
      const n = 5 + e.level * 2;
      for (let i = 0; i < n; i++) {
        fireAngle(e, Math.PI / 2 + (i - (n - 1) / 2) * 0.18, sp);
      }
      e.fireCd = angry ? 0.9 : 1.3;
    } else if (pattern === 1) {
      for (let i = -1; i <= 1; i++) fireAt(e, sp * 1.3, i * 0.12);
      e.fireCd = angry ? 0.45 : 0.7;
    } else if (pattern === 2) {
      const n = 14 + e.level * 2;
      const off = Math.random() * TAU;
      for (let i = 0; i < n; i++) {
        fireAngle(e, off + (i / n) * TAU, sp * 0.8, "#c4b5fd");
      }
      e.fireCd = angry ? 1.1 : 1.5;
    } else {
      const helper = e.level >= 2 ? "bot" : "scout";
      enemies.push(makeEnemy(helper, e.x - 60), makeEnemy(helper, e.x + 60));
      e.fireCd = 1.3;
    }
    e.burst = (e.burst ?? 0) + 1;
    if (e.burst >= (pattern === 1 ? 4 : 2)) {
      e.burst = 0;
      e.pattern++;
    }
  }

  function addFloater(x, y, text, color = "#fde047") {
    floaters.push({ x, y, text, t: 1.0, color });
    if (net.mode === "host") {
      netEvents.push(["flt", Math.round(x), Math.round(y), text, color]);
    }
  }

  function damageEnemy(e, dmg, ownerId = 0) {
    e.hp -= dmg;
    e.flash = 0.08;
    if (e.hp <= 0 && !e.dead) killEnemy(e, ownerId);
    else if (e.type === "boss") sound("hit");
  }

  function killEnemy(e, ownerId = 0) {
    e.dead = true;
    const pts = e.pts * combo;
    const scorer = players[ownerId] ?? players[0];
    if (scorer) scorer.score += pts;
    addFloater(e.x, e.y, combo > 1 ? `${pts} x${combo}` : `${pts}`);
    combo = Math.min(8, combo + 1);
    comboTimer = 1.6;

    if (e.type === "boss") {
      explode(e.x, e.y, e.color, 110, 380);
      explode(e.x, e.y, "#ffffff", 50, 250);
      shake = 0.8;
      flash = 0.4;
      sound("big");
      dropPowerup(e.x - 36, e.y, "L");
      dropPowerup(e.x, e.y, "M");
      dropPowerup(e.x + 36, e.y, "P");
      enemyBullets = [];
      return;
    }
    explode(e.x, e.y, e.color, Math.round(e.r * 1.5), 180);
    sound("boom");

    if (e.type === "rock" && e.big) {
      for (const dir of [-1, 1]) {
        const seed = rockSeedCounter++;
        enemies.push({
          ...makeEnemy("rock", e.x),
          y: e.y,
          r: 14,
          hp: 2,
          vx: dir * rand(60, 110),
          vy: e.vy * 1.2,
          seed,
          shape: rockShapeFromSeed(8, seed),
          big: false,
          pts: 75,
        });
      }
    }
    const chance =
      {
        carrier: 0.9,
        mech: 0.45,
        gunner: 0.35,
        bot: 0.25,
        diver: 0.16,
        rock: 0.14,
      }[e.type] ?? 0.08;
    if (Math.random() < chance) dropPowerup(e.x, e.y);
  }

  const POWERUPS = {
    P: { color: "#60a5fa", label: "P" },
    R: { color: "#fb923c", label: "R" },
    S: { color: "#34d399", label: "S" },
    M: { color: "#c084fc", label: "M" },
    W: { color: "#22d3ee", label: "W" },
    F: { color: "#38bdf8", label: "F" },
    B: { color: "#f87171", label: "B" },
    L: { color: "#f472b6", label: "♥" },
  };

  function dropPowerup(x, y, kind) {
    const table = [
      ["P", 26],
      ["R", 18],
      ["S", 16],
      ["M", 14],
      ["W", 12],
      ["F", 10],
      ["B", 10],
    ];
    if (players.some((p) => p.lives < 5)) table.push(["L", 6]);
    powerups.push({
      x,
      y,
      r: 12,
      vy: 85,
      kind: kind ?? pickWeighted(table),
      t: 0,
    });
  }

  function collect(player, p) {
    let text = "";
    switch (p.kind) {
      case "P":
        if (player.weapon < 4) {
          player.weapon++;
          text = "MORE GUNS!";
        } else {
          player.score += 500;
          text = "+500";
        }
        sound("power");
        break;
      case "R":
        player.rapid = 8;
        text = "RAPID FIRE!";
        sound("power");
        break;
      case "S":
        player.shield = 12;
        text = "SHIELD!";
        sound("power");
        break;
      case "M":
        player.mega = 7;
        text = "MEGA LASER!";
        sound("power");
        break;
      case "W":
        player.wingman = 14;
        text = "WINGMAN BOT!";
        sound("power");
        break;
      case "F":
        freezeTimer = 5;
        flash = 0.25;
        text = "FREEZE PULSE!";
        sound("freeze");
        break;
      case "B":
        player.bombs = Math.min(3, player.bombs + 1);
        text = "+1 BOMB";
        sound("power");
        break;
      case "L":
        player.lives = Math.min(5, player.lives + 1);
        text = "+1 LIFE";
        sound("power");
        break;
    }
    addFloater(p.x, p.y, text, POWERUPS[p.kind].color);
  }

  function fireFor(p) {
    if (p.mega > 0) {
      bullets.push({
        x: p.x,
        y: p.y - 22,
        vx: 0,
        vy: -760,
        r: 9,
        owner: p.id,
        mega: true,
        dmg: 2,
      });
      sound("mega");
      return;
    }
    const shots = {
      1: [[0, 0]],
      2: [
        [-7, 0],
        [7, 0],
      ],
      3: [
        [0, 0],
        [-10, -0.14],
        [10, 0.14],
      ],
      4: [
        [-6, 0],
        [6, 0],
        [-12, -0.2],
        [12, 0.2],
      ],
    }[p.weapon];
    for (const [dx, angle] of shots) {
      bullets.push({
        x: p.x + dx,
        y: p.y - 16,
        vx: Math.sin(angle) * 650,
        vy: -Math.cos(angle) * 650,
        r: 4,
        owner: p.id,
        mega: false,
        dmg: 1,
      });
    }
    sound("shoot");
  }

  function fireWingmanFor(p) {
    const wx = p.x + Math.cos(time * 4.5 + p.id * Math.PI) * 32;
    const wy = p.y - 6 + Math.sin(time * 4.5 + p.id * Math.PI) * 14;
    bullets.push({
      x: wx,
      y: wy - 8,
      vx: 0,
      vy: -680,
      r: 3.5,
      owner: p.id,
      mega: false,
      dmg: 1,
    });
  }

  function hurtPlayer(p) {
    if (p.lives <= 0 || p.inv > 0) return;
    if (p.shield > 0) {
      p.shield = 0;
      p.inv = 1;
      explode(p.x, p.y, "#34d399", 20, 150);
      sound("hit");
      return;
    }
    p.lives--;
    p.weapon = Math.max(1, p.weapon - 1);
    p.rapid = 0;
    p.mega = 0;
    p.inv = 2.2;
    combo = 1;
    shake = 0.5;
    explode(p.x, p.y, SHIP_STYLES[p.id].glow, 40, 220);
    sound("hurt");
    if (p.lives <= 0 && players.length > 1 && livingPlayers().length > 0) {
      addFloater(p.x, p.y, "REVIVES NEXT WAVE!", "#facc15");
    }
    if (livingPlayers().length === 0) gameOver();
  }

  function useBombFor(p) {
    if (state !== "playing" || !p || p.lives <= 0 || p.bombs <= 0) return;
    p.bombs--;
    enemyBullets = [];
    flash = 0.5;
    shake = 0.4;
    sound("bomb");
    for (const e of [...enemies]) {
      damageEnemy(e, e.type === "boss" ? 20 : 12, p.id);
    }
  }

  function useBomb() {
    if (state !== "playing") return;
    if (net.mode === "guest") {
      sendNet({ t: "bomb" });
      return;
    }
    useBombFor(players[0]);
  }

  function explode(x, y, color, count, speed) {
    if (net.mode === "host") {
      netEvents.push([
        "exp",
        Math.round(x),
        Math.round(y),
        color,
        Math.min(60, Math.round(count)),
        Math.round(speed),
      ]);
    }
    spawnLocalParticles(x, y, color, count, speed);
  }

  function spawnLocalParticles(x, y, color, count, speed) {
    for (let i = 0; i < count; i++) {
      const a = rand(0, TAU);
      const sp = rand(0.2, 1) * speed;
      const life = rand(0.3, 0.9);
      particles.push({
        x,
        y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        life,
        max: life,
        color,
        size: rand(1.5, 3.5),
      });
    }
  }

  function sendNet(obj) {
    if (net.ws && net.ws.readyState === WebSocket.OPEN) {
      net.ws.send(JSON.stringify(obj));
    }
  }

  function disconnectCoop() {
    if (net.ws) {
      try {
        net.ws.close();
      } catch (err) {
        console.warn("WebSocket close failed:", err);
      }
    }
    net.ws = null;
    net.mode = "solo";
    net.room = "";
    net.peerConnected = false;
    net.pendingBomb = false;
  }

  function showCoopError(msg) {
    coopError.textContent = msg;
    coopError.hidden = !msg;
  }

  function resetCoopUi() {
    coopPanel.hidden = false;
    coopActions.hidden = false;
    coopJoinForm.hidden = true;
    coopLobby.hidden = true;
    startBtn.hidden = false;
    showCoopError("");
  }

  function connectRoom(roleMode, code) {
    disconnectCoop();
    showCoopError("");
    const clean = normalizeRoomCode(code);
    if (!clean) {
      showCoopError("Enter a 4-letter code (A-Z, 2-9).");
      return;
    }

    net.mode = roleMode;
    net.room = clean;
    coopActions.hidden = true;
    coopJoinForm.hidden = true;
    coopLobby.hidden = false;
    startBtn.hidden = true;
    lobbyCode.textContent = clean;
    lobbyStatus.textContent =
      roleMode === "host"
        ? "Connecting… share this code with your brother!"
        : "Joining room…";

    const ws = new WebSocket(`${RELAY_URL}/room/${clean}`);
    net.ws = ws;

    ws.addEventListener("open", () => {
      if (ws !== net.ws) return;
      lobbyStatus.textContent =
        roleMode === "host"
          ? "Waiting for brother to join…"
          : "Connected! Waiting for host…";
    });

    ws.addEventListener("message", (ev) => {
      if (ws !== net.ws) return;
      let msg;
      try {
        msg = JSON.parse(ev.data);
      } catch {
        return;
      }
      handleNetMessage(msg);
    });

    ws.addEventListener("error", () => {
      if (ws !== net.ws) return;
      disconnectCoop();
      resetCoopUi();
      showCoopError("Could not reach co-op relay. Check Wi-Fi and try again.");
    });

    ws.addEventListener("close", () => {
      if (ws !== net.ws) return;
      const wasPlaying = state === "playing" || state === "paused";
      disconnectCoop();
      if (wasPlaying) {
        state = "menu";
        setOverlay(
          "Co-op Ended",
          "<p>Connection closed. Start solo or host a new room!</p>",
          "Start Solo",
        );
        resetCoopUi();
      }
    });
  }

  function handleNetMessage(msg) {
    if (msg.t === "error" && msg.code === "room_full") {
      disconnectCoop();
      resetCoopUi();
      showCoopError("That room already has 2 players.");
      return;
    }
    if (msg.t === "role") {
      if (net.mode === "host" && msg.role !== "p1") {
        net.mode = "guest";
      } else if (net.mode === "guest" && msg.role === "p1") {
        net.mode = "host";
        lobbyStatus.textContent = "Waiting for brother to join…";
      }
      return;
    }
    if (msg.t === "peer_joined") {
      net.peerConnected = true;
      if (net.mode === "host") {
        startGame();
        sendNet({ t: "start" });
      } else {
        lobbyStatus.textContent = "Brother found! Launching…";
      }
      return;
    }
    if (msg.t === "peer_left") {
      net.peerConnected = false;
      disconnectCoop();
      state = "menu";
      setOverlay(
        "Brother Left",
        "<p>Your co-op partner disconnected.</p>",
        "Start Solo",
      );
      resetCoopUi();
      return;
    }
    if (net.mode === "host") {
      if (msg.t === "in") {
        net.guestInput.x = clamp(Number(msg.x) || W / 2, 12, W - 12);
        net.guestInput.y = clamp(Number(msg.y) || H - 90, H * 0.3, H - 18);
        net.guestInput.hasTarget = true;
      } else if (msg.t === "bomb") {
        net.pendingBomb = true;
      } else if (msg.t === "pause") {
        if (msg.paused && state === "playing") togglePause(true);
        else if (!msg.paused && state === "paused") togglePause(true);
      }
      return;
    }
    if (net.mode === "guest") {
      if (msg.t === "start") {
        guardHistory();
        players = [makePlayer(0, W / 3), makePlayer(1, (W * 2) / 3)];
        bullets = [];
        enemyBullets = [];
        enemies = [];
        powerups = [];
        particles = [];
        floaters = [];
        state = "playing";
        overlay.hidden = true;
        pauseBtn.textContent = "⏸";
        pauseBtn.setAttribute("aria-label", "Pause");
      } else if (msg.t === "pause") {
        if (msg.paused && state === "playing") togglePause(true);
        else if (!msg.paused && state === "paused") togglePause(true);
      } else if (msg.t === "s") {
        applySnapshot(msg);
      }
    }
  }

  function buildSnapshot() {
    const snap = {
      t: "s",
      st: state,
      w: wave,
      cb: combo,
      fr: Number(freezeTimer.toFixed(2)),
      sh: Number(shake.toFixed(2)),
      fl: Number(flash.toFixed(2)),
      bn: banner
        ? [banner.text, banner.sub, Number(banner.t.toFixed(2))]
        : null,
      p: players.map((p) => [
        Math.round(p.x),
        Math.round(p.y),
        p.lives,
        Number(p.inv.toFixed(2)),
        p.weapon,
        Number(p.rapid.toFixed(1)),
        Number(p.shield.toFixed(1)),
        p.bombs,
        Number(p.mega.toFixed(1)),
        Number(p.wingman.toFixed(1)),
        p.score,
      ]),
      e: enemies.map((e) => [
        e.type,
        Math.round(e.x),
        Math.round(e.y),
        e.r,
        e.hp,
        e.maxHp ?? e.hp,
        e.color,
        e.flash > 0 ? 1 : 0,
        Number((e.rot ?? 0).toFixed(2)),
        e.mode ?? "",
        Math.round(e.vx ?? 0),
        Math.round(e.vy ?? 0),
        e.seed ?? 0,
        e.big ? 1 : 0,
      ]),
      b: bullets.map((b) => [
        Math.round(b.x),
        Math.round(b.y),
        b.owner ?? 0,
        b.mega ? 1 : 0,
      ]),
      eb: enemyBullets.map((b) => [
        Math.round(b.x),
        Math.round(b.y),
        b.r,
        b.color,
      ]),
      pu: powerups.map((p) => [
        Math.round(p.x),
        Math.round(p.y),
        p.r,
        p.kind,
        Number(p.t.toFixed(1)),
      ]),
      ev: netEvents,
    };
    netEvents = [];
    return snap;
  }

  function applySnapshot(s) {
    const prevState = state;
    state = s.st;
    wave = s.w;
    combo = s.cb;
    freezeTimer = s.fr;
    shake = Math.max(shake, s.sh);
    flash = Math.max(flash, s.fl);
    banner = s.bn ? { text: s.bn[0], sub: s.bn[1], t: s.bn[2] } : null;

    if (Array.isArray(s.p)) {
      const localPrev = players[1];
      players = s.p.map((arr, idx) => {
        const keepLocalPos =
          idx === 1 && localPrev && (pointer.active || keys.size > 0);
        return {
          id: idx,
          x: keepLocalPos ? localPrev.x : arr[0],
          y: keepLocalPos ? localPrev.y : arr[1],
          r: 12,
          lives: arr[2],
          inv: arr[3],
          weapon: arr[4],
          rapid: arr[5],
          shield: arr[6],
          bombs: arr[7],
          mega: arr[8],
          wingman: arr[9],
          score: arr[10],
          fireCd: 0,
          wingCd: 0,
        };
      });
    }

    enemies = (s.e || []).map((a) => ({
      type: a[0],
      x: a[1],
      y: a[2],
      r: a[3],
      hp: a[4],
      maxHp: a[5],
      color: a[6],
      flash: a[7] ? 0.08 : 0,
      rot: a[8],
      mode: a[9],
      vx: a[10],
      vy: a[11],
      seed: a[12],
      big: Boolean(a[13]),
      shape:
        a[0] === "rock" ? rockShapeFromSeed(a[13] ? 10 : 8, a[12] || 1) : null,
    }));

    bullets = (s.b || []).map((b) => ({
      x: b[0],
      y: b[1],
      owner: b[2],
      mega: Boolean(b[3]),
      r: b[3] ? 9 : 4,
    }));

    enemyBullets = (s.eb || []).map((b) => ({
      x: b[0],
      y: b[1],
      r: b[2],
      color: b[3],
    }));

    powerups = (s.pu || []).map((p) => ({
      x: p[0],
      y: p[1],
      r: p[2],
      kind: p[3],
      t: p[4],
    }));

    for (const ev of s.ev || []) {
      if (ev[0] === "snd") playLocalSound(ev[1]);
      else if (ev[0] === "exp")
        spawnLocalParticles(ev[1], ev[2], ev[3], ev[4], ev[5]);
      else if (ev[0] === "flt")
        floaters.push({
          x: ev[1],
          y: ev[2],
          text: ev[3],
          t: 1.0,
          color: ev[4],
        });
    }

    if (state === "over" && prevState !== "over") {
      showCoopGameOver();
    } else if (state === "playing" && prevState === "over") {
      overlay.hidden = true;
    }
  }

  const keys = new Set();
  const pointer = { active: false, id: null, sx: 0, sy: 0, px: 0, py: 0 };

  function toGame(ev) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((ev.clientX - rect.left) / rect.width) * W,
      y: ((ev.clientY - rect.top) / rect.height) * H,
    };
  }

  canvas.addEventListener("pointerdown", (ev) => {
    if (state !== "playing") return;
    const lp = localPlayer();
    if (!lp) return;
    const p = toGame(ev);
    Object.assign(pointer, {
      active: true,
      id: ev.pointerId,
      sx: p.x,
      sy: p.y,
      px: lp.x,
      py: lp.y,
    });
    canvas.setPointerCapture(ev.pointerId);
    ev.preventDefault();
  });
  canvas.addEventListener("pointermove", (ev) => {
    if (!pointer.active || ev.pointerId !== pointer.id || state !== "playing")
      return;
    const lp = localPlayer();
    if (!lp) return;
    const p = toGame(ev);
    lp.x = clamp(pointer.px + (p.x - pointer.sx) * 1.3, lp.r, W - lp.r);
    lp.y = clamp(pointer.py + (p.y - pointer.sy) * 1.3, H * 0.3, H - lp.r - 6);
    ev.preventDefault();
  });
  const endPointer = (ev) => {
    if (ev.pointerId === pointer.id) pointer.active = false;
  };
  canvas.addEventListener("pointerup", endPointer);
  canvas.addEventListener("pointercancel", endPointer);

  const GAME_KEYS = new Set([
    "ArrowUp",
    "ArrowDown",
    "ArrowLeft",
    "ArrowRight",
    " ",
  ]);
  window.addEventListener("keydown", (ev) => {
    if (GAME_KEYS.has(ev.key) && state === "playing") ev.preventDefault();
    const k = ev.key.toLowerCase();
    keys.add(k);
    if (ev.repeat) return;
    if (k === "p" || k === "escape") togglePause();
    else if ((k === "b" || k === "x") && state === "playing") useBomb();
    else if (
      k === "enter" &&
      (state === "menu" || state === "over") &&
      document.activeElement !== roomCodeInput
    ) {
      if (net.mode === "guest") return;
      ev.preventDefault();
      startGame();
    }
  });
  window.addEventListener("keyup", (ev) => keys.delete(ev.key.toLowerCase()));
  window.addEventListener("blur", () => {
    keys.clear();
    if (state === "playing" && net.mode === "solo") togglePause();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && state === "playing" && net.mode === "solo") {
      togglePause();
    }
  });

  startBtn.addEventListener("click", () => {
    if (state === "paused") {
      togglePause();
    } else if (net.mode === "host" && net.peerConnected) {
      startGame();
      sendNet({ t: "start" });
    } else {
      disconnectCoop();
      startGame();
    }
  });
  hostBtn.addEventListener("click", () => {
    connectRoom("host", generateRoomCode());
  });
  joinToggleBtn.addEventListener("click", () => {
    coopJoinForm.hidden = !coopJoinForm.hidden;
    showCoopError("");
    if (!coopJoinForm.hidden) roomCodeInput.focus();
  });
  joinBtn.addEventListener("click", () => {
    connectRoom("guest", roomCodeInput.value);
  });
  roomCodeInput.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter") {
      ev.preventDefault();
      connectRoom("guest", roomCodeInput.value);
    }
  });
  cancelCoopBtn.addEventListener("click", () => {
    disconnectCoop();
    resetCoopUi();
  });
  pauseBtn.addEventListener("click", () => togglePause(false));
  bombBtn.addEventListener("click", useBomb);
  muteBtn.addEventListener("click", () => {
    muted = !muted;
    store.set("nova-patrol-muted", muted ? "1" : "0");
    updateMuteButton();
  });

  function setOverlay(title, html, button, showCoop = false) {
    overlayTitle.textContent = title;
    if (html !== null) overlayBody.innerHTML = html;
    overlayBest.textContent =
      best > 0 ? `Best: ${best.toLocaleString()} (wave ${bestWave})` : "";
    startBtn.textContent = button;
    startBtn.hidden = false;
    coopPanel.hidden = !showCoop;
    if (showCoop) resetCoopUi();
    overlay.hidden = false;
    startBtn.focus({ preventScroll: true });
  }

  function startGame() {
    guardHistory();
    resetGame();
    state = "playing";
    overlay.hidden = true;
    pauseBtn.textContent = "⏸";
    pauseBtn.setAttribute("aria-label", "Pause");
    canvas.focus?.();
  }

  function togglePause(fromRemote = false) {
    if (state === "playing") {
      state = "paused";
      keys.clear();
      pointer.active = false;
      pauseBtn.textContent = "▶";
      pauseBtn.setAttribute("aria-label", "Resume");
      setOverlay("Paused", "<p>Take a breather.</p>", "Resume", false);
      if (!fromRemote && net.mode !== "solo")
        sendNet({ t: "pause", paused: true });
    } else if (state === "paused") {
      state = "playing";
      overlay.hidden = true;
      pauseBtn.textContent = "⏸";
      pauseBtn.setAttribute("aria-label", "Pause");
      if (!fromRemote && net.mode !== "solo")
        sendNet({ t: "pause", paused: false });
    }
  }

  function showCoopGameOver() {
    const p1 = players[0]?.score ?? 0;
    const p2 = players[1]?.score ?? 0;
    const team = p1 + p2;
    const body = `<p class="big">${team.toLocaleString()}</p>
      <p>Team reached wave ${wave}!</p>
      <p>P1 (Blue): ${p1.toLocaleString()} · P2 (Orange): ${p2.toLocaleString()}</p>`;
    setTimeout(() => {
      if (state !== "over") return;
      if (net.mode === "guest") {
        setOverlay("Game Over", body, "Leave Co-op", false);
        startBtn.onclick = () => {
          startBtn.onclick = null;
          disconnectCoop();
          state = "menu";
          setOverlay("Nova Patrol", menuBodyHtml, "Start Solo", true);
        };
      } else {
        setOverlay("Game Over", body, "Play Again (Co-op)", true);
      }
    }, 900);
  }

  function gameOver() {
    state = "over";
    const finalScore = totalScore();
    const newBest = finalScore > best;
    if (newBest) {
      best = finalScore;
      bestWave = wave;
      store.set("nova-patrol-best", best);
      store.set("nova-patrol-best-wave", bestWave);
    }
    if (net.mode === "host") {
      sendNet(buildSnapshot());
      showCoopGameOver();
      return;
    }
    setTimeout(() => {
      if (state !== "over") return;
      setOverlay(
        "Game Over",
        `<p class="big">${finalScore.toLocaleString()}</p>
         <p>You reached wave ${wave}.</p>
         ${newBest ? '<p class="tip">🏆 New high score!</p>' : `<p>${encouragement()}</p>`}`,
        "Play Again",
        true,
      );
    }, 900);
  }

  function encouragement() {
    if (wave < 5) return "Tip: grab P for more guns and M for Mega Laser!";
    if (wave < 10) return "Tip: Freeze Pulse slows down boss bullet rings!";
    return "Amazing flying, pilot!";
  }

  function moveLocalWithKeys(p, dt) {
    let mx = 0;
    let my = 0;
    if (keys.has("arrowleft") || keys.has("a")) mx -= 1;
    if (keys.has("arrowright") || keys.has("d")) mx += 1;
    if (keys.has("arrowup") || keys.has("w")) my -= 1;
    if (keys.has("arrowdown") || keys.has("s")) my += 1;
    if (mx || my) {
      const len = Math.hypot(mx, my);
      p.x += (mx / len) * 330 * dt;
      p.y += (my / len) * 330 * dt;
    }
    p.x = clamp(p.x, p.r, W - p.r);
    p.y = clamp(p.y, H * 0.3, H - p.r - 6);
  }

  function update(dt) {
    time += dt;
    for (const s of stars) {
      s.y += s.speed * dt * (state === "playing" ? 1 : 0.3);
      if (s.y > H) {
        s.y = 0;
        s.x = rand(0, W);
      }
    }
    if (banner) {
      banner.t -= dt;
      if (banner.t <= 0) banner = null;
    }
    for (const p of particles) {
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= 0.97;
      p.vy *= 0.97;
      p.life -= dt;
    }
    particles = particles.filter((p) => p.life > 0);
    for (const f of floaters) {
      f.y -= 40 * dt;
      f.t -= dt;
    }
    floaters = floaters.filter((f) => f.t > 0);
    shake = Math.max(0, shake - dt);
    flash = Math.max(0, flash - dt);

    if (state !== "playing") return;

    if (net.mode === "guest") {
      const gp = localPlayer();
      if (gp) {
        moveLocalWithKeys(gp, dt);
        net.sendTimer -= dt;
        if (net.sendTimer <= 0) {
          net.sendTimer = 1 / 30;
          sendNet({ t: "in", x: Math.round(gp.x), y: Math.round(gp.y) });
        }
      }
      return;
    }

    moveLocalWithKeys(players[0], dt);
    if (net.mode === "host" && players[1]) {
      if (net.guestInput.hasTarget) {
        players[1].x = clamp(net.guestInput.x, players[1].r, W - players[1].r);
        players[1].y = clamp(net.guestInput.y, H * 0.3, H - players[1].r - 6);
      }
      if (net.pendingBomb) {
        net.pendingBomb = false;
        useBombFor(players[1]);
      }
    }

    freezeTimer = Math.max(0, freezeTimer - dt);
    const enemyDt = freezeTimer > 0 ? dt * 0.35 : dt;

    for (const p of players) {
      if (p.lives <= 0) continue;
      p.inv = Math.max(0, p.inv - dt);
      p.rapid = Math.max(0, p.rapid - dt);
      p.shield = Math.max(0, p.shield - dt);
      p.mega = Math.max(0, p.mega - dt);
      p.wingman = Math.max(0, p.wingman - dt);

      p.fireCd -= dt;
      if (p.fireCd <= 0) {
        fireFor(p);
        p.fireCd = p.mega > 0 ? 0.14 : p.rapid > 0 ? 0.09 : 0.2;
      }
      if (p.wingman > 0) {
        p.wingCd -= dt;
        if (p.wingCd <= 0) {
          fireWingmanFor(p);
          p.wingCd = 0.24;
        }
      }
    }

    comboTimer -= dt;
    if (comboTimer <= 0) combo = 1;

    if (spawnQueue.length) {
      spawnTimer -= enemyDt;
      if (spawnTimer <= 0) {
        const next = spawnQueue.shift();
        spawn(next.type);
        spawnTimer = next.gap * rand(0.6, 1.4);
      }
    } else if (!enemies.length && !waveDone) {
      waveDone = true;
      const bonus = wave * 250;
      for (const p of livingPlayers()) p.score += bonus;
      addFloater(W / 2, H / 2, `WAVE CLEAR +${bonus}`, "#7dd3fc");
      nextWaveTimer = 1.5;
    } else if (waveDone) {
      nextWaveTimer -= dt;
      if (nextWaveTimer <= 0) startWave(wave + 1);
    }

    for (const b of bullets) {
      b.x += b.vx * dt;
      b.y += b.vy * dt;
    }
    for (const b of enemyBullets) {
      b.x += b.vx * enemyDt;
      b.y += b.vy * enemyDt;
    }

    for (const e of enemies) {
      updateEnemy(e, enemyDt);
      e.flash = Math.max(0, (e.flash ?? 0) - dt);
    }

    for (const b of bullets) {
      for (const e of enemies) {
        if (!e.dead && !b.used && hits(b, e)) {
          if (!b.mega) b.used = true;
          damageEnemy(e, b.dmg ?? 1, b.owner ?? 0);
          spawnLocalParticles(b.x, b.y, b.mega ? "#c084fc" : "#ffffff", 2, 70);
        }
      }
    }

    for (const p of livingPlayers()) {
      const hitbox = { x: p.x, y: p.y, r: p.r * 0.6 };
      for (const e of enemies) {
        if (!e.dead && hits(hitbox, e)) {
          hurtPlayer(p);
          if (e.type !== "boss") damageEnemy(e, 3, p.id);
        }
      }
      for (const b of enemyBullets) {
        if (!b.used && hits(hitbox, b)) {
          b.used = true;
          hurtPlayer(p);
        }
      }
    }

    for (const pu of powerups) {
      pu.y += pu.vy * dt;
      pu.t += dt;
      pu.x += Math.sin(pu.t * 3) * 25 * dt;
      for (const p of livingPlayers()) {
        if (!pu.used && hits({ x: p.x, y: p.y, r: p.r + 6 }, pu)) {
          pu.used = true;
          collect(p, pu);
        }
      }
    }

    const onScreen = (o, m = 40) =>
      o.x > -m && o.x < W + m && o.y > -120 && o.y < H + m;
    bullets = bullets.filter((b) => !b.used && onScreen(b, 10));
    enemyBullets = enemyBullets.filter((b) => !b.used && onScreen(b, 10));
    enemies = enemies.filter((e) => !e.dead && onScreen(e, 60));
    powerups = powerups.filter((p) => !p.used && p.y < H + 20);

    if (net.mode === "host" && net.peerConnected) {
      net.sendTimer -= dt;
      if (net.sendTimer <= 0) {
        net.sendTimer = 1 / 25;
        sendNet(buildSnapshot());
      }
    }
  }

  function polygon(points) {
    ctx.beginPath();
    points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.closePath();
  }

  function glow(color, blur = 12) {
    ctx.shadowColor = color;
    ctx.shadowBlur = blur;
  }

  function drawShip(p) {
    if (state === "over" || p.lives <= 0) return;
    if (p.inv > 0 && Math.floor(time * 15) % 2 === 0) return;
    const style = SHIP_STYLES[p.id] ?? SHIP_STYLES[0];
    ctx.save();
    ctx.translate(p.x, p.y);
    const flame = 10 + Math.sin(time * 40 + p.id) * 4;
    ctx.fillStyle = "#fb923c";
    glow("#fb923c", 15);
    polygon([
      [-5, 12],
      [5, 12],
      [0, 12 + flame],
    ]);
    ctx.fill();

    glow(style.glow, 14);
    ctx.fillStyle = style.body;
    polygon([
      [0, -18],
      [6, -4],
      [16, 8],
      [16, 13],
      [5, 10],
      [-5, 10],
      [-16, 13],
      [-16, 8],
      [-6, -4],
    ]);
    ctx.fill();
    ctx.fillStyle = style.cockpit;
    polygon([
      [0, -10],
      [3, -2],
      [-3, -2],
    ]);
    ctx.fill();

    if (p.shield > 0) {
      const fading = p.shield < 2 && Math.floor(time * 8) % 2 === 0;
      if (!fading) {
        ctx.strokeStyle = "#34d399";
        ctx.lineWidth = 2;
        glow("#34d399", 18);
        ctx.beginPath();
        ctx.arc(0, 0, 24, 0, TAU);
        ctx.stroke();
      }
    }
    if (p.wingman > 0) {
      const wx = Math.cos(time * 4.5 + p.id * Math.PI) * 32;
      const wy = -6 + Math.sin(time * 4.5 + p.id * Math.PI) * 14;
      ctx.fillStyle = "#22d3ee";
      glow("#22d3ee", 12);
      ctx.fillRect(wx - 5, wy - 5, 10, 10);
      ctx.fillStyle = "#05060f";
      ctx.fillRect(wx - 2, wy - 2, 4, 3);
    }
    ctx.restore();
  }

  function drawEnemy(e) {
    ctx.save();
    ctx.translate(e.x, e.y);
    const color = e.flash > 0 ? "#ffffff" : e.color;
    ctx.fillStyle = color;
    ctx.strokeStyle = color;
    glow(e.color, 12);
    switch (e.type) {
      case "scout":
        polygon([
          [0, 12],
          [12, -8],
          [0, -3],
          [-12, -8],
        ]);
        ctx.fill();
        break;
      case "zig":
        polygon([
          [0, 14],
          [13, 0],
          [0, -14],
          [-13, 0],
        ]);
        ctx.fill();
        ctx.fillStyle = "#05060f";
        ctx.beginPath();
        ctx.arc(0, 0, 4, 0, TAU);
        ctx.fill();
        break;
      case "bot":
        ctx.fillRect(-13, -12, 26, 22);
        ctx.fillRect(-16, -2, 4, 10);
        ctx.fillRect(12, -2, 4, 10);
        ctx.fillStyle = "#05060f";
        ctx.fillRect(-9, -6, 18, 6);
        ctx.fillStyle = "#ef4444";
        ctx.fillRect(-6, -5, 4, 4);
        ctx.fillRect(2, -5, 4, 4);
        break;
      case "carrier":
        polygon([
          [-26, -6],
          [-14, -18],
          [14, -18],
          [26, -6],
          [22, 12],
          [-22, 12],
        ]);
        ctx.fill();
        ctx.fillStyle = "#05060f";
        ctx.fillRect(-14, -6, 28, 10);
        ctx.fillStyle = "#facc15";
        ctx.fillRect(-8, -3, 16, 4);
        break;
      case "mech":
        polygon([
          [0, -18],
          [16, -8],
          [19, 8],
          [10, 16],
          [-10, 16],
          [-19, 8],
          [-16, -8],
        ]);
        ctx.fill();
        ctx.fillStyle = "#05060f";
        ctx.fillRect(-11, -5, 22, 8);
        ctx.fillStyle = "#fde047";
        ctx.fillRect(-8, -3, 16, 4);
        break;
      case "gunner": {
        const pts = [];
        for (let i = 0; i < 6; i++) {
          pts.push([
            Math.cos((i / 6) * TAU) * 17,
            Math.sin((i / 6) * TAU) * 17,
          ]);
        }
        polygon(pts);
        ctx.fill();
        ctx.fillStyle = "#05060f";
        ctx.fillRect(-3, 4, 6, 14);
        ctx.beginPath();
        ctx.arc(0, 0, 6, 0, TAU);
        ctx.fill();
        break;
      }
      case "rock":
        ctx.rotate(e.rot);
        ctx.lineWidth = 2.5;
        polygon(
          e.shape.map(({ a, m }) => [
            Math.cos(a) * e.r * m,
            Math.sin(a) * e.r * m,
          ]),
        );
        ctx.fillStyle = e.flash > 0 ? "#ffffff" : "#44403c";
        ctx.fill();
        ctx.stroke();
        break;
      case "diver": {
        if (e.mode === "dive") ctx.rotate(Math.atan2(e.vy, e.vx) - Math.PI / 2);
        polygon([
          [0, 15],
          [10, -10],
          [0, -4],
          [-10, -10],
        ]);
        ctx.fill();
        if (e.mode === "wait") {
          ctx.strokeStyle = "#fb923c";
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(0, 0, 20 + Math.sin(time * 20) * 3, 0, TAU);
          ctx.stroke();
        }
        break;
      }
      case "boss":
        drawBoss(e, color);
        break;
    }
    ctx.restore();
  }

  function drawBoss(e, color) {
    polygon([
      [0, 40],
      [26, 22],
      [56, 28],
      [46, -6],
      [26, -26],
      [0, -18],
      [-26, -26],
      [-46, -6],
      [-56, 28],
      [-26, 22],
    ]);
    ctx.fill();
    ctx.fillStyle = "#05060f";
    polygon([
      [0, 24],
      [16, 4],
      [0, -8],
      [-16, 4],
    ]);
    ctx.fill();
    ctx.fillStyle = e.hp < e.maxHp / 2 ? "#ef4444" : "#fde047";
    glow(ctx.fillStyle, 16);
    ctx.beginPath();
    ctx.arc(0, 6, 6 + Math.sin(time * 6) * 1.5, 0, TAU);
    ctx.fill();
    ctx.fillStyle = color;
    ctx.fillRect(-40, 22, 8, 16);
    ctx.fillRect(32, 22, 8, 16);
  }

  function drawPowerup(p) {
    const def = POWERUPS[p.kind];
    if (!def) return;
    ctx.save();
    ctx.translate(p.x, p.y);
    const pulse = 1 + Math.sin(p.t * 6) * 0.08;
    ctx.scale(pulse, pulse);
    glow(def.color, 16);
    ctx.fillStyle = def.color;
    ctx.beginPath();
    ctx.arc(0, 0, p.r, 0, TAU);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.fillStyle = "#05060f";
    ctx.font = "bold 14px 'Roboto Mono', monospace";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(def.label, 0, 1);
    ctx.restore();
  }

  function drawMiniShip(x, y, s) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(s, s);
    polygon([
      [0, -18],
      [16, 12],
      [0, 6],
      [-16, 12],
    ]);
    ctx.fill();
    ctx.restore();
  }

  function drawHud() {
    const lp = localPlayer();
    if (!lp) return;
    ctx.save();
    ctx.shadowBlur = 0;
    ctx.textBaseline = "top";

    if (players.length > 1) {
      ctx.textAlign = "left";
      ctx.font = "bold 15px 'Roboto Mono', monospace";
      ctx.fillStyle = "#7dd3fc";
      ctx.fillText(`P1 ${players[0].score.toLocaleString()}`, 12, 10);
      for (let i = 0; i < players[0].lives; i++) {
        drawMiniShip(18 + i * 18, 36, 0.42);
      }

      ctx.textAlign = "center";
      ctx.font = "bold 12px 'Roboto Mono', monospace";
      ctx.fillStyle = "#9aa4af";
      ctx.fillText(`WAVE ${wave}`, W / 2, 12);
      if (combo > 1) {
        ctx.fillStyle = "#facc15";
        ctx.fillText(`x${combo}`, W / 2, 28);
      }

      ctx.textAlign = "right";
      ctx.font = "bold 15px 'Roboto Mono', monospace";
      ctx.fillStyle = "#fb923c";
      ctx.fillText(`P2 ${players[1].score.toLocaleString()}`, W - 12, 10);
      for (let i = 0; i < players[1].lives; i++) {
        drawMiniShip(W - 18 - i * 18, 36, 0.42);
      }
    } else {
      ctx.font = "bold 18px 'Roboto Mono', monospace";
      ctx.textAlign = "left";
      ctx.fillStyle = "#e8ebee";
      ctx.fillText(lp.score.toLocaleString(), 12, 10);
      ctx.font = "12px 'Roboto Mono', monospace";
      ctx.fillStyle = "#9aa4af";
      ctx.fillText(`WAVE ${wave}`, 12, 32);
      if (combo > 1) {
        ctx.fillStyle = "#facc15";
        ctx.font = "bold 14px 'Roboto Mono', monospace";
        ctx.fillText(`COMBO x${combo}`, 12, 48);
      }

      ctx.textAlign = "right";
      ctx.fillStyle = "#9aa4af";
      ctx.font = "12px 'Roboto Mono', monospace";
      ctx.fillText(
        `BEST ${Math.max(best, lp.score).toLocaleString()}`,
        W - 12,
        12,
      );
      ctx.fillStyle = "#7dd3fc";
      for (let i = 0; i < lp.lives; i++) {
        drawMiniShip(W - 18 - i * 22, 40, 0.5);
      }
    }

    ctx.textAlign = "left";
    ctx.textBaseline = "bottom";
    ctx.font = "14px 'Roboto Mono', monospace";
    ctx.fillStyle = "#f87171";
    ctx.fillText(
      `BOMBS ${"●".repeat(lp.bombs)}${"○".repeat(3 - lp.bombs)}`,
      12,
      H - 10,
    );
    const status = [];
    if (lp.weapon > 1) status.push(["GUNS " + lp.weapon, "#60a5fa"]);
    if (lp.rapid > 0) status.push([`RAPID ${Math.ceil(lp.rapid)}`, "#fb923c"]);
    if (lp.shield > 0)
      status.push([`SHIELD ${Math.ceil(lp.shield)}`, "#34d399"]);
    if (lp.mega > 0) status.push([`MEGA ${Math.ceil(lp.mega)}`, "#c084fc"]);
    if (lp.wingman > 0)
      status.push([`BOT ${Math.ceil(lp.wingman)}`, "#22d3ee"]);
    if (freezeTimer > 0)
      status.push([`FREEZE ${Math.ceil(freezeTimer)}`, "#38bdf8"]);
    let sx = 12;
    ctx.font = "12px 'Roboto Mono', monospace";
    for (const [text, color] of status) {
      ctx.fillStyle = color;
      ctx.fillText(text, sx, H - 30);
      sx += ctx.measureText(text).width + 12;
    }

    if (players.length > 1 && lp.lives <= 0 && state === "playing") {
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.font = "bold 16px 'Roboto Mono', monospace";
      ctx.fillStyle = "#facc15";
      ctx.fillText("REVIVING NEXT WAVE!", W / 2, H - 72);
    }

    const boss = enemies.find((e) => e.type === "boss");
    if (boss) {
      const w = W - 120;
      ctx.fillStyle = "#1f2937";
      ctx.fillRect(60, 64, w, 8);
      ctx.fillStyle = boss.color;
      ctx.fillRect(60, 64, (w * Math.max(0, boss.hp)) / boss.maxHp, 8);
      ctx.strokeStyle = "#e8ebee";
      ctx.lineWidth = 1;
      ctx.strokeRect(60, 64, w, 8);
    }
    ctx.restore();
  }

  function draw() {
    ctx.save();
    ctx.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
    ctx.fillStyle = "#05060f";
    ctx.fillRect(0, 0, W, H);

    if (shake > 0) {
      ctx.translate(rand(-1, 1) * shake * 12, rand(-1, 1) * shake * 12);
    }

    for (const s of stars) {
      ctx.fillStyle = `rgba(255,255,255,${0.25 + s.speed / 200})`;
      ctx.fillRect(s.x, s.y, s.size, s.size * (1 + s.speed / 80));
    }

    if (freezeTimer > 0 && state === "playing") {
      ctx.fillStyle = "rgba(56, 189, 248, 0.08)";
      ctx.fillRect(0, 0, W, H);
    }

    if (state !== "menu") {
      for (const p of powerups) drawPowerup(p);
      for (const e of enemies) drawEnemy(e);

      ctx.save();
      for (const b of bullets) {
        const st = SHIP_STYLES[b.owner ?? 0] ?? SHIP_STYLES[0];
        if (b.mega) {
          glow("#c084fc", 16);
          ctx.fillStyle = "#e9d5ff";
          ctx.fillRect(b.x - 5, b.y - 18, 10, 32);
        } else {
          glow(st.bulletGlow, 8);
          ctx.fillStyle = st.bullet;
          ctx.fillRect(b.x - 2, b.y - 8, 4, 14);
        }
      }
      for (const b of enemyBullets) {
        glow(b.color, 10);
        ctx.fillStyle = b.color;
        ctx.beginPath();
        ctx.arc(b.x, b.y, b.r, 0, TAU);
        ctx.fill();
      }
      ctx.restore();

      for (const p of players) drawShip(p);

      for (const p of particles) {
        ctx.globalAlpha = Math.max(0, p.life / p.max);
        ctx.fillStyle = p.color;
        ctx.fillRect(p.x, p.y, p.size, p.size);
      }
      ctx.globalAlpha = 1;

      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      for (const f of floaters) {
        ctx.globalAlpha = Math.min(1, f.t * 2);
        ctx.fillStyle = f.color ?? "#fde047";
        ctx.font = "bold 13px 'Roboto Mono', monospace";
        ctx.fillText(f.text, f.x, f.y);
      }
      ctx.globalAlpha = 1;

      if (banner) {
        ctx.globalAlpha = Math.min(1, banner.t * 2);
        glow("#7dd3fc", 20);
        ctx.fillStyle = "#e0f2fe";
        ctx.font = "bold 40px 'Roboto Mono', monospace";
        ctx.fillText(banner.text, W / 2, H * 0.4);
        if (banner.sub) {
          ctx.font = "bold 18px 'Roboto Mono', monospace";
          ctx.fillStyle = banner.sub.includes("BOSS") ? "#f87171" : "#9aa4af";
          ctx.fillText(banner.sub, W / 2, H * 0.4 + 40);
        }
        ctx.globalAlpha = 1;
        ctx.shadowBlur = 0;
      }

      drawHud();
    }

    if (flash > 0) {
      ctx.fillStyle = `rgba(255,255,255,${flash})`;
      ctx.fillRect(-20, -20, W + 40, H + 40);
    }
    ctx.restore();
  }

  const stage = canvas.parentElement;
  function resize() {
    const availW = Math.max(160, stage.clientWidth - 16);
    const availH = Math.max(240, stage.clientHeight - 8);
    const cssW = Math.floor(Math.min(availW, (availH * W) / H));
    const cssH = Math.floor((cssW * H) / W);
    canvas.style.width = `${cssW}px`;
    canvas.style.height = `${cssH}px`;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
  }
  window.addEventListener("resize", resize);

  let last = performance.now();
  function frame(now) {
    const dt = Math.min(0.033, (now - last) / 1000);
    last = now;
    update(dt);
    draw();
    requestAnimationFrame(frame);
  }

  updateMuteButton();
  setOverlay(overlayTitle.textContent, null, "Start Solo", true);
  resize();
  requestAnimationFrame(frame);

  let lastTouchEnd = 0;
  document.addEventListener(
    "touchend",
    (ev) => {
      const onControl = ev.target.closest?.("a, button, input, label");
      if (ev.timeStamp - lastTouchEnd < 350 && !onControl) ev.preventDefault();
      lastTouchEnd = ev.timeStamp;
    },
    { passive: false },
  );
  document.addEventListener("gesturestart", (ev) => ev.preventDefault());
  document.addEventListener(
    "touchstart",
    (ev) => {
      const touch = ev.changedTouches[0];
      if (!touch) return;
      const atEdge =
        touch.clientX < 24 || touch.clientX > window.innerWidth - 24;
      if (atEdge && !ev.target.closest?.("a, button, input, label")) {
        ev.preventDefault();
      }
    },
    { passive: false },
  );

  let guardingHistory = false;
  function guardHistory() {
    if (guardingHistory) return;
    guardingHistory = true;
    try {
      history.pushState({ inGame: true }, "");
      window.addEventListener("popstate", () =>
        history.pushState({ inGame: true }, ""),
      );
    } catch (err) {
      console.warn("History guard unavailable:", err);
    }
  }

  function wakeAudio() {
    if (muted) return;
    try {
      audio ??= new (window.AudioContext || window.webkitAudioContext)();
      if (audio.state !== "running") {
        audio.resume().catch((err) => {
          console.warn("AudioContext resume failed:", err);
        });
      }
    } catch (err) {
      console.warn("Audio unlock failed:", err);
    }
  }
  for (const type of ["touchend", "click", "keydown"]) {
    document.addEventListener(type, wakeAudio, true);
  }
}

if (typeof document !== "undefined") {
  initNovaPatrol();
}

if (typeof module !== "undefined") {
  module.exports = {
    RELAY_URL,
    generateRoomCode,
    normalizeRoomCode,
    rockShapeFromSeed,
  };
}
