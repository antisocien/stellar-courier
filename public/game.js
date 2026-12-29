'use strict';
/* Stellar Courier — canvas delivery game with Stellar testnet score settlement.
   Settlement (implemented in settle.js, vendored SDK + freighter-api bundles):
   - Player connects their own Freighter wallet (keys never leave the wallet);
     the game refuses to proceed unless Freighter is set to TESTNET.
   - On settle, the game loads the account sequence from Horizon testnet,
     builds a 0.0000001 XLM payment to the demo treasury account (the same
     account the leaderboard scans, so the score is picked up automatically)
     with memo "SC1:<score>:<parcels>", Freighter signs it, and the signed
     XDR is submitted to Horizon. Success shows the stellar.expert link and
     refreshes the leaderboard.
   - Anyone can verify a score by reading the transaction memo on Horizon.
   - Without Freighter, the buttons explain how to install it; the known
     demo settlement hash is listed in the README.
   Art/level pass (2026-12-20): nebula + ringed planet backdrop, 3-layer
   parallax starfield, detailed courier ship with engine trail, glowing
   parcels, faceted asteroids, particles/floating score, combo scoring,
   3-phase difficulty ramp across the 60s run, title/end panels. All drawn
   procedurally on Canvas — zero external assets or requests. */
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const W = canvas.width, H = canvas.height;
const $ = id => document.getElementById(id);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;

/* ---- Sound: Web Audio synthesis only, zero external files ---- */
let audioCtx = null, muted = false;
try { muted = localStorage.getItem('sc-muted') === '1'; } catch (e) { /* private mode */ }
function ensureAudio() {
  if (muted) return null;
  if (!audioCtx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    audioCtx = new AC();
  }
  if (audioCtx.state === 'suspended') audioCtx.resume();
  return audioCtx;
}
function tone(freqFrom, freqTo, dur, type, gain, delay) {
  const ac = ensureAudio(); if (!ac) return;
  const t0 = ac.currentTime + (delay || 0);
  const osc = ac.createOscillator(), g = ac.createGain();
  osc.type = type || 'sine';
  osc.frequency.setValueAtTime(freqFrom, t0);
  osc.frequency.exponentialRampToValueAtTime(Math.max(30, freqTo), t0 + dur);
  g.gain.setValueAtTime(gain || 0.12, t0);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(g).connect(ac.destination);
  osc.start(t0); osc.stop(t0 + dur + 0.02);
}
const sfx = {
  start()   { tone(523, 784, 0.14, 'triangle', 0.12); tone(784, 1046, 0.16, 'triangle', 0.10, 0.09); },
  collect(combo) { const base = 880 * Math.pow(1.059, Math.min(combo || 0, 8));
                   tone(base, base, 0.07, 'sine', 0.12); tone(base * 1.5, base * 1.5, 0.11, 'sine', 0.12, 0.06); },
  hit()     { tone(180, 55, 0.28, 'sawtooth', 0.16); tone(90, 40, 0.3, 'square', 0.08, 0.02); },
  phase()   { tone(659, 659, 0.1, 'triangle', 0.11); tone(988, 988, 0.14, 'triangle', 0.11, 0.09); },
  finish()  { [523, 659, 784, 1046].forEach((f, i) => tone(f, f, 0.16, 'triangle', 0.12, i * 0.11)); },
};
function syncMuteBtn() {
  $('muteBtn').textContent = muted ? '🔇 Sound off' : '🔊 Sound on';
  $('muteBtn').setAttribute('aria-pressed', String(muted));
}
$('muteBtn').onclick = () => {
  muted = !muted;
  try { localStorage.setItem('sc-muted', muted ? '1' : '0'); } catch (e) { /* ignore */ }
  syncMuteBtn();
  if (!muted) sfx.start();
};
syncMuteBtn();

/* ---- Backdrop: nebula blobs, ringed planet, 3-layer parallax stars ---- */
const nebulae = [
  { x: 150, y: 110, r: 300, c: '88,60,180', a: 0.30, drift: 3 },
  { x: 820, y: 90,  r: 260, c: '20,110,170', a: 0.28, drift: 2 },
  { x: 700, y: 470, r: 340, c: '170,60,120', a: 0.20, drift: 4 },
  { x: 220, y: 500, r: 280, c: '30,80,190', a: 0.24, drift: 2.5 },
  { x: 480, y: 250, r: 220, c: '240,170,60', a: 0.10, drift: 1.5 },
];
const starLayers = [0.35, 0.7, 1.25].map((depth, li) =>
  Array.from({ length: [90, 70, 45][li] }, () => ({
    x: Math.random() * W, y: Math.random() * H, depth,
    s: (0.6 + Math.random() * 1.5) * depth,
    tw: Math.random() * 6.28, tws: 0.6 + Math.random() * 2.2,
    tint: ['#cdd8ff', '#ffffff', '#ffe9b8', '#b8e4ff'][Math.floor(Math.random() * 4)],
  })));
let meteors = [], meteorT = 2.5;

/* ---- Run state ---- */
const PHASES = [
  { at: 0,  name: 'Calm Lane',    sub: 'Warm up — grab every parcel' },
  { at: 20, name: 'Busy Lane',    sub: 'Traffic thickens, asteroids speed up' },
  { at: 40, name: 'Rush Hour',    sub: 'Full speed — protect the hull!' },
  { at: 52, name: 'Final Approach', sub: 'Last seconds — bank that score' },
];
let ship, parcels, rocks, particles = [], floaters = [], keys = {}, mouse = null;
let running = false, ended = false, endReason = '', last = 0, spawnT = 0, animT = 0;
let score = 0, delivered = 0, timeLeft = 60, hull = 100, walletKey = null;
let combo = 0, comboT = 0, maxCombo = 0, phaseIdx = 0, shake = 0, flash = 0, trailT = 0;
let best = 0;
try { best = Number(localStorage.getItem('sc-best')) || 0; } catch (e) { /* ignore */ }
const demoMode = new URLSearchParams(location.search).has('demo');

