const test = require("node:test");
const assert = require("node:assert/strict");
const {
  mkdtempSync,
  writeFileSync,
  mkdirSync,
  readFileSync,
} = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { Catalog } = require("../app/assistant/catalog");
const { parse, duration, clock } = require("../app/assistant/intents");
const { Widgets } = require("../app/assistant/widgets");
const {
  Actions,
  vk,
  searchUrl,
  findFiles,
} = require("../app/assistant/actions");
const { Brain } = require("../app/assistant/brain");
const { Assistant, looksLikeOurs } = require("../app/assistant");
const {
  resultLinks,
  pageText,
  Researcher,
} = require("../app/assistant/research");

const now = new Date(2026, 11, 16, 14, 0).getTime();
const catalog = new Catalog();

function fakeClock() {
  let t = now;
  const timers = [];
  return {
    now: () => t,
    setTimer: (fn, ms) => {
      const h = { fn, at: t + ms };
      timers.push(h);
      return h;
    },
    clearTimer: (h) => {
      const i = timers.indexOf(h);
      if (i >= 0) timers.splice(i, 1);
    },
    advance(ms) {
      t += ms;
      for (const h of timers.filter((x) => x.at <= t)) {
        timers.splice(timers.indexOf(h), 1);
        h.fn();
      }
    },
  };
}

function setup() {
  const clock = fakeClock();
  const widgets = new Widgets(clock);
  const calls = [];
  const actions = new Actions({
    widgets,
    now: clock.now,
    openExternal: async (u) => calls.push(["url", u]),
    openPath: async (p) => calls.push(["path", p]),
    showItemInFolder: async (p) => calls.push(["show", p]),
    launch: async (exe) => calls.push(["launch", exe]),
    pressVk: async (code) => calls.push(["key", code]),
  });
  return {
    clock,
    widgets,
    calls,
    actions,
    assistant: new Assistant({ catalog, actions, now: clock.now }),
  };
}

test("durations and clock times", () => {
  assert.equal(duration("for 10 minutes"), 600);
  assert.equal(duration("1 hour and 30 minutes"), 5400);
  assert.equal(duration("an hour and a half"), 5400);
  assert.equal(duration("90 sec"), 90);
  assert.equal(duration("hello"), null);
  const at = (t) => new Date(clock(t, now)).toTimeString().slice(0, 5);
  assert.equal(at("at 6"), "18:00"); // 6 am has passed at 2 pm
  assert.equal(at("at 6:30 pm"), "18:30");
  assert.equal(at("at noon"), "12:00");
  assert.equal(new Date(clock("at noon", now)).getDate(), 17); // noon passed: tomorrow
  assert.equal(new Date(clock("tomorrow at 9", now)).getDate(), 17);
});

test("rules understand everyday phrasing", () => {
  const cases = {
    "Set a timer for 10 minutes": { intent: "timer.start", seconds: 600 },
    "Remind me at 6 to call Mom": { intent: "reminder.add", text: "call mom" },
    "Add milk, eggs and bread to my shopping list": {
      intent: "list.add",
      list: "shopping",
    },
    "Open Calculator.": { intent: "open.app", name: "Calculator" },
    "go to youtube": { intent: "open.site", url: "https://www.youtube.com/" },
    "Play Billie Jean on Spotify": { intent: "play", service: "spotify" },
    "Set the volume to 30": { intent: "volume", level: 30 },
    "Find my resume": { intent: "file.find", query: "resume" },
    "Hey SidPilot, could you open notepad please": {
      intent: "open.app",
      name: "Notepad",
    },
    "open github.com": { intent: "open.site" },
    "open example.org": { intent: "open.site", url: "https://example.org/" },
    "research solar panels": { intent: "research", topic: "solar panels" },
  };
  for (const [text, want] of Object.entries(cases)) {
    const got = parse(text, { catalog, now });
    assert.ok(got, text);
    for (const [k, v] of Object.entries(want))
      assert.equal(got[k], v, text + " · " + k);
  }
});

test("screen requests and chat are not taken by the rules", () => {
  for (const text of [
    "click the blue submit button",
    "what does this error mean",
    "open the settings and turn on dark mode",
    "type a reply to Anna",
    "hello how are you",
    "volume to 400",
  ])
    assert.equal(parse(text, { catalog, now }), null, text);
  assert.equal(looksLikeOurs("click the submit button"), false);
  assert.equal(looksLikeOurs("crank it up a bit"), true);
});

test("apps launch without a shell and sites open as https", async () => {
  const { assistant, calls } = setup();
  await assistant.handle("open calculator");
  await assistant.handle("open settings");
  await assistant.handle("go to gmail");
  await assistant.handle("search for weather in delhi");
  await assistant.handle("play lofi beats on youtube");
  assert.deepEqual(calls, [
    ["launch", "calc.exe"],
    ["url", "ms-settings:"],
    ["url", "https://mail.google.com/"],
    ["url", "https://duckduckgo.com/?q=weather%20in%20delhi"],
    ["url", "https://www.youtube.com/results?search_query=lofi%20beats"],
  ]);
  assert.equal(searchUrl("a&b=c"), "https://duckduckgo.com/?q=a%26b%3Dc");
});

