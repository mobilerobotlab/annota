import fsp from "node:fs/promises";
import path from "node:path";
import { transformAnnotations } from "./geometry.js";
import { applyColor, applyGeometry, encode } from "./imageops.js";
import { SPLITS, STATUSES } from "./store.js";
import { badRequest, hashString, newId, notFound, now, readJson, rng, safeFileName, writeFileAtomic, writeJson } from "./util.js";

/**
 * Dataset versions: a frozen, preprocessed and augmented copy of a project's annotated images, ready to export.
 *
 * Order of operations per output image:
 *   1. geometric augmentation (flip, 90° rotation, free rotation, random crop)   - training images only
 *   2. preprocessing resize (stretch / fit with padding / fill with centre crop / fit inside)
 *   3. colour augmentation (brightness, exposure, saturation, hue, blur, noise, grayscale) - training images only
 *   4. preprocessing grayscale
 * Annotations go through the same geometric steps. Validation and test images only get preprocessing, and
 * every training image is kept once without augmentation plus (outputs - 1) augmented copies.
 */

export const DEFAULT_VERSION_OPTIONS = {
  name: "",
  seed: 42,
  split: { train: 70, valid: 20, test: 10 },
  statuses: ["annotated", "approved"],
  preprocessing: { resize: { mode: "none", width: 640, height: 640, background: "#000000" }, grayscale: false },
  augmentation: {
    outputs: 1,
    flipH: false,
    flipV: false,
    rotate90: false,
    rotation: 0,
    crop: 0,
    brightness: 0,
    exposure: 0,
    saturation: 0,
    hue: 0,
    blur: 0,
    noise: 0,
    grayscale: 0,
  },
  minVisibility: 0.3,
  quality: 92,
};

export function normalizeVersionOptions(o = {}) {
  const d = DEFAULT_VERSION_OPTIONS;
  const opt = {
    ...d,
    ...o,
    split: { ...d.split, ...o.split },
    preprocessing: {
      ...d.preprocessing,
      ...o.preprocessing,
      resize: { ...d.preprocessing.resize, ...o.preprocessing?.resize },
    },
    augmentation: { ...d.augmentation, ...o.augmentation },
  };
  if (!Array.isArray(opt.statuses) || !opt.statuses.length || opt.statuses.some((s) => !STATUSES.includes(s))) {
    throw badRequest(`statuses must be a non-empty list of ${STATUSES.join(", ")}`);
  }
  const a = opt.augmentation;
  a.outputs = Math.max(1, Math.min(10, Math.round(Number(a.outputs) || 1)));
  const r = opt.preprocessing.resize;
  if (!["none", "stretch", "fit", "fill", "fit-inside"].includes(r.mode)) throw badRequest(`unknown resize mode ${r.mode}`);
  if (r.mode !== "none" && !(r.width >= 8 && r.height >= 8 && r.width <= 8192 && r.height <= 8192)) {
    throw badRequest("resize width/height must be within 8..8192");
  }
  const total = SPLITS.reduce((s, k) => s + Math.max(0, Number(opt.split[k]) || 0), 0);
  if (total <= 0) throw badRequest("split percentages must add up to more than 0");
  return opt;
}

/** Geometric ops that resize a w*h image according to the preprocessing settings. */
export function resizeOps(w, h, r) {
  if (!r || r.mode === "none") return [];
  const W = Math.round(r.width);
  const H = Math.round(r.height);
  if (r.mode === "stretch") return [{ op: "resize", width: W, height: H }];
  if (r.mode === "fit-inside") {
    const s = Math.min(W / w, H / h);
    return [{ op: "resize", width: Math.max(1, Math.round(w * s)), height: Math.max(1, Math.round(h * s)) }];
  }
  if (r.mode === "fit") {
    const s = Math.min(W / w, H / h);
    const rw = Math.max(1, Math.min(W, Math.round(w * s)));
    const rh = Math.max(1, Math.min(H, Math.round(h * s)));
    const left = Math.floor((W - rw) / 2);
    const top = Math.floor((H - rh) / 2);
    return [
      { op: "resize", width: rw, height: rh },
      { op: "pad", left, top, right: W - rw - left, bottom: H - rh - top },
    ];
  }
  // fill: scale to cover, then centre crop
  const s = Math.max(W / w, H / h);
  const rw = Math.max(W, Math.round(w * s));
  const rh = Math.max(H, Math.round(h * s));
  return [
    { op: "resize", width: rw, height: rh },
    { op: "crop", x: Math.floor((rw - W) / 2), y: Math.floor((rh - H) / 2), width: W, height: H },
  ];
}

