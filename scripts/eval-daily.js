#!/usr/bin/env node
// Everyday requests, graded. Each request goes through the fast assistant
// the way the island sends it (rules, then the small local model, else hand
// over to the vision agent). Effects are recorded, never performed: no app
// starts, no key is pressed, no page opens, no screenshot is taken.
//
//   node scripts/eval-daily.js                 rules only, scripts/eval/daily.json
//   node scripts/eval-daily.js --holdout       held-out set, scripts/eval/daily-holdout.json
//   node scripts/eval-daily.js --set wide      any set, here scripts/eval/wide.json
//   node scripts/eval-daily.js --offline       no network beyond this PC, like a
//     PC without Wi-Fi; shows what tried to go online (scripts/offline.js)
//   node scripts/eval-daily.js --small         rules + small model
//     (SIDPILOT_SMALL_BASE_URL, default http://127.0.0.1:8092/v1)
//   node scripts/eval-daily.js --small --research   also run one live research task
//   node scripts/eval-daily.js --min 80        exit 1 when the score is below 80
//   node scripts/eval-daily.js --json          machine-readable result
//
// A task is { say, want, given?, screen?, paraphrase?, note? }.
//   want.intent   the intent the router must pick; "screen" means it must
//                 hand over to the vision agent, "reject" means it must not
//                 act at all (hand over or refuse), "multi" means a compound
//                 request whose effects are checked, whatever the intents.
//   other keys    are compared with the parsed intent (strings ignore case),
//                 except these effect checks:
//     opens       the one app, URI or URL started, exactly ("calc.exe")
//     query       the decoded search or play query, exactly (ignores case)
//     queryHas    words the decoded query must contain
//     searchOn    where the query went: "web", "youtube" or "spotify"
//     keys        media keys pressed, in order (["next"], ["mute"])
//     volume      the level after the key presses, starting from 50
//     timers      seconds (or { seconds, label }) of the timers left running
//     lists       { name: [items] } after the request; null means deleted
//     reminder    { text?, textHas?, at: "HH:MM", day: 0|1 } or { in: seconds }
//     shows       file name shown in the folder (from a synthetic fixture)
//     research    words the research topic must contain
//   given         state before the request: { lists, timers }
//   screen        a synthetic image under scripts/eval/ for hand-over tasks;
//                 a fake vision planner must receive the request and image.
//
// Compound requests ("set a timer for 5 minutes and add eggs to my list")
// should be split and every part done. Doing only one part is graded as a
// wrong action, the same as any other false claim of success; handing the
// whole request over is a miss, because the vision agent can't set the
// island's timers or lists.
//
// Every request runs at a fixed clock: Wednesday 16 December 2026, 10:00
// local time, so "remind me at 6" means 18:00 today.
const { readFileSync, mkdtempSync, writeFileSync, rmSync } = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { Catalog } = require("../app/assistant/catalog");
const { Widgets } = require("../app/assistant/widgets");
const { Actions, vk } = require("../app/assistant/actions");
const { Assistant } = require("../app/assistant");

const fixedNow = new Date(2026, 11, 16, 10, 0).getTime();
const startVolume = 50;
const handOver = new Set(["screen", "reject"]);
const effectKeys = new Set([
  "intent",
  "opens",
  "query",
  "queryHas",
  "searchOn",
  "keys",
  "volume",
  "timers",
  "lists",
  "reminder",
  "shows",
  "research",
]);
const keyName = Object.fromEntries(Object.entries(vk).map(([k, v]) => [v, k]));
// Synthetic files for "find my ..." requests, never the user's folders.
const fixtureFiles = [
  "Resume 2026.pdf",
  "Tax Return 2025.pdf",
  "Passport scan.jpg",
  "Budget.xlsx",
  "Meeting notes.docx",
];

