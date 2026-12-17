// The island: the SidEra S at the top centre of the screen. While you talk
// it unfolds into a breathing sphere of points; small widgets (lists,
// timers, reminders, music, research) open in a panel underneath it.
// Design follows SidEra's island renderer: points sampled from the logo
// fly out to a rotating Fibonacci sphere, driven by springs.
"use strict";

const canvas = document.getElementById("orb");
const ctx = canvas.getContext("2d");
const W = canvas.width;
const H = canvas.height;
const panel = document.getElementById("panel");
const messageEl = document.getElementById("message");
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

function spring(omega, value = 0) {
  return { value, velocity: 0, target: value, omega };
}
function step(s, dt) {
  const w = s.omega;
  const x = s.value - s.target;
  const e = Math.exp(-w * dt);
  const nx = (x + (s.velocity + w * x) * dt) * e;
  s.velocity = (s.velocity - w * (s.velocity + w * x) * dt) * e;
  s.value = s.target + nx;
  return s.value;
}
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

const LOGO_H = 92; // canvas pixels (46 CSS pixels)
const CX = W / 2;
const CY = LOGO_H / 2 + 8;
const RADIUS = 52;
const N = 220;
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
let logo = null; // { img, w, h }
let pts = []; // { lx, ly, sx, sy, sz, r, g, b, phase, delay }
let links = [];
let pulses = [];
let glowSprite = null;