function rockShape(r) {
  const n = 8 + Math.floor(Math.random() * 3), pts = [];
  for (let i = 0; i < n; i++) pts.push(0.80 + Math.random() * 0.30);
  return pts;
}
function makeParcel(x, y, vy) {
  return { x, y, vy, r: 14, rot: Math.random() * 6.28, bob: Math.random() * 6.28 };
}
function makeRock(x, y, vy, vx, r) {
  return { x, y, vy, vx: vx || 0, r: r || 15 + Math.random() * 17,
           rot: Math.random() * 6.28, vr: (Math.random() - .5) * 2.2,
           shape: rockShape(), craters: Array.from({ length: 3 }, () => ({
             dx: (Math.random() - .5) * 1.1, dy: (Math.random() - .5) * 1.1, cr: 0.14 + Math.random() * 0.16 })) };
}
function reset() {
  ship = { x: W / 2, y: H - 100, vx: 0, vy: 0, r: 16, bank: 0 };
  parcels = []; rocks = []; particles = []; floaters = [];
  score = 0; delivered = 0; timeLeft = 60; hull = 100; spawnT = 0.2;
  combo = 0; comboT = 0; maxCombo = 0; phaseIdx = 0; shake = 0; flash = 0;
  ended = false; endReason = '';
  syncHud();
}
function syncHud() {
  $('score').textContent = Math.floor(score); $('parcels').textContent = delivered;
  $('time').textContent = Math.max(0, Math.ceil(timeLeft));
  $('hull').textContent = Math.max(0, Math.round(hull));
  const comboEl = $('combo'); if (comboEl) comboEl.textContent = combo > 1 ? '×' + combo : '—';
  const phaseEl = $('phase'); if (phaseEl) phaseEl.textContent = PHASES[phaseIdx].name;
  $('hull').style.color = hull <= 30 ? '#ff7a7a' : '';
  $('time').style.color = running && timeLeft <= 10 ? '#ff7a7a' : '';
}
function burst(x, y, colors, n, speed, size, life) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * 6.283, v = speed * (0.3 + Math.random() * 0.9);
    particles.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 30,
      life: life * (0.5 + Math.random() * 0.8), maxLife: life,
      size: size * (0.5 + Math.random()), color: colors[i % colors.length] });
  }
}
function floater(x, y, text, color, size) {
  floaters.push({ x, y, text, color, size: size || 17, life: 1.05, maxLife: 1.05 });
}
let banner = null;
function showBanner(title, sub) { banner = { title, sub, t: 0, dur: 2.2 }; }

function difficulty() { // 0 at start -> 1 at 60s
  return clamp((60 - timeLeft) / 60, 0, 1);
}
function spawn(dt) {
  spawnT -= dt;
  if (spawnT > 0) return;
  const d = difficulty();
  spawnT = lerp(0.55, 0.30, d) * (demoMode ? 0.68 : 1);
  const speedScale = lerp(1, 1.5, d);
  if (Math.random() < lerp(0.55, 0.47, d)) {
    parcels.push(makeParcel(34 + Math.random() * (W - 68), -26, (95 + Math.random() * 85) * speedScale));
  } else {
    rocks.push(makeRock(34 + Math.random() * (W - 68), -34,
      (125 + Math.random() * 135) * speedScale, (Math.random() - .5) * 70));
  }
}
/* Demo autopilot (?demo=1): steers to nearest parcel, dodges rocks.
   Only used to record the demo video from real gameplay. */
