import sharp from "sharp";
import { planOps } from "./geometry.js";

/**
 * Pixel side of the geometric ops described in geometry.js. Every step runs as its own sharp pass on raw pixels
 * (sharp applies the operations of one pipeline in a fixed order, not in call order), so the result matches the
 * matrix from planOps exactly.
 */

const toRaw = async (img) => {
  const { data, info } = await img.raw().toBuffer({ resolveWithObject: true });
  return { data, info };
};
const fromRaw = ({ data, info }) => sharp(data, { raw: { width: info.width, height: info.height, channels: info.channels } });

/**
 * Applies geometric ops to an image. Returns raw pixels plus the plan (matrix and size) for moving annotations.
 * `background` fills corners uncovered by rotation and padding.
 */
export async function applyGeometry(input, ops, { background = "#000000" } = {}) {
  let cur = await toRaw(sharp(input).ensureAlpha(1).removeAlpha());
  const plan = planOps(cur.info.width, cur.info.height, ops);
  for (const s of plan.steps) {
    let img = fromRaw(cur);
    switch (s.op) {
      case "rotate":
        img = img.rotate(s.angle, { background });
        if (s.crop) {
          cur = await toRaw(img);
          img = fromRaw(cur).extract({ left: s.crop.x, top: s.crop.y, width: s.crop.width, height: s.crop.height });
        }
        break;
      case "flip":
        img = s.horizontal ? img.flop() : img.flip();
        break;
      case "crop":
        img = img.extract({ left: s.x, top: s.y, width: s.width, height: s.height });
        break;
      case "resize":
        img = img.resize(s.width, s.height, { fit: "fill", kernel: "lanczos3" });
        break;
      case "pad":
        img = img.extend({ left: s.left, top: s.top, right: s.right, bottom: s.bottom, background });
        break;
    }
    cur = await toRaw(img);
    if (cur.info.width !== s.outWidth || cur.info.height !== s.outHeight) {
      // sharp rounds expanded rotation canvases itself; fall back to an exact fit so annotations stay aligned
      cur = await toRaw(fromRaw(cur).resize(s.outWidth, s.outHeight, { fit: "fill" }));
    }
  }
  return { raw: cur, plan };
}

/**
 * Photometric adjustments. All values are optional:
 *   brightness  multiplier, 1 = unchanged         exposure  additive offset in 0..255 units
 *   saturation  multiplier                         hue       degrees
 *   blur        gaussian sigma in px               noise     fraction of pixels replaced by random noise
 *   grayscale   boolean
 */
export async function applyColor(raw, opts = {}, random = Math.random) {
  let img = fromRaw(raw);
  const { brightness = 1, saturation = 1, hue = 0, exposure = 0, blur = 0, grayscale = false } = opts;
  if (brightness !== 1 || saturation !== 1 || hue) {
    img = img.modulate({ brightness, saturation, hue: Math.round(hue) });
  }
  if (exposure) img = img.linear(1, exposure);
  if (blur >= 0.3) img = img.blur(blur);
  if (grayscale) img = img.greyscale().toColourspace("srgb");
  let cur = await toRaw(img);
  if (opts.noise > 0) cur = addNoise(cur, opts.noise, random);
  return cur;
}

function addNoise({ data, info }, fraction, random) {
  const out = Buffer.from(data);
  const px = info.width * info.height;
  const n = Math.round(px * Math.min(1, fraction));
  for (let k = 0; k < n; k++) {
    const i = Math.floor(random() * px) * info.channels;
    for (let c = 0; c < Math.min(3, info.channels); c++) out[i + c] = Math.floor(random() * 256);
  }
  return { data: out, info };
}

/** Encodes raw pixels to a file format. */
export async function encode(raw, format = "jpeg", quality = 92) {
  const img = fromRaw(raw);
  if (format === "png") return img.png().toBuffer();
  if (format === "webp") return img.webp({ quality }).toBuffer();
  return img.jpeg({ quality, chromaSubsampling: "4:4:4" }).toBuffer();
}

export const formatOfExt = (ext) => ({ ".png": "png", ".webp": "webp" })[ext] || "jpeg";

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

/**
 * Draws annotations (and optionally a labelled pixel grid) on top of an image, scaled to at most `maxSize` px.
 * Used by the MCP server so an AI agent can see what is annotated and where.
 */
export async function renderOverlay(file, rec, classes, { maxSize = 1024, grid = true, labels = true } = {}) {
  const k = Math.min(1, maxSize / Math.max(rec.width, rec.height));
  const W = Math.round(rec.width * k);
  const H = Math.round(rec.height * k);
  const color = (id) => classes.find((c) => c.id === id)?.color || "#ff0000";
  const name = (id) => classes.find((c) => c.id === id)?.name || `class ${id}`;
  const parts = [];
  if (grid) {
    const step = niceStep(Math.max(rec.width, rec.height) / 8);
    for (let v = step; v < rec.width; v += step) {
      parts.push(`<line x1="${v * k}" y1="0" x2="${v * k}" y2="${H}" stroke="#fff" stroke-opacity=".35" stroke-dasharray="4 4"/>`);
      parts.push(`<text x="${v * k + 2}" y="12" font-size="11" fill="#fff" stroke="#000" stroke-width="2" paint-order="stroke">${v}</text>`);
    }
    for (let v = step; v < rec.height; v += step) {
      parts.push(`<line x1="0" y1="${v * k}" x2="${W}" y2="${v * k}" stroke="#fff" stroke-opacity=".35" stroke-dasharray="4 4"/>`);
      parts.push(`<text x="2" y="${v * k - 2}" font-size="11" fill="#fff" stroke="#000" stroke-width="2" paint-order="stroke">${v}</text>`);
    }
  }
  rec.annotations.forEach((a, i) => {
    const c = color(a.classId);
    let lx;
    let ly;
    if (a.type === "polygon") {
      const pts = a.points.map(([x, y]) => `${x * k},${y * k}`).join(" ");
      parts.push(`<polygon points="${pts}" fill="${c}" fill-opacity=".2" stroke="${c}" stroke-width="2"/>`);
      [lx, ly] = a.points[0].map((v) => v * k);
    } else {
      const { x, y, w, h } = a.bbox;
      parts.push(`<rect x="${x * k}" y="${y * k}" width="${w * k}" height="${h * k}" fill="none" stroke="${c}" stroke-width="2"/>`);
      lx = x * k;
      ly = y * k;
    }
    if (labels) {
      parts.push(
        `<text x="${lx + 2}" y="${Math.max(11, ly - 3)}" font-size="11" font-family="sans-serif" fill="${c}" stroke="#000" stroke-width="2.5" paint-order="stroke">#${i} ${esc(name(a.classId))}</text>`,
      );
    }
  });
  const svg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${parts.join("")}</svg>`);
  return sharp(file).resize(W, H, { fit: "fill" }).composite([{ input: svg }]).jpeg({ quality: 85 }).toBuffer();
}

function niceStep(v) {
  const p = 10 ** Math.floor(Math.log10(v));
  return [1, 2, 5, 10].map((m) => m * p).find((s) => s >= v) || 10 * p;
}
