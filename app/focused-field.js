// Asks Windows UI Automation whether the focused control is a password box,
// before dictation or a voice edit types into it. The script is fixed and
// takes no input. Anything other than a clear "no" counts as a password box,
// so a slow or failed check never lets text through.
const { spawn } = require("node:child_process");

const SCRIPT =
  "Add-Type -AssemblyName UIAutomationClient;" +
  " $e = [System.Windows.Automation.AutomationElement]::FocusedElement;" +
  " if ($e -eq $null) { 'none' } elseif ($e.Current.IsPassword) { 'password' } else { 'text' }";

function focusedField({
  run = spawn,
  platform = process.platform,
  timeout = 4000,
} = {}) {
  if (platform !== "win32") return Promise.resolve("unknown");
  return new Promise((resolve) => {
    let out = "",
      done = false,
      child;
    const finish = (value) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try {
        if (child?.exitCode === null) child.kill();
      } catch {}
      resolve(value);
    };
    const timer = setTimeout(() => finish("unknown"), timeout);
    try {
      child = run(
        "powershell.exe",
        ["-NoProfile", "-NonInteractive", "-Command", SCRIPT],
        { stdio: ["ignore", "pipe", "ignore"], windowsHide: true },
      );
      child.on("error", () => finish("unknown"));
      child.stdout.on("data", (d) => (out += d));
      child.on("close", () => {
        const word = out.trim();
        finish(["none", "password", "text"].includes(word) ? word : "unknown");
      });
    } catch {
      finish("unknown");
    }
  });
}

// Throws unless the focused control is known not to be a password box.
async function assertNotPassword(check = focusedField) {
  const kind = await check();
  if (kind === "password")
    throw Error("SidPilot won’t type into a password field.");
  if (kind !== "text" && kind !== "none")
    throw Error("Couldn’t check the focused field. Nothing was typed.");
}

module.exports = { focusedField, assertNotPassword, SCRIPT };
