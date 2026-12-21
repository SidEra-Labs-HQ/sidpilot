// The fast assistant in front of SidPilot's vision agent:
//   1. rules (instant, no model),
//   2. the small local model rewrites the request into a rule command,
//   3. otherwise the request goes on to the screen-reading agent.
const { parse, handoff, risky } = require("./intents");

class Assistant {
  constructor({
    catalog,
    actions,
    brain = null,
    now = () => Date.now(),
    // True for text SidPilot's own local commands handle (see commands.js).
    ownCommand = () => false,
  }) {
    this.ownCommand = ownCommand;
    this.catalog = catalog;
    this.actions = actions;
    this.brain = brain;
    this.now = now;
  }
  // { intent, via } for what the assistant will do, or null to hand over.
  async understand(text, { signal } = {}) {
    const ruled = parse(text, { catalog: this.catalog, now: this.now() });
    // A lone tab key or screenshot stays with the existing local command,
    // which works in any app (not only a browser) and copies the screenshot.
    if (
      (ruled?.intent === "tab" || ruled?.intent === "screenshot") &&
      this.ownCommand(text)
    )
      return null;
    if (ruled) return { ...ruled, via: "rules" };
    // "open claude and write it a prompt about X": open Claude now, and
    // leave the rest (`rest`) for the screen agent.
    const split = handoff(text, { catalog: this.catalog, now: this.now() });
    if (split)
      return {
        ...(split.parts.length > 1
          ? { intent: "multi", parts: split.parts }
          : split.parts[0]),
        rest: split.rest,
        via: "rules",
      };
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
  // { handled: true, intent, message, ms, rest? } or { handled: false }.
  // `rest` is the part of the request still to do, for the screen agent.
  async handle(text, { signal } = {}) {
    const started = performance.now();
    const intent = await this.understand(text, { signal });
    if (!intent) return { handled: false };
    const { rest, ...run } = intent;
    // "install it" right after "X isn't installed" means X.
    if (run.intent === "install" && !run.name && this.missing)
      run.name = this.missing;
    if (run.intent === "open.missing") this.missing = run.name;
    else if (run.intent !== "install") this.missing = null;
    const message = await this.actions.run(run, { signal });
    return {
      handled: true,
      intent: run,
      message,
      ms: Math.round(performance.now() - started),
      ...(rest && { rest }),
    };
  }
}

// Short everyday requests are worth a quick small-model try. Requests that
// clearly talk about the screen go straight to the vision agent.
function looksLikeOurs(text) {
  const t = String(text).toLowerCase().replace(/[’']/g, "");
  if (t.length > 160) return false;
  if (needsData(t)) return false;
  // Typing, running, deleting or moving things: the screen agent asks first.
  if (risky.test(t)) return false;
  return !/\b(click|press the|button|this (?:page|window|screen|error|tab|email|message|document)|on (?:the |my )?screen|scroll|select|highlight|drag|type (?:in|into)|type .+ (?:in|into)|fill (?:in|out)|tick|checkbox|menu|field|box|cursor)\b/.test(
    t,
  );
}

// Questions about the user's own data that the assistant can't read (their
// calendar, messages, mail). They go to the screen agent rather than to a
// guess like "open calendar".
function needsData(text) {
  const t = String(text).toLowerCase().replace(/[’']/g, "");
  return /^(?:(?:hey |ok |okay )?(?:sid\s*pilot|sid)?[, ]*)?(?:whats|what is|what do i have|what have i got|do i have|have i got|any|anything|read|who|how many|did|is there|are there|when is|when s)\b.*\b(?:calendar|schedule|agenda|meetings?|appointments?|events?|e ?mails?|inbox|messages?|texts?|notifications?|dms?|missed calls?|voicemails?)\b|\b(?:texted|messaged|emailed|called|mailed|pinged) me\b/.test(
    t,
  );
}

module.exports = { Assistant, looksLikeOurs, needsData };
