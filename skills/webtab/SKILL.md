---
name: webtab
description: >-
  Use the person's Herdr web tab, a real Chromium page drawn in a Herdr tab that you and
  they share, for anything that needs a browser: "open this page / URL / site", "show me
  the page", checking a local dev server, debugging or tracing a website (console errors,
  network requests, performance), and browser logins such as OAuth or SSO
  (`gh auth login --web`, `gcloud auth login`, a CLI that prints a login URL). Prefer it to
  the system browser; its opener falls back to the system browser by itself when there is
  no Herdr window.
---

<!-- Installed by herdr-webtab's install.mjs from skills/webtab/SKILL.md; re-running it rewrites this file. -->

# Web tab

Herdr has a **web tab**: headless Chromium (DevTools on `http://127.0.0.1:{{cdpPort}}`), drawn in
a Herdr tab. The person sees and uses the page while you drive the same browser. It has
its own browser profile, separate from the person's own browser.

- **The opener:** `"{{open}}"` (also `$BROWSER` where the installer could set it: Claude Code, Codex).
- **Your tools:** the `webtab` MCP server (chrome-devtools-mcp attached to that browser).
- **Status:** `curl -s http://127.0.0.1:{{httpPort}}/status` lists the browser's tabs and which are on screen.

## Show the person a page

When they ask to open, show or look at a page, or you want them to see one:

```bash
"{{open}}" --as "<your name>" https://example.com/docs
"{{open}}" --as "<your name>" http://localhost:3000        # a dev server
"{{open}}" --as "<your name>" file:///abs/path/report.html # a local HTML file
```

`--as` is the name the question shows: your own (`Claude Code`, `Codex`, `OpenCode`,
`Antigravity`, ...). Without it the opener guesses, and may only say "An agent".

Herdr asks them first ("Open a web page?"). On **Open** a web tab opens, and Herdr switches
to it unless they turned that off (`switchOnOpen` in the web tab's config). **System browser**
sends it to their own browser instead: some pages belong there (say, where they're already
signed in). The command waits for the answer:

| Exit | Meaning | What you do |
|---|---|---|
| 0 | Shown: in a web tab, or in the system browser (their choice, or the fallback when the web tab can't show it), or the URL printed where there's no display | Go on; the output says which. Their choice of browser is theirs: don't reopen it in the web tab |
| 3 | They said no | Don't open it another way; ask what they want |
| 4 | No answer in time | Tell them; don't retry on a loop |
| 1 | Not a web or file URL, or bad arguments | Fix the call |

Only `http`, `https` and `file` URLs open.

## Your own work: debugging, tracing, driving

- Use the **`webtab` MCP tools**: `new_page`, `navigate_page`, `take_snapshot`, `click`,
  `fill`, `list_console_messages`, `list_network_requests`, `performance_start_trace`, and so on.
  Playwright or Puppeteer can `connectOverCDP("http://127.0.0.1:{{cdpPort}}")`.
- **Open your own page** (`new_page`); don't navigate the page the person is looking at
  unless they asked. Don't close tabs you didn't open.
- **Say who you are** once, so the tab's badge names you:
  `curl -s -X POST "http://127.0.0.1:{{httpPort}}/claim?name=<your name, URL-encoded>"`.
- **Let them follow along without interrupting them:** put your page in a Herdr web tab
  *behind* the one they're on. There's no question and their view doesn't move:

  ```bash
  "{{open}}" --background http://localhost:3000/checkout
  "{{open}}" --background --target <CDP target id>   # a page you already opened with new_page
  ```

  Tell them it's there. Don't use `--background` for a page they asked to see: that one
  goes through the question above.

## Logins and OAuth

- In Claude Code and Codex, `$BROWSER` is the opener, so a CLI that opens a login page
  (`gh auth login --web`, `gcloud auth login`, Python's `webbrowser`) asks the person and
  opens it in a web tab. Elsewhere (OpenCode, Antigravity) set it on the command yourself:
  `BROWSER="{{open}}" gh auth login --web`. The callback to `localhost` works because the
  browser runs on this machine.
- Some tools ignore `BROWSER` (macOS `open`, npm's `open` package). When one prints a
  login URL, open that URL yourself with the opener.
- **The person types every password, one-time code and secret.** Never fill them in, never
  read them off the page, and don't take snapshots or screenshots while a login page is
  up. Wait for the CLI to say it's done.
- **Logins stay in the web tab's browser profile**, where any agent driving it can use
  them. Use a signed-in site only for what the person asked.

## When it isn't there

- No Herdr window on this machine (say, you run on another machine): the opener uses the
  system browser, or prints the URL where there is no display, and says why. Tell the
  person what happened.
- No `webtab` MCP tools in this session (the installer registers them with Claude Code,
  Codex, OpenCode, Antigravity and pi; a session started before that doesn't have them): drive the browser through CDP on port
  {{cdpPort}} if `/status` answers, else say the web tab isn't running. Never install
  anything to get a browser.
