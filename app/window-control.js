// Close, minimise, maximise, restore or bring forward the windows of an app,
// on Windows. Windows are found by their title and program file, and only
// ordinary top-level windows count: never the desktop, the taskbar, tool
// windows or SidPilot's own. Closing posts WM_CLOSE, the same as the window's
// own X button, so an app with unsaved work still asks before it closes.
const path = require("node:path");

const WM_CLOSE = 0x0010;
const SW = { minimize: 6, maximize: 3, restore: 9 };
const GWL_EXSTYLE = -20;
const WS_EX_TOOLWINDOW = 0x80;
const GW_OWNER = 4;
// System windows that are always there and aren't apps.
const systemPrograms = new Set([
  "textinputhost.exe",
  "shellexperiencehost.exe",
  "startmenuexperiencehost.exe",
  "searchhost.exe",
  "lockapp.exe",
]);
const shellClasses = new Set([
  "Progman",
  "WorkerW",
  "Shell_TrayWnd",
  "Shell_SecondaryTrayWnd",
]);

let api = null;
function load() {
  if (api) return api;
  const koffi = require("koffi");
  const user = koffi.load("user32.dll");
  const kernel = koffi.load("kernel32.dll");
  const EnumProc = koffi.proto(
    "bool __stdcall EnumWindowsProc(void *hwnd, intptr_t lparam)",
  );
  api = {
    koffi,
    enumWindows: user.func(
      "bool __stdcall EnumWindows(EnumWindowsProc *cb, intptr_t lparam)",
    ),
    visible: user.func("bool __stdcall IsWindowVisible(void *hwnd)"),
    iconic: user.func("bool __stdcall IsIconic(void *hwnd)"),
    text: user.func(
      "int __stdcall GetWindowTextW(void *hwnd, _Out_ uint16_t *buf, int n)",
    ),
    className: user.func(
      "int __stdcall GetClassNameW(void *hwnd, _Out_ uint16_t *buf, int n)",
    ),
    owner: user.func("void * __stdcall GetWindow(void *hwnd, uint32_t cmd)"),
    exStyle: user.func(
      "intptr_t __stdcall GetWindowLongPtrW(void *hwnd, int index)",
    ),
    pid: user.func(
      "uint32_t __stdcall GetWindowThreadProcessId(void *hwnd, _Out_ uint32_t *pid)",
    ),
    post: user.func(
      "bool __stdcall PostMessageW(void *hwnd, uint32_t msg, uintptr_t w, intptr_t l)",
    ),
    show: user.func("bool __stdcall ShowWindow(void *hwnd, int cmd)"),
    front: user.func("bool __stdcall SetForegroundWindow(void *hwnd)"),
    foreground: user.func("void * __stdcall GetForegroundWindow()"),
    open: kernel.func(
      "void * __stdcall OpenProcess(uint32_t access, bool inherit, uint32_t pid)",
    ),
    image: kernel.func(
      "bool __stdcall QueryFullProcessImageNameW(void *h, uint32_t flags, _Out_ uint16_t *buf, _Inout_ uint32_t *size)",
    ),
    close: kernel.func("bool __stdcall CloseHandle(void *h)"),
    thread: kernel.func("uint32_t __stdcall GetCurrentThreadId()"),
    attach: user.func(
      "bool __stdcall AttachThreadInput(uint32_t from, uint32_t to, bool on)",
    ),
    toTop: user.func("bool __stdcall BringWindowToTop(void *hwnd)"),
  };
  return api;
}

function wide(fn, hwnd, size = 512) {
  const b = Buffer.alloc(size * 2);
  const n = fn(hwnd, b, size);
  return b.toString("utf16le", 0, Math.max(0, n) * 2);
}

function exeOf(a, pid) {
  const h = a.open(0x1000, false, pid); // PROCESS_QUERY_LIMITED_INFORMATION
  if (!h) return "";
  try {
    const b = Buffer.alloc(1040);
    const size = [520];
    return a.image(h, 0, b, size) ? b.toString("utf16le", 0, size[0] * 2) : "";
  } finally {
    a.close(h);
  }
}

