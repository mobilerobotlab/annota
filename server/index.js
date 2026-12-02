#!/usr/bin/env node
import { createApp } from "./app.js";

const { app, config, close } = await createApp();

const server = app.listen(config.port, config.host, () => {
  console.log(`Annota running at http://${config.host === "0.0.0.0" ? "localhost" : config.host}:${config.port}`);
  console.log(`Data folder: ${config.dataDir}`);
});

server.on("error", (err) => {
  console.error(err.code === "EADDRINUSE" ? `Port ${config.port} is in use. Set PORT to another port.` : err);
  process.exit(1);
});

const shutdown = () => {
  close();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2000).unref();
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
