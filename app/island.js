// The island: a black notch at the top centre of the screen holding the
// SidEra S. While you talk it grows and the S unfolds into a breathing
// sphere of points; a click, or something to show (lists, timers,
// reminders, music, research), opens it into a panel.
// Design follows SidEra's island renderer: points sampled from the logo
// fly out to a rotating Fibonacci sphere, driven by springs.
//
// Built for small, slow machines: the loop stops whenever nothing moves or
// the page is hidden, the canvas matches the screen's pixel ratio, frames
// reuse typed arrays and cached colour strings, and a frame that keeps
// running long drops the loop to 30 fps.
"use strict";

const canvas = document.getElementById("orb");
const ctx = canvas.getContext("2d");
// Drawing space: twice the 140x100 CSS box. The backing store follows
// devicePixelRatio, so 1x screens draw a quarter of the pixels of 2x ones.
const W = 280;
const H = 200;
const CSS_W = 140;
const CSS_H = 100;
const islandEl = document.getElementById("island");
const topEl = document.getElementById("top");
const panel = document.getElementById("panel");
const messageEl = document.getElementById("message");
const dismissEl = document.getElementById("dismiss");
const tabsEl = document.getElementById("tabs");
const askEl = document.getElementById("ask");
const askInput = document.getElementById("askInput");
const settingsEl = document.getElementById("settings");
const widgetEl = document.getElementById("widget");

const LOOK = {
  // spin rad/s, breathing depth, glow, tint, tint amount
  idle: [0, 0, 0, [47, 123, 255], 0],
  listening: [0.55, 0.05, 0.9, [47, 123, 255], 0.15],
  thinking: [2.4, 0.09, 1, [90, 200, 255], 0.45],
  acting: [1.1, 0.03, 0.8, [70, 160, 255], 0.3],
  speaking: [0.8, 0.07, 1, [120, 170, 255], 0.35],
  error: [0.6, 0.02, 0.9, [255, 70, 70], 0.75],
};
const BUSY = new Set(["thinking", "acting", "speaking"]);

function spring(omega, value = 0) {
  return { value, velocity: 0, target: value, omega };
}
// Critically damped, exact for any dt.
function step(s, dt) {
  const w = s.omega;
  const x = s.value - s.target;
  const e = Math.exp(-w * dt);
  const nx = (x + (s.velocity + w * x) * dt) * e;
  s.velocity = (s.velocity - w * (s.velocity + w * x) * dt) * e;
  s.value = s.target + nx;
  return s.value;
}
const settled = (s) =>
  Math.abs(s.value - s.target) < 0.002 && Math.abs(s.velocity) < 0.01;
const smooth = (x) => {
  x = Math.min(1, Math.max(0, x));
  return x * x * (3 - 2 * x);
};
function rng(seed) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

// Colour strings are quantised (5 bits per channel and alpha) and cached,
// so a running frame allocates no new strings once the cache is warm.
const colours = new Map();
function rgba(r, g, b, a) {
  const qr = Math.min(31, Math.max(0, r) >> 3);
  const qg = Math.min(31, Math.max(0, g) >> 3);
  const qb = Math.min(31, Math.max(0, b) >> 3);
  const qa = Math.min(31, Math.max(0, Math.round(a * 31)));
  const key = (qr << 15) | (qg << 10) | (qb << 5) | qa;
  let c = colours.get(key);
  if (c === undefined) {
    if (colours.size > 8192) colours.clear();
    c = `rgba(${qr << 3},${qg << 3},${qb << 3},${(qa / 31).toFixed(3)})`;
    colours.set(key, c);
  }
  return c;
}

const LOGO_H = 92; // drawing-space pixels (46 CSS pixels)
const CX = W / 2;
const CY = LOGO_H / 2 + 8;
const RADIUS = 52;
const N = 220;
const LINK_BUCKETS = 4;
const s = {
  morph: spring(14),
  level: spring(30),
  spin: spring(6),
  breath: spring(6),
  glow: spring(10),
  tintAmt: spring(8),
};
let tint = LOOK.listening[3];
let state = "idle";
let angle = 0;
let scale = 1; // backing pixels per drawing-space pixel
let crop = null; // the logo cropped from the PNG, for re-rendering at a new scale
let logo = null; // { img, w, h }
let glowSprite = null;

// Per point, fixed: logo position, sphere position, colour, phase, delay.
const LX = new Float32Array(N);
const LY = new Float32Array(N);
const SX = new Float32Array(N);
const SY = new Float32Array(N);
const SZ = new Float32Array(N);
const CR = new Float32Array(N);
const CG = new Float32Array(N);
const CB = new Float32Array(N);
const PH = new Float32Array(N);
const DL = new Float32Array(N);
// Per point, every frame (reused, never reallocated).
const PX = new Float32Array(N);
const PY = new Float32Array(N);
const PD = new Float32Array(N);
const PM = new Float32Array(N);
const mean = [0, 0, 0]; // average point colour, for the links
let linkA = new Uint16Array(0);
let linkB = new Uint16Array(0);
let linkBucket = new Uint8Array(0);
let pulses = [];
let ready = false;

