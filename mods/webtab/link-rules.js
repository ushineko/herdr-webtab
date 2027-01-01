// Which terminal links the web tab takes (link.js). Plain data in, plain data out: no "herdr" import,
// so node's tests load it as it is.

/** A name that means "this machine" to whoever reads it: localhost, *.localhost, 127.x, 0.0.0.0, ::1. */
export function isLoopbackHost(host) {
  const h = String(host || "").toLowerCase().replace(/^\[|\]$/g, "");
  return h === "localhost" || h.endsWith(".localhost") || h === "0.0.0.0" || h === "::1" || /^127(\.\d{1,3}){3}$/.test(h);
}

/**
 * Whether a Ctrl/Cmd-clicked link opens in a web tab, and why not when it doesn't.
 * `machine` is the clicked terminal's machine (null: this one). A loopback address printed on another
 * machine means that machine: a web tab here would reach this one, so the next handler gets it.
 */
export function linkDecision({ url, machine }) {
  let u;
  try { u = new URL(String(url)); } catch { return { open: false, why: "not a URL" }; }
  if (u.protocol !== "http:" && u.protocol !== "https:") return { open: false, why: `a ${u.protocol} link` };
  if (machine && isLoopbackHost(u.hostname)) return { open: false, why: `${u.hostname} on ${machine} means that machine` };
  return { open: true, url: u.href };
}

/**
 * The question's request for a clicked link: the same shape webtab-open writes, handed to the dialog as
 * props instead (from: "link"), since a link handler must answer within 30 s and can't wait for the
 * person. The dialog opens the tab (in the clicked terminal's space) or the system browser itself.
 */
export function linkRequest({ url, space, id, tab, now, timeoutS = 300, sourceMachine = null }) {
  return { id, tab, url, from: "link", who: "", space: space || null, sourceMachine: sourceMachine || null,
    at: new Date(now).toISOString(), until: new Date(now + timeoutS * 1000).toISOString() };
}