// Ordinary top-level windows: { hwnd, title, exe, pid }.
function topWindows({ skipPid = process.pid } = {}) {
  const a = load();
  const found = [];
  a.enumWindows((hwnd) => {
    if (!a.visible(hwnd) || a.owner(hwnd, GW_OWNER)) return true;
    if (Number(a.exStyle(hwnd, GWL_EXSTYLE)) & WS_EX_TOOLWINDOW) return true;
    const title = wide(a.text, hwnd);
    if (!title.trim() || shellClasses.has(wide(a.className, hwnd, 256)))
      return true;
    const pid = [0];
    a.pid(hwnd, pid);
    if (pid[0] === skipPid) return true;
    const exe = exeOf(a, pid[0]);
    if (systemPrograms.has(path.win32.basename(exe).toLowerCase())) return true;
    found.push({ hwnd, title, pid: pid[0], exe });
    return true;
  }, 0);
  return found;
}

const clean = (s) =>
  String(s || "")
    .replace(/[​-‏⁠﻿]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();

// Program names an app's windows may belong to, from its catalogue entry.
function programs(app) {
  const names = new Set();
  for (const p of [app.run, app.appId, app.link?.replace(/\.lnk$/i, ".exe")])
    if (typeof p === "string" && /\.exe$/i.test(p))
      names.add(
        path.win32
          .basename(p)
          .toLowerCase()
          .replace(/\.exe$/, ""),
      );
  return names;
}

// True if a window belongs to the app: its title is the app's name or ends
// with " - name", or it runs the app's program.
function belongs(window, app) {
  const title = clean(window.title);
  const label = clean(app.label);
  if (label.length >= 3) {
    if (title === label) return true;
    for (const sep of [" - ", " – ", " — ", " | "])
      if (title.endsWith(sep + label)) return true;
  }
  const exe = path.win32
    .basename(window.exe || "")
    .toLowerCase()
    .replace(/\.exe$/, "");
  return !!exe && programs(app).has(exe);
}

// op: close | minimize | maximize | restore | focus | find (count only). app: a catalogue entry
// ({ label, run?, appId?, link? }) or "active" for the window in front.
// Returns the number of windows changed. Every target is found before the
// first one changes.
function control(op, app, { list = topWindows, act = apply } = {}) {
  if (
    !["close", "minimize", "maximize", "restore", "focus", "find"].includes(op)
  )
    throw Error("Unknown window action " + op);
  let targets;
  if (app === "active") {
    const front = load().foreground();
    const all = list();
    const key = load().koffi.address(front);
    targets = all.filter((w) => load().koffi.address(w.hwnd) === key);
  } else targets = list().filter((w) => belongs(w, app));
  if (op === "find") return targets.length;
  if (op === "focus") targets = targets.slice(0, 1);
  for (const w of targets) act(op, w.hwnd);
  return targets.length;
}

// The program file of the window in front, or "" (none, or SidPilot's own).
function frontProgram() {
  const a = load();
  const hwnd = a.foreground();
  if (!hwnd) return "";
  const pid = [0];
  a.pid(hwnd, pid);
  if (!pid[0] || pid[0] === process.pid) return "";
  return exeOf(a, pid[0]);
}

// Minimise every ordinary window (show the desktop).
function minimizeAll({ list = topWindows, act = apply } = {}) {
  const targets = list();
  for (const w of targets) act("minimize", w.hwnd);
  return targets.length;
}

function apply(op, hwnd) {
  const a = load();
  if (op === "close") a.post(hwnd, WM_CLOSE, 0, 0);
  else if (op === "focus") {
    if (a.iconic(hwnd)) a.show(hwnd, SW.restore);
    // Windows only lets the app in front hand over the focus, so share its
    // input queue for the moment of the switch. No keys are sent.
    const mine = a.thread();
    const theirs = a.pid(a.foreground(), [0]);
    const joined = theirs && theirs !== mine && a.attach(mine, theirs, true);
    try {
      a.toTop(hwnd);
      a.front(hwnd);
    } finally {
      if (joined) a.attach(mine, theirs, false);
    }
  } else a.show(hwnd, SW[op]);
}

module.exports = {
  control,
  minimizeAll,
  belongs,
  programs,
  topWindows,
  frontProgram,
};
