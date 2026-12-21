// State for the small widgets that live inside the island: lists, timers,
// reminders, now playing and a one-line message. Pure logic with an
// injectable clock and timer, so tests run instantly. Lists and reminders
// are saved to one JSON file so they survive a restart.
const { EventEmitter } = require("node:events");
const {
  readFileSync,
  writeFileSync,
  renameSync,
  mkdirSync,
} = require("node:fs");
const path = require("node:path");

const maxItems = 50;
const maxLists = 20;
const maxText = 120;
// A long answer (a draft, a summary) is kept whole for the reading view.
const maxReply = 8000;

// The thumbnail and timeline of what's playing, only when well formed.
const imageData =
  /^data:image\/(?:jpeg|png|gif|webp|bmp);base64,[A-Za-z0-9+/]+={0,2}$/;
function media({ art, position, duration }) {
  const out = {};
  if (typeof art === "string" && art.length < 900000 && imageData.test(art))
    out.art = art;
  if (
    typeof duration === "number" &&
    duration > 0 &&
    Number.isFinite(duration) &&
    typeof position === "number" &&
    Number.isFinite(position)
  ) {
    out.duration = duration;
    out.position = Math.min(duration, Math.max(0, position));
  }
  return out;
}
function clip(text) {
  const t = String(text).replace(/\s+/g, " ").trim();
  return t.length > maxText ? t.slice(0, maxText - 1) + "…" : t;
}
function title(text) {
  const t = clip(text);
  return t.charAt(0).toUpperCase() + t.slice(1);
}

class Widgets extends EventEmitter {
  constructor({
    file = null,
    now = () => Date.now(),
    setTimer = setTimeout,
    clearTimer = clearTimeout,
  } = {}) {
    super();
    this.file = file;
    this.now = now;
    this.setTimer = setTimer;
    this.clearTimer = clearTimer;
    this.lists = {};
    this.reminders = [];
    this.timers = [];
    this.playing = null;
    this.research = null;
    this.reply = null;
    // A voice edit waiting for Replace or Cancel in the reading view.
    this.editPending = false;
    this.message = null;
    this.focus = null; // which widget the island shows expanded
    // The latest timer or reminder that went off, until it is dismissed.
    // seq lets the island ring once per alert, not once per snapshot.
    this.alert = null;
    this.alertSeq = 0;
    this.nextId = 1;
    this.handles = new Map();
    this.load();
  }

  // ----- persistence
  load() {
    if (!this.file) return;
    try {
      const data = JSON.parse(readFileSync(this.file, "utf8"));
      if (data && typeof data.lists === "object")
        for (const [name, list] of Object.entries(data.lists).slice(
          0,
          maxLists,
        ))
          if (Array.isArray(list))
            this.lists[clip(name)] = list
              .slice(0, maxItems)
              .filter((i) => i && typeof i.text === "string")
              .map((i) => ({ text: clip(i.text), done: !!i.done }));
      if (Array.isArray(data.reminders))
        for (const r of data.reminders.slice(0, 100))
          if (Number.isFinite(r?.at) && typeof r.text === "string")
            this.addReminder(r.at, r.text, { quiet: true });
    } catch {
      // A missing or damaged file starts empty.
    }
  }
  save() {
    if (!this.file) return;
    const data = {
      lists: this.lists,
      reminders: this.reminders.map(({ at, text }) => ({ at, text })),
    };
    mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = this.file + ".tmp";
    writeFileSync(tmp, JSON.stringify(data, null, 1));
    renameSync(tmp, this.file);
  }

