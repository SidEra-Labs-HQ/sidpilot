const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");

// Load the real review panel code against a fake Electron.
function load(t) {
  const ipcMain = new EventEmitter();
  const windows = [];
  const keys = new Map();
  class BrowserWindow extends EventEmitter {
    constructor(options) {
      super();
      this.options = options;
      this.shown = false;
      this.destroyed = false;
      this.sent = [];
      const frame = {};
      this.webContents = Object.assign(new EventEmitter(), {
        mainFrame: frame,
        send: (channel, data) => this.sent.push([channel, data]),
        setWindowOpenHandler() {},
      });
      this.frame = frame;
      windows.push(this);
    }
    isDestroyed() {
      return this.destroyed;
    }
    destroy() {
      this.destroyed = true;
      this.emit("closed");
    }
    showInactive() {
      this.shown = true;
    }
    moveTop() {}
    setContentProtection() {}
    setAlwaysOnTop(flag, level) {
      this.onTop = flag && level;
    }
    setVisibleOnAllWorkspaces() {}
    loadFile() {
      return Promise.resolve();
    }
  }
  const electron = {
    BrowserWindow,
    ipcMain,
    globalShortcut: {
      register: (key, fn) => (keys.set(key, fn), true),
      unregister: (key) => keys.delete(key),
    },
    screen: { getPrimaryDisplay: () => laptop },
    nativeImage: {},
  };
  const id = require.resolve("electron");
  const original = require.cache[id];
  require.cache[id] = { loaded: true, exports: electron };
  const file = require.resolve("../app/controls/review");
  delete require.cache[file];
  const review = require("../app/controls/review");
  t.after(() => {
    delete require.cache[file];
    if (original) require.cache[id] = original;
    else delete require.cache[id];
  });
  const event = (win) => ({ sender: win.webContents, senderFrame: win.frame });
  return { review, ipcMain, windows, keys, event };
}
const laptop = { workArea: { x: 0, y: 0, width: 1536, height: 816 } };
const monitor = { workArea: { x: 1920, y: -293, width: 1920, height: 1152 } };
const step = { action: "type", text: "Hello" };
const tick = () => new Promise((r) => setImmediate(r));

test("the review panel opens on every screen and one answer closes all", async (t) => {
  const { review, ipcMain, windows, event } = load(t);
  const visible = [];
  const answer = review.approve(
    { step, signal: new AbortController().signal },
    (s) => s,
    { displays: [laptop, monitor], onVisible: (v) => visible.push(v) },
  );
  await tick();
  assert.equal(windows.length, 2);
  assert.equal(windows[0].options.x, 1536 / 2 - 199);
  assert.equal(windows[1].options.x, 1920 + 1920 / 2 - 199);
  assert(windows.every((w) => w.sent.some(([c]) => c === "proposal")));
  // Nothing shows until a panel has drawn its proposal.
  assert(windows.every((w) => !w.shown));
  ipcMain.emit("sidpilot:painted", event(windows[1]));
  assert.equal(windows[1].shown, true);
  // "floating" left the panel under other windows on Windows.
  assert.equal(windows[1].onTop, "screen-saver");
  assert.deepEqual(visible, [true]);
  // A panel that hasn't drawn yet can't approve what nobody could read.
  ipcMain.emit("sidpilot:review", event(windows[0]), true);
  assert.equal(await answer, false);
  assert(windows.every((w) => w.isDestroyed()));
  assert.deepEqual(visible, [true, false]);
  assert.equal(review.reviewing(), false);
});

test("allowing on any shown panel approves once", async (t) => {
  const { review, ipcMain, windows, keys, event } = load(t);
  const answer = review.approve(
    { step, signal: new AbortController().signal },
    (s) => s,
    { displays: [laptop, monitor] },
  );
  await tick();
  for (const w of windows) ipcMain.emit("sidpilot:painted", event(w));
  assert(windows.every((w) => w.shown));
  assert(windows.every((w) => w.sent.some(([c]) => c === "binding")));
  assert.equal(keys.size, 1);
  // A window that isn't a review panel is ignored.
  const stranger = { sender: {}, senderFrame: {} };
  ipcMain.emit("sidpilot:review", stranger, true);
  assert.equal(review.reviewing(), true);
  ipcMain.emit("sidpilot:review", event(windows[1]), true);
  assert.equal(await answer, true);
  assert(windows.every((w) => w.isDestroyed()));
  assert.equal(keys.size, 0);
});

