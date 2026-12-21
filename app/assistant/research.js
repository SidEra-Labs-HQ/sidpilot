// Long research tasks: search the web, read the top pages, keep the passages
// about the topic, then the small local model writes a summary with sources. There is no
// overall time limit; the caller's signal (Stop or Esc) cancels it.
// Destinations: html.duckduckgo.com for the search, then the https result
// pages themselves. Page text goes only to the local model.

const maxPage = 600000; // bytes read from one page
const perPage = 1200; // characters of one page given to the model

function decode(s) {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)));
}

// Result links from DuckDuckGo's HTML page.
function resultLinks(html, limit = 6) {
  const links = [];
  for (const m of html.matchAll(
    /class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g,
  )) {
    let href = decode(m[1]);
    const wrapped = /[?&]uddg=([^&]+)/.exec(href);
    if (wrapped) href = decodeURIComponent(wrapped[1]);
    if (
      !/^https:\/\//.test(href) ||
      /duckduckgo\.com\/y\.js|[?&]ad_/.test(href)
    )
      continue;
    const title = decode(m[2].replace(/<[^>]+>/g, "")).trim();
    if (!links.some((l) => l.url === href)) links.push({ url: href, title });
    if (links.length >= limit) break;
  }
  return links;
}

function pageText(html) {
  return decode(
    html
      .replace(
        /<(script|style|noscript|svg|nav|footer|header|form)[\s\S]*?<\/\1>/gi,
        " ",
      )
      .replace(/<br\s*\/?>|<\/(p|div|li|h\d|tr)>/gi, "\n")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n")
    .trim();
}

async function readText(response) {
  const reader = response.body?.getReader?.();
  if (!reader) return (await response.text()).slice(0, maxPage);
  const chunks = [];
  let size = 0;
  while (size < maxPage) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.length;
  }
  reader.cancel().catch(() => {});
  return Buffer.concat(chunks.map((c) => Buffer.from(c))).toString("utf8");
}

class Researcher {
  constructor({ ask, request = fetch, pages = 5 }) {
    this.ask = ask; // (system, user, signal) => text, the small local model
    this.request = request;
    this.pages = pages;
  }
  async get(url, signal) {
    const response = await this.request(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; SidPilot research)",
        Accept: "text/html",
      },
      signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
    });
    if (!response.ok) throw Error("HTTP " + response.status);
    if (!/^https:/.test(response.url || url)) throw Error("Left https");
    if (!/html|text/.test(response.headers.get("content-type") || "text/html"))
      throw Error("Not a web page");
    return readText(response);
  }
  // The search's result links, best first.
  async links(topic, signal) {
    let html;
    try {
      html = await this.get(
        "https://html.duckduckgo.com/html/?q=" +
          encodeURIComponent(topic.slice(0, 200)),
        signal,
      );
    } catch (e) {
      if (signal.aborted) throw e;
      throw Error("Research needs the internet, and the search didn’t answer.");
    }
    const links = resultLinks(html, this.pages + 3);
    if (!links.length) throw Error("No search results for " + topic);
    return links;
  }
  // `visit(url)` shows the work in the browser: the search page first, then
  // the pages the summary uses. Only https addresses are visited.
  async run(
    topic,
    {
      signal = new AbortController().signal,
      progress = () => {},
      visit = null,
      show = 3,
    } = {},
  ) {
    progress(`Searching ${topic}…`);
    if (visit)
      await visit(
        "https://duckduckgo.com/?q=" + encodeURIComponent(topic.slice(0, 200)),
      );
    const links = await this.links(topic, signal);
    // The small model runs on the CPU, so read the pages at once and give it
    // only the passages about the topic, in one request.
    progress(`Reading ${Math.min(links.length, this.pages)} pages…`);
    const read = await Promise.all(
      links.map((link) =>
        this.get(link.url, signal).then(
          (page) => ({ ...link, text: pageText(page) }),
          () => null,
        ),
      ),
    );
    signal.throwIfAborted();
    const notes = read
      .filter((r) => r && r.text.length >= 200)
      .slice(0, this.pages)
      .map(({ text, ...link }) => ({ ...link, note: excerpt(text, topic) }))
      .filter((n) => n.note.length >= 60);
    if (!notes.length)
      throw Error("Couldn’t read any useful pages about " + topic);
    if (visit)
      for (const n of notes.slice(0, show)) {
        signal.throwIfAborted();
        if (/^https:\/\//.test(n.url)) {
          progress("Opening " + n.title.slice(0, 60) + "…");
          await visit(n.url);
        }
      }
    progress("Writing summary…");
    const summary = await this.ask(
      "Write a clear answer to the topic from these sources: one first sentence that answers it, then up to 6 short bullet points. Cite sources as [1], [2] by number. Only use facts in the sources; don't invent any.",
      `Topic: ${topic}\n\n` +
        notes.map((n, i) => `[${i + 1}] ${n.title}\n${n.note}`).join("\n\n"),
      signal,
    );
    const sources = notes.map((n, i) => `[${i + 1}] ${n.title} — ${n.url}`);
    return { topic, summary: summary.trim(), sources, notes };
  }
}

// The lines of a page that share the most words with the topic, in page
// order, up to perPage characters.
function excerpt(text, topic, size = perPage) {
  const words = new Set(
    topic
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter((w) => w.length > 2),
  );
  const lines = text
    .split(/\n|(?<=[.!?])\s+/)
    .map((line, i) => ({ line: line.trim(), i }))
    .filter((l) => l.line.length >= 20 && l.line.length <= 600);
  const score = (l) =>
    l.line
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter((w) => words.has(w)).length;
  const picked = [];
  let used = 0;
  for (const l of [...lines].sort((a, b) => score(b) - score(a) || a.i - b.i)) {
    if (used + l.line.length > size) continue;
    picked.push(l);
    used += l.line.length + 1;
  }
  return picked
    .sort((a, b) => a.i - b.i)
    .map((l) => l.line)
    .join("\n");
}

// The small model through an OpenAI-compatible server, thinking off.
function localAsk({ baseUrl, model, request = fetch }) {
  const url = baseUrl.replace(/\/+$/, "") + "/chat/completions";
  return async (system, user, signal) => {
    const response = await request(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      redirect: "error",
      signal,
      body: JSON.stringify({
        model,
        temperature: 0.2,
        max_tokens: 500,
        chat_template_kwargs: { enable_thinking: false },
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
      }),
    });
    if (!response.ok) throw Error("Small model returned " + response.status);
    const data = await response.json();
    return String(data?.choices?.[0]?.message?.content || "")
      .replace(/<think>[\s\S]*?<\/think>/g, "")
      .trim();
  };
}

module.exports = { Researcher, resultLinks, pageText, localAsk, excerpt };
