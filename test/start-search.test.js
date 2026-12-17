const test = require("node:test");
const assert = require("node:assert/strict");
const { startSearch, searchable, START_CLASS } = require("../app/start-search");
const { parse } = require("../app/assistant/intents");
const { Actions } = require("../app/assistant/actions");

// A desktop where Ctrl+Esc brings the Start menu (window 2n) to the front.
function fakeDesktop({ opens = true, closesAfterTyping = false } = {}) {
  const log = [];
  let front = 1n;
  let ctrl = false;
  return {
    log,
    active: () => front,
    windowClass: (w) => (w === 2n ? START_CLASS : "Chrome_WidgetWin_1"),
    keyHeld: () => false,
    typing: () => false,
    key(code, down) {
      log.push((down ? "+" : "-") + code);
      if (code === 0x11) ctrl = down;
      if (code === 0x1b && down && ctrl && opens) front = 2n;
    },
    type(text) {
      log.push("type " + text);
      if (closesAfterTyping) front = 1n;
    },
  };
}
const quick = { wait: async () => {}, focusMs: 0, resultsMs: 0 };

test("Start search opens Start, types only the name, then presses Enter", async () => {
  const driver = fakeDesktop();
  await startSearch("obs studio", { driver, ...quick });
  assert.deepEqual(driver.log, [
    "+17",
    "+27",
    "-27",
    "-17",
    "type obs studio",
    "+13",
    "-13",
  ]);
});

test("Start search never types anywhere but the Start menu", async () => {
  await assert.rejects(
    startSearch("blender", { driver: fakeDesktop({ opens: false }), ...quick }),
    /didn't open/,
  );
  const away = fakeDesktop({ closesAfterTyping: true });
  await assert.rejects(
    startSearch("blender", { driver: away, ...quick }),
    /closed/,
  );
  assert.ok(!away.log.includes("+13"), "no Enter once Start lost focus");
});

test("only short plain names are typed into Start", async () => {
  for (const ok of [
    "blender",
    "obs studio",
    "notepad++",
    "c.a.d",
    "visual studio code",
  ])
    assert.ok(searchable(ok), ok);
  for (const bad of [
    "cmd /c del x",
    "C:\\Windows\\x.exe",
    "http://x",
    "a",
    '"x"',
    "x; y",
    "one two three four five six",
    "-help",
  ])
    assert.ok(!searchable(bad), bad);
  const driver = fakeDesktop();
  await assert.rejects(
    startSearch("powershell -c x:", { driver, ...quick }),
    /can't be searched/,
  );
  assert.deepEqual(driver.log, []);
});

test("an unknown app name goes to Start; screen and file requests don't", () => {
  const { Catalog } = require("../app/assistant/catalog");
  const catalog = new Catalog({
    startApps: ["Blender", "OBS Studio", "Phone Link", "C:\\x.exe"],
  });
  assert.deepEqual(parse("open blender", { catalog }), {
    intent: "open.search",
    name: "Blender",
  });
  assert.deepEqual(parse("launch obs studio", { catalog }), {
    intent: "open.search",
    name: "OBS Studio",
  });
  for (const no of [
    "open the last email",
    "open my report",
    "go to blender",
    "open blender and delete it",
    "open a new tab",
  ])
    assert.notEqual(parse(no, { catalog })?.intent, "open.search", no);
});

test("a failed direct launch falls back to Start search", async () => {
  const searched = [];
  const widgets = {
    say(t) {
      this.message = t;
    },
  };
  const actions = new Actions({
    widgets,
    launch: async () => {
      throw Error("x.exe isn't installed.");
    },
    startSearch: async (name) => searched.push(name),
  });
  await actions.run({
    intent: "open.app",
    app: { id: "x", label: "Blender", run: "x.exe" },
  });
  assert.deepEqual(searched, ["Blender"]);
  await actions.run({ intent: "open.search", name: "OBS Studio" });
  assert.deepEqual(searched, ["Blender", "OBS Studio"]);
  const plain = new Actions({
    widgets,
    launch: async () => {
      throw Error("gone");
    },
  });
  await assert.rejects(
    plain.run({
      intent: "open.app",
      app: { id: "x", label: "X", run: "x.exe" },
    }),
    /gone/,
  );
});

