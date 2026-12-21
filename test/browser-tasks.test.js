const test = require("node:test");
const assert = require("node:assert/strict");
const { Catalog } = require("../app/assistant/catalog");
const { Widgets } = require("../app/assistant/widgets");
const { Actions } = require("../app/assistant/actions");
const { Assistant } = require("../app/assistant");
const { parse, handoff } = require("../app/assistant/intents");
const {
  browserKey,
  browserOfExe,
  browserPaths,
} = require("../app/assistant/browser");

const catalog = new Catalog({
  installed: { Brave: "C:\\Start Menu\\Brave.lnk" },
});
const now = new Date(2026, 11, 20, 14, 0).getTime();
const p = (text) => parse(text, { catalog, now });

function setup({ front = () => "brave" } = {}) {
  const calls = [];
  const widgets = new Widgets({ now: () => now });
  const actions = new Actions({
    widgets,
    now: () => now,
    openExternal: async (u) => calls.push(["url", u]),
    openPath: async (x) => calls.push(["path", x]),
    showItemInFolder: async () => {},
    launch: async (exe) => calls.push(["launch", exe]),
    pressVk: async () => {},
    press: async (keys) => calls.push(["press", keys]),
    frontBrowser: async () => front(),
    openIn: async (key, url) => calls.push(["in", key, url]),
    screenshot: async () =>
      require("node:path").join("Pictures", "Screenshots", "SidPilot 1.png"),
    sleep: async () => {},
  });
  return { calls, actions, assistant: new Assistant({ catalog, actions }) };
}

test("a chain of commands, with or without 'and', runs in order", () => {
  for (const text of [
    "open brave and open youtube open another tab and open github",
    "open brave then go to youtube then open a new tab then go to github",
    "open brave, open youtube, new tab, open github",
  ]) {
    const got = p(text);
    assert.equal(got?.intent, "multi", text);
    assert.deepEqual(
      got.parts.map((x) => x.intent + (x.op ? ":" + x.op : "")),
      ["open.app", "open.site", "tab:new", "open.site"],
      text,
    );
  }
});

test("tab, page and screenshot commands", () => {
  const cases = {
    "open a new tab": "new",
    "open another tab": "new",
    "new tab": "new",
    "close this tab": "close",
    "next tab": "next",
    "switch to the previous tab": "previous",
    "reopen the closed tab": "reopen",
    "go back": "back",
    "go forward": "forward",
    "refresh the page": "reload",
  };
  for (const [text, op] of Object.entries(cases))
    assert.deepEqual(p(text), { intent: "tab", op }, text);
  for (const text of ["take a screenshot", "screenshot", "capture my screen"])
    assert.deepEqual(p(text), { intent: "screenshot" }, text);
  // "go back to spotify" is still a window switch, not a page back.
  assert.equal(p("go back to spotify")?.intent, "window");
});

test("a site in a named browser, and GitHub repository searches", () => {
  assert.deepEqual(p("open github in brave"), {
    intent: "open.site",
    name: "github",
    url: "https://github.com/",
    browser: "brave",
  });
  assert.equal(p("open youtube in a new tab")?.url, "https://www.youtube.com/");
  assert.equal(p("open github in my notes"), null);
  for (const text of [
    "find repos for local llm agents",
    "go to github and find repos for local llm agents",
  ])
    assert.deepEqual(
      p(text),
      { intent: "search", query: "local llm agents", engine: "github repos" },
      text,
    );
});

test("a bare command word splits only after a command with a fixed target", () => {
  // Free text keeps its words: this is one search, not a search and an open.
  assert.deepEqual(p("search youtube for how to open a jar"), {
    intent: "search",
    query: "how to open a jar",
    engine: "youtube",
  });
  assert.equal(p("set a timer for 5 minutes and click the button"), null);
});

test("the start of a long task runs now and the rest goes to the screen agent", () => {
  assert.deepEqual(
    handoff(
      "open claude and in a new chat give it this prompt: find the best vision models",
      { catalog },
    ),
    {
      parts: [
        { intent: "open.site", name: "claude", url: "https://claude.ai/" },
      ],
      rest: "in a new chat give it this prompt: find the best vision models",
    },
  );
  const h = handoff(
    "open brave, open youtube and play the newest mkbhd video then summarise the comments",
    { catalog },
  );
  assert.deepEqual(
    h.parts.map((x) => x.intent),
    ["open.app", "open.site"],
  );
  assert.equal(
    h.rest,
    "play the newest mkbhd video then summarise the comments",
  );
  // Nothing matched, nothing left, or a request to type/run/delete: no split.
  assert.equal(handoff("summarise this page", { catalog }), null);
  assert.equal(handoff("open youtube", { catalog }), null);
  assert.equal(handoff("run cmd and type format c:", { catalog }), null);
  assert.equal(handoff("open notepad and type my password", { catalog }), null);
});

