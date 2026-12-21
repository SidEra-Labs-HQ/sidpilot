// Main-process side of the island and the fast assistant: the island
// window, push-to-talk on Ctrl+Alt, and the assistant with its widgets.
// main.js calls start() once and hands over a few hooks.
const path = require("node:path");
const { spawn, execFile } = require("node:child_process");
const { Catalog, startMenu } = require("./assistant/catalog");
const { Widgets } = require("./assistant/widgets");
const { Actions } = require("./assistant/actions");
const { findVideo } = require("./assistant/youtube");
const { Brain } = require("./assistant/brain");
const { Assistant } = require("./assistant");
const { Researcher, localAsk } = require("./assistant/research");
const { summarize, readers } = require("./assistant/summarize");
const { nowPlaying } = require("./assistant/now-playing");
const { startSearch } = require("./start-search");
const windowControl = require("./window-control");
const { existsSync, mkdirSync, writeFileSync } = require("node:fs");
const { browserOfExe, browserPaths } = require("./assistant/browser");

// Hold Ctrl and Alt together to talk (virtual-key codes for either side).
const CTRL = 0x11;
const ALT = 0x12;
const windowsSpeech = require("./windows-speech");
// SIDPILOT_DEBUG=1 prints what push-to-talk heard and did to stderr.
const debug =
  process.env.SIDPILOT_DEBUG === "1"
    ? (...a) => console.error("[speech]", ...a)
    : () => {};
// Room for the wide reading view; the window lets clicks through outside
// the island itself.
const width = 460;
const height = 620;

function launchExe(exe, args = []) {
  return new Promise((resolve, reject) => {
    // No shell: the name is one of the fixed catalogue entries.
    const child = spawn(exe, args, {
      detached: true,
      stdio: "ignore",
      windowsHide: false,
    });
    child.once("error", (e) =>
      reject(
        Error(e.code === "ENOENT" ? `${exe} isn't installed.` : e.message),
      ),
    );
    child.once("spawn", () => {
      child.unref();
      resolve();
    });
  });
}

