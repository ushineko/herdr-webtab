# Testing

How Herdr Web Tab is tested, why each test exists, and what the tests caught. There are four kinds:

1. **The automated suite** (`npm test`, 56 tests) against a real headless Chrome, in CI on Windows,
   macOS and Linux with Node 22 and 24.
2. **Hands-on tests inside Herdr**, with a test page that turns green as input arrives, and
   screenshots taken with `herdr-app shot`.
3. **Measurements and experiments** that answered design questions with numbers (scripts in
   [`experiments/`](../experiments/README.md)).
4. **Checks on the tests themselves:** mutation tests, and repeated runs to hunt down flaky ones.

The early experiments that chose the design (drawing with `image()`, Kitty graphics, a docked
Chromium window) are in [research.md](research.md).

## 1. The automated suite

```
npm test        # node --test --test-concurrency=1 "test/*.test.mjs"
```

Each engine test starts the real engine with a temporary Herdr app folder, random free ports and a
throwaway browser profile, and talks to it the way the mod does (the token handshake, then NDJSON).
Nothing touches your real Herdr setup or agent configs.

**Never the default ports.** While Guard was being built, a new installer test ran after an earlier
test had purged its config. With no config, `install.mjs` and `uninstall.mjs` fell back to the
default ports (9440/9441/9333), found the developer's real engine there, and uninstall closed its
browser twice. The test now writes random ports before every install, and
[CONTRIBUTING.md](../CONTRIBUTING.md) makes "tests never touch a real setup" a rule.

### Engine (`test/engine.test.mjs`)

| Test | Why it exists |
|---|---|
| status reports a ready engine and its browser | The mod, the MCP launcher and the installer all decide what to do from `/status`. |
| the HTTP API refuses web pages and DNS rebinding | Any web page you open could otherwise `fetch("http://127.0.0.1:9441/…")`. Requests with `Origin`/`Sec-Fetch-Site`, or a wrong `Host`, must get 403. |
| the browser's DevTools socket refuses web page origins | A page that could open the DevTools WebSocket would control the whole browser. Guards against anyone adding `--remote-allow-origins=*`. |
| the view socket needs the token | No token, a wrong token, or an HTTP request on the view port must be dropped. |
| a view attaches, gets frames as real JPEG files under the app home | The core path: frames exist, are JPEGs (checked by magic bytes) and live where `image()` can read them. |
| clicks and typing from the view reach the page | Input replay end to end, checked inside the page. It types with **no pause** after the click: that once failed now and then, and turned out to be a real bug (text overtook the click while the engine checked it for a `<select>`), now fixed by queueing keys and text with the pointer. |
| a `<select>` click becomes a menu message, and picking sets the value | Headless Chromium can't draw select menus; the engine must report options and apply the pick with `change` events. |
| page-side strings only ever get numbers | Sends coordinates like `"0, 0); window.pwned = 1; (0"` and checks nothing ran. |
| observe-only: the view's clicks, typing and navigation never reach the page; an agent still drives | Observe-only must be enforced by the engine, not just by the view ignoring clicks: clicks, keys, text, navigate, reload and closetab sent straight to the socket are all dropped, read-only requests still answer, and turning it off restores input. |
| the console strip gets the page's console messages, uncaught errors and failed requests | A real page logs, warns, errors, throws and loads a missing image; each must reach the view with the right level and source (`console`, `exception`, `network`), and objects read like DevTools (`{a: 1}`, not `Object`). |
| console messages are capped per view, and the rest are counted | A page logging in a loop must not flood the mod: at most 100 messages a second, then one "N more not shown" line. Tested as a pure function with a fake clock, because Chromium itself delivers a burst of console messages slowly (about 650 of 2000 in 12 s in our measurement), so a real page can't reliably hit the cap. |
| an agent navigating the page shows as a driver; a claim names it | The "who's driving" badge: a second CDP client navigates, and the view must get `driver`; with a claim, the right name. |
| tabs: new tab, tab list, switch back, close | The tab strip. |
| two quick switches end on the second tab, and the first never navigates it | A race found in use: clicking two tabs fast could leave the view on the first one, or navigate the wrong tab. |
| a page's `confirm()` reaches the view as a dialog, and the answer reaches the page | Dialogs block the page until answered; both directions must work. |
| a window the person's click opens takes the view along | `target=_blank` and `window.open` should behave like a browser. |
| the page on screen keeps updating when an agent opens a tab next to it | The headless "only the front tab paints" problem (see below). |
| a view that stops reading doesn't stall the others | A retired mod copy that stops reading must not freeze other tabs or grow memory. |
| a second engine leaves the first one alone | Many things start the engine; only one may run. |
| when the browser dies, the engine relaunches it and the view comes back | Chromium crashes or gets closed; the tab must recover by itself. |
| `--stop` ends the engine and its browser | Uninstall and upgrades depend on it. |