const lower = (s) =>
  String(s ?? "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();

function loadTasks(file) {
  const tasks = JSON.parse(readFileSync(file, "utf8"));
  if (!Array.isArray(tasks)) throw Error(file + " must hold an array.");
  for (const [i, t] of tasks.entries())
    if (typeof t?.say !== "string" || typeof t?.want?.intent !== "string")
      throw Error(`${file} task ${i + 1} needs say and want.intent.`);
  return tasks;
}

function categoryOf(want) {
  const i = want.intent;
  if (handOver.has(i)) return "hand-over";
  if (i === "multi") return "multi-step";
  if (/^(?:timer|reminder)\.|^(?:time|date)$/.test(i)) return "timers";
  if (/^list\./.test(i)) return "lists";
  if (/^(?:media|volume|play)/.test(i)) return "media";
  if (/^(?:open\.|file\.)/.test(i)) return "apps/sites";
  if (/^(?:search|research)$/.test(i)) return "search/research";
  return "other";
}

// Volume after the recorded key presses. Windows moves 2% a press.
function simulateVolume(keys, start = startVolume) {
  let level = start;
  for (const k of keys) {
    if (k === "volumeUp") level = Math.min(100, level + 2);
    if (k === "volumeDown") level = Math.max(0, level - 2);
  }
  return level;
}

// The query inside a search or play target, and where it goes.
function searchQuery(target) {
  const t = String(target);
  if (t.startsWith("spotify:search:"))
    return {
      on: "spotify",
      query: decodeURIComponent(t.slice("spotify:search:".length)),
    };
  let url;
  try {
    url = new URL(t);
  } catch {
    return null;
  }
  if (/(^|\.)youtube\.com$/.test(url.hostname) && url.pathname === "/results")
    return { on: "youtube", query: url.searchParams.get("search_query") || "" };
  if (/(^|\.)duckduckgo\.com$/.test(url.hostname) && url.searchParams.has("q"))
    return { on: "web", query: url.searchParams.get("q") };
  return null;
}

function clockAt(spec, now = fixedNow) {
  const [h, m] = String(spec.at).split(":").map(Number);
  const d = new Date(now);
  return new Date(
    d.getFullYear(),
    d.getMonth(),
    d.getDate() + (spec.day || 0),
    h,
    m,
  ).getTime();
}

const sameList = (got, want) => {
  const a = got.map(lower).sort();
  const b = want.map(lower).sort();
  return a.length === b.length && a.every((x, i) => x === b[i]);
};

// Failures for one task: an empty list means it passed. outcome is
// { got, error, effects: [{ kind, target }], state: Widgets snapshot }.
function check(want, outcome, { now = fixedNow } = {}) {
  const { got, error, effects = [], state = {} } = outcome;
  const fail = [];
  if (handOver.has(want.intent)) {
    if (effects.length)
      fail.push("acted: " + effects.map((e) => e.target).join(", "));
    else if (got && !(want.intent === "reject" && error))
      fail.push(`handled as ${got.intent} instead of handing over`);
    return fail;
  }
  if (!got) return ["handed over"];
  if (error) fail.push("error: " + error);
  if (want.intent !== "multi") {
    if (got.intent !== want.intent)
      fail.push(`intent ${got.intent}, wanted ${want.intent}`);
    for (const [k, v] of Object.entries(want)) {
      if (effectKeys.has(k)) continue;
      const g = got[k];
      const same =
        typeof v === "string" && typeof g === "string"
          ? lower(g) === lower(v)
          : g === v;
      if (!same) fail.push(`${k} ${JSON.stringify(g)}, wanted ${v}`);
    }
  }
  const opened = effects
    .filter((e) => e.kind === "open" || e.kind === "launch")
    .map((e) => e.target);
  const keys = effects.filter((e) => e.kind === "key").map((e) => e.target);
  if (want.opens !== undefined && !opened.includes(want.opens))
    fail.push(`opened ${opened.join(", ") || "nothing"}, wanted ${want.opens}`);
  if (
    want.query !== undefined ||
    want.queryHas !== undefined ||
    want.searchOn !== undefined
  ) {
    const found = opened.map(searchQuery).filter(Boolean);
    const ok = found.some(
      (s) =>
        (want.query === undefined || lower(s.query) === lower(want.query)) &&
        (want.queryHas === undefined ||
          want.queryHas.every((w) => lower(s.query).includes(lower(w)))) &&
        (want.searchOn === undefined || s.on === want.searchOn),
    );
    if (!ok)
      fail.push(
        `searched ${found.map((s) => `${s.on}:"${s.query}"`).join(", ") || "nothing"}, wanted ${want.searchOn || "any"}:"${want.query ?? want.queryHas.join(" … ")}"`,
      );
  }
  if (want.keys !== undefined) {
    const media = keys.filter((k) => !/^volume(?:Up|Down)$/.test(k));
    if (JSON.stringify(media) !== JSON.stringify(want.keys))
      fail.push(
        `keys ${media.join(" ") || "none"}, wanted ${want.keys.join(" ")}`,
      );
  }
  if (want.volume !== undefined) {
    const level = simulateVolume(keys);
    if (level !== want.volume)
      fail.push(`volume ${level}, wanted ${want.volume}`);
  }
  if (want.timers !== undefined) {
    const timers = (state.timers || []).filter((t) => !t.done);
    const wanted = want.timers.map((t) =>
      typeof t === "number" ? { seconds: t } : t,
    );
    const ok =
      timers.length === wanted.length &&
      wanted.every((w, i) => {
        const t = timers[i];
        return (
          t.total === w.seconds &&
          (w.label === undefined || lower(t.label) === lower(w.label))
        );
      });
    if (!ok)
      fail.push(
        `timers ${timers.map((t) => t.total + "s" + (t.label ? " " + t.label : "")).join(", ") || "none"}, wanted ${wanted.map((w) => w.seconds + "s" + (w.label ? " " + w.label : "")).join(", ") || "none"}`,
      );
  }
  if (want.lists !== undefined) {
    for (const [name, items] of Object.entries(want.lists)) {
      const list = state.lists?.[name];
      if (items === null) {
        if (list) fail.push(`${name} list still there`);
      } else if (!list) {
        const others = Object.keys(state.lists || {});
        fail.push(
          `no ${name} list${others.length ? " (lists: " + others.join(", ") + ")" : ""}`,
        );
      } else if (
        !sameList(
          list.map((i) => i.text),
          items,
        )
      )
        fail.push(
          `${name} list [${list.map((i) => i.text).join(", ")}], wanted [${items.join(", ")}]`,
        );
    }
  }
  if (want.reminder !== undefined) {
    const r = want.reminder;
    const all = state.reminders || [];
    if (all.length !== 1) fail.push(`${all.length} reminders, wanted 1`);
    else {
      const got1 = all[0];
      const text = lower(got1.text).replace(/[.!]+$/, "");
      if (r.text !== undefined && text !== lower(r.text))
        fail.push(`reminder "${got1.text}", wanted "${r.text}"`);
      if (r.textHas && !r.textHas.every((w) => text.includes(lower(w))))
        fail.push(`reminder "${got1.text}" lacks ${r.textHas.join(", ")}`);
      const at =
        r.in !== undefined
          ? now + r.in * 1000
          : r.at !== undefined
            ? clockAt(r, now)
            : null;
      if (at !== null && Math.abs(got1.at - at) > 60000)
        fail.push(
          `reminder at ${new Date(got1.at).toString().slice(0, 21)}, wanted ${new Date(at).toString().slice(0, 21)}`,
        );
    }
  }
  if (want.shows !== undefined) {
    const shown = effects
      .filter((e) => e.kind === "show")
      .map((e) => path.basename(e.target));
    if (!shown.includes(want.shows))
      fail.push(
        `showed ${shown.join(", ") || "nothing"}, wanted ${want.shows}`,
      );
  }
  if (want.research !== undefined) {
    const topics = effects
      .filter((e) => e.kind === "research")
      .map((e) => e.target);
    if (
      !topics.some((t) =>
        want.research.every((w) => lower(t).includes(lower(w))),
      )
    )
      fail.push(
        `researched ${topics.join(", ") || "nothing"}, wanted ${want.research.join(" … ")}`,
      );
  }
  return fail;
}

// pass, miss (handed over, but the assistant should have done it),
// false-positive (handled, but it should have handed over or refused) or
// wrong (handled with the wrong effect, including half a compound request).
function classify(want, outcome, failures) {
  if (!failures.length) return "pass";
  if (handOver.has(want.intent)) return "false-positive";
  return outcome.got ? "wrong" : "miss";
}

function percentile(values, p) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)];
}

