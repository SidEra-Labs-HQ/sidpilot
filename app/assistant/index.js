// The fast assistant in front of SidPilot's vision agent:
//   1. rules (instant, no model),
//   2. the small local model rewrites the request into a rule command,
//   3. otherwise the request goes on to the screen-reading agent.
const { parse } = require("./intents");

class Assistant {
  constructor({ catalog, actions, brain = null, now = () => Date.now() }) {
    this.catalog = catalog;
    this.actions = actions;
    this.brain = brain;
    this.now = now;
  }
  // { intent, via } for what the assistant will do, or null to hand over.
  async understand(text, { signal } = {}) {
    const ruled = parse(text, { catalog: this.catalog, now: this.now() });
    if (ruled) return { ...ruled, via: "rules" };
    if (!this.brain || !looksLikeOurs(text)) return null;
    try {
      const found = await this.brain.understand(text, {
        now: this.now(),
        signal,
      });
      return found?.intent === "screen" ? null : found;
    } catch {
      // A missing or slow small model never blocks the request.
      return null;
    }
  }
  // { handled: true, intent, message, ms } or { handled: false }.
  async handle(text, { signal } = {}) {
    const started = performance.now();
    const intent = await this.understand(text, { signal });
    if (!intent) return { handled: false };
    const message = await this.actions.run(intent, { signal });
    return {
      handled: true,
      intent,
      message,
      ms: Math.round(performance.now() - started),
    };
  }
}

// Short everyday requests are worth a quick small-model try. Requests that
// clearly talk about the screen go straight to the vision agent.
function looksLikeOurs(text) {
  const t = String(text).toLowerCase();
  if (t.length > 160) return false;
  return !/\b(click|press the|button|this (?:page|window|screen|error|tab)|on (?:the |my )?screen|scroll|select|highlight|drag|type (?:in|into)|fill (?:in|out)|tick|checkbox|menu)\b/.test(
    t,
  );
}

module.exports = { Assistant, looksLikeOurs };
