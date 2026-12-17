const { WhisperGateway } = require("./vercel");
const { validModel } = require("./providers");

// NVIDIA's hosted API (build.nvidia.com) speaks OpenAI Chat Completions.
const base = "https://integrate.api.nvidia.com/v1";
// NVIDIA's code samples reject inline images whose base64 text is 180,000
// characters or more; larger ones must go through its assets API. Positions
// use 0 to 1000 on each axis, so a smaller screenshot keeps clicks accurate.
const imageLimit = 175000;
const steps = [
  [1280, 70],
  [1152, 62],
  [1024, 58],
  [896, 52],
  [768, 46],
  [640, 40],
];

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

// Re-encode a JPEG data URL until it fits NVIDIA's inline image limit.
// Returns the original when it already fits or no encoder is available.
function fitImage(url, limit = imageLimit, image = electronImage()) {
  if (typeof url !== "string") return url;
  const comma = url.indexOf(",");
  if (comma < 0 || url.length - comma - 1 <= limit || !image) return url;
  const source = image.createFromDataURL(url);
  const { width, height } = source.getSize();
  if (!width || !height) return url;
  let best = url;
  for (const [side, quality] of steps) {
    const scaled =
      width >= height
        ? source.resize({ width: Math.min(side, width), quality: "good" })
        : source.resize({ height: Math.min(side, height), quality: "good" });
    best =
      "data:image/jpeg;base64," + scaled.toJPEG(quality).toString("base64");
    if (best.length - 23 <= limit) return best;
  }
  return best;
}

// Nemotron vision models that can see the screen. NVIDIA's model list has no
// modality field, so match the published names.
const vision = /nemotron[^/]*(?:-vl|vl-|vision)|nemotron.*-vl$/i;

async function nvidiaModels(key, request = fetch) {
  if (!key) return [];
  const response = await request(base + "/models", {
    headers: { Authorization: "Bearer " + key },
    signal: AbortSignal.timeout(8000),
    redirect: "error",
  });
  if (!response.ok) throw Error("NVIDIA model list unavailable.");
  const data = (await response.json())?.data;
  if (!Array.isArray(data)) throw Error("NVIDIA model list unavailable.");
  const ids = new Set(
    data
      .map((m) => m?.id)
      .filter((id) => validModel("nvidia", id) && vision.test(id)),
  );
  return [...ids].sort((a, b) => a.localeCompare(b)).map((id) => ({ id }));
}

class Nvidia extends WhisperGateway {
  static stream = true;
  static label = "NVIDIA Nemotron";
  static endpoint = base + "/chat/completions";
  // Nemotron reads /no_think in the system prompt: answer without a long
  // reasoning pass, which keeps clicks quick.
  static system = "/no_think";

  constructor(key, options, request) {
    super(key, options, request);
    const frame = this.frame;
    if (typeof frame === "function")
      this.frame = async (...args) => fitImage(await frame(...args));
  }
  options() {
    return { ...super.options?.(), temperature: 0.2, max_tokens: 1024 };
  }
}

module.exports = { Nvidia, nvidiaModels, fitImage, imageLimit };
