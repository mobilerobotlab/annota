import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { startServer } from "./helpers.js";

/**
 * Runs the real Python worker. Needs a Python with ultralytics and a local model, so it only runs when
 *   AL_PYTHON=<python.exe>  AL_MODEL=<weights.pt>  AL_IMAGE=<image with cars>
 * are set (nothing is downloaded).
 */
const { AL_PYTHON, AL_MODEL, AL_IMAGE } = process.env;
const ready = AL_PYTHON && AL_MODEL && AL_IMAGE && [AL_PYTHON, AL_MODEL, AL_IMAGE].every((p) => fs.existsSync(p));

describe("Auto-label with Ultralytics YOLO", { skip: !ready && "set AL_PYTHON, AL_MODEL and AL_IMAGE to run" }, () => {
  let s;
  let pid;
  before(async () => {
    s = await startServer({ python: AL_PYTHON });
    const { project } = await s.call("POST", "/projects", { name: "YOLO", type: "detection", classes: ["car"] });
    pid = project.id;
    await s.waitJob((await s.call("POST", `/projects/${pid}/import-path`, { path: AL_IMAGE })).job);
    await s.call("PATCH", `/projects/${pid}`, { autolabel: { provider: "ultralytics", model: AL_MODEL, conf: 0.25, iou: 0.5, imgsz: 640, classMap: {} } });
  });
  after(async () => {
    await s?.stop();
  });

  test("model info lists the model classes", { timeout: 180_000 }, async () => {
    const info = await s.call("POST", `/projects/${pid}/autolabel/model-info`, {});
    assert.match(info.version, /^\d+\.\d+/);
    assert.ok(info.names.length > 0);
  });

  test("single image and batch", { timeout: 180_000 }, async () => {
    const { images } = await s.call("GET", `/projects/${pid}/images`);
    const r = await s.call("POST", `/projects/${pid}/autolabel/image/${images[0].id}`, { mode: "replace" });
    assert.ok(r.found > 0, `found ${r.found} in ${path.basename(AL_IMAGE)}`);
    assert.ok(r.image.annotations.every((a) => a.source === "model" && a.confidence > 0));
    const job = await s.waitJob((await s.call("POST", `/projects/${pid}/autolabel/batch`, { scope: "all", mode: "replace" })).job);
    assert.equal(job.state, "done", job.message);
    assert.equal(job.result.images, 1);
  });

  test("a missing Python is reported clearly", async () => {
    const bad = await startServer({ python: "C:/no/such/python.exe" });
    try {
      const { project } = await bad.call("POST", "/projects", { name: "x", type: "detection", classes: ["car"] });
      await bad.waitJob((await bad.call("POST", `/projects/${project.id}/import-path`, { path: AL_IMAGE })).job);
      await assert.rejects(bad.call("POST", `/projects/${project.id}/autolabel/batch`, {}), /could not start|ultralytics/);
    } finally {
      await bad.stop();
    }
  });
});
