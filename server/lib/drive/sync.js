import fsp from "node:fs/promises";
import path from "node:path";
import { hashBuffer, mapLimit, now, readJson, writeFileAtomic, writeJson } from "../util.js";

/**
 * Two-way sync of one project with a remote folder (Google Drive, or any object with list/download/upload).
 *
 * Synced files: project.json, images/*, records/* (one record per image). Files are compared by MD5, which Drive
 * reports for every file, against the MD5 both sides agreed on at the last sync (kept in sync.json):
 *
 *   only local changed   -> upload          only remote changed -> download
 *   both changed         -> merge: records keep the newer `updatedAt` (the other version is saved under
 *                           conflicts/), project.json merges classes and members, images keep the newer file
 *
 * Nothing is ever deleted remotely: deleting an image marks its record (deletedAt), and that record syncs.
 */
export async function syncProject(store, pid, remote, ctx = {}) {
  const dir = store.dir(pid);
  const stateFile = path.join(dir, "sync.json");
  const state = await readJson(stateFile, { files: {}, hashes: {} });
  state.files ||= {};
  state.hashes ||= {};
  const progress = ctx.progress || (() => {});
  const message = ctx.message || (() => {});

  message("Reading local files");
  const local = await localFiles(dir, state);
  message("Reading the Drive folder");
  const remoteFiles = await remote.list();

  const uploads = [];
  const downloads = [];
  const merges = [];
  for (const rel of new Set([...local.keys(), ...remoteFiles.keys()])) {
    const L = local.get(rel)?.md5;
    const R = remoteFiles.get(rel)?.md5;
    const base = state.files[rel];
    if (L && R && L === R) {
      state.files[rel] = L;
      continue;
    }
    if (L && !R) uploads.push(rel);
    else if (!L && R) downloads.push(rel);
    else {
      const localChanged = L !== base;
      const remoteChanged = R !== base;
      if (localChanged && !remoteChanged) uploads.push(rel);
      else if (remoteChanged && !localChanged) downloads.push(rel);
      else merges.push(rel);
    }
  }
  // images before records, records before project.json: a teammate never gets a record without its image
  const rank = (rel) => (rel.startsWith("images/") ? 0 : rel.startsWith("records/") ? 1 : 2);
  const byRank = (a, b) => rank(a) - rank(b) || a.localeCompare(b);
  uploads.sort(byRank);
  downloads.sort(byRank);
  merges.sort(byRank);

  const total = uploads.length + downloads.length + merges.length;
  const result = { uploaded: 0, downloaded: 0, merged: 0, conflicts: [], errors: 0 };
  let done = 0;
  progress(0, total);
  const reloadRecords = new Set();
  let reloadProject = false;

  const step = async (rel, fn) => {
    if (ctx.cancelled) return;
    try {
      await fn();
    } catch (err) {
      result.errors++;
      ctx.error?.(`${rel}: ${err.message}`);
    }
    progress(++done, total, rel);
  };

  const writeLocal = async (rel, buf) => {
    await writeFileAtomic(path.join(dir, rel), buf);
    const md5 = hashBuffer(buf);
    const st = await fsp.stat(path.join(dir, rel));
    state.hashes[rel] = { md5, size: st.size, mtimeMs: st.mtimeMs };
    if (rel.startsWith("records/")) reloadRecords.add(path.basename(rel, ".json"));
    if (rel.startsWith("images/")) await store.dropThumb(pid, path.parse(rel).name);
    if (rel === "project.json") reloadProject = true;
    return md5;
  };

  for (const group of [0, 1, 2]) {
    const ups = uploads.filter((r) => rank(r) === group);
    const downs = downloads.filter((r) => rank(r) === group);
    await mapLimit(ups, 4, (rel) =>
      step(rel, async () => {
        const buf = await fsp.readFile(path.join(dir, rel));
        const entry = await remote.upload(rel, buf, remoteFiles.get(rel));
        state.files[rel] = entry.md5 || hashBuffer(buf);
        result.uploaded++;
      }),
    );
    await mapLimit(downs, 4, (rel) =>
      step(rel, async () => {
        const buf = await remote.download(remoteFiles.get(rel));
        state.files[rel] = await writeLocal(rel, buf);
        result.downloaded++;
      }),
    );
    for (const rel of merges.filter((r) => rank(r) === group)) {
      await step(rel, async () => {
        const remoteEntry = remoteFiles.get(rel);
        const lbuf = await fsp.readFile(path.join(dir, rel));
        const rbuf = await remote.download(remoteEntry);
        let out;
        if (rel === "project.json") {
          out = Buffer.from(JSON.stringify(mergeProject(JSON.parse(lbuf), JSON.parse(rbuf)), null, 2) + "\n");
        } else if (rel.startsWith("records/")) {
          const l = JSON.parse(lbuf);
          const r = JSON.parse(rbuf);
          const localWins = (l.updatedAt || "") > (r.updatedAt || "");
          const loser = localWins ? r : l;
          out = localWins ? lbuf : rbuf;
          const conflict = path.join(dir, "conflicts", `${path.basename(rel, ".json")}.${Date.now()}.json`);
          await writeJson(conflict, loser);
          result.conflicts.push({ file: rel, kept: localWins ? "local" : "remote", savedTo: path.relative(dir, conflict) });
        } else {
          const st = await fsp.stat(path.join(dir, rel));
          out = new Date(remoteEntry.modifiedTime).getTime() > st.mtimeMs ? rbuf : lbuf;
        }
        const md5 = hashBuffer(out);
        if (md5 !== hashBuffer(lbuf)) await writeLocal(rel, out);
        if (md5 !== remoteEntry.md5) await remote.upload(rel, out, remoteEntry);
        state.files[rel] = md5;
        result.merged++;
      });
    }
  }

  for (const iid of reloadRecords) await store.reloadRecord(pid, iid);
  if (reloadProject) await store.reloadProject(pid);
  state.lastSync = now();
  state.lastResult = { ...result, conflicts: result.conflicts.length };
  await writeJson(stateFile, state);
  return result;
}

