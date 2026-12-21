const test = require("node:test");
const assert = require("node:assert");
const { Widgets } = require("../app/assistant/widgets");

// A fake clock and timer queue: tests run instantly and can see every
// pending handle, so cleanup is checked as well as success.
function fakeClock(start = Date.UTC(2026, 0, 1, 12)) {
  let t = start;
  const pending = [];
  return {
    pending,
    now: () => t,
    setTimer: (fn, ms) => {
      const h = { fn, at: t + ms };
      pending.push(h);
      return h;
    },
    clearTimer: (h) => {
      const i = pending.indexOf(h);
      if (i >= 0) pending.splice(i, 1);
    },
    advance(ms) {
      t += ms;
      for (const h of pending.filter((x) => x.at <= t)) {
        pending.splice(pending.indexOf(h), 1);
        h.fn();
      }
    },
  };
}

function setup() {
  const clock = fakeClock();
  const w = new Widgets(clock);
  const changes = [];
  const alerts = [];
  w.on("change", (s) => changes.push(s));
  w.on("alert", (a) => alerts.push(a));
  return { clock, w, changes, alerts };
}

test("a finished timer raises one alert the island can show and ring", () => {
  const { clock, w, changes, alerts } = setup();
  const id = w.startTimer(60, "pasta");
  assert.equal(changes.at(-1).alert, null);
  clock.advance(60000);
  const s = changes.at(-1);
  assert.equal(s.focus, "timers");
  assert.equal(s.message, "Timer done · Pasta");
  assert.equal(s.alert.kind, "timer");
  assert.equal(s.alert.id, id);
  assert.equal(s.alert.text, s.message);
  assert.equal(s.alert.seq, 1);
  assert.deepEqual(alerts, [{ kind: "timer", text: "Timer done · Pasta" }]);
  // Later snapshots keep the same seq, so the island rings only once.
  w.toggleItem("none", 0);
  w.say("Volume up");
  assert.equal(changes.at(-1).alert.seq, 1);
  assert.equal(clock.pending.length, 0, "the ring handle is gone");
  w.startTimer(5);
  clock.advance(5000);
  assert.equal(changes.at(-1).alert.seq, 2);
  assert.equal(changes.at(-1).message, "Timer done");
});

test("dismissing a done timer clears it, its alert and its message", () => {
  const { clock, w, changes } = setup();
  const a = w.startTimer(30, "tea");
  const b = w.startTimer(90, "eggs");
  clock.advance(30000);
  assert.equal(changes.at(-1).alert.id, a);
  w.dismissTimer(a);
  let s = changes.at(-1);
  assert.deepEqual(
    s.timers.map((t) => t.id),
    [b],
  );
  assert.equal(s.alert, null);
  assert.equal(s.message, null);
  assert.equal(s.focus, "timers");
  // Dismissing the last, still running timer cancels its handle too.
  assert.equal(clock.pending.length, 1);
  w.dismissTimer(b);
  s = changes.at(-1);
  assert.equal(s.timers.length, 0);
  assert.equal(s.focus, null);
  assert.equal(clock.pending.length, 0);
  clock.advance(120000);
  assert.equal(changes.at(-1), s, "a cancelled timer never rings");
});

test("dismissing another timer keeps the current alert", () => {
  const { clock, w, changes } = setup();
  const a = w.startTimer(10, "one");
  const b = w.startTimer(60, "two");
  clock.advance(10000);
  w.dismissTimer(b);
  assert.equal(changes.at(-1).alert.id, a);
  assert.equal(changes.at(-1).message, "Timer done · One");
});

test("unknown or malformed dismissals change nothing", () => {
  const { clock, w, changes } = setup();
  w.startTimer(10);
  const before = changes.length;
  w.dismissTimer(999);
  w.dismissTimer("1");
  w.dismissAlert(); // nothing to dismiss yet
  assert.equal(changes.length, before);
  assert.equal(w.timers.length, 1);
  assert.equal(clock.pending.length, 1);
  assert.throws(() => w.startTimer(0), /length/);
  assert.throws(() => w.startTimer(-5), /length/);
  assert.equal(w.timers.length, 1);
});

test("cancelling timers clears their alert", () => {
  const { clock, w, changes } = setup();
  w.startTimer(10);
  w.startTimer(20);
  clock.advance(10000);
  assert.ok(changes.at(-1).alert);
  w.cancelTimers();
  const s = changes.at(-1);
  assert.equal(s.alert, null);
  assert.equal(s.message, "Timers cancelled");
  assert.equal(clock.pending.length, 0);
});