function autopilot(dt) {
  let tx = W / 2, ty = H - 140, bestD = 1e9;
  for (const p of parcels) {
    const d = Math.hypot(p.x - ship.x, p.y - ship.y);
    if (d < bestD) { bestD = d; tx = p.x; ty = clamp(p.y + 44, 110, H - 70); }
  }
  let ax = (tx - ship.x) * 5.2, ay = (ty - ship.y) * 5.2;
  for (const r of rocks) {
    const dx = ship.x - r.x, dy = ship.y - r.y, d = Math.hypot(dx, dy);
    if (d < r.r + 105) { const f = (r.r + 105 - d) * 14; ax += dx / (d + 1) * f; ay += dy / (d + 1) * f; }
  }
  ship.vx += ax * dt; ship.vy += ay * dt;
}
function step(dt) {
  animT += dt;
  for (const layer of starLayers) for (const s of layer) {
    s.y += (14 + 46 * s.depth) * dt * (running ? 1.6 : 0.55);
    if (ship) s.x -= ship.vx * 0.012 * s.depth * dt * 8;
    if (s.y > H + 2) { s.y = -2; s.x = Math.random() * W; }
    if (s.x < -2) s.x = W + 2; if (s.x > W + 2) s.x = -2;
  }
  for (const n of nebulae) { n.y += n.drift * dt; if (n.y - n.r > H) n.y = -n.r + 40; }
  meteorT -= dt;
  if (meteorT <= 0) {
    meteorT = 3 + Math.random() * 5;
    meteors.push({ x: Math.random() * W * 0.8 + 80, y: -10, vx: -(260 + Math.random() * 220), vy: 190 + Math.random() * 120, life: 1.1 });
  }
  meteors = meteors.filter(m => { m.x += m.vx * dt; m.y += m.vy * dt; m.life -= dt; return m.life > 0; });
  particles = particles.filter(p => {
    p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= 0.94; p.vy = p.vy * 0.94 + 26 * dt;
    p.life -= dt; return p.life > 0;
  });
  floaters = floaters.filter(f => { f.y -= 44 * dt; f.life -= dt; return f.life > 0; });
  if (banner) { banner.t += dt; if (banner.t > banner.dur) banner = null; }
  shake = Math.max(0, shake - dt * 26);
  flash = Math.max(0, flash - dt * 2.4);
  if (!running) return;
  timeLeft -= dt;
  const elapsed = 60 - timeLeft;
  while (phaseIdx < PHASES.length - 1 && elapsed >= PHASES[phaseIdx + 1].at) {
    phaseIdx++;
    showBanner(PHASES[phaseIdx].name, PHASES[phaseIdx].sub);
    sfx.phase();
  }
  if (comboT > 0) { comboT -= dt; if (comboT <= 0) combo = 0; }
  const ACC = 950;
  if (keys.ArrowLeft || keys.a) ship.vx -= ACC * dt;
  if (keys.ArrowRight || keys.d) ship.vx += ACC * dt;
  if (keys.ArrowUp || keys.w) ship.vy -= ACC * dt;
  if (keys.ArrowDown || keys.s) ship.vy += ACC * dt;
  if (mouse) { ship.vx += (mouse.x - ship.x) * 6.5 * dt; ship.vy += (mouse.y - ship.y) * 6.5 * dt; }
  if (demoMode) autopilot(dt);
  ship.vx *= 0.92; ship.vy *= 0.92;
  ship.x = clamp(ship.x + ship.vx * dt, ship.r, W - ship.r);
  ship.y = clamp(ship.y + ship.vy * dt, ship.r, H - ship.r);
  ship.bank = lerp(ship.bank, clamp(ship.vx / 620, -0.5, 0.5), 0.12);
  trailT -= dt;
  if (trailT <= 0) {
    trailT = 0.016;
    particles.push({ x: ship.x + (Math.random() - .5) * 7, y: ship.y + 20,
      vx: -ship.vx * 0.12 + (Math.random() - .5) * 24, vy: 120 + Math.random() * 70,
      life: 0.42, maxLife: 0.42, size: 2.6 + Math.random() * 2.6,
      color: ['#ffb347', '#ff8c42', '#ffd166', '#7ad9ff'][Math.floor(Math.random() * 4)] });
  }
  spawn(dt);
  for (const p of parcels) { p.y += p.vy * dt; p.rot += dt * 0.9; p.bob += dt * 3; }
  for (const r of rocks) { r.y += r.vy * dt; r.x += r.vx * dt; r.rot += r.vr * dt;
    if (r.x < r.r) { r.x = r.r; r.vx = Math.abs(r.vx); }
    if (r.x > W - r.r) { r.x = W - r.r; r.vx = -Math.abs(r.vx); } }
  parcels = parcels.filter(p => {
    if (Math.hypot(p.x - ship.x, p.y - ship.y) < p.r + ship.r + 3) {
      delivered++; combo++; comboT = 3; maxCombo = Math.max(maxCombo, combo);
      const pts = 100 + Math.min(combo - 1, 8) * 25;
      score += pts; sfx.collect(combo);
      burst(p.x, p.y, ['#ffd166', '#fff3d6', '#ffb347'], 16, 150, 3, 0.55);
      floater(p.x, p.y - 18, '+' + pts + (combo > 1 ? '  ×' + combo : ''), '#ffd166', combo > 2 ? 20 : 17);
      return false;
    }
    return p.y < H + 34;
  });
  rocks = rocks.filter(r => {
    if (Math.hypot(r.x - ship.x, r.y - ship.y) < r.r + ship.r - 5) {
      hull -= 18; score = Math.max(0, score - 50); combo = 0; comboT = 0;
      shake = 9; flash = 0.55; sfx.hit();
      burst(r.x, r.y, ['#ff7a7a', '#ffb347', '#8a93b8'], 22, 210, 3.4, 0.7);
      floater(ship.x, ship.y - 30, 'HULL -18', '#ff7a7a', 16);
      return false;
    }
    return r.y < H + 44;
  });
  score += dt * 2;
  if (timeLeft <= 0 || hull <= 0) endRun(hull <= 0 ? 'hull' : 'time');
  syncHud();
}

