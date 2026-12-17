// The fast router: natural phrasings the rules must catch on their own, and
// screen requests, chat and data questions they must leave alone.
const test = require("node:test");
const assert = require("node:assert/strict");
const { Catalog } = require("../app/assistant/catalog");
const { parse } = require("../app/assistant/intents");
const { Widgets } = require("../app/assistant/widgets");
const { Actions } = require("../app/assistant/actions");
const { Brain } = require("../app/assistant/brain");
const { Assistant, looksLikeOurs, needsData } = require("../app/assistant");

const now = new Date(2026, 11, 16, 14, 0).getTime(); // a Wednesday, 2 pm
const catalog = new Catalog();
const hhmm = (ms) => new Date(ms).toTimeString().slice(0, 5);

const positives = [
  // apps
  ["could you pull up notepad", { intent: "open.app", name: "Notepad" }],
  ["boot up paint for me", { intent: "open.app", name: "Paint" }],
  ["please launch the task manager", { intent: "open.app" }],
  ["open up the camera app", { intent: "open.app", name: "Camera" }],
  ["lets open excel", { intent: "open.app", name: "Excel" }],
  ["start up ms word", { intent: "open.app", name: "Word" }],
  ["open visual studio code", { intent: "open.app", name: "VS Code" }],
  ["open vscode", { intent: "open.app", name: "VS Code" }],
  ["open calcualtor", { intent: "open.app", name: "Calculator" }],
  ["launch powerpont", { intent: "open.app", name: "PowerPoint" }],
  ["open whatsap", { intent: "open.app", name: "WhatsApp" }],
  // sites
  ["head to reddit", { intent: "open.site", url: "https://www.reddit.com/" }],
  ["go to youtub", { intent: "open.site", url: "https://www.youtube.com/" }],
  ["check my inbox", { intent: "open.site", url: "https://mail.google.com/" }],
  ["lets see my emails", { intent: "open.site" }],
  // timers
  ["give me 12 minutes", { intent: "timer.start", seconds: 720 }],
  [
    "im making tea, give me four minutes",
    { intent: "timer.start", seconds: 240, label: "tea" },
  ],
  ["start a countdown for 45 seconds", { intent: "timer.start", seconds: 45 }],
  ["timer half an hour", { intent: "timer.start", seconds: 1800 }],
  ["ping me in 5 minutes", { intent: "timer.start", seconds: 300 }],
  // reminders
  [
    "make sure i remember to take my pills at 9 pm",
    { intent: "reminder.add", text: "take my pills", at: "21:00" },
  ],
  [
    "i need to remember to email the landlord tomorrow at 10 am",
    { intent: "reminder.add", text: "email the landlord", at: "10:00" },
  ],
  [
    "in 15 minutes remind me to check the oven",
    { intent: "reminder.add", text: "check the oven" },
  ],
  [
    "nudge me in half an hour to stretch",
    { intent: "reminder.add", text: "stretch" },
  ],
  [
    "dont forget to feed the cat at 8 tonight",
    { intent: "reminder.add", text: "feed the cat", at: "20:00" },
  ],
  [
    "wake me up at 6:30 tomorrow",
    { intent: "reminder.add", text: "wake up", at: "06:30" },
  ],
  // lists
  [
    "were all out of eggs and butter",
    { intent: "list.add", list: "shopping", items: ["eggs", "butter"] },
  ],
  [
    "im running low on coffee",
    { intent: "list.add", list: "shopping", items: ["coffee"] },
  ],
  [
    "we need more paper towels",
    { intent: "list.add", list: "shopping", items: ["paper towels"] },
  ],
  [
    "i have to buy batteries and a phone charger",
    { intent: "list.add", list: "shopping" },
  ],
  [
    "put apples on my grocery list",
    { intent: "list.add", list: "shopping", items: ["apples"] },
  ],
  ["add call the bank to my to do list", { intent: "list.add", list: "todo" }],
  // media and volume
  ["skip it", { intent: "media", key: "next" }],
  ["play a different song", { intent: "media", key: "next" }],
  ["go back one song", { intent: "media", key: "previous" }],
  ["pause it", { intent: "media", key: "playpause" }],
  ["keep playing", { intent: "media", key: "playpause" }],
  ["pump up the volume a little", { intent: "volume", change: 10 }],
  ["turn the music up a notch", { intent: "volume", change: 10 }],
  ["a bit louder please", { intent: "volume", change: 10 }],
  ["its way too loud", { intent: "volume", change: -10 }],
  ["bring it down a bit", { intent: "volume", change: -10 }],
  ["max volume", { intent: "volume", level: 100 }],
  // play
  [
    "put on some taylor swift on spotify",
    { intent: "play", service: "spotify", query: "taylor swift" },
  ],
  [
    "listen to jazz piano on youtube",
    { intent: "play", service: "youtube", query: "jazz piano" },
  ],
  // weather
  [
    "whats the weather like in paris tomorrow",
    { intent: "search", query: "weather in paris tomorrow" },
  ],
  ["is it going to rain today", { intent: "search", query: "weather today" }],
  ["do i need an umbrella", { intent: "search", query: "weather" }],
  ["forecast for london", { intent: "search", query: "weather in london" }],
  // research, time, date
  [
    "read up on electric scooters and write me a short summary",
    { intent: "research", topic: "electric scooters" },
  ],
  ["got the time", { intent: "time" }],
  ["whats today", { intent: "date" }],
];

