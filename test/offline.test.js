const test = require("node:test");
const assert = require("node:assert/strict");
const dns = require("node:dns");
const http = require("node:http");
const net = require("node:net");
const { goOffline, onThisPc } = require("../scripts/offline");

test("only loopback hosts count as this PC", () => {
  for (const host of [
    "127.0.0.1",
    "127.4.3.2",
    "::1",
    "[::1]",
    "localhost",
    "LOCALHOST",
    "model.localhost",
    "::ffff:127.0.0.1",
    "",
  ])
    assert.equal(onThisPc(host), true, host);
  for (const host of [
    "10.0.0.1",
    "192.168.1.20",
    "1.1.1.1",
    "example.com",
    "localhost.example.com",
    "127.0.0.1.example.com",
    "::ffff:8.8.8.8",
  ])
    assert.equal(onThisPc(host), false, host);
});

test("offline, the local server still answers and the internet does not", async () => {
  const server = http.createServer((_, res) => res.end("local"));
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address();
  const realFetch = globalThis.fetch;
  const network = goOffline();
  try {
    const local = await fetch(`http://127.0.0.1:${port}/`);
    assert.equal(await local.text(), "local");

    await assert.rejects(fetch("https://example.com/"), (e) => {
      assert.equal(e.cause.code, "ENETUNREACH");
      return true;
    });
    await assert.rejects(
      fetch(new Request("https://api.example.org/v1/chat")),
      TypeError,
    );

    // http, and so every client built on sockets, fails without waiting.
    const started = Date.now();
    const error = await new Promise((done) =>
      http.get("http://203.0.113.9/", () => done(null)).on("error", done),
    );
    assert.equal(error.code, "ENETUNREACH");
    assert.ok(Date.now() - started < 2000);

    const viaSocket = await new Promise((done, fail) => {
      const socket = net.connect({ host: "localhost", port }, () => {
        socket.end();
        done(true);
      });
      socket.on("error", fail);
    });
    assert.equal(viaSocket, true);

    await assert.rejects(dns.promises.lookup("example.net"), {
      code: "ENOTFOUND",
    });
    const lookup = await new Promise((done) =>
      dns.lookup("example.net", (e) => done(e)),
    );
    assert.equal(lookup.code, "ENOTFOUND");

    assert.deepEqual(network.blocked, [
      "example.com",
      "api.example.org",
      "203.0.113.9",
      "example.net",
      "example.net",
    ]);
  } finally {
    network.restore();
    await new Promise((done) => server.close(done));
  }
  assert.equal(globalThis.fetch, realFetch);
});
