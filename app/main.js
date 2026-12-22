const {
  app,
  BrowserWindow,
  globalShortcut,
  dialog,
  Notification,
  ipcMain,
  screen,
  desktopCapturer,
  session,
  systemPreferences,
  safeStorage,
  clipboard,
  ClipboardItem,
  nativeImage,
  shell,
  Menu,
  Tray,
} = require("electron");
// The request must survive failed session detection. Exit before registering
// provider handlers or loading saved auto-listen preferences on any fallback.
const waylandOnly = process.env.SIDPILOT_WAYLAND_LOCAL === "1";
const linux = process.platform === "linux";
const driver = linux ? require("./linux").linux() : require("./native");
const { wayland } = driver;
if (waylandOnly && !wayland) {
  console.error(
    "SIDPILOT_WAYLAND_LOCAL requires a niri or Sway Wayland session.",
  );
  return app.exit(1);
}

const fs = require("node:fs");
const path = require("node:path");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { setTimeout: delay } = require("node:timers/promises");
const {
  languageCatalog,
  languageCode,
  languageInstructions,
  whisperLanguage,
} = require("./languages");
const { LocalCommands, folders, programs, validate } = require("./commands");
const { windowsApps, openWindowsApp } = require("./windows-apps");
const islandMain = require("./island-main");
const smallModel = require("./small-model");
const localAi = require("./local-ai");
const { keepHidden } = require("./bar-guard");
const Live = require("./realtime");
const { Gemini } = require("./gemini");
const LocalVision = require("./local-vision");
const MiniCPM = require("./minicpm");
const { Vercel, CustomGateway, gatewayModels } = require("./vercel");
const { DeepSeek, deepseekModels } = require("./deepseek");
const { Nvidia, nvidiaModels } = require("./nvidia");
const {
  ready,
  discover,
  localSetup,
  endpoint,
  WhisperUnavailable,
} = require("./local-services");
const {
  load: loadMemories,
  save: saveMemories,
  add: addMemory,
  edit: editMemory,
  remove: removeMemory,
  toggle: toggleMemory,
  memoryCommand,
  forget: forgetMemory,
  promptMemories,
} = require("./memories");
const { Dictation } = require("./dictation");
const { VoiceEdit } = require("./voice-edit");
const { tts } = require("./tts");
const { makeMCP } = require("./mcp");
const { mcpRequest, runMcpRequest } = require("./mcp-route");
const { localAsk } = require("./assistant/research");
const { Subscription, Server } = require("./codex");
const { OpenRouter, catalog } = require("./openrouter");
const { TrustedRouter, trustedRouterModels } = require("./trustedrouter");
const {
  takeProviderEnvironment,
  availableKey,
  modelSettings,
  credentials,
  readKey,
  saveConfig,
  codexModels,
  liveModels,
  defaults,
  onboarded,
} = require("./providers");
const { Updates } = require("./updates");
const { permissions, requestMicrophone } = require("./permissions");
const { compact, BarBounds } = require("./bar-bounds");
const { Visibility, watchActiveWindow } = require("./visibility");
const { Guard, needsReview } = require("./controls/guard");
const { Numbers, numberCommand } = require("./controls/numbers");
const { platformAccess } = require("./controls/platform");
const { pointTarget, findLabel } = require("./controls/map");
const { closeLabelWorker } = require("./pointing");
const { isWorkflow, managesWorkflows, workflow } = require("./workflows");
const {
  approve,
  askApp,
  patchMatches,
  reviewing,
  reviewCount,
} = require("./controls/review");
const { AppAccess, appId, cleanApps } = require("./app-access");
const { ActionCue } = require("./action-cue");
const { paste } = require("./paste");
const { portalDisplay, portalSource } = require("./gnome");
const { Login, LOGIN_FLAG } = require("./login");
const {
  pointerMode,
  movedDuringAction,
  watchMovement,
  alignWindowsPointer,
  typeWindowsText,
  typingChunk,
} = require("./input-guard");
const { language, translate } = require("./i18n");
let locale = "en";
const tr = (text, values) => translate(locale, text, values);
const { TaskQueue, queuedText, correctionText } = require("./task-queue");
const { teachRequest, teachPrompt, teachCheck } = require("./teach");
const { actionSpeed, speedName, settle } = require("./action-speed");
const { findAppWindow } = require("./app-windows");
const { pickDisplay, currentDisplay, screenChoice } = require("./displays");
const {
  withoutName,
  customCommand,
  cleanCommands,
  cleanName,
} = require("./personal");
const { rememberRequest, rememberPlan } = require("./remember-task");
const { humanCheckRequest } = require("./injection");
const { workflowFile, saveWorkflow } = require("./workflows");
// The steps of the screen task in progress, and of the last one that
// finished, for "remember how you did that". Kept in memory only.
let taskLog = [];
let lastTask = null;
// The running screen task, so a correction can adjust it, and whether it is
// a teach request (drawing only, nothing clicked or typed).
let agent = null;
let teaching = false;
const tasks = new TaskQueue();
let visibility;
// Local-only mode: every request stays on this computer. The saved
// connection (and any cloud key) is ignored; screen requests go to the
// local vision model that SidPilot starts on 127.0.0.1. Built-in AI (see
// local-ai.js) turns this on once its files are installed.
let localModelsOnly = process.env.SIDPILOT_LOCAL_ONLY === "1";
const localVisionModel = process.env.SIDPILOT_VISION_MODEL || "qwen3.5-4b";
const provider = () =>
  localModelsOnly
    ? "custom"
    : config.provider || availableKey(config, providerEnv) || "chatgpt";
let auth;
async function account(login) {
  auth?.close("Sign-in cancelled.");
  const client = (auth = new Server());
  try {
    const list = async () =>
      codexModels((await client.request("model/list")).data);
    if (await client.account()) return await list();
    if (!login) return [];
    const { authUrl, loginId } = await client.request("account/login/start", {
      type: "chatgpt",
    });
    const url = new URL(authUrl);
    if (url.origin !== "https://auth.openai.com")
      throw Error("Unexpected sign-in location.");
    await new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(Error("Sign-in timed out. Try again.")),
        180000,
      );
      client.onError = (message) => {
        clearTimeout(timer);
        reject(Error(message));
      };
      client.onEvent = ({ method, params }) => {
        if (method !== "account/login/completed" || params.loginId !== loginId)
          return;
        clearTimeout(timer);
        if (params.success) resolve(true);
        else reject(Error("Sign-in was cancelled."));
      };
      shell.openExternal(authUrl).catch((e) => {
        clearTimeout(timer);
        reject(e);
      });
    });
    return await list();
  } finally {
    client.close();
    if (auth === client) auth = null;
  }
}
const localOnlyMessage = "Try scroll, screenshot, open or label.";
function setupHandler(name, fn) {
  if (!waylandOnly) ipcMain.handle(name, fn);
}
setupHandler("account", (_, login) => account(login));
const shortcuts = new LocalCommands();
// Keep overlay bounds and input transparency under XWayland. Hyprland handles
// actual input and capture, including native Wayland clients.
// GNOME does the same through its desktop portal.
const compositor = Boolean(driver.hypr || driver.gnome);
if (compositor) app.commandLine.appendSwitch("ozone-platform", "x11");
// Electron selects Wayland or X11 before running this file. Let the GNOME
// relaunch pass the original environment to SidPilot itself, once.
const relaunch =
  driver.gnome &&
  !process.argv.includes("--stop") &&
  !process.argv.some((arg) => arg.startsWith("--ozone-platform="));
const providerEnv = relaunch ? {} : takeProviderEnvironment(process.env);
const mac = process.platform === "darwin";
let bar,
  overlay,
  tray,
  live,
  voice = false,
  busy = false,
  epoch = 0,
  previous,
  escapeTime = 0,
  escapeTimer,
  idleTimer,
  clearMarks,
  stopActiveWatch;
let config = {},
  configPath,
  shortcut,
  barReady = false,
  startedAtLogin = false;
// The island and fast assistant (Windows): lists, timers, music, apps.
let island = null;
let smallServer = null;
let visionServer = null;
let dictation = null;
let voiceEdit = null;
let mcp = null;
// With the island, the bar is a hidden worker shown only for settings.
let settingsOpen = false;
const ui = (name, data) =>
  bar && !bar.isDestroyed() && bar.webContents.send("ui", name, data);
const status = (text) => {
  ui("status", text);
  island?.say(text);
};
// SidPilot's own windows have the keyboard: the person took over.
const appFocused = () =>
  (!!bar && !bar.isDestroyed() && bar.isFocused()) || !!island?.hasFocus();
const primary = () => screen.getPrimaryDisplay();
// The display being seen and controlled (Settings › Screen). Picked when a
// request starts; the primary display unless "the screen with the mouse".
let controlId = null;
const controlled = () =>
  currentDisplay(controlId, screen.getAllDisplays?.() ?? [], primary());
function chooseDisplay() {
  if (compositor || busy || voice) return;
  // The default: always the main screen, nothing to look up.
  if (screenChoice(config.screen) === "primary") {
    if (controlId === null) return;
    controlId = null;
    clearOverlay();
    ui("releaseDisplay");
    return;
  }
  const next = pickDisplay({
    choice: config.screen,
    displays: screen.getAllDisplays?.() ?? [],
    primary: primary(),
    cursor: screen.getCursorScreenPoint(),
  });
  if (next.id === controlled().id) return;
  controlId = next.id;
  // A capture of the old display must not be reused for the new one.
  clearOverlay();
  ui("releaseDisplay");
}
// On GNOME the person picks which display to share.
const shared = () => {
  if (!driver.gnome) return controlled();
  const display = portalDisplay(screen.getAllDisplays(), driver.portal.bounds);
  if (!display) throw Error("Can't verify the display selected in GNOME.");
  return display;
};
const apiKey = () =>
  localModelsOnly ? "" : readKey(provider(), config, safeStorage, providerEnv);
