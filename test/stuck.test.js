const test = require("node:test");
const assert = require("node:assert/strict");
const { CustomGateway } = require("../app/vercel");

function run(stepsFor) {
  let n = 0;
  const acted = [];
  let failed = null;
  const request = async () =>
    Response.json({
      choices: [
        {
          message: {
            role: "assistant",
            content: null,
            tool_calls: [
              {
                id: "call_" + n,
                type: "function",
                function: {
                  name: "desktop",
                  arguments: JSON.stringify({ steps: stepsFor(n++) }),
                },
              },
            ],
          },
        },
      ],
    });
  return new Promise((resolve) => {
    const client = new CustomGateway(
      "",
      {
        baseUrl: "https://gateway.example.com/v1",
        model: "m",
        preferences: "",
        arm() {},
        status() {},
        frame: async () => "data:image/jpeg;base64,AA==",
        act: async (steps) => {
          acted.push(steps);
          return "Executed";
        },
        done: () => resolve({ acted, failed }),
        error: (e) => {
          failed = e;
          resolve({ acted, failed });
        },
      },
      request,
    );
    client.ask("click OK");
  });
}

test("the same actions three times in a row pause the task", async () => {
  const { acted, failed } = await run(() => [
    { action: "click", x: 500, y: 500 },
  ]);
  assert.equal(acted.length, 2);
  assert.match(String(failed?.message ?? failed), /same actions came back 3/);
});

test("changing actions keep going until the step limit", async () => {
  const { acted, failed } = await run((n) => [
    { action: "click", x: 10 + n, y: 500 },
  ]);
  assert.equal(acted.length, 40);
  assert.match(String(failed?.message ?? failed), /40 steps/);
});

test("SIDPILOT_MAX_STEPS sets the step limit within 5 to 200", () => {
  const { maxSteps } = require("../app/chat-completions");
  assert.equal(maxSteps({}), 40);
  assert.equal(maxSteps({ SIDPILOT_MAX_STEPS: "80" }), 80);
  for (const bad of ["2", "500", "abc", "12.5"])
    assert.equal(maxSteps({ SIDPILOT_MAX_STEPS: bad }), 40, bad);
});
