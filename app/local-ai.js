// Built-in AI: one click downloads a pinned llama.cpp server and a Qwen3.5
// vision model into the user data folder, checks every file's size and
// SHA-256, then saves small-model.json so SidPilot starts the model itself
// and keeps every request on this computer. No account or key.
//
// It first looks at this PC (hardware.js): the 2B model on smaller machines,
// the 4B otherwise, and with a graphics card the GPU build of llama.cpp too.
// When both builds are there, one short image request on each picks the
// faster; llama.cpp fits what the card holds and keeps the rest in memory.
//
// Downloads only from the fixed URLs below (GitHub and Hugging Face, plus the
// download hosts they redirect to). Nothing is run until its checksum
// matches. Windows x64 only for now.
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");
const { spawn } = require("node:child_process");
const hardware = require("./hardware");

const LLAMA = "b13269";
const QWEN_REVISION = "e87f176479d0855a907a41277aca2f8ee7a09523";
const QWEN_SMALL_REVISION = "f6d5376be1edb4d416d56da11e5397a961aca8ae";
const qwen = (file) =>
  `https://huggingface.co/unsloth/Qwen3.5-4B-GGUF/resolve/${QWEN_REVISION}/${file}`;
const qwenSmall = (file) =>
  `https://huggingface.co/unsloth/Qwen3.5-2B-GGUF/resolve/${QWEN_SMALL_REVISION}/${file}`;
const FILES = [
  {
    id: "server",
    name: `llama-${LLAMA}-bin-win-cpu-x64.zip`,
    url: `https://github.com/ggml-org/llama.cpp/releases/download/${LLAMA}/llama-${LLAMA}-bin-win-cpu-x64.zip`,
    size: 27236400,
    sha256: "a3e2427a5b3ad338328836e5a1567b3b93a0ac03a80551a3dc129255c45e5a8a",
  },
  {
    id: "model",
    name: "Qwen3.5-4B-Q4_K_M.gguf",
    url: qwen("Qwen3.5-4B-Q4_K_M.gguf"),
    size: 2740937888,
    sha256: "00fe7986ff5f6b463e62455821146049db6f9313603938a70800d1fb69ef11a4",
  },
  {
    id: "mmproj",
    name: "mmproj-F16.gguf",
    url: qwen("mmproj-F16.gguf"),
    size: 672423616,
    sha256: "cd88edcf8d031894960bb0c9c5b9b7e1fea6ebee02b9f7ce925a00d12891f864",
  },
  {
    id: "server-gpu",
    name: `llama-${LLAMA}-bin-win-vulkan-x64.zip`,
    url: `https://github.com/ggml-org/llama.cpp/releases/download/${LLAMA}/llama-${LLAMA}-bin-win-vulkan-x64.zip`,
    size: 30464111,
    sha256: "54d8616d3d0578d1244d015a2a8c3402da8acff10c6e5be25f439ba4f4ff48d9",
  },
  {
    id: "model-2b",
    name: "Qwen3.5-2B-Q4_K_M.gguf",
    url: qwenSmall("Qwen3.5-2B-Q4_K_M.gguf"),
    size: 1280835840,
    sha256: "aaf42c8b7c3cab2bf3d69c355048d4a0ee9973d48f16c731c0520ee914699223",
  },
  {
    id: "mmproj-2b",
    // Same file name as the 4B's encoder upstream, so it is saved apart.
    name: "Qwen3.5-2B-mmproj-F16.gguf",
    url: qwenSmall("mmproj-F16.gguf"),
    size: 668227264,
    sha256: "7035e9cb8d7c6a9681d07eef9a364783e86ea4cd73faab2eabb4f43a101830c7",
  },
];
// The files a plan needs, in download order.
function pick(choice = { model: "4b", gpu: false }) {
  const ids =
    choice.model === "2b"
      ? ["server", "model-2b", "mmproj-2b"]
      : ["server", "model", "mmproj"];
  if (choice.gpu) ids.splice(1, 0, "server-gpu");
  return ids.map((id) => FILES.find((f) => f.id === id));
}
const sum = (files) => files.reduce((n, f) => n + f.size, 0);
// The usual download: the 4B model on the CPU build.
const TOTAL = sum(pick());
// Hosts a download may be served from after redirects (their CDNs vary by
// region). The checksum is what makes a file trusted; this keeps requests
// to the two services.
const HOSTS = ["github.com", "huggingface.co"];
const HOST_SUFFIXES = [".githubusercontent.com", ".huggingface.co", ".hf.co"];
const allowedUrl = (url) => {
  try {
    const u = new URL(url);
    return (
      u.protocol === "https:" &&
      (HOSTS.includes(u.hostname) ||
        HOST_SUFFIXES.some((s) => u.hostname.endsWith(s)))
    );
  } catch {
    return false;
  }
};

