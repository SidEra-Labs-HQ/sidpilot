const test = require("node:test");
const assert = require("node:assert/strict");
const { findAppWindow, reusesWindow } = require("../app/app-windows");

const win = (exe, title, extra = {}) => ({
  handle: exe + ":" + title,
  exe: "C:\\Windows\\System32\\" + exe,
  title,
  className: "Window",
  cloaked: false,
  owned: false,
  tool: false,
  ...extra,
});

test("open finds the app's existing window, minimized or not", () => {
  const windows = [
    win("explorer.exe", "Program Manager", { className: "Progman" }),
    win("Code.exe", "main.js - SidPilot"),
    win("notepad.exe", "notes.txt - Notepad", { minimized: true }),
  ];
  assert.equal(findAppWindow("notepad", windows), windows[2]);
  assert.equal(findAppWindow("notes", windows), windows[2]);
  assert.equal(findAppWindow("vscode", windows), windows[1]);
  // The desktop shell is explorer.exe too, but it is not a File Explorer window.
  assert.equal(findAppWindow("files", windows), null);
  assert.equal(
    findAppWindow("files", [
      ...windows,
      win("explorer.exe", "Downloads", { className: "CabinetWClass" }),
    ]).title,
    "Downloads",
  );
});

test("Store apps are matched by their frame window title", () => {
  const frame = (title, extra) => win("ApplicationFrameHost.exe", title, extra);
  assert.equal(
    findAppWindow("calculator", [frame("Settings"), frame("Calculator")]).title,
    "Calculator",
  );
  assert.equal(findAppWindow("calculator", [frame("Calculator plus")]), null);
  // A suspended Store app leaves a cloaked frame that can't be shown.
  assert.equal(
    findAppWindow("calculator", [frame("Calculator", { cloaked: true })]),
    null,
  );
  assert.equal(
    findAppWindow("settings", [frame("Settings")]).title,
    "Settings",
  );
});

test("hidden helpers, popups and other apps are never reused", () => {
  assert.equal(
    findAppWindow("chrome", [
      win("chrome.exe", "", {}),
      win("chrome.exe", "Menu", { owned: true }),
      win("chrome.exe", "Tip", { tool: true }),
    ]),
    null,
  );
  assert.equal(findAppWindow("chrome", [win("msedge.exe", "Bing")]), null);
  assert.equal(findAppWindow("unknown", [win("notepad.exe", "x")]), null);
  assert.equal(findAppWindow("notepad", null), null);
});

test("open pages, new mail and folders always start fresh", () => {
  for (const name of ["browser", "mail", "calendar", "downloads"])
    assert.equal(reusesWindow(name), false, name);
  for (const name of ["notepad", "calculator", "chrome", "excel", "teams"])
    assert.equal(reusesWindow(name), true, name);
});
