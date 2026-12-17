# SidPilot plan: one app, built from the best parts

SidPilot is the single SidEra Labs desktop agent. This page records where each part comes from, what is
already done, and what comes next.

## Sources and what each one gives

| Source | Licence | What SidPilot takes | Status |
| --- | --- | --- | --- |
| [Opensky](https://github.com/saadkamal/opensky) by Saad Kamal | MIT | The whole app: Electron bar, Windows, Mac and Linux drivers, review prompts, local commands, Whisper voice, workflows, 580+ tests | Done: renamed to SidPilot |
| SidGlide (SidEra Labs, Python) | MIT, ours | Thinking off for local models, refusing to type secrets and card numbers, stopping when the model repeats itself, NVIDIA and Gemini setup | Done: ported to JavaScript with tests |
| [Nūs Desktop](https://github.com/potlakai/nus-desktop) by Pranav Desu | MIT | Ideas only so far: a panic key that stops and hides everything, an overlay hidden from screen sharing, "keep the steps" replay without a model call | SidPilot already has password-field skipping, a capture-protected review window and saved workflows. Panic key is next |
| [Nixi](https://heynixi.app/) | Closed source, no licence | Nothing copied. Its source isn't public, so it can't be cloned, and SidEra Labs won't decompile its installer. Its public feature list shows what users want: push-to-talk dictation into any text box, a wake phrase, timers and volume by voice | Build our own versions (phase 2) |
| Freefall-based SidGlide (`SidGlide-work`) | MIT | Idea: a small "decider" model that answers quick yes/no questions so the big model only plans | Owned by another session; take the idea, not the code, unless that work is finished and merged |

Every reused piece keeps its original copyright notice in [LICENSE](../LICENSE) or next to the code.

## How SidPilot stays fast

Each request goes to the quickest layer that can handle it:

1. **Local commands** such as `open calculator` or `scroll down` run in milliseconds with no model at all.
2. **The accessibility tree.** "Click Save" can be matched against the active window's controls without a
   screenshot or a model.
3. **A cloud vision model** for anything that needs to see the screen. NVIDIA Nemotron Nano VL (free key,
   `/no_think`) or Gemini Flash answer in about 1–3 seconds.
4. **A local vision model** when you want everything offline. On this PC's CPU, Qwen3.5-4B takes about
   3 minutes per screenshot step even with thinking off, because reading the image is the slow part. A GPU, or
   a 2B model with smaller screenshots, is needed to make local use practical.

## Phases

**Phase 1: merge and test (done, not yet committed)**

- Opensky renamed to SidPilot. Removed the original author's personal pages and demos.
- Added the NVIDIA Nemotron connection and the `nvidia` and `gemini` CLI providers.
- Ported from SidGlide: local thinking off, a 5-minute timeout for local servers, secret blocking, stuck
  detection.
- Added `scripts/eval-prompts.js`, which grades a model on six drawn screens.

**Phase 1b: the island and quick assistant (done, not yet committed)**

- The island: the SidEra S at the top centre, which becomes a breathing sphere of points while listening or
  working (a canvas port of SidEra's island renderer). Widgets for lists, timers, reminders, music and
  research render inside it.
- Hold Right Alt to talk; letting go sends the sentence at once.
- Quick assistant: rules (about 1 ms) → small local model (Qwen3.5-2B, about 1–2 s, can only choose a fixed
  command) → the vision agent for anything about the screen.
- `scripts/eval-daily.js` grades 50 everyday requests. Rules alone: B 80 (40/50). Rules plus the small model:
  A 100 (50/50), rules 1 ms on average, small model 1.8 s on average. One live research task took 154 s and
  cited 3 sources.

**Phase 2: voice and dictation**

- Push-to-talk dictation: hold a key, speak, and the text is typed into the focused box using the existing
  local Whisper. Add a "clean up" option that removes filler words, run by the local model.
- A panic shortcut that stops listening, cancels the task and hides the bar in one key press.
- Timers, reminders and volume as local commands, so no model is needed.

**Phase 3: two-model agent**

- A small, quick decider model (local or Nemotron) checks "did the click work?" and "is the screen ready?"
  while the bigger model plans the next steps. Measure with `eval-prompts.js` that it's actually faster.
- Replay a successful run for the same request in the same app without calling a model (as in Nūs).

**Phase 4: release**

- Live-grade NVIDIA and Gemini once keys are set (`NVIDIA_API_KEY`, `GEMINI_API_KEY`).
- Build Windows installers. Signing needs a certificate, so the first builds will be unsigned.
- Publish to `SidEra-Labs-HQ/sidpilot` only when the maintainer says so.

## Rules for every phase

- Keep the review prompts, Stop, and Esc. No model reply or timer can approve an action.
- Read keys only from Settings or environment variables. Never put them in code, tests or logs.
- Free tiers and free models only.
- Tests for each change, using fake drivers. Live desktop runs only with the user's permission.
