import { useRef, useState } from "react";
import { api, waitForJob } from "../api.js";
import { Icon } from "../components/icons.jsx";
import { Field, FolderBrowser, JobCard, PageHead, plural, useToast } from "../components/ui.jsx";

/** Upload images, label files, folders or zip archives; or import a folder that is already on this computer. */
export default function UploadPage({ pid, reload }) {
  const toast = useToast();
  const [files, setFiles] = useState([]);
  const [drag, setDrag] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(0);
  const [job, setJob] = useState(null);
  const [batch, setBatch] = useState("");
  const [format, setFormat] = useState("auto");
  const [browse, setBrowse] = useState(false);
  const fileInput = useRef();
  const dirInput = useRef();

  const addFiles = (list) => setFiles((f) => [...f, ...list.map((file) => ({ file, path: file.webkitRelativePath || file.relPath || file.name }))]);

  const onDrop = async (e) => {
    e.preventDefault();
    setDrag(false);
    const items = [...(e.dataTransfer.items || [])];
    if (items.length && items[0].webkitGetAsEntry) {
      const out = [];
      await Promise.all(items.map((it) => readEntry(it.webkitGetAsEntry(), "", out)));
      addFiles(out);
    } else addFiles([...e.dataTransfer.files]);
  };

  const start = async () => {
    if (!files.length) return;
    setBusy(true);
    setJob(null);
    try {
      const form = new FormData();
      for (const { file, path } of files) {
        form.append("paths", path);
        form.append("files", file, file.name);
      }
      if (batch) form.append("batch", batch);
      form.append("format", format);
      const { job } = await uploadWithProgress(`/api/projects/${pid}/upload`, form, setSent);
      setFiles([]);
      const done = await waitForJob(job, setJob);
      if (done.state === "done") toast(`${plural(done.result.added, "image")} imported, ${plural(done.result.annotations, "annotation")}`, "ok");
      else if (done.state === "failed") toast(done.message, "error");
      reload();
    } catch (e) {
      toast(e.message, "error");
    } finally {
      setBusy(false);
      setSent(0);
    }
  };

  const importPath = async (path) => {
    setBrowse(false);
    try {
      const { job } = await api.importPath(pid, { path, format, batch: batch || undefined });
      const done = await waitForJob(job, setJob);
      if (done.state === "done") toast(`${plural(done.result.added, "image")} imported, ${plural(done.result.annotations, "annotation")}`, "ok");
      else if (done.state === "failed") toast(done.message, "error");
      reload();
    } catch (e) {
      toast(e.message, "error");
    }
  };

  const total = files.reduce((s, f) => s + f.file.size, 0);
  const images = files.filter((f) => /\.(jpe?g|png|webp|gif|avif|tiff?)$/i.test(f.path)).length;

  return (
    <>
      <PageHead title="Upload" />
      <div
        className={`dropzone ${drag ? "drag" : ""}`}
        onDragOver={(e) => {
          e.preventDefault();
          setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={onDrop}
      >
        <div className="drop-icon">
          <Icon name="upload" size={28} />
        </div>
        <h3>Drop images, folders or a .zip archive</h3>
        <p className="muted small">Supported annotations: YOLO, COCO JSON, Pascal VOC XML, class folders.</p>
        <div className="row center">
          <button onClick={() => fileInput.current.click()}>Select files</button>
          <button onClick={() => dirInput.current.click()}>Select folder</button>
          <button onClick={() => setBrowse(true)} title="Read a folder directly from this computer without uploading">
            <Icon name="folder" /> Import local folder
          </button>
        </div>
        <input ref={fileInput} type="file" multiple hidden onChange={(e) => addFiles([...e.target.files])} />
        <input ref={dirInput} type="file" multiple hidden webkitdirectory="" onChange={(e) => addFiles([...e.target.files])} />
      </div>

      <div className="grid-2">
        <Field label="Batch name (optional)">
          <input value={batch} onChange={(e) => setBatch(e.target.value)} />
        </Field>
        <Field label="Annotation format">
          <select value={format} onChange={(e) => setFormat(e.target.value)}>
            <option value="auto">Automatic</option>
            <option value="yolo">YOLO (txt)</option>
            <option value="coco">COCO JSON</option>
            <option value="voc">Pascal VOC XML</option>
            <option value="folders">Class folders (classification)</option>
            <option value="images">Images only</option>
          </select>
        </Field>
      </div>

      {files.length > 0 && (
        <div className="card">
          <div className="row between">
            <b>
              {files.length} {files.length === 1 ? "file" : "files"} ({images} {images === 1 ? "image" : "images"}, {(total / 1024 / 1024).toFixed(1)} MB)
            </b>
            <div className="row">
              <button className="ghost" onClick={() => setFiles([])} disabled={busy}>
                Clear
              </button>
              <button className="primary" onClick={start} disabled={busy}>
                {busy ? (sent < 1 ? `Uploading ${Math.round(sent * 100)}%` : "Importing…") : "Upload"}
              </button>
            </div>
          </div>
          <div className="file-list">
            {files.slice(0, 200).map((f, i) => (
              <div key={i} className="small ellipsis">
                {f.path}
              </div>
            ))}
            {files.length > 200 && <div className="muted small">and {files.length - 200} more</div>}
          </div>
        </div>
      )}
      <JobCard job={job} />
      {job?.state === "done" && (
        <a className="button primary" href={`#/p/${pid}/images`}>
          <Icon name="annotate" /> Open images
        </a>
      )}
      {browse && <FolderBrowser title="Import local folder" pickLabel="Import" onPick={importPath} onClose={() => setBrowse(false)} />}
    </>
  );
}

function readEntry(entry, prefix, out) {
  if (!entry) return Promise.resolve();
  if (entry.isFile) {
    return new Promise((res) =>
      entry.file(
        (f) => {
          f.relPath = prefix + f.name;
          out.push(f);
          res();
        },
        () => res(),
      ),
    );
  }
  const reader = entry.createReader();
  return new Promise((res) => {
    const all = [];
    const next = () =>
      reader.readEntries(async (batch) => {
        if (!batch.length) {
          await Promise.all(all.map((e) => readEntry(e, `${prefix}${entry.name}/`, out)));
          res();
        } else {
          all.push(...batch);
          next();
        }
      }, () => res());
    next();
  });
}

function uploadWithProgress(url, form, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", url);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = () => {
      let json = {};
      try {
        json = JSON.parse(xhr.responseText);
      } catch {
        /* not json */
      }
      if (xhr.status >= 200 && xhr.status < 300) resolve(json);
      else reject(new Error(json.error || `upload failed (${xhr.status})`));
    };
    xhr.onerror = () => reject(new Error("upload failed: network error"));
    xhr.send(form);
  });
}
