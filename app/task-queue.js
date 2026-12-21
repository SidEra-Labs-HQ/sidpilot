// Follow-up requests typed or spoken while SidPilot is busy. "Then open
// GitHub" or "after that close the tab" waits for the current task instead of
// cancelling it. Anything else still replaces the running task, and Stop
// clears the queue, so the user stays in control.
const followUp =
  /^(?:(?:and|ok|okay)[,\s]+)?(?:then|after that|afterwards|next|also|when (?:you(?:['’]?re| are) )?(?:done|finished))\b[,:]?\s*/i;

// The request without its "then", or null if it isn't a follow-up.
function queuedText(input) {
  const text = String(input || "").trim();
  const m = followUp.exec(text);
  if (!m) return null;
  const rest = text.slice(m[0].length).trim();
  return rest || null;
}

// A correction to the running screen task: "no, the other one", "actually
// put it on the right". It adjusts that task instead of replacing it.
const correction =
  /^(?:no|nope|not that(?: one)?|actually|instead|wrong(?: one)?|i meant|rather|the other one)\b[,!.:]?\s*/i;

// The correction's words, or null if the input isn't one.
function correctionText(input) {
  const text = String(input || "").trim();
  const m = correction.exec(text);
  if (!m || text.length > 500) return null;
  // "No" or "nope" alone is an answer, not a correction.
  if (
    !text.slice(m[0].length).trim() &&
    !/^(?:not that|wrong|the other one)/i.test(text)
  )
    return null;
  return text;
}

class TaskQueue {
  constructor(max = 5) {
    this.items = [];
    this.max = max;
  }
  get size() {
    return this.items.length;
  }
  // False when the queue is full.
  add(text) {
    if (typeof text !== "string" || !text || this.items.length >= this.max)
      return false;
    this.items.push(text);
    return true;
  }
  next() {
    return this.items.shift() ?? null;
  }
  clear() {
    this.items = [];
  }
}

module.exports = { TaskQueue, queuedText, correctionText };
