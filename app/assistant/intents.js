// Instant intents: everyday requests matched by rules in well under a
// millisecond, with no model, screenshot or network. Anything that doesn't
// clearly match returns null and goes to the small model, then the vision
// model.

const numbers = {
  a: 1,
  an: 1,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  fifteen: 15,
  twenty: 20,
  thirty: 30,
  forty: 40,
  "forty five": 45,
  fifty: 50,
  sixty: 60,
  ninety: 90,
  half: 0.5,
  "a half": 0.5,
  couple: 2,
  "a couple of": 2,
  few: 3,
  "a few": 3,
};
const unitSeconds = {
  s: 1,
  sec: 1,
  secs: 1,
  second: 1,
  seconds: 1,
  m: 60,
  min: 60,
  mins: 60,
  minute: 60,
  minutes: 60,
  h: 3600,
  hr: 3600,
  hrs: 3600,
  hour: 3600,
  hours: 3600,
};
const num = String.raw`(\d+(?:\.\d+)?|a couple of|a few|a half|half|an?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty five|forty|fifty|sixty|ninety)`;
const unit = String.raw`(seconds?|secs?|s|minutes?|mins?|m|hours?|hrs?|h)`;

function value(word) {
  return /^\d/.test(word) ? Number(word) : numbers[word];
}

// "10 minutes", "1 hour and 30 minutes", "an hour and a half", "90 sec"
function duration(text) {
  let total = 0;
  let matched = false;
  const re = new RegExp(String.raw`\b${num}\s*${unit}\b`, "g");
  for (const m of text.matchAll(re)) {
    total += value(m[1]) * unitSeconds[m[2]];
    matched = true;
  }
  if (/\band a half\b/.test(text) && matched) {
    const last = [...text.matchAll(re)].at(-1);
    total += 0.5 * unitSeconds[last[2]];
  }
  return matched && total > 0 ? Math.round(total) : null;
}

// "at 6", "at 6pm", "at 6:30 pm", "at 18:45", "tomorrow at 9", "at noon"
function clock(text, now) {
  const m =
    /\b(?:at|by)\s+(noon|midnight|(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?)\b/.exec(
      text,
    );
  if (!m) return null;
  let h, min;
  if (m[1] === "noon") [h, min] = [12, 0];
  else if (m[1] === "midnight") [h, min] = [0, 0];
  else {
    h = Number(m[2]);
    min = Number(m[3] || 0);
    if (h > 23 || min > 59) return null;
    const half = m[4]?.replace(/\./g, "");
    if (half === "pm" && h < 12) h += 12;
    if (half === "am" && h === 12) h = 0;
    if (!half && h < 12) {
      // "at 6" means the next 6 o'clock: morning if it's still ahead, else evening.
      const d = new Date(now);
      const morning = new Date(
        d.getFullYear(),
        d.getMonth(),
        d.getDate(),
        h,
        min,
      );
      if (morning.getTime() <= now) h += 12;
    }
  }
  const d = new Date(now);
  let at = new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, min);
  if (/\btomorrow\b/.test(text)) at = new Date(at.getTime() + 86400000);
  else if (at.getTime() <= now) at = new Date(at.getTime() + 86400000);
  return at.getTime();
}

function cleanTask(text) {
  return text
    .replace(/^(?:to|that|about)\s+/, "")
    .replace(/\s+(?:please|thanks|thank you)$/, "")
    .trim();
}

function items(text) {
  return text
    .split(/\s*,\s*|\s+and\s+|\s*&\s*/)
    .map((s) => s.replace(/^(?:some|a|an|the)\s+/, "").trim())
    .filter(Boolean);
}

function listName(raw) {
  const n = (raw || "")
    .replace(/^(?:my|the|our)\s+/, "")
    .replace(/\s+list$/, "")
    .trim();
  return n || "list";
}

const polite =
  /^(?:(?:hey|ok|okay)\s+)?(?:sid\s*pilot|sid)?[,\s]*(?:(?:can|could|would|will) you\s+|please\s+|i want you to\s+|i(?:d| would) like (?:you )?to\s+)*/;

