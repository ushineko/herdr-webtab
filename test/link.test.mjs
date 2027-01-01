// The terminal link handler's rules (mods/webtab/link-rules.js), and the opener's --can-show check
// that link.js asks before it takes a click. link.js itself runs in Herdr (checked there by hand).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { isLoopbackHost, linkDecision } from "../mods/webtab/link-rules.js";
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
