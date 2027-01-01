#!/usr/bin/env node
// herdr-webtab uninstaller: undoes install.mjs. Keeps the browser profile and config in
// <appHome>/data/webtab unless you pass --purge.
//
//   node uninstall.mjs [--purge] [--keep-browser] [--app-home <dir>] [--link <app home>]...
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFileSync } from "node:child_process";

const C = await import(new URL("./mods/webtab/node/common.mjs", import.meta.url));
const G = await import(new URL("./mods/webtab/node/guard.mjs", import.meta.url));
const argv = process.argv.slice(2);
const has = (f) => argv.includes(f);
const val = (f) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : undefined; };
const say = (s) => console.log("  " + s);
const HOME = C.appHome(val("--app-home"));
const USER_HOME = os.homedir();
const NO_CLI = process.env.WEBTAB_NO_AGENT_CLI === "1";
const quiet = (f) => { try { return f(); } catch { return undefined; } };
const run = (cmd, args) => (C.IS_WIN && /\.(cmd|bat)$/i.test(cmd)
  ? execFileSync([cmd, ...args].map((x) => `"${x}"`).join(" "), { stdio: "ignore", shell: true, windowsHide: true })
  : execFileSync(cmd, args, { stdio: "ignore", windowsHide: true }));
const cli = (name) => (NO_CLI ? null : C.which(name));
console.log(`herdr-webtab: uninstalling from ${C.fwd(HOME)}`);

// engine first (it holds files in data/webtab), and the browser it owns unless asked not to
const { cfg, paths: P } = C.loadConfig(HOME);
const r = await C.stopEngine(HOME, { closeBrowser: !has("--keep-browser") });
say(r.stopped ? "engine stopped" : "engine wasn't running");
// Guard's terminal watcher
const gw = path.join(HOME, "mods", "webtab", "node", "guardd.mjs");
if (fs.existsSync(gw)) quiet(() => execFileSync(process.execPath, [gw, "--stop", "--app-home", HOME], { stdio: "ignore", windowsHide: true, timeout: 10000 }));

// tab bars back to Herdr's own + menu (exact original height, from the marker install.mjs left)
const mods = path.join(HOME, "mods");
if (fs.existsSync(mods)) {
  const PATCHED = /openOverlay\(\{ mod: "new-menu-web", kind: "popup", width: (\d+), height: \d+ \/\* webtab: was (\d+) \*\/ \}\)/g;
  for (const m of fs.readdirSync(mods)) {
    const f = path.join(mods, m, "main.js");
    if (!fs.existsSync(f) || m === "new-menu-web") continue;
    const src = fs.readFileSync(f, "utf8");
    if (!src.includes('"new-menu-web"')) continue;
    const back = src.replace(PATCHED, 'openOverlay({ mod: "new-menu", kind: "popup", width: $1, height: $2 })')
      .replace(/openOverlay\(\{ mod: "new-menu-web", kind: "popup", width: (\d+), height: (\d+) \}\)/g, 'openOverlay({ mod: "new-menu", kind: "popup", width: $1, height: 512 })');
    fs.writeFileSync(f, back);
    fs.rmSync(f + ".before-webtab", { force: true });
    say(`+ menu restored: ${m}`);
  }
  for (const m of ["webtab", "webtab-new", "webtab-ask", "webtab-guard", "new-menu-web"]) {
    const d = path.join(mods, m);
    if (fs.existsSync(d)) { fs.rmSync(d, { recursive: true, force: true }); say(`removed mod ${m}`); }
  }
}

// --link homes: only the links install.mjs made to this home, and the agent note in them
for (const L of argv.flatMap((a, i) => (a === "--link" && argv[i + 1] ? [path.resolve(argv[i + 1])] : []))) {
  for (const t of [...["webtab", "webtab-new", "webtab-ask"].map((m) => path.join(L, "mods", m)), path.join(L, "data", "webtab")]) {
    try { if (fs.lstatSync(t).isSymbolicLink() && fs.readlinkSync(t).startsWith(HOME)) { fs.rmSync(t); say(`removed link ${C.fwd(t)}`); } } catch {}
  }
  const n = path.join(L, "AGENTS.local.md");
  const t = quiet(() => fs.readFileSync(n, "utf8"));
  if (t !== undefined) {
    const u = t.replace(/\n*<!-- herdr-webtab:start[\s\S]*?<!-- herdr-webtab:end -->\n?/g, "\n");
    if (u !== t) { if (u.trim() === "# Notes on this machine's Herdr setup" || !u.trim()) fs.rmSync(n); else fs.writeFileSync(n, u.trimEnd() + "\n"); say(`agent note removed from ${C.fwd(n)}`); }
  }
}

// key binding
const kf = path.join(HOME, "keys.json");
const keys = C.readJson(kf, null);
if (keys) {
  let changed = false;
  for (const sec of Object.values(keys)) {
    if (!sec || typeof sec !== "object") continue;
    for (const [k, v] of Object.entries(sec)) if (JSON.stringify(v).includes("webtab-new")) { delete sec[k]; changed = true; }
  }
  if (changed) { fs.writeFileSync(kf, JSON.stringify(keys, null, 2) + "\n"); say("key binding removed"); }
}
fs.rmSync(kf + ".before-webtab", { force: true });

