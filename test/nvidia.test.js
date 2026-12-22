const test = require("node:test");
const assert = require("node:assert/strict");
const { Nvidia, nvidiaModels, fitImage, imageLimit } = require("../app/nvidia");
const {
  availableKey,
  saveConfig,
  readKey,
  credentials,
  defaults,
} = require("../app/providers");
const { selectProvider } = require("../app/headless/cli");

const base = "https://integrate.api.nvidia.com/v1";
const key = "nvapi-test0123456789abcdef";
const json = (data) => Response.json(data);
const reply = (message) => json({ choices: [{ message }] });
const storage = {
  isEncryptionAvailable: () => true,
  encryptString: (s) => Buffer.from(s),
  decryptString: (b) => b.toString(),
};
function client(request, overrides = {}) {
  return new Nvidia(
    key,
    {
      model: defaults.nvidia,
      preferences: "",
      arm() {},
      cancel() {},
      status() {},
      frame: async () => "data:image/jpeg;base64,AA==",
      act: assert.fail,
      error: assert.fail,
      done: assert.fail,
      ...overrides,
    },
    request,
  );
}

test("Nemotron gets the model, image, tool and /no_think", async () => {
  const answers = [];
  await client(
    async (url, options) => {
      assert.equal(url, base + "/chat/completions");
      assert.equal(options.redirect, "error");
      assert.equal(options.headers.Authorization, "Bearer " + key);
      const body = JSON.parse(options.body);
      assert.equal(body.model, "nvidia/nemotron-3.5-super-vl-120b-a12b");
      assert.equal(body.stream, true);
      assert.equal(body.max_tokens, 1024);
      assert.match(body.messages[0].content, /^\/no_think\n/);
      assert.equal(body.messages.at(-1).content[1].type, "image_url");
      assert.equal(body.tools[0].function.name, "desktop");
      return reply({ content: "A terminal window" });
    },
    { done: (answer) => answers.push(answer) },
  ).ask("What is on my screen?");
  assert.deepEqual(answers, ["A terminal window"]);
});

test("Nemotron tool calls run the validated steps", async () => {
  const acted = [];
  let turn = 0;
  const done = [];
  await client(
    async () => {
      turn++;
      if (turn === 1)
        return reply({
          content: null,
          tool_calls: [
            {
              id: "call_1",
              type: "function",
              function: {
                name: "desktop",
                arguments: JSON.stringify({
                  steps: [{ action: "click", x: 500, y: 300 }],
                }),
              },
            },
          ],
        });
      return reply({ content: "Clicked it" });
    },
    {
      act: async (steps) => {
        acted.push(steps);
        return "Executed";
      },
      done: (answer) => done.push(answer),
    },
  ).ask("Click the button");
  assert.equal(acted.length, 1);
  assert.equal(acted[0][0].action, "click");
  assert.deepEqual(done, ["Clicked it"]);
});

test("NVIDIA failures name NVIDIA", async () => {
  const errors = [];
  for (const status of [401, 429, 500, 503, 410, 404, 418])
    await client(async () => ({ ok: false, status }), {
      error: (message) => errors.push(message),
    }).ask("What is this?");
  assert.match(errors[0], /NVIDIA Nemotron API key/);
  assert.match(errors[1], /NVIDIA Nemotron rate limit/);
  // A busy or down service is temporary, so say to try again, not to change models.
  assert.equal(
    errors[2],
    "NVIDIA Nemotron is busy or down right now (500). Try again in a minute.",
  );
  assert.match(errors[3], /busy or down right now \(503\)/);
  // A retired model needs a different model, not a retry.
  assert.equal(
    errors[4],
    "NVIDIA Nemotron no longer offers this model (410). Choose another model in Settings.",
  );
  assert.match(errors[5], /no longer offers this model \(404\)/);
  assert.equal(
    errors[6],
    "NVIDIA Nemotron returned 418. Check model availability.",
  );
});

test("model list keeps only Nemotron vision models and sends the key", async () => {
  const list = await nvidiaModels(key, async (url, init) => {
    assert.equal(url, base + "/models");
    assert.equal(init.redirect, "error");
    assert.equal(init.headers.Authorization, "Bearer " + key);
    assert(init.signal);
    return json({
      data: [
        null,
        { id: 17 },
        { id: "bad id vl" },
        { id: "nvidia/nemotron-nano-12b-v2-vl" },
        { id: "nvidia/nemotron-nano-12b-v2-vl" },
        { id: "nvidia/llama-3.3-nemotron-super-49b-v1.5" },
        { id: "nvidia/llama-3.1-nemotron-nano-vl-8b-v1" },
        { id: "meta/llama-3.2-90b-vision-instruct" },
      ],
    });
  });
  assert.deepEqual(list, [
    { id: "nvidia/llama-3.1-nemotron-nano-vl-8b-v1" },
    { id: "nvidia/nemotron-nano-12b-v2-vl" },
  ]);
  await assert.rejects(
    nvidiaModels("bad", async () => ({ ok: false, status: 401 })),
    /NVIDIA model list unavailable/,
  );
  assert.deepEqual(
    await nvidiaModels("", () => assert.fail("no request without a key")),
    [],
  );
});

