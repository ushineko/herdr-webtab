// Where a web tab runs (issue: Herdr spans machines). A web tab is a Herdr tab, and every window showing
// its space draws it: each would start its own browser. Its props carry its home, the app home whose
// browser runs it; a window elsewhere shows a card instead. Plain data in and out (node tests load it).

/** This app home's identity from its web tab config: { id, name }, or null before the installer set it. */
export function homeOf(cfg) {
  const id = cfg?.instance, name = cfg?.label;
  return typeof id === "string" && id ? { id, name: typeof name === "string" && name ? name : "another machine" } : null;
}

/** Whether a tab whose props say `home` belongs to a browser other than `mine`. Old tabs (no home) don't. */
export function isAway(home, mine) {
  return Boolean(home && typeof home.id === "string" && mine && home.id !== mine.id);
}
