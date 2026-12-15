import { spawn } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { APP_DIR } from "../config.js";

/**
 * Model providers for auto-annotation. Each returns
 *   { width, height, detections: [{ name, conf, box: [x1, y1, x2, y2], polygon: [[x, y]...] | null }] }
 */

/** Long-lived Python process running server/python/ultralytics_worker.py; requests are answered in order. */
export class UltralyticsWorker {
  /** `cwd` is where Ultralytics downloads named models such as yolo11n.pt (the data folder's models/). */
  constructor(python, cwd) {
    this.python = python;
    this.cwd = cwd;
    this.proc = null;
    this.pending = new Map();
    this.nextId = 1;
    this.buffer = "";
    this.stderr = "";
  }

  start() {
    if (this.proc) return this.ready;
    // in the desktop app the script is unpacked next to app.asar, where an outside Python can read it
    const script = path
      .join(APP_DIR, "server", "python", "ultralytics_worker.py")
      .replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`);
    if (this.cwd) fs.mkdirSync(this.cwd, { recursive: true });
    this.proc = spawn(this.python, ["-u", script], { cwd: this.cwd, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    this.ready = new Promise((resolve, reject) => {
      this.pending.set(0, { resolve, reject });
    });
    this.proc.stdout.setEncoding("utf8");
    this.proc.stdout.on("data", (chunk) => {
      this.buffer += chunk;
      let nl;
      while ((nl = this.buffer.indexOf("\n")) >= 0) {
        const line = this.buffer.slice(0, nl).trim();
        this.buffer = this.buffer.slice(nl + 1);
        if (!line.startsWith("@@")) continue;
        let msg;
        try {
          msg = JSON.parse(line.slice(2));
        } catch {
          continue;
        }
        const p = this.pending.get(msg.id);
        if (!p) continue;
        this.pending.delete(msg.id);
        if (msg.ok) p.resolve(msg);
        else p.reject(new Error(msg.error || "inference failed"));
      }
    });
    this.proc.stderr.setEncoding("utf8");
    this.proc.stderr.on("data", (d) => {
      this.stderr = (this.stderr + d).slice(-4000);
    });
    const fail = (why) => {
      const err = new Error(
        `${why}. Is Python with the "ultralytics" package installed? (python: ${this.python})\n${this.stderr.trim().slice(-800)}`,
      );
      err.status = 503;
      for (const p of this.pending.values()) p.reject(err);
      this.pending.clear();
      this.proc = null;
    };
    this.proc.on("error", (e) => fail(`could not start ${this.python}: ${e.message}`));
    this.proc.on("exit", (code) => fail(`auto-label worker exited (code ${code})`));
    return this.ready;
  }

  async request(body) {
    await this.start();
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.proc.stdin.write(JSON.stringify({ ...body, id }) + "\n");
    });
  }

  predict(image, s) {
    return this.request({ image, model: s.model, conf: s.conf, iou: s.iou, imgsz: s.imgsz, device: s.device || null });
  }

  info(model) {
    return this.request({ type: "info", model });
  }

  stop() {
    this.proc?.kill();
    this.proc = null;
  }
}

/**
 * Any HTTP inference endpoint. The image is POSTed as multipart field "image" (or base64 JSON with
 * `httpBody: "base64"`). Accepted replies:
 *   { predictions: [{ class, confidence, x, y, width, height }] }      x/y are box centres (Roboflow style)
 *   { detections:  [{ name, conf, box: [x1, y1, x2, y2], polygon? }] }  same as the Python worker
 */
export async function httpPredict(file, s, size) {
  const buf = await fsp.readFile(file);
  const headers = { ...(s.headers || {}) };
  let body;
  if (s.httpBody === "base64") {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify({ image: buf.toString("base64"), conf: s.conf });
  } else {
    body = new FormData();
    body.append("image", new Blob([buf]), path.basename(file));
    body.append("conf", String(s.conf ?? 0.25));
  }
  const fail = (msg) => Object.assign(new Error(msg), { status: 502 });
  let res;
  try {
    res = await fetch(s.url, { method: "POST", headers, body, signal: AbortSignal.timeout(120_000) });
  } catch (err) {
    throw fail(`inference endpoint ${s.url} cannot be reached: ${err.cause?.message || err.message}`);
  }
  if (!res.ok) throw fail(`inference endpoint answered ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const json = await res.json().catch(() => {
    throw fail("inference endpoint did not answer with JSON");
  });
  if (Array.isArray(json.detections)) return { width: size.width, height: size.height, detections: json.detections };
  const preds = json.predictions || json.objects || [];
  return {
    width: size.width,
    height: size.height,
    detections: preds
      .filter((p) => (p.confidence ?? 1) >= (s.conf ?? 0))
      .map((p) => ({
        name: p.class ?? p.label ?? p.name,
        conf: p.confidence ?? p.score ?? 1,
        box: [p.x - p.width / 2, p.y - p.height / 2, p.x + p.width / 2, p.y + p.height / 2],
        polygon: Array.isArray(p.points) ? p.points.map((q) => [q.x, q.y]) : null,
      })),
  };
}
