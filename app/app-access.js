// Per-app permission. Before SidPilot first sends input to an app during a
// task, the person allows that app once or for good. Only a person's answer
// in the review panel can allow it; a timeout, stop or closed panel denies.
// The idea of asking per app comes from DeepSeek Harness (MIT).
const MAX_APPS = 100;

// The program file name identifies the app: "notepad.exe".
function appId(file) {
  if (typeof file !== "string") return "";
  return (file.split(/[\\/]/).pop() || "").toLowerCase();
}

function appLabel(file) {
  const name = appId(file).replace(/\.exe$/, "");
  return name ? name[0].toUpperCase() + name.slice(1) : "this app";
}

function cleanApps(list) {
  if (!Array.isArray(list)) return [];
  const apps = [];
  for (const item of list) {
    if (typeof item !== "string") continue;
    const id = item.toLowerCase();
    if (!/^[\p{L}\p{N} ._()+-]{1,80}$/u.test(id) || apps.includes(id)) continue;
    apps.push(id);
    if (apps.length === MAX_APPS) break;
  }
  return apps;
}

class AppAccess {
  constructor({ remembered, remember, ask, self = process.execPath }) {
    Object.assign(this, { remembered, remember, ask, self: appId(self) });
    this.reset();
  }
  // A new task asks again for apps allowed only once.
  reset() {
    this.allowed = new Set();
  }
  allows(file) {
    const id = appId(file);
    return (
      !!id &&
      (id === this.self ||
        this.allowed.has(id) ||
        cleanApps(this.remembered()).includes(id))
    );
  }
  async check(file, signal) {
    signal.throwIfAborted();
    if (this.allows(file)) return;
    const id = appId(file);
    const label = appLabel(file);
    // An app Windows won't name (often an elevated one) can't be remembered.
    const answer = await this.ask({ id, label, remember: !!id, signal });
    signal.throwIfAborted();
    if (answer?.allow !== true)
      throw Error(`Paused · SidPilot isn’t allowed to control ${label}.`);
    if (!id) return;
    this.allowed.add(id);
    if (answer.remember === true) this.remember(id);
  }
}

module.exports = { AppAccess, appId, appLabel, cleanApps, MAX_APPS };
