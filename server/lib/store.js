import fsp from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { invertMatrix, transformAnnotation } from "./geometry.js";
import {
  CLASS_COLORS,
  badRequest,
  exists,
  hashBuffer,
  newId,
  notFound,
  now,
  readJson,
  safeFileName,
  writeFileAtomic,
  writeJson,
} from "./util.js";

export const PROJECT_TYPES = ["detection", "segmentation", "classification"];
export const STATUSES = ["unannotated", "annotated", "approved", "rejected"];
export const SPLITS = ["train", "valid", "test"];

// formats the browser shows directly; everything else sharp can read is stored as PNG
const KEEP_FORMATS = { jpeg: ".jpg", png: ".png", webp: ".webp", gif: ".gif", avif: ".avif" };

sharp.cache(false);

/**
 * File based storage. One folder per project:
 *
 *   projects/<projectId>/project.json          name, type, classes, members, settings
 *   projects/<projectId>/images/<imageId>.<ext>
 *   projects/<projectId>/records/<imageId>.json  image metadata + annotations (one file per image, so team sync
 *                                                can merge image by image)
 *   projects/<projectId>/history/<imageId>/...   snapshots taken before an in-place image edit (undo)
 *   projects/<projectId>/versions/<versionId>/   generated dataset versions
 *   projects/<projectId>/cache/                  thumbnails (safe to delete)
 *
 * Records are kept in memory per project after the first access.
 */
export class Store {
  constructor(dataDir, events) {
    this.dataDir = dataDir;
    this.projectsDir = path.join(dataDir, "projects");
    this.events = events;
    this.projects = new Map(); // id -> project
    this.records = new Map(); // projectId -> Map(imageId -> record)
  }

  async init() {
    await fsp.mkdir(this.projectsDir, { recursive: true });
    for (const id of await fsp.readdir(this.projectsDir)) {
      const p = await readJson(path.join(this.projectsDir, id, "project.json"), null);
      if (p && p.id === id) this.projects.set(id, p);
    }
    return this;
  }

  emit(type, data) {
    this.events?.emit("change", { type, ...data });
  }

  // ---------------------------------------------------------------- settings

  settingsFile() {
    return path.join(this.dataDir, "settings.json");
  }

  async getSettings() {
    const s = await readJson(this.settingsFile(), {});
    return { user: { name: "", email: "" }, ...s };
  }

  async updateSettings(patch) {
    const s = { ...(await this.getSettings()), ...patch };
    await writeJson(this.settingsFile(), s);
    return s;
  }

  async userName() {
    const s = await this.getSettings();
    return s.user?.name || s.user?.email || "local";
  }

  // ---------------------------------------------------------------- projects

  dir(pid, ...rest) {
    return path.join(this.projectsDir, pid, ...rest);
  }

  project(pid) {
    const p = this.projects.get(pid);
    if (!p) throw notFound(`project ${pid}`);
    return p;
  }

