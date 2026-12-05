/**
 * 2-D geometry for annotations.
 *
 * All coordinates are in image pixels, origin at the top-left corner, y pointing down.
 * Affine matrices are stored as [a, b, c, d, e, f] and map a point with
 *   x' = a*x + b*y + c
 *   y' = d*x + e*y + f
 *
 * Image operations (see imageops.js) are described as a list of "ops". `planOps` turns such a list into one
 * matrix plus the output size, so annotations can be moved exactly the way the pixels are moved.
 */

/** Errors in user supplied ops are client errors (HTTP 400). */
const opError = (msg) => Object.assign(new Error(msg), { status: 400 });

export const IDENTITY = Object.freeze([1, 0, 0, 0, 1, 0]);

/** Returns the matrix that applies `first` and then `second`. */
export function compose(second, first) {
  const [a2, b2, c2, d2, e2, f2] = second;
  const [a1, b1, c1, d1, e1, f1] = first;
  return [
    a2 * a1 + b2 * d1,
    a2 * b1 + b2 * e1,
    a2 * c1 + b2 * f1 + c2,
    d2 * a1 + e2 * d1,
    d2 * b1 + e2 * e1,
    d2 * c1 + e2 * f1 + f2,
  ];
}

export const translate = (tx, ty) => [1, 0, tx, 0, 1, ty];
export const scale = (sx, sy = sx) => [sx, 0, 0, 0, sy, 0];

/** Inverse of an affine matrix, or null when it cannot be inverted. */
export function invertMatrix([a, b, c, d, e, f]) {
  const det = a * e - b * d;
  if (!det) return null;
  return [e / det, -b / det, (b * f - c * e) / det, -d / det, a / det, (c * d - a * f) / det];
}

export function applyPoint(m, [x, y]) {
  return [m[0] * x + m[1] * y + m[2], m[3] * x + m[4] * y + m[5]];
}

const DEG = Math.PI / 180;
const clean = (v) => (Math.abs(v) < 1e-12 ? 0 : v);

/**
 * Size of the canvas after rotating a w*h image clockwise by `angle` degrees with the canvas expanded so nothing
 * is cut off (this is what sharp's rotate() produces).
 */
export function rotatedSize(w, h, angle) {
  const k = ((angle % 360) + 360) % 360;
  if (k === 0 || k === 180) return { width: w, height: h };
  if (k === 90 || k === 270) return { width: h, height: w };
  const c = Math.abs(Math.cos(angle * DEG));
  const s = Math.abs(Math.sin(angle * DEG));
  return { width: Math.round(w * c + h * s), height: Math.round(w * s + h * c) };
}

/** Matrix for a clockwise rotation about the image centre into an expanded canvas of size (W, H). */
export function rotationMatrix(w, h, angle, W, H) {
  const cos = clean(Math.cos(angle * DEG));
  const sin = clean(Math.sin(angle * DEG));
  // move centre to origin, rotate clockwise (y down), move to the centre of the new canvas
  return compose(translate(W / 2, H / 2), compose([cos, -sin, 0, sin, cos, 0], translate(-w / 2, -h / 2)));
}

/**
 * Validates a list of ops and computes the combined matrix and output size.
 *
 * Supported ops (all angles in degrees, clockwise):
 *   { op: "rotate", angle, expand = true }   expand=false keeps the original size (centre crop, corners filled)
 *   { op: "flip", horizontal = true }        horizontal=false flips top/bottom
 *   { op: "crop", x, y, width, height }
 *   { op: "resize", width, height }          stretch to exactly width*height
 *   { op: "pad", left, top, right, bottom }
 *
 * Returns { matrix, width, height, steps } where every step carries its own input/output size.
 */
export function planOps(width, height, ops) {
  let m = IDENTITY;
  let w = width;
  let h = height;
  const steps = [];
  for (const raw of ops || []) {
    const op = { ...raw };
    const inW = w;
    const inH = h;
    let step;
    switch (op.op) {
      case "rotate": {
        const angle = Number(op.angle) || 0;
        const size = rotatedSize(w, h, angle);
        step = rotationMatrix(w, h, angle, size.width, size.height);
        w = size.width;
        h = size.height;
        if (op.expand === false && (w !== inW || h !== inH)) {
          const cx = Math.round((w - inW) / 2);
          const cy = Math.round((h - inH) / 2);
          op.crop = { x: cx, y: cy, width: inW, height: inH };
          step = compose(translate(-cx, -cy), step);
          w = inW;
          h = inH;
        }
        op.angle = angle;
        break;
      }
      case "flip":
        step = op.horizontal === false ? [1, 0, 0, 0, -1, h] : [-1, 0, w, 0, 1, 0];
        op.horizontal = op.horizontal !== false;
        break;
      case "crop": {
        const x = Math.max(0, Math.round(op.x || 0));
        const y = Math.max(0, Math.round(op.y || 0));
        const cw = Math.min(w - x, Math.round(op.width));
        const ch = Math.min(h - y, Math.round(op.height));
        if (!(cw >= 1 && ch >= 1)) throw opError(`crop is outside the ${w}x${h} image`);
        Object.assign(op, { x, y, width: cw, height: ch });
        step = translate(-x, -y);
        w = cw;
        h = ch;
        break;
      }
      case "resize": {
        const rw = Math.round(op.width);
        const rh = Math.round(op.height);
        if (!(rw >= 1 && rh >= 1 && rw <= 20000 && rh <= 20000)) throw opError("resize needs width and height in 1..20000");
        Object.assign(op, { width: rw, height: rh });
        step = scale(rw / w, rh / h);
        w = rw;
        h = rh;
        break;
      }
      case "pad": {
        const p = ["left", "top", "right", "bottom"].map((k) => Math.max(0, Math.round(op[k] || 0)));
        [op.left, op.top, op.right, op.bottom] = p;
        step = translate(p[0], p[1]);
        w += p[0] + p[2];
        h += p[1] + p[3];
        break;
      }
      default:
        throw opError(`unknown op "${op.op}"`);
    }
    m = compose(step, m);
    steps.push({ ...op, inWidth: inW, inHeight: inH, outWidth: w, outHeight: h });
  }
  return { matrix: m, width: w, height: h, steps };
}

