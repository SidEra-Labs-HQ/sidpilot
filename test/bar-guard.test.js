const test = require("node:test");
const assert = require("node:assert/strict");
const { keepHidden } = require("../app/bar-guard");

function fakeWindow(visible = false) {
  const calls = [];
  return {
    calls,
    visible,
    show() {
      calls.push("show");
      this.visible = true;
    },
    showInactive() {
      calls.push("showInactive");
      this.visible = true;
    },
    focus() {
      calls.push("focus");
    },
    hide() {
      calls.push("hide");
      this.visible = false;
    },
    isVisible() {
      return this.visible;
    },
  };
}

test("the bar never shows while settings are closed", () => {
  const win = fakeWindow(true);
  let settings = false;
  keepHidden(win, () => settings);
  assert.equal(win.visible, false, "a visible bar is hidden at once");
  win.show();
  win.showInactive();
  win.focus();
  assert.equal(win.visible, false);
  assert.deepEqual(win.calls, ["hide"]);
});

test("settings can still show and focus it", () => {
  const win = fakeWindow();
  let settings = false;
  keepHidden(win, () => settings);
  settings = true;
  win.show();
  win.focus();
  assert.equal(win.visible, true);
  assert.deepEqual(win.calls, ["show", "focus"]);
});