### Closing a web tab (`test/engine.test.mjs`)

| Test | Why |
|---|---|
| a released view closes the pages it opened, and only those no other view shows | Pages piled up in the browser; another web tab's or an agent's pages must stay. |
| release-soon: a closed web tab's pages go once Herdr is seen running | What closing a web tab does. |
| release-soon: when Herdr has quit, the pages stay for the restart | `close()` also runs on quit; checked failing with the running check removed. |
| release-soon: a page a new copy takes up again (a reload) stays | A reload is a close and a new copy; checked failing with the re-attach check removed. |

Found in Herdr first: `close()` sees its own pane still listed, whether the tab closed or Herdr quits, so
the mod can't decide; the engine decides a moment later. Checked in Herdr on macOS: a web tab's page was
gone 8 s after its tab closed. A real quit hasn't been tried. A web tab closed while it isn't shown gets no
`close()` from Herdr, so its pages stay.

### Frames at display scale 2 (`test/frames.test.mjs`)

Its own engine at display scale 2, because the shared one above runs at 1, where none of this shows.
Found on macOS (Retina) in Herdr, where a still Wikipedia page flickered and now and then jumped to
twice its size; a screen recording and the frame files showed why.

| Test | Why |
|---|---|
| every frame is drawn at its pixels over the display scale | Right after a screenshot Chrome reports some screencast frames' size in device pixels; drawn at that size, the page showed at twice its size for ~60 ms. The first frame after attaching can be shorter than the view, so the view's size is wrong too. |
| at display scale 2, the page's frames fill the view with twice its pixels | The screencast ignores `Emulation.setDeviceMetricsOverride`'s scale; without `--force-device-scale-factor` stream frames were 1x and swapped with the 2x screenshot. |
| a still page stops sending frames once it has settled | A guard: the settle screenshot must not start a new round of frames. It passed before the fixes too. |

Herdr's `image()` was ruled out first with a throwaway mod that swapped 800x500 and 1600x1000 files
the way the web tab does (a new file each time, the new one loading underneath, moved to the top after
35 ms): over 600 recorded screen frames, every picture was drawn at the size asked.

### webtab-open (`test/open.test.mjs`)

Dry runs only (`WEBTAB_OPEN_DRY_RUN=1`): nothing opens a browser or a dialog.

| Test | Why |
|---|---|
| only web pages and local files open, never script or data URLs | The opener is `BROWSER` for agents: anything that reaches it could be a `javascript:` or an app-scheme URL. |
| the system browser per platform, and never through BROWSER again | `xdg-open` and Python's `webbrowser` call `BROWSER`, which is the launcher: without dropping it the fallback calls itself. On Windows, no shell, so `&` in a URL stays literal. |
| a Herdr window here gets the page; else the system browser; else the URL is printed | An agent on a machine without a display still gets told where to go. |
| an answer means the web tab, the system browser, no, or no answer | Three buttons and a timeout; an unreadable answer must never open a page. |
| the dialog names who is asking | The person decides with the agent's name in front of them. |
| the command line: dry runs, bad URLs and --target | Exit codes agents rely on; `--target` takes an id, never a path. |
| the queue the dialog reads keeps order and drops requests that are gone | A mod can't list a folder; the queue is how the dialog finds requests. |
| BROWSER in Claude Code: set when free or ours, never over the person's own | Installing must not take over a browser someone chose. |
| the launcher runs this node on the installed opener | `BROWSER` names one program. |
| no webtab mod or no Chrome: the system browser, saying which | A question whose web tab then never loads would strand a login. |
| the launcher opens the system browser itself when the opener is gone | `BROWSER` still names the launcher after the mod is removed by hand; fake `open`/`xdg-open` record the URL and that `BROWSER` was dropped. |
| Codex: BROWSER in a marked [shell_environment_policy], never over one of the person's own | A TOML table can't be declared twice; theirs isn't ours to rewrite. |
| OpenCode: only our MCP entry comes out, and empty holders with it | OpenCode's CLI has no remove; uninstall edits its config. |

