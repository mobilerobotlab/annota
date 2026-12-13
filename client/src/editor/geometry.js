/** Small geometry helpers for the editor (image pixel coordinates). */

export const HANDLES = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
export const HANDLE_CURSOR = { nw: "nwse-resize", se: "nwse-resize", ne: "nesw-resize", sw: "nesw-resize", n: "ns-resize", s: "ns-resize", e: "ew-resize", w: "ew-resize" };

export function handlePoint(b, h) {
  const x = h.includes("w") ? b.x : h.includes("e") ? b.x + b.w : b.x + b.w / 2;
  const y = h.includes("n") ? b.y : h.includes("s") ? b.y + b.h : b.y + b.h / 2;
  return [x, y];
}

/** Resizes box `b` by dragging handle `h` to point p; keeps it inside W x H and normalised. */
export function resizeBox(b, h, [px, py], W, H) {
  let x1 = b.x;
  let y1 = b.y;
  let x2 = b.x + b.w;
  let y2 = b.y + b.h;
  const cx = Math.min(W, Math.max(0, px));
  const cy = Math.min(H, Math.max(0, py));
  if (h.includes("w")) x1 = cx;
  if (h.includes("e")) x2 = cx;
  if (h.includes("n")) y1 = cy;
  if (h.includes("s")) y2 = cy;
  return rectFrom([x1, y1], [x2, y2]);
}

export const rectFrom = ([ax, ay], [bx, by]) => ({ x: Math.min(ax, bx), y: Math.min(ay, by), w: Math.abs(bx - ax), h: Math.abs(by - ay) });

export function moveBox(b, dx, dy, W, H) {
  return { ...b, x: Math.min(W - b.w, Math.max(0, b.x + dx)), y: Math.min(H - b.h, Math.max(0, b.y + dy)) };
}

export function boundsOf(points) {
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

export const boxOf = (a) => (a.type === "polygon" ? boundsOf(a.points) : a.bbox);

export function movePolygon(points, dx, dy, W, H) {
  const b = boundsOf(points);
  const ddx = Math.min(W - (b.x + b.w), Math.max(-b.x, dx));
  const ddy = Math.min(H - (b.y + b.h), Math.max(-b.y, dy));
  return points.map(([x, y]) => [x + ddx, y + ddy]);
}

export function pointInPolygon([x, y], pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i];
    const [xj, yj] = pts[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function hit(a, p) {
  if (a.type === "polygon") return pointInPolygon(p, a.points);
  const b = a.bbox;
  return p[0] >= b.x && p[0] <= b.x + b.w && p[1] >= b.y && p[1] <= b.y + b.h;
}

export const area = (a) => {
  const b = boxOf(a);
  return b.w * b.h;
};

/** Distance from point p to segment ab, and the projected point. */
export function segmentDistance(p, a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
  const q = [a[0] + t * dx, a[1] + t * dy];
  return { d: Math.hypot(p[0] - q[0], p[1] - q[1]), q };
}

export const r2 = (v) => Math.round(v * 100) / 100;