/** Local files that take part in sync, with MD5s (cached by size + mtime, so unchanged images are not re-read). */
async function localFiles(dir, state) {
  const out = new Map();
  const add = async (rel) => {
    const abs = path.join(dir, rel);
    let st;
    try {
      st = await fsp.stat(abs);
    } catch {
      return;
    }
    const c = state.hashes[rel];
    let md5 = c && c.size === st.size && c.mtimeMs === st.mtimeMs ? c.md5 : null;
    if (!md5) {
      md5 = hashBuffer(await fsp.readFile(abs));
      state.hashes[rel] = { md5, size: st.size, mtimeMs: st.mtimeMs };
    }
    out.set(rel, { md5 });
  };
  await add("project.json");
  for (const sub of ["images", "records"]) {
    let names = [];
    try {
      names = await fsp.readdir(path.join(dir, sub));
    } catch {
      /* empty */
    }
    await mapLimit(
      names.filter((n) => !n.endsWith(".tmp")),
      16,
      (n) => add(`${sub}/${n}`),
    );
  }
  return out;
}

/**
 * Merges two copies of project.json. Settings come from the newer copy; classes and members are the union.
 * For the same class id the newer copy wins (a rename). Class ids of team projects are random (see Store), so two
 * people adding classes offline do not collide.
 */
export function mergeProject(a, b) {
  const [older, newer] = (a.updatedAt || "") > (b.updatedAt || "") ? [b, a] : [a, b];
  const ids = new Set(newer.classes.map((c) => c.id));
  const classes = [...newer.classes, ...older.classes.filter((c) => !ids.has(c.id))];
  const members = new Map();
  for (const m of [...(older.members || []), ...(newer.members || [])]) members.set((m.email || m.name || "").toLowerCase(), m);
  return { ...newer, classes, members: [...members.values()], updatedAt: newer.updatedAt };
}
