const path = require("node:path");
const {
  BrowserWindow,
  ipcMain,
  globalShortcut,
  screen,
  nativeImage,
} = require("electron");

// Compare the same patch of the proposed and current view. This catches a
// moving target even when the app offers no usable accessibility metadata.
function region(frame, step, marker) {
  const image = nativeImage.createFromDataURL(frame);
  const { width, height } = image.getSize();
  if (!width || !height) throw Error("Cannot check the current screen.");
  if (!step.action.includes("click") && step.action !== "drag") return image;
  const w = Math.min(240, width),
    h = Math.min(108, height);
  const x = Math.min(
    width - w,
    Math.max(0, Math.round((step.x * width) / 1000 - w / 2)),
  );
  const y = Math.min(
    height - h,
    Math.max(0, Math.round((step.y * height) / 1000 - h / 2)),
  );
  if (marker) {
    marker.x = Math.min(width - 1, Math.round((step.x * width) / 1000)) - x;
    marker.y = Math.min(height - 1, Math.round((step.y * height) / 1000)) - y;
  }
  return image.crop({ x, y, width: w, height: h });
}
function patchMatches(old, current, step) {
  if (!old || !current) return false;
  if (old === current) return !nativeImage.createFromDataURL(old).isEmpty();
  const a = region(old, step),
    b = region(current, step);
  const size = a.getSize(),
    other = b.getSize();
  if (size.width !== other.width || size.height !== other.height) return false;
  const first = a.toBitmap(),
    second = b.toBitmap();
  if (!first.length || first.length !== second.length) return false;
  // Ignore small JPEG fluctuations and a blinking caret, not a new button.
  let different = 0;
  const limit = Math.min(320, Math.ceil((first.length / 4) * 0.003));
  for (let i = 0; i < first.length; i += 4) {
    if (
      Math.abs(first[i] - second[i]) +
        Math.abs(first[i + 1] - second[i + 1]) +
        Math.abs(first[i + 2] - second[i + 2]) >
        84 &&
      ++different > limit
    )
      return false;
  }
  return true;
}

let pending,
  counter = 0;