const guard = new Guard({
  access: platformAccess(),
  bounds: () => {
    if (
      compositor ||
      (mac && !systemPreferences.isTrustedAccessibilityClient(false))
    )
      return null;
    const display = controlled();
    if (mac) return display.bounds;
    if (linux && display.scaleFactor !== 1) return null;
    return linux
      ? display.bounds
      : screen.dipToScreenRect(null, display.bounds);
  },
  showLabel: mark,
  read: () => media("frame"),
  settleLimit: () => (agent ? actionSpeed(config).settle : 0),
  approve: async (proposal) => {
    let keyboard = false;
    const allowed = await approve(proposal, tr, {
      locale,
      display: shared(),
      // GNOME shares one chosen screen; elsewhere ask on every screen,
      // since the person may be looking at any of them.
      displays: driver.gnome ? undefined : screen.getAllDisplays?.(),
      globalKeys: !driver.gnome,
      onVisible: (visible) => {
        ui("review", visible);
        visibility.review(visible);
      },
      onShortcut: () => {
        keyboard = true;
      },
    });
    if (allowed && keyboard && driver.waitForApprovalRelease) {
      const origin = screen.getCursorScreenPoint();
      const window = driver.active();
      await driver.waitForApprovalRelease({
        signal: proposal.signal,
        interrupted: () =>
          bar.isDestroyed() ||
          appFocused() ||
          !window ||
          driver.active() !== window ||
          movedDuringAction(
            config.pointerMode,
            origin,
            screen.getCursorScreenPoint(),
          ),
      });
    }
    // The click on Allow belongs to the review. Subsequent input still pauses.
    if (allowed && driver.gnome && !proposal.signal.aborted)
      await driver.reviewed();
    return allowed;
  },
  reviewMode: () => config.reviewMode || "all",
  patchMatches,
});
// Border and pointer on the window SidPilot is about to use (Windows).
const cue = new ActionCue({
  BrowserWindow,
  enabled: () => process.platform === "win32" && config.actionCue !== false,
});
// Ask before the first input to each app in a task. Saved apps are listed
// in Settings, where they can be forgotten.
const appAccess = new AppAccess({
  remembered: () => config.appAccess ?? [],
  remember: (id) => {
    const next = {
      ...config,
      appAccess: cleanApps([...(config.appAccess ?? []), id]),
    };
    fs.writeFileSync(configPath, JSON.stringify(next), { mode: 0o600 });
    config = next;
  },
  ask: ({ label, remember, signal }) =>
    askApp({ label, remember, signal }, tr, {
      locale,
      display: shared(),
      displays: driver.gnome ? undefined : screen.getAllDisplays?.(),
      globalKeys: !driver.gnome,
      onVisible: (visible) => {
        ui("review", visible);
        visibility.review(visible);
      },
    }),
});
const numbers = new Numbers({
  guard,
  size: () => controlled().bounds,
  show: (points) => mark({ action: "numbers", points }),
  hide: clearOverlay,
  click: (step) => act([step]),
  expire: () => {
    if (!busy && !voice) globalShortcut.unregister("Escape");
    if (!busy) status(tr("Numbers hidden."));
  },
});
let numberedEpoch;
async function navigate(command) {
  shortcuts.reset();
  if (command === "show" && voice && !live?.speech?.recognize)
    return tr("Stop live sharing before showing numbers.");
  const token = (numberedEpoch = epoch);
  try {
    if (command === "show" || Number.isInteger(command)) visibility.park();
    return tr(await numbers.run(command));
  } finally {
    if (numberedEpoch === token) numberedEpoch = undefined;
  }
}
const permissionState = () =>
  permissions(
    process.platform,
    systemPreferences,
    driver.hypr,
    undefined,
    undefined,
    driver.gnome,
  );
const login = new Login({ app });
const updates = new Updates({
  tr,
  app,
  dialog,
  shell,
  Notification,
  busy: () => busy || voice,
  beforeRestart: () => stop(),
  progress: (text) => {
    tray?.setToolTip(text || (voice ? listeningTip() : "SidPilot"));
    ui("updateProgress", text);
  },
});
setupHandler("checkUpdates", () => updates.check());
// Like update checks, pointer tolerance is available without a provider.
setupHandler("pointerMode", (_, mode) => {
  if (mode !== pointerMode(mode)) throw Error("Unknown pointer tolerance.");
  const next = { ...config, pointerMode: mode };
  fs.writeFileSync(configPath, JSON.stringify(next), { mode: 0o600 });
  config = next;
});
// Settings can only forget a saved app, never add one: only the review
// panel's "Remember for this app" saves an app.
setupHandler("forgetApp", (_, id) => {
  const next = {
    ...config,
    appAccess: cleanApps(config.appAccess).filter((app) => app !== id),
  };
  fs.writeFileSync(configPath, JSON.stringify(next), { mode: 0o600 });
  config = next;
  return next.appAccess;
});
setupHandler("startAtLogin", (_, enabled) => {
  if (typeof enabled !== "boolean") throw Error("Choose on or off.");
  login.set(enabled);
  return login.enabled();
});
setupHandler("automaticUpdates", (_, enabled) => {
  const next = { ...config, automaticUpdates: enabled === true };
  fs.writeFileSync(configPath, JSON.stringify(next), { mode: 0o600 });
  config = next;
  updates.schedule(next.automaticUpdates);
});
function settings() {
  if (waylandOnly)
    return {
      wayland: true,
      locale,
      language: languageCode(config.language),
      languages: languageCatalog(),
    };
  // A broken autostart path must not stop the rest of Settings from loading.
  const loginStatus = login.status();
  return {
    version: app.getVersion(),
    packaged: app.isPackaged,
    automaticUpdates: !!config.automaticUpdates,
    provider: provider(),
    locale,
    fallbackProvider: availableKey(config, providerEnv) || "gemini",
    defaults,
    models: modelSettings(config, providerEnv),
    liveModels,
    credentials: credentials(config, providerEnv),
    customBaseUrl: config.customBaseUrl || "",
    language: languageCode(config.language),
    languages: languageCatalog(),
    preferences: config.preferences || "",
    slow: !!config.slow,
    actionSpeed: speedName(config),
    screen: screenChoice(config.screen),
    assistantName: cleanName(config.assistantName),
    customCommands: cleanCommands(config.customCommands),
    reviewMode: config.reviewMode || "all",
    appAccess: cleanApps(config.appAccess),
    actionCue: config.actionCue !== false,
    shareControls: config.shareControls === true,
    pointerMode: pointerMode(config.pointerMode),
    speed: config.speed || "",
    shortcut,
    startAtLogin: loginStatus.enabled,
    startAtLoginAvailable: loginStatus.available,
    startAtLoginError: loginStatus.error,
    startedAtLogin,
    autoListen: !!config.autoListen,
    localVoice: !!config.localVoice,
    dictationEnabled: config.dictationEnabled === true,
    dictationHotkey: config.dictationHotkey || "",
    dictationVocabulary: config.dictationVocabulary || {},
    spokenReplies: config.spokenReplies === true,
    mcpServers: mcp?.servers || [],
    memories: loadMemories(app.getPath("userData")),
    shareMemories: config.shareMemories === true,
    onboarded: onboarded(config, localModelsOnly),
    platform: process.platform,
    hypr: !!driver.hypr,
    gnome: !!driver.gnome,
    permissions: permissionState(),
  };
}
setupHandler("gatewayModels", async (_, id) => {
  const list = {
    trustedrouter: trustedRouterModels,
    vercel: gatewayModels,
    deepseek: async () =>
      deepseekModels(readKey("deepseek", config, safeStorage, providerEnv)),
    nvidia: async () =>
      nvidiaModels(readKey("nvidia", config, safeStorage, providerEnv)),
  }[id];
  const [models, speech] = await Promise.all([
    list ? list().catch(() => []) : [],
    ready("whisper").then(
      () => true,
      () => false,
    ),
  ]);
  return { models, speech };
});
let routerList;
setupHandler("routerModels", async () => {
  routerList = await catalog();
  return routerList;
});
const openMicrophone = () =>
  shell.openExternal(
    "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone",
  );
setupHandler("permissions", async (_, action) => {
  if (action === "input" && mac) {
    systemPreferences.isTrustedAccessibilityClient(true);
    if (!systemPreferences.isTrustedAccessibilityClient(false))
      shell.openExternal(
        "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility",
      );
  }
  if (action === "input" && driver.gnome) await testSharing();
  if (action === "screen" && mac)
    shell.openExternal(
      "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture",
    );
  if (action === "mic" && mac)
    await requestMicrophone(systemPreferences, openMicrophone);
  if (action === "mic" && process.platform === "win32")
    shell.openExternal("ms-settings:privacy-microphone");
  if (action === "help" && linux)
    shell.openExternal(
      "https://github.com/SidEra-Labs-HQ/sidpilot/blob/main/docs/linux.md",
    );
  return permissionState();
});
setupHandler("testScreen", async () => {
  if (driver.gnome) await testSharing();
  else if (driver.hypr) await capture();
  else return false;
  return true;
});
const layout = new BarBounds();
let showingSettings = false;
function position(height) {
  const bounds = bar.getBounds();
  const next = layout.fit(screen, bounds, height, showingSettings);
  if (Object.keys(next).some((key) => next[key] !== bounds[key]))
    bar.setBounds(next);
}
async function show() {
  if (!bar || bar.isDestroyed()) return;
  if (island) {
    // The island takes typed requests; remember where the person was.
    if (!island.hasFocus()) previous = driver.active?.();
    island.openInput();
    return;
  }
  if (visibility) visibility.parked = false;
  if (!bar.isFocused()) {
    if (waylandOnly) {
      if (busy) stop();
      const { signal } = guard;
      const target = await wayland.target(signal).catch((error) => ({ error }));
      if (signal.aborted || bar.isDestroyed()) return;
      previous = target;
    } else previous = driver.active?.();
  }
  bar.show();
  bar.focus();
  ui("focus");
  if (waylandOnly && previous?.error) status(tr(previous.error.message));
}
// The bar stays above other windows, so it would cover GNOME's dialog.
async function share() {
  if (!driver.gnome) return;
  const token = epoch;
  if (!driver.ready() && bar.isVisible()) {
    visibility.parked = true;
    bar.hide();
  }
  try {
    await driver.open();
  } finally {
    // After Stop, the bar may be hidden for the next request instead.
    if (token === epoch) visibility.restore();
  }
}
// Checking the permission isn't a reason to keep sharing.
async function testSharing() {
  const token = epoch;
  try {
    await share();
    await capture();
  } finally {
    if (token === epoch) {
      if (!busy && !voice) driver.close();
      show();
    }
  }
}
async function release() {
  await share();
  if (!bar || bar.isDestroyed()) return;
  if (!bar.isFocused()) {
    if (driver.gnome) await driver.release();
    return;
  }
  if (driver.hypr) {
    await driver.release();
    return;
  }
  if (linux) {
    bar.hide();
    bar.showInactive();
    if (driver.gnome) await driver.release();
    return;
  }
  bar.blur();
  if (previous) driver.focus?.(previous);
}
function watchEscape() {
  if (!globalShortcut.isRegistered("Escape"))
    globalShortcut.register("Escape", () => {
      const now = Date.now();
      if (now - escapeTime < 1000) {
        stop();
        bar.hide();
      } else {
        stop();
        watchEscape();
        clearTimeout(escapeTimer);
        escapeTimer = setTimeout(() => {
          if (!busy && !voice && !numbers.active)
            globalShortcut.unregister("Escape");
        }, 1050);
        status(tr("Paused · Esc again to close"));
      }
      escapeTime = now;
    });
}
function clearOverlay() {
  clearTimeout(clearMarks);
  if (overlay && !overlay.isDestroyed()) {
    overlay.hide();
    overlay.webContents.send("clear");
  }
}
function cancel() {
  // Whisper interrupts at speech onset, before we know the next command.
  guard.reset(numbers.active);
  appAccess.reset();
  cue.hide();
  disarm();
  epoch++;
  ui("cancel");
  if (!numbers.active) clearOverlay();
}
function stop(message = "") {
  agent = null;
  teaching = false;
  tasks.clear();
  numbers.clear();
  shortcuts.reset();
  clearTimeout(idleTimer);
  clearTimeout(escapeTimer);
  cancel();
  tts.stop();
  // Esc also drops a dictation in progress; nothing is typed.
  if (dictation?.recording) bar?.webContents.send("ui", "dictate", false);
  dictation?.cancel();
  live?.close();
  live = null;
  // Ends GNOME's screen sharing. Only a new command or voice session opens it.
  driver.close?.();
  // Release the OCR pool with the session; a new one is built on demand.
  closeLabelWorker();
  voice = busy = false;
  visibility?.restore();
  tray?.setToolTip("SidPilot");
  globalShortcut.unregister("Escape");
  ui("reset");
  status(message);
  // Abort whatever the assistant is doing (search, research, a multi-step
  // request); its result is dropped, and nothing more runs.
  island?.stop();
}
function listeningTip() {
  return liveModels[provider()] || provider() === "minicpm"
    ? tr("SidPilot · Sharing screen and microphone")
    : tr("SidPilot · Listening");
}
function finish(message) {
  debugLog("result:", JSON.stringify(message));
  if (agent && !agent.teach && taskLog.length)
    lastTask = { request: agent.task, steps: taskLog };
  taskLog = [];
  // Voice requests skip runCommand, so teach mode ends with its task.
  agent = null;
  teaching = false;
  // The next queued follow-up starts once this one has finished.
  if (tasks.size) {
    const next = tasks.next();
    setTimeout(() => runCommand(null, next), 400);
  }
  if (guard.unverifiedClick)
    message = tr(
      "No visible change near the click. Check the result before continuing.",
    );
  else if (guard.unverified)
    message = tr("No visible change. Check the result before continuing.");
  guard.reset(numbers.active);
  appAccess.reset();
  cue.hide();
  visibility?.restore();
  tray?.setToolTip(voice ? listeningTip() : "SidPilot");
  disarm();
  busy = false;
  status(message);
  ui("busy", false);
  island?.state(voice ? "listening" : "idle");
  // Speak short answers aloud when spoken replies are enabled.
  tts.enabled = config.spokenReplies === true;
  if (!voice && tts.enabled && message && message.length < 200)
    tts.speak(message);
  if (!voice) {
    if (!numbers.active) globalShortcut.unregister("Escape");
    ui("release");
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      live?.close();
      live = null;
    }, 90000);
  }
}
// Only monitor physical input while a model is deciding what to do.
const cursor = () =>
  compositor ? driver.cursor() : screen.getCursorScreenPoint();