const folder = (userData) => path.join(userData, "local-ai");
const configFile = (userData) => path.join(userData, "small-model.json");

function readConfig(userData, read = fs.readFileSync) {
  try {
    const data = JSON.parse(read(configFile(userData), "utf8"));
    return data && typeof data === "object" && !Array.isArray(data) ? data : {};
  } catch {
    return {};
  }
}

// True once Built-in AI is set up and turned on.
function enabled(userData, read = fs.readFileSync) {
  if (!userData) return false;
  const c = readConfig(userData, read);
  return c.localOnly === true && typeof c.vision?.file === "string";
}

async function sha256(file) {
  const hash = crypto.createHash("sha256");
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}

// Follow redirects by hand so every hop stays on an allowed host.
async function open(url, request, signal) {
  for (let hops = 0; hops < 6; hops++) {
    if (!allowedUrl(url)) throw Error("Download moved to an unexpected host.");
    const res = await request(url, { redirect: "manual", signal });
    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const next = res.headers.get("location");
      if (!next) throw Error("Download redirect without a location.");
      url = new URL(next, url).href;
      continue;
    }
    if (!res.ok || !res.body) throw Error(`Download failed (${res.status}).`);
    return res;
  }
  throw Error("Too many download redirects.");
}

async function download(item, dir, { request, signal, progress }) {
  const target = path.join(dir, item.name);
  // A complete earlier download is checked again rather than trusted.
  if (fs.existsSync(target) && fs.statSync(target).size === item.size) {
    progress(item.size);
    if ((await sha256(target)) === item.sha256) return target;
    fs.rmSync(target, { force: true });
    progress(-item.size);
  }
  const part = target + ".part";
  fs.rmSync(part, { force: true });
  const res = await open(item.url, request, signal);
  const hash = crypto.createHash("sha256");
  const out = fs.createWriteStream(part);
  let size = 0;
  try {
    for await (const chunk of res.body) {
      signal.throwIfAborted();
      size += chunk.length;
      if (size > item.size)
        throw Error(item.name + " is larger than expected.");
      hash.update(chunk);
      if (!out.write(chunk))
        await new Promise((resolve) => out.once("drain", resolve));
      progress(chunk.length);
    }
    await new Promise((resolve, reject) =>
      out.end((error) => (error ? reject(error) : resolve())),
    );
  } catch (error) {
    out.destroy();
    fs.rmSync(part, { force: true });
    progress(-size);
    throw error;
  }
  if (size !== item.size || hash.digest("hex") !== item.sha256) {
    fs.rmSync(part, { force: true });
    progress(-size);
    throw Error(item.name + " failed its checksum. Nothing was installed.");
  }
  fs.renameSync(part, target);
  return target;
}

// Windows' own tar.exe reads zip files. Fixed program, fixed arguments.
function unzip(zip, dir, run = spawn) {
  const tar = path.join(
    process.env.SystemRoot || "C:\\Windows",
    "System32",
    "tar.exe",
  );
  return new Promise((resolve, reject) => {
    const child = run(tar, ["-xf", zip, "-C", dir], {
      stdio: "ignore",
      windowsHide: true,
    });
    child.once("error", reject);
    child.once("exit", (code) =>
      code === 0 ? resolve() : reject(Error("Could not unpack llama.cpp.")),
    );
  });
}

// A plain grey PNG the size SidPilot sends the local model. The image
// encoder's cost depends on the size, not the content.
function testImage(width = 768, height = 432) {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf) => {
    let c = 0xffffffff;
    for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head[8] = 8; // bit depth
  head[9] = 2; // RGB
  const row = Buffer.alloc(1 + width * 3, 128);
  row[0] = 0;
  const pixels = zlib.deflateSync(Buffer.concat(Array(height).fill(row)));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", head),
    chunk("IDAT", pixels),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// Starts `server` on a spare local port, sends one screenshot-sized image
// and returns how long the answer took in ms, or null if it never answered.
// The server is always stopped afterwards.
async function speedTest({
  server,
  file,
  mmproj,
  signal = new AbortController().signal,
  run = spawn,
  request = fetch,
  port = 8097,
  wait = (ms) => new Promise((r) => setTimeout(r, ms)),
  now = () => Date.now(),
  startMs = 240000,
  answerMs = 300000,
}) {
  const base = `http://127.0.0.1:${port}`;
  const up = async () => {
    try {
      const res = await request(base + "/health", {
        redirect: "error",
        signal: AbortSignal.timeout(1500),
      });
      return res.ok;
    } catch {
      return false;
    }
  };
  // Something else is on the port: don't test against it.
  if (await up()) return null;
  const { args } = require("./small-model");
  let child = run(server, args({ file, mmproj, port, context: 8192 }), {
    stdio: "ignore",
    windowsHide: true,
  });
  child.once?.("error", () => (child = null));
  child.once?.("exit", () => (child = null));
  const stop = () => {
    if (child && !child.killed) child.kill();
    child = null;
  };
  signal.addEventListener("abort", stop, { once: true });
  try {
    let ready = false;
    for (let waited = 0; waited < startMs && child && !signal.aborted;) {
      await wait(500);
      waited += 500;
      if ((ready = await up())) break;
    }
    if (!ready) return null;
    const image = testImage().toString("base64");
    const started = now();
    const res = await request(base + "/v1/chat/completions", {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(answerMs)]),
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: "What colour is this image? One word." },
              {
                type: "image_url",
                image_url: { url: "data:image/png;base64," + image },
              },
            ],
          },
        ],
        max_tokens: 8,
        chat_template_kwargs: { enable_thinking: false },
      }),
    });
    if (!res.ok) return null;
    await res.json();
    return Math.max(1, now() - started);
  } catch {
    return null;
  } finally {
    signal.removeEventListener("abort", stop);
    stop();
  }
}

