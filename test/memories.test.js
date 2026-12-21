const test = require("node:test");
const assert = require("node:assert/strict");

// Stub fs so we don't touch the real user data folder.
let storedData = null;
const origReadFileSync = require("node:fs").readFileSync;
const origWriteFileSync = require("node:fs").writeFileSync;

function setup() {
  storedData = null;
  require("node:fs").readFileSync = (file, enc) => {
    if (file.endsWith("memories.json")) {
      if (storedData === null)
        throw Object.assign(new Error("no file"), { code: "ENOENT" });
      return storedData;
    }
    return origReadFileSync(file, enc);
  };
  require("node:fs").writeFileSync = (file, data, enc) => {
    if (file.endsWith("memories.json")) {
      storedData = data;
      return;
    }
    return origWriteFileSync(file, data, enc);
  };
}
function teardown() {
  require("node:fs").readFileSync = origReadFileSync;
  require("node:fs").writeFileSync = origWriteFileSync;
  storedData = null;
}

test("memories.add stores and returns a memory", () => {
  setup();
  try {
    const { add, load } = require("../app/memories");
    const memory = add("/tmp/userData", "my editor is VS Code");
    assert.equal(memory.text, "my editor is VS Code");
    assert.ok(memory.id);
    assert.ok(memory.createdAt);
    const data = load("/tmp/userData");
    assert.equal(data.enabled, true);
    assert.deepEqual(data.memories, [memory]);
  } finally {
    teardown();
  }
});

test("memories.add rejects secrets", () => {
  setup();
  try {
    const { add } = require("../app/memories");
    assert.throws(
      () => add("/tmp/userData", "my key is sk-1234567890abcdef1234"),
      /won’t remember/,
    );
  } finally {
    teardown();
  }
});

test("memories.add rejects card numbers", () => {
  setup();
  try {
    const { add } = require("../app/memories");
    assert.throws(
      () => add("/tmp/userData", "my card is 4111111111111111"),
      /won’t remember/,
    );
  } finally {
    teardown();
  }
});

test("memories.add rejects empty text", () => {
  setup();
  try {
    const { add } = require("../app/memories");
    assert.throws(() => add("/tmp/userData", "   "), /cannot be empty/);
  } finally {
    teardown();
  }
});

test("memories.add rejects text that is too long", () => {
  setup();
  try {
    const { add } = require("../app/memories");
    assert.throws(() => add("/tmp/userData", "x".repeat(501)), /too long/);
  } finally {
    teardown();
  }
});

test("memories.edit changes an existing memory", () => {
  setup();
  try {
    const { add, edit, load } = require("../app/memories");
    add("/tmp/userData", "old text");
    const memory = edit(
      "/tmp/userData",
      load("/tmp/userData").memories[0].id,
      "new text",
    );
    assert.equal(memory.text, "new text");
    const data = load("/tmp/userData");
    assert.deepEqual(data.memories, [
      { id: memory.id, text: "new text", createdAt: memory.createdAt },
    ]);
  } finally {
    teardown();
  }
});

test("memories.edit rejects unknown id", () => {
  setup();
  try {
    const { edit } = require("../app/memories");
    assert.throws(() => edit("/tmp/userData", "nope", "text"), /not found/);
  } finally {
    teardown();
  }
});

test("memories.remove deletes an existing memory", () => {
  setup();
  try {
    const { add, remove, load } = require("../app/memories");
    add("/tmp/userData", "one");
    assert.equal(
      remove("/tmp/userData", load("/tmp/userData").memories[0].id),
      true,
    );
    assert.deepEqual(load("/tmp/userData").memories, []);
  } finally {
    teardown();
  }
});

test("memories.remove rejects unknown id", () => {
  setup();
  try {
    const { remove } = require("../app/memories");
    assert.throws(() => remove("/tmp/userData", "nope"), /not found/);
  } finally {
    teardown();
  }
});

test("memories.toggle changes enabled state", () => {
  setup();
  try {
    const { toggle, load } = require("../app/memories");
    assert.equal(toggle("/tmp/userData", false), false);
    assert.equal(load("/tmp/userData").enabled, false);
    assert.equal(toggle("/tmp/userData", true), true);
    assert.equal(load("/tmp/userData").enabled, true);
  } finally {
    teardown();
  }
});

test("memories.load starts fresh when no file exists", () => {
  setup();
  try {
    const { load } = require("../app/memories");
    const data = load("/tmp/userData");
    assert.equal(data.enabled, true);
    assert.deepEqual(data.memories, []);
  } finally {
    teardown();
  }
});

test("memory commands: remember that, list, forget; reminders stay reminders", () => {
  const { memoryCommand } = require("../app/memories");
  assert.deepEqual(memoryCommand("Remember that my editor is VS Code."), {
    kind: "add",
    text: "my editor is VS Code",
  });
  assert.deepEqual(memoryCommand("remember I prefer dark mode"), {
    kind: "add",
    text: "I prefer dark mode",
  });
  assert.deepEqual(memoryCommand("what do you remember about me?"), {
    kind: "list",
  });
  assert.deepEqual(memoryCommand("forget my editor"), {
    kind: "forget",
    text: "my editor",
  });
  for (const other of [
    "remember to call mom",
    "remind me to stretch in 10 minutes",
    "remember that I have a meeting at 5",
    "remember that the oven is on tonight",
    "forget it",
    "forget everything",
    "open notepad",
  ])
    assert.equal(memoryCommand(other), null, other);
});

test("forget removes only matching memories; prompt memories respect the off switch", () => {
  const fs = require("node:fs");
  const os = require("node:os");
  const path = require("node:path");
  const m = require("../app/memories");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sidpilot-mem-"));
  let n = 1;
  const now = () => n++;
  m.add(dir, "my editor is VS Code", { now });
  m.add(dir, "my name is Sam", { now });
  assert.equal(m.forget(dir, "EDITOR"), 1);
  assert.equal(m.forget(dir, "nothing like this"), 0);
  assert.deepEqual(m.promptMemories(dir), ["my name is Sam"]);
  m.toggle(dir, false);
  assert.deepEqual(m.promptMemories(dir), []);
});