function setState(next) {
  if (!LOOK[next]) next = "idle";
  state = next;
  const [spin, breath, glow, t, amt] = LOOK[next];
  s.morph.target = next === "idle" ? 0 : 1;
  s.spin.target = spin;
  s.breath.target = breath;
  s.glow.target = glow;
  s.tintAmt.target = amt;
  if (amt) tint = t;
  wake();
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
  const scale = LOGO_H / (y1 - y0 + 1);
  const w = Math.round((x1 - x0 + 1) * scale);
  const small = document.createElement("canvas");
  small.width = w;
  small.height = LOGO_H;
  const sc = small.getContext("2d");
  sc.imageSmoothingQuality = "high";
  sc.drawImage(full, x0, y0, x1 - x0 + 1, y1 - y0 + 1, 0, 0, w, LOGO_H);
  logo = { img: small, w, h: LOGO_H };

  const px = sc.getImageData(0, 0, w, LOGO_H).data;
  const visible = [];
  for (let y = 0; y < LOGO_H; y++)
    for (let x = 0; x < w; x++)
      if (px[(y * w + x) * 4 + 3] > 140) visible.push([x, y]);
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
  const lo = lp
    .map((p, i) => i)
    .sort(
      (a, b) => Math.atan2(lp[a][1], lp[a][0]) - Math.atan2(lp[b][1], lp[b][0]),
    );
  const so = sphere
    .map((p, i) => i)
    .sort(
      (a, b) =>
        Math.atan2(sphere[a][1], sphere[a][0]) -
        Math.atan2(sphere[b][1], sphere[b][0]),
    );
  const maxR = Math.max(...lp.map(([x, y]) => Math.hypot(x, y)));
  const r2 = rng(11);
  pts = new Array(N);
  lo.forEach((li, j) => {
    const [x, y] = chosen[li];
    const o = (y * w + x) * 4;
    const sp = sphere[so[j]];
    pts[li] = {
      lx: lp[li][0],
      ly: lp[li][1],
      sx: sp[0],
      sy: sp[1],
      sz: sp[2],
      r: Math.min(255, px[o] * 1.15 + 12),
      g: Math.min(255, px[o + 1] * 1.15 + 12),
      b: Math.min(255, px[o + 2] * 1.15 + 12),
      phase: r2() * Math.PI * 2,
      delay: Math.hypot(lp[li][0], lp[li][1]) / maxR,
    };
  });
  // Each point's three nearest neighbours on the sphere become links.
  const seen = new Set();
  links = [];
  for (let a = 0; a < N; a++) {
    const near = pts
      .map((p, b) => [
        b,
        p.sx * pts[a].sx + p.sy * pts[a].sy + p.sz * pts[a].sz,
      ])
      .filter(([b]) => b !== a)
      .sort((x, y) => y[1] - x[1])
      .slice(0, 3);
    for (const [b] of near) {
      const key = a < b ? a + ":" + b : b + ":" + a;
      if (!seen.has(key)) {
        seen.add(key);
        links.push([a, b]);
      }
    }
  }
  const r3 = rng(5);
  pulses = Array.from({ length: 14 }, () => ({
    link: Math.floor(r3() * links.length),
    phase: r3(),
  }));
  // One soft glow sprite, drawn behind each node.
  glowSprite = document.createElement("canvas");
  glowSprite.width = glowSprite.height = 32;
  const g = glowSprite.getContext("2d");
  const grad = g.createRadialGradient(16, 16, 0, 16, 16, 16);
  grad.addColorStop(0, "rgba(120,170,255,0.55)");
  grad.addColorStop(1, "rgba(120,170,255,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, 32, 32);
  wake();
}

let last = null;
let running = false;
const t0 = performance.now();

function frame(nowMs) {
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
  ctx.clearRect(0, 0, W, H);
  if (!logo) return schedule(true);
  const logoAlpha = 1 - smooth(m * 3);
  if (logoAlpha > 0.01) {
    ctx.globalAlpha = logoAlpha;
    ctx.drawImage(logo.img, CX - logo.w / 2, CY - logo.h / 2);
    ctx.globalAlpha = 1;
  }
  if (m >= 0.002) {
    const ca = Math.cos(angle),
      sa = Math.sin(angle);
    const tilt = 0.35 + 0.08 * Math.sin(t * 0.7);
    const ct = Math.cos(tilt),
      st = Math.sin(tilt);
    const breathe = 1 + breathDepth * Math.sin(t * Math.PI * 0.9) + 0.3 * lvl;
    const drop = RADIUS * 0.55 * smooth(m);
    const P = new Array(N);
    for (let i = 0; i < N; i++) {
      const p = pts[i];
      let pm = Math.min(1, Math.max(0, m * 1.35 - p.delay * 0.35));
      pm = pm * pm * (3 - 2 * pm);
      const x1 = p.sx * ca + p.sz * sa;
      const z1 = -p.sx * sa + p.sz * ca;
      const y2 = p.sy * ct - z1 * st;
      const z2 = p.sy * st + z1 * ct;
      const shimmer =
        1 + (0.012 + 0.09 * lvl) * Math.sin(p.phase + t * (3 + 9 * lvl));
      const r = RADIUS * breathe * shimmer;
      const persp = 1 / (1.6 - z2 * 0.45);
      const x = CX + p.lx * (1 - pm) + x1 * r * persp * 1.25 * pm;
      const y = CY + p.ly * (1 - pm) + (drop + y2 * r * persp * 1.25) * pm;
      const depth = ((z2 + 1) / 2) * pm + (1 - pm);
      const k = tintAmt * pm;
      const shade = 0.6 + 0.55 * depth;
      P[i] = {
        x,
        y,
        depth,
        r: Math.min(255, (p.r * (1 - k) + tint[0] * k) * shade),
        g: Math.min(255, (p.g * (1 - k) + tint[1] * k) * shade),
        b: Math.min(255, (p.b * (1 - k) + tint[2] * k) * shade),
        a: (0.3 + 0.7 * depth) * (0.85 + 0.15 * lvl),
      };
    }
    const linkAlpha = Math.max(0, (m - 0.35) / 0.65) * (0.55 + 0.45 * lvl);
    if (linkAlpha > 0.01) {
      ctx.lineWidth = 1;
      for (const [a, b] of links) {
        const d = (P[a].depth + P[b].depth) / 2;
        ctx.strokeStyle = `rgba(${(P[a].r + P[b].r) >> 1},${(P[a].g + P[b].g) >> 1},${(P[a].b + P[b].b) >> 1},${linkAlpha * (0.1 + 0.22 * d)})`;
        ctx.beginPath();
        ctx.moveTo(P[a].x, P[a].y);
        ctx.lineTo(P[b].x, P[b].y);
        ctx.stroke();
      }
    }
    if (glow > 0.02) {
      ctx.globalCompositeOperation = "lighter";
      ctx.globalAlpha = Math.min(1, 0.45 * glow * m);
      for (const q of P)
        if (q.depth > 0.55) ctx.drawImage(glowSprite, q.x - 8, q.y - 8, 16, 16);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = "source-over";
    }
    for (const q of P) {
      ctx.fillStyle = `rgba(${q.r | 0},${q.g | 0},${q.b | 0},${q.a})`;
      ctx.beginPath();
      ctx.arc(q.x, q.y, 1.1 + q.depth * 1.3 * (1 + 0.4 * lvl), 0, Math.PI * 2);
      ctx.fill();
    }
    if (["thinking", "acting", "speaking"].includes(state)) {
      ctx.fillStyle = `rgba(180,220,255,${0.9 * m})`;
      for (const pulse of pulses) {
        const [a, b] = links[pulse.link];
        const f = (t * 1.6 + pulse.phase) % 1;
        ctx.beginPath();
        ctx.arc(
          P[a].x * (1 - f) + P[b].x * f,
          P[a].y * (1 - f) + P[b].y * f,
          1.8,
          0,
          Math.PI * 2,
        );
        ctx.fill();
      }
    }
  }
  const resting =
    state === "idle" &&
    s.morph.value < 0.002 &&
    Math.abs(s.morph.velocity) < 0.01;
  schedule(!resting);
}
function schedule(again) {
  running = again;
  if (again) requestAnimationFrame(frame);
  else last = null;
}
function wake() {
  if (!running) {
    running = true;
    requestAnimationFrame(frame);
  }
}

// ----- widgets
let snap = null;
let received = 0;
let hideTimer = null;
let pointerInside = false;

function el(tag, attrs = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") e.className = v;
    else if (k === "style")
      e.style.cssText = v; // CSSOM, allowed by the CSP
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v);
  }
  for (const c of children) e.append(c);
  return e;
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