  snapshot() {
    const now = this.now();
    return {
      focus: this.focus,
      message: this.message,
      alert: this.alert && { ...this.alert },
      lists: Object.fromEntries(
        Object.entries(this.lists).map(([k, v]) => [
          k,
          v.map((i) => ({ ...i })),
        ]),
      ),
      timers: this.timers.map((t) => ({
        id: t.id,
        label: t.label,
        total: t.seconds,
        left: Math.max(0, Math.ceil((t.ends - now) / 1000)),
        done: t.done,
      })),
      reminders: this.reminders.map((r) => ({
        id: r.id,
        at: r.at,
        text: r.text,
      })),
      playing: this.playing && { ...this.playing },
      reply: this.focus === "reply" ? this.reply : null,
      edit: this.focus === "reply" && this.editPending,
      research: this.research
        ? this.research.summary +
          "\n\n" +
          (this.research.sources || []).join("\n")
        : null,
    };
  }
  changed(focus, { quiet = false } = {}) {
    if (focus !== undefined) this.focus = focus;
    const snapshot = this.snapshot();
    // A quiet change (now playing, polled in the background) refreshes an
    // open panel but doesn't open it.
    if (quiet) snapshot.quiet = true;
    this.emit("change", snapshot);
  }
  raise(kind, text, id) {
    this.alert = { seq: ++this.alertSeq, kind, text, id, at: this.now() };
  }
  // Drops the alert banner, and its message if nothing replaced it.
  clearAlert(kind, id) {
    if (!this.alert || (kind && this.alert.kind !== kind)) return false;
    if (id !== undefined && this.alert.id !== id) return false;
    if (this.message === this.alert.text) this.message = null;
    this.alert = null;
    return true;
  }
  // The island's "×" on an alert banner.
  dismissAlert() {
    if (this.clearAlert()) this.changed();
  }
  // A rewritten selection shown for approval: Replace or Cancel.
  showEdit(text) {
    this.reply = String(text ?? "").slice(0, maxReply);
    this.message = "";
    this.editPending = true;
    this.changed("reply");
  }
  endEdit() {
    if (!this.editPending) return;
    this.editPending = false;
    if (this.focus === "reply") this.changed("message");
  }
  say(text, focus = "message") {
    this.editPending = false;
    const full = String(text ?? "").trim();
    // A long or multi-line answer opens the reading view, whole and
    // scrollable, instead of a clipped one-line message.
    if (focus === "message" && (full.length > maxText || full.includes("\n"))) {
      this.reply = full.slice(0, maxReply);
      this.message = "";
      this.changed("reply");
      return;
    }
    this.message = clip(text);
    this.changed(focus);
  }
  // The text the island's Copy button puts on the clipboard: the open reply
  // or research, never anything the island sent.
  copyText() {
    if (this.focus === "reply") return this.reply || "";
    if (this.focus === "research") return this.snapshot().research || "";
    return "";
  }

  // ----- lists
  list(name) {
    const key = clip(name || "list").toLowerCase();
    if (!this.lists[key]) {
      if (Object.keys(this.lists).length >= maxLists)
        throw Error("You have " + maxLists + " lists. Clear one first.");
      this.lists[key] = [];
    }
    return [key, this.lists[key]];
  }
  addItems(name, items) {
    const [key, list] = this.list(name);
    let added = 0;
    for (const item of items) {
      const text = title(item);
      if (
        !text ||
        list.some((i) => i.text.toLowerCase() === text.toLowerCase())
      )
        continue;
      if (list.length >= maxItems) break;
      list.push({ text, done: false });
      added++;
    }
    this.save();
    this.message = added
      ? `Added ${added} to ${key}`
      : list.length
        ? `${title(key)} list`
        : `New ${key} list`;
    this.changed("list:" + key);
    return added;
  }
  removeItems(name, items) {
    const [key, list] = this.list(name);
    const wanted = items.map((i) => i.toLowerCase());
    const before = list.length;
    this.lists[key] = list.filter(
      (i) => !wanted.includes(i.text.toLowerCase()),
    );
    const removed = before - this.lists[key].length;
    this.save();
    this.message = removed
      ? `Removed ${removed} from ${key}`
      : "Not on that list";
    this.changed("list:" + key);
    return removed;
  }
  toggleItem(name, index) {
    const list = this.lists[String(name).toLowerCase()];
    if (!list || !Number.isInteger(index) || !list[index]) return;
    list[index].done = !list[index].done;
    this.save();
    this.changed();
  }
  showList(name) {
    const [key, list] = this.list(name);
    this.message = list.length
      ? `${title(key)} list`
      : `Your ${key} list is empty`;
    this.changed("list:" + key);
  }
  clearList(name) {
    const key = clip(name || "list").toLowerCase();
    delete this.lists[key];
    this.save();
    this.say(`Cleared ${key} list`);
  }

