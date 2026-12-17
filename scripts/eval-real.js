// Real end-to-end check of typed requests on Windows, run on purpose only:
//   node scripts/start.js scripts/eval-real.js [--dry] [--offline] [--only=N,M]
// Each request goes through the same route as runCommand in main.js (local
// command, then the island assistant with the real small model and the real
// Start catalogue). Apps really open and are checked for a new window; web
// pages really open in the default browser. --offline blocks every
// non-loopback fetch, like a PC without Wi-Fi. --dry records actions only.
// Needs the small model on SIDPILOT_SMALL_BASE_URL (default port 8092).
// Opens apps and browser tabs: never run it unattended or with credentials.
process.on("uncaughtException", (e) => {
  console.error(e);
  process.exitCode = 1;
});
const { app, BrowserWindow, ipcMain, shell, screen } = require("electron");
const { setTimeout: wait } = require("node:timers/promises");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const args = process.argv.slice(2);
const dry = args.includes("--dry");
const offline = args.includes("--offline");
const only = (args.find((a) => a.startsWith("--only=")) || "")
  .slice(7)
  .split(",")
  .filter(Boolean)
  .map(Number);

if (offline) {
  // No Wi-Fi: only this PC (the local models) answers.
  const real = globalThis.fetch;
  globalThis.fetch = (input, init) => {
    const url = new URL(typeof input === "string" ? input : input.url);
    if (!/^(127\.0\.0\.1|localhost|\[::1\])$/.test(url.hostname))
      return Promise.reject(new TypeError("fetch failed (offline)"));
    return real(input, init);
  };
}

const { cases } = require("./eval-cases");
const islandMain = require("../app/island-main");
const driver = require("../app/native");
const { LocalCommands, folders } = require("../app/commands");

process.env.SIDPILOT_SMALL_BASE_URL ||= "http://127.0.0.1:8092/v1";
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sidpilot-eval-"));
app.setPath("userData", dir);

// Ordinary top-level windows (the same list window commands use), with a
// numeric handle so lists can be compared.
const windowControl = require("../app/window-control");
const koffi = require("koffi");
function windows() {
  return windowControl.topWindows({ skipPid: -1 }).map((w) => ({
    ...w,
    hwnd: Number(koffi.address(w.hwnd)),
    name: path.win32.basename(w.exe || ""),
  }));
}
const match = (pattern) => (w) => pattern.test(w.title) || pattern.test(w.name);

// A new matching window, or (for an app that was already open) a matching
// window brought to the front.
async function newWindow(before, pattern, ms = 15000) {
  const old = new Set(before.map((w) => w.hwnd + "\t" + w.title));
  const end = Date.now() + ms;
  while (Date.now() < end) {
    await wait(1000);
    const front = Number(koffi.address(driver.active()));
    const now = windows();
    const hit = now.find(
      (w) => !old.has(w.hwnd + "\t" + w.title) && match(pattern)(w),
    );
    if (hit) return hit;
    const shown = now.find((w) => w.hwnd === front && match(pattern)(w));
    if (shown) return { ...shown, front: true };
  }
  return null;
}

// True once no matching window is left, other than one with unsaved work
// ("*" in front of its title), where the app rightly asks to save first.
async function gone(pattern, ms = 10000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    await wait(700);
    if (!windows().some((w) => match(pattern)(w) && !w.title.startsWith("*")))
      return true;
  }
  return false;
}

// The state of the first matching window: minimized, maximized or normal.
function stateOf(pattern) {
  const w = windows().find(match(pattern));
  if (!w) return null;
  const user = koffi.load("user32.dll");
  const iconic = user.func("bool __stdcall IsIconic(intptr_t)");
  const zoomed = user.func("bool __stdcall IsZoomed(intptr_t)");
  return iconic(w.hwnd) ? "minimized" : zoomed(w.hwnd) ? "maximized" : "normal";
}