let monitor;
function disarm() {
  clearInterval(monitor);
  monitor = null;
}
function arm() {
  disarm();
  const moved = watchMovement(config.pointerMode);
  let reading = false;
  const id = (monitor = setInterval(
    async () => {
      if (reading) return;
      reading = true;
      let current;
      try {
        current = await cursor();
      } catch (e) {
        if (id === monitor) stop(e.message);
        return;
      } finally {
        reading = false;
      }
      if (id !== monitor) return;
      if (bar.isDestroyed()) return disarm();
      if (moved(current) || driver.typing() || appFocused()) {
        live?.interrupt();
        finish(tr("Paused · You took control"));
      }
    },
    driver.hypr ? 140 : 45,
  ));
}
let requestId = 0;
const requests = new Map();
ipcMain.on("result", (_, id, value, error) => requests.get(id)?.(value, error));
async function capture() {
  const start = performance.now();
  const output = await driver.monitor();
  const monitorMs = Math.round(performance.now() - start);
  const shot = await driver.screenshot(output.name);
  const shotMs = Math.round(performance.now() - start) - monitorMs;
  const img = driver.gnome
    ? nativeImage.createFromBitmap(shot.image, {
        width: shot.width,
        height: shot.height,
      })
    : nativeImage.createFromBuffer(shot);
  if (img.isEmpty()) throw Error("No screen image from the desktop.");
  debugLog("capture:", monitorMs + "ms monitor, " + shotMs + "ms shot");
  return img;
}
async function media(kind, arg) {
  if (driver.gnome && kind === "record") shared();
  if (compositor && kind !== "record") {
    let img = await capture();
    const { width, height } = img.getSize();
    if (kind === "crop") {
      const x = Math.floor((width * arg.x) / 1000),
        y = Math.floor((height * arg.y) / 1000);
      return img
        .crop({
          x,
          y,
          width: Math.max(1, Math.floor((width * arg.w) / 1000)),
          height: Math.max(1, Math.floor((height * arg.h) / 1000)),
        })
        .toDataURL();
    }
    if (Math.max(width, height) > 1440)
      img = img.resize(width >= height ? { width: 1440 } : { height: 1440 });
    return "data:image/jpeg;base64," + img.toJPEG(78).toString("base64");
  }
  return new Promise((resolve, reject) => {
    const start = performance.now();
    const id = ++requestId;
    const timer = setTimeout(
      () => requests.get(id)?.(null, "Screen capture timed out."),
      25000,
    );
    requests.set(id, (value, error) => {
      clearTimeout(timer);
      requests.delete(id);
      const elapsedMs = Math.round(performance.now() - start);
      if (error) {
        debugLog("media", kind, "failed after", elapsedMs + "ms:", error);
        reject(Error(error));
      } else {
        debugLog("media", kind, "returned after", elapsedMs + "ms");
        resolve(value);
      }
    });
    ui("media", { id, kind, arg, fresh: driver.gnome && kind === "record" });
  });
}
function mark(s) {
  if (!overlay || overlay.isDestroyed()) return;
  if (!overlay.isVisible()) overlay.setBounds(shared().bounds);
  overlay.showInactive();
  overlay.webContents.send("mark", s);
  clearTimeout(clearMarks);
  // Teach marks stay up long enough to follow them.
  if (s.action !== "numbers")
    clearMarks = setTimeout(clearOverlay, teaching ? 60000 : 7000);
}
async function openProgram(name) {
  if (folders.includes(name)) {
    const error = await shell.openPath(app.getPath(name));
    if (error) throw Error("Could not open the " + name + " folder.");
    return;
  }
  if (linux) return driver.launch(name);
  // Bring back the app's window if it's already open, even minimized,
  // instead of starting another copy. macOS "open -a" already does this.
  if (process.platform === "win32" && driver.listWindows) {
    const open = findAppWindow(name, driver.listWindows());
    if (open) return void driver.restoreWindow(open.handle);
  }
  if (process.platform === "win32" && windowsApps.includes(name))
    return openWindowsApp(name);
  const target = programs[name][mac ? 0 : 1];
  if (mac) await promisify(execFile)("/usr/bin/open", ["-a", target]);
  else if (target.endsWith(".exe"))
    await new Promise((resolve, reject) => {
      const child = require("node:child_process").spawn(target, [], {
        detached: true,
        stdio: "ignore",
      });
      child.once("error", reject);
      child.once("spawn", () => {
        child.unref();
        resolve();
      });
    }).catch(async (e) => {
      // "chrome.exe" isn't on PATH on every PC. If the app is installed in
      // the Start menu, open it from there, like a person would.
      if (e.code !== "ENOENT" || !island?.openFromStart) throw e;
      if (!(await island.openFromStart([programs[name][0], name])))
        throw Error(programs[name][0] + " isn't installed.");
    });
  else await shell.openExternal(target);
}
let executing;
async function act(steps, localOnly = false) {
  validate(steps);
  return runBatch(steps, localOnly);
}
// A workflow resolves names as the desktop changes. Keep ownership of the
// desktop and the expected pointer for the entire sequence, including waits.
async function runBatch(steps, localOnly, resolveStep) {
  if (executing === epoch || reviewing())
    throw Error("Paused · Another action is pending.");
  const token = (executing = epoch);
  try {
    return await execute(steps, localOnly, resolveStep);
  } finally {
    if (executing === token) executing = undefined;
  }
}
async function keyboardTarget(signal) {
  signal.throwIfAborted();
  let target;
  if (process.platform === "win32") target = driver.active();
  else if (driver.keyboardTarget) target = await driver.keyboardTarget(signal);
  else return null;
  signal.throwIfAborted();
  if (!target) throw Error(tr("Paused · The target changed. Ask again."));
  return target;
}
// 0–1000 model coordinates to a point on the display being controlled.
function toScreenPoint(bounds, x, y) {
  return {
    x:
      bounds.x +
      Math.min(bounds.width - 1, Math.round((x * bounds.width) / 1000)),
    y:
      bounds.y +
      Math.min(bounds.height - 1, Math.round((y * bounds.height) / 1000)),
  };
}
async function execute(steps, localOnly, resolveStep) {
  // Teach mode checks the whole batch before anything runs.
  if (teaching && !localOnly && !resolveStep) {
    const refused = teachCheck(steps);
    if (refused) return refused;
  }
  // Refuse the whole batch before any input if a step can't run here.
  if (steps.some((s) => s.action === "drag") && !driver.button)
    throw Error(tr("Drag isn’t available on this computer."));
  disarm();
  if (!localOnly) shortcuts.reset();
  const token = epoch;
  const { signal } = guard;
  const bounds = compositor ? await driver.monitor() : controlled().bounds;
  const mode = pointerMode(config.pointerMode);
  const speed = actionSpeed(config);
  let last = await cursor(),
    result = "";
  const check = async (reviewed = false) => {
    if (token !== epoch) throw Error("Cancelled");
    const current = await cursor();
    if (reviewed) last = current;
    if (token !== epoch) throw Error("Cancelled");
    if (
      movedDuringAction(mode, last, current) ||
      appFocused() ||
      driver.typing()
    )
      throw Error("Paused · You took control");
    return current;
  };
  for (const [index, step] of steps.entries()) {
    let s = step;
    if (resolveStep) {
      await check();
      s = await resolveStep(step, check);
      await check();
      if (!s) continue;
      validate([s]);
    }
    const a = s.action;
    if (token !== epoch) throw Error("Cancelled");
    const pointerInput = a.includes("click") || a === "scroll" || a === "drag";
    let observed;
    if (!["label", "line", "box", "open", "record"].includes(a))
      observed = await check();
    status(tr(a.replaceAll("_", " ") + "…"));
    // Approval may move the pointer. Preserve the original destination for
    // model clicks that omitted a position. Explicit built-in commands keep
    // their existing behavior, including the local scroll shortcut.
    if (!localOnly && a.includes("click") && s.x == null) {
      const x = ((last.x - bounds.x) * 1000) / bounds.width,
        y = ((last.y - bounds.y) * 1000) / bounds.height;
      if (!(x >= 0 && y >= 0 && x < 1000 && y < 1000))
        throw Error("Pointer outside the display SidPilot is using.");
      s = { ...s, x, y };
    }
    // Bind each key step before review. An earlier click may legitimately
    // select a window, but approval must never transfer to another one.
    const target =
      a === "type" || a === "press" ? await keyboardTarget(signal) : null;
    const checkKeys = async () => {
      if (
        target &&
        process.platform !== "win32" &&
        (await keyboardTarget(signal)) !== target
      )
        throw Error(tr("Paused · The target changed. Ask again."));
      // A focus lookup can itself await a helper. Check takeover again.
      await check();
      if (process.platform === "win32" && driver.active() !== target)
        throw Error(tr("Paused · The target changed. Ask again."));
    };
    // Per-app permission (Windows): the first click or keystroke into an app
    // during a task waits for the person to allow that app.
    let app = null,
      appWindow = null;
    // Saved workflows and built-in commands are the person's own requests.
    if (
      agent &&
      !localOnly &&
      !resolveStep &&
      process.platform === "win32" &&
      driver.windowFile &&
      (pointerInput || a === "type" || a === "press")
    ) {
      const window = (appWindow =
        target ??
        (s.x != null && !compositor
          ? driver.windowAt(
              screen.dipToScreenPoint(toScreenPoint(bounds, s.x, s.y)),
            )
          : driver.active()));
      app = driver.windowFile(window);
      if (!appAccess.allows(app)) {
        await appAccess.check(app, signal);
        if (token !== epoch) throw Error("Cancelled");
        // Answering the panel moves the pointer. That isn't a takeover.
        await check(true);
      }
    }
    const before = localOnly
      ? {}
      : await guard.before(s, check, { requireReview: !!resolveStep });
    if (token !== epoch) throw Error("Cancelled");
    if (appWindow && driver.windowRect) {
      const rect = driver.windowRect(appWindow);
      if (rect) {
        const area = screen.screenToDipRect(null, rect);
        const point =
          pointerInput && s.x != null ? toScreenPoint(bounds, s.x, s.y) : null;
        cue
          .show(area, point, screen.getDisplayMatching(area).bounds)
          .catch(() => {});
      }
    }
    if (agent && !resolveStep && taskLog.length < 40)
      taskLog.push({
        action: a,
        text: s.text,
        name: localOnly ? null : guard.chosen,
      });
    const verify = async () => {
      if (localOnly) return;
      if (token !== epoch) throw Error("Cancelled");
      const feedback = await guard.after(s, index < steps.length - 1);
      if (feedback) result = [result, feedback].filter(Boolean).join(" ");
    };
    if (before.pressed) {
      await delay(55);
      await verify();
      if (guard.unverified) break;
      continue;
    }
    if (["label", "box", "line"].includes(a)) {
      mark(s);
      continue;
    }
    if (a === "copy_region") {
      const data = await media("crop", s);
      await check();
      const prefix = "data:image/png;base64,";
      if (!data.startsWith(prefix)) throw Error("Expected a PNG screenshot");
      const image = new Blob(
        [Buffer.from(data.slice(prefix.length), "base64")],
        {
          type: "image/png",
        },
      );
      await clipboard.write([new ClipboardItem({ "image/png": image })]);
      result = localOnly ? tr("Screenshot copied") : "Screenshot copied";
      continue;
    }
    if (a === "record") {
      const data = await media("record", s.seconds);
      if (token !== epoch) return;
      const file = path.join(
        app.getPath("videos"),
        "SidPilot-" + Date.now() + ".webm",
      );
      await fs.promises.writeFile(file, Buffer.from(data));
      result = localOnly
        ? tr("Saved {file}", { file })
        : "Saved " + path.basename(file);
      continue;
    }
    if (a === "open") {
      await openProgram(s.text);
      if (!localOnly) await delay(220);
      await verify();
      if (guard.unverified) break;
      continue;
    }
    if (a === "wait") {
      // Wait for the screen to finish changing, not a fixed time: short when
      // it's already still, longer while something loads.
      await delay(250);
      try {
        await settle({
          read: () => media("frame"),
          same: (x, y) => x === y || patchMatches(x, y, { action: "wait" }),
          limit: speed.wait,
          delay,
          signal,
        });
      } catch {
        // No readable screen: fall back to a fixed wait. Stop still wins.
        if (token === epoch) await delay(150);
      }
      if (token !== epoch) throw Error("Cancelled");
      continue;
    }
    if (mac && !systemPreferences.isTrustedAccessibilityClient(false))
      throw Error("Allow Accessibility in Settings to control apps.");
    if (s.x != null && (a === "move" || pointerInput)) {
      const p = toScreenPoint(bounds, s.x, s.y);
      const start = last;
      const frames = speed.frames;
      for (let i = 1; i <= frames; i++) {
        await check();
        last = {
          x: Math.round(start.x + ((p.x - start.x) * i) / frames),
          y: Math.round(start.y + ((p.y - start.y) * i) / frames),
        };
        await driver.move(
          mac || compositor ? last : screen.dipToScreenPoint(last),
        );
        if (frames > 1) await delay(12);
      }
      if (a.includes("click") || a === "drag") await delay(15);
      if (
        a.includes("click") ||
        a === "drag" ||
        (a === "scroll" && process.platform === "win32")
      )
        observed = await check();
    }
    if (pointerInput) {
      if (visibility.park(last)) {
        await delay(35);
        observed = await check();
      }
      if (process.platform === "win32")
        alignWindowsPointer(last, observed, screen, driver.move, mode);
    }
    if (a.includes("click")) {
      if (!localOnly) {
        await guard.recheck(before, s);
        const current = await check();
        if (process.platform === "win32")
          alignWindowsPointer(last, current, screen, driver.move, mode);
      }
      // The click must land in the app that was allowed.
      if (
        app != null &&
        appId(
          driver.windowFile(driver.windowAt(screen.dipToScreenPoint(last))),
        ) !== appId(app)
      )
        throw Error(tr("Paused · The target changed. Ask again."));
      await driver.click(
        last,
        a === "right_click" ? "right" : "left",
        a === "double_click" ? 2 : 1,
      );
    }
    if (a === "drag") {
      if (!localOnly) await guard.recheck(before, s);
      await check();
      const end = toScreenPoint(bounds, s.x2, s.y2);
      const start = last;
      const frames = Math.max(8, speed.frames * 2);
      const native = (p) =>
        mac || compositor ? p : screen.dipToScreenPoint(p);
      await driver.button(true, native(start));
      try {
        for (let i = 1; i <= frames; i++) {
          await delay(speed.dragPause);
          // Moving the mouse yourself during a drag stops it at once.
          await check();
          last = {
            x: Math.round(start.x + ((end.x - start.x) * i) / frames),
            y: Math.round(start.y + ((end.y - start.y) * i) / frames),
          };
          if (driver.drag) await driver.drag(native(last));
          else await driver.move(native(last));
        }
        await delay(speed.dragPause);
      } finally {
        // Always let go, even when stopped, so no button stays held.
        await driver.button(false, native(last));
      }
    }
    if (a === "scroll") {
      await check();
      await driver.scroll(s.dy);
    }
    if (a === "press") {
      await checkKeys();
      // Otherwise our global stop shortcut intercepts Escape before it
      // reaches the active app (e.g. leaving a text box in Excalidraw).
      const sendEscape =
        s.text.trim().toLowerCase() === "escape" &&
        globalShortcut.isRegistered("Escape");
      if (sendEscape) globalShortcut.unregister("Escape");
      try {
        await driver.press(s.text, signal);
      } finally {
        if (sendEscape && token === epoch && (busy || voice)) watchEscape();
      }
    }
    if (a === "type" && driver.gnome && !(await driver.typable(s.text)))
      // Terminals paste from the selection, other apps from the clipboard.
      await paste(s.text, {
        places: [clipboard, clipboard.selection],
        ClipboardItem,
        signal,
        beforeSend: async () => {
          await delay(60);
          await checkKeys();
        },
        send: async () => {
          await driver.paste();
          await delay(250);
        },
      });
    else if (a === "type" && process.platform === "win32")
      await typeWindowsText(
        s.text,
        driver,
        check,
        (ms) => {
          if (!localOnly && token === epoch) live?.typingPause?.(ms);
          return delay(ms);
        },
        target,
        typingChunk(s.text, speedName(config)),
      );
    else if (a === "type") {
      for (const chunk of linux && !driver.gnome
        ? [s.text]
        : s.text.match(/.{1,60}/gsu)) {
        await checkKeys();
        await driver.type(chunk, signal);
        await delay(12);
      }
    }
    if (!localOnly) await delay(speed.after);
    await verify();
    if (guard.unverified) break;
  }
  return result;
}
function configured() {
  if (localModelsOnly) return true;
  return Boolean(config.provider || availableKey(config, providerEnv));
}
function connect() {
  if (waylandOnly) throw Error(tr(localOnlyMessage));
  if (!configured())
    throw Error(
      tr(
        "Choose a connection in Settings and save before sharing your screen.",
      ),
    );
  clearTimeout(idleTimer);
  if (live) return live;
  const mode = provider();
  const key = apiKey();
  if (mode === "vercel" && !key)
    throw Error(tr("Add your Vercel AI Gateway API key in Settings."));
  if (mode === "deepseek" && !key)
    throw Error(tr("Add your DeepSeek API key in Settings."));
  if (mode === "nvidia" && !key)
    throw Error(tr("Add your NVIDIA API key in Settings."));
  if (mode === "openrouter" && !key)
    throw Error(tr("Add your OpenRouter API key in Settings."));
  if (mode === "trustedrouter" && !key)
    throw Error(tr("Add your TrustedRouter API key in Settings."));
  if (mode === "api" && !key)
    throw Error(
      tr("Add an OpenAI API key in Settings for voice and screen requests."),
    );
  const Client = {
    chatgpt: Subscription,
    api: Live,
    gemini: Gemini,
    routerlive: Gemini,
    ollama: LocalVision,
    studio: LocalVision,
    minicpm: MiniCPM,
    openrouter: OpenRouter,
    trustedrouter: TrustedRouter,
    vercel: Vercel,
    deepseek: DeepSeek,
    nvidia: Nvidia,
    custom: CustomGateway,
  }[mode];
  let settled;
  function prepare() {
    if (!reviewing() && visibility.park()) {
      tray.setToolTip(voice ? listeningTip() : tr("SidPilot · Working"));
      settled = delay(55);
    }
  }
  return (live = new Client(key, {
    prepare,
    tr,
    provider: mode,
    model: localModelsOnly
      ? localVisionModel
      : modelSettings(config, providerEnv)[mode],
    ...(mode === "custom"
      ? {
          baseUrl: localModelsOnly
            ? visionServer?.baseUrl || "http://127.0.0.1:8093/v1"
            : config.customBaseUrl,
        }
      : {}),
    speed: config.speed,
    selected: (model) => ui("model", model),
    audioEnabled: !!config.routerAudio,
    localVoice: mode === "chatgpt" && !!config.localVoice,
    language: languageCode(config.language),
    preferences: [languageInstructions(config.language), config.preferences]
      .filter(Boolean)
      .join("\n"),
    // Local-only: memories are always added to the prompt. With a cloud
    // provider they are only added when the user enabled shareMemories.
    memories:
      localModelsOnly || config.shareMemories === true
        ? promptMemories(app.getPath("userData"))
        : [],
    cancel,
    shortcuts,
    workflow: (text) =>
      isWorkflow(text) ? runWorkflow(text, true) : undefined,
    assist: (text, signal) =>
      island && !isWorkflow(text) ? island.handle(text, signal) : null,
    // Local-only: the control list never leaves this computer, and it lets
    // a small model click exact positions instead of guessing from pixels.
    observe: (frame, share = true) =>
      guard.observe(
        frame,
        share && (config.shareControls === true || localModelsOnly),
      ),
    point: (text) => guard.point(text, config.language),
    partial: (text) => ui("partial", text),
    numbers: (text) => {
      const command = numberCommand(text, numbers.active, config.language);
      if (command !== undefined) return navigate(command);
      numbers.clear();
    },
    act: (steps, localOnly) =>
      act(steps, !!localOnly && !steps.some((s) => needsReview(s))),
    done: finish,
    preview: () => visibility?.restore(),
    error: (message) => {
      stop(message);
      if (
        mode === "chatgpt" &&
        /Sign in with ChatGPT|available ChatGPT vision model|Codex CLI/.test(
          message,
        )
      )
        ui("reconnect");
    },
    status: (text) => {
      busy = true;
      ui("busy", true);
      watchEscape();
      status(text);
    },
    frame: async (background = false) => {
      const token = epoch;
      // Keep the sharing indicator and Stop button visible between commands.
      if (background !== true) prepare();
      await settled;
      if (token !== epoch || reviewing()) return "";
      const count = reviewCount();
      const frame =
        (background !== true && guard.takeFrame()) || (await media("frame"));
      return token === epoch && count === reviewCount() && !reviewing()
        ? frame
        : "";
    },
    arm,
  }));
}
ipcMain.handle("settings", settings);
setupHandler("localModels", (_, id) => discover(id));
setupHandler("localSetup", () => localSetup());
// Built-in AI install. Only the settings bar may start or cancel it; the
// click there is the consent for the download.
let aiInstall = null;
const aiStatus = () =>
  aiInstall
    ? {
        running: aiInstall.running,
        done: aiInstall.done,
        total: aiInstall.total,
        step: aiInstall.step,
        error: aiInstall.error,
        ready: aiInstall.ready,
      }
    : { running: false, ready: localModelsOnly, total: localAi.TOTAL };
