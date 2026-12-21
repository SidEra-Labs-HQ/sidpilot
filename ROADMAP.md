# SidPilot roadmap

**First, make everyday commands dependable.** You should be able to install SidPilot, open an app, scroll a page, type in the intended window and stop the moment you take over. A missed command is frustrating. A command that reaches the wrong window can do harm. We fix that risk first.

The [releases page](https://github.com/SidEra-Labs-HQ/sidpilot/releases) shows what you can download. A change merged into `main` can still be waiting for a release. [Open an issue](https://github.com/SidEra-Labs-HQ/sidpilot/issues/new/choose) to report a result or discuss priorities.

## Now · Windows app and reliability

| Priority | What a good result looks like |
| --- | --- |
| Windows install | The Setup and the ZIP start on Windows 11, including with Smart App Control on. Tell us the Windows build and which package you tried. The packages aren't code-signed yet, so SmartScreen may warn. |
| Chained commands and long tasks | `open brave and open youtube, open another tab and open github` runs every step in order. A long task ("go to github and find repos for X, then summarise the top one") finishes, or stops with a clear reason. Tell us the request, your connection and where it stopped. |
| Input and interruption | Approving by mouse and with the keyboard shortcut each allow just one action. A change of target or your own mouse movement cancels input. Tell us your display scale and input method. |
| Capture and Stop | A failed capture releases its stream, a fresh request recovers, and Stop ends sharing even while a request is still opening. |
| Local voice | On a sample page, typed and spoken `scroll down` behave the same. Tell us which speech engine was ready and whether Stop ended listening. |

## Next · Close the gaps

- **Code signing** for the Windows packages, so SmartScreen and Smart App Control don't block them.
- **App launching.** Check Chrome and Brave on both system and per-user installs, and the case where an app is missing.
- **Linux and macOS packages.** Build and test them on real desktops before they're published. On Linux, check that sharing ends on Stop on GNOME Wayland, and try the [four experimental commands](docs/linux.md#niri-and-sway) on niri or Sway.
- **Regression tests.** Show that replaying a workflow after a manual page change cannot click Next twice, with a simulated desktop that changes focus during approval.

## Later · Larger changes

We'll revisit new providers, wider platform support and longer automation plans once the affected commands have repeatable tests and someone can maintain them. Proposals that expand access need a clear consent model, a way to stop safely and a failure test. A timer expiring is never consent.

## How to help this week

Pick one case above. A single result, including a success, helps. [Open an issue](https://github.com/SidEra-Labs-HQ/sidpilot/issues/new/choose) with the download version or source commit, OS, steps and outcome. Use sample data. [Report vulnerabilities privately](SECURITY.md). If you want to write a fix, [check for work in progress](CONTRIBUTING.md) first.