export function polygonArea(points) {
  let a = 0;
  for (let i = 0, n = points.length; i < n; i++) {
    const [x1, y1] = points[i];
    const [x2, y2] = points[(i + 1) % n];
    a += x1 * y2 - x2 * y1;
  }
  return Math.abs(a) / 2;
}

export function boundsOf(points) {
  let x1 = Infinity;
  let y1 = Infinity;
  let x2 = -Infinity;
  let y2 = -Infinity;
  for (const [x, y] of points) {
    if (x < x1) x1 = x;
    if (y < y1) y1 = y;
    if (x > x2) x2 = x;
    if (y > y2) y2 = y;
  }
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}

/** Sutherland-Hodgman clipping of a polygon to the rectangle [0, W] x [0, H]. */
export function clipPolygon(points, W, H) {
  const edges = [
    (p) => p[0] >= 0,
    (p) => p[0] <= W,
    (p) => p[1] >= 0,
    (p) => p[1] <= H,
  ];
  const cut = [
    (a, b) => lerpAt(a, b, (0 - a[0]) / (b[0] - a[0])),
    (a, b) => lerpAt(a, b, (W - a[0]) / (b[0] - a[0])),
    (a, b) => lerpAt(a, b, (0 - a[1]) / (b[1] - a[1])),
    (a, b) => lerpAt(a, b, (H - a[1]) / (b[1] - a[1])),
  ];
  let out = points;
  for (let e = 0; e < 4 && out.length; e++) {
    const input = out;
    out = [];
    for (let i = 0; i < input.length; i++) {
      const cur = input[i];
      const prev = input[(i + input.length - 1) % input.length];
      const curIn = edges[e](cur);
      const prevIn = edges[e](prev);
      if (curIn) {
        if (!prevIn) out.push(cut[e](prev, cur));
        out.push(cur);
      } else if (prevIn) {
        out.push(cut[e](prev, cur));
      }
    }
  }
  return out;
}

const lerpAt = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

export const bboxCorners = ({ x, y, w, h }) => [
  [x, y],
  [x + w, y],
  [x + w, y + h],
  [x, y + h],
];

const round2 = (v) => Math.round(v * 100) / 100;

/**
 * Moves one annotation through matrix `m` into a W*H image.
 * Boxes become the axis-aligned box around their transformed corners; polygons are transformed exactly.
 * Both are clipped to the image. Returns null when less than `minVisibility` of the shape is left.
 */
export function transformAnnotation(ann, m, W, H, minVisibility = 0.3) {
  if (ann.type === "polygon") {
    const pts = ann.points.map((p) => applyPoint(m, p));
    const full = polygonArea(pts);
    const clipped = clipPolygon(pts, W, H);
    if (clipped.length < 3 || full <= 0) return null;
    const area = polygonArea(clipped);
    if (area / full < minVisibility || area < 1) return null;
    return { ...ann, points: clipped.map(([x, y]) => [round2(x), round2(y)]) };
  }
  const box = boundsOf(bboxCorners(ann.bbox).map((p) => applyPoint(m, p)));
  const x1 = Math.max(0, box.x);
  const y1 = Math.max(0, box.y);
  const x2 = Math.min(W, box.x + box.w);
  const y2 = Math.min(H, box.y + box.h);
  if (x2 - x1 < 1 || y2 - y1 < 1) return null;
  const full = box.w * box.h;
  if (full > 0 && ((x2 - x1) * (y2 - y1)) / full < minVisibility) return null;
  return { ...ann, bbox: { x: round2(x1), y: round2(y1), w: round2(x2 - x1), h: round2(y2 - y1) } };
}

/** Applies `transformAnnotation` to a list and reports how many shapes were dropped. */
export function transformAnnotations(list, m, W, H, minVisibility) {
  const out = [];
  let dropped = 0;
  for (const a of list || []) {
    const t = transformAnnotation(a, m, W, H, minVisibility);
    if (t) out.push(t);
    else dropped++;
  }
  return { annotations: out, dropped };
}

/** Bounding box of any annotation. */
export function annotationBox(ann) {
  return ann.type === "polygon" ? boundsOf(ann.points) : ann.bbox;
}

export function iou(a, b) {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.w, b.x + b.w);
  const y2 = Math.min(a.y + a.h, b.y + b.h);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  const union = a.w * a.h + b.w * b.h - inter;
  return union > 0 ? inter / union : 0;
}
