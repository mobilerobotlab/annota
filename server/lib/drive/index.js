import { badRequest, readJson } from "../util.js";
import { GoogleAuth } from "./oauth.js";
import { DriveClient, DriveRemote, parseFolderId } from "./remote.js";
import { syncProject } from "./sync.js";

/** Team collaboration through a shared Google Drive folder per project. */
export class TeamSync {
  constructor(store, jobs, config, fetchImpl) {
    this.store = store;
    this.jobs = jobs;
    this.auth = new GoogleAuth(config.dataDir, fetchImpl);
    this.client = new DriveClient(() => this.auth.accessToken(), fetchImpl);
    this.autoTimers = new Map();
    this.autoMinutes = new Map();
  }

  async projectStatus(pid) {
    const p = this.store.project(pid);
    const state = await readJson(this.store.dir(pid, "sync.json"), {});
    return {
      drive: p.drive || null,
      lastSync: state.lastSync || null,
      lastResult: state.lastResult || null,
      autoMinutes: this.autoMinutes.get(pid) || 0,
    };
  }

  /** Links a project to a new folder (create) or to an existing shared folder (folder = id or URL). */
  async link(pid, { folder, create, parentFolder }) {
    const p = this.store.project(pid);
    let f;
    if (create) {
      const parent = parentFolder ? parseFolderId(parentFolder) : undefined;
      f = await this.client.createFolder(`${p.name} (annotation project)`, parent);
    } else {
      const id = parseFolderId(folder);
      if (!id) throw badRequest("paste a Google Drive folder link or id");
      f = await this.client.getFile(id);
      if (f.mimeType !== "application/vnd.google-apps.folder") throw badRequest("that link is not a folder");
    }
    const me = await this.auth.status();
    const members = [...(p.members || [])];
    if (me.email && !members.some((m) => m.email === me.email)) members.push({ email: me.email, name: me.name || me.email, role: "owner" });
    await this.store.updateProject(pid, {
      drive: { folderId: f.id, folderUrl: f.webViewLink || `https://drive.google.com/drive/folders/${f.id}` },
      members,
    });
    return this.projectStatus(pid);
  }

  async unlink(pid) {
    this.stopAuto(pid);
    await this.store.updateProject(pid, { drive: null });
    return this.projectStatus(pid);
  }

  remote(pid) {
    const p = this.store.project(pid);
    if (!p.drive?.folderId) throw badRequest("this project is not linked to a Google Drive folder");
    return new DriveRemote(this.client, p.drive.folderId);
  }

  sync(pid) {
    const remote = this.remote(pid);
    const running = this.jobs.list(pid).find((j) => j.kind === "sync" && j.state === "running");
    if (running) return running;
    return this.jobs.start("sync", pid, "Sync with Google Drive", (ctx) => syncProject(this.store, pid, remote, ctx));
  }

  /** Adds a teammate: shares the Drive folder with them and lists them as a project member. */
  async share(pid, { email, role = "writer", name }) {
    const p = this.store.project(pid);
    if (!p.drive?.folderId) throw badRequest("link the project to Google Drive first");
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email || "")) throw badRequest("a valid e-mail address is required");
    await this.client.share(p.drive.folderId, email, role === "reader" ? "reader" : "writer");
    const members = (p.members || []).filter((m) => m.email !== email);
    members.push({ email, name: name || email, role: role === "reader" ? "viewer" : "annotator" });
    await this.store.updateProject(pid, { members });
    return members;
  }

  /** Creates a local copy of a project a teammate shared (by folder link), then syncs it. */
  async join(folder) {
    const id = parseFolderId(folder);
    if (!id) throw badRequest("paste a Google Drive folder link or id");
    const files = await this.client.listChildren(id, " and name = 'project.json'");
    if (!files.length) throw badRequest("no project.json in that folder: is it an annotation project folder?");
    const remoteProject = JSON.parse((await this.client.download(files[0].id)).toString("utf8"));
    if (this.store.projects.has(remoteProject.id)) {
      return { project: this.store.project(remoteProject.id), job: this.sync(remoteProject.id), existed: true };
    }
    const p = await this.store.createProject({ id: remoteProject.id, name: remoteProject.name, type: remoteProject.type });
    // take the teammate's project.json as it is (classes, settings), so the first sync has nothing to merge
    await this.store.saveProject(
      { ...remoteProject, drive: remoteProject.drive || { folderId: id, folderUrl: `https://drive.google.com/drive/folders/${id}` } },
      { touch: false },
    );
    return { project: this.store.project(p.id), job: this.sync(p.id), existed: false };
  }

  /** Optional background sync every `minutes` (0 = off). */
  setAuto(pid, minutes) {
    this.stopAuto(pid);
    if (!minutes) return;
    const t = setInterval(() => {
      try {
        this.sync(pid);
      } catch {
        /* not linked any more */
      }
    }, Math.max(1, minutes) * 60_000);
    t.unref?.();
    this.autoTimers.set(pid, t);
    this.autoMinutes.set(pid, minutes);
  }

  stopAuto(pid) {
    clearInterval(this.autoTimers.get(pid));
    this.autoTimers.delete(pid);
    this.autoMinutes.delete(pid);
  }
}
