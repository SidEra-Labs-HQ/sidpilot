// Finds one YouTube video to play, so "play X on youtube" opens the video
// itself in the default browser instead of a page of results. It reads the
// public search and channel pages (www.youtube.com only, no account, no key)
// and returns a checked video id; the caller builds the watch URL. Nothing
// from the page is run or shown except a short title.
const HOST = "https://www.youtube.com";
const maxPage = 3_000_000; // bytes read from one page
const videoId = /^[A-Za-z0-9_-]{11}$/;
const channelId = /^UC[A-Za-z0-9_-]{22}$/;

async function readPage(url, { request = fetch, signal } = {}) {
  const res = await request(url, {
    redirect: "follow",
    headers: {
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36",
      "Accept-Language": "en-US,en;q=0.8",
    },
    signal: signal
      ? AbortSignal.any([signal, AbortSignal.timeout(10000)])
      : AbortSignal.timeout(10000),
  });
  if (!res.ok) throw Error(`YouTube answered ${res.status}`);
  if (new URL(res.url || url).hostname !== "www.youtube.com")
    throw Error("YouTube sent us elsewhere.");
  const reader = res.body?.getReader?.();
  if (!reader) return (await res.text()).slice(0, maxPage);
  const chunks = [];
  let size = 0;
  while (size < maxPage) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(Buffer.from(value));
    size += value.length;
  }
  reader.cancel().catch(() => {});
  return Buffer.concat(chunks).toString("utf8");
}

function titleAfter(html, at) {
  const near = html.slice(at, at + 20000);
  const m =
    /"title":\{"runs":\[\{"text":"((?:[^"\\]|\\.){1,200})"/.exec(near) ||
    /"title":\{"content":"((?:[^"\\]|\\.){1,200})"/.exec(near);
  if (!m) return "";
  try {
    return JSON.parse(`"${m[1]}"`).slice(0, 120);
  } catch {
    return "";
  }
}

// The first video on a page, in page order.
function firstVideo(html, pattern = /"videoId":"([A-Za-z0-9_-]{11})"/g) {
  for (const m of html.matchAll(pattern))
    if (videoId.test(m[1]))
      return { id: m[1], title: titleAfter(html, m.index) };
  return null;
}

function firstChannel(html) {
  for (const m of html.matchAll(/"channelRenderer":\{"channelId":"([^"]+)"/g))
    if (channelId.test(m[1])) return m[1];
  return null;
}

// { id, title } or null. latest: the newest upload of the channel that best
// matches the words, falling back to the newest matching video.
async function findVideo(
  query,
  { latest = false, request = fetch, signal } = {},
) {
  const q = encodeURIComponent(String(query).trim().slice(0, 200));
  if (!q) return null;
  const get = (url) => readPage(url, { request, signal });
  if (latest) {
    // sp=EgIQAg== is YouTube's own "Channels" filter.
    const channel = firstChannel(
      await get(`${HOST}/results?search_query=${q}&sp=EgIQAg%253D%253D`),
    );
    if (channel) {
      // A channel's Videos tab lists its newest upload first.
      const found = firstVideo(await get(`${HOST}/channel/${channel}/videos`));
      if (found) return found;
    }
    // sp=CAI= sorts results by upload date.
    return firstVideo(
      await get(`${HOST}/results?search_query=${q}&sp=CAI%253D`),
      /"videoRenderer":\{"videoId":"([^"]+)"/g,
    );
  }
  return firstVideo(
    await get(`${HOST}/results?search_query=${q}`),
    /"videoRenderer":\{"videoId":"([^"]+)"/g,
  );
}

const watchUrl = (id) => {
  if (!videoId.test(id)) throw Error("Not a YouTube video id.");
  return `${HOST}/watch?v=${id}`;
};

module.exports = { findVideo, watchUrl, firstVideo, firstChannel };