// Installs everything, then saves the settings. Returns the saved settings.
// `onProgress({ done, total, step })` reports bytes.
async function install({
  userData,
  request = fetch,
  signal = new AbortController().signal,
  onProgress = () => {},
  run = spawn,
  platform = process.platform,
  arch = process.arch,
  freeBytes = (dir) => {
    const s = fs.statfsSync(dir);
    return s.bavail * s.bsize;
  },
  probe = hardware.probe,
  speed = speedTest,
} = {}) {
  if (platform !== "win32" || arch !== "x64")
    throw Error("Built-in AI is available on Windows x64 for now.");
  onProgress({ done: 0, total: TOTAL, step: "check" });
  const hw = await probe();
  const choice = hardware.plan(hw);
  const files = pick(choice);
  const total = sum(files);
  const dir = folder(userData);
  fs.mkdirSync(dir, { recursive: true });
  // The files plus room for the unpacked servers.
  if (freeBytes(dir) < total + 400e6)
    throw Error(
      `Built-in AI needs about ${((total + 400e6) / 1e9).toFixed(1)} GB of free disk space.`,
    );
  let done = 0;
  const paths = {};
  for (const item of files) {
    const progress = (n) => {
      done += n;
      onProgress({ done, total, step: item.id });
    };
    paths[item.id] = await download(item, dir, { request, signal, progress });
    signal.throwIfAborted();
  }
  onProgress({ done, total, step: "unpack" });
  const servers = {};
  for (const [id, sub] of [
    ["server", ""],
    ["server-gpu", "-gpu"],
  ]) {
    if (!paths[id]) continue;
    const bin = path.join(dir, "llama-" + LLAMA + sub);
    fs.rmSync(bin, { recursive: true, force: true });
    fs.mkdirSync(bin, { recursive: true });
    await unzip(paths[id], bin, run);
    const exe = path.join(bin, "llama-server.exe");
    if (!fs.existsSync(exe)) throw Error("llama-server.exe is missing.");
    servers[id] = exe;
  }
  const vision = {
    file: paths.model || paths["model-2b"],
    mmproj: paths.mmproj || paths["mmproj-2b"],
  };
  // With a GPU build, time one image request on each and keep the faster.
  // A build that fails to start or answer just loses.
  let server = servers.server;
  let timing = null;
  if (servers["server-gpu"]) {
    onProgress({ done, total, step: "test" });
    // Separate ports, so the first server's exit can't get in the way.
    const cpu = await speed({
      server: servers.server,
      ...vision,
      signal,
      run,
      port: 8097,
    });
    signal.throwIfAborted();
    const gpu = await speed({
      server: servers["server-gpu"],
      ...vision,
      signal,
      run,
      port: 8098,
    });
    signal.throwIfAborted();
    timing = { cpu, gpu };
    if (gpu && (!cpu || gpu < cpu)) server = servers["server-gpu"];
  }
  const saved = readConfig(userData);
  const next = {
    ...saved,
    server,
    vision,
    localOnly: true,
    builtIn: {
      pc: choice.summary,
      model: choice.model,
      gpu: server === servers["server-gpu"],
      ...(timing ? { stepMs: timing } : {}),
    },
  };
  fs.writeFileSync(configFile(userData), JSON.stringify(next, null, 2));
  return next;
}

// Turns Built-in AI off. The downloaded files stay so it can come back
// without another download; `remove` deletes them too.
function disable(userData, { remove = false } = {}) {
  const saved = readConfig(userData);
  delete saved.localOnly;
  fs.writeFileSync(configFile(userData), JSON.stringify(saved, null, 2));
  if (remove) fs.rmSync(folder(userData), { recursive: true, force: true });
}

module.exports = {
  FILES,
  TOTAL,
  pick,
  speedTest,
  testImage,
  HOSTS,
  allowedUrl,
  enabled,
  install,
  disable,
  readConfig,
};
