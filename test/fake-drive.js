import assert from "node:assert/strict";
import crypto from "node:crypto";

/**
 * A fake of the Google Drive v3 endpoints the tool uses (files.list / get / create / update / media download),
 * served through a fetch() replacement. Lets the real DriveClient + DriveRemote + sync engine run end to end.
 */
export function fakeDrive({ tokenEmail = "qa@example.com" } = {}) {
  const files = new Map(); // id -> { id, name, mimeType, parents, data, modifiedTime }
  let n = 0;
  const md5 = (b) => crypto.createHash("md5").update(b).digest("hex");
  const meta = (f) => ({
    id: f.id,
    name: f.name,
    mimeType: f.mimeType,
    md5Checksum: f.data ? md5(f.data) : undefined,
    modifiedTime: f.modifiedTime,
    size: f.data ? String(f.data.length) : undefined,
    webViewLink: `https://drive.google.com/drive/folders/${f.id}`,
  });
  const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json" } });
  const add = (props) => {
    const id = `f${String(++n).padStart(12, "0")}`;
    const f = { id, modifiedTime: new Date().toISOString(), parents: [], ...props };
    files.set(id, f);
    return f;
  };
  const root = add({ name: "Team project", mimeType: "application/vnd.google-apps.folder" });

  async function fetchImpl(url, init = {}) {
    const u = new URL(url);
    const method = init.method || "GET";
    if (u.hostname === "oauth2.googleapis.com") {
      // token refresh / revoke of the fake Google account
      if (u.pathname === "/token") return json({ access_token: "fake-token", expires_in: 3600 });
      return new Response(null, { status: 200 });
    }
    assert.match(init.headers?.Authorization || "", /^Bearer /);
    const body = init.body ? Buffer.from(init.body instanceof Uint8Array ? init.body : String(init.body)) : null;
    const idInPath = u.pathname.match(/\/files\/([\w]+)$/)?.[1];
    if (u.pathname === "/drive/v3/files" && method === "GET") {
      const q = u.searchParams.get("q");
      const parent = q.match(/'([\w]+)' in parents/)[1];
      const onlyFolders = q.includes("mimeType = 'application/vnd.google-apps.folder'");
      const name = q.match(/name = '([^']+)'/)?.[1];
      const list = [...files.values()].filter(
        (f) => f.parents.includes(parent) && (!onlyFolders || f.mimeType.endsWith("folder")) && (!name || f.name === name),
      );
      return json({ files: list.map(meta) });
    }
    if (u.pathname === "/drive/v3/files" && method === "POST") {
      const m = JSON.parse(body.toString());
      return json(meta(add({ name: m.name, mimeType: m.mimeType, parents: m.parents || [] })));
    }
    if (u.pathname === "/upload/drive/v3/files" && method === "POST") {
      const boundary = init.headers["Content-Type"].match(/boundary=(.+)$/)[1];
      const raw = body.toString("latin1");
      const parts = raw.split(`--${boundary}`).slice(1, -1);
      const m = JSON.parse(parts[0].split("\r\n\r\n")[1].trim());
      const dataPart = parts[1].slice(parts[1].indexOf("\r\n\r\n") + 4, -2);
      return json(meta(add({ name: m.name, mimeType: "application/octet-stream", parents: m.parents, data: Buffer.from(dataPart, "latin1") })));
    }
    if (u.pathname.startsWith("/upload/drive/v3/files/") && method === "PATCH") {
      const f = files.get(idInPath);
      f.data = body;
      f.modifiedTime = new Date().toISOString();
      return json(meta(f));
    }
    const permFor = u.pathname.match(/\/files\/([\w]+)\/permissions$/)?.[1];
    if (permFor && method === "POST") {
      const p = JSON.parse(body.toString());
      const f = files.get(permFor);
      f.permissions = [...(f.permissions || []), { id: `p${f.permissions?.length || 0}`, ...p }];
      return json({ id: "perm", role: p.role, type: p.type, emailAddress: p.emailAddress });
    }
    if (idInPath && method === "GET") {
      const f = files.get(idInPath);
      if (!f) return json({ error: { message: "File not found" } }, 404);
      if (u.searchParams.get("alt") === "media") return new Response(f.data);
      return json(meta(f));
    }
    throw new Error(`fake drive: unhandled ${method} ${url}`);
  }
  return { fetchImpl, root, files, tokenEmail };
}
