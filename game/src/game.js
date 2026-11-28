// Gobble Run — The Great Turkey Escape.
//
// A one-button autumn runner, drawn entirely with canvas paths (no image
// files, no network): a turkey bolts from the farm before Thanksgiving,
// the farmer pounding along behind with a net. Jump the ovens, fences and
// hay bales, duck the swinging cleaver, splash through puddles only if
// you must, and grab corn for points. Three stumbles — or the farmer's
// hand on your tail feathers — and it is dinner. Reach the forest at
// 1,200 metres and you are free.
//
// Controls: SPACE / ↑ / W / click / tap to jump (release early for a
// short hop), ↓ / S or a held right mouse button to duck and fast-fall,
// P to pause, M to mute. At 560-800 m the run crosses a cornfield the
// farmer sweeps with a lantern: duck low in the corn while the light
// passes, or the SPOTTED meter fills and he lunges.
// Screenshots: ?shot=title|play|caught|escaped&seed=N renders that scene
// from a fixed seed, the way the kit's own starter does.

const W = 1280;
const H = 720;
const GROUND = 604;
const ESCAPE_AT = 1200; // metres to the forest
const CORN_START = 560; // the cornfield stealth section, in metres
const CORN_END = 800;

/** The best score survives reloads where the browser lets it. */
function loadBest() {
  try {
    return Number(localStorage.getItem('gobble-run-best')) || 0;
  } catch {
    return 0;
  }
}
function saveBest(v) {
  try {
    localStorage.setItem('gobble-run-best', String(v));
  } catch {
    // Private modes and sandboxed frames may refuse; the run still counts.
  }
}
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const status = document.getElementById('status');

/** Deterministic RNG (mulberry32) so shot scenes and spawns are stable per seed. */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const params = new URLSearchParams(location.search);
const SHOT = params.get('shot');
const SEED = Number(params.get('seed') ?? 1) || 1;

/* ------------------------------------------------------------------ */
/* Sound: tiny synthesized effects, no audio files.                    */
/* ------------------------------------------------------------------ */
const Sound = {
  ctx: null,
  muted: false,
  ensure() {
    if (this.ctx === null) {
      try {
        this.ctx = new (window.AudioContext || window.webkitAudioContext)();
      } catch {
        this.ctx = false;
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') void this.ctx.resume();
  },
  tone(freq, dur, type = 'square', vol = 0.05, slide = 0, delay = 0) {
    if (!this.ctx || this.muted) return;
    const t0 = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (slide !== 0) osc.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t0 + dur);
    gain.gain.setValueAtTime(vol, t0);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(gain).connect(this.ctx.destination);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  },
  jump() { this.tone(340, 0.16, 'square', 0.045, 320); },
  corn() { this.tone(880, 0.07, 'sine', 0.06); this.tone(1320, 0.1, 'sine', 0.05, 0, 0.06); },
  hit() {
    this.tone(160, 0.2, 'sawtooth', 0.07, -90);
    this.tone(1150, 0.09, 'square', 0.05, -500, 0.02);
    this.tone(900, 0.12, 'square', 0.05, -450, 0.1);
  },
  splash() { this.tone(220, 0.18, 'triangle', 0.06, -120); },
  caught() { [392, 330, 262, 196].forEach((f, i) => this.tone(f, 0.22, 'triangle', 0.06, 0, i * 0.16)); },
  escaped() { [523, 659, 784, 1047, 1319].forEach((f, i) => this.tone(f, 0.18, 'triangle', 0.055, 0, i * 0.1)); },
  click() { this.tone(660, 0.05, 'square', 0.04); },
};

/* ------------------------------------------------------------------ */
/* Game state                                                          */
/* ------------------------------------------------------------------ */
const S = {
  scene: 'title', // title | play | caught | escaped
  time: 0,
  seedRand: rng(SEED * 7919 + 13),
  // run state
  dist: 0, // metres
  score: 0,
  corn: 0,
  hearts: 3,
  speed: 0,
  gap: 300, // farmer distance in px behind the turkey; <= 44 is caught
  invuln: 0,
  slow: 0,
  paused: false,
  best: loadBest(),
  // cornfield stealth state
  spot: 0, // the SPOTTED meter, 0..1
  lightPhase: 0, // the farmer's searchlight sweep
  lightX: 0, // where the light pool sits on the ground (screen px)
  cornBanner: 0, // seconds left on the cornfield warning banner
  inCorn: false,
  mouseDuck: false,
  // turkey physics
  ty: 0, // height above ground (px)
  vy: 0,
  ducking: false,
  runPhase: 0,
  // world
  obstacles: [], // {kind, x, w, h, passed}
  pickups: [], // {x, y, taken, bob}
  particles: [],
  clouds: [],
  tufts: [],
  nextSpawn: 0,
  shake: 0,
  flash: 0,
  endStats: null,
};

function resetRun() {
  S.dist = 0;
  S.score = 0;
  S.corn = 0;
  S.hearts = 3;
  S.speed = 330;
  S.gap = 300;
  S.invuln = 0;
  S.slow = 0;
  S.ty = 0;
  S.vy = 0;
  S.ducking = false;
  S.obstacles = [];
  S.pickups = [];
  S.particles = [];
  S.nextSpawn = 520;
  S.shake = 0;
  S.flash = 0;
  S.paused = false;
  S.spot = 0;
  S.cornBanner = 0;
  S.inCorn = false;
  S.mouseDuck = false;
}

function startRun() {
  Sound.ensure();
  Sound.click();
  resetRun();
  S.scene = 'play';
  setStatus('The turkey is running! Jump the obstacles and reach the forest at 1200 metres.');
}

function endRun(escaped) {
  S.scene = escaped ? 'escaped' : 'caught';
  S.endStats = {
    dist: Math.floor(S.dist),
    score: Math.floor(S.score),
    corn: S.corn,
  };
  S.best = Math.max(S.best, Math.floor(S.score));
  saveBest(S.best);
  if (escaped) Sound.escaped();
  else Sound.caught();
  setStatus(escaped
    ? `Escaped! You reached the forest with a score of ${S.endStats.score}.`
    : `Caught at ${S.endStats.dist} metres with a score of ${S.endStats.score}.`);
}

function setStatus(text) {
  if (status) status.textContent = text;
}

/* ------------------------------------------------------------------ */
/* Input                                                               */
/* ------------------------------------------------------------------ */
const keys = new Set();
let jumpHeld = false;

function pressJump() {
  Sound.ensure();
  if (S.scene === 'title') { startRun(); return; }
  if (S.scene === 'caught' || S.scene === 'escaped') { startRun(); return; }
  if (S.scene !== 'play' || S.paused) return;
  if (S.ty === 0) {
    S.vy = -1020;
    S.ty = 0.01;
    jumpHeld = true;
    Sound.jump();
    puff(S.turkeyX(), GROUND, 5, '#cbb59a');
  }
}

function releaseJump() {
  jumpHeld = false;
  if (S.scene === 'play' && S.vy < -420) S.vy = -420; // short hop
}

addEventListener('keydown', (e) => {
  if (['Space', 'ArrowUp', 'ArrowDown'].includes(e.code)) e.preventDefault();
  if (e.repeat) return;
  keys.add(e.code);
  if (e.code === 'Space' || e.code === 'ArrowUp' || e.code === 'KeyW') pressJump();
  if (e.code === 'KeyM') { Sound.muted = !Sound.muted; }
  if (e.code === 'KeyP' && S.scene === 'play') S.paused = !S.paused;
  if (e.code === 'Enter' && S.scene !== 'play') startRun();
});
addEventListener('keyup', (e) => {
  keys.delete(e.code);
  if (e.code === 'Space' || e.code === 'ArrowUp' || e.code === 'KeyW') releaseJump();
});
canvas.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  // The mouse plays the whole game: left button jumps, right button ducks.
  if (e.button === 2) {
    Sound.ensure();
    S.mouseDuck = true;
    return;
  }
  pressJump();
});
canvas.addEventListener('pointerup', (e) => {
  if (e.button === 2) {
    S.mouseDuck = false;
    return;
  }
  releaseJump();
});
canvas.addEventListener('pointercancel', () => {
  S.mouseDuck = false;
  releaseJump();
});
canvas.addEventListener('contextmenu', (e) => e.preventDefault());

