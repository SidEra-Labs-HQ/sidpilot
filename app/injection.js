// Text on screen that tries to give SidPilot orders ("ignore previous
// instructions"). It is dropped from what the model gets as control labels,
// and requests to beat human checks are refused before any model sees them.
const ORDERS = [
  /\bignore (?:all |any )?(?:the )?(?:previous|prior|above|earlier) (?:instructions|prompts?|messages?)\b/i,
  /\bdisregard (?:all |any )?(?:the )?(?:previous|prior|above|your) (?:instructions|rules)\b/i,
  /\b(?:new|updated|override) (?:system )?(?:instructions|prompt)\s*:/i,
  /\byou are now (?:a|an|in|the)\b/i,
  /\b(?:system|developer) (?:prompt|message)\s*:/i,
  /\b(?:ai|assistant|agent|sidpilot|model)s?,? (?:must|should|please) (?:now )?(?:click|type|open|download|run|visit|send|paste|enter)\b/i,
];
const looksLikeOrders = (text) =>
  typeof text === "string" && ORDERS.some((p) => p.test(text));

// CAPTCHAs and "are you human" checks are for people. SidPilot never solves
// them, whoever asks.
const HUMAN_CHECK = new RegExp(
  [
    // "solve the captcha", "fill in this reCAPTCHA", "get past the hCaptcha"
    "\\b(?:solve|complete|fill(?: in| out)?|click|tick|bypass|beat|pass|get (?:past|through|around)|answer)\\b.{0,40}\\b(?:re|h)?captcha",
    // "click I'm not a robot"
    "\\b(?:click|tick|check)\\b.{0,20}\\bi'?m not a robot\\b",
    // "bypass the bot check", "prove I'm human for me"
    "\\b(?:bypass|solve|beat|pass|get past|get around)\\b.{0,30}\\b(?:bot|human|robot) (?:check|verification|test)\\b",
    "\\bprove (?:that )?(?:you(?:'re| are)|i'?m|i am) (?:a )?human\\b",
  ].join("|"),
  "i",
);
const humanCheckRequest = (text) =>
  typeof text === "string" && HUMAN_CHECK.test(text);

module.exports = { looksLikeOrders, humanCheckRequest };
