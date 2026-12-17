const { siteSearch } = require("./catalog");
// Carries out an intent. Every effect goes through an injected function, so
// tests use fakes and nothing touches the real desktop. No intent text ever
// reaches a shell: apps start from fixed paths, sites are fixed https URLs
// or search URLs with the words encoded.
const { readdirSync } = require("node:fs");
const path = require("node:path");
const { watchUrl } = require("./youtube");

// Windows virtual-key codes for the media keys.
const vk = {
  mute: 0xad,
  volumeDown: 0xae,
  volumeUp: 0xaf,
  next: 0xb0,
  previous: 0xb1,
  playpause: 0xb3,
};

function searchUrl(query, engine = "web") {
  const q = encodeURIComponent(String(query).slice(0, 200));
  if (engine === "youtube")
    return "https://www.youtube.com/results?search_query=" + q;
  // A site's own search page, from the fixed list in catalog.js.
  if (Object.hasOwn(siteSearch, engine)) return siteSearch[engine][1] + q;
  return "https://duckduckgo.com/?q=" + q;
}

function timeText(ms, now = Date.now()) {
  const d = new Date(ms);
  const t = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const today = new Date(now).toDateString() === d.toDateString();
  return today ? t : `${d.toLocaleDateString([], { weekday: "short" })} ${t}`;
}

function durationText(seconds) {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  return [h && `${h} h`, m && `${m} min`, s && !h && `${s} s`]
    .filter(Boolean)
    .join(" ");
}

// File names under the usual folders that contain every word of the query.
function findFiles(query, roots, { limit = 8, maxEntries = 20000 } = {}) {
  const words = String(query)
    .toLowerCase()
    .split(/[\s_-]+/)
    .filter((w) => w && !["my", "the", "a", "file", "document"].includes(w));
  if (!words.length) return [];
  const hits = [];
  let seen = 0;
  const walk = (dir, depth) => {
    if (hits.length >= limit * 4 || seen > maxEntries) return;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (++seen > maxEntries) return;
      if (e.name.startsWith(".") || e.name === "node_modules") continue;
      const full = path.join(dir, e.name);
      const name = e.name.toLowerCase();
      if (words.every((w) => name.includes(w)))
        hits.push({ path: full, name: e.name, folder: e.isDirectory() });
      if (e.isDirectory() && depth < 4) walk(full, depth + 1);
    }
  };
  for (const root of roots) walk(root, 0);
  // Prefer files, then shorter names (closer matches).
  hits.sort((a, b) => a.folder - b.folder || a.name.length - b.name.length);
  return hits.slice(0, limit);
}

class Actions {
  constructor({
    widgets,
    openExternal,
    openPath,
    showItemInFolder,
    launch,
    pressVk,
    research,
    findVideo,
    startSearch = null,
    openAppId = null,
    windows = null,
    fileRoots = [],
    now = () => Date.now(),
  }) {
    Object.assign(this, {
      startSearch,
      openAppId,
      windows,
      widgets,
      openExternal,
      openPath,
      showItemInFolder,
      launch,
      pressVk,
      research,
      findVideo,
      fileRoots,
      now,
    });
  }

  async media(key, times = 1) {
    for (let i = 0; i < times; i++) await this.pressVk(vk[key]);
  }

