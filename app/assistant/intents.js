// Instant intents: everyday requests matched by rules in well under a
// millisecond, with no model, screenshot or network. Anything that doesn't
// clearly match returns null and goes to the small model, then the vision
// model.

const { siteSearch } = require("./catalog");
const { browserKey } = require("./browser");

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
    const evening =
      /\b(?:tonight|this evening|in the evening|this afternoon|in the afternoon|tomorrow (?:evening|night|afternoon))\b/.test(
        text,
      );
    const morning =
      /\b(?:this morning|in the morning|tomorrow morning|morning at)\b/.test(
        text,
      );
    if (!half && h < 12 && evening) h += 12;
    else if (!half && h < 12 && !morning) {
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
  if (/^(?:to do|to-do|todos)$/.test(n)) return "todo";
  if (n === "groceries") return "grocery";
  return n || "list";
}

// Things people "run out of" that don't belong on a shopping list.
const notGroceries =
  /^(?:time|money|cash|battery|charge|space|storage|memory|disk|data|ideas?|options|patience|luck|energy|help|people|info|information|details|sleep|practice|curiosity|work|friends|steam|breath|power|gas|fuel|petrol|credits?|tokens?|things|stuff|excuses|here|town|the office|office|road|room)\b/;

const polite =
  /^(?:(?:hey|hi|ok|okay|yo)\s+)?(?:sid\s*pilot|sid)?[,\s]*(?:(?:can|could|would|will) (?:you|u)(?: please| pls)?\s+|(?:please|pls|plz)\s+|i wanna\s+|(?:i want|i need) you to\s+|i(?:d| would) like (?:you )?to\s+|i want to\s+|go ahead and\s+|just\s+|quickly\s+|(?:lets|let us)\s+)*/;

// A screen or chat request that only looks like an everyday command.
const deictic =
  /^(?:this|that|these|those|it|here|there|the (?:page|screen|window|document|doc|file|email|article|video|tab|selection|text|meeting|call|chat|conversation|thread))\b/;

const dur = String.raw`(?:${num}\s*${unit})(?:\s*(?:and\s+)?(?:${num}\s*${unit}|a half))*`;