test("the assistant reports the rest of a long task", async () => {
  const { calls, assistant } = setup();
  const got = await assistant.handle(
    "go to claude and start a new chat about vision models",
  );
  assert.equal(got.handled, true);
  assert.equal(got.rest, "start a new chat about vision models");
  assert.deepEqual(calls, [["url", "https://claude.ai/"]]);
});

test("sites after 'open brave' open in Brave; blank tabs before a site are skipped", async () => {
  const { calls, actions } = setup();
  await actions.run(
    p("open brave and open youtube open another tab and open github"),
  );
  assert.deepEqual(calls, [
    ["path", "C:\\Start Menu\\Brave.lnk"],
    ["in", "brave", "https://www.youtube.com/"],
    ["in", "brave", "https://github.com/"],
  ]);
});

test("a GitHub home page right before a GitHub search is skipped", async () => {
  const { calls, actions } = setup();
  await actions.run({
    intent: "multi",
    parts: [
      { intent: "open.site", name: "github", url: "https://github.com/" },
      { intent: "search", query: "agents", engine: "github repos" },
    ],
  });
  assert.deepEqual(calls, [
    ["url", "https://github.com/search?type=repositories&q=agents"],
  ]);
});

test("tab keys go only to a browser in front", async () => {
  const { calls, actions } = setup();
  assert.match(await actions.run({ intent: "tab", op: "new" }), /New tab/);
  assert.match(await actions.run({ intent: "tab", op: "close" }), /Closed/);
  assert.deepEqual(calls, [
    ["press", "primary+t"],
    ["press", "primary+w"],
  ]);

  const none = setup({ front: () => null });
  await assert.rejects(
    none.actions.run({ intent: "tab", op: "close" }),
    /Bring a browser window to the front/,
  );
  assert.deepEqual(none.calls, []);

  // Focus moved to another app between the check and the keys: nothing pressed.
  let n = 0;
  const moved = setup({ front: () => (n++ ? null : "chrome") });
  await assert.rejects(
    moved.actions.run({ intent: "tab", op: "close" }),
    /lost focus/,
  );
  assert.deepEqual(moved.calls, []);
});

test("a tab command waits for a browser this request just opened", async () => {
  let n = 0;
  const { calls, actions } = setup({ front: () => (++n > 3 ? "brave" : null) });
  await actions.run({
    intent: "multi",
    parts: [
      { intent: "open.app", name: "Brave", app: catalog.app("brave") },
      { intent: "tab", op: "next" },
    ],
  });
  assert.deepEqual(calls.at(-1), ["press", "primary+tab"]);
});

test("a named browser that isn't installed falls back only when not asked for", async () => {
  const calls = [];
  const actions = new Actions({
    widgets: new Widgets({ now: () => now }),
    openExternal: async (u) => calls.push(["url", u]),
    openIn: async () => {
      throw Error("That browser isn't installed here.");
    },
  });
  await assert.rejects(
    actions.run(p("open github in brave")),
    /isn't installed/,
  );
  actions.browser = "brave";
  await actions.openUrl("https://github.com/");
  assert.deepEqual(calls, [["url", "https://github.com/"]]);
  await assert.rejects(actions.openUrl("http://example.com/"), /https/);
});

test("screenshots are saved and named", async () => {
  const { actions } = setup();
  assert.match(
    await actions.run({ intent: "screenshot" }),
    /Screenshot saved and copied · SidPilot 1\.png/,
  );
});

test("browser names, program files and install folders", () => {
  assert.equal(browserKey("Brave"), "brave");
  assert.equal(browserKey("google chrome"), "chrome");
  assert.equal(browserKey("notepad"), null);
  assert.equal(
    browserOfExe("C:\\Program Files\\Mozilla Firefox\\firefox.exe"),
    "firefox",
  );
  assert.equal(browserOfExe("C:\\Windows\\notepad.exe"), null);
  assert.deepEqual(
    browserPaths("brave", { LOCALAPPDATA: "C:\\L", ProgramFiles: "C:\\P" }),
    [
      "C:\\L\\BraveSoftware\\Brave-Browser\\Application\\brave.exe",
      "C:\\P\\BraveSoftware\\Brave-Browser\\Application\\brave.exe",
    ],
  );
});

test("a lone tab key or screenshot stays with SidPilot's own local command", async () => {
  const { LocalCommands } = require("../app/commands");
  const own = new LocalCommands();
  const { calls, actions } = setup();
  const assistant = new Assistant({
    catalog,
    actions,
    ownCommand: (text) => !!own.match(text, "auto"),
  });
  for (const text of ["next tab", "go back", "new tab", "take a screenshot"])
    assert.deepEqual(await assistant.handle(text), { handled: false }, text);
  // Ones the local commands don't know, and chains, stay with the island.
  assert.equal((await assistant.handle("close this tab")).handled, true);
  assert.equal(
    (await assistant.handle("open youtube then open a new tab")).handled,
    true,
  );
  assert.deepEqual(calls, [
    ["press", "primary+w"],
    ["url", "https://www.youtube.com/"],
    ["press", "primary+t"],
  ]);
});

