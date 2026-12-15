import path from "node:path";
import { annotationBox, iou } from "../geometry.js";
import { badRequest } from "../util.js";
import { UltralyticsWorker, httpPredict } from "./providers.js";

/**
 * Model-assisted labeling. Settings live in project.autolabel:
 *   provider  "ultralytics" (local Python) | "http" (any inference endpoint)
 *   model     weights file or name for Ultralytics (e.g. yolo11n.pt, a .pt path, a -seg or -obb model)
 *   url, headers, httpBody   for the http provider
 *   conf, iou, imgsz, device
 *   classMap  { modelClassName: projectClassName | "" (ignore) }   unmapped names match project classes by name
 *   createClasses  add a project class for model names that match nothing
 */
export class AutoLabeler {
  constructor(store, jobs, config) {
    this.store = store;
    this.jobs = jobs;
    this.config = config;
    this.worker = null;
  }

  async python() {
    const s = await this.store.getSettings();
    return s.python || this.config.python;
  }

  async getWorker() {
    const py = await this.python();
    if (!this.worker || this.worker.python !== py) {
      this.worker?.stop();
      this.worker = new UltralyticsWorker(py, path.join(this.config.dataDir, "models"));
    }
    return this.worker;
  }

  settings(pid, override = {}) {
    const p = this.store.project(pid);
    return { ...p.autolabel, ...override };
  }

  async predict(pid, rec, s) {
    const file = this.store.imageFile(pid, rec);
    if (s.provider === "http") {
      if (!s.url) throw badRequest("set the inference URL first");
      return httpPredict(file, s, rec);
    }
    if (!s.model) throw badRequest("choose a model first");
    return (await this.getWorker()).predict(file, s);
  }

  /** Model class names this provider knows (Ultralytics only). */
  async modelInfo(pid, override) {
    const s = this.settings(pid, override);
    if (s.provider !== "ultralytics") return { names: null };
    const info = await (await this.getWorker()).info(s.model);
    return { version: info.version, names: Object.values(info.names || {}) };
  }

  /** Turns raw detections into project annotations (class mapping, polygons vs boxes). */
  async toAnnotations(pid, detections, s) {
    const project = this.store.project(pid);
    const map = s.classMap || {};
    const byName = (n) => project.classes.find((c) => c.name.toLowerCase() === String(n).toLowerCase());
    const unmapped = new Set();
    const create = new Set();
    const out = [];
    for (const d of detections) {
      if (!d.box || d.box[2] - d.box[0] < 1 || d.box[3] - d.box[1] < 1) continue;
      const target = Object.prototype.hasOwnProperty.call(map, d.name) ? map[d.name] : d.name;
      if (target === "" || target == null) continue;
      if (!byName(target)) {
        if (s.createClasses) create.add(target);
        else {
          unmapped.add(d.name);
          continue;
        }
      }
      out.push({ d, target });
    }
    if (create.size) await this.store.addClasses(pid, [...create]);
    const annotations = out.map(({ d, target }) => {
      const classId = byName(target).id;
      const base = { classId, confidence: Math.round(d.conf * 1000) / 1000, source: "model" };
      if (project.type === "segmentation" && d.polygon && d.polygon.length >= 3) {
        return { ...base, type: "polygon", points: d.polygon };
      }
      const [x1, y1, x2, y2] = d.box;
      return { ...base, type: "bbox", bbox: { x: x1, y: y1, w: x2 - x1, h: y2 - y1 } };
    });
    return { annotations, unmapped: [...unmapped] };
  }

  /**
   * Labels one image. mode "replace" swaps all annotations for the model's, "add" keeps existing annotations and
   * only adds predictions that overlap none of them (IoU < 0.5). With `apply: false` nothing is saved and the
   * suggestions are returned (the editor shows them and lets the user undo).
   */
  async labelImage(pid, iid, { mode = "add", apply = true, override = {}, user } = {}) {
    const project = this.store.project(pid);
    if (project.type === "classification") throw badRequest("auto-labeling supports detection and segmentation projects");
    const rec = await this.store.getImage(pid, iid);
    const s = this.settings(pid, override);
    const t0 = Date.now();
    const raw = await this.predict(pid, rec, s);
    const { annotations: found, unmapped } = await this.toAnnotations(pid, raw.detections, s);
    let annotations;
    let added;
    if (mode === "replace") {
      annotations = found;
      added = found.length;
    } else {
      const have = rec.annotations.map(annotationBox);
      const fresh = found.filter((a) => have.every((b) => iou(annotationBox(a), b) < 0.5));
      annotations = [...rec.annotations, ...fresh];
      added = fresh.length;
    }
    const result = { found: found.length, added, unmapped, ms: Date.now() - t0 };
    if (!apply) return { ...result, annotations };
    const updated = await this.store.updateImage(pid, iid, { annotations }, { user });
    return { ...result, image: updated };
  }

  /**
   * Batch job. scope: "unannotated" (default) | "all" | "ids". Approved images are skipped unless
   * `includeApproved` is set.
   */
  async startBatch(pid, { scope = "unannotated", ids, mode = "add", includeApproved = false, override = {}, user } = {}) {
    const project = this.store.project(pid);
    if (project.type === "classification") throw badRequest("auto-labeling supports detection and segmentation projects");
    const recs = [...(await this.store.recordsOf(pid)).values()].filter((r) => !r.deletedAt);
    let targets = scope === "ids" ? recs.filter((r) => ids?.includes(r.id)) : recs;
    if (scope === "unannotated") targets = targets.filter((r) => r.status === "unannotated");
    if (!includeApproved) targets = targets.filter((r) => r.status !== "approved");
    if (!targets.length) throw badRequest("no images to label for this choice");
    const s = this.settings(pid, override);
    if (s.provider !== "http") await (await this.getWorker()).start(); // fail fast when Python is missing
    return this.jobs.start("autolabel", pid, `Auto-label ${targets.length} image${targets.length === 1 ? "" : "s"}`, async (ctx) => {
      const totals = { images: 0, added: 0, failed: 0, unmapped: new Set() };
      ctx.progress(0, targets.length);
      for (const [i, rec] of targets.entries()) {
        if (ctx.cancelled) break;
        try {
          const r = await this.labelImage(pid, rec.id, { mode, override, user });
          totals.images++;
          totals.added += r.added;
          r.unmapped.forEach((n) => totals.unmapped.add(n));
        } catch (err) {
          totals.failed++;
          ctx.error(`${rec.originalName}: ${err.message}`);
          if (totals.failed >= 5 && totals.images === 0) throw new Error(`stopping, every image failed: ${err.message}`);
        }
        ctx.progress(i + 1, targets.length, rec.originalName);
      }
      return { ...totals, unmapped: [...totals.unmapped] };
    });
  }

  stop() {
    this.worker?.stop();
  }
}