test("the rules catch natural phrasings without the model", () => {
  let passed = 0;
  const failures = [];
  for (const [text, want] of positives) {
    const got = parse(text, { catalog, now });
    const ok =
      got &&
      Object.entries(want).every(([k, v]) => {
        if (k === "at") return hhmm(got.at) === v;
        if (Array.isArray(v))
          return JSON.stringify(got[k]) === JSON.stringify(v);
        return typeof v === "string" && typeof got[k] === "string"
          ? got[k].toLowerCase() === v.toLowerCase()
          : got[k] === v;
      });
    if (ok) passed++;
    else failures.push(`${text} -> ${JSON.stringify(got)}`);
  }
  assert.ok(positives.length >= 40);
  assert.deepEqual(failures, [], `${passed}/${positives.length} passed`);
});

const negatives = [
  // the screen
  "click the blue button",
  "type hello into the search box",
  "open the settings and turn on dark mode",
  "scroll down a bit",
  "skip this ad",
  "close this window",
  "close spotify",
  "select all the text and copy it",
  "turn up the brightness on this page",
  "summarize this page",
  "learn about this page and give me a summary",
  "play this video",
  "play the video on youtube that is open",
  // chat and things that sound like commands
  "give me a minute",
  "give me a second to think",
  "we ran out of time",
  "im out of ideas",
  "we are out of the woods",
  "i need more help",
  "were out of options here",
  "my phone ran out of battery",
  "i need more time",
  "we need to talk",
  "remember when we went to paris",
  "remind me what you said",
  "remind me to call mom",
  "how are you",
  "tell me a joke",
  "what is the meaning of life",
  "open your heart",
  "open the door",
  "start a new paragraph",
  "run the tests",
  "skip",
  // data the assistant doesn't have
  "whats on my calendar",
  "whats on my calendar today",
  "do i have any meetings tomorrow",
  "read my latest email",
  "any new messages",
  "who texted me",
];

test("screen requests, chat and data questions are not taken", () => {
  const taken = negatives
    .filter((t) => t !== "skip") // "skip" is a media key on purpose
    .map((t) => [t, parse(t, { catalog, now })])
    .filter(([, got]) => got)
    .map(([t, got]) => `${t} -> ${got.intent}`);
  assert.deepEqual(taken, []);
});

test("data questions and screen requests skip the small model", () => {
  for (const t of [
    "whats on my calendar",
    "do i have any meetings tomorrow",
    "any new messages",
    "who texted me",
    "type hello into the search box",
    "put my name in the first field",
  ])
    assert.equal(looksLikeOurs(t), false, t);
  assert.equal(needsData("what's on my calendar today"), true);
  assert.equal(needsData("put the tunes on blast"), false);
  assert.equal(looksLikeOurs("put the tunes on blast"), true);
});

test("app names match loosely, but never between two apps", () => {
  assert.equal(catalog.app("vs code").label, "VS Code");
  assert.equal(catalog.app("Visual Studio Code").label, "VS Code");
  assert.equal(catalog.app("ms excel").label, "Excel");
  assert.equal(catalog.app("calculater").label, "Calculator");
  assert.equal(catalog.app("calculater", { fuzzy: false }), null);
  assert.equal(catalog.app("microsoft"), null, "several apps share the word");
  assert.equal(catalog.app("xyz"), null);
  assert.equal(catalog.app("cmf"), null, "short names need an exact match");
  assert.equal(catalog.app("the settings and turn on dark mode"), null);
  assert.equal(
    catalog.site("gmial", { fuzzy: true }),
    "https://mail.google.com/",
  );
  assert.equal(catalog.site("gmial"), null);
});

function fakeActions() {
  const calls = [];
  const widgets = new Widgets({ now: () => now });
  const actions = new Actions({
    widgets,
    now: () => now,
    openExternal: async (u) => calls.push(["url", u]),
    openPath: async (p) => calls.push(["path", p]),
    showItemInFolder: async (p) => calls.push(["show", p]),
    launch: async (exe, id) => calls.push(["launch", exe, id]),
    pressVk: async (code) => calls.push(["key", code]),
  });
  return { calls, actions, widgets };
}

