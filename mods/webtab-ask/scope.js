// What the question says about where a page goes (issue: Herdr spans machines). Plain data in and out.

/** This app home's identity from its web tab config: { id, name }, or null (the same rule as webtab's). */
export function homeOf(cfg) {
  const id = cfg?.instance, name = cfg?.label;
  return typeof id === "string" && id ? { id, name: typeof name === "string" && name ? name : "this machine" } : null;
}

/**
 * The loopback address a sign-in URL sends the browser back to (OAuth's redirect_uri), as { host, port },
 * or null. That address is on whichever machine runs the browser, so it says where to finish the sign-in.
 */
export function loopbackCallback(url) {
  let u;
  try { u = new URL(String(url)); } catch { return null; }
  for (const key of ["redirect_uri", "redirect_url", "redirectUri", "callback", "callback_url"]) {
    const v = u.searchParams.get(key);
    if (!v) continue;
    let r;
    try { r = new URL(v); } catch { continue; }
    const h = r.hostname.replace(/^\[|\]$/g, "").toLowerCase();
    if (h === "localhost" || h === "::1" || /^127(\.\d{1,3}){3}$/.test(h)) return { host: h, port: r.port || (r.protocol === "https:" ? "443" : "80") };
  }
  return null;
}
