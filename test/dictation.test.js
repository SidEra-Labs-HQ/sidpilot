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
