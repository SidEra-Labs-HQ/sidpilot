const test = require("node:test");
const assert = require("node:assert/strict");

test("tts.speak spawns PowerShell when enabled", (t) => {
  const { TTS } = require("../app/tts");
  let spawned = false;
  let spawnCmd = null;
  const tts = new TTS({
    platform: "win32",
    run: (cmd, args, opts) => {
      spawned = true;
      spawnCmd = cmd;
      const { EventEmitter } = require("node:events");
      const fake = new EventEmitter();
      fake.stdin = { write: () => {}, end: () => {}, on: () => {} };
      fake.kill = () => {};
      fake.on = () => fake;
      return fake;
    },
  });
  tts.enabled = true;
  try {
    tts.speak("Hello world");
    tts.stop();
    assert.equal(spawned, true);
    assert.ok(spawnCmd.includes("powershell"));
  } finally {
    tts.enabled = false;
  }
});

test("tts.speak does nothing when disabled", () => {
  const { TTS } = require("../app/tts");
  let spawned = false;
  const tts = new TTS({
    platform: "win32",
    run: () => {
      spawned = true;
      return null;
    },
  });
  tts.enabled = false;
  try {
    tts.speak("Hello world");
    assert.equal(spawned, false);
  } finally {
    tts.enabled = false;
  }
});

test("tts.stop kills the child process", (t) => {
  const { TTS } = require("../app/tts");
  let killed = false;
  const tts = new TTS({
    platform: "win32",
    run: () => {
      const { EventEmitter } = require("node:events");
      const fake = new EventEmitter();
      fake.stdin = { write: () => {}, end: () => {}, on: () => {} };
      fake.kill = () => {
        killed = true;
      };
      fake.on = () => fake;
      return fake;
    },
  });
  tts.enabled = true;
  try {
    tts.speak("test");
    tts.stop();
    assert.equal(killed, true);
  } finally {
    tts.enabled = false;
  }
});

test("tts reads each reply from stdin as data, never as part of the command", () => {
  const { TTS } = require("../app/tts");
  const { EventEmitter } = require("node:events");
  let args = null;
  const written = [];
  const tts = new TTS({
    platform: "win32",
    run: (_cmd, a) => {
      args = a;
      const fake = new EventEmitter();
      fake.stdin = { write: (d) => written.push(d), on: () => {} };
      fake.kill = () => {};
      return fake;
    },
  });
  tts.enabled = true;
  tts.speak('Done; "$(rm -rf)"\nsecond line');
  const script = args[args.length - 1];
  assert.match(script, /\[Console\]::In/);
  assert.doesNotMatch(script, /\$input\.ReadLine/);
  assert.doesNotMatch(script, /rm -rf/);
  assert.deepEqual(written, ['Done; "$(rm -rf)" second line\n']);
  tts.stop();
});

test("tts stays silent off Windows", () => {
  const { TTS } = require("../app/tts");
  let spawned = false;
  const tts = new TTS({ platform: "linux", run: () => (spawned = true) });
  tts.enabled = true;
  tts.speak("Hello");
  assert.equal(spawned, false);
});