const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
let reduced = motion.matches;
motion.addEventListener("change", () => {
  reduced = motion.matches;
  setState(state);
});

function setState(next) {
  if (!LOOK[next]) next = "idle";
  state = next;
  const [spin, breath, glow, t, amt] = LOOK[next];
  s.morph.target = next === "idle" ? 0 : 1;
  // Reduced motion: no spin, breathing or level shimmer, only a fade
  // between the S and a still sphere.
  s.spin.target = reduced ? 0 : spin;
  s.breath.target = reduced ? 0 : breath;
  if (reduced) {
    s.spin.value = s.spin.velocity = 0;
    s.breath.value = s.breath.velocity = 0;
    s.level.target = s.level.value = s.level.velocity = 0;
  }
  s.glow.target = glow;
  s.tintAmt.target = amt;
  if (amt) tint = t;
  layout();
  wake();
}

// ----- the shape: compact (the S), talk (room for the sphere) and open
// (a panel). CSS animates between the sizes set here.
function layout() {
  const open = !panel.hidden;
  const talk = state !== "idle";
  islandEl.classList.toggle("open", open);
  islandEl.classList.toggle("talk", talk);
  const topH = talk ? 104 : open ? 44 : 36;
  topEl.style.height = topH + "px";
  // The reading view is wider, for drafts and summaries.
  const wide = open && widgetEl.classList.contains("long");
  islandEl.classList.toggle("wide", wide);
  islandEl.style.width = (open ? (wide ? 440 : 320) : talk ? 190 : 136) + "px";
  islandEl.style.height = topH + (open ? panel.scrollHeight || 0 : 0) + "px";
  syncTuck();
  topEl.setAttribute("aria-expanded", String(open));
  topEl.setAttribute(
    "aria-label",
    open ? "Close the island" : "Open the island",
  );
}

function renderLogo() {
  if (!crop) return;
  // Rasterise the logo at the backing resolution so it stays crisp on
  // high-DPI screens and costs nothing extra at 1x.
  const img = document.createElement("canvas");
  img.width = Math.max(1, Math.round(crop.w * scale));
  img.height = Math.max(1, Math.round(LOGO_H * scale));
  const c = img.getContext("2d");
  c.imageSmoothingQuality = "high";
  c.drawImage(
    crop.full,
    crop.x0,
    crop.y0,
    crop.cw,
    crop.ch,
    0,
    0,
    img.width,
    img.height,
  );
  logo = { img, w: crop.w, h: LOGO_H };
}