test("NVIDIA saves its own key and rejects keys for other services", () => {
  const prefs = {
    provider: "nvidia",
    key,
    preferences: "",
    model: defaults.nvidia,
  };
  const config = saveConfig({ gatewaySecret: "v" }, prefs, storage, {});
  assert.equal(config.gatewaySecret, "v");
  assert.equal(readKey("nvidia", config, storage, {}), key);
  const env = { NVIDIA_API_KEY: "nvapi-env" };
  assert.equal(readKey("nvidia", config, storage, env), "nvapi-env");
  assert.deepEqual(credentials(config, env).nvidia, {
    saved: true,
    env: "NVIDIA_API_KEY",
  });
  for (const bad of ["sk-or-v1-abc", "sk-proj-abc", "AIzaSyExample", "x"])
    assert.throws(
      () => saveConfig({}, { ...prefs, key: bad }, storage, {}),
      /nvapi-|OpenRouter|OpenAI API|Gemini/,
    );
  // An NVIDIA key saved under another service is caught.
  assert.throws(
    () =>
      saveConfig(
        {},
        { provider: "deepseek", key, preferences: "", model: "deepseek-flash" },
        storage,
        {},
      ),
    /NVIDIA Nemotron/,
  );
  assert.throws(
    () => saveConfig({}, { ...prefs, key: "" }, storage, {}),
    /Enter your NVIDIA Nemotron API key/,
  );
});

test("an NVIDIA key is detected last, so other keys keep their routing", () => {
  assert.equal(availableKey({}, { NVIDIA_API_KEY: key }), "nvidia");
  assert.equal(
    availableKey({}, { NVIDIA_API_KEY: key, DEEPSEEK_API_KEY: "sk-x" }),
    "deepseek",
  );
});

test("the CLI picks NVIDIA and Gemini from their keys, after the others", () => {
  const nv = selectProvider({}, { NVIDIA_API_KEY: key });
  assert.equal(nv.id, "nvidia");
  assert.equal(nv.model, defaults.nvidia);
  assert.equal(nv.key, key);
  assert.equal(nv.Client, Nvidia);
  const gem = selectProvider({}, { GEMINI_API_KEY: "AIzaTest" });
  assert.equal(gem.id, "gemini");
  assert.equal(gem.model, "gemini-flash-latest");
  assert.deepEqual(gem.options, {
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
  });
  assert.equal(
    selectProvider({}, { NVIDIA_API_KEY: key, OPENROUTER_API_KEY: "sk-or-a" })
      .id,
    "openrouter",
  );
  assert.equal(
    selectProvider({}, { NVIDIA_API_KEY: key, GEMINI_API_KEY: "AIzaTest" }).id,
    "nvidia",
  );
});

test("screenshots are shrunk to fit NVIDIA's inline image limit", () => {
  const big = "data:image/jpeg;base64," + "A".repeat(imageLimit + 10);
  const small = "data:image/jpeg;base64,AAAA";
  const sizes = [];
  // A fake encoder: each smaller width yields a shorter JPEG.
  const image = {
    createFromDataURL: () => ({
      getSize: () => ({ width: 2560, height: 1440 }),
      resize: ({ width }) => ({
        toJPEG: (quality) => {
          sizes.push([width, quality]);
          return Buffer.alloc(width >= 1024 ? 200000 : 100000);
        },
      }),
    }),
  };
  assert.equal(fitImage(small, imageLimit, image), small);
  assert.equal(fitImage(big, imageLimit, null), big);
  const out = fitImage(big, imageLimit, image);
  assert.ok(out.length - 23 <= imageLimit);
  assert.deepEqual(sizes.at(-1), [896, 52]);
  assert.ok(sizes.every(([w]) => w <= 1280));
});

test("the client wraps frame so every screenshot goes through fitImage", async () => {
  let seen;
  await client(
    async (url, options) => {
      seen = JSON.parse(options.body).messages.at(-1).content[1].image_url.url;
      return reply({ content: "ok" });
    },
    { done() {} },
  ).ask("look");
  assert.equal(seen, "data:image/jpeg;base64,AA==");
});
