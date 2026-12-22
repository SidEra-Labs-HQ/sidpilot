// A border around the window SidPilot is about to use and a pointer where it
// will act, so the person can follow along. The window is click-through, never
// takes focus and is hidden from screen capture, so the model's screenshots
// and SidPilot's target checks never see it. The idea comes from DeepSeek
// Harness's action animations (MIT).
const path = require("node:path");

// rect, point and area are in DIP screen coordinates.
function cueLayout(rect, point, area) {
  if (!rect || !(rect.width > 0 && rect.height > 0)) return null;
  const x = Math.max(area.x, Math.round(rect.x));
  const y = Math.max(area.y, Math.round(rect.y));
  const right = Math.min(area.x + area.width, Math.round(rect.x + rect.width));
  const bottom = Math.min(
    area.y + area.height,
    Math.round(rect.y + rect.height),
  );
  if (right - x < 24 || bottom - y < 24) return null;
  const inside =
    point &&
    point.x >= x &&
    point.x < right &&
    point.y >= y &&
    point.y < bottom;
  return {
    bounds: { x, y, width: right - x, height: bottom - y },
    pointer: inside
      ? { x: Math.round(point.x - x), y: Math.round(point.y - y) }
      : null,
  };
}

class ActionCue {
  constructor({
    BrowserWindow,
    enabled = () => true,
    hideAfter = 1800,
    setTimer = setTimeout,
    clearTimer = clearTimeout,
  }) {
    Object.assign(this, {
      BrowserWindow,
      enabled,
      hideAfter,
      setTimer,
      clearTimer,
    });
  }
  window() {
    if (this.win && !this.win.isDestroyed()) return this.ready;
    const win = (this.win = new this.BrowserWindow({
      frame: false,
      transparent: true,
      focusable: false,
      resizable: false,
      hasShadow: false,
      show: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      webPreferences: {
        preload: path.join(__dirname, "action-cue-preload.js"),
        sandbox: true,
        contextIsolation: true,
        backgroundThrottling: false,
      },
    }));
    win.setIgnoreMouseEvents(true);
    win.setContentProtection(true);
    // Below the review panels' "screen-saver" level.
    win.setAlwaysOnTop(true, "pop-up-menu");
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", (e) => e.preventDefault());
    this.ready = win
      .loadFile(path.join(__dirname, "action-cue.html"))
      .then(() => win)
      .catch(() => null);
    return this.ready;
  }
  async show(rect, point, area) {
    if (!this.enabled()) return this.hide();
    const layout = cueLayout(rect, point, area);
    if (!layout) return this.hide();
    const win = await this.window();
    if (!win || win.isDestroyed()) return;
    win.setBounds(layout.bounds);
    win.webContents.send("cue", { pointer: layout.pointer });
    win.showInactive();
    this.clearTimer(this.timer);
    this.timer = this.setTimer(() => this.hide(), this.hideAfter);
  }
  hide() {
    this.clearTimer(this.timer);
    if (this.win && !this.win.isDestroyed()) this.win.hide();
  }
  dispose() {
    this.hide();
    if (this.win && !this.win.isDestroyed()) this.win.destroy();
    this.win = null;
  }
}

module.exports = { ActionCue, cueLayout };