function build(img) {
  // Crop to the visible logo, scale it to LOGO_H and sample its pixels.
  const full = document.createElement("canvas");
  full.width = img.naturalWidth;
  full.height = img.naturalHeight;
  const f = full.getContext("2d");
  f.drawImage(img, 0, 0);
  const data = f.getImageData(0, 0, full.width, full.height).data;
  let x0 = full.width,
    y0 = full.height,
    x1 = 0,
    y1 = 0;
  for (let y = 0; y < full.height; y++)
    for (let x = 0; x < full.width; x++)
      if (data[(y * full.width + x) * 4 + 3] > 20) {
        if (x < x0) x0 = x;
        if (y < y0) y0 = y;
        if (x > x1) x1 = x;
        if (y > y1) y1 = y;
      }
  if (x1 < x0 || y1 < y0) return; // a blank image: keep the canvas empty
  const cw = x1 - x0 + 1;
  const ch = y1 - y0 + 1;
  const w = Math.round(cw * (LOGO_H / ch));
  crop = { full, x0, y0, cw, ch, w };
  renderLogo();

  const small = document.createElement("canvas");
  small.width = w;
  small.height = LOGO_H;
  const sc = small.getContext("2d");
  sc.imageSmoothingQuality = "high";
  sc.drawImage(full, x0, y0, cw, ch, 0, 0, w, LOGO_H);
  const px = sc.getImageData(0, 0, w, LOGO_H).data;
  const visible = [];
  for (let y = 0; y < LOGO_H; y++)
    for (let x = 0; x < w; x++)
      if (px[(y * w + x) * 4 + 3] > 140) visible.push([x, y]);
  if (!visible.length) return;
  const rand = rng(7);
  const chosen = [];
  for (let i = 0; i < N; i++)
    chosen.push(visible[Math.floor(rand() * visible.length)]);
  const sphere = [];
  for (let i = 0; i < N; i++) {
    const k = i + 0.5;
    const phi = Math.acos(1 - (2 * k) / N);
    const theta = Math.PI * (1 + Math.sqrt(5)) * k;
    sphere.push([
      Math.cos(theta) * Math.sin(phi),
      Math.cos(phi),
      Math.sin(theta) * Math.sin(phi),
    ]);
  }
  // Pair logo points and sphere points by angle so the S stretches outwards.
  const lp = chosen.map(([x, y]) => [x - w / 2, y - LOGO_H / 2]);
  const byAngle = (list) =>
    list
      .map((p, i) => [Math.atan2(p[1], p[0]), i])
      .sort((a, b) => a[0] - b[0])
      .map((x) => x[1]);
  const lo = byAngle(lp);
  const so = byAngle(sphere);
  let maxR = 1;
  for (const [x, y] of lp) maxR = Math.max(maxR, Math.hypot(x, y));
  const r2 = rng(11);
  lo.forEach((li, j) => {
    const [x, y] = chosen[li];
    const o = (y * w + x) * 4;
    const sp = sphere[so[j]];
    LX[li] = lp[li][0];
    LY[li] = lp[li][1];
    SX[li] = sp[0];
    SY[li] = sp[1];
    SZ[li] = sp[2];
    CR[li] = Math.min(255, px[o] * 1.15 + 12);
    CG[li] = Math.min(255, px[o + 1] * 1.15 + 12);
    CB[li] = Math.min(255, px[o + 2] * 1.15 + 12);
    PH[li] = r2() * Math.PI * 2;
    DL[li] = Math.hypot(lp[li][0], lp[li][1]) / maxR;
  });
  mean.fill(0);
  for (let i = 0; i < N; i++) {
    mean[0] += CR[i] / N;
    mean[1] += CG[i] / N;
    mean[2] += CB[i] / N;
  }
  // Each point's three nearest neighbours on the sphere become links,
  // worked out once here, never per frame.
  const seen = new Set();
  const pairs = [];
  for (let a = 0; a < N; a++) {
    const near = [];
    for (let b = 0; b < N; b++)
      if (b !== a)
        near.push([b, SX[a] * SX[b] + SY[a] * SY[b] + SZ[a] * SZ[b]]);
    near.sort((x, y) => y[1] - x[1]);
    for (const [b] of near.slice(0, 3)) {
      const key = a < b ? a * N + b : b * N + a;
      if (!seen.has(key)) {
        seen.add(key);
        pairs.push(a, b);
      }
    }
  }
  const count = pairs.length / 2;
  linkA = new Uint16Array(count);
  linkB = new Uint16Array(count);
  linkBucket = new Uint8Array(count);
  for (let i = 0; i < count; i++) {
    linkA[i] = pairs[2 * i];
    linkB[i] = pairs[2 * i + 1];
  }
  const r3 = rng(5);
  pulses = Array.from({ length: 14 }, () => ({
    link: Math.floor(r3() * count),
    phase: r3(),
  }));
  // One soft glow sprite, drawn behind each front node.
  glowSprite = document.createElement("canvas");
  glowSprite.width = glowSprite.height = 32;
  const g = glowSprite.getContext("2d");
  const grad = g.createRadialGradient(16, 16, 0, 16, 16, 16);
  grad.addColorStop(0, "rgba(120,170,255,0.55)");
  grad.addColorStop(1, "rgba(120,170,255,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, 32, 32);
  ready = true;
  wake();
}

// ----- canvas size, following the screen's pixel ratio
let ratioQuery = null;
function fitCanvas() {
  const dpr = Math.min(3, Math.max(1, window.devicePixelRatio || 1));
  canvas.width = Math.round(CSS_W * dpr);
  canvas.height = Math.round(CSS_H * dpr);
  scale = canvas.width / W;
  renderLogo();
  // Moving to a screen with another ratio fires this once; listen again.
  ratioQuery?.removeEventListener("change", fitCanvas);
  ratioQuery = window.matchMedia(`(resolution: ${dpr}dppx)`);
  ratioQuery.addEventListener("change", fitCanvas);
  wake();
}

// ----- the loop
let last = null;
let running = false;
let frameCost = 0; // smoothed milliseconds of drawing per frame
let skip = 1; // draw every frame (1) or every other frame (2)
let tick = 0;
const t0 = performance.now();

function frame(nowMs) {
  if (document.hidden) return schedule(false);
  if (skip > 1 && tick++ % skip) return schedule(true);
  const start = performance.now();
  const now = nowMs / 1000;
  const dt = last == null ? 1 / 60 : Math.min(0.1, Math.max(0, now - last));
  last = now;
  const t = now - t0 / 1000;
  const m = step(s.morph, dt);
  const lvl = step(s.level, dt);
  const spin = step(s.spin, dt);
  const breathDepth = step(s.breath, dt);
  const glow = step(s.glow, dt);
  const tintAmt = step(s.tintAmt, dt);
  angle += spin * dt;
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.clearRect(0, 0, W, H);
  if (!logo) return schedule(false); // build() wakes the loop
  const fade = smooth(m);
  const logoAlpha = reduced ? 1 - fade : 1 - smooth(m * 3);
  if (logoAlpha > 0.01) {
    ctx.globalAlpha = logoAlpha;
    ctx.drawImage(logo.img, CX - logo.w / 2, CY - logo.h / 2, logo.w, logo.h);
    ctx.globalAlpha = 1;
  }
  if (ready && m >= 0.002) drawSphere(t, m, lvl, breathDepth, glow, tintAmt);
  frameCost = frameCost * 0.95 + (performance.now() - start) * 0.05;
  if (skip === 1 && frameCost > 8) skip = 2;
  else if (skip === 2 && frameCost < 4) skip = 1;

  const resting = reduced
    ? settled(s.morph) && settled(s.glow) && settled(s.tintAmt)
    : state === "idle" && s.morph.value < 0.002 && settled(s.morph);
  schedule(!resting);
}

function drawSphere(t, m, lvl, breathDepth, glow, tintAmt) {
  const ca = Math.cos(angle),
    sa = Math.sin(angle);
  const tilt = reduced ? 0.35 : 0.35 + 0.08 * Math.sin(t * 0.7);
  const ct = Math.cos(tilt),
    st = Math.sin(tilt);
  const breathe = 1 + breathDepth * Math.sin(t * Math.PI * 0.9) + 0.3 * lvl;
  // Reduced motion: the points sit still on the sphere and it just fades.
  const drop = RADIUS * 0.55 * (reduced ? 1 : smooth(m));
  const sphereAlpha = reduced ? smooth(m) : 1;
  const shimmerDepth = reduced ? 0 : 0.012 + 0.09 * lvl;
  const shimmerRate = 3 + 9 * lvl;
  const tr = tint[0],
    tg = tint[1],
    tb = tint[2];
  const sizeGain = 1.3 * (1 + 0.4 * lvl);
  const alphaGain = (0.85 + 0.15 * lvl) * sphereAlpha;
  for (let i = 0; i < N; i++) {
    let pm = reduced ? 1 : Math.min(1, Math.max(0, m * 1.35 - DL[i] * 0.35));
    pm = pm * pm * (3 - 2 * pm);
    const x1 = SX[i] * ca + SZ[i] * sa;
    const z1 = -SX[i] * sa + SZ[i] * ca;
    const y2 = SY[i] * ct - z1 * st;
    const z2 = SY[i] * st + z1 * ct;
    const shimmer = shimmerDepth
      ? 1 + shimmerDepth * Math.sin(PH[i] + t * shimmerRate)
      : 1;
    const r = RADIUS * breathe * shimmer;
    const persp = 1 / (1.6 - z2 * 0.45);
    PX[i] = CX + LX[i] * (1 - pm) + x1 * r * persp * 1.25 * pm;
    PY[i] = CY + LY[i] * (1 - pm) + (drop + y2 * r * persp * 1.25) * pm;
    PD[i] = ((z2 + 1) / 2) * pm + (1 - pm);
    PM[i] = pm;
  }

  // Links: grouped into a few depth bands, one path and one colour each,
  // instead of a stroke and a new colour string per link.
  const linkAlpha =
    Math.max(0, (m - 0.35) / 0.65) * (0.55 + 0.45 * lvl) * sphereAlpha;
  const mr = mean[0] * (1 - tintAmt) + tr * tintAmt,
    mg = mean[1] * (1 - tintAmt) + tg * tintAmt,
    mb = mean[2] * (1 - tintAmt) + tb * tintAmt;
  if (linkAlpha > 0.01 && linkA.length) {
    for (let i = 0; i < linkA.length; i++) {
      const d = (PD[linkA[i]] + PD[linkB[i]]) / 2;
      linkBucket[i] = Math.min(LINK_BUCKETS - 1, (d * LINK_BUCKETS) | 0);
    }
    ctx.lineWidth = 1;
    for (let band = 0; band < LINK_BUCKETS; band++) {
      const d = (band + 0.5) / LINK_BUCKETS;
      const shade = 0.6 + 0.55 * d;
      ctx.strokeStyle = rgba(
        mr * shade,
        mg * shade,
        mb * shade,
        linkAlpha * (0.1 + 0.22 * d),
      );
      ctx.beginPath();
      for (let i = 0; i < linkA.length; i++) {
        if (linkBucket[i] !== band) continue;
        ctx.moveTo(PX[linkA[i]], PY[linkA[i]]);
        ctx.lineTo(PX[linkB[i]], PY[linkB[i]]);
      }
      ctx.stroke();
    }
  }
  if (glow > 0.02 && glowSprite) {
    ctx.globalCompositeOperation = "lighter";
    ctx.globalAlpha = Math.min(1, 0.45 * glow * m * sphereAlpha);
    for (let i = 0; i < N; i++)
      if (PD[i] > 0.55) ctx.drawImage(glowSprite, PX[i] - 8, PY[i] - 8, 16, 16);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
  }
  for (let i = 0; i < N; i++) {
    const depth = PD[i];
    const k = tintAmt * PM[i];
    const shade = 0.6 + 0.55 * depth;
    ctx.fillStyle = rgba(
      Math.min(255, (CR[i] * (1 - k) + tr * k) * shade),
      Math.min(255, (CG[i] * (1 - k) + tg * k) * shade),
      Math.min(255, (CB[i] * (1 - k) + tb * k) * shade),
      (0.3 + 0.7 * depth) * alphaGain,
    );
    ctx.beginPath();
    ctx.arc(PX[i], PY[i], 1.1 + depth * sizeGain, 0, Math.PI * 2);
    ctx.fill();
  }
  if (!reduced && BUSY.has(state) && pulses.length) {
    ctx.fillStyle = rgba(180, 220, 255, 0.9 * m);
    ctx.beginPath();
    for (const pulse of pulses) {
      const a = linkA[pulse.link],
        b = linkB[pulse.link];
      const f = (t * 1.6 + pulse.phase) % 1;
      const x = PX[a] * (1 - f) + PX[b] * f;
      const y = PY[a] * (1 - f) + PY[b] * f;
      ctx.moveTo(x + 1.8, y);
      ctx.arc(x, y, 1.8, 0, Math.PI * 2);
    }
    ctx.fill();
  }
}

function schedule(again) {
  running = again;
  if (again) requestAnimationFrame(frame);
  else last = null;
}
function wake() {
  if (!running && !document.hidden) {
    running = true;
    requestAnimationFrame(frame);
  }
}
// A hidden or occluded island draws nothing; it resumes where it left off.
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) wake();
});

