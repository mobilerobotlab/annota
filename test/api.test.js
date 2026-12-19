import assert from "node:assert/strict";
import fsp from "node:fs/promises";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import sharp from "sharp";
import { makeImage, startServer, tempDir } from "./helpers.js";

describe("REST API", () => {
  let s;
  let pid;
  let src;

  before(async () => {
    s = await startServer();
    src = await tempDir();
    // a tiny YOLO dataset: 6 train images + 2 valid, two classes
    for (let i = 0; i < 8; i++) {
      const split = i < 6 ? "train" : "valid";
      await makeImage(path.join(src, split, "images", `img${i}.jpg`), 320, 240, [{ x: 40, y: 60, w: 80, h: 40 }, { x: 200 + i * 5, y: 100, w: 30, h: 50, fill: "#0c6" }]);
      const label = i % 3 === 0 ? "" : `0 0.25 0.333333 0.25 0.166667\n1 0.75 0.5 0.1 0.2\n`;
      await fsp.mkdir(path.join(src, split, "labels"), { recursive: true });
      await fsp.writeFile(path.join(src, split, "labels", `img${i}.txt`), label);
    }
    await fsp.writeFile(path.join(src, "data.yaml"), "path: .\ntrain: train/images\nval: valid/images\nnc: 2\nnames:\n  - car\n  - motorcycle\n");
  });

  after(async () => {
    await s.stop();
  });

  test("creates a project", async () => {
    const { project } = await s.call("POST", "/projects", { name: "Parking", type: "detection", classes: ["car"] });
    pid = project.id;
    assert.deepEqual(project.classes.map((c) => c.name), ["car"]);
    await assert.rejects(s.call("POST", "/projects", { name: "" }), /name is required/);
  });

  test("imports a YOLO folder with classes, splits and boxes", async () => {
    const { job } = await s.call("POST", `/projects/${pid}/import-path`, { path: src });
    const done = await s.waitJob(job);
    assert.equal(done.state, "done", done.message);
    assert.equal(done.result.format, "yolo");
    assert.equal(done.result.added, 8);
    assert.deepEqual(done.result.classesAdded, ["motorcycle"]);
    const { stats } = await s.call("GET", `/projects/${pid}/stats`);
    assert.equal(stats.images, 8);
    assert.equal(stats.annotations, 10); // 5 labelled images x 2 boxes
    assert.equal(stats.byStatus.annotated, 8); // empty label files count as annotated (no objects)
    assert.equal(stats.bySplit.train, 6);
    // importing again adds nothing (same files)
    const again = await s.waitJob((await s.call("POST", `/projects/${pid}/import-path`, { path: src })).job);
    assert.equal(again.result.duplicates, 8);
  });

  test("converts YOLO coordinates to pixels", async () => {
    const { images } = await s.call("GET", `/projects/${pid}/images?search=img1.jpg`);
    const { image } = await s.call("GET", `/projects/${pid}/images/${images[0].id}`);
    const car = image.annotations.find((a) => a.classId === 0);
    assert.deepEqual(car.bbox, { x: 40, y: 60, w: 80, h: 40 });
  });

  test("validates annotations on save", async () => {
    const { images } = await s.call("GET", `/projects/${pid}/images?limit=1`);
    const id = images[0].id;
    await assert.rejects(s.call("PATCH", `/projects/${pid}/images/${id}`, { annotations: [{ classId: 99, bbox: { x: 1, y: 1, w: 5, h: 5 } }] }), /unknown class/);
    const { image } = await s.call("PATCH", `/projects/${pid}/images/${id}`, {
      annotations: [
        { className: "car", bbox: { x: -10, y: 10, w: 50, h: 500 } },
        { className: "motorcycle", type: "polygon", points: [[10, 10], [60, 10], [30, 50]] },
      ],
    });
    assert.deepEqual(image.annotations[0].bbox, { x: 0, y: 10, w: 40, h: 230 }); // clipped to the image
    assert.equal(image.annotations[1].type, "polygon");
    assert.equal(image.status, "annotated");
  });

  test("rotating an image moves its boxes and can be undone", async () => {
    const { images } = await s.call("GET", `/projects/${pid}/images?search=img1.jpg`);
    const id = images[0].id;
    const before = (await s.call("GET", `/projects/${pid}/images/${id}`)).image;
    const out = await s.call("POST", `/projects/${pid}/images/${id}/transform`, { ops: [{ op: "rotate", angle: 90 }] });
    assert.equal(out.width, 240);
    assert.equal(out.height, 320);
    const car = out.image.annotations.find((a) => a.classId === 0);
    // (x, y) -> (H - y, x) for a clockwise quarter turn of a 320x240 image
    assert.deepEqual(car.bbox, { x: 240 - 60 - 40, y: 40, w: 40, h: 80 });
    const meta = await sharp(path.join(s.dataDir, "projects", pid, "images", out.image.fileName)).metadata();
    assert.equal(meta.width, 240);
    const undone = await s.call("POST", `/projects/${pid}/images/${id}/undo-transform`);
    assert.deepEqual(undone.image.annotations, before.annotations);
    assert.equal(undone.image.width, 320);
    assert.equal(undone.history, 0);
  });

  test("crop + resize dry run reports dropped boxes", async () => {
    const { images } = await s.call("GET", `/projects/${pid}/images?search=img1.jpg`);
    const out = await s.call("POST", `/projects/${pid}/images/${images[0].id}/transform`, {
      ops: [{ op: "crop", x: 0, y: 0, width: 160, height: 240 }, { op: "resize", width: 80, height: 120 }],
      dryRun: true,
    });
    assert.deepEqual(out, { width: 80, height: 120, kept: 1, dropped: 1, history: 0 });
  });

  test("generates an augmented, resized version and exports YOLO and COCO", async () => {
    const { job } = await s.call("POST", `/projects/${pid}/versions`, {
      seed: 7,
      preprocessing: { resize: { mode: "fit", width: 256, height: 256 } },
      augmentation: { outputs: 3, flipH: true, rotation: 15, brightness: 20, noise: 2, blur: 1 },
    });
    const done = await s.waitJob(job);
    assert.equal(done.state, "done", done.message + done.errors.join());
    const vid = done.result.versionId;
    // images keep their own split from the import: 6 train x 3 outputs + 2 valid
    assert.deepEqual(done.result.counts, { train: 18, valid: 2, test: 0 });

    const out = await tempDir();
    await s.call("POST", `/projects/${pid}/versions/${vid}/export`, { format: "yolo", dir: out });
    const yaml = await fsp.readFile(path.join(out, "data.yaml"), "utf8");
    assert.match(yaml, /names: \["car", "motorcycle"\]/);
    const imgs = await fsp.readdir(path.join(out, "train", "images"));
    assert.equal(imgs.length, 18);
    const meta = await sharp(path.join(out, "train", "images", imgs[0])).metadata();
    assert.deepEqual([meta.width, meta.height], [256, 256]);
    for (const f of await fsp.readdir(path.join(out, "train", "labels"))) {
      for (const line of (await fsp.readFile(path.join(out, "train", "labels", f), "utf8")).trim().split("\n").filter(Boolean)) {
        const v = line.split(" ").map(Number);
        assert.equal(v.length, 5);
        assert.ok(v.slice(1).every((x) => x >= 0 && x <= 1), line);
      }
    }

    const coco = await tempDir();
    await s.call("POST", `/projects/${pid}/versions/${vid}/export`, { format: "coco", dir: coco });
    const doc = JSON.parse(await fsp.readFile(path.join(coco, "valid", "_annotations.coco.json"), "utf8"));
    assert.equal(doc.images.length, 2);
    assert.deepEqual(doc.categories.map((c) => c.name), ["car", "motorcycle"]);

    // the COCO export imports back into a fresh project
    const { project } = await s.call("POST", "/projects", { name: "Round trip", type: "detection" });
    const back = await s.waitJob((await s.call("POST", `/projects/${project.id}/import-path`, { path: coco })).job);
    assert.equal(back.result.format, "coco");
    assert.equal(back.result.added, 20);

    // zip download
    const res = await fetch(`${s.base}/projects/${pid}/versions/${vid}/export?format=voc`);
    assert.equal(res.status, 200);
    const zip = Buffer.from(await res.arrayBuffer());
    assert.equal(zip.subarray(0, 2).toString(), "PK");
  });

  test("renders an overlay for AI agents", async () => {
    const { images } = await s.call("GET", `/projects/${pid}/images?limit=1`);
    const res = await fetch(`${s.base}/projects/${pid}/images/${images[0].id}/render?max=200`);
    assert.equal(res.headers.get("content-type"), "image/jpeg");
    const meta = await sharp(Buffer.from(await res.arrayBuffer())).metadata();
    assert.equal(Math.max(meta.width, meta.height), 200);
  });

  test("refuses requests from other hosts", async () => {
    const res = await fetch(`${s.base}/projects`, { headers: { Origin: "https://evil.example" } });
    assert.equal(res.status, 403);
  });

  test("deleting a class can merge it into another", async () => {
    const { project } = await s.call("GET", `/projects/${pid}`);
    const moto = project.classes.find((c) => c.name === "motorcycle");
    const out = await s.call("DELETE", `/projects/${pid}/classes/${moto.id}?mergeInto=0`);
    assert.ok(out.imagesChanged > 0);
    const { stats } = await s.call("GET", `/projects/${pid}/stats`);
    assert.equal(Object.keys(stats.byClass).length, 1);
  });
});
