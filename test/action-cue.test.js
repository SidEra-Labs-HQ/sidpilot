const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { ActionCue, cueLayout } = require("../app/action-cue");

const area = { x: 0, y: 0, width: 1536, height: 864 };

test("the border fits the window and the pointer sits on the action", () => {
  assert.deepEqual(
    cueLayout(
      { x: 100, y: 50, width: 800, height: 600 },
      { x: 300, y: 250 },
      area,
    ),
    {
      bounds: { x: 100, y: 50, width: 800, height: 600 },
      pointer: { x: 200, y: 200 },
    },
  );
});

test("a window past the screen edge is clipped to the screen", () => {
  const cue = cueLayout({ x: -8, y: -8, width: 1552, height: 880 }, null, area);
  assert.deepEqual(cue.bounds, area);
  assert.equal(cue.pointer, null);
});

test("no window, a tiny one or a point outside it draw no pointer", () => {
  assert.equal(cueLayout(null, { x: 1, y: 1 }, area), null);
  assert.equal(
    cueLayout({ x: 10, y: 10, width: 5, height: 300 }, null, area),
    null,
  );
  assert.equal(
    cueLayout({ x: 0, y: 0, width: 400, height: 400 }, { x: 900, y: 900 }, area)
      .pointer,
    null,
  );
});

function fake() {
  const windows = [];
  class BrowserWindow extends EventEmitter {
    constructor(options) {
      super();
      Object.assign(this, { options, sent: [], visible: false, calls: {} });
      this.webContents = Object.assign(new EventEmitter(), {
        send: (c, d) => this.sent.push([c, d]),
        setWindowOpenHandler() {},
      });
      windows.push(this);
    }
    loadFile() {
      return Promise.resolve();
    }
    setIgnoreMouseEvents(v) {
      this.calls.ignore = v;
    }
    setContentProtection(v) {
      this.calls.protected = v;
    }
    setAlwaysOnTop(v, level) {
      this.calls.top = v && level;
    }
    setVisibleOnAllWorkspaces() {}
    setBounds(b) {
      this.bounds = b;
    }
    showInactive() {
      this.visible = true;
    }
    hide() {
      this.visible = false;
    }
    isDestroyed() {
      return !!this.gone;
    }
    destroy() {
      this.gone = true;
    }
  }
  return { BrowserWindow, windows };
}

test("the cue window is click-through, unfocusable and hidden from capture", async () => {
  const { BrowserWindow, windows } = fake();
  let enabled = true;
  const timers = [];
  const cue = new ActionCue({
    BrowserWindow,
    enabled: () => enabled,
    setTimer: (fn) => timers.push(fn),
    clearTimer() {},
  });
  await cue.show(
    { x: 10, y: 10, width: 300, height: 200 },
    { x: 20, y: 30 },
    area,
  );
  const [win] = windows;
  assert.equal(win.options.focusable, false);
  assert.equal(win.calls.ignore, true);
  assert.equal(win.calls.protected, true);
  assert.equal(win.options.webPreferences.sandbox, true);
  assert.equal(win.options.webPreferences.contextIsolation, true);
  assert.equal(win.visible, true);
  assert.deepEqual(win.bounds, { x: 10, y: 10, width: 300, height: 200 });
  assert.deepEqual(win.sent.at(-1), ["cue", { pointer: { x: 10, y: 20 } }]);
  timers.pop()();
  assert.equal(win.visible, false, "it hides by itself");

  enabled = false;
  await cue.show({ x: 10, y: 10, width: 300, height: 200 }, null, area);
  assert.equal(win.visible, false, "turned off in Settings");
  cue.dispose();
  assert.equal(win.isDestroyed(), true);
});