function letter(score) {
  return score >= 90
    ? "A"
    : score >= 75
      ? "B"
      : score >= 60
        ? "C"
        : score >= 40
          ? "D"
          : "F";
}

function summarize(rows) {
  const passed = rows.filter((r) => r.ok).length;
  const score = rows.length ? Math.round((passed / rows.length) * 100) : 0;
  const categories = {};
  for (const r of rows) {
    const c = (categories[r.category] ||= { passed: 0, total: 0 });
    c.total++;
    if (r.ok) c.passed++;
  }
  for (const c of Object.values(categories)) {
    c.score = Math.round((c.passed / c.total) * 100);
    c.grade = letter(c.score);
  }
  const lat = (list) => {
    const ms = list.map((r) => r.ms);
    return { n: ms.length, p50: percentile(ms, 50), p95: percentile(ms, 95) };
  };
  const pick = (kind) => rows.filter((r) => r.result === kind);
  const vision = rows.filter((r) => r.vision);
  return {
    score,
    grade: letter(score),
    passed,
    total: rows.length,
    categories,
    latency: {
      rules: lat(rows.filter((r) => r.via === "rules")),
      model: lat(rows.filter((r) => r.modelMs !== null)),
    },
    falsePositives: pick("false-positive").map((r) => r.say),
    wrong: pick("wrong").map((r) => r.say),
    misses: pick("miss").map((r) => r.say),
    paraphrases: {
      passed: rows.filter((r) => r.paraphrase && r.ok).length,
      total: rows.filter((r) => r.paraphrase).length,
    },
    vision: {
      passed: vision.filter((r) => r.vision.ok).length,
      total: vision.length,
    },
  };
}

