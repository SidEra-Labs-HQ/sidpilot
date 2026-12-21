// What the assistant can open, by name. The small model only ever picks a
// name from these lists; it never supplies a path, command or URL itself.
const { readdirSync, statSync, existsSync } = require("node:fs");
const path = require("node:path");

// Built-in Windows apps and common installs. `run` is an executable started
// without a shell, or a URI handed to the system's default handler.
const apps = {
  calculator: { label: "Calculator", run: "calc.exe", say: ["calc"] },
  notepad: {
    label: "Notepad",
    run: "notepad.exe",
    say: ["notes", "text editor"],
  },
  paint: { label: "Paint", run: "mspaint.exe", say: ["ms paint"] },
  explorer: {
    label: "File Explorer",
    run: "explorer.exe",
    say: ["files", "file explorer", "my files", "finder"],
  },
  settings: {
    label: "Settings",
    run: "ms-settings:",
    say: ["windows settings", "system settings"],
  },
  terminal: {
    label: "Terminal",
    run: "wt.exe",
    say: ["command prompt", "cmd", "powershell", "windows terminal"],
  },
  taskmanager: {
    label: "Task Manager",
    run: "taskmgr.exe",
    say: ["task manager"],
  },
  camera: {
    label: "Camera",
    run: "microsoft.windows.camera:",
    say: ["webcam"],
  },
  clock: { label: "Clock", run: "ms-clock:", say: ["alarms", "alarm clock"] },
  calendar: { label: "Calendar", run: "outlookcal:", say: ["my calendar"] },
  mail: { label: "Mail", run: "mailto:", say: ["email", "outlook mail"] },
  photos: {
    label: "Photos",
    run: "ms-photos:",
    say: ["pictures app", "gallery"],
  },
  store: {
    label: "Microsoft Store",
    run: "ms-windows-store:",
    say: ["store", "app store"],
  },
  snipping: {
    label: "Snipping Tool",
    run: "ms-screenclip:",
    say: ["snipping tool", "screenshot tool", "snip"],
  },
  edge: {
    label: "Microsoft Edge",
    run: "microsoft-edge:",
    say: ["browser", "edge", "web browser", "internet"],
  },
  spotify: { label: "Spotify", run: "spotify:", say: [] },
  whatsapp: { label: "WhatsApp", run: "whatsapp:", say: ["whats app"] },
  teams: { label: "Teams", run: "msteams:", say: ["microsoft teams"] },
  word: { label: "Word", run: "winword.exe", say: ["microsoft word"] },
  excel: {
    label: "Excel",
    run: "excel.exe",
    say: ["microsoft excel", "spreadsheet"],
  },
  powerpoint: {
    label: "PowerPoint",
    run: "powerpnt.exe",
    say: ["power point", "slides"],
  },
  vscode: {
    label: "VS Code",
    run: "code",
    say: ["visual studio code", "code editor", "vs code"],
  },
};

// Websites, always https and fixed here.
const sites = {
  youtube: "https://www.youtube.com/",
  gmail: "https://mail.google.com/",
  google: "https://www.google.com/",
  github: "https://github.com/",
  wikipedia: "https://www.wikipedia.org/",
  reddit: "https://www.reddit.com/",
  netflix: "https://www.netflix.com/",
  amazon: "https://www.amazon.com/",
  maps: "https://www.google.com/maps",
  "google maps": "https://www.google.com/maps",
  "google drive": "https://drive.google.com/",
  drive: "https://drive.google.com/",
  "google docs": "https://docs.google.com/",
  docs: "https://docs.google.com/",
  "google calendar": "https://calendar.google.com/",
  linkedin: "https://www.linkedin.com/",
  twitter: "https://x.com/",
  x: "https://x.com/",
  instagram: "https://www.instagram.com/",
  facebook: "https://www.facebook.com/",
  chatgpt: "https://chatgpt.com/",
  claude: "https://claude.ai/",
  "stack overflow": "https://stackoverflow.com/",
  weather: "https://duckduckgo.com/?q=weather",
  news: "https://news.google.com/",
  translate: "https://translate.google.com/",
  "google translate": "https://translate.google.com/",
  outlook: "https://outlook.live.com/",
  twitch: "https://www.twitch.tv/",
  pinterest: "https://www.pinterest.com/",
  walmart: "https://www.walmart.com/",
  ebay: "https://www.ebay.com/",
  "best buy": "https://www.bestbuy.com/",
  bestbuy: "https://www.bestbuy.com/",
  target: "https://www.target.com/",
  newegg: "https://www.newegg.com/",
  etsy: "https://www.etsy.com/",
};

