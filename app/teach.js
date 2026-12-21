// Teach mode: "show me how to add a layer mask" draws on the screen and never
// acts. The request goes to the screen agent with drawing actions only, and
// main.js refuses any batch that would click, type, scroll or open something.

const lead =
  /^(?:(?:hey,?\s+)?sid\s*pilot,?\s+)?(?:please,?\s+)?(?:(?:can|could|would)\s+you\s+)?(?:please\s+)?/i;
const patterns = [
  /^(?:show|teach)\s+me\s+how\s+(?:to|do\s+i|i\s+can|you)\s+(.+)$/i,
  /^walk\s+me\s+through\s+(?:how\s+to\s+)?(.+)$/i,
  /^show\s+me\s+where\s+(.+)$/i,
  /^point\s+out\s+(.+)$/i,
  // "Where is the ferry?" stays a question; a control or setting is shown.
  /^where\s+(?:is|are|['’]s)\s+(.*\b(?:button|menu|settings?|option|tab|icon|toggle|switch|field|link|panel|toolbar|slider|checkbox)\b.*)$/i,
  /^where\s+(?:do\s+i\s+(?:find|click|go\s+to|change|turn|set)|can\s+i\s+(?:find|change|turn|set))\s+(.+)$/i,
  /^how\s+do\s+i\s+(.+?)\s+(?:here|in\s+this\s+(?:app|window|page|program|site)|on\s+this\s+(?:page|screen|site))$/i,
];
// "…, but don't click anything" only repeats what teach mode already does.
const handsOff =
  /[,;]?\s*(?:but\s+|and\s+)?(?:don['’]?t|do\s+not|without)\s+(?:click(?:ing)?|touch(?:ing)?|do(?:ing)?)(?:\s+anything)?(?:\s+yourself)?$/i;

// The thing to show, or null when the request isn't a teach request.
function teachRequest(input) {
  const text = String(input || "")
    .trim()
    .replace(/[.!?]+$/, "")
    .replace(lead, "")
    .trim();
  if (text.length > 500) return null;
  for (const pattern of patterns) {
    const m = pattern.exec(text);
    if (!m) continue;
    const task = m[1]
      .replace(handsOff, "")
      .replace(/[?.!]+$/, "")
      .trim();
    if (task.length >= 2) return text.replace(handsOff, "").trim();
  }
  return null;
}

function teachPrompt(request) {
  return `Teach mode. The user asked: ${request}
Don't click, type, scroll, press keys or open anything: the user will do it. Show them on the current screen. Put a box around each control they need, with short text numbered in order ("1. Click Layer"). Use label for a note and line to connect a note to a control if it helps. Then reply with the steps in one or two short lines. If the control isn't on screen, say what to open first.`;
}

// Actions teach mode allows. Everything else is refused before it runs.
const drawing = new Set(["box", "line", "label", "wait"]);
const refused =
  "Teach mode: nothing ran. Don't click, type, scroll, press keys or open anything. Show the steps with box, line and label.";

function teachCheck(steps) {
  return steps.every((s) => drawing.has(s?.action)) ? null : refused;
}

module.exports = { teachRequest, teachPrompt, teachCheck };
