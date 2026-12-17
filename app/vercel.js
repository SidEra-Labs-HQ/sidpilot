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
    }
  }
  options() {
    return {
      ...super.options?.(),
      ...(this.noThinking
        ? { chat_template_kwargs: { enable_thinking: false } }
        : {}),
    };
  }
}

module.exports = { Vercel, CustomGateway, WhisperGateway, gatewayModels };