// ----- alert sound: a short two-note chime made in code (no files, no
// network). The audio context sleeps between chimes.
let audio = null;
let audioSleep = null;
function chime() {
  try {
    audio ??= new AudioContext();
    clearTimeout(audioSleep);
    if (audio.state === "suspended") audio.resume();
    const t = audio.currentTime + 0.03;
    for (const [freq, at] of [
      [880, 0],
      [1318.5, 0.16],
      [880, 0.42],
      [1318.5, 0.58],
    ]) {
      const osc = audio.createOscillator();
      const gain = audio.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, t + at);
      gain.gain.exponentialRampToValueAtTime(0.16, t + at + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + at + 0.15);
      osc.connect(gain).connect(audio.destination);
      osc.start(t + at);
      osc.stop(t + at + 0.17);
    }
    audioSleep = setTimeout(() => audio.suspend().catch(() => {}), 1200);
  } catch {
    // No audio device: the visual alert still shows.
  }
}

// ----- widgets
let snap = null;
let received = 0;
let hideTimer = null;
let ticker = null;
let pointerInside = false;
let lastAlert = 0;

function el(tag, attrs = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") e.className = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v);
  }
  for (const c of children) e.append(c);
  return e;
}
// What's playing: the video's thumbnail or cover, its title, the channel or
// artist and app, where playback is, and the media keys.
function player(p) {
  const info = el(
    "div",
    { class: "info" },
    el("b", {}, p.title || "Nothing playing"),
    el("small", {}, [p.artist, p.app].filter(Boolean).join(" · ")),
  );
  const box = p.art
    ? el(
        "div",
        { class: "now" },
        el("img", { class: "art", src: p.art, alt: "" }),
        info,
      )
    : el("div", { class: "now" }, info);
  const rows = [box];
  if (p.duration > 0) {
    const fill = el("div", { class: "fill" });
    const position = Math.round(p.position || 0);
    fill.style.width = `${Math.round((100 * position) / p.duration)}%`;
    rows.push(
      el(
        "div",
        { class: "timeline" },
        el("span", {}, clockText(position)),
        el("div", { class: "track" }, fill),
        el("span", {}, clockText(Math.round(p.duration))),
      ),
    );
  }
  rows.push(
    el(
      "div",
      { class: "keys" },
      el(
        "button",
        {
          "aria-label": "Previous",
          onclick: () =>
            window.island.action({ type: "media", key: "previous" }),
        },
        "⏮",
      ),
      el(
        "button",
        {
          "aria-label": p.playing ? "Pause" : "Play",
          onclick: () =>
            window.island.action({ type: "media", key: "playpause" }),
        },
        p.playing ? "⏸" : "▶",
      ),
      el(
        "button",
        {
          "aria-label": "Next",
          onclick: () => window.island.action({ type: "media", key: "next" }),
        },
        "⏭",
      ),
    ),
  );
  return el("div", { class: "music" }, ...rows);
}
function empty(text) {
  return el("p", { class: "empty" }, text);
}
// ----- the reading view: a long answer, a draft or research, laid out as
// paragraphs, lists and headings. Built from text nodes only, never HTML.
const READING = new Set(["reply", "research"]);
let replyBox = null;
let replyScroll = 0;
let replyText = "";
let shownText = "";
function inline(text) {
  // **bold** becomes <strong>; everything else stays plain text.
  const parts = String(text).split(/\*\*([^*]+)\*\*/);
  return parts.map((p, i) => (i % 2 ? el("strong", {}, p) : p));
}
function richText(text) {
  const box = el("div", { class: "reply", tabindex: "0" });
  let list = null;
  let listTag = "";
  let para = [];
  const flush = () => {
    if (para.length) box.append(el("p", {}, ...inline(para.join("\n"))));
    para = [];
  };
  for (const raw of String(text).split("\n")) {
    const line = raw.replace(/\s+$/, "");
    const bullet = /^\s*(?:[-*•]|(\d+)[.)])\s+(.*)$/.exec(line);
    const heading = /^\s*#{1,6}\s+(.*)$/.exec(line);
    if (bullet) {
      flush();
      const tag = bullet[1] ? "ol" : "ul";
      if (!list || listTag !== tag) {
        list = el(tag);
        listTag = tag;
        box.append(list);
      }
      list.append(el("li", {}, ...inline(bullet[2])));
      continue;
    }
    list = null;
    if (heading) {
      flush();
      box.append(el("h4", {}, ...inline(heading[1])));
    } else if (!line.trim()) flush();
    else if (/^https?:\/\/\S+$/.test(line.trim())) {
      flush();
      box.append(el("p", { class: "src" }, line.trim()));
    } else para.push(line);
  }
  flush();
  return box;
}
function readingView(text, edit = false) {
  shownText = text;
  replyBox = richText(text);
  // A voice edit's preview: nothing changes in the document until Replace.
  if (edit) {
    const replace = el(
      "button",
      {
        type: "button",
        class: "primary",
        onclick: () => {
          replace.disabled = true;
          window.island.action({ type: "editApply" });
        },
      },
      "Replace",
    );
    const cancel = el(
      "button",
      {
        type: "button",
        onclick: () => window.island.action({ type: "editCancel" }),
      },
      "Cancel",
    );
    return [replyBox, el("div", { class: "tools" }, cancel, replace)];
  }
  const copy = el(
    "button",
    {
      type: "button",
      onclick: () => {
        window.island.action({ type: "copy" });
        copy.textContent = "Copied";
      },
    },
    "Copy",
  );
  const close = el(
    "button",
    { type: "button", onclick: () => hidePanel() },
    "Close",
  );
  return [replyBox, el("div", { class: "tools" }, copy, close)];
}
// Long enough to read: about 3.5 words a second, from 20 s to 3 minutes.
// The panel also stays while the pointer is over it.
function readingSeconds(text) {
  const words = String(text || "").split(/\s+/).length;
  return Math.min(180, Math.max(20, Math.round(words / 3.5) + 8));
}
function clockText(seconds) {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const sec = seconds % 60;
  const mm = String(m).padStart(h ? 2 : 1, "0");
  return (h ? h + ":" : "") + mm + ":" + String(sec).padStart(2, "0");
}
function when(ms) {
  const d = new Date(ms);
  const same = new Date().toDateString() === d.toDateString();
  const t = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return same ? t : d.toLocaleDateString([], { weekday: "short" }) + " " + t;
}

