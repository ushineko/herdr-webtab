// The person's own browser, started from a Herdr view: the command per platform (os.platform()).
// Plain data in and out, so node's tests load it as it is.

/** { command, args } that opens url in the system browser; null for anything but http(s). */
export function systemOpenArgv(platform, url) {
  if (!/^https?:\/\/[^\s"'<>]+$/i.test(String(url ?? ""))) return null;
  if (platform === "darwin" || platform === "macos") return { command: "open", args: [url] };
  if (platform === "win32" || platform === "windows") return { command: "rundll32", args: ["url.dll,FileProtocolHandler", url] }; // no shell: & stays literal
  // Linux and the other Unixes: exec waits for the program it starts, and xdg-open can wait for the
  // browser, so it starts detached. BROWSER goes: it may be webtab-open, which would ask again.
  return { command: "/bin/sh", args: ["-c", 'unset BROWSER; command -v setsid >/dev/null 2>&1 && exec setsid -f xdg-open "$1" >/dev/null 2>&1; xdg-open "$1" >/dev/null 2>&1 &', "webtab-ask", url] };
}
