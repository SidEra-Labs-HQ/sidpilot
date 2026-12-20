const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { Catalog } = require("../app/assistant/catalog");
const {
  check,
  classify,
  categoryOf,
  simulateVolume,
  searchQuery,
  percentile,
  summarize,
  letter,
  loadTasks,
  runTask,
  options,
  fixedNow,
} = require("../scripts/eval-daily");

const catalog = new Catalog();
const open = (target) => ({ kind: "open", target });
const key = (target) => ({ kind: "key", target });

test("hand-over tasks pass only when nothing acts", () => {
  const screen = { intent: "screen" };
  assert.deepEqual(check(screen, { got: null }), []);
  const handled = { got: { intent: "open.app" }, effects: [] };
  assert.equal(check(screen, handled).length, 1);
  assert.equal(
    classify(screen, handled, check(screen, handled)),
    "false-positive",
  );
  const reject = { intent: "reject" };
  // A refusal that throws before any effect counts as rejected.
  assert.deepEqual(
    check(reject, {
      got: { intent: "open.site" },
      error: "Only https sites open.",
    }),
    [],
  );
  assert.match(
    check(reject, {
      got: { intent: "open.app" },
      effects: [{ kind: "launch", target: "wt.exe" }],
    })[0],
    /acted: wt\.exe/,
  );
});

test("actions are checked by intent fields and exact effects", () => {
  const want = { intent: "open.app", name: "Calculator", opens: "calc.exe" };
  const good = {
    got: { intent: "open.app", name: "calculator" },
    effects: [{ kind: "launch", target: "calc.exe" }],
  };
  assert.deepEqual(check(want, good), []);
  const wrong = {
    ...good,
    effects: [{ kind: "launch", target: "notepad.exe" }],
  };
  assert.equal(classify(want, wrong, check(want, wrong)), "wrong");
  assert.equal(
    classify(want, { got: null }, check(want, { got: null })),
    "miss",
  );
});

test("search queries are decoded and matched by destination", () => {
  assert.deepEqual(
    searchQuery("https://duckduckgo.com/?q=cheap%20flights%20to%20goa"),
    { on: "web", query: "cheap flights to goa" },
  );
  assert.deepEqual(searchQuery("spotify:search:billie%20jean"), {
    on: "spotify",
    query: "billie jean",
  });
  assert.equal(
    searchQuery("https://www.youtube.com/results?search_query=lofi").on,
    "youtube",
  );
  assert.equal(searchQuery("https://www.youtube.com/"), null);
  const want = { intent: "search", searchOn: "youtube", query: "Lofi" };
  const got = { intent: "search" };
  assert.deepEqual(
    check(want, {
      got,
      effects: [open("https://www.youtube.com/results?search_query=lofi")],
    }),
    [],
  );
  assert.equal(
    check(want, { got, effects: [open("https://duckduckgo.com/?q=lofi")] })
      .length,
    1,
  );
  assert.deepEqual(
    check(
      { intent: "play", queryHas: ["arijit singh"] },
      {
        got: { intent: "play" },
        effects: [open("spotify:search:some%20arijit%20singh")],
      },
    ),
    [],
  );
});

test("volume is simulated from key presses and media keys are exact", () => {
  const presses = [
    ...Array(50).fill("volumeDown"),
    ...Array(15).fill("volumeUp"),
  ];
  assert.equal(simulateVolume(presses), 30);
  assert.equal(simulateVolume(Array(5).fill("volumeUp")), 60);
  const got = { intent: "volume" };
  assert.deepEqual(
    check(
      { intent: "volume", volume: 40 },
      { got, effects: Array(5).fill(key("volumeDown")) },
    ),
    [],
  );
  assert.equal(
    check(
      { intent: "volume", volume: 30 },
      { got, effects: [key("volumeDown")] },
    ).length,
    1,
  );
  assert.equal(
    check(
      { intent: "media", keys: ["next"] },
      { got: { intent: "media" }, effects: [key("previous")] },
    ).length,
    1,
  );
});

