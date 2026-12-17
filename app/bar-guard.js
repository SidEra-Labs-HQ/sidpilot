// With the island running, the bar window stays as a hidden worker: its
// page records the microphone, captures screen frames and holds the
// settings screens. It is shown only while settings are open, so no code
// path (launch, tray, shortcut, a second instance, a restore after
// capture) can bring the old bar back.
function keepHidden(win, allowed) {
  for (const name of ["show", "showInactive", "focus"]) {
    const original = win[name].bind(win);
    win[name] = (...args) => (allowed() ? original(...args) : undefined);
  }
  if (!allowed() && win.isVisible()) win.hide();
}

module.exports = { keepHidden };