test("'install it' after a missing app opens that app in Microsoft Store", async () => {
  const known = new Catalog({
    installed: { Brave: "C:\\Start Menu\\Brave.lnk" },
  });
  known.knowsStart = () => true;
  const calls = [];
  const actions = new Actions({
    widgets: new Widgets({ now: () => now }),
    now: () => now,
    openExternal: async (u) => calls.push(u),
    sleep: async () => {},
  });
  const assistant = new Assistant({ catalog: known, actions });
  await assert.rejects(
    assistant.handle("open discord"),
    /Discord isn't installed on this PC\. Say "install it"/,
  );
  const got = await assistant.handle("can you install it");
  assert.equal(got.intent.intent, "install");
  assert.deepEqual(calls, ["ms-windows-store://search/?query=Discord"]);
  assert.match(got.message, /Microsoft Store for Discord/);
  // Never a web search, and "it" with nothing before it asks which app.
  const fresh = new Assistant({ catalog: known, actions });
  assert.match((await fresh.handle("install it")).message, /Install what/);
  await fresh.handle("install spotify");
  assert.equal(calls.at(-1), "ms-windows-store://search/?query=Spotify");
  assert.equal(calls.length, 2);
});

test("search and open the first result, by itself", async () => {
  for (const [text, query] of [
    [
      "search for best budget laptops and open the first result",
      "best budget laptops",
    ],
    ["Can you google rust async and click the first link?", "rust async"],
    [
      "open the top result for electron security checklist",
      "electron security checklist",
    ],
  ])
    assert.deepEqual(p(text), { intent: "search.open", query }, text);
  assert.equal(
    p("go online and find out about the james webb telescope")?.intent,
    "research",
  );
  assert.equal(
    p("browse the web for cheap flights to tokyo")?.topic,
    "cheap flights to tokyo",
  );
  const opened = [];
  const actions = new Actions({
    widgets: new Widgets({ now: () => now }),
    now: () => now,
    openExternal: async (u) => opened.push(u),
    firstResult: async (q) => ({
      url: "https://example.org/" + q.length,
      title: "Top",
    }),
  });
  const msg = await actions.run({ intent: "search.open", query: "rust async" });
  assert.deepEqual(opened, ["https://example.org/10"]);
  assert.match(msg, /Opened Top/);
  const unsafe = new Actions({
    widgets: new Widgets({ now: () => now }),
    now: () => now,
    openExternal: async (u) => opened.push(u),
    firstResult: async () => ({ url: "javascript:alert(1)" }),
  });
  await assert.rejects(
    unsafe.run({ intent: "search.open", query: "x" }),
    /No result/,
  );
  assert.equal(opened.length, 1);
});

test("summarizes the document in front, long ones in Notepad", async () => {
  for (const text of [
    "analyze the pdf completely and then summarize it",
    "Can you summarize this page?",
    "summarize my screen",
  ])
    assert.equal(p(text)?.intent, "summarize.screen", text);
  assert.equal(p("summarize the meeting notes from yesterday"), null);
  const { summarize, parts } = require("../app/assistant/summarize");
  const asked = [];
  const ask = async (system, user) => {
    asked.push(system.slice(0, 5));
    return system.startsWith("Write a clear") ? "Overview. - point" : "- note";
  };
  const long = ("A sentence about the topic. ".repeat(200) + "\n\n").repeat(6);
  assert.ok(parts(long, 6000).every((x) => x.length <= 6000));
  const r = await summarize(long, { ask, most: 3 });
  assert.equal(r.partsRead, 3);
  assert.ok(r.partsTotal > 3);
  assert.deepEqual(asked, ["Write", "Write", "Write", "Write"]);
  const shown = [];
  const make = (text) =>
    new Actions({
      widgets: new Widgets({ now: () => now }),
      now: () => now,
      readScreen: async () => text,
      summarize: (t, o) => summarize(t, { ask, ...o }),
      showNotes: async (s) => (shown.push(s), "C:\\docs\\Summary.txt"),
    });
  const shortMsg = await make("Short doc. ".repeat(20)).run({
    intent: "summarize.screen",
    what: "pdf",
  });
  assert.match(shortMsg, /Overview/);
  assert.equal(shown.length, 0);
  const longMsg = await make(long).run({
    intent: "summarize.screen",
    what: "pdf",
  });
  assert.match(longMsg, /Notepad/);
  assert.equal(shown.length, 1);
  await assert.rejects(
    make("").run({ intent: "summarize.screen", what: "pdf" }),
    /Couldn't read/,
  );
});

test("'open amazon and find X' opens Amazon and leaves typing to the agent", () => {
  const r = p("open amazon and find a google pixel watch");
  assert.equal(r.intent, "open.site");
  assert.equal(r.url, "https://www.amazon.com/");
  assert.match(r.rest, /search box.*type google pixel watch.*Enter/);
  assert.equal(p("search amazon for usb c cables")?.intent, "search");
});
