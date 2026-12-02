import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";

export const IMAGE_EXTS = new Set([".jpg", ".jpeg", ".png", ".webp", ".bmp", ".tif", ".tiff", ".gif", ".avif"]);

export const isImageFile = (name) => IMAGE_EXTS.has(path.extname(name).toLowerCase());

/** Short URL-safe random id. */
export function newId(len = 12) {
  return crypto.randomBytes(16).toString("base64url").replace(/[-_]/g, "").slice(0, len) || newId(len);
}

export const now = () => new Date().toISOString();

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export const notFound = (what) => new HttpError(404, `${what} not found`);
export const badRequest = (msg) => new HttpError(400, msg);

/** Writes a file through a temporary file and a rename, so readers never see half a file. */
export async function writeFileAtomic(file, data) {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  await fsp.writeFile(tmp, data);
  for (let i = 0; ; i++) {
    try {
      await fsp.rename(tmp, file);
      return;
    } catch (err) {
      // Windows: a reader (virus scanner, indexer) can hold the target for a moment
      if (i >= 5 || !["EPERM", "EACCES", "EBUSY"].includes(err.code)) {
        await fsp.rm(tmp, { force: true });
        throw err;
      }
      await new Promise((r) => setTimeout(r, 40 * (i + 1)));
    }
  }
}

export const writeJson = (file, obj) => writeFileAtomic(file, JSON.stringify(obj, null, 2) + "\n");

export async function readJson(file, fallback) {
  try {
    return JSON.parse(await fsp.readFile(file, "utf8"));
  } catch (err) {
    if (fallback !== undefined && (err.code === "ENOENT" || err instanceof SyntaxError)) return fallback;
    throw err;
  }
}

export const exists = (p) => fs.existsSync(p);

export async function hashFile(file, algo = "md5") {
  return crypto.createHash(algo).update(await fsp.readFile(file)).digest("hex");
}

export const hashBuffer = (buf, algo = "md5") => crypto.createHash(algo).update(buf).digest("hex");

/** Recursively lists files below `dir` (relative paths with forward slashes). */
export async function walk(dir, { maxDepth = 12 } = {}) {
  const out = [];
  async function rec(d, rel, depth) {
    let entries;
    try {
      entries = await fsp.readdir(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (e.name.startsWith(".") || e.name === "node_modules" || e.name === "__MACOSX") continue;
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (depth < maxDepth) await rec(path.join(d, e.name), r, depth + 1);
      } else if (e.isFile()) out.push(r);
    }
  }
  await rec(dir, "", 0);
  return out.sort();
}

/** Deterministic PRNG (mulberry32) so dataset versions can be reproduced from their seed. */
export function rng(seed) {
  let a = seed >>> 0 || 0x9e3779b9;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  next.range = (lo, hi) => lo + (hi - lo) * next();
  next.int = (lo, hi) => Math.floor(next.range(lo, hi + 1));
  next.chance = (p) => next() < p;
  return next;
}

export function hashString(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/**
 * File-name-safe version of a user supplied name. Letters and digits of every script are kept (a Bangla or Chinese
 * file name stays readable and two different names never collapse into one); only characters that are not allowed
 * in file names, control characters and leading dots are replaced.
 */
export function safeFileName(name, fallback = "file") {
  const base = String(name || "")
    .normalize("NFC")
    .replace(/[^\p{L}\p{M}\p{N}._\- ]+/gu, "_")
    .replace(/\s+/g, "_")
    .replace(/^[._]+/, "")
    .replace(/\.+$/, "");
  // keep the extension when a long name is shortened
  const ext = /\.[\p{L}\p{N}]{1,8}$/u.exec(base)?.[0] || "";
  const out = base.length > 120 ? base.slice(0, 120 - ext.length) + ext : base;
  return out && out !== ext ? out : fallback + ext;
}

/** Runs `fn` over `items` with at most `limit` running at once. */
export async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const idx = i++;
      results[idx] = await fn(items[idx], idx);
    }
  });
  await Promise.all(workers);
  return results;
}

export const CLASS_COLORS = [
  "#ff6b6b", "#4dabf7", "#51cf66", "#fcc419", "#cc5de8", "#ff922b", "#22b8cf", "#f06595",
  "#94d82d", "#5c7cfa", "#20c997", "#e64980", "#fab005", "#7950f2", "#15aabf", "#fd7e14",
];
