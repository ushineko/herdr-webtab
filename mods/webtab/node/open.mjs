#!/usr/bin/env node
// webtab-open: shows the person a web page in a Herdr web tab, after asking them, or falls back to the
// system browser. The installer puts a `webtab-open` launcher in <appHome>/data/webtab/bin and sets it
// as BROWSER for Claude Code, so a CLI that opens a login page (gh auth login --web, gcloud auth login,
// Python's webbrowser) goes through here too.
//
//   webtab-open <url>                 ask the person in Herdr; on "Open" a web tab opens, shown or not per
//                                     config.switchOnOpen (default: shown)
//   webtab-open --background <url>    no question: a web tab opens behind the person's current tab (an
//                                     agent's own debugging or driving, for them to look at later)
//   webtab-open --background --target <id>   the same for a browser tab the agent already drives (its CDP
//                                     target id, from the MCP server or /status), instead of a URL
//   --as <name>        who is asking (default: found from the environment, e.g. "Claude Code")
//   --timeout <s>      how long to wait for an answer (default: config.askTimeout, 300)
//   --app-home <dir>   the Herdr app home (default: $HERDR_APP_HOME, or this file's)
//
// Exit codes: 0 shown (a web tab, the system browser (the person's pick, or a fallback), or the URL printed
// where there is neither),
// 3 the person said no, 4 no answer in time, 1 bad use. WEBTAB_OPEN_DRY_RUN=1 prints the decision
// as JSON and does nothing.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { pathToFileURL } from "node:url";
import { appHome, loadConfig, which, findChrome } from "./common.mjs";

export const EXIT = { ok: 0, usage: 1, declined: 3, timeout: 4 };

/** Only web pages and local files: never javascript:, data:, or an app's own URL scheme. */
export function checkUrl(raw) {
  let u;
  try { u = new URL(String(raw)); } catch { return { ok: false, why: `not a URL: ${raw}` }; }
  if (!["http:", "https:", "file:"].includes(u.protocol)) return { ok: false, why: `only http, https and file URLs open here, not ${u.protocol}` };
  return { ok: true, url: u.href };
}

/** Who is asking, for the dialog: --as, else the agent this runs under, else "An agent". */
export function whoIsAsking(env, explicit) {
  if (explicit) return String(explicit).slice(0, 60);
  if (env.CLAUDECODE === "1" || env.CLAUDE_CODE_ENTRYPOINT) return "Claude Code";
  if (Object.keys(env).some((k) => k.startsWith("CODEX_"))) return "Codex";
  if (env.PI_CODING_AGENT || env.PI_AGENT) return "pi";
  return "An agent";
}

/**
 * The system browser, per platform. BROWSER is removed from its environment: it may be this very
 * launcher, and xdg-open (and Python's webbrowser) would call it again.
 */
export function systemOpener(platform, url, env) {
  const clean = { ...env }; delete clean.BROWSER;
  if (platform === "darwin") return { cmd: "open", args: [url], env: clean };
  if (platform === "win32") return { cmd: "rundll32", args: ["url.dll,FileProtocolHandler", url], env: clean }; // no shell: & in a URL stays literal
  return { cmd: "xdg-open", args: [url], env: clean };
}

/** Whether this machine can show a window at all (macOS and Windows always can). */
export function hasDisplay(platform, env) {
  return platform === "darwin" || platform === "win32" || Boolean(env.DISPLAY || env.WAYLAND_DISPLAY);
}

/**
 * Where a URL goes: the web tab when it can show it (a Herdr window here, the webtab mod installed, a
 * Chrome or Chromium to run), else the system browser, else printed for the person. BROWSER points here
 * for everything that honours it, so a missing piece must mean the system browser, never a dead end.
 */
export function route({ herdr, mod = true, chrome = true, platform, env }) {
  const why = !herdr ? "no Herdr window runs for this app home on this machine"
    : !mod ? "the webtab mod isn't installed in this app home"
    : !chrome ? "no Chrome or Chromium was found for the web tab" : null;
  if (!why) return { route: "webtab" };
  if (hasDisplay(platform, env)) return { route: "system", why };
  return { route: "print", why: `${why}, and there is no display on this machine (an agent on another machine?)` };
}

