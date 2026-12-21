const test = require("node:test");
const assert = require("node:assert/strict");
const { VoiceEdit, modeFor } = require("../app/voice-edit");

test("only a request to edit this or the selection is a voice edit", () => {
  assert.equal(modeFor("make this shorter"), "shorter");
  assert.equal(modeFor("Please make it more formal."), "formal");
  assert.equal(modeFor("fix the grammar"), "grammar");
  assert.equal(modeFor("fix the spelling in the selection"), "grammar");
  assert.equal(modeFor("proofread this"), "grammar");
  assert.equal(modeFor("make it friendlier"), "casual");
  assert.equal(modeFor("expand this please"), "longer");
  for (const other of [
    "find professional cameras on amazon",
    "spelling bee results",
    "open grammarly",
    "make a shorter list",
    "search for formal dresses",
    "what is a condensed font",
  ])
    assert.equal(modeFor(other), null, other);
});

function clipboard(start = "my copied link") {
  let text = start;
  const log = [];
  return {
    log,
    get text() {
      return text;
    },
    availableFormats: () => (text ? ["text/plain"] : []),
    readImage: () => null,
    readText: () => text,
    writeText: (t) => (log.push(["write", t]), (text = t)),
    writeImage: () => {},
    clear: () => (log.push(["clear"]), (text = "")),
  };
}

function setup(over = {}) {
  const cb = over.clipboard || clipboard();
  const typed = [];
  const shown = [];
  let ended = 0;
  let window = 7;
  let program = "notepad.exe";
  const edit = new VoiceEdit({
    request: async () => ({
      ok: true,
      json: async () => ({
        choices: [{ message: { content: "Short text." } }],
      }),
    }),
    pressKeys: async () => {
      cb.writeText(over.selected ?? "A long and wordy text that rambles.");
    },
    act: async (steps, localOnly) => typed.push([steps, localOnly]),
    appFocused: () => false,
    frontProgram: () => "C:\\Windows\\" + program,
    activeWindow: () => window,
    clipboard: cb,
    showPreview: (t) => shown.push(t),
    endPreview: () => ended++,
    checkField: over.checkField || (async () => {}),
    smallModel: { baseUrl: "http://127.0.0.1:1/v1", model: "m" },
    wait: async () => {},
  });
  return {
    edit,
    cb,
    typed,
    shown,
    ended: () => ended,
    setWindow: (w) => (window = w),
    setProgram: (p) => (program = p),
  };
}

test("edit previews the rewrite, types nothing and puts the clipboard back", async () => {
  const s = setup();
  const result = await s.edit.edit("make this shorter");
  assert.equal(result.rewritten, "Short text.");
  assert.deepEqual(s.shown, ["Short text."]);
  assert.deepEqual(s.typed, []);
  assert.equal(s.cb.text, "my copied link");
});

test("Replace types over the selection in the same window, once", async () => {
  const s = setup();
  await s.edit.edit("make this shorter");
  assert.equal(await s.edit.approve(), "Replaced.");
  assert.deepEqual(s.typed, [
    [[{ action: "type", text: "Short text." }], true],
  ]);
  assert.equal(s.ended(), 1);
  await assert.rejects(s.edit.approve(), /No edit is waiting/);
  assert.equal(s.typed.length, 1);
});

test("Replace refuses when the window changed, and nothing is typed", async () => {
  const s = setup();
  await s.edit.edit("fix the grammar");
  s.setWindow(8);
  await assert.rejects(s.edit.approve(), /window changed/);
  assert.deepEqual(s.typed, []);
});

test("Replace refuses a password box, and a failed check types nothing", async () => {
  const s = setup({
    checkField: async () => {
      throw Error("SidPilot won’t type into a password field.");
    },
  });
  await s.edit.edit("make it more formal");
  await assert.rejects(s.edit.approve(), /password field/);
  assert.deepEqual(s.typed, []);
});

test("other programs are refused before anything is pressed", async () => {
  const s = setup();
  s.setProgram("discord.exe");
  let pressed = false;
  s.edit.pressKeys = async () => (pressed = true);
  await assert.rejects(s.edit.edit("make this shorter"), /browser, PDF reader/);
  assert.equal(pressed, false);
  assert.equal(s.cb.text, "my copied link");
});

test("no selection: the clipboard is restored and nothing is shown", async () => {
  const s = setup({ selected: "" });
  await assert.rejects(s.edit.edit("make this shorter"), /Select the text/);
  assert.equal(s.cb.text, "my copied link");
  assert.deepEqual(s.shown, []);
});

test("a selection with a key is never sent to the model", async () => {
  let asked = false;
  const s = setup({ selected: "my key sk-proj-" + "a".repeat(40) });
  s.edit.request = async () => (
    (asked = true),
    { ok: true, json: async () => ({}) }
  );
  await assert.rejects(s.edit.edit("make this shorter"), /won’t rewrite/);
  assert.equal(asked, false);
});

test("Cancel drops the edit and closes the preview", async () => {
  const s = setup();
  await s.edit.edit("make this shorter");
  s.edit.cancel();
  assert.equal(s.ended(), 1);
  await assert.rejects(s.edit.approve(), /No edit is waiting/);
  assert.deepEqual(s.typed, []);
});

test("a stop during the copy ends without a preview", async () => {
  const s = setup();
  const controller = new AbortController();
  s.edit.pressKeys = async () => controller.abort();
  await assert.rejects(
    s.edit.edit("make this shorter", { signal: controller.signal }),
  );
  assert.deepEqual(s.shown, []);
  assert.equal(s.cb.text, "my copied link");
});
