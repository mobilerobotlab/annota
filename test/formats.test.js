import assert from "node:assert/strict";
import fsp from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import yazl from "yazl";
import { makeImage, startServer, tempDir } from "./helpers.js";

const exportTo = async (s, pid, vid, format) => {
  const dir = await tempDir();
  await s.call("POST", `/projects/${pid}/versions/${vid}/export`, { format, dir });
  return dir;
};
const newVersion = async (s, pid, body = {}) => {
  const j = await s.waitJob((await s.call("POST", `/projects/${pid}/versions`, body)).job);
  assert.equal(j.state, "done", j.message);
  return j.result.versionId;
};
const importPath = async (s, pid, p, format) => {
  const j = await s.waitJob((await s.call("POST", `/projects/${pid}/import-path`, { path: p, format })).job);
  assert.equal(j.state, "done", j.message);
  return j.result;
};

describe("Import and export formats", () => {
  let s;
  before(async () => {
    s = await startServer();
  });
  after(async () => {
    await s.stop();
  });

  test("Pascal VOC (JPEGImages + Annotations) imports and round-trips", async () => {
    const src = await tempDir();
    for (let i = 0; i < 3; i++) {
      await makeImage(path.join(src, "JPEGImages", `v${i}.jpg`), 300, 200, [{ x: i * 20, y: 0, w: 10, h: 10 }]);
      await fsp.mkdir(path.join(src, "Annotations"), { recursive: true });
      await fsp.writeFile(
        path.join(src, "Annotations", `v${i}.xml`),
        `<annotation><filename>v${i}.jpg</filename><size><width>300</width><height>200</height></size>
         <object><name>car &amp; van</name><bndbox><xmin>10</xmin><ymin>20</ymin><xmax>110</xmax><ymax>80</ymax></bndbox></object>
         <object><name>person</name><bndbox><xmin>150</xmin><ymin>50</ymin><xmax>170</xmax><ymax>120</ymax></bndbox></object></annotation>`,
      );
    }
    const { project } = await s.call("POST", "/projects", { name: "VOC", type: "detection" });
    const r = await importPath(s, project.id, src);
    assert.equal(r.format, "voc");
    assert.equal(r.annotations, 6);
    assert.deepEqual(r.classesAdded.sort(), ["car & van", "person"]);
    const vid = await newVersion(s, project.id, { split: { train: 100, valid: 0, test: 0 } });
    const out = await exportTo(s, project.id, vid, "voc");
    const xmls = (await fsp.readdir(path.join(out, "train"))).filter((f) => f.endsWith(".xml"));
    assert.equal(xmls.length, 3);
    const xml = await fsp.readFile(path.join(out, "train", xmls[0]), "utf8");
    assert.match(xml, /<name>car &amp; van<\/name>/);
    assert.match(xml, /<xmin>10<\/xmin>/);
    const { project: back } = await s.call("POST", "/projects", { name: "VOC back", type: "detection" });
    assert.equal((await importPath(s, back.id, out)).annotations, 6);
  });

  test("YOLO segmentation polygons import into a segmentation project and export as yolo-seg", async () => {
    const src = await tempDir();
    await makeImage(path.join(src, "images", "p.jpg"), 200, 100);
    await fsp.mkdir(path.join(src, "labels"));
    await fsp.writeFile(path.join(src, "labels", "p.txt"), "0 0.1 0.1 0.5 0.1 0.3 0.9\n");
    await fsp.writeFile(path.join(src, "classes.txt"), "blob\n");
    const { project } = await s.call("POST", "/projects", { name: "Seg", type: "segmentation" });
    await importPath(s, project.id, src);
    const { images } = await s.call("GET", `/projects/${project.id}/images`);
    const { image } = await s.call("GET", `/projects/${project.id}/images/${images[0].id}`);
    assert.equal(image.annotations[0].type, "polygon");
    assert.deepEqual(image.annotations[0].points, [[20, 10], [100, 10], [60, 90]]);
    const vid = await newVersion(s, project.id, { split: { train: 0, valid: 100, test: 0 } });
    const out = await exportTo(s, project.id, vid, "yolo-seg");
    const line = (await fsp.readFile(path.join(out, "valid", "labels", (await fsp.readdir(path.join(out, "valid", "labels")))[0]), "utf8")).trim();
    assert.equal(line, "0 0.1 0.1 0.5 0.1 0.3 0.9");
    // the same polygon becomes its bounding box in a detection project
    const { project: det } = await s.call("POST", "/projects", { name: "Det", type: "detection" });
    await importPath(s, det.id, src);
    const im = (await s.call("GET", `/projects/${det.id}/images`)).images[0];
    const d = (await s.call("GET", `/projects/${det.id}/images/${im.id}`)).image.annotations[0];
    assert.deepEqual(d.bbox, { x: 20, y: 10, w: 80, h: 80 });
  });

  test("classification: class folders import, tags, export to folders and CSV", async () => {
    const src = await tempDir();
    for (const [cls, n] of [["cat", 2], ["dog", 3]]) {
      for (let i = 0; i < n; i++) await makeImage(path.join(src, "train", cls, `${cls}${i}.jpg`), 64, 64, [{ x: i * 5, y: cls === "cat" ? 0 : 30, w: 10, h: 10 }]);
    }
    const { project } = await s.call("POST", "/projects", { name: "Pets", type: "classification" });
    const r = await importPath(s, project.id, src);
    assert.equal(r.format, "folders");
    assert.equal(r.added, 5);
    const { stats } = await s.call("GET", `/projects/${project.id}/stats`);
    assert.equal(stats.byStatus.annotated, 5);
    // single-label project keeps one tag
    const { images } = await s.call("GET", `/projects/${project.id}/images?limit=1`);
    const cls = (await s.call("GET", `/projects/${project.id}`)).project.classes;
    const { image } = await s.call("PATCH", `/projects/${project.id}/images/${images[0].id}`, { tags: ["cat", "dog"] });
    assert.deepEqual(image.tags, [cls.find((c) => c.name === "dog").id]);
    await assert.rejects(s.call("POST", `/projects/${project.id}/autolabel/batch`, {}), /detection and segmentation/);

    const vid = await newVersion(s, project.id);
    const out = await exportTo(s, project.id, vid, "folders");
    const train = await fsp.readdir(path.join(out, "train"));
    assert.deepEqual(train.sort(), ["cat", "dog"]);
    const csv = (await fsp.readFile(path.join(out, "_classes.csv"), "utf8")).trim().split("\n");
    assert.equal(csv[0], "split,filename,cat,dog");
    assert.equal(csv.length, 6);
  });

  test("detection CSV export lists every box", async () => {
    const src = await tempDir();
    await makeImage(path.join(src, "c.jpg"), 100, 100);
    await fsp.writeFile(path.join(src, "c.txt"), "0 0.5 0.5 0.2 0.2\n0 0.2 0.2 0.1 0.1\n");
    await fsp.writeFile(path.join(src, "classes.txt"), "car\n");
    const { project } = await s.call("POST", "/projects", { name: "CSV", type: "detection" });
    await importPath(s, project.id, src);
    const out = await exportTo(s, project.id, await newVersion(s, project.id), "csv");
    const rows = (await fsp.readFile(path.join(out, "_annotations.csv"), "utf8")).trim().split("\n");
    assert.equal(rows.length, 3);
    assert.match(rows[1], /,car,40,40,60,60$/);
  });

  test("a zip of a YOLO dataset uploads through the browser endpoint", async () => {
    const zip = new yazl.ZipFile();
    const tmp = await tempDir();
    await makeImage(path.join(tmp, "z.jpg"), 80, 60);
    zip.addFile(path.join(tmp, "z.jpg"), "ds/train/images/z.jpg");
    zip.addBuffer(Buffer.from("0 0.5 0.5 0.5 0.5\n"), "ds/train/labels/z.txt");
    zip.addBuffer(Buffer.from("names: ['truck']\n"), "ds/data.yaml");
    zip.end();
    const chunks = [];
    for await (const c of zip.outputStream) chunks.push(c);
    const { project } = await s.call("POST", "/projects", { name: "Zip", type: "detection" });
    const form = new FormData();
    form.append("paths", "ds.zip");
    form.append("files", new Blob([Buffer.concat(chunks)]), "ds.zip");
    const res = await fetch(`${s.base}/projects/${project.id}/upload`, { method: "POST", body: form });
    assert.equal(res.status, 202);
    const job = await s.waitJob((await res.json()).job);
    assert.equal(job.result.added, 1);
    assert.deepEqual(job.result.classesAdded, ["truck"]);
    const { stats } = await s.call("GET", `/projects/${project.id}/stats`);
    assert.equal(stats.bySplit.train, 1);
    // the staging folder is removed after the import
    assert.deepEqual(await fsp.readdir(path.join(s.dataDir, "tmp")), []);
  });

  test("zip entries that point outside the target folder are skipped", async () => {
    const zip = new yazl.ZipFile();
    const tmp = await tempDir();
    await makeImage(path.join(tmp, "ok.jpg"), 20, 20);
    zip.addFile(path.join(tmp, "ok.jpg"), "ok.jpg");
    zip.end();
    const chunks = [];
    for await (const c of zip.outputStream) chunks.push(c);
    // yazl refuses "../" names, so patch one into the archive by hand (same length keeps offsets valid)
    const buf = Buffer.from(Buffer.concat(chunks).toString("latin1").replaceAll("ok.jpg", "../x.j"), "latin1");
    const file = path.join(tmp, "slip.zip");
    await fsp.writeFile(file, buf);
    const { extractZip } = await import("../server/lib/zip.js");
    const dest = path.join(tmp, "out");
    // the archive is refused (or the entry skipped); nothing is written outside the target
    const r = await extractZip(file, dest).catch((e) => ({ error: e.message }));
    assert.ok(r.error || r.files === 0, JSON.stringify(r));
    await assert.rejects(fsp.access(path.join(tmp, "x.j")));
  });
});