// Opened by a click, the island shows the time and one tab at a time;
// opened by the assistant, it shows what the assistant just did.
const TABS = [
  ["music", "Music"],
  ["timers", "Timers"],
  ["lists", "Lists"],
  ["reminders", "Reminders"],
];
const BLANK = { lists: {}, timers: [], reminders: [], playing: null };
let view = null; // a tab id while opened by a click, otherwise null

function renderTabs() {
  tabsEl.hidden = !view;
  tabsEl.replaceChildren(
    ...(view
      ? TABS.map(([id, label]) =>
          el(
            "button",
            {
              role: "tab",
              "aria-selected": String(view === id),
              onclick: () => {
                view = id;
                renderTabs();
                renderWidget();
              },
            },
            label,
          ),
        )
      : []),
  );
}

function listView(name, items) {
  return items.length
    ? el(
        "ul",
        {},
        ...items.map((item, index) =>
          el(
            "li",
            { class: item.done ? "done" : "" },
            el("button", {
              class: "tick",
              "aria-label": (item.done ? "Untick " : "Tick ") + item.text,
              onclick: () =>
                window.island.action({ type: "toggle", list: name, index }),
            }),
            el("span", {}, item.text),
          ),
        ),
      )
    : empty("Nothing on this list");
}

function renderWidget() {
  const scroller = widgetEl.scrollTop;
  // Keep the reader's place in a long answer across background refreshes.
  if (replyBox) replyScroll = replyBox.scrollTop || 0;
  const oldReply = replyBox;
  replyBox = null;
  widgetEl.replaceChildren();
  if (!snap && !view) return layout();
  const data = snap || BLANK;
  const focus = view || data.focus || "";
  if (view) {
    const now = new Date();
    messageEl.replaceChildren(
      el(
        "span",
        { class: "clock" },
        now.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }),
      ),
      " ",
      el(
        "span",
        { class: "date" },
        now.toLocaleDateString([], {
          weekday: "long",
          month: "short",
          day: "numeric",
        }),
      ),
    );
  }
  if (focus === "lists") {
    const names = Object.keys(data.lists || {});
    if (!names.length) widgetEl.append(empty("No lists yet"));
    for (const name of names)
      widgetEl.append(el("h3", {}, name), listView(name, data.lists[name]));
  } else if (focus.startsWith("list:")) {
    const name = focus.slice(5);
    widgetEl.append(listView(name, data.lists?.[name] || []));
  } else if (focus === "timers") {
    const elapsed = Math.floor((Date.now() - received) / 1000);
    const timers = data.timers || [];
    if (!timers.length) widgetEl.append(empty("No timers"));
    for (const t of timers) {
      const left = Math.max(0, t.left - (t.done ? 0 : elapsed));
      const done = t.done || !left;
      const bar = el("i");
      bar.style.width = `${t.total ? 100 - (100 * left) / t.total : 100}%`;
      widgetEl.append(
        el(
          "div",
          { class: "timer" + (done ? " done" : "") },
          el("span", {}, t.label || "Timer"),
          el("span", { class: "left" }, done ? "Done" : clockText(left)),
          el(
            "button",
            {
              class: "x",
              "aria-label":
                (done ? "Clear " : "Cancel ") + (t.label || "timer"),
              onclick: () =>
                window.island.action({ type: "dismissTimer", id: t.id }),
            },
            "×",
          ),
          el("div", { class: "bar" }, bar),
        ),
      );
    }
  } else if (focus === "reminders") {
    const reminders = data.reminders || [];
    widgetEl.append(
      reminders.length
        ? el(
            "ul",
            {},
            ...reminders.map((r) =>
              el(
                "li",
                {},
                el("span", {}, r.text),
                el("span", { class: "when" }, when(r.at)),
              ),
            ),
          )
        : empty("No reminders"),
    );
  } else if (focus === "music") {
    widgetEl.append(
      data.playing ? player(data.playing) : empty("Nothing playing"),
    );
  } else if (focus === "research" && data.research) {
    widgetEl.append(...readingView(data.research));
  } else if (focus === "reply" && data.reply) {
    widgetEl.append(...readingView(data.reply, data.edit === true));
  }
  widgetEl.classList.toggle("long", !!replyBox);
  // Same answer: same place. A new answer starts at the top.
  if (replyBox && oldReply && shownText === replyText)
    replyBox.scrollTop = replyScroll;
  else replyScroll = 0;
  replyText = replyBox ? shownText : "";
  // Keep the reader's place when a list or countdown re-renders.
  widgetEl.scrollTop = scroller;
  layout();
}