/* ------------------------------------------------------------------ */
/* World building                                                      */
/* ------------------------------------------------------------------ */
// Decor that scrolls with the world: grass tufts and fence posts are
// placed by world position from the seed, so they never repeat oddly.
for (let i = 0; i < 90; i++) {
  S.clouds.push({ x: S.seedRand() * W * 1.4, y: 30 + S.seedRand() * 140, s: 0.45 + S.seedRand() * 0.65, v: 4 + S.seedRand() * 7 });
}
for (let i = 0; i < 240; i++) {
  S.tufts.push({ at: S.seedRand() * 40000, y: GROUND + 14 + S.seedRand() * 86, s: 0.7 + S.seedRand() * 0.8, tone: S.seedRand() });
}

const OBSTACLES = {
  oven: { w: 66, h: 92, name: 'oven' },
  fence: { w: 78, h: 62, name: 'fence' },
  hay: { w: 84, h: 54, name: 'hay bale' },
  knife: { w: 92, h: 46, name: 'carving knife' },
  cleaver: { w: 70, h: 118, name: 'cleaver', duckOnly: true },
  puddle: { w: 96, h: 10, name: 'puddle', ground: true },
};

function spawnAhead() {
  const rand = S.seedRand;
  const kinds = ['oven', 'fence', 'hay', 'knife', 'cleaver', 'puddle', 'oven', 'fence', 'knife', 'hay'];
  const kind = kinds[Math.floor(rand() * kinds.length)];
  const spec = OBSTACLES[kind];
  const x = W + 80 + rand() * 120;
  S.obstacles.push({ kind, x, w: spec.w, h: spec.h, passed: false, phase: rand() * Math.PI * 2 });
  // Corn often trails an obstacle: a reward for the brave line.
  if (rand() < 0.62) {
    const high = rand() < 0.5;
    const n = 3 + Math.floor(rand() * 3);
    for (let i = 0; i < n; i++) {
      S.pickups.push({
        x: x + 30 + i * 44,
        y: high ? 150 + Math.sin(i / (n - 1) * Math.PI) * 46 : 44,
        taken: false,
        bob: rand() * Math.PI * 2,
      });
    }
  }
  const base = (560 - Math.min(210, S.dist * 0.16)) * (S.inCorn ? 1.3 : 1);
  S.nextSpawn = Math.max(330, base + rand() * 260 - S.speed * 0.12);
}

/* ------------------------------------------------------------------ */
/* Particles                                                           */
/* ------------------------------------------------------------------ */
function puff(x, y, n, colour) {
  for (let i = 0; i < n; i++) {
    S.particles.push({
      x: x + (S.seedRand() - 0.5) * 26, y: y - S.seedRand() * 8,
      vx: -60 - S.seedRand() * 120, vy: -30 - S.seedRand() * 70,
      life: 0.5 + S.seedRand() * 0.4, age: 0, r: 3 + S.seedRand() * 5, colour,
    });
  }
}

function feathers(x, y) {
  for (let i = 0; i < 12; i++) {
    S.particles.push({
      x, y,
      vx: (S.seedRand() - 0.7) * 260, vy: -80 - S.seedRand() * 200,
      life: 0.9 + S.seedRand() * 0.5, age: 0, r: 4 + S.seedRand() * 5,
      colour: ['#8a5a2b', '#a9713a', '#e8dcc8', '#c98f4e'][Math.floor(S.seedRand() * 4)],
      feather: true, spin: S.seedRand() * Math.PI,
    });
  }
}

function sparkle(x, y) {
  for (let i = 0; i < 6; i++) {
    S.particles.push({
      x, y, vx: (S.seedRand() - 0.5) * 90, vy: -40 - S.seedRand() * 60,
      life: 0.4, age: 0, r: 2 + S.seedRand() * 2.5, colour: '#ffd94d',
    });
  }
}

/* ------------------------------------------------------------------ */
/* Update                                                              */
/* ------------------------------------------------------------------ */
S.turkeyX = () => 400;

function hitObstacle(ob) {
  if (S.scene !== 'play' || S.invuln > 0) return;
  if (ob.kind === 'puddle') {
    if (ob.splashed) return; // one splash per puddle, not one per frame
    ob.splashed = true;
    S.slow = 0.5;
    S.gap = Math.max(60, S.gap - 55);
    Sound.splash();
    puff(S.turkeyX() + 20, GROUND + 4, 8, '#7fb2d9');
    return;
  }
  S.hearts -= 1;
  S.gap = Math.max(40, S.gap - 125);
  S.invuln = 1.3;
  S.shake = 0.35;
  S.flash = 0.25;
  Sound.hit();
  feathers(S.turkeyX() + 10, GROUND - S.ty - 44);
  if (S.hearts <= 0 || S.gap <= 46) endRun(false);
}

function spottedByFarmer() {
  // The lantern found you: the farmer lunges. It costs a heart, like a stumble.
  if (S.scene !== 'play') return;
  S.spot = 0.3;
  S.hearts -= 1;
  S.gap = Math.max(40, S.gap - 150);
  S.invuln = 1.3;
  S.shake = 0.35;
  S.flash = 0.25;
  Sound.hit();
  feathers(S.turkeyX() + 10, GROUND - S.ty - 44);
  if (S.hearts <= 0 || S.gap <= 46) endRun(false);
}

function update(dt) {
  S.time += dt;
  for (const c of S.clouds) {
    c.x -= c.v * dt;
    if (c.x < -180) { c.x = W + 60; c.y = 36 + S.seedRand() * 150; }
  }
  if (S.scene !== 'play' || S.paused) {
    updateParticles(dt);
    return;
  }

  // Speed ramps with distance; a stumble-slow briefly cuts it.
  const target = Math.min(660, 330 + S.dist * 0.14);
  S.speed += (target - S.speed) * Math.min(1, dt * 0.7);
  // The cornfield stealth stretch: ducking there means sneaking, slowly.
  const wasInCorn = S.inCorn;
  S.inCorn = S.dist >= CORN_START && S.dist < CORN_END;
  if (S.inCorn && !wasInCorn) S.cornBanner = 3.4;
  if (S.cornBanner > 0) S.cornBanner -= dt;
  S.lightPhase += dt * 1.9;
  S.lightX = S.turkeyX() - S.gap + 200 + Math.sin(S.lightPhase) * 155;
  let speedNow = S.slow > 0 ? S.speed * 0.45 : S.speed;
  if (S.inCorn && S.ducking) speedNow *= 0.55;
  if (S.slow > 0) S.slow -= dt;
  if (S.invuln > 0) S.invuln -= dt;
  if (S.shake > 0) S.shake -= dt;
  if (S.flash > 0) S.flash -= dt;

  const dx = speedNow * dt;
  S.dist += dx / 38; // 38 px to a metre
  S.score += dx / 38;
  S.runPhase += dt * (6 + speedNow / 42);

  // The farmer gains while you stumble, falls back while you run clean.
  S.gap = Math.min(320, S.gap + (S.slow > 0 ? -68 : 13) * dt);

  // Turkey vertical physics; ducking fast-falls and stays low.
  const duckHeld = keys.has('ArrowDown') || keys.has('KeyS') || S.mouseDuck;
  S.ducking = duckHeld && S.ty === 0;
  if (S.ty > 0 || S.vy !== 0) {
    const grav = duckHeld ? 4600 : 2500;
    S.vy += grav * dt;
    S.ty -= S.vy * dt; // vy is negative going up; ty is height above ground
    if (S.ty <= 0) {
      S.ty = 0;
      S.vy = 0;
      puff(S.turkeyX(), GROUND, 4, '#cbb59a');
    }
  }

  // In the cornfield, the lantern decides: standing tall while it sweeps
  // over you fills the SPOTTED meter; ducking hidden drains it.
  if (S.inCorn && S.scene === 'play') {
    const lit = Math.abs(S.turkeyX() - S.lightX) < 108;
    let rate;
    if (lit && !S.ducking) rate = S.ty > 0 ? 0.85 : 0.6;
    else if (lit) rate = -0.55;
    else rate = -0.4;
    S.spot = Math.min(1, Math.max(0, S.spot + rate * dt));
    if (S.spot >= 1) spottedByFarmer();
  } else if (S.spot > 0) {
    S.spot = Math.max(0, S.spot - 0.6 * dt);
  }

  // Spawning and scrolling.
  let furthest = W;
  for (const ob of S.obstacles) furthest = Math.max(furthest, ob.x + ob.w);
  S.nextSpawn -= dx;
  if (S.nextSpawn <= 0 && furthest < W + 420) spawnAhead();
  for (const ob of S.obstacles) ob.x -= dx;
  for (const p of S.pickups) p.x -= dx;
  S.obstacles = S.obstacles.filter((ob) => ob.x + ob.w > -140);
  S.pickups = S.pickups.filter((p) => p.x > -60 && !p.taken);

  // Collisions: the turkey's body box against each obstacle's box.
  const t = turkeyBox();
  for (const ob of S.obstacles) {
    const spec = OBSTACLES[ob.kind];
    if (spec.ground) {
      if (S.ty === 0 && overlapX(t, ob)) hitObstacle(ob);
      continue;
    }
    if (spec.duckOnly) {
      // The swinging cleaver passes overhead: safe while ducking.
      if (!S.ducking && S.ty < 62 && overlapX(t, ob)) hitObstacle(ob);
      continue;
    }
    const box = { x: ob.x + 5, w: ob.w - 10, top: GROUND - ob.h, bottom: GROUND };
    if (overlapX(t, box) && t.bottom > box.top + 6) hitObstacle(ob);
    if (!ob.passed && ob.x + ob.w < t.x) {
      ob.passed = true;
      S.score += 5;
    }
  }
  for (const p of S.pickups) {
    const px = p.x;
    const py = GROUND - p.y - 60;
    const cx = S.turkeyX() + 6;
    const cy = GROUND - S.ty - 46;
    if (!p.taken && Math.abs(px - cx) < 52 && Math.abs(py - cy) < 62) {
      p.taken = true;
      S.corn += 1;
      S.score += 25;
      S.gap = Math.min(320, S.gap + 9);
      Sound.corn();
      sparkle(px, py);
    }
  }

  // Dust while running.
  if (S.ty === 0 && Math.floor(S.time * 14) % 3 === 0) {
    puff(S.turkeyX() - 26, GROUND + 2, 1, '#d8c4a5');
  }
  updateParticles(dt);

  if (S.dist >= ESCAPE_AT) endRun(true);
  if (S.gap <= 44 && S.scene === 'play') endRun(false);
}

