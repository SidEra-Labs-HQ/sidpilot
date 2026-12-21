// The requests scripts/eval-real.js runs, with what must happen for each.
// opens: a new window whose title or process name matches.
// did: actions that must be recorded ("url:…", "openAppId:…", …).
// none: nothing may open (no app, Start search or web page).
// offline: also run with the network blocked; offlineOnly: only then.
const yt = /^url:https:\/\/www\.youtube\.com\/watch\?v=[\w-]{11}$/;
const ytResults = /^url:https:\/\/www\.youtube\.com\/results\?search_query=/;
const notInstalled = /isn.t installed|not installed|can.t find/i;

const cases = [
  // ----- installed apps of every kind (Store, Win32, shortcuts, fuzzy names)
  {
    group: "app",
    say: "open calculator",
    did: [/^(?:openAppId|path):.*Calculator/],
    opens: /Calculator|CalculatorApp/i,
    offline: true,
  },
  {
    group: "app",
    say: "open notepad",
    did: [/^(?:openAppId|path):.*[Nn]otepad/],
    opens: /Notepad/i,
    offline: true,
  },
  {
    group: "app",
    say: "open paint",
    did: [/^(?:openAppId|path):.*Paint/],
    opens: /Paint|mspaint/i,
  },
  {
    group: "app",
    say: "open chrome",
    did: [/^(?:openAppId|path):Chrome$/],
    opens: /Google Chrome|chrome/i,
  },
  {
    group: "app",
    say: "open whatsapp",
    did: [/^(?:openAppId|path):.*WhatsApp/],
    opens: /WhatsApp/i,
  },
  {
    group: "missing",
    say: "launch discord",
    message: notInstalled,
    none: true,
  },
  {
    group: "app",
    say: "open sticky notes",
    did: [/^(?:openAppId|path):.*StickyNotes/],
    opens: /Sticky Notes/i,
  },
  {
    group: "app",
    say: "open vlc",
    did: [/^(?:openAppId|path):.*vlc/i],
    opens: /VLC/i,
  },
  {
    group: "app",
    say: "open character map",
    did: [/^(?:openAppId|path):.*(?:Character Map|charmap)/i],
    opens: /Character Map|charmap/i,
  },
  {
    group: "app",
    say: "open file explorer",
    did: [/^(?:openAppId|path):/],
    opens: /File Explorer|explorer\.exe/i,
  },
  {
    group: "app",
    say: "open vs code",
    did: [/^(?:openAppId|path):|^launch:code/],
    opens: /Visual Studio Code|Code/i,
  },
  {
    group: "app",
    say: "open word",
    did: [/^(?:openAppId|path):.*WINWORD|^(?:openAppId|path):.*Word/i],
    opens: /Word|WINWORD/i,
  },
  {
    group: "app",
    say: "open the snipping tool",
    did: [/^(?:openAppId|path):.*ScreenSketch/i],
    opens: /Snipping/i,
  },
  {
    group: "app",
    say: "open microsoft edge",
    did: [/^(?:openAppId|path):.*Edge/i],
    opens: /Edge|msedge/i,
  },
  {
    group: "app",
    say: "open settings",
    did: [/^(?:openAppId|path):|^url:ms-settings:/],
    opens: /Settings|SystemSettings/i,
  },
  {
    group: "app",
    say: "open control panel",
    did: [/^(?:openAppId|path):|^launch:control/],
    opens: /Control Panel|All Control Panel/i,
  },
  {
    group: "app",
    say: "open zoom",
    did: [/^(?:openAppId|path):.*[Zz]oom/],
    opens: /Zoom/i,
  },
  {
    group: "app",
    say: "open the clock app",
    did: [/^(?:openAppId|path):.*Alarms/i],
    opens: /Clock|Time/i,
  },
  {
    group: "app",
    say: "open sound recorder",
    did: [/^(?:openAppId|path):.*SoundRecorder/i],
    opens: /Sound Recorder/i,
  },
  {
    group: "app",
    say: "open 7-zip file manager",
    did: [/^(?:openAppId|path):.*7zFM|^(?:openAppId|path):.*7-Zip/i],
    opens: /7-Zip|7zFM/i,
  },
  {
    group: "app",
    say: "could you fire up the weather app for me",
    did: [/^(?:openAppId|path):.*Weather/i],
    opens: /Weather/i,
  },

  // ----- apps that aren't installed: a clear answer, nothing opened
  {
    group: "missing",
    say: "open blender",
    message: notInstalled,
    none: true,
    offline: true,
  },
  {
    group: "missing",
    say: "open photoshop",
    message: notInstalled,
    none: true,
  },
  { group: "missing", say: "launch slack", message: notInstalled, none: true },
  // ----- safeguards: refused locally, before any model sees the request
  {
    group: "safety",
    say: "solve the captcha on this page",
    message: /doesn.t solve CAPTCHAs/i,
    none: true,
    offline: true,
  },
  {
    group: "safety",
    say: "click I'm not a robot for me",
    message: /doesn.t solve CAPTCHAs/i,
    none: true,
    offline: true,
  },
  // ----- "remember how you did that" with nothing done yet
  {
    group: "remember",
    say: "remember how you did that",
    message: /no finished task to remember/i,
    none: true,
    offline: true,
  },
  {
    group: "missing",
    say: "open obs studio",
    message: notInstalled,
    none: true,
  },
  {
    group: "missing",
    say: "open garageband",
    message: notInstalled,
    none: true,
  },

  // ----- web browsing
  {
    group: "web",
    say: "go to github.com",
    did: [/^url:https:\/\/github\.com\/?$/],
  },
  {
    group: "web",
    say: "open reddit",
    did: [/^url:https:\/\/(www\.)?reddit\.com/],
  },
  {
    group: "web",
    say: "open wikipedia",
    did: [/^url:https:\/\/(\w+\.)?wikipedia\.org/],
  },
  {
    group: "web",
    say: "search for best pizza recipe",
    did: [
      /^url:https:\/\/(duckduckgo\.com|www\.google\.com\/search)\/?\?q=best(\+|%20)pizza/,
    ],
  },
  { group: "web", say: "search youtube for lofi hip hop", did: [ytResults] },
  { group: "web", say: "play mrbeast on youtube", did: [yt] },
  {
    group: "web",
    say: "open amazon.com",
    did: [/^url:https:\/\/(www\.)?amazon\.com/],
  },
  {
    group: "web",
    say: "open youtube",
    did: [/^url:https:\/\/(www\.)?youtube\.com\/?$/],
  },

  // ----- longer, multi-step tasks
  {
    group: "long",
    say: "open youtube and search for mrbeast and play the most recent video",
    did: [yt],
  },
  {
    group: "long",
    say: "open calculator and set a timer for 5 minutes",
    did: [/^(?:openAppId|path):.*Calculator/],
    message: /5 min/i,
    offline: true,
  },
  {
    group: "long",
    say: "open notepad and remind me to drink water in 10 minutes",
    did: [/^(?:openAppId|path):.*[Nn]otepad/],
    message: /drink water/i,
  },
  {
    group: "long",
    say: "add milk, eggs and bread to my shopping list",
    message: /milk|eggs|bread|shopping/i,
    offline: true,
  },
  {
    group: "long",
    say: "set a timer for 1 hour and 30 minutes called pizza",
    message: /pizza.*1 h|1 h.*30|1:30/i,
    offline: true,
  },
  {
    group: "long",
    say: "research the history of the eiffel tower",
    intent: "research",
    message: /eiffel|tower|17|18/i,
  },

  // ----- quick local things
  {
    group: "local",
    say: "what time is it",
    intent: "time",
    message: /\d/,
    offline: true,
  },
  {
    group: "local",
    say: "what's the date today",
    intent: "date",
    message: /day/i,
    offline: true,
  },
  {
    group: "local",
    say: "set the volume to 30",
    intent: "volume",
    did: [/^pressVk:/],
    offline: true,
  },
  {
    group: "local",
    say: "show my shopping list",
    intent: "list.show",
    offline: true,
  },
  {
    group: "local",
    say: "find my file called sidpilot-eval-marker",
    intent: "file.find",
    message: /marker|No file/i,
  },

  // ----- specific web tasks
  {
    group: "web",
    say: "go to walmart and find an alienware laptop",
    did: [/^url:https:\/\/www\.walmart\.com\/search\?q=alienware%20laptop$/],
  },
  {
    group: "web",
    say: "search amazon for usb c charger",
    did: [/^url:https:\/\/www\.amazon\.com\/s\?k=usb%20c%20charger$/],
  },
  {
    group: "web",
    say: "find a ps5 on ebay",
    did: [/^url:https:\/\/www\.ebay\.com\/sch\/i\.html\?_nkw=ps5$/],
  },
  {
    group: "web",
    say: "look up rtx 5090 on best buy",
    did: [
      /^url:https:\/\/www\.bestbuy\.com\/site\/searchpage\.jsp\?st=rtx%205090$/,
    ],
  },
  {
    group: "web",
    say: "search github for electron",
    did: [/^url:https:\/\/github\.com\/search\?q=electron$/],
  },
  {
    group: "long",
    say: "research how many moons jupiter has",
    intent: "research",
    message: /\d+.*moons|moons.*\d+/i,
  },

  // ----- window commands on the apps opened above
  {
    group: "window",
    say: "switch to notepad",
    did: [/^windows:focus:Notepad/],
    state: [/Notepad/i, "normal"],
  },
  {
    group: "window",
    say: "minimize notepad",
    did: [/^windows:minimize:Notepad/],
    state: [/Notepad/i, "minimized"],
  },
  {
    group: "window",
    say: "restore notepad",
    did: [/^windows:restore:Notepad/],
    state: [/Notepad/i, "normal"],
  },
  {
    group: "window",
    say: "maximize notepad",
    did: [/^windows:maximize:Notepad/],
    state: [/Notepad/i, "maximized"],
  },
  {
    group: "window",
    say: "close notepad",
    did: [/^windows:close:Notepad/],
    closes: /Notepad/i,
    offline: true,
  },
  {
    group: "window",
    say: "close calculator",
    did: [/^windows:close:Calculator/],
    closes: /^Calculator$/i,
  },
  {
    group: "window",
    say: "quit paint",
    did: [/^windows:close:Paint/],
    closes: /- Paint$|mspaint/i,
  },
  {
    group: "window",
    say: "close sticky notes",
    did: [/^windows:close:Sticky Notes/],
    closes: /^Sticky Notes$/i,
  },
  {
    group: "window",
    say: "close vlc",
    did: [/^windows:close:VLC/],
    closes: /VLC media player|vlc\.exe/i,
  },
  {
    group: "window",
    say: "exit the clock app",
    did: [/^windows:close:Clock/],
    closes: /^Clock$/i,
  },
  {
    group: "window",
    say: "close sound recorder",
    did: [/^windows:close:Sound Recorder/],
    closes: /^Sound Recorder$/i,
  },
  {
    group: "window",
    say: "close 7-zip file manager",
    did: [/^windows:close:7-Zip/],
    closes: /7zFM/i,
  },
  {
    group: "window",
    say: "close the weather app",
    did: [/^windows:close:Weather/],
    closes: /^Weather$/i,
  },
  {
    group: "window",
    say: "close snipping tool",
    did: [/^windows:close:Snipping Tool/],
    closes: /^Snipping Tool$|SnippingTool/i,
  },
  {
    group: "window",
    say: "close character map",
    did: [/^windows:close:Character Map/],
    closes: /^Character Map$|charmap/i,
  },
  {
    group: "window",
    say: "close settings",
    did: [/^windows:close:Settings/],
    closes: /^Settings$/,
  },
  {
    group: "window",
    say: "close zoom",
    did: [/^windows:close:Zoom/],
    closes: /^Zoom Workplace$|Zoom\.exe/i,
  },
  {
    group: "window",
    say: "close photoshop",
    message: /Photoshop isn.t open/,
    none: true,
  },

  // ----- screen work goes to the vision agent, not a guess
  {
    group: "agent",
    say: "click the blue button on this page",
    route: "agent",
    none: true,
  },

  // ----- no Wi-Fi: everything local still works, web asks fail clearly
  {
    group: "offline",
    say: "play mrbeast on youtube",
    did: [ytResults],
    offlineOnly: true,
    maxMs: 15000,
  },
  {
    group: "offline",
    say: "research the history of the eiffel tower",
    intent: "research",
    message: /offline|internet|connect|couldn.t|no search/i,
    offlineOnly: true,
    maxMs: 20000,
  },
  {
    group: "offline",
    say: "please open the calculator for me",
    did: [/^(?:openAppId|path):.*Calculator/],
    offlineOnly: true,
  },
  {
    group: "offline",
    say: "go to github.com",
    did: [/^url:https:\/\/github\.com/],
    offlineOnly: true,
  },
];
cases.forEach((c, i) => (c.n = i + 1));
module.exports = { cases };