// agent note
const notes = path.join(HOME, "AGENTS.local.md");
if (fs.existsSync(notes)) {
  const t = fs.readFileSync(notes, "utf8");
  const u = t.replace(/\n*<!-- herdr-webtab:start[\s\S]*?<!-- herdr-webtab:end -->\n?/g, "\n");
  if (u !== t) {
    if (u.trim() === "# Notes on this machine's Herdr setup" || !u.trim()) fs.rmSync(notes);
    else fs.writeFileSync(notes, u.trimEnd() + "\n");
    say("agent note removed from AGENTS.local.md");
  }
}

// MCP registrations
const claude = cli("claude");
if (claude && quiet(() => run(claude, ["mcp", "remove", "--scope", "user", "webtab"])) !== undefined) say("Claude Code: webtab MCP server removed");
const codex = cli("codex");
if (codex && quiet(() => run(codex, ["mcp", "remove", "webtab"])) !== undefined) say("Codex: webtab MCP server removed");
const codexToml = path.join(USER_HOME, ".codex", "config.toml");
if (fs.existsSync(codexToml)) {
  const t = fs.readFileSync(codexToml, "utf8");
  const u = t.replace(/\n*# herdr-webtab:start[\s\S]*?# herdr-webtab:end\n?/g, "\n");
  if (u !== t) { fs.writeFileSync(codexToml, u.trimEnd() + "\n"); say("Codex: webtab block removed from config.toml"); }
}
const ct = quiet(() => fs.readFileSync(codexToml, "utf8"));
if (ct !== undefined) { const r = C.removeCodexBrowser(ct); if (r.changed) { fs.writeFileSync(codexToml, r.text); say("Codex: BROWSER removed from config.toml"); } }
fs.rmSync(codexToml + ".before-webtab", { force: true });
// OpenCode (no "mcp remove" in its CLI: our entry comes out of its config) and Antigravity
const ocFile = path.join(USER_HOME, ".config", "opencode", "opencode.json");
const oc = C.readJson(ocFile, null);
if (oc && typeof oc === "object" && C.removeOpenCodeMcp(oc)) { fs.writeFileSync(ocFile, JSON.stringify(oc, null, 2) + "\n"); say("OpenCode: webtab MCP server removed"); }
const agy = cli("agy");
if (agy && quiet(() => run(agy, ["mcp", "remove", "webtab"])) !== undefined) say("Antigravity: webtab MCP server removed");
const piMcp = path.join(USER_HOME, ".pi", "agent", "mcp.json");
const pj = C.readJson(piMcp, null);
if (pj?.mcpServers?.webtab) { delete pj.mcpServers.webtab; fs.writeFileSync(piMcp, JSON.stringify(pj, null, 2) + "\n"); say("pi: webtab MCP server removed"); }
fs.rmSync(piMcp + ".before-webtab", { force: true });

// Guard's hook in Claude Code and Codex (only our entries; everything else in those files stays)
const codexHome = process.env.CODEX_HOME ? path.resolve(process.env.CODEX_HOME) : path.join(USER_HOME, ".codex");
for (const [who, file] of [["Claude Code", path.join(USER_HOME, ".claude", "settings.json")], ["Codex", path.join(codexHome, "hooks.json")]]) {
  const j = C.readJson(file, null);
  if (j && typeof j === "object" && G.removeGuardHook(j)) { fs.writeFileSync(file, JSON.stringify(j, null, 2) + "\n"); say(`${who}: Guard hook removed`); }
  fs.rmSync(file + ".before-webtab", { force: true });
}

// webtab-open: BROWSER in Claude Code (only ours), the skill (only ours), the launcher
const claudeSettings = path.join(USER_HOME, ".claude", "settings.json");
const cs = C.readJson(claudeSettings, null);
if (cs && typeof cs === "object" && C.removeBrowserEnv(cs)) { fs.writeFileSync(claudeSettings, JSON.stringify(cs, null, 2) + "\n"); say("Claude Code: BROWSER removed"); }
fs.rmSync(claudeSettings + ".before-webtab", { force: true });
for (const skillDir of [path.join(USER_HOME, ".claude", "skills", "webtab"), path.join(USER_HOME, ".agents", "skills", "webtab")]) {
  if (quiet(() => fs.readFileSync(path.join(skillDir, "SKILL.md"), "utf8"))?.includes("Installed by herdr-webtab's install.mjs")) { fs.rmSync(skillDir, { recursive: true, force: true }); say(`webtab skill removed (${C.fwd(skillDir)})`); }
}
fs.rmSync(P.bin, { recursive: true, force: true });

// login item
const auto = C.autostartFile();
if (fs.existsSync(auto)) { fs.rmSync(auto); say(`autostart removed (${C.fwd(auto)})`); }

if (has("--purge")) {
  fs.rmSync(P.dir, { recursive: true, force: true });
  say(`deleted ${C.fwd(P.dir)} (browser profile, config, pinned MCP server, Guard rules and log)`);
} else say(`kept ${C.fwd(P.dir)} (browser profile and config; --purge deletes it${cfg.profile.startsWith(P.dir) ? "" : `; your profile at ${C.fwd(cfg.profile)} is never deleted`})`);
console.log("done.");
