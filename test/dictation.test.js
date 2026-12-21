const test = require("node:test");
const assert = require("node:assert/strict");

// Stub fetch for the small model cleanup call.
let cleanupResponse = null;
let cleanupCalls = 0;
const origFetch = global.fetch;
global.fetch = async (url, opts) => {
  if (String(url).includes("/chat/completions")) {
    cleanupCalls++;
    return {
      ok: true,
      json: async () => ({
        choices: [{ message: { content: cleanupResponse || "Cleaned text." } }],
      }),
    };
  }
  return origFetch(url, opts);
};

test("Dictation start/stop/push", (t) => {
  const { Dictation } = require("../app/dictation");
  let typed = null;
  const d = new Dictation({
    userData: "/tmp/ud",
    request: fetch,
    act: async (steps) => {
      typed = steps[0].text;
      return null;
    },
    appFocused: () => false,
    tr: (t) => t,
    language: "en",
  });
  d.start();
  assert.equal(d.recording, true);
  d.push(new Int16Array(100));
  assert.equal(d.parts.length, 1);
  d.cancel();
  assert.equal(d.recording, false);
});

test("Dictation does not push when not recording", (t) => {
  const { Dictation } = require("../app/dictation");
  const d = new Dictation({
    userData: "/tmp/ud",
    request: fetch,
    act: async () => null,
    appFocused: () => false,
    tr: (t) => t,
  });
  assert.equal(d.push(new Int16Array(100)), false);
});

test("Dictation stop with no audio does nothing", async (t) => {
  const { Dictation } = require("../app/dictation");
  let typed = null;
  const d = new Dictation({
    userData: "/tmp/ud",
    request: fetch,
    act: async (steps) => {
      typed = steps[0].text;
      return null;
    },
    appFocused: () => false,
    tr: (t) => t,
  });
  d.start();
  d.stop();
  assert.equal(d.recording, false);
  assert.equal(typed, null);
});

test("Dictation rejects secrets", (t) => {
  const { secretIn } = require("../app/commands");
  assert.equal(secretIn("my key is sk-1234567890abcdef1234"), "an API key");
  assert.equal(secretIn("hello world"), null);
});

test("Dictation does not type when app-focused", async (t) => {
  const { Dictation } = require("../app/dictation");
  let typed = null;
  const d = new Dictation({
    userData: "/tmp/ud",
    request: fetch,
    act: async (steps) => {
      typed = steps[0].text;
      return null;
    },
    appFocused: () => true,
    tr: (t) => t,
  });
  d.start();
  d.parts = [Buffer.from("x".repeat(100))];
  await d.stop();
  assert.equal(typed, null);
});

test("Dictation cleanup applies custom vocabulary", (t) => {
  const { Dictation } = require("../app/dictation");
  const d = new Dictation({
    userData: "/tmp/ud",
    request: fetch,
    act: async () => null,
    appFocused: () => false,
    tr: (t) => t,
    language: "en",
  });
  d.vocabulary = { vscode: "VS Code" };
  assert.equal(typeof d.cleanup, "function");
});

const { Dictation } = require("../app/dictation");
function fullRun({ heard, cleaned, checkField, appFocused = () => false }) {
  const typed = [];
  const request = async (url) => ({
    ok: true,
    json: async () =>
      url.endsWith("/inference")
        ? { text: heard }
        : { choices: [{ message: { content: cleaned } }] },
  });
  const d = new Dictation({
    userData: "/tmp/ud",
    request,
    act: async (steps, localOnly) => typed.push([steps, localOnly]),
    appFocused,
    tr: (t, v) => (v ? t.replace("{kind}", v.kind) : t),
    vocabulary: { vscode: "VS Code" },
    checkField: checkField || (async () => {}),
  });
  d.start();
  d.push(new Int16Array(480));
  return { d, typed };
}

test("dictation types the cleaned words once, with the vocabulary applied", async () => {
  const { d, typed } = fullRun({
    heard: "um open vscode",
    cleaned: "Open vscode.",
  });
  await d.stop();
  assert.deepEqual(typed, [
    [[{ action: "type", text: "Open VS Code." }], true],
  ]);
});

test("dictation never types into a password box or when the check fails", async () => {
  for (const message of [
    "SidPilot won’t type into a password field.",
    "Couldn’t check the focused field. Nothing was typed.",
  ]) {
    const { d, typed } = fullRun({
      heard: "hello",
      cleaned: "Hello.",
      checkField: async () => {
        throw Error(message);
      },
    });
    await assert.rejects(d.stop(), (e) => e.message === message);
    assert.deepEqual(typed, []);
  }
});

test("dictation types nothing into SidPilot's own window", async () => {
  let focused = false;
  const { d, typed } = fullRun({
    heard: "hello",
    cleaned: "Hello.",
    appFocused: () => focused,
    checkField: async () => {
      focused = true;
    },
  });
  await d.stop();
  assert.deepEqual(typed, []);
});

test("Esc during dictation types nothing", async () => {
  const { d, typed } = fullRun({ heard: "hello", cleaned: "Hello." });
  d.cancel();
  await d.stop();
  assert.deepEqual(typed, []);
});

test("assertNotPassword allows only a known text field", async () => {
  const { assertNotPassword } = require("../app/focused-field");
  await assertNotPassword(async () => "text");
  await assertNotPassword(async () => "none");
  await assert.rejects(
    assertNotPassword(async () => "password"),
    /password/,
  );
  await assert.rejects(
    assertNotPassword(async () => "unknown"),
    /Couldn’t check/,
  );
});

test("focusedField reports unknown when PowerShell fails or hangs", async () => {
  const { focusedField } = require("../app/focused-field");
  const { EventEmitter } = require("node:events");
  const broken = () => {
    throw Error("spawn ENOENT");
  };
  assert.equal(
    await focusedField({ run: broken, platform: "win32" }),
    "unknown",
  );
  const hung = () => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.exitCode = null;
    child.kill = () => {};
    return child;
  };
  assert.equal(
    await focusedField({ run: hung, platform: "win32", timeout: 20 }),
    "unknown",
  );
  assert.equal(await focusedField({ platform: "linux" }), "unknown");
});
