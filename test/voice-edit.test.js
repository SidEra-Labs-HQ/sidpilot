const test = require("node:test");
const assert = require("node:assert/strict");

// Stub fetch for the small model rewrite call.
let rewriteResult = null;
let rewriteCalls = 0;
const origFetch = global.fetch;
global.fetch = async (url, opts) => {
  if (String(url).includes("/chat/completions")) {
    rewriteCalls++;
    return {
      ok: true,
      json: async () => ({
        choices: [{ message: { content: rewriteResult || "rewritten text" } }],
      }),
    };
  }
  return origFetch(url, opts);
};

test("VoiceEdit.modeFor detects rewrite modes", () => {
  const { modeFor } = require("../app/voice-edit");
  assert.equal(modeFor("make it shorter"), "shorter");
  assert.equal(modeFor("make it more concise"), "shorter");
  assert.equal(modeFor("make it more formal"), "formal");
  assert.equal(modeFor("make it professional"), "formal");
  assert.equal(modeFor("fix the grammar"), "grammar");
  assert.equal(modeFor("fix spelling"), "grammar");
  assert.equal(modeFor("hello world"), null);
  assert.equal(modeFor(""), null);
});

test("VoiceEdit rejects secrets in rewrite", async () => {
  const { VoiceEdit } = require("../app/voice-edit");
  const d = new VoiceEdit({
    userData: "/tmp/ud",
    request: fetch,
    pressKeys: async () => {},
    act: async () => null,
    appFocused: () => false,
    tr: (t) => t,
  });
  await assert.rejects(
    () => d.rewrite("my key is sk-1234567890abcdef1234", "shorter"),
    /won’t rewrite/,
  );
  assert.equal(rewriteCalls, 0);
});

test("VoiceEdit refuses to read from its own window", async () => {
  const { VoiceEdit } = require("../app/voice-edit");
  const d = new VoiceEdit({
    userData: "/tmp/ud",
    request: fetch,
    pressKeys: async () => {},
    act: async () => null,
    appFocused: () => true,
    tr: (t) => t,
  });
  await assert.rejects(() => d.copySelection(), /own window/);
});

test("VoiceEdit.cancel clears pending", () => {
  const { VoiceEdit } = require("../app/voice-edit");
  const d = new VoiceEdit({
    userData: "/tmp/ud",
    request: fetch,
    pressKeys: async () => {},
    act: async () => null,
    appFocused: () => false,
    tr: (t) => t,
  });
  d.pending = {
    original: "original text",
    rewritten: "rewritten",
    mode: "shorter",
  };
  d.cancel();
  assert.equal(d.pending, null);
});