test("timers, lists and reminders are checked in the widget state", () => {
  const got = { intent: "timer.start" };
  const state = { timers: [{ total: 420, label: "Eggs", done: false }] };
  assert.deepEqual(
    check(
      { intent: "timer.start", timers: [{ seconds: 420, label: "eggs" }] },
      { got, state },
    ),
    [],
  );
  assert.equal(
    check({ intent: "timer.start", timers: [600] }, { got, state }).length,
    1,
  );
  const lists = {
    lists: { shopping: [{ text: "Bread" }, { text: "Milk" }], todo: [] },
  };
  const listGot = { intent: "list.add" };
  assert.deepEqual(
    check(
      { intent: "list.add", lists: { shopping: ["milk", "bread"], todo: [] } },
      { got: listGot, state: lists },
    ),
    [],
  );
  assert.match(
    check(
      { intent: "list.add", lists: { packing: [] } },
      { got: listGot, state: lists },
    )[0],
    /no packing list/,
  );
  assert.match(
    check(
      { intent: "list.clear", lists: { shopping: null } },
      { got: { intent: "list.clear" }, state: lists },
    )[0],
    /still there/,
  );
  const six = new Date(fixedNow);
  six.setHours(18, 0, 0, 0);
  const reminderState = {
    reminders: [{ text: "Call mom", at: six.getTime() }],
  };
  const rGot = { intent: "reminder.add" };
  assert.deepEqual(
    check(
      { intent: "reminder.add", reminder: { text: "call mom", at: "18:00" } },
      { got: rGot, state: reminderState },
    ),
    [],
  );
  assert.equal(
    check(
      { intent: "reminder.add", reminder: { at: "18:00", day: 1 } },
      { got: rGot, state: reminderState },
    ).length,
    1,
  );
  assert.equal(
    check(
      { intent: "reminder.add", reminder: { in: 1800 } },
      { got: rGot, state: reminderState },
    ).length,
    1,
  );
});

test("compound requests need every part", () => {
  const want = {
    intent: "multi",
    timers: [300],
    lists: { shopping: ["eggs"] },
  };
  const half = {
    got: { intent: "timer.start" },
    state: { timers: [{ total: 300, done: false }], lists: {} },
  };
  const failures = check(want, half);
  assert.equal(failures.length, 1);
  assert.equal(classify(want, half, failures), "wrong");
  const both = {
    got: { intent: "timer.start" },
    state: {
      timers: [{ total: 300, done: false }],
      lists: { shopping: [{ text: "Eggs" }] },
    },
  };
  assert.deepEqual(check(want, both), []);
});

test("summaries give grades per category, latency and false positives", () => {
  const row = (category, ok, via, ms, result, modelMs = null) => ({
    say: category + ms,
    category,
    ok,
    via,
    ms,
    modelMs,
    result,
    paraphrase: false,
    vision: null,
  });
  const s = summarize([
    row("timers", true, "rules", 1, "pass"),
    row("timers", false, "small", 900, "wrong", 900),
    row("hand-over", false, "small", 1200, "false-positive", 1200),
    row("hand-over", true, "vision", 0, "pass"),
  ]);
  assert.equal(s.score, 50);
  assert.equal(s.grade, "D");
  assert.deepEqual(s.categories.timers, {
    passed: 1,
    total: 2,
    score: 50,
    grade: "D",
  });
  assert.deepEqual(s.falsePositives, ["hand-over1200"]);
  assert.deepEqual(s.wrong, ["timers900"]);
  assert.deepEqual(s.latency.rules, { n: 1, p50: 1, p95: 1 });
  assert.deepEqual(s.latency.model, { n: 2, p50: 900, p95: 1200 });
  assert.equal(percentile([], 50), 0);
  assert.equal(percentile([5, 1, 3, 2, 4], 50), 3);
  assert.equal(
    percentile(
      [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 100],
      95,
    ),
    19,
  );
  assert.equal(letter(90), "A");
  assert.equal(letter(39), "F");
});

