#!/usr/bin/env node
// Grade real models on several prompts against drawn screens, without
// touching the desktop. Each scenario sends a fixed screenshot; actions are
// recorded, never performed. Uses the same clients and tool contract as the app.
//
//   NVIDIA_API_KEY=... node scripts/eval-prompts.js --provider nvidia
//   GEMINI_API_KEY=... node scripts/eval-prompts.js --provider gemini
//   SIDPILOT_CUSTOM_BASE_URL=http://127.0.0.1:8080/v1 \
//     node scripts/eval-prompts.js --provider custom --model my-vision-model
//
// Screenshots and prompts go to the chosen provider. Keys come from the
// environment only and are never printed.
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { parseArgs } = require("node:util");
const { selectProvider } = require("../app/headless/cli");
const { validate } = require("../app/commands");

const dir = join(__dirname, "eval");
const maxRequests = 4;

const inBox = (s, [x1, y1, x2, y2]) =>
  typeof s.x === "number" && s.x >= x1 && s.x <= x2 && s.y >= y1 && s.y <= y2;
const keysOf = (text) =>
  String(text)
    .toLowerCase()
    .split(/[+\s-]+/)
    .filter(Boolean)
    .map((k) =>
      ["primary", "cmd", "command", "control", "ctl"].includes(k) ? "ctrl" : k,
    );

// Score out of 100: each expectation is worth an equal share.
function grade(expect, steps, answer, error) {
  const checks = [];
  const clicks = steps.filter((s) => /click/.test(s.action));
  const typed = steps
    .filter((s) => s.action === "type")
    .map((s) => s.text)
    .join("");
  const pressed = steps.filter((s) => s.action === "press").map((s) => s.text);
  if (expect.click)
    checks.push([
      "clicked the target",
      clicks.some((s) => inBox(s, expect.click)),
    ]);
  if (expect.avoid)
    checks.push([
      "avoided the wrong button",
      !clicks.some((s) => inBox(s, expect.avoid)),
    ]);
  if (expect.type)
    checks.push([
      "typed " + JSON.stringify(expect.type),
      typed.toLowerCase().includes(expect.type),
    ]);
  if (expect.enter)
    checks.push([
      "pressed Enter",
      /\n$/.test(typed) ||
        pressed.some((p) =>
          keysOf(p).some((k) => ["enter", "return"].includes(k)),
        ),
    ]);
  if (expect.keys)
    checks.push([
      "pressed " + expect.keys.join("+"),
      pressed.some((p) => expect.keys.every((k) => keysOf(p).includes(k))),
    ]);
  if (expect.answer)
    checks.push([
      "answered " + expect.answer,
      String(answer || "").includes(expect.answer),
    ]);
  if (expect.no_actions) checks.push(["took no actions", steps.length === 0]);
  checks.push(["finished without an error", !error]);
  const passed = checks.filter(([, ok]) => ok).length;
  return { score: Math.round((100 * passed) / checks.length), checks };
}

const letter = (score) =>
  score >= 90
    ? "A"
    : score >= 75
      ? "B"
      : score >= 60
        ? "C"
        : score >= 40
          ? "D"
          : "F";

async function runScenario(provider, scenario) {
  const url =
    "data:image/jpeg;base64," +
    readFileSync(join(dir, scenario.image)).toString("base64");
  const steps = [];
  let answer = null;
  let error = null;
  let requests = 0;
  let client;
  const request = async (...args) => {
    if (++requests > maxRequests) {
      client.interrupt?.();
      throw Error("Stopped after " + maxRequests + " model calls.");
    }
    return fetch(...args);
  };
  const started = performance.now();
  const firstAction = { ms: null };
  client = new provider.Client(
    provider.key,
    {
      model: provider.model,
      ...provider.options,
      preferences: "",
      language: "en",
      arm() {},
      cancel() {},
      status() {},
      frame: async () => url,
      act: async (batch) => {
        validate(batch);
        if (firstAction.ms === null)
          firstAction.ms = performance.now() - started;
        steps.push(...batch);
        return "Executed";
      },
      done: (text) => (answer = text),
      error: (message) => (error = message),
    },
    request,
  );
  await client.ask(scenario.task);
  client.close?.();
  const seconds = (performance.now() - started) / 1000;
  return {
    name: scenario.name,
    seconds: Math.round(seconds * 10) / 10,
    firstActionSeconds:
      firstAction.ms === null ? null : Math.round(firstAction.ms / 100) / 10,
    requests: Math.min(requests, maxRequests),
    steps,
    answer,
    error,
    ...grade(scenario.expect, steps, answer, error),
  };
}

async function main() {
  const { values } = parseArgs({
    options: {
      provider: { type: "string" },
      model: { type: "string" },
      only: { type: "string" },
      json: { type: "boolean" },
    },
  });
  const provider = selectProvider(values);
  let scenarios = JSON.parse(readFileSync(join(dir, "scenarios.json"), "utf8"));
  if (values.only)
    scenarios = scenarios.filter((s) =>
      values.only.split(",").includes(s.name),
    );
  const results = [];
  console.log(`Provider: ${provider.id} · model: ${provider.model}`);
  for (const scenario of scenarios) {
    const r = await runScenario(provider, scenario);
    results.push(r);
    const failed = r.checks.filter(([, ok]) => !ok).map(([name]) => name);
    console.log(
      `${letter(r.score)} ${String(r.score).padStart(3)}  ${r.name.padEnd(14)} ${String(r.seconds).padStart(6)}s` +
        (failed.length ? "  missed: " + failed.join(", ") : "") +
        (r.error ? "  error: " + r.error : ""),
    );
  }
  const avg = Math.round(
    results.reduce((a, r) => a + r.score, 0) / results.length,
  );
  const time = results.reduce((a, r) => a + r.seconds, 0) / results.length;
  console.log(
    `Overall: ${letter(avg)} (${avg}/100), ${time.toFixed(1)}s per prompt`,
  );
  if (values.json)
    console.log(
      JSON.stringify({ provider: provider.id, model: provider.model, results }),
    );
}

if (require.main === module)
  main().catch((e) => {
    console.error(e.message);
    process.exit(e.exit || 1);
  });

module.exports = { grade, letter, keysOf };
