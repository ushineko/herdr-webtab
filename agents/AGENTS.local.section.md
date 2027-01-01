<!-- herdr-webtab:start (written by herdr-webtab's install.mjs; edit outside these markers) -->
## Web tab: a browser the person and agents share

Herdr has a **web tab** (the `webtab` mod): a real Chromium page drawn inside the window. The person
watches and uses it while agents drive the same browser.

- **The browser:** headless Chromium with its DevTools protocol on `http://127.0.0.1:{{cdpPort}}`.
  It starts on demand: when a web tab opens, when the `webtab` MCP server starts, or with
  `node "{{engine}}" --detach`.
- **For agents:** the MCP server **`webtab`** (chrome-devtools-mcp attached to that browser) is set
  up for {{agents}}. Playwright or Puppeteer can `connectOverCDP("http://127.0.0.1:{{cdpPort}}")`.
- **Prefer it to the system browser** for anything that needs a browser: opening a page the person
  asked for, a dev server, debugging or tracing a site, and browser logins (OAuth, SSO).
- **Show the person a page:** `"{{open}}" --as "<your name>" <url>` (http, https or file). Herdr asks them first; on
  Open a web tab opens and is shown, on System browser their own browser gets it. It waits: exit 0
  shown (either way), 3 they said no (don't open it another way), 4 no answer. With no Herdr window here it uses the system browser and says so.
- **Your own debugging or driving:** `"{{open}}" --background <url>` (or `--background --target <CDP
  target id>`) puts your page in a web tab behind the person's, without asking and without moving
  their view. Tell them it's there.
- **Logins:** point a CLI that opens a login page at the opener (`BROWSER="{{open}}"`; Claude Code
  and Codex have it set). The person types every password and code; never fill them in, read them, or
  snapshot a login page. Logins stay in this browser's profile: use them only for what was asked.
  Every browser tab is in the web tab's tab strip; 🤖 marks tabs an agent is driving.
- **Say who you are** before driving, so the badge names you instead of "An agent":
  `curl -s -X POST "http://127.0.0.1:{{httpPort}}/claim?name=Claude%20Code"` (add `&target=<id>` for one tab).
- **Status:** `curl -s http://127.0.0.1:{{httpPort}}/status` lists the tabs and which ones are on screen in Herdr.
- **Etiquette:** open your own tab (`new_page`) instead of navigating the one the person is viewing,
  unless they asked. Don't close tabs you didn't open. This browser profile is separate from the
  person's own browser; it is signed in only where they signed in here.
- **Observe-only:** a web tab opened with `"observe":true` in its props (or the person's 👁 button)
  drops the person's input, so they can watch you work without nudging the page.
{{guardNote}}
<!-- herdr-webtab:end -->