test("media keys and volume", async () => {
  const { assistant, calls } = setup();
  await assistant.handle("next song");
  await assistant.handle("pause");
  await assistant.handle("set the volume to 30");
  const keys = calls.map((c) => c[1]);
  assert.equal(keys[0], vk.next);
  assert.equal(keys[1], vk.playpause);
  assert.equal(keys.filter((k) => k === vk.volumeDown).length, 50);
  assert.equal(keys.filter((k) => k === vk.volumeUp).length, 15);
});

test("lists live in the island, not in another app", async () => {
  const { assistant, calls, widgets } = setup();
  const r = await assistant.handle(
    "add milk, eggs and bread to my shopping list",
  );
  assert.equal(r.handled, true);
  await assistant.handle("add milk to my shopping list"); // no duplicate
  await assistant.handle("cross off eggs from my shopping list");
  const s = widgets.snapshot();
  assert.deepEqual(
    s.lists.shopping.map((i) => i.text),
    ["Milk", "Bread"],
  );
  assert.equal(s.focus, "list:shopping");
  widgets.toggleItem("shopping", 0);
  assert.equal(widgets.snapshot().lists.shopping[0].done, true);
  assert.equal(calls.length, 0, "no app was opened");
});

test("timers count down and ring", async () => {
  const { assistant, widgets, clock } = setup();
  const alerts = [];
  widgets.on("alert", (a) => alerts.push(a));
  await assistant.handle("set a timer for 2 minutes for the pasta");
  clock.advance(60000);
  assert.equal(widgets.snapshot().timers[0].left, 60);
  assert.equal(widgets.snapshot().timers[0].label, "Pasta");
  clock.advance(60000);
  assert.equal(alerts[0].kind, "timer");
  assert.equal(widgets.snapshot().timers[0].done, true);
  await assistant.handle("cancel timers");
  assert.equal(widgets.snapshot().timers.length, 0);
});

test("reminders fire at their time and survive a restart", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "sidpilot-widgets-"));
  const file = path.join(dir, "widgets.json");
  const c = fakeClock();
  const w = new Widgets({ ...c, file });
  w.addReminder(now + 3600000, "call mom");
  w.addItems("todo", ["write report"]);
  const again = new Widgets({ ...c, file });
  assert.equal(again.snapshot().reminders[0].text, "Call mom");
  assert.equal(again.snapshot().lists.todo[0].text, "Write report");
  const alerts = [];
  again.on("alert", (a) => alerts.push(a));
  c.advance(3600000);
  assert.deepEqual(alerts, [{ kind: "reminder", text: "Call mom" }]);
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")).reminders, []);
  w.dispose();
  again.dispose();
});

test("a damaged widgets file starts empty", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "sidpilot-widgets-"));
  const file = path.join(dir, "widgets.json");
  writeFileSync(file, "{not json");
  assert.deepEqual(new Widgets({ file }).snapshot().lists, {});
});

test("file search matches names under the given folders only", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "sidpilot-files-"));
  mkdirSync(path.join(root, "Work"));
  writeFileSync(path.join(root, "Work", "Resume 2026.pdf"), "");
  writeFileSync(path.join(root, "notes.txt"), "");
  const hits = findFiles("my resume", [root]);
  assert.equal(hits[0].name, "Resume 2026.pdf");
  assert.deepEqual(findFiles("tax", [root]), []);
});

test("the small model only reaches actions through the rules", async () => {
  const replies = {
    "crank it up a bit": '{"command":"volume up"}',
    "delete all my files": '{"command":"run rm -rf /"}',
    "click the red thing": '{"command":"screen"}',
  };
  const bodies = [];
  const request = async (url, init) => {
    const body = JSON.parse(init.body);
    bodies.push(body);
    const user = body.messages.at(-1).content;
    return Response.json({
      choices: [{ message: { content: replies[user] } }],
    });
  };
  const brain = new Brain({
    catalog,
    request,
    baseUrl: "http://127.0.0.1:8092/v1",
  });
  assert.deepEqual(
    (await brain.understand("crank it up a bit", { now })).intent,
    "volume",
  );
  assert.equal(await brain.understand("delete all my files", { now }), null);
  assert.equal(
    (await brain.understand("click the red thing", { now })).intent,
    "screen",
  );
  assert.deepEqual(bodies[0].chat_template_kwargs, { enable_thinking: false });
  assert.equal(bodies[0].response_format.type, "json_schema");
});

test("a broken small model hands over instead of failing", async () => {
  const { actions } = setup();
  const brain = {
    understand: async () => {
      throw Error("down");
    },
  };
  const a = new Assistant({ catalog, actions, brain, now: () => now });
  assert.equal(parse("put the tunes on blast", { catalog, now }), null);
  assert.deepEqual(await a.handle("put the tunes on blast"), {
    handled: false,
  });
});

