import { EventEmitter } from "node:events";
import fs from "node:fs";
import path from "node:path";
import express from "express";
import { AutoLabeler } from "./lib/autolabel/index.js";
import { APP_DIR, loadConfig } from "./lib/config.js";
import { TeamSync } from "./lib/drive/index.js";
import { JobManager } from "./lib/jobs.js";
import { Store } from "./lib/store.js";
import { Versions } from "./lib/versions.js";
import dataRoutes from "./routes/data.js";
import imageRoutes from "./routes/images.js";
import projectRoutes from "./routes/projects.js";
import systemRoutes from "./routes/system.js";

/** Builds the application (used by server/index.js and by the tests). */
export async function createApp(overrides = {}) {
  const config = loadConfig(overrides);
  const events = new EventEmitter();
  events.setMaxListeners(200);
  const store = await new Store(config.dataDir, events).init();
  const jobs = new JobManager(events);
  const versions = new Versions(store, jobs);
  const autolabel = new AutoLabeler(store, jobs, config);
  const team = new TeamSync(store, jobs, config, overrides.fetch);
  const ctx = { config, events, store, jobs, versions, autolabel, team };

  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "50mb" }));

  // The API can read and write files on this computer; refuse requests from other web sites (DNS rebinding / CSRF).
  app.use("/api", (req, res, next) => {
    const host = (req.get("host") || "").replace(/:\d+$/, "");
    const allowedHosts = ["127.0.0.1", "localhost", "[::1]", ...(process.env.ALLOWED_HOSTS || "").split(",").filter(Boolean)];
    if (!allowedHosts.includes(host)) return res.status(403).json({ error: "host not allowed" });
    const origin = req.get("origin");
    if (origin && !/^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(origin) && !allowedHosts.some((h) => origin.includes(`//${h}`))) {
      return res.status(403).json({ error: "cross-origin request refused" });
    }
    next();
  });

  app.use("/api", projectRoutes(ctx), imageRoutes(ctx), dataRoutes(ctx), systemRoutes(ctx));
  app.use("/api", (req, res) => res.status(404).json({ error: `no route ${req.method} ${req.path}` }));

  const dist = path.join(APP_DIR, "dist");
  if (fs.existsSync(dist)) {
    app.use(express.static(dist, { index: false, maxAge: "1h" }));
    app.get("*", (req, res) => res.sendFile(path.join(dist, "index.html")));
  }

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    const status = err.status || (err.code === "LIMIT_FILE_SIZE" ? 413 : 500);
    // errors with a known cause (err.status set) are reported to the client only
    if (status >= 500 && !err.status) console.error(err);
    res.status(status).json({ error: err.message || "internal error" });
  });

  return { app, ...ctx, close: () => autolabel.stop() };
}