const fromBar = (event) => !!bar && event.sender === bar.webContents;
setupHandler("localAiStatus", (event) => (fromBar(event) ? aiStatus() : null));
setupHandler("localAiInstall", (event) => {
  if (!fromBar(event)) return null;
  if (aiInstall?.running) return aiStatus();
  const controller = new AbortController();
  const state = (aiInstall = {
    controller,
    running: true,
    done: 0,
    total: localAi.TOTAL,
    step: "server",
    error: "",
    ready: false,
  });
  localAi
    .install({
      userData: app.getPath("userData"),
      signal: controller.signal,
      onProgress: ({ done, total, step }) =>
        Object.assign(state, { done, total, step }),
    })
    .then(() => {
      Object.assign(state, { running: false, ready: true, step: "restart" });
      // Local-only mode is chosen at start. Give the bar a moment to show
      // that it is ready, then start again with Built-in AI.
      setTimeout(() => {
        app.relaunch();
        app.quit();
      }, 1500);
    })
    .catch((e) => {
      Object.assign(state, {
        running: false,
        error: controller.signal.aborted ? "Cancelled" : e.message,
      });
    });
  return aiStatus();
});
setupHandler("localAiCancel", (event) => {
  if (fromBar(event)) aiInstall?.controller.abort();
  return null;
});
function whisperMessage(error) {
  if (!(error instanceof WhisperUnavailable)) throw error;
  return tr(error.text, { url: endpoint("whisper") });
}
setupHandler("checkWhisper", () =>
  ready("whisper").then(() => null, whisperMessage),
);
setupHandler("localGuide", (_, section) =>
  shell.openExternal(
    "https://github.com/SidEra-Labs-HQ/sidpilot/blob/main/docs/local.md" +
      (section === "whisper" ? "#add-voice-with-whisper" : ""),
  ),
);
setupHandler("getKey", (_, id) => {
  if (id === "vercel")
    return shell.openExternal(
      "https://vercel.com/d?to=%2F%5Bteam%5D%2F%7E%2Fai-gateway%2Fapi-keys&title=AI+Gateway+API+Keys",
    );
  if (id === "deepseek")
    return shell.openExternal("https://platform.deepseek.com/api_keys");
  if (id === "nvidia")
    return shell.openExternal("https://build.nvidia.com/settings/api-keys");
  if (id === "gemini")
    return shell.openExternal("https://aistudio.google.com/apikey");
  if (id === "routerlive" || id === "openrouter")
    return shell.openExternal("https://openrouter.ai/settings/keys");
  if (id === "trustedrouter")
    return shell.openExternal("https://trustedrouter.com/console/api-keys");
  if (id === "api")
    return shell.openExternal("https://platform.openai.com/api-keys");
});
setupHandler("save", (_, prefs) => {
  const next = saveConfig(config, prefs, safeStorage, providerEnv);
  if (typeof prefs.shareMemories === "boolean")
    next.shareMemories = prefs.shareMemories;
  if (typeof prefs.dictationEnabled === "boolean")
    next.dictationEnabled = prefs.dictationEnabled;
  if (typeof prefs.dictationHotkey === "string")
    next.dictationHotkey = prefs.dictationHotkey;
  if (
    prefs.dictationVocabulary &&
    typeof prefs.dictationVocabulary === "object"
  )
    next.dictationVocabulary = prefs.dictationVocabulary;
  if (typeof prefs.spokenReplies === "boolean")
    next.spokenReplies = prefs.spokenReplies;
  if (typeof prefs.actionCue === "boolean") next.actionCue = prefs.actionCue;
  if (typeof prefs.actionSpeed === "string")
    next.actionSpeed = speedName({ actionSpeed: prefs.actionSpeed });
  if (typeof prefs.screen === "string")
    next.screen = screenChoice(prefs.screen);
  if (typeof prefs.assistantName === "string")
    next.assistantName = cleanName(prefs.assistantName);
  if (Array.isArray(prefs.customCommands))
    next.customCommands = cleanCommands(prefs.customCommands);

  if (prefs.provider === "openrouter") {
    const entry = routerList?.find((m) => m.id === prefs.model);
    next.routerAudio = entry?.audio ?? prefs.model === defaults.openrouter;
    if (!next.routerAudio) next.autoListen = false;
  }
  fs.writeFileSync(configPath, JSON.stringify(next), { mode: 0o600 });
  config = next;
  stop();
  setupDictation();
  return settings();
});
setupHandler("memoriesList", () => loadMemories(app.getPath("userData")));
setupHandler("memoriesAdd", (_, text) => {
  const memory = addMemory(app.getPath("userData"), text);
  stop();
  return memory;
});
setupHandler("memoriesEdit", (_, { id, text }) => {
  const memory = editMemory(app.getPath("userData"), id, text);
  stop();
  return memory;
});
setupHandler("memoriesDelete", (_, id) => {
  removeMemory(app.getPath("userData"), id);
  stop();
  return null;
});
setupHandler("memoriesToggle", (_, enabled) => {
  const on = toggleMemory(app.getPath("userData"), enabled);
  stop();
  return { enabled: on };
});
setupHandler("mcpList", async () => {
  if (!mcp) return [];
  return mcp.list();
});
setupHandler("mcpConfigure", async (_, servers) => {
  if (!mcp) throw Error("MCP client is not available.");
  return mcp.configure(servers);
});
setupHandler("mcpMarkSafe", async (_, { server, tool, safe }) => {
  if (!mcp) throw Error("MCP client is not available.");
  return mcp.markSafe(server, tool, safe === true);
});
ipcMain.on("resize", (event, height, settings) => {
  if (
    !bar ||
    bar.isDestroyed() ||
    event.sender !== bar.webContents ||
    !Number.isFinite(height) ||
    typeof settings !== "boolean"
  )
    return;
  showingSettings = settings;
  position(height);
  if (island && settings !== settingsOpen) {
    settingsOpen = settings;
    if (settings) {
      bar.show();
      bar.focus();
    } else bar.hide();
  }
});
ipcMain.on("stop", (event, reason) => {
  if (event.sender === bar?.webContents && reason === "microphone")
    return stop(
      tr(
        "Voice stopped. Check your microphone and try again, or type a command.",
      ),
    );
  stop();
});
ipcMain.on("quit", (event) => {
  if (event.sender === bar?.webContents) app.quit();
});
ipcMain.on("hide", () => {
  stop();
  if (!bar.isDestroyed()) bar.hide();
});
let levelAt = 0;
ipcMain.on("audio", (_, bytes) => {
  if (voice && !reviewing()) live?.audio(bytes);
  if (dictation && dictation.push(bytes)) return;
  if (island && Date.now() - levelAt > 60) {
    levelAt = Date.now();
    island.level(audioLevel(bytes));
  }
});
// 16-bit PCM loudness, 0..1, only for the island's breathing.
function audioLevel(bytes) {
  const view = new Int16Array(
    bytes.buffer ?? bytes,
    bytes.byteOffset ?? 0,
    Math.floor((bytes.byteLength ?? 0) / 2),
  );
  let sum = 0;
  for (const v of view) sum += v * v;
  return Math.min(1, Math.sqrt(sum / Math.max(1, view.length)) / 6000);
}
// Hold Ctrl+Alt to talk; letting go sends the sentence straight away.
function pushToTalk(down, tap) {
  if (down) {
    if (!voice) ui("listen");
    tts.stop();
    return;
  }
  if (tap || !live?.speech?.end) return;
  if (live.speech.end()) island?.state("thinking");
  else island?.state("idle");
}
ipcMain.handle("voice", async (_, automatic = false) => {
  if (waylandOnly) throw Error(tr(localOnlyMessage));
  const requested = epoch;
  if (
    ([
      "studio",
      "ollama",
      "trustedrouter",
      "vercel",
      "deepseek",
      "nvidia",
      "custom",
    ].includes(provider()) ||
      (provider() === "chatgpt" && config.localVoice)) &&
    !whisperLanguage(config.language)
  )
    throw Error(
      "Whisper cannot transcribe this language. Use text or change your connection or language.",
    );
  if (provider() === "api" && !apiKey())
    throw Error("Add an OpenAI API key in Settings first.");
  if (mac)
    await requestMicrophone(
      systemPreferences,
      automatic ? null : openMicrophone,
    );
  if (requested !== epoch) return;
  let client;
  try {
    client = connect();
  } catch (e) {
    if (provider() === "chatgpt") ui("reconnect");
    throw e;
  }
  if (requested !== epoch) return;
  if (!client.speech?.recognize) numbers.clear();
  if (client.voiceReady) {
    watchEscape();
    ui("busy", true);
    status(
      provider() === "chatgpt" && !config.localVoice
        ? tr("Connecting to ChatGPT…")
        : liveModels[provider()]
          ? tr("Connecting to Gemini Live…")
          : provider() === "openrouter"
            ? tr("Preparing OpenRouter…")
            : provider() === "minicpm"
              ? tr("Loading MiniCPM Live…")
              : tr("Checking local Whisper…"),
    );
    try {
      await client.voiceReady();
    } catch (error) {
      if (requested !== epoch) return;
      const message = whisperMessage(error);
      stop();
      ui("whisperUnavailable", message);
      return;
    }
  }
  if (requested !== epoch) return;
  const target = previous;
  try {
    await release();
  } catch (e) {
    // Stop closes the GNOME session that release() was waiting for.
    if (requested === epoch) throw e;
  }
  if (requested !== epoch) return;
  // Windows can leave the bar focused after blur and SetForegroundWindow.
  // Yield once before listening; a later refocus must still interrupt the turn.
  if (
    process.platform === "win32" &&
    !bar.isDestroyed() &&
    bar.isVisible() &&
    bar.isFocused()
  ) {
    bar.hide();
    if (requested !== epoch || bar.isDestroyed()) return;
    bar.showInactive();
    if (!target || bar.isFocused() || driver.active() !== target) {
      stop(tr("Paused · Focus the intended window and try voice again."));
      return;
    }
  }
  chooseDisplay();
  voice = true;
  ui("busy", false);
  tray.setToolTip(listeningTip());
  watchEscape();
  status(tr("Listening…"));
  return { capture: !compositor, rate: client.rate || 24000 };
});
// Prepare the local CLI during typing. No microphone, frames or prompt are sent.
ipcMain.on("warm", () => {
  if (
    waylandOnly ||
    !configured() ||
    provider() !== "chatgpt" ||
    live ||
    busy ||
    voice
  )
    return;
  try {
    const candidate = connect();
    const report = candidate.error;
    candidate.error = (message) => {
      if (busy || voice) report(message);
      else if (live === candidate) {
        live = null;
        if (
          /Sign in with ChatGPT|available ChatGPT vision model|Codex CLI/.test(
            message,
          )
        )
          ui("reconnect");
      }
    };
    idleTimer = setTimeout(() => {
      if (live === candidate) {
        candidate.close();
        live = null;
      }
    }, 90000);
  } catch (e) {
    if (/Codex CLI/.test(e.message)) ui("reconnect");
  }
});
function runWorkflow(input, voice) {
  shortcuts.reset();
  numbers.clear();
  return workflow(input, {
    directory: app.getPath("userData"),
    voice,
    guard,
    run: (steps, resolveStep) => {
      // The bar can retain focus on Windows when no other window is open.
      // Pure labels use the same validated path as a direct overlay command.
      // Even one non-label step requires takeover checks from the start.
      if (steps.every((step) => step.action === "label")) return act(steps);
      return runBatch(steps, false, resolveStep);
    },
  }).catch((error) => error.message);
}
// Only direct bar submissions can run these commands. Never fall through
// to model requests, numbered controls or the normal desktop driver.
async function waylandCommand(event, input) {
  if (!bar?.isFocused() || event.sender !== bar.webContents) return;
  const step = shortcuts.match(input, config.language);
  if (!["scroll", "copy_region", "open", "label"].includes(step?.action))
    return status(tr(localOnlyMessage));
  cancel();
  const token = epoch;
  busy = true;
  ui("busy", true);
  try {
    validate([step]);
    if (step.action === "open" || step.action === "label") {
      bar.hide();
      if (step.action === "open") await openProgram(step.text);
      else mark(step);
    } else {
      if (previous?.error) throw previous.error;
      if (!previous) throw Error("Focus a window before opening SidPilot.");
      await wayland.send(step, previous, guard.signal, () => {
        if (!bar.isFocused() || !previous)
          throw Error("Paused · The target changed. Ask again.");
        bar.hide();
      });
    }
    if (token !== epoch) return;
    shortcuts.completed(step);
    finish(tr(step.action === "copy_region" ? "Screenshot copied" : "Done"));
  } catch (e) {
    if (token === epoch) stop(tr(e.message));
  }
}
async function waitInputRelease(token) {
  const origin = screen.getCursorScreenPoint();
  const window = driver.active?.();
  await driver.waitForEnterRelease({
    signal: guard.signal,
    interrupted: () =>
      token !== epoch ||
      bar?.isDestroyed() ||
      appFocused() ||
      !window ||
      driver.active?.() !== window ||
      movedDuringAction(
        config.pointerMode,
        origin,
        screen.getCursorScreenPoint(),
      ),
  });
}
ipcMain.on("command", (event, input) => runCommand(event, input));
// Windows UI Automation fast path: click a named control ("click OK", "click
// the submit button") directly instead of sending a screenshot to the vision
// model. The click still runs through the normal approval review, so a wrong
// match is cancelled before any input is sent. Returns null when no control
// matches, so the caller falls through to the vision model.
async function uiaNamedClick(input) {
  const match = /^click (?:on )?(?:the )?(.{1,80}?)\s*[.!?]?$/i.exec(
    input.trim(),
  );
  const name = match?.[1].trim();
  if (!name) return null;
  // Finding the control: any failure means "no match", and the vision model
  // takes the request instead. Nothing has been pressed yet.
  let item;
  try {
    item = findLabel(await guard.map(), { label: name });
    if (!item || guard.signal.aborted) return null;
    await guard.select(item);
    if (guard.signal.aborted) return null;
  } catch {
    return null;
  }
  // From here the click is this request's answer. A cancel or a failure is
  // reported, never passed on to the model to try again.
  try {
    return (
      (await act([{ action: "click", x: item.x, y: item.y }])) || tr("Done")
    );
  } catch (e) {
    return tr(e.message);
  }
}
// SIDPILOT_DEBUG=1 prints each command's route and result to stderr.
const debugLog =
  process.env.SIDPILOT_DEBUG === "1"
    ? (...a) => console.error("[command]", ...a)
    : () => {};

