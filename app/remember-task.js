// "Remember how you did that": turn the steps of the task that just finished
// into a saved workflow when they can be replayed without the model, or else
// into a custom command that asks again. Replays keep every review.
const { maxSteps } = require("./commands");

function rememberRequest(input) {
  const t = String(input || "")
    .trim()
    .replace(/[.!]+$/, "");
  const m =
    /^(?:please )?(?:remember|learn|save) (?:how (?:you|to) (?:did|do) (?:that|it|this)|what you (?:just )?did|that task|that|this)(?: as(?: a workflow)?| as a command)?(?:(?: called| named)? (.{1,48}))?$/i.exec(
      t,
    );
  if (!m) return null;
  // "remember that my editor is VS Code" is a memory, not a task.
  if (/^(?:remember|learn|save) (?:that|this) /i.test(t) && !/ as /i.test(t))
    return null;
  return { name: (m[1] || "").replace(/^(?:called|named) /i, "").trim() };
}

function workflowName(name, request) {
  const words = (name || String(request || ""))
    .toLowerCase()
    .replace(/[^a-z0-9 -]/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 5)
    .join("-")
    .replace(/^[^a-z]+/, "");
  return /^[a-z][a-z0-9-]{0,47}$/.test(words) ? words : "";
}

// Local workflow lines for these steps, or null when a step needs the model.
function workflowLines(steps) {
  const lines = [];
  let typed = 0;
  for (const s of steps) {
    const a = s.action;
    if (["label", "box", "line", "move"].includes(a)) continue;
    if (a === "open") lines.push("open " + s.text);
    else if (a === "press") lines.push("press " + s.text);
    else if (a === "wait") lines.push("wait");
    else if (a === "click" && s.name && s.name.length <= 96)
      lines.push("click " + s.name.replace(/[{}]/g, ""));
    else if (a === "type" && ++typed === 1) lines.push("type {{text}}");
    else return null;
  }
  if (!lines.length || lines.length > maxSteps) return null;
  return lines;
}

// What to save for the last finished task.
function rememberPlan(task, name) {
  if (!task?.request || !Array.isArray(task.steps) || !task.steps.length)
    return null;
  const id = workflowName(name, task.request);
  const lines = workflowLines(task.steps);
  if (lines && id) {
    const text = task.steps.find((s) => s.action === "type")?.text;
    return { kind: "workflow", name: id, lines, example: text || "" };
  }
  return {
    kind: "command",
    say: (name || id.replaceAll("-", " ")).slice(0, 60),
    do: task.request.slice(0, 500),
  };
}
module.exports = { rememberRequest, workflowLines, workflowName, rememberPlan };
