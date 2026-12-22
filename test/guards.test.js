// Loop and timeout guards: bounded retry of model requests (never of input),
// a reminder when the model repeats itself, and a whole-task time limit.
const test = require("node:test");
const assert = require("node:assert/strict");
const { CustomGateway } = require("../app/vercel");
const { retryDelay, taskMinutes } = require("../app/chat-completions");

const reply = (n, steps) =>
  Response.json({
    choices: [
      {
        message: {
          role: "assistant",
          content: steps ? null : "All done.",
          tool_calls: steps
            ? [
                {
                  id: "call_" + n,
                  type: "function",
                  function: {
                    name: "desktop",
                    arguments: JSON.stringify({ steps }),
                  },
                },
              ]
            : undefined,
        },
      },
    ],
  });

// answers: array of functions (n) => Response | throws, one per request.
function run(answers, extra = {}) {
  const requests = [];
  const statuses = [];
  const waits = [];
  const acted = [];
  let n = 0;
  const request = async (url, init) => {
    requests.push(JSON.parse(init.body));
    const answer = answers[Math.min(n, answers.length - 1)];
    return answer(n++);
  };
  return new Promise((resolve) => {
    const finish = (answer, failed) =>
      resolve({ requests, statuses, waits, acted, answer, failed });
    const client = new CustomGateway(
      "",
      {
        baseUrl: "https://gateway.example.com/v1",
        model: "m",
        preferences: "",
        arm() {},
        status: (s) => statuses.push(s),
        frame: async () => "data:image/jpeg;base64,AA==",
        act: async (steps) => {
          acted.push(steps);
          return "Executed";
        },
        wait: async (ms) => waits.push(ms),
        random: () => 0.5,
        done: (a) => finish(a, null),
        error: (e) => finish(null, String(e?.message ?? e)),
        ...extra,
      },
      request,
    );
    extra.onClient?.(client);
    client.ask("click OK");
  });
}

const status =
  (code, headers = {}) =>
  () =>
    new Response("busy", { status: code, headers });

test("a busy server is retried, then the task continues", async () => {
  const r = await run([
    status(503),
    (n) => reply(n, [{ action: "click", x: 1, y: 1 }]),
    (n) => reply(n),
  ]);
  assert.equal(r.failed, null);
  assert.equal(r.answer, "All done.");
  assert.equal(r.requests.length, 3);
  assert.equal(r.acted.length, 1, "the click ran once");
  assert.deepEqual(r.waits, [500]);
  assert.ok(r.statuses.some((s) => /Trying again \(1\/2\)/.test(s)));
});

test("model requests give up after 2 retries", async () => {
  const r = await run([status(503)]);
  assert.equal(r.requests.length, 3);
  assert.deepEqual(r.waits, [500, 1000]);
  assert.match(r.failed, /busy or down right now \(503\)/);
  assert.equal(r.acted.length, 0);
});

test("wrong key, missing model and bad requests are not retried", async () => {
  for (const code of [400, 401, 402, 404, 410]) {
    const r = await run([status(code)]);
    assert.equal(r.requests.length, 1, String(code));
    assert.deepEqual(r.waits, [], String(code));
  }
});

test("a rate limit waits as long as the server asks, up to 10 seconds", async () => {
  const short = await run([
    status(429, { "Retry-After": "3" }),
    (n) => reply(n),
  ]);
  assert.deepEqual(short.waits, [3000]);
  assert.equal(short.answer, "All done.");
  const long = await run([status(429, { "Retry-After": "60" })]);
  assert.equal(long.requests.length, 1, "no early retry against the server");
  assert.match(long.failed, /rate limit/);
});

test("a dropped connection is retried, a timeout is not", async () => {
  const dropped = Object.assign(Error("fetch failed"), {
    cause: { code: "ECONNRESET" },
  });
  const r = await run([
    () => {
      throw dropped;
    },
    (n) => reply(n),
  ]);
  assert.equal(r.answer, "All done.");
  assert.equal(r.requests.length, 2);
  const timedOut = Object.assign(Error("timed out"), { name: "TimeoutError" });
  const t = await run([
    () => {
      throw timedOut;
    },
  ]);
  assert.equal(t.requests.length, 1);
  assert.match(t.failed, /timed out/);
});

test("stopping during the retry wait sends nothing more", async () => {
  let client;
  const requests = [];
  await new Promise((resolve) => {
    run([status(503), (n) => reply(n)], {
      onClient: (c) => (client = c),
      wait: async () => {
        client.interrupt();
        setTimeout(resolve, 20);
      },
      cancel() {},
    }).then((r) => requests.push(...r.requests));
    setTimeout(resolve, 200);
  });
  assert.ok(requests.length <= 1);
});

test("the backoff grows, stays under 10 seconds and has a little jitter", () => {
  assert.equal(
    retryDelay(0, () => 0.5),
    500,
  );
  assert.equal(
    retryDelay(1, () => 0.5),
    1000,
  );
  assert.equal(
    retryDelay(9, () => 0.5),
    10000,
  );
  assert.equal(
    retryDelay(0, () => 0),
    450,
  );
  assert.equal(
    retryDelay(9, () => 1),
    10000,
  );
});

test("repeating the last actions once adds a reminder for the model", async () => {
  const click = [{ action: "click", x: 5, y: 5 }];
  const r = await run([
    (n) => reply(n, click),
    (n) => reply(n, click),
    (n) => reply(n),
  ]);
  assert.equal(r.answer, "All done.");
  const tool = (body) => body.messages.filter((m) => m.role === "tool");
  assert.doesNotMatch(tool(r.requests[1]).at(-1).content, /same actions/);
  assert.match(
    tool(r.requests[2]).at(-1).content,
    /same actions as your last step/,
  );
});

test("a task pauses once it runs past its time limit", async () => {
  let clock = 0;
  const r = await run(
    [
      (n) => {
        clock += 61 * 60000;
        return reply(n, [{ action: "click", x: n, y: 1 }]);
      },
    ],
    { now: () => clock },
  );
  assert.equal(r.acted.length, 1);
  assert.match(r.failed, /Paused after 60 minutes/);
});

test("SIDPILOT_TASK_MINUTES sets the limit within 1 to 240", () => {
  assert.equal(taskMinutes({}), 60);
  assert.equal(taskMinutes({ SIDPILOT_TASK_MINUTES: "15" }), 15);
  for (const bad of ["0", "500", "x", "2.5"])
    assert.equal(taskMinutes({ SIDPILOT_TASK_MINUTES: bad }), 60, bad);
});
