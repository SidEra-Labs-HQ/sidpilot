const ChatCompletions = require("./chat-completions");
const { ready, transcribe } = require("./local-services");
const { normalizeBaseUrl } = require("./gateway-url");
const { validModel, hasCapability } = require("./providers");

const base = "https://ai-gateway.vercel.sh/v1";
async function gatewayModels(request = fetch) {
  const response = await request(base + "/models", {
    signal: AbortSignal.timeout(8000),
    redirect: "error",
  });
  if (!response.ok) throw Error("Vercel AI Gateway model list unavailable.");
  const { data } = await response.json();
  return data
    .filter(
      (m) =>
        validModel("vercel", m?.id) &&
        m.type === "language" &&
        hasCapability(m.modalities?.input, "image") &&
        hasCapability(m.modalities?.output, "text") &&
        (m.supported_parameters == null
          ? hasCapability(m.tags, "tool-use")
          : hasCapability(m.supported_parameters, "tools")) &&
        !/(?:-|:|\/)batch$/.test(m.id),
    )
    .map(({ id }) => ({ id }))
    .sort((a, b) => a.id.localeCompare(b.id));
}

class WhisperGateway extends ChatCompletions {
  static rate = 16000;

  constructor(...args) {
    super(...args);
    this.speech.useLocalTranscription(
      (audio, signal) =>
        transcribe(audio, this.request, signal, this.language, this.tr),
      this.partial && ((text) => this.partial(text)),
    );
  }
  voiceReady() {
    return ready("whisper", this.request);
  }
}
class Vercel extends WhisperGateway {
  static stream = true;
  static label = "Vercel AI Gateway";
  static endpoint = base + "/chat/completions";
}

function loopback(url) {
  try {
    const host = new URL(url).hostname.replace(/^\[|\]$/g, "");
    return (
      host === "localhost" ||
      host.endsWith(".localhost") ||
      host === "::1" ||
      /^127\./.test(host)
    );
  } catch {
    return false;
  }
}

function electronImage() {
  // Outside Electron (the CLI and tests) require("electron") resolves to the
  // npm launcher, which can start downloading Electron. Never touch it there.
  if (!process.versions.electron) return null;
  try {
    return require("electron").nativeImage || null;
  } catch {
    return null;
  }
}

// A CPU vision model spends most of each step reading the screenshot, and the
// cost grows with its area. Positions use 0 to 1000 on each axis, so a smaller
// image still maps to the same screen pixels. 0 keeps the full image.
// 768 kept every click on target in our CPU test and cut each step by about
// a third compared with 1024; 640 started to miss.
const localImageSide = 768;
function localSide(env = process.env) {
  const raw = String(env.SIDPILOT_LOCAL_IMAGE_SIDE ?? "").trim();
  if (!raw) return localImageSide;
  const side = Number(raw);
  if (side === 0) return 0;
  return Number.isInteger(side) && side >= 256 && side <= 4096
    ? side
    : localImageSide;
}

// Extra working rules for a small model on this computer. They favor steps
// that rarely miss (keyboard shortcuts, the control list) over guessing
// positions from a downscaled screenshot.
const localGuide = `Work method for this computer:
- Read the user's request and the screenshot, then act. Do not explain.
- Websites: press primary+l, type the full address, press enter. New tab: primary+t. Close tab: primary+w. Next tab: primary+tab. Find on page: primary+f.
- Apps: use open with the app name. Text fields: click the field once, then type.
- If a control list is given, click the center x,y of the matching control from that list instead of estimating from the image.
- Send 1 to 4 steps per call, then check the new screenshot.
- If nothing changed, try a different way. Never repeat the same step.
- When every part is done, reply with one short line and no tool call.`;

// A runaway reply on a CPU can take minutes. A full batch of actions fits
// well within this. A cut-off reply is rejected, never run.
const localReplyTokens = 768;
function localMaxTokens(env = process.env) {
  const raw = String(env.SIDPILOT_LOCAL_MAX_TOKENS ?? "").trim();
  const n = Number(raw);
  return raw && Number.isInteger(n) && n >= 256 && n <= 32768
    ? n
    : localReplyTokens;
}

// Shrink a screenshot data URL so its longest side is at most `side`.
// Returns the original when it is already small enough, the encoder is
// missing or the image cannot be read.
function shrinkImage(url, side, image = electronImage()) {
  if (!side || typeof url !== "string" || !url.startsWith("data:image/"))
    return url;
  if (!image) return url;
  try {
    const source = image.createFromDataURL(url);
    const { width, height } = source.getSize();
    if (!width || !height || Math.max(width, height) <= side) return url;
    const scaled =
      width >= height
        ? source.resize({ width: side, quality: "good" })
        : source.resize({ height: side, quality: "good" });
    if (scaled.isEmpty?.()) return url;
    return "data:image/jpeg;base64," + scaled.toJPEG(80).toString("base64");
  } catch {
    return url;
  }
}

class CustomGateway extends WhisperGateway {
  static label = "Custom gateway";

  constructor(key, options, request) {
    super(key, options, request);
    this.endpoint = normalizeBaseUrl(options.baseUrl) + "/chat/completions";
    // A model on this computer may run on the CPU and take minutes per reply.
    if (loopback(this.endpoint)) {
      this.timeout = 300000;
      // llama.cpp, vLLM and similar servers pass this to Qwen-style chat
      // templates, which otherwise write a long hidden reasoning pass before
      // every action. On a CPU that is the difference between about a second
      // and several minutes. Set SIDPILOT_LOCAL_THINKING=1 to leave it on.
      this.noThinking = process.env.SIDPILOT_LOCAL_THINKING !== "1";
      this.imageSide = localSide();
      this.system = localGuide;
      // A thinking pass needs room, so only cap replies without one.
      if (this.noThinking) this.maxTokens = localMaxTokens();
    }
  }
  // Only the copy sent to the model is smaller. Control checks still see the
  // full frame.
  modelImage(url) {
    return this.imageSide
      ? shrinkImage(url, this.imageSide, this.imageEncoder ?? electronImage())
      : url;
  }
  options() {
    return {
      ...super.options?.(),
      ...(this.noThinking
        ? { chat_template_kwargs: { enable_thinking: false } }
        : {}),
      ...(this.maxTokens ? { max_tokens: this.maxTokens } : {}),
    };
  }
}

module.exports = {
  Vercel,
  CustomGateway,
  WhisperGateway,
  gatewayModels,
  shrinkImage,
  localSide,
  localMaxTokens,
};
