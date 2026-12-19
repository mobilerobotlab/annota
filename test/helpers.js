import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { createApp } from "../server/app.js";

export async function tempDir(prefix = "annot-test-") {
  return fsp.mkdtemp(path.join(os.tmpdir(), prefix));
}

/** Starts the app on a random port with its own data folder. */
export async function startServer(overrides = {}) {
  const dataDir = overrides.dataDir || (await tempDir());
  const ctx = await createApp({ dataDir, ...overrides });
  const server = await new Promise((resolve) => {
    const s = ctx.app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const call = async (method, url, body) => {
    const res = await fetch(base + url, {
      method,
      headers: body ? { "Content-Type": "application/json" } : {},
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      json = text;
    }
    if (!res.ok) throw Object.assign(new Error(`${method} ${url} -> ${res.status}: ${json.error || text}`), { status: res.status });
    return json;
  };
  const waitJob = async (job) => {
    for (;;) {
      const { job: j } = await call("GET", `/jobs/${job.id}`);
      if (j.state !== "running") return j;
      await new Promise((r) => setTimeout(r, 50));
    }
  };
  return {
    ...ctx,
    dataDir,
    base,
    call,
    waitJob,
    stop: async () => {
      ctx.close();
      await new Promise((r) => server.close(r));
    },
  };
}

/** Writes a simple image with coloured rectangles. */
export async function makeImage(file, width = 320, height = 240, rects = []) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <rect width="100%" height="100%" fill="#336"/>
    ${rects.map((r) => `<rect x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}" fill="${r.fill || "#fc0"}"/>`).join("")}
  </svg>`;
  await fsp.mkdir(path.dirname(file), { recursive: true });
  await sharp(Buffer.from(svg)).jpeg().toFile(file);
}
