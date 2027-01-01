// webtab-ask: asks the person before an agent's page opens in a web tab (webtab-open, spec: the opener
// writes data/webtab/requests/<id>.json and lists it in queue.json, then opens this mod).
// Opened by mod.open, it finds the oldest unanswered request, opens itself as a dialog with it, and
// closes. The dialog writes <id>.answer.json: Open runs tab.new (shown when config.switchOnOpen isn't
// false); System browser has webtab-open send it to the person's own browser instead; Cancel, Esc,
// closing it or the request running out all answer no.
import { View, div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { run, props, closeOverlay, openOverlay, theme, appHome, readTextFile, writeTextFile, spaces, checking, exec } from "herdr";
import { platform } from "os";
import { systemOpenArgv } from "./system-open.js";
import { homeOf, loopbackCallback } from "./scope.js";

const dir = () => `${appHome()}/data/webtab/requests`;
const readJson = async (file) => { try { const t = await readTextFile(file); return t ? JSON.parse(t) : null; } catch { return null; } };
const ID = /^[a-z0-9]{6,40}$/; // ids are made by open.mjs; anything else is never turned into a path

/** The oldest request still waiting for an answer, or null. */
async function nextRequest() {
  const queue = await readJson(`${dir()}/queue.json`);
  for (const id of Array.isArray(queue) ? queue : []) {
    if (!ID.test(String(id))) continue;
    const r = await readJson(`${dir()}/${id}.json`);
    if (!r || r.id !== id || !(Date.parse(r.until) > Date.now())) continue;
    if ((await readTextFile(`${dir()}/${id}.answer.json`).catch(() => null)) !== null) continue;
    if ((await readTextFile(`${dir()}/${id}.shown.json`).catch(() => null)) !== null) continue; // a dialog has it already
    return r;
  }
  return null;
}
async function openNext() {
  const r = await nextRequest();
  if (r) openOverlay({ mod: "webtab-ask", kind: "dialog", width: 560, height: 280, props: { request: r } });
}
function hostOf(url) { try { return new URL(url).host || url; } catch { return url; } }

export default class WebTabAsk extends View {
  init(_p, cx) {
    this.req = props()?.request || null;
    this.done = false;
    this.switchOnOpen = true;
    if (checking()) return;
    if (!this.req) { // the copy mod.open made: hand over to a dialog, then go. Closing first would cancel
      // this task (a closed view's unfinished tasks are), before the request was even read.
      cx.spawn(async () => { await openNext().catch(() => {}); try { closeOverlay(props()?.overlay); } catch {} });
      return;
    }
    this.focus = cx.focus_handle();
    this.focus.focus();
    // A clicked link (from: "link", link.js) has no webtab-open waiting: no files, the dialog acts itself.
    this.link = this.req.from === "link";
    if (!this.link) writeTextFile(`${dir()}/${this.req.id}.shown.json`, "{}", null).catch(() => {});
    cx.spawn(async (cx) => { const c = await readJson(`${appHome()}/data/webtab/config.json`); this.switchOnOpen = c?.switchOnOpen !== false; this.home = homeOf(c); cx.notify(); });
    cx.timer.after(Math.max(0, Date.parse(this.req.until) - Date.now()), () => this.answer(false, true));
  }

  // open: the web tab; system: the person's own browser (webtab-open starts it, on the agent's machine).
  async answer(open, timedOut = false, system = false) {
    if (this.done || !this.req) return;
    this.done = true;
    const r = this.req, shown = open && this.switchOnOpen;
    if (this.link) {
      // No await before closing: closing cancels this task. The system browser starts detached.
      try { closeOverlay(props()?.overlay); } catch {}
      if (open) run("tab.new", { name: "🌐 Web", mod: "webtab", props: { id: r.tab, url: r.url, ...this.homeProps() }, focus: shown, ...(r.space ? { space: r.space } : {}) });
      else if (system) { const a = systemOpenArgv(platform(), r.url); if (a) exec(a.command, a.args, { timeout: 15000 }).catch(() => {}); }
      return;
    }
    await writeTextFile(`${dir()}/${r.id}.answer.json`, JSON.stringify({ open, shown, ...(system ? { system: true } : {}), ...(timedOut ? { timeout: true } : {}), at: new Date().toISOString() }), null).catch(() => {});
    await openNext().catch(() => {}); // another agent may be waiting too (before closing: that cancels this task)
    // Close, then open the tab, in the same turn (no await between: closing cancels this task). Closing
    // a dialog hands the keyboard back to what it covered; opened first, the new tab lost it to the
    // hidden tab behind, and the first click into its page didn't take it back.
    try { closeOverlay(props()?.overlay); } catch {}
    if (open) {
      const space = spaces().find((s) => s.active)?.id;
      run("tab.new", { name: "🌐 Web", mod: "webtab", props: { id: r.tab, url: r.url, ...this.homeProps() }, focus: shown, ...(space ? { space } : {}) });
    }
  }

  // The tab's home: this app home's browser runs it (other windows showing the space draw a card).
  homeProps() { return this.home ? { home: this.home } : {}; }

  // Esc, a click outside, or the app closing: that's a no.
  async close() { await this.answer(false); }

  // What the answer will do beyond this machine: where a loopback sign-in returns, and for a link clicked
  // in another machine's terminal, that this machine's browser gets the page.
  notes() {
    const r = this.req, here = this.home?.name || "this machine", out = [];
    const cb = loopbackCallback(r?.url);
    if (cb) out.push(`This sign-in returns to ${cb.host}:${cb.port} on ${here}. Open finishes it in ${here}'s web tab; a copy of the tab on another machine can't.`);
    if (r?.sourceMachine) out.push(`The terminal runs on ${r.sourceMachine}. The page opens in ${here}'s browser${cb ? ", so a sign-in that terminal started won't come back to it" : ""}.`);
    return out;
  }

  render() {
    const t = theme(), r = this.req;
    if (!r) return div();
    const button = (id, label, bg, fg, onClick) =>
      h_flex().id(id).h(32).px(14).items_center().rounded(8).border_1().border_color(id === "yes" ? bg : t.input).bg(bg).text_color(fg)
        .cursor_pointer().hover((s) => s.opacity(0.88)).on_click(onClick).child(label);
    return v_flex().id("webtab-ask").track_focus(this.focus)
      .on_key_down((e, cx) => {
        if (e.key === "enter") this.answer(true);
        else if (e.key === "escape") this.answer(false);
        else return;
        cx.stop_propagation();
      })
      .size_full().min_h(0).p(18).gap(10).rounded(8).bg(t.popover).text_size(13)
      .child(h_flex().items_center()
        .child(div().flex_1().text_size(15).font_semibold().text_color(t.foreground).child("Open a web page?"))
        .child(div().text_size(11).text_color(t.dim).child("Esc")))
      .child(div().text_color(t.muted).child(this.link ? "You clicked a link to " : `${r.who || "An agent"} wants to show you a page from `)
        .child(div().font_semibold().text_color(t.foreground).child(hostOf(r.url))))
      .child(div().id("url").flex_1().min_h(0).overflow_y_scrollbar().p(8).rounded(6).bg(t.surface).text_size(11.5).text_color(t.foreground).child(r.url))
      .when(Boolean(this.notes().length), (el) => el.children(this.notes().map((n, i) => div().id(`note-${i}`).text_size(11.5).text_color(t.muted).child(n))))
      .child(h_flex().items_center().gap(8).text_size(12)
        .child(div().flex_1().text_size(11).text_color(t.dim).child(this.switchOnOpen ? "Opens a web tab and switches to it" : "Opens a web tab in the background"))
        .child(button("no", "Cancel", t.raised, t.foreground, () => this.answer(false)))
        .child(button("system", "System browser", t.raised, t.foreground, () => this.answer(false, false, true)))
        .child(button("yes", "Open", t.solid, t.solid_foreground, () => this.answer(true))));
  }
}
