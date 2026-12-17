// Ignore the person's own SidPilot settings (local-only mode, image size).
for (const name of Object.keys(process.env))
  if (/^SIDPILOT_/.test(name)) delete process.env[name];
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  CustomGateway,
  Vercel,
  shrinkImage,
  localSide,
  localMaxTokens,
} = require("../app/vercel");

// A stand-in for Electron's nativeImage. The "JPEG" is just "WxH" text, so
// tests can read back the size that would be sent.
const picture = (w, h) =>
  "data:image/jpeg;base64," + Buffer.from(w + "x" + h).toString("base64");
const sizeOf = (url) =>
  Buffer.from(url.split(",")[1], "base64").toString().split("x").map(Number);
function fakeImage() {
  const calls = [];
  const make = (width, height) => ({
    getSize: () => ({ width, height }),
    isEmpty: () => !width || !height,
    resize(options) {
      calls.push(options);
      // Like nativeImage: one side given keeps the aspect ratio.
      const w = options.width ?? Math.round((width * options.height) / height);
      const h = options.height ?? Math.round((height * options.width) / width);
      return make(w, h);
    },
    toJPEG: () => Buffer.from(width + "x" + height),
  });
  return {
    calls,
    createFromDataURL(url) {
      const [w, h] = sizeOf(url);
      return make(w || 0, h || 0);
    },
  };
}

// Same mapping the desktop driver uses in app/main.js for clicks and moves.
const toScreen = (s, b) => ({
  x: b.x + Math.min(b.width - 1, Math.round((s.x * b.width) / 1000)),
  y: b.y + Math.min(b.height - 1, Math.round((s.y * b.height) / 1000)),
});

test("the local image side comes from SIDPILOT_LOCAL_IMAGE_SIDE with a safe default", () => {
  assert.equal(localSide({}), 1024);
  assert.equal(localSide({ SIDPILOT_LOCAL_IMAGE_SIDE: "768" }), 768);
  assert.equal(localSide({ SIDPILOT_LOCAL_IMAGE_SIDE: " 896 " }), 896);
  assert.equal(localSide({ SIDPILOT_LOCAL_IMAGE_SIDE: "0" }), 0);
  for (const bad of ["abc", "12", "-5", "100.5", "99999", "1e3x"])
    assert.equal(localSide({ SIDPILOT_LOCAL_IMAGE_SIDE: bad }), 1024, bad);
  assert.equal(localMaxTokens({}), 768);
  assert.equal(localMaxTokens({ SIDPILOT_LOCAL_MAX_TOKENS: "2048" }), 2048);
  for (const bad of ["0", "10", "lots", "1.5"])
    assert.equal(localMaxTokens({ SIDPILOT_LOCAL_MAX_TOKENS: bad }), 768, bad);
});

test("screenshots shrink to the longest side and keep their shape", () => {
  for (const [w, h, side, expected] of [
    [1440, 810, 1024, [1024, 576]],
    [1440, 810, 768, [768, 432]],
    [1440, 900, 1024, [1024, 640]],
    [810, 1440, 768, [432, 768]],
    [1280, 1024, 512, [512, 410]],
  ]) {
    const image = fakeImage();
    assert.deepEqual(sizeOf(shrinkImage(picture(w, h), side, image)), expected);
    assert.equal(image.calls.length, 1);
  }
  const image = fakeImage();
  const small = picture(800, 600);
  assert.equal(shrinkImage(small, 1024, image), small);
  assert.equal(shrinkImage(small, 800, image), small);
  assert.equal(image.calls.length, 0);
  // No encoder, no size, an empty frame or a non-image keeps the original.
  const big = picture(1440, 810);
  assert.equal(shrinkImage(big, 768, null), big);
  assert.equal(shrinkImage(big, 0, fakeImage()), big);
  assert.equal(shrinkImage("", 768, fakeImage()), "");
  assert.equal(shrinkImage("image-1", 768, fakeImage()), "image-1");
  const broken = {
    createFromDataURL() {
      throw Error("bad image");
    },
  };
  assert.equal(shrinkImage(big, 768, broken), big);
});

