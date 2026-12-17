// What the assistant can open, by name. The small model only ever picks a
// name from these lists; it never supplies a path, command or URL itself.
const { readdirSync, statSync } = require("node:fs");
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
function closest(map, n, keyOf, minLength = 4) {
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
  // exactly one name.
  const words = n.split(" ");
  const hits = new Map();
  for (const [name, entry] of map) {
    const have = name.split(" ");
    if (words.every((w) => have.includes(w))) hits.set(keyOf(entry), entry);
  }
  return hits.size === 1 ? [...hits.values()][0] : null;
}

// A name that can be typed into the Start menu (see start-search.js).
const START_NAME = /^[\p{L}\p{N}][\p{L}\p{N} .&'+-]{0,38}[\p{L}\p{N}.+]$/u;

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
    this.installed = new Map();
    for (const [name, link] of Object.entries(installed)) {
      const key = normal(name);
      if (!key || this.apps.has(key) || typeof link !== "string") continue;
      if (!/\.lnk$/i.test(link)) continue;
      const label = path.basename(link).replace(/\.lnk$/i, "") || key;
      this.installed.set(key, { id: "lnk:" + key, label, link });
    }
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
    if (exact || !fuzzy) return exact || null;
    const id = (a) => a.id;
    return closest(this.apps, n, id) || closest(this.installed, n, id);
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
  setStartApps(names) {
    this.startApps = new Map();
    for (const name of Array.isArray(names) ? names : []) {
      if (typeof name !== "string" || !START_NAME.test(name.trim())) continue;
      const key = normal(name);
      if (key && !this.startApps.has(key)) this.startApps.set(key, name.trim());
    }
  }
  // The installed name to search Start for, or null. Only installed names,
  // so Start's best match is the app and never "Search the web".
  startName(name) {
    const n = normal(name)
      .replace(/ (?:app|application|program)$/, "")
      .trim();
    if (!n) return null;
    return (
      this.startApps.get(n) || closest(this.startApps, n, (v) => v) || null
    );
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

module.exports = { Catalog, apps, sites, normal, startMenu };
