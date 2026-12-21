const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { Speech } = require("../app/speech");
const { parse, nowPlaying } = require("../app/assistant/now-playing");

const block = (amp) => {
  const b = Buffer.alloc(24000 / 25);
  for (let i = 0; i < b.length; i += 2) b.writeInt16LE(i % 4 ? amp : -amp, i);
  return b;
};

test("releasing push-to-talk submits what was said at once", () => {
  const sent = [];
  let started = 0;
  const speech = new Speech(
    () => started++,
    (audio) => sent.push(audio),
  );
  for (let i = 0; i < 3; i++) speech.push(block(3000));
  assert.equal(speech.active, false);
  assert.equal(speech.end(), true);
  assert.equal(started, 1);
  assert.equal(sent.length, 1);
  assert.match(sent[0], /^data:audio\/wav;base64,UklGR/);
  const bytes = Buffer.from(sent[0].split(",")[1], "base64");
  assert.ok(bytes.length >= 44 + 3 * 960);
  assert.equal(speech.parts.length, 0);
});

test("a silent push-to-talk sends nothing", () => {
  const sent = [];
  const speech = new Speech(
    () => {},
    (audio) => sent.push(audio),
  );
  for (let i = 0; i < 10; i++) speech.push(block(10));
  assert.equal(speech.end(), false);
  assert.equal(sent.length, 0);
});

test("now playing reads Windows media info and rejects junk", () => {
  assert.deepEqual(
    parse(
      '{"title":"Song","artist":"Band","app":"Spotify.exe","status":"Playing"}',
    ),
    { title: "Song", artist: "Band", app: "Spotify", playing: true },
  );
  assert.equal(parse("{}"), null);
  assert.equal(parse("not json"), null);
  assert.equal(parse('{"title":"x","status":"Paused"}').playing, false);
});

test("now playing never passes outside text to PowerShell", async () => {
  if (process.platform !== "win32") return;
  let args;
  const info = await nowPlaying((file, a, options, done) => {
    args = { file, a, options };
    done(null, '{"title":"T","status":"Playing"}');
  });
  assert.equal(args.file, "powershell.exe");
  assert.equal(args.a.length, 4);
  assert.ok(args.options.timeout > 0);
  assert.equal(info.title, "T");
  assert.equal(await nowPlaying((f, a, o, done) => done(Error("x"))), null);
});

