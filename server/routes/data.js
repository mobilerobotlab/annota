import express from "express";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import multer from "multer";
import { EXPORT_FORMATS, exportDataset } from "../lib/formats/export.js";
import { importIntoProject } from "../lib/formats/import.js";
import { DEFAULT_VERSION_OPTIONS } from "../lib/versions.js";
import { badRequest, newId, safeFileName } from "../lib/util.js";
import { DirWriter, ZipWriter, extractZip } from "../lib/zip.js";
import { wrap } from "./wrap.js";

/** Import (upload, zip, folder on this computer), dataset versions and export. */
export default function dataRoutes({ store, jobs, versions, config }) {
  const r = express.Router();
  const tmpRoot = path.join(config.dataDir, "tmp");
  const upload = multer({
    storage: multer.diskStorage({
      destination: (req, file, cb) => {
        req.uploadDir ||= path.join(tmpRoot, newId(10));
        fs.mkdir(req.uploadDir, { recursive: true }, (err) => cb(err, req.uploadDir));
      },
      filename: (req, file, cb) => {
        req.uploadCount = (req.uploadCount || 0) + 1;
        cb(null, `${req.uploadCount}_${safeFileName(file.originalname)}`);
      },
    }),
    limits: { fileSize: config.maxUploadMb * 1024 * 1024, files: 20000 },
    // browsers send non-ASCII file names as UTF-8
    defParamCharset: "utf8",
  });

  /**
   * Upload images, label files or zip archives. Each file may carry its relative path (folder uploads) in the
   * matching "paths" field, so YOLO images/ + labels/ layouts survive the upload.
   */
  r.post("/projects/:pid/upload", upload.array("files"), async (req, res, next) => {
    const pid = req.params.pid;
    try {
      store.project(pid);
      if (!req.files?.length) throw badRequest("no files received");
      const paths = [].concat(req.body.paths || []);
      const stage = path.join(req.uploadDir, "dataset");
      await fsp.mkdir(stage, { recursive: true });
      for (const [i, f] of req.files.entries()) {
        const rel = cleanRel(paths[i] || f.originalname) || f.filename;
        if (/\.zip$/i.test(rel)) await extractZip(f.path, path.join(stage, `zip_${i}`));
        else {
          // two names can still map to the same safe name ("a?.jpg", "a*.jpg"): never overwrite a staged file
          let target = path.join(stage, rel);
          for (let n = 2; fs.existsSync(target); n++) {
            const p = path.parse(path.join(stage, rel));
            target = path.join(p.dir, `${p.name}_${n}${p.ext}`);
          }
          await fsp.mkdir(path.dirname(target), { recursive: true });
          await fsp.rename(f.path, target);
        }
      }
      const user = await store.userName();
      const batch = req.body.batch || `Upload ${new Date().toLocaleString("en-GB")}`;
      const job = jobs.start("import", pid, `Import ${req.files.length} ${req.files.length === 1 ? "file" : "files"}`, async (ctx) => {
        try {
          return await importIntoProject(store, pid, stage, { format: req.body.format || "auto", user, batch, ctx, dedupe: req.body.dedupe !== "false" });
        } finally {
          await fsp.rm(req.uploadDir, { recursive: true, force: true });
        }
      });
      res.status(202).json({ job });
    } catch (err) {
      if (req.uploadDir) await fsp.rm(req.uploadDir, { recursive: true, force: true });
      next(err);
    }
  });

  /** Import a folder (or .zip) that is already on this computer: { path, format? }. */
  r.post(
    "/projects/:pid/import-path",
    wrap(async (req) => {
      const pid = req.params.pid;
      store.project(pid);
      const src = path.resolve(String(req.body.path || ""));
      const st = await fsp.stat(src).catch(() => null);
      if (!st) throw badRequest(`${src} does not exist`);
      const user = await store.userName();
      const batch = req.body.batch || path.basename(src);
      const job = jobs.start("import", pid, `Import ${path.basename(src)}`, async (ctx) => {
        let dir = src;
        let tmp = null;
        if (st.isFile()) {
          if (!/\.zip$/i.test(src)) {
            dir = tmp = path.join(tmpRoot, newId(10));
            await fsp.mkdir(dir, { recursive: true });
            await fsp.copyFile(src, path.join(dir, path.basename(src)));
          } else {
            dir = tmp = path.join(tmpRoot, newId(10));
            await extractZip(src, dir);
          }
        }
        try {
          return await importIntoProject(store, pid, dir, { format: req.body.format || "auto", user, batch, ctx, dedupe: req.body.dedupe !== false });
        } finally {
          if (tmp) await fsp.rm(tmp, { recursive: true, force: true });
        }
      });
      return { job };
    }, 202),
  );

  // ------------------------------------------------------------ versions

  r.get("/version-defaults", wrap(async () => ({ options: DEFAULT_VERSION_OPTIONS, formats: EXPORT_FORMATS })));

  r.get("/projects/:pid/versions", wrap(async (req) => ({ versions: await versions.list(req.params.pid) })));

  r.post(
    "/projects/:pid/versions",
    wrap(async (req) => ({ job: await versions.generate(req.params.pid, req.body, await store.userName()) }), 202),
  );

  r.get(
    "/projects/:pid/versions/:vid",
    wrap(async (req) => {
      const { items, ...v } = await versions.get(req.params.pid, req.params.vid);
      return { version: v, preview: items.slice(0, 60).map(({ file, split, augmented, annotations }) => ({ file, split, augmented, annotations: annotations.length })) };
    }),
  );

  r.get("/projects/:pid/versions/:vid/images/*", async (req, res, next) => {
    try {
      const base = versions.dir(req.params.pid, req.params.vid, "images");
      const file = path.resolve(base, req.params[0]);
      if (!file.startsWith(path.resolve(base) + path.sep)) throw badRequest("bad path");
      res.sendFile(file);
    } catch (err) {
      next(err);
    }
  });

  r.delete("/projects/:pid/versions/:vid", wrap(async (req) => (await versions.remove(req.params.pid, req.params.vid), { deleted: true })));

  const datasetOf = async (pid, vid) => {
    const v = await versions.get(pid, vid);
    const p = store.project(pid);
    return {
      name: `${p.name} ${v.name}`,
      projectType: v.projectType,
      multiLabel: v.multiLabel,
      classes: v.classes,
      items: v.items.map((it) => ({ ...it, abs: versions.dir(pid, vid, "images", it.file) })),
    };
  };

  // download a version as a zip: GET .../export?format=yolo
  r.get("/projects/:pid/versions/:vid/export", async (req, res, next) => {
    try {
      const format = req.query.format || "yolo";
      if (!EXPORT_FORMATS[format]) throw badRequest(`unknown format ${format}`);
      const ds = await datasetOf(req.params.pid, req.params.vid);
      const name = `${safeFileName(ds.name, "dataset")}.${format}.zip`;
      res.set("Content-Type", "application/zip");
      res.set("Content-Disposition", `attachment; filename="${name}"`);
      await exportDataset(ds, format, new ZipWriter(res));
    } catch (err) {
      if (res.headersSent) res.destroy(err);
      else next(err);
    }
  });

  // write a version into a folder on this computer: { format, dir }
  r.post(
    "/projects/:pid/versions/:vid/export",
    wrap(async (req) => {
      const format = req.body.format || "yolo";
      if (!EXPORT_FORMATS[format]) throw badRequest(`unknown format ${format}`);
      if (!req.body.dir) throw badRequest("dir is required");
      const dir = path.resolve(req.body.dir);
      const existing = await fsp.readdir(dir).catch(() => []);
      if (existing.length && !req.body.overwrite) throw badRequest(`${dir} is not empty (pass overwrite: true to write into it)`);
      const ds = await datasetOf(req.params.pid, req.params.vid);
      await exportDataset(ds, format, new DirWriter(dir));
      return { dir, format, images: ds.items.length };
    }),
  );

  return r;
}

/** Relative path from the browser, without drive letters, ".." or leading slashes. */
function cleanRel(p) {
  return String(p)
    .replace(/\\/g, "/")
    .split("/")
    .filter((s) => s && s !== "." && s !== ".." && !/:/.test(s))
    .map((s) => safeFileName(s))
    .join("/");
}