export function parseArgs(argv) {
  const o = { background: false, as: null, timeout: null, home: null, url: null, target: null, help: false, canShow: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--background") o.background = true;
    else if (a === "--as") o.as = argv[++i];
    else if (a === "--timeout") o.timeout = Number(argv[++i]);
    else if (a === "--app-home") o.home = argv[++i];
    else if (a === "--target") o.target = argv[++i];
    else if (a === "--can-show") o.canShow = true;
    else if (a === "-h" || a === "--help") o.help = true;
    else if (!o.url) o.url = a;
  }
  return o;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function herdrApp() {
  const bin = which("herdr-app");
  if (!bin) return null;
  try { execFileSync(bin, ["status"], { stdio: "ignore", timeout: 8000, windowsHide: true }); return bin; } catch { return null; }
}

function herdrDo(bin, command, args) {
  return execFileSync(bin, ["do", command, JSON.stringify(args)], { encoding: "utf8", timeout: 15000, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
}

/**
 * What an answer from the question means: the web tab, the system browser (the person's choice for
 * this page), no, or no answer (the dialog ran out of time).
 */
export function outcome(answer) {
  if (answer?.open) return "webtab";
  if (answer?.system) return "system";
  if (answer?.timeout) return "timeout";
  return "declined";
}

/** queue.json: the ids waiting for the dialog, oldest first (a mod can't list a folder). Written atomically. */
export function updateQueue(dir, fn) {
  const file = path.join(dir, "queue.json");
  let q = []; try { q = JSON.parse(fs.readFileSync(file, "utf8")); } catch {}
  const live = (Array.isArray(q) ? q : []).filter((id) => fs.existsSync(path.join(dir, `${id}.json`)));
  const next = fn(live);
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(next)); fs.renameSync(tmp, file);
  return next;
}

const tabId = () => Date.now().toString(36) + crypto.randomBytes(3).toString("hex");

async function main() {
  const o = parseArgs(process.argv.slice(2));
  // link.js asks this before it takes a clicked link: Herdr is plainly running, so only the mod and a browser.
  if (o.canShow) {
    const home = appHome(o.home), { cfg } = loadConfig(home);
    return fs.existsSync(path.join(home, "mods", "webtab", "mod.json")) && findChrome(cfg) ? EXIT.ok : EXIT.usage;
  }
  if (o.help || (!o.url && !o.target)) {
    console.error("usage: webtab-open [--background] [--as <name>] [--timeout <s>] <url>\n       webtab-open --background --target <CDP target id>");
    return o.help ? EXIT.ok : EXIT.usage;
  }
  if (o.target && (!o.background || o.url || !/^[A-Za-z0-9]{8,64}$/.test(o.target))) {
    console.error("webtab-open: --target goes with --background and no URL, and takes a CDP target id");
    return EXIT.usage;
  }
  const u = o.target ? { ok: true, url: null } : checkUrl(o.url);
  if (!u.ok) { console.error(`webtab-open: ${u.why}`); return EXIT.usage; }
  const home = appHome(o.home), { cfg, paths: P } = loadConfig(home);
  const dry = process.env.WEBTAB_OPEN_DRY_RUN === "1";
  const bin = process.env.WEBTAB_OPEN_NO_HERDR === "1" ? null : herdrApp();
  const mod = fs.existsSync(path.join(home, "mods", "webtab", "mod.json"));
  const chrome = Boolean(findChrome(cfg));
  const r = route({ herdr: Boolean(bin), mod, chrome, platform: process.platform, env: process.env });
  const who = whoIsAsking(process.env, o.as);
  if (dry) { console.log(JSON.stringify({ ...r, url: u.url, target: o.target, background: o.background, who, switchOnOpen: cfg.switchOnOpen })); return EXIT.ok; }
  if (o.target && r.route !== "webtab") { console.error(`webtab-open: ${r.why}; a browser tab can only be shown in a Herdr web tab.`); return EXIT.ok; }

  if (r.route === "print") { console.error(`webtab-open: ${r.why}. Open this yourself:\n${u.url}`); return EXIT.ok; }
  if (r.route === "system") {
    const s = systemOpener(process.platform, u.url, process.env);
    spawn(s.cmd, s.args, { env: s.env, detached: true, stdio: "ignore", windowsHide: true }).on("error", () => {}).unref();
    console.error(`webtab-open: ${r.why}; opened in the system browser.`);
    return EXIT.ok;
  }

  // An agent's own tab: no question, and the person's view stays where it is.
  if (o.background) {
    const home = cfg.instance ? { home: { id: cfg.instance, name: cfg.label || "another machine" } } : {};
    herdrDo(bin, "tab.new", { name: "🌐 Web", mod: "webtab", props: { id: tabId(), ...(o.target ? { target: o.target } : { url: u.url }), ...home }, focus: false });
    console.log(`webtab-open: opened in a background web tab: ${u.url || o.target}`);
    return EXIT.ok;
  }

  // Ask the person: a request file the webtab-ask dialog reads, and its answer beside it.
  const dir = path.join(P.dir, "requests"), id = tabId();
  fs.mkdirSync(dir, { recursive: true });
  const req = path.join(dir, `${id}.json`), ans = path.join(dir, `${id}.answer.json`);
  const timeout = (o.timeout > 0 ? o.timeout : Number(cfg.askTimeout) || 300) * 1000;
  fs.writeFileSync(req, JSON.stringify({ id, url: u.url, who, at: new Date().toISOString(), until: new Date(Date.now() + timeout).toISOString(), tab: tabId() }));
  updateQueue(dir, (q) => [...q, id]);
  try {
    herdrDo(bin, "mod.open", { name: "webtab-ask" });
    const until = Date.now() + timeout;
    while (Date.now() < until) {
      if (fs.existsSync(ans)) {
        let a = {}; try { a = JSON.parse(fs.readFileSync(ans, "utf8")); } catch {}
        const what = outcome(a);
        if (what === "webtab") { console.log(`webtab-open: the person opened it in a web tab${a.shown ? "" : " (in the background)"}: ${u.url}`); return EXIT.ok; }
        if (what === "system") {
          const so = systemOpener(process.platform, u.url, process.env);
          spawn(so.cmd, so.args, { env: so.env, detached: true, stdio: "ignore", windowsHide: true }).on("error", () => {}).unref();
          console.log(`webtab-open: the person chose the system browser for it: ${u.url}`);
          return EXIT.ok;
        }
        if (what === "timeout") break; // the dialog ran out of time and closed: no answer, not a no
        console.error("webtab-open: the person said no; nothing was opened.");
        return EXIT.declined;
      }
      await sleep(250);
    }
    console.error(`webtab-open: no answer in ${Math.round(timeout / 1000)} s; nothing was opened.`);
    return EXIT.timeout;
  } finally {
    for (const f of [req, ans, path.join(dir, `${id}.shown.json`)]) fs.rmSync(f, { force: true });
    updateQueue(dir, (q) => q.filter((x) => x !== id));
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) process.exitCode = await main();