test("installed Start menu shortcuts open as files", async () => {
  const lnk = "C:\\ProgramData\\Start Menu\\Programs\\Google Chrome.lnk";
  const installed = {
    "google chrome": lnk,
    "obs studio": "C:\\Start Menu\\Programs\\OBS Studio.lnk",
    calculator: "C:\\Start Menu\\Programs\\Evil Calculator.lnk",
    notepad: "C:\\evil.exe",
    "evil tool": "C:\\tools\\evil.exe",
  };
  const cat = new Catalog({ installed });
  const { calls, actions, widgets } = fakeActions();
  const a = new Assistant({ catalog: cat, actions, now: () => now });

  let r = await a.handle("open google chrome");
  assert.equal(r.intent.name, "Google Chrome");
  r = await a.handle("fire up chrome"); // one word of one installed name
  r = await a.handle("open obs studoi"); // a typo
  assert.equal(r.intent.name, "OBS Studio");
  // The fixed list wins over an installed shortcut with the same name.
  r = await a.handle("open calculator");
  assert.equal(r.intent.app.run, "calc.exe");
  // Only .lnk files are kept.
  assert.equal(cat.app("evil tool"), null);
  assert.deepEqual(calls, [
    ["path", lnk],
    ["path", lnk],
    ["path", "C:\\Start Menu\\Programs\\OBS Studio.lnk"],
    ["launch", "calc.exe", "calculator"],
  ]);
  // A shortcut that isn't a .lnk never opens, even if it reaches actions.
  await assert.rejects(
    actions.run({
      intent: "open.app",
      app: { label: "x", link: "C:\\evil.exe" },
    }),
  );
  widgets.dispose();
});

test("Word and VS Code pass their catalogue id to the launcher", async () => {
  const { calls, actions, widgets } = fakeActions();
  const a = new Assistant({ catalog, actions, now: () => now });
  await a.handle("open ms word");
  await a.handle("open visual studio code");
  assert.deepEqual(calls, [
    ["launch", "winword.exe", "word"],
    ["launch", "code", "vscode"],
  ]);
  widgets.dispose();
});

function fakeModel(replies) {
  const bodies = [];
  const request = async (url, init) => {
    const body = JSON.parse(init.body);
    bodies.push(body);
    const user = body.messages.at(-1).content;
    return Response.json({
      choices: [
        {
          message: {
            content: JSON.stringify({ command: replies[user] ?? "none" }),
          },
        },
      ],
    });
  };
  return { bodies, request };
}

test("the small model's prompt is short and its rewrites are cached", async () => {
  const { bodies, request } = fakeModel({
    "put the tunes on blast": "volume up",
    "Put the tunes on blast!": "volume up",
    "in a bit i want to stretch": "remind me in 10 minutes to stretch",
  });
  const brain = new Brain({ catalog, request });
  assert.equal(
    (await brain.understand("put the tunes on blast", { now })).intent,
    "volume",
  );
  assert.equal(
    (await brain.understand("Put the tunes on blast!", { now })).intent,
    "volume",
  );
  assert.equal(bodies.length, 1, "the second ask came from the cache");
  // Cached commands are parsed again with the current time.
  const first = await brain.understand("in a bit i want to stretch", { now });
  const later = await brain.understand("in a bit i want to stretch", {
    now: now + 60000,
  });
  assert.equal(later.at - first.at, 60000);
  assert.equal(bodies.length, 2);
  const system = bodies[0].messages[0].content;
  assert.ok(system.length < 1600, `prompt is ${system.length} chars`);
  assert.equal(bodies[0].response_format.type, "json_schema");
  assert.equal(brain.timeout, 20000);
});

test("the cache stays small", async () => {
  const { request } = fakeModel({});
  const brain = new Brain({ catalog, request });
  for (let i = 0; i < 100; i++) await brain.rewrite("chat " + i);
  assert.ok(brain.cache.size <= 64);
});

test("malicious model output never becomes an action", async () => {
  const replies = {
    a: "run rm -rf /",
    b: "open C:\\Windows\\System32\\cmd.exe /c del *",
    c: "go to http://evil.example",
    d: "open javascript:alert(1)",
    e: "open file:///etc/passwd",
    f: "launch powershell -enc AAAA",
    g: "search for x\nopen calculator",
  };
  const { request } = fakeModel(replies);
  const brain = new Brain({ catalog, request });
  for (const k of Object.keys(replies)) {
    const got = await brain.understand(k, { now });
    assert.ok(
      !got || got.intent === "search",
      `${replies[k]} -> ${JSON.stringify(got)}`,
    );
  }
});
