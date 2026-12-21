const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { MCPClient, cleanServers, launch } = require("../app/mcp");

const server = path.join(
  __dirname,
  "..",
  "test-fixtures",
  "mcp-echo-server.js",
);
function tmp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "sidpilot-mcp-"));
}
function client(dir, over = {}) {
  return new MCPClient({
    userData: dir,
    platform: "test",
    approve: async () => false,
    ...over,
  });
}
const echo = { name: "echo", command: process.execPath, args: [server] };

test("a real stdio server lists its tools after the initialized notice", async (t) => {
  const mcp = client(tmp());
  t.after(() => mcp.stop());
  mcp.configure([echo]);
  const [entry] = await mcp.list();
  assert.equal(entry.error, null);
  assert.deepEqual(
    entry.tools.map((x) => [x.name, x.safe]),
    [["echo", false]],
  );
});

test("an unmarked tool runs only after approval, and Cancel stops it", async (t) => {
  const asked = [];
  let answer = false;
  const mcp = client(tmp(), {
    approve: async (call) => (asked.push(call), answer),
  });
  t.after(() => mcp.stop());
  mcp.configure([echo]);
  await assert.rejects(mcp.call("echo", "echo", { text: "hi" }), /cancelled/);
  answer = true;
  const result = await mcp.call("echo", "echo", { text: "hi" });
  assert.equal(result.content[0].text, "echo: hi");
  assert.deepEqual(asked[0], {
    server: "echo",
    tool: "echo",
    args: { text: "hi" },
  });
  assert.equal(asked.length, 2);
});

test("a tool marked safe runs without asking, and the mark is saved", async (t) => {
  const dir = tmp();
  const mcp = client(dir, {
    approve: async () => assert.fail("should not ask"),
  });
  t.after(() => mcp.stop());
  mcp.configure([echo]);
  assert.equal(mcp.markSafe("echo", "echo", true), true);
  const result = await mcp.call("echo", "echo", { text: "x" });
  assert.equal(result.content[0].text, "echo: x");
  const again = client(dir);
  assert.equal(again.toolSafe.has("echo:echo"), true);
  // Changing the server's command drops its marks.
  again.configure([{ ...echo, args: [server, "--other"] }]);
  assert.equal(again.toolSafe.size, 0);
});

test("secrets in arguments are refused before approval or sending", async () => {
  let asked = false;
  const mcp = client(tmp(), { approve: async () => (asked = true) });
  mcp.configure([echo]);
  await assert.rejects(
    mcp.call("echo", "echo", { nested: { key: "sk-proj-" + "a".repeat(40) } }),
    /won’t pass/,
  );
  assert.equal(asked, false);
  mcp.stop();
});

test("a missing command reports an error instead of crashing", async (t) => {
  const mcp = client(tmp());
  t.after(() => mcp.stop());
  mcp.configure([
    { name: "gone", command: "sidpilot-no-such-command-xyz", args: [] },
  ]);
  const [entry] = await mcp.list();
  assert.match(entry.error, /Couldn’t start|ENOENT|not running/);
  assert.deepEqual(entry.tools, []);
});

test("a server that exits fails its pending call instead of hanging", async (t) => {
  const mcp = client(tmp());
  t.after(() => mcp.stop());
  mcp.configure([echo]);
  const c = await mcp.getClient(mcp.servers[0]);
  await assert.rejects(mcp.sendRequest(c, "crash", {}), /stopped/);
});

test("settings entries are cleaned and launchers run through cmd on Windows", () => {
  assert.deepEqual(
    cleanServers([
      { name: " a ", command: "npx", args: ["-y", 3, "pkg"] },
      { name: "a", command: "dup" },
      { name: "", command: "x" },
      null,
    ]),
    [{ name: "a", command: "npx", args: ["-y", "pkg"] }],
  );
  const win = launch("npx", ["-y", "pkg"], "win32");
  assert.deepEqual(win.args, ["/d", "/s", "/c", "npx", "-y", "pkg"]);
  assert.deepEqual(launch("C:\\tools\\srv.exe", ["a"], "win32"), {
    file: "C:\\tools\\srv.exe",
    args: ["a"],
  });
  assert.deepEqual(launch("node", ["s.js"], "linux"), {
    file: "node",
    args: ["s.js"],
  });
});
