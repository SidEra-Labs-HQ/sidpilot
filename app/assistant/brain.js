// The small local model. It never acts by itself: it rewrites a request it
// understands into one plain command that the rule parser accepts, or says
// "screen" when the request needs to see the screen. The rule parser then
// checks that command, so the model can only choose what the rules allow.
const { parse } = require("./intents");

const examples = [
  ["could you fire up the calculator for me", "open calculator"],
  ["i need to boil eggs, give me 7 minutes", "set a timer for 7 minutes"],
  ["dont let me forget to call mom at 6", "remind me at 6 to call mom"],
  ["we're out of milk and bread", "add milk and bread to my shopping list"],
  ["crank it up a bit", "volume up"],
  ["make it quieter", "volume down"],
  ["skip this one", "next song"],
  ["throw on some lofi on spotify", "play lofi on spotify"],
  ["whats the weather like in delhi", "search for weather in delhi"],
  ["take me to my email", "go to gmail"],
  ["where did i put my tax return", "find my tax return"],
  [
    "learn everything about solar panels and summarize",
    "research solar panels",
  ],
  ["click the blue submit button", "screen"],
  ["what does this error on my screen mean", "screen"],
  ["write hello in the box", "screen"],
];

function prompt(catalog) {
  return [
    "You turn a spoken request into ONE short command for a desktop assistant.",
    'Reply with JSON only: {"command": "..."}.',
    "Allowed commands:",
    "- open <app>  (apps: " + catalog.appNames().slice(0, 60).join(", ") + ")",
    "- go to <site>  (sites: " +
      catalog.siteNames().slice(0, 40).join(", ") +
      ")",
    "- search for <words> | search youtube for <words>",
    "- play <song or artist> on spotify | play <video> on youtube",
    "- pause | next song | previous song | volume up | volume down | mute | set the volume to <0-100>",
    "- set a timer for <n> minutes | cancel timers",
    "- remind me at <time> to <task> | remind me in <n> minutes to <task>",
    "- add <items> to my <name> list | remove <item> from my <name> list | show my <name> list | clear my <name> list",
    "- find my <file name>",
    "- research <topic>   (for questions that need reading several web pages)",
    "- what time is it | what is the date",
    "- screen   (anything that needs to look at, click or type on the screen)",
    "- none   (chat or anything else)",
    "Examples:",
    ...examples.map(([a, b]) => `"${a}" -> {"command": "${b}"}`),
  ].join("\n");
}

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
  }
  async rewrite(text, signal) {
    const timer = AbortSignal.timeout(this.timeout);
    const response = await this.request(this.url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      redirect: "error",
      signal: signal ? AbortSignal.any([signal, timer]) : timer,
      body: JSON.stringify({
        model: this.model,
        temperature: 0,
        max_tokens: 60,
        // Qwen-style templates: answer straight away, no hidden reasoning.
        chat_template_kwargs: { enable_thinking: false },
        response_format: {
          type: "json_schema",
          json_schema: { name: "command", schema, strict: true },
        },
        messages: [
          { role: "system", content: prompt(this.catalog) },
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
    const command = await this.rewrite(text, signal);
    const c = command.toLowerCase();
    if (!c || c === "none") return null;
    if (c === "screen") return { intent: "screen", via: "small" };
    const parsed = parse(command, { catalog: this.catalog, now });
    return parsed ? { ...parsed, via: "small", command } : null;
  }
}

module.exports = { Brain, prompt, examples };
