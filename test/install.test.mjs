// Installer and uninstaller, in throwaway folders: a fake Herdr app home and a fake user home.
// Uses random ports and never calls the real agent CLIs, so it can't touch a live setup.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import { execFileSync } from "node:child_process";

const REPO = path.resolve(".");
const freePort = () => new Promise((r) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); }); });
let T, APP, USER, env;
const read = (...p) => fs.readFileSync(path.join(...p), "utf8");
const exists = (...p) => fs.existsSync(path.join(...p));

const TABBAR = `export default class Tabs { open() { openOverlay({ mod: "new-menu", kind: "popup", width: 250, height: 512 }); } }\n`;
const NOTES = "# My notes\n\nKeep this line.\n";
const CODEX = 'model = "gpt-x"\n\n[mcp_servers.other]\ncommand = "other"\n';
const PI = { mcpServers: { other: { command: "other", args: [] } } };
const KEYS = { global: { "ctrl-shift-t": "tab.new" } };
// The person's own Claude Code hooks, which Guard's must sit beside and leave alone.
const CLAUDE = { model: "opus", hooks: { PreToolUse: [{ matcher: "*", hooks: [{ type: "command", command: "my-hook claude" }] }], Stop: [{ hooks: [{ type: "command", command: "my-stop" }] }] } };

