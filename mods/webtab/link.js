// Ctrl/Cmd-click on a web link in any Herdr terminal: opens it in a web tab, in the clicked terminal's
// space. The person's own click, so no question (webtab-open asks for agents). Device-code sign-ins
// that only print a URL (aws sso login --use-device-code, az login --use-device-code, ssh sessions)
// come this way. "pass" hands the link to the next handler, and in the end to the system browser:
// a non-web link, a loopback address on another machine, or no Chrome/Chromium for the web tab.
import { run, exec, appHome, readTextFile } from "herdr";
import { linkDecision } from "./link-rules.js";

const freshId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

/** The same check webtab-open makes before it asks (the mod installed, a browser found). */
async function canShow() {
  let node = "node";
  try {
    const cfg = JSON.parse((await readTextFile(`${appHome()}/data/webtab/config.json`)) || "{}");
    if (cfg.node) node = cfg.node;
  } catch {}
  try {
    const r = await exec(node, [`${appHome()}/mods/webtab/node/open.mjs`, "--can-show", "--app-home", appHome()], { timeout: 10000 });
    return r.code === 0;
  } catch { return false; }
}

export async function handleLink(click) {
  if (click?.link?.kind !== "url") return "pass";
  const d = linkDecision({ url: click.link.url, machine: click.source?.machine ?? null });
  if (!d.open) return "pass";
  if (!(await canShow())) return "pass";
  const space = click.source?.space;
  await run("tab.new", { name: "🌐 Web", mod: "webtab", props: { id: freshId(), url: d.url }, ...(space ? { space } : {}) });
  return "handled";
}