// VK codes for Windows (GetAsyncKeyState). Modifier VKs plus a-z and 0-9.
const VK = {
  ctrl: 17,
  alt: 18,
  shift: 16,
  primary: 91,
  meta: 91,
  space: 32,
  enter: 13,
  tab: 9,
  escape: 27,
  backspace: 8,
  delete: 46,
};
for (let i = 0; i < 26; i++) VK[String.fromCharCode(97 + i)] = 65 + i;
for (let i = 0; i < 10; i++) VK[String.fromCharCode(48 + i)] = 48 + i;
["-", "=", ",", ".", "/", "[", "]"].forEach((k, i) => {
  VK[k] = 189 + i;
});

// Parse a normalized shortcut string ("ctrl+alt+d") into VK codes.
function parseDictationHotkey(hotkey) {
  if (!hotkey || typeof hotkey !== "string") return [];
  const parts = hotkey
    .toLowerCase()
    .replace(/\s+/g, "")
    .split("+")
    .filter(Boolean);
  const codes = [];
  for (const part of parts) {
    const code = VK[part];
    if (typeof code === "number") codes.push(code);
  }
  return codes;
}
// The connection reads memories when it starts. Outside a voice session or
// a task, start a fresh one on the next request so a change applies at once.
function reconnectSoon() {
  if (voice || busy) return;
  live?.close();
  live = null;
}
function memoryReply({ kind, text }) {
  const userData = app.getPath("userData");
  try {
    const data = loadMemories(userData);
    if (kind === "list") {
      if (!data.enabled)
        return tr("Memory is off. Turn it on in Settings › Options.");
      if (!data.memories.length) return tr("I don’t have anything saved yet.");
      return (
        tr("Here’s what I remember:") +
        "\n" +
        data.memories.map((m) => "- " + m.text).join("\n")
      );
    }
    if (kind === "forget") {
      const removed = forgetMemory(userData, text);
      reconnectSoon();
      return removed ? tr("Forgotten.") : tr("I don’t have that saved.");
    }
    if (!data.enabled)
      return tr("Memory is off. Turn it on in Settings › Options.");
    addMemory(userData, text);
    reconnectSoon();
    return tr("Got it. I’ll remember that.");
  } catch (e) {
    return tr(e.message);
  }
}