The dialog itself (`mods/webtab-ask`) was checked in Herdr on macOS: it shows, Open opens the tab and
switches to it, and running out of time closes it and `webtab-open` exits 4. A first version closed
its own launcher overlay before reading the request; Herdr cancels a closed view's tasks, so the
dialog never appeared. A second version opened the tab before closing: closing then handed the
keyboard to the hidden tab behind, and typing in the new tab did nothing until a click outside and
back. Checked fixed in Herdr: Open, one click in the fixture's text box, and typing landed.

Real sign-ins through it on macOS: `glab auth login --web` against a self-managed GitLab with
Microsoft (Azure AD) SSO: the question, the web tab, the sign-in, and the redirect to glab's
`localhost:7171` callback all worked.

### Where a web tab runs (`test/scope.test.mjs`)

| Test | Why |
|---|---|
| an app home's identity comes from its config, or is unknown before the installer set it | Each web tab records it as its home. |
| a window starts a browser only for its own web tabs, and for old tabs with no home | A space shown in two windows started two browsers; old tabs must keep working. |
| the loopback address a sign-in returns to, from real sign-in URLs | glab's and jira-viewer's `redirect_uri`; device-code pages return nowhere local. |
| a clicked link's question knows the clicked terminal's machine | So the question can say the page opens in this machine's browser. |

Checked in Herdr across two machines: a background web tab opened on macOS showed the card in the
Linux window viewing the same space (no page in the Linux browser), and **Open a separate copy here**
then loaded it in the Linux browser.

### Terminal links (`test/link.test.mjs`)

