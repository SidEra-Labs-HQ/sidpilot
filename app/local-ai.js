// Built-in AI: one click downloads a pinned llama.cpp server and a Qwen3.5
// vision model into the user data folder, checks every file's size and
// SHA-256, then saves small-model.json so SidPilot starts the model itself
// and keeps every request on this computer. No account or key.
//
// Downloads only from the fixed URLs below (GitHub and Hugging Face, plus the
// download hosts they redirect to). Nothing is run until its checksum
// matches. Windows x64 only for now.
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");

const LLAMA = "b13269";
const QWEN_REVISION = "e87f176479d0855a907a41277aca2f8ee7a09523";
const qwen = (file) =>
  `https://huggingface.co/unsloth/Qwen3.5-4B-GGUF/resolve/${QWEN_REVISION}/${file}`;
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
];
const TOTAL = FILES.reduce((sum, f) => sum + f.size, 0);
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
} = {}) {
  if (platform !== "win32" || arch !== "x64")
    throw Error("Built-in AI is available on Windows x64 for now.");
  const dir = folder(userData);
  fs.mkdirSync(dir, { recursive: true });
  // The files plus room for the unpacked server.
  if (freeBytes(dir) < TOTAL + 300e6)
    throw Error("Built-in AI needs about 3.8 GB of free disk space.");
  let done = 0;
  const paths = {};
  for (const item of FILES) {
    const progress = (n) => {
      done += n;
      onProgress({ done, total: TOTAL, step: item.id });
    };
    paths[item.id] = await download(item, dir, { request, signal, progress });
    signal.throwIfAborted();
  }
  const bin = path.join(dir, "llama-" + LLAMA);
  fs.rmSync(bin, { recursive: true, force: true });
  fs.mkdirSync(bin, { recursive: true });
  onProgress({ done, total: TOTAL, step: "unpack" });
  await unzip(paths.server, bin, run);
  const server = path.join(bin, "llama-server.exe");
  if (!fs.existsSync(server)) throw Error("llama-server.exe is missing.");
  const saved = readConfig(userData);
  const next = {
    ...saved,
    server,
    vision: { file: paths.model, mmproj: paths.mmproj },
    localOnly: true,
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
  HOSTS,
  allowedUrl,
  enabled,
  install,
  disable,
  readConfig,
};