function start({
  electron,
  driver,
  userData,
  primary,
  openWindowsApp,
  windowsApps = [],
  onPushToTalk,
  // Words heard with the built-in Windows recognizer (see windows-speech.js).
  onSpeech = null,
  onOpen = () => {},
  onAsk = () => {},
  onSettings = () => {},
  ownCommand = () => false,
  // Replace (true) or Cancel (false) on a voice edit's preview.
  onEdit = () => {},
  smallModel = {},
}) {
  const { BrowserWindow, ipcMain, shell, app } = electron;
  const baseUrl =
    smallModel.baseUrl ||
    process.env.SIDPILOT_SMALL_BASE_URL ||
    "http://127.0.0.1:8092/v1";
  const model =
    smallModel.model || process.env.SIDPILOT_SMALL_MODEL || "qwen3.5-2b";
  let installed = {};
  try {
    installed = startMenu();
  } catch {
    // Start-menu apps are a bonus; the fixed list still works.
  }
  const catalog = new Catalog({ installed });
  // Installed Start-menu apps (name and Start ID), Store apps included. A
  // fixed command with no input; errors are ignored. Read again when a name
  // isn't found, so apps installed since SidPilot started are found too.
  let readAt = 0;
  const readStartApps = () =>
    process.platform !== "win32"
      ? Promise.resolve()
      : new Promise((resolve) => {
          readAt = Date.now();
          execFile(
            "powershell.exe",
            [
              "-NoProfile",
              "-NonInteractive",
              "-Command",
              "Get-StartApps | ForEach-Object { $_.Name + [char]9 + $_.AppID }",
            ],
            { windowsHide: true, timeout: 15000 },
            (error, stdout) => {
              if (!error) {
                try {
                  installed = startMenu();
                } catch {}
                catalog.setInstalled?.(installed);
                catalog.setStartApps(
                  String(stdout)
                    .split(/\r?\n/)
                    .map((line) => line.split("\t"))
                    .map(([name, appId]) => ({ name, appId })),
                );
              }
              resolve();
            },
          );
        });
  readStartApps();
  const widgets = new Widgets({ file: path.join(userData, "island.json") });
  const ask = localAsk({ baseUrl, model });
  const researcher = new Researcher({
    ask,
    pages: 4,
  });
  const actions = new Actions({
    widgets,
    openExternal: (url) => shell.openExternal(url),
    findVideo: (query, options) => findVideo(query, options),
    // An installed app by its Start menu ID, the way Start itself opens it.
    // The ID comes from Get-StartApps (see catalog.setStartApps); one
    // argument to Explorer, no shell.
    openAppId:
      process.platform === "win32"
        ? (appId) => launchExe("explorer.exe", ["shell:AppsFolder\\" + appId])
        : null,
    // Close, minimise, maximise, restore or switch to an app's windows.
    windows:
      process.platform === "win32"
        ? async (op, target) =>
            op === "minimizeAll"
              ? windowControl.minimizeAll()
              : windowControl.control(op, target)
        : null,
    startSearch:
      process.platform === "win32" && driver.windowClass
        ? (name, { signal } = {}) => startSearch(name, { driver, signal })
        : null,
    openPath: async (p) => {
      const error = await shell.openPath(p);
      if (error) throw Error(error);
    },
    showItemInFolder: async (p) => shell.showItemInFolder(p),
    launch: async (run, id) =>
      process.platform === "win32" && windowsApps.includes(id)
        ? openWindowsApp(id)
        : launchExe(run),
    pressVk: async (code) => {
      if (!driver.mediaKey) throw Error("Media keys work on Windows only.");
      driver.mediaKey(code);
    },
    // Tab keys, only ever for the browser in front (actions.js checks).
    press:
      process.platform === "win32" && driver.press
        ? async (keys) => driver.press(keys)
        : null,
    frontBrowser:
      process.platform === "win32"
        ? async () => browserOfExe(windowControl.frontProgram())
        : null,
    // A fixed https URL as the one argument to the browser's own program,
    // found in its usual install folders. No shell.
    openIn:
      process.platform === "win32"
        ? async (key, url) => {
            const exe = browserPaths(key).find((p) => existsSync(p));
            if (!exe) throw Error("That browser isn't installed here.");
            await launchExe(exe, [url]);
          }
        : null,
    // The whole primary screen as a PNG in Pictures\Screenshots. The island
    // is hidden from captures, so it isn't in the picture.
    screenshot: async () => {
      const { desktopCapturer, screen, clipboard } = electron;
      const d = screen.getPrimaryDisplay();
      const size = {
        width: Math.round(d.size.width * d.scaleFactor),
        height: Math.round(d.size.height * d.scaleFactor),
      };
      const sources = await desktopCapturer.getSources({
        types: ["screen"],
        thumbnailSize: size,
      });
      const source =
        sources.find((s) => s.display_id === String(d.id)) || sources[0];
      if (!source || source.thumbnail.isEmpty())
        throw Error("Couldn't capture the screen.");
      const dir = path.join(app.getPath("pictures"), "Screenshots");
      mkdirSync(dir, { recursive: true });
      const stamp = new Date()
        .toISOString()
        .replace(/[:T]/g, "-")
        .replace(/\..+$/, "");
      const file = path.join(dir, `SidPilot ${stamp}.png`);
      writeFileSync(file, source.thumbnail.toPNG());
      // Like the bar's own "screenshot" command, it's also on the clipboard.
      clipboard?.writeImage(source.thumbnail);
      return file;
    },
    research: (topic, options) => researcher.run(topic, options),
    // The text of the document in front: select all and copy, only in a
    // browser, PDF reader or document editor, checked before each key. The
    // clipboard is put back afterwards.
    readScreen:
      process.platform === "win32" && driver.press
        ? async ({ signal } = {}) => {
            const { clipboard } = electron;
            const front = () =>
              path.basename(windowControl.frontProgram() || "").toLowerCase();
            // Typed in SidPilot's bar, the document gets focus back a moment
            // after the bar closes.
            let exe = front();
            for (let i = 0; i < 10 && !readers.has(exe); i++) {
              if (signal?.aborted) throw Error("Stopped.");
              await new Promise((r) => setTimeout(r, 200));
              exe = front();
            }
            if (!readers.has(exe))
              throw Error(
                "Bring the PDF, page or document to the front first.",
              );
            const check = () => {
              if (signal?.aborted) throw Error("Stopped.");
              if (front() !== exe)
                throw Error("The window changed. Nothing more was pressed.");
            };
            const image = clipboard
              .availableFormats()
              .some((f) => f.startsWith("image/"))
              ? clipboard.readImage()
              : null;
            const before = clipboard.readText();
            const pause = (ms) => new Promise((r) => setTimeout(r, ms));
            let text = "";
            try {
              clipboard.clear();
              check();
              driver.press("primary+a");
              await pause(200);
              check();
              driver.press("primary+c");
              for (let i = 0; i < 20 && !text; i++) {
                await pause(150);
                text = clipboard.readText();
              }
            } finally {
              if (image && !image.isEmpty()) clipboard.writeImage(image);
              else if (before) clipboard.writeText(before);
              else clipboard.clear();
            }
            return text;
          }
        : null,
    summarize: (text, options) => summarize(text, { ask, ...options }),
    // A long summary as a text file in Documents\SidPilot, opened in
    // Notepad (one file argument, no shell).
    showNotes:
      process.platform === "win32"
        ? async (text) => {
            const dir = path.join(app.getPath("documents"), "SidPilot");
            mkdirSync(dir, { recursive: true });
            const stamp = new Date()
              .toISOString()
              .replace(/[:T]/g, "-")
              .replace(/\..+$/, "");
            const file = path.join(dir, `Summary ${stamp}.txt`);
            writeFileSync(file, text.replace(/\r?\n/g, "\r\n"), "utf8");
            const notepad = path.join(
              process.env.SystemRoot || "C:\\Windows",
              "System32",
              "notepad.exe",
            );
            await launchExe(notepad, [file]);
            return file;
          }
        : null,
    firstResult: async (query, { signal } = {}) =>
      (
        await researcher.links(query, signal ?? new AbortController().signal)
      )[0],
    fileRoots: [
      "documents",
      "desktop",
      "downloads",
      "pictures",
      "music",
      "videos",
    ]
      .map((name) => {
        try {
          return app.getPath(name);
        } catch {
          return null;
        }
      })
      .filter(Boolean),
  });
  const brain = new Brain({ catalog, baseUrl, model });
  const assistant = new Assistant({ catalog, actions, brain, ownCommand });

  // ----- the window
  const area = primary().bounds;
  const win = new BrowserWindow({
    width,
    height,
    x: Math.round(area.x + area.width / 2 - width / 2),
    y: area.y,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    focusable: false,
    skipTaskbar: true,
    hasShadow: false,
    alwaysOnTop: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "island-preload.js"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  // With display scaling Windows may round the width up (340 becomes 345
  // at 125%); centre on the width the window really got.
  const centre = () => {
    const b = win.getBounds();
    const x = Math.round(area.x + (area.width - b.width) / 2);
    if (b.x !== x || b.y !== area.y) win.setPosition(x, area.y);
  };
  centre();
  win.setAlwaysOnTop(true, "screen-saver");
  // Hidden from screenshots and screen sharing, so SidPilot never sees or
  // sends its own island to a model.
  win.setContentProtection(true);
  win.setIgnoreMouseEvents(true, { forward: true });
  win.loadFile(path.join(__dirname, "island.html"));
  win.once("ready-to-show", () => win.showInactive());
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));

  let stateSeq = 0;
  let alertTimer = null;
  const send = (data) => {
    if (data.state) {
      stateSeq++;
      clearTimeout(alertTimer);
    }
    if (!win.isDestroyed()) win.webContents.send("island:update", data);
  };
  // Mouse clicks reach the island only while the pointer is over its open
  // panel; everywhere else (and whenever the panel is hidden) they pass
  // through to the desktop.
  const passThrough = (pass) => {
    if (!win.isDestroyed()) win.setIgnoreMouseEvents(pass, { forward: true });
  };
  win.webContents.on("render-process-gone", () => passThrough(true));
  widgets.on("change", (snapshot) => send({ widgets: snapshot }));
  // A timer or reminder going off: the sphere speaks for a moment, then
  // rests, unless something else changed the state meanwhile.
  widgets.on("alert", () => {
    send({ state: "speaking" });
    const mine = stateSeq;
    alertTimer = setTimeout(() => {
      if (stateSeq === mine) send({ state: "idle" });
    }, 2500);
  });

  // ----- typing: the island takes keyboard focus only while its text field
  // is open (Ctrl+Space or a click on the S), and gives it back on submit,
  // Escape or a click elsewhere.
  let typing = false;
  function closeInput() {
    if (!typing) return;
    typing = false;
    if (!win.isDestroyed()) {
      win.setFocusable(false);
      win.blur();
      send({ input: false });
    }
  }
  function openInput() {
    if (win.isDestroyed()) return;
    typing = true;
    win.setFocusable(true);
    win.showInactive();
    win.focus();
    send({ input: true });
  }
  win.on("blur", closeInput);

  ipcMain.on("island:action", (event, data) => {
    if (event.sender !== win.webContents || !data || typeof data !== "object")
      return;
    if (data.type === "pointer") passThrough(data.inside !== true);
    else if (data.type === "open") onOpen();
    else if (data.type === "close") closeInput();
    else if (data.type === "settings") {
      closeInput();
      onSettings();
    } else if (data.type === "ask") {
      // Only text typed into the focused island's own field.
      const text = typeof data.text === "string" ? data.text.trim() : "";
      if (!typing || !win.isFocused() || !text || text.length > 2000) return;
      closeInput();
      onAsk(text);
    } else if (data.type === "toggle" && typeof data.list === "string")
      widgets.toggleItem(data.list, data.index);
    else if (data.type === "dismissTimer" && Number.isInteger(data.id))
      widgets.dismissTimer(data.id);
    else if (data.type === "dismissAlert") widgets.dismissAlert();
    else if (data.type === "editApply" || data.type === "editCancel") {
      if (widgets.editPending) onEdit(data.type === "editApply");
    } else if (data.type === "copy") {
      const text = widgets.copyText();
      if (text) electron.clipboard?.writeText(text);
    } else if (
      data.type === "media" &&
      ["playpause", "next", "previous"].includes(data.key)
    )
      actions.media(data.key).then(refreshMusic, () => {});
  });

  // ----- now playing: one PowerShell read at a time, every 5 s while
  // something plays and every 20 s otherwise, so idle low-end machines
  // aren't starting a process every few seconds.
  let musicTimer = null;
  let musicBusy = false;
  let disposed = false;
  async function refreshMusic() {
    if (musicBusy || disposed) return;
    musicBusy = true;
    try {
      widgets.setPlaying(await nowPlaying());
    } catch {
      // Treat a failed read as "unknown" and try again later.
    } finally {
      musicBusy = false;
    }
  }
  function pollMusic() {
    refreshMusic().then(() => {
      if (disposed) return;
      musicTimer = setTimeout(pollMusic, widgets.playing ? 5000 : 20000);
    });
  }
  pollMusic();

  // ----- push-to-talk: hold Ctrl+Alt
  // With onSpeech, Windows' own recognizer stays loaded and only the
  // microphone opens on key down, so the words are ready on key up.
  const speech =
    onSpeech &&
    windowsSpeech.start({
      apps: catalog.appNames(),
      model: windowsSpeech.parakeet(),
      onPartial: () => send({ level: 0.7 }),
      onLevel: (level) => send({ level }),
      onError: (e) => {
        debug("error:", e);
        speechError = e;
      },
    });
  let speechError = "";
  speech?.ready.then((up) => debug(up ? "ready" : "not ready"));
  let held = false;
  let since = 0;
  const poll =
    driver.keyHeld &&
    setInterval(() => {
      const down = driver.keyHeld(CTRL) && driver.keyHeld(ALT);
      if (down && !held) {
        held = true;
        since = Date.now();
        send({ state: "listening" });
        speechError = "";
        debug(speech?.available() ? "listening" : "no helper: bar voice");
        if (speech?.available()) speech.listen();
        else onPushToTalk?.(true);
      } else if (!down && held) {
        held = false;
        // A tap shorter than a quarter second is a normal shortcut.
        const tap = Date.now() - since < 250;
        if (speech?.available()) {
          if (tap) {
            speech.cancel();
            send({ state: "idle" });
            return;
          }
          send({ state: "thinking" });
          speech.stop().then((text) => {
            if (disposed) return;
            debug("heard:", JSON.stringify(text), speechError || "");
            if (!text) {
              // A microphone or model error says what went wrong.
              widgets.say(
                speechError ? "Mic: " + speechError : "Didn't catch that",
              );
              send({ state: "idle" });
              return;
            }
            widgets.say("“" + text + "”");
            onSpeech(text);
          });
        } else onPushToTalk?.(false, tap);
      }
    }, 30);

  // Warm the small model, once it is up, so the first request is quick.
  Promise.resolve(smallModel.ready)
    .then((up) => up !== false && !disposed && brain.rewrite("open calculator"))
    .catch(() => {});

  let busy = null;
  return {
    window: win,
    openInput,
    closeInput,
    typing: () => typing,
    hasFocus: () => !win.isDestroyed() && win.isFocused(),
    // A status line from the full agent, shown in the island.
    say(text) {
      if (typeof text !== "string" || !text.trim()) return;
      if (text === widgets.message) return;
      widgets.say(text);
    },
    widgets,
    assistant,
    state: (state) => send({ state }),
    level: (level) => send({ level }),
    // Typed or spoken text: the message if the assistant handled it, null if
    // not, or { message, rest } when it did the start and the screen agent
    // should do the rest.
    async handle(text, signal) {
      busy?.abort();
      const controller = new AbortController();
      busy = controller;
      const abort = () => controller.abort();
      signal?.addEventListener("abort", abort, { once: true });
      let intent = await assistant.understand(text, {
        signal: controller.signal,
      });
      // Not in the Start menu we read: maybe just installed. Read it again.
      if (intent?.intent === "open.missing" && Date.now() - readAt > 10000) {
        await readStartApps();
        intent = await assistant.understand(text, {
          signal: controller.signal,
        });
      }
      if (controller.signal.aborted) return "Stopped";
      if (!intent) return null;
      send({ state: intent.intent === "research" ? "thinking" : "acting" });
      const { rest, ...run } = intent;
      try {
        const message = await actions.run(run, {
          signal: controller.signal,
        });
        send({ state: "idle" });
        // The rest goes on to the screen agent, which can see what this did.
        return rest ? { message, rest } : message;
      } catch (e) {
        // Stopped with Esc: stop() already said so.
        if (controller.signal.aborted) return "Stopped";
        send({ state: "error" });
        widgets.say(e.message);
        setTimeout(() => send({ state: "idle" }), 900);
        return e.message;
      } finally {
        signal?.removeEventListener("abort", abort);
      }
    },
    // Opens the first of these names that is installed in the Start menu,
    // through Start search. False if none is installed.
    async openFromStart(names) {
      const name = names.map((n) => catalog.startName(n)).find(Boolean);
      if (!name) return false;
      // By its Start ID when known, else typed into Start search.
      const appId = catalog.app(name, { fuzzy: false })?.appId;
      if (appId && actions.openAppId) await actions.openAppId(appId);
      else if (actions.startSearch) await actions.startSearch(name);
      else return false;
      return true;
    },
    stop() {
      const running = busy && !busy.signal.aborted;
      busy?.abort();
      busy = null;
      if (running) widgets.say("Stopped");
      send({ state: "idle" });
    },
    dispose() {
      disposed = true;
      clearInterval(poll);
      speech?.dispose();
      clearTimeout(musicTimer);
      clearTimeout(alertTimer);
      widgets.dispose();
      if (!win.isDestroyed()) win.destroy();
    },
  };
}

module.exports = { start, CTRL, ALT };