// Searching inside a site: its own search page, the words appended.
const siteSearch = {
  amazon: ["Amazon", "https://www.amazon.com/s?k="],
  walmart: ["Walmart", "https://www.walmart.com/search?q="],
  ebay: ["eBay", "https://www.ebay.com/sch/i.html?_nkw="],
  "best buy": ["Best Buy", "https://www.bestbuy.com/site/searchpage.jsp?st="],
  bestbuy: ["Best Buy", "https://www.bestbuy.com/site/searchpage.jsp?st="],
  target: ["Target", "https://www.target.com/s?searchTerm="],
  newegg: ["Newegg", "https://www.newegg.com/p/pl?d="],
  etsy: ["Etsy", "https://www.etsy.com/search?q="],
  youtube: ["YouTube", "https://www.youtube.com/results?search_query="],
  google: ["Google", "https://www.google.com/search?q="],
  wikipedia: ["Wikipedia", "https://en.wikipedia.org/w/index.php?search="],
  github: ["GitHub", "https://github.com/search?q="],
  "github repos": ["GitHub", "https://github.com/search?type=repositories&q="],
  reddit: ["Reddit", "https://www.reddit.com/search/?q="],
  "stack overflow": ["Stack Overflow", "https://stackoverflow.com/search?q="],
  "google maps": ["Google Maps", "https://www.google.com/maps/search/"],
  maps: ["Google Maps", "https://www.google.com/maps/search/"],
  netflix: ["Netflix", "https://www.netflix.com/search?q="],
  spotify: ["Spotify", "https://open.spotify.com/search/"],
  twitch: ["Twitch", "https://www.twitch.tv/search?term="],
  pinterest: ["Pinterest", "https://www.pinterest.com/search/pins/?q="],
  linkedin: [
    "LinkedIn",
    "https://www.linkedin.com/search/results/all/?keywords=",
  ],
  x: ["X", "https://x.com/search?q="],
  twitter: ["X", "https://x.com/search?q="],
};

function normal(text) {
  return String(text)
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/[^\p{L}\p{N}.+ ]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// Shortcuts installed in the Start menu, as extra openable apps. Only names
// and paths from these folders are used, so a model can't point at any file.
function startMenu(roots = startMenuRoots()) {
  const found = {};
  const walk = (dir, depth) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory() && depth < 3) walk(full, depth + 1);
      else if (/\.lnk$/i.test(e.name)) {
        const name = normal(e.name.replace(/\.lnk$/i, ""));
        if (!name || /uninstall|readme|help|documentation|website/.test(name))
          continue;
        if (!found[name]) found[name] = full;
      }
    }
  };
  for (const root of roots) walk(root, 0);
  return found;
}
function startMenuRoots() {
  if (process.platform !== "win32") return [];
  const roots = [];
  const prog = "Microsoft/Windows/Start Menu/Programs";
  if (process.env.ProgramData)
    roots.push(path.join(process.env.ProgramData, prog));
  if (process.env.APPDATA) roots.push(path.join(process.env.APPDATA, prog));
  return roots.filter((r) => {
    try {
      return statSync(r).isDirectory();
    } catch {
      return false;
    }
  });
}

