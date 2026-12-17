// Long research tasks: search the web, read the top pages, take notes with
// the small local model, then write a summary with sources. There is no
// overall time limit; the caller's signal (Stop or Esc) cancels it.
// Destinations: html.duckduckgo.com for the search, then the https result
// pages themselves. Page text goes only to the local model.

const maxPage = 600000; // bytes read from one page
const maxChars = 6000; // characters of one page given to the model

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
  async run(
    topic,
    { signal = new AbortController().signal, progress = () => {} } = {},
  ) {
    progress(`Searching ${topic}…`);
    const html = await this.get(
      "https://html.duckduckgo.com/html/?q=" +
        encodeURIComponent(topic.slice(0, 200)),
      signal,
    );
    const links = resultLinks(html, this.pages + 3);
    if (!links.length) throw Error("No search results for " + topic);
    const notes = [];
    for (const link of links) {
      if (notes.length >= this.pages) break;
      signal.throwIfAborted();
      progress(
        `Reading ${new URL(link.url).hostname} (${notes.length + 1}/${this.pages})`,
      );
      let text;
      try {
        text = pageText(await this.get(link.url, signal)).slice(0, maxChars);
      } catch (e) {
        if (signal.aborted) throw e;
        continue;
      }
      if (text.length < 200) continue;
      const note = await this.ask(
        "Take short factual notes (at most 6 bullet points) from this web page that help answer the topic. Only use facts in the page. If nothing is relevant, reply NONE.",
        `Topic: ${topic}\n\nPage: ${link.title}\n\n${text}`,
        signal,
      );
      if (note && !/^\s*none\b/i.test(note))
        notes.push({ ...link, note: note.trim() });
    }
    if (!notes.length)
      throw Error("Couldn’t read any useful pages about " + topic);
    progress("Writing summary…");
    const summary = await this.ask(
      "Write a clear answer to the topic from these notes: one first sentence that answers it, then up to 6 short bullet points. Cite sources as [1], [2] by number. Don't invent facts.",
      `Topic: ${topic}\n\n` +
        notes.map((n, i) => `[${i + 1}] ${n.title}\n${n.note}`).join("\n\n"),
      signal,
    );
    const sources = notes.map((n, i) => `[${i + 1}] ${n.title} — ${n.url}`);
    return { topic, summary: summary.trim(), sources, notes };
  }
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

module.exports = { Researcher, resultLinks, pageText, localAsk };
