import assert from "node:assert/strict";
import fsp from "node:fs/promises";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import sharp from "sharp";
import { makeImage, startServer, tempDir } from "./helpers.js";

/** Regression tests for bugs found during QA (see docs/QA_Test_Report.pdf). */
describe("QA regressions", () => {
  let s;
  let pid;
  let src;

  before(async () => {
    s = await startServer();
    src = await tempDir();
    const { project } = await s.call("POST", "/projects", { name: "QA", type: "segmentation", classes: ["car", "motorcycle"] });
    pid = project.id;
  });

  after(async () => {
    await s.stop();
  });

  const uploadFiles = async (files, extra = {}) => {
    const form = new FormData();
    for (const f of files) {
      form.append("paths", f.path);
      form.append("files", new Blob([f.data]), f.name || path.basename(f.path));
    }
    for (const [k, v] of Object.entries(extra)) form.append(k, v);
    const res = await fetch(`${s.base}/projects/${pid}/upload`, { method: "POST", body: form });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error);
    return s.waitJob(json.job);
  };

  test("BUG-01: files with non-Latin names do not overwrite each other on upload", async () => {
    const a = await sharp({ create: { width: 40, height: 30, channels: 3, background: "#f00" } }).jpeg().toBuffer();
    const b = await sharp({ create: { width: 40, height: 30, channels: 3, background: "#00f" } }).jpeg().toBuffer();
    const done = await uploadFiles([
      { path: "গাড়ি১.jpg", data: a },
      { path: "বাইক১.jpg", data: b },
    ]);
    assert.equal(done.state, "done", done.message);
    assert.equal(done.result.added, 2, JSON.stringify(done.result));
    const { images } = await s.call("GET", `/projects/${pid}/images?search=${encodeURIComponent("গাড়ি")}`);
    assert.equal(images.length, 1);
    assert.equal(images[0].originalName, "গাড়ি১.jpg");
  });

  test("BUG-02: search finds an image by its id", async () => {
    const { images } = await s.call("GET", `/projects/${pid}/images`);
    const id = images[0].id;
    const found = await s.call("GET", `/projects/${pid}/images?search=${id}`);
    assert.equal(found.total, 1);
  });

  test("BUG-03: undoing an image edit keeps annotations drawn after the edit", async () => {
    const file = path.join(src, "undo.jpg");
    await makeImage(file, 200, 100);
    const imp = await s.waitJob((await s.call("POST", `/projects/${pid}/import-path`, { path: file })).job);
    assert.equal(imp.result.added, 1);
    const { images } = await s.call("GET", `/projects/${pid}/images?search=undo.jpg`);
    const id = images[0].id;
    await s.call("PATCH", `/projects/${pid}/images/${id}`, { annotations: [{ className: "car", bbox: { x: 10, y: 10, w: 40, h: 20 } }] });
    await s.call("POST", `/projects/${pid}/images/${id}/transform`, { ops: [{ op: "rotate", angle: 90 }] });
    // rotated image is 100x200; the user adds a second box after the rotation
    const cur = (await s.call("GET", `/projects/${pid}/images/${id}`)).image;
    await s.call("PATCH", `/projects/${pid}/images/${id}`, {
      annotations: [...cur.annotations, { className: "motorcycle", bbox: { x: 10, y: 150, w: 30, h: 30 } }],
    });
    const { image } = await s.call("POST", `/projects/${pid}/images/${id}/undo-transform`);
    assert.equal(image.width, 200);
    assert.equal(image.annotations.length, 2, "the box added after the rotation must survive the undo");
    const car = image.annotations.find((a) => a.classId === 0);
    assert.deepEqual(car.bbox, { x: 10, y: 10, w: 40, h: 20 });
    // (x', y') = (H - y, x) for a quarter turn, so the inverse is (x, y) = (y', H - x') with H = 100
    const moto = image.annotations.find((a) => a.classId === 1);
    assert.deepEqual(moto.bbox, { x: 150, y: 60, w: 30, h: 30 });
  });

  test("16-bit PNG images can be rotated", async () => {
    const file = path.join(src, "deep.png");
    await sharp({ create: { width: 64, height: 48, channels: 3, background: "#888" } }).png().toColourspace("rgb16").toFile(file);
    const imp = await s.waitJob((await s.call("POST", `/projects/${pid}/import-path`, { path: file })).job);
    assert.equal(imp.result.added, 1, JSON.stringify(imp));
    const { images } = await s.call("GET", `/projects/${pid}/images?search=deep.png`);
    const out = await s.call("POST", `/projects/${pid}/images/${images[0].id}/transform`, { ops: [{ op: "rotate", angle: 90 }] });
    assert.equal(out.width, 48);
    const meta = await sharp(path.join(s.dataDir, "projects", pid, "images", out.image.fileName)).metadata();
    assert.deepEqual([meta.width, meta.height], [48, 64]);
  });

  test("BUG-04: version names stay unique after a version is deleted", async () => {
    await s.call("POST", `/projects/${pid}/images-bulk`, { ids: (await s.call("GET", `/projects/${pid}/images-ids`)).ids, patch: { status: "annotated" } });
    const v1 = await s.waitJob((await s.call("POST", `/projects/${pid}/versions`, {})).job);
    const v2 = await s.waitJob((await s.call("POST", `/projects/${pid}/versions`, {})).job);
    await s.call("DELETE", `/projects/${pid}/versions/${v1.result.versionId}`);
    const v3 = await s.waitJob((await s.call("POST", `/projects/${pid}/versions`, {})).job);
    assert.notEqual(v3.result.name, v2.result.name);
  });

  test("BUG-05: auto-sync interval is reported with the project's Drive status", async () => {
    await s.call("POST", `/projects/${pid}/drive/auto`, { minutes: 5 });
    const st = await s.call("GET", `/projects/${pid}/drive`);
    assert.equal(st.autoMinutes, 5);
    await s.call("POST", `/projects/${pid}/drive/auto`, { minutes: 0 });
    assert.equal((await s.call("GET", `/projects/${pid}/drive`)).autoMinutes, 0);
  });

  test("BUG-06: invalid version options are refused with 400, not 500", async () => {
    await assert.rejects(s.call("POST", `/projects/${pid}/versions`, { statuses: "annotated" }), (e) => e.status === 400);
    await assert.rejects(s.call("POST", `/projects/${pid}/versions`, { statuses: [] }), (e) => e.status === 400);
  });

  test("BUG-07: a bad transform op is a 400 error", async () => {
    const { images } = await s.call("GET", `/projects/${pid}/images?limit=1`);
    await assert.rejects(s.call("POST", `/projects/${pid}/images/${images[0].id}/transform`, { ops: [{ op: "explode" }] }), (e) => e.status === 400);
    await assert.rejects(
      s.call("POST", `/projects/${pid}/images/${images[0].id}/transform`, { ops: [{ op: "crop", x: 5000, y: 0, width: 10, height: 10 }] }),
      (e) => e.status === 400,
    );
  });

  test("BUG-09: an annotation without a class gets a clear error", async () => {
    const { images } = await s.call("GET", `/projects/${pid}/images?limit=1`);
    await assert.rejects(
      s.call("PATCH", `/projects/${pid}/images/${images[0].id}`, { annotations: [{ class: "car", bbox: { x: 1, y: 1, w: 5, h: 5 } }] }),
      (e) => e.status === 400 && /classId or className is required/.test(e.message),
    );
  });
});