describe("Auto-label with an HTTP inference endpoint", () => {
  let s;
  let endpoint;
  let pid;
  before(async () => {
    s = await startServer();
    // Roboflow-style endpoint: one car (centre box) and one "person" on every image
    endpoint = http.createServer((req, res) => {
      req.resume();
      req.on("end", () => {
        res.setHeader("Content-Type", "application/json");
        res.end(
          JSON.stringify({
            predictions: [
              { class: "car", confidence: 0.9, x: 50, y: 40, width: 40, height: 20 },
              { class: "person", confidence: 0.8, x: 10, y: 10, width: 8, height: 16 },
              { class: "car", confidence: 0.1, x: 80, y: 60, width: 10, height: 10 },
            ],
          }),
        );
      });
    });
    await new Promise((r) => endpoint.listen(0, "127.0.0.1", r));
    const { project } = await s.call("POST", "/projects", { name: "AL", type: "detection", classes: ["car"] });
    pid = project.id;
    const src = await tempDir();
    for (let i = 0; i < 3; i++) await makeImage(path.join(src, `a${i}.jpg`), 100, 80, [{ x: i * 10, y: 0, w: 5, h: 5 }]);
    await importPath(s, pid, src);
    await s.call("PATCH", `/projects/${pid}`, {
      autolabel: { provider: "http", url: `http://127.0.0.1:${endpoint.address().port}/predict`, conf: 0.25, classMap: {} },
    });
  });
  after(async () => {
    await s.stop();
    endpoint.close();
  });

  test("single image: suggestions without saving, then add mode skips overlapping boxes", async () => {
    const { images } = await s.call("GET", `/projects/${pid}/images?limit=1`);
    const id = images[0].id;
    const preview = await s.call("POST", `/projects/${pid}/autolabel/image/${id}`, { apply: false });
    assert.equal(preview.found, 1, "low-confidence box and unmapped class are dropped");
    assert.deepEqual(preview.unmapped, ["person"]);
    assert.equal((await s.call("GET", `/projects/${pid}/images/${id}`)).image.annotations.length, 0, "apply:false saves nothing");
    const r1 = await s.call("POST", `/projects/${pid}/autolabel/image/${id}`, {});
    assert.equal(r1.image.annotations[0].source, "model");
    assert.deepEqual(r1.image.annotations[0].bbox, { x: 30, y: 30, w: 40, h: 20 });
    const r2 = await s.call("POST", `/projects/${pid}/autolabel/image/${id}`, { mode: "add" });
    assert.equal(r2.added, 0);
  });

  test("batch job with class mapping and new classes", async () => {
    const { job } = await s.call("POST", `/projects/${pid}/autolabel/batch`, { scope: "unannotated", settings: { createClasses: true, classMap: { car: "vehicle" } } });
    const done = await s.waitJob(job);
    assert.equal(done.state, "done", done.message);
    assert.equal(done.result.images, 2);
    const { project, stats } = await s.call("GET", `/projects/${pid}`);
    assert.deepEqual(project.classes.map((c) => c.name).sort(), ["car", "person", "vehicle"]);
    assert.equal(stats.byStatus.unannotated, 0);
    await assert.rejects(s.call("POST", `/projects/${pid}/autolabel/batch`, { scope: "unannotated" }), /no images/);
  });

  test("a failing endpoint is reported per image", async () => {
    const { images } = await s.call("GET", `/projects/${pid}/images?limit=1`);
    await assert.rejects(
      s.call("POST", `/projects/${pid}/autolabel/image/${images[0].id}`, { settings: { url: "http://127.0.0.1:9/none" } }),
      (e) => e.status === 502 && /cannot be reached/.test(e.message),
    );
  });
});
