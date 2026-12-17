// Smoke test for the island on Windows: it appears at the top centre, the
// old bar stays hidden (also after a second launch), and the page draws.
// No local model, speech helper or real input: the person's own SidPilot
// settings are cleared and the small model points at a closed port.
process.on("uncaughtException", (e) => {
  console.error(e);
  process.exitCode = 1;
});
setTimeout(() => {
  console.error("Island smoke timeout");
  process.exit(1);
}, 30000).unref();
const { app, BrowserWindow, screen } = require("electron");
const { setTimeout: wait } = require("node:timers/promises");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

if (process.platform !== "win32") {
  console.log("Island smoke skipped: Windows only");
  process.exit(0);
}
for (const name of Object.keys(process.env))
  if (/^SIDPILOT_/.test(name)) delete process.env[name];
process.env.SIDPILOT_SMALL_BASE_URL = "http://127.0.0.1:9/v1";
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sidpilot-island-"));
app.setPath("userData", dir);
// No ChatGPT sign-in helper in a smoke test.
require("../app/codex").Server = class {
  async account() {
    return false;
  }
  close() {}
};
require("../app/main");

const find = (page) =>
  BrowserWindow.getAllWindows().find((w) =>
    w.webContents.getURL().endsWith(page),
  );
app
  .whenReady()
  .then(async () => {
    let island;
    for (let i = 0; i < 200 && !island?.isVisible(); i++) {
      island = find("island.html");
      await wait(50);
    }
    assert(island?.isVisible(), "The island did not appear");
    const area = screen.getPrimaryDisplay().bounds;
    const b = island.getBounds();
    assert.equal(b.y, area.y, "The island sits at the top edge");
    assert(
      Math.abs(b.x + b.width / 2 - (area.x + area.width / 2)) <= 1,
      "The island is centred",
    );
    // A fresh profile has no connection yet, so the welcome screen opens in
    // the bar (settings are the one thing the bar still shows).
    // The bar shows a moment after the island; wait for it.
    let bar;
    for (let i = 0; i < 100 && !bar?.isVisible(); i++) {
      bar = find("bar.html");
      await wait(50);
    }
    const text = () =>
      bar.webContents.executeJavaScript("document.body.innerText");
    assert(bar?.isVisible(), "The welcome screen shows on first launch");
    assert.match(await text(), /Welcome to SidPilot/);
    // Closing settings hides the bar again.
    await bar.webContents.executeJavaScript(
      "document.getElementById('back').click()",
    );
    for (let i = 0; i < 40 && bar.isVisible(); i++) await wait(50);
    assert(!bar.isVisible(), "The bar hides when settings close");
    app.emit("second-instance", {}, ["sidpilot"], dir, {});
    await wait(200);
    assert(!bar.isVisible(), "A second launch doesn't bring the bar back");
    assert(island.isVisible());
    const drawn = await island.webContents.executeJavaScript(
      "!!document.getElementById('island') && typeof window.island?.action",
    );
    assert.equal(drawn, "function", "The island page and its bridge load");
    // The page can't reach Node or Electron directly.
    assert.equal(
      await island.webContents.executeJavaScript("typeof require"),
      "undefined",
    );
    console.log("Island appears, keeps the bar hidden and draws");
    app.quit();
  })
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
    app.exit(1);
  });
