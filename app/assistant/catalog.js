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

class Catalog {
  constructor({ installed = {} } = {}) {
    this.apps = new Map();
    for (const [id, app] of Object.entries(apps)) {
      for (const name of [id, app.label, ...app.say])
        this.apps.set(normal(name), { id, label: app.label, run: app.run });
    }
    // Installed shortcuts add names but never replace the fixed list.
    for (const [name, link] of Object.entries(installed)) {
      if (!this.apps.has(name))
        this.apps.set(name, { id: name, label: name, link });
    }
    this.sites = new Map(Object.entries(sites).map(([k, v]) => [normal(k), v]));
  }
  app(name) {
    const n = normal(name)
      .replace(/^(?:the|my|a) /, "")
      .replace(/ app$/, "");
    return this.apps.get(n) || null;
  }
  site(name) {
    const n = normal(name)
      .replace(/^(?:the|my) /, "")
      .replace(/ (?:website|site|page)$/, "")
      .replace(/^www\./, "")
      .replace(/\.(?:com|org|net|tv|ai)$/, "");
    return this.sites.get(n) || null;
  }
  appNames() {
    return [...new Set([...this.apps.values()].map((a) => a.label))];
  }
  siteNames() {
    return [...this.sites.keys()];
  }
}

module.exports = { Catalog, apps, sites, normal, startMenu };
