const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

// A page script that fails to parse leaves its whole window dead, and the
// smoke test only opens the island. Check every script under app/.
test("every app script parses", () => {
  const root = path.join(__dirname, "..", "app");
  const files = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith(".js")) files.push(full);
    }
  };
  walk(root);
  assert.ok(files.length > 50);
  const bad = [];
  for (const file of files)
    try {
      execFileSync(process.execPath, ["--check", file], { stdio: "pipe" });
    } catch (e) {
      bad.push(
        path.relative(root, file) + ": " + String(e.stderr).split("\n")[4],
      );
    }
  assert.deepEqual(bad, []);
});
