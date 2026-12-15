import assert from "node:assert/strict";
import { test } from "node:test";
import { applyPoint, clipPolygon, iou, planOps, polygonArea, rotatedSize, transformAnnotation } from "../server/lib/geometry.js";
import { parseYoloNames, splitOf } from "../server/lib/formats/import.js";
import { assignSplits, resizeOps } from "../server/lib/versions.js";

const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

test("rotated canvas size", () => {
  assert.deepEqual(rotatedSize(400, 300, 90), { width: 300, height: 400 });
  assert.deepEqual(rotatedSize(400, 300, -180), { width: 400, height: 300 });
  assert.deepEqual(rotatedSize(100, 100, 45), { width: 141, height: 141 });
});

test("ops compose into one matrix", () => {
  const { matrix, width, height } = planOps(400, 300, [
    { op: "flip" },
    { op: "crop", x: 100, y: 50, width: 200, height: 100 },
    { op: "resize", width: 100, height: 50 },
  ]);
  assert.deepEqual([width, height], [100, 50]);
  const [x, y] = applyPoint(matrix, [350, 100]); // flipped to 50 -> outside the crop on the left
  close(x, (400 - 350 - 100) / 2);
  close(y, 25);
});

test("bad ops are rejected", () => {
  assert.throws(() => planOps(100, 100, [{ op: "crop", x: 200, y: 0, width: 10, height: 10 }]), /outside/);
  assert.throws(() => planOps(100, 100, [{ op: "warp" }]), /unknown op/);
});

test("boxes are clipped and dropped by visibility", () => {
  const m = planOps(100, 100, [{ op: "crop", x: 50, y: 0, width: 50, height: 100 }]).matrix;
  const half = { type: "bbox", bbox: { x: 40, y: 0, w: 20, h: 10 } }; // half inside
  assert.deepEqual(transformAnnotation(half, m, 50, 100, 0.3).bbox, { x: 0, y: 0, w: 10, h: 10 });
  assert.equal(transformAnnotation(half, m, 50, 100, 0.6), null);
});

test("polygons are clipped exactly", () => {
  const sq = [[-10, -10], [10, -10], [10, 10], [-10, 10]];
  const c = clipPolygon(sq, 100, 100);
  close(polygonArea(c), 100);
});

test("iou", () => {
  close(iou({ x: 0, y: 0, w: 10, h: 10 }, { x: 5, y: 0, w: 10, h: 10 }), 50 / 150);
});

test("letterbox resize keeps aspect ratio", () => {
  const ops = resizeOps(400, 200, { mode: "fit", width: 640, height: 640 });
  const { matrix, width, height } = planOps(400, 200, ops);
  assert.deepEqual([width, height], [640, 640]);
  const [x, y] = applyPoint(matrix, [0, 0]);
  close(x, 0);
  close(y, 160); // 320 px tall image centred vertically
});

test("splits are stable and respect fixed splits", () => {
  const recs = Array.from({ length: 100 }, (_, i) => ({ id: `id${i}`, split: i === 0 ? "test" : null }));
  const a = assignSplits(recs, { train: 70, valid: 20, test: 10 }, 1);
  const b = assignSplits(recs, { train: 70, valid: 20, test: 10 }, 1);
  assert.deepEqual([...a], [...b]);
  assert.equal(a.get("id0"), "test");
  const counts = { train: 0, valid: 0, test: 0 };
  for (const v of a.values()) counts[v]++;
  assert.deepEqual(counts, { train: 69, valid: 20, test: 11 });
});

test("data.yaml name lists in all three styles", () => {
  assert.deepEqual(parseYoloNames("nc: 2\nnames: ['car', \"bus\"]\n"), ["car", "bus"]);
  assert.deepEqual(parseYoloNames("names:\n  - car\n  - bus\ntrain: x\n"), ["car", "bus"]);
  assert.deepEqual(parseYoloNames("names:\n  0: car\n  1: bus\n"), ["car", "bus"]);
});

test("split from folder names", () => {
  assert.equal(splitOf("data/val/images/a.jpg"), "valid");
  assert.equal(splitOf("train/a.jpg"), "train");
  assert.equal(splitOf("a.jpg"), null);
});