  // Returns a short sentence for the island.
  async run(intent, { signal } = {}) {
    const w = this.widgets;
    if (intent.intent === "multi") {
      // Every part was understood before the first one runs.
      const parts = Array.isArray(intent.parts) ? intent.parts : [];
      if (
        !parts.length ||
        parts.length > 3 ||
        parts.some((p) => !p || p.intent === "multi" || p.intent === "research")
      )
        throw Error("Can't do these together.");
      const said = [];
      for (const part of parts) {
        if (signal?.aborted) throw Error("Stopped.");
        said.push(await this.run(part, { signal }));
      }
      w.say(said.filter(Boolean).join(" · ").slice(0, 160));
      return w.message;
    }
    switch (intent.intent) {
      case "time":
        w.say(timeText(this.now(), this.now()));
        return w.message;
      case "date":
        w.say(
          new Date(this.now()).toLocaleDateString([], {
            weekday: "long",
            month: "long",
            day: "numeric",
          }),
        );
        return w.message;
      case "open.app": {
        const app = intent.app;
        // Windows the app already has, to bring one forward if opening it
        // again shows no new window (single-window apps such as Settings).
        const had = this.windows
          ? await this.windows("find", app).catch(() => 0)
          : 0;
        // A Start-menu shortcut opens as a file; never as a command line.
        try {
          // A shortcut file opens the way Start does, admin apps included;
          // then the Start ID; then the fixed command.
          if (app.link) {
            if (!/\.lnk$/i.test(app.link))
              throw Error("Only Start menu shortcuts open.");
            await this.openPath(app.link);
          } else if (app.appId && this.openAppId)
            await this.openAppId(app.appId);
          else if (/^[a-z-]+:/.test(app.run)) await this.openExternal(app.run);
          else await this.launch(app.run, app.id);
        } catch (e) {
          // A direct launch failed: try the Start menu, like a person would.
          if (!this.startSearch) throw e;
          await this.startSearch(app.label, { signal });
        }
        if (had) {
          await new Promise((r) => setTimeout(r, this.settleMs ?? 1500));
          if ((await this.windows("find", app).catch(() => 0)) <= had)
            await this.windows("focus", app).catch(() => 0);
        }
        w.say("Opening " + app.label);
        return w.message;
      }
      case "open.search": {
        if (!this.startSearch)
          throw Error("Opening apps from Start works on Windows only.");
        await this.startSearch(intent.name, { signal });
        w.say("Opening " + intent.name + " from Start");
        return w.message;
      }
      case "window": {
        if (!this.windows) throw Error("Window commands work on Windows only.");
        const n = await this.windows(
          intent.op,
          intent.active ? "active" : intent.app,
        );
        const done = {
          close: "Closing",
          minimize: "Minimized",
          maximize: "Maximized",
          restore: "Restored",
          focus: "Switched to",
          minimizeAll: "Minimized",
        }[intent.op];
        if (intent.op === "minimizeAll")
          w.say(
            n
              ? `Minimized ${n} window${n > 1 ? "s" : ""}`
              : "Nothing to minimize",
          );
        else if (!n && intent.op === "focus" && intent.app)
          // Not running yet: open it instead.
          return this.run(
            { intent: "open.app", name: intent.name, app: intent.app },
            { signal },
          );
        else w.say(n ? `${done} ${intent.name}` : `${intent.name} isn't open`);
        return w.message;
      }
      case "open.missing": {
        const name = intent.name.replace(/\b\w/g, (c) => c.toUpperCase());
        throw Error(`${name} isn't installed on this PC.`);
      }
      case "open.site":
        if (!/^https:\/\//.test(intent.url))
          throw Error("Only https sites open.");
        await this.openExternal(intent.url);
        w.say("Opening " + intent.name);
        return w.message;
      case "search":
        await this.openExternal(searchUrl(intent.query, intent.engine));
        w.say(
          "Searching " +
            (Object.hasOwn(siteSearch, intent.engine) &&
            intent.engine !== "youtube"
              ? siteSearch[intent.engine][0] + " for "
              : "") +
            intent.query,
        );
        return w.message;
      case "play":
        if (intent.service === "youtube" && this.findVideo) {
          // Open the video itself, so the browser starts playing it.
          let found = null;
          try {
            found = await this.findVideo(intent.query, {
              latest: Boolean(intent.latest),
              signal,
            });
          } catch {
            // Offline or YouTube changed: fall back to the results page.
          }
          if (found) {
            await this.openExternal(watchUrl(found.id));
            w.say(
              found.title ? "Playing " + found.title : "Playing on YouTube",
            );
            return w.message;
          }
        }
        await this.openExternal(
          intent.service === "spotify"
            ? "spotify:search:" + encodeURIComponent(intent.query.slice(0, 200))
            : searchUrl(intent.query, "youtube"),
        );
        w.say(
          `Playing ${intent.query} on ${intent.service === "spotify" ? "Spotify" : "YouTube"}`,
        );
        return w.message;
      case "media":
        await this.media(intent.key);
        w.say(
          { playpause: "Play / pause", next: "Next", previous: "Previous" }[
            intent.key
          ],
        );
        return w.message;
      case "media.show":
        w.say(
          w.playing?.title
            ? `${w.playing.title}${w.playing.artist ? " · " + w.playing.artist : ""}`
            : "Nothing playing",
          "music",
        );
        return w.message;
      case "volume":
        if (intent.mute) {
          await this.media("mute");
          w.say("Mute toggled");
        } else if (Number.isInteger(intent.level)) {
          // Windows moves 2% per key press. Go to zero, then up.
          await this.media("volumeDown", 50);
          await this.media("volumeUp", Math.round(intent.level / 2));
          w.say(`Volume ${intent.level}%`);
        } else {
          const up = intent.change > 0;
          await this.media(
            up ? "volumeUp" : "volumeDown",
            Math.abs(intent.change) / 2,
          );
          w.say(up ? "Volume up" : "Volume down");
        }
        return w.message;
      case "timer.start":
        w.startTimer(intent.seconds, intent.label);
        w.say(
          (intent.label ? intent.label + " · " : "") +
            durationText(intent.seconds),
          "timers",
        );
        return w.message;
      case "timer.cancel":
        w.cancelTimers();
        return w.message;
      case "timer.show":
        w.say(
          w.timers.length ? "Timers" : "No timers running",
          w.timers.length ? "timers" : "message",
        );
        return w.message;
      case "reminder.add":
        w.addReminder(intent.at, intent.text);
        w.say(
          `${intent.text} · ${timeText(intent.at, this.now())}`,
          "reminders",
        );
        return w.message;
      case "reminder.show":
        w.say(w.reminders.length ? "Reminders" : "No reminders", "reminders");
        return w.message;
      case "reminder.clear":
        w.clearReminders();
        return w.message;
      case "list.add":
        w.addItems(intent.list, intent.items);
        return w.message;
      case "list.remove":
        w.removeItems(intent.list, intent.items);
        return w.message;
      case "list.show":
        w.showList(intent.list);
        return w.message;
      case "list.clear":
        w.clearList(intent.list);
        return w.message;
      case "file.find": {
        const hits = findFiles(intent.query, this.fileRoots);
        if (!hits.length) {
          w.say(`No file matching ${intent.query}`);
          return w.message;
        }
        await this.showItemInFolder(hits[0].path);
        w.say(
          `Found ${hits[0].name}${hits.length > 1 ? ` (+${hits.length - 1} more)` : ""}`,
        );
        return w.message;
      }
      case "research": {
        if (!this.research)
          throw Error("Research needs the small local model.");
        w.say("Researching " + intent.topic + "…", "research");
        const result = await this.research(intent.topic, {
          signal,
          progress: (text) => w.say(text, "research"),
        });
        w.research = result;
        w.say(result.summary.split("\n")[0].slice(0, 110), "research");
        return result.summary;
      }
      default:
        throw Error("Unknown intent " + intent.intent);
    }
  }
}

module.exports = { Actions, vk, searchUrl, findFiles, timeText, durationText };
