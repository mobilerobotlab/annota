// Frame-accurate screen recorder for the Annota tutorial.
// Time is counted in frames (30 fps): every captured frame advances the video by 1/30 s, whatever it
// cost to capture. Narration clips are placed at the frame where their beat starts.
import { execFileSync, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const FPS = 30;
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class Recorder {
  constructor({ win, ffmpeg, python, ttsDir, framesDir, outDir, voice, rate }) {
    Object.assign(this, { win, ffmpeg, python, ttsDir, framesDir, outDir, voice, rate });
    this.wc = win.webContents;
    this.overlay = fs.readFileSync(new URL("./overlay.js", import.meta.url), "utf8");
    this.cur = { x: 640, y: 420 };
    this.recording = false;
    this.scene = null;
    this.frame = 0; // frame index inside the current scene
    this.beat = null;
    this.badge = null;
    this.spotState = null;
    this.ringState = null;
    this.lastCaption = null;
    this.timeline = []; // { scene, frames, clips:[{file,start}], captions:[{start,end,text}] }
    fs.mkdirSync(ttsDir, { recursive: true });
    fs.mkdirSync(outDir, { recursive: true });
  }

  // ---------- page helpers ----------
  async js(code) {
    return this.wc.executeJavaScript(code, true);
  }
  async inject() {
    await this.js(this.overlay + ";window.__rec.ensure()");
  }
  async find(q, timeout = 8) {
    const t = Date.now();
    for (;;) {
      await this.inject();
      const r = await this.js(`window.__rec.find(${JSON.stringify(q)})`);
      if (r) return r;
      if (Date.now() - t > timeout * 1000) throw new Error(`not found: ${JSON.stringify(q)}`);
      await this.idle(4);
    }
  }
  async exists(q) {
    await this.inject();
    return !!(await this.js(`window.__rec.find(${JSON.stringify(q)})`));
  }

  // ---------- frames ----------
  async snap(n = 1) {
    if (!this.recording) {
      if (n > 1) await sleep(Math.min(n * 8, 400));
      return;
    }
    for (let i = 0; i < n; i++) {
      await this.paintOverlay();
      let img = await this.wc.capturePage();
      const sz = img.getSize();
      if (sz.width !== 1920 || sz.height !== 1080) throw new Error(`capture is ${sz.width}x${sz.height}`);
      if (false) img = img.resize({ width: 1920, height: 1080, quality: "best" });
      const jpg = img.toJPEG(93);
      const list = this.scene.list;
      const last = list[list.length - 1];
      if (last && last.size === jpg.length && this.lastJpg && this.lastJpg.equals(jpg)) last.frames++;
      else {
        const file = path.join(this.scene.dir, `f${String(list.length).padStart(6, "0")}.jpg`);
        fs.writeFileSync(file, jpg);
        list.push({ file, frames: 1, size: jpg.length });
        this.lastJpg = jpg;
      }
      this.frame++;
    }
  }
  // wait without recording new content (app keeps running); in fast mode this is a short real sleep
  async idle(n) {
    await this.snap(n);
  }
  sec(s) {
    return Math.round(s * FPS);
  }
  async wait(s) {
    await this.snap(this.sec(s));
  }

  async paintOverlay() {
    const parts = [`if(!window.__rec){${this.overlay}};window.__rec.ensure();`];
    parts.push(`window.__rec.cursor(${this.cur.x.toFixed(1)},${this.cur.y.toFixed(1)},${this.hideCursor ? "false" : "true"});`);
    // caption from the active beat
    let cap = "";
    if (this.beat) {
      const t = (this.frame - this.beat.start) / FPS;
      const c = this.beat.chunks.filter((c) => c.start <= t + 0.05).pop();
      if (c && t < this.beat.dur + 0.25) cap = c.text;
    }
    if (this.captionsOff) cap = "";
    if (cap !== this.lastCaption) {
      parts.push(`window.__rec.caption(${JSON.stringify(cap)});`);
      this.lastCaption = cap;
    }
    // key badge
    if (this.badge) {
      const age = this.frame - this.badge.at;
      const life = this.sec(1.3);
      const op = age < life - 8 ? 1 : Math.max(0, (life - age) / 8);
      parts.push(`window.__rec.keys(${JSON.stringify(op > 0 ? this.badge.keys : null)},${op.toFixed(2)});`);
      if (op <= 0) this.badge = null;
    }
    // highlight
    if (this.spotState) {
      const s = this.spotState;
      const age = this.frame - s.at;
      let op = Math.min(1, age / 6);
      if (s.until != null && this.frame > s.until) op = Math.max(0, 1 - (this.frame - s.until) / 8);
      parts.push(`window.__rec.spot(${JSON.stringify(s.rect)},${op.toFixed(2)},${JSON.stringify(s.label || "")});`);
      if (op <= 0 && s.until != null && this.frame > s.until) {
        parts.push(`window.__rec.spot(null);`);
        this.spotState = null;
      }
    }
    // click ring
    if (this.ringState) {
      const p = (this.frame - this.ringState.at) / 12;
      parts.push(`window.__rec.ring(${this.ringState.x},${this.ringState.y},${Math.min(1, p).toFixed(3)});`);
      if (p >= 1) this.ringState = null;
    }
    await this.js(parts.join(""));
  }

  // ---------- scenes ----------
  async beginScene(id) {
    const dir = path.join(this.framesDir, id);
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    this.scene = { id, dir, list: [], clips: [], captions: [] };
    this.spotState = null;
    this.badge = null;
    this.ringState = null;
    await this.js(`window.__rec && (window.__rec.spot(null), window.__rec.keys(null), window.__rec.ring(0,0,1))`);
    this.frame = 0;
    this.lastJpg = null;
    this.lastCaption = null;
  }
  async endScene() {
    const s = this.scene;
    const entry = { scene: s.id, frames: this.frame, clips: s.clips, captions: s.captions };
    if (this.recording && s.list.length) {
      const listFile = path.join(s.dir, "list.txt");
      const lines = [];
      for (const f of s.list) lines.push(`file '${f.file.replace(/\\/g, "/")}'`, `duration ${(f.frames / FPS).toFixed(6)}`);
      lines.push(`file '${s.list[s.list.length - 1].file.replace(/\\/g, "/")}'`);
      fs.writeFileSync(listFile, lines.join("\n"));
      const out = path.join(this.outDir, `${s.id}.mp4`);
      const r = spawnSync(this.ffmpeg, ["-hide_banner", "-loglevel", "error", "-y", "-f", "concat", "-safe", "0", "-i", listFile,
        "-vf", "scale=in_range=full:out_range=tv,format=yuv420p", "-fps_mode", "cfr", "-r", String(FPS), "-frames:v", String(this.frame),
        "-c:v", "h264_amf", "-quality", "quality", "-rc", "cqp", "-qp_i", "16", "-qp_p", "18", "-qp_b", "20", "-color_range", "tv", out]);
      if (r.status !== 0) throw new Error(`ffmpeg failed for ${s.id}: ${r.stderr}`);
      fs.rmSync(s.dir, { recursive: true, force: true });
      fs.writeFileSync(path.join(this.outDir, `${s.id}.json`), JSON.stringify(entry, null, 1));
    }
    this.timeline.push(entry);
    this.scene = null;
  }

  // ---------- narration ----------
  tts(text) {
    const key = crypto.createHash("sha1").update(`${this.voice}|${this.rate}|${text}`).digest("hex").slice(0, 16);
    const mp3 = path.join(this.ttsDir, `${key}.mp3`);
    const meta = path.join(this.ttsDir, `${key}.json`);
    if (!fs.existsSync(meta)) {
      execFileSync(this.python, [new URL("./tts.py", import.meta.url).pathname.replace(/^\/([A-Z]:)/, "$1"), text, mp3, meta, this.voice, this.rate], { stdio: "inherit" });
    }
    return { mp3, ...JSON.parse(fs.readFileSync(meta, "utf8")) };
  }
  chunks(text, words) {
    // caption chunks: split at sentence/clause ends, at most ~11 words each
    const toks = text.split(/\s+/);
    const pieces = [];
    let cur = [];
    for (const t of toks) {
      cur.push(t);
      const end = /[.!?]$/.test(t) || (/[,;:]$/.test(t) && cur.length >= 5) || cur.length >= 12;
      if (end) { pieces.push(cur.join(" ")); cur = []; }
    }
    if (cur.length) pieces.push(cur.join(" "));
    // char position of each word boundary in the text
    const low = text.toLowerCase();
    let pos = 0;
    const wpos = words.map(([t, , w]) => {
      const i = low.indexOf(w.toLowerCase(), pos);
      if (i >= 0) pos = i + w.length;
      return [i >= 0 ? i : pos, t];
    });
    let c = 0;
    return pieces.map((p) => {
      const start = c;
      c += p.length + 1;
      const w = wpos.find(([i]) => i >= start);
      return { text: p, start: w ? Math.max(0, w[1] - 0.05) : 0 };
    });
  }
  // speak `text` while `action` runs; the beat lasts until both are done (+ a short pause)
  async say(text, action, { pause = 0.35 } = {}) {
    const clip = this.tts(text);
    const chunks = this.chunks(text, clip.words);
    const start = this.frame;
    this.beat = { start, dur: clip.dur, chunks, words: clip.words };
    if (this.scene) {
      this.scene.clips.push({ file: clip.mp3, start: start / FPS, dur: clip.dur });
      chunks.forEach((c, i) => this.scene.captions.push({ start: start / FPS + c.start, end: start / FPS + (chunks[i + 1] ? chunks[i + 1].start : clip.dur + 0.2), text: c.text }));
    }
    if (action) await action();
    const endFrame = start + this.sec(clip.dur + pause);
    if (this.recording) while (this.frame < endFrame) await this.snap();
    else await sleep(100);
    this.beat = null;
  }

  // wait until the narration of the current beat reaches `word` (its nth occurrence), minus `lead` seconds
  async at(word, { nth = 0, lead = 0.25 } = {}) {
    if (!this.beat || !this.recording) return;
    const hits = this.beat.words.filter(([, , w]) => w.toLowerCase().replace(/[^a-z0-9+]/g, "") === word.toLowerCase().replace(/[^a-z0-9+]/g, ""));
    if (!hits.length) { console.warn(`  word "${word}" not in narration`); return; }
    if (!hits[nth]) nth = hits.length - 1;
    const target = this.beat.start + this.sec(Math.max(0, hits[nth][0] - lead));
    while (this.frame < target) await this.snap();
  }

  // ---------- input ----------
  async moveTo(x, y, { dur } = {}) {
    const from = { ...this.cur };
    const dist = Math.hypot(x - from.x, y - from.y);
    const n = dur != null ? this.sec(dur) : Math.max(8, Math.min(26, Math.round(dist / 34)));
    for (let i = 1; i <= n; i++) {
      const k = ease(i / n);
      this.cur = { x: from.x + (x - from.x) * k, y: from.y + (y - from.y) * k };
      this.wc.sendInputEvent({ type: "mouseMove", x: Math.round(this.cur.x), y: Math.round(this.cur.y), modifiers: this.held ? [this.held] : [] });
      await this.snap();
    }
    if (!this.recording) await sleep(15);
  }
  async to(q, opts = {}) {
    const r = await this.find(q, opts.timeout);
    const dx = opts.dx ?? 0, dy = opts.dy ?? 0;
    await this.moveTo(r.x + dx, r.y + dy, opts);
    return r;
  }
  async click(q, opts = {}) {
    const r = typeof q === "object" && "x" in q && !("text" in q) ? q : await this.find(q, opts.timeout);
    const x = (opts.x ?? r.x) + (opts.dx ?? 0), y = (opts.y ?? r.y) + (opts.dy ?? 0);
    await this.moveTo(x, y, opts);
    await this.snap(3);
    const button = opts.button || "left";
    const clickCount = opts.double ? 2 : 1;
    this.wc.sendInputEvent({ type: "mouseDown", x: Math.round(x), y: Math.round(y), button, clickCount });
    this.ringState = { x, y, at: this.frame };
    await this.snap(2);
    this.wc.sendInputEvent({ type: "mouseUp", x: Math.round(x), y: Math.round(y), button, clickCount });
    if (opts.double) {
      await this.snap(2);
      this.wc.sendInputEvent({ type: "mouseDown", x: Math.round(x), y: Math.round(y), button, clickCount: 2 });
      this.wc.sendInputEvent({ type: "mouseUp", x: Math.round(x), y: Math.round(y), button, clickCount: 2 });
    }
    await this.snap(opts.after ?? 8);
    return r;
  }
  async drag(from, to, { steps = 22, button = "left", hold = 3 } = {}) {
    await this.moveTo(from.x, from.y);
    await this.snap(2);
    this.wc.sendInputEvent({ type: "mouseDown", x: Math.round(from.x), y: Math.round(from.y), button, clickCount: 1 });
    this.held = button === "left" ? "leftButtonDown" : button === "right" ? "rightButtonDown" : "middleButtonDown";
    await this.snap(hold);
    await this.moveTo(to.x, to.y, { dur: steps / FPS });
    await this.snap(hold);
    this.wc.sendInputEvent({ type: "mouseUp", x: Math.round(to.x), y: Math.round(to.y), button, clickCount: 1 });
    this.held = null;
    await this.snap(6);
  }
  async type(text, { perChar = 1, clear = false } = {}) {
    if (clear) {
      await this.key("a", ["control"], { badge: false });
      await this.key("Backspace", [], { badge: false });
    }
    let n = 0;
    for (const ch of text) {
      this.wc.sendInputEvent({ type: "char", keyCode: ch });
      if (++n % perChar === 0) await this.snap();
      else if (!this.recording) await sleep(2);
    }
    await this.snap(6);
  }
  async key(keyCode, modifiers = [], { badge = true, label } = {}) {
    this.wc.sendInputEvent({ type: "keyDown", keyCode, modifiers });
    if (keyCode.length === 1 && !modifiers.includes("control")) this.wc.sendInputEvent({ type: "char", keyCode, modifiers });
    this.wc.sendInputEvent({ type: "keyUp", keyCode, modifiers });
    if (badge) {
      const names = { control: "Ctrl", shift: "Shift", alt: "Alt" };
      const k = label || [...modifiers.map((m) => names[m] || m), keyCode.length === 1 ? keyCode.toUpperCase() : keyCode];
      this.badge = { keys: Array.isArray(k) ? k : [k], at: this.frame };
    }
    await this.snap(8);
  }
  async wheel(x, y, deltaY, times = 1) {
    await this.moveTo(x, y);
    for (let i = 0; i < times; i++) {
      this.wc.sendInputEvent({ type: "mouseWheel", x: Math.round(x), y: Math.round(y), deltaX: 0, deltaY, canScroll: true });
      await this.snap(4);
    }
  }

  // ---------- visual helpers ----------
  async spot(q, { label = "", sec = null, pad = 6 } = {}) {
    const rect = q && typeof q === "object" && "left" in q ? q : await this.find(q);
    this.spotState = { rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height }, label, at: this.frame, until: sec != null ? this.frame + this.sec(sec) : null, pad };
    return rect;
  }
  unspot() {
    if (this.spotState) this.spotState.until = this.frame;
  }
  // move a range input's thumb to `value` (cursor drags it, the value follows)
  async slide(q, value) {
    const r = await this.find(q);
    const mm = await this.js(`(() => { const f = ${JSON.stringify(r)};
      const el = [...document.querySelectorAll('input[type=range]')].find(e => { const b = e.getBoundingClientRect(); return Math.abs(b.left + b.width/2 - f.x) < 2 && Math.abs(b.top + b.height/2 - f.y) < 2; });
      if (!el) return null; window.__slider = el; return [Number(el.min), Number(el.max), Number(el.value), Number(el.step) || 1]; })()`);
    if (!mm) throw new Error("slider not found");
    const [min, max, cur, step] = mm;
    const px = (v) => r.left + 8 + ((v - min) / (max - min)) * (r.width - 16);
    await this.moveTo(px(cur), r.y);
    this.wc.sendInputEvent({ type: "mouseMove", x: Math.round(px(cur)), y: Math.round(r.y) });
    const n = 16;
    for (let i = 1; i <= n; i++) {
      const v = Math.round((cur + ((value - cur) * ease(i / n))) / step) * step;
      this.cur = { x: px(v), y: r.y };
      await this.js(`(() => { const el = window.__slider; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, "${v}");
        el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true })); })()`);
      await this.snap();
    }
    await this.snap(6);
  }
  async choose(q, optionText) {
    // shows a drawn menu over a <select>, then sets its value
    const r = await this.click(q, { after: 2 });
    const opts = await this.js(`window.__rec.options(${JSON.stringify(q)})`);
    const idx = opts.findIndex(([, t]) => t === optionText);
    if (idx < 0) throw new Error(`option ${optionText} not in ${JSON.stringify(opts)}`);
    const rect = { left: r.left, top: r.top, width: r.width, height: r.height };
    await this.js(`window.__rec.menu(${JSON.stringify(rect)},${JSON.stringify(opts.map((o) => o[1]))},-1)`);
    await this.snap(6);
    const itemY = r.top + r.height + 4 + 5 + 17 + idx * 32;
    await this.moveTo(r.left + Math.min(r.width, 160) / 2, itemY, { dur: 0.35 });
    await this.js(`window.__rec.menu(${JSON.stringify(rect)},${JSON.stringify(opts.map((o) => o[1]))},${idx})`);
    await this.snap(8);
    this.ringState = { x: this.cur.x, y: this.cur.y, at: this.frame };
    await this.js(`window.__rec.menu(null);window.__rec.setValue(${JSON.stringify(q)},${JSON.stringify(opts[idx][0])})`);
    await this.snap(10);
  }
  async card(data, { sec = 3, fadeIn = 0.5, fadeOut = 0.5, narration = null, keepAfter = false } = {}) {
    this.hideCursor = true;
    this.captionsOff = !!data.noCaptions;
    const nIn = this.cardOn ? 0 : this.sec(fadeIn);
    await this.js(`window.__rec.card("card",${JSON.stringify(data)},${this.cardOn || nIn === 0 ? 1 : 0})`);
    for (let i = 1; i <= nIn; i++) {
      await this.js(`window.__rec.card(null,null,${(i / nIn).toFixed(3)})`);
      await this.snap();
    }
    if (narration) for (const n of narration) await this.say(n);
    else await this.wait(sec);
    this.cardOn = keepAfter;
    if (!keepAfter) {
      const nOut = this.sec(fadeOut);
      for (let i = nOut - 1; i >= 0; i--) {
        await this.js(`window.__rec.card(null,null,${(i / nOut).toFixed(3)})`);
        await this.snap();
      }
    }
    this.hideCursor = false;
    this.captionsOff = false;
  }
  async scrollInto(q) {
    await this.inject();
    await this.js(`window.__rec.scrollInto(${JSON.stringify(q)})`);
    await this.snap(6);
  }
  async waitJs(expr, timeout = 60) {
    const t = Date.now();
    while (!(await this.js(expr))) {
      if (Date.now() - t > timeout * 1000) throw new Error(`timeout: ${expr}`);
      await this.idle(3);
    }
  }
  async still(name) {
    const dir = process.env.REC_STILLS;
    if (!dir) return;
    fs.mkdirSync(dir, { recursive: true });
    await this.paintOverlay();
    const img = await this.wc.capturePage();
    fs.writeFileSync(path.join(dir, `${name}.jpg`), img.toJPEG(80));
  }
  async navigate(hash) {
    await this.js(`location.hash=${JSON.stringify(hash)}`);
    await this.idle(10);
  }
}
