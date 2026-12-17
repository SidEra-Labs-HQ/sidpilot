// The small local model. It never acts by itself: it rewrites a request it
// understands into one plain command that the rule parser accepts, or says
// "screen" when the request needs to see the screen. The rule parser then
// checks that command, so the model can only choose what the rules allow.
const { parse, risky } = require("./intents");

// Kept short: every token here is read on each cold request, and small
// computers read prompts slowly. App names are matched loosely by the rules,
// so the model only needs to say the name the user said.
const examples = [
  ["fire up the calculator", "open calculator"],
  ["boiling eggs, 7 minutes please", "set a timer for 7 minutes"],
  ["call mom at 6, dont let me forget", "remind me at 6 to call mom"],
  ["out of milk", "add milk to my shopping list"],
  ["make it louder", "volume up"],
  ["whats it like outside in delhi", "search for weather in delhi"],
  ["where did i put my tax return", "find my tax return"],
  ["learn about solar panels and summarize", "research solar panels"],
  ["click the blue button", "screen"],
  ["whats on my calendar", "none"],
];

function prompt() {
  return [
    'Rewrite the request as ONE command. JSON: {"command": "..."}',
    "Commands: open <app> | go to <site> | search for <words> | search youtube for <words> | play <x> on spotify | play <x> on youtube | pause | next song | previous song | volume up | volume down | mute | set the volume to <n> | set a timer for <n> minutes | cancel timers | remind me at <time> to <task> | remind me in <n> minutes to <task> | add <items> to my <name> list | remove <item> from my <name> list | show my <name> list | find my <file> | research <topic> | what time is it | what is the date",
    "screen = needs to see, click or type on the screen. none = chat, or asks about the user's calendar, messages or emails.",
    ...examples.map(([a, b]) => `${a} => ${b}`),
  ].join("\n");
}

// Recent rewrites, so a repeated request skips the model. Commands are kept,
// not intents: they are parsed again each time with the current time.
const cacheSize = 64;

const schema = {
  type: "object",
  properties: { command: { type: "string", maxLength: 200 } },
  required: ["command"],
  additionalProperties: false,
};

class Brain {
  constructor({
    baseUrl = process.env.SIDPILOT_SMALL_BASE_URL || "http://127.0.0.1:8092/v1",
    model = process.env.SIDPILOT_SMALL_MODEL || "qwen3.5-2b",
    request = fetch,
    timeout = 20000,
    catalog,
  } = {}) {
    this.url = baseUrl.replace(/\/+$/, "") + "/chat/completions";
    this.model = model;
    this.request = request;
    this.timeout = timeout;
    this.catalog = catalog;
    this.cache = new Map();
  }
  async rewrite(text, signal) {
    const key = String(text)
      .toLowerCase()
      .replace(/[^\p{L}\p{N}:]+/gu, " ")
      .trim()
      .slice(0, 300);
    if (this.cache.has(key)) {
      const hit = this.cache.get(key);
      this.cache.delete(key);
      this.cache.set(key, hit);
      return hit;
    }
    const command = await this.ask(text, signal);
    this.cache.set(key, command);
    if (this.cache.size > cacheSize)
      this.cache.delete(this.cache.keys().next().value);
    return command;
  }
  async ask(text, signal) {
    const timer = AbortSignal.timeout(this.timeout);
    const response = await this.request(this.url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      redirect: "error",
      signal: signal ? AbortSignal.any([signal, timer]) : timer,
      body: JSON.stringify({
        model: this.model,
        temperature: 0,
        max_tokens: 48,
        // Qwen-style templates: answer straight away, no hidden reasoning.
        chat_template_kwargs: { enable_thinking: false },
        response_format: {
          type: "json_schema",
          json_schema: { name: "command", schema, strict: true },
        },
        messages: [
          { role: "system", content: prompt() },
          { role: "user", content: String(text).slice(0, 300) },
        ],
      }),
    });
    if (!response.ok) throw Error("Small model returned " + response.status);
    const data = await response.json();
    const content = data?.choices?.[0]?.message?.content || "";
    let command;
    try {
      command = JSON.parse(
        content.replace(/^```(?:json)?|```$/g, "").trim(),
      ).command;
    } catch {
      const m = /"command"\s*:\s*"([^"]{1,200})"/.exec(content);
      command = m?.[1];
    }
    return typeof command === "string" ? command.trim() : "";
  }
  // Returns { intent, ... } from the rules, { intent: "screen" }, or null.
  async understand(text, { now = Date.now(), signal } = {}) {
    // Never ask the model to rephrase a request to type, run or delete.
    if (risky.test(String(text).toLowerCase())) return null;
    const command = await this.rewrite(text, signal);
    const c = command.toLowerCase();
    if (!c || c === "none") return null;
    if (c === "screen") return { intent: "screen", via: "small" };
    // A copied placeholder such as "play <song> on spotify" is not a request.
    if (/[<>{}\n]/.test(command)) return null;
    const parsed = parse(command, { catalog: this.catalog, now });
    if (!parsed) return null;
    // A shell is opened only when the user names it, never on a model's guess.
    const parts = parsed.intent === "multi" ? parsed.parts : [parsed];
    if (parts.some((p) => p.intent === "open.app" && p.app?.id === "terminal"))
      return null;
    // Only a name the person said is typed into Start, never a model's guess.
    // Only the person's own words close windows, never a model's rewording.
    if (parts.some((p) => p.intent === "window" && p.op === "close"))
      return null;
    // A model's guess at a name that isn't installed goes on to the agent.
    if (parts.some((p) => ["open.search", "open.missing"].includes(p.intent)))
      return null;
    return { ...parsed, via: "small", command };
  }
}

module.exports = { Brain, prompt, examples };
