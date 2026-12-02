import path from "node:path";
import { fileURLToPath } from "node:url";

export const APP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

/**
 * Runtime configuration, all from environment variables so the same build runs anywhere.
 *
 *   ANNOTATION_DATA_DIR   where projects, images and tokens are stored   (default: ./data)
 *   HOST / PORT           address the HTTP server listens on             (default: 127.0.0.1:5180)
 *   PYTHON                python used by the Ultralytics auto-label worker (default: python / python3)
 */
export function loadConfig(overrides = {}) {
  const dataDir = path.resolve(overrides.dataDir || process.env.ANNOTATION_DATA_DIR || path.join(APP_DIR, "data"));
  return {
    dataDir,
    host: overrides.host || process.env.HOST || "127.0.0.1",
    port: Number(overrides.port || process.env.PORT || 5180),
    python: overrides.python || process.env.PYTHON || (process.platform === "win32" ? "python" : "python3"),
    maxUploadMb: Number(process.env.MAX_UPLOAD_MB || 2048),
  };
}
