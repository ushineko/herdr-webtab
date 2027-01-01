// Ctrl/Cmd-click on a web link in any Herdr terminal: asks the person, as webtab-open does ("Open a web
// page?": Open in a web tab in the clicked terminal's space, System browser, or Cancel). A handler has 30 s
// to answer, so it puts the dialog up with the request as props and is done; the dialog acts on the answer. Device-code sign-ins
// that only print a URL (aws sso login --use-device-code, az login --use-device-code, ssh sessions)
// come this way. "pass" hands the link to the next handler, and in the end to the system browser:
// a non-web link, a loopback address on another machine, or no Chrome/Chromium for the web tab.
import { exec, appHome, readTextFile, openOverlay } from "herdr";
import { linkDecision, linkRequest } from "./link-rules.js";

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
  let timeoutS = 300;
  try { timeoutS = Number(JSON.parse((await readTextFile(`${appHome()}/data/webtab/config.json`)) || "{}").askTimeout) || 300; } catch {}
  const request = linkRequest({ url: d.url, space: click.source?.space, id: freshId(), tab: freshId(), now: Date.now(), timeoutS, sourceMachine: click.source?.machine });
  openOverlay({ mod: "webtab-ask", kind: "dialog", width: 560, height: 280, props: { request } });
  return "handled";
}
