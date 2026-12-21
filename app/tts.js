// Spoken replies: short answers are read aloud with Windows' built-in speech
// (System.Speech via PowerShell). Off by default. Stop on Esc or push-to-talk.
const { spawn: spawnChildProcess } = require("node:child_process");

class TTS {
  constructor({ run = spawnChildProcess, platform = process.platform } = {}) {
    this.run = run;
    this.platform = platform;
    this.child = null;
    this.enabled = false;
    this.speaking = false;
  }

  // Start a persistent PowerShell host for System.Speech synthesis.
  start() {
    if (this.child) return;
    this.child = this.run(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        // Text arrives as data on stdin, one reply per line, and is never
        // part of the command. $input has no ReadLine(); Console.In does.
        "Add-Type -AssemblyName System.Speech;" +
          " $s = New-Object System.Speech.Synthesis.SpeechSynthesizer;" +
          " $r = [Console]::In;" +
          " while (($line = $r.ReadLine()) -ne $null) { $s.Speak($line) }",
      ],
      { stdio: ["pipe", "ignore", "ignore"] },
    );
    this.child.stdin.on("error", () => {});
    this.child.on("exit", () => {
      this.child = null;
      this.speaking = false;
    });
    this.child.on("error", () => {
      this.child = null;
    });
  }

  // Speak text if enabled. Only short answers should use this.
  speak(text) {
    const line = String(text ?? "")
      .replace(/[\u0000-\u001f\u007f]+/g, " ")
      .trim();
    if (!this.enabled || !line || this.platform !== "win32") return;
    this.start();
    if (!this.child) return;
    this.speaking = true;
    try {
      this.child.stdin.write(line + "\n");
    } catch {
      this.child = null;
      this.speaking = false;
    }
  }

  // Stop speaking immediately. Called on Esc or push-to-talk.
  stop() {
    this.speaking = false;
    if (this.child) {
      try {
        this.child.kill();
      } catch {}
      this.child = null;
    }
  }

  isSpeaking() {
    return this.speaking;
  }
}

const tts = new TTS();
module.exports = { tts, TTS };
