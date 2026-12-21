const test = require("node:test");
const assert = require("node:assert/strict");

function makeMockServer(toolsResponse, callResponses) {
  let lines = [];
  let stdinWrites = [];
  let killed = false;
  let initialized = false;
  return {
    proc: {
      stdin: {
        write: (data) => {
          stdinWrites.push(data.toString());
          const msg = JSON.parse(data.toString().trim());
          if (msg.method === "initialize") {
            initialized = true;
            lines.push(
              JSON.stringify({
                jsonrpc: "2.0",
                id: msg.id,
                result: {
                  capabilities: { tools: {} },
                  serverInfo: { name: "mock", version: "1.0" },
                },
              }) + "\n",
            );
          } else if (msg.method === "tools/list") {
            lines.push(
              JSON.stringify({
                jsonrpc: "2.0",
                id: msg.id,
                result: toolsResponse,
              }) + "\n",
            );
          } else if (msg.method === "tools/call") {
            const resp = callResponses
              ? callResponses(msg.params.name, msg.params.arguments)
              : null;
            lines.push(
              JSON.stringify({
                jsonrpc: "2.0",
                id: msg.id,
                result: resp || { content: [{ type: "text", text: "ok" }] },
              }) + "\n",
            );
          }
        },
        end: () => {},
        on: () => {},
      },
      kill: () => {
        killed = true;
      },
      on: () => {},
      stderr: { on: () => {} },
    },
    getLines: () => lines,
    getStdinWrites: () => stdinWrites,
    wasKilled: () => killed,
    wasInitialized: () => initialized,
  };
}

test("MCPClient listServers returns empty when no servers configured", (t) => {
  const { MCPClient } = require("../app/mcp");
  const client = new MCPClient({
    userData: "/tmp/ud",
    run: () => null,
    write: () => {},
  });
  assert.deepEqual(client.servers, []);
});

test("MCPClient.loadServers reads from file", (t) => {
  const { loadServers } = require("../app/mcp");
  const data = JSON.stringify({
    servers: [{ name: "test", command: "echo", args: [] }],
  });
  const servers = loadServers("/tmp/ud", () => data);
  assert.equal(servers.length, 1);
  assert.equal(servers[0].name, "test");
});

test("MCPClient.loadServers returns empty on bad file", (t) => {
  const { loadServers } = require("../app/mcp");
  const servers = loadServers("/tmp/ud", () => {
    throw new Error("no file");
  });
  assert.deepEqual(servers, []);
});

test("MCPClient.saveServers writes to file", (t) => {
  const { saveServers } = require("../app/mcp");
  let written = null;
  saveServers("/tmp/ud", [{ name: "test", command: "echo" }], (file, data) => {
    written = data;
  });
  const parsed = JSON.parse(written);
  assert.equal(parsed.servers[0].name, "test");
});

test("MCPClient.markSafe tracks safe tools", () => {
  const { MCPClient } = require("../app/mcp");
  const client = new MCPClient({
    userData: "/tmp/ud",
    run: () => null,
    write: () => {},
  });
  assert.equal(client.markSafe("server1", "tool1", true), true);
  assert.equal(client.markSafe("server1", "tool1", false), false);
  assert.equal(client.markSafe("server1", "tool2", true), true);
});

test("MCPClient.call rejects unsafe tools", async (t) => {
  const { MCPClient } = require("../app/mcp");
  const client = new MCPClient({
    userData: "/tmp/ud",
    run: () => null,
    write: () => {},
  });
  client.configure([{ name: "srv", command: "echo", args: [] }]);
  await assert.rejects(
    () => client.call("srv", "tool1", {}),
    /not marked safe/,
  );
});

test("MCPClient.call rejects secrets in arguments", async (t) => {
  const { MCPClient } = require("../app/mcp");
  const client = new MCPClient({
    userData: "/tmp/ud",
    run: () => null,
    write: () => {},
  });
  client.configure([{ name: "srv", command: "echo", args: [] }]);
  client.markSafe("srv", "tool1", true);
  await assert.rejects(
    () => client.call("srv", "tool1", { key: "sk-1234567890abcdef1234" }),
    /won’t pass/,
  );
});
