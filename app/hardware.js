// What this PC can run, for Built-in AI: processor threads, memory and
// graphics cards. Nothing leaves the computer.
//
// Graphics memory comes from Windows' own display driver entries, read with
// reg.exe (fixed program, fixed arguments, no shell).
const os = require("node:os");
const path = require("node:path");
const { execFile } = require("node:child_process");

const DISPLAY_CLASS =
  "HKLM\\SYSTEM\\CurrentControlSet\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}";

// reg.exe /s output: one block per adapter key, with DriverDesc and, for a
// card with its own memory, HardwareInformation.qwMemorySize.
function parseGpus(text) {
  const byKey = new Map();
  let key = null;
  for (const line of String(text).split(/\r?\n/)) {
    if (/^HKEY_/i.test(line)) {
      key = line.trim();
      if (!byKey.has(key)) byKey.set(key, { name: "", vram: 0 });
      continue;
    }
    const m = /^\s+(\S+)\s+REG_\w+\s+(.*)$/.exec(line);
    if (!m || !key) continue;
    if (m[1] === "DriverDesc") byKey.get(key).name = m[2].trim();
    if (m[1] === "HardwareInformation.qwMemorySize") {
      const n = Number(m[2].trim());
      if (Number.isFinite(n)) byKey.get(key).vram = n;
    }
  }
  return [...byKey.values()].filter((g) => g.name);
}

function regQuery(args, run = execFile) {
  const reg = path.join(
    process.env.SystemRoot || "C:\\Windows",
    "System32",
    "reg.exe",
  );
  return new Promise((resolve) =>
    run(reg, args, { windowsHide: true, timeout: 5000 }, (error, stdout) =>
      resolve(error ? "" : String(stdout)),
    ),
  );
}

async function probe({ run = execFile, platform = process.platform } = {}) {
  let gpus = [];
  if (platform === "win32") {
    const [names, memory] = await Promise.all([
      regQuery(["query", DISPLAY_CLASS, "/s", "/v", "DriverDesc"], run),
      regQuery(
        [
          "query",
          DISPLAY_CLASS,
          "/s",
          "/v",
          "HardwareInformation.qwMemorySize",
        ],
        run,
      ),
    ]);
    gpus = parseGpus(names + "\n" + memory);
  }
  return {
    threads: os.availableParallelism?.() ?? os.cpus().length,
    ram: os.totalmem(),
    gpus,
  };
}

const GB = 1024 ** 3;
// The choice for this PC:
// - model: "4b" from 12 GB of memory, else the lighter "2b".
// - gpu: a graphics card with at least 1.5 GB of its own memory. Then the
//   GPU build is tried too, and a short speed test keeps the faster one.
//   llama.cpp itself fits as much of the model as the card holds and keeps
//   the rest in memory, read from disk on demand.
function plan(hw) {
  const ram = Number(hw?.ram) || 0;
  if (ram && ram < 6 * GB)
    throw Error("Built-in AI needs at least 8 GB of memory.");
  const best = [...(hw?.gpus || [])].sort((a, b) => b.vram - a.vram)[0];
  const gpu = !!best && best.vram >= 1.5 * GB;
  const model = ram >= 12 * GB || !ram ? "4b" : "2b";
  return {
    model,
    gpu,
    gpuName: gpu ? best.name : "",
    summary: [
      `${Math.round(ram / GB)} GB memory`,
      `${hw?.threads || "?"} threads`,
      gpu
        ? `${best.name} (${(best.vram / GB).toFixed(1)} GB)`
        : "no usable GPU",
    ].join(", "),
  };
}

module.exports = { probe, plan, parseGpus, DISPLAY_CLASS };
