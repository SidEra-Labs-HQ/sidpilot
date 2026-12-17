const test = require("node:test");
const assert = require("node:assert/strict");
const {
  findVideo,
  watchUrl,
  firstVideo,
  firstChannel,
} = require("../app/assistant/youtube");
const { parse } = require("../app/assistant/intents");
const { Actions } = require("../app/assistant/actions");

const CH = "UCX6OQ3DkcsbYNE6H8uQQuVA";
const page = (body, url) => ({
  ok: true,
  url,
  text: async () => body,
});
const fakeYouTube =
  (pages, seen = []) =>
  async (url) => {
    seen.push(url);
    for (const [part, body] of pages)
      if (url.includes(part)) return page(body, url);
    return page("", url);
  };

test("latest-video requests become one YouTube play", () => {
  for (const say of [
    "open youtube and search for mrbeast and play the most recent video",
    "Open YouTube, search for MrBeast and play the latest video.",
    "play the newest mrbeast video",
    "play mrbeast's latest video",
  ])
    assert.deepEqual(parse(say), {
      intent: "play",
      service: "youtube",
      query: "mrbeast",
      latest: true,
    });
  assert.equal(parse("play the latest video"), null);
  assert.equal(parse("play the latest one"), null);
});

test("the newest upload comes from the best matching channel", async () => {
  const seen = [];
  const request = fakeYouTube(
    [
      ["sp=EgIQAg", `"channelRenderer":{"channelId":"${CH}"`],
      [
        `/channel/${CH}/videos`,
        `"videoId":"hUYP14z7zOQ" ... "title":{"content":"New \\u0026 Big"}`,
      ],
    ],
    seen,
  );
  assert.deepEqual(await findVideo("mr beast", { latest: true, request }), {
    id: "hUYP14z7zOQ",
    title: "New & Big",
  });
  assert.ok(seen.every((u) => u.startsWith("https://www.youtube.com/")));
  assert.match(seen[0], /search_query=mr%20beast/);
});

test("a plain play takes the first video result", async () => {
  const request = fakeYouTube([
    [
      "search_query=lofi",
      `"videoRenderer":{"videoId":"rFZHOHl-L8A","title":{"runs":[{"text":"lofi radio"}]}`,
    ],
  ]);
  assert.deepEqual(await findVideo("lofi", { request }), {
    id: "rFZHOHl-L8A",
    title: "lofi radio",
  });
});

test("bad ids, other hosts and empty pages give nothing", async () => {
  assert.equal(firstVideo(`"videoId":"short"`), null);
  assert.equal(firstChannel(`"channelRenderer":{"channelId":"UCbad"`), null);
  assert.throws(() => watchUrl("a&b=c"));
  assert.equal(
    watchUrl("hUYP14z7zOQ"),
    "https://www.youtube.com/watch?v=hUYP14z7zOQ",
  );
  await assert.rejects(
    findVideo("x", {
      request: async () => page("", "https://evil.example/"),
    }),
    /elsewhere/,
  );
  assert.equal(await findVideo("x", { request: fakeYouTube([]) }), null);
});

function actions(findVideo, opened) {
  return new Actions({
    widgets: {
      say(t) {
        this.message = t;
      },
    },
    openExternal: async (u) => opened.push(u),
    findVideo,
  });
}

test("play opens the video itself, or the results page if none is found", async () => {
  const opened = [];
  const intent = {
    intent: "play",
    service: "youtube",
    query: "mrbeast",
    latest: true,
  };
  let asked;
  const said = await actions(async (q, o) => {
    asked = [q, o.latest];
    return { id: "hUYP14z7zOQ", title: "I Recreated Video Games" };
  }, opened).run(intent);
  assert.deepEqual(asked, ["mrbeast", true]);
  assert.equal(opened[0], "https://www.youtube.com/watch?v=hUYP14z7zOQ");
  assert.equal(said, "Playing I Recreated Video Games");
  await actions(async () => {
    throw Error("offline");
  }, opened).run(intent);
  assert.equal(
    opened[1],
    "https://www.youtube.com/results?search_query=mrbeast",
  );
  await actions(async () => ({ id: "not-an-id" }), opened)
    .run(intent)
    .catch(() => {});
  assert.equal(opened.length, 2);
});