test("Start apps keep a safe app ID and open by it", async () => {
  const { Catalog } = require("../app/assistant/catalog");
  const catalog = new Catalog();
  // The test paths aren't on this disk: count every program as present.
  catalog.setStartApps(
    [
      { name: "Google Chrome", appId: "Chrome" },
      { name: "Chrome Remote Desktop", appId: "crd" },
      { name: "WhatsApp", appId: "5319275A.WhatsAppDesktop_cv1g1gvanyjgm!App" },
      { name: "Evil", appId: "https://example.com" },
      { name: "Evil Two", appId: 'x" & calc' },
      { name: "Evil Three", appId: "ms-settings:privacy" },
      {
        name: "Spotify",
        appId: "C:\\Users\\u\\AppData\\Roaming\\Spotify\\Spotify.exe",
      },
    ],
    { exists: () => true },
  );
  assert.equal(catalog.app("chrome").appId, "Chrome");
  assert.equal(catalog.app("google chrome").appId, "Chrome");
  assert.equal(catalog.app("whatsapp").label, "WhatsApp");
  assert.match(catalog.app("whatsapp").appId, /WhatsAppDesktop/);
  assert.match(catalog.app("spotify").appId, /Spotify\.exe$/);
  for (const bad of ["evil", "evil two", "evil three"])
    assert.equal(catalog.app(bad)?.appId, undefined, bad);
  assert.equal(catalog.app("blender"), null);

  const opened = [];
  const launched = [];
  const actions = new Actions({
    widgets: { say() {} },
    openAppId: async (id) => opened.push(id),
    launch: async (x) => launched.push(x),
  });
  await actions.run({ intent: "open.app", app: catalog.app("chrome") });
  assert.deepEqual(opened, ["Chrome"]);
  assert.deepEqual(launched, []);
});

test("an app that isn't installed is named, and nothing opens", async () => {
  const { Catalog } = require("../app/assistant/catalog");
  const catalog = new Catalog({ startApps: ["Calculator"] });
  assert.deepEqual(parse("open blender", { catalog }), {
    intent: "open.missing",
    name: "blender",
  });
  assert.equal(parse("launch slack", { catalog })?.intent, "open.missing");
  // Before Get-StartApps answers, nothing is called missing.
  assert.equal(parse("open blender", { catalog: new Catalog() }), null);
  for (const no of ["open the last email", "open my report", "go to blender"])
    assert.notEqual(parse(no, { catalog })?.intent, "open.missing", no);
  const opened = [];
  const actions = new Actions({
    widgets: { say() {} },
    openExternal: async (u) => opened.push(u),
    startSearch: async (n) => opened.push(n),
  });
  await assert.rejects(
    actions.run({ intent: "open.missing", name: "obs studio" }),
    /Obs Studio isn't installed/,
  );
  assert.deepEqual(opened, []);
});

test("find my file called x searches for x", () => {
  const { Catalog } = require("../app/assistant/catalog");
  assert.deepEqual(
    parse("find my file called budget 2026", { catalog: new Catalog() }),
    { intent: "file.find", query: "budget 2026" },
  );
});

test("installed Start names are found by a short name, never invented", () => {
  const { Catalog } = require("../app/assistant/catalog");
  const catalog = new Catalog({
    startApps: ["Google Chrome", "Chrome Remote Desktop", "Sticky Notes"],
  });
  assert.equal(catalog.startName("Google Chrome"), "Google Chrome");
  assert.equal(catalog.startName("sticky note"), "Sticky Notes");
  assert.equal(catalog.startName("slack"), null);
  assert.equal(catalog.startName("C:\\x.exe"), null);
});

test("a Start entry whose program is gone counts as not installed", () => {
  const { Catalog, missingProgram } = require("../app/assistant/catalog");
  const env = { LOCALAPPDATA: "C:\\L", ProgramW6432: "C:\\PF" };
  const files = new Set(["C:\\L\\Discord", "C:\\PF\\VLC\\vlc.exe"]);
  const exists = (f) => files.has(f);
  // Only the updater and a .dead marker left: no app-1.0.0 folder.
  const readdir = () => [".dead", "Update.exe"];
  assert.equal(
    missingProgram("com.squirrel.Discord.Discord", { exists, env, readdir }),
    true,
  );
  assert.equal(
    missingProgram("com.squirrel.Discord.Discord", {
      exists,
      env,
      readdir: () => ["app-1.0.9", "Update.exe"],
    }),
    false,
  );
  const vlc = "{6D809377-6AF0-444B-8957-A3773F02200E}\\VLC\\vlc.exe";
  assert.equal(missingProgram(vlc, { exists, env }), false);
  assert.equal(
    missingProgram("{6D809377-6AF0-444B-8957-A3773F02200E}\\Gone\\x.exe", {
      exists,
      env,
    }),
    true,
  );
  assert.equal(
    missingProgram("Microsoft.WindowsCalculator_8wekyb3d8bbwe!App", {
      exists,
      env,
    }),
    false,
  );
  const catalog = new Catalog({
    installed: { discord: "C:\\Start Menu\\Discord.lnk" },
  });
  catalog.setStartApps(
    [
      {
        name: "Discord",
        appId: "{6D809377-6AF0-444B-8957-A3773F02200E}\\Gone\\Discord.exe",
      },
      { name: "VLC media player", appId: vlc },
    ],
    { exists, env },
  );
  assert.equal(catalog.app("discord"), null);
  assert.equal(parse("open discord", { catalog })?.intent, "open.missing");
  assert.equal(parse("open vlc", { catalog })?.intent, "open.app");
});