  // ----- timers
  startTimer(seconds, label = null) {
    if (!(seconds > 0)) throw Error("Timers need a length.");
    if (this.timers.length >= 5)
      throw Error("Five timers are running already.");
    const id = this.nextId++;
    const timer = {
      id,
      seconds,
      label: label ? title(label) : null,
      ends: this.now() + seconds * 1000,
      done: false,
    };
    this.timers.push(timer);
    this.handles.set(
      id,
      this.setTimer(() => this.ring(id), seconds * 1000),
    );
    this.message = (timer.label ? timer.label + " · " : "") + "Timer started";
    this.changed("timers");
    return id;
  }
  ring(id) {
    const t = this.timers.find((x) => x.id === id);
    if (!t) return;
    t.done = true;
    this.handles.delete(id);
    this.message = "Timer done" + (t.label ? " · " + t.label : "");
    this.raise("timer", this.message, id);
    this.emit("alert", { kind: "timer", text: this.message });
    this.changed("timers");
  }
  cancelTimers() {
    for (const t of this.timers) {
      const h = this.handles.get(t.id);
      if (h) this.clearTimer(h);
      this.handles.delete(t.id);
    }
    const n = this.timers.length;
    this.timers = [];
    this.clearAlert("timer");
    this.say(n ? "Timers cancelled" : "No timers running");
  }
  dismissTimer(id) {
    const i = this.timers.findIndex((t) => t.id === id);
    if (i < 0) return;
    const h = this.handles.get(id);
    if (h) this.clearTimer(h);
    this.handles.delete(id);
    this.timers.splice(i, 1);
    this.clearAlert("timer", id);
    this.changed(this.timers.length ? "timers" : null);
  }

  // ----- reminders
  addReminder(at, text, { quiet = false } = {}) {
    const id = this.nextId++;
    const reminder = { id, at, text: title(text) || "Reminder" };
    const wait = Math.max(0, at - this.now());
    this.reminders.push(reminder);
    this.reminders.sort((a, b) => a.at - b.at);
    // Timers longer than about 24.8 days overflow; check again later instead.
    this.handles.set(
      id,
      this.setTimer(() => this.remind(id), Math.min(wait, 2 ** 31 - 1)),
    );
    if (!quiet) {
      this.save();
      this.message = "Reminder set";
      this.changed("reminders");
    }
    return id;
  }
  remind(id) {
    const r = this.reminders.find((x) => x.id === id);
    if (!r) return;
    if (r.at - this.now() > 1000) {
      this.handles.set(
        id,
        this.setTimer(
          () => this.remind(id),
          Math.min(r.at - this.now(), 2 ** 31 - 1),
        ),
      );
      return;
    }
    this.reminders = this.reminders.filter((x) => x.id !== id);
    this.handles.delete(id);
    this.save();
    this.message = "Reminder · " + r.text;
    this.raise("reminder", this.message, id);
    this.emit("alert", { kind: "reminder", text: r.text });
    this.changed("reminders");
  }
  clearReminders() {
    for (const r of this.reminders) {
      const h = this.handles.get(r.id);
      if (h) this.clearTimer(h);
      this.handles.delete(r.id);
    }
    const n = this.reminders.length;
    this.reminders = [];
    this.clearAlert("reminder");
    this.save();
    this.say(n ? "Reminders cleared" : "No reminders");
  }

  // ----- now playing
  setPlaying(info) {
    const same =
      JSON.stringify(info || null) === JSON.stringify(this.playing || null);
    this.playing = info
      ? {
          title: clip(info.title || ""),
          artist: clip(info.artist || ""),
          app: clip(info.app || ""),
          playing: !!info.playing,
          ...media(info),
        }
      : null;
    if (!same) this.changed(undefined, { quiet: true });
  }

  dispose() {
    for (const h of this.handles.values()) this.clearTimer(h);
    this.handles.clear();
  }
}

module.exports = { Widgets, maxItems };
