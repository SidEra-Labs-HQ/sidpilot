// Bind once. No shell or helper process on the input path.
const ffi = require("koffi");
const {
  windowsTyping,
  waitForApprovalRelease,
  waitForEnterRelease,
} = require("./input-guard");
const { normalizeShortcut } = require("./commands");
const mac = process.platform === "darwin";
const keys = {
  enter: [36, 13],
  tab: [48, 9],
  space: [49, 32],
  escape: [53, 27],
  backspace: [51, 8],
  delete: [117, 46],
  left: [123, 37],
  right: [124, 39],
  down: [125, 40],
  up: [126, 38],
  home: [115, 36],
  end: [119, 35],
  pageup: [116, 33],
  pagedown: [121, 34],
  primary: [55, 17],
  ctrl: [59, 17],
  shift: [56, 16],
  alt: [58, 18],
  meta: [55, 91],
  "-": [27, 189],
  "=": [24, 187],
  ",": [43, 188],
  ".": [47, 190],
  "/": [44, 191],
  "[": [33, 219],
  "]": [30, 221],
};
[
  0, 11, 8, 2, 14, 3, 5, 4, 34, 38, 40, 37, 46, 45, 31, 35, 12, 15, 1, 17, 32,
  9, 13, 7, 16, 6,
].forEach((code, i) => (keys[String.fromCharCode(97 + i)] = [code, 65 + i]));
[29, 18, 19, 20, 21, 23, 22, 26, 28, 25].forEach(
  (code, i) => (keys[i] = [code, 48 + i]),
);

