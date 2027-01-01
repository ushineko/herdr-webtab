// Where a web tab runs when Herdr spans machines: its home, which windows start a browser for it, and
// what the question says about where a sign-in returns.
import { test } from "node:test";
import assert from "node:assert/strict";
import { homeOf, isAway } from "../mods/webtab/scope.js";
import { homeOf as askHomeOf, loopbackCallback } from "../mods/webtab-ask/scope.js";
import { linkRequest } from "../mods/webtab/link-rules.js";

test("an app home's identity comes from its config, or is unknown before the installer set it", () => {
  assert.deepEqual(homeOf({ instance: "a1", label: "laptop" }), { id: "a1", name: "laptop" });
  assert.deepEqual(homeOf({ instance: "a1" }), { id: "a1", name: "another machine" });
  assert.equal(homeOf({}), null);
  assert.equal(homeOf(null), null);
  assert.deepEqual(askHomeOf({ instance: "a1", label: "laptop" }), { id: "a1", name: "laptop" }, "the question reads it the same way");
});

// A space shown by two windows draws its web tab in both: only the home window's browser runs it.
test("a window starts a browser only for its own web tabs, and for old tabs with no home", () => {
  const mac = { id: "mac-id", name: "laptop" }, linux = { id: "linux-id", name: "desktop" };
  assert.equal(isAway(mac, mac), false);
  assert.equal(isAway(mac, linux), true);
  assert.equal(isAway(undefined, linux), false, "a tab from before homes existed runs where it's drawn, as before");
  assert.equal(isAway(mac, null), false, "an app home the installer hasn't given an id can't tell, so it runs it");
  assert.equal(isAway({ name: "x" }, linux), false, "a home without an id is no home");
});

test("the loopback address a sign-in returns to, from real sign-in URLs", () => {
  // glab auth login --web (GitLab OAuth)
  assert.deepEqual(loopbackCallback("https://gitlab.example.com/oauth/authorize?client_id=x&redirect_uri=http%3A%2F%2Flocalhost%3A7171%2Fauth%2Fredirect&response_type=code&state=s"),
    { host: "localhost", port: "7171" });
  // jira-viewer -oauth-login (Atlassian)
  assert.deepEqual(loopbackCallback("https://auth.atlassian.com/authorize?audience=api.atlassian.com&redirect_uri=http%3A%2F%2F127.0.0.1%3A8765%2Fcallback&response_type=code"),
    { host: "127.0.0.1", port: "8765" });
  assert.deepEqual(loopbackCallback("https://idp.example.com/auth?redirect_uri=http://[::1]:9000/cb"), { host: "::1", port: "9000" });
  // A device-code page and a normal site return nowhere local.
  assert.equal(loopbackCallback("https://device.sso.us-east-1.amazonaws.com/?user_code=ABCD-EFGH"), null);
  assert.equal(loopbackCallback("https://idp.example.com/auth?redirect_uri=https%3A%2F%2Fapp.example.com%2Fcb"), null);
  assert.equal(loopbackCallback("not a url"), null);
});

test("a clicked link's question knows the clicked terminal's machine", () => {
  assert.equal(linkRequest({ url: "https://a.b/", id: "i", tab: "t", now: 0, sourceMachine: "desktop" }).sourceMachine, "desktop");
  assert.equal(linkRequest({ url: "https://a.b/", id: "i", tab: "t", now: 0 }).sourceMachine, null, "a local terminal");
});
