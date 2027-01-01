# Changelog

## Unreleased

- **Closing a web tab closes its browser pages.** Before, every web tab left its pages open in the browser,
  so they piled up. The engine now remembers which pages each web tab opened (its first page, and tabs
  opened in it), and when the web tab closes, closes those, except one another web tab shows. Pages an
  agent opened stay. The mod's `close()` also runs when Herdr quits and can't tell which, so the engine
  waits a moment (`release-soon`): a page a view takes up again (a reload) stays, and with Herdr no longer
  running (a quit) every page stays, so the web tabs find them after a restart.
- `install.mjs --link <app home>`: a second window's app home on the same machine (Linux or macOS) shares
  this one's web tab through links to its mods and `data/webtab`: one engine, one browser and one
  identity for both windows. Each window's requests still land in that window, since its terminals
  carry its `HERDR_APP_HOME`. `uninstall.mjs --link` takes only those links out.
- **Where a web tab runs, when Herdr spans machines.** A web tab is a Herdr tab, and every window showing
  its space draws it, so each started its own browser on its own machine with the same URL, and nothing
  said so. Each app home now has an id and a name (the installer sets `instance` and `label`), and a web
  tab records the one whose browser runs it as its `home` (an agent's request: the agent's machine; a
  clicked link: the window clicked in). A window elsewhere starts no browser for it: it shows where the
  tab runs and offers **Open a separate copy here**. The toolbar names the machine when others are
  connected; the question says where a `127.0.0.1` sign-in returns, and for a link clicked in another
  machine's terminal, that this machine's browser gets the page. Tabs from before keep working as before.
- The question ("Open a web page?") has a third answer, **System browser**: the person sends that page
  to their own browser instead of the web tab (some pages belong there, such as a site they're signed
  in to). `webtab-open` starts it and exits 0, saying it was the person's choice.
- **Terminal links:** Ctrl-click (Cmd-click on macOS) on a web link in any Herdr terminal asks the same
  question as `webtab-open` (Open: a web tab in that terminal's space; System browser; Cancel;
  `mods/webtab/link.js`). A link handler must answer within 30 s, so it puts the dialog up with the
  request as props and the dialog acts on the answer itself. It's for sign-ins that only print a URL,
  like `aws sso login --use-device-code` and `az login --use-device-code`, or anything in an ssh
  session. A `localhost` address printed on another machine, a non-web link, or no Chrome/Chromium
  here goes to the next link handler and then the system browser. Herdr adds the mod to your personal
  layouts' `link_handlers` the first time it sees it; a shipped layout needs cloning first.
- `webtab-open` falls back to the system browser whenever the web tab can't show the page, not only
  without a Herdr window: also when the webtab mod isn't installed in the app home, or no Chrome or
  Chromium is found. And the `BROWSER` launcher opens the system browser by itself when the opener is
  gone (the mod removed by hand), so everything that honours `BROWSER` still gets a browser.
- Fix: a web tab the question ("Open a web page?") opened didn't get the keyboard: typing did nothing
  until the person clicked outside the tab and back. The dialog opened the tab and then closed, and
  closing a dialog hands the keyboard back to what it covered (the tab behind). It now closes first,
  then opens the tab. Found signing in to GitLab (glab auth login --web) through the web tab.
