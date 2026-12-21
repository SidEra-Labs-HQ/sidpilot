const test = require("node:test");
const assert = require("node:assert/strict");
const {
  mcpRequest,
  pickTool,
  resultText,
  runMcpRequest,
} = require("../app/mcp-route");

const servers = [{ name: "github" }, { name: "notes app" }];

test("only 'use <a configured server> to …' is an MCP request", () => {
  assert.deepEqual(mcpRequest("use github to list my open issues", servers), {
    server: "github",
    request: "list my open issues",
  });
  assert.deepEqual(mcpRequest("Ask notes app for my shopping list.", servers), {
    server: "notes app",
    request: "my shopping list",
  });
  assert.equal(mcpRequest("use chrome to open youtube", servers), null);
  assert.equal(mcpRequest("open github", servers), null);
});

test("the model's pick must name a listed tool; anything else is no pick", async () => {
  const tools = [{ name: "list_issues", description: "", inputSchema: null }];
  const pick = (reply) =>
    pickTool({ ask: async () => reply, tools, request: "x" });
  assert.deepEqual(
    await pick(
      '<think>hm</think>{"tool":"list_issues","arguments":{"state":"open"}}',
    ),
    { tool: "list_issues", args: { state: "open" } },
  );
  assert.equal(await pick('{"tool":"delete_repo","arguments":{}}'), null);
  assert.equal(await pick('{"tool":null}'), null);
  assert.equal(await pick("not json"), null);
  assert.deepEqual(await pick('{"tool":"list_issues","arguments":[1]}'), {
    tool: "list_issues",
    args: {},
  });
});

test("the call goes through MCPClient.call, so approval still applies", async () => {
  const calls = [];
  const mcp = {
    servers,
    list: async () => [
      {
        name: "github",
        error: null,
        tools: [{ name: "list_issues", description: "" }],
      },
    ],
    call: async (...a) => {
      calls.push(a);
      throw Error("Action cancelled");
    },
  };
  await assert.rejects(
    runMcpRequest({
      mcp,
      ask: async () => '{"tool":"list_issues","arguments":{}}',
      input: "use github to list issues",
    }),
    /cancelled/,
  );
  assert.equal(calls.length, 1);
  assert.equal(
    await runMcpRequest({ mcp, ask: async () => "", input: "open notepad" }),
    null,
  );
});

test("results keep text blocks and flag errors", () => {
  assert.equal(
    resultText({ content: [{ type: "text", text: "a" }, { type: "image" }] }),
    "a\n\n[image]",
  );
  assert.match(
    resultText({ isError: true, content: [{ type: "text", text: "bad" }] }),
    /^The tool reported an error:\nbad$/,
  );
  assert.equal(resultText({}), "The tool returned nothing.");
});
