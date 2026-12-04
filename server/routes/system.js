import express from "express";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { publicJob } from "../lib/jobs.js";
import { badRequest, notFound } from "../lib/util.js";
import { wrap } from "./wrap.js";

/** Settings, jobs, live events, auto-labeling and Google Drive. */
export default function systemRoutes({ store, jobs, autolabel, team, events }) {
  const r = express.Router();

  r.get("/health", (req, res) => res.json({ ok: true, version: process.env.npm_package_version || "0.1.0" }));

  r.get("/settings", wrap(async () => ({ settings: await store.getSettings() })));
  r.patch(
    "/settings",
    wrap(async (req) => {
      const patch = {};
      if (req.body.user) patch.user = { name: String(req.body.user.name || ""), email: String(req.body.user.email || "") };
      if (req.body.python !== undefined) patch.python = String(req.body.python || "");
      return { settings: await store.updateSettings(patch) };
    }),
  );

  // server-sent events: every change (image saved, job progress, sync) is pushed to open browsers
  r.get("/events", (req, res) => {
    res.set({ "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
    res.flushHeaders();
    res.write("retry: 2000\n\n");
    const send = (e) => res.write(`data: ${JSON.stringify(e)}\n\n`);
    events.on("change", send);
    const ping = setInterval(() => res.write(": ping\n\n"), 25_000);
    req.on("close", () => {
      clearInterval(ping);
      events.off("change", send);
    });
  });

  // ------------------------------------------------------------ jobs
  r.get("/jobs", wrap(async (req) => ({ jobs: jobs.list(req.query.projectId).map(publicJob) })));
  r.get(
    "/jobs/:id",
    wrap(async (req) => {
      const j = jobs.get(req.params.id);
      if (!j) throw notFound("job");
      return { job: publicJob(j) };
    }),
  );
  r.post("/jobs/:id/cancel", wrap(async (req) => ({ job: publicJob(jobs.cancel(req.params.id)) })));

  // ------------------------------------------------------------ folder browser (import from / export to this computer)
  r.get(
    "/fs",
    wrap(async (req) => {
      const p = req.query.path;
      if (!p) {
        const roots = process.platform === "win32" ? await windowsDrives() : ["/"];
        return { path: "", parent: null, dirs: [...new Set([os.homedir(), ...roots])].map((d) => ({ name: d, path: d })) };
      }
      const dir = path.resolve(String(p));
      const entries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => {
        throw badRequest(`cannot open ${dir}`);
      });
      const dirs = entries
        .filter((e) => e.isDirectory() && !e.name.startsWith("."))
        .map((e) => ({ name: e.name, path: path.join(dir, e.name) }))
        .sort((a, b) => a.name.localeCompare(b.name));
      const files = entries.filter((e) => e.isFile()).length;
      const parent = path.dirname(dir) === dir ? "" : path.dirname(dir);
      return { path: dir, parent, dirs, files };
    }),
  );

  // ------------------------------------------------------------ auto-label
  const A = "/projects/:pid/autolabel";
  r.post(
    `${A}/image/:iid`,
    wrap(async (req) =>
      autolabel.labelImage(req.params.pid, req.params.iid, {
        mode: req.body.mode,
        apply: req.body.apply !== false,
        override: req.body.settings || {},
        user: await store.userName(),
      }),
    ),
  );
  r.post(
    `${A}/batch`,
    wrap(async (req) => ({
      job: await autolabel.startBatch(req.params.pid, {
        scope: req.body.scope,
        ids: req.body.ids,
        mode: req.body.mode,
        includeApproved: !!req.body.includeApproved,
        override: req.body.settings || {},
        user: await store.userName(),
      }),
    }), 202),
  );
  r.post(`${A}/model-info`, wrap(async (req) => autolabel.modelInfo(req.params.pid, req.body.settings)));

  // ------------------------------------------------------------ Google Drive
  r.get("/drive/status", wrap(async () => team.auth.status()));
  r.put("/drive/client", wrap(async (req) => (await team.auth.setClient(req.body), team.auth.status())));
  r.get(
    "/drive/auth-url",
    wrap(async (req) => {
      const host = req.get("host") || "";
      if (!/^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(host)) throw badRequest("open the tool via localhost to sign in");
      return { url: await team.auth.authUrl(`http://${host}/api/drive/callback`) };
    }),
  );
  r.get("/drive/callback", async (req, res) => {
    try {
      const who = await team.auth.handleCallback(req.query);
      events.emit("change", { type: "drive" });
      res.send(page(`Signed in to Google Drive as ${escapeHtml(who.email || "your account")}. You can close this tab.`));
    } catch (err) {
      res.status(400).send(page(`Sign-in failed: ${escapeHtml(err.message)}`));
    }
  });
  r.post("/drive/disconnect", wrap(async () => (await team.auth.disconnect(), team.auth.status())));
  r.post("/drive/join", wrap(async (req) => {
    const out = await team.join(req.body.folder);
    return { project: out.project, job: publicJob(out.job), existed: out.existed };
  }));

  const D = "/projects/:pid/drive";
  r.get(D, wrap(async (req) => team.projectStatus(req.params.pid)));
  r.post(`${D}/link`, wrap(async (req) => team.link(req.params.pid, req.body)));
  r.post(`${D}/unlink`, wrap(async (req) => team.unlink(req.params.pid)));
  r.post(`${D}/sync`, wrap(async (req) => ({ job: publicJob(team.sync(req.params.pid)) }), 202));
  r.post(`${D}/share`, wrap(async (req) => ({ members: await team.share(req.params.pid, req.body) })));
  r.post(`${D}/auto`, wrap(async (req) => (team.setAuto(req.params.pid, Number(req.body.minutes) || 0), { minutes: Number(req.body.minutes) || 0 })));

  return r;
}

async function windowsDrives() {
  const out = [];
  for (const l of "CDEFGHIJKLMNOPQRSTUVWXYZ") {
    try {
      await fsp.access(`${l}:\\`);
      out.push(`${l}:\\`);
    } catch {
      /* no such drive */
    }
  }
  return out;
}

const escapeHtml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const page = (msg) =>
  `<!doctype html><meta charset="utf-8"><title>Annota</title><body style="font:16px system-ui;padding:40px;background:#111;color:#eee">${msg}<script>setTimeout(()=>window.close(),2500)</script></body>`;
