// Voice-edit the selection: "make this shorter", "make it more formal",
// "fix the grammar". Copies the selection, rewrites it with the local small
// model and shows the result in the island's reading view. Nothing changes in
// the document until the person presses Replace; Cancel drops it.
//
// Only in a browser, PDF reader or document editor (the same programs as
// document summaries). Replace types into the same window it copied from,
// never into SidPilot or a password box. The clipboard is put back right
// after the copy.
const { secretIn } = require("./commands");
const { readers } = require("./assistant/summarize");
const { localAsk } = require("./assistant/research");
const { assertNotPassword } = require("./focused-field");

const MODES = {
  shorter:
    "Make the following text shorter and more concise. Keep the meaning. Return only the rewritten text, no commentary, no quotes.",
  formal:
    "Rewrite the following text to be more formal and professional. Return only the rewritten text, no commentary, no quotes.",
  casual:
    "Rewrite the following text to sound friendlier and more casual. Keep the meaning. Return only the rewritten text, no commentary, no quotes.",
  longer:
    "Expand the following text with a little more detail. Keep the meaning and tone. Return only the rewritten text, no commentary, no quotes.",
  grammar:
    "Fix the grammar, spelling and punctuation in the following text. Do not change the meaning or tone. Return only the rewritten text, no commentary, no quotes.",
};

// The whole request must be an edit of "this", "it" or the selection, so
// "find professional cameras" or "spelling bee results" stay normal requests.
const SUBJECT = String.raw`(?:this|it|that|the (?:selection|selected text|text|paragraph|sentence))`;
const PATTERNS = [
  [
    "shorter",
    new RegExp(
      String.raw`^(?:make ${SUBJECT} (?:shorter|more concise|briefer)|(?:shorten|condense|tighten) ${SUBJECT})$`,
    ),
  ],
  [
    "formal",
    new RegExp(
      String.raw`^(?:make ${SUBJECT} (?:more )?(?:formal|professional)|(?:rewrite|reword) ${SUBJECT} (?:more )?(?:formally|professionally))$`,
    ),
  ],
  [
    "casual",
    new RegExp(
      String.raw`^make ${SUBJECT} (?:more )?(?:casual|friendly|friendlier)$`,
    ),
  ],
  [
    "longer",
    new RegExp(
      String.raw`^(?:make ${SUBJECT} (?:longer|more detailed)|expand ${SUBJECT})$`,
    ),
  ],
  [
    "grammar",
    new RegExp(
      String.raw`^(?:(?:fix|correct|check) (?:the )?(?:grammar|spelling|punctuation)(?: (?:in|of|on) ${SUBJECT})?|(?:fix|proofread|correct) ${SUBJECT})$`,
    ),
  ],
];

function modeFor(text) {
  const t = String(text || "")
    .toLowerCase()
    .replace(
      /^(?:please |hey sidpilot,? |sidpilot,? |can you |could you )+/,
      "",
    )
    .replace(/[\s.!?]+$/, "")
    .replace(/\s+/g, " ")
    .replace(/\s+please$/, "")
    .trim();
  for (const [mode, pattern] of PATTERNS) if (pattern.test(t)) return mode;
  return null;
}

class VoiceEdit {
  constructor({
    request = fetch,
    pressKeys, // (keys) => Promise | void
    act, // (steps, localOnly) => Promise
    appFocused, // () => true when a SidPilot window has focus
    frontProgram, // () => "notepad.exe"
    activeWindow, // () => the focused window's handle
    clipboard, // Electron clipboard
    tr = (s) => s,
    showPreview, // (text) => void
    endPreview = () => {},
    checkField = assertNotPassword,
    smallModel = {},
    wait = (ms) => new Promise((r) => setTimeout(r, ms)),
  }) {
    Object.assign(this, {
      request,
      pressKeys,
      act,
      appFocused,
      frontProgram,
      activeWindow,
      clipboard,
      tr,
      showPreview,
      endPreview,
      checkField,
      smallModel,
      wait,
    });
    this.pending = null; // { rewritten, window, program, mode }
  }

