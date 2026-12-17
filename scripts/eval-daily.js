#!/usr/bin/env node
// 50 everyday requests, graded. Each request goes through the fast assistant
// (rules, then the small local model). Actions are recorded, never
// performed: this is a dry run that doesn't touch the desktop.
//
//   node scripts/eval-daily.js                 rules only
//   node scripts/eval-daily.js --small         rules + small model
//     (SIDPILOT_SMALL_BASE_URL, default http://127.0.0.1:8092/v1)
//   node scripts/eval-daily.js --small --research   also run one live research task
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { Catalog } = require("../app/assistant/catalog");
const { Widgets } = require("../app/assistant/widgets");
const { Actions } = require("../app/assistant/actions");
const { Brain } = require("../app/assistant/brain");
const { Assistant } = require("../app/assistant");
const { Researcher, localAsk } = require("../app/assistant/research");

const tasks = JSON.parse(
  readFileSync(path.join(__dirname, "eval", "daily.json"), "utf8"),
);

function matches(got, want) {
  if (want.intent === "screen") return !got;
  if (!got || got.intent !== want.intent) return false;
  for (const [k, v] of Object.entries(want)) {
    if (k === "intent") continue;
    const g = got[k];
    if (typeof v === "string" && typeof g === "string") {
      if (g.toLowerCase() !== v.toLowerCase()) return false;
    } else if (g !== v) return false;
  }
  return true;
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

async function main() {
  const args = process.argv.slice(2);
  const small = args.includes("--small");
  const live = args.includes("--research");
  const json = args.includes("--json");
  const catalog = new Catalog();
  const baseUrl =
    process.env.SIDPILOT_SMALL_BASE_URL || "http://127.0.0.1:8092/v1";
  const model = process.env.SIDPILOT_SMALL_MODEL || "qwen3.5-2b";
  const brain = small ? new Brain({ catalog, baseUrl, model }) : null;
  const effects = [];
  const widgets = new Widgets();
  const actions = new Actions({
    widgets,
    openExternal: async (u) => effects.push("open " + u),
    openPath: async (p) => effects.push("open " + p),
    showItemInFolder: async (p) => effects.push("show " + p),
    launch: async (exe) => effects.push("launch " + exe),
    pressVk: async (k) => effects.push("key " + k),
    research: async (topic) => ({ summary: "(dry run) research " + topic }),
    fileRoots: [],
  });
  const assistant = new Assistant({ catalog, actions, brain });
  const rows = [];
  for (const task of tasks) {
    const started = performance.now();
    let got = null;
    let error = null;
    try {
      got = await assistant.understand(task.say);
      if (got) await actions.run(got);
    } catch (e) {
      error = e.message;
    }
    const ms = Math.round(performance.now() - started);
    const ok = !error && matches(got, task.want);
    rows.push({
      say: task.say,
      want: task.want.intent,
      got: got ? got.intent : "hand over",
      via: got?.via || (task.want.intent === "screen" ? "vision" : "-"),
      ok,
      ms,
      error,
      paraphrase: !!task.paraphrase,
    });
    widgets.dispose();
  }
  let research = null;
  if (live) {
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
  const passed = rows.filter((r) => r.ok).length;
  const score = Math.round((passed / rows.length) * 100);
  const fast = rows.filter((r) => r.via === "rules");
  const viaSmall = rows.filter((r) => r.via === "small");
  const avg = (list) =>
    list.length
      ? Math.round(list.reduce((s, r) => s + r.ms, 0) / list.length)
      : 0;
  if (json) {
    console.log(
      JSON.stringify(
        { score, passed, total: rows.length, rows, research },
        null,
        1,
      ),
    );
    return;
  }
  for (const r of rows)
    console.log(
      `${r.ok ? "✓" : "✗"} ${String(r.ms).padStart(5)} ms  ${r.via.padEnd(6)} ${r.say.padEnd(62).slice(0, 62)} → ${r.got}${r.ok ? "" : "  (wanted " + r.want + ")"}${r.error ? "  " + r.error : ""}`,
    );
  console.log(
    `\n${letter(score)} ${score}/100 · ${passed}/${rows.length} passed · rules ${fast.length} at ${avg(fast)} ms avg · small model ${viaSmall.length} at ${avg(viaSmall)} ms avg`,
  );
  const para = rows.filter((r) => r.paraphrase);
  console.log(
    `Paraphrases (need the small model): ${para.filter((r) => r.ok).length}/${para.length}`,
  );
  if (research)
    console.log(
      research.ok
        ? `\nResearch (${research.seconds}s):\n${research.summary}\n${research.sources.join("\n")}`
        : `\nResearch failed: ${research.error}`,
    );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
