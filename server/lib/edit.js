import { transformAnnotations } from "./geometry.js";
import { applyGeometry, encode, formatOfExt } from "./imageops.js";
import path from "node:path";

/**
 * In-place image editing (rotate, flip, crop, resize, pad) that keeps annotations aligned with the pixels.
 * With `dryRun` nothing is written; the result tells how many annotations would be kept or dropped.
 */
export async function editImage(store, pid, iid, { ops, minVisibility = 0.3, background = "#000000", dryRun = false }, user) {
  const rec = await store.getImage(pid, iid);
  const { raw, plan } = await applyGeometry(store.imageFile(pid, rec), ops, { background });
  const { annotations, dropped } = transformAnnotations(rec.annotations, plan.matrix, plan.width, plan.height, minVisibility);
  const summary = { width: plan.width, height: plan.height, kept: annotations.length, dropped };
  if (dryRun) return summary;
  const ext = path.extname(rec.fileName).toLowerCase();
  const fmt = formatOfExt(ext);
  const buffer = await encode(raw, fmt, 95);
  const outExt = fmt === "jpeg" ? ".jpg" : `.${fmt}`;
  const updated = await store.replaceImage(
    pid,
    iid,
    { buffer, ext: outExt, width: plan.width, height: plan.height, annotations, matrix: plan.matrix },
    { user },
  );
  return { ...summary, image: updated };
}