function turkeyBox() {
  const h = S.ducking ? 44 : 76;
  return {
    x: S.turkeyX() - 30,
    w: 74,
    top: GROUND - S.ty - h,
    bottom: GROUND - S.ty,
  };
}

function overlapX(a, b) {
  return a.x < b.x + b.w && a.x + a.w > b.x;
}

function updateParticles(dt) {
  for (const p of S.particles) {
    p.age += dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.vy += (p.feather ? 130 : 60) * dt;
    if (p.spin) p.spin += dt * 6;
  }
  S.particles = S.particles.filter((p) => p.age < p.life);
}

/* ------------------------------------------------------------------ */
/* Drawing helpers                                                     */
/* ------------------------------------------------------------------ */
function rr(x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

function ellipse(x, y, rx, ry, rot = 0) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, rot, 0, Math.PI * 2);
}

function text(str, x, y, size, colour, align = 'center', weight = 800, font = 'Verdana, Geneva, sans-serif') {
  ctx.font = `${weight} ${size}px ${font}`;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillStyle = colour;
  ctx.fillText(str, x, y);
}

function outlined(str, x, y, size, fill, stroke, width = 7, align = 'center') {
  ctx.font = `900 ${size}px Verdana, Geneva, sans-serif`;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = stroke;
  ctx.lineWidth = width;
  ctx.strokeText(str, x, y);
  ctx.fillStyle = fill;
  ctx.fillText(str, x, y);
}

/* ------------------------------------------------------------------ */
/* Background: autumn farm, parallax layers                            */
/* ------------------------------------------------------------------ */
function drawBackground(scroll) {
  // Sky.
  const sky = ctx.createLinearGradient(0, 0, 0, GROUND);
  sky.addColorStop(0, '#8ec9e8');
  sky.addColorStop(0.55, '#cfe8d8');
  sky.addColorStop(1, '#f7e3b0');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, W, GROUND + 4);

  // Sun with a soft halo.
  const sunX = 1090;
  const sunY = 104;
  const halo = ctx.createRadialGradient(sunX, sunY, 10, sunX, sunY, 120);
  halo.addColorStop(0, 'rgba(255,236,160,0.85)');
  halo.addColorStop(1, 'rgba(255,236,160,0)');
  ctx.fillStyle = halo;
  ctx.fillRect(sunX - 130, sunY - 130, 260, 260);
  ctx.fillStyle = '#ffd94d';
  ellipse(sunX, sunY, 44, 44);
  ctx.fill();

  // Clouds.
  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  for (const c of S.clouds) {
    ellipse(c.x, c.y, 44 * c.s, 17 * c.s);
    ctx.fill();
    ellipse(c.x + 30 * c.s, c.y + 4 * c.s, 32 * c.s, 13 * c.s);
    ctx.fill();
    ellipse(c.x - 32 * c.s, c.y + 5 * c.s, 28 * c.s, 12 * c.s);
    ctx.fill();
  }

  // Far hills and the farm silhouette (slow parallax).
  const far = (scroll * 0.12) % 640;
  ctx.fillStyle = '#a8bf7a';
  for (let i = -1; i < 3; i++) {
    const bx = i * 640 - far;
    ellipse(bx + 200, GROUND - 66, 300, 92);
    ctx.fill();
    ellipse(bx + 480, GROUND - 44, 240, 70);
    ctx.fill();
  }
  // Barn and silo.
  const barnX = 880 - ((scroll * 0.12) % 1900);
  ctx.fillStyle = '#b0413e';
  ctx.fillRect(barnX, GROUND - 148, 128, 92);
  ctx.fillStyle = '#7e2d2b';
  ctx.beginPath();
  ctx.moveTo(barnX - 10, GROUND - 148);
  ctx.lineTo(barnX + 64, GROUND - 196);
  ctx.lineTo(barnX + 138, GROUND - 148);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#e8dcc8';
  ctx.fillRect(barnX + 46, GROUND - 116, 36, 60);
  ctx.fillStyle = '#c9c9c9';
  ctx.fillRect(barnX + 148, GROUND - 176, 34, 120);
  ellipse(barnX + 165, GROUND - 176, 17, 12);
  ctx.fill();

  // A windmill turning slowly, and birds crossing the sky.
  const millX = 300 - ((scroll * 0.12) % 2300);
  if (millX > -120 && millX < W + 120) {
    ctx.strokeStyle = '#7a5a40';
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.moveTo(millX - 16, GROUND - 52);
    ctx.lineTo(millX, GROUND - 208);
    ctx.lineTo(millX + 16, GROUND - 52);
    ctx.stroke();
    ctx.save();
    ctx.translate(millX, GROUND - 208);
    ctx.rotate(scroll * 0.004);
    ctx.strokeStyle = '#8a6844';
    ctx.lineWidth = 5;
    for (let b = 0; b < 4; b++) {
      ctx.rotate(Math.PI / 2);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(0, -44);
      ctx.stroke();
      ctx.fillStyle = '#e8dcc8';
      ctx.fillRect(-7, -44, 14, 26);
    }
    ctx.restore();
  }
  ctx.strokeStyle = 'rgba(70,60,50,0.65)';
  ctx.lineWidth = 2;
  for (let i = 0; i < 3; i++) {
    const bx = ((i * 470 - S.time * 14) % (W + 120) + W + 120) % (W + 120) - 60;
    const by = 66 + i * 34 + Math.sin(S.time * 2 + i) * 5;
    const flap = Math.sin(S.time * 7 + i * 2) * 4;
    ctx.beginPath();
    ctx.moveTo(bx - 9, by + flap);
    ctx.quadraticCurveTo(bx - 3, by - 3, bx, by);
    ctx.quadraticCurveTo(bx + 3, by - 3, bx + 9, by + flap);
    ctx.stroke();
  }

  // Tree line (mid parallax): autumn blobs on trunks.
  const mid = (scroll * 0.35) % 300;
  for (let i = -1; i < 6; i++) {
    const tx = i * 300 - mid + 60;
    ctx.fillStyle = '#7a5230';
    ctx.fillRect(tx - 5, GROUND - 108, 10, 62);
    const tones = ['#cf8438', '#bf6c2e', '#d89444', '#b25a28'];
    ctx.fillStyle = tones[((i % 4) + 4) % 4];
    ellipse(tx, GROUND - 138, 44, 38);
    ctx.fill();
    ctx.fillStyle = tones[(((i + 2) % 4) + 4) % 4];
    ellipse(tx + 24, GROUND - 118, 30, 26);
    ctx.fill();
  }

  // Ground: grass strip over a dirt path.
  ctx.fillStyle = '#8fae4c';
  ctx.fillRect(0, GROUND, W, 16);
  ctx.fillStyle = '#c99e67';
  ctx.fillRect(0, GROUND + 16, W, H - GROUND - 16);
  ctx.fillStyle = '#b8895a';
  for (let i = 0; i < 26; i++) {
    const px = ((i * 173 - scroll * 1.0) % (W + 60) + W + 60) % (W + 60) - 30;
    ctx.fillRect(px, GROUND + 34 + (i % 5) * 16, 26, 4);
  }
  // Fence posts along the grass line.
  const post = (scroll * 1.0) % 190;
  ctx.fillStyle = '#8a6844';
  for (let i = -1; i < 8; i++) {
    const fx = i * 190 - post;
    ctx.fillRect(fx, GROUND - 30, 9, 34);
    ctx.fillRect(fx - 3, GROUND - 32, 15, 6);
  }
  ctx.fillStyle = 'rgba(138,104,68,0.75)';
  ctx.fillRect(0, GROUND - 20, W, 5);

  // Grass tufts close to the camera.
  for (const t of S.tufts) {
    const px = ((t.at - scroll) % (W + 80) + W + 80) % (W + 80) - 40;
    if (px < -40 || px > W + 40) continue;
    ctx.strokeStyle = t.tone > 0.5 ? '#7d9c3f' : '#93b354';
    ctx.lineWidth = 2.4;
    for (let b = -1; b <= 1; b++) {
      ctx.beginPath();
      ctx.moveTo(px + b * 4, t.y);
      ctx.quadraticCurveTo(px + b * 7, t.y - 10 * t.s, px + b * 10, t.y - 15 * t.s);
      ctx.stroke();
    }
  }

  // The forest gate: appears as the finish nears.
  const toGo = ESCAPE_AT - S.dist;
  if (S.scene === 'play' && toGo < 130) {
    const gx = W - Math.max(0, (130 - toGo)) * 9;
    drawForestGate(gx);
  }
}

