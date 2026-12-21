// Dictation mode: a separate hotkey records speech, transcribes it with
// local Whisper, cleans it up with the local small model (filler words,
// punctuation, custom vocabulary), and types it into the focused text field.
// Uses the existing typing path with its focus and secret checks. Never types
// into SidPilot's own windows or a password field. Off by default.
const { transcribe } = require("./local-services");
const { secretIn } = require("./commands");
const { assertNotPassword } = require("./focused-field");

const WHISPER_TIMEOUT = 30000;

class Dictation {
  constructor({
    userData,
    request = fetch,
    act,
    appFocused,
    tr,
    language,
    vocabulary = {},
    checkField = assertNotPassword,
    smallModel = {},
  }) {
    this.smallModel = smallModel;
    this.userData = userData;
    this.request = request;
    this.act = act;
    this.appFocused = appFocused;
    this.tr = tr;
    this.language = language || "en";
    this.parts = [];
    this.recording = false;
    this.controller = null;
    this.vocabulary = cleanVocabulary(vocabulary);
    this.checkField = checkField;
  }

  // Start recording microphone audio. Called when the dictation hotkey goes down.
  start() {
    if (this.recording) return;
    this.recording = true;
    this.parts = [];
    this.controller = new AbortController();
  }

  // Push a 20 ms PCM16 block from the renderer. Returns true while recording.
  push(bytes) {
    if (!this.recording) return false;
    this.parts.push(Buffer.from(bytes));
    return true;
  }

  // Stop recording, transcribe, clean up, and type. Called on hotkey up.
  async stop() {
    if (!this.recording) return;
    this.recording = false;
    const controller = this.controller;
    this.controller = null;
    if (!controller || controller.signal.aborted) return;

    const audio = this.parts.length
      ? wave(Buffer.concat(this.parts), 24000)
      : null;
    this.parts = [];
    if (!audio) return;

    // Never type into SidPilot's own windows.
    if (this.appFocused && this.appFocused()) return;

    // Transcribe with local Whisper.
    let text;
    try {
      text = await transcribe(
        audio,
        this.request,
        controller.signal,
        this.language,
        this.tr,
      );
    } catch (e) {
      if (controller.signal.aborted) return;
      throw e;
    }
    if (!text) return;

    // Clean up with the local small model: remove filler words, add
    // punctuation, apply custom vocabulary.
    const cleaned = replaceWords(
      await this.cleanup(text, controller.signal),
      this.vocabulary,
    );
    if (!cleaned || controller.signal.aborted) return;

    // Never type secrets.
    const kind = secretIn(cleaned);
    if (kind) throw Error(this.tr("SidPilot won’t type {kind}.", { kind }));

    // Never type into SidPilot's own windows or a password box. Both are
    // checked again right before typing, after the model's wait.
    if (this.appFocused && this.appFocused()) return;
    await this.checkField();
    if (controller.signal.aborted || this.appFocused?.()) return;
    // The typing path binds the focused window and validates the text.
    await this.act([{ action: "type", text: cleaned }], true);
  }

  cancel() {
    this.recording = false;
    this.parts = [];
    if (this.controller && !this.controller.signal.aborted) {
      this.controller.abort();
    }
    this.controller = null;
  }

  async cleanup(text, signal) {
    const baseUrl =
      this.smallModel.baseUrl ||
      process.env.SIDPILOT_SMALL_BASE_URL ||
      "http://127.0.0.1:8092/v1";
    const model =
      this.smallModel.model || process.env.SIDPILOT_SMALL_MODEL || "qwen3.5-2b";
    const vocab = this.vocabulary || {};
    const vocabHint =
      Object.entries(vocab).length > 0
        ? "\nCustom replacements: " +
          JSON.stringify(vocab) +
          "\nApply these replacements before anything else."
        : "";
    const system =
      "You clean up dictated speech for typing into a text field. " +
      "Remove filler words (um, uh, like, you know, actually, basically), " +
      "fix capitalization, and add appropriate punctuation (periods, commas, " +
      "question marks). Do not add any commentary. Return only the cleaned text." +
      vocabHint;
    try {
      const response = await this.request(baseUrl + "/chat/completions", {
        method: "POST",
        redirect: "error",
        signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model,
          temperature: 0.2,
          max_tokens: 500,
          chat_template_kwargs: { enable_thinking: false },
          messages: [
            { role: "system", content: system },
            { role: "user", content: text },
          ],
        }),
      });
      if (!response.ok) return text;
      const data = await response.json();
      const cleaned = String(data?.choices?.[0]?.message?.content || "").trim();
      return cleaned || text;
    } catch {
      // If the small model isn't available, type the raw transcript.
      return text;
    }
  }
}

// Settings keep replacements as {"heard": "typed"}. Only short strings count.
function cleanVocabulary(value) {
  const out = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return out;
  for (const [from, to] of Object.entries(value).slice(0, 200))
    if (
      typeof to === "string" &&
      from.trim() &&
      from.length <= 60 &&
      to.length <= 120
    )
      out[from.trim()] = to;
  return out;
}

// Applied after the model's cleanup too, so a replacement holds even when
// the small model ignores it. Whole words only, any case.
function replaceWords(text, vocabulary) {
  let out = String(text ?? "");
  for (const [from, to] of Object.entries(vocabulary || {})) {
    const escaped = from.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    out = out.replace(
      new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, "giu"),
      () => to,
    );
  }
  return out;
}

function wave(data, rate = 24000) {
  const h = Buffer.alloc(44);
  h.write("RIFF");
  h.writeUInt32LE(data.length + 36, 4);
  h.write("WAVEfmt ", 8);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write("data", 36);
  h.writeUInt32LE(data.length, 40);
  return "data:audio/wav;base64," + Buffer.concat([data]).toString("base64");
}

module.exports = { Dictation, replaceWords, cleanVocabulary };