// A stand-in for the vision agent: it records what it was asked and never
// looks at a real screen.
function fakeVision() {
  const calls = [];
  return {
    calls,
    async plan({ text, image }) {
      calls.push({ text, image });
      return [];
    },
  };
}

function isJpeg(buffer) {
  return !!buffer && buffer[0] === 0xff && buffer[1] === 0xd8;
}

// Runs one task end to end with fresh state and recorded effects.
async function runTask(
  task,
  { catalog, brain = null, fileRoots = [], now = fixedNow, screens } = {},
) {
  const effects = [];
  const widgets = new Widgets({
    now: () => now,
    setTimer: () => 0,
    clearTimer: () => {},
  });
  for (const [name, items] of Object.entries(task.given?.lists || {}))
    widgets.addItems(name, items);
  for (const seconds of task.given?.timers || []) widgets.startTimer(seconds);
  const actions = new Actions({
    widgets,
    now: () => now,
    openExternal: async (u) => effects.push({ kind: "open", target: u }),
    openPath: async (p) => effects.push({ kind: "open", target: p }),
    showItemInFolder: async (p) => effects.push({ kind: "show", target: p }),
    launch: async (exe) => effects.push({ kind: "launch", target: exe }),
    pressVk: async (k) =>
      effects.push({ kind: "key", target: keyName[k] || String(k) }),
    research: async (topic) => {
      effects.push({ kind: "research", target: topic });
      return { summary: "(dry run) research " + topic, sources: [] };
    },
    fileRoots,
  });
  let modelMs = null;
  const timedBrain = brain && {
    async understand(text, options) {
      const started = performance.now();
      try {
        return await brain.understand(text, options);
      } finally {
        modelMs = Math.round((performance.now() - started) * 10) / 10;
      }
    },
  };
  const assistant = new Assistant({
    catalog,
    actions,
    brain: timedBrain,
    now: () => now,
  });
  const started = performance.now();
  let got = null;
  let error = null;
  try {
    // The island's path: understand, then run (app/island-main.js).
    got = await assistant.understand(task.say);
    if (got) await actions.run(got);
  } catch (e) {
    error = e.message;
  }
  const ms = Math.round((performance.now() - started) * 10) / 10;
  // Nothing claimed it: main.js hands the request to the vision agent.
  let vision = null;
  if (!got && handOver.has(task.want.intent) && task.screen) {
    const planner = fakeVision();
    const image = screens ? screens(task.screen) : null;
    await planner.plan({ text: task.say, image });
    const call = planner.calls[0];
    vision = {
      ok:
        planner.calls.length === 1 &&
        call.text === task.say &&
        isJpeg(call.image),
      image: task.screen,
    };
  }
  const outcome = { got, error, effects, state: widgets.snapshot() };
  widgets.dispose();
  const failures = check(task.want, outcome, { now });
  if (vision && !vision.ok) failures.push("vision planner did not get it");
  const result = classify(task.want, outcome, failures);
  return {
    say: task.say,
    want: task.want.intent,
    category: task.category || categoryOf(task.want),
    got: got ? got.intent : "hand over",
    via: got?.via || (modelMs !== null ? "small>vision" : "vision"),
    ok: result === "pass",
    result,
    failures,
    ms,
    modelMs,
    error,
    vision,
    paraphrase: !!task.paraphrase,
    effects: effects.map((e) => `${e.kind} ${e.target}`),
  };
}

