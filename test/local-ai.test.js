const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const localAi = require("../app/local-ai");
const hardware = require("../app/hardware");

const GB = 1024 ** 3;
const bigPc = async () => ({ threads: 8, ram: 32 * GB, gpus: [] });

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
      probe: bigPc,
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
        probe: bigPc,
        probe: bigPc,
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
      probe: bigPc,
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
    localAi.install({
      userData: temp(),
      platform: "darwin",
      request,
      probe: bigPc,
    }),
    /Windows x64/,
  );
  await assert.rejects(
    localAi.install({
      userData: temp(),
      platform: "win32",
      arch: "x64",
      freeBytes: () => 1e9,
      probe: bigPc,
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
      probe: bigPc,
      signal: controller.signal,
      request: async (url, { signal }) => {
        signal.throwIfAborted();
      },
    }),
  );
  assert.ok(!localAi.enabled(userData));
});

test("reads graphics cards from the Windows driver list", () => {
  const out = `
HKEY_LOCAL_MACHINE\\SYSTEM\\X\\0000
    HardwareInformation.qwMemorySize    REG_QWORD    0x80000000

HKEY_LOCAL_MACHINE\\SYSTEM\\X\\0000
    DriverDesc    REG_SZ    NVIDIA Quadro M1000M

HKEY_LOCAL_MACHINE\\SYSTEM\\X\\0001
    DriverDesc    REG_SZ    Intel(R) HD Graphics 530
`;
  assert.deepEqual(hardware.parseGpus(out), [
    { name: "NVIDIA Quadro M1000M", vram: 2 * GB },
    { name: "Intel(R) HD Graphics 530", vram: 0 },
  ]);
});

test("picks the model and GPU build to fit the PC", () => {
  const gpu = { name: "Card", vram: 2 * GB };
  assert.deepEqual(
    [32, 16, 12, 8].map((ram) => hardware.plan({ ram: ram * GB }).model),
    ["4b", "4b", "4b", "2b"],
  );
  assert.equal(hardware.plan({ ram: 16 * GB, gpus: [gpu] }).gpu, true);
  assert.equal(
    hardware.plan({ ram: 16 * GB, gpus: [{ name: "iGPU", vram: 0 }] }).gpu,
    false,
  );
  assert.throws(() => hardware.plan({ ram: 4 * GB }), /8 GB/);
  assert.deepEqual(
    localAi.pick({ model: "2b", gpu: true }).map((f) => f.id),
    ["server", "server-gpu", "model-2b", "mmproj-2b"],
  );
  assert.deepEqual(
    localAi.pick().map((f) => f.id),
    ["server", "model", "mmproj"],
  );
});

test("with a GPU, keeps the build that answers faster", async () => {
  const saved = localAi.FILES.map((f) => ({ ...f }));
  try {
    const data = fakeFiles();
    for (const [gpuMs, wantGpu] of [
      [10, true],
      [30, false],
      [null, false],
    ]) {
      const userData = temp();
      const tested = [];
      const result = await localAi.install({
        userData,
        platform: "win32",
        arch: "x64",
        freeBytes: () => 10e9,
        probe: async () => ({
          threads: 8,
          ram: 8 * GB,
          gpus: [{ name: "Card", vram: 4 * GB }],
        }),
        request: async (url) => ok(data[url]),
        run: unzip(userData),
        speed: async ({ server, file }) => {
          tested.push(path.basename(path.dirname(server)));
          assert.ok(file.endsWith("Qwen3.5-2B-Q4_K_M.gguf"));
          return server.includes("-gpu") ? gpuMs : 20;
        },
      });
      assert.deepEqual(tested, ["llama-b13269", "llama-b13269-gpu"]);
      assert.equal(result.server.includes("-gpu"), wantGpu, String(gpuMs));
      assert.equal(result.builtIn.gpu, wantGpu);
      assert.equal(result.builtIn.model, "2b");
    }
  } finally {
    localAi.FILES.forEach((f, i) => Object.assign(f, saved[i]));
  }
});

test("speed test times one image answer and always stops the server", async () => {
  let killed = 0;
  let healthChecks = 0;
  const child = new EventEmitter();
  child.kill = () => {
    killed++;
    child.killed = true;
  };
  let t = 0;
  const ms = await localAi.speedTest({
    server: "C:\\ai\\llama-server.exe",
    file: "C:\\ai\\m.gguf",
    mmproj: "C:\\ai\\p.gguf",
    run: (exe, args) => {
      assert.ok(args.includes("--mmproj"));
      assert.ok(args.includes("127.0.0.1"));
      return child;
    },
    wait: async () => {},
    now: () => (t += 1234),
    request: async (url, options) => {
      if (url.endsWith("/health")) return { ok: ++healthChecks > 2 };
      const sent = JSON.parse(options.body);
      assert.match(
        sent.messages[0].content[1].image_url.url,
        /^data:image\/png;base64,/,
      );
      return { ok: true, json: async () => ({}) };
    },
  });
  assert.equal(ms, 1234);
  assert.equal(killed, 1);
  const png = localAi.testImage(4, 2);
  assert.equal(png.readUInt32BE(16), 4);
  assert.equal(png.readUInt32BE(20), 2);
});
