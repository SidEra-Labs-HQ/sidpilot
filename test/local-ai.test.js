const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const localAi = require("../app/local-ai");

const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), "sidpilot-ai-"));
const body = (bytes) => ({
  async *[Symbol.asyncIterator]() {
    yield bytes;
  },
});
const ok = (bytes) => ({
  status: 200,
  ok: true,
  body: body(bytes),
  headers: new Map(),
});
const unzip = (dir) => (tar, args) => {
  const child = new EventEmitter();
  assert.match(path.basename(tar), /^tar\.exe$/i);
  assert.equal(args[0], "-xf");
  fs.writeFileSync(path.join(args[3], "llama-server.exe"), "");
  setImmediate(() => child.emit("exit", 0));
  return child;
};

// Small fake files stand in for the real downloads.
function fakeFiles() {
  const data = {};
  for (const f of localAi.FILES) {
    const bytes = Buffer.from("fake " + f.id);
    data[f.url] = bytes;
    f.size = bytes.length;
    f.sha256 = crypto.createHash("sha256").update(bytes).digest("hex");
  }
  return data;
}

test("allows only GitHub and Hugging Face over https", () => {
  assert.ok(localAi.allowedUrl("https://github.com/a"));
  assert.ok(
    localAi.allowedUrl("https://release-assets.githubusercontent.com/x"),
  );
  assert.ok(localAi.allowedUrl("https://us.aws.cdn.hf.co/x"));
  assert.ok(!localAi.allowedUrl("http://github.com/a"));
  assert.ok(!localAi.allowedUrl("https://github.com.evil.example/a"));
  assert.ok(!localAi.allowedUrl("https://example.com/hf.co"));
});

test("pins every download by size and SHA-256", () => {
  for (const f of require("../app/local-ai").FILES) {
    assert.match(f.url, /^https:\/\//);
    assert.ok(localAi.allowedUrl(f.url));
    assert.match(f.url, /b13269|resolve\/[0-9a-f]{40}\//);
  }
});

test("installs, saves local-only settings and keeps other settings", async () => {
  const saved = localAi.FILES.map((f) => ({ ...f }));
  try {
    const data = fakeFiles();
    const userData = temp();
    fs.writeFileSync(
      path.join(userData, "small-model.json"),
      JSON.stringify({ file: "C:\\m\\small.gguf" }),
    );
    const steps = [];
    const result = await localAi.install({
      userData,
      platform: "win32",
      arch: "x64",
      freeBytes: () => 10e9,
      request: async (url, options) => {
        assert.equal(options.redirect, "manual");
        return ok(data[url]);
      },
      run: unzip(userData),
      onProgress: ({ step }) => steps.push(step),
    });
    assert.equal(result.localOnly, true);
    assert.equal(result.file, "C:\\m\\small.gguf");
    assert.ok(fs.existsSync(result.server));
    assert.ok(result.vision.file.endsWith("Qwen3.5-4B-Q4_K_M.gguf"));
    assert.ok(localAi.enabled(userData));
    assert.ok(steps.includes("unpack"));
    localAi.disable(userData);
    assert.ok(!localAi.enabled(userData));
    assert.ok(fs.existsSync(result.vision.file), "files stay for later");
  } finally {
    localAi.FILES.forEach((f, i) => Object.assign(f, saved[i]));
  }
});

test("rejects a file with the wrong checksum and installs nothing", async () => {
  const saved = localAi.FILES.map((f) => ({ ...f }));
  try {
    const data = fakeFiles();
    const userData = temp();
    const first = localAi.FILES[0];
    data[first.url] = Buffer.from("evil " + "x".repeat(first.size - 5));
    await assert.rejects(
      localAi.install({
        userData,
        platform: "win32",
        arch: "x64",
        freeBytes: () => 10e9,
        request: async (url) => ok(data[url]),
        run: unzip(userData),
      }),
      /checksum/,
    );
    assert.ok(!localAi.enabled(userData));
    const left = fs.readdirSync(path.join(userData, "local-ai"));
    assert.deepEqual(left, [], "no partial or unchecked file is kept");
  } finally {
    localAi.FILES.forEach((f, i) => Object.assign(f, saved[i]));
  }
});

test("refuses a redirect to another host", async () => {
  const userData = temp();
  await assert.rejects(
    localAi.install({
      userData,
      platform: "win32",
      arch: "x64",
      freeBytes: () => 10e9,
      request: async () => ({
        status: 302,
        ok: false,
        headers: new Map([["location", "https://evil.example/file"]]),
      }),
    }),
    /unexpected host/,
  );
  assert.ok(!localAi.enabled(userData));
});

test("checks platform and free space before downloading", async () => {
  let asked = false;
  const request = async () => {
    asked = true;
  };
  await assert.rejects(
    localAi.install({ userData: temp(), platform: "darwin", request }),
    /Windows x64/,
  );
  await assert.rejects(
    localAi.install({
      userData: temp(),
      platform: "win32",
      arch: "x64",
      freeBytes: () => 1e9,
      request,
    }),
    /free disk space/,
  );
  assert.equal(asked, false);
});

test("stops when cancelled", async () => {
  const userData = temp();
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    localAi.install({
      userData,
      platform: "win32",
      arch: "x64",
      freeBytes: () => 10e9,
      signal: controller.signal,
      request: async (url, { signal }) => {
        signal.throwIfAborted();
      },
    }),
  );
  assert.ok(!localAi.enabled(userData));
});