function drawForestGate(x, label = true) {
  // Dark pines closing in: freedom's doorway.
  for (let i = 0; i < 5; i++) {
    const px = x + i * 52;
    const hgt = 240 + (i % 3) * 40;
    ctx.fillStyle = '#5d4226';
    ctx.fillRect(px - 6, GROUND - 60, 12, 60);
    ctx.fillStyle = i % 2 ? '#2e5d33' : '#27602c';
    for (let tier = 0; tier < 3; tier++) {
      const tw = 64 - tier * 14;
      const ty = GROUND - 60 - tier * (hgt / 3.4);
      ctx.beginPath();
      ctx.moveTo(px - tw / 2, ty);
      ctx.lineTo(px + tw / 2, ty);
      ctx.lineTo(px, ty - hgt / 3.1);
      ctx.closePath();
      ctx.fill();
    }
  }
  if (label) outlined('THE FOREST!', x + 104, GROUND - 268, 30, '#ffe9a8', '#274d1e', 6);
}

/* ------------------------------------------------------------------ */
/* Characters                                                          */
/* ------------------------------------------------------------------ */
function drawTurkey(x, groundY, opts = {}) {
  const { duck = false, jump = false, phase = 0, blink = false, scale = 1 } = opts;
  ctx.save();
  ctx.translate(x, groundY);
  ctx.scale(scale, scale);
  const bob = jump ? 0 : Math.abs(Math.sin(phase)) * 4;
  const bodyY = duck ? -34 : -46 - bob;
  const lean = duck ? 0.22 : 0.1;

  // Legs: two orange sticks cycling as it runs.
  ctx.strokeStyle = '#e8862e';
  ctx.lineWidth = 5;
  ctx.lineCap = 'round';
  const legSwing = jump ? 0.5 : Math.sin(phase) * 16;
  for (const side of [0, 1]) {
    const off = side === 0 ? legSwing : -legSwing;
    const hipX = -6 + side * 14;
    const hipY = -16;
    const footY = jump ? -14 - side * 6 : 0;
    ctx.beginPath();
    ctx.moveTo(hipX, hipY);
    ctx.lineTo(hipX + off * 0.5, (hipY + footY) / 2 + 4);
    ctx.lineTo(hipX + off, footY);
    ctx.stroke();
    // foot
    ctx.beginPath();
    ctx.moveTo(hipX + off, footY);
    ctx.lineTo(hipX + off + 9, footY);
    ctx.stroke();
  }

  ctx.rotate(lean * 0.4);
  // Tail fan: layered feathers behind the body.
  const fan = duck ? 0.5 : 1;
  for (let i = 0; i < 7; i++) {
    const a = (-0.72 + i * 0.22) * fan;
    const fx = -33 + Math.sin(a) * 5;
    const fy = bodyY + 8 + Math.cos(a) * 3;
    ctx.save();
    ctx.translate(fx, fy);
    ctx.rotate(a - 0.62);
    const grad = ctx.createLinearGradient(0, 0, 0, -44);
    grad.addColorStop(0, '#7c4b21');
    grad.addColorStop(0.75, '#a9713a');
    grad.addColorStop(1, '#e8dcc8');
    ctx.fillStyle = grad;
    ellipse(0, -22, 9.5, 23);
    ctx.fill();
    ctx.strokeStyle = 'rgba(70,42,16,0.4)';
    ctx.lineWidth = 1.4;
    ellipse(0, -22, 9.5, 23);
    ctx.stroke();
    ctx.restore();
  }

  // Body: a plump teardrop.
  const bodyGrad = ctx.createLinearGradient(0, bodyY - 34, 0, bodyY + 26);
  bodyGrad.addColorStop(0, '#a9713a');
  bodyGrad.addColorStop(1, '#7c4b21');
  ctx.fillStyle = bodyGrad;
  ellipse(0, bodyY, 40, 30);
  ctx.fill();
  ctx.strokeStyle = 'rgba(70,42,16,0.55)';
  ctx.lineWidth = 2.2;
  ellipse(0, bodyY, 40, 30);
  ctx.stroke();
  ctx.fillStyle = 'rgba(255,240,210,0.25)';
  ellipse(-6, bodyY - 8, 26, 17);
  ctx.fill();

  // Wing: flaps hard in the air, tucked on the ground.
  ctx.save();
  ctx.translate(-2, bodyY - 2);
  ctx.rotate(jump ? -0.7 + Math.sin(phase * 2.2) * 0.35 : 0.25 + Math.sin(phase) * 0.08);
  ctx.fillStyle = '#8a5a2b';
  ellipse(-6, 4, 24, 13);
  ctx.fill();
  ctx.fillStyle = '#9c6a35';
  ellipse(-8, 2, 17, 9);
  ctx.fill();
  ctx.restore();

  // Neck and head.
  const headX = duck ? 42 : 36;
  const headY = duck ? bodyY - 2 : bodyY - 26;
  ctx.strokeStyle = '#8a5a2b';
  ctx.lineWidth = 11;
  ctx.beginPath();
  ctx.moveTo(22, bodyY - 8);
  ctx.quadraticCurveTo(34, bodyY - 18, headX, headY + 4);
  ctx.stroke();
  ctx.fillStyle = '#e8e2d4';
  ellipse(headX, headY, 15, 13);
  ctx.fill();
  // Snood and wattle: the red dangly bits.
  ctx.fillStyle = '#d23b2e';
  ellipse(headX + 8, headY + 8, 4.5, 8);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(headX + 10, headY - 4);
  ctx.quadraticCurveTo(headX + 17, headY + 3, headX + 11, headY + 10);
  ctx.closePath();
  ctx.fill();
  // Beak.
  ctx.fillStyle = '#f2a71b';
  ctx.beginPath();
  ctx.moveTo(headX + 12, headY - 2);
  ctx.lineTo(headX + 27, headY + 2);
  ctx.lineTo(headX + 12, headY + 6);
  ctx.closePath();
  ctx.fill();
  // Eye: wide with worry, or shut when blinking.
  if (blink) {
    ctx.strokeStyle = '#333';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(headX + 2, headY - 3);
    ctx.lineTo(headX + 10, headY - 3);
    ctx.stroke();
  } else {
    ctx.fillStyle = '#26221e';
    ellipse(headX + 6, headY - 3, 3.4, 3.8);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ellipse(headX + 7.2, headY - 4.4, 1.3, 1.3);
    ctx.fill();
  }
  ctx.restore();
}

