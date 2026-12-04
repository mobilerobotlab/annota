import fsp from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { boundsOf } from "../geometry.js";
import { isImageFile, walk } from "../util.js";

/**
 * Reads an annotated dataset from a folder. Supported layouts:
 *   - YOLO (txt labels next to images or in a sibling "labels" folder; data.yaml / classes.txt / obj.names for names)
 *   - COCO JSON (any *.json with "images" and "annotations")
 *   - Pascal VOC XML
 *   - folder per class (classification)
 *   - plain images without annotations
 *
 * Returns { format, classNames, items: [{ abs, rel, split, annotations, tags }] } where annotations carry a
 * `className` and either pixel or normalized (`normalized: true`) coordinates.
 */
export async function readDataset(root, { format = "auto", classification = false, defaultNames = null } = {}) {
  const files = await walk(root);
  const images = files.filter(isImageFile);
  if (!images.length) throw new Error(`no images found in ${root}`);
  const jsons = files.filter((f) => f.toLowerCase().endsWith(".json"));
  const xmls = files.filter((f) => f.toLowerCase().endsWith(".xml"));
  const txts = files.filter((f) => f.toLowerCase().endsWith(".txt"));

  if (format === "auto") {
    if (classification) format = "folders";
    else if (await findCocoFiles(root, jsons).then((l) => l.length)) format = "coco";
    else if (xmls.length) format = "voc";
    else if (txts.some((t) => !/(^|\/)(classes|obj\.names|readme.*)\.txt$/i.test(t))) format = "yolo";
    else format = "images";
  }
  const res = { format, classNames: [], items: [] };
  if (format === "coco") return readCoco(root, images, jsons, res);
  if (format === "voc") return readVoc(root, images, xmls, res);
  if (format === "yolo") return readYolo(root, files, images, res, defaultNames);
  if (format === "folders") return readFolders(images, root, res);
  res.items = images.map((rel) => ({ abs: path.join(root, rel), rel, split: splitOf(rel), annotations: [], tags: [] }));
  return res;
}

export function splitOf(rel) {
  for (const seg of rel.toLowerCase().split("/").slice(0, -1).reverse()) {
    if (["train", "training"].includes(seg)) return "train";
    if (["valid", "val", "validation"].includes(seg)) return "valid";
    if (["test", "testing"].includes(seg)) return "test";
  }
  return null;
}

// ------------------------------------------------------------------ YOLO

