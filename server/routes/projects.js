import express from "express";
import { wrap } from "./wrap.js";

export default function projectRoutes({ store }) {
  const r = express.Router();

  r.get("/projects", wrap(async () => ({ projects: await store.listProjects() })));

  r.post("/projects", wrap(async (req) => ({ project: await store.createProject(req.body) }), 201));

  r.get(
    "/projects/:pid",
    wrap(async (req) => {
      const project = store.project(req.params.pid);
      return { project, stats: await store.stats(project.id) };
    }),
  );

  r.patch("/projects/:pid", wrap(async (req) => ({ project: await store.updateProject(req.params.pid, req.body) })));

  r.delete("/projects/:pid", wrap(async (req) => (await store.deleteProject(req.params.pid), { deleted: true })));

  r.get("/projects/:pid/stats", wrap(async (req) => ({ stats: await store.stats(req.params.pid) })));

  // classes
  r.post(
    "/projects/:pid/classes",
    wrap(async (req) => {
      const list = Array.isArray(req.body.classes) ? req.body.classes : [req.body];
      return { classes: await store.addClasses(req.params.pid, list), project: store.project(req.params.pid) };
    }, 201),
  );

  r.patch(
    "/projects/:pid/classes/:cid",
    wrap(async (req) => ({ class: await store.updateClass(req.params.pid, req.params.cid, req.body) })),
  );

  r.delete(
    "/projects/:pid/classes/:cid",
    wrap(async (req) => store.deleteClass(req.params.pid, req.params.cid, { mergeInto: req.query.mergeInto })),
  );

  return r;
}