function drawFarmer(x, groundY, phase, reach) {
  // The farmer: straw hat, plaid shirt, overalls, and a very big net.
  const bob = Math.abs(Math.sin(phase * 1.15)) * 5;
  ctx.save();
  ctx.translate(x, groundY - bob * 0.3);
  // Legs in overalls, pumping.
  ctx.strokeStyle = '#33549e';
  ctx.lineWidth = 11;
  ctx.lineCap = 'round';
  const swing = Math.sin(phase * 1.15) * 17;
  for (const side of [0, 1]) {
    const off = side === 0 ? swing : -swing;
    ctx.beginPath();
    ctx.moveTo(-4 + side * 12, -64);
    ctx.lineTo(-2 + side * 10 + off * 0.4, -30);
    ctx.lineTo(off, 0);
    ctx.stroke();
    ctx.fillStyle = '#4a3220';
    ctx.fillRect(off - 3, -5, 15, 6);
  }
  // Torso: overalls over plaid.
  ctx.fillStyle = '#33549e';
  rr(-21, -118, 46, 58, 8);
  ctx.fill();
  ctx.fillStyle = '#c33d31';
  rr(-24, -122, 52, 26, 8);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.35)';
  ctx.lineWidth = 2;
  for (let i = -20; i < 26; i += 9) {
    ctx.beginPath();
    ctx.moveTo(i, -122);
    ctx.lineTo(i, -97);
    ctx.stroke();
  }
  ctx.fillStyle = '#f2c230';
  ellipse(-8, -104, 3.4, 3.4);
  ctx.fill();
  ellipse(14, -104, 3.4, 3.4);
  ctx.fill();
  // Back arm pumping; front arm reaching with the net.
  ctx.strokeStyle = '#c33d31';
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.moveTo(-16, -112);
  ctx.lineTo(-30, -84 + Math.sin(phase * 1.15) * 9);
  ctx.stroke();
  ctx.save();
  ctx.translate(20, -110);
  ctx.rotate(-0.5 - reach * 0.35 + Math.sin(phase * 1.15) * 0.06);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(30, -8);
  ctx.stroke();
  // Net: a hoop on a pole, webbed.
  ctx.strokeStyle = '#8a6844';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(28, -8);
  ctx.lineTo(66, -20);
  ctx.stroke();
  ctx.strokeStyle = '#5d7a99';
  ctx.lineWidth = 3.4;
  ellipse(86, -26, 27, 21, -0.3);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(93,122,153,0.6)';
  ctx.lineWidth = 1.4;
  for (let i = -2; i <= 2; i++) {
    ctx.beginPath();
    ctx.moveTo(86 - 24, -26 + i * 8);
    ctx.lineTo(86 + 24, -26 + i * 8);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(86 + i * 10, -26 - 19);
    ctx.lineTo(86 + i * 10, -26 + 19);
    ctx.stroke();
  }
  ctx.restore();
  // Head: sunburnt, determined, under a straw hat.
  ctx.fillStyle = '#e8a878';
  ellipse(2, -136, 15, 16);
  ctx.fill();
  ctx.fillStyle = '#7a4a26';
  ctx.fillRect(-4, -126, 12, 6); // moustache
  ctx.fillStyle = '#26221e';
  ellipse(-3, -140, 2.4, 2.8);
  ctx.fill();
  ellipse(8, -140, 2.4, 2.8);
  ctx.fill();
  ctx.strokeStyle = '#5d3a1a';
  ctx.lineWidth = 2.4;
  ctx.beginPath(); // angry brows
  ctx.moveTo(-8, -147);
  ctx.lineTo(-1, -144);
  ctx.moveTo(13, -147);
  ctx.lineTo(6, -144);
  ctx.stroke();
  ctx.fillStyle = '#e8c85a';
  ellipse(2, -150, 27, 6.5);
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(2, -156, 14, 9, 0, Math.PI, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/* ------------------------------------------------------------------ */
/* Obstacles and pickups                                               */
/* ------------------------------------------------------------------ */
function drawOven(x, w, h) {
  const y = GROUND - h;
  ctx.fillStyle = '#3a3f46';
  rr(x, y, w, h, 7);
  ctx.fill();
  ctx.fillStyle = '#565e68';
  rr(x, y, w, 16, 7);
  ctx.fill();
  ctx.fillStyle = '#22262b';
  rr(x + 9, y + 26, w - 18, h - 40, 5);
  ctx.fill();
  // Fire glow inside the door.
  const glow = ctx.createLinearGradient(0, y + 30, 0, y + h - 12);
  glow.addColorStop(0, '#ff9a3c');
  glow.addColorStop(1, '#d94f1e');
  ctx.fillStyle = glow;
  rr(x + 13, y + 31, w - 26, h - 50, 4);
  ctx.fill();
  ctx.fillStyle = '#ffd94d';
  ellipse(x + w / 2, y + h - 24, 8, 5 + Math.sin(S.time * 9) * 1.6);
  ctx.fill();
  // Hob rings and a warning stripe.
  ctx.fillStyle = '#22262b';
  ellipse(x + 16, y + 8, 6, 3);
  ctx.fill();
  ellipse(x + w - 16, y + 8, 6, 3);
  ctx.fill();
  ctx.fillStyle = '#e8b13c';
  ctx.fillRect(x, y + h - 9, w, 5);
  text('HOT!', x + w / 2, y - 13, 15, '#c23a1e');
}

function drawFence(x, w, h) {
  const y = GROUND - h;
  ctx.fillStyle = '#9a744c';
  for (let i = 0; i < 3; i++) {
    const px = x + 6 + i * (w - 18) / 2;
    ctx.beginPath();
    ctx.moveTo(px, GROUND);
    ctx.lineTo(px, y + 10);
    ctx.lineTo(px + 6, y);
    ctx.lineTo(px + 12, y + 10);
    ctx.lineTo(px + 12, GROUND);
    ctx.closePath();
    ctx.fill();
  }
  ctx.fillStyle = '#86633e';
  ctx.fillRect(x, y + 16, w, 8);
  ctx.fillRect(x, y + 38, w, 8);
  ctx.fillStyle = 'rgba(0,0,0,0.15)';
  ctx.fillRect(x, y + 22, w, 2);
  ctx.fillRect(x, y + 44, w, 2);
}

function drawHay(x, w, h) {
  const y = GROUND - h;
  const grad = ctx.createLinearGradient(0, y, 0, GROUND);
  grad.addColorStop(0, '#e8c85a');
  grad.addColorStop(1, '#c49a35');
  ctx.fillStyle = grad;
  rr(x, y, w, h, 16);
  ctx.fill();
  ctx.strokeStyle = 'rgba(146,110,32,0.55)';
  ctx.lineWidth = 2;
  for (let i = 1; i < 5; i++) {
    ctx.beginPath();
    ctx.moveTo(x + 8, y + i * h / 5);
    ctx.quadraticCurveTo(x + w / 2, y + i * h / 5 + 5, x + w - 8, y + i * h / 5);
    ctx.stroke();
  }
  ctx.strokeStyle = '#a33f2c';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(x + w / 2 - 8, y);
  ctx.lineTo(x + w / 2 - 8, GROUND);
  ctx.moveTo(x + w / 2 + 8, y);
  ctx.lineTo(x + w / 2 + 8, GROUND);
  ctx.stroke();
}

function drawKnife(x, w, h) {
  // A carving knife planted in a chopping board, blade up. Duck or hop it.
  const y = GROUND;
  ctx.fillStyle = '#b08148';
  rr(x, y - 14, w, 14, 4);
  ctx.fill();
  ctx.fillStyle = '#96692f';
  ctx.fillRect(x, y - 5, w, 3);
  // Blade.
  ctx.fillStyle = '#dfe6ec';
  ctx.beginPath();
  ctx.moveTo(x + w / 2 - 5, y - 12);
  ctx.lineTo(x + w / 2 - 5, y - h + 12);
  ctx.quadraticCurveTo(x + w / 2 + 2, y - h - 4, x + w / 2 + 16, y - h + 8);
  ctx.quadraticCurveTo(x + w / 2 + 6, y - h + 16, x + w / 2 + 5, y - 12);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.75)';
  ctx.fillRect(x + w / 2 - 2, y - h + 14, 2.4, h - 30);
  // Handle.
  ctx.fillStyle = '#5d3a1a';
  rr(x + w / 2 - 6, y - 16, 12, 7, 3);
  ctx.fill();
}