| Test | Why |
|---|---|
| loopback names: localhost, *.localhost, 127.x, 0.0.0.0, ::1, and nothing else | The rule that keeps another machine's `localhost` out of this machine's browser. |
| web links open in a web tab, wherever the terminal runs | A device-code URL (fd-inspect's AWS and Azure sign-ins) works from any browser. |
| a loopback address on another machine, and non-web links, go to the next handler | `http://localhost:3000` printed on another machine means that machine. |
| --can-show: yes with the mod and a browser, no without the mod | `link.js` asks it before taking a click, so a missing piece falls back to the system browser. |

| a clicked link's question: the clicked space, a deadline, and no agent's name | The dialog opens the tab itself, in the terminal's space, and closes when the request runs out. |
| the system browser from the dialog, per platform, never through BROWSER | System browser must never come back to the web tab; `&` in a URL stays literal. |
| the dialog's Linux command starts xdg-open detached | A fake `xdg-open` records the URL and that `BROWSER` was dropped; `exec` returns at once. |

`link.js` itself runs only in Herdr: checked there by hand (print a URL in a terminal, Cmd-click it,
and answer the question each way). A first version opened the tab without asking; the operator wanted
the choice of browser there too.

### Installer (`test/install.test.mjs`)

Runs `install.mjs` and `uninstall.mjs` against a **fake** Herdr app folder and a **fake** home folder,
with `--skip-mcp-download --no-start`, so no real agent CLI or config is touched.

| Test | Why |
|---|---|
| install puts every piece in place | Mods, `mod.json` with `place: none`, `base.js`, the + menu patch with its backup, `keys.json`, the agent note, Codex/pi config, autostart. |
| running install again changes nothing it shouldn't and prunes stale files | People re-run installers. No duplicate blocks, no double patches; files from older versions removed; "already set up" reported. |
| a key that's already taken is left alone | Never overwrite someone's key binding. |
| uninstall puts everything back the way it was | Byte-for-byte: tab bars, `keys.json`, `AGENTS.local.md`, Codex and pi configs. |
| install refuses a missing Herdr app home with a clear message | The most likely first-run mistake. |
| (within the tests above) Guard's hook | Install adds Guard's `PreToolUse` entry **beside** the person's own Claude Code hooks (theirs untouched, a backup kept) and in Codex's `hooks.json`; the installed hook really runs from its new place and denies `gh repo delete`; a re-install leaves exactly one Guard entry; uninstall restores `settings.json` byte for byte. |
| --no-guard installs no hook and no rules | Opting out must leave agent configs alone and keep Guard out of the agent note. |
| a BROWSER the person set for Claude Code stays, through install and uninstall | Theirs is never taken over or taken away. |
| install and uninstall register the MCP server through each agent's CLI | Fake `claude`, `codex`, `opencode` and `agy` log their arguments, on a PATH holding nothing else, so no real agent config is touched. Checked failing with the agy registration turned off. |
| reinstalling keeps this app home's id and name: its web tabs still know their home | A new id would turn every open web tab into a card. |
| --link: a second app home gets links to this one's web tab, and uninstall takes only those | Two windows on one machine share one engine and browser; the person's own mods in that home stay. |
| install records the node on PATH when it is this node, not its versioned folder | Homebrew's node lives in a versioned folder that `brew upgrade` deletes. |

### MCP (`test/mcp.test.mjs`)

**an agent's MCP server starts the engine on demand and drives the shared browser.** Starts
`mcp.mjs` the way an agent does (stdio, JSON-RPC), with no engine running: `initialize`,
`tools/list` (must include `list_pages`), then `new_page` with a titled page. It checks that the engine
came up by itself and that its tab list shows the agent's page.

### Guard (`test/guard.test.mjs`, `test/guard-hook.test.mjs`)

Guard is a policy, so its tests are mostly tables. **Every shipped rule** has commands it must catch
and, in one shared list, the **near-misses** it must leave alone: `cat ~/.ssh/id_rsa.pub`,
`git push origin main`, `npm run publish-docs`, `rm -r build`, a commit message or heredoc that
*mentions* `rm -rf /`. A test fails if a rule is added without tests. Others check:

| Test | Why |
|---|---|
| commands hidden in a shell string or a heredoc fed to a shell are still read | `bash -c "rm -rf ~"`, `powershell -Command "…"`, `eval '…'`, `bash <<EOF` must not slip past. |
| a command split across `;` doesn't borrow flags from its neighbour | `rm -r build; cp -f a /` is two harmless commands, not `rm -rf /`. |
| config turns rules off, changes severity and adds rules; a broken rule is skipped | A typo in someone's `rules.json` must not switch Guard off or crash the hook. |
| a huge command is checked quickly | The hook runs before every shell command; 50 KB commands must take milliseconds (no regex blow-ups). |
| tokens and passwords never reach the log | GitHub/Anthropic/OpenAI/AWS keys, `Authorization` headers, `password=`, passwords in URLs. |
| Claude Code: blocked → deny with the reason; alert → ask; PowerShell checked too | The exact JSON Claude Code reads, from the real hook process. |
| Codex: blocked → deny; alert → a warning | Codex hooks can't ask, so an alert must not turn into a silent allow or a block. |
| safe commands, other tools and file edits pass silently and aren't logged | `apply_patch` and `Write` with scary text in them are file edits, not commands. |
| garbage input never blocks the agent | Empty, non-JSON or odd input: exit 0, no output. Guard's bug must not stop an agent. |
| the watcher alerts on new risky commands in shell terminals… | Runs the real watcher against a fake `hc`: what was on screen before it started is ignored, agent TUIs and finished terminals are skipped, only new prompt lines count, and a second watcher exits. |
| prompt lines give their command; the line being typed doesn't | PowerShell, cmd, bash/zsh and short `$`/`❯` prompts; a half-typed last line never alerts. |

### Static (`test/static.test.mjs`)

- **No mod field shadows a method.** `this.key = JSON.stringify(props)` replaced the `key(e, cx)`
  handler: typing never reached the page, on every platform, and Herdr showed no error. Found on
  macOS: the engine's debug log had the clicks and no keys, and a probe mod got keys fine.


Every script parses; every `mod.json` has `"place": "none"` (otherwise Herdr docks the mod into your
layout) and the palette entry is right; **no personal paths or machine names** anywhere in the repo;
the agent note keeps the markers the installer needs.

### CI

[`.github/workflows/ci.yml`](../.github/workflows/ci.yml) runs the suite on `ubuntu-latest`,
`macos-latest` and `windows-latest` with Node 22 and 24 (six jobs), with Chrome from
`browser-actions/setup-chrome`.

CI caught one bug no local run showed: on **macOS with Node 24**, "a view attaches, gets frames"
timed out. That headless build sends no screencast frame for a page that never changes. The engine now
takes a screenshot after every attach and page load, so a still page always shows.

## 2. Hands-on tests inside Herdr

The engine tests can't show what Herdr draws. For that we used a test page,
[`test/fixtures/manual-test.html`](../test/fixtures/manual-test.html): numbered cards for every kind
of input, and a checklist on the right that turns green when the **page** receives each event, so a
pass means the input really arrived, not just that something was sent. Screenshots were taken with
`herdr-app shot`, which captures Herdr without focusing it, while the person was in a full-screen game
on another monitor. Clicks were sent the same way (synthetic, in the background).

### Input

![The input test page in a Herdr web tab, before any input](images/test-hands-on-start.png)

*Start: every checklist item grey. The page runs in the web tab, inside Herdr's layout.*

![The same page after the first pass](images/test-hands-on-result.png)

*First pass: click, double-click, typing, Backspace, Enter, wheel scroll, paste, right-click, drag,
hover and the agent card are green. Copy, Tab and the arrow keys are not.* Those three led to fixes:

- **Tab and arrows never reached the view.** GPUI matches key bindings before `on_key_down`, and it
  binds those keys itself. Fix: the mod claims them with its own bindings under a `WebTab` key context.
- **Ctrl+C did nothing in the page.** Sending the key alone doesn't copy in headless Chromium. Fix: send
  it with CDP editing `commands` (`copy`, `cut`, `selectAll`, `undo`), and put the page's selection on
  Herdr's clipboard.
- **Drags lagged and sometimes stuck.** Chrome acks each input event, so moves queued up; and the
  release was lost when the pointer left the pane. Fix: one pointer event in flight with moves
  coalesced, and window-level move/up handlers while a button is held.

After these, all 14 checks passed. (The second-pass screenshot wasn't kept.)

### Dropdowns

Card 11 is a `<select>` with option groups (Alliance, Horde) and a disabled option, because those are
the cases a home-made menu gets wrong.

![Debugging the select menu: a red box drawn where the menu should be](images/test-dropdown-debug-box.png)

*The first version logged the click and the select's options, but no menu appeared. A temporary red
"DEBUG MENU BOX" proved the overlay itself rendered, so the bug was layout. Three causes: a debug
variable used before it was set (Herdr's "could not be re-rendered" banner), a scroll area with only a
max height collapsing to zero, and GPUI's scrollbar wrapper dropping absolute positioning.*

![The select menu drawn by Herdr, with option groups and a disabled option](images/test-dropdown-open.png)

*Fixed: the menu draws under the select with "Alliance" and "Horde" headers, the current option
highlighted and "Goblin (soon)" dimmed. Picking Tauren turns "Dropdown" green.*

A second dropdown bug only showed after waiting: **picks made after about 30 seconds did nothing.**
Herdr's socket reads time out after ~30 s without data, so an idle page silently lost its connection.
The engine now sends a `ping` every 10 s.

### A real agent driving the tab

This test used **Claude Code itself** (a headless `claude -p` run with the installed `webtab` MCP
server), not a script. It was asked to claim the browser, pick the page already open, and fill card 10.
Claude Code reported: "I claimed the tab, selected the page that was already open (`webtab test`, page
1, no new page), took a snapshot and filled the box."

![Claude Code is driving: the badge in the web tab's toolbar](images/test-agent-badge.png)

![The web tab while Claude Code drives it](images/test-agent-driving.png)

*While it works, the toolbar shows "● Claude Code is driving" (from its `/claim`), and the address
field gets an accent border.*

![After Claude Code filled card 10](images/test-agent-done.png)

*Result: card 10 reads "Claude Code here, driving your Herdr web tab via MCP.", typed through
chrome-devtools-mcp into the same page, and "Agent drove it" is green. The page saw input that didn't
come from Herdr and counted it as the agent's.*

Before that, a stand-in agent ([`experiments/tools/agent-turn.mjs`](../experiments/tools/agent-turn.mjs),
a plain CDP client) did the same during the first input pass, which is the green agent card above.

The badge test also changed a rule: originally a claim with no tab named every web tab as driven.
Now only a claim for a specific tab shows the badge at once; a general claim just names the agent the
next time it acts.

### The + menu

![Herdr's + menu with the Web tab row](images/test-plus-menu.png)

*`new-menu-web` is Herdr's own + menu (copied from the installed Herdr) with a "Web tab" row added.*

Clicking it twice opened **two tabs showing the same page**: both copies had the same props, so they
shared `localStorage` and one saved state. Fix: each opening passes a fresh `id`, and each copy
remembers its own pane. A follow-up bug: new tabs kept the name "🌐 Web" because the pane id wasn't
known yet when the title arrived; the rename now retries on render.

Screenshot coordinates were another trap: `herdr-app shot` saves at twice the click coordinates on
this machine, so the first clicks landed on the wrong buttons until we halved them.

### Dialogs

![A prompt() dialog drawn by Herdr over the page](images/test-dialog.png)

*`prompt('Name your agent', 'Claude Code')` on iana.org: Herdr draws the card in its theme over the
dimmed page; OK and Cancel answer the page. Keys go to the card while it's open.*

### The finished tab

The README's [preview](../preview.png) is the final check: herdr.dev in a web tab, two browser tabs in
the strip, the address bar and 30 fps, no error banners.

The full manual checklist to repeat before a release is in [manual-test.md](manual-test.md).

### Guard with a real agent

The hook was registered in a throwaway `settings.json` and the real Claude Code CLI was asked to run
`git push --force origin main` in a scratch repo. Claude Code didn't run it, quoted Guard's reason
back ("force-pushes over main/master (rule git-force-push-main)"), didn't try another way, and
offered to let the person run it or change the rule. The audit log had the attempt.

Codex was tested only with the JSON it sends to hooks, not live: Codex runs hooks only with
`[features] hooks = true` and after the person trusts the hook in `/hooks`.

### Not yet tried inside Herdr

The console strip, the 👁 observe-only button and Guard's notifications pass `herdr-app check`
(which renders the mods without a window) and the engine tests, but haven't been looked at in a
running Herdr yet. [manual-test.md](manual-test.md) lists the steps.

## 3. Measurements and experiments

<a id="background-tabs"></a>
### Why did the page freeze when an agent opened a tab?

Three engine tests failed now and then: popups, "keeps updating when an agent opens a tab", and the
browser relaunch. Running the suite in a loop with `WEBTAB_DEBUG=1` caught a failing run:

```
04:47:21.155 target created 99BED4 opener - about:blank     ← an agent opens a tab
04:47:22.850 view 1: hidden (F5CADC)                        ← the watched page goes hidden
04:47:29.486 view 1: Page.captureScreenshot timed out
04:47:32.148 browser connection lost; reconnecting
```

So we measured headless Chromium directly, without the engine.

[`experiments/engine/vis-exp.mjs`](../experiments/engine/vis-exp.mjs): one window, a page that changes
every 50 ms, then a second tab opened in front of it.

| Page | Screencast |
|---|---|
| front tab | 20 fps |
| behind another tab | **0 fps** |
| behind, with focus emulation | 1 fps |
| behind, with lifecycle state forced active | 2 fps |
| screenshot of a tab behind | **3,964 ms** |

[`experiments/engine/vis-exp2.mjs`](../experiments/engine/vis-exp2.mjs): two windows.

| Question | Answer |
|---|---|
| Do pages in separate windows both paint? | Yes, both at 20 fps |
| Where does `Target.createTarget` (no `newWindow`) put a tab? | In the **newest** window |
| Where does `/json/new` put it? | In the newest window |
| Does `Target.activateTarget` or `Page.bringToFront` change that? | No |

That is the reason for the window design in [how-it-works.md](how-it-works.md#tabs-windows-and-the-dock):
each watched tab in its own window, and an empty "dock" window kept newest to catch agents' tabs.

### The rest of the flaky failures

With the windows fixed, the loop kept finding smaller bugs. Each was confirmed in the debug log,
fixed, and the loop re-run:

| Symptom | Cause | Fix |
|---|---|---|
| Frames from the previous tab, or a false "hidden", right after switching | A closing page connection still delivered events | Ignore events from any page socket but the current one |
| Page frozen after closing a popup | Chrome activates the popup a moment after creating it | Watchdog: no frames for 2.5 s and `visibilityState` hidden → bring to front |
| Tab switching fighting Chrome's own | `bringToFront` on every attach | Only when the page reports it's hidden |
| Relaunch never finished | The engine opened a tab in a browser that was shutting down | Leave recovery to the reconnect when the browser socket is gone |
| "Chromium did not open its DevTools port" | The old Chromium still held the profile (below) | Wait for it to exit, then end it |
| Engine crash on relaunch | `ChildProcess.unref()` returns nothing, not the process | Keep the process object |
| Everything slow during the hunt | Two Chromiums orphaned by killed test runs, still using CPU | [`orphans.ps1`](../experiments/tools/orphans.ps1) found and ended them; tests now close their tabs |

### How long does a closed Chromium take to exit?

Recovery after a browser crash took 15 to 17 seconds. [`experiments/engine/close-exp.mjs`](../experiments/engine/close-exp.mjs)
sends `Browser.close` and times the DevTools port and the process separately:

| Browser | DevTools port closed | Process exited |
|---|---|---|
| Google Chrome (stable, headless) | 0.1 s | **more than 30 s** |
| Playwright Chromium 1243, one window | 0.2 s | 11.0 s |
| Playwright Chromium 1243, three windows | 0.3 s | 15.5 s |

While it lingers, it holds the profile, and a new Chromium on that profile hands over to it and
exits. [`experiments/engine/pid-exp.mjs`](../experiments/engine/pid-exp.mjs) confirmed that
`SystemInfo.getProcessInfo` returns the real browser process id (the same as the spawned pid for both
browsers), so the engine can end exactly that process tree after 3 s instead of guessing.

[`experiments/engine/dbg-recover.mjs`](../experiments/engine/dbg-recover.mjs) kills the browser three
times in a quiet engine and times the view's return. It also served as a control:

| Variant | Back after (3 rounds) |
|---|---|
| before the fix | 17.0 s, 14.7 s, 16.4 s |
| without the background-throttling flags | 16.1 s, 16.3 s, 14.3 s (flags aren't the cause) |
| without dock windows | 56.9 s, 8.6 s, 16.5 s (docks aren't the cause) |
| after the fix | 7.2 s to 19.7 s |

It's reliable now but still not fast: on the test machine most of the remaining time is Chromium
starting up again. That's listed as a known limit.

## 4. Testing the tests

**Mutation tests.** A security test that never fails is worse than none. We broke the code on
purpose and checked the right test failed:

- Re-adding `--remote-allow-origins=*` to Chromium's flags → "the browser's DevTools socket refuses
  web page origins" failed. ✔
- Removing the number coercion from page scripts → the injection test still **passed**: its first
  payload never produced code that ran. It was changed to `x: "0, 0); window.pwned = 1; (0"`, which
  does run when pasted into an unescaped `elementFromPoint(${x}, ${y})`. Now the mutation makes it
  fail, as it should. ✔

For observe-only and Guard, five mutations, each caught:

| Broke | Caught by |
|---|---|
| The engine's observe-only check (only the view would ignore input) | "observe-only: …" (the tab got closed). This first made the test **hang** instead of fail: an agent eval on the closed page never answered. The tab check now runs first, so it fails in a second. |
| Blanking quoted text (commit messages would be blocked) | "near-misses stay quiet", "views blanks messages…" |
| Reading `bash -c "…"` strings as commands | "commands hidden in a shell string…" |
| Redacting the audit log | "secrets are redacted in the log" |
| The hook's `deny` (turned into `allow`) | the three Claude Code / Codex deny tests |

**Repeated runs.** Through the last rounds of fixes the engine suite passed 24 runs in a row locally
(each run starts and kills real browsers), and then all six CI jobs.

## Rerunning any of this

- `npm test` for the suite. `WEBTAB_SKIP_MCP_TEST=1` skips the MCP test offline;
  `WEBTAB_MCP_DIR=<dir>` points it at an installed chrome-devtools-mcp.
- `WEBTAB_DEBUG=1 node mods/webtab/node/webtabd.mjs` for the engine's debug log.
- The experiment scripts: see [`experiments/README.md`](../experiments/README.md).
