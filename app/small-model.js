// The small local model behind quick requests: SidPilot starts a
// llama.cpp server for it when the island starts and stops it on quit.
// Nothing is downloaded. It runs only when both files are named, either
// in the environment (SIDPILOT_LLAMA_SERVER, SIDPILOT_SMALL_GGUF) or in
// small-model.json in the user data folder: { "server": "...", "file": "..." }.
// A server already answering on the port is used as it is and left alone.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");

const DEFAULT_PORT = 8092;

function settings({ env = process.env, userData, read = fs.readFileSync }) {
  let saved = {};
  if (userData)
    try {
      const data = JSON.parse(
        read(path.join(userData, "small-model.json"), "utf8"),
      );
      if (data && typeof data === "object") saved = data;
    } catch {
      // No file, or not JSON: fall back to the environment.
    }
  const server = env.SIDPILOT_LLAMA_SERVER || saved.server;
  const file = env.SIDPILOT_SMALL_GGUF || saved.file;
  const port = Number(env.SIDPILOT_SMALL_PORT || saved.port || DEFAULT_PORT);
  return { server, file, port };
}

// Only an absolute path to an existing llama-server executable and an
// existing .gguf file; anything else means "don't start one".
function check({ server, file, port }, exists = fs.existsSync) {
  if (typeof server !== "string" || typeof file !== "string") return null;
  if (!path.isAbsolute(server) || !path.isAbsolute(file)) return null;
  if (!/^llama-server(\.exe)?$/i.test(path.basename(server))) return null;
  if (!/\.gguf$/i.test(file)) return null;
  if (!Number.isInteger(port) || port < 1024 || port > 65535) return null;
  if (!exists(server) || !exists(file)) return null;
  return { server, file, port };
}

function args({ file, port }, cores = os.cpus().length) {
  // Half the cores, at least 2 and at most 8: quick replies without
  // starving the rest of a small machine.
  const threads = Math.min(8, Math.max(2, Math.floor(cores / 2)));
  return [
    "-m",
    file,
    "--host",
    "127.0.0.1",
    "--port",
    String(port),
    "-c",
    "4096",
    "-t",
    String(threads),
    "--jinja",
    "-np",
    "1",
  ];
}

async function healthy(port, request = fetch) {
  try {
    const res = await request(`http://127.0.0.1:${port}/health`, {
      redirect: "error",
      signal: AbortSignal.timeout(1500),
    });
    return res.ok;
  } catch {
    return false;
  }
}

// Returns { baseUrl, ready, stop }. ready resolves true once the model
// answers (or false if it never does); stop ends a server we started.
function start({
  env = process.env,
  userData,
  request = fetch,
  run = spawn,
  exists = fs.existsSync,
  read = fs.readFileSync,
  wait = (ms) => new Promise((r) => setTimeout(r, ms)),
  timeoutMs = 90000,
} = {}) {
  const wanted = settings({ env, userData, read });
  const port =
    Number.isInteger(wanted.port) && wanted.port >= 1024 && wanted.port <= 65535
      ? wanted.port
      : DEFAULT_PORT;
  const baseUrl = `http://127.0.0.1:${port}/v1`;
  let child = null;
  let stopped = false;
  const ready = (async () => {
    if (await healthy(port, request)) return true;
    const ok = check({ ...wanted, port }, exists);
    if (!ok || stopped) return false;
    // No shell: a fixed executable and fixed arguments.
    child = run(ok.server, args(ok), {
      stdio: "ignore",
      windowsHide: true,
    });
    child.once?.("error", () => (child = null));
    child.once?.("exit", () => (child = null));
    for (let waited = 0; waited < timeoutMs && child && !stopped;) {
      await wait(500);
      waited += 500;
      if (await healthy(port, request)) return true;
    }
    // Never answered: don't leave it running.
    if (child && !child.killed) child.kill();
    child = null;
    return false;
  })();
  return {
    baseUrl,
    ready,
    stop() {
      stopped = true;
      if (child && !child.killed) child.kill();
      child = null;
    },
  };
}

module.exports = { start, settings, check, args, DEFAULT_PORT };
