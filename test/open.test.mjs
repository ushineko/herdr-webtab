// webtab-open: which URLs it takes, where it sends them, who it says is asking, the request queue the
// dialog reads, and BROWSER in Claude Code's settings. Dry runs only: nothing opens a browser or a dialog.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { checkUrl, systemOpener, route, whoIsAsking, updateQueue, parseArgs, outcome } from "../mods/webtab/node/open.mjs";
import { setBrowserEnv, removeBrowserEnv, launcherFiles, addCodexBrowser, removeCodexBrowser, removeOpenCodeMcp } from "../mods/webtab/node/common.mjs";

const OPEN = path.resolve("mods/webtab/node/open.mjs");
function cli(args, env = {}) {
  try {
    const out = execFileSync(process.execPath, [OPEN, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, WEBTAB_OPEN_DRY_RUN: "1", WEBTAB_OPEN_NO_HERDR: "1", HERDR_APP_HOME: fs.mkdtempSync(path.join(os.tmpdir(), "webtab-open-")), ...env } });
    return { code: 0, out };
  } catch (e) { return { code: e.status, out: String(e.stdout), err: String(e.stderr) }; }
}

test("only web pages and local files open, never script or data URLs", () => {
  for (const u of ["https://example.com/a?b=1&c=2", "http://localhost:3000", "file:///tmp/report.html"]) assert.equal(checkUrl(u).ok, true, u);
  for (const u of ["javascript:alert(1)", "data:text/html,<script>x</script>", "vscode://open", "not a url", ""]) assert.equal(checkUrl(u).ok, false, u);
});

test("the system browser per platform, and never through BROWSER again", () => {
  const env = { BROWSER: "/x/data/webtab/bin/webtab-open", PATH: "/usr/bin" };
  assert.deepEqual(systemOpener("darwin", "https://a.b/", env).cmd, "open");
  assert.deepEqual(systemOpener("linux", "https://a.b/", env).cmd, "xdg-open");
  const w = systemOpener("win32", "https://a.b/?x=1&y=2", env);
  assert.deepEqual([w.cmd, ...w.args], ["rundll32", "url.dll,FileProtocolHandler", "https://a.b/?x=1&y=2"]); // no shell for & to split
  for (const p of ["darwin", "linux", "win32"]) {
    const s = systemOpener(p, "https://a.b/", env);
    assert.equal(s.env.BROWSER, undefined, `${p}: xdg-open and webbrowser would call the launcher again`);
    assert.equal(s.env.PATH, "/usr/bin");
  }
});

test("a Herdr window here gets the page; else the system browser; else the URL is printed", () => {
  assert.equal(route({ herdr: true, platform: "linux", env: {} }).route, "webtab");
  assert.equal(route({ herdr: false, platform: "darwin", env: {} }).route, "system");
  assert.equal(route({ herdr: false, platform: "win32", env: {} }).route, "system");
  assert.equal(route({ herdr: false, platform: "linux", env: { WAYLAND_DISPLAY: "wayland-0" } }).route, "system");
  const r = route({ herdr: false, platform: "linux", env: {} });
  assert.equal(r.route, "print");
  assert.match(r.why, /no display/);
});

