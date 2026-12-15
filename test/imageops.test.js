import assert from "node:assert/strict";
import { test } from "node:test";
import sharp from "sharp";
import { applyPoint } from "../server/lib/geometry.js";
import { applyGeometry } from "../server/lib/imageops.js";

// 300x200 black image with a white 10x10 square whose centre is (45, 35)
async function markerImage() {
  const W = 300;
  const H = 200;
  const d = Buffer.alloc(W * H * 3);
  for (let y = 30; y < 40; y++) for (let x = 40; x < 50; x++) d.fill(255, (y * W + x) * 3, (y * W + x) * 3 + 3);
  return sharp(d, { raw: { width: W, height: H, channels: 3 } }).png().toBuffer();
}

function centroid({ data, info }) {
  let sx = 0;
  let sy = 0;
  let n = 0;
  for (let y = 0; y < info.height; y++) {
    for (let x = 0; x < info.width; x++) {
      if (data[(y * info.width + x) * info.channels] > 127) {
        sx += x + 0.5;
        sy += y + 0.5;
        n++;
      }
    }
  }
  return [sx / n, sy / n];
}

const cases = {
  "rotate 90": [{ op: "rotate", angle: 90 }],
  "rotate 270 after vertical flip": [{ op: "flip", horizontal: false }, { op: "rotate", angle: 270 }],
  "rotate 33 expanded": [{ op: "rotate", angle: 33 }],
  "rotate -17 same size": [{ op: "rotate", angle: -17, expand: false }],
  "flip, crop, resize": [
    { op: "flip" },
    { op: "crop", x: 100, y: 10, width: 180, height: 150 },
    { op: "resize", width: 400, height: 300 },
  ],
  "rotate 47 then pad": [{ op: "rotate", angle: 47 }, { op: "pad", left: 5, top: 7, right: 0, bottom: 3 }],
};

for (const [name, ops] of Object.entries(cases)) {
  test(`pixels and annotation matrix agree: ${name}`, async () => {
    const { raw, plan } = await applyGeometry(await markerImage(), ops);
    assert.equal(raw.info.width, plan.width);
    assert.equal(raw.info.height, plan.height);
    const [mx, my] = centroid(raw);
    const [px, py] = applyPoint(plan.matrix, [45, 35]);
    assert.ok(Math.hypot(mx - px, my - py) < 1.5, `marker at ${mx.toFixed(2)},${my.toFixed(2)}, matrix says ${px.toFixed(2)},${py.toFixed(2)}`);
  });
}
