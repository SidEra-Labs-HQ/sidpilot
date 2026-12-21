// How fast SidPilot moves and how long it lets the screen settle. Only
// timing changes: reviews, checks and takeover work the same at every speed.
const SPEEDS = {
  // Visible pointer movement, longer pauses: easy to follow and to stop.
  deliberate: {
    frames: 16,
    after: 250,
    dragPause: 16,
    settle: 1500,
    wait: 2000,
  },
  balanced: { frames: 1, after: 55, dragPause: 10, settle: 900, wait: 1200 },
  // Shorter pauses; for apps you know respond quickly.
  fast: { frames: 1, after: 25, dragPause: 6, settle: 450, wait: 700 },
};
function speedName(config = {}) {
  if (Object.hasOwn(SPEEDS, config.actionSpeed)) return config.actionSpeed;
  // "Slower mouse movement" from earlier versions.
  return config.slow ? "deliberate" : "balanced";
}
const actionSpeed = (config) => SPEEDS[speedName(config)];

// Watch the screen until two frames in a row look the same, or until the
// limit. Returns the last frame. `same(a, b)` decides what counts as a change.
async function settle({ read, same, limit, delay, signal, every = 150 }) {
  let frame = await read();
  // Counted in looks, not clock time, so a slow capture can't stretch it.
  for (let i = 0; i < Math.ceil(limit / every); i++) {
    await delay(every);
    signal?.throwIfAborted();
    const next = await read();
    signal?.throwIfAborted();
    if (!next) return frame;
    const stable = same(frame, next);
    frame = next;
    if (stable) break;
  }
  return frame;
}
module.exports = { SPEEDS, speedName, actionSpeed, settle };