function parseOne(input, { catalog, now = Date.now() } = {}) {
  const raw = String(input).trim();
  if (!raw || raw.length > 300) return null;
  // Keep case and punctuation for list items and reminder text; match on a
  // lower-case copy.
  // Lower case, but keep the punctuation times, lists and domains need.
  let text = raw
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/[“”"]/g, "")
    .replace(/[?!.,;:]+$/, "")
    .replace(/\s+/g, " ")
    .replace(polite, "")
    .replace(
      /(?:,?\s+(?:please|thanks|thank you|for me|real quick|quickly|right now|now|ok|okay))+$/,
      "",
    )
    .replace(/\bto-do\b/g, "todo")
    .replace(/\bhalf an? hour\b/g, "30 minutes")
    .replace(/\b(?:a )?quarter (?:of an )?hour\b/g, "15 minutes")
    .trim();
  if (!text) return null;
  // Speech can run the verb into the name: "OpenCrome", "Launchchrome". An
  // app whose own name starts that way ("OpenShot") is opened as itself.
  const glued = /^(open|launch)([a-z][a-z0-9]{2,})$/.exec(text);
  if (glued && catalog)
    text = catalog.app(text, { fuzzy: false })
      ? "open " + text
      : catalog.app(glued[2])
        ? glued[1] + " " + glued[2]
        : text;

  // --- Install an app: Microsoft Store search, where the person clicks Get.
  // "it" or "that" means the app that just wasn't installed.
  const install =
    /^(?:install|download|get)\s+(?:me\s+)?(?:the\s+)?(?:app\s+)?(.+?)(?:\s+app)?(?:\s+(?:on|to|for)\s+(?:this|my)\s+(?:pc|computer|laptop))?$/.exec(
      text,
    );
  if (install) {
    const name = install[1];
    if (/^(?:it|that|this|that app|this app|them)$/.test(name))
      return { intent: "install", name: null };
    if (
      /^[a-z0-9][a-z0-9 .&'+-]{1,39}$/.test(name) &&
      name.split(" ").length <= 4
    )
      return { intent: "install", name };
  }

  // --- Time and date
  if (
    /^(?:what(?:s| is) the time|what time is it|time|tell me the time|(?:do you )?(?:have|got) the time|whats the time)$/.test(
      text,
    )
  )
    return { intent: "time" };
  if (
    /^(?:whats|what is) (?:the )?(?:date|day)(?: today)?$|^what day is (?:it|today)$|^(?:todays )?date(?: today)?$|^whats todays date$|^what(?:s| is) today$|^what date is (?:it|today)$/.test(
      text,
    )
  )
    return { intent: "date" };

  // --- Timers
  let m;
  if (
    (m =
      /^(?:cancel|stop|delete|clear|remove|kill|end|turn off)\s+(?:all\s+)?(?:of\s+)?(?:the\s+|my\s+)?(?:all\s+)?timers?$/.exec(
        text,
      ))
  )
    return { intent: "timer.cancel" };
  if (
    /^(?:how much (?:time is |time s |)left(?: on (?:my|the) timers?)?|time left(?: on (?:my|the) timers?)?|hows? (?:my|the) timers?(?: doing| going)?|how long (?:is )?left(?: on (?:my|the) timers?)?|(?:show|check) (?:me )?(?:my |the )?timers?)$/.test(
      text,
    )
  )
    return { intent: "timer.show" };
  // "give me 9 minutes", "I'm boiling pasta, give me 9 minutes". A bare
  // "give me a minute" is chat, so it needs a real number.
  const giveMe = new RegExp(
    String.raw`^(?:(?:im|i am|were|we are)\s+[a-z ]{1,40}?,?\s+|[^,]{1,40},\s*)?(?:give me|time me for|start a countdown (?:of|for))\s+(${dur})$`,
  ).exec(text);
  if (
    (giveMe && !/^(?:an?|a few|a couple of|half)\s/.test(giveMe[1])) ||
    /\btimer\b/.test(text) ||
    /^(?:count ?down|countdown)\b/.test(text) ||
    (/^(?:wake me|ping me|alert me|buzz me)(?: up)?\s+in\b/.test(text) &&
      !/\s(?:to|that|about)\s/.test(text))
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
        ) ||
        /^(?:im|i am|were|we are)\s+(?:\w+ing\s+)(?:the\s+|some\s+)?(pasta|eggs|rice|tea|laundry|pizza|cake|bread|noodles)\b/.exec(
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
  // "in 10 minutes remind me to stretch" -> "remind me to stretch in 10 minutes"
  const front =
    /^((?:in|at|tomorrow at|tonight at)\s+[^,]{1,30}?),?\s+((?:remind me|dont let me forget)\s.*)$/.exec(
      text,
    );
  if (front) text = front[2] + " " + front[1];
  const wake = /^wake me(?: up)?\s+((?:tomorrow\s+)?at\s.*)$/.exec(text);
  // Waking up is in the morning unless the user says otherwise.
  if (wake)
    text =
      "remind me to wake up " +
      wake[1] +
      (/\b(?:am|pm|a\.m\.|p\.m\.|tonight|evening|afternoon|morning)\b/.test(
        wake[1],
      )
        ? ""
        : " in the morning");
  if (
    (m =
      /^(?:remind me|dont let me forget|dont forget|make sure i (?:dont forget|remember)|help me remember|i (?:need|have|want) to remember|remember|ping me|nudge me|alert me)\s+(.*)$/.exec(
        text,
      )) ||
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
        .replace(
          /\b(?:tomorrow (?:morning|afternoon|evening|night)|tomorrow|tonight|this (?:morning|afternoon|evening)|in the (?:morning|afternoon|evening))\b/g,
          " ",
        )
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
      /^(?:add|put)\s+(.+?)\s+(?:to|on)\s+(?:my\s+|the\s+)?(shopping|grocery|groceries|todo|to do)$/.exec(
        text,
      ))
  )
    return { intent: "list.add", list: listName(m[2]), items: items(m[1]) };
  // "we ran out of rice and onions", "we're low on milk", "I need to buy eggs"
  const plain = text
    .replace(/^were\b/, "we are")
    .replace(/^weve\b/, "we have")
    .replace(/^im\b/, "i am")
    .replace(/^ive\b/, "i have");
  if (
    (m =
      /^(?:(?:we|i)(?: have| are)? (?:just |totally |completely |all )?(?:ran|run|running) out of|(?:we|i) (?:are|am) (?:all |completely |totally )?out of|(?:we|i) (?:are|am) (?:running |getting )?(?:low|short) on|(?:we|i) (?:need|could use) (?:some )?more|(?:we|i) (?:need|have) to buy|(?:need to|gotta|got to) buy)\s+(.+?)(?:\s+(?:again|too|as well|at home))?$/.exec(
        plain,
      )) &&
    !notGroceries.test(m[1]) &&
    !/^the\s/.test(m[1]) &&
    !deictic.test(m[1])
  ) {
    const found = items(m[1]);
    if (found.length && found.every((i) => i.split(" ").length <= 3))
      return { intent: "list.add", list: "shopping", items: found };
  }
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
    /^(?:pause|pause (?:it|the )?(?:music|song|video|playback|podcast)?|stop (?:the )?(?:music|song|playback)|stop playing|resume|resume (?:it|playing|playback|the music|the song)|play|unpause|unpause it|keep playing|continue (?:playing|the music|the song)|play music|play (?:the )?(?:music|song))$/.test(
      text,
    )
  )
    return { intent: "media", key: "playpause" };
  if (
    /^(?:next|skip|next (?:one|song|track|video)|skip (?:it|this one|that one|(?:this |the )?(?:song|track))|(?:play|go to|skip to)(?: the)? next (?:one|song|track|video)|(?:play )?(?:a )?(?:different|another) song|change the song)$/.test(
      text,
    )
  )
    return { intent: "media", key: "next" };
  if (
    /^(?:previous|back|last|go back a|play the previous|previous (?:song|track|one)|last (?:song|track)|go back (?:a|one) (?:song|track)|(?:go back to|play|go to|back to)(?: the)? (?:previous|last) (?:one|song|track|video)|(?:play )?the (?:previous|last) (?:one|song|track) again|play (?:that|the last) (?:one|song) again)(?: (?:song|track))?$/.test(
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
  if (
    (m =
      /^(?:play|throw on|put on|stick on|blast|queue up|listen to|hear|let me hear|i wanna hear)\s+(.+?)\s+(?:on|in|from|using)\s+(spotify|youtube|youtube music)$/.exec(
        text,
      ))
  ) {
    const query = m[1].replace(/^(?:some|a bit of|a little)\s+/, "").trim();
    if (query && !deictic.test(query))
      return {
        intent: "play",
        query,
        service: m[2] === "spotify" ? "spotify" : "youtube",
      };
  }
  if (
    /^(?:mute|unmute|mute (?:it|everything|the )?(?:sound|volume|audio)?|unmute (?:it|the )?(?:sound|volume|audio)?|toggle mute)$/.test(
      text,
    )
  )
    return { intent: "volume", mute: true };
  if (
    /^(?:max(?:imum)? volume|full volume|volume (?:max|all the way up|to (?:the )?max(?:imum)?)|turn (?:it|the volume) all the way up)$/.test(
      text,
    )
  )
    return { intent: "volume", level: 100 };
  const bit = String.raw`(?:\s+(?:a bit|a little|a little bit|a notch|a tad|some|more))?`;
  if (
    new RegExp(
      String.raw`^(?:(?:crank|pump|bump|turn) (?:it |that |this |the volume |the sound |the music )?up${bit}|(?:crank|pump|bump|turn) up (?:the )?(?:volume|sound|music)${bit}|(?:make it |a bit |a little |bit )?louder|(?:more|increase|raise) (?:the )?volume|i cant hear (?:it|that|anything|the music))$`,
    ).test(text)
  )
    return { intent: "volume", change: 10 };
  if (
    new RegExp(
      String.raw`^(?:(?:turn|bring|tone) (?:it |that |this |the volume |the sound |the music )?down${bit}|(?:turn|bring|tone) down (?:the )?(?:volume|sound|music)${bit}|(?:make it |a bit |a little |bit )?(?:quieter|softer)|(?:its |thats |this is )?(?:way |much |a bit )?too loud|(?:less|reduce|decrease|lower) (?:the )?volume)$`,
    ).test(text)
  )
    return { intent: "volume", change: -10 };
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

  // --- Weather, as a web search
  const when = String.raw`(?:today|tomorrow|tonight|this weekend|this week|right now|now|later)`;
  if (
    (m = new RegExp(
      String.raw`^(?:(?:hows|how is|whats|what is|whatll|what will|tell me|check|show me|get me|give me)\s+)?(?:the\s+)?(?:weather|forecast|weather forecast)(?:\s+(?:looking|like|going to be|gonna be|outside|be))*(?:\s+(${when}))?(?:\s+(?:like\s+)?(?:in|for|at)\s+([a-z][a-z .-]{1,40}?))?(?:\s+(${when}))?$`,
    ).exec(text)) ||
    (m = new RegExp(
      String.raw`^(?:will|is) it (?:going to |gonna )?(?:rain|snow|be (?:hot|cold|sunny|windy))(?:\s+(${when}))?(?:\s+in\s+([a-z][a-z .-]{1,40}?))?(?:\s+(${when}))?$`,
    ).exec(text)) ||
    (m = new RegExp(
      String.raw`^do i need an? (?:umbrella|jacket|coat)(?:\s+(${when}))?(?:\s+in\s+([a-z][a-z .-]{1,40}?))?(?:\s+(${when}))?$`,
    ).exec(text))
  ) {
    const day = m[1] || m[3];
    const query = ["weather", m[2] && "in " + m[2], day && day !== "now" && day]
      .filter(Boolean)
      .join(" ");
    return { intent: "search", query, engine: "web" };
  }

  // --- Email, opened in the browser (reading it needs the screen)
  if (
    /^(?:check|see|look at|go to|take me to|get to)\s+(?:my\s+)?(?:e ?mails?|inbox|gmail)$/.test(
      text,
    )
  )
    return {
      intent: "open.site",
      name: "Gmail",
      url: catalog?.site("gmail") || "https://mail.google.com/",
    };

  // --- Web search and research
  if (
    ((m =
      /^(?:learn|read up|find out|look up|research)\s+(?:everything |all |more )?(?:about|on)\s+(.+?)\s+and\s+(?:give me|write|make|send me|get me)\s+(?:me\s+)?(?:a\s+)?(?:short |quick |brief )?(?:summary|report|overview|rundown)(?:\s+of it)?$/.exec(
        text,
      )) ||
      (m =
        /^(?:learn|read up|find out|look up|research)\s+(?:everything |all |more )?(?:about|on)\s+(.+?)\s+and\s+summari[sz]e(?:\s+(?:it|them|what you find))?$/.exec(
          text,
        )) ||
      (m = /^(?:read up|learn everything)\s+(?:about|on)\s+(.+)$/.exec(
        text,
      ))) &&
    !deictic.test(m[1]) &&
    !/^(?:my|me|you|yourself)\b/.test(m[1])
  )
    return { intent: "research", topic: m[1].replace(/^the\s+/, "") };
  // "compare the top scooters on price and write me a summary"
  if (
    ((m =
      /^(?:compare|summari[sz]e|give me (?:a |an )?(?:summary|overview|comparison) of)\s+(.+?)(?:\s+and\s+(?:give|write|make|send|get)\s+(?:me\s+)?(?:a\s+)?(?:short |quick |brief )?(?:summary|report|overview|rundown|comparison))?$/.exec(
        text,
      )) ||
      (m =
        /^(?:find|look for|look up|check)\s+(.+?)\s+and\s+(?:give|write|make|send|get)\s+(?:me\s+)?(?:a\s+)?(?:short |quick |brief )?(?:summary|report|overview|rundown|comparison)$/.exec(
          text,
        ))) &&
    !deictic.test(m[1]) &&
    !/^(?:my|me|you|yourself|what|it)\b/.test(m[1]) &&
    m[1].split(" ").length >= 2
  )
    return { intent: "research", topic: m[1].replace(/^the\s+/, "") };
  // "analyze the pdf completely and then summarize it", "summarize this
  // page": read the document in front and summarize it.
  if (
    (m =
      /^(?:(?:can|could|would) you\s+|please\s+)?(?:analy[sz]e|read|go through|review|summari[sz]e|sum up|give me (?:a )?summary of|tl;?dr)\s+(?:(?:the|this|that|my|current|open)\s+)*(pdf|document|doc|page|article|paper|file|report|screen|window)\b(.*)$/.exec(
        text,
      )) &&
    /^(?:\s*(?:completely|fully|in full|in detail|for me|please|on (?:my|the) screen|(?:and|then|and then)\s+(?:summari[sz]e|sum up|explain)(?: it| that)?(?: for me)?))*[\s?.!]*$/.test(
      m[2],
    )
  )
    return { intent: "summarize.screen", what: m[1] };
  // "search for best budget laptops and open the first result"
  if (
    ((m =
      /^(?:search(?: the web| online| google)?(?: for)?|google|look up|find)\s+(.+?)\s+and\s+(?:open|click(?: on)?|go to|visit)\s+(?:the\s+)?(?:first|top|1st|best)\s+(?:result|link|one|hit|page|site)$/.exec(
        text,
      )) ||
      (m =
        /^(?:open|click(?: on)?|go to|visit)\s+(?:the\s+)?(?:first|top|1st)\s+(?:result|link|hit)\s+(?:for|about|on)\s+(.+)$/.exec(
          text,
        ))) &&
    !deictic.test(m[1])
  )
    return { intent: "search.open", query: m[1] };
  // "go online and find out about X", "browse the web for X"
  if (
    (m =
      /^(?:go online and|browse (?:the web|the internet|online) (?:for|about)|search the web and|use the (?:web|internet) to)\s*(?:find(?: out)?|learn|research|read|look up|tell me|figure out)?\s*(?:(?:everything |all |more )?(?:about|on)\s+)?(.+)$/.exec(
        text,
      )) &&
    m[1].split(" ").length >= 2 &&
    !deictic.test(m[1]) &&
    !/^(?:my|me|you|yourself)\b/.test(m[1])
  )
    return { intent: "research", topic: m[1].replace(/^the\s+/, "") };
  // "whats the cricket score"
  if (
    (m =
      /^(?:whats|what is|what are|check|show me|tell me|get me)\s+(?:the\s+)?(?:latest\s+|live\s+|current\s+)?((?:[a-z0-9]+\s+){1,3})scores?(?:\s+(?:today|now|right now))?$/.exec(
        text,
      )) &&
    !deictic.test(m[1]) &&
    !/^(?:my|your|our|credit)\b/.test(m[1])
  )
    return { intent: "search", query: m[1].trim() + " score", engine: "web" };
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
    return {
      intent: "file.find",
      query: m[1].replace(/^(?:file|document|pdf)\s+(?:called|named)\s+/, ""),
    };
  if (
    (m =
      /^(?:find|locate|search for)\s+(?:the\s+)?(?:file|document|pdf)\s+(?:called|named)?\s*(.+)$/.exec(
        text,
      ))
  )
    return { intent: "file.find", query: m[1] };

  // --- GitHub repositories: "find repos for local llm agents"
  if (
    (m =
      /^(?:find|search(?: for)?|look for|look up|show me|get me)\s+(?:some\s+|good\s+|the best\s+|top\s+)?(?:github\s+|open[- ]source\s+)?(?:repos|repositories|github projects|projects on github)\s+(?:for|about|on|that do|that|with|doing|related to)\s+(.+?)(?:\s+on github)?$/.exec(
        text,
      ))
  )
    return { intent: "search", query: m[1], engine: "github repos" };

  // --- Browser tabs and pages, and screenshots
  const tab = tabOp(text);
  if (tab) return { intent: "tab", op: tab };
  if (
    /^(?:(?:take|grab|capture|save|get|make)\s+(?:a\s+|me\s+a\s+)?(?:screen ?shot|screen capture|screengrab|picture of (?:the|my) screen)(?: of (?:the|my) screen)?|screen ?shot|capture (?:the|my) (?:whole )?screen)$/.test(
      text,
    )
  )
    return { intent: "screenshot" };

  // --- Windows: close, minimise, maximise, restore, switch to
  if (
    /^(?:minimi[sz]e (?:everything|all(?: (?:the |my )?windows)?)|show (?:me )?(?:the |my )?desktop|hide (?:everything|all(?: (?:the |my )?windows)?))$/.test(
      text,
    )
  )
    return { intent: "window", op: "minimizeAll" };
  if (
    (m =
      /^(close|quit|exit|minimi[sz]e|hide|maximi[sz]e|restore|unminimi[sz]e|switch to|go back to|focus(?: on)?)\s+(.+?)(?:\s+(?:app|application|program|window|windows))?$/.exec(
        text,
      ))
  ) {
    const op =
      {
        close: "close",
        quit: "close",
        exit: "close",
        hide: "minimize",
        restore: "restore",
        unminimise: "restore",
        unminimize: "restore",
      }[m[1]] ||
      (/^minimi/.test(m[1])
        ? "minimize"
        : /^maximi/.test(m[1])
          ? "maximize"
          : "focus");
    const target = m[2];
    if (
      /^(?:this|it|that|the window|this window|that window|the current window|current window)$/.test(
        target,
      )
    )
      return { intent: "window", op, active: true, name: "this window" };
    const app = catalog?.app(target);
    if (app) return { intent: "window", op, name: app.label, app };
    // Any other plain app name: matched by window title only.
    if (
      catalog &&
      /^[a-z0-9][a-z0-9 .&+-]{1,38}$/.test(target) &&
      target.split(" ").length <= 3 &&
      !/\b(?:the|my|a|an|this|that|all|every|last|email|tab|tabs|message|file|document|deal|door|account|eyes)\b/.test(
        target,
      )
    ) {
      const label = target.replace(/\b\w/g, (c) => c.toUpperCase());
      return { intent: "window", op, name: label, app: { label } };
    }
  }

  // --- Opening apps and websites
  if (
    catalog &&
    (m =
      /^(?:watch|stream|see)\s+(?:something|anything|a movie|a show|movies|shows|stuff|tv)\s+on\s+([a-z ]+)$/.exec(
        text,
      ))
  ) {
    const site = catalog.site(m[1]);
    if (site) return { intent: "open.site", name: m[1], url: site };
    const app = catalog.app(m[1], { fuzzy: false });
    if (app) return { intent: "open.app", name: app.label, app };
  }
  // "open github in brave", "go to youtube in a new tab": the site, in that
  // browser (a new tab is where a site opens anyway).
  if (
    catalog &&
    (m =
      /^(?:open up|open|launch|go to|bring up|pull up|show me|take me to|visit|load|head to|navigate to)\s+(.+?)\s+(?:in|on|with|using)\s+(?:a\s+)?(?:new tab|(?:the\s+)?([a-z ]+?))(?:\s+(?:browser|tab))?$/.exec(
        text,
      ))
  ) {
    const browser = m[2] ? browserKey(m[2]) : null;
    if (!m[2] || browser) {
      const url = catalog.site(m[1]) || catalog.site(m[1], { fuzzy: true });
      if (url)
        return {
          intent: "open.site",
          name: m[1],
          url,
          ...(browser && { browser }),
        };
    }
  }
  if (
    (m =
      /^(?:open up|open|opn|oepn|opne|launch|lauch|lanch|start up|start|run|go to|bring up|pull up|fire up|boot up|show me|take me to|visit|load|get me to|head to|navigate to)\s+(.+?)(?:\s+(?:for me|now|app|application|program))?$/.exec(
        text,
      ))
  ) {
    const target = m[1];
    if (catalog) {
      // "go to", "visit" and "take me to" prefer the website; "open X" prefers
      // the app. Exact names win over close spellings.
      const web =
        /^(?:go to|visit|take me to|load|get me to|head to|navigate to)\b/.test(
          text,
        );
      // Close spellings only for a short name, never "x and y".
      for (const fuzzy of / and /.test(target) ? [false] : [false, true]) {
        const site = catalog.site(target, { fuzzy });
        const app = catalog.app(target, { fuzzy });
        if (web && site)
          return { intent: "open.site", name: target, url: site };
        if (app) return { intent: "open.app", name: app.label, app };
        if (site) return { intent: "open.site", name: target, url: site };
      }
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
    // An app the catalogue doesn't know: find it in the Start menu.
    const installed = startable(text, target) && catalog?.startName?.(target);
    if (installed) return { intent: "open.search", name: installed };
    // A plain app name that isn't in the Start menu: say so at once rather
    // than searching the web or handing a guess to the screen agent.
    if (startable(text, target) && catalog?.knowsStart?.())
      return { intent: "open.missing", name: target };
  }
  return null;
}

// "open another tab", "close this tab", "go back", "refresh": a tab or page
// command for the browser in front, or null.
function tabOp(text) {
  const t = text.replace(
    /\s+(?:in|on) (?:the |my )?(?:browser|[a-z]+ browser)$/,
    "",
  );
  if (
    /^(?:open|make|start|add|create|get me)?\s*(?:a |an |one )?(?:another|new|fresh|blank|empty|extra|one more|more)(?: new| blank| empty)? (?:browser )?tab$|^new tab$/.test(
      t,
    )
  )
    return "new";
  if (
    /^close (?:this|the|that|current|the current|my) tab$|^close tab$/.test(t)
  )
    return "close";
  if (/^(?:(?:go|switch|move) to (?:the )?)?next tab$/.test(t)) return "next";
  if (/^(?:(?:go|switch|move) (?:back )?to (?:the )?)?previous tab$/.test(t))
    return "previous";
  if (
    /^(?:reopen|restore|bring back|undo close|open (?:the )?closed) (?:the |that )?(?:last |closed |last closed )?tab$/.test(
      t,
    )
  )
    return "reopen";
  if (
    /^(?:go )?back(?: a page| one page)?$|^(?:go to )?(?:the )?previous page$/.test(
      t,
    )
  )
    return "back";
  if (
    /^(?:go )?forward(?: a page| one page)?$|^(?:go to )?(?:the )?next page$/.test(
      t,
    )
  )
    return "forward";
  if (/^(?:refresh|reload)(?: (?:the|this) (?:page|tab|site)| it)?$/.test(t))
    return "reload";
  return null;
}

// "open blender" or "launch obs studio": a plain app name after an opening
// verb. Not "go to"/"visit" (websites), and nothing that sounds like a thing
// on screen or in a file ("open the last email", "open my report").
function startable(text, target) {
  if (
    !/^(?:open up|open|opn|oepn|opne|launch|lauch|lanch|fire up|boot up)\s/.test(
      text,
    )
  )
    return false;
  if (!/^[a-z0-9][a-z0-9 .&'+-]{0,38}[a-z0-9.+]$/.test(target)) return false;
  if (target.split(" ").length > 4 || / and | then /.test(" " + target + " "))
    return false;
  return !/\b(?:the|my|a|an|this|that|these|those|it|its|your|our|some|new|last|latest|recent|file|files|folder|document|doc|email|emails|mail|message|messages|tab|tabs|window|page|photo|picture|video|song|chat|website|site|settings for)\b/.test(
    target,
  );
}

// Requests to type, run, delete or change things on the computer belong to
// the screen agent, which asks first. The fast path never opens an app,
// site or file for one of them.
const risky =
  /\b(?:type|typing|enter|format|delete|erase|wipe|execute|uninstall|install|kill|shut ?down|reboot|restart|move|rename|copy|paste|sudo|rm|del|rmdir|chmod)\b/;
const guarded = new Set(["open.app", "open.search", "open.site", "file.find"]);
// The start of another instruction after "and" or "then".
const command =
  /^(?:please\s+)?(?:click|tap|press|hit|type|write|enter|select|choose|pick|scroll|close|quit|exit|open|go|launch|run|start|delete|remove|erase|send|reply|fill|save|move|copy|paste|drag|drop|turn|switch|change|play|pause|search|find|look|add|put|remind|set|show|tell|read|check|install|uninstall|format|restart|shut|log|sign|download|upload|share|print|rename|mute|unmute|skip|cancel|stop)\b/i;

function safe(intent, text) {
  if (!intent) return null;
  const t = String(text).toLowerCase();
  if (guarded.has(intent.intent) && risky.test(t)) return null;
  return intent;
}

const newest = String.raw`(?:most recent|latest|newest|new|last|recent)`;
const videoLead = String.raw`(?:(?:open|go to|launch|pull up)\s+youtube\s*,?\s+(?:and\s+|then\s+|and then\s+)?)?`;
const andThen = String.raw`\s*,?\s+(?:and\s+|then\s+|and then\s+)+`;
const playVerb = String.raw`(?:play|watch|put on|open)`;
const onYoutube = String.raw`(?:\s+on youtube)?$`;
const latestPatterns = [
  new RegExp(
    `^${videoLead}(?:search(?: for)?|look up|find)\\s+(.+?)${andThen}${playVerb}\\s+(?:the|their|his|her)\\s+${newest}\\s+(?:video|upload|one)${onYoutube}`,
  ),
  new RegExp(
    `^${videoLead}${playVerb}\\s+(?:the\\s+)?${newest}\\s+(.+?)\\s+(?:video|upload)${onYoutube}`,
  ),
  new RegExp(
    `^${videoLead}${playVerb}\\s+(.+?)(?:'s|s')\\s+${newest}\\s+(?:video|upload)${onYoutube}`,
  ),
];

function latestVideo(raw) {
  const text = raw
    .toLowerCase()
    .replace(/[?.!]+$/, "")
    .replace(/^(?:(?:can|could|would) you\s+|please\s+|hey\s+)+/, "")
    .trim();
  for (const pattern of latestPatterns) {
    const m = pattern.exec(text);
    if (!m) continue;
    const query = m[1].replace(/^(?:the|a)\s+/, "").trim();
    if (!query || query.length > 80 || deictic.test(query)) return null;
    return { intent: "play", service: "youtube", query, latest: true };
  }
  return null;
}

// "go to walmart and find an alienware laptop", "search amazon for usb c
// cables", "find a ps5 on ebay": the site's own search page.
const siteNames = Object.keys(siteSearch)
  .sort((a, b) => b.length - a.length)
  .map((k) => k.replace(/ /g, "\\s+"))
  .join("|");
const findVerb = String.raw`(?:search(?: for)?|find(?: me)?|look(?: for| up)|shop for|browse(?: for)?|get me|check(?: out)?|show me)`;
const siteForms = [
  new RegExp(
    String.raw`^(?:(?:go to|open|visit|head to|get on|pull up|launch|use)\s+)(?:the\s+)?(${siteNames})(?:\.com)?(?:\s+(?:website|site|app))?\s*,?\s+(?:and\s+|then\s+|and then\s+)+${findVerb}\s+(.+)$`,
  ),
  new RegExp(
    String.raw`^(?:search|look up|check)\s+(${siteNames})(?:\.com)?\s+for\s+(.+)$`,
  ),
  new RegExp(String.raw`^${findVerb}\s+(.+?)\s+on\s+(${siteNames})(?:\.com)?$`),
];
function searchInSite(raw) {
  const text = raw
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/[?.!]+$/, "")
    .replace(/^(?:(?:can|could|would) you\s+|please\s+|hey\s+)+/, "")
    .replace(/\s+/g, " ")
    .trim();
  for (const [i, form] of siteForms.entries()) {
    const m = form.exec(text);
    if (!m) continue;
    const [where, what] = i === 2 ? [m[2], m[1]] : [m[1], m[2]];
    const query = what
      .replace(/^(?:a|an|some|the|me)\s+/, "")
      .replace(/\s+(?:on there|there|on it|for me)$/, "")
      .trim();
    const key = where.replace(/\s+/g, " ");
    // YouTube and Spotify keep their own handling (play, latest video).
    if (!query || query.length > 120 || deictic.test(query)) return null;
    if (/^(?:youtube|spotify)$/.test(key) && /^(?:play|watch)\b/.test(what))
      return null;
    if (key === "youtube")
      return { intent: "search", query, engine: "youtube" };
    const repos =
      key === "github" &&
      /^(?:some |good |the best |top )?(?:repos|repositories|projects)\s+(?:for|about|on|that do|that|with|doing|related to)\s+(.+)$/i.exec(
        query,
      );
    if (repos)
      return { intent: "search", query: repos[1], engine: "github repos" };
    // "open amazon and find X": open the site, then the screen agent clicks
    // its search box and types, the way a person would. The other forms
    // ("search amazon for X", "find X on amazon") go straight to results.
    const [label, searchAt] = siteSearch[key] || [];
    if (i === 0 && searchAt && key !== "github") {
      const home = new URL(searchAt).origin + "/";
      return {
        intent: "open.site",
        name: key,
        url: home,
        rest: `On ${label}, click the search box at the top of the page, type ${query} and press Enter. Stop when the results show.`,
      };
    }
    return { intent: "search", query, engine: key };
  }
  return null;
}

// One request, or a compound one ("set a timer for 5 minutes and add eggs
// to my shopping list") whose every part the rules understand. If any part
// isn't understood, the whole request is parsed as one, or handed over.
function parse(input, options = {}) {
  const raw = String(input).trim();
  if (!raw || raw.length > 300) return null;
  // "open youtube and search for mrbeast and play the most recent video",
  // "play the latest mkbhd video", "play mrbeast's newest video": one play.
  const latest = latestVideo(raw);
  if (latest) return latest;
  const inSite = searchInSite(raw);
  if (inSite) return inSite;
  const combo = siteCombo(raw, options);
  if (combo) return combo;
  // "search for X and open the first result" is one request, not a chain.
  if (
    /\band\s+(?:open|click|go to|visit)\b.*\b(?:first|top|1st|best)\s+(?:result|link|one|hit|page|site)\b/i.test(
      raw,
    )
  ) {
    const one = parseOne(raw, options);
    if (one?.intent === "search.open") return one;
  }
  const parts = chain(raw, options);
  if (parts === false) return null;
  if (parts && parts.length > 1) return { intent: "multi", parts };
  if (parts) return parts[0];
  return safe(parseOne(raw, options), raw);
}

// "open youtube and search for X" is one YouTube search.
function siteCombo(raw, options) {
  const site =
    /^(?:(?:can|could) you\s+|please\s+)?(?:open|go to|launch|start|pull up)\s+(youtube|spotify)\s*,?\s+(?:and\s+|then\s+|and then\s+)?(search(?: for)?|look up|find|play|put on)\s+(.+?)[?.!]*$/i.exec(
      raw,
    );
  if (site) {
    const [, where, verb, what] = site;
    const command =
      where.toLowerCase() === "spotify"
        ? `play ${what} on spotify`
        : /^(?:play|put on)$/i.test(verb)
          ? `play ${what} on youtube`
          : `search youtube for ${what}`;
    const one = parseOne(command, options);
    if (one) return one;
  }
  return undefined;
}

// One request without splitting: the whole-request patterns, then the rules.
function single(raw, options) {
  return (
    latestVideo(raw) ||
    searchInSite(raw) ||
    (siteCombo(raw, options) ?? safe(parseOne(raw, options), raw))
  );
}

// Places a request may split into separate commands. "and", "then", "also",
// "after that", ";" and "," always; a bare command word ("open youtube open
// github") only after a command whose target can't run on, see `closed`.
const explicitCut =
  /\s*,?\s+(?:and then|and also|and after that|after that|and|then|also|next)\s+|\s*;\s*|\s*,\s*/gi;
const implicitCut =
  /\s+(?=(?:open|go to|go back|go forward|launch|close|switch to|search|play|pause|take a|take me|reload|refresh|new tab|minimi[sz]e|maximi[sz]e|visit|navigate)\b)/gi;
const closed = new Set([
  "open.app",
  "open.site",
  "open.search",
  "tab",
  "window",
  "screenshot",
  "media",
  "volume",
  "time",
  "date",
]);
function cuts(raw) {
  const out = [];
  for (const m of raw.matchAll(explicitCut))
    out.push({ at: m.index, to: m.index + m[0].length, implicit: false });
  for (const m of raw.matchAll(implicitCut))
    if (!out.some((c) => m.index >= c.at && m.index < c.to))
      out.push({ at: m.index, to: m.index + m[0].length, implicit: true });
  return out
    .filter((c) => c.at > 0 && c.to < raw.length)
    .sort((x, y) => x.at - y.at);
}
// "... and write me a summary" belongs to a research request.
const summaryTail =
  /^(?:write|give|make|send|get)\s+(?:me\s+)?(?:a\s+)?(?:\w+\s+)?(?:summary|report|overview|rundown|comparison)\b|^summari[sz]e\b/i;
function firstPart(raw, cut, start, options) {
  const left = raw.slice(start, cut.at);
  const right = raw.slice(cut.to);
  if (summaryTail.test(right)) return null;
  const first = safe(parseOne(left, options), left);
  if (!first) return null;
  if (cut.implicit && !closed.has(first.intent)) return null;
  return first;
}

// Every command in the request, in order, or null if any piece isn't one.
// false: one piece is a command the rules can't do ("set a timer and click
// the button"), so doing only part of it would be worse than asking.
function chain(raw, options) {
  const list = cuts(raw);
  if (!list.length || list.length > 24) return null;
  const memo = new Map();
  let half = false;
  const from = (start) => {
    if (memo.has(start)) return memo.get(start);
    memo.set(start, null);
    let found = null;
    for (const cut of list) {
      if (cut.at <= start) continue;
      const first = firstPart(raw, cut, start, options);
      if (!first) continue;
      const rest = from(cut.to);
      if (rest) {
        found = [first, ...rest];
        break;
      }
      if (command.test(raw.slice(cut.to))) half = true;
    }
    if (!found && start > 0) {
      const text = raw.slice(start);
      const one = single(text, options);
      if (one && one.intent !== "multi") found = [one];
    }
    memo.set(start, found);
    return found;
  };
  const parts = from(0);
  if (parts) return parts.length > 12 ? null : parts;
  return half ? false : null;
}

// The commands at the start of a request that the rules can run, and the
// rest of it for the screen agent: "open claude and start a new chat about
// X" opens Claude at once and leaves "start a new chat about X". Null unless
// at least one command matched and something is left.
function handoff(input, options = {}) {
  const raw = String(input).trim();
  if (!raw || raw.length > 2000) return null;
  // Requests to type, run or delete anything go to the screen agent whole,
  // which asks first; the fast path never opens a window for them.
  if (risky.test(raw.toLowerCase().replace(/[’']/g, ""))) return null;
  const list = cuts(raw.slice(0, 300));
  const parts = [];
  let start = 0;
  for (;;) {
    const cut = list.find(
      (c) => c.at > start && firstPart(raw, c, start, options),
    );
    if (!cut) break;
    parts.push(firstPart(raw, cut, start, options));
    start = cut.to;
    if (parts.length >= 8) break;
  }
  const rest = raw.slice(start).trim();
  if (!parts.length || !rest) return null;
  return { parts, rest };
}

module.exports = { parse, handoff, duration, clock, items, risky, tabOp };
