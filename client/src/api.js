/** Thin client for the REST API. Every call throws an Error with the server's message on failure. */
async function request(method, url, body, { raw = false } = {}) {
  const init = { method, headers: {} };
  if (body instanceof FormData) init.body = body;
  else if (body !== undefined) {
    init.headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(body);
  }
  const res = await fetch(`/api${url}`, init);
  if (raw) return res;
  const text = await res.text();
  let json = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = { error: text };
  }
  if (!res.ok) {
    const err = new Error(json.error || `${res.status} ${res.statusText}`);
    err.status = res.status;
    throw err;
  }
  return json;
}

const qs = (o) =>
  new URLSearchParams(Object.entries(o || {}).filter(([, v]) => v !== undefined && v !== null && v !== "")).toString();

export const api = {
  get: (url) => request("GET", url),
  post: (url, body) => request("POST", url, body ?? {}),
  patch: (url, body) => request("PATCH", url, body),
  put: (url, body) => request("PUT", url, body),
  del: (url) => request("DELETE", url),

  projects: () => request("GET", "/projects"),
  project: (pid) => request("GET", `/projects/${pid}`),
  createProject: (body) => request("POST", "/projects", body),
  updateProject: (pid, body) => request("PATCH", `/projects/${pid}`, body),
  deleteProject: (pid) => request("DELETE", `/projects/${pid}`),

  addClasses: (pid, classes) => request("POST", `/projects/${pid}/classes`, { classes }),
  updateClass: (pid, cid, body) => request("PATCH", `/projects/${pid}/classes/${cid}`, body),
  deleteClass: (pid, cid, mergeInto) => request("DELETE", `/projects/${pid}/classes/${cid}?${qs({ mergeInto })}`),

  images: (pid, filter) => request("GET", `/projects/${pid}/images?${qs(filter)}`),
  imageIds: (pid, filter) => request("GET", `/projects/${pid}/images-ids?${qs(filter)}`),
  image: (pid, iid) => request("GET", `/projects/${pid}/images/${iid}`),
  saveImage: (pid, iid, body) => request("PATCH", `/projects/${pid}/images/${iid}`, body),
  deleteImage: (pid, iid) => request("DELETE", `/projects/${pid}/images/${iid}`),
  bulk: (pid, body) => request("POST", `/projects/${pid}/images-bulk`, body),
  transform: (pid, iid, body) => request("POST", `/projects/${pid}/images/${iid}/transform`, body),
  undoTransform: (pid, iid) => request("POST", `/projects/${pid}/images/${iid}/undo-transform`, {}),
  fileUrl: (pid, im) => `/api/projects/${pid}/images/${im.id}/file?v=${im.hash || im.updatedAt}`,
  thumbUrl: (pid, im) => `/api/projects/${pid}/images/${im.id}/thumb?v=${im.hash || im.updatedAt}`,

  upload: (pid, form) => request("POST", `/projects/${pid}/upload`, form),
  importPath: (pid, body) => request("POST", `/projects/${pid}/import-path`, body),

  versionDefaults: () => request("GET", "/version-defaults"),
  versions: (pid) => request("GET", `/projects/${pid}/versions`),
  version: (pid, vid) => request("GET", `/projects/${pid}/versions/${vid}`),
  generateVersion: (pid, body) => request("POST", `/projects/${pid}/versions`, body),
  deleteVersion: (pid, vid) => request("DELETE", `/projects/${pid}/versions/${vid}`),
  exportToDir: (pid, vid, body) => request("POST", `/projects/${pid}/versions/${vid}/export`, body),
  exportUrl: (pid, vid, format) => `/api/projects/${pid}/versions/${vid}/export?format=${format}`,

  autolabelImage: (pid, iid, body) => request("POST", `/projects/${pid}/autolabel/image/${iid}`, body),
  autolabelBatch: (pid, body) => request("POST", `/projects/${pid}/autolabel/batch`, body),
  modelInfo: (pid, settings) => request("POST", `/projects/${pid}/autolabel/model-info`, { settings }),

  jobs: (projectId) => request("GET", `/jobs?${qs({ projectId })}`),
  job: (id) => request("GET", `/jobs/${id}`),
  cancelJob: (id) => request("POST", `/jobs/${id}/cancel`, {}),

  settings: () => request("GET", "/settings"),
  saveSettings: (body) => request("PATCH", "/settings", body),
  fs: (path) => request("GET", `/fs?${qs({ path })}`),

  driveStatus: () => request("GET", "/drive/status"),
  driveClient: (body) => request("PUT", "/drive/client", body),
  driveAuthUrl: () => request("GET", "/drive/auth-url"),
  driveDisconnect: () => request("POST", "/drive/disconnect", {}),
  driveJoin: (folder) => request("POST", "/drive/join", { folder }),
  projectDrive: (pid) => request("GET", `/projects/${pid}/drive`),
  driveLink: (pid, body) => request("POST", `/projects/${pid}/drive/link`, body),
  driveUnlink: (pid) => request("POST", `/projects/${pid}/drive/unlink`, {}),
  driveSync: (pid) => request("POST", `/projects/${pid}/drive/sync`, {}),
  driveShare: (pid, body) => request("POST", `/projects/${pid}/drive/share`, body),
  driveAuto: (pid, minutes) => request("POST", `/projects/${pid}/drive/auto`, { minutes }),
};

/** Waits for a job to finish, calling onProgress with every update. */
export async function waitForJob(job, onProgress) {
  let j = job;
  while (j.state === "running") {
    onProgress?.(j);
    await new Promise((r) => setTimeout(r, 400));
    j = (await api.job(j.id)).job;
  }
  onProgress?.(j);
  return j;
}

export const STATUS_LABELS = {
  unannotated: "Unannotated",
  annotated: "Annotated",
  approved: "Approved",
  rejected: "Rejected",
};