test("island page keeps a strict policy and a narrow bridge", () => {
  const html = fs.readFileSync(
    path.join(__dirname, "../app/island.html"),
    "utf8",
  );
  assert.match(html, /default-src 'none'; script-src 'self'/);
  assert.doesNotMatch(html, /<script>|onclick=/);
  const preload = fs.readFileSync(
    path.join(__dirname, "../app/island-preload.js"),
    "utf8",
  );
  assert.match(preload, /"island:update"/);
  assert.match(preload, /"island:action"/);
  assert.equal((preload.match(/ipc\.(send|on|invoke)\(/g) || []).length, 2);
  const main = fs.readFileSync(
    path.join(__dirname, "../app/island-main.js"),
    "utf8",
  );
  assert.match(main, /contextIsolation: true/);
  assert.match(main, /sandbox: true/);
  assert.match(main, /setContentProtection\(true\)/);
  // Only a literal `true` from the page can make the island catch clicks.
  assert.match(main, /passThrough\(data\.inside !== true\)/);
  // Typed text counts only from the island's own focused field, once.
  assert.match(main, /if \(!typing \|\| !win\.isFocused\(\) \|\| !text/);
  assert.match(main, /closeInput\(\);\n\s*onAsk\(text\);/);
  const script = fs.readFileSync(
    path.join(__dirname, "../app/island.js"),
    "utf8",
  );
  // Styles only through CSSOM properties, never markup or inline handlers.
  assert.doesNotMatch(script, /innerHTML|outerHTML|insertAdjacentHTML/);
  assert.doesNotMatch(script, /cssText|setAttribute\(["']style/);
  assert.doesNotMatch(script, /\beval\(|new Function|fetch\(|XMLHttpRequest/);
  assert.doesNotMatch(html, /style=/);
});

// ----- the island page, run against a tiny fake DOM
function fakeElement(tag = "div") {
  const listeners = {};
  const classes = new Set();
  const e = {
    tag,
    children: [],
    hidden: false,
    textContent: "",
    scrollTop: 0,
    offsetWidth: 0,
    style: {},
    attrs: {},
    width: 0,
    height: 0,
    classList: {
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
      toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)),
      contains: (c) => classes.has(c),
    },
    set className(v) {
      classes.clear();
      for (const c of String(v).split(/\s+/)) if (c) classes.add(c);
    },
    get className() {
      return [...classes].join(" ");
    },
    get childElementCount() {
      return e.children.length;
    },
    addEventListener: (type, fn) => (listeners[type] ||= []).push(fn),
    removeEventListener() {},
    focus() {},
    fire: (type, data = {}) => (listeners[type] || []).forEach((f) => f(data)),
    setAttribute: (k, v) => (e.attrs[k] = v),
    append: (...c) => e.children.push(...c),
    replaceChildren: (...c) => (e.children = c),
    text() {
      return [e.textContent, ...e.children.map((c) => c.text?.() ?? c)].join(
        " ",
      );
    },
    find(pred) {
      if (pred(e)) return e;
      for (const c of e.children) {
        const hit = c.find?.(pred);
        if (hit) return hit;
      }
      return null;
    },
    getContext: () =>
      new Proxy(
        {},
        {
          get: (t, k) =>
            k in t
              ? t[k]
              : k === "getImageData"
                ? (x, y, w, h) => ({
                    data: new Uint8ClampedArray(w * h * 4).fill(200),
                  })
                : () => ({ addColorStop() {} }),
          set: (t, k, v) => ((t[k] = v), true),
        },
      ),
  };
  return e;
}

function loadIsland({ reduced = false } = {}) {
  const vm = require("node:vm");
  const ids = {
    island: fakeElement("div"),
    top: fakeElement("button"),
    tabs: fakeElement("nav"),
    ask: fakeElement("form"),
    askInput: fakeElement("input"),
    settings: fakeElement("button"),
    orb: fakeElement("canvas"),
    panel: fakeElement("section"),
    message: fakeElement("p"),
    dismiss: fakeElement("button"),
    widget: fakeElement("div"),
  };
  ids.panel.hidden = true;
  const sent = [];
  let listener = null;
  const timers = [];
  let clock = 0;
  const frames = [];
  const tones = [];
  const images = [];
  const doc = fakeElement("document");
  doc.hidden = false;
  doc.getElementById = (id) => ids[id];
  doc.createElement = (tag) => fakeElement(tag);
  class AudioContext {
    constructor() {
      this.state = "running";
      this.currentTime = 0;
      this.destination = {};
    }
    resume() {}
    suspend() {
      return Promise.resolve();
    }
    createOscillator() {
      const o = {
        frequency: {},
        connect: (g) => g,
        start: () => tones.push(o.frequency.value),
        stop() {},
      };
      return o;
    }
    createGain() {
      const g = {
        gain: {
          setValueAtTime() {},
          exponentialRampToValueAtTime() {},
        },
        connect: () => g,
      };
      return g;
    }
  }
  const context = {
    document: doc,
    window: {
      devicePixelRatio: 1,
      innerWidth: 340,
      matchMedia: (q) => ({
        matches: reduced && /reduced-motion/.test(q),
        addEventListener() {},
        removeEventListener() {},
      }),
      island: {
        on: (fn) => (listener = fn),
        action: (data) => sent.push(data),
      },
    },
    performance: { now: () => clock },
    requestAnimationFrame: (fn) => frames.push(fn),
    setTimeout: (fn, ms) => {
      const h = { fn, at: clock + ms };
      timers.push(h);
      return h;
    },
    clearTimeout: (h) => {
      const i = timers.indexOf(h);
      if (i >= 0) timers.splice(i, 1);
    },
    setInterval: () => ({}),
    clearInterval() {},
    Image: class {
      constructor() {
        images.push(this);
        this.naturalWidth = 40;
        this.naturalHeight = 60;
      }
    },
    AudioContext,
    Date,
    Math,
    console,
  };
  vm.createContext(context);
  vm.runInContext(
    fs.readFileSync(path.join(__dirname, "../app/island.js"), "utf8"),
    context,
  );
  return {
    doc,
    ids,
    images,
    sent,
    tones,
    frames,
    timers,
    canvas: ids.orb,
    update: (data) => listener(data),
    advance(ms) {
      clock += ms;
      for (const h of timers.filter((x) => x.at <= clock)) {
        timers.splice(timers.indexOf(h), 1);
        h.fn();
      }
    },
  };
}

const snapshot = (extra) => ({
  focus: null,
  message: null,
  alert: null,
  lists: {},
  timers: [],
  reminders: [],
  playing: null,
  research: null,
  ...extra,
});

test("the canvas matches the pixel ratio: no extra work at 1x", () => {
  const island = loadIsland();
  assert.equal(island.canvas.width, 140);
  assert.equal(island.canvas.height, 100);
});

test("a panel that hides under the pointer lets clicks through again", () => {
  const island = loadIsland();
  const { panel } = island.ids;
  island.update({ widgets: snapshot({ focus: "reminders" }) });
  assert.equal(panel.hidden, false);
  assert.match(island.ids.widget.text(), /No reminders/);
  island.ids.island.fire("mouseenter");
  assert.deepEqual(island.sent.at(-1), { type: "pointer", inside: true });
  // The panel waits while the pointer is on it...
  island.advance(60000);
  assert.equal(panel.hidden, false);
  // ...but empties and hides on new content, with no mouseleave to follow.
  island.update({ widgets: snapshot() });
  assert.equal(panel.hidden, true);
  assert.deepEqual(island.sent.at(-1), { type: "pointer", inside: false });
  // After leaving, the auto-hide also hands clicks back.
  island.update({ widgets: snapshot({ message: "Hi" }) });
  island.ids.island.fire("mouseenter");
  island.ids.island.fire("mouseleave");
  island.advance(7000);
  assert.equal(panel.hidden, true);
  assert.deepEqual(island.sent.at(-1), { type: "pointer", inside: false });
});

test("empty widgets show a hint instead of a blank panel", () => {
  const island = loadIsland();
  for (const [focus, hint] of [
    ["timers", /No timers/],
    ["reminders", /No reminders/],
    ["list:todo", /Nothing on this list/],
    ["music", /Nothing playing/],
  ]) {
    island.update({ widgets: snapshot({ focus }) });
    assert.match(island.ids.widget.text(), hint, focus);
    assert.equal(island.ids.panel.hidden, false, focus);
  }
});

test("a timer alert pulses and chimes once, and its × dismisses it", () => {
  const island = loadIsland();
  const alert = { seq: 1, kind: "timer", text: "Timer done · Pasta", id: 3 };
  const timers = [{ id: 3, label: "Pasta", total: 60, left: 0, done: true }];
  const done = snapshot({
    focus: "timers",
    message: alert.text,
    alert,
    timers,
  });
  island.update({ widgets: done });
  const { panel } = island.ids;
  assert.equal(island.ids.island.classList.contains("ring"), true);
  assert.equal(island.ids.island.classList.contains("alert"), true);
  assert.ok(island.tones.length > 0, "a chime played");
  const tones = island.tones.length;
  island.update({ widgets: done }); // the same alert again
  assert.equal(island.tones.length, tones, "no second chime");
  const x = island.ids.widget.find((e) => e.attrs?.["aria-label"]);
  assert.equal(x.attrs["aria-label"], "Clear Pasta");
  x.fire("click");
  assert.deepEqual(island.sent.at(-1), { type: "dismissTimer", id: 3 });
  // Quiet background refreshes don't reopen a closed panel.
  island.update({ widgets: snapshot() });
  island.update({ widgets: snapshot({ focus: "music", quiet: true }) });
  assert.equal(panel.hidden, true);
});

test("a reminder alert offers its own dismiss button", () => {
  const island = loadIsland();
  const alert = { seq: 4, kind: "reminder", text: "Reminder · Stretch" };
  island.update({
    widgets: snapshot({ focus: "reminders", message: alert.text, alert }),
  });
  assert.equal(island.ids.dismiss.hidden, false);
  island.ids.dismiss.fire("click");
  assert.deepEqual(island.sent.at(-1), { type: "dismissAlert" });
});

test("the render loop parks at rest and while the page is hidden", () => {
  const island = loadIsland();
  // Nothing to draw yet: one frame, then the loop parks.
  while (island.frames.length) island.frames.shift()(16);
  assert.equal(island.frames.length, 0);
  island.doc.hidden = true;
  island.update({ state: "listening", level: 0.5 });
  assert.equal(island.frames.length, 0, "a hidden island schedules nothing");
  island.doc.hidden = false;
  island.doc.fire("visibilitychange");
  assert.equal(island.frames.length, 1, "showing it again wakes the loop");
  island.frames.shift()(32);
  island.update({ level: 0.2 });
  island.update({ level: 0.3 });
  assert.ok(island.frames.length <= 1, "never more than one frame queued");
});

test("the sphere draws, then a reduced-motion sphere stops moving", () => {
  for (const reduced of [false, true]) {
    const island = loadIsland({ reduced });
    island.images[0].onload();
    island.update({ state: "thinking", level: 0.6 });
    let t = 0;
    for (let i = 0; i < 240 && island.frames.length; i++)
      island.frames.shift()((t += 16));
    if (reduced) assert.equal(island.frames.length, 0, "a still sphere rests");
    else assert.equal(island.frames.length, 1, "a busy sphere keeps moving");
    island.update({ state: "idle" });
    for (let i = 0; i < 240 && island.frames.length; i++)
      island.frames.shift()((t += 16));
    assert.equal(island.frames.length, 0, "back to the S, the loop parks");
  }
});

test("a click asks for the keyboard, then opens a text field and tabs", () => {
  const island = loadIsland();
  const { panel, top, tabs, widget, ask, askInput, settings } = island.ids;
  const shape = island.ids.island;
  assert.equal(shape.style.width, "136px", "compact: just the S");
  top.fire("click");
  // The main process decides; nothing opens until it hands over the keyboard.
  assert.deepEqual(island.sent.at(-1), { type: "open" });
  assert.equal(panel.hidden, true);
  island.update({ input: true });
  assert.equal(panel.hidden, false);
  assert.equal(ask.hidden, false);
  assert.equal(tabs.hidden, false);
  assert.equal(shape.style.width, "320px");
  assert.match(widget.text(), /Nothing playing/);
  tabs.find((e) => e.text?.() === " Timers").fire("click");
  assert.match(widget.text(), /No timers/);
  // Typing stays open while the pointer is elsewhere.
  shape.fire("mouseleave");
  island.advance(5000);
  assert.equal(panel.hidden, false);
  // Enter sends the text; blank text sends nothing.
  askInput.value = "  ";
  ask.fire("submit", { preventDefault() {} });
  assert.deepEqual(island.sent.at(-1), { type: "pointer", inside: false });
  askInput.value = "open notepad";
  ask.fire("submit", { preventDefault() {} });
  assert.deepEqual(island.sent.at(-1), { type: "ask", text: "open notepad" });
  assert.equal(askInput.value, "");
  settings.fire("click");
  assert.deepEqual(island.sent.at(-1), { type: "settings" });
  askInput.fire("keydown", { key: "Escape" });
  assert.deepEqual(island.sent.at(-1), { type: "close" });
  // The main process takes the keyboard back: the field and tabs close.
  island.update({ input: false });
  assert.equal(ask.hidden, true);
  assert.equal(panel.hidden, true);
  assert.equal(shape.style.width, "136px");
  // Something the assistant did replaces the tabs.
  island.update({ input: true });
  island.update({ widgets: snapshot({ focus: "reminders" }) });
  assert.equal(tabs.hidden, true);
  assert.match(widget.text(), /No reminders/);
  // A second click on the S closes it.
  top.fire("click");
  assert.deepEqual(island.sent.at(-1), { type: "close" });
});

test("talking grows the notch to fit the sphere", () => {
  const island = loadIsland();
  island.update({ state: "listening" });
  assert.equal(island.ids.island.classList.contains("talk"), true);
  assert.equal(island.ids.island.style.width, "190px");
  island.update({ state: "idle" });
  assert.equal(island.ids.island.style.width, "136px");
});

test("an idle notch slides up, and a touch at the top middle brings it back", () => {
  const island = loadIsland();
  const tucked = () => island.ids.island.classList.contains("tucked");
  assert.equal(tucked(), false);
  island.advance(2600);
  assert.equal(tucked(), true);
  // Elsewhere along the top edge does nothing.
  island.doc.fire("mousemove", { clientX: 20, clientY: 0 });
  assert.equal(tucked(), true);
  island.doc.fire("mousemove", { clientX: 170, clientY: 1 });
  assert.equal(tucked(), false);
  island.advance(3100);
  assert.equal(tucked(), true);
  // In use: talking keeps it down until it has been idle a while.
  island.update({ state: "listening" });
  assert.equal(tucked(), false);
  island.advance(10000);
  assert.equal(tucked(), false);
  island.update({ state: "idle" });
  island.advance(2600);
  assert.equal(tucked(), true);
  // The pointer over the notch keeps it down too.
  island.doc.fire("mousemove", { clientX: 170, clientY: 0 });
  island.ids.island.fire("mouseenter");
  island.advance(10000);
  assert.equal(tucked(), false);
  island.ids.island.fire("mouseleave");
  island.advance(2600);
  assert.equal(tucked(), true);
});

test("now playing carries the video's thumbnail and timeline", () => {
  // A 1x1 JPEG and PNG header: only real images become a preview.
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16]).toString("base64");
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10]).toString("base64");
  const info = parse(
    JSON.stringify({
      title: "Lofi beats",
      artist: "Some Channel",
      app: "chrome.exe",
      status: "Playing",
      thumb: jpeg,
      position: 12.5,
      duration: 300,
    }),
  );
  assert.equal(info.art, "data:image/jpeg;base64," + jpeg);
  assert.equal(info.position, 12.5);
  assert.equal(info.duration, 300);
  assert.equal(
    parse(JSON.stringify({ title: "x", thumb: png })).art,
    "data:image/png;base64," + png,
  );
  // Not an image, or far too big: no preview, the rest still shows.
  const junk = parse(
    JSON.stringify({
      title: "x",
      thumb: Buffer.from("<svg>").toString("base64"),
    }),
  );
  assert.equal(junk.art, undefined);
  assert.equal(junk.title, "x");
  const huge = "/9j/" + "A".repeat(700000);
  assert.equal(
    parse(JSON.stringify({ title: "x", thumb: huge })).art,
    undefined,
  );
  // A live stream or no timeline: no progress bar.
  const live = parse(JSON.stringify({ title: "x", position: 5, duration: 0 }));
  assert.equal(live.duration, undefined);
});

test("the player shows the thumbnail, title, channel and progress", () => {
  const island = loadIsland();
  const art = "data:image/jpeg;base64,/9j/4AAQ";
  island.update({
    widgets: snapshot({
      focus: "music",
      playing: {
        title: "Lofi beats",
        artist: "Some Channel",
        app: "Chrome",
        playing: true,
        art,
        position: 75,
        duration: 300,
      },
    }),
  });
  const widget = island.ids.widget;
  const img = widget.find((e) => e.tag === "img");
  assert.equal(img.attrs.src, art);
  assert.equal(img.attrs.alt, "");
  assert.match(widget.text(), /Lofi beats/);
  assert.match(widget.text(), /Some Channel · Chrome/);
  assert.match(widget.text(), /1:15/);
  assert.match(widget.text(), /5:00/);
  const fill = widget.find((e) => e.className === "fill");
  assert.equal(fill.style.width, "25%");
  // No thumbnail: no broken image.
  island.update({
    widgets: snapshot({
      focus: "music",
      playing: { title: "Song", artist: "", app: "Spotify", playing: false },
    }),
  });
  assert.equal(
    island.ids.widget.find((e) => e.tag === "img"),
    null,
  );
});

test("the island is a curved black pill around the S, and may show thumbnails", () => {
  const css = fs.readFileSync(
    path.join(__dirname, "../app/island.css"),
    "utf8",
  );
  const rule = /#island \{([^}]*)\}/.exec(css)[1];
  assert.match(rule, /background: #000/);
  assert.match(rule, /border-radius: 0 0 \d+px \d+px/);
  const html = fs.readFileSync(
    path.join(__dirname, "../app/island.html"),
    "utf8",
  );
  assert.match(html, /img-src 'self' data:/);
});

test("a long reply shows as formatted, scrollable text with Copy and Close", () => {
  const island = loadIsland();
  const reply = [
    "# Summary",
    "The report covers **three** things:",
    "- costs",
    "- timing",
    "1. first step",
    "2. second step",
    "",
    "Best,\nSid",
    "https://example.com/a",
  ].join("\n");
  island.update({ widgets: snapshot({ focus: "reply", message: "", reply }) });
  const { panel, widget } = island.ids;
  assert.equal(panel.hidden, false);
  assert.equal(widget.classList.contains("long"), true);
  assert.equal(island.ids.island.classList.contains("wide"), true);
  assert.equal(island.ids.island.style.width, "440px");
  const box = widget.find((e) => e.className === "reply");
  const tags = box.children.map((c) => c.tag);
  assert.deepEqual(tags, ["h4", "p", "ul", "ol", "p", "p"]);
  assert.equal(box.children[2].children.length, 2);
  assert.equal(
    box.children[1]
      .find((e) => e.tag === "strong")
      .text()
      .trim(),
    "three",
  );
  assert.equal(box.children[5].className, "src");
  // Long enough to read, not the 6 seconds of a status line.
  island.advance(10000);
  assert.equal(panel.hidden, false);
  // The same reply refreshed in the background keeps the reader's place.
  box.scrollTop = 120;
  island.update({
    widgets: snapshot({ focus: "reply", message: "", reply, quiet: true }),
  });
  const again = widget.find((e) => e.className === "reply");
  assert.notEqual(again, box);
  assert.equal(again.scrollTop, 120);
  const copy = widget.find(
    (e) => e.tag === "button" && e.text().includes("Copy"),
  );
  copy.fire("click");
  assert.deepEqual(island.sent.at(-1), { type: "copy" });
  const close = widget.find(
    (e) => e.tag === "button" && e.text().includes("Close"),
  );
  close.fire("click");
  assert.equal(panel.hidden, true);
});

test("a voice edit preview offers Replace and Cancel and stays until answered", () => {
  const island = loadIsland();
  island.update({
    widgets: snapshot({
      focus: "reply",
      message: "",
      reply: "Short text.",
      edit: true,
    }),
  });
  const { panel, widget } = island.ids;
  assert.equal(panel.hidden, false);
  const buttons = widget
    .find((e) => e.className === "tools")
    .children.map((b) => b.text().trim());
  assert.deepEqual(buttons, ["Cancel", "Replace"]);
  // No timer closes it: only the person's answer does.
  island.advance(600000);
  assert.equal(panel.hidden, false);
  const replace = widget.find(
    (e) => e.tag === "button" && e.text().includes("Replace"),
  );
  replace.fire("click");
  assert.deepEqual(island.sent.at(-1), { type: "editApply" });
  widget
    .find((e) => e.tag === "button" && e.text().includes("Cancel"))
    .fire("click");
  assert.deepEqual(island.sent.at(-1), { type: "editCancel" });
});
