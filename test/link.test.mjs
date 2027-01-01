// The terminal link handler's rules (mods/webtab/link-rules.js), and the opener's --can-show check
// that link.js asks before it takes a click. link.js itself runs in Herdr (checked there by hand).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { isLoopbackHost, linkDecision, linkRequest } from "../mods/webtab/link-rules.js";
import { systemOpenArgv } from "../mods/webtab-ask/system-open.js";
import { findChrome } from "../mods/webtab/node/common.mjs";

test("loopback names: localhost, *.localhost, 127.x, 0.0.0.0, ::1, and nothing else", () => {
  for (const h of ["localhost", "LOCALHOST", "app.localhost", "127.0.0.1", "127.1.2.3", "0.0.0.0", "::1", "[::1]"]) assert.equal(isLoopbackHost(h), true, h);
  for (const h of ["example.com", "localhost.example.com", "10.0.0.1", "128.0.0.1", "", null]) assert.equal(isLoopbackHost(h), false, String(h));
});

// fd-inspect's device-code sign-ins print a URL and wait; a click should put it in the web tab.
test("web links open in a web tab, wherever the terminal runs", () => {
  const device = "https://device.sso.us-east-1.amazonaws.com/?user_code=ABCD-EFGH";
  assert.deepEqual(linkDecision({ url: device, machine: null }), { open: true, url: device });
  assert.equal(linkDecision({ url: device, machine: "linux-desktop" }).open, true, "a device code works from any browser");
  assert.equal(linkDecision({ url: "https://microsoft.com/devicelogin", machine: "linux-desktop" }).open, true);
  assert.equal(linkDecision({ url: "http://localhost:3000/", machine: null }).open, true, "a dev server here");
});

test("a loopback address on another machine, and non-web links, go to the next handler", () => {
  const r = linkDecision({ url: "http://localhost:3000/", machine: "linux-desktop" });
  assert.equal(r.open, false);
  assert.match(r.why, /means that machine/);
  assert.equal(linkDecision({ url: "http://127.0.0.1:8765/callback", machine: "win-vm" }).open, false);
  for (const url of ["file:///tmp/x.html", "mailto:a@b.c", "vscode://open", "javascript:alert(1)", "not a url"]) assert.equal(linkDecision({ url, machine: null }).open, false, url);
});

test("--can-show: yes with the mod and a browser, no without the mod", { skip: !findChrome({}) && "no Chrome or Chromium installed" }, () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "webtab-canshow-"));
  const open = path.resolve("mods/webtab/node/open.mjs");
  const can = () => { try { execFileSync(process.execPath, [open, "--can-show", "--app-home", home], { stdio: "pipe" }); return true; } catch { return false; } };
  assert.equal(can(), false, "no webtab mod in this app home");
  fs.mkdirSync(path.join(home, "mods", "webtab"), { recursive: true });
  fs.writeFileSync(path.join(home, "mods", "webtab", "mod.json"), "{}");
  assert.equal(can(), true);
  fs.mkdirSync(path.join(home, "data", "webtab"), { recursive: true });
  fs.writeFileSync(path.join(home, "data", "webtab", "config.json"), JSON.stringify({ chrome: path.join(home, "no-such-browser") }));
  assert.equal(can(), findChrome({ chrome: path.join(home, "no-such-browser") }) !== null, "a configured browser that's gone falls back to finding one");
  fs.rmSync(home, { recursive: true, force: true });
});

// A clicked link asks too (Open, System browser, Cancel). The handler can't wait for the person, so the
// dialog gets the request as props and acts itself: it needs the clicked terminal's space and a deadline.
test("a clicked link's question: the clicked space, a deadline, and no agent's name", () => {
  const r = linkRequest({ url: "https://device.sso.us-east-1.amazonaws.com/?user_code=ABCD-EFGH", space: "sp1", id: "id1", tab: "tb1", now: Date.UTC(2027, 0, 1), timeoutS: 60 });
  assert.deepEqual(r, { id: "id1", tab: "tb1", url: "https://device.sso.us-east-1.amazonaws.com/?user_code=ABCD-EFGH", from: "link", who: "", space: "sp1", sourceMachine: null,
    at: "2027-01-01T00:00:00.000Z", until: "2027-01-01T00:01:00.000Z" });
  assert.equal(linkRequest({ url: "https://a.b/", id: "x", tab: "y", now: 0 }).space, null);
});

test("the system browser from the dialog, per platform, never through BROWSER", () => {
  const u = "https://login.example.com/?a=1&b=2";
  assert.deepEqual(systemOpenArgv("darwin", u), { command: "open", args: [u] });
  assert.deepEqual(systemOpenArgv("win32", u), { command: "rundll32", args: ["url.dll,FileProtocolHandler", u] });
  const l = systemOpenArgv("linux", u);
  assert.equal(l.command, "/bin/sh");
  assert.equal(l.args.at(-1), u, "the URL is an argument to the script, never part of it");
  assert.match(l.args[1], /^unset BROWSER;/);
  assert.equal(systemOpenArgv("linux", "javascript:alert(1)"), null);
  assert.equal(systemOpenArgv("darwin", "file:///etc/passwd"), null);
});

// The Linux command really starts xdg-open with the URL, without BROWSER, and returns at once.
test("the dialog's Linux command starts xdg-open detached", { skip: process.platform === "win32" && "sh" }, () => {
  const T = fs.mkdtempSync(path.join(os.tmpdir(), "webtab-sysopen-")), bin = path.join(T, "bin"), log = path.join(T, "log");
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, "xdg-open"), `#!/bin/sh\necho "xdg-open $* BROWSER=\${BROWSER-unset}" >> "${log}"\n`, { mode: 0o755 });
  const a = systemOpenArgv("linux", "https://example.com/?x=1&y=2");
  execFileSync(a.command, a.args, { env: { PATH: `${bin}:/usr/bin:/bin`, BROWSER: "/x/webtab-open" } });
  for (let i = 0; i < 50 && !fs.existsSync(log); i++) execFileSync("sleep", ["0.1"]);
  assert.equal(fs.readFileSync(log, "utf8"), "xdg-open https://example.com/?x=1&y=2 BROWSER=unset\n");
  fs.rmSync(T, { recursive: true, force: true });
});
