const test = require("node:test");
const assert = require("node:assert/strict");
const { teachRequest, teachPrompt, teachCheck } = require("../app/teach");
const { correctionText } = require("../app/task-queue");
const { validate } = require("../app/commands");
const { CustomGateway } = require("../app/vercel");

test("teach requests are recognized and other requests are not", () => {
  for (const [input, expected] of [
    ["show me how to add a layer mask", "show me how to add a layer mask"],
    [
      "Can you show me how to turn on dark mode, but don't click anything?",
      "show me how to turn on dark mode",
    ],
    ["walk me through exporting a PDF", "walk me through exporting a PDF"],
    [
      "show me where the export button is",
      "show me where the export button is",
    ],
    ["where is the share button", "where is the share button"],
    ["where do I change the font size", "where do I change the font size"],
    ["how do I add a filter here?", "how do I add a filter here"],
    ["Hey SidPilot, point out the save icon", "point out the save icon"],
  ])
    assert.equal(teachRequest(input), expected, input);
  for (const input of [
    "Where is the ferry?",
    "show my list",
    "show the desktop",
    "show numbers",
    "point to the save button",
    "how do I make pasta",
    "open youtube",
    "show me how",
    "",
  ])
    assert.equal(teachRequest(input), null, input);
});

test("the teach prompt forbids input and asks for drawings", () => {
  const prompt = teachPrompt("show me how to add a layer mask");
  assert.match(prompt, /show me how to add a layer mask/);
  assert.match(prompt, /Don't click, type, scroll/);
  assert.match(prompt, /box/);
});

test("teach mode refuses a batch with any input before anything runs", () => {
  assert.equal(
    teachCheck([
      { action: "box", x: 10, y: 10, w: 50, h: 20, text: "1. Click Layer" },
      { action: "label", x: 100, y: 100, text: "Then this" },
      { action: "line", x: 100, y: 100, w: 20, h: 20 },
      { action: "wait" },
    ]),
    null,
  );
  for (const action of [
    "click",
    "double_click",
    "right_click",
    "type",
    "press",
    "scroll",
    "open",
    "move",
    "record",
    "copy_region",
  ])
    assert.match(
      teachCheck([{ action: "box", x: 1, y: 1, w: 5, h: 5 }, { action }]),
      /nothing ran/,
      action,
    );
});

test("text on a box or line is length-limited and never shows a secret", () => {
  validate([{ action: "box", x: 10, y: 10, w: 50, h: 20, text: "1. Click" }]);
  assert.throws(
    () =>
      validate([
        { action: "box", x: 1, y: 1, w: 5, h: 5, text: "x".repeat(301) },
      ]),
    /Invalid text/,
  );
  assert.throws(
    () => validate([{ action: "line", x: 1, y: 1, w: 5, h: 5, text: 7 }]),
    /Invalid text/,
  );
  assert.throws(
    () =>
      validate([
        {
          action: "box",
          x: 1,
          y: 1,
          w: 5,
          h: 5,
          text: "nvapi-" + "a".repeat(30),
        },
      ]),
    /won’t show an NVIDIA API key/,
  );
});

test("corrections are recognized; answers and new requests are not", () => {
  for (const input of [
    "no, the other one",
    "actually put the legend on the right",
    "not that one",
    "wrong one",
    "instead use the blue theme",
    "I meant the second tab",
  ])
    assert.equal(correctionText(input), input, input);
  for (const input of ["no", "nope", "open spotify", "then open github", ""])
    assert.equal(correctionText(input), null, input);
});

function toolCall(id, steps) {
  return Response.json({
    choices: [
      {
        message: {
          role: "assistant",
          tool_calls: [
            {
              id,
              type: "function",
              function: {
                name: "desktop",
                arguments: JSON.stringify({ steps }),
              },
            },
          ],
        },
      },
    ],
  });
}

test("a correction reaches the running task with its next screen", async () => {
  const bodies = [];
  const answers = [];
  let client;
  const replies = [
    () => {
      // The user speaks up while the first batch is being decided.
      assert.equal(client.correct("no, the other one"), true);
      return toolCall("call-1", [{ action: "wait" }]);
    },
    () => toolCall("call-2", [{ action: "wait" }]),
    () =>
      Response.json({
        choices: [{ message: { role: "assistant", content: "Done" } }],
      }),
  ];
  client = new CustomGateway(
    "sample",
    {
      baseUrl: "http://127.0.0.1:8081/v1",
      model: "vision/model",
      preferences: "",
      arm() {},
      cancel() {},
      status() {},
      frame: async () => "data:image/jpeg;base64,AA==",
      act: async () => "Executed",
      done: (text) => answers.push(text),
      error: assert.fail,
    },
    async (url, options) => {
      bodies.push(JSON.parse(options.body));
      return replies.shift()();
    },
  );
  assert.equal(client.correct("too early"), false);
  await client.ask("click the first result");
  assert.deepEqual(answers, ["Done"]);
  const second = JSON.stringify(bodies[1].messages.at(-1));
  assert.match(second, /While you were working, the user said/);
  assert.match(second, /no, the other one/);
  assert.doesNotMatch(JSON.stringify(bodies[0].messages), /the other one/);
  // It stays in the task's history for the steps after it, once.
  const third = JSON.stringify(bodies[2].messages);
  assert.equal(third.split("no, the other one").length - 1, 1);
  // Finished tasks take no more corrections.
  assert.equal(client.correct("actually the third"), false);
});