const shortcut = "CommandOrControl+Shift+Enter";
function approve(
  { step, item, frame, signal },
  tr,
  {
    locale = "en",
    display,
    displays,
    globalKeys = true,
    onShortcut,
    onVisible,
  } = {},
) {
  if (signal.aborted || pending) return Promise.resolve(false);
  const click = step.action.includes("click") || step.action === "drag";
  const details =
    step.action === "drag"
      ? tr("From {from} to {to}", {
          from: Math.round(step.x / 10) + "%, " + Math.round(step.y / 10) + "%",
          to: Math.round(step.x2 / 10) + "%, " + Math.round(step.y2 / 10) + "%",
        })
      : click
        ? (item?.number ? "#" + item.number + " · " : "") +
          (item ? item.name + " · " : "") +
          Math.round(step.x / 10) +
          "%, " +
          Math.round(step.y / 10) +
          "%"
        : step.action === "record"
          ? step.seconds + " s"
          : step.action === "copy_region"
            ? tr("Replace the clipboard with a screenshot")
            : step.text;
  const action = tr(
    {
      click: "Click",
      double_click: "Double-click",
      right_click: "Right-click",
      drag: "Drag",
      record: "Record screen",
      copy_region: "Copy screenshot",
      press: "Press keys",
      type: "Type text",
    }[step.action],
  );
  const marker = click ? {} : null;
  let picture = click ? region(frame, step, marker).toDataURL() : null;
  if (step.action === "copy_region") {
    const image = region(frame, step),
      { width, height } = image.getSize();
    picture = image
      .crop({
        x: Math.floor((width * step.x) / 1000),
        y: Math.floor((height * step.y) / 1000),
        width: Math.max(1, Math.floor((width * step.w) / 1000)),
        height: Math.max(1, Math.floor((height * step.h) / 1000)),
      })
      .resize(
        width * step.w > height * step.h ? { width: 320 } : { height: 180 },
      )
      .toDataURL();
  }
  return present(
    { action, details, picture, marker, title: tr("Review this action") },
    signal,
    tr,
    {
      locale,
      display,
      displays,
      globalKeys,
      onShortcut,
      onVisible,
    },
  ).then((answer) => answer.allow);
}
// Ask before SidPilot first sends input to an app in a task. "Remember" is
// offered only for an app Windows can name. The shortcut allows once.
function askApp({ label, remember, signal }, tr, options = {}) {
  if (signal.aborted || pending)
    return Promise.resolve({ allow: false, remember: false });
  return present(
    {
      action: tr("Allow SidPilot to control {app}?", { app: label }),
      details: tr("SidPilot asks before it first clicks or types in an app."),
      picture: null,
      marker: null,
      title: tr("New app"),
      allowLabel: tr("Allow"),
      remember: remember ? tr("Remember for this app") : "",
    },
    signal,
    tr,
    options,
  ).then(({ allow, remember: keep }) => ({
    allow,
    remember: allow && !!remember && keep,
  }));
}
function present(
  data,
  signal,
  tr,
  {
    locale = "en",
    display,
    displays,
    globalKeys = true,
    onShortcut,
    onVisible,
  } = {},
) {
  return new Promise((resolve) => {
    // With several screens the person may be looking at any of them, so the
    // same proposal opens on each one. Any shown panel answers for all.
    const screens = displays?.length
      ? displays
      : [display || screen.getPrimaryDisplay()];
    const panels = screens.map(({ workArea: { x, y, width, height } }) => {
      const panel = new BrowserWindow({
        focusable: false,
        frame: false,
        resizable: false,
        show: false,
        skipTaskbar: true,
        alwaysOnTop: true,
        width: 398,
        height: 284,
        x: Math.round(x + width / 2 - 199),
        y: Math.round(y + height / 2 - 142),
        backgroundColor: "#151b28",
        webPreferences: {
          sandbox: true,
          contextIsolation: true,
          // The hidden panel must decode the preview before it can be shown.
          backgroundThrottling: false,
          preload: path.join(__dirname, "review-preload.js"),
        },
      });
      return panel;
    });
    const token = {};
    const shown = new Set();
    const own = (event) =>
      panels.find(
        (panel) =>
          !panel.isDestroyed() &&
          event.sender === panel.webContents &&
          event.senderFrame === panel.webContents.mainFrame,
      );
    // Only a panel the person could read can allow the action.
    const respond = (event, allow, remember) => {
      const panel = own(event);
      if (panel) finish(allow === true && shown.has(panel), remember === true);
    };
    const binding =
      process.platform === "darwin" ? "⌘ ⇧ ↵" : "Ctrl + Shift + Enter";
    const painted = (event) => {
      const panel = own(event);
      if (!panel || shown.has(panel) || pending !== token) return;
      if (!ready) {
        ready = true;
        onVisible?.(true);
        registered =
          globalKeys &&
          globalShortcut.register(shortcut, () => {
            if (pending !== token || signal.aborted) return;
            onShortcut?.();
            finish(true);
          });
        if (registered)
          for (const other of shown) other.webContents.send("binding", binding);
      }
      panel.showInactive();
      // On Windows the "floating" level didn't keep the panel above other
      // windows, so nobody saw it. Use the island's level, re-applied on show.
      panel.setAlwaysOnTop(true, "screen-saver");
      shown.add(panel);
      if (registered) panel.webContents.send("binding", binding);
    };
    let registered = false,
      ready = false;
    const finish = (answer = false, remember = false) => {
      if (pending !== token) return;
      pending = null;
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
      ipcMain.off("sidpilot:review", respond);
      ipcMain.off("sidpilot:painted", painted);
      if (registered) globalShortcut.unregister(shortcut);
      for (const panel of panels) if (!panel.isDestroyed()) panel.destroy();
      if (ready) onVisible?.(false);
      const allow = answer && ready && !signal.aborted;
      resolve({ allow, remember: allow && remember });
    };
    const cancel = () => finish(false);
    pending = token;
    counter++;
    const timer = setTimeout(cancel, 24000);
    signal.addEventListener("abort", cancel, { once: true });
    ipcMain.on("sidpilot:review", respond);
    ipcMain.on("sidpilot:painted", painted);
    for (const panel of panels) {
      panel.webContents.once("preload-error", cancel);
      panel.on("closed", cancel);
      panel.webContents.once("render-process-gone", cancel);
      panel.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
      panel.webContents.on("will-navigate", (e) => e.preventDefault());
      panel.setContentProtection(true);
      panel.setAlwaysOnTop(true, "screen-saver");
      panel.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
      panel
        .loadFile(path.join(__dirname, "review.html"))
        .then(() => {
          if (pending !== token) return;
          panel.webContents.send("proposal", {
            locale,
            action: data.action,
            details: data.details,
            picture: data.picture,
            marker: data.marker,
            remember: data.remember ?? "",
            shortcut: "",
            title: data.title,
            cancel: tr("Cancel"),
            allow: data.allowLabel ?? tr("Allow once"),
            note: globalKeys
              ? tr("Check the active app before continuing. Esc cancels.")
              : tr("Check the active app before continuing."),
          });
        })
        .catch(cancel);
    }
  });
}
module.exports = {
  approve,
  askApp,
  patchMatches,
  reviewing: () => !!pending,
  reviewCount: () => counter,
};