  async listProjects() {
    const out = [];
    for (const p of this.projects.values()) out.push({ ...p, stats: await this.stats(p.id) });
    return out.sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || ""));
  }

  async createProject({ name, type = "detection", classes = [], description = "", multiLabel = false, id } = {}) {
    if (!name || !String(name).trim()) throw badRequest("project name is required");
    if (!PROJECT_TYPES.includes(type)) throw badRequest(`type must be one of ${PROJECT_TYPES.join(", ")}`);
    const pid = id || newId(10);
    if (this.projects.has(pid)) throw badRequest(`project ${pid} already exists`);
    const t = now();
    const project = {
      id: pid,
      name: String(name).trim(),
      description,
      type,
      multiLabel: type === "classification" ? !!multiLabel : false,
      classes: [],
      members: [],
      autolabel: { provider: "ultralytics", model: "yolo11n.pt", conf: 0.25, iou: 0.5, imgsz: 640, classMap: {} },
      createdAt: t,
      updatedAt: t,
    };
    for (const c of classes) addClassTo(project, typeof c === "string" ? { name: c } : c);
    for (const sub of ["images", "records", "versions"]) await fsp.mkdir(this.dir(pid, sub), { recursive: true });
    await this.saveProject(project);
    this.records.set(pid, new Map());
    this.emit("project", { projectId: pid });
    return project;
  }

  async saveProject(project, { touch = true } = {}) {
    if (touch) project.updatedAt = now();
    this.projects.set(project.id, project);
    await writeJson(this.dir(project.id, "project.json"), project);
    return project;
  }

  /** Re-reads project.json from disk (after a sync wrote it). */
  async reloadProject(pid) {
    const p = await readJson(this.dir(pid, "project.json"));
    this.projects.set(pid, p);
    this.emit("project", { projectId: pid });
    return p;
  }

  async updateProject(pid, patch) {
    const p = this.project(pid);
    for (const k of ["name", "description", "autolabel", "members", "drive", "multiLabel"]) {
      if (patch[k] !== undefined) p[k] = patch[k];
    }
    if (!String(p.name || "").trim()) throw badRequest("project name is required");
    await this.saveProject(p);
    this.emit("project", { projectId: pid });
    return p;
  }

  async deleteProject(pid) {
    this.project(pid);
    this.projects.delete(pid);
    this.records.delete(pid);
    await fsp.rm(this.dir(pid), { recursive: true, force: true });
    this.emit("project", { projectId: pid, deleted: true });
  }

  // ---------------------------------------------------------------- classes

  async addClasses(pid, list) {
    const p = this.project(pid);
    const added = [];
    for (const c of list) {
      const spec = typeof c === "string" ? { name: c } : c;
      const existing = findClass(p, spec.name);
      added.push(existing || addClassTo(p, spec));
    }
    await this.saveProject(p);
    this.emit("project", { projectId: pid });
    return added;
  }

  async updateClass(pid, classId, patch) {
    const p = this.project(pid);
    const c = p.classes.find((k) => k.id === Number(classId));
    if (!c) throw notFound(`class ${classId}`);
    if (patch.name !== undefined) {
      const name = String(patch.name).trim();
      if (!name) throw badRequest("class name is required");
      const other = findClass(p, name);
      if (other && other.id !== c.id) throw badRequest(`class "${name}" already exists`);
      c.name = name;
    }
    if (patch.color) c.color = patch.color;
    if (patch.hotkey !== undefined) c.hotkey = patch.hotkey;
    await this.saveProject(p);
    this.emit("project", { projectId: pid });
    return c;
  }

  /** Deletes a class. Annotations using it are removed, or moved to `mergeInto` when given. */
  async deleteClass(pid, classId, { mergeInto } = {}) {
    const p = this.project(pid);
    const id = Number(classId);
    if (!p.classes.some((c) => c.id === id)) throw notFound(`class ${classId}`);
    const target = mergeInto == null ? null : Number(mergeInto);
    if (target != null && !p.classes.some((c) => c.id === target)) throw notFound(`class ${mergeInto}`);
    let touched = 0;
    for (const rec of (await this.recordsOf(pid)).values()) {
      const uses = rec.annotations.some((a) => a.classId === id) || rec.tags.includes(id);
      if (!uses) continue;
      rec.annotations =
        target == null
          ? rec.annotations.filter((a) => a.classId !== id)
          : rec.annotations.map((a) => (a.classId === id ? { ...a, classId: target } : a));
      rec.tags = [...new Set(rec.tags.map((t) => (t === id ? target : t)).filter((t) => t != null))];
      rec.updatedAt = now();
      await this.saveRecord(pid, rec);
      touched++;
    }
    p.classes = p.classes.filter((c) => c.id !== id);
    await this.saveProject(p);
    this.emit("project", { projectId: pid });
    return { imagesChanged: touched };
  }

  // ---------------------------------------------------------------- records

  async recordsOf(pid) {
    this.project(pid);
    let map = this.records.get(pid);
    if (map) return map;
    map = new Map();
    const dir = this.dir(pid, "records");
    await fsp.mkdir(dir, { recursive: true });
    const files = (await fsp.readdir(dir)).filter((f) => f.endsWith(".json"));
    await Promise.all(
      files.map(async (f) => {
        const r = await readJson(path.join(dir, f), null);
        if (r && r.id) map.set(r.id, normalizeRecord(r));
      }),
    );
    this.records.set(pid, map);
    return map;
  }

  async reloadRecord(pid, iid) {
    const map = await this.recordsOf(pid);
    const r = await readJson(this.dir(pid, "records", `${iid}.json`), null);
    if (r) map.set(iid, normalizeRecord(r));
    else map.delete(iid);
    this.emit("image", { projectId: pid, imageId: iid });
    return r;
  }

  async saveRecord(pid, rec) {
    (await this.recordsOf(pid)).set(rec.id, rec);
    await writeJson(this.dir(pid, "records", `${rec.id}.json`), rec);
  }

  async getImage(pid, iid, { includeDeleted = false } = {}) {
    const rec = (await this.recordsOf(pid)).get(iid);
    if (!rec || (rec.deletedAt && !includeDeleted)) throw notFound(`image ${iid}`);
    return rec;
  }

  imageFile(pid, rec) {
    return this.dir(pid, "images", rec.fileName);
  }

  /**
   * Lists images. Filters: status, split, assignee, classId (has an annotation/tag of that class), search (file
   * name), batch, empty (no annotations). Sorted by upload order unless `sort` says otherwise.
   */
  async listImages(pid, f = {}) {
    let list = [...(await this.recordsOf(pid)).values()].filter((r) => !r.deletedAt);
    const statuses = f.status ? String(f.status).split(",") : null;
    if (statuses) list = list.filter((r) => statuses.includes(r.status));
    if (f.split) list = list.filter((r) => (f.split === "none" ? !r.split : r.split === f.split));
    if (f.assignee) list = list.filter((r) => (f.assignee === "none" ? !r.assignee : r.assignee === f.assignee));
    if (f.batch) list = list.filter((r) => r.batch === f.batch);
    if (f.classId != null && f.classId !== "") {
      const id = Number(f.classId);
      list = list.filter((r) => r.annotations.some((a) => a.classId === id) || r.tags.includes(id));
    }
    if (f.empty === true || f.empty === "true") list = list.filter((r) => !r.annotations.length && !r.tags.length);
    if (f.search) {
      const q = String(f.search).toLowerCase();
      list = list.filter((r) => r.originalName.toLowerCase().includes(q) || r.id.toLowerCase() === q);
    }
    const sort = f.sort || "uploaded";
    const key = {
      uploaded: (r) => r.createdAt + r.originalName,
      name: (r) => r.originalName,
      updated: (r) => r.updatedAt,
    }[sort] || ((r) => r.createdAt);
    list.sort((a, b) => key(a).localeCompare(key(b)));
    if (f.desc === true || f.desc === "true") list.reverse();
    const total = list.length;
    const offset = Number(f.offset) || 0;
    const limit = f.limit == null ? total : Number(f.limit);
    return { total, images: list.slice(offset, offset + limit).map(summary) };
  }

  /** Ids of all images matching a filter, in list order (used by the editor's next/previous). */
  async imageIds(pid, f = {}) {
    const { images } = await this.listImages(pid, { ...f, limit: undefined, offset: 0 });
    return images.map((i) => i.id);
  }

  /**
   * Adds one image. `source` is a file path or a Buffer. Annotations may be passed along (import).
   * With `dedupe` an identical file already in the project is not added again.
   */
  async addImage(pid, source, opts = {}) {
    const p = this.project(pid);
    const map = await this.recordsOf(pid);
    let buf = Buffer.isBuffer(source) ? source : await fsp.readFile(source);
    const hash = hashBuffer(buf);
    if (opts.dedupe !== false) {
      for (const r of map.values()) if (r.hash === hash && !r.deletedAt) return { duplicate: true, record: r };
    }
    let meta;
    try {
      meta = await sharp(buf).metadata();
    } catch {
      throw badRequest(`${opts.originalName || "file"} is not an image this tool can read`);
    }
    let ext = KEEP_FORMATS[meta.format];
    let { width, height } = meta;
    if (meta.orientation && meta.orientation > 1) {
      // bake EXIF rotation into the pixels so every program sees the same image as the annotations
      const out = await sharp(buf).rotate().toBuffer({ resolveWithObject: true });
      buf = out.data;
      ({ width, height } = out.info);
    }
    if (!ext || meta.pages > 1) {
      buf = await sharp(buf).png().toBuffer();
      ext = ".png";
    }
    const id = newId(12);
    const originalName = path.basename(opts.originalName || (typeof source === "string" ? source : `${id}${ext}`));
    const t = now();
    const rec = normalizeRecord({
      id,
      fileName: `${id}${ext}`,
      originalName,
      width,
      height,
      size: buf.length,
      hash,
      batch: opts.batch || null,
      split: opts.split || null,
      status: "unannotated",
      assignee: null,
      annotations: [],
      tags: [],
      createdAt: t,
      updatedAt: t,
      updatedBy: opts.user || null,
    });
    if (opts.annotations?.length || opts.tags?.length) {
      rec.annotations = normalizeAnnotations(p, rec, opts.annotations || []);
      rec.tags = normalizeTags(p, opts.tags || []);
      rec.status = "annotated";
    }
    // e.g. an imported image whose label file is empty: annotated, with nothing in it
    if (opts.status) rec.status = opts.status;
    await writeFileAtomic(this.imageFile(pid, rec), buf);
    await this.saveRecord(pid, rec);
    this.emit("image", { projectId: pid, imageId: id, added: true });
    return { duplicate: false, record: rec };
  }

  /** Updates annotations, tags, status, assignee or split of one image. */
  async updateImage(pid, iid, patch, { user } = {}) {
    const p = this.project(pid);
    const rec = await this.getImage(pid, iid);
    if (patch.baseUpdatedAt && patch.baseUpdatedAt !== rec.updatedAt && !patch.force) {
      const err = badRequest("image was changed by someone else; reload it");
      err.status = 409;
      throw err;
    }
    if (patch.annotations !== undefined) rec.annotations = normalizeAnnotations(p, rec, patch.annotations);
    if (patch.tags !== undefined) rec.tags = normalizeTags(p, patch.tags);
    if (patch.split !== undefined) {
      if (patch.split !== null && !SPLITS.includes(patch.split)) throw badRequest(`split must be ${SPLITS.join("/")}`);
      rec.split = patch.split;
    }
    if (patch.assignee !== undefined) rec.assignee = patch.assignee || null;
    if (patch.status !== undefined) {
      if (!STATUSES.includes(patch.status)) throw badRequest(`status must be one of ${STATUSES.join(", ")}`);
      rec.status = patch.status;
    } else if (patch.annotations !== undefined || patch.tags !== undefined) {
      const has = rec.annotations.length > 0 || rec.tags.length > 0;
      if (has && rec.status === "unannotated") rec.status = "annotated";
      if (!has && rec.status === "annotated") rec.status = "unannotated";
    }
    if (patch.comment) {
      rec.comments = [...(rec.comments || []), { by: user || "local", at: now(), text: String(patch.comment) }];
    }
    rec.updatedAt = now();
    rec.updatedBy = user || null;
    await this.saveRecord(pid, rec);
    this.emit("image", { projectId: pid, imageId: iid });
    return rec;
  }

  /** Soft delete: the record stays (with deletedAt) so team sync can spread the deletion. */
  async deleteImage(pid, iid, { user } = {}) {
    const rec = await this.getImage(pid, iid);
    rec.deletedAt = now();
    rec.updatedAt = rec.deletedAt;
    rec.updatedBy = user || null;
    await this.saveRecord(pid, rec);
    this.emit("image", { projectId: pid, imageId: iid, deleted: true });
    return { deleted: true };
  }

  /**
   * Replaces the image pixels (after rotate/resize/crop) together with the moved annotations.
   * The previous file and record are kept under history/ so the change can be undone.
   */
  async replaceImage(pid, iid, { buffer, ext, width, height, annotations, matrix }, { user } = {}) {
    const rec = await this.getImage(pid, iid);
    const hdir = this.dir(pid, "history", iid);
    const stamp = String(Date.now()).padStart(15, "0");
    await fsp.mkdir(hdir, { recursive: true });
    await fsp.copyFile(this.imageFile(pid, rec), path.join(hdir, `${stamp}${path.extname(rec.fileName)}`));
    const snapshot = { ...rec, annotations: [...rec.annotations] };
    const old = this.imageFile(pid, rec);
    rec.fileName = `${iid}${ext}`;
    await writeFileAtomic(this.imageFile(pid, rec), buffer);
    if (old !== this.imageFile(pid, rec)) await fsp.rm(old, { force: true });
    Object.assign(rec, { width, height, annotations, size: buffer.length, hash: hashBuffer(buffer) });
    rec.updatedAt = now();
    rec.updatedBy = user || null;
    // what undo needs to map annotations drawn after this edit back onto the old pixels
    snapshot._undo = { matrix: matrix || null, after: annotations };
    await writeJson(path.join(hdir, `${stamp}.json`), snapshot);
    await this.saveRecord(pid, rec);
    await this.dropThumb(pid, iid);
    this.emit("image", { projectId: pid, imageId: iid, replaced: true });
    return rec;
  }

  async historyCount(pid, iid) {
    try {
      return (await fsp.readdir(this.dir(pid, "history", iid))).filter((f) => f.endsWith(".json")).length;
    } catch {
      return 0;
    }
  }

  /**
   * Restores the pixels of the newest history snapshot of an image. Annotations that were not touched since the edit
   * get their exact old geometry back; annotations added or changed after the edit are mapped back through the
   * inverse of the edit, and annotations the edit had removed (crop) come back. Status, tags, split and comments
   * stay as they are now.
   */
  async undoImageEdit(pid, iid, { user } = {}) {
    const hdir = this.dir(pid, "history", iid);
    const snaps = exists(hdir) ? (await fsp.readdir(hdir)).filter((f) => f.endsWith(".json")).sort(byStamp) : [];
    if (!snaps.length) throw badRequest("nothing to undo for this image");
    const stamp = snaps.at(-1).slice(0, -5);
    const { _undo: meta, ...prev } = await readJson(path.join(hdir, `${stamp}.json`));
    const cur = await this.getImage(pid, iid);
    const imgFile = (await fsp.readdir(hdir)).find((f) => f.startsWith(stamp + ".") && !f.endsWith(".json"));
    const buf = await fsp.readFile(path.join(hdir, imgFile));
    if (cur.fileName !== prev.fileName) await fsp.rm(this.imageFile(pid, cur), { force: true });
    await writeFileAtomic(this.dir(pid, "images", prev.fileName), buf);
    const annotations = meta?.matrix ? restoreAnnotations(prev, cur.annotations, meta) : prev.annotations;
    const rec = normalizeRecord({
      ...cur,
      fileName: prev.fileName,
      width: prev.width,
      height: prev.height,
      size: prev.size,
      hash: prev.hash,
      annotations,
      updatedAt: now(),
      updatedBy: user || cur.updatedBy || null,
    });
    await this.saveRecord(pid, rec);
    await fsp.rm(path.join(hdir, `${stamp}.json`));
    await fsp.rm(path.join(hdir, imgFile));
    await this.dropThumb(pid, iid);
    this.emit("image", { projectId: pid, imageId: iid, replaced: true });
    return rec;
  }

  // ---------------------------------------------------------------- thumbnails

  thumbFile(pid, iid) {
    return this.dir(pid, "cache", "thumbs", `${iid}.jpg`);
  }

  async thumbnail(pid, iid) {
    const rec = await this.getImage(pid, iid, { includeDeleted: true });
    const file = this.thumbFile(pid, iid);
    if (!exists(file)) {
      const buf = await sharp(this.imageFile(pid, rec))
        .resize(320, 320, { fit: "inside", withoutEnlargement: true })
        .jpeg({ quality: 78 })
        .toBuffer();
      await writeFileAtomic(file, buf);
    }
    return file;
  }

  async dropThumb(pid, iid) {
    await fsp.rm(this.thumbFile(pid, iid), { force: true });
  }

  // ---------------------------------------------------------------- stats

  async stats(pid) {
    const p = this.project(pid);
    const recs = [...(await this.recordsOf(pid)).values()].filter((r) => !r.deletedAt);
    const byStatus = Object.fromEntries(STATUSES.map((s) => [s, 0]));
    const bySplit = { train: 0, valid: 0, test: 0, none: 0 };
    const byClass = Object.fromEntries(p.classes.map((c) => [c.id, { annotations: 0, images: 0 }]));
    let annotations = 0;
    for (const r of recs) {
      byStatus[r.status] = (byStatus[r.status] || 0) + 1;
      bySplit[r.split || "none"]++;
      annotations += r.annotations.length;
      const seen = new Set();
      for (const a of r.annotations) {
        if (!byClass[a.classId]) continue;
        byClass[a.classId].annotations++;
        seen.add(a.classId);
      }
      for (const t of r.tags) if (byClass[t]) seen.add(t);
      for (const id of seen) byClass[id].images++;
    }
    return { images: recs.length, annotations, byStatus, bySplit, byClass };
  }
}

