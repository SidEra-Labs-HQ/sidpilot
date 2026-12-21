# Security and privacy

[Report a vulnerability privately on GitHub](https://github.com/SidEra-Labs-HQ/sidpilot/security/advisories/new). Include the version, your desktop setup, steps to reproduce the problem with sample data and the likely impact. Keep keys, recordings, personal screenshots and exploit details out of public issues. Security fixes target the latest release.

Use that channel for suspected approval bypasses, unintended data sharing, exposed credentials or compromised downloads. If a key was exposed, revoke it at the provider. Never send the key in a report. The maintainer will follow up privately, verify the affected versions and coordinate a fix and disclosure with the reporter. Please wait for coordinated disclosure before publishing details.

## Reviewing contributions

Review the latest diff, including tests, generated files, workflow changes and instructions for coding agents. A passing build is only part of the evidence. Ask for a regression test that exercises the failure as well as the successful path.

| If a change touches… | Check before merging |
| --- | --- |
| Clicks, typing or replay | Stop during a wait, change focus and replace the target. No later input should reach the desktop. See [input tests](test/input-guard.test.js) and [workflow tests](test/workflows.test.js). |
| Renderer or approval | Keep sandboxing and context isolation. The command bar cannot approve its own actions, and a broken preview must cancel. See [preload tests](test/preload.test.js) and [Electron smoke checks](scripts/smoke-controls.js). |
| Providers or capture | Document what leaves the computer and when sharing ends. Check credential isolation, redirects, cancellation and cleanup using synthetic data. See [provider tests](test/provider-environment.test.js) and [gateway tests](test/custom-gateway.test.js). |
| Dependencies, CI or releases | Explain new code and permissions. Inspect install hooks, scripts and lockfile changes. Preserve [update verification](test/updates.test.js) and [packaged file checks](test/verify-sources.test.js). |

Before approving a fork’s workflow, inspect what will run. Use read-only permissions and disposable runners for untrusted code. Keep signing and publishing separate. Pin actions to full commit SHAs. Never run PR code in a privileged workflow or give it secrets. See [GitHub’s secure use guide](https://docs.github.com/en/actions/reference/security/secure-use).

## Before you let SidPilot act

SidPilot can click and type in apps with your desktop permissions. A model can misread a request, pick the wrong window or follow malicious instructions on a page. SidPilot uses local approval checks for model actions. The app can’t determine every consequence of a shortcut or click. Keep private windows closed, watch each action and use a separate desktop with sample data when testing.

**Press Stop in the bar or tray to end the session.** You can use the tray even when the bar is hidden. Stop cancels pending work. It can’t undo a click or keystroke that already reached an app. On Omarchy, set up the [stop shortcut](docs/linux.md) before testing.

## What leaves your computer?

| Connection | What gets sent and where |
| --- | --- |
| Built-in commands | No model call. Screenshots replace the clipboard contents. Recordings go to local files. Clipboard managers and sync services may keep copies. Stop any live session first if you want to end sharing. |
| Ollama or MonstarX Studio | Text and screenshots go to the selected local vision server. For speech, Whisper receives command audio on this computer. An exact built-in transcript runs locally without a vision call. Whisper can mishear commands. |
| MiniCPM Live | While listening, one second of audio and a screen image at a time go to Studio’s local MiniCPM server. Replies are text only. The server writes temporary media on disk. A crash or forced exit may leave files behind. |
| ChatGPT via Codex | By default, prompts, selected screenshots and voice clips go to ChatGPT through a local Codex process. With [local Whisper](docs/local.md#using-whisper-with-a-chatgpt-subscription) enabled, microphone audio stays on this computer. Exact navigation shortcuts can run locally. Other spoken requests send the transcript and a screenshot to ChatGPT. If Whisper fails, voice stops. SidPilot uses a temporary thread with a desktop tool. For identical screenshots, SidPilot usually sends an unchanged-screen note with the action result and any enabled control hints. If the screen changed and the next request only waits, SidPilot sends the settled image once more even if it is identical. This can add one image to the model input per screen change. Codex manages sign-in and may keep local logs or apply its own policies. |
| OpenAI Realtime | OpenAI receives microphone audio while SidPilot is listening, plus prompts and selected screen images. |
| [OpenAI-compatible API](#custom-gateways) | The server you choose receives your prompt or transcript, custom instructions, recent conversation, tool results and current screenshots. Whisper processes microphone audio locally. Exact built-in commands bypass the server. |
| Vercel AI Gateway | The model list comes from Vercel’s public catalog without credentials. Whisper transcribes speech on this computer. For model requests, Vercel and the selected upstream provider receive your text, recent conversation, tool results and a current screenshot. Exact built-in commands bypass the gateway. |
| DeepSeek API | Whisper transcribes speech on this computer. For model requests, DeepSeek receives your text, recent conversation, tool results and a current screenshot. Your key is used to list models. Exact built-in commands bypass DeepSeek. |
| NVIDIA Nemotron API | Whisper transcribes speech on this computer. For model requests, NVIDIA (integrate.api.nvidia.com) receives your text, recent conversation, tool results and a current screenshot, re-encoded smaller if needed. Your key is used to list models. Exact built-in commands bypass NVIDIA. |
| OpenRouter API | OpenRouter and the providers it routes to receive text, screenshots and any voice clips. SidPilot uses OpenRouter’s public catalog to list models. |
| TrustedRouter API | SidPilot uses TrustedRouter’s public model catalog without credentials. For model requests, TrustedRouter and the model provider receive your prompt or transcript, custom instructions, recent conversation, tool results and current screenshots. Whisper transcribes microphone audio on this computer. Exact built-in commands bypass the gateway. |
| Gemini Live · Google AI Studio | Google receives your microphone audio and updates from your primary screen throughout a listening session. |
| Gemini Live · OpenRouter | OpenRouter and Google receive the same kinds of audio and screen updates. |
| MCP servers (local stdio) | A server you add in Settings receives the arguments of each tool call you approve (or marked "run without asking"), and returns results that SidPilot shows as text. It runs on this computer with your permissions; anything it sends over the network is up to that server. The local model that picks the tool sees the server's tool list and your request. |

### MCP servers

Only add an MCP server you would trust to run as a program on this computer: SidPilot starts the command you
enter (through `cmd.exe /c` on Windows when it isn't an `.exe`, so `npx` works). The command and its
arguments come only from Settings, never from a model or a tool result.

**Approval:** each call shows a SidPilot dialog with the tool, the server and the exact arguments; Cancel is
the default and no timer or model can press Run. A tool ticked "run without asking" skips the dialog until
you untick it or change that server's command. The local model's choice of tool is untrusted: it can only
pick a tool the server listed, and the dialog still shows what will run.

**Secrets:** arguments that look like API keys, tokens, private keys or card numbers are refused before the
dialog. Tool results are shown, never run, typed or sent to a shell.

**Stored:** `mcp-servers.json` in the user data folder holds the servers (name, command, arguments) and the
ticked tools. Delete a server in Settings to remove it.

### Memory, dictation, edits and speech

- **Memory:** `memories.json` in the user data folder (text you asked SidPilot to remember, an id and a
  time, and the on/off switch). Sent to a cloud connection only when "Share memories with cloud" is on.
- **Dictation and edits:** audio goes to local Whisper and text to the local model on `127.0.0.1`, never to a
  cloud provider. Before typing, a fixed PowerShell script asks Windows UI Automation whether the focused
  control is a password box; the script takes no input, and if it fails nothing is typed. Edits copy the
  selection with Ctrl+C and restore the clipboard right after. The settings `dictationEnabled`,
  `dictationHotkey`, `dictationVocabulary` and `spokenReplies` are saved with the other preferences.
- **Spoken replies:** Windows' System.Speech in a PowerShell process on this PC. The reply is passed as data
  on standard input, never as part of the command.

### Custom gateways

Only connect to a server you trust to see your screen and suggest desktop actions. Use HTTPS for remote servers. HTTP works on `localhost`, `127.0.0.1` and `[::1]`. SidPilot rejects redirects, credentials in the URL, query strings and fragments. The URL is stored in plain text, so keep secrets out of the path too.

Enter an optional bearer key in **Settings → Connection** or set both `SIDPILOT_CUSTOM_BASE_URL` and `SIDPILOT_CUSTOM_API_KEY` before starting SidPilot. The environment key takes precedence only at the matching API root. SidPilot never borrows a key from another provider. Changing the host, port, scheme or path clears the previous saved key and turns off automatic listening. A trailing slash makes no difference.

### Local connections

Use [trusted local servers](docs/local.md). Disable Ollama cloud features and Studio network sharing for offline use. SidPilot restricts these requests to IPv4 loopback, rejects redirects and checks model metadata. The checks can catch a wrong server or model. They can’t authenticate another program running under your account. Keep other users and untrusted software away from the ports. The initial model and server downloads require internet access.

### The island and quick assistant (Windows)

- **Everyday requests stay on your computer.** Timers, reminders, lists, music, volume, opening apps and sites, and file search are matched by fixed rules. When the rules don't match, the text goes to a small model on `127.0.0.1:8092` (`SIDPILOT_SMALL_BASE_URL` changes it). That model can only pick one of the same fixed commands, which the rules then check again. It never runs a shell command, and anything about the screen goes to your normal connection.
- **Opening a site** goes to the fixed web address in the built-in list, or to a domain you said yourself, over `https`. Web and YouTube searches open DuckDuckGo or YouTube results in your browser.
- **Research** (`research …`, `look into …`) is the one new destination. It sends your topic to `html.duckduckgo.com`, then downloads up to four result pages over `https` (600 KB each). The page text is summarized by the local small model only. Nothing goes to your cloud connection. To show the work, it also opens the DuckDuckGo search and up to three of the `https` pages it read in your default browser. "Search for X and open the first result" reads the same DuckDuckGo result list and opens only the top `https` link.
- **Opening apps (Windows):** an app opens from its Start menu shortcut with `shell.openPath`, or by its Start ID through `explorer.exe shell:AppsFolder\<id>` (spawned directly, no shell; the ID must match a fixed pattern), or its fixed command. The Start list comes from `Get-StartApps` (a fixed PowerShell command) at start-up and again, at most every 10 seconds, when a name isn't found. A Squirrel app with no `app-*` folder or a Start entry whose `.exe` is missing counts as not installed. "Install X" opens `ms-windows-store://search/?query=<name>` with `shell.openExternal`; the name must be 2–40 letters, digits, spaces or `. & ' + -`, and "install it" uses only the app the island just reported missing. The Store shows the app and you choose whether to install it; SidPilot downloads and runs nothing.
- **Window controls (Windows):** close, minimize, maximize, restore and switch-to use `user32.dll` through koffi: `EnumWindows` lists visible top-level windows (not tool windows, the taskbar, the desktop or SidPilot's own), and a window matches only if its title is the app's name or ends with " - <name>", or its program is the app's own `.exe`. Every target is collected before the first action. Close posts `WM_CLOSE`, the same as the window's × button, so an app with unsaved work still asks; nothing is force-closed. Closing comes only from your own words, never from the small model's rewrite. Switch-to briefly shares the front window's input queue (`AttachThreadInput`) so Windows lets the focus move; no keys are sent.
- **Store searches:** "go to walmart and find …", "search ebay for …" and similar open the site's own search page (Amazon, Walmart, eBay, Best Buy, Target, Newegg, Etsy, GitHub and others in a fixed list) over `https` in your browser, with the search words URL-encoded. Nothing is fetched by SidPilot itself.
- **Esc:** while the island or the agent works, <kbd>Esc</kbd> is a global shortcut that aborts the request (its downloads and model calls) and runs no further step. It is released when the work ends.
- **Now playing** runs a fixed, read-only PowerShell script every 5 seconds to read Windows' media controls. No request or model text is passed to it.
- **Push-to-talk:** while SidPilot runs, it checks whether Ctrl and Alt are held together. Holding them starts the microphone; a tap under a quarter second does nothing.
- **Start menu search (Windows):** "open <name>" for an app outside the catalogue, or after a failed direct launch, presses Ctrl+Esc, types the name and presses Enter. Only the name of an app installed in the Start menu is typed (read once at start-up with `Get-StartApps`, a fixed PowerShell command), so Start's best match is that app and a name never goes to web search; an app that isn't installed is not searched. Only a name the person said or typed is used, never the small model's rewrite; it must be 2–40 letters, digits, spaces or `. & ' + -` (no paths, colons, slashes, quotes or switches), at most five words, and never part of a request to type, run, delete or install. SidPilot waits for held modifier keys to be released, types only once the foreground window is the Start menu, checks it is still in front before Enter, and stops if you take over.
- **Parakeet speech:** with `SIDPILOT_SPEECH_PYTHON` (an absolute `python.exe`) and `SIDPILOT_SPEECH_MODEL` (a folder with `tokens.txt`) set, SidPilot runs `python -I app/sherpa-speech.py <model folder>` instead of the Windows helper: isolated Python, no shell, the same four commands on stdin. It opens the default microphone only between key down and key up, keeps that audio in memory for one decode and never writes or sends it. The Python packages (sherpa-onnx, sounddevice, numpy) and the model are installed by you, outside SidPilot.
- **Windows speech:** in local-only mode (or with `SIDPILOT_SPEECH=windows`) SidPilot keeps one `powershell.exe` running `app/windows-speech.ps1`, a fixed script with no shell and no outside code, using Windows' offline recognizer (System.Speech). It receives only `start`, `stop`, `cancel`, `quit` and, once, the installed app names as JSON, filtered to plain words. It opens the default microphone only between key down and key up; no audio is stored or sent anywhere. Recognized words are handled like typed text, so every approval still applies.
- **Browser tabs:** tab commands (`new tab`, `close this tab`, `go back`) send the browser's own shortcut only when the window in front belongs to Brave, Chrome, Edge, Firefox, Opera or Vivaldi, checked again just before the keys; otherwise nothing is pressed. `open X in brave` starts that browser's program from its usual install folder with one fixed `https://` URL as its argument, never through a shell.
- **Screenshots:** in a chain of commands, `take a screenshot` copies the screen to the clipboard and writes a PNG of the primary screen to `Pictures\Screenshots` on this PC. It is not sent anywhere. The island is hidden from it.
- **Long tasks:** when a request starts with steps the island knows and goes on with others, the island runs its steps and the screen agent gets the rest with a one-line note of what was done. Requests that mention typing, running or deleting skip this and go to the agent whole.
- **Stored values:** lists, timers and reminders are kept in `island.json` in Electron's user data directory, in plain text. Keep secrets out of them. Set `"island": false` in `preferences.json` to turn the island, the assistant and push-to-talk off.
- **YouTube lookups:** for "play X on YouTube" requests the island fetches public pages from `https://www.youtube.com` (search and channel pages, no account, cookie or key) with the search words, reads at most 3 MB, and opens only `https://www.youtube.com/watch?v=<id>` with an id checked against `^[A-Za-z0-9_-]{11}$`. A redirect to another host is refused. This happens in local-only mode too, because it sends no screen or model data.
- **Local only:** with `SIDPILOT_LOCAL_ONLY=1`, SidPilot ignores the saved connection and its keys, sends no request to a cloud model and uses the vision model it starts from `SIDPILOT_VISION_GGUF` and `SIDPILOT_VISION_MMPROJ` (or Built-in AI's files) on `127.0.0.1:8093`. Built-in AI turns this mode on through `small-model.json`. Screenshots go only to that loopback server.
- **Teach mode and corrections:** "show me how to …" sends the request to your normal connection with drawing actions only. SidPilot checks every batch before it runs and refuses one that would click, type, scroll, press a key, open or record anything, so nothing changes on screen; text drawn on screen gets the same key and card-number check as typing. A correction ("no, the other one") goes to the same connection as the running task. Neither adds a destination or stores anything.
- **Document summaries:** "summarize this page/PDF" presses Ctrl+A and Ctrl+C only when the window in front is a browser, PDF reader (Acrobat, SumatraPDF, Foxit, PDF-XChange) or Notepad, Word or WordPad, checking the window again before each key. It reads the copied text, then puts your clipboard back. The text goes only to the local small model. A long summary is saved as `Documents\SidPilot\Summary <time>.txt` and opened in Notepad; nothing else is written.
- **Built-in AI download:** only after you click **Download and set up** in Settings, SidPilot reads this PC's memory, thread count and graphics cards (Windows' display driver entries, read with `reg.exe`, fixed arguments, no shell; nothing is sent) and downloads only the fixed files that fit: llama.cpp b13269 (CPU build, plus the Vulkan GPU build when a card has 1.5 GB of its own memory) from `github.com`, and Qwen3.5-4B, or Qwen3.5-2B on PCs under 12 GB of memory, with its image encoder from `huggingface.co` at a pinned revision. With both builds, each is started once on `127.0.0.1:8097` or `8098` with a plain grey test image and stopped afterwards; the faster is kept. Redirects are followed by hand and must stay on `github.com`, `huggingface.co` or their download hosts (`*.githubusercontent.com`, `*.huggingface.co`, `*.hf.co`). Each file must match its fixed size and SHA-256; a file that doesn't is deleted and nothing is turned on. The server zip is unpacked with Windows' own `tar.exe` (no shell). Files go to `local-ai` in the user data folder, and `small-model.json` gets their paths, `"localOnly": true` and a `builtIn` note (the PC summary, chosen model, GPU or CPU, and test timings). No key, account or screen data is sent. Only the settings window can start or cancel the download.
- **Control list in local-only mode:** the names and positions of on-screen controls are sent with each screenshot to the local model, because they never leave this computer. With a cloud connection this still needs **Share controls** in Settings.
- **The small model process:** when `SIDPILOT_LLAMA_SERVER` and `SIDPILOT_SMALL_GGUF` (or `server` and `file` in `small-model.json` in the user data directory) name an existing `llama-server` executable and `.gguf` file, SidPilot starts that server on `127.0.0.1` only, without a shell, and stops it when it quits. Nothing is downloaded. A server already answering on the port is used and left running.
- **Typing in the island:** the island takes the keyboard only while its text field is open (Ctrl+Space or a click on the S) and gives it back on Enter, Escape or a click elsewhere. Main accepts typed text only from that focused field, then returns focus to the window you were in and runs it like a bar command. While SidPilot acts, focusing the island counts as taking control, the same as focusing the bar.
- **The bar window** stays loaded but hidden: its page records the microphone, captures screen frames and holds settings. It is shown only while settings are open. Approvals keep their own window.
- Apart from its text field, the island window can't be focused, ignores the mouse except over its own black notch and panel, and is hidden from screenshots, so SidPilot never sends its own island to a model.

### While Gemini Live is listening

**Sharing continues through silence.** A private notification or someone talking nearby can become part of the session. SidPilot samples your primary screen at up to one frame per second and sends extra images with typed commands and the results of actions. In text-only mode, it sends images on demand.

### Active window controls

[Saved workflows](docs/commands.md#save-and-replay-a-workflow) store names and command templates in plain text in the app data directory. Only save templates you trust. Enter private values at replay time, and stop any live audio or video sharing first. SidPilot keeps recognized workflow requests from the bar and local Whisper out of model conversations. Sensitive steps still require approval even if you have reduced prompts for model actions.

SidPilot can read names, roles, locations and local identifiers for supported controls in the foreground window. These checks use macOS Accessibility, Windows UI Automation or Linux AT-SPI on X11. They exclude editable values and password fields. They run during requests, never as a continuous background scan. SidPilot drops the map when you stop or finish a task. Screenshots still cover the primary display.

For [numbered navigation](docs/commands.md#choose-a-control-by-number), SidPilot holds the selected window's control references locally between commands for up to 20 seconds. The overlay receives only badge positions. A numbered click requires local review, including a screen preview, and consumes the list. Stop clears the list. Number commands recognized from typed input or local Whisper do not send the selection or preview to a model.

**Settings → Preferences → Share control names with the model** is off by default. Turning it on adds up to 48 control names, roles and center points to supported model requests. Screen readers may see labels you can’t see in the app, including private text. Filtering can miss sensitive names. Treat the active connection and any upstream model provider as recipients. Changing the connection resets this option. The switch does not control text already visible in screenshots, audio, or previous requests.

By default, SidPilot asks for approval when a model proposes a click, text entry, screen recording, copying a screen region or most key combinations. **Allow once** authorizes one input. Cancel if the target, text or effect looks wrong. A trusted-looking label can be deceptive. Explicit built-in commands can run without a prompt. This review can’t guarantee that an app will handle an action safely.

In **Settings → Preferences → Action approval**, keep **Ask for sensitive actions** selected to review these requests. Opening apps, moving the pointer, scrolling and safe navigation keys do not prompt in this mode. **Ask for clicks only** lets the model type, use keyboard shortcuts, record the screen and replace your clipboard without asking. **Never ask** also allows clicks. A misread request or a malicious page could trigger an action you didn’t intend.

Numbered selections always require approval. SidPilot still checks for target changes, user input, repeated actions and cancellation in every mode. Changing providers or the custom API root restores **Ask for sensitive actions**. Model replies and tool results can’t change this setting.

On Windows and X11, SidPilot checks which window has keyboard focus before a typing or shortcut step and again before sending input. A missing or different window pauses the step, even if the screen looks the same. The window identifier stays on your computer. A previous click can select a window for the next step. Focus can still change after a check, so stay at the keyboard.

For a request such as “point to the pause button”, SidPilot can check for an exact English text match in a frame it has already shared. The text reader runs locally with bundled files. A match can reposition a visual label. It cannot trigger a click. Treat the marker as a suggestion, especially on a changing screen.

Opening Settings or pressing **Stop** ends sharing. The Google connection keeps its session resumption handle in memory. Read [Google’s data-use terms](https://ai.google.dev/gemini-api/terms) before sharing sensitive content, especially on the free tier.

### When SidPilot starts

**Listen automatically on launch** is optional. If you turn it on, the microphone starts when SidPilot opens. With Gemini Live or MiniCPM Live, screen sharing starts too. Turn it off under **Settings → Permissions** to prevent this on the next launch. Switching providers clears the option by default.

**Start SidPilot at login** is also optional. It registers an XDG autostart entry on Linux, a login item on macOS or a Run entry on Windows, depending on your system. SidPilot then starts in the tray without showing the bar. A login start never turns on the microphone or screen sharing, even when **Listen automatically on launch** is enabled; voice only starts after you open the bar and ask. SidPilot records no separate copy of this setting, so **Quit SidPilot** leaves the OS entry in place until you turn the option off.

## Dependency checks

From a reviewed checkout, run `node scripts/check-lockfile.js`, `npm ci --ignore-scripts` and `npm run audit:deps`. [CI](.github/workflows/ci.yml) runs these checks on macOS, Windows and Linux for pull requests and pushes to `main`. Before installation, the [lockfile check](scripts/check-lockfile.js) checks registry tarball URLs, SHA-512 metadata and declared install hooks. The install skips lifecycle scripts. Later build and test commands still execute code from the checkout and its dependencies.

The audit inspects installed dependencies, runs [npm audit](https://docs.npmjs.com/cli/v11/commands/npm-audit/) including build tools and verifies registry signatures and available attestations. A moderate or higher advisory fails the check. Use `npm audit --omit=dev` to see production packages separately. Electron itself is a development dependency, so check both.

SidPilot uses NSIS and ZIP for Windows. The packaging tool also declares a peer for Squirrel.Windows, which brings in an older copy of [glob](https://github.com/advisories/GHSA-c6wh-w8c3-cv3g). The project [npm configuration](.npmrc) disables automatic peer installation. `npm ls --all` reports that missing Squirrel peer. The [dependency check](scripts/check-dependencies.js) allows that specific omission and fails on other dependency problems. The [packaging check](scripts/verify-package.js) also rejects build tools such as `glob` in the desktop app.

These checks cover known npm advisories and package integrity. They cannot establish that all code is safe. They do not audit external model servers, downloaded weights or services you connect to SidPilot.

## Update checks

**Check for Updates** asks GitHub for public releases. The request contains no commands, settings, API keys, screenshots or audio. GitHub receives your IP address. If you opt into daily checks, SidPilot also checks shortly after launch and every 24 hours while running.

SidPilot asks before downloading a package and before restarting. The updater checks the file against the SHA-512 digest in the release metadata. Mac updates also require a valid app signature. The Linux AppImage and its digest come from the same GitHub release, so this check alone cannot protect against a compromised release account.

## Where keys and settings live

- SidPilot ships without provider keys. It encrypts saved keys with Electron’s `safeStorage`. On Linux, it won’t save a key if the only available backend is `basic_text`. You can also use [environment variables](README.md#choose-a-connection).
- On startup, SidPilot keeps its provider credentials in the main process and removes variables ending in `_API_KEY` from the environment it passes to other apps. This leaves your shell unchanged. If an app needs its own key, launch it separately.
- Both OpenRouter connections use the same key. Removing it affects both. TrustedRouter, Vercel AI Gateway, DeepSeek, NVIDIA, Google and OpenAI each have their own key.
- SidPilot stores custom instructions and connection preferences in plain text in Electron’s user data directory. Keep secrets out of custom instructions.

## Linux permissions

On GNOME with Wayland, SidPilot uses the desktop portal. GNOME asks first and shows an indicator while sharing is on. Stop ends the sharing session, and only a new command or voice session starts another. If you let GNOME remember the choice, SidPilot keeps a restore token in its settings folder, readable only by your user. To paste text your keyboard layout can’t type, SidPilot briefly puts it on the clipboard, then restores what was there unless you copied something new.

On Hyprland, `grim` can capture a display without a portal prompt. Input tools run as the current user. Never start SidPilot as root or disable the Chromium sandbox to fix a launch failure.

The [niri and Sway experiment](docs/linux.md#niri-and-sway) accepts four commands directly from the bar and disables voice and model requests. If session detection fails, SidPilot exits before loading saved listening preferences. Keyboard commands are disabled because a focus change can redirect keystrokes. Compositor replies can include window titles. SidPilot checks focus locally and retains only the window and process IDs and output name. Scrolling goes to the pointer, which can be over another window. `screenshot` uses `grim` without a portal prompt and `wl-copy` to replace the clipboard. Clipboard history tools may keep the image.

See the [MIT license](LICENSE) for warranty terms.
