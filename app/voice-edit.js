// Voice-edit the selection: "make it shorter", "make it more formal",
// "fix the grammar". Copies the selection, rewrites it with the local small
// model, shows a preview in the island reading view, and only replaces the
// text after the user approves. Puts the clipboard back afterwards.
// Same allowed-app rules as document summaries (browser, PDF reader,
// Notepad, Word, WordPad).
const { secretIn } = require("./commands");
const { readers } = require("./assistant/summarize");
const { localAsk } = require("./assistant/research");
const { clipboard } = require("electron");

const MODES = {
  shorter:
    "Make the following text shorter and more concise. Keep the meaning. Return only the rewritten text, no commentary, no quotes.",
  formal:
    "Rewrite the following text to be more formal and professional. Return only the rewritten text, no commentary, no quotes.",
  grammar:
    "Fix the grammar, spelling and punctuation in the following text. Do not change the meaning or tone. Return only the rewritten text, no commentary, no quotes.",
};

function modeFor(text) {
  const t = String(text || "").toLowerCase();
  if (/(make\s+)?(shorter|more\s+concise|condense)/.test(t)) return "shorter";
  if (/(make\s+)?(more\s+)?formal|professional/.test(t)) return "formal";
  if (/fix\s+(the\s+)?grammar|grammar|spelling|punctuation/.test(t))
    return "grammar";
  return null;
}

class VoiceEdit {
  constructor({
    userData,
    request = fetch,
    pressKeys,
    act,
    appFocused,
    tr,
    language,
    showPreview,
  }) {
    this.userData = userData;
    this.request = request;
    this.pressKeys = pressKeys; // (keys) => Promise, silent driver press (Ctrl+C)
    this.act = act; // (steps, localOnly) => Promise, goes through guard review
    this.appFocused = appFocused;
    this.tr = tr;
    this.language = language || "en";
    this.showPreview = showPreview; // (text) => void, show in island reading view
    this.pending = null; // { original, rewritten, mode }
  }

  baseUrl() {
    return process.env.SIDPILOT_SMALL_BASE_URL || "http://127.0.0.1:8092/v1";
  }
  model() {
    return process.env.SIDPILOT_SMALL_MODEL || "qwen3.5-2b";
  }

  // Detect a voice-edit request and return the mode, or null.
  detect(input) {
    return modeFor(input);
  }

  // Copy the current selection (Ctrl+C) silently via the driver, then read
  // the clipboard. Returns the selected text.
  async copySelection({ signal } = {}) {
    if (this.appFocused && this.appFocused()) {
      throw Error(this.tr("SidPilot won’t edit text in its own window."));
    }
    try {
      clipboard.writeText("");
    } catch {}
    await this.pressKeys("primary+c");
    signal?.throwIfAborted();
    // Wait briefly for the clipboard to populate.
    for (let i = 0; i < 20; i++) {
      signal?.throwIfAborted();
      await new Promise((r) => setTimeout(r, 150));
      let text = "";
      try {
        text = clipboard.readText();
      } catch {}
      if (text && text.trim()) return text.trim();
    }
    throw Error(this.tr("No text selected to edit."));
  }

  // Rewrite the text with the local small model.
  async rewrite(text, mode, signal) {
    const kind = secretIn(text);
    if (kind) throw Error(this.tr("SidPilot won’t rewrite {kind}.", { kind }));
    const system = MODES[mode];
    const cleaned = await localAsk({
      baseUrl: this.baseUrl(),
      model: this.model(),
      request: this.request,
    })(system, text, signal);
    const kind2 = secretIn(cleaned);
    if (kind2) throw Error(this.tr("SidPilot won’t show {kind2}.", { kind2 }));
    return cleaned;
  }

  // Start an edit: copy, rewrite, preview. Returns { original, rewritten }.
  async edit(input, { signal } = {}) {
    const mode = modeFor(input);
    if (!mode) throw Error(this.tr("I didn’t understand that edit request."));
    const original = await this.copySelection({ signal });
    const rewritten = await this.rewrite(original, mode, signal);
    this.pending = { original, rewritten, mode };
    this.showPreview && this.showPreview(rewritten);
    return { original, rewritten, mode };
  }

  // Approve: replace the selection with the rewritten text, restore clipboard.
  async approve({ signal } = {}) {
    if (!this.pending) throw Error(this.tr("No pending edit to approve."));
    const { rewritten, original } = this.pending;
    // Type the rewritten text through the normal approval path.
    await this.act([{ action: "type", text: rewritten }], true);
    signal?.throwIfAborted();
    // Restore the clipboard.
    try {
      clipboard.writeText(original);
    } catch {}
    this.pending = null;
    return this.tr("Replaced.");
  }

  // Cancel: drop pending, restore clipboard.
  cancel() {
    if (this.pending) {
      try {
        clipboard.writeText(this.pending.original);
      } catch {}
    }
    this.pending = null;
  }
}

module.exports = { VoiceEdit, MODES, modeFor };