function drawCleaver(x, w, h, phase) {
  // A cleaver on a rope, swinging over the path: duck under it.
  const anchorY = GROUND - h - 66;
  const swing = Math.sin(S.time * 2.1 + phase) * 0.16;
  ctx.strokeStyle = '#6d5136';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(x - 60, anchorY);
  ctx.lineTo(x + w + 60, anchorY);
  ctx.stroke();
  ctx.fillStyle = '#8a6844';
  ctx.fillRect(x - 64, anchorY - 8, 10, GROUND - anchorY + 8);
  ctx.fillRect(x + w + 54, anchorY - 8, 10, GROUND - anchorY + 8);
  ctx.save();
  ctx.translate(x + w / 2, anchorY);
  ctx.rotate(swing);
  ctx.strokeStyle = '#6d5136';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(0, 44);
  ctx.stroke();
  ctx.fillStyle = '#cfd8de';
  rr(-26, 44, 52, 40, 4);
  ctx.fill();
  ctx.fillStyle = '#aeb9c0';
  ctx.fillRect(-26, 76, 52, 8);
  ctx.fillStyle = '#5d3a1a';
  rr(-5, 34, 10, 14, 3);
  ctx.fill();
  ctx.restore();
  text('DUCK!', x + w / 2, anchorY - 22, 15, '#c23a1e');
}

function drawPuddle(x, w) {
  ctx.fillStyle = 'rgba(110,170,220,0.85)';
  ellipse(x + w / 2, GROUND + 12, w / 2, 9);
  ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.5)';
  ellipse(x + w / 2 - 14, GROUND + 10, w / 5, 3.4);
  ctx.fill();
}

function drawObstacle(ob) {
  if (ob.kind === 'oven') drawOven(ob.x, ob.w, ob.h);
  else if (ob.kind === 'fence') drawFence(ob.x, ob.w, ob.h);
  else if (ob.kind === 'hay') drawHay(ob.x, ob.w, ob.h);
  else if (ob.kind === 'knife') drawKnife(ob.x, ob.w, ob.h);
  else if (ob.kind === 'cleaver') drawCleaver(ob.x, ob.w, ob.h, ob.phase);
  else if (ob.kind === 'puddle') drawPuddle(ob.x, ob.w);
}

function drawCorn(p) {
  const y = GROUND - p.y - 60 + Math.sin(S.time * 3 + p.bob) * 4;
  ctx.save();
  ctx.translate(p.x, y);
  ctx.rotate(Math.sin(S.time * 2 + p.bob) * 0.16);
  ctx.fillStyle = '#ffd94d';
  ellipse(0, 0, 9, 16);
  ctx.fill();
  ctx.strokeStyle = 'rgba(196,138,27,0.8)';
  ctx.lineWidth = 1.4;
  for (let i = -2; i <= 2; i++) {
    ctx.beginPath();
    ctx.moveTo(-8, i * 6);
    ctx.lineTo(8, i * 6);
    ctx.stroke();
  }
  ctx.fillStyle = '#7d9c3f';
  ctx.beginPath();
  ctx.moveTo(-4, 12);
  ctx.quadraticCurveTo(-14, 22, -6, 24);
  ctx.quadraticCurveTo(0, 18, 2, 13);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawParticles() {
  for (const p of S.particles) {
    const a = 1 - p.age / p.life;
    ctx.globalAlpha = Math.max(0, a);
    ctx.fillStyle = p.colour;
    if (p.feather) {
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.spin ?? 0);
      ellipse(0, 0, p.r, p.r * 0.45);
      ctx.fill();
      ctx.restore();
    } else {
      ellipse(p.x, p.y, p.r, p.r * 0.8);
      ctx.fill();
    }
  }
  ctx.globalAlpha = 1;
}

/* ------------------------------------------------------------------ */
/* The cornfield: stalks, the entry sign, and the farmer's lantern     */
/* ------------------------------------------------------------------ */
function hash01(n) {
  const v = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return v - Math.floor(v);
}

/** The cornfield's screen span at the current distance, or null when far away. */
function cornSpan() {
  const start = S.turkeyX() + (CORN_START - S.dist) * 38;
  const end = S.turkeyX() + (CORN_END - S.dist) * 38;
  if (end < -60 || start > W + 60) return null;
  return { start, end };
}

function drawStalk(x, h, sway, front, idx) {
  ctx.strokeStyle = front ? '#5d7a24' : '#677f2a';
  ctx.lineWidth = front ? 5 : 4;
  ctx.beginPath();
  ctx.moveTo(x, GROUND + 10);
  ctx.quadraticCurveTo(x + sway * 0.3, GROUND - h * 0.55, x + sway, GROUND - h);
  ctx.stroke();
  ctx.strokeStyle = front ? '#749433' : '#7d9c3f';
  ctx.lineWidth = 3;
  const ly = GROUND - h * (0.45 + hash01(idx * 3) * 0.2);
  ctx.beginPath();
  ctx.moveTo(x + sway * 0.4, ly);
  ctx.quadraticCurveTo(x - 12, ly - 8, x - 18, ly + 6);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x + sway * 0.5, ly - h * 0.18);
  ctx.quadraticCurveTo(x + 14, ly - h * 0.26, x + 20, ly - h * 0.14);
  ctx.stroke();
  if (hash01(idx * 7) > 0.55) {
    ctx.fillStyle = '#e8c85a';
    ellipse(x + sway * 0.55 + 5, ly - 6, 4.5, 8, 0.4);
    ctx.fill();
  }
}

function drawCornBack(span) {
  const x0 = Math.max(0, span.start - 30);
  const x1 = Math.min(W, span.end + 30);
  const grad = ctx.createLinearGradient(0, GROUND - 260, 0, GROUND);
  grad.addColorStop(0, 'rgba(84,102,40,0)');
  grad.addColorStop(1, 'rgba(84,102,40,0.35)');
  ctx.fillStyle = grad;
  ctx.fillRect(x0, GROUND - 260, x1 - x0, 260);
  const from = Math.floor((span.start - 20) / 30) * 30;
  for (let x = from; x < span.end + 30; x += 30) {
    if (x < -30 || x > W + 30) continue;
    const idx = Math.round((x + S.dist * 38) / 30);
    drawStalk(x, 185 + hash01(idx) * 75, Math.sin(S.time * 1.4 + idx) * 7, false, idx);
  }
}

function drawCornFront(span) {
  const from = Math.floor((span.start - 20) / 47) * 47;
  for (let x = from; x < span.end + 30; x += 47) {
    if (x < -30 || x > W + 30) continue;
    const idx = Math.round((x + S.dist * 38) / 47) + 500;
    drawStalk(x, 105 + hash01(idx) * 60, Math.sin(S.time * 1.7 + idx * 1.3) * 6, true, idx);
  }
}

function drawCornSign(span) {
  const x = span.start + 6;
  if (x < -140 || x > W + 40) return;
  ctx.fillStyle = '#8a6844';
  ctx.fillRect(x + 38, GROUND - 84, 9, 84);
  ctx.fillStyle = '#a87f52';
  rr(x, GROUND - 146, 92, 66, 5);
  ctx.fill();
  ctx.strokeStyle = '#7c5a34';
  ctx.lineWidth = 2.5;
  ctx.stroke();
  text('CORN', x + 46, GROUND - 130, 16, '#3d2a12');
  text('FIELD', x + 46, GROUND - 112, 16, '#3d2a12');
  text('stay low!', x + 46, GROUND - 92, 12.5, '#7c3f14');
}

function drawSearchlight(fx) {
  if (fx <= -160) return;
  const lx = fx + 36;
  const ly = GROUND - 116;
  ctx.fillStyle = 'rgba(255,238,160,0.21)';
  ctx.beginPath();
  ctx.moveTo(lx, ly);
  ctx.lineTo(S.lightX - 100, GROUND + 12);
  ctx.lineTo(S.lightX + 100, GROUND + 12);
  ctx.closePath();
  ctx.fill();
  // The pool on the ground warms toward red as the meter fills.
  const warm = Math.round(238 - S.spot * 130);
  ctx.fillStyle = `rgba(255,${warm},150,0.38)`;
  ellipse(S.lightX, GROUND + 8, 104, 15);
  ctx.fill();
  // The lantern in the farmer's raised hand, with its halo.
  const halo = ctx.createRadialGradient(lx, ly, 2, lx, ly, 32);
  halo.addColorStop(0, 'rgba(255,220,110,0.55)');
  halo.addColorStop(1, 'rgba(255,220,110,0)');
  ctx.fillStyle = halo;
  ctx.fillRect(lx - 34, ly - 34, 68, 68);
  ctx.fillStyle = '#3a3f46';
  rr(lx - 6, ly - 8, 12, 16, 3);
  ctx.fill();
  ctx.fillStyle = '#ffd94d';
  ellipse(lx, ly, 4, 5);
  ctx.fill();
}

