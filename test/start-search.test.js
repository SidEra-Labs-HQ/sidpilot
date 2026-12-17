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