// "Remember how you did that": save the last finished task as a workflow
// (replayed without the model, with the usual reviews) or a custom command.
function rememberTask(name) {
  const plan = rememberPlan(lastTask, name);
  if (!plan) return tr("There’s no finished task to remember yet.");
  try {
    if (plan.kind === "workflow") {
      saveWorkflow(
        workflowFile(app.getPath("userData")),
        plan.name,
        plan.lines,
      );
      lastTask = null;
      return plan.lines.includes("type {{text}}")
        ? tr("Saved. Say “run workflow {name} with …” to do it again.", {
            name: plan.name,
          })
        : tr("Saved. Say “run workflow {name}” to do it again.", {
            name: plan.name,
          });
    }
    const commands = cleanCommands([
      ...(config.customCommands || []).filter(
        (c) => c.say.toLowerCase() !== plan.say.toLowerCase(),
      ),
      { say: plan.say, do: plan.do },
    ]);
    config = { ...config, customCommands: commands };
    fs.writeFileSync(configPath, JSON.stringify(config), { mode: 0o600 });
    lastTask = null;
    return tr("Saved. Say “{say}” to do it again.", { say: plan.say });
  } catch (e) {
    return tr(e.message);
  }
}

// The local model for quick text jobs (dictation cleanup, voice edits, MCP
// picks): the same one the island uses. Never a cloud provider.
function quickModel() {
  if (process.env.SIDPILOT_SMALL_BASE_URL)
    return {
      baseUrl: process.env.SIDPILOT_SMALL_BASE_URL,
      model: process.env.SIDPILOT_SMALL_MODEL || "qwen3.5-2b",
    };
  if (smallServer) return { baseUrl: smallServer.baseUrl, model: "qwen3.5-2b" };
  if (visionServer)
    return { baseUrl: visionServer.baseUrl, model: localVisionModel };
  return { baseUrl: "http://127.0.0.1:8092/v1", model: "qwen3.5-2b" };
}