- **Other agents:** the `webtab` skill also goes in `~/.agents/skills` (Codex, Antigravity, OpenCode
  read it) and no longer speaks only to Claude Code; agents name themselves with `--as`. The MCP
  server is registered with OpenCode and Antigravity too (their CLIs; uninstall takes only our entry
  out of OpenCode's `opencode.json`, which has no remove command). `BROWSER` is set for Codex through
  a marked `[shell_environment_policy]` table, unless `config.toml` has one of its own.
- **`webtab-open`**: agents show the person a page in a web tab after asking. Herdr shows "Open a
  web page?" (who asks, the site, the full URL); on Open a web tab opens and Herdr switches to it
  (`switchOnOpen`, default on). `--background` opens an agent's own page behind the current tab with
  no question. With no Herdr window it falls back to the system browser (or prints the URL where
  there's no display). Only `http`, `https` and `file` URLs. The installer puts a launcher in
  `data/webtab/bin`, sets it as `BROWSER` for Claude Code (so login pages from `gh auth login --web`
  and the like go through it; a `BROWSER` of your own stays), and installs a `webtab` Claude Code skill.
  The agent note says the same for other agents. New mod: `webtab-ask` (the question).
- Fix: typing never reached the page. `init()` stored the props key as `this.key`, which replaced the
  `key(e, cx)` key handler, so every keystroke threw inside `on_key_down` (Herdr shows no error);
  clicks worked. A static test now checks that no mod field shadows one of its methods. The engine's
  debug log now notes each key and text input, by kind and length only.
- Fix: on a high-resolution display the page flickered. Chrome's screencast ignores the emulated device
  scale, so stream frames were 1x (blurry) and swapped with the 2x screenshot taken once the page was
  still. Chromium now starts with a real device scale (`--force-device-scale-factor`), so every frame
  is 2x. Found on macOS (Retina); `test/frames.test.mjs` runs its engine at scale 2.
- Fix: the page jumped to twice its size for about 60 ms now and then. Right after a screenshot, Chrome
  reports some screencast frames' size in device pixels, and the engine drew them at that size. A frame
  is now drawn at its own pixels over the display scale, read from the JPEG. (Herdr's `image()` was
  checked on its own: swapped 1x and 2x files always draw at the size asked.)
- Fix: the installer recorded Homebrew's versioned node (`/opt/homebrew/Cellar/node/<version>/bin/node`),
  which a `brew upgrade` deletes. It now records the node on `PATH` when that is the same program.
- Docs: Vivaldi doesn't work as the browser: headless, it still draws its own interface inside the
  window, so the page gets a small crop of it.

- **Guard** ([docs/guard.md](docs/guard.md)), our take on StructuPath's herdr-guard for the desktop
  app: a `PreToolUse` hook for Claude Code (Bash, PowerShell) and Codex (Bash) that blocks commands
  that can't be undone and asks first about risky ones; a watcher that flags risky commands typed into
  Herdr's shell terminals as Herdr notifications; an audit log with secrets redacted; your own rules
  in `data/webtab/guard/rules.json`; `--test` and `--recent` from the command line. `--no-guard`
  skips it, and `uninstall.mjs` removes only its own hook entries.
- **Observe-only** (👁 in the toolbar, or `"observe":true` in props): the person watches an agent
  drive and their input never reaches the page. The engine enforces it, not just the view.
- **Console strip** (▤ in the toolbar): the page's console messages, uncaught errors and failed
  requests, live under the page, with error and warning counts on the button; capped at 100 messages
  a second so a page logging in a loop can't flood Herdr.
- Community files: a full [CONTRIBUTING.md](CONTRIBUTING.md) (repo layout, how we work and test,
  Guard rule guidelines, pull request checklist), a Code of Conduct (Contributor Covenant 2.1),
  SUPPORT.md, issue forms (bug, Guard rule, feature), a pull request template, and Dependabot for
  the CI actions. Testing docs updated with the new tests, a live Claude Code check of Guard, and
  five mutation checks.
- Tests: the installer test now always uses random ports (an earlier version could reach a real
  engine on the default ports).
- Fix: typing straight after a click could overtake the click (the engine checked the click for a
  `<select>` first, while keys and text went straight through), so the first characters landed
  outside the field just clicked. Keys and text now wait in the same line as the pointer. Found as a
  "flaky" test; the test now types with no pause and failed 4 of 4 runs before the fix.
- Fix: the engine called `killTree` without importing it when Chromium wouldn't open its DevTools port.
- Docs: the full R&D log ([docs/research.md](docs/research.md)), every test and why it exists with
  screenshots from testing in Herdr ([docs/testing.md](docs/testing.md)), a complete technical
  walkthrough ([docs/how-it-works.md](docs/how-it-works.md)), and the experiment scripts
  ([experiments/](experiments/README.md)).

## 0.2.0

The first public release.

- A browser tab drawn natively in Herdr: tab strip, toolbar, dropdown menus, dialogs, a "who's
  driving" badge, and frames at the display scale.
- The engine starts on demand (from the web tab or an agent's MCP server); `--autostart` is optional.
- One-command install for Claude Code, Codex and pi (chrome-devtools-mcp 1.14.0, pinned), with an
  agent note in `AGENTS.local.md`; `uninstall.mjs` reverses it.
- Security: a token on the mod socket, Origin and Host checks on the HTTP API, no
  `--remote-allow-origins`, and only numbers interpolated into page scripts.
- Fixes found while testing: web tabs with equal props shared their state; renaming the wrong Herdr
  tab; a reload leaving an old copy streaming; the engine not recovering when Chromium died; titles
  of tabs agents opened never showing; quick tab switches racing; Chromium's blank start tab lingering;
  the page on screen freezing when an agent opened a tab next to it (each web tab now gets its own
  browser window, and agents' tabs land in a separate "dock" window); a relaunch failing while the old
  Chromium still held the profile; CDP commands that never answered stalling a view; pages that never
  move showing no frame on some headless builds.
