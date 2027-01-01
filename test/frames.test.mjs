// Frames on a high-resolution display (display scale 2): their size and how many a still page sends.
// Its own engine, because the shared one in engine.test.mjs runs at scale 1, where neither bug shows.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import { spawn } from "node:child_process";
import { pathToFileURL } from "node:url";
import { findChrome, ENGINE, loadConfig, stopEngine } from "../mods/webtab/node/common.mjs";

const CHROME = findChrome({});
const FIXTURE = pathToFileURL(path.resolve("test/fixtures/page.html")).href;
const skip = CHROME ? false : "no Chrome or Chromium installed";
const W = 640, H = 400, DPR = 2;

const freePort = () => new Promise((r) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); }); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let HOME, cfg, engine, view;

/** A JPEG's pixel size, from its SOF marker. */
function jpegSize(bytes) {
  for (let i = 2; i + 9 < bytes.length;) {
    const marker = bytes[i + 1], len = bytes.readUInt16BE(i + 2);
    if (marker >= 0xc0 && marker <= 0xc2) return { w: bytes.readUInt16BE(i + 7), h: bytes.readUInt16BE(i + 5) };
    i += 2 + len;
  }
  return null;
}
async function waitFor(fn, ms = 20000, what = "condition") {
  const until = Date.now() + ms;
  for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() > until) throw new Error("timed out waiting for " + what); await sleep(150); }
}
const status = async () => (await fetch(`http://127.0.0.1:${cfg.httpPort}/status`)).json();

// The mod's side of the socket, reduced to what these tests need. Each frame's pixel size is read
// when it arrives: the engine deletes old frame files within a second.
function connectView(token) {
  return new Promise((resolve, reject) => {
    const sock = net.connect(cfg.port, "127.0.0.1");
    const v = { msgs: [], frames: [], send: (o) => sock.write(JSON.stringify(o) + "\n"), sock };
    let buf = "";
    sock.on("data", (d) => {
      buf += d; let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); v.msgs.push(m);
        if (m.t === "frame") {
          let px = null; try { px = jpegSize(fs.readFileSync(path.join(HOME, m.file))); } catch {}
          v.frames.push({ ...m, px, at: Date.now() });
        }
      }
    });
    sock.on("connect", () => { v.send({ t: "hello", token }); resolve(v); });
    sock.on("error", reject);
  });
}

before(async () => {
  if (skip) return;
  HOME = fs.mkdtempSync(path.join(os.tmpdir(), "webtab-frames-"));
  fs.mkdirSync(path.join(HOME, "mods"), { recursive: true });
  fs.mkdirSync(path.join(HOME, "data", "webtab"), { recursive: true });
  const conf = { port: await freePort(), httpPort: await freePort(), cdpPort: await freePort(), dpr: DPR, home: "about:blank", chrome: CHROME,
    chromeArgs: process.env.CI && process.platform === "linux" ? ["--no-sandbox"] : [] };
  fs.writeFileSync(path.join(HOME, "data", "webtab", "config.json"), JSON.stringify(conf));
  cfg = loadConfig(HOME).cfg;
  engine = spawn(process.execPath, [ENGINE, "--app-home", HOME], { stdio: "ignore", env: { ...process.env, WEBTAB_DEBUG: "1" } });
  await waitFor(async () => (await status()).ready, 30000, "engine ready");
  view = await connectView(fs.readFileSync(path.join(HOME, "data", "webtab", "token"), "utf8").trim());
  view.send({ t: "resize", w: W, h: H });
  view.send({ t: "attach", target: null, url: FIXTURE });
  await waitFor(async () => view.msgs.some((m) => m.t === "loaded"), 15000, "the fixture loaded");
  await sleep(2500); // the stream's frames, then the sharp one once the page is still
});

after(async () => {
  if (skip) return;
  try { fs.copyFileSync(path.join(HOME, "data", "webtab", "webtabd.log"), path.join(os.tmpdir(), "webtab-frames-test.log")); } catch {}
  try { view?.sock.destroy(); } catch {}
  await stopEngine(HOME, { closeBrowser: true }).catch(() => {});
  try { engine.kill(); } catch {}
  for (let i = 0; i < 10; i++) { try { fs.rmSync(HOME, { recursive: true, force: true }); break; } catch { await sleep(500); } }
});

// Chrome's screencast reports some frames' size in device pixels (right after a screenshot, for one);
// a frame drawn at that size showed the page at twice its size for a moment. A frame is drawn at its own
// pixels over the display scale: the first one after attaching can be shorter than the view, and
// stretching it to the view's size would squash it.
test("every frame is drawn at its pixels over the display scale", { skip }, () => {
  const read = view.frames.filter((f) => f.px);
  assert.ok(read.length > 0, "frame files could be read");
  const wrong = read.filter((f) => f.w !== f.px.w / DPR || f.h !== f.px.h / DPR);
  assert.deepEqual(wrong.map((f) => `${f.px.w}x${f.px.h} drawn at ${f.w}x${f.h}${f.hq ? " (sharp)" : ""}`), []);
});

// The screencast ignores an emulated device scale, so without a real one its frames are 1x: blurry,
// and a different picture from the sharp screenshot that replaces them.
test("at display scale 2, the page's frames fill the view with twice its pixels", { skip }, () => {
  const read = view.frames.filter((f) => f.px), first = read.findIndex((f) => f.px.w === W * DPR && f.px.h === H * DPR);
  assert.ok(first >= 0, `no frame had ${W * DPR}x${H * DPR} pixels: ${read.map((f) => `${f.px.w}x${f.px.h}`).join(", ")}`);
  const wrong = read.slice(first).filter((f) => f.px.w !== W * DPR || f.px.h !== H * DPR);
  assert.deepEqual(wrong.map((f) => `${f.px.w}x${f.px.h}${f.hq ? " (sharp)" : ""}`), []);
});

// The sharp screenshot makes Chrome paint, the paint sends stream frames, and each stream frame
// asked for another screenshot: a still page kept swapping pictures a few times a second.
test("a still page stops sending frames once it has settled", { skip }, async () => {
  const from = view.frames.length;
  await sleep(3000);
  const more = view.frames.slice(from);
  assert.ok(more.length <= 1, `a still page sent ${more.length} frames in 3 s (${more.filter((f) => f.hq).length} sharp)`);
});
