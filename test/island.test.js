const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { Speech } = require("../app/speech");
const { parse, nowPlaying } = require("../app/assistant/now-playing");

const block = (amp) => {
  const b = Buffer.alloc(24000 / 25);
  for (let i = 0; i < b.length; i += 2) b.writeInt16LE(i % 4 ? amp : -amp, i);
  return b;
};

test("releasing push-to-talk submits what was said at once", () => {
  const sent = [];
  let started = 0;
  const speech = new Speech(
    () => started++,
    (audio) => sent.push(audio),
  );
  for (let i = 0; i < 3; i++) speech.push(block(3000));
  assert.equal(speech.active, false);
  assert.equal(speech.end(), true);
  assert.equal(started, 1);
  assert.equal(sent.length, 1);
  assert.match(sent[0], /^data:audio\/wav;base64,UklGR/);
  const bytes = Buffer.from(sent[0].split(",")[1], "base64");
  assert.ok(bytes.length >= 44 + 3 * 960);
  assert.equal(speech.parts.length, 0);
});

test("a silent push-to-talk sends nothing", () => {
  const sent = [];
  const speech = new Speech(
    () => {},
    (audio) => sent.push(audio),
  );
  for (let i = 0; i < 10; i++) speech.push(block(10));
  assert.equal(speech.end(), false);
  assert.equal(sent.length, 0);
});

test("now playing reads Windows media info and rejects junk", () => {
  assert.deepEqual(
    parse(
      '{"title":"Song","artist":"Band","app":"Spotify.exe","status":"Playing"}',
    ),
    { title: "Song", artist: "Band", app: "Spotify", playing: true },
  );
  assert.equal(parse("{}"), null);
  assert.equal(parse("not json"), null);
  assert.equal(parse('{"title":"x","status":"Paused"}').playing, false);
});

test("now playing never passes outside text to PowerShell", async () => {
  if (process.platform !== "win32") return;
  let args;
  const info = await nowPlaying((file, a, options, done) => {
    args = { file, a, options };
    done(null, '{"title":"T","status":"Playing"}');
  });
  assert.equal(args.file, "powershell.exe");
  assert.equal(args.a.length, 4);
  assert.ok(args.options.timeout > 0);
  assert.equal(info.title, "T");
  assert.equal(await nowPlaying((f, a, o, done) => done(Error("x"))), null);
});

test("island page keeps a strict policy and a narrow bridge", () => {
  const html = fs.readFileSync(
    path.join(__dirname, "../app/island.html"),
    "utf8",
  );
  assert.match(html, /default-src 'none'; script-src 'self'/);
  assert.doesNotMatch(html, /<script>|onclick=/);
  const preload = fs.readFileSync(
    path.join(__dirname, "../app/island-preload.js"),
    "utf8",
  );
  assert.match(preload, /"island:update"/);
  assert.match(preload, /"island:action"/);
  assert.equal((preload.match(/ipc\.(send|on|invoke)\(/g) || []).length, 2);
  const main = fs.readFileSync(
    path.join(__dirname, "../app/island-main.js"),
    "utf8",
  );
  assert.match(main, /contextIsolation: true/);
  assert.match(main, /sandbox: true/);
  assert.match(main, /setContentProtection\(true\)/);
});