  baseUrl() {
    return (
      this.smallModel.baseUrl ||
      process.env.SIDPILOT_SMALL_BASE_URL ||
      "http://127.0.0.1:8092/v1"
    );
  }
  model() {
    return (
      this.smallModel.model || process.env.SIDPILOT_SMALL_MODEL || "qwen3.5-2b"
    );
  }

  detect(input) {
    return modeFor(input);
  }

  program() {
    return String(this.frontProgram?.() || "")
      .split(/[\\/]/)
      .pop()
      .toLowerCase();
  }

  // The window must be an allowed program, not SidPilot, and still the same.
  check(window, program, signal) {
    signal?.throwIfAborted();
    if (this.appFocused?.())
      throw Error(this.tr("SidPilot won’t edit text in its own window."));
    if (this.program() !== program || this.activeWindow?.() !== window)
      throw Error(this.tr("The window changed. Nothing was changed."));
  }

  // Ctrl+C in the front window, read the text, then put the clipboard back.
  async copySelection({ signal } = {}) {
    if (this.appFocused?.())
      throw Error(this.tr("SidPilot won’t edit text in its own window."));
    // Typed in SidPilot's bar, the document gets focus back a moment later.
    let program = this.program();
    for (let i = 0; i < 10 && !readers.has(program); i++) {
      signal?.throwIfAborted();
      await this.wait(200);
      program = this.program();
    }
    if (!readers.has(program))
      throw Error(
        this.tr(
          "Select text in a browser, PDF reader, Notepad or Word, then ask again.",
        ),
      );
    const window = this.activeWindow?.();
    const cb = this.clipboard;
    const image = cb
      .availableFormats()
      .some((f) => String(f).startsWith("image/"))
      ? cb.readImage()
      : null;
    const before = cb.readText();
    let text = "";
    try {
      cb.clear();
      this.check(window, program, signal);
      await this.pressKeys("primary+c");
      for (let i = 0; i < 20 && !text.trim(); i++) {
        signal?.throwIfAborted();
        await this.wait(150);
        text = cb.readText() || "";
      }
    } finally {
      if (image && !image.isEmpty()) cb.writeImage(image);
      else if (before) cb.writeText(before);
      else cb.clear();
    }
    if (!text.trim()) throw Error(this.tr("Select the text to edit first."));
    if (text.length > 6000)
      throw Error(this.tr("That selection is too long to rewrite."));
    return { text: text.trim(), window, program };
  }

  async rewrite(text, mode, signal) {
    const kind = secretIn(text);
    if (kind) throw Error(this.tr("SidPilot won’t rewrite {kind}.", { kind }));
    const cleaned = String(
      (await localAsk({
        baseUrl: this.baseUrl(),
        model: this.model(),
        request: this.request,
      })(MODES[mode], text, signal)) || "",
    )
      .trim()
      .replace(/^["“](.*)["”]$/s, "$1");
    if (!cleaned) throw Error(this.tr("The local model gave no rewrite."));
    const leaked = secretIn(cleaned);
    if (leaked)
      throw Error(this.tr("SidPilot won’t type {kind}.", { kind: leaked }));
    return cleaned;
  }

  // Copy, rewrite and preview. Nothing is typed here.
  async edit(input, { signal } = {}) {
    const mode = modeFor(input);
    if (!mode) throw Error(this.tr("I didn’t understand that edit request."));
    this.cancel();
    const { text, window, program } = await this.copySelection({ signal });
    const rewritten = await this.rewrite(text, mode, signal);
    signal?.throwIfAborted();
    this.pending = { rewritten, window, program, mode };
    this.showPreview?.(rewritten);
    return { original: text, rewritten, mode };
  }

  // The person pressed Replace: type over the selection in the same window.
  async approve({ signal } = {}) {
    const pending = this.pending;
    if (!pending) throw Error(this.tr("No edit is waiting."));
    this.pending = null;
    this.endPreview();
    this.check(pending.window, pending.program, signal);
    await this.checkField();
    this.check(pending.window, pending.program, signal);
    await this.act([{ action: "type", text: pending.rewritten }], true);
    return this.tr("Replaced.");
  }

  cancel() {
    if (!this.pending) return;
    this.pending = null;
    this.endPreview();
  }
}

module.exports = { VoiceEdit, MODES, modeFor };
