const test = require("node:test");
const assert = require("node:assert/strict");
const { grade, letter, keysOf } = require("../scripts/eval-prompts");

test("grading checks targets, typing, keys, answers and errors", () => {
  const search = { click: [200, 400, 800, 500], type: "weather", enter: true };
  const good = grade(
    search,
    [
      { action: "click", x: 500, y: 450 },
      { action: "type", text: "weather" },
      { action: "press", text: "Enter" },
    ],
    "Done",
    null,
  );
  assert.equal(good.score, 100);
  const miss = grade(search, [{ action: "click", x: 10, y: 10 }], null, "boom");
  assert.equal(miss.score, 0);
  assert.equal(
    grade(
      { keys: ["ctrl", "s"] },
      [{ action: "press", text: "primary+s" }],
      "",
      null,
    ).score,
    100,
  );
  assert.equal(
    grade(
      { answer: "42", no_actions: true },
      [{ action: "click", x: 1, y: 1 }],
      "It shows 42",
      null,
    ).score,
    67,
  );
  assert.equal(
    grade(
      { click: [0, 0, 100, 100], avoid: [500, 500, 600, 600] },
      [{ action: "click", x: 550, y: 550 }],
      "",
      null,
    ).score,
    33,
  );
  assert.deepEqual(keysOf("Cmd+Shift+S"), ["ctrl", "shift", "s"]);
  assert.deepEqual(["A", "B", "C", "D", "F"], [95, 80, 65, 45, 10].map(letter));
});