// BROWSER points at the opener for everything that honours it: with the web tab unable to show a page,
// that has to be the system browser, never a question whose tab then never loads.
test("no webtab mod or no Chrome: the system browser, saying which", () => {
  const mod = route({ herdr: true, mod: false, chrome: true, platform: "darwin", env: {} });
  assert.equal(mod.route, "system");
  assert.match(mod.why, /webtab mod isn't installed/);
  const chrome = route({ herdr: true, mod: true, chrome: false, platform: "linux", env: { DISPLAY: ":0" } });
  assert.equal(chrome.route, "system");
  assert.match(chrome.why, /no Chrome or Chromium/);
  const neither = route({ herdr: true, mod: true, chrome: false, platform: "linux", env: {} });
  assert.equal(neither.route, "print");
  assert.match(neither.why, /no Chrome or Chromium.*no display/);
  assert.equal(route({ herdr: true, mod: true, chrome: true, platform: "linux", env: {} }).route, "webtab");
});

// The question has three answers and a fourth way to end: the person picks the web tab, their own browser
// for this page, or no; or the dialog runs out of time (no answer, which is not a no).
test("an answer means the web tab, the system browser, no, or no answer", () => {
  assert.equal(outcome({ open: true, shown: true }), "webtab");
  assert.equal(outcome({ open: true, shown: false }), "webtab");
  assert.equal(outcome({ open: false, system: true }), "system");
  assert.equal(outcome({ open: false, timeout: true }), "timeout");
  assert.equal(outcome({ open: false }), "declined");
  assert.equal(outcome({}), "declined", "an unreadable answer is a no, never a page opened");
  assert.equal(outcome(null), "declined");
});

test("the dialog names who is asking", () => {
  assert.equal(whoIsAsking({ CLAUDECODE: "1" }), "Claude Code");
  assert.equal(whoIsAsking({ CODEX_SANDBOX: "seatbelt" }), "Codex");
  assert.equal(whoIsAsking({}), "An agent");
  assert.equal(whoIsAsking({ CLAUDECODE: "1" }, "Build bot"), "Build bot");
  assert.equal(whoIsAsking({}, "x".repeat(200)).length, 60);
});

test("the command line: dry runs, bad URLs and --target", () => {
  const sys = cli(["https://example.com"], { DISPLAY: ":0" });
  assert.equal(sys.code, 0);
  const d = JSON.parse(sys.out);
  assert.equal(d.route, "system", "no Herdr window, a display: the system browser");
  assert.equal(d.url, "https://example.com/");
  assert.equal(d.background, false);
  assert.equal(d.switchOnOpen, true, "switching to the tab is the default");
  assert.equal(JSON.parse(cli(["--background", "http://localhost:3000"]).out).background, true);
  assert.equal(cli(["javascript:alert(1)"]).code, 1);
  assert.equal(cli([]).code, 1);
  assert.equal(cli(["--target", "ABCDEF0123456789"]).code, 1, "--target needs --background");
  assert.equal(cli(["--background", "--target", "../../etc"]).code, 1, "a target is an id, not a path");
  assert.equal(cli(["--background", "--target", "ABCDEF0123456789"]).code, 0);
  assert.deepEqual(parseArgs(["--as", "me", "--timeout", "9", "https://a.b"]), { background: false, as: "me", timeout: 9, home: null, url: "https://a.b", target: null, help: false, canShow: false });
});

test("the queue the dialog reads keeps order and drops requests that are gone", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "webtab-queue-"));
  for (const id of ["aaa111", "bbb222", "ccc333"]) fs.writeFileSync(path.join(dir, `${id}.json`), "{}");
  updateQueue(dir, (q) => [...q, "aaa111"]); updateQueue(dir, (q) => [...q, "bbb222"]); updateQueue(dir, (q) => [...q, "ccc333"]);
  fs.rmSync(path.join(dir, "bbb222.json"));
  assert.deepEqual(updateQueue(dir, (q) => q), ["aaa111", "ccc333"]);
  assert.deepEqual(updateQueue(dir, (q) => q.filter((x) => x !== "aaa111")), ["ccc333"]);
  assert.deepEqual(fs.readdirSync(dir).filter((f) => f.endsWith(".tmp")), [], "written through a temp file, none left over");
  fs.rmSync(dir, { recursive: true, force: true });
});

test("BROWSER in Claude Code: set when free or ours, never over the person's own", () => {
  const ours = "/h/.config/herdr-app/data/webtab/bin/webtab-open";
  const s1 = { model: "x" };
  assert.deepEqual(setBrowserEnv(s1, ours), { changed: true });
  assert.deepEqual(s1, { model: "x", env: { BROWSER: ours } });
  assert.deepEqual(setBrowserEnv(s1, ours), { changed: false });
  const moved = { env: { BROWSER: "/old/home/data/webtab/bin/webtab-open", FOO: "1" } };
  assert.equal(setBrowserEnv(moved, ours).changed, true, "an older launcher of ours is replaced");
  assert.deepEqual(moved.env, { BROWSER: ours, FOO: "1" });
  const theirs = { env: { BROWSER: "firefox" } };
  assert.deepEqual(setBrowserEnv(theirs, ours), { changed: false, theirs: "firefox" });
  assert.deepEqual(theirs, { env: { BROWSER: "firefox" } });
  assert.equal(removeBrowserEnv(theirs), false);
  assert.equal(removeBrowserEnv(moved), true);
  assert.deepEqual(moved, { env: { FOO: "1" } });
  const only = { env: { BROWSER: ours } };
  removeBrowserEnv(only);
  assert.deepEqual(only, {}, "an env left empty goes too");
  assert.equal(removeBrowserEnv({ env: { BROWSER: "C:\\Users\\u\\.config\\herdr-app\\data\\webtab\\bin\\webtab-open.cmd" } }), true);
});

