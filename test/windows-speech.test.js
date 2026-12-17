const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const { start, tidy, message } = require("../app/windows-speech");

function fakeHelper() {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stdout.setEncoding = () => {};
  child.lines = [];
  child.stdin = { writable: true, write: (l) => child.lines.push(l.trim()) };
  child.kill = () => (child.killed = true);
  child.say = (obj) => child.stdout.emit("data", JSON.stringify(obj) + "\n");
  return child;
}

test("the helper is a fixed script with no shell and only fixed commands", async () => {
  let call;
  const child = fakeHelper();
  const partials = [];
  const s = start({
    apps: ["Calculator", "Spotify", 42, "x".repeat(60)],
    run: (exe, args, options) => ((call = { exe, args, options }), child),
    onPartial: (t) => partials.push(t),
    platform: "win32",
  });
  assert.equal(call.exe, "powershell.exe");
  assert.equal(
    call.args.at(-1),
    path.join(__dirname, "../app/windows-speech.ps1"),
  );
  assert.equal(call.options.shell, undefined);
  assert.equal(call.options.windowsHide, true);
  assert.deepEqual(child.lines, ['apps ["Calculator","Spotify"]']);
  child.say({ ready: true });
  assert.equal(await s.ready, true);
  s.listen();
  child.say({ partial: "open calc" });
  const words = s.stop();
  child.say({ text: "open settings in click blue tooth", confidence: 0.8 });
  assert.equal(await words, "open settings and click bluetooth");
  assert.deepEqual(partials, ["open calc"]);
  s.cancel();
  s.dispose();
  assert.deepEqual(child.lines.slice(1), ["start", "stop", "cancel", "quit"]);
});

test("no words, a dead helper or a slow one give an empty result", async () => {
  const child = fakeHelper();
  const s = start({ run: () => child, platform: "win32" });
  const a = s.stop(20);
  assert.equal(await a, "");
  assert.equal(child.lines.at(-1), "cancel");
  const b = s.stop(1000);
  child.say({ error: "no microphone" });
  assert.equal(await b, "");
  child.emit("exit", 1);
  assert.equal(s.available(), false);
  assert.equal(await s.stop(), "");
  assert.equal(start({ platform: "linux" }), null);
});

test("transcripts are tidied and junk lines ignored", () => {
  assert.equal(
    tidy("  play mister B's latest video "),
    "play mr B's latest video",
  );
  assert.equal(tidy("search you tube for cats"), "search youtube for cats");
  assert.equal(tidy("Open calculator."), "Open calculator");
  assert.equal(
    tidy("Remind me to call mom at 6 p.m."),
    "Remind me to call mom at 6 pm",
  );
  assert.equal(message("not json"), null);
  assert.equal(message("5"), null);
});

test("the PowerShell helper takes no outside text as code", () => {
  const ps = fs.readFileSync(
    path.join(__dirname, "../app/windows-speech.ps1"),
    "utf8",
  );
  assert.doesNotMatch(
    ps,
    /Invoke-Expression|\biex\b|Start-Process|Invoke-WebRequest/i,
  );
  // App names are filtered to plain words before reaching the grammar.
  assert.match(ps, /\^\[\\p\{L\}\\p\{N\} \.&'\+-\]\{2,40\}\$/);
  // Files only for tests: an absolute .wav path.
  assert.match(ps, /\^file \(\[A-Za-z\]:/);
});

test("push-to-talk is Ctrl and Alt held together", () => {
  const src = fs.readFileSync(
    path.join(__dirname, "../app/island-main.js"),
    "utf8",
  );
  assert.match(src, /driver\.keyHeld\(CTRL\) && driver\.keyHeld\(ALT\)/);
  assert.doesNotMatch(src, /RIGHT_ALT/);
});

test("Parakeet runs only from an absolute Python and a real model folder", () => {
  const { parakeet, pythonScript } = require("../app/windows-speech");
  const py = path.resolve("/py/python.exe");
  const dir = path.resolve("/models/parakeet");
  const yes = () => true;
  assert.deepEqual(
    parakeet({ SIDPILOT_SPEECH_PYTHON: py, SIDPILOT_SPEECH_MODEL: dir }, yes),
    { python: py, model: dir },
  );
  assert.equal(
    parakeet(
      { SIDPILOT_SPEECH_PYTHON: "python.exe", SIDPILOT_SPEECH_MODEL: dir },
      yes,
    ),
    null,
  );
  assert.equal(
    parakeet(
      {
        SIDPILOT_SPEECH_PYTHON: path.resolve("/x/cmd.exe"),
        SIDPILOT_SPEECH_MODEL: dir,
      },
      yes,
    ),
    null,
  );
  assert.equal(
    parakeet(
      { SIDPILOT_SPEECH_PYTHON: py, SIDPILOT_SPEECH_MODEL: dir },
      () => false,
    ),
    null,
  );
  let call;
  const child = fakeHelper();
  start({
    model: { python: py, model: dir },
    run: (exe, args) => ((call = { exe, args }), child),
    platform: "linux",
  });
  assert.deepEqual(call, { exe: py, args: ["-I", pythonScript, dir] });
  const src = fs.readFileSync(pythonScript, "utf8");
  assert.doesNotMatch(src, /\b(?:subprocess|os\.system|eval|exec)\(/);
  assert.doesNotMatch(src, /urllib|requests|socket|http/);
});

test("a helper error is reported and ends the wait with no words", async () => {
  const child = fakeHelper();
  const errors = [];
  const s = start({
    run: () => child,
    platform: "win32",
    onError: (e) => errors.push(e),
  });
  const words = s.stop();
  child.stdout.emit(
    "data",
    JSON.stringify({ error: "Error opening InputStream" }) + "\n",
  );
  assert.equal(await words, "");
  assert.deepEqual(errors, ["Error opening InputStream"]);
});