test("the shortcut, cancel and stop answer for every screen", async (t) => {
  const { review, ipcMain, windows, keys, event } = load(t);
  let answer = review.approve(
    { step, signal: new AbortController().signal },
    (s) => s,
    { displays: [laptop, monitor] },
  );
  await tick();
  ipcMain.emit("sidpilot:painted", event(windows[0]));
  [...keys.values()][0]();
  assert.equal(await answer, true);

  answer = review.approve(
    { step, signal: new AbortController().signal },
    (s) => s,
    { displays: [laptop, monitor] },
  );
  await tick();
  ipcMain.emit("sidpilot:painted", event(windows[2]));
  ipcMain.emit("sidpilot:painted", event(windows[3]));
  ipcMain.emit("sidpilot:review", event(windows[3]), false);
  assert.equal(await answer, false);

  const stop = new AbortController();
  answer = review.approve({ step, signal: stop.signal }, (s) => s, {
    displays: [laptop, monitor],
  });
  await tick();
  for (const w of windows.slice(4)) ipcMain.emit("sidpilot:painted", event(w));
  stop.abort();
  assert.equal(await answer, false);
  assert(windows.every((w) => w.isDestroyed()));
});

test("one screen still works as before", async (t) => {
  const { review, ipcMain, windows, event } = load(t);
  const answer = review.approve(
    { step, signal: new AbortController().signal },
    (s) => s,
    { display: monitor },
  );
  await tick();
  assert.equal(windows.length, 1);
  assert.equal(windows[0].options.y, Math.round(-293 + 1152 / 2 - 142));
  ipcMain.emit("sidpilot:painted", event(windows[0]));
  ipcMain.emit("sidpilot:review", event(windows[0]), true);
  assert.equal(await answer, true);
});

test("asking about an app offers remember, and only a person can allow", async (t) => {
  const { review, ipcMain, windows, keys, event } = load(t);
  let answer = review.askApp(
    { label: "Notepad", remember: true, signal: new AbortController().signal },
    (s, v) => s.replace("{app}", v?.app ?? ""),
    { displays: [laptop, monitor] },
  );
  await tick();
  const proposal = windows[0].sent.find(([c]) => c === "proposal")[1];
  assert.match(proposal.action, /Notepad/);
  assert.ok(proposal.remember, "the remember box is offered");
  ipcMain.emit("sidpilot:painted", event(windows[1]));
  ipcMain.emit("sidpilot:review", event(windows[1]), true, true);
  assert.deepEqual(await answer, { allow: true, remember: true });

  // The shortcut allows once; it never saves the app.
  answer = review.askApp(
    { label: "Notepad", remember: true, signal: new AbortController().signal },
    (s) => s,
    { displays: [laptop] },
  );
  await tick();
  ipcMain.emit("sidpilot:painted", event(windows[2]));
  [...keys.values()][0]();
  assert.deepEqual(await answer, { allow: true, remember: false });

  // Cancel with the box ticked saves nothing; an unknown app has no box.
  answer = review.askApp(
    {
      label: "this app",
      remember: false,
      signal: new AbortController().signal,
    },
    (s) => s,
    { displays: [laptop] },
  );
  await tick();
  assert.equal(windows[3].sent.find(([c]) => c === "proposal")[1].remember, "");
  ipcMain.emit("sidpilot:painted", event(windows[3]));
  ipcMain.emit("sidpilot:review", event(windows[3]), false, true);
  assert.deepEqual(await answer, { allow: false, remember: false });

  // Remember can't be saved for an app with no name, even if a panel says so.
  answer = review.askApp(
    {
      label: "this app",
      remember: false,
      signal: new AbortController().signal,
    },
    (s) => s,
    { displays: [laptop] },
  );
  await tick();
  ipcMain.emit("sidpilot:painted", event(windows[4]));
  ipcMain.emit("sidpilot:review", event(windows[4]), true, true);
  assert.deepEqual(await answer, { allow: true, remember: false });
});
