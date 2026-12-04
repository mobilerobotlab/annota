import path from "node:path";
import { annotationBox, bboxCorners, polygonArea } from "../geometry.js";

/**
 * Exporters. Each writes a dataset (a generated version) through a writer (zip or folder).
 *
 * dataset = { name, projectType, multiLabel, classes: [{id, name}], items: [{ file, split, width, height,
 *             annotations, tags, abs }] }   where `abs` is the image path on disk and `file` is "<split>/<name>".
 *
 * Class ids inside the tool may have gaps (deleted classes); exports always number classes 0..n-1 (COCO: 1..n)
 * in the order of `classes`.
 */
export const EXPORT_FORMATS = {
  yolo: { label: "YOLO (txt, boxes)", types: ["detection", "segmentation"] },
  "yolo-seg": { label: "YOLO segmentation (txt, polygons)", types: ["segmentation", "detection"] },
  coco: { label: "COCO JSON", types: ["detection", "segmentation"] },
  voc: { label: "Pascal VOC XML", types: ["detection", "segmentation"] },
  folders: { label: "Folder per class", types: ["classification"] },
  csv: { label: "CSV", types: ["detection", "segmentation", "classification"] },
};

const SPLIT_NAMES = ["train", "valid", "test"];
const f6 = (v) => (Math.round(v * 1e6) / 1e6).toString();

function indexer(classes) {
  const map = new Map(classes.map((c, i) => [c.id, i]));
  return (id) => map.get(id);
}

const baseName = (file) => path.posix.basename(file);
const stem = (file) => baseName(file).replace(/\.[^.]+$/, "");

export async function exportDataset(ds, format, writer) {
  const fn = { yolo: yolo(false), "yolo-seg": yolo(true), coco, voc, folders, csv }[format];
  if (!fn) throw new Error(`unknown export format "${format}"`);
  await fn(ds, writer);
  writer.addBuffer("README.dataset.txt", readme(ds, format));
  await writer.finish();
}

function readme(ds, format) {
  const counts = SPLIT_NAMES.map((s) => `${s}: ${ds.items.filter((i) => i.split === s).length}`).join(", ");
  return [
    `${ds.name}`,
    `Exported by Annota on ${new Date().toISOString()}`,
    `Format: ${EXPORT_FORMATS[format].label}`,
    `Images: ${ds.items.length} (${counts})`,
    `Classes: ${ds.classes.map((c) => c.name).join(", ")}`,
    "",
  ].join("\n");
}

const yolo = (seg) => async (ds, w) => {
  const idx = indexer(ds.classes);
  for (const it of ds.items) {
    w.addFile(`${it.split}/images/${baseName(it.file)}`, it.abs);
    const lines = [];
    for (const a of it.annotations) {
      const c = idx(a.classId);
      if (c == null) continue;
      if (seg) {
        const pts = a.type === "polygon" ? a.points : bboxCorners(a.bbox);
        lines.push([c, ...pts.flatMap(([x, y]) => [f6(x / it.width), f6(y / it.height)])].join(" "));
      } else {
        const b = annotationBox(a);
        lines.push(
          [c, f6((b.x + b.w / 2) / it.width), f6((b.y + b.h / 2) / it.height), f6(b.w / it.width), f6(b.h / it.height)].join(" "),
        );
      }
    }
    w.addBuffer(`${it.split}/labels/${stem(it.file)}.txt`, lines.join("\n") + (lines.length ? "\n" : ""));
  }
  const present = SPLIT_NAMES.filter((s) => ds.items.some((i) => i.split === s));
  const yaml = [
    "# YOLO dataset - paths are relative to this file",
    "path: .",
    ...present.map((s) => `${s === "valid" ? "val" : s}: ${s}/images`),
    "",
    `nc: ${ds.classes.length}`,
    `names: [${ds.classes.map((c) => JSON.stringify(c.name)).join(", ")}]`,
    "",
  ].join("\n");
  w.addBuffer("data.yaml", yaml);
};