/** Very small YAML reader for the `names:` key of a YOLO data.yaml (inline list, block list or index map). */
export function parseYoloNames(text) {
  const lines = text.split(/\r?\n/);
  const i = lines.findIndex((l) => /^names\s*:/.test(l));
  if (i < 0) return null;
  const rest = lines[i].replace(/^names\s*:\s*/, "").trim();
  const unq = (s) => s.trim().replace(/^['"]|['"]$/g, "");
  if (rest.startsWith("[")) {
    let s = rest;
    for (let j = i + 1; !s.includes("]") && j < lines.length; j++) s += lines[j];
    return s
      .slice(s.indexOf("[") + 1, s.lastIndexOf("]"))
      .split(",")
      .map(unq)
      .filter(Boolean);
  }
  if (rest.startsWith("{")) {
    const out = [];
    for (const part of rest.replace(/[{}]/g, "").split(",")) {
      const [k, v] = part.split(":");
      if (v !== undefined) out[Number(k)] = unq(v);
    }
    return out;
  }
  const out = [];
  for (let j = i + 1; j < lines.length; j++) {
    const l = lines[j];
    if (!/^\s+/.test(l) || !l.trim()) {
      if (l.trim()) break;
      continue;
    }
    const m = l.trim().match(/^-\s*(.+)$/) || null;
    if (m) out.push(unq(m[1]));
    else {
      const kv = l.trim().match(/^(\d+)\s*:\s*(.+)$/);
      if (kv) out[Number(kv[1])] = unq(kv[2]);
    }
  }
  return out;
}

async function namesIn(dir, files) {
  for (const f of files) {
    if (/\.ya?ml$/i.test(f)) {
      const n = parseYoloNames(await fsp.readFile(path.join(dir, f), "utf8"));
      if (n?.length) return n;
    }
  }
  const nf = files.find((f) => /(^|\/)(classes\.txt|obj\.names|_darknet\.labels)$/i.test(f));
  if (nf) return (await fsp.readFile(path.join(dir, nf), "utf8")).split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  return null;
}

/**
 * YOLO class names: data.yaml / classes.txt in the folder, else in up to three parent folders (a split folder such
 * as "valid" is often imported on its own), else the project's own class order.
 */
async function readYolo(root, files, images, res, defaultNames) {
  let names = await namesIn(root, files);
  for (let dir = path.dirname(root), k = 0; !names && k < 3 && dir !== path.dirname(dir); dir = path.dirname(dir), k++) {
    const here = await fsp.readdir(dir, { withFileTypes: true }).catch(() => []);
    names = await namesIn(dir, here.filter((e) => e.isFile()).map((e) => e.name));
  }
  if (!names && defaultNames?.length) names = defaultNames;
  const fileSet = new Set(files);
  const used = new Set();
  for (const rel of images) {
    const noExt = rel.replace(/\.[^.]+$/, "");
    const candidates = [`${noExt}.txt`];
    const parts = noExt.split("/");
    const k = parts.lastIndexOf("images");
    if (k >= 0) candidates.unshift([...parts.slice(0, k), "labels", ...parts.slice(k + 1)].join("/") + ".txt");
    const label = candidates.find((c) => fileSet.has(c));
    const annotations = [];
    if (label) {
      for (const line of (await fsp.readFile(path.join(root, label), "utf8")).split(/\r?\n/)) {
        const v = line.trim().split(/\s+/).map(Number);
        if (v.length < 5 || v.some(Number.isNaN)) continue;
        const cls = v[0];
        used.add(cls);
        const className = names?.[cls] ?? `class_${cls}`;
        if (v.length === 5) {
          const [, cx, cy, w, h] = v;
          annotations.push({ className, type: "bbox", normalized: true, bbox: { x: cx - w / 2, y: cy - h / 2, w, h } });
        } else if (v.length >= 7) {
          const pts = [];
          for (let j = 1; j + 1 < v.length; j += 2) pts.push([v[j], v[j + 1]]);
          annotations.push({ className, type: "polygon", normalized: true, points: pts });
        }
      }
    }
    res.items.push({ abs: path.join(root, rel), rel, split: splitOf(rel), annotations, tags: [], labelled: !!label });
  }
  res.classNames = names ? names.filter((n) => n != null) : [...used].sort((a, b) => a - b).map((c) => `class_${c}`);
  return res;
}

// ------------------------------------------------------------------ COCO

async function findCocoFiles(root, jsons) {
  const out = [];
  for (const j of jsons) {
    const stat = await fsp.stat(path.join(root, j));
    if (stat.size > 1024 ** 3) continue;
    const head = (await fsp.readFile(path.join(root, j), "utf8")).slice(0, 2_000_000);
    if (head.includes('"images"') && head.includes('"annotations"')) out.push(j);
  }
  return out;
}

async function readCoco(root, images, jsons, res) {
  const byBase = new Map(images.map((rel) => [path.posix.basename(rel), rel]));
  const imageSet = new Set(images);
  const seenImages = new Set();
  const names = new Set();
  for (const j of await findCocoFiles(root, jsons)) {
    const doc = JSON.parse(await fsp.readFile(path.join(root, j), "utf8"));
    const cats = new Map((doc.categories || []).map((c) => [c.id, c.name]));
    for (const c of cats.values()) names.add(c);
    const anns = new Map();
    for (const a of doc.annotations || []) {
      if (!anns.has(a.image_id)) anns.set(a.image_id, []);
      anns.get(a.image_id).push(a);
    }
    const dir = path.posix.dirname(j);
    for (const im of doc.images || []) {
      const direct = path.posix.normalize(dir === "." ? im.file_name : `${dir}/${im.file_name}`);
      const rel = imageSet.has(direct) ? direct : byBase.get(path.posix.basename(im.file_name));
      if (!rel || seenImages.has(rel)) continue;
      seenImages.add(rel);
      const annotations = [];
      for (const a of anns.get(im.id) || []) {
        const className = cats.get(a.category_id) ?? `class_${a.category_id}`;
        const polys = Array.isArray(a.segmentation) ? a.segmentation.filter((s) => Array.isArray(s) && s.length >= 6) : [];
        if (polys.length) {
          for (const s of polys) {
            const pts = [];
            for (let k = 0; k + 1 < s.length; k += 2) pts.push([s[k], s[k + 1]]);
            annotations.push({ className, type: "polygon", points: pts });
          }
        } else if (Array.isArray(a.bbox) && a.bbox.length === 4) {
          const [x, y, w, h] = a.bbox;
          annotations.push({ className, type: "bbox", bbox: { x, y, w, h } });
        }
      }
      res.items.push({ abs: path.join(root, rel), rel, split: splitOf(rel) || splitOf(j), annotations, tags: [], labelled: true });
    }
  }
  // images that no JSON mentions are still imported, without annotations
  for (const rel of images) {
    if (!seenImages.has(rel)) res.items.push({ abs: path.join(root, rel), rel, split: splitOf(rel), annotations: [], tags: [] });
  }
  res.classNames = [...names];
  return res;
}

// ------------------------------------------------------------------ Pascal VOC

const tag = (xml, name) => xml.match(new RegExp(`<${name}>\\s*([^<]*?)\\s*</${name}>`))?.[1];
const unxml = (s) =>
  s?.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");

async function readVoc(root, images, xmls, res) {
  const byStem = new Map();
  for (const x of xmls) byStem.set(x.replace(/\.xml$/i, ""), x);
  const xmlByBase = new Map(xmls.map((x) => [path.posix.basename(x).replace(/\.xml$/i, ""), x]));
  const names = new Set();
  for (const rel of images) {
    const st = rel.replace(/\.[^.]+$/, "");
    const x = byStem.get(st) || byStem.get(st.replace(/(^|\/)JPEGImages\//, "$1Annotations/")) ||
      xmlByBase.get(path.posix.basename(st));
    const annotations = [];
    if (x) {
      const xml = await fsp.readFile(path.join(root, x), "utf8");
      for (const obj of xml.match(/<object>[\s\S]*?<\/object>/g) || []) {
        const className = unxml(tag(obj, "name"));
        const box = obj.match(/<bndbox>[\s\S]*?<\/bndbox>/)?.[0];
        if (!className || !box) continue;
        const [x1, y1, x2, y2] = ["xmin", "ymin", "xmax", "ymax"].map((k) => Number(tag(box, k)));
        if ([x1, y1, x2, y2].some(Number.isNaN)) continue;
        names.add(className);
        annotations.push({ className, type: "bbox", bbox: { x: x1, y: y1, w: x2 - x1, h: y2 - y1 } });
      }
    }
    res.items.push({ abs: path.join(root, rel), rel, split: splitOf(rel), annotations, tags: [], labelled: !!x });
  }
  res.classNames = [...names];
  return res;
}

// ------------------------------------------------------------------ classification folders

async function readFolders(images, root, res) {
  const names = new Set();
  for (const rel of images) {
    const parts = rel.split("/").slice(0, -1).filter((p) => !splitOf(`${p}/x`) && p.toLowerCase() !== "images");
    const cls = parts.at(-1);
    if (cls) names.add(cls);
    res.items.push({ abs: path.join(root, rel), rel, split: splitOf(rel), annotations: [], tags: cls ? [cls] : [] });
  }
  res.classNames = [...names];
  return res;
}

// ------------------------------------------------------------------ into a project

/**
 * Imports a dataset folder into a project: creates missing classes, copies images and converts annotations
 * to pixel coordinates. Polygons become boxes in detection projects.
 */
export async function importIntoProject(store, pid, dir, { format = "auto", user, dedupe = true, batch, ctx } = {}) {
  const project = store.project(pid);
  const ds = await readDataset(dir, {
    format,
    classification: project.type === "classification" && format === "auto",
    defaultNames: project.classes.map((c) => c.name),
  });
  const names = new Set(ds.classNames);
  for (const it of ds.items) {
    for (const a of it.annotations) names.add(a.className);
    for (const t of it.tags) names.add(t);
  }
  const missing = [...names].filter((n) => !project.classes.some((c) => c.name.toLowerCase() === String(n).toLowerCase()));
  if (missing.length) await store.addClasses(pid, missing);
  const result = { format: ds.format, found: ds.items.length, added: 0, duplicates: 0, failed: 0, annotations: 0, classesAdded: missing };
  ctx?.progress(0, ds.items.length);
  let i = 0;
  for (const it of ds.items) {
    if (ctx?.cancelled) break;
    try {
      let annotations = it.annotations;
      if (annotations.some((a) => a.normalized)) {
        const meta = await sharp(it.abs).metadata();
        const W = meta.width;
        const H = meta.height;
        annotations = annotations.map((a) =>
          a.normalized
            ? a.type === "polygon"
              ? { ...a, points: a.points.map(([x, y]) => [x * W, y * H]) }
              : { ...a, bbox: { x: a.bbox.x * W, y: a.bbox.y * H, w: a.bbox.w * W, h: a.bbox.h * H } }
            : a,
        );
      }
      if (project.type === "detection") {
        annotations = annotations.map((a) => (a.type === "polygon" ? { className: a.className, type: "bbox", bbox: boundsOf(a.points) } : a));
      }
      if (project.type === "classification") annotations = [];
      annotations = annotations
        .filter((a) => (a.type === "polygon" ? a.points.length >= 3 : a.bbox.w > 0 && a.bbox.h > 0))
        .map(({ normalized, ...a }) => a);
      const { duplicate } = await store.addImage(pid, it.abs, {
        originalName: path.basename(it.rel),
        annotations,
        tags: it.tags,
        split: it.split,
        status: annotations.length || it.tags.length || it.labelled ? "annotated" : undefined,
        batch: batch || null,
        user,
        dedupe,
      });
      if (duplicate) result.duplicates++;
      else {
        result.added++;
        result.annotations += annotations.length;
      }
    } catch (err) {
      result.failed++;
      ctx?.error(`${it.rel}: ${err.message}`);
    }
    ctx?.progress(++i, ds.items.length, it.rel);
  }
  return result;
}