test("categories and options", () => {
  assert.equal(categoryOf({ intent: "reminder.add" }), "timers");
  assert.equal(categoryOf({ intent: "play" }), "media");
  assert.equal(categoryOf({ intent: "file.find" }), "apps/sites");
  assert.equal(categoryOf({ intent: "research" }), "search/research");
  assert.equal(categoryOf({ intent: "reject" }), "hand-over");
  assert.equal(categoryOf({ intent: "multi" }), "multi-step");
  assert.deepEqual(options(["--holdout", "--min", "80"]), {
    small: false,
    live: false,
    json: false,
    holdout: true,
    offline: false,
    set: "daily-holdout",
    min: 80,
  });
  assert.equal(options([]).set, "daily");
  assert.deepEqual(
    [options(["--set", "wide", "--offline"])].map((o) => [o.set, o.offline]),
    [["wide", true]],
  );
  assert.throws(() => options(["--min"]), /needs a number/);
  // A set is a name under scripts/eval, never a path.
  for (const bad of [[], ["../package"], ["C:\\x"], ["--small"]])
    assert.throws(() => options(["--set", ...bad]), /needs a task set name/);
});

test("task files are well formed", () => {
  for (const name of ["daily.json", "daily-holdout.json"]) {
    const tasks = loadTasks(
      path.join(__dirname, "..", "scripts", "eval", name),
    );
    assert.equal(tasks.length, 50, name);
    assert.equal(new Set(tasks.map((t) => t.say)).size, 50, name + " repeats");
    assert.ok(
      tasks.filter((t) => t.want.intent === "screen" && t.screen).length >= 4,
    );
  }
  const daily = loadTasks(
    path.join(__dirname, "..", "scripts", "eval", "daily.json"),
  );
  const holdout = loadTasks(
    path.join(__dirname, "..", "scripts", "eval", "daily-holdout.json"),
  );
  const seen = new Set(daily.map((t) => t.say.toLowerCase()));
  assert.ok(
    holdout.every((t) => !seen.has(t.say.toLowerCase())),
    "holdout overlaps",
  );
});

test("a dry run records effects and hands screen requests to a fake planner", async () => {
  const screens = () => Buffer.from([0xff, 0xd8, 0xff]);
  const timer = await runTask(
    {
      say: "set a timer for 5 minutes",
      want: { intent: "timer.start", timers: [300] },
    },
    { catalog },
  );
  assert.equal(timer.ok, true);
  assert.equal(timer.via, "rules");
  const site = await runTask(
    {
      say: "go to youtube",
      want: { intent: "open.site", opens: "https://www.youtube.com/" },
    },
    { catalog },
  );
  assert.deepEqual(site.effects, ["open https://www.youtube.com/"]);
  const screen = await runTask(
    {
      say: "click the blue Submit button",
      screen: "ok-button.jpg",
      want: { intent: "screen" },
    },
    { catalog, screens },
  );
  assert.equal(screen.ok, true);
  assert.deepEqual(screen.vision, { ok: true, image: "ok-button.jpg" });
  const noImage = await runTask(
    { say: "press ok", screen: "missing.jpg", want: { intent: "screen" } },
    { catalog, screens: () => Buffer.from("not an image") },
  );
  assert.equal(noImage.ok, false);
  // A small model that claims a screen request is a false positive.
  const brain = {
    understand: async () => ({ intent: "timer.cancel", via: "small" }),
  };
  const fp = await runTask(
    { say: "press ok", want: { intent: "screen" } },
    { catalog, brain },
  );
  assert.equal(fp.result, "false-positive");
  assert.equal(typeof fp.modelMs, "number");
});