function renderWidget() {
  widgetEl.replaceChildren();
  if (!snap) return;
  const focus = snap.focus || "";
  if (focus.startsWith("list:")) {
    const name = focus.slice(5);
    const items = snap.lists[name] || [];
    widgetEl.append(
      el(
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
      ),
    );
  } else if (focus === "timers") {
    const elapsed = Math.floor((Date.now() - received) / 1000);
    for (const t of snap.timers) {
      const left = Math.max(0, t.left - (t.done ? 0 : elapsed));
      widgetEl.append(
        el(
          "div",
          { class: "timer" + (t.done || !left ? " done" : "") },
          el("span", {}, t.label || "Timer"),
          el(
            "span",
            { class: "left" },
            t.done || !left ? "Done" : clockText(left),
          ),
          el(
            "button",
            {
              "aria-label": "Dismiss timer",
              onclick: () =>
                window.island.action({ type: "dismissTimer", id: t.id }),
            },
            "×",
          ),
          el(
            "div",
            { class: "bar" },
            el("i", { style: `width:${100 - (100 * left) / t.total}%` }),
          ),
        ),
      );
    }
  } else if (focus === "reminders") {
    widgetEl.append(
      el(
        "ul",
        {},
        ...snap.reminders.map((r) =>
          el(
            "li",
            {},
            el("span", {}, r.text),
            el("span", { class: "when" }, when(r.at)),
          ),
        ),
      ),
    );
  } else if (focus === "music" && snap.playing) {
    const p = snap.playing;
    widgetEl.append(
      el(
        "div",
        { class: "music" },
        el(
          "div",
          { class: "info" },
          el("b", {}, p.title || "Nothing playing"),
          el("small", {}, [p.artist, p.app].filter(Boolean).join(" · ")),
        ),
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
  } else if (focus === "research" && snap.research) {
    widgetEl.append(el("div", { class: "research" }, snap.research));
  }
}

function showPanel(seconds) {
  panel.hidden = !(snap?.message || widgetEl.childElementCount);
  clearTimeout(hideTimer);
  if (!panel.hidden && seconds)
    hideTimer = setTimeout(function check() {
      if (pointerInside) hideTimer = setTimeout(check, 1000);
      else {
        panel.hidden = true;
        window.island.action({ type: "pointer", inside: false });
      }
    }, seconds * 1000);
}

panel.addEventListener("mouseenter", () => {
  pointerInside = true;
  window.island.action({ type: "pointer", inside: true });
});
panel.addEventListener("mouseleave", () => {
  pointerInside = false;
  window.island.action({ type: "pointer", inside: false });
});

// Count running timers down without waiting for the main process.
setInterval(() => {
  if (snap?.focus === "timers" && !panel.hidden) renderWidget();
}, 1000);

window.island.on((data) => {
  if (data.state) setState(data.state);
  if (typeof data.level === "number") {
    s.level.target = Math.min(1, Math.max(0, data.level));
    wake();
  }
  if (data.widgets) {
    snap = data.widgets;
    received = Date.now();
    messageEl.textContent = snap.message || "";
    renderWidget();
    showPanel(snap.focus && snap.focus !== "message" ? 15 : 6);
  }
});

const img = new Image();
img.onload = () => build(img);
img.src = "island-s.png";
setState("idle");