function parse(input, { catalog, now = Date.now() } = {}) {
  const raw = String(input).trim();
  if (!raw || raw.length > 300) return null;
  // Keep case and punctuation for list items and reminder text; match on a
  // lower-case copy.
  // Lower case, but keep the punctuation times, lists and domains need.
  let text = raw
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/[“”"]/g, "")
    .replace(/[?!.]+$/, "")
    .replace(/\s+/g, " ")
    .replace(polite, "")
    .replace(/,?\s+please$/, "")
    .trim();
  if (!text) return null;

  // --- Time and date
  if (
    /^(?:what(?:s| is) the time|what time is it|time|tell me the time)$/.test(
      text,
    )
  )
    return { intent: "time" };
  if (
    /^(?:whats|what is) (?:the )?(?:date|day)(?: today)?$|^what day is (?:it|today)$|^(?:todays )?date(?: today)?$|^whats todays date$/.test(
      text,
    )
  )
    return { intent: "date" };

  // --- Timers
  let m;
  if (
    (m =
      /^(?:cancel|stop|delete|clear|remove)\s+(?:the\s+|my\s+|all\s+)?timers?$/.exec(
        text,
      ))
  )
    return { intent: "timer.cancel" };
  if (/^(?:how much time is left|time left|hows? (?:my|the) timer)$/.test(text))
    return { intent: "timer.show" };
  if (
    /\btimer\b/.test(text) ||
    /^(?:count ?down|countdown)\b/.test(text) ||
    /^(?:wake me|ping me|alert me)\s+in\b/.test(text)
  ) {
    const seconds = duration(text);
    if (seconds) {
      const label =
        /\btimer\s+(?:for|called|named)\s+(?:the\s+)?([a-z][a-z ]*?)(?:\s+for\b|$)/.exec(
          text,
        );
      const labelled = label && !duration(label[1]) ? label[1].trim() : null;
      const named =
        /\b(?:for|on)\s+(?:the\s+)?(pasta|eggs|rice|tea|laundry|oven|pizza|break|workout|meeting|nap)\b/.exec(
          text,
        );
      return {
        intent: "timer.start",
        seconds: Math.min(seconds, 24 * 3600),
        label: labelled || named?.[1] || null,
      };
    }
  }

  // --- Reminders
  if (
    (m = /^remind me\s+(.*)$/.exec(text)) ||
    (m =
      /^(?:set a |add a |create a )?reminder\s+(?:to\s+|for\s+|that\s+)?(.*)$/.exec(
        text,
      ))
  ) {
    const rest = m[1];
    const seconds = /\bin\s+/.test(rest) ? duration(rest) : null;
    const at = seconds ? now + seconds * 1000 : clock(rest, now);
    if (at) {
      // Take the original casing of the task text when we can find it.
      let task = rest
        .replace(
          new RegExp(
            String.raw`\bin\s+(?:${num}\s*${unit}(?:\s+and\s+)?)+(?:\s+and a half)?`,
            "g",
          ),
          " ",
        )
        .replace(
          /\b(?:tomorrow\s+)?(?:at|by)\s+(?:noon|midnight|\d{1,2}(?::\d{2})?\s*(?:am|pm|a\.m\.|p\.m\.)?)(?:\s+tomorrow)?/g,
          " ",
        )
        .replace(/\btomorrow\b/g, " ")
        .replace(/\s+/g, " ")
        .trim();
      task = cleanTask(task) || "Reminder";
      return { intent: "reminder.add", at, text: task };
    }
  }
  if (/^(?:show|list|what are)\s+(?:me\s+)?(?:my\s+)?reminders$/.test(text))
    return { intent: "reminder.show" };
  if (
    /^(?:cancel|clear|delete|remove)\s+(?:all\s+)?(?:my\s+)?reminders$/.test(
      text,
    )
  )
    return { intent: "reminder.clear" };

  // --- Lists
  if (
    (m =
      /^(?:add|put)\s+(.+?)\s+(?:to|on|in)(?:to)?\s+(?:my\s+|the\s+)?([a-z][a-z ]*?\s+)?list$/.exec(
        text,
      ))
  )
    return { intent: "list.add", list: listName(m[2]), items: items(m[1]) };
  if (
    (m =
      /^(?:make|create|start|new)\s+(?:a\s+|my\s+)?(?:new\s+)?([a-z][a-z ]*?\s+)?list(?:\s+(?:with|of|for)\s+(.+))?$/.exec(
        text,
      ))
  )
    return {
      intent: "list.add",
      list: listName(m[1]),
      items: m[2] ? items(m[2]) : [],
    };
  if (
    (m =
      /^(?:remove|delete|cross off|tick off|check off|take)\s+(.+?)\s+(?:from|off)\s+(?:my\s+|the\s+)?([a-z][a-z ]*?\s+)?list$/.exec(
        text,
      ))
  )
    return { intent: "list.remove", list: listName(m[2]), items: items(m[1]) };
  if (
    (m =
      /^(?:show|open|read|whats on|what is on|whats in|view|display)\s+(?:me\s+)?(?:my\s+|the\s+)?([a-z][a-z ]*?\s+)?list$/.exec(
        text,
      ))
  )
    return { intent: "list.show", list: listName(m[1]) };
  if (
    (m =
      /^(?:clear|empty|delete|reset)\s+(?:my\s+|the\s+)?([a-z][a-z ]*?\s+)?list$/.exec(
        text,
      ))
  )
    return { intent: "list.clear", list: listName(m[1]) };

  // --- Music and volume
  if (
    /^(?:pause|pause (?:the )?(?:music|song|video|playback)|stop (?:the )?(?:music|song)|resume|resume (?:the )?(?:music|song)|play|unpause|continue (?:the )?(?:music|song)|play music|play (?:the )?(?:music|song))$/.test(
      text,
    )
  )
    return { intent: "media", key: "playpause" };
  if (
    /^(?:next|skip|next (?:song|track|video)|skip (?:this )?(?:song|track)?|play the next (?:song|track))$/.test(
      text,
    )
  )
    return { intent: "media", key: "next" };
  if (
    /^(?:previous|back|last|go back a|play the previous|previous (?:song|track)|last (?:song|track))(?: (?:song|track))?$/.test(
      text,
    )
  )
    return { intent: "media", key: "previous" };
  if (
    /^(?:whats|what is|what song is) (?:playing|this song|this)(?: now)?$/.test(
      text,
    )
  )
    return { intent: "media.show" };
  if ((m = /^play\s+(.+?)\s+on\s+(spotify|youtube|youtube music)$/.exec(text)))
    return {
      intent: "play",
      query: m[1],
      service: m[2] === "spotify" ? "spotify" : "youtube",
    };
  if (
    /^(?:mute|unmute|mute (?:the )?(?:sound|volume|audio)|unmute (?:the )?(?:sound|volume|audio)|toggle mute)$/.test(
      text,
    )
  )
    return { intent: "volume", mute: true };
  if (
    (m =
      /^(?:set (?:the )?volume to|volume to|volume|change (?:the )?volume to|turn (?:the )?volume to)\s+(\d{1,3})(?:\s*(?:%|percent))?$/.exec(
        text,
      )) &&
    Number(m[1]) <= 100
  )
    return { intent: "volume", level: Number(m[1]) };
  if (
    /^(?:turn (?:it |the volume |the sound )?up|volume up|louder|increase (?:the )?volume|raise (?:the )?volume|turn up (?:the )?(?:volume|sound|music))$/.test(
      text,
    )
  )
    return { intent: "volume", change: 10 };
  if (
    /^(?:turn (?:it |the volume |the sound )?down|volume down|quieter|softer|lower (?:the )?volume|decrease (?:the )?volume|turn down (?:the )?(?:volume|sound|music))$/.test(
      text,
    )
  )
    return { intent: "volume", change: -10 };

  // --- Web search and research
  if (
    (m =
      /^(?:search|look up|google|find)\s+(?:on\s+)?youtube\s+for\s+(.+)$/.exec(
        text,
      )) ||
    (m = /^(?:search youtube for|youtube search)\s+(.+)$/.exec(text))
  )
    return { intent: "search", query: m[1], engine: "youtube" };
  if (
    (m =
      /^(?:search (?:the web |the internet |online |google )?for|search|google|look up|web search|search up)\s+(.+)$/.exec(
        text,
      ))
  )
    return { intent: "search", query: m[1], engine: "web" };
  if (
    (m =
      /^(?:research|do (?:some )?research on|find out (?:about|everything about)|look into|investigate|dig into)\s+(.+)$/.exec(
        text,
      ))
  )
    return { intent: "research", topic: m[1] };

  // --- Files
  if (
    (m =
      /^(?:find|locate|where is|search for|open)\s+(?:my\s+)(.+?)(?:\s+file|\s+document|\s+pdf|\s+folder)?$/.exec(
        text,
      )) &&
    catalog &&
    !catalog.app(m[1]) &&
    !catalog.site(m[1])
  )
    return { intent: "file.find", query: m[1] };
  if (
    (m =
      /^(?:find|locate|search for)\s+(?:the\s+)?(?:file|document|pdf)\s+(?:called|named)?\s*(.+)$/.exec(
        text,
      ))
  )
    return { intent: "file.find", query: m[1] };

  // --- Opening apps and websites
  if (
    (m =
      /^(?:open|launch|start|run|go to|bring up|show me|take me to|visit|load)\s+(.+?)(?:\s+(?:for me|now|app))?$/.exec(
        text,
      ))
  ) {
    const target = m[1];
    if (catalog) {
      const site = catalog.site(target);
      const app = catalog.app(target);
      // "go to", "visit" and "take me to" prefer the website; "open X" prefers the app.
      const web = /^(?:go to|visit|take me to|load)\b/.test(text);
      if (web && site) return { intent: "open.site", name: target, url: site };
      if (app) return { intent: "open.app", name: app.label, app };
      if (site) return { intent: "open.site", name: target, url: site };
    }
    const domain =
      /^((?:[a-z0-9-]+\.)+(?:com|org|net|io|ai|dev|app|co|edu|gov|tv|me|uk|in|de))(\/[\w\-./]*)?$/.exec(
        target.replace(/\s+dot\s+/g, ".").replace(/^https?\s*/, ""),
      );
    if (domain)
      return {
        intent: "open.site",
        name: domain[1],
        url: "https://" + domain[1] + (domain[2] || "/"),
      };
  }
  return null;
}

module.exports = { parse, duration, clock, items };