function hidePanel() {
  panel.hidden = true;
  view = null;
  renderTabs();
  clearTimeout(hideTimer);
  syncTicker();
  layout();
  // A hidden panel gets no mouseleave, so let clicks through explicitly.
  if (pointerInside) pointerInside = false;
  window.island.action({ type: "pointer", inside: false });
}

function showPanel(seconds) {
  clearTimeout(hideTimer);
  if (!(view || snap?.message || widgetEl.childElementCount))
    return hidePanel();
  panel.hidden = false;
  syncTicker();
  layout();
  if (seconds)
    hideTimer = setTimeout(function check() {
      if (pointerInside) hideTimer = setTimeout(check, 1000);
      else hidePanel();
    }, seconds * 1000);
}

// A click on the S (or Ctrl+Space) asks the main process for the keyboard;
// the island then opens with a text field, the time and the tabs. It closes
// on Escape, on a second click, or when another window takes focus.
let typing = false;

// ----- auto-hide: when nothing is going on the notch slides up out of
// sight. Touching the very top middle of the screen brings it down for a
// few seconds; talking, typing, an open panel or an alert keep it down.
let tucked = false;
let tuckTimer = null;
function inUse() {
  return (
    state !== "idle" ||
    !panel.hidden ||
    typing ||
    pointerInside ||
    islandEl.classList.contains("alert")
  );
}
function setTucked(next) {
  tucked = next;
  islandEl.classList.toggle("tucked", next);
}
function syncTuck(delay = 2500) {
  if (inUse()) {
    clearTimeout(tuckTimer);
    tuckTimer = null;
    setTucked(false);
    return;
  }
  if (tucked || tuckTimer) return;
  tuckTimer = setTimeout(() => {
    tuckTimer = null;
    if (inUse()) syncTuck();
    else setTucked(true);
  }, delay);
}
function peek() {
  clearTimeout(tuckTimer);
  tuckTimer = null;
  setTucked(false);
  syncTuck(3000);
}
// The window lets clicks through but still hears the pointer move.
document.addEventListener("mousemove", (e) => {
  if (
    tucked &&
    e.clientY <= 4 &&
    Math.abs(e.clientX - window.innerWidth / 2) <= 90
  )
    peek();
});
function openByClick() {
  view = view || "music";
  renderTabs();
  dismissEl.hidden = true;
  islandEl.classList.remove("alert");
  renderWidget();
  showPanel(0);
}