/* ---- Drawing ---- */
function drawBackdrop() {
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#060a24'); bg.addColorStop(0.55, '#0a1236'); bg.addColorStop(1, '#131c4e');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
  for (const n of nebulae) {
    const g = ctx.createRadialGradient(n.x, n.y, 0, n.x, n.y, n.r);
    g.addColorStop(0, `rgba(${n.c},${n.a})`); g.addColorStop(1, `rgba(${n.c},0)`);
    ctx.fillStyle = g; ctx.fillRect(n.x - n.r, n.y - n.r, n.r * 2, n.r * 2);
  }
  // Ringed planet, top-right, kept dim so gameplay stays readable.
  ctx.save(); ctx.translate(838, 84);
  const pg = ctx.createRadialGradient(-16, -18, 6, 0, 0, 52);
  pg.addColorStop(0, '#8fb6e8'); pg.addColorStop(0.6, '#4a6fb5'); pg.addColorStop(1, '#22355f');
  ctx.fillStyle = pg; ctx.beginPath(); ctx.arc(0, 0, 46, 0, 6.29); ctx.fill();
  ctx.globalAlpha = 0.20; ctx.fillStyle = '#dfeaff';
  for (const [yy, hh] of [[-22, 7], [-6, 9], [12, 6], [26, 5]]) {
    ctx.beginPath(); ctx.ellipse(0, yy, 44, hh, 0, 0, 6.29); ctx.fill();
  }
  ctx.globalAlpha = 0.75; ctx.strokeStyle = '#c9d8ff'; ctx.lineWidth = 5;
  ctx.beginPath(); ctx.ellipse(0, 6, 78, 17, -0.32, 0.15, Math.PI - 0.15); ctx.stroke();
  ctx.strokeStyle = 'rgba(255,209,102,.55)'; ctx.lineWidth = 2.5;
  ctx.beginPath(); ctx.ellipse(0, 6, 88, 20, -0.32, 0.15, Math.PI - 0.15); ctx.stroke();
  ctx.restore();
  // Delivery-lane guides.
  ctx.save(); ctx.strokeStyle = 'rgba(122,160,255,.10)'; ctx.lineWidth = 2;
  ctx.setLineDash([10, 16]); ctx.lineDashOffset = -animT * 55;
  for (const lx of [W * 0.25, W * 0.5, W * 0.75]) {
    ctx.beginPath(); ctx.moveTo(lx, 0); ctx.lineTo(lx, H); ctx.stroke();
  }
  ctx.restore();
  for (const layer of starLayers) for (const s of layer) {
    const tw = 0.55 + 0.45 * Math.sin(animT * s.tws + s.tw);
    ctx.globalAlpha = clamp(tw, 0.15, 1) * (0.35 + s.depth * 0.5);
    ctx.fillStyle = s.tint;
    ctx.beginPath(); ctx.arc(s.x, s.y, s.s, 0, 6.29); ctx.fill();
    if (s.depth > 1 && tw > 0.9) { // sparkle cross on bright foreground stars
      ctx.globalAlpha *= 0.7; ctx.fillRect(s.x - s.s * 3, s.y - 0.6, s.s * 6, 1.2);
      ctx.fillRect(s.x - 0.6, s.y - s.s * 3, 1.2, s.s * 6);
    }
  }
  ctx.globalAlpha = 1;
  for (const m of meteors) {
    const g = ctx.createLinearGradient(m.x, m.y, m.x - m.vx * 0.22, m.y - m.vy * 0.22);
    g.addColorStop(0, 'rgba(255,255,255,.9)'); g.addColorStop(1, 'rgba(140,190,255,0)');
    ctx.strokeStyle = g; ctx.lineWidth = 2.2; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(m.x, m.y); ctx.lineTo(m.x - m.vx * 0.22, m.y - m.vy * 0.22); ctx.stroke();
  }
}
function drawParcel(p) {
  const pulse = 1 + Math.sin(animT * 4 + p.bob) * 0.07;
  ctx.save(); ctx.translate(p.x, p.y + Math.sin(p.bob) * 2.5);
  const halo = ctx.createRadialGradient(0, 0, 2, 0, 0, 34 * pulse);
  halo.addColorStop(0, 'rgba(255,209,102,.5)'); halo.addColorStop(1, 'rgba(255,209,102,0)');
  ctx.fillStyle = halo; ctx.beginPath(); ctx.arc(0, 0, 34 * pulse, 0, 6.29); ctx.fill();
  ctx.rotate(Math.sin(p.rot) * 0.28); ctx.scale(pulse, pulse);
  // crate: beveled golden box with tape cross + star stamp
  const g = ctx.createLinearGradient(-13, -13, 13, 13);
  g.addColorStop(0, '#ffe29a'); g.addColorStop(0.5, '#ffd166'); g.addColorStop(1, '#e8a93c');
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.roundRect(-13, -13, 26, 26, 4); ctx.fill();
  ctx.strokeStyle = '#8a5a00'; ctx.lineWidth = 2; ctx.stroke();
  ctx.fillStyle = 'rgba(138,90,0,.55)';
  ctx.fillRect(-13, -3, 26, 6); ctx.fillRect(-3, -13, 6, 26);
  ctx.fillStyle = '#fff7e0';
  ctx.beginPath(); // 4-point star stamp
  for (let i = 0; i < 8; i++) {
    const a = i * Math.PI / 4, rr = i % 2 ? 2.2 : 5.5;
    ctx[i ? 'lineTo' : 'moveTo'](Math.cos(a) * rr, Math.sin(a) * rr);
  }
  ctx.closePath(); ctx.fill();
  ctx.restore();
}
function drawRock(r) {
  ctx.save(); ctx.translate(r.x, r.y); ctx.rotate(r.rot);
  const pts = r.shape.map((f, i) => {
    const a = i / r.shape.length * 6.283;
    return [Math.cos(a) * r.r * f, Math.sin(a) * r.r * f];
  });
  const g = ctx.createRadialGradient(-r.r * 0.4, -r.r * 0.45, r.r * 0.15, 0, 0, r.r * 1.15);
  g.addColorStop(0, '#8b96bd'); g.addColorStop(0.55, '#525c80'); g.addColorStop(1, '#2e3552');
  ctx.fillStyle = g;
  ctx.beginPath();
  pts.forEach(([x, y], i) => ctx[i ? 'lineTo' : 'moveTo'](x, y));
  ctx.closePath(); ctx.fill();
  ctx.strokeStyle = 'rgba(210,222,255,.45)'; ctx.lineWidth = 1.6; ctx.stroke();
  // facet shading
  ctx.globalAlpha = 0.16; ctx.fillStyle = '#0c1230';
  ctx.beginPath(); ctx.moveTo(0, 0);
  pts.forEach(([x, y], i) => { if (i % 2 === 0) ctx.lineTo(x, y); });
  ctx.closePath(); ctx.fill(); ctx.globalAlpha = 1;
  for (const c of r.craters) {
    ctx.fillStyle = 'rgba(20,26,52,.5)';
    ctx.beginPath(); ctx.arc(c.dx * r.r * 0.62, c.dy * r.r * 0.62, c.cr * r.r, 0, 6.29); ctx.fill();
    ctx.strokeStyle = 'rgba(220,230,255,.35)'; ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.arc(c.dx * r.r * 0.62, c.dy * r.r * 0.62, c.cr * r.r, Math.PI * 0.9, Math.PI * 1.7); ctx.stroke();
  }
  ctx.restore();
}
function drawShip(x, y, bank, scale, flameOn) {
  ctx.save(); ctx.translate(x, y); ctx.rotate(bank || 0); ctx.scale(scale || 1, scale || 1);
  if (flameOn !== false) { // engine flame
    const fl = 24 + Math.sin(animT * 31) * 5 + Math.random() * 6;
    const fg = ctx.createLinearGradient(0, 14, 0, 14 + fl);
    fg.addColorStop(0, 'rgba(255,243,214,.95)'); fg.addColorStop(0.35, 'rgba(255,179,71,.9)');
    fg.addColorStop(1, 'rgba(255,90,40,0)');
    ctx.fillStyle = fg;
    ctx.beginPath(); ctx.moveTo(-6.5, 14); ctx.quadraticCurveTo(0, 14 + fl, 6.5, 14);
    ctx.quadraticCurveTo(0, 20, -6.5, 14); ctx.fill();
    ctx.fillStyle = 'rgba(122,217,255,.8)';
    ctx.beginPath(); ctx.moveTo(-3, 14); ctx.quadraticCurveTo(0, 14 + fl * 0.55, 3, 14); ctx.fill();
  }
  // wings
  const wg = ctx.createLinearGradient(-24, 0, 24, 0);
  wg.addColorStop(0, '#2f6fd0'); wg.addColorStop(0.5, '#57a8ff'); wg.addColorStop(1, '#2f6fd0');
  ctx.fillStyle = wg;
  ctx.beginPath(); ctx.moveTo(-4, 2); ctx.lineTo(-25, 17); ctx.lineTo(-21, 8); ctx.lineTo(-6, 12); ctx.closePath(); ctx.fill();
  ctx.beginPath(); ctx.moveTo(4, 2); ctx.lineTo(25, 17); ctx.lineTo(21, 8); ctx.lineTo(6, 12); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#ffd166'; // wingtip lights
  ctx.beginPath(); ctx.arc(-24, 16, 2.6, 0, 6.29); ctx.arc(24, 16, 2.6, 0, 6.29); ctx.fill();
  // hull
  const hg = ctx.createLinearGradient(-12, 0, 12, 0);
  hg.addColorStop(0, '#e8a93c'); hg.addColorStop(0.38, '#ffd166');
  hg.addColorStop(0.55, '#fff0c4'); hg.addColorStop(1, '#d98f26');
  ctx.fillStyle = hg;
  ctx.beginPath();
  ctx.moveTo(0, -26);
  ctx.quadraticCurveTo(11, -8, 10, 8); ctx.lineTo(7, 16); ctx.lineTo(-7, 16); ctx.lineTo(-10, 8);
  ctx.quadraticCurveTo(-11, -8, 0, -26);
  ctx.fill();
  ctx.strokeStyle = 'rgba(120,70,0,.65)'; ctx.lineWidth = 1.4; ctx.stroke();
  // cargo pod + stripe
  ctx.fillStyle = '#8a5a00'; ctx.fillRect(-7, 9, 14, 3.4);
  ctx.fillStyle = '#fff3d6'; ctx.beginPath(); ctx.roundRect(-5, 12.5, 10, 5, 2); ctx.fill();
  ctx.strokeStyle = '#8a5a00'; ctx.lineWidth = 1; ctx.stroke();
  // cockpit canopy
  const cg = ctx.createRadialGradient(-2.5, -11, 1, 0, -7, 9);
  cg.addColorStop(0, '#eaf7ff'); cg.addColorStop(0.5, '#7ad9ff'); cg.addColorStop(1, '#1d6fb8');
  ctx.fillStyle = cg;
  ctx.beginPath(); ctx.ellipse(0, -7, 5.6, 8.6, 0, 0, 6.29); ctx.fill();
  ctx.strokeStyle = 'rgba(10,50,90,.7)'; ctx.lineWidth = 1.2; ctx.stroke();
  ctx.fillStyle = 'rgba(255,255,255,.9)';
  ctx.beginPath(); ctx.ellipse(-2, -11, 1.7, 3, -0.4, 0, 6.29); ctx.fill();
  ctx.restore();
}
function drawBars() {
  // In-canvas time + hull bars (readable at thumbnail size).
  const bw = 210, x = 18, y = 16;
  ctx.save(); ctx.textAlign = 'left'; ctx.font = 'bold 12px system-ui';
  ctx.fillStyle = 'rgba(5,8,26,.55)';
  ctx.beginPath(); ctx.roundRect(x - 8, y - 8, bw + 16, 52, 9); ctx.fill();
  ctx.fillStyle = '#cdd8ff'; ctx.fillText('TIME', x, y + 4);
  ctx.fillStyle = 'rgba(255,255,255,.16)'; ctx.fillRect(x + 44, y - 5, bw - 44, 9);
  ctx.fillStyle = timeLeft <= 10 ? '#ff7a7a' : '#7ad9ff';
  ctx.fillRect(x + 44, y - 5, (bw - 44) * clamp(timeLeft / 60, 0, 1), 9);
  ctx.fillStyle = '#cdd8ff'; ctx.fillText('HULL', x, y + 24);
  ctx.fillStyle = 'rgba(255,255,255,.16)'; ctx.fillRect(x + 44, y + 15, bw - 44, 9);
  ctx.fillStyle = hull <= 30 ? '#ff7a7a' : hull <= 55 ? '#ffb347' : '#8fe388';
  ctx.fillRect(x + 44, y + 15, (bw - 44) * clamp(hull / 100, 0, 1), 9);
  if (combo > 1) {
    ctx.textAlign = 'right'; ctx.font = 'bold 22px system-ui';
    ctx.fillStyle = '#ffd166';
    ctx.fillText('COMBO ×' + combo, W - 20, 36);
    ctx.fillStyle = 'rgba(255,209,102,.35)';
    ctx.fillRect(W - 20 - 130, 44, 130 * clamp(comboT / 3, 0, 1), 5);
  }
  ctx.restore();
}
function panel(w, h) {
  const x = (W - w) / 2, y = (H - h) / 2;
  ctx.save();
  ctx.fillStyle = 'rgba(6,10,34,.82)';
  ctx.shadowColor = 'rgba(87,168,255,.45)'; ctx.shadowBlur = 34;
  ctx.beginPath(); ctx.roundRect(x, y, w, h, 20); ctx.fill();
  ctx.shadowBlur = 0;
  const g = ctx.createLinearGradient(x, y, x + w, y + h);
  g.addColorStop(0, '#ffd166'); g.addColorStop(0.5, '#57a8ff'); g.addColorStop(1, '#b07aff');
  ctx.strokeStyle = g; ctx.lineWidth = 2.4;
  ctx.beginPath(); ctx.roundRect(x, y, w, h, 20); ctx.stroke();
  ctx.restore();
  return { x, y };
}
function drawTitle() {
  ctx.fillStyle = 'rgba(4,6,22,.38)'; ctx.fillRect(0, 0, W, H);
  const { y } = panel(620, 372);
  ctx.save(); ctx.textAlign = 'center';
  drawShip(W / 2, y + 62 + Math.sin(animT * 2.2) * 5, Math.sin(animT * 1.4) * 0.09, 1.25);
  ctx.font = 'bold 52px system-ui';
  const wA = ctx.measureText('Stellar ').width, wB = ctx.measureText('Courier').width;
  ctx.textAlign = 'left';
  ctx.fillStyle = '#e8ecff'; ctx.fillText('Stellar ', W / 2 - (wA + wB) / 2, y + 152);
  ctx.fillStyle = '#ffd166'; ctx.fillText('Courier', W / 2 - (wA + wB) / 2 + wA, y + 152);
  ctx.textAlign = 'center';
  ctx.font = '17px system-ui'; ctx.fillStyle = '#b9c6f2';
  ctx.fillText('Deliver parcels across the Stellar lanes — then settle your', W / 2, y + 184);
  ctx.fillText('score as a real Stellar testnet transaction.', W / 2, y + 208);
  ctx.font = '15.5px system-ui'; ctx.textAlign = 'left';
  const rows = [
    ['#ffd166', 'Collect golden parcels — chain them for combo bonuses'],
    ['#9aa5c9', 'Dodge asteroids — each hit costs 18% hull'],
    ['#7ad9ff', '60 seconds, three traffic phases, one on-chain proof'],
  ];
  rows.forEach(([c, t], i) => {
    ctx.fillStyle = c; ctx.beginPath(); ctx.arc(W / 2 - 252, y + 240 + i * 27 - 5, 5, 0, 6.29); ctx.fill();
    ctx.fillStyle = '#dbe4ff'; ctx.fillText(t, W / 2 - 234, y + 240 + i * 27);
  });
  ctx.textAlign = 'center';
  const pulse = 0.78 + 0.22 * Math.sin(animT * 3.4);
  ctx.globalAlpha = pulse; ctx.font = 'bold 19px system-ui'; ctx.fillStyle = '#ffd166';
  ctx.fillText('▶  Press “Start delivery run”', W / 2, y + 342);
  ctx.globalAlpha = 1;
  if (best > 0) {
    ctx.font = '14px system-ui'; ctx.fillStyle = '#8a97c4';
    ctx.fillText('Best score so far: ' + best, W / 2, y + 364 - 6);
  }
  ctx.restore();
}
function drawEnd() {
  ctx.fillStyle = 'rgba(4,6,22,.42)'; ctx.fillRect(0, 0, W, H);
  const { y } = panel(560, 340);
  ctx.save(); ctx.textAlign = 'center';
  ctx.font = 'bold 40px system-ui'; ctx.fillStyle = '#e8ecff';
  ctx.fillText(endReason === 'hull' ? 'Hull breached!' : 'Run complete!', W / 2, y + 62);
  ctx.font = '16px system-ui'; ctx.fillStyle = '#b9c6f2';
  ctx.fillText(endReason === 'hull' ? 'The lane wins this round, courier.' : 'Every parcel counts — now make it permanent.', W / 2, y + 92);
  const stats = [
    ['SCORE', String(Math.floor(score)), '#ffd166'],
    ['PARCELS', String(delivered), '#ffe29a'],
    ['BEST COMBO', '×' + Math.max(1, maxCombo), '#7ad9ff'],
    ['HULL LEFT', Math.max(0, Math.round(hull)) + '%', hull <= 30 ? '#ff7a7a' : '#8fe388'],
  ];
  stats.forEach(([label, val, color], i) => {
    const cx = W / 2 - 195 + i * 130;
    ctx.fillStyle = 'rgba(255,255,255,.06)';
    ctx.beginPath(); ctx.roundRect(cx - 58, y + 118, 116, 86, 12); ctx.fill();
    ctx.font = 'bold 30px system-ui'; ctx.fillStyle = color;
    ctx.fillText(val, cx, y + 160);
    ctx.font = 'bold 11.5px system-ui'; ctx.fillStyle = '#8a97c4';
    ctx.fillText(label, cx, y + 186);
  });
  ctx.font = '14.5px system-ui'; ctx.fillStyle = '#8a97c4';
  ctx.fillText(Math.floor(score) >= best && score > 0 ? '★ New best score!' : 'Best score: ' + best, W / 2, y + 238);
  const pulse = 0.8 + 0.2 * Math.sin(animT * 3.4);
  ctx.globalAlpha = pulse; ctx.font = 'bold 18.5px system-ui'; ctx.fillStyle = '#ffd166';
  ctx.fillText('Settle it on Stellar testnet ↓  (memo SC1:' + Math.floor(score) + ':' + delivered + ')', W / 2, y + 282);
  ctx.globalAlpha = 1; ctx.font = '14px system-ui'; ctx.fillStyle = '#8a97c4';
  ctx.fillText('or press “Start delivery run” to fly again', W / 2, y + 310);
  ctx.restore();
}
function draw() {
  ctx.save();
  if (shake > 0) ctx.translate((Math.random() - .5) * shake, (Math.random() - .5) * shake);
  drawBackdrop();
  for (const p of parcels) drawParcel(p);
  for (const r of rocks) drawRock(r);
  for (const p of particles) {
    ctx.globalAlpha = clamp(p.life / p.maxLife, 0, 1);
    ctx.fillStyle = p.color;
    ctx.beginPath(); ctx.arc(p.x, p.y, p.size, 0, 6.29); ctx.fill();
  }
  ctx.globalAlpha = 1;
  if (running || ended) drawShip(ship.x, ship.y, ship.bank, 1);
  ctx.textAlign = 'center';
  for (const f of floaters) {
    ctx.globalAlpha = clamp(f.life / f.maxLife, 0, 1);
    ctx.font = 'bold ' + f.size + 'px system-ui';
    ctx.fillStyle = f.color;
    ctx.fillText(f.text, f.x, f.y);
  }
  ctx.globalAlpha = 1;
  ctx.restore();
  // vignette + damage flash + low-hull pulse
  const vg = ctx.createRadialGradient(W / 2, H / 2, H * 0.42, W / 2, H / 2, H * 0.95);
  vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(2,4,16,.5)');
  ctx.fillStyle = vg; ctx.fillRect(0, 0, W, H);
  const danger = running && hull <= 30 ? 0.10 + 0.07 * Math.sin(animT * 6) : 0;
  if (flash > 0 || danger > 0) {
    ctx.fillStyle = `rgba(255,60,60,${Math.max(flash * 0.32, danger)})`;
    ctx.fillRect(0, 0, W, H);
  }
  if (running) drawBars();
  if (banner && running) {
    const t = banner.t, a = t < 0.25 ? t / 0.25 : t > banner.dur - 0.45 ? (banner.dur - t) / 0.45 : 1;
    ctx.save(); ctx.globalAlpha = clamp(a, 0, 1); ctx.textAlign = 'center';
    ctx.font = 'bold 40px system-ui'; ctx.fillStyle = '#ffd166';
    ctx.shadowColor = 'rgba(0,0,0,.7)'; ctx.shadowBlur = 12;
    ctx.fillText('— ' + banner.title + ' —', W / 2, 96);
    ctx.font = '16.5px system-ui'; ctx.fillStyle = '#dbe4ff';
    ctx.fillText(banner.sub, W / 2, 124);
    ctx.restore();
  }
  if (!running && ended) drawEnd();
  else if (!running) drawTitle();
}
function loop(t) { const dt = Math.min(.05, (t - last) / 1000 || 0); last = t; step(dt); draw(); requestAnimationFrame(loop); }
function endRun(reason) {
  running = false; ended = true; endReason = reason || 'time';
  score = Math.floor(score);
  if (score > best) { best = score; try { localStorage.setItem('sc-best', String(best)); } catch (e) { /* ignore */ } }
  burst(ship.x, ship.y - 30, ['#ffd166', '#7ad9ff', '#fff3d6'], 34, 230, 3.2, 0.9);
  syncHud(); sfx.finish();
  $('settleBtn').disabled = false;
  $('status').textContent = `Run finished: score ${score}, parcels ${delivered}. Connect Freighter and settle on Stellar testnet.`;
}
$('startBtn').onclick = () => {
  ensureAudio(); sfx.start(); reset(); running = true; settledThisRun = false;
  $('settleBtn').disabled = true; $('status').textContent = 'Run in progress…';
  showBanner(PHASES[0].name, PHASES[0].sub);
  if (demoMode) { // pre-populate the lane so the demo video starts in the action
    for (let i = 0; i < 8; i++) parcels.push(makeParcel(100 + i * 112, 30 + (i % 4) * 95, 125));
    for (let i = 0; i < 5; i++) rocks.push(makeRock(160 + i * 175, 70 + (i % 3) * 130, 155, (i % 2 ? -26 : 26)));
  }
};
addEventListener('keydown', e => keys[e.key] = true);
addEventListener('keyup', e => keys[e.key] = false);
canvas.addEventListener('pointermove', e => { const r = canvas.getBoundingClientRect(); mouse = { x: (e.clientX - r.left) * W / r.width, y: (e.clientY - r.top) * H / r.height }; });
canvas.addEventListener('pointerleave', () => mouse = null);