test("a due reminder focuses the reminders and can be dismissed", () => {
  const { clock, w, changes, alerts } = setup();
  w.addReminder(clock.now() + 60000, "stretch");
  w.addReminder(clock.now() + 120000, "call mom");
  clock.advance(60000);
  let s = changes.at(-1);
  assert.equal(s.focus, "reminders");
  assert.equal(s.message, "Reminder · Stretch");
  assert.equal(s.alert.kind, "reminder");
  assert.deepEqual(
    s.reminders.map((r) => r.text),
    ["Call mom"],
  );
  assert.deepEqual(alerts, [{ kind: "reminder", text: "Stretch" }]);
  w.dismissAlert();
  s = changes.at(-1);
  assert.equal(s.alert, null);
  assert.equal(s.message, null);
  assert.equal(s.focus, "reminders");
});

test("a newer message survives dismissing the alert behind it", () => {
  const { clock, w, changes } = setup();
  w.addReminder(clock.now() + 1000, "water");
  clock.advance(1000);
  w.say("Volume 30%");
  w.dismissAlert();
  assert.equal(changes.at(-1).alert, null);
  assert.equal(changes.at(-1).message, "Volume 30%");
});

test("clearing reminders cancels their handles and alert", () => {
  const { clock, w, changes } = setup();
  w.addReminder(clock.now() + 1000, "a");
  w.addReminder(clock.now() + 5000, "b");
  clock.advance(1000);
  w.clearReminders();
  assert.equal(changes.at(-1).alert, null);
  assert.equal(changes.at(-1).reminders.length, 0);
  assert.equal(clock.pending.length, 0);
});

test("now playing updates are quiet and only sent when they change", () => {
  const { w, changes } = setup();
  w.setPlaying({ title: "Song", artist: "Band", app: "Player", playing: true });
  assert.equal(changes.length, 1);
  assert.equal(changes[0].quiet, true);
  assert.equal(changes[0].playing.title, "Song");
  w.setPlaying({ title: "Song", artist: "Band", app: "Player", playing: true });
  assert.equal(changes.length, 1);
  w.setPlaying(null);
  assert.equal(changes.length, 2);
  assert.equal(changes[1].playing, null);
  w.say("Hi");
  assert.equal(changes.at(-1).quiet, undefined, "user changes aren't quiet");
});

test("dispose cancels every pending timer and reminder", () => {
  const { clock, w, alerts } = setup();
  w.startTimer(10);
  w.addReminder(clock.now() + 10000, "x");
  assert.equal(clock.pending.length, 2);
  w.dispose();
  assert.equal(clock.pending.length, 0);
  clock.advance(20000);
  assert.equal(alerts.length, 0);
});

test("now playing keeps a thumbnail and timeline, never a non-image", () => {
  const { w, changes } = setup();
  const art = "data:image/jpeg;base64,/9j/4AAQ";
  w.setPlaying({
    title: "Video",
    artist: "Channel",
    app: "Chrome",
    playing: true,
    art,
    position: 10,
    duration: 200,
  });
  assert.equal(changes.at(-1).playing.art, art);
  assert.equal(changes.at(-1).playing.position, 10);
  assert.equal(changes.at(-1).playing.duration, 200);
  w.setPlaying({ title: "Video", art: "javascript:alert(1)", position: "x" });
  assert.equal(changes.at(-1).playing.art, undefined);
  assert.equal(changes.at(-1).playing.position, undefined);
});

test("a long answer opens the reading view whole; short ones stay a line", () => {
  const { w, changes } = setup();
  const draft =
    "Dear Ms. Rao,\n\n" + "I am writing about the role. ".repeat(20);
  w.say(draft);
  const s = changes.at(-1);
  assert.equal(s.focus, "reply");
  assert.equal(s.reply, draft.trim());
  assert.equal(s.message, "");
  assert.equal(w.copyText(), draft.trim());
  // Status lines and short replies keep the one-line message.
  w.say("Looking…");
  assert.equal(changes.at(-1).focus, "message");
  assert.equal(changes.at(-1).reply, null);
  assert.equal(w.copyText(), "");
  // Very long text is capped.
  w.say("x".repeat(20000));
  assert.equal(changes.at(-1).reply.length, 8000);
  // Research progress lines aren't turned into replies.
  w.say("Reading 3 pages about a very long topic name ".repeat(5), "research");
  assert.equal(changes.at(-1).focus, "research");
});

test("a voice edit preview ends on any new message, and endEdit closes it", () => {
  const { Widgets } = require("../app/assistant/widgets");
  const w = new Widgets();
  w.showEdit("Short text.");
  assert.equal(w.snapshot().edit, true);
  assert.equal(w.snapshot().reply, "Short text.");
  w.say("Opening Notepad");
  assert.equal(w.snapshot().edit, false);
  w.showEdit("Again.");
  w.endEdit();
  assert.equal(w.snapshot().edit, false);
  assert.equal(w.editPending, false);
});