// Replace or Cancel on a voice edit's preview, pressed in the island.
async function voiceEditAnswer(apply) {
  if (!voiceEdit) return;
  if (!apply) return voiceEdit.cancel();
  if (busy || reviewing())
    return status(tr("Paused · Another action is pending."));
  const token = epoch;
  try {
    const done = await voiceEdit.approve({ signal: guard.signal });
    if (token === epoch) status(done);
  } catch (e) {
    if (token === epoch) status(tr(e.message));
  }
}
// Dictation mode: a separate configurable hotkey records speech and types
// the cleaned-up transcript into the focused field. Windows only, off by
// default. Settings can turn it on, off or change the key without a restart.
let dictationPoll = null;
function setupDictation() {
  clearInterval(dictationPoll);
  dictationPoll = null;
  dictation?.cancel();
  dictation = null;
  bar?.webContents.send("ui", "dictate", false);
  const keys = parseDictationHotkey(config.dictationHotkey);
  if (process.platform !== "win32" || !config.dictationEnabled || !keys.length)
    return;
  dictation = new Dictation({
    userData: app.getPath("userData"),
    request: fetch,
    act: (steps, localOnly) => act(steps, !!localOnly),
    appFocused,
    tr,
    language: languageCode(config.language),
    vocabulary: config.dictationVocabulary,
    smallModel: quickModel(),
  });
  const current = dictation;
  let held = false;
  dictationPoll = setInterval(() => {
    if (dictation !== current) return;
    const down = keys.every((code) => driver.keyHeld(code));
    if (down && !held) {
      held = true;
      // Never record over a voice session, a review or a running task.
      if (voice || busy || reviewing()) return;
      current.start();
      status(tr("Dictating…"));
      bar?.webContents.send("ui", "dictate", true);
    } else if (!down && held) {
      held = false;
      if (!current.recording) return;
      bar?.webContents.send("ui", "dictate", false);
      status("");
      current.stop().catch((e) => status(tr(e.message)));
    }
  }, 30);
}
async function runCommand(event, input) {
  if (typeof input !== "string" || !input.trim()) return;
  chooseDisplay();
  // "Hey <your name for SidPilot>, …" (Settings › Personalize).
  input = withoutName(input, config.assistantName);
  // Your own short commands, e.g. "good morning" → "open gmail then …".
  const custom = !busy && customCommand(input, config.customCommands);
  if (custom) input = custom;
  // While a task runs this is a correction; the model's rules refuse it.
  if (!busy && humanCheckRequest(input))
    return finish(
      tr(
        "SidPilot doesn’t solve CAPTCHAs or human checks. Please do that part yourself.",
      ),
    );
  const remember = !busy && rememberRequest(input);
  if (remember) return finish(rememberTask(remember.name));
  debugLog("input:", JSON.stringify(input));
  // "Then ..." while a task runs waits its turn instead of replacing it.
  const later = busy ? queuedText(input) : null;
  if (later) {
    status(
      tasks.add(later)
        ? tr("Queued") + " · " + later
        : tr("Too many requests waiting. Try again when one finishes."),
    );
    return;
  }
  if (waylandOnly) return waylandCommand(event, input);
  // "No, the other one" while the screen agent works adjusts that task. A
  // model that takes notes gets it with its next screen; otherwise the task
  // restarts from the current screen with the correction added.
  let direct = null;
  const fix = busy && agent ? correctionText(input) : null;
  if (fix) {
    if (live === agent.client && live?.correct?.(fix)) {
      status(tr("Got it") + " · " + fix);
      return;
    }
    direct = { task: agent.task, teach: agent.teach };
    input = `${agent.task}\n(While you were working, the user said: ${fix}. Treat it as a correction to this task and continue from the current screen.)`;
  } else {
    const lesson = teachRequest(input);
    if (lesson) {
      input = teachPrompt(lesson);
      direct = { task: input, teach: true };
    }
  }
  const command = direct
    ? undefined
    : numberCommand(input, numbers.active, config.language);
  if (command === undefined) numbers.clear();
  let step = direct
    ? null
    : command === undefined
      ? shortcuts.match(input, config.language)
      : { action: "numbers", command };
  let target = !direct && !step && pointTarget(input, config.language);
  const saved = !direct && isWorkflow(input);
  // File operations stay local on GNOME. Replay still requests sharing.
  const localWorkflow = driver.gnome && saved && managesWorkflows(input);
  // "Open <app>" goes to the island first: its catalogue opens installed
  // apps by their Start menu ID. opensky's fixed list (chrome.exe, Store IDs)
  // is only the fallback. Folders keep the local command.
  const openApp =
    step?.action === "open" && !folders.includes(step.text) && !!island;
  // "Remember that my editor is VS Code", "what do you remember about me",
  // "forget my editor". Kept in memories.json on this computer only.
  const remembering = !direct && !saved && !step && memoryCommand(input);
  if (remembering) return finish(memoryReply(remembering));
  // "use <MCP server> to …": the local model picks the tool, the person
  // approves the exact call, the result is shown as text.
  if (!direct && !saved && !step && mcp && mcpRequest(input, mcp.servers)) {
    const token = epoch;
    busy = true;
    ui("busy", true);
    watchEscape();
    status(tr("Asking the MCP server…"));
    const { baseUrl, model } = quickModel();
    let reply;
    try {
      reply = await runMcpRequest({
        mcp,
        ask: localAsk({ baseUrl, model, request: fetch }),
        input,
        signal: guard.signal,
        tr,
      });
    } catch (e) {
      reply = tr(e.message);
    }
    if (token === epoch) finish(reply);
    return;
  }
  // Voice-edit the selection ("make this shorter", "fix the grammar"):
  // checked before the assistant so a chat model never answers it instead.
  // The rewrite is only previewed; Replace in the island types it.
  if (!direct && !saved && !step && voiceEdit?.detect(input)) {
    const token = epoch;
    try {
      status(tr("Rewriting the selection…"));
      await voiceEdit.edit(input, { signal: guard.signal });
    } catch (e) {
      if (token === epoch) status(tr(e.message));
    }
    return;
  }
  if (!direct && !saved && (!step || openApp) && island) {
    const token = epoch;
    busy = true;
    ui("busy", true);
    // Esc stops the fast assistant too: Start search, YouTube, research.
    watchEscape();
    const message = await island
      .handle(input)
      .catch((e) => (debugLog("assistant failed:", e.message), null));
    debugLog("assistant:", JSON.stringify(message));
    if (token !== epoch) return;
    const rest = message && typeof message === "object" ? message.rest : null;
    if (message && !rest) return finish(message);
    busy = false;
    ui("busy", false);
    globalShortcut.unregister("Escape");
    if (rest) {
      // The assistant did the start ("open claude"); the screen agent does
      // the rest, told what already happened.
      if (!configured())
        return finish(
          message.message +
            " · " +
            tr("Choose a model in Settings to do the rest."),
        );
      input = `${rest}\n(SidPilot already did this: ${message.message}. Continue from the current screen.)`;
      step = null;
      target = false;
    }
  }
  if (!saved && !step && !configured() && !target) {
    ui("setup", input);
    return;
  }
  if (live) live.interrupt();
  else cancel();
  agent = null;
  teaching = !!direct?.teach;
  watchEscape();
  clearTimeout(idleTimer);
  const token = epoch;
  busy = true;
  ui("busy", true);
  try {
    // Only grant a release window to Enter already held at submission.
    // A button submit or a later keypress must use the normal input guard.
    const enterHeld = driver.enterHeld?.();
    // Wayland has no local control map. Don't open GNOME's screen-sharing
    // dialog just to report that a number command has no matching control.
    if (!localWorkflow && (command === undefined || !compositor))
      await release();
    if (token !== epoch) return;
    if (enterHeld) {
      await waitInputRelease(token);
      if (token !== epoch) return;
    }

    if (saved) {
      await delay(35);
      if (token !== epoch) return;
      const { signal } = guard;
      const result = await runWorkflow(input, false);
      if (token === epoch && !signal.aborted) finish(result);
    } else if (step) {
      if (!["label", "open", "record"].includes(step.action)) await delay(35);
      if (token !== epoch) return;
      debugLog("local step:", JSON.stringify(step));
      const result =
        step.action === "numbers"
          ? await navigate(step.command)
          : await act([step], true);
      if (token === epoch) {
        shortcuts.completed(step);
        finish(result || tr("Done"));
      }
    } else {
      if (target) {
        arm();
        status(tr("Looking…"));
      }
      if (!direct && (await guard.point(input, config.language))) {
        if (token === epoch) finish(tr("Marked"));
        return;
      }
      if (token !== epoch) return;
      // Windows UI Automation fast path: click a named control directly
      // instead of sending a screenshot to the vision model. Falls through to
      // vision when no control matches. The click still requires approval.
      if (
        process.platform === "win32" &&
        !direct &&
        !step &&
        !target &&
        !saved &&
        !teaching
      ) {
        const fast = await uiaNamedClick(input);
        if (token !== epoch) return;
        if (fast !== null) {
          finish(fast);
          return;
        }
      }
      if (!configured()) {
        finish(tr("Couldn’t match a control in the active window."));
        ui("setup", input);
        return;
      }
      const client = connect();
      agent = { client, task: direct?.task ?? input, teach: teaching };
      if (!fix) taskLog = [];
      const request = client.ask(input);
      // Realtime starts its own epoch synchronously inside ask().
      const requestEpoch = epoch;
      await request.catch((e) => {
        if (requestEpoch === epoch) client.fail(e.message);
      });
    }
  } catch (e) {
    debugLog("failed:", e.message);
    if (token === epoch) stop(e.message);
  }
}
// Settings live in the bar's page: open them there. The bar window shows
// for as long as they are open (see the "resize" handler).
function openSettingsWindow() {
  if (!bar || bar.isDestroyed()) return;
  ui("setup", "");
}
function windowFor(file, options) {
  const win = new BrowserWindow({
    frame: false,
    transparent: true,
    resizable: false,
    hasShadow: false,
    show: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      sandbox: true,
      contextIsolation: true,
      backgroundThrottling: false,
    },
    ...options,
  });
  win.setAlwaysOnTop(true, "floating");
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.loadFile(path.join(__dirname, file + ".html"));
  return win;
}
function cleanup() {
  cue.dispose();
  island?.dispose();
  island = null;
  smallServer?.stop();
  smallServer = null;
  visionServer?.stop();
  visionServer = null;
  numbers.clear();
  guard.reset();
  appAccess.reset();
  cue.hide();
  epoch++;
  disarm();
  stopActiveWatch?.();
  stopActiveWatch = null;
  clearTimeout(idleTimer);
  clearTimeout(escapeTimer);
  clearTimeout(clearMarks);
  updates.schedule(false);
  driver.close?.();
  closeLabelWorker();
  live?.close();
  live = null;
  auth?.close();
  auth = null;
}
if (relaunch) {
  app.relaunch({
    // An AppImage unmounts its own executable when it exits.
    execPath: process.env.APPIMAGE || process.execPath,
    args: [...process.argv.slice(1), "--ozone-platform=x11"],
  });
  app.exit();
} else if (
  !app.requestSingleInstanceLock({ waylandOnly }) ||
  process.argv.includes("--stop")
)
  app.quit();
