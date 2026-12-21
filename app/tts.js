// Spoken replies: short answers are read aloud with Windows' built-in speech
// (System.Speech via PowerShell). Off by default. Stop on Esc or push-to-talk.
const { spawn: spawnChildProcess } = require("node:child_process");

class TTS {
  constructor({ run = spawnChildProcess } = {}) {
    this.run = run;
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
        "Add-Type -AssemblyName System.Speech;" +
          " $s = New-Object System.Speech.Synthesis.SpeechSynthesizer;" +
          " while(($line = $input.ReadLine()) -ne $null) { $s.Speak($line) }",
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
    if (!this.enabled || !text || !text.trim()) return;
    this.start();
    this.speaking = true;
    try {
      this.child.stdin.write(text.trim() + "\n");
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
