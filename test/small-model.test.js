const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { start, settings, check, args } = require("../app/small-model");

const server = path.resolve("/tools/llama-server.exe");
const file = path.resolve("/models/small.gguf");
const env = { SIDPILOT_LLAMA_SERVER: server, SIDPILOT_SMALL_GGUF: file };
const noFile = () => {
  throw Error("ENOENT");
};

function fakeChild() {
  const on = {};
  return {
    killed: false,
    kill() {
      this.killed = true;
      on.exit?.();
    },
    once: (k, fn) => (on[k] = fn),
  };
}

test("settings come from the environment first, then small-model.json", () => {
  assert.deepEqual(settings({ env, read: noFile }), {
    server,
    file,
    port: 8092,
    context: 4096,
  });
  const saved = settings({
    env: {},
    userData: "/u",
    read: () => JSON.stringify({ server: "a", file: "b", port: 9000 }),
  });
  assert.deepEqual(saved, {
    server: "a",
    file: "b",
    port: 9000,
    context: 4096,
  });
});

test("only an existing llama-server and .gguf file are accepted", () => {
  const yes = () => true;
  assert.ok(check({ server, file, port: 8092 }, yes));
  assert.equal(
    check({ server, file, port: 8092 }, () => false),
    null,
  );
  assert.equal(check({ server: "llama-server", file, port: 8092 }, yes), null);
  const shell = path.resolve("/tools/cmd.exe");
  assert.equal(check({ server: shell, file, port: 8092 }, yes), null);
  const notModel = path.resolve("/models/x.bin");
  assert.equal(check({ server, file: notModel, port: 8092 }, yes), null);
  assert.equal(check({ server, file, port: 80 }, yes), null);
  assert.equal(check({}, yes), null);
});

test("the server listens on loopback only, with a few threads", () => {
  const a = args({ file, port: 8092 }, 4);
  assert.deepEqual(a.slice(a.indexOf("--host"), a.indexOf("--host") + 2), [
    "--host",
    "127.0.0.1",
  ]);
  assert.equal(a[a.indexOf("-t") + 1], "2");
  assert.equal(args({ file, port: 8092 }, 64)[a.indexOf("-t") + 1], "8");
});

test("a server already running is used and never started again", async () => {
  let spawned = 0;
  const model = start({
    env,
    request: async () => ({ ok: true }),
    run: () => (spawned++, fakeChild()),
    exists: () => true,
    read: noFile,
  });
  assert.equal(await model.ready, true);
  assert.equal(spawned, 0);
  assert.equal(model.baseUrl, "http://127.0.0.1:8092/v1");
});

test("starts the server without a shell, waits for it and stops it", async () => {
  let up = false;
  const calls = [];
  const child = fakeChild();
  const model = start({
    env,
    request: async () => ({ ok: up }),
    run: (exe, a, options) => {
      calls.push({ exe, a, options });
      setImmediate(() => (up = true));
      return child;
    },
    exists: () => true,
    read: noFile,
    wait: () => new Promise((r) => setImmediate(r)),
  });
  assert.equal(await model.ready, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].exe, server);
  assert.equal(calls[0].options.shell, undefined);
  model.stop();
  assert.equal(child.killed, true);
});

test("nothing set up: no process, and the rules keep working", async () => {
  let spawned = 0;
  const model = start({
    env: {},
    request: async () => ({ ok: false }),
    run: () => (spawned++, fakeChild()),
    read: noFile,
  });
  assert.equal(await model.ready, false);
  assert.equal(spawned, 0);
});

test("a server that never answers gives up and is stopped on quit", async () => {
  const child = fakeChild();
  const model = start({
    env,
    request: async () => ({ ok: false }),
    run: () => child,
    exists: () => true,
    read: noFile,
    wait: () => Promise.resolve(),
    timeoutMs: 2000,
  });
  assert.equal(await model.ready, false);
  model.stop();
  assert.equal(child.killed, true);
});

test("the vision model starts with its image encoder on its own port", async () => {
  const mmproj = path.resolve("/models/mmproj.gguf");
  const visionEnv = {
    SIDPILOT_LLAMA_SERVER: server,
    SIDPILOT_VISION_GGUF: file,
    SIDPILOT_VISION_MMPROJ: mmproj,
  };
  const wanted = settings({ env: visionEnv, read: noFile, role: "vision" });
  assert.equal(wanted.port, 8093);
  // Without its encoder a vision model is not started.
  assert.equal(
    check({ ...wanted, mmproj: undefined, file }, () => true).mmproj,
    undefined,
  );
  assert.equal(
    check({ ...wanted, mmproj: "x.gguf" }, () => true),
    null,
  );
  const ok = check(wanted, () => true);
  const a = args(ok, 8);
  assert.equal(a[a.indexOf("--mmproj") + 1], mmproj);
  assert.equal(a[a.indexOf("-c") + 1], "8192");
  let up = false;
  const calls = [];
  const model = start({
    env: visionEnv,
    role: "vision",
    request: async (url) => ({ ok: up && url.includes(":8093/") }),
    run: (exe, list) => {
      calls.push(list);
      setImmediate(() => (up = true));
      return fakeChild();
    },
    exists: () => true,
    read: noFile,
    wait: () => new Promise((r) => setImmediate(r)),
  });
  assert.equal(model.baseUrl, "http://127.0.0.1:8093/v1");
  assert.equal(await model.ready, true);
  assert.ok(calls[0].includes("--mmproj"));
  model.stop();
});
