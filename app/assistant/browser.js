// Browsers the fast assistant can drive: open a site in a named browser, and
// work with tabs in the browser in front. Tab keys go only to a window whose
// program is one of these browsers, never to whatever else has the focus.
const path = require("node:path");

// Program file and spoken names of each browser.
const browsers = {
  brave: { exe: "brave.exe", label: "Brave", say: ["brave", "brave browser"] },
  chrome: {
    exe: "chrome.exe",
    label: "Chrome",
    say: ["chrome", "google chrome", "google"],
  },
  edge: {
    exe: "msedge.exe",
    label: "Edge",
    say: ["edge", "microsoft edge", "msedge"],
  },
  firefox: {
    exe: "firefox.exe",
    label: "Firefox",
    say: ["firefox", "mozilla firefox", "mozilla"],
  },
  opera: { exe: "opera.exe", label: "Opera", say: ["opera", "opera gx"] },
  vivaldi: { exe: "vivaldi.exe", label: "Vivaldi", say: ["vivaldi"] },
};

// The same shortcut in every one of these browsers.
const tabKeys = {
  new: "primary+t",
  close: "primary+w",
  next: "primary+tab",
  previous: "primary+shift+tab",
  reopen: "primary+shift+t",
  back: "alt+left",
  forward: "alt+right",
  reload: "primary+r",
};
const tabSaid = {
  new: "New tab",
  close: "Closed the tab",
  next: "Next tab",
  previous: "Previous tab",
  reopen: "Reopened the tab",
  back: "Back",
  forward: "Forward",
  reload: "Reloaded",
};

// "brave", "google chrome", "Brave Browser" -> "brave", else null.
function browserKey(name) {
  const n = String(name || "")
    .toLowerCase()
    .replace(/[^a-z ]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(?:the|my) /, "");
  if (!n) return null;
  for (const [key, b] of Object.entries(browsers))
    if (b.say.includes(n) || b.label.toLowerCase() === n) return key;
  return null;
}

// The browser a program file belongs to ("C:\...\brave.exe" -> "brave").
function browserOfExe(exe) {
  const base = path.win32.basename(String(exe || "")).toLowerCase();
  for (const [key, b] of Object.entries(browsers))
    if (b.exe === base) return key;
  return null;
}

// Where each browser installs itself on Windows, per user first.
function browserPaths(key, env = process.env) {
  const b = browsers[key];
  if (!b) return [];
  const local = env.LOCALAPPDATA;
  const pf = env.ProgramFiles || env.PROGRAMFILES;
  const pf86 = env["ProgramFiles(x86)"];
  const under = {
    brave: ["BraveSoftware\\Brave-Browser\\Application"],
    chrome: ["Google\\Chrome\\Application"],
    edge: ["Microsoft\\Edge\\Application"],
    firefox: ["Mozilla Firefox"],
    opera: ["Programs\\Opera", "Opera"],
    vivaldi: ["Vivaldi\\Application"],
  }[key];
  const out = [];
  for (const root of [local, pf, pf86])
    if (root)
      for (const dir of under) out.push(path.win32.join(root, dir, b.exe));
  return out;
}

module.exports = {
  browsers,
  tabKeys,
  tabSaid,
  browserKey,
  browserOfExe,
  browserPaths,
};
