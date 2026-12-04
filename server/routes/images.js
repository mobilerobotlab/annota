import express from "express";
import { editImage } from "../lib/edit.js";
import { renderOverlay } from "../lib/imageops.js";
import { badRequest } from "../lib/util.js";
import { wrap } from "./wrap.js";

export default function imageRoutes({ store }) {
  const r = express.Router();
  const P = "/projects/:pid/images";

  r.get(P, wrap(async (req) => store.listImages(req.params.pid, req.query)));

  // ids of all images matching the filter (editor navigation)
  r.get(`${P}-ids`, wrap(async (req) => ({ ids: await store.imageIds(req.params.pid, req.query) })));

  r.get(
    `${P}/:iid`,
    wrap(async (req) => {
      const image = await store.getImage(req.params.pid, req.params.iid);
      return { image, history: await store.historyCount(req.params.pid, image.id) };
    }),
  );

  r.get(`${P}/:iid/file`, async (req, res, next) => {
    try {
      const rec = await store.getImage(req.params.pid, req.params.iid, { includeDeleted: true });
      res.set("Cache-Control", "private, max-age=31536000, immutable"); // URLs carry ?v=<hash>
      res.sendFile(store.imageFile(req.params.pid, rec));
    } catch (err) {
      next(err);
    }
  });

  r.get(`${P}/:iid/thumb`, async (req, res, next) => {
    try {
      res.set("Cache-Control", "private, max-age=31536000, immutable");
      res.sendFile(await store.thumbnail(req.params.pid, req.params.iid));
    } catch (err) {
      next(err);
    }
  });

  // image with annotations drawn on it (and a pixel grid): what the MCP server shows to an AI agent
  r.get(`${P}/:iid/render`, async (req, res, next) => {
    try {
      const rec = await store.getImage(req.params.pid, req.params.iid);
      const buf = await renderOverlay(store.imageFile(req.params.pid, rec), rec, store.project(req.params.pid).classes, {
        maxSize: Math.min(4096, Number(req.query.max) || 1024),
        grid: req.query.grid !== "false",
        labels: req.query.labels !== "false",
      });
      res.type("jpeg").send(buf);
    } catch (err) {
      next(err);
    }
  });

  r.patch(
    `${P}/:iid`,
    wrap(async (req) => ({
      image: await store.updateImage(req.params.pid, req.params.iid, req.body, { user: await store.userName() }),
    })),
  );

  r.delete(`${P}/:iid`, wrap(async (req) => store.deleteImage(req.params.pid, req.params.iid, { user: await store.userName() })));

  // rotate / flip / crop / resize / pad the image and move its annotations with it
  r.post(
    `${P}/:iid/transform`,
    wrap(async (req) => {
      if (!Array.isArray(req.body.ops) || !req.body.ops.length) throw badRequest("ops must be a non-empty list");
      const out = await editImage(store, req.params.pid, req.params.iid, req.body, await store.userName());
      return { ...out, history: await store.historyCount(req.params.pid, req.params.iid) };
    }),
  );

  r.post(
    `${P}/:iid/undo-transform`,
    wrap(async (req) => {
      const image = await store.undoImageEdit(req.params.pid, req.params.iid, { user: await store.userName() });
      return { image, history: await store.historyCount(req.params.pid, req.params.iid) };
    }),
  );

  // one change applied to many images: { ids, patch: { status | assignee | split }, delete: true }
  r.post(
    `${P}-bulk`,
    wrap(async (req) => {
      const { ids, patch, delete: del } = req.body;
      if (!Array.isArray(ids) || !ids.length) throw badRequest("ids must be a non-empty list");
      const user = await store.userName();
      let changed = 0;
      const errors = [];
      for (const id of ids) {
        try {
          if (del) await store.deleteImage(req.params.pid, id, { user });
          else {
            const allowed = {};
            for (const k of ["status", "assignee", "split"]) if (patch?.[k] !== undefined) allowed[k] = patch[k];
            await store.updateImage(req.params.pid, id, allowed, { user });
          }
          changed++;
        } catch (err) {
          errors.push(`${id}: ${err.message}`);
        }
      }
      return { changed, errors };
    }),
  );

  return r;
}
