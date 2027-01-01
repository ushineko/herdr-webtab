// Cheap checks that run everywhere: syntax, manifests, and no personal paths in the repo.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const files = (dir, out = []) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if ([".git", "node_modules"].includes(e.name)) continue;
    const p = path.join(dir, e.name);
    e.isDirectory() ? files(p, out) : out.push(p);
  }
  return out;
};
const all = files(".");

test("every script parses", () => {
  for (const f of all.filter((f) => /\.(mjs|js)$/.test(f))) execFileSync(process.execPath, ["--check", f], { stdio: "pipe" });
});

test("mod manifests are valid and never dock themselves into a layout", () => {
  for (const m of ["webtab", "webtab-new", "webtab-ask", "webtab-guard", "new-menu-web"]) {
    const j = JSON.parse(fs.readFileSync(path.join("mods", m, "mod.json"), "utf8"));
    assert.equal(j.place, "none", m);
  }
  const webtab = JSON.parse(fs.readFileSync("mods/webtab/mod.json", "utf8"));
  assert.deepEqual(webtab.link_handlers, [{ kind: "url", pattern: "^(?i)https?://" }], "terminal web links come to link.js");
  assert.match(fs.readFileSync("mods/webtab/link.js", "utf8"), /export async function handleLink/);
  const palette = webtab.palette;
  assert.deepEqual(palette[0].args, { name: "webtab-new" });
});

test("no personal paths or machine names leak into the repo", () => {
  const bad = /[A-Z]:[\\/](Users|HermesData)[\\/]|\/Users\/[a-z]+\/|guita|Josephshaw/i;
  for (const f of all.filter((f) => !/\.(png|jpg|gif)$/.test(f) && !f.endsWith("static.test.mjs"))) assert.doesNotMatch(fs.readFileSync(f, "utf8"), bad, f);
});

test("the agent note keeps its markers so the installer can rewrite it", () => {
  const s = fs.readFileSync("agents/AGENTS.local.section.md", "utf8");
  assert.match(s, /^<!-- herdr-webtab:start/);
  assert.match(s.trim(), /<!-- herdr-webtab:end -->$/);
});

// A field set in init() with a method's name replaces the method for that copy. `this.key` (the props
// key) once replaced `key(e, cx)`, so every keystroke threw inside on_key_down and no typing reached the
// page, while clicks (another method) kept working. Herdr shows no error for it.
test("no mod sets a field with the name of one of its methods", () => {
  for (const f of all.filter((f) => /^mods[\\/][^\\/]+[\\/]main\.js$/.test(f))) {
    const src = fs.readFileSync(f, "utf8");
    const methods = new Set([...src.matchAll(/^  (?:async )?([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*\{/gm)].map((m) => m[1]).filter((n) => !["if", "for", "while", "switch", "catch"].includes(n)));
    const fields = new Set([...src.matchAll(/\bthis\.([A-Za-z_$][\w$]*)\s*=(?!=)/g)].map((m) => m[1]));
    assert.deepEqual([...fields].filter((n) => methods.has(n)), [], f);
  }
});
