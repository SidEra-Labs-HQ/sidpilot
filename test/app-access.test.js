const test = require("node:test");
const assert = require("node:assert/strict");
const { AppAccess, appId, appLabel, cleanApps } = require("../app/app-access");

function setup(answers = [], saved = []) {
  const asked = [];
  const remembered = [...saved];
  const access = new AppAccess({
    remembered: () => remembered,
    remember: (id) => remembered.push(id),
    ask: async (app) => {
      asked.push(app.label);
      return answers.shift() ?? { allow: false };
    },
    self: "c:\\program files\\sidpilot\\sidpilot.exe",
  });
  return { access, asked, remembered };
}
const signal = new AbortController().signal;
const notepad = "C:\\Windows\\System32\\notepad.exe";

test("app names come from the program file", () => {
  assert.equal(appId(notepad), "notepad.exe");
  assert.equal(appId("/usr/bin/Gedit"), "gedit");
  assert.equal(appId(""), "");
  assert.equal(appLabel(notepad), "Notepad");
  assert.equal(appLabel("C:\\x\\mspaint.exe"), "Mspaint");
  assert.equal(appLabel(""), "this app");
});

test("the first input to an app asks, then the task keeps going", async () => {
  const { access, asked, remembered } = setup([{ allow: true }]);
  await access.check(notepad, signal);
  await access.check(notepad, signal);
  assert.deepEqual(asked, ["Notepad"]);
  assert.deepEqual(remembered, [], "allow once is not saved");
  access.reset();
  await assert.rejects(access.check(notepad, signal), /isn’t allowed/);
  assert.equal(asked.length, 2, "a new task asks again");
});

test("remember for this app is saved and not asked again", async () => {
  const { access, asked, remembered } = setup([
    { allow: true, remember: true },
  ]);
  await access.check(notepad, signal);
  access.reset();
  await access.check(notepad, signal);
  assert.deepEqual(asked, ["Notepad"]);
  assert.deepEqual(remembered, ["notepad.exe"]);
});

test("cancel, a closed prompt or a stop sends no input", async () => {
  for (const answer of [{ allow: false }, { allow: false, remember: true }]) {
    const { access, remembered } = setup([answer]);
    await assert.rejects(access.check(notepad, signal), /Notepad/);
    assert.deepEqual(remembered, [], "a denial is never saved");
  }
  const stop = new AbortController();
  const { access } = new (class {
    access = new AppAccess({
      remembered: () => [],
      remember() {},
      ask: async () => {
        stop.abort();
        return { allow: true };
      },
    });
  })();
  await assert.rejects(access.check(notepad, stop.signal));
});

test("an unknown program is asked about every time and never saved", async () => {
  const { access, asked, remembered } = setup([
    { allow: true, remember: true },
    { allow: true, remember: true },
  ]);
  await access.check("", signal);
  await access.check("", signal);
  assert.deepEqual(asked, ["this app", "this app"]);
  assert.deepEqual(remembered, []);
});

test("SidPilot's own windows don't ask", async () => {
  const { access, asked } = setup();
  await access.check("C:\\Program Files\\SidPilot\\SidPilot.exe", signal);
  assert.deepEqual(asked, []);
});

test("saved apps are cleaned when read", () => {
  assert.deepEqual(
    cleanApps(["notepad.exe", "Notepad.exe", "", 5, "a/b", "x".repeat(200)]),
    ["notepad.exe"],
  );
  assert.deepEqual(cleanApps("notepad.exe"), []);
  assert.equal(
    cleanApps(Array.from({ length: 150 }, (_, i) => i + ".exe")).length,
    100,
  );
});