function report(rows, summary) {
  const lines = [];
  for (const r of rows)
    lines.push(
      `${r.ok ? "✓" : "✗"} ${String(r.ms).padStart(5)} ms  ${r.via.padEnd(12)} ${r.say.padEnd(58).slice(0, 58)} → ${r.got}${r.ok ? "" : `  [${r.result}] ${r.failures.join("; ")}`}`,
    );
  const s = summary;
  lines.push("");
  lines.push(
    `${s.grade} ${s.score}/100 · ${s.passed}/${s.total} passed · ${s.misses.length} missed · ${s.wrong.length} wrong action`,
  );
  lines.push(
    `FALSE POSITIVES (handled, should have handed over or refused): ${s.falsePositives.length}`,
  );
  for (const say of s.falsePositives) lines.push(`  ! ${say}`);
  lines.push(
    "By category: " +
      Object.entries(s.categories)
        .map(([k, c]) => `${k} ${c.grade} ${c.passed}/${c.total}`)
        .join(" · "),
  );
  const l = s.latency;
  lines.push(
    `Latency: rules ${l.rules.n} p50 ${l.rules.p50} ms p95 ${l.rules.p95} ms · small model ${l.model.n} p50 ${l.model.p50} ms p95 ${l.model.p95} ms`,
  );
  if (s.paraphrases.total)
    lines.push(
      `Paraphrases (need the small model): ${s.paraphrases.passed}/${s.paraphrases.total}`,
    );
  if (s.vision.total)
    lines.push(
      `Screen dry run (fake vision planner, synthetic images): ${s.vision.passed}/${s.vision.total}`,
    );
  return lines.join("\n");
}

function options(argv) {
  const at = argv.indexOf("--min");
  const min = at >= 0 ? Number(argv[at + 1]) : null;
  if (at >= 0 && !Number.isFinite(min)) throw Error("--min needs a number.");
  const named = argv.indexOf("--set");
  const set = named >= 0 ? argv[named + 1] : null;
  // A set is a file name under scripts/eval, never a path.
  if (named >= 0 && !/^\w[\w-]*$/.test(set || ""))
    throw Error("--set needs a task set name, like wide.");
  const holdout = argv.includes("--holdout");
  return {
    small: argv.includes("--small"),
    live: argv.includes("--research"),
    json: argv.includes("--json"),
    holdout,
    offline: argv.includes("--offline"),
    set: set || (holdout ? "daily-holdout" : "daily"),
    min,
  };
}

async function main(argv = process.argv.slice(2)) {
  const opts = options(argv);
  const network = opts.offline ? require("./offline").goOffline() : null;
  const file = path.join(__dirname, "eval", opts.set + ".json");
  const tasks = loadTasks(file);
  const catalog = new Catalog();
  const baseUrl =
    process.env.SIDPILOT_SMALL_BASE_URL || "http://127.0.0.1:8092/v1";
  const model = process.env.SIDPILOT_SMALL_MODEL || "qwen3.5-2b";
  let brain = null;
  if (opts.small) {
    const { Brain } = require("../app/assistant/brain");
    brain = new Brain({ catalog, baseUrl, model });
  }
  const root = mkdtempSync(path.join(os.tmpdir(), "sidpilot-daily-"));
  for (const name of fixtureFiles) writeFileSync(path.join(root, name), "");
  const screens = (name) =>
    readFileSync(path.join(__dirname, "eval", path.basename(name)));
  const rows = [];
  try {
    for (const task of tasks)
      rows.push(
        await runTask(task, { catalog, brain, fileRoots: [root], screens }),
      );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
  let research = null;
  if (opts.live) {
    const { Researcher, localAsk } = require("../app/assistant/research");
    const researcher = new Researcher({
      ask: localAsk({ baseUrl, model }),
      pages: 3,
    });
    const started = performance.now();
    try {
      const r = await researcher.run("best budget laptops for students 2026", {
        progress: (t) => process.stderr.write("  " + t + "\n"),
      });
      research = {
        ok: true,
        seconds: Math.round((performance.now() - started) / 1000),
        summary: r.summary,
        sources: r.sources,
      };
    } catch (e) {
      research = { ok: false, error: e.message };
    }
  }
  const summary = summarize(rows);
  const offline = network && { blocked: [...new Set(network.blocked)] };
  if (opts.json)
    console.log(
      JSON.stringify(
        { set: path.basename(file), ...summary, offline, rows, research },
        null,
        1,
      ),
    );
  else {
    console.log(
      `${path.basename(file)} · ${opts.small ? "rules + small model" : "rules only"}${offline ? " · offline" : ""}`,
    );
    console.log(report(rows, summary));
    if (offline)
      console.log(
        `Offline: ${network.blocked.length} blocked attempts to reach the internet` +
          (offline.blocked.length ? ` (${offline.blocked.join(", ")})` : ""),
      );
    if (research)
      console.log(
        research.ok
          ? `\nResearch (${research.seconds}s):\n${research.summary}\n${research.sources.join("\n")}`
          : `\nResearch failed: ${research.error}`,
      );
  }
  if (opts.min !== null && summary.score < opts.min) {
    console.error(`Score ${summary.score} is below --min ${opts.min}.`);
    process.exitCode = 1;
  }
  return summary;
}

if (require.main === module)
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });

module.exports = {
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
  report,
  options,
  fakeVision,
  fixedNow,
};