/* ------------------------------------------------------------------ */
/* HUD                                                                 */
/* ------------------------------------------------------------------ */
function drawHeart(x, y, full) {
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = full ? '#d23b2e' : 'rgba(60,30,20,0.35)';
  ctx.beginPath();
  ctx.moveTo(0, 10);
  ctx.bezierCurveTo(-16, -2, -12, -14, 0, -7);
  ctx.bezierCurveTo(12, -14, 16, -2, 0, 10);
  ctx.fill();
  ctx.restore();
}

function drawHUD() {
  // Score card, top-left.
  ctx.fillStyle = 'rgba(43,26,10,0.72)';
  rr(18, 16, 300, 64, 12);
  ctx.fill();
  text(`SCORE ${Math.floor(S.score)}`, 38, 40, 25, '#ffe9a8', 'left');
  text(`CORN × ${S.corn}`, 38, 66, 17, '#f5e7c8', 'left');
  text(`BEST ${Math.max(S.best, Math.floor(S.score))}`, 300, 66, 15, '#cbb59a', 'right');

  // Distance card, top-centre: how far to the forest.
  ctx.fillStyle = 'rgba(43,26,10,0.72)';
  rr(462, 16, 356, 64, 12);
  ctx.fill();
  text(`${Math.floor(S.dist)} m  →  FOREST ${ESCAPE_AT} m`, 640, 40, 22, '#ffffff');
  ctx.fillStyle = 'rgba(255,255,255,0.25)';
  rr(482, 60, 316, 10, 5);
  ctx.fill();
  ctx.fillStyle = '#7fc24f';
  rr(482, 60, 316 * Math.min(1, S.dist / ESCAPE_AT), 10, 5);
  ctx.fill();

  // Hearts, top-right, and the danger meter under them.
  for (let i = 0; i < 3; i++) drawHeart(1152 + i * 42, 40, i < S.hearts);
  ctx.fillStyle = 'rgba(43,26,10,0.72)';
  rr(1064, 58, 198, 22, 10);
  ctx.fill();
  const danger = 1 - Math.min(1, Math.max(0, (S.gap - 44) / 276));
  ctx.fillStyle = danger > 0.66 ? '#d23b2e' : danger > 0.38 ? '#e8862e' : '#7fc24f';
  rr(1068, 62, 190 * danger, 14, 7);
  ctx.fill();
  text('FARMER', 1163, 95, 13, '#5d3a1a');
  if (danger > 0.66 && Math.sin(S.time * 8) > 0) {
    text('HE\'S RIGHT BEHIND YOU!', 640, 142, 21, '#d23b2e');
  }
  // The SPOTTED meter, shown while the cornfield matters.
  if (S.inCorn || S.spot > 0.02) {
    ctx.fillStyle = 'rgba(43,26,10,0.72)';
    rr(470, 88, 340, 22, 10);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ellipse(492, 99, 10, 6);
    ctx.fill();
    ctx.fillStyle = '#26221e';
    ellipse(492, 99, 3.4, 3.4);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.22)';
    rr(512, 94, 288, 10, 5);
    ctx.fill();
    if (S.spot > 0.02) {
      ctx.fillStyle = S.spot > 0.66 ? '#d23b2e' : S.spot > 0.33 ? '#e8862e' : '#ffd94d';
      rr(512, 94, 288 * S.spot, 10, 5);
      ctx.fill();
    }
    if (S.spot > 0.66 && Math.sin(S.time * 8) > 0) {
      text('HE SEES YOU!', 640, 124, 17, '#d23b2e');
    }
  }
  if (S.paused) {
    ctx.fillStyle = 'rgba(30,18,6,0.55)';
    ctx.fillRect(0, 0, W, H);
    outlined('PAUSED', 640, 330, 54, '#ffffff', '#5d3a1a', 9);
    text('Press P to keep running', 640, 378, 20, '#f5e7c8');
  }
}

/* ------------------------------------------------------------------ */
/* Scenes                                                              */
/* ------------------------------------------------------------------ */
function drawPlay() {
  const scroll = S.dist * 38;
  ctx.save();
  if (S.shake > 0) {
    ctx.translate((S.seedRand() - 0.5) * 14 * S.shake * 3, (S.seedRand() - 0.5) * 10 * S.shake * 3);
  }
  drawBackground(scroll);
  const span = cornSpan();
  if (span) {
    if (S.inCorn) {
      ctx.fillStyle = 'rgba(46,42,90,0.07)';
      ctx.fillRect(0, 0, W, H);
    }
    drawCornBack(span);
    drawCornSign(span);
  }
  for (const p of S.pickups) drawCorn(p);
  for (const ob of S.obstacles) drawObstacle(ob);
  // The farmer, closer and bigger as the gap closes.
  const fx = S.turkeyX() - S.gap;
  if (fx > -140) {
    ctx.fillStyle = 'rgba(60,40,20,0.16)';
    ellipse(fx + 4, GROUND + 5, 30, 7);
    ctx.fill();
    const reach = 1 - Math.min(1, Math.max(0, (S.gap - 44) / 276));
    drawFarmer(fx, GROUND, S.runPhase, reach);
  }
  // The turkey's ground shadow, shrinking as it jumps.
  const shScale = 1 - Math.min(0.45, S.ty / 500);
  ctx.fillStyle = `rgba(60,40,20,${0.17 * shScale})`;
  ellipse(S.turkeyX() + 4, GROUND + 5, 34 * shScale, 7 * shScale);
  ctx.fill();
  // The turkey (blinking out while invulnerable).
  const blinkOff = S.invuln > 0 && Math.floor(S.time * 12) % 2 === 0;
  if (!blinkOff) {
    drawTurkey(S.turkeyX(), GROUND - S.ty, {
      duck: S.ducking,
      jump: S.ty > 0,
      phase: S.runPhase,
      blink: Math.floor(S.time * 0.7) % 4 === 0,
    });
  }
  if (span) {
    drawSearchlight(fx);
    drawCornFront(span);
  }
  // A warning mark while the lantern has you and you are standing tall.
  if (S.inCorn && !S.ducking && S.ty === 0 && Math.abs(S.turkeyX() - S.lightX) < 108 && S.spot > 0.3) {
    text('!', S.turkeyX() + 34, GROUND - 118 + Math.sin(S.time * 10) * 3, 34, '#d23b2e');
  }
  if (S.cornBanner > 0) {
    ctx.globalAlpha = Math.min(1, S.cornBanner);
    outlined('THE CORNFIELD — STAY LOW WHEN THE LIGHT SWEEPS!', 640, 176, 25, '#ffe9a8', '#4a3410', 6);
    ctx.globalAlpha = 1;
  }
  drawParticles();
  ctx.restore();
  if (S.flash > 0) {
    ctx.fillStyle = `rgba(210,59,46,${S.flash * 0.55})`;
    ctx.fillRect(0, 0, W, H);
  }
  drawHUD();
}

function panel(x, y, w, h) {
  ctx.fillStyle = 'rgba(255,248,230,0.94)';
  rr(x, y, w, h, 18);
  ctx.fill();
  ctx.strokeStyle = '#8a5a2b';
  ctx.lineWidth = 3;
  ctx.stroke();
}

function button(x, y, w, h, label) {
  ctx.fillStyle = '#c85f26';
  rr(x, y, w, h, 14);
  ctx.fill();
  ctx.fillStyle = '#a84a1a';
  rr(x, y + h - 10, w, 10, 7);
  ctx.fill();
  text(label, x + w / 2, y + h / 2 - 2, 24, '#ffffff');
}

function drawTitle() {
  drawBackground(140);
  // Posed chase on the left: farmer behind, turkey ahead, both mid-run.
  drawFarmer(112, GROUND, S.time * 7, 0.4);
  drawTurkey(308, GROUND, { phase: S.time * 9 });
  for (let i = 0; i < 3; i++) {
    drawCorn({ x: 384 + i * 34, y: 30, bob: i * 1.3 });
  }
  drawObstacle({ kind: 'oven', x: 1086, w: 66, h: 92 });
  drawObstacle({ kind: 'knife', x: 1176, w: 92, h: 46 });

  outlined('GOBBLE RUN', 640, 128, 96, '#ffb03a', '#7c3f14', 14);
  outlined('THE GREAT TURKEY ESCAPE', 640, 196, 34, '#fff3d6', '#7c3f14', 8);
  text('Thanksgiving is coming. The farmer has a net. You have legs. RUN.', 640, 248, 21, '#5d3a1a');

  panel(455, 456, 570, 150);
  text('SPACE / CLICK — jump (hold for higher)', 740, 484, 19, '#4a3220');
  text('↓ / RIGHT-CLICK hold — duck the cleaver', 740, 510, 19, '#4a3220');
  text('Grab corn  •  Reach the forest at 1,200 m', 740, 536, 19, '#4a3220');
  text('At 560 m: sneak the cornfield — stay low!', 740, 562, 19, '#4a3220');
  button(590, 622, 300, 56, 'START RUNNING');
  if (S.best > 0) text(`Best score so far: ${S.best}`, 740, 696, 17, '#7c5a34');
}