test("a position read from a smaller image lands on the same screen pixel", () => {
  const screens = [
    { x: 0, y: 0, width: 1920, height: 1080 },
    { x: 1920, y: 0, width: 2560, height: 1440 },
    { x: 0, y: 0, width: 1366, height: 768 },
    { x: -1080, y: -400, width: 1080, height: 1920 },
  ];
  for (const bounds of screens) {
    const long = Math.max(bounds.width, bounds.height);
    for (const side of [512, 768, 1024, 1440]) {
      const scale = Math.min(1, side / long);
      const w = Math.round(bounds.width * scale);
      const h = Math.round(bounds.height * scale);
      // Worst case: half an image pixel when the model reads the image, plus
      // rounding to whole positions out of 1000, both on the screen.
      const slack = (axis, size) => axis / size / 2 + axis / 1000 / 2 + 1;
      for (const [fx, fy] of [
        [0, 0],
        [0.5, 0.5],
        [0.123, 0.877],
        [0.999, 0.999],
        [0.3, 0.05],
      ]) {
        const target = {
          x: bounds.x + Math.floor(fx * bounds.width),
          y: bounds.y + Math.floor(fy * bounds.height),
        };
        // The model sees the target at this image pixel...
        const ix = Math.round(((target.x - bounds.x) * w) / bounds.width);
        const iy = Math.round(((target.y - bounds.y) * h) / bounds.height);
        // ...and answers in whole positions out of 1000.
        const step = {
          x: Math.min(1000, Math.round((ix * 1000) / w)),
          y: Math.min(1000, Math.round((iy * 1000) / h)),
        };
        const p = toScreen(step, bounds);
        const label = JSON.stringify({ bounds, side, fx, fy, p, target });
        assert.ok(
          Math.abs(p.x - target.x) <= slack(bounds.width, w),
          "x " + label,
        );
        assert.ok(
          Math.abs(p.y - target.y) <= slack(bounds.height, h),
          "y " + label,
        );
        assert.ok(p.x >= bounds.x && p.x < bounds.x + bounds.width, label);
        assert.ok(p.y >= bounds.y && p.y < bounds.y + bounds.height, label);
      }
    }
  }
});

function client(Kind, baseUrl, frames, extra = {}) {
  const bodies = [];
  let n = 0;
  const replies = extra.replies ?? [{ content: "ok" }];
  const request = async (url, init) => {
    const body = JSON.parse(init.body);
    bodies.push(body);
    const message = replies[Math.min(bodies.length - 1, replies.length - 1)];
    return Response.json({ choices: [{ message }] });
  };
  const events = [];
  const gateway = new Kind(
    "",
    {
      baseUrl,
      model: "m",
      preferences: "",
      arm() {},
      cancel() {},
      status() {},
      frame: async () => frames[n++ % frames.length],
      act: async (steps) => {
        events.push(steps);
      },
      done: (text) => events.push(text),
      error: (text) => events.push({ error: text }),
      ...extra.callbacks,
    },
    request,
  );
  return { gateway, bodies, events };
}
const imageOf = (message) =>
  message.content.find((c) => c.type === "image_url")?.image_url.url;

test("only a gateway on this computer gets a smaller screenshot", async () => {
  const frame = picture(1440, 810);
  for (const [baseUrl, expected] of [
    ["http://127.0.0.1:8095/v1", [1024, 576]],
    ["http://localhost:8080/v1", [1024, 576]],
    ["http://[::1]:8080/v1", [1024, 576]],
    ["https://gateway.example.com/v1", [1440, 810]],
  ]) {
    const image = fakeImage();
    const { gateway, bodies } = client(CustomGateway, baseUrl, [frame], {
      callbacks: { imageEncoder: image },
    });
    await gateway.ask("what is on screen?");
    assert.deepEqual(sizeOf(imageOf(bodies[0].messages.at(-1))), expected);
  }
  // Hosted providers never get a resized image, even with an encoder.
  const image = fakeImage();
  const { gateway, bodies } = client(Vercel, undefined, [frame], {
    callbacks: { imageEncoder: image },
  });
  await gateway.ask("what is on screen?");
  assert.equal(imageOf(bodies[0].messages.at(-1)), frame);
  assert.equal(image.calls.length, 0);
});

