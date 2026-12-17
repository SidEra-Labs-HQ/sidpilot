// Local models on llama.cpp servers that SidPilot starts and stops itself.
// Nothing is downloaded; a server runs only when its files are named.
//
// "small": the quick-request model, on 127.0.0.1:8092.
//   SIDPILOT_LLAMA_SERVER and SIDPILOT_SMALL_GGUF, or small-model.json in
//   the user data folder: { "server": "...", "file": "..." }.
// "vision": the screen model used in local-only mode, on 127.0.0.1:8093.
//   SIDPILOT_VISION_GGUF and SIDPILOT_VISION_MMPROJ (its image encoder), or
//   "vision": { "file": "...", "mmproj": "..." } in small-model.json.
//
// A server already answering on the port is used as it is and left alone.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");

const DEFAULT_PORT = 8092;
const ROLES = {
  small: { port: DEFAULT_PORT, context: 4096 },
  vision: { port: 8093, context: 8192 },
};

function settings({
  env = process.env,
  userData,
  read = fs.readFileSync,
  role = "small",
}) {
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
  if (role === "vision") {
    const v =
      saved.vision && typeof saved.vision === "object" ? saved.vision : {};
    return {
      server,
      file: env.SIDPILOT_VISION_GGUF || v.file,
      mmproj: env.SIDPILOT_VISION_MMPROJ || v.mmproj,
      port: Number(env.SIDPILOT_VISION_PORT || v.port || ROLES.vision.port),
      context: ROLES.vision.context,
    };
  }
  const file = env.SIDPILOT_SMALL_GGUF || saved.file;
  const port = Number(env.SIDPILOT_SMALL_PORT || saved.port || DEFAULT_PORT);
  return { server, file, port, context: ROLES.small.context };
}

// Only an absolute path to an existing llama-server executable and an
// existing .gguf file; anything else means "don't start one".
function check(
  { server, file, mmproj, port, context = 4096 },
  exists = fs.existsSync,
) {
  if (typeof server !== "string" || typeof file !== "string") return null;
  if (mmproj !== undefined) {
    // A vision model needs its image encoder too.
    if (typeof mmproj !== "string" || !path.isAbsolute(mmproj)) return null;
    if (!/\.gguf$/i.test(mmproj) || !exists(mmproj)) return null;
  }
  if (!path.isAbsolute(server) || !path.isAbsolute(file)) return null;
  if (!/^llama-server(\.exe)?$/i.test(path.basename(server))) return null;
  if (!/\.gguf$/i.test(file)) return null;
  if (!Number.isInteger(port) || port < 1024 || port > 65535) return null;
  if (!exists(server) || !exists(file)) return null;
  return { server, file, port, context, ...(mmproj ? { mmproj } : {}) };
}

function args(
  { file, port, mmproj, context = 4096 },
  cores = os.cpus().length,
) {
  // Half the cores, at least 2 and at most 8: quick replies without
  // starving the rest of a small machine.
  const threads = Math.min(8, Math.max(2, Math.floor(cores / 2)));
  return [
    "-m",
    file,
    ...(mmproj ? ["--mmproj", mmproj] : []),
    "--host",
    "127.0.0.1",
    "--port",
    String(port),
    "-c",
    String(context),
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
  role = "small",
} = {}) {
  const wanted = settings({ env, userData, read, role });
  const port =
    Number.isInteger(wanted.port) && wanted.port >= 1024 && wanted.port <= 65535
      ? wanted.port
      : ROLES[role].port;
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

module.exports = { start, settings, check, args, DEFAULT_PORT, ROLES };