// Edit distance with swapped neighbours counted once ("calcualtor").
function distance(a, b, max = 2) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(
        d[i - 1][j] + 1,
        d[i][j - 1] + 1,
        d[i - 1][j - 1] + cost,
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

// Allowed typos for a name of this length: none for short names.
function slack(n) {
  return n.length >= 8 ? 2 : n.length >= 4 ? 1 : 0;
}

// The one entry closest to `n`, or null when none is close or two different
// entries are equally close.
function closest(map, n, keyOf, minLength = 4, nearWords = false) {
  if (n.length < minLength || n.split(" ").length > 4) return null;
  const max = slack(n);
  const compact = n.replace(/ /g, "");
  let best = null;
  let bestD = max + 1;
  let tie = false;
  for (const [name, entry] of map) {
    const d = Math.min(
      distance(n, name, max),
      distance(compact, name.replace(/ /g, ""), max),
    );
    if (d < bestD) [best, bestD, tie] = [entry, d, false];
    else if (d === bestD && best && keyOf(entry) !== keyOf(best)) tie = true;
  }
  if (best && !tie) return best;
  if (tie) return null;
  // "chrome" for "Google Chrome": every word of the request is a word of
  // exactly one name. For apps, then the same with close spellings ("crome").
  const words = n.split(" ");
  const near = (w, h) => w.length >= 4 && distance(w, h, slack(w)) <= slack(w);
  for (const match of nearWords
    ? [(w, h) => w === h, near]
    : [(w, h) => w === h]) {
    const hits = new Map();
    for (const [name, entry] of map) {
      const have = name.split(" ");
      if (words.every((w) => have.some((h) => match(w, h))))
        hits.set(keyOf(entry), entry);
    }
    if (hits.size) return hits.size === 1 ? [...hits.values()][0] : null;
  }
  return null;
}

// A name that can be typed into the Start menu (see start-search.js).
const START_NAME = /^[\p{L}\p{N}][\p{L}\p{N} .&'+-]{0,38}[\p{L}\p{N}.+]$/u;

// A Start menu app ID: "Chrome", "Microsoft.WindowsCalculator_8wekyb3d8bbwe!App"
// or "{GUID}\\Folder\\app.exe". No URLs, quotes, spaces at the ends or
// switches.
function startId(id) {
  const t = id.trim();
  return (
    t === id &&
    t.length <= 260 &&
    /^[\p{L}\p{N}{]/u.test(t) &&
    !/[\s"'<>|&;^%`]|:\/\/|^[a-z][a-z0-9+.-]*:(?!\\)/i.test(t.replace(/ /g, ""))
  );
}

// Windows known-folder IDs that Get-StartApps puts in front of a path.
const knownFolders = {
  "{6D809377-6AF0-444B-8957-A3773F02200E}": "ProgramW6432",
  "{7C5A40EF-A0FB-4BFC-874A-C0F2E0B9FA8E}": "ProgramFiles(x86)",
  "{F38BF404-1D43-42F2-9305-67DE0B28FC23}": "SystemRoot",
  "{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}": "SYSTEM32",
};
// True if a Start app ID points at a program that is no longer there: a
// path to a missing .exe, or a Squirrel app (Discord, Teams classic) whose
// app folder was removed. Store and other IDs can't be checked: false.
function missingProgram(
  appId,
  { exists = existsSync, env = process.env, readdir = readdirSync } = {},
) {
  const squirrel = /^com\.squirrel\.([\w-]+)\.[\w-]+$/i.exec(appId);
  if (squirrel && env.LOCALAPPDATA) {
    const dir = path.win32.join(env.LOCALAPPDATA, squirrel[1]);
    if (!exists(dir)) return false;
    try {
      return !readdir(dir).some((d) => /^app-\d/.test(d));
    } catch {
      return false;
    }
  }
  if (!/\.exe$/i.test(appId)) return false;
  let file = appId;
  const known = /^(\{[0-9A-F-]{36}\})\\(.+)$/i.exec(appId);
  if (known) {
    const name = knownFolders[known[1].toUpperCase()];
    const root =
      name === "SYSTEM32"
        ? env.SystemRoot && path.win32.join(env.SystemRoot, "System32")
        : env[name];
    if (!root) return false;
    file = path.win32.join(root, known[2]);
  } else if (!/^[a-z]:\\/i.test(appId)) return false;
  return !exists(file);
}

class Catalog {
  constructor({ installed = {}, startApps = [] } = {}) {
    this.setStartApps(startApps);
    this.apps = new Map();
    for (const [id, app] of Object.entries(apps)) {
      for (const name of [id, app.label, ...app.say])
        this.apps.set(normal(name), { id, label: app.label, run: app.run });
    }
    // Installed shortcuts add names but never replace the fixed list, and
    // only .lnk files found in the Start menu are kept.
    this.setInstalled(installed);
    this.sites = new Map(Object.entries(sites).map(([k, v]) => [normal(k), v]));
  }
  // An app by name. Exact names first (the fixed list, then installed
  // shortcuts), then close spellings in the same order.
  app(name, { fuzzy = true } = {}) {
    const n = normal(name)
      .replace(/^(?:the|my|a) /, "")
      .replace(/ (?:app|application|program)$/, "")
      .replace(/^ms /, "microsoft ")
      .trim();
    if (!n) return null;
    const exact = this.apps.get(n) || this.installed.get(n);
    if (exact) return this.withStartId(exact, n);
    // A Start app opens here only by its ID; a bare name goes to Start search.
    const byId = (e) => (e?.appId ? e : null);
    const start = byId(this.startApp(n, { fuzzy: false }));
    if (start || !fuzzy) return start;
    const id = (a) => a.id;
    const close =
      closest(this.apps, n, id, 4, true) ||
      closest(this.installed, n, id, 4, true);
    return close ? this.withStartId(close, n) : byId(this.startApp(n));
  }
  // The same app with its Start menu ID, when it is installed, so it opens
  // the way Start opens it rather than through a command that may be missing.
  withStartId(app, n) {
    const key = normal(app.label);
    if (this.broken.has(key) || this.broken.has(n)) return null;
    const hit = this.startApps.get(key) || this.startApps.get(n) || null;
    const link = app.link || this.links.get(key);
    return {
      ...app,
      ...(link && { link }),
      ...(hit?.appId && { appId: hit.appId }),
    };
  }
  // Start menu shortcuts (name to .lnk path), read again on refresh.
  setInstalled(installed = {}) {
    this.installed = new Map();
    // Every Start menu shortcut by name, fixed-list apps included: a shortcut
    // opens the way Start does, also for apps that need admin rights.
    this.links = new Map();
    for (const [name, link] of Object.entries(installed)) {
      const key = normal(name);
      if (!key || typeof link !== "string" || !/\.lnk$/i.test(link)) continue;
      // Shortcuts are Windows paths, so read them with Windows rules on every
      // platform (tests run on Linux and macOS too).
      const base = path.win32.basename(link).replace(/\.lnk$/i, "");
      // Only a shortcut named exactly like the app ("Task Manager.lnk").
      if (normal(base) === key) this.links.set(key, link);
      if (this.apps.has(key)) continue;
      const label = base || key;
      this.installed.set(key, { id: "lnk:" + key, label, link });
    }
  }
  // An installed Start app by name: exact, then (fuzzy) the one name that
  // holds every word asked for with the fewest extra words ("chrome" is
  // Google Chrome, not Chrome Remote Desktop), then a close spelling.
  startApp(n, { fuzzy = true } = {}) {
    const entry = (e) =>
      e && { id: "start:" + normal(e.name), label: e.name, appId: e.appId };
    const exact = this.startApps.get(n);
    if (exact || !fuzzy || n.length < 3) return entry(exact) || null;
    const words = n.split(" ");
    let best = null;
    let extra = Infinity;
    let tie = false;
    for (const [key, e] of this.startApps) {
      const have = key.split(" ");
      if (!words.every((w) => have.includes(w))) continue;
      const more = have.length - words.length;
      if (more < extra) [best, extra, tie] = [e, more, false];
      else if (more === extra) tie = true;
    }
    if (best && !tie) return entry(best);
    if (tie) return null;
    return entry(closest(this.startApps, n, (e) => e.name));
  }
  site(name, { fuzzy = false } = {}) {
    const n = normal(name)
      .replace(/^(?:the|my) /, "")
      .replace(/ (?:website|site|page|dot com)$/, "")
      .replace(/^www\./, "")
      .replace(/\.(?:com|org|net|tv|ai)$/, "");
    const exact = this.sites.get(n);
    if (exact || !fuzzy) return exact || null;
    return closest(this.sites, n, (url) => url, 5);
  }
  // Names of apps installed in the Start menu (Get-StartApps), including
  // Store apps that have no shortcut file.
  // Each is a name or { name, appId } from Get-StartApps. An ID is kept only
  // if it can't be a web link, a command line or more than one argument.
  setStartApps(list, { exists = existsSync, env = process.env } = {}) {
    this.startApps = new Map();
    // Start entries whose program is gone (an uninstalled app's leftover
    // shortcut) count as not installed.
    this.broken = new Set();
    for (const item of Array.isArray(list) ? list : []) {
      const name = typeof item === "string" ? item : item?.name;
      if (typeof name !== "string" || !START_NAME.test(name.trim())) continue;
      const key = normal(name);
      if (!key || this.startApps.has(key)) continue;
      const id = typeof item === "object" ? item.appId : null;
      const appId =
        typeof id === "string" && startId(id) ? id.trim() : undefined;
      if (appId && missingProgram(appId, { exists, env })) {
        this.broken.add(key);
        continue;
      }
      this.startApps.set(key, { name: name.trim(), appId });
    }
  }
  // The installed name to search Start for, or null. Only installed names,
  // so Start's best match is the app and never "Search the web".
  startName(name) {
    const n = normal(name)
      .replace(/ (?:app|application|program)$/, "")
      .trim();
    if (!n) return null;
    return this.startApp(n)?.label || null;
  }
  // True once the installed Start apps are known, so a missing name is
  // really missing rather than not loaded yet.
  knowsStart() {
    return this.startApps.size > 0;
  }
  appNames() {
    return [
      ...new Set(
        [...this.apps.values(), ...this.installed.values()].map((a) => a.label),
      ),
    ];
  }
  fixedAppNames() {
    return [...new Set([...this.apps.values()].map((a) => a.label))];
  }
  siteNames() {
    return [...this.sites.keys()];
  }
}

module.exports = {
  Catalog,
  apps,
  sites,
  siteSearch,
  normal,
  startMenu,
  missingProgram,
};