test("SIDPILOT_LOCAL_IMAGE_SIDE changes or turns off local resizing", async () => {
  const frame = picture(1440, 810);
  const run = async (value) => {
    process.env.SIDPILOT_LOCAL_IMAGE_SIDE = value;
    try {
      const { gateway, bodies } = client(
        CustomGateway,
        "http://127.0.0.1:8095/v1",
        [frame],
        { callbacks: { imageEncoder: fakeImage() } },
      );
      await gateway.ask("what is on screen?");
      return sizeOf(imageOf(bodies[0].messages.at(-1)));
    } finally {
      delete process.env.SIDPILOT_LOCAL_IMAGE_SIDE;
    }
  };
  assert.deepEqual(await run("768"), [768, 432]);
  assert.deepEqual(await run("0"), [1440, 810]);
});

test("a local gateway caps reply tokens only when thinking is off", async () => {
  const ask = async (baseUrl) => {
    const { gateway, bodies } = client(CustomGateway, baseUrl, ["image-1"]);
    await gateway.ask("hi");
    return bodies[0];
  };
  assert.equal((await ask("http://127.0.0.1:8095/v1")).max_tokens, 768);
  assert.equal(
    (await ask("https://gateway.example.com/v1")).max_tokens,
    undefined,
  );
  process.env.SIDPILOT_LOCAL_THINKING = "1";
  try {
    assert.equal((await ask("http://127.0.0.1:8095/v1")).max_tokens, undefined);
  } finally {
    delete process.env.SIDPILOT_LOCAL_THINKING;
  }
  process.env.SIDPILOT_LOCAL_MAX_TOKENS = "1500";
  try {
    assert.equal((await ask("http://127.0.0.1:8095/v1")).max_tokens, 1500);
  } finally {
    delete process.env.SIDPILOT_LOCAL_MAX_TOKENS;
  }
});

test("a cut-off local reply is refused, never run", async () => {
  const replies = [
    {
      role: "assistant",
      tool_calls: [
        {
          id: "a",
          type: "function",
          function: {
            name: "desktop",
            arguments: JSON.stringify({
              steps: [{ action: "click", x: 1, y: 1 }],
            }),
          },
        },
      ],
    },
  ];
  const bodies = [];
  const events = [];
  const gateway = new CustomGateway(
    "",
    {
      baseUrl: "http://127.0.0.1:8095/v1",
      model: "m",
      preferences: "",
      arm() {},
      cancel() {},
      status() {},
      frame: async () => "image-1",
      act: async (steps) => events.push(steps),
      done: (text) => events.push(text),
      error: (text) => events.push({ error: text }),
    },
    async (url, init) => {
      bodies.push(JSON.parse(init.body));
      return Response.json({
        choices: [{ message: replies[0], finish_reason: "length" }],
      });
    },
  );
  await gateway.ask("click the corner");
  assert.equal(bodies.length, 1);
  assert.equal(events.length, 1);
  assert.ok(events[0].error);
});

test("each step sends only the latest screenshot, for local and hosted gateways", async () => {
  const call = (id, dy) => ({
    role: "assistant",
    tool_calls: [
      {
        id,
        type: "function",
        function: {
          name: "desktop",
          arguments: JSON.stringify({ steps: [{ action: "scroll", dy }] }),
        },
      },
    ],
  });
  for (const baseUrl of [
    "http://127.0.0.1:8095/v1",
    "https://gateway.example.com/v1",
  ]) {
    const { gateway, bodies, events } = client(
      CustomGateway,
      baseUrl,
      ["image-1", "image-2", "image-3"],
      {
        replies: [call("a", 1), call("b", 2), { content: "Done" }],
        callbacks: { observe: async () => "hint" },
      },
    );
    await gateway.ask("scroll down twice");
    assert.equal(events.at(-1), "Done");
    assert.equal(bodies.length, 3);
    for (const [i, body] of bodies.entries()) {
      const images = body.messages.flatMap((m) =>
        Array.isArray(m.content)
          ? m.content.filter((c) => c.type === "image_url")
          : [],
      );
      assert.deepEqual(
        images.map((c) => c.image_url.url),
        ["image-" + (i + 1)],
      );
      // Older screens keep their text, and the hint goes with its image.
      const users = body.messages.filter((m) => m.role === "user");
      assert.equal(users.length, i + 1);
      for (const old of users.slice(0, -1)) assert.equal(old.content.length, 1);
      assert.deepEqual(
        users.at(-1).content.map((c) => c.type),
        ["text", "text", "image_url"],
      );
    }
  }
});
