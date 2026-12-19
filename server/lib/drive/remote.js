import { mapLimit } from "../util.js";

/**
 * A project folder on Google Drive, seen as a flat set of files addressed by relative path:
 *   project.json, images/<file>, records/<file>
 * Talks to the Drive v3 REST API with plain fetch.
 */
const API = "https://www.googleapis.com/drive/v3";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3";
const FOLDER = "application/vnd.google-apps.folder";
export const SUBFOLDERS = ["images", "records"];

/** Accepts a folder id or any Drive folder URL. */
export function parseFolderId(input) {
  const s = String(input || "").trim();
  const m = s.match(/\/folders\/([\w-]{10,})/) || s.match(/[?&]id=([\w-]{10,})/);
  if (m) return m[1];
  if (/^[\w-]{10,}$/.test(s)) return s;
  return null;
}

export class DriveClient {
  constructor(getToken, fetchImpl = globalThis.fetch) {
    this.getToken = getToken;
    this.fetch = fetchImpl;
  }

  async call(url, init = {}, { raw = false, retries = 4 } = {}) {
    for (let attempt = 0; ; attempt++) {
      const token = await this.getToken();
      const res = await this.fetch(url, { ...init, headers: { ...(init.headers || {}), Authorization: `Bearer ${token}` } });
      if (res.ok) return raw ? Buffer.from(await res.arrayBuffer()) : res.status === 204 ? null : res.json();
      const text = await res.text();
      // rate limits and server hiccups: back off and retry
      if ((res.status === 429 || res.status >= 500 || /rateLimitExceeded|userRateLimitExceeded/.test(text)) && attempt < retries) {
        await new Promise((r) => setTimeout(r, 500 * 2 ** attempt + Math.random() * 300));
        continue;
      }
      let msg = text;
      try {
        msg = JSON.parse(text).error?.message || text;
      } catch {
        /* keep text */
      }
      const err = new Error(`Google Drive: ${msg.slice(0, 300)} (${res.status})`);
      err.status = res.status === 404 ? 404 : 502;
      throw err;
    }
  }

  async listChildren(folderId, extraQuery = "") {
    const out = [];
    let pageToken;
    do {
      const q = new URLSearchParams({
        q: `'${folderId}' in parents and trashed = false${extraQuery}`,
        fields: "nextPageToken, files(id, name, mimeType, md5Checksum, modifiedTime, size)",
        pageSize: "1000",
        supportsAllDrives: "true",
        includeItemsFromAllDrives: "true",
      });
      if (pageToken) q.set("pageToken", pageToken);
      const res = await this.call(`${API}/files?${q}`);
      out.push(...res.files);
      pageToken = res.nextPageToken;
    } while (pageToken);
    return out;
  }

  getFile(id) {
    return this.call(`${API}/files/${id}?fields=id,name,mimeType,webViewLink,capabilities&supportsAllDrives=true`);
  }

  createFolder(name, parentId) {
    return this.call(`${API}/files?fields=id,name,webViewLink&supportsAllDrives=true`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, mimeType: FOLDER, ...(parentId ? { parents: [parentId] } : {}) }),
    });
  }

  download(id) {
    return this.call(`${API}/files/${id}?alt=media&supportsAllDrives=true`, {}, { raw: true });
  }

  /** Creates a file (multipart upload) or replaces the content of an existing one. */
  upload({ name, parentId, data, mimeType = "application/octet-stream", fileId }) {
    const fields = "id,name,md5Checksum,modifiedTime,size";
    if (fileId) {
      return this.call(`${UPLOAD}/files/${fileId}?uploadType=media&fields=${fields}&supportsAllDrives=true`, {
        method: "PATCH",
        headers: { "Content-Type": mimeType },
        body: data,
      });
    }
    const boundary = `----annota-${Date.now().toString(16)}`;
    const meta = JSON.stringify({ name, parents: [parentId] });
    const body = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n`),
      Buffer.from(`--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`),
      data,
      Buffer.from(`\r\n--${boundary}--`),
    ]);
    return this.call(`${UPLOAD}/files?uploadType=multipart&fields=${fields}&supportsAllDrives=true`, {
      method: "POST",
      headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
      body,
    });
  }

  share(fileId, email, role = "writer") {
    return this.call(`${API}/files/${fileId}/permissions?sendNotificationEmail=true&supportsAllDrives=true`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "user", role, emailAddress: email }),
    });
  }

  listPermissions(fileId) {
    return this.call(
      `${API}/files/${fileId}/permissions?fields=permissions(id,emailAddress,displayName,role)&supportsAllDrives=true`,
    ).then((r) => r.permissions || []);
  }
}

const mimeOf = (rel) =>
  rel.endsWith(".json")
    ? "application/json"
    : ({ jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif", avif: "image/avif" })[
        rel.split(".").pop().toLowerCase()
      ] || "application/octet-stream";

/** Remote side of the sync engine for one project folder. */
export class DriveRemote {
  constructor(client, rootId) {
    this.client = client;
    this.rootId = rootId;
    this.folders = null;
  }

  async ensureFolders() {
    if (this.folders) return this.folders;
    const children = await this.client.listChildren(this.rootId, ` and mimeType = '${FOLDER}'`);
    this.folders = { "": this.rootId };
    for (const name of SUBFOLDERS) {
      const f = children.find((c) => c.name === name) || (await this.client.createFolder(name, this.rootId));
      this.folders[name] = f.id;
    }
    return this.folders;
  }

  /** Map of relative path -> { id, md5, modifiedTime, size } */
  async list() {
    const folders = await this.ensureFolders();
    const out = new Map();
    const lists = await mapLimit(Object.entries(folders), 3, async ([sub, id]) => [sub, await this.client.listChildren(id)]);
    for (const [sub, files] of lists) {
      for (const f of files) {
        if (f.mimeType === FOLDER) continue;
        if (!sub && f.name !== "project.json") continue;
        const rel = sub ? `${sub}/${f.name}` : f.name;
        out.set(rel, { id: f.id, md5: f.md5Checksum, modifiedTime: f.modifiedTime, size: Number(f.size || 0) });
      }
    }
    return out;
  }

  download(entry) {
    return this.client.download(entry.id);
  }

  async upload(rel, data, entry) {
    const folders = await this.ensureFolders();
    const sub = rel.includes("/") ? rel.slice(0, rel.indexOf("/")) : "";
    const f = await this.client.upload({
      name: rel.slice(rel.lastIndexOf("/") + 1),
      parentId: folders[sub],
      data,
      mimeType: mimeOf(rel),
      fileId: entry?.id,
    });
    return { id: f.id, md5: f.md5Checksum, modifiedTime: f.modifiedTime, size: Number(f.size || 0) };
  }
}