function sh(script, ...args) {
  return execFileSync(process.execPath, [path.join(REPO, script), ...args], { env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

before(async () => {
  T = fs.mkdtempSync(path.join(os.tmpdir(), "webtab-install-"));
  APP = path.join(T, "herdr-app"); USER = path.join(T, "user");
  for (const d of ["mods/new-menu", "mods/tabs", "mods/my-tabs", "data/webtab"]) fs.mkdirSync(path.join(APP, d), { recursive: true });
  fs.writeFileSync(path.join(APP, "mods/new-menu/main.js"), "export default class NewMenu {}\n");
  fs.writeFileSync(path.join(APP, "mods/tabs/main.js"), TABBAR);     // shipped: must stay untouched
  fs.writeFileSync(path.join(APP, "mods/my-tabs/main.js"), TABBAR);  // the person's own: patched with --menu
  fs.writeFileSync(path.join(APP, "installed.json"), JSON.stringify({ "new-menu": {}, tabs: {} }));
  fs.writeFileSync(path.join(APP, "AGENTS.local.md"), NOTES);
  fs.writeFileSync(path.join(APP, "keys.json"), JSON.stringify(KEYS, null, 2));
  fs.writeFileSync(path.join(APP, "AGENTS.md"), "# Herdr manual\n");
  // random ports, so nothing here talks to a real engine or browser
  fs.writeFileSync(path.join(APP, "data/webtab/config.json"), JSON.stringify({ port: await freePort(), httpPort: await freePort(), cdpPort: await freePort() }));
  fs.mkdirSync(path.join(USER, ".codex"), { recursive: true });
  fs.writeFileSync(path.join(USER, ".codex/config.toml"), CODEX);
  fs.mkdirSync(path.join(USER, ".pi/agent"), { recursive: true });
  fs.writeFileSync(path.join(USER, ".pi/agent/mcp.json"), JSON.stringify(PI, null, 2));
  fs.mkdirSync(path.join(USER, ".claude"), { recursive: true });
  fs.writeFileSync(path.join(USER, ".claude/settings.json"), JSON.stringify(CLAUDE, null, 2));
  env = { ...process.env, HERDR_APP_HOME: APP, HOME: USER, USERPROFILE: USER, APPDATA: path.join(USER, "AppData", "Roaming"),
    XDG_CONFIG_HOME: path.join(USER, ".config"), WEBTAB_NO_AGENT_CLI: "1", CODEX_HOME: "", WEBTAB_CHROME: process.execPath /* any existing file */ };
});
after(() => { try { fs.rmSync(T, { recursive: true, force: true }); } catch {} });

const installArgs = ["--menu", "--key", "--autostart", "--skip-mcp-download", "--no-start"];

test("install puts every piece in place", () => {
  const out = sh("install.mjs", ...installArgs);
  assert.match(out, /done\./);
  for (const f of ["webtab/mod.json", "webtab/main.js", "webtab/node/webtabd.mjs", "webtab/node/mcp.mjs", "webtab/node/common.mjs", "webtab/node/guard.mjs",
    "webtab/node/guard-hook.mjs", "webtab/node/guardd.mjs", "webtab-new/main.js", "webtab-guard/main.js", "webtab-guard/mod.json", "new-menu-web/main.js"]) assert.ok(exists(APP, "mods", f), f);
  assert.equal(read(APP, "mods/new-menu-web/base.js"), read(APP, "mods/new-menu/main.js"));
  // + menu: the person's tab bar points at new-menu-web, with a backup; the shipped one is untouched
  assert.match(read(APP, "mods/my-tabs/main.js"), /mod: "new-menu-web".*height: 560 \/\* webtab: was 512 \*\//);
  assert.equal(read(APP, "mods/my-tabs/main.js.before-webtab"), TABBAR);
  assert.equal(read(APP, "mods/tabs/main.js"), TABBAR);
  // key, config, note, agents, autostart
  const keys = JSON.parse(read(APP, "keys.json"));
  assert.equal(keys.global["ctrl-shift-t"], "tab.new");
  assert.deepEqual(Object.values(keys.global).find((v) => v.args?.name === "webtab-new"), { command: "mod.open", args: { name: "webtab-new" } });
  const cfg = JSON.parse(read(APP, "data/webtab/config.json"));
  assert.equal(fs.realpathSync(cfg.node), fs.realpathSync(process.execPath)); // this node, maybe through a PATH link
  assert.match(cfg.instance, /^[0-9a-f-]{36}$/, "this app home's id, each web tab's home");
  assert.equal(typeof cfg.label, "string");
  assert.ok(cfg.label.length > 0 && !cfg.label.includes("."), "the short hostname");
  const notes = read(APP, "AGENTS.local.md");
  assert.ok(notes.startsWith(NOTES.trimEnd()));
  assert.match(notes, new RegExp(`127\\.0\\.0\\.1:${cfg.cdpPort}`));
  assert.doesNotMatch(notes, /\{\{\w+\}\}/);
  const toml = read(USER, ".codex/config.toml");
  assert.ok(toml.startsWith(CODEX.trimEnd()));
  assert.match(toml, /# herdr-webtab:start\n\[mcp_servers\.webtab\]\ncommand = ".+"\nargs = \[".+mods\/webtab\/node\/mcp\.mjs"\]/);
  const pi = JSON.parse(read(USER, ".pi/agent/mcp.json"));
  assert.deepEqual(pi.mcpServers.other, PI.mcpServers.other);
  assert.match(pi.mcpServers.webtab.args[0], /mods\/webtab\/node\/mcp\.mjs$/);
  // Guard: rules seeded, the hook beside the person's own in Claude Code, and in Codex's hooks.json
  assert.deepEqual(JSON.parse(read(APP, "data/webtab/guard/rules.json")).disabled, []);
  const claude = JSON.parse(read(USER, ".claude/settings.json"));
  assert.equal(claude.model, "opus");
  assert.deepEqual(claude.hooks.Stop, CLAUDE.hooks.Stop);
  assert.deepEqual(claude.hooks.PreToolUse[0], CLAUDE.hooks.PreToolUse[0]);
  const ours = claude.hooks.PreToolUse[1];
  assert.equal(ours.matcher, "Bash|PowerShell");
  assert.match(ours.hooks[0].command, /^".+" ".+mods\/webtab\/node\/guard-hook\.mjs" --agent claude$/);
  assert.equal(read(USER, ".claude/settings.json.before-webtab"), JSON.stringify(CLAUDE, null, 2));
  // webtab-open: its dialog mod, the launcher, BROWSER beside the person's settings, the skill with real paths
  assert.ok(exists(APP, "mods/webtab-ask/main.js") && exists(APP, "mods/webtab-ask/mod.json"));
  const launcher = path.join(APP, "data/webtab/bin", process.platform === "win32" ? "webtab-open.cmd" : "webtab-open").replace(/\\/g, "/");
  assert.ok(fs.existsSync(launcher), "launcher");
  assert.equal(claude.env.BROWSER, launcher);
  const skill = read(USER, ".claude/skills/webtab/SKILL.md");
  assert.match(skill, /^---\nname: webtab\n/);
  assert.ok(skill.includes(`"${launcher}" --as "<your name>" https://`), "the skill names the installed launcher");
  assert.equal(read(USER, ".agents/skills/webtab/SKILL.md"), skill, "and the same skill for Codex, Antigravity and OpenCode");
  assert.match(read(USER, ".codex/config.toml"), /# herdr-webtab:browser:start\n\[shell_environment_policy\]\nset = \{ BROWSER = ".+webtab-open(\.cmd)?" \}/);
  assert.doesNotMatch(skill, /\{\{\w+\}\}/);
  assert.ok(notes.includes(`"${launcher}" --as "<your name>" <url>`), "so does the agent note");
  const codexHooks = JSON.parse(read(USER, ".codex/hooks.json"));
  assert.equal(codexHooks.hooks.PreToolUse.length, 1);
  assert.equal(codexHooks.hooks.PreToolUse[0].matcher, "Bash");
  assert.match(codexHooks.hooks.PreToolUse[0].hooks[0].command, /--agent codex$/);
  assert.match(notes, /\*\*Guard\*\* checks every shell command/);
  assert.match(notes, /data\/webtab\/guard\/rules\.json/);
  assert.match(notes, /\*\*Observe-only:\*\*/);
  // the installed hook really runs from where it was put, and blocks
  const run = execFileSync(process.execPath, [path.join(APP, "mods/webtab/node/guard-hook.mjs"), "--agent", "claude"],
    { env: { ...env, WEBTAB_GUARD_NO_TOAST: "1", WEBTAB_GUARD_NO_WATCHER: "1" }, input: JSON.stringify({ tool_name: "Bash", tool_input: { command: "gh repo delete me/x" } }), encoding: "utf8" });
  assert.equal(JSON.parse(run).hookSpecificOutput.permissionDecision, "deny");
  const auto = { win32: "AppData/Roaming/Microsoft/Windows/Start Menu/Programs/Startup/herdr-webtab.vbs", darwin: "Library/LaunchAgents/dev.herdr.webtab.plist" }[process.platform] || ".config/autostart/herdr-webtab.desktop";
  assert.ok(exists(USER, auto), "autostart file");
});

test("running install again changes nothing it shouldn't and prunes stale files", () => {
  fs.writeFileSync(path.join(APP, "mods/webtab/config.js"), "// left by an older version\n");
  const out = sh("install.mjs", ...installArgs);
  assert.match(out, /already opens a web tab/);
  assert.match(out, /\+ menu: my-tabs \(already set up\)/);
  assert.ok(!exists(APP, "mods/webtab/config.js"), "stale file pruned");
  assert.equal(read(APP, "AGENTS.local.md").split("herdr-webtab:start").length - 1, 1);
  assert.equal(read(USER, ".codex/config.toml").split("[mcp_servers.webtab]").length - 1, 1);
  assert.equal(read(APP, "mods/my-tabs/main.js").split("new-menu-web").length - 1, 1);
  const pre = JSON.parse(read(USER, ".claude/settings.json")).hooks.PreToolUse;
  assert.equal(pre.filter((g) => g.hooks.some((h) => h.command.includes("guard-hook.mjs"))).length, 1, "one Guard hook after a re-install");
  assert.equal(JSON.parse(read(USER, ".codex/hooks.json")).hooks.PreToolUse.length, 1);
  assert.equal(read(APP, "mods/my-tabs/main.js.before-webtab"), TABBAR);
});

test("reinstalling keeps this app home's id and name: its web tabs still know their home", () => {
  const before = JSON.parse(read(APP, "data/webtab/config.json"));
  sh("install.mjs", ...installArgs);
  const after = JSON.parse(read(APP, "data/webtab/config.json"));
  assert.equal(after.instance, before.instance);
  assert.equal(after.label, before.label);
});

test("a key that's already taken is left alone", () => {
  const out = sh("install.mjs", "--key", "ctrl-shift-t", "--skip-mcp-download", "--no-start", "--no-agents");
  assert.match(out, /already bound/);
  assert.equal(JSON.parse(read(APP, "keys.json")).global["ctrl-shift-t"], "tab.new");
});

test("uninstall puts everything back the way it was", () => {
  const out = sh("uninstall.mjs");
  assert.match(out, /done\./);
  for (const m of ["webtab", "webtab-new", "webtab-ask", "webtab-guard", "new-menu-web"]) assert.ok(!exists(APP, "mods", m), m);
  assert.ok(!exists(USER, ".claude/skills/webtab"), "the skill is removed");
  assert.ok(!exists(USER, ".agents/skills/webtab"), "from both places");
  assert.ok(!exists(APP, "data/webtab/bin"), "the launcher is removed");
  assert.equal(read(APP, "mods/my-tabs/main.js"), TABBAR);
  assert.ok(!exists(APP, "mods/my-tabs/main.js.before-webtab"));
  assert.equal(read(APP, "mods/tabs/main.js"), TABBAR);
  assert.deepEqual(JSON.parse(read(APP, "keys.json")), KEYS);
  assert.equal(read(APP, "AGENTS.local.md"), NOTES);
  assert.equal(read(USER, ".codex/config.toml").trimEnd(), CODEX.trimEnd());
  assert.deepEqual(JSON.parse(read(USER, ".pi/agent/mcp.json")), PI);
  assert.deepEqual(JSON.parse(read(USER, ".claude/settings.json")), CLAUDE);
  assert.ok(!exists(USER, ".claude/settings.json.before-webtab"));
  assert.deepEqual(JSON.parse(read(USER, ".codex/hooks.json")), {});
  assert.ok(exists(APP, "data/webtab/config.json"), "data kept without --purge");
  sh("uninstall.mjs", "--purge");
  assert.ok(!exists(APP, "data/webtab"), "data removed with --purge");
});

test("install refuses a missing Herdr app home with a clear message", () => {
  assert.throws(() => execFileSync(process.execPath, [path.join(REPO, "install.mjs")], { env: { ...env, HERDR_APP_HOME: path.join(T, "nope") }, stdio: "pipe" }),
    (e) => /app folder wasn't found/.test(String(e.stderr)));
});

test("--no-guard installs no hook and no rules, and says nothing about Guard to agents", async () => {
  // The earlier --purge removed the config: put random ports back first, or install/uninstall would
  // talk to a real engine and browser on the default ports.
  fs.mkdirSync(path.join(APP, "data/webtab"), { recursive: true });
  fs.writeFileSync(path.join(APP, "data/webtab/config.json"), JSON.stringify({ port: await freePort(), httpPort: await freePort(), cdpPort: await freePort() }));
  fs.writeFileSync(path.join(USER, ".claude/settings.json"), JSON.stringify(CLAUDE, null, 2));
  fs.rmSync(path.join(USER, ".codex/hooks.json"), { force: true });
  sh("install.mjs", "--no-guard", "--skip-mcp-download", "--no-start");
  const { env: added, ...rest } = JSON.parse(read(USER, ".claude/settings.json"));
  assert.deepEqual(rest, CLAUDE, "no Guard hook"); // BROWSER (webtab-open) is the agents' part, not Guard's
  assert.deepEqual(Object.keys(added), ["BROWSER"]);
  assert.ok(!exists(USER, ".codex/hooks.json"));
  assert.doesNotMatch(read(APP, "AGENTS.local.md"), /Guard|\{\{/);
  sh("uninstall.mjs", "--purge");
});

// Homebrew's node is /opt/homebrew/Cellar/node/<version>/bin/node, and a brew upgrade deletes that
// folder: recording it left the web tab, the MCP server and the autostart entry pointing at nothing.
// The node on PATH (Homebrew's /opt/homebrew/bin/node, a link that follows upgrades) is kept instead.
test("install records the node on PATH when it is this node, not its versioned folder", { skip: process.platform === "win32" && "needs a symlink" }, async () => {
  fs.mkdirSync(path.join(APP, "data/webtab"), { recursive: true });
  fs.writeFileSync(path.join(APP, "data/webtab/config.json"), JSON.stringify({ port: await freePort(), httpPort: await freePort(), cdpPort: await freePort() }));
  const bin = path.join(T, "bin"), link = path.join(bin, "node");
  fs.mkdirSync(bin, { recursive: true });
  fs.symlinkSync(process.execPath, link);
  const out = execFileSync(process.execPath, [path.join(REPO, "install.mjs"), "--no-guard", "--skip-mcp-download", "--no-start", "--autostart"],
    { env: { ...env, PATH: bin + path.delimiter + env.PATH }, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  assert.match(out, /done\./);
  assert.equal(JSON.parse(read(APP, "data/webtab/config.json")).node, link);
  const auto = process.platform === "darwin" ? "Library/LaunchAgents/dev.herdr.webtab.plist" : ".config/autostart/herdr-webtab.desktop";
  assert.ok(read(USER, auto).includes(link), "the autostart entry starts the engine with the PATH link");
  sh("uninstall.mjs", "--purge");
});

// BROWSER may already be the person's choice; the web tab never takes it over, and never takes it away.
test("a BROWSER the person set for Claude Code stays, through install and uninstall", async () => {
  fs.mkdirSync(path.join(APP, "data/webtab"), { recursive: true });
  fs.writeFileSync(path.join(APP, "data/webtab/config.json"), JSON.stringify({ port: await freePort(), httpPort: await freePort(), cdpPort: await freePort() }));
  const mine = { ...CLAUDE, env: { BROWSER: "firefox", OTHER: "1" } };
  fs.writeFileSync(path.join(USER, ".claude/settings.json"), JSON.stringify(mine, null, 2));
  const out = sh("install.mjs", "--no-guard", "--skip-mcp-download", "--no-start");
  assert.match(out, /BROWSER=firefox; left alone/);
  assert.deepEqual(JSON.parse(read(USER, ".claude/settings.json")), mine);
  assert.ok(exists(USER, ".claude/skills/webtab/SKILL.md"), "the skill still goes in");
  sh("uninstall.mjs", "--purge");
  assert.deepEqual(JSON.parse(read(USER, ".claude/settings.json")), mine);
});

// The agents' own CLIs, as the installer really calls them: fakes that log their arguments, on a PATH
// holding nothing else, so no real agent's config can be touched.
test("install and uninstall register the MCP server through each agent's CLI", { skip: process.platform === "win32" && "fake CLIs are sh scripts" }, async () => {
  fs.mkdirSync(path.join(APP, "data/webtab"), { recursive: true });
  fs.writeFileSync(path.join(APP, "data/webtab/config.json"), JSON.stringify({ port: await freePort(), httpPort: await freePort(), cdpPort: await freePort() }));
  const bin = path.join(T, "fakebin"), log = path.join(T, "cli.log");
  fs.rmSync(bin, { recursive: true, force: true }); fs.mkdirSync(bin, { recursive: true }); fs.rmSync(log, { force: true });
  fs.symlinkSync(process.execPath, path.join(bin, "node"));
  for (const name of ["claude", "codex", "opencode", "agy"]) {
    fs.writeFileSync(path.join(bin, name), `#!/bin/sh\necho "${name} $*" >> "${log}"\n`, { mode: 0o755 });
  }
  // OpenCode's config as its CLI would leave it after an earlier install, beside the person's own entries
  const ocFile = path.join(USER, ".config/opencode/opencode.json");
  fs.mkdirSync(path.dirname(ocFile), { recursive: true });
  const OC = { provider: { local: { name: "mine" } }, mcp: { servers: { other: { type: "local", command: ["other"] } } } };
  fs.writeFileSync(ocFile, JSON.stringify({ ...OC, mcp: { servers: { ...OC.mcp.servers, webtab: { type: "local", command: ["old"] } } } }, null, 2));
  const cliEnv = { ...env, PATH: bin, WEBTAB_NO_AGENT_CLI: "" };
  execFileSync(process.execPath, [path.join(REPO, "install.mjs"), "--no-guard", "--skip-mcp-download", "--no-start"], { env: cliEnv, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const calls = read(log).trim().split("\n");
  const mcp = `-- ${path.join(bin, "node")} ${path.join(APP, "mods/webtab/node/mcp.mjs")}`.replace(/\\/g, "/");
  assert.ok(calls.includes(`claude mcp add --scope user webtab ${mcp}`), calls.join("\n"));
  assert.ok(calls.includes(`codex mcp add webtab ${mcp}`), calls.join("\n"));
  assert.ok(calls.includes(`opencode mcp add --global webtab ${mcp}`), calls.join("\n"));
  assert.ok(calls.includes(`agy mcp add webtab ${mcp}`), calls.join("\n"));
  assert.deepEqual(JSON.parse(read(ocFile)), OC, "the old webtab entry came out before the add; the person's stay");
  fs.writeFileSync(ocFile, JSON.stringify({ ...OC, mcp: { servers: { ...OC.mcp.servers, webtab: { type: "local", command: ["x"] } } } }, null, 2));
  execFileSync(process.execPath, [path.join(REPO, "uninstall.mjs"), "--purge"], { env: cliEnv, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const after = read(log).trim().split("\n").slice(calls.length);
  assert.ok(after.includes("agy mcp remove webtab"), after.join("\n"));
  assert.ok(after.includes("claude mcp remove --scope user webtab"), after.join("\n"));
  assert.deepEqual(JSON.parse(read(ocFile)), OC, "uninstall takes only our OpenCode entry out");
});

// A second window on the same machine (its own app home) shares this one's web tab: one engine, one
// browser, one identity. Its requests still land in its own window (its terminals' HERDR_APP_HOME).
test("--link: a second app home gets links to this one's web tab, and uninstall takes only those", { skip: process.platform === "win32" && "links are for Linux and macOS" }, async () => {
  fs.mkdirSync(path.join(APP, "data/webtab"), { recursive: true });
  fs.writeFileSync(path.join(APP, "data/webtab/config.json"), JSON.stringify({ port: await freePort(), httpPort: await freePort(), cdpPort: await freePort() }));
  const WORK = path.join(T, "herdr-app-work");
  fs.mkdirSync(path.join(WORK, "mods", "nav"), { recursive: true }); // one of the person's own mods, untouched
  sh("install.mjs", "--no-guard", "--skip-mcp-download", "--no-start", "--link", WORK);
  for (const m of ["webtab", "webtab-new", "webtab-ask"]) {
    assert.ok(fs.lstatSync(path.join(WORK, "mods", m)).isSymbolicLink(), m);
    assert.equal(fs.realpathSync(path.join(WORK, "mods", m)), fs.realpathSync(path.join(APP, "mods", m)));
  }
  assert.equal(fs.realpathSync(path.join(WORK, "data/webtab")), fs.realpathSync(path.join(APP, "data/webtab")), "one engine's data: token, config, frames, identity");
  assert.match(read(WORK, "AGENTS.local.md"), /<!-- herdr-webtab:start/);
  sh("install.mjs", "--no-guard", "--skip-mcp-download", "--no-start", "--link", WORK); // again: nothing breaks
  assert.ok(fs.lstatSync(path.join(WORK, "data/webtab")).isSymbolicLink());
  sh("uninstall.mjs", "--link", WORK);
  for (const m of ["webtab", "webtab-new", "webtab-ask"]) assert.ok(!fs.existsSync(path.join(WORK, "mods", m)), m);
  assert.ok(!fs.existsSync(path.join(WORK, "data/webtab")));
  assert.ok(!fs.existsSync(path.join(WORK, "AGENTS.local.md")));
  assert.ok(fs.existsSync(path.join(WORK, "mods", "nav")), "the person's own mods stay");
  sh("uninstall.mjs", "--purge");
});