/** Random geometric ops for one augmented copy. */
function augmentGeometry(w, h, a, rand) {
  const ops = [];
  if (a.flipH && rand.chance(0.5)) ops.push({ op: "flip", horizontal: true });
  if (a.flipV && rand.chance(0.5)) ops.push({ op: "flip", horizontal: false });
  let cw = w;
  let ch = h;
  if (a.rotate90) {
    const k = rand.int(0, 3);
    if (k) {
      ops.push({ op: "rotate", angle: 90 * k });
      if (k % 2) [cw, ch] = [ch, cw];
    }
  }
  if (a.rotation > 0) {
    const angle = rand.range(-a.rotation, a.rotation);
    if (Math.abs(angle) >= 0.5) ops.push({ op: "rotate", angle: Math.round(angle * 10) / 10, expand: false });
  }
  if (a.crop > 0) {
    const f = 1 - rand.range(0, Math.min(90, a.crop)) / 100;
    const nw = Math.max(1, Math.round(cw * f));
    const nh = Math.max(1, Math.round(ch * f));
    if (nw < cw || nh < ch) {
      ops.push({ op: "crop", x: rand.int(0, cw - nw), y: rand.int(0, ch - nh), width: nw, height: nh });
      // keep the original size so a crop works as a zoom
      ops.push({ op: "resize", width: cw, height: ch });
    }
  }
  return ops;
}

function augmentColor(a, rand) {
  const pick = (v) => (v > 0 ? rand.range(-v, v) : 0);
  return {
    brightness: 1 + pick(a.brightness) / 100,
    exposure: (pick(a.exposure) / 100) * 255,
    saturation: Math.max(0, 1 + pick(a.saturation) / 100),
    hue: pick(a.hue),
    blur: a.blur > 0 ? rand.range(0, a.blur) : 0,
    noise: a.noise > 0 ? rand.range(0, a.noise) / 100 : 0,
    grayscale: a.grayscale > 0 && rand.chance(a.grayscale / 100),
  };
}

/** Assigns train/valid/test to images that have no split of their own (stable for a given seed). */
export function assignSplits(records, split, seed) {
  const fixed = records.filter((r) => r.split);
  const free = records.filter((r) => !r.split);
  const rand = rng(seed);
  const order = free.map((r) => ({ r, k: hashString(r.id) ^ Math.floor(rand() * 2 ** 31) })).sort((a, b) => a.k - b.k);
  const total = SPLITS.reduce((s, k) => s + Math.max(0, Number(split[k]) || 0), 0);
  const nTrain = Math.round((order.length * (split.train || 0)) / total);
  const nValid = Math.round((order.length * (split.valid || 0)) / total);
  const out = new Map(fixed.map((r) => [r.id, r.split]));
  order.forEach(({ r }, i) => out.set(r.id, i < nTrain ? "train" : i < nTrain + nValid ? "valid" : "test"));
  return out;
}

export class Versions {
  constructor(store, jobs) {
    this.store = store;
    this.jobs = jobs;
  }

  dir(pid, vid, ...rest) {
    return this.store.dir(pid, "versions", vid, ...rest);
  }

