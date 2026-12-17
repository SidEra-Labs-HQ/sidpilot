// Instant push-to-talk on Windows: keeps windows-speech.ps1 (the speech
// recognizer built into Windows) loaded, opens the microphone only while
// the keys are held, and returns the words as soon as they are let go.
// Nothing is downloaded and no audio leaves the computer.
const path = require("node:path");
const { spawn } = require("node:child_process");

const script = path
  .join(__dirname, "windows-speech.ps1")
  .replace(/app\.asar([\\/])/, "app.asar.unpacked$1");

// Common slips of the recognizer in short commands.
function tidy(text) {
  return String(text || "")
    .replace(/\s+/g, " ")
    .replace(/\b(?:in|and an|an) (click|open|play|search|type)\b/gi, "and $1")
    .replace(/\bblue tooth\b/gi, "bluetooth")
    .replace(/\bwi[ -]fi\b/gi, "wifi")
    .replace(/\byou tube\b/gi, "youtube")
    .replace(/\bmister\b/gi, "mr")
    .trim();
}

// The first line of a helper reply, as an object, or null.
function message(line) {
  try {
    const m = JSON.parse(line);
    return m && typeof m === "object" ? m : null;
  } catch {
    return null;
  }
}

function start({
  apps = [],
  run = spawn,
  onPartial = () => {},
  platform = process.platform,
} = {}) {
  if (platform !== "win32") return null;
  // A fixed script with fixed arguments and no shell. Only "start", "stop",
  // "cancel", "quit" and the app names (as JSON) are ever written to it.
  const child = run(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-ExecutionPolicy",
      "Bypass",
      "-File",
      script,
    ],
    { stdio: ["pipe", "pipe", "ignore"], windowsHide: true },
  );
  let alive = true;
  let waiting = null; // resolves the words after "stop"
  let readyDone;
  const ready = new Promise((resolve) => (readyDone = resolve));
  const finish = (text) => {
    const w = waiting;
    waiting = null;
    if (w) {
      clearTimeout(w.timer);
      w.resolve(text);
    }
  };
  let buffer = "";
  child.stdout?.setEncoding?.("utf8");
  child.stdout?.on("data", (chunk) => {
    buffer += chunk;
    let at;
    while ((at = buffer.indexOf("\n")) >= 0) {
      const m = message(buffer.slice(0, at).trim());
      buffer = buffer.slice(at + 1);
      if (!m) continue;
      if (m.ready) readyDone(true);
      else if (typeof m.partial === "string") onPartial(tidy(m.partial));
      else if (typeof m.text === "string") finish(tidy(m.text));
      else if (typeof m.error === "string") finish("");
    }
  });
  const gone = () => {
    alive = false;
    readyDone(false);
    finish("");
  };
  child.once?.("error", gone);
  child.once?.("exit", gone);
  const write = (line) => {
    if (alive && child.stdin?.writable) child.stdin.write(line + "\n");
  };
  const names = [...new Set(apps)]
    .filter((n) => typeof n === "string" && n.length >= 2 && n.length <= 40)
    .slice(0, 300);
  write("apps " + JSON.stringify(names));
  return {
    ready,
    available: () => alive,
    // Keys down: open the microphone.
    listen() {
      finish("");
      write("start");
    },
    // Keys up: the words, or "" if nothing was heard.
    stop(timeoutMs = 3000) {
      finish("");
      if (!alive) return Promise.resolve("");
      return new Promise((resolve) => {
        waiting = {
          resolve,
          timer: setTimeout(() => {
            write("cancel");
            finish("");
          }, timeoutMs),
        };
        write("stop");
      });
    },
    cancel() {
      finish("");
      write("cancel");
    },
    dispose() {
      finish("");
      write("quit");
      alive = false;
      setTimeout(() => {
        if (!child.killed) child.kill?.();
      }, 1000).unref?.();
    },
  };
}

module.exports = { start, tidy, message, script };