test("the launcher runs this node on the installed opener", () => {
  const [sh] = launcherFiles("/h/app", "/usr/bin/node", "linux");
  assert.equal(sh.file, path.join("/h/app", "data", "webtab", "bin", "webtab-open"));
  assert.match(sh.text, /^#!\/bin\/sh\n/);
  assert.ok(sh.text.includes(`exec "/usr/bin/node" "${path.join("/h/app", "mods", "webtab", "node", "open.mjs")}" "$@"`));
  assert.equal(sh.mode, 0o755);
  const [cmd] = launcherFiles("C:/h/app", "C:/node/node.exe", "win32");
  assert.match(cmd.file, /webtab-open\.cmd$/);
  assert.match(cmd.text, /^@echo off\r\n/);
  assert.match(cmd.text, /if exist ".*open\.mjs" if exist "C:\/node\/node\.exe" \( "C:\/node\/node\.exe" ".*open\.mjs" %\* & exit \/b \)/);
  assert.match(cmd.text, /rundll32 url\.dll,FileProtocolHandler "%u%"/);
});

// The mod removed by hand leaves BROWSER naming the launcher: it must still open a browser.
test("the launcher opens the system browser itself when the opener is gone", { skip: process.platform === "win32" && "a sh launcher" }, () => {
  const T = fs.mkdtempSync(path.join(os.tmpdir(), "webtab-launcher-")), bin = path.join(T, "bin"), log = path.join(T, "opened.log");
  fs.mkdirSync(bin);
  for (const name of ["open", "xdg-open"]) fs.writeFileSync(path.join(bin, name), `#!/bin/sh\necho "${name} $* BROWSER=\${BROWSER-unset}" >> "${log}"\n`, { mode: 0o755 });
  const [l] = launcherFiles(path.join(T, "gone-app-home"), process.execPath, process.platform);
  fs.mkdirSync(path.dirname(l.file), { recursive: true });
  fs.writeFileSync(l.file, l.text, { mode: l.mode });
  execFileSync(l.file, ["--as", "An agent", "--timeout", "9", "https://example.com/login?a=1&b=2"],
    { env: { PATH: `${bin}:/usr/bin:/bin`, BROWSER: l.file }, stdio: "pipe" });
  const opener = process.platform === "darwin" ? "open" : "xdg-open";
  assert.equal(fs.readFileSync(log, "utf8"), `${opener} https://example.com/login?a=1&b=2 BROWSER=unset\n`);
  fs.rmSync(T, { recursive: true, force: true });
});

test("Codex: BROWSER in a marked [shell_environment_policy], never over one of the person's own", () => {
  const L = "/h/app/data/webtab/bin/webtab-open";
  const mine = 'model = "gpt-x"\n\n[mcp_servers.other]\ncommand = "other"\n';
  const a = addCodexBrowser(mine, L);
  assert.equal(a.changed, true);
  assert.ok(a.text.startsWith(mine.trimEnd()));
  assert.match(a.text, /# herdr-webtab:browser:start\n\[shell_environment_policy\]\nset = \{ BROWSER = "\/h\/app\/data\/webtab\/bin\/webtab-open" \}\n# herdr-webtab:browser:end\n$/);
  assert.equal(addCodexBrowser(a.text, L).changed, false, "again: nothing changes");
  assert.equal((addCodexBrowser(a.text, "/new/data/webtab/bin/webtab-open").text.match(/shell_environment_policy/g) || []).length, 1, "a new path replaces ours, one table");
  const back = removeCodexBrowser(a.text);
  assert.equal(back.changed, true);
  assert.equal(back.text, mine);
  const theirs = mine + '\n[shell_environment_policy]\ninherit = "core"\n';
  assert.deepEqual(addCodexBrowser(theirs, L), { text: theirs, changed: false, theirs: true });
  assert.equal(removeCodexBrowser(theirs).changed, false);
  assert.equal(addCodexBrowser("", L).text.startsWith("# herdr-webtab:browser:start"), true);
});

test("OpenCode: only our MCP entry comes out, and empty holders with it", () => {
  const c = { provider: { x: 1 }, mcp: { servers: { webtab: { type: "local" }, other: { type: "local" } } } };
  assert.equal(removeOpenCodeMcp(c), true);
  assert.deepEqual(c, { provider: { x: 1 }, mcp: { servers: { other: { type: "local" } } } });
  const only = { mcp: { servers: { webtab: {} } } };
  removeOpenCodeMcp(only);
  assert.deepEqual(only, {});
  const v1 = { mcp: { webtab: { type: "local" } } }; // before V2, servers sat right under mcp
  assert.equal(removeOpenCodeMcp(v1), true);
  assert.deepEqual(v1, {});
  assert.equal(removeOpenCodeMcp({ mcp: { servers: { other: {} } } }), false);
});