function showMessage() {
  if (view) return;
  const alert = snap.alert;
  const alerting = !!alert && snap.message === alert.text;
  messageEl.textContent = snap.message || "";
  islandEl.classList.toggle("alert", alerting);
  syncTuck();
  dismissEl.hidden = !alerting || alert.kind === "timer";
}

function ring() {
  islandEl.classList.remove("ring");
  void islandEl.offsetWidth; // restart the pulse
  islandEl.classList.add("ring");
  chime();
}

topEl.addEventListener("click", () => {
  if (typing || (!panel.hidden && view)) {
    hidePanel();
    window.island.action({ type: "close" });
  } else window.island.action({ type: "open" });
});
askEl.addEventListener("submit", (e) => {
  e.preventDefault();
  const text = askInput.value.trim();
  if (!text) return;
  askInput.value = "";
  window.island.action({ type: "ask", text });
});
askInput.addEventListener("keydown", (e) => {
  if (e.key === "Escape") window.island.action({ type: "close" });
});
settingsEl.addEventListener("click", () =>
  window.island.action({ type: "settings" }),
);
islandEl.addEventListener("mouseenter", () => {
  pointerInside = true;
  syncTuck();
  if (view) clearTimeout(hideTimer);
  window.island.action({ type: "pointer", inside: true });
});
islandEl.addEventListener("mouseleave", () => {
  pointerInside = false;
  window.island.action({ type: "pointer", inside: false });
  syncTuck();
  if (view && !typing && !panel.hidden) {
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => {
      if (!pointerInside) hidePanel();
    }, 1200);
  }
});
islandEl.addEventListener("animationend", (e) => {
  if (e.animationName === "ring") islandEl.classList.remove("ring");
});
dismissEl.addEventListener("click", () =>
  window.island.action({ type: "dismissAlert" }),
);

