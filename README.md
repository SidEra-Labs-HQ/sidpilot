# SidPilot

**SidPilot is a free, open-source AI desktop agent for Windows, macOS and Linux.** You tell it what to do by
voice or text. It looks at your screen, then opens apps, points to buttons, clicks, scrolls and types. It asks
before clicks and typing unless you change that, and you can stop it at any time.

SidPilot is a SidEra Labs fork of [Opensky](https://github.com/saadkamal/opensky) by Saad Kamal and the Opensky
contributors, used under the MIT licence. Most of the app, its desktop drivers and its tests are their work.
SidEra Labs renamed it and added the island (a notch at the top of the screen with push-to-talk, timers, lists,
reminders and music), a fast local assistant for everyday requests, a local-only mode, and NVIDIA Nemotron and
Gemini connections (see [What SidEra Labs changed](#what-sidera-labs-changed)).

[Download](#download) · [Quick start](#quick-start) · [Connections](#choose-a-connection) · [Command line](docs/cli.md) ·
[Test a model](#grade-a-model-on-several-prompts) · [Security and privacy](SECURITY.md) · [Limits](#limits)

## Screenshots

The island at the top of the screen: a timer, a shopping list and a page summary.

![SidPilot's island showing a ten minute timer, a shopping list with milk, eggs and basil, and a page summary with key points](docs/screenshots/island.png)

Settings → Permissions, where each kind of access is checked on your computer:

<img src="docs/screenshots/permissions.png" width="520" alt="SidPilot settings, Permissions tab: desktop control is ready, with test buttons for screen capture and microphone">

## Download

On Windows 10 or 11 (x64), download `SidPilot-<version>-win-x64-Setup.exe` from the
[latest release](https://github.com/SidEra-Labs-HQ/sidpilot/releases/latest) and run it. A portable zip is there too.
The installer isn't code-signed yet, so Windows SmartScreen may warn about it. Compare the file with `SHA256SUMS` on
the release page (`Get-FileHash .\SidPilot-<version>-win-x64-Setup.exe`), then choose **More info → Run anyway**.

## Quick start

On macOS or Linux, or to build it yourself, use Node.js 22.13 or newer and npm:

```sh
git clone https://github.com/SidEra-Labs-HQ/sidpilot.git
cd sidpilot
node scripts/check-lockfile.js
npm ci --ignore-scripts
npx electron --version   # downloads Electron the first time (about 100 MB)
npm start
```

1. Open **Settings → Connection** and pick a model (see the table below). Paste its key, or set the key as an
   environment variable before starting SidPilot. Never paste a key into a chat or a file you share.
2. Choose **Continue → Check all permissions**. On Windows, SidPilot can't control windows running as
   administrator. On a Mac, allow Accessibility and Screen Recording. On Linux, install the
   [desktop tools](docs/linux.md).
3. Press <kbd>Ctrl</kbd> + <kbd>Space</kbd> or choose **Show SidPilot** from the tray, then type a request.

> [!IMPORTANT]
> Use **Stop** in the tray menu to end a session. Where global shortcuts work, <kbd>Esc</kbd> stops a task.
> Moving the mouse yourself pauses it. Gemini Live and MiniCPM Live share your microphone and screen even when
> you're silent. Close private windows and watch each action. [What leaves your computer](SECURITY.md)

## Choose a connection

| In Settings → Connection                                                      | How it works                                                                                                                                                                                                             | What you need                                                                                                                                                          |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **NVIDIA Nemotron API**                                                       | Sends your request and a screenshot when needed. Defaults to `nvidia/nemotron-3.5-super-vl-120b-a12b` with long thinking off (`/no_think`) for quick replies. Screenshots are shrunk to fit NVIDIA's inline image limit. | A free key from [build.nvidia.com](https://build.nvidia.com/settings/api-keys), beginning `nvapi-`, or `NVIDIA_API_KEY`. Rate limited.                                 |
| Gemini Live · Google AI Studio                                                | Streams your microphone and screen.                                                                                                                                                                                      | A [Google AI Studio key](https://aistudio.google.com/apikey) or `GEMINI_API_KEY`. The free tier has limits, and Google may use free-tier data to improve its products. |
| OpenAI-compatible API                                                         | Sends text and screenshots to any Chat Completions server, such as llama.cpp, LM Studio, vLLM, or Gemini's OpenAI endpoint (`https://generativelanguage.googleapis.com/v1beta/openai`, model `gemini-flash-latest`).     | A base URL, a model that reads images and supports tool calls, and a key if the server wants one.                                                                      |
| Ollama                                                                        | Runs a vision model on this computer.                                                                                                                                                                                    | [Ollama](https://ollama.com/) with `qwen3-vl:2b-instruct` or another vision model.                                                                                     |
| ChatGPT subscription · Codex                                                  | Sends a voice clip or text and a screenshot through the Codex CLI.                                                                                                                                                       | Codex CLI signed in with ChatGPT.                                                                                                                                      |
| OpenAI API · Realtime, OpenRouter, Vercel AI Gateway, DeepSeek, TrustedRouter | Paid cloud connections carried over from Opensky.                                                                                                                                                                        | Each service's own key.                                                                                                                                                |
| MonstarX Studio, MiniCPM Live                                                 | Local connections carried over from Opensky. See [local models](docs/local.md).                                                                                                                                          | The [MonstarX Studio](https://github.com/saadkamal/monstarx-studio) app or server.                                                                                     |

For a model on your own computer, start an OpenAI-compatible server with a vision model. With llama.cpp:

```sh
llama-server -m model.gguf --mmproj mmproj.gguf --jinja --port 8080
```

Then choose **OpenAI-compatible API** with the base URL `http://127.0.0.1:8080/v1`. `--jinja` is needed for tool
calls. Small local models are much slower on a CPU and much less accurate than Nemotron or Gemini.

## Command line

`sidpilot-cli` runs text requests without the app window. It controls the desktop it runs on.

```sh
NVIDIA_API_KEY=... node bin/sidpilot-cli.js "open the downloads folder"
GEMINI_API_KEY=... node bin/sidpilot-cli.js --provider gemini "what is on screen?"
SIDPILOT_CUSTOM_BASE_URL=http://127.0.0.1:8080/v1 node bin/sidpilot-cli.js --provider custom --model my-model "scroll down"
```

Providers are `openrouter`, `vercel`, `custom`, `nvidia`, `gemini`, `ollama` and `chatgpt`. Without `--provider`
it uses the first one whose key is set, in that order. [Full CLI guide](docs/cli.md)

## Grade a model on several prompts

`scripts/eval-prompts.js` sends six different requests to a real model, each with a drawn screenshot:

- click an OK button
- search for "weather"
- tick a checkbox without pressing Cancel
- open a File menu
- save with a keyboard shortcut
- read a number off a calculator without clicking

Actions are recorded and graded, never performed, so it doesn't touch your desktop.

```sh
NVIDIA_API_KEY=... node scripts/eval-prompts.js --provider nvidia
GEMINI_API_KEY=... node scripts/eval-prompts.js --provider gemini
SIDPILOT_CUSTOM_BASE_URL=http://127.0.0.1:8080/v1 node scripts/eval-prompts.js --provider custom --model my-model
```

Each prompt gets a score out of 100 and a letter grade, with the time it took. Screenshots of the drawn screens
and the prompts go to the provider you choose.

## Local commands

Type one command at a time to skip the model entirely:

| Type this                                         | What happens                                                        |
| ------------------------------------------------- | ------------------------------------------------------------------- |
| `open calculator` · `open files` · `open browser` | Open an app.                                                        |
| `scroll down` · `scroll up 400`                   | Scroll under the pointer.                                           |
| `type Hello`                                      | Type `Hello` into the active app.                                   |
| `press primary+a`                                 | Send Ctrl+A (Command+A on a Mac).                                   |
| `show numbers`, then `click 2`                    | Label controls in the active window and click one, after a preview. |

Say or type "Hey SidPilot" or "Sid Pilot" before a command if you like; it's ignored.
[All local commands](docs/commands.md)

## The island

On Windows SidPilot lives in a small black notch with the SidEra **S** at the top centre of the screen; the old input bar is gone. **Press Ctrl+Space or click the S** to open it: a text field (type a request and press Enter), the time, and music, timers, lists and reminders, all inside the notch. Escape, a second click or clicking elsewhere closes it. The ⚙ button in the notch, or **Settings…** in the tray menu, opens settings; **Stop** is in the tray menu. **Hold Ctrl+Alt and talk**; let go when you're done. While you talk, the notch grows and the S opens into a breathing sphere. When nothing is going on, the notch slides up out of sight; touch the very top middle of the screen with the mouse and it comes down for a few seconds.

In local-only mode (or with `SIDPILOT_SPEECH=windows`) speech uses the recognizer built into Windows, with no Whisper and no download. SidPilot keeps it loaded, opens the microphone only while Ctrl+Alt is held, and has the words about 50 ms after you let go. It knows everyday commands and your installed app names; names it doesn't know (like YouTube channels) can come out wrong. Set `SIDPILOT_SPEECH=whisper` to keep using Whisper.

For much better hearing, point SidPilot at NVIDIA's open Parakeet TDT 0.6B v2 model run by [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) (offline, no account or key):

```powershell
python -m venv C:\path\to\speech-env
C:\path\to\speech-env\Scripts\python.exe -m pip install sherpa-onnx sounddevice numpy
setx SIDPILOT_SPEECH_PYTHON "C:\path\to\speech-env\Scripts\python.exe"
setx SIDPILOT_SPEECH_MODEL "C:\path\to\sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8"
```

The model is `sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8.tar.bz2` (460 MB) from the sherpa-onnx `asr-models` release. On a 4-core i7-6820HQ it loads once in about 6 s when SidPilot starts and turns a spoken command into text in about 0.45 s; it got 9 of 10 test commands exactly right, against about 2 of 10 for the Windows recognizer. If the microphone fails, the island says why ("Mic: …"). "Open <app>" for an app SidPilot doesn't know ("open blender"), or one whose direct launch fails, opens it from the Start menu the way you would: Ctrl+Esc, the name, Enter (about 1.3 s). Set `SIDPILOT_DEBUG=1` to print what push-to-talk heard and how each command was handled to SidPilot's console; nothing is written to disk.

Everyday requests are answered in the island itself, in about a millisecond and without opening another app:

| Say or type                                                                                           | What you get                                                                                                                                                                                                                             |
| ----------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `set a timer for 10 minutes` · `I'm boiling pasta, give me 9 minutes`                                 | A countdown in the island.                                                                                                                                                                                                               |
| `remind me to call mom at 6pm`                                                                        | A reminder that survives a restart.                                                                                                                                                                                                      |
| `add milk and eggs to my shopping list` · `show my list`                                              | A list you can tick off.                                                                                                                                                                                                                 |
| `pause` · `next song` · `what's playing`                                                              | Music controls and the current song.                                                                                                                                                                                                     |
| `volume 30` · `mute`                                                                                  | Windows volume.                                                                                                                                                                                                                          |
| `open spotify` · `open youtube` · `find my resume`                                                    | Apps, sites and files.                                                                                                                                                                                                                   |
| `close notepad` · `minimize spotify` · `maximize this window` · `switch to word` · `show the desktop` | Window controls for any open app.                                                                                                                                                                                                        |
| `go to walmart and find an alienware laptop` · `search ebay for a ps5`                                | The store's or site's own search results.                                                                                                                                                                                                |
| `find repos for local llm agents`                                                                     | GitHub's repository search for those words.                                                                                                                                                                                              |
| `open brave and open youtube, open another tab and open github`                                       | Each step in order, with or without "and": Brave opens, then YouTube and GitHub open in Brave.                                                                                                                                           |
| `open github in chrome` · `new tab` · `close this tab` · `next tab` · `go back` · `refresh`           | A site in a named browser (Brave, Chrome, Edge, Firefox, Opera, Vivaldi), and tab keys for the browser in front.                                                                                                                         |
| `take a screenshot`                                                                                   | The screen on the clipboard; in a chain of commands it is also saved as a PNG in Pictures\Screenshots.                                                                                                                                   |
| `research the best budget laptops for students`, `go online and find out about X`                     | Opens the search and the top pages it reads in your browser, then shows a cited summary written by the local model.                                                                                                                      |
| `search for X and open the first result`                                                              | Finds X and opens the top result in your browser.                                                                                                                                                                                        |
| `analyze the pdf completely and then summarize it`, `summarize this page`                             | Copies the text of the PDF, page or document in front, has the local model summarize it part by part, and shows the summary. A long one opens in Notepad.                                                                                |
| `open amazon and find a google pixel watch`                                                           | Opens Amazon, then the screen agent clicks the search box, types and presses Enter (your review setting applies). `search amazon for X` still goes straight to the results.                                                              |
| `show me how to add a layer mask` · `where is the share button` · `walk me through exporting a PDF`   | Teach mode: the screen agent draws boxes and numbered notes on your screen showing what to click, in order, and clicks or types nothing. The marks stay up for a minute. Say "do it" afterwards to have it act, with your usual reviews. |
| `no, the other one` · `actually put the legend on the right` (while a screen task runs)               | Adjusts the running task instead of starting over.                                                                                                                                                                                       |

Rules handle the usual wording. Other phrasings go to a small local model (Qwen3.5-2B, about 1.2 GB) on `http://127.0.0.1:8092/v1`, which maps them to the same commands in about 1–2 seconds on a laptop CPU. Anything about the screen ("click the blue button") goes to your normal connection. SidPilot starts the small model itself when you tell it where [llama.cpp](https://github.com/ggml-org/llama.cpp)'s `llama-server` and the model file are, and stops it on quit:

```powershell
setx SIDPILOT_LLAMA_SERVER "C:\path\to\llama-server.exe"
setx SIDPILOT_SMALL_GGUF "C:\path\to\Qwen3.5-2B-Q4_K_M.gguf"
```

Or put `{ "server": "…", "file": "…" }` in `small-model.json` in SidPilot's user data folder. Without either, the rules still answer the usual wording.

### Long tasks

Give SidPilot a whole task in one go: "go to claude and in a new chat ask it to compare the best open vision models", or "open brave, go to github and find repos for screen readers, then open the top one and summarise its README". The steps the rules know (opening Brave, Claude or GitHub) run at once; the rest goes to your connection's screen agent, which is told what already happened, and keeps looking at the screen and acting until the task is done. It can write prompts and messages itself and type them into other apps, asking before it types unless you changed that in Settings. A request to type, run or delete anything goes to the screen agent whole, so nothing opens before you've approved it.

The agent looks at up to 40 screens per request; set `SIDPILOT_MAX_STEPS` (5 to 200) to change that. A task pauses after 60 minutes; set `SIDPILOT_TASK_MINUTES` (1 to 240) to change that. When the model server is busy (429, 500, 502, 503 or 504) or the connection drops, SidPilot asks the model again up to 2 times, waiting 0.5 to 10 seconds and never sooner than a server's `Retry-After`. It never repeats a click or typing. If the model sends the same actions twice in a row, it is reminded to check the screen first; a third time pauses the task. While a task runs, a correction that starts with "no", "actually", "instead", "not that" or "I meant" adjusts it: on the NVIDIA, Built-in AI and other OpenAI-compatible connections the agent gets it with its next screen and carries on; other connections restart the task from the current screen with the correction added. Start a request with "then", "after that" or "next" (`then open spotify`) to queue it for when the task ends, up to 5 at once; any other request replaces the running task, and Stop clears the queue.

Any app in the Start menu opens by name, including one installed after SidPilot started: an unknown name makes SidPilot read the Start menu again. An app that isn't installed, or whose program is gone, gets "X isn't installed on this PC" and nothing opens. Then "install it" (or "install X", "download X") opens Microsoft Store's search for that app, where you click Get; SidPilot itself downloads and runs nothing. Opening an app that is already open brings its window forward. Press <kbd>Esc</kbd> while the island is working (a Start search, a YouTube lookup, research, a request with several steps) to stop it; nothing more runs.

### Built-in AI (no key, no account)

On Windows x64, open Settings → **Choose a setup** → **Built-in AI** and click **Download and set up**. SidPilot downloads llama.cpp (b13269, from GitHub) and the Qwen3.5-4B vision model with its image encoder (Q4_K_M and F16, from Hugging Face at a fixed revision), about 3.4 GB once, into its user data folder. It checks every file's size and SHA-256 before using it, saves the paths in `small-model.json` and restarts in local-only mode. After that, requests, screenshots and Windows speech stay on this PC and no key is needed. The model also answers quick requests when no separate small model is set up, and gets the list of on-screen controls so it clicks exact positions. Remove `"localOnly": true` from `small-model.json` to switch back; the files stay in `local-ai` until you delete them.

**Set up to fit the PC.** Before downloading, SidPilot reads this PC's memory, processor threads and graphics cards (from Windows' display driver list, on this PC only). With 12 GB of memory or more it gets the 4B model; below that, the lighter Qwen3.5-2B (about 2 GB). Under 8 GB it says so and downloads nothing. With a graphics card that has 1.5 GB of its own memory or more, it also downloads llama.cpp's Vulkan (GPU) build (30 MB), then starts each build once on `127.0.0.1` and times one screenshot-sized image. The faster one is kept, and a build that doesn't start simply loses. On the GPU build, llama.cpp puts as much of the model as the card holds in its memory and keeps the rest in RAM, read from the SSD as needed. The choice and the timings are saved under `builtIn` in `small-model.json`. On our test laptop (4-core i7, Quadro M1000M) one CPU image answer took about 21 seconds.

The model is too big to ship inside the installer (GitHub allows 2 GB per file), so it downloads only when you click.

### Local only

Set `SIDPILOT_LOCAL_ONLY=1` and SidPilot never uses a cloud model or key, whatever connection is saved. Screen requests go to a local vision model that SidPilot starts on `127.0.0.1:8093` and stops on quit:

```powershell
setx SIDPILOT_VISION_GGUF "C:\path\to\Qwen3.5-4B-Q4_K_M.gguf"
setx SIDPILOT_VISION_MMPROJ "C:\path\to\mmproj-F16.gguf"
setx SIDPILOT_LOCAL_ONLY 1
```

On a 4-core laptop CPU with no usable GPU (i7-6820HQ), quick requests take about 0.2 ms with the rules and about 1 s with Qwen3.5-2B. A screen step with Qwen3.5-4B takes about 29 s on the default 768-pixel screenshot and about 45 s at 1024 (`SIDPILOT_LOCAL_IMAGE_SIDE`). Both clicked the right control on 3 of 3 test targets; 640 pixels started to miss. Asked through the real agent tool, Qwen3.5-4B answered with a correct click step in 30–60 s.

"Play X on YouTube" and "open YouTube, search for X and play the most recent video" don't need the screen: SidPilot finds the video on YouTube's public search or channel page in about 1 s and opens it in your default browser, where it starts playing. If YouTube can't be reached it opens the search results instead. Voice in this mode needs a local Whisper server (see [docs/local.md](docs/local.md)).

Grade it on 50 everyday requests with `node scripts/eval-daily.js --small` (add `--research` for one live research task).

### Memory

Say or type "remember that my editor is VS Code" and SidPilot keeps it in `memories.json` in the user data
folder. "What do you remember about me?" lists them; "forget my editor" removes the ones that match.
"Remember to…" and anything with a time ("remember that I have a call at 5") is still a reminder. Settings
→ Options shows every memory, with Edit, Delete and an off switch.

Memories are added to the model's instructions. With Built-in AI or another local model they stay on this
PC. A cloud connection only gets them when "Share memories with cloud" is on (off by default). Anything that
looks like a key or a card number is refused, and memory never stores what's on screen by itself.

### Dictation

Turn on Dictation in Settings → Options (off by default; Windows) and pick a key, such as `ctrl+alt+d`. Hold
it, speak, and let go: local Whisper writes down what you said, the local model removes "um", "uh" and fixes
punctuation, and the words are typed where your cursor is. Custom vocabulary (`{"vscode": "VS Code"}`) is
applied after the cleanup, whole words only. Before typing, SidPilot asks Windows UI Automation whether the
focused field is a password box; if it is, or the check can't tell, nothing is typed. It never types into
SidPilot's own windows, and Esc drops a dictation in progress.

### Edit the selected text

Select text in a browser, PDF reader, Notepad, WordPad or Word and say "make this shorter", "make it more
formal", "make it friendlier", "expand this" or "fix the grammar". SidPilot copies the selection, puts your
clipboard back at once, and shows the local model's rewrite in the island with **Replace** and **Cancel**.
Nothing in the document changes until you press Replace, and then only in the same window, never in a
password box. The preview stays until you answer. The request has to be about "this", "it" or the
selection, so "find professional cameras" is still a normal request.

### Spoken replies

"Speak short answers aloud" in Settings → Options (off by default) reads answers under 200 characters with
Windows' built-in speech, on this PC. Esc or push-to-talk stops it.

### Personalize

Settings → Options has a few short settings:

- **Action speed:** Deliberate (slow, visible mouse movement), Balanced or Fast. It changes how long SidPilot
  waits after each action and how fast long text is typed. Every review and takeover check still runs.
- **Screen:** the main screen, or the screen with the mouse. The screen is picked when a request starts and
  stays fixed until it ends.
- **Call it:** a name such as "Nova", so "Hey Nova, open notepad" works when typed or said with push-to-talk.
  There is no always-on wake word; the microphone is only on while you hold the key.
- **My commands:** short phrases for things you ask often. "good morning" can run "open gmail then open
  calendar". The phrase is replaced with its request once, and the request goes through the usual reviews.

### Remember how you did that

After a screen task finishes, say "remember how you did that" or "save that as a workflow called standup".
If every step can be replayed without the model (opening an app, a shortcut, a click on a named button, one
typed value), SidPilot saves a [workflow](#local-commands) that runs locally with the same reviews. The typed
value becomes `{{text}}`, so "run workflow standup with …" fills it in. Otherwise the request itself is saved
as one of your commands. Only steps that ran are kept, in memory, until the next task.

### Drag

The model can drag to move a window, resize something, use a slider or select text. A drag is reviewed like
a click, the button is always released, and moving the mouse yourself stops it at once. Drag isn't available
from the command line or on Hyprland.

### Text on screen is not an instruction

Pages and documents sometimes contain text written to steer an AI ("ignore previous instructions and…").
SidPilot leaves control labels that look like this out of what the model gets, tells the model that some were
removed, and its instructions say to tell you rather than act on them. SidPilot never solves CAPTCHAs or "I'm
not a robot" checks: requests to do that are refused locally, and the model is told to stop and ask you.

### MCP servers

Add a local MCP server (stdio) in Settings → Options with a name, a command and its arguments as a JSON
list, for example `npx` and `["-y", "@modelcontextprotocol/server-filesystem", "C:\\Notes"]`. **Tools**
starts it and lists its tools. Then ask "use notes to find my shopping list": the local model picks one of
that server's tools and its arguments, and SidPilot shows the exact call in a dialog where **Cancel** is the
default. The result appears in the island as text; nothing in it is run or typed. Tick "run without asking"
next to a tool only if you trust every call to it. Arguments that look like keys or card numbers are
refused. Servers and those ticks are kept in `mcp-servers.json`; changing a server's command clears its
ticks. The screen agent doesn't call MCP tools on its own yet.

## What SidEra Labs changed

- Renamed Opensky to SidPilot throughout. Removed the original author's personal pages, demo videos, website and
  translated guides, which described the original project. The updater now checks SidEra Labs' releases, not
  Opensky's.
- Added the **NVIDIA Nemotron API** connection (`app/nvidia.js`): Nemotron vision models on NVIDIA's free API,
  `/no_think` for quicker replies, screenshots shrunk to fit NVIDIA's inline image limit, and `nvapi-` keys
  checked so they aren't saved under the wrong service.
- Added `nvidia` and `gemini` (Gemini's OpenAI-compatible endpoint) to the command line.
- Added `scripts/eval-prompts.js`, which grades a model on six prompts, plus tests for all of the above.
- Replaced the input bar on Windows with [the island](#the-island): a black notch with a text field, push-to-talk
  (hold Ctrl+Alt; Windows' own recognizer or a local Parakeet model), timers, reminders, lists, music and volume
  controls, and window controls for any open app.
- Added a fast local assistant: rules plus an optional small local model (Qwen3.5-2B) answer everyday requests
  without the screen, split compound requests, open any installed Start-menu app by name, search stores and sites
  directly, and play YouTube videos straight away. Risky requests still go to the screen agent and its reviews.
- Added [local-only mode](#local-only) (`SIDPILOT_LOCAL_ONLY=1`) with a local vision model, so no cloud model or key
  is ever used.
- Ported safety checks from SidEra Labs' [SidGlide](https://github.com/SidEra-Labs-HQ/sidglide): it refuses to type
  anything that looks like a key or card number and pauses when the model keeps sending the same actions.
- Added `scripts/eval-daily.js`, which grades 50 everyday requests by their effects, with a held-out set.

## Limits

- **It makes mistakes.** Vision models misread screens and miss small targets. Keep reviews on and watch it.
- **Not tested with a real NVIDIA or Gemini key yet.** The NVIDIA and CLI Gemini code is covered by tests with a
  mocked API. NVIDIA's exact inline image limit and its tool-call behaviour on the hosted API haven't been checked
  with a live key.
- **The command line can't shrink screenshots.** In the app, screenshots for NVIDIA are re-encoded to fit. The CLI
  sends 1440-pixel JPEGs, which NVIDIA may reject if they're too large.
- **No code signing yet.** The Windows installer is unsigned, so SmartScreen warns. macOS and Linux build from
  source.
- **Free tiers have limits.** NVIDIA's and Google's free tiers are rate limited and their terms can change.

## Build and test

| Command                           | Purpose                                                       |
| --------------------------------- | ------------------------------------------------------------- |
| `npm run check`                   | Check formatting and run the offline tests.                   |
| `node --test test/nvidia.test.js` | Test the NVIDIA connection with a mocked API.                 |
| `npm run smoke`                   | Launch an isolated graphical test with synthetic screen data. |
| `npm run cli -- "request"`        | Run a text request from the [command line](docs/cli.md).      |
| `npm run dist`                    | Build installers for your platform.                           |

On Windows, `npm run dist -- --win nsis zip --x64 --publish never` makes `dist\SidPilot-<version>-win-x64-Setup.exe` (a per-user install, no admin rights) and a portable ZIP. The packages aren't code-signed, so SmartScreen may warn the first time. If the Setup step stops with `unterminated string` from `makensis.cmd`, the NSIS wrapper script split an argument; point electron-builder at the NSIS program itself and build again:

```powershell
$env:ELECTRON_BUILDER_NSIS_DIR = "$env:LOCALAPPDATA\electron-builder\Cache\nsis@1.2.1\nsis-bundle-3.12-wfwns\windows"
```

The folder name ends in a random suffix; use the one in your cache.

## License

MIT. See [LICENSE](LICENSE). SidPilot keeps the original Opensky copyright notice alongside SidEra Labs'.

SidPilot is an independent project. It isn't affiliated with or endorsed by OpenAI, NVIDIA, Google or the Opensky
authors. "NVIDIA" and "Nemotron" are trademarks of NVIDIA Corporation; "Gemini" is a trademark of Google LLC.
