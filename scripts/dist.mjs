#!/usr/bin/env node
/**
 * Builds the Windows installer with electron-builder (release/Annota-Setup-<version>.exe).
 * Electron and electron-builder downloads are cached in .cache/ inside this folder.
 */
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const env = {
  ...process.env,
  ELECTRON_CACHE: process.env.ELECTRON_CACHE || path.join(root, ".cache", "electron"),
  ELECTRON_BUILDER_CACHE: process.env.ELECTRON_BUILDER_CACHE || path.join(root, ".cache", "electron-builder"),
};
const cli = path.join(root, "node_modules", "electron-builder", "cli.js");
const r = spawnSync(process.execPath, [cli, "--win", "nsis", ...process.argv.slice(2)], { cwd: root, env, stdio: "inherit" });
process.exit(r.status ?? 1);