async function coco(ds, w) {
  const idx = indexer(ds.classes);
  const categories = ds.classes.map((c, i) => ({ id: i + 1, name: c.name, supercategory: "none" }));
  for (const split of SPLIT_NAMES) {
    const items = ds.items.filter((i) => i.split === split);
    if (!items.length) continue;
    const images = [];
    const annotations = [];
    items.forEach((it, k) => {
      const imageId = k + 1;
      images.push({ id: imageId, file_name: baseName(it.file), width: it.width, height: it.height });
      w.addFile(`${split}/${baseName(it.file)}`, it.abs);
      for (const a of it.annotations) {
        const c = idx(a.classId);
        if (c == null) continue;
        const b = annotationBox(a);
        const segmentation = a.type === "polygon" ? [a.points.flat().map((v) => Math.round(v * 100) / 100)] : [];
        annotations.push({
          id: annotations.length + 1,
          image_id: imageId,
          category_id: c + 1,
          bbox: [b.x, b.y, b.w, b.h].map((v) => Math.round(v * 100) / 100),
          area: Math.round((a.type === "polygon" ? polygonArea(a.points) : b.w * b.h) * 100) / 100,
          segmentation,
          iscrowd: 0,
        });
      }
    });
    const doc = {
      info: { description: ds.name, date_created: new Date().toISOString() },
      licenses: [],
      categories,
      images,
      annotations,
    };
    w.addBuffer(`${split}/_annotations.coco.json`, JSON.stringify(doc));
  }
}

const xmlEsc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c]);

async function voc(ds, w) {
  const name = (id) => ds.classes.find((c) => c.id === id)?.name;
  for (const it of ds.items) {
    const file = baseName(it.file);
    w.addFile(`${it.split}/${file}`, it.abs);
    const objects = it.annotations
      .filter((a) => name(a.classId))
      .map((a) => {
        const b = annotationBox(a);
        return [
          "  <object>",
          `    <name>${xmlEsc(name(a.classId))}</name>`,
          "    <pose>Unspecified</pose>",
          "    <truncated>0</truncated>",
          "    <difficult>0</difficult>",
          "    <bndbox>",
          `      <xmin>${Math.round(b.x)}</xmin>`,
          `      <ymin>${Math.round(b.y)}</ymin>`,
          `      <xmax>${Math.round(b.x + b.w)}</xmax>`,
          `      <ymax>${Math.round(b.y + b.h)}</ymax>`,
          "    </bndbox>",
          "  </object>",
        ].join("\n");
      });
    const xml = [
      "<annotation>",
      `  <folder>${it.split}</folder>`,
      `  <filename>${xmlEsc(file)}</filename>`,
      `  <size><width>${it.width}</width><height>${it.height}</height><depth>3</depth></size>`,
      "  <segmented>0</segmented>",
      ...objects,
      "</annotation>",
      "",
    ].join("\n");
    w.addBuffer(`${it.split}/${stem(it.file)}.xml`, xml);
  }
}

async function folders(ds, w) {
  const name = (id) => ds.classes.find((c) => c.id === id)?.name;
  for (const it of ds.items) {
    const tag = it.tags.map(name).find(Boolean);
    w.addFile(`${it.split}/${tag ? safeDir(tag) : "_unlabeled"}/${baseName(it.file)}`, it.abs);
  }
  await csv(ds, w);
}

const safeDir = (s) => s.replace(/[\\/:*?"<>|]+/g, "_");

async function csv(ds, w) {
  const name = (id) => ds.classes.find((c) => c.id === id)?.name ?? "";
  const q = (s) => (/[",\n]/.test(String(s)) ? `"${String(s).replace(/"/g, '""')}"` : String(s));
  if (ds.projectType === "classification") {
    const rows = [["split", "filename", ...ds.classes.map((c) => c.name)].map(q).join(",")];
    for (const it of ds.items) {
      rows.push([it.split, baseName(it.file), ...ds.classes.map((c) => (it.tags.includes(c.id) ? 1 : 0))].map(q).join(","));
    }
    w.addBuffer("_classes.csv", rows.join("\n") + "\n");
    return;
  }
  const rows = [["split", "filename", "width", "height", "class", "xmin", "ymin", "xmax", "ymax"].join(",")];
  for (const it of ds.items) {
    w.addFile(`${it.split}/${baseName(it.file)}`, it.abs);
    for (const a of it.annotations) {
      const b = annotationBox(a);
      rows.push(
        [it.split, baseName(it.file), it.width, it.height, name(a.classId), b.x, b.y, b.x + b.w, b.y + b.h]
          .map((v) => (typeof v === "number" ? Math.round(v * 100) / 100 : v))
          .map(q)
          .join(","),
      );
    }
  }
  w.addBuffer("_annotations.csv", rows.join("\n") + "\n");
}