/* ---- Freighter wallet + testnet settlement (logic in settle.js) ---- */
const S = window.StellarSettle;
function horizonBase() {
  // Optional ?horizon=https://… override for self-hosted Horizon / local testing.
  const override = new URLSearchParams(location.search).get('horizon');
  return override && (/^https:\/\//.test(override) ||
    /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(override)) ? override : S.HORIZON;
}
const FREIGHTER_MISSING = 'Freighter not detected. Install it from ' +
  '<a href="https://www.freighter.app/" target="_blank" rel="noopener">freighter.app</a>, ' +
  'switch it to Testnet, fund the account free via Friendbot, then reconnect.';
async function requireFreighter() {
  const api = window.freighterApi;
  if (!api) throw new Error('__missing__');
  if (api.isConnected) {
    let conn = null;
    try { conn = await api.isConnected(); } catch (e) { /* fall through */ }
    if (conn && conn.isConnected === false) throw new Error('__missing__');
  }
  return api;
}
async function requireTestnet(api) {
  if (api.getNetworkDetails) S.assertTestnet(await api.getNetworkDetails());
}
$('walletBtn').onclick = async () => {
  try {
    const api = await requireFreighter();
    const allowed = await api.setAllowed();
    if (allowed && allowed.error) throw new Error(S.freighterErrorMessage(allowed.error));
    const res = await api.getAddress();
    if (res && res.error) throw new Error(S.freighterErrorMessage(res.error));
    const address = typeof res === 'string' ? res : res && res.address;
    if (!address) throw new Error('Freighter returned no address (request may have been rejected).');
    await requireTestnet(api); // never connect against mainnet
    walletKey = address;
    $('status').textContent = 'Wallet connected (testnet): ' + address;
  } catch (e) {
    walletKey = null;
    if (e.message === '__missing__') $('status').innerHTML = FREIGHTER_MISSING;
    else $('status').textContent = 'Wallet connection failed: ' + e.message;
  }
};
let settling = false, settledThisRun = false;
$('settleBtn').onclick = async () => {
  if (settling) return;
  if (!walletKey) { $('status').textContent = 'Connect your Freighter wallet first (testnet).'; return; }
  if (!window.StellarSdk) { $('status').textContent = 'Stellar SDK bundle failed to load — reload the page and try again.'; return; }
  settling = true; $('settleBtn').disabled = true;
  const memo = S.scoreMemo(score, delivered);
  try {
    const api = await requireFreighter();
    await requireTestnet(api);
    $('status').textContent = `Building settlement transaction (memo ${memo})…`;
    const horizon = horizonBase();
    const sequence = await S.fetchAccountSequence(fetch, horizon, walletKey);
    const xdr = S.buildSettlementXdr(window.StellarSdk,
      { source: walletKey, sequence, score, parcels: delivered });
    $('status').textContent = `Waiting for Freighter signature — 0.0000001 testnet XLM to the demo treasury, memo ${memo}.`;
    const signed = S.normalizeSignedResult(await api.signTransaction(xdr,
      { networkPassphrase: S.TESTNET_PASSPHRASE, address: walletKey }));
    if (signed.signerAddress && signed.signerAddress !== walletKey)
      throw new Error('Freighter signed with a different account than the connected one; settlement aborted.');
    $('status').textContent = 'Submitting signed transaction to Horizon testnet…';
    const { hash } = await S.submitToHorizon(fetch, horizon, signed.signedTxXdr);
    settledThisRun = true;
    $('status').innerHTML = `✅ Settled on Stellar testnet! Score ${Math.floor(score)}, parcels ${delivered} ` +
      `(memo ${memo}). <a href="https://stellar.expert/explorer/testnet/tx/${hash}" target="_blank" rel="noopener">` +
      `View transaction ${hash.slice(0, 8)}… ↗</a> Leaderboard refreshed below.`;
    await loadLeaderboard();
  } catch (e) {
    if (e.message === '__missing__') $('status').innerHTML = FREIGHTER_MISSING;
    else $('status').textContent = 'Settlement failed: ' + e.message;
  } finally {
    settling = false;
    $('settleBtn').disabled = settledThisRun;
  }
};
/* ---- On-chain leaderboard (public Horizon data, see leaderboard.js) ---- */
async function loadLeaderboard() {
  const state = $('boardState'), table = $('boardTable'), body = $('boardBody');
  state.hidden = false; state.textContent = 'Loading scores from Horizon…';
  try {
    const { entries, errors } = await window.StellarLeaderboard.fetchLeaderboard({ horizon: horizonBase() });
    if (!entries.length) {
      table.hidden = true;
      state.textContent = errors.length
        ? 'Could not reach Horizon testnet (' + errors[0].error + '). Showing no scores rather than invented ones — hit Refresh to retry.'
        : 'No settled scores found on the scanned settlement account(s) yet. Be the first to settle a run!';
      return;
    }
    body.textContent = '';
    entries.forEach((e, i) => {
      const tr = document.createElement('tr');
      const cells = [String(i + 1), String(e.score), String(e.parcels),
                     window.StellarLeaderboard.shortAccount(e.account)];
      cells.forEach((text, j) => {
        const td = document.createElement('td');
        if (j === 1) td.className = 'score';
        if (j === 3) td.title = e.account;
        td.textContent = text;
        tr.appendChild(td);
      });
      const proof = document.createElement('td');
      const a = document.createElement('a');
      a.href = window.StellarLeaderboard.explorerTxUrl(e.hash);
      a.target = '_blank'; a.rel = 'noopener';
      a.textContent = e.hash.slice(0, 8) + '… ↗';
      a.title = 'Verify this score transaction on stellar.expert';
      proof.appendChild(a);
      tr.appendChild(proof);
      body.appendChild(tr);
    });
    table.hidden = false;
    state.textContent = errors.length
      ? 'Some scanned accounts could not be loaded (' + errors[0].error + '); showing the scores that did load.'
      : '';
    state.hidden = !state.textContent;
  } catch (e) {
    table.hidden = true;
    state.hidden = false;
    state.textContent = 'Leaderboard unavailable: ' + e.message + '. No scores are shown rather than invented ones — hit Refresh to retry.';
  }
}
$('boardRefresh').onclick = loadLeaderboard;
loadLeaderboard();