else
  app.whenReady().then(() => {
    startedAtLogin = login.launchedAtLogin();
    locale = language(app.getPreferredSystemLanguages()[0] || app.getLocale());
    configPath = path.join(app.getPath("userData"), "preferences.json");
    if (!localModelsOnly)
      localModelsOnly = localAi.enabled(app.getPath("userData"));
    if (driver.gnome) {
      const file = path.join(app.getPath("userData"), "gnome-session");
      driver.portal.token = {
        load: () => {
          try {
            return fs.readFileSync(file, "utf8");
          } catch {
            return null;
          }
        },
        save: (token) => fs.writeFileSync(file, token, { mode: 0o600 }),
      };
      // GNOME has its own stop button. Stop listening too, not just sharing.
      driver.portal.ended = (message) => {
        if (busy || voice) stop(message);
      };
    }
    if (fs.existsSync(configPath)) {
      try {
        const saved = JSON.parse(fs.readFileSync(configPath, "utf8"));
        if (saved && typeof saved === "object")
          config = waylandOnly ? { language: saved.language } : saved;
      } catch {
        console.warn("Could not read preferences. Using defaults.");
      }
    }
    session.defaultSession.setDisplayMediaRequestHandler(
      async (req, callback) => {
        if (waylandOnly || req.frame !== bar.webContents.mainFrame)
          return callback({});
        const token = epoch;
        const selected = driver.gnome && driver.portal.bounds;
        if (driver.gnome && !selected) return callback({});
        try {
          const sources = await desktopCapturer.getSources({
            types: ["screen"],
            thumbnailSize: { width: 0, height: 0 },
          });
          if (token !== epoch) return callback({});
          if (driver.gnome) {
            const source =
              selected === driver.portal.bounds &&
              portalSource(sources, screen.getAllDisplays(), selected);
            return callback(source ? { video: source } : {});
          }
          const video =
            sources.find((s) => s.display_id === String(controlled().id)) ||
            (sources.length === 1 ? sources[0] : null);
          callback(video ? { video } : {});
        } catch {
          callback({});
        }
      },
    );
    // GNOME forgets skipTaskbar when a window hides, then announces that it
    // “is ready” each time it returns. A toolbar never gets that notification.
    const type = driver.gnome ? { type: "toolbar" } : {};
    overlay = windowFor("overlay", {
      focusable: false,
      ...type,
      ...primary().bounds,
    });
    overlay.setIgnoreMouseEvents(true);
    bar = windowFor("bar", {
      ...compact,
      ...(mac ? { type: "panel" } : type),
    });
    visibility = new Visibility(bar);
    if (waylandOnly)
      bar.on("blur", () => {
        previous = undefined;
      });
    bar.setBounds(layout.place(primary().workArea, null, compact.height));
    // Local-only: start the screen model now so the first request is warm.
    if (localModelsOnly)
      visionServer = smallModel.start({
        userData: app.getPath("userData"),
        role: "vision",
        timeoutMs: 180000,
      });
    if (process.platform === "win32" && config.island !== false)
      try {
        // The small local model for quick requests, if one is set up.
        // Without one, Built-in AI's vision model answers them too.
        const shareVision =
          visionServer &&
          !smallModel.check(
            smallModel.settings({ userData: app.getPath("userData") }),
          );
        smallServer =
          process.env.SIDPILOT_SMALL_BASE_URL || shareVision
            ? null
            : smallModel.start({ userData: app.getPath("userData") });
        island = islandMain.start({
          electron: {
            BrowserWindow,
            ipcMain,
            shell,
            app,
            desktopCapturer,
            screen,
            clipboard,
          },
          // A lone "next tab" or "screenshot" keeps SidPilot's own local
          // command, which works in any app; the island takes them in chains.
          ownCommand: (text) => !!shortcuts.match(text, config.language),
          driver,
          userData: app.getPath("userData"),
          primary,
          openWindowsApp,
          windowsApps,
          onPushToTalk: pushToTalk,
          // Local-only (or SIDPILOT_SPEECH=windows): Windows' own offline
          // recognizer, kept loaded, so speech is ready on key release.
          // SIDPILOT_SPEECH=whisper keeps the bar's Whisper voice instead.
          onSpeech:
            process.env.SIDPILOT_SPEECH !== "whisper" &&
            (localModelsOnly || process.env.SIDPILOT_SPEECH === "windows")
              ? (text) => runCommand(null, text)
              : null,
          onOpen: show,
          onSettings: openSettingsWindow,
          onEdit: (apply) => voiceEditAnswer(apply),
          // Typed into the island: hand the keyboard back to the window the
          // person was in, then run it like a bar command.
          onAsk: (text) => {
            if (previous) driver.focus?.(previous);
            runCommand(null, text);
          },
          smallModel: smallServer
            ? { baseUrl: smallServer.baseUrl, ready: smallServer.ready }
            : shareVision && !process.env.SIDPILOT_SMALL_BASE_URL
              ? {
                  baseUrl: visionServer.baseUrl,
                  model: localVisionModel,
                  ready: visionServer.ready,
                }
              : {},
        });
      } catch (e) {
        // The island is optional; the bar keeps working without it.
        console.error("Island:", e.message);
      }
    if (island) keepHidden(bar, () => settingsOpen);
    // Voice-edit the selection: "make it shorter", "make it more formal",
    // "fix the grammar". Rewrites the clipboard selection with the local
    // small model and previews it in the island reading view.
    if (island && process.platform === "win32" && driver.press) {
      const { frontProgram } = require("./window-control");
      voiceEdit = new VoiceEdit({
        request: fetch,
        pressKeys: (keys) => driver.press(keys),
        act: (steps, localOnly) => act(steps, !!localOnly),
        appFocused,
        frontProgram,
        activeWindow: () => driver.active(),
        clipboard,
        tr,
        showPreview: (text) => island.widgets.showEdit(text),
        smallModel: quickModel(),
        endPreview: () => island.widgets.endEdit(),
      });
    }
    // MCP client: local stdio servers whose tools are available to the screen
    // agent and assistant. Every tool call goes through review unless safe.
    // A tool that isn't marked "run without asking" waits for this dialog.
    // Cancel is the default; only the person's click runs it.
    mcp = makeMCP(app.getPath("userData"), {
      approve: async ({ server, tool, args }) => {
        const detail = JSON.stringify(args, null, 2);
        const { response } = await dialog.showMessageBox({
          type: "question",
          buttons: [tr("Cancel"), tr("Run")],
          defaultId: 0,
          cancelId: 0,
          noLink: true,
          title: "SidPilot",
          message: tr("Run the MCP tool {tool} from {server}?", {
            tool,
            server,
          }),
          detail: detail.length > 1500 ? detail.slice(0, 1500) + "…" : detail,
        });
        return response === 1;
      },
    });
    app.on("will-quit", () => mcp?.stop());
    setupDictation();
    if (process.platform === "win32")
      stopActiveWatch = watchActiveWindow(bar, () => {
        previous = driver.active();
      });
    const toggle = () => {
      if (island) {
        if (island.typing()) island.closeInput();
        else show();
      } else if (bar.isFocused()) {
        stop();
        bar.hide();
      } else show();
    };
    // XWayland only sees keys while one of its own windows has focus, so a
    // shortcut registered here would look set up and then do nothing.
    shortcut =
      driver.gnome || waylandOnly
        ? tr("Tray only")
        : globalShortcut.register("Control+Space", toggle)
          ? "Ctrl + Space"
          : globalShortcut.register("Alt+Space", toggle)
            ? "Alt + Space"
            : tr("Tray only");
    tray = new Tray(
      nativeImage
        .createFromPath(path.join(__dirname, "../assets/tray.png"))
        .resize({ width: 18, height: 18 }),
    );
    tray.setToolTip("SidPilot");
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: tr("Show SidPilot"), click: show },
        { label: tr("Stop"), click: () => stop() },
        {
          label: tr("Settings…"),
          visible: !!island,
          click: openSettingsWindow,
        },
        {
          label: tr("Check for Updates…"),
          visible: !waylandOnly,
          click: () => updates.check(),
        },
        { type: "separator" },
        { label: tr("Quit SidPilot"), click: () => app.quit() },
      ]),
    );
    tray.on("click", show);
    if (!waylandOnly) updates.schedule(config.automaticUpdates);
    // macOS activates the app on its first launch. That must not reveal a
    // login start; a later Dock click still opens the bar.
    app.on("activate", () => {
      if (!startedAtLogin || barReady) show();
    });
    app.on("second-instance", (_, argv, _cwd, data) => {
      if (argv.includes("--stop")) {
        stop();
        if (!bar.isDestroyed()) bar.hide();
      } else if (
        !argv.includes(LOGIN_FLAG) &&
        Boolean(data?.waylandOnly) === waylandOnly
      )
        show();
    });
    function displayChanged() {
      if (bar.isDestroyed()) return;
      if (busy || reviewing() || numbers.active || numberedEpoch === epoch)
        stop(tr("Display changed. Ask again."));
      position();
    }
    screen.on("display-metrics-changed", displayChanged);
    screen.on("display-removed", displayChanged);
    if (waylandOnly) screen.on("display-added", displayChanged);
    // A login launch waits in the tray; the shortcut and tray menu still work.
    bar.once("ready-to-show", () => {
      barReady = true;
      // With the island there is no bar to show; the S is already up.
      if (!startedAtLogin && !island) visibility.showOnReady(show, voice);
    });
    bar.on("closed", () => {
      cleanup();
      app.quit();
    });
  });
app.on("will-quit", () => {
  cleanup();
  globalShortcut.unregisterAll();
});