// -------------------------------------------------------------------- helpers

// history snapshots are named by time; old ones have shorter (unpadded) names
const byStamp = (a, b) => Number(a.slice(0, -5)) - Number(b.slice(0, -5));

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** Annotations for an undone image edit (see Store.undoImageEdit). */
function restoreAnnotations(prev, current, { matrix, after }) {
  const before = new Map(prev.annotations.map((a) => [a.id, a]));
  const afterById = new Map((after || []).map((a) => [a.id, a]));
  const inv = invertMatrix(matrix);
  const out = [];
  const seen = new Set();
  for (const a of current) {
    seen.add(a.id);
    const untouched = before.has(a.id) && afterById.has(a.id) && same(afterById.get(a.id), a);
    if (untouched) out.push(before.get(a.id));
    else if (inv) {
      const t = transformAnnotation(a, inv, prev.width, prev.height, 0);
      if (t) out.push(t);
    }
  }
  // removed by the edit itself (e.g. outside a crop): bring them back; deleted by the user afterwards: keep deleted
  for (const a of prev.annotations) if (!seen.has(a.id) && !afterById.has(a.id)) out.push(a);
  return out;
}

function addClassTo(project, spec) {
  const name = String(spec.name || "").trim();
  if (!name) throw badRequest("class name is required");
  if (findClass(project, name)) throw badRequest(`class "${name}" already exists`);
  const taken = (id) => project.classes.some((c) => c.id === id);
  let id;
  if (spec.id != null && !taken(Number(spec.id))) id = Number(spec.id);
  else if (project.drive?.folderId) {
    // shared project: random ids, so classes added offline by two teammates never get the same id
    do id = 1000 + Math.floor(Math.random() * 1e9); while (taken(id));
  } else id = project.classes.reduce((m, c) => Math.max(m, c.id + 1), 0);
  const c = { id, name, color: spec.color || CLASS_COLORS[project.classes.length % CLASS_COLORS.length] };
  project.classes.push(c); // array order = export order (YOLO index 0, 1, ...)
  return c;
}

