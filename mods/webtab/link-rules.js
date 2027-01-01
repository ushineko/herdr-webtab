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