// Re-render once a second only while something on screen changes with
// time: a running timer, or the clock of a panel opened by a click.
function syncTicker() {
  const want =
    !panel.hidden &&
    (!!view ||
      (snap?.focus === "timers" && (snap.timers || []).some((t) => !t.done)));
  if (want && !ticker) ticker = setInterval(renderWidget, 1000);
  else if (!want && ticker) {
    clearInterval(ticker);
    ticker = null;
  }
}

window.island.on((data) => {
  if (data.state) setState(data.state);
  if (data.input === true) {
    typing = true;
    askEl.hidden = false;
    openByClick();
    askInput.focus();
  } else if (data.input === false && typing) {
    typing = false;
    askEl.hidden = true;
    // Opened only to type: close with the field. Something the assistant
    // is showing stays until its own timer ends.
    if (view) hidePanel();
    else layout();
  }
  if (typeof data.level === "number" && !reduced) {
    s.level.target = Math.min(1, Math.max(0, data.level));
    wake();
  }
  if (data.widgets) {
    snap = data.widgets;
    received = Date.now();
    // Background refreshes update an open panel without opening it.
    if (snap.quiet) {
      showMessage();
      if (!panel.hidden) {
        renderWidget();
        // The auto-hide timer already running stays as it is.
        if (!(view || snap.message || widgetEl.childElementCount)) hidePanel();
        else syncTicker();
      }
      return;
    }
    // The assistant did something: show that instead of the tabs.
    view = null;
    renderTabs();
    showMessage();
    renderWidget();
    const fresh = snap.alert && snap.alert.seq !== lastAlert;
    if (snap.alert) lastAlert = snap.alert.seq;
    // A voice edit stays until Replace or Cancel (0 = no auto-hide).
    showPanel(
      fresh
        ? 30
        : snap.edit
          ? 0
          : READING.has(snap.focus)
            ? readingSeconds(snap.reply || snap.research)
            : snap.focus && snap.focus !== "message"
              ? 15
              : 6,
    );
    if (fresh && !panel.hidden) ring();
  }
});

fitCanvas();
const img = new Image();
img.onload = () => build(img);
img.src = "island-s.png";
setState("idle");
