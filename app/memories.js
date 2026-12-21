// Local user memory: facts the person tells SidPilot ("my editor is VS Code")
// stored in memories.json in the user data directory. Memories are added to
// the model prompt. In local-only mode they never go to a cloud provider;
// with a cloud provider they are only sent when shareMemories is enabled.
// Never store anything that looks like a secret: reuse secretIn from commands.
const fs = require("node:fs");
const path = require("node:path");
const { secretIn } = require("./commands");

const FILENAME = "memories.json";
const MAX_MEMORY = 500;
const MAX_MEMORIES = 100;

function memoriesPath(userData) {
  return path.join(userData, FILENAME);
}

function load(userData, read = fs.readFileSync) {
  try {
    const data = JSON.parse(read(memoriesPath(userData), "utf8"));
    if (data && typeof data === "object" && Array.isArray(data.memories)) {
      return {
        enabled: data.enabled !== false,
        memories: data.memories
          .filter(
            (m) => m && typeof m.text === "string" && typeof m.id === "string",
          )
          .map((m) => ({
            id: m.id,
            text: m.text,
            createdAt: m.createdAt || 0,
          })),
      };
    }
  } catch {
    // No file or invalid JSON: start fresh.
  }
  return { enabled: true, memories: [] };
}

function save(userData, data, write = fs.writeFileSync) {
  write(memoriesPath(userData), JSON.stringify(data, null, 2), "utf8");
}

function add(userData, text, { now = () => Date.now() } = {}) {
  const data = load(userData);
  const kind = secretIn(text);
  if (kind) throw Error(`SidPilot won’t remember ${kind}.`);
  if (!text || !text.trim()) throw Error("Memory cannot be empty.");
  if (text.length > MAX_MEMORY) throw Error("Memory is too long.");
  const at = now();
  // Two memories saved in the same millisecond still get their own id.
  let id = String(at);
  for (let i = 2; data.memories.some((m) => m.id === id); i++)
    id = at + "-" + i;
  const memory = { id, text: text.trim(), createdAt: at };
  data.memories.push(memory);
  if (data.memories.length > MAX_MEMORIES) data.memories.shift();
  save(userData, data);
  return memory;
}

function edit(userData, id, text, { now = () => Date.now() } = {}) {
  const data = load(userData);
  const kind = secretIn(text);
  if (kind) throw Error(`SidPilot won’t remember ${kind}.`);
  if (!text || !text.trim()) throw Error("Memory cannot be empty.");
  if (text.length > MAX_MEMORY) throw Error("Memory is too long.");
  const memory = data.memories.find((m) => m.id === id);
  if (!memory) throw Error("Memory not found.");
  memory.text = text.trim();
  memory.createdAt = now();
  save(userData, data);
  return memory;
}

function remove(userData, id) {
  const data = load(userData);
  const before = data.memories.length;
  data.memories = data.memories.filter((m) => m.id !== id);
  if (data.memories.length === before) throw Error("Memory not found.");
  save(userData, data);
  return true;
}

function toggle(userData, enabled) {
  const data = load(userData);
  data.enabled = enabled === true;
  save(userData, data);
  return data.enabled;
}

// Spoken or typed memory commands. "remember to …" and anything with a time
// stays a reminder.
const TIME =
  /\b(?:at \d|in \d+ ?(?:sec|min|hour|day)|in an? (?:minute|hour)|tomorrow|tonight|today|this (?:morning|afternoon|evening)|on (?:mon|tue|wed|thu|fri|sat|sun))/i;
function memoryCommand(input) {
  const t = String(input || "")
    .trim()
    .replace(/[\s.!]+$/, "")
    .replace(/^(?:please |hey sidpilot,? |sidpilot,? )+/i, "");
  if (
    /^(?:what do you (?:remember|know) about me|what do you remember|show (?:me )?my memories|list my memories|what have you remembered)\??$/i.test(
      t,
    )
  )
    return { kind: "list" };
  let m = /^(?:remember|note|keep in mind) that (.{3,})$/i.exec(t);
  if (!m)
    m =
      /^(?:remember|keep in mind) ((?:my|i'm|i am|i|i've|i prefer|i like|i use) .{2,})$/i.exec(
        t,
      );
  if (m && !TIME.test(m[1])) return { kind: "add", text: m[1].trim() };
  m = /^forget (?:that |about )?(.{2,})$/i.exec(t);
  if (m && !/^(?:it|everything|all)$/i.test(m[1]))
    return { kind: "forget", text: m[1].trim() };
  return null;
}

// Removes saved memories that contain the phrase. Returns how many.
function forget(userData, phrase) {
  const data = load(userData);
  const words = String(phrase).toLowerCase();
  const keep = data.memories.filter(
    (m) => !m.text.toLowerCase().includes(words),
  );
  const removed = data.memories.length - keep.length;
  if (removed) {
    data.memories = keep;
    save(userData, data);
  }
  return removed;
}

// The texts to add to a model prompt: none when memory is off.
function promptMemories(userData) {
  const data = load(userData);
  return data.enabled ? data.memories.map((m) => m.text) : [];
}

module.exports = {
  memoryCommand,
  forget,
  promptMemories,
  load,
  save,
  add,
  edit,
  remove,
  toggle,
  MAX_MEMORY,
  MAX_MEMORIES,
};