function quartz() {
  const lib = ffi.load(
    "/System/Library/Frameworks/ApplicationServices.framework/ApplicationServices",
  );
  const point = ffi.struct("SkyPoint", { x: "double", y: "double" });
  const mouse = lib.func("CGEventCreateMouseEvent", "void *", [
    "void *",
    "int",
    point,
    "int",
  ]);
  const wheel = lib.func(
    "void *CGEventCreateScrollWheelEvent(void *, int, uint32_t, ...)",
  );
  const keyboard = lib.func(
    "void *CGEventCreateKeyboardEvent(void *, uint16_t, bool)",
  );
  const unicode = lib.func(
    "void CGEventKeyboardSetUnicodeString(void *, unsigned long, const void *)",
  );
  const flags = lib.func("void CGEventSetFlags(void *, uint64_t)");
  const field = lib.func(
    "void CGEventSetIntegerValueField(void *, int, int64_t)",
  );
  const post = lib.func("void CGEventPost(int, void *)");
  const release = lib.func("void CFRelease(void *)");
  const idle = lib.func(
    "double CGEventSourceSecondsSinceLastEventType(int, uint32_t)",
  );
  const emit = (e) => {
    post(0, e);
    release(e);
  };
  return {
    typing: () => idle(1, 10) < 0.032,
    move: (p) => emit(mouse(null, 5, p, 0)),
    click(p, button, count) {
      const right = button === "right";
      for (let i = 1; i <= count; i++)
        for (const type of right ? [3, 4] : [1, 2]) {
          const e = mouse(null, type, p, +right);
          field(e, 1, i);
          emit(e);
        }
    },
    scroll: (dy) => emit(wheel(null, 0, 1, "int", -dy)),
    // macOS needs "dragged" events while the button is down.
    button(down, p) {
      emit(mouse(null, down ? 1 : 2, p, 0));
    },
    drag: (p) => emit(mouse(null, 6, p, 0)),
    key(code, down, mask) {
      const e = keyboard(null, code, down);
      flags(e, mask);
      emit(e);
    },
    type(value) {
      for (const chunk of value.match(/.{1,12}/gsu) || []) {
        for (const down of [true, false]) {
          const e = keyboard(null, 0, down);
          flags(e, 0);
          unicode(e, chunk.length, Buffer.from(chunk, "utf16le"));
          emit(e);
        }
      }
    },
  };
}
function windows() {
  const lib = ffi.load("user32.dll");
  const move = lib.func("int SetCursorPos(int, int)");
  const mouse = lib.func(
    "void mouse_event(uint32_t, uint32_t, uint32_t, uint32_t, uintptr_t)",
  );
  const send = lib.func("uint32_t SendInput(uint32_t, const void *, int)");
  const active = lib.func("void *GetForegroundWindow()");
  const focus = lib.func("int SetForegroundWindow(void *)");
  const held = lib.func("int16_t GetAsyncKeyState(int)");
  const className = lib.func(
    "int GetClassNameW(void *, _Out_ uint16_t *, int)",
  );
  // Top-level windows, so "open Notepad" can bring back one already open.
  const nextWindow = lib.func(
    "void *FindWindowExW(void *, void *, void *, void *)",
  );
  const visible = lib.func("int IsWindowVisible(void *)");
  const minimized = lib.func("int IsIconic(void *)");
  const owner = lib.func("void *GetWindow(void *, uint32_t)");
  const style = lib.func("intptr_t GetWindowLongPtrW(void *, int)");
  const titleOf = lib.func("int GetWindowTextW(void *, _Out_ uint16_t *, int)");
  const pidOf = lib.func(
    "uint32_t GetWindowThreadProcessId(void *, _Out_ uint32_t *)",
  );
  const showWindow = lib.func("int ShowWindow(void *, int)");
  // The app under a click, for per-app permission.
  // POINT is 8 bytes, passed by value in one register on x64: y high, x low.
  const fromPoint = lib.func("void *WindowFromPoint(int64_t)");
  const ancestor = lib.func("void *GetAncestor(void *, uint32_t)");
  const coreClass = Buffer.from("Windows.UI.Core.CoreWindow\0", "utf16le");
  const kernel = ffi.load("kernel32.dll");
  const openProcess = kernel.func("void *OpenProcess(uint32_t, int, uint32_t)");
  const closeHandle = kernel.func("int CloseHandle(void *)");
  const imageName = kernel.func(
    "int QueryFullProcessImageNameW(void *, uint32_t, _Out_ uint16_t *, _Inout_ uint32_t *)",
  );
  const dwm = ffi.load("dwmapi.dll");
  const dwmAttribute = dwm.func(
    "int DwmGetWindowAttribute(void *, uint32_t, _Out_ int *, uint32_t)",
  );
  // The visible frame, without the invisible resize border.
  const dwmBuffer = dwm.func("DwmGetWindowAttribute", "int", [
    "void *",
    "uint32_t",
    "void *",
    "uint32_t",
  ]);
  const text = (read, window, size = 256) => {
    const b = Buffer.alloc(size * 2);
    const n = read(window, b, size);
    return b.toString("utf16le", 0, Math.max(0, n) * 2);
  };
  function processFile(pid) {
    // Limited query rights work for other users' and elevated processes too.
    const handle = openProcess(0x1000, 0, pid);
    if (!handle) return "";
    try {
      const b = Buffer.alloc(1040);
      const size = [520];
      return imageName(handle, 0, b, size)
        ? b.toString("utf16le", 0, size[0] * 2)
        : "";
    } finally {
      closeHandle(handle);
    }
  }
  function listWindows() {
    const files = new Map();
    const list = [];
    for (let w = nextWindow(null, null, null, null); w;) {
      if (visible(w)) {
        const pid = [0];
        pidOf(w, pid);
        if (!files.has(pid[0])) files.set(pid[0], processFile(pid[0]));
        const cloaked = [0];
        dwmAttribute(w, 14, cloaked, 4);
        list.push({
          handle: w,
          exe: files.get(pid[0]),
          title: text(titleOf, w),
          className: text(className, w),
          minimized: !!minimized(w),
          cloaked: cloaked[0] !== 0,
          owned: !!owner(w, 4),
          tool: (Number(style(w, -20)) & 0x80) !== 0,
        });
      }
      w = nextWindow(null, w, null, null);
    }
    return list;
  }
  // The program behind a window. Store apps draw inside
  // ApplicationFrameHost, so name the app's own process instead.
  function windowFile(window) {
    if (!window) return "";
    const pid = [0];
    pidOf(window, pid);
    let file = processFile(pid[0]);
    if (/[\\/]applicationframehost\.exe$/i.test(file)) {
      const core = nextWindow(window, null, coreClass, null);
      if (core) {
        const inner = [0];
        pidOf(core, inner);
        file = processFile(inner[0]) || file;
      }
    }
    return file;
  }
  // A window's visible frame in physical pixels, or null.
  function windowRect(window) {
    if (!window) return null;
    const b = Buffer.alloc(16);
    if (dwmBuffer(window, 9, b, 16) !== 0) return null;
    const [left, top, right, bottom] = [0, 4, 8, 12].map((i) =>
      b.readInt32LE(i),
    );
    return { x: left, y: top, width: right - left, height: bottom - top };
  }
  // The top-level window at a physical screen point.
  function windowAt({ x, y }) {
    const packed = BigInt.asIntN(
      64,
      (BigInt(Math.round(y)) << 32n) | (BigInt(Math.round(x)) & 0xffffffffn),
    );
    const w = fromPoint(packed);
    return w ? ancestor(w, 2) : null;
  }
  function restoreWindow(window) {
    if (minimized(window)) showWindow(window, 9);
    focus(window);
    return active() === window;
  }
  // Page Up through the arrows and Delete share scan codes with the keypad.
  // Without the extended flag, Num Lock makes Windows release Shift around them.
  const extended = new Set([33, 34, 35, 36, 37, 38, 39, 40, 46]);
  function key(code, down, unicode = false) {
    const b = Buffer.alloc(40);
    b.writeUInt32LE(1);
    b.writeUInt16LE(code, unicode ? 10 : 8);
    b.writeUInt32LE(
      (unicode ? 4 : extended.has(code) ? 1 : 0) | (down ? 0 : 2),
      12,
    );
    if (!send(1, b, 40)) throw Error("Windows blocked input to this window.");
  }
  return {
    active,
    focus,
    listWindows,
    restoreWindow,
    windowFile,
    windowAt,
    windowRect,
    // The window class name, e.g. to confirm the Start menu is in front.
    windowClass(window) {
      const b = Buffer.alloc(512);
      const n = window ? className(window, b, 256) : 0;
      return b.toString("utf16le", 0, n * 2);
    },
    typing: () => windowsTyping(held),
    enterHeld: () => held(13) < 0,
    // Push-to-talk polls one key; media keys go through SendInput as
    // extended virtual keys, the same as a keyboard's own media buttons.
    keyHeld: (code) => held(code) < 0,
    mediaKey: (code) => {
      for (const down of [true, false]) {
        const b = Buffer.alloc(40);
        b.writeUInt32LE(1);
        b.writeUInt16LE(code, 8);
        b.writeUInt32LE(1 | (down ? 0 : 2), 12);
        if (!send(1, b, 40)) throw Error("Windows blocked the media key.");
      }
    },
    waitForApprovalRelease: (options) => waitForApprovalRelease(held, options),
    waitForEnterRelease: (options) => waitForEnterRelease(held, options),
    move: (p) => {
      if (!move(p.x, p.y)) throw Error("Windows could not move the pointer.");
    },
    click(p, button, count) {
      const flag = button === "right" ? 8 : 2;
      for (let i = 0; i < count; i++) {
        mouse(flag, 0, 0, 0, 0);
        mouse(flag * 2, 0, 0, 0, 0);
      }
    },
    scroll: (dy) => mouse(2048, 0, 0, -dy >>> 0, 0),
    // Left button held for a drag; the pointer moves with move().
    button: (down) => mouse(down ? 2 : 4, 0, 0, 0, 0),
    key: (code, down) => key(code, down),
    type(value) {
      for (let i = 0; i < value.length; i++)
        for (const down of [true, false]) key(value.charCodeAt(i), down, true);
    },
  };
}
const driver = mac ? quartz() : windows();
driver.press = (value) => {
  const chord = normalizeShortcut(value).split("+");
  const modifiers = {
    primary: 1 << 20,
    meta: 1 << 20,
    shift: 1 << 17,
    ctrl: 1 << 18,
    alt: 1 << 19,
  };
  if (
    chord.length > 5 ||
    chord.some(
      (k, i) =>
        !Object.hasOwn(keys, k) ||
        (i < chord.length - 1 && !Object.hasOwn(modifiers, k)),
    )
  )
    throw Error("Unsupported shortcut");
  let mask = 0;
  const held = [];
  try {
    for (const k of chord) {
      mask |= modifiers[k] || 0;
      driver.key(keys[k][mac ? 0 : 1], true, mask);
      held.unshift(k);
    }
  } finally {
    for (const k of held) {
      mask &= ~(modifiers[k] || 0);
      driver.key(keys[k][mac ? 0 : 1], false, mask);
    }
  }
};
module.exports = driver;