test("research reads results and summarises with sources", async () => {
  const pages = {
    "html.duckduckgo.com":
      '<a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fa.example%2Fsolar">Solar <b>A</b></a>' +
      '<a class="result__a" href="http://insecure.example/">Insecure</a>' +
      '<a class="result__a" href="https://b.example/panels">Panels B</a>',
    "a.example":
      "<html><script>x()</script><p>" +
      "Solar panels turn light into power. ".repeat(10) +
      "</p></html>",
    "b.example": "<p>" + "Panels last about 25 years. ".repeat(10) + "</p>",
  };
  const request = async (url) => {
    const host = new URL(url).hostname;
    return new Response(pages[host], {
      headers: { "content-type": "text/html" },
    });
  };
  const asked = [];
  const r = new Researcher({
    request,
    pages: 3,
    ask: async (system, user) => {
      asked.push(user);
      return system.startsWith("Write")
        ? "Solar panels make power [1] and last 25 years [2]."
        : "- fact";
    },
  });
  const visited = [];
  const result = await r.run("solar panels", {
    visit: async (url) => visited.push(url),
  });
  // The search, then the pages the summary uses, open in the browser.
  assert.deepEqual(visited, [
    "https://duckduckgo.com/?q=solar%20panels",
    "https://a.example/solar",
    "https://b.example/panels",
  ]);
  assert.equal(
    (await r.links("solar panels", new AbortController().signal))[0].url,
    "https://a.example/solar",
  );
  assert.match(result.summary, /\[1\]/);
  assert.deepEqual(result.sources, [
    "[1] Solar A — https://a.example/solar",
    "[2] Panels B — https://b.example/panels",
  ]);
  assert.ok(!asked.join("").includes("x()"), "scripts are stripped");
  assert.equal(resultLinks(pages["html.duckduckgo.com"]).length, 2);
  assert.equal(pageText("<p>a&amp;b</p>"), "a&b");
});

test("research stops when cancelled", async () => {
  const controller = new AbortController();
  const r = new Researcher({
    request: async () => {
      controller.abort();
      return new Response(
        '<a class="result__a" href="https://a.example/">A</a>',
      );
    },
    ask: async () => "- fact",
  });
  await assert.rejects(r.run("x", { signal: controller.signal }));
});

test("research asks the small model once, with short excerpts", async () => {
  const filler = "Unrelated cookie banner text goes here for a while. ".repeat(
    80,
  );
  const facts = "The Eiffel Tower opened in Paris in 1889 for the fair. ";
  const pages = {
    "html.duckduckgo.com":
      '<a class="result__a" href="https://a.example/">A</a>' +
      '<a class="result__a" href="https://b.example/">B</a>',
    "a.example": `<p>${filler}</p><p>${facts.repeat(3)}</p>`,
    "b.example": `<p>${facts}</p><p>${filler}</p>`,
  };
  const asked = [];
  const r = new Researcher({
    request: async (url) =>
      new Response(pages[new URL(url).hostname], {
        headers: { "content-type": "text/html" },
      }),
    pages: 3,
    ask: async (system, user) => (asked.push(user), "It opened in 1889 [1]."),
  });
  const result = await r.run("eiffel tower history");
  assert.equal(asked.length, 1);
  assert.ok(asked[0].length < 3000, "only short excerpts reach the model");
  assert.match(asked[0], /1889/);
  assert.equal(result.sources.length, 2);
});

test("research says clearly when the search can't be reached", async () => {
  const r = new Researcher({
    request: async () => {
      throw new TypeError("fetch failed");
    },
    ask: async () => "x",
  });
  await assert.rejects(r.run("x"), /needs the internet/);
});

test("speech that runs open into the app name still opens the app", () => {
  const withChrome = new Catalog({
    installed: { "Google Chrome": "C:\\Start Menu\\Google Chrome.lnk" },
  });
  // Heard as one word, misspelt, with the recognizer's trailing punctuation.
  for (const heard of [
    "OpenCrome.",
    "Openchrome,",
    "Launchchrome",
    "open crome",
  ]) {
    const intent = parse(heard, { catalog: withChrome });
    assert.equal(intent?.intent, "open.app", heard);
    assert.equal(intent.app.label, "Google Chrome", heard);
  }
  for (const heard of ["OpenSpotify.", "Openspotfy,", "Open Spotify,"])
    assert.equal(parse(heard, { catalog })?.app?.label, "Spotify", heard);
  // A real app whose name starts with "open" is opened as itself.
  const withOpenShot = new Catalog({
    installed: { OpenShot: "C:\\Start Menu\\OpenShot.lnk" },
  });
  assert.equal(
    parse("OpenShot", { catalog: withOpenShot })?.app?.label,
    "OpenShot",
  );
  // Ordinary words that start with "open" are left alone.
  for (const word of ["openness", "opener"])
    assert.notEqual(parse(word, { catalog })?.intent, "open.app", word);
});
