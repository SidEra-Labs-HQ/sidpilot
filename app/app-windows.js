// "Open Notepad" when Notepad is already open, even minimized, should bring
// that window back rather than start a second copy. These rules say which
// top-level window belongs to which app SidPilot can open on Windows.
const frameHost = "applicationframehost.exe";
const exe = (...names) => ({ exes: names });
// Store apps run inside ApplicationFrameHost, so their window title names them.
const store = (title, ...names) => ({ exes: names, frame: title });
const rules = {
  notes: exe("notepad.exe"),
  notepad: exe("notepad.exe"),
  textedit: exe("notepad.exe"),
  calculator: store("Calculator", "calculatorapp.exe"),
  settings: store("Settings", "systemsettings.exe"),
  camera: store("Camera", "windowscamera.exe"),
  // explorer.exe also draws the desktop and taskbar; only its folder windows count.
  files: { exes: ["explorer.exe"], className: "CabinetWClass" },
  chrome: exe("chrome.exe"),
  edge: exe("msedge.exe"),
  word: exe("winword.exe"),
  excel: exe("excel.exe"),
  vscode: exe("code.exe"),
  music: exe("spotify.exe"),
  spotify: exe("spotify.exe"),
  slack: exe("slack.exe"),
  whatsapp: store("WhatsApp", "whatsapp.exe", "whatsapp.root.exe"),
  teams: exe("ms-teams.exe"),
};
const reusesWindow = (name) => Object.hasOwn(rules, name);

const base = (file) =>
  String(file || "")
    .split(/[\\/]/)
    .pop()
    .toLowerCase();
// A window a person could switch to: titled, not cloaked, not a popup or tool.
const usable = (w) =>
  w && !w.cloaked && !w.owned && !w.tool && !!String(w.title || "").trim();

function findAppWindow(name, windows) {
  if (!reusesWindow(name) || !Array.isArray(windows)) return null;
  const rule = rules[name];
  return (
    windows.find((w) => {
      if (!usable(w)) return false;
      const file = base(w.exe);
      if (rule.frame && file === frameHost)
        return w.title.trim() === rule.frame;
      if (!rule.exes.includes(file)) return false;
      return !rule.className || w.className === rule.className;
    }) || null
  );
}
module.exports = { findAppWindow, reusesWindow };