  async list(pid) {
    this.store.project(pid);
    let ids = [];
    try {
      ids = await fsp.readdir(this.store.dir(pid, "versions"));
    } catch {
      /* none yet */
    }
    const out = [];
    for (const id of ids) {
      const v = await readJson(this.dir(pid, id, "version.json"), null);
      if (v) {
        const { items, ...meta } = v;
        out.push(meta);
      }
    }
    return out.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async get(pid, vid) {
    const v = await readJson(this.dir(pid, vid, "version.json"), null);
    if (!v) throw notFound(`version ${vid}`);
    return v;
  }

  async remove(pid, vid) {
    await this.get(pid, vid);
    await fsp.rm(this.dir(pid, vid), { recursive: true, force: true });
  }

  /** Starts a job that builds a new version. Resolves to the job; the version id is in job.result. */
  async generate(pid, options, user) {
    const project = this.store.project(pid);
    const opt = normalizeVersionOptions(options);
    const all = [...(await this.store.recordsOf(pid)).values()].filter((r) => !r.deletedAt);
    const records = all.filter((r) => opt.statuses.includes(r.status));
    if (!records.length) throw badRequest(`no images with status ${opt.statuses.join("/")} to put in a version`);
    const existing = await this.list(pid);
    const vid = newId(8);
    // v1, v2 ... never reusing a name, also after a version was deleted
    const used = new Set(existing.map((v) => v.name));
    let n = existing.length + 1;
    while (used.has(`v${n}`)) n++;
    const name = String(opt.name || "").trim() || `v${n}`;
    return this.jobs.start("version", pid, `Generate version ${name}`, async (ctx) => {
      const splits = assignSplits(records, opt.split, opt.seed);
      const a = opt.augmentation;
      const items = [];
      ctx.progress(0, records.length);
      let i = 0;
      for (const rec of records) {
        if (ctx.cancelled) break;
        const split = splits.get(rec.id);
        const base = `${safeFileName(path.parse(rec.originalName).name, "image")}_${rec.id}`;
        const copies = split === "train" ? a.outputs : 1;
        for (let k = 0; k < copies; k++) {
          const augment = k > 0;
          const rand = rng(hashString(`${opt.seed}:${rec.id}:${k}`));
          const geo = augment ? augmentGeometry(rec.width, rec.height, a, rand) : [];
          try {
            const item = await this.renderItem(pid, rec, geo, opt, augment ? augmentColor(a, rand) : null, rand);
            const file = `${split}/${base}${augment ? `_aug${k}` : ""}.jpg`;
            await writeFileAtomic(this.dir(pid, vid, "images", file), item.buffer);
            items.push({
              file,
              split,
              width: item.width,
              height: item.height,
              annotations: item.annotations,
              tags: rec.tags,
              sourceId: rec.id,
              augmented: augment,
            });
          } catch (err) {
            ctx.error(`${rec.originalName}: ${err.message}`);
          }
        }
        ctx.progress(++i, records.length, rec.originalName);
      }
      if (ctx.cancelled) {
        await fsp.rm(this.dir(pid, vid), { recursive: true, force: true });
        return null;
      }
      const counts = Object.fromEntries(SPLITS.map((s) => [s, items.filter((it) => it.split === s).length]));
      const version = {
        id: vid,
        name,
        createdAt: now(),
        createdBy: user || null,
        projectType: project.type,
        multiLabel: !!project.multiLabel,
        classes: project.classes,
        options: opt,
        sourceImages: records.length,
        counts,
        annotations: items.reduce((s, it) => s + it.annotations.length, 0),
        items,
      };
      await writeJson(this.dir(pid, vid, "version.json"), version);
      this.store.emit("version", { projectId: pid, versionId: vid });
      return { versionId: vid, name, counts };
    });
  }

  async renderItem(pid, rec, geoOps, opt, color, rand) {
    const pre = opt.preprocessing;
    // size after geometric augmentation, needed to plan the resize
    let w = rec.width;
    let h = rec.height;
    for (const o of geoOps) {
      if (o.op === "rotate" && o.expand !== false && (o.angle / 90) % 2) [w, h] = [h, w];
    }
    const ops = [...geoOps, ...resizeOps(w, h, pre.resize)];
    const { raw, plan } = await applyGeometry(this.store.imageFile(pid, rec), ops, {
      background: pre.resize.background || "#000000",
    });
    const { annotations } = transformAnnotations(rec.annotations, plan.matrix, plan.width, plan.height, opt.minVisibility);
    let pixels = raw;
    if (color || pre.grayscale) {
      pixels = await applyColor(raw, { ...(color || {}), grayscale: !!(color?.grayscale || pre.grayscale) }, rand);
    }
    return { buffer: await encode(pixels, "jpeg", opt.quality), width: plan.width, height: plan.height, annotations };
  }
}