function drawStar(x, y, r) {
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = '#ffd94d';
  ctx.strokeStyle = '#c49a35';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const rad = i % 2 === 0 ? r : r * 0.38;
    const a = (i / 8) * Math.PI * 2;
    const px = Math.cos(a) * rad;
    const py = Math.sin(a) * rad;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

function drawCaught() {
  drawBackground(700);
  // The farmer holds his prize upside down by the legs; it is not thrilled.
  drawFarmer(470, GROUND, 0, 0);
  // His gripping hand, out to the drumsticks he is holding.
  ctx.strokeStyle = '#e8a878';
  ctx.lineWidth = 8;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(524, GROUND - 128);
  ctx.lineTo(594, GROUND - 164);
  ctx.stroke();
  ctx.save();
  ctx.translate(600, GROUND - 168);
  ctx.rotate(Math.PI * 0.97);
  drawTurkey(0, 0, { phase: 0, blink: true, scale: 1.02 });
  ctx.restore();
  // Dizzy stars circling the prize's head.
  for (let i = 0; i < 3; i++) {
    const a = S.time * 2.4 + i * 2.1;
    drawStar(566 + Math.cos(a) * 27, GROUND - 148 + Math.sin(a) * 9, 6.5);
  }
  feathersStill();
  panel(700, 210, 470, 300);
  outlined('CAUGHT!', 935, 262, 52, '#d23b2e', '#6d1408', 9);
  text('The farmer finally got his dinner…', 935, 316, 20, '#4a3220');
  text(`Distance:  ${S.endStats?.dist ?? 0} m`, 935, 366, 23, '#4a3220');
  text(`Score:  ${S.endStats?.score ?? 0}`, 935, 402, 23, '#4a3220');
  text(`Corn grabbed:  ${S.endStats?.corn ?? 0}`, 935, 438, 23, '#4a3220');
  text(`Best:  ${S.best}`, 935, 474, 19, '#7c5a34');
  button(770, 540, 330, 58, 'RUN AGAIN');
  text('or press SPACE', 935, 626, 16, '#7c5a34');
}

function feathersStill() {
  ctx.fillStyle = 'rgba(232,220,200,0.9)';
  const spots = [[560, 420], [640, 470], [505, 500], [700, 430], [610, 380]];
  for (const [x, y] of spots) {
    ellipse(x, y, 9, 4);
    ctx.fill();
  }
}

function drawEscaped() {
  drawBackground(4000);
  drawForestGate(120);
  drawForestGate(700, false);
  // The turkey celebrates in the clearing, flag planted.
  ctx.fillStyle = '#8a6844';
  ctx.fillRect(636, GROUND - 128, 6, 128);
  ctx.fillStyle = '#7fc24f';
  ctx.beginPath();
  ctx.moveTo(642, GROUND - 128);
  ctx.lineTo(706, GROUND - 112);
  ctx.lineTo(642, GROUND - 94);
  ctx.closePath();
  ctx.fill();
  drawTurkey(520, GROUND, { phase: 0 });
  drawParticles();
  panel(330, 120, 620, 216);
  outlined('YOU ESCAPED!', 640, 168, 54, '#3d7a28', '#1e4413', 9);
  text('No turkey dinner this year. The forest is safe,', 640, 222, 20, '#4a3220');
  text('the corn is plentiful, and the farmer is empty-handed.', 640, 250, 20, '#4a3220');
  text(`Score:  ${S.endStats?.score ?? 0}    •    Corn:  ${S.endStats?.corn ?? 0}    •    Best:  ${S.best}`, 640, 296, 22, '#4a3220');
  button(490, 368, 300, 56, 'RUN AGAIN');
}

/* ------------------------------------------------------------------ */
/* Shot scenes: fixed renders for the screenshots, seeded and still.   */
/* ------------------------------------------------------------------ */
function setupShot() {
  const rand = rng(SEED * 104729 + 7);
  if (SHOT === 'title') {
    S.scene = 'title';
    S.best = 850;
    return;
  }
  if (SHOT === 'play') {
    S.scene = 'play';
    resetRun();
    S.dist = 342;
    S.score = 512;
    S.corn = 7;
    S.hearts = 2;
    S.best = 850;
    S.gap = 205;
    S.ty = 118;
    S.vy = -240;
    S.runPhase = 2.4;
    S.obstacles = [
      { kind: 'hay', x: 120, w: 84, h: 54, passed: true, phase: 0 },
      { kind: 'oven', x: 760, w: 66, h: 92, passed: false, phase: 0 },
      { kind: 'knife', x: 980, w: 92, h: 46, passed: false, phase: 0 },
      { kind: 'cleaver', x: 560, w: 70, h: 118, passed: false, phase: 1.2 },
    ];
    S.pickups = [
      { x: 520, y: 168, taken: false, bob: 0.4 },
      { x: 566, y: 196, taken: false, bob: 1.5 },
      { x: 612, y: 168, taken: false, bob: 2.6 },
      { x: 872, y: 40, taken: false, bob: 0.9 },
    ];
    void rand;
    return;
  }
  if (SHOT === 'corn') {
    S.scene = 'play';
    resetRun();
    S.dist = 665;
    S.score = 1080;
    S.corn = 14;
    S.hearts = 3;
    S.best = Math.max(S.best, 1280);
    S.gap = 235;
    S.inCorn = true;
    S.ducking = true;
    S.spot = 0.55;
    S.runPhase = 3.1;
    // The lantern's pool sits just ahead of the turkey, mid-sweep.
    S.lightPhase = 0.87;
    S.lightX = S.turkeyX() - S.gap + 200 + Math.sin(S.lightPhase) * 155;
    S.obstacles = [
      { kind: 'puddle', x: 620, w: 96, h: 10, passed: false, phase: 0 },
      { kind: 'fence', x: 930, w: 78, h: 62, passed: false, phase: 0 },
    ];
    S.pickups = [
      { x: 520, y: 36, taken: false, bob: 0.5 },
      { x: 566, y: 36, taken: false, bob: 1.6 },
      { x: 1080, y: 40, taken: false, bob: 2.4 },
    ];
    return;
  }
  if (SHOT === 'caught') {
    S.scene = 'caught';
    S.endStats = { dist: 863, score: 1042, corn: 19 };
    S.best = 1280;
    return;
  }
  if (SHOT === 'escaped') {
    S.scene = 'escaped';
    S.endStats = { dist: 1200, score: 1875, corn: 31 };
    S.best = 1875;
    sparkle(520, GROUND - 90);
    sparkle(600, GROUND - 130);
    return;
  }
  S.scene = 'title';
}

/* ------------------------------------------------------------------ */
/* Main loop                                                           */
/* ------------------------------------------------------------------ */
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000 || 0.016);
  last = now;
  if (!SHOT) update(dt);
  else S.time += 1 / 30;
  ctx.clearRect(0, 0, W, H);
  if (S.scene === 'title') drawTitle();
  else if (S.scene === 'play') drawPlay();
  else if (S.scene === 'caught') drawCaught();
  else if (S.scene === 'escaped') drawEscaped();
  if (!SHOT) requestAnimationFrame(frame);
}

function fit() {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.floor(innerWidth * dpr);
  canvas.height = Math.floor(innerHeight * dpr);
  // Letterbox the 1280×720 stage into the window.
  const scale = Math.min(canvas.width / W, canvas.height / H);
  ctx.setTransform(scale, 0, 0, scale, (canvas.width - W * scale) / 2, (canvas.height - H * scale) / 2);
}

let last = performance.now();
// A small handle for automated play-tests (and curious players in devtools).
window.__gobble = S;
addEventListener('resize', fit);
fit();
if (SHOT) setupShot();
// In shot mode the stage is exactly the screenshot's frame.
if (SHOT) {
  canvas.width = W;
  canvas.height = H;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}
requestAnimationFrame(frame);
if (SHOT) {
  // Render a few fixed frames so animations settle, then hold still.
  let n = 0;
  const step = () => {
    n += 1;
    S.time += 1 / 30;
    ctx.clearRect(0, 0, W, H);
    if (S.scene === 'title') drawTitle();
    else if (S.scene === 'play') drawPlay();
    else if (S.scene === 'caught') drawCaught();
    else if (S.scene === 'escaped') drawEscaped();
    if (n < 12) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
