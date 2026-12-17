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
    const evening =
      /\b(?:tonight|this evening|in the evening|this afternoon|in the afternoon)\b/.test(
        text,
      );
    const morning = /\b(?:this morning|in the morning)\b/.test(text);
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
  if (/^(?:grocery|groceries)$/.test(n)) return "shopping";
  if (/^(?:to do|to-do|todos)$/.test(n)) return "todo";
  return n || "list";
}

// Things people "run out of" that don't belong on a shopping list.
const notGroceries =
  /^(?:time|money|cash|battery|charge|space|storage|memory|disk|data|ideas?|options|patience|luck|energy|help|people|info|information|details|sleep|practice|curiosity|work|friends|steam|breath|power|gas|fuel|petrol|credits?|tokens?|things|stuff|excuses|here|town|the office|office|road|room)\b/;

const polite =
  /^(?:(?:hey|hi|ok|okay|yo)\s+)?(?:sid\s*pilot|sid)?[,\s]*(?:(?:can|could|would|will) you(?: please)?\s+|please\s+|(?:i want|i need) you to\s+|i(?:d| would) like (?:you )?to\s+|i want to\s+|go ahead and\s+|just\s+|quickly\s+|(?:lets|let us)\s+)*/;

// A screen or chat request that only looks like an everyday command.
const deictic =
  /^(?:this|that|these|those|it|here|there|the (?:page|screen|window|document|doc|file|email|article|video|tab|selection|text|meeting|call|chat|conversation|thread))\b/;

const dur = String.raw`(?:${num}\s*${unit})(?:\s*(?:and\s+)?(?:${num}\s*${unit}|a half))*`;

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
    .replace(
      /(?:,?\s+(?:please|thanks|thank you|for me|real quick|quickly|right now|now|ok|okay))+$/,
      "",
    )
    .replace(/\bhalf an? hour\b/g, "30 minutes")
    .replace(/\b(?:a )?quarter (?:of an )?hour\b/g, "15 minutes")
    .trim();
  if (!text) return null;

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
      /^(?:cancel|stop|delete|clear|remove)\s+(?:the\s+|my\s+|all\s+)?timers?$/.exec(
        text,
      ))
  )
    return { intent: "timer.cancel" };
  if (/^(?:how much time is left|time left|hows? (?:my|the) timer)$/.test(text))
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
          /\b(?:tomorrow|tonight|this (?:morning|afternoon|evening)|in the (?:morning|afternoon|evening))\b/g,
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
    /^(?:next|skip|next (?:one|song|track|video)|skip (?:it|this one|that one|(?:this |the )?(?:song|track))|(?:play|go to) the next (?:one|song|track)|(?:play )?(?:a )?(?:different|another) song|change the song)$/.test(
      text,
    )
  )
    return { intent: "media", key: "next" };
  if (
    /^(?:previous|back|last|go back a|play the previous|previous (?:song|track|one)|last (?:song|track)|go back (?:a|one) (?:song|track)|(?:play )?the (?:previous|last) (?:one|song|track) again|play (?:that|the last) (?:one|song) again)(?: (?:song|track))?$/.test(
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
      /^(?:open up|open|launch|start up|start|run|go to|bring up|pull up|fire up|boot up|show me|take me to|visit|load|get me to|head to|navigate to)\s+(.+?)(?:\s+(?:for me|now|app|application|program))?$/.exec(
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
      for (const fuzzy of [false, true]) {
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
  }
  return null;
}

module.exports = { parse, duration, clock, items };
