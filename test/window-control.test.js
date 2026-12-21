const test = require("node:test");
const assert = require("node:assert/strict");
const { control, minimizeAll, belongs } = require("../app/window-control");
const { parse } = require("../app/assistant/intents");
const { Catalog } = require("../app/assistant/catalog");
const { Actions, searchUrl } = require("../app/assistant/actions");

const windows = [
  { hwnd: 1, title: "Untitled - Notepad", exe: "C:\\W\\Notepad.exe" },
  { hwnd: 2, title: "Calculator", exe: "C:\\W\\ApplicationFrameHost.exe" },
  {
    hwnd: 3,
    title: "New tab - Microsoft\u200b Edge",
    exe: "C:\\E\\msedge.exe",
  },
  { hwnd: 4, title: "Notes about Notepad", exe: "C:\\W\\winword.exe" },
  { hwnd: 5, title: "VLC media player", exe: "C:\\P\\VideoLAN\\VLC\\vlc.exe" },
];

test("windows belong to an app by title or program", () => {
  const notepad = { label: "Notepad", run: "notepad.exe" };
  assert.deepEqual(
    windows.filter((w) => belongs(w, notepad)).map((w) => w.hwnd),
    [1],
    "a title that only mentions the app doesn't count",
  );
  assert.ok(belongs(windows[2], { label: "Microsoft Edge" }));
  assert.ok(
    belongs(windows[4], {
      label: "VLC",
      appId: "{6D809377-6AF0-444B-8957-A3773F02200E}\\VideoLAN\\VLC\\vlc.exe",
    }),
  );
  assert.ok(!belongs(windows[1], { label: "Notepad" }));
});

test("every target is found first, then each window changes once", () => {
  const done = [];
  const act = (op, hwnd) => done.push([op, hwnd]);
  const list = () => windows;
  assert.equal(control("close", { label: "Calculator" }, { list, act }), 1);
  assert.equal(control("minimize", { label: "Photoshop" }, { list, act }), 0);
  assert.equal(minimizeAll({ list, act }), 5);
  assert.deepEqual(done.slice(0, 1), [["close", 2]]);
  assert.throws(() => control("delete", { label: "x" }, { list, act }));
});

test("window commands are understood; a model can't close windows", async () => {
  const catalog = new Catalog({ startApps: ["Calculator"] });
  const p = (t) => parse(t, { catalog });
  assert.equal(p("close notepad").op, "close");
  assert.equal(p("quit calculator").op, "close");
  assert.equal(p("minimise notepad").op, "minimize");
  assert.equal(p("maximize this window").active, true);
  assert.equal(p("switch to calculator").op, "focus");
  assert.equal(p("show desktop").op, "minimizeAll");
  assert.equal(p("close photoshop").name, "Photoshop");
  for (const no of ["close the last email", "close this tab", "close the deal"])
    assert.notEqual(p(no)?.intent, "window", no);
  const said = [];
  const actions = new Actions({
    widgets: {
      say(t) {
        said.push(t);
        this.message = t;
      },
    },
    windows: async (op, app) => (app.label === "Photoshop" ? 0 : 2),
  });
  await actions.run(p("close notepad"));
  await actions.run(p("close photoshop"));
  assert.deepEqual(said, ["Closing Notepad", "Photoshop isn't open"]);
});

test("searching inside a site opens that site's own search", () => {
  const p = (t) => parse(t, { catalog: new Catalog() });
  // "go to X and find Y" opens the site; the screen agent types the search.
  assert.deepEqual(p("go to walmart and find an alienware laptop"), {
    intent: "open.site",
    name: "walmart",
    url: "https://www.walmart.com/",
    rest: "On Walmart, click the search box at the top of the page, type alienware laptop and press Enter. Stop when the results show.",
  });
  assert.equal(p("find a ps5 on ebay").engine, "ebay");
  assert.equal(p("search amazon for usb c charger").engine, "amazon");
  assert.equal(p("look up rtx 5090 on best buy").engine, "best buy");
  assert.equal(
    searchUrl("alienware laptop", "walmart"),
    "https://www.walmart.com/search?q=alienware%20laptop",
  );
  assert.equal(searchUrl("x", "nope"), "https://duckduckgo.com/?q=x");
});

test("opening an app that is already open brings it forward", async () => {
  const calls = [];
  const make = (count) =>
    new Actions({
      widgets: { say() {} },
      openAppId: async (id) => calls.push(["open", id]),
      windows: async (op) => (calls.push([op]), op === "find" ? count : 1),
    });
  const app = { id: "s", label: "Settings", appId: "windows.settings!App" };
  const one = make(1);
  one.settleMs = 0;
  await one.run({ intent: "open.app", app });
  assert.deepEqual(calls, [["find"], ["open", app.appId], ["find"], ["focus"]]);
  calls.length = 0;
  const none = make(0);
  await none.run({ intent: "open.app", app });
  assert.deepEqual(
    calls,
    [["find"], ["open", app.appId]],
    "a fresh app opens alone",
  );
});

test("Esc stops a request with several steps before the next one", async () => {
  const opened = [];
  const controller = new AbortController();
  const actions = new Actions({
    widgets: { say() {} },
    openAppId: async (id) => {
      opened.push(id);
      controller.abort();
    },
  });
  const app = (label) => ({ id: label, label, appId: label + "!App" });
  await assert.rejects(
    actions.run(
      {
        intent: "multi",
        parts: [
          { intent: "open.app", app: app("One") },
          { intent: "open.app", app: app("Two") },
        ],
      },
      { signal: controller.signal },
    ),
    /Stopped/,
  );
  assert.deepEqual(opened, ["One!App"]);
});
