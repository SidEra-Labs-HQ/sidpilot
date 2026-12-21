const test = require("node:test");
const assert = require("node:assert/strict");
const { TaskQueue, queuedText } = require("../app/task-queue");

test("follow-ups are recognised and lose their 'then'", () => {
  assert.equal(queuedText("then open github"), "open github");
  assert.equal(queuedText("And then, close the tab"), "close the tab");
  assert.equal(queuedText("after that take a screenshot"), "take a screenshot");
  assert.equal(queuedText("when you're done open spotify"), "open spotify");
  assert.equal(queuedText("open github"), null);
  assert.equal(queuedText("then"), null);
  assert.equal(queuedText("thence"), null);
});

test("the queue keeps order, has a limit and clears", () => {
  const q = new TaskQueue(2);
  assert.equal(q.add("a"), true);
  assert.equal(q.add("b"), true);
  assert.equal(q.add("c"), false);
  assert.equal(q.next(), "a");
  assert.equal(q.size, 1);
  q.clear();
  assert.equal(q.next(), null);
});