/* Screenshot / demo hooks:
   ?shot=1 (or =gameplay) staged action frame · ?shot=end end panel ·
   ?shot=title / unknown value -> title screen. ?demo=1 autopilot for video. */
const shotParam = new URLSearchParams(location.search).get('shot');
if (shotParam === '1' || shotParam === 'gameplay') {
  reset(); running = true; phaseIdx = 1; combo = 4; comboT = 2.2; maxCombo = 4;
  ship.x = W / 2 - 60; ship.y = H - 150; ship.bank = -0.22;
  [[150, 105], [330, 70], [520, 130], [700, 75], [845, 150], [255, 265], [640, 300]]
    .forEach(([x, y]) => parcels.push(makeParcel(x, y, 26)));
  [[235, 175, 27], [455, 235, 21], [770, 250, 30], [120, 350, 19], [860, 385, 23]]
    .forEach(([x, y, r]) => rocks.push(makeRock(x, y, 18, 0, r)));
  burst(ship.x + 90, ship.y - 70, ['#ffd166', '#fff3d6', '#ffb347'], 18, 150, 3, 0.8);
  floater(ship.x + 90, ship.y - 105, '+175  ×4', '#ffd166', 20);
  for (let i = 0; i < 26; i++) particles.push({
    x: ship.x + (Math.random() - .5) * 10 + i * 1.6, y: ship.y + 22 + i * 4.6,
    vx: 0, vy: 60, life: 0.4, maxLife: 0.45, size: 3.4 - i * 0.07,
    color: ['#ffb347', '#ffd166', '#7ad9ff'][i % 3] });
  showBanner(PHASES[1].name, PHASES[1].sub); banner.t = 0.7;
  score = 1240; delivered = 9; timeLeft = 37; hull = 82; syncHud();
} else if (shotParam === 'end') {
  reset(); ended = true; endReason = 'time';
  score = 2140; delivered = 14; maxCombo = 6; hull = 64; timeLeft = 0; syncHud();
  $('settleBtn').disabled = false;
} else {
  reset(); // title screen (also the fallback for unknown ?shot= values)
}
if (demoMode) {
  window.__scDemo = {
    start: () => $('startBtn').click(),
    finish: () => { if (running) timeLeft = Math.min(timeLeft, 0.05); },
    state: () => ({ running, ended, score: Math.floor(score), delivered, hull: Math.round(hull) }),
  };
}
requestAnimationFrame(loop);
