// Small personal touches from Settings: a name to call SidPilot by, and
// custom commands ("good morning" → "open gmail then open calendar").
// A custom command only rewrites the request; it runs with the usual reviews.
function cleanName(value) {
  const name = String(value || "")
    .replace(/[^\p{L}\p{N} '-]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
  return name.length >= 2 && name.length <= 20 ? name : "";
}
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// "Hey Jarvis, open notepad" → "open notepad".
function withoutName(input, name) {
  const clean = cleanName(name);
  if (!clean) return input;
  const pattern = new RegExp(
    "^\\s*(?:(?:hey|hi|ok|okay|yo)[ ,]+)?" + escape(clean) + "[\\s,:!.]+",
    "iu",
  );
  const rest = input.replace(pattern, "");
  return rest.trim() ? rest : input;
}

const phrase = (text) =>
  String(text || "")
    .toLowerCase()
    .replace(/[.!?,]+/g, " ")
    .replace(/\bplease\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();

function cleanCommands(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const item of list) {
    const say = String(item?.say || "")
      .trim()
      .slice(0, 60);
    const run = String(item?.do || "")
      .trim()
      .slice(0, 500);
    const key = phrase(say);
    if (!key || !run || seen.has(key) || phrase(run) === key) continue;
    seen.add(key);
    out.push({ say, do: run });
    if (out.length >= 30) break;
  }
  return out;
}

// The request a custom command stands for, or null. Never expands twice.
function customCommand(input, commands) {
  const key = phrase(input);
  if (!key) return null;
  return cleanCommands(commands).find((c) => phrase(c.say) === key)?.do || null;
}
module.exports = { cleanName, withoutName, cleanCommands, customCommand };