app.whenReady().then(async () => {
  const log = [];
  const record = (kind, value) => log.push({ kind, value });
  const realShell = {
    openExternal: async (url) => {
      record("url", url);
      if (!dry && !offline) await shell.openExternal(url);
    },
    openPath: async (p) => {
      record("path", p);
      return dry ? "" : shell.openPath(p);
    },
    showItemInFolder: (p) => {
      record("show", p);
      if (!dry) shell.showItemInFolder(p);
    },
  };
  const island = islandMain.start({
    electron: { BrowserWindow, ipcMain, shell: realShell, app },
    driver,
    userData: dir,
    primary: () => screen.getPrimaryDisplay(),
    openWindowsApp: async (id) => record("windowsApp", id),
    windowsApps: [],
  });
  const actions = island.assistant.actions;
  for (const name of [
    "openAppId",
    "startSearch",
    "launch",
    "pressVk",
    "windows",
  ]) {
    const real = actions[name];
    if (!real) continue;
    actions[name] = async (...a) => {
      record(
        name,
        name === "windows" ? a[0] + ":" + (a[1]?.label || a[1]) : a[0],
      );
      if (!dry && !(name === "pressVk" && process.env.EVAL_KEYS !== "1"))
        return real(...a);
    };
  }
  let understood = null;
  const understand = island.assistant.understand.bind(island.assistant);
  island.assistant.understand = async (...a) =>
    (understood = await understand(...a));

  // Get-StartApps fills the catalogue a moment after start.
  for (let i = 0; i < 60 && !island.assistant.catalog.startApps.size; i++)
    await wait(250);
  const shortcuts = new LocalCommands();
  const results = [];
  const list = cases.filter(
    (c) =>
      (!only.length || only.includes(c.n)) &&
      (offline ? c.offline || c.offlineOnly : !c.offlineOnly),
  );
  for (const c of list) {
    log.length = 0;
    understood = null;
    const before = c.opens && !dry ? windows() : [];
    const started = performance.now();
    // The same order as runCommand in main.js.
    const step = shortcuts.match(c.say, "auto");
    const openApp = step?.action === "open" && !folders.includes(step.text);
    let message = null;
    let route;
    if (!step || openApp) message = await island.handle(c.say);
    if (message) route = "island";
    else route = step ? "local:" + step.action : "agent";
    const ms = Math.round(performance.now() - started);
    const fails = [];
    const intent = understood?.intent || null;
    if (c.route && c.route !== route)
      fails.push(`route ${route}, wanted ${c.route}`);
    if (c.intent && c.intent !== intent)
      fails.push(`intent ${intent}, wanted ${c.intent}`);
    if (c.message && !c.message.test(message || ""))
      fails.push(`said "${message}"`);
    const did = log.map((l) => `${l.kind}:${l.value}`);
    for (const want of c.did || [])
      if (!did.some((d) => want.test(d))) fails.push(`no ${want}`);
    if (
      c.none &&
      did.some((d) => /^(url|startSearch|openAppId|launch)/.test(d))
    )
      fails.push("opened something: " + did.join(" "));
    let window = null;
    if (c.opens && !dry && !offline) {
      window = await newWindow(before, c.opens);
      if (!window) fails.push(`no new window ${c.opens}`);
    }
    if (c.closes && !dry && !offline && !(await gone(c.closes)))
      fails.push(`a window ${c.closes} is still open`);
    if (c.state && !dry && !offline) {
      await wait(600);
      const state = stateOf(c.state[0]);
      if (state !== c.state[1])
        fails.push(`window is ${state}, wanted ${c.state[1]}`);
    }
    if (c.maxMs && ms > c.maxMs) fails.push(`took ${ms} ms`);
    const ok = !fails.length;
    results.push({ n: c.n, ok, window });
    console.log(
      `${ok ? "PASS" : "FAIL"} ${String(c.n).padStart(2)} [${c.group}] ${c.say}` +
        `\n      ${route} ${intent || "-"} ${ms}ms "${message || ""}" ${did.join(" ")}` +
        (window ? ` window=${window.pid}:${window.name}` : "") +
        (ok ? "" : "\n      " + fails.join("; ")),
    );
    if (c.after) await wait(c.after);
  }
  const pass = results.filter((r) => r.ok).length;
  console.log(
    `\n${pass}/${results.length} passed${offline ? " (offline)" : ""}`,
  );
  const opened = results.filter((r) => r.window).map((r) => r.window.pid);
  fs.writeFileSync(
    path.join(
      os.tmpdir(),
      `sidpilot-eval-${offline ? "offline" : "online"}.json`,
    ),
    JSON.stringify({ results, opened }, null, 1),
  );
  island.dispose();
  process.exitCode = pass === results.length ? 0 : 1;
  app.exit(process.exitCode);
});