export function findClass(project, name) {
  const n = String(name || "").trim().toLowerCase();
  return project.classes.find((c) => c.name.toLowerCase() === n) || null;
}

function normalizeRecord(r) {
  return {
    split: null,
    status: "unannotated",
    assignee: null,
    batch: null,
    deletedAt: null,
    ...r,
    annotations: Array.isArray(r.annotations) ? r.annotations : [],
    tags: Array.isArray(r.tags) ? r.tags : [],
  };
}

const r2 = (v) => Math.round(v * 100) / 100;

/**
 * Validates annotations sent by a client: known class, numeric geometry inside the image, an id on each.
 * A class may be given by `classId` or by `className` (resolved against the project's classes).
 */
export function normalizeAnnotations(project, rec, list) {
  if (!Array.isArray(list)) throw badRequest("annotations must be a list");
  const W = rec.width;
  const H = rec.height;
  const clampX = (v) => Math.min(W, Math.max(0, Number(v)));
  const clampY = (v) => Math.min(H, Math.max(0, Number(v)));
  return list.map((a, i) => {
    let classId = a.classId;
    if (classId == null && a.className == null) throw badRequest(`annotation ${i}: classId or className is required`);
    if (classId == null && a.className != null) {
      const c = findClass(project, a.className);
      if (!c) throw badRequest(`annotation ${i}: unknown class "${a.className}"`);
      classId = c.id;
    }
    classId = Number(classId);
    if (!project.classes.some((c) => c.id === classId)) throw badRequest(`annotation ${i}: unknown class id ${a.classId}`);
    const base = { id: a.id || newId(8), classId };
    if (a.confidence != null) base.confidence = r2(Number(a.confidence) * 100) / 100;
    if (a.source) base.source = String(a.source);
    if (a.type === "polygon" || (a.points && !a.bbox)) {
      if (!Array.isArray(a.points) || a.points.length < 3) throw badRequest(`annotation ${i}: a polygon needs 3+ points`);
      const points = a.points.map((p) => [r2(clampX(p[0])), r2(clampY(p[1]))]);
      if (points.some((p) => p.some(Number.isNaN))) throw badRequest(`annotation ${i}: bad point`);
      return { ...base, type: "polygon", points };
    }
    const b = a.bbox;
    if (!b) throw badRequest(`annotation ${i}: bbox {x, y, w, h} or points are required`);
    const x1 = clampX(b.x);
    const y1 = clampY(b.y);
    const x2 = clampX(Number(b.x) + Number(b.w));
    const y2 = clampY(Number(b.y) + Number(b.h));
    if ([x1, y1, x2, y2].some(Number.isNaN)) throw badRequest(`annotation ${i}: bad bbox`);
    if (x2 - x1 < 0.5 || y2 - y1 < 0.5) throw badRequest(`annotation ${i}: box is empty or outside the image`);
    return { ...base, type: "bbox", bbox: { x: r2(x1), y: r2(y1), w: r2(x2 - x1), h: r2(y2 - y1) } };
  });
}

function normalizeTags(project, tags) {
  if (!Array.isArray(tags)) throw badRequest("tags must be a list of class ids or names");
  const ids = tags.map((t) => {
    const c = typeof t === "number" ? project.classes.find((k) => k.id === t) : findClass(project, t) ||
      project.classes.find((k) => k.id === Number(t));
    if (!c) throw badRequest(`unknown class ${t}`);
    return c.id;
  });
  const uniq = [...new Set(ids)];
  return project.multiLabel ? uniq : uniq.slice(-1);
}

export function summary(r) {
  const { annotations, comments, ...rest } = r;
  const classIds = [...new Set(annotations.map((a) => a.classId))];
  return { ...rest, annotationCount: annotations.length, classIds, commentCount: comments?.length || 0 };
}

export { safeFileName };
