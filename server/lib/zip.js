import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import yauzl from "yauzl";
import yazl from "yazl";

/** Output targets for exporters: a zip stream or a folder on disk. Both offer addFile / addBuffer / finish. */
export class ZipWriter {
  constructor(outStream) {
    this.zip = new yazl.ZipFile();
    this.zip.outputStream.pipe(outStream);
    this.done = new Promise((resolve, reject) => {
      outStream.on("finish", resolve);
      outStream.on("close", resolve);
      outStream.on("error", reject);
    });
  }

  addFile(rel, abs) {
    this.zip.addFile(abs, rel, { compress: !/\.(jpe?g|png|webp|gif|avif)$/i.test(rel) });
  }

  addBuffer(rel, buf) {
    this.zip.addBuffer(Buffer.isBuffer(buf) ? buf : Buffer.from(buf), rel);
  }

  async finish() {
    this.zip.end();
    await this.done;
  }
}

export class DirWriter {
  constructor(dir) {
    this.dir = path.resolve(dir);
    this.pending = [];
  }

  target(rel) {
    const out = path.resolve(this.dir, rel);
    if (!out.startsWith(this.dir + path.sep)) throw new Error(`refusing to write outside ${this.dir}: ${rel}`);
    return out;
  }

  addFile(rel, abs) {
    const out = this.target(rel);
    this.pending.push(fsp.mkdir(path.dirname(out), { recursive: true }).then(() => fsp.copyFile(abs, out)));
  }

  addBuffer(rel, buf) {
    const out = this.target(rel);
    this.pending.push(fsp.mkdir(path.dirname(out), { recursive: true }).then(() => fsp.writeFile(out, buf)));
  }

  async finish() {
    await Promise.all(this.pending);
  }
}

/**
 * Extracts a zip archive into `dest`. Entries that would land outside `dest` ("zip slip") are skipped, and the total
 * size is capped to protect against zip bombs.
 */
export function extractZip(zipFile, dest, { maxBytes = 20 * 1024 ** 3 } = {}) {
  const root = path.resolve(dest);
  return new Promise((resolve, reject) => {
    yauzl.open(zipFile, { lazyEntries: true }, (err, zip) => {
      if (err) return reject(err);
      let total = 0;
      let count = 0;
      zip.on("error", reject);
      zip.on("end", () => resolve({ files: count }));
      zip.on("entry", (entry) => {
        const out = path.resolve(root, entry.fileName);
        if (!out.startsWith(root + path.sep) || /\/$/.test(entry.fileName)) return zip.readEntry();
        total += entry.uncompressedSize;
        if (total > maxBytes) {
          zip.close();
          return reject(new Error("archive is too large"));
        }
        zip.openReadStream(entry, async (e, stream) => {
          if (e) return reject(e);
          await fsp.mkdir(path.dirname(out), { recursive: true });
          const ws = fs.createWriteStream(out);
          stream.pipe(ws);
          ws.on("finish", () => {
            count++;
            zip.readEntry();
          });
          ws.on("error", reject);
        });
      });
      zip.readEntry();
    });
  });
}
