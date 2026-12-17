// Opens an app the way a person would on Windows: open Start (Ctrl+Esc,
// since Windows ignores a synthetic Windows key), type the name, press Enter.
// Used for an app the catalogue doesn't know, or when a direct launch fails.
//
// Only a short plain name is ever typed, and only into the Start menu: the
// foreground window is checked before typing and again before Enter.

// Letters, digits, spaces and . & ' + - only; no paths, colons, slashes,
// quotes or switches. At most five words.
const NAME = /^[\p{L}\p{N}][\p{L}\p{N} .&'+-]{0,38}[\p{L}\p{N}.+]$/u;
const START_CLASS = "Windows.UI.Core.CoreWindow";
const CTRL = 0x11;
const ESC = 0x1b;
const ENTER = 0x0d;
// Shift, Ctrl, Alt and both Windows keys.
const MODIFIERS = [0x10, 0x11, 0x12, 0x5b, 0x5c];

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function searchable(name) {
  return (
    typeof name === "string" &&
    NAME.test(name) &&
    !/\s{2}/.test(name) &&
    name.split(" ").length <= 5
  );
}

function tap(driver, code) {
  driver.key(code, true);
  driver.key(code, false);
}

async function startSearch(
  name,
  { driver, signal, wait = delay, focusMs = 350, resultsMs = 900 } = {},
) {
  if (!searchable(name)) throw Error("That name can't be searched in Start.");
  if (!driver?.active || !driver.windowClass || !driver.keyHeld)
    throw Error("Start search works on Windows only.");
  const stopped = () => signal?.aborted;
  // Let go of held keys first, so nothing turns into a shortcut.
  for (let i = 0; MODIFIERS.some((k) => driver.keyHeld(k)); i++) {
    if (i >= 60 || stopped()) throw Error("Let go of the keys first.");
    await wait(25);
  }
  const before = driver.active();
  driver.key(CTRL, true);
  try {
    tap(driver, ESC);
  } finally {
    driver.key(CTRL, false);
  }
  let start = null;
  for (let i = 0; i < 30 && !start; i++) {
    await wait(50);
    if (stopped()) throw Error("Cancelled");
    const w = driver.active();
    if (w && w !== before && driver.windowClass(w) === START_CLASS) start = w;
  }
  if (!start) throw Error("The Start menu didn't open.");
  // The search box takes a moment to take keys; earlier ones are lost.
  await wait(focusMs);
  const close = () => {
    if (driver.active() === start) tap(driver, ESC);
  };
  if (driver.active() !== start) throw Error("Paused · The Start menu closed.");
  driver.type(name);
  // Give Windows search a moment to put the best match first.
  await wait(resultsMs);
  if (stopped()) {
    close();
    throw Error("Cancelled");
  }
  if (driver.active() !== start) throw Error("Paused · The Start menu closed.");
  if (driver.typing?.()) {
    close();
    throw Error("Paused · You took control");
  }
  tap(driver, ENTER);
}

module.exports = { startSearch, searchable, START_CLASS };
