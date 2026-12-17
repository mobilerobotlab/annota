import { useState } from "react";
import { api, waitForJob } from "../api.js";
import { Icon } from "../components/icons.jsx";
import { Field, FolderBrowser, JobCard, Modal, PageHead, fmtDate, useDialog, useToast } from "../components/ui.jsx";
import { useLoad, useLocalStorage } from "../hooks.js";

const AUG = [
  ["flipH", "Horizontal flip", "bool"],
  ["flipV", "Vertical flip", "bool"],
  ["rotate90", "90° rotation", "bool"],
  ["rotation", "Rotation ±", "°", 0, 45],
  ["crop", "Crop up to", "%", 0, 60],
  ["brightness", "Brightness ±", "%", 0, 60],
  ["exposure", "Exposure ±", "%", 0, 40],
  ["saturation", "Saturation ±", "%", 0, 80],
  ["hue", "Hue ±", "°", 0, 90],
  ["blur", "Blur up to", "px", 0, 5],
  ["noise", "Noise up to", "%", 0, 10],
  ["grayscale", "Grayscale", "% of images", 0, 100],
];

export default function VersionsPage({ pid, project, stats }) {
  const toast = useToast();
  const dialog = useDialog();
  const defaults = useLoad(() => api.versionDefaults(), []);
  const versions = useLoad(() => api.versions(pid).then((r) => r.versions), [pid]);
  const [opt, setOpt] = useLocalStorage(`version-options:${pid}`, null);
  const [job, setJob] = useState(null);
  const [open, setOpen] = useState(null);
  if (!defaults.data) return <div className="muted">Loading…</div>;
  const o = merge(defaults.data.options, opt || {});
  const set = (path, value) => {
    const next = structuredClone(o);
    let t = next;
    const keys = path.split(".");
    keys.slice(0, -1).forEach((k) => (t = t[k]));
    t[keys.at(-1)] = value;
    setOpt(() => next);
  };
  const included = o.statuses.reduce((s, k) => s + (stats.byStatus[k] || 0), 0);
  const trainShare = (o.split.train || 0) / Math.max(1, o.split.train + o.split.valid + o.split.test);
  const estimate = Math.round(included * (1 - trainShare) + included * trainShare * o.augmentation.outputs);

  const generate = async () => {
    try {
      const { job } = await api.generateVersion(pid, o);
      const done = await waitForJob(job, setJob);
      if (done.state === "done") {
        toast(`Version ${done.result.name} generated`, "ok");
        versions.reload();
      } else if (done.state === "failed") toast(done.message, "error");
    } catch (e) {
      toast(e.message, "error");
    }
  };

  return (
    <>
      <PageHead title="Versions" />
      <div className="grid-2 version-form">
        <section className="card">
          <h3>Source and split</h3>
          <Field label="Include status">
            <div className="row wrap">
              {["annotated", "approved", "rejected", "unannotated"].map((s) => (
                <label key={s} className="check">
                  <input
                    type="checkbox"
                    checked={o.statuses.includes(s)}
                    onChange={(e) => set("statuses", e.target.checked ? [...o.statuses, s] : o.statuses.filter((x) => x !== s))}
                  />
                  {s[0].toUpperCase() + s.slice(1)} ({stats.byStatus[s] || 0})
                </label>
              ))}
            </div>
          </Field>
          <div className="split-row">
            {["train", "valid", "test"].map((k) => (
              <Field key={k} label={`${{ train: "Train", valid: "Validation", test: "Test" }[k]} %`}>
                <input type="number" min="0" max="100" value={o.split[k]} onChange={(e) => set(`split.${k}`, Number(e.target.value))} />
              </Field>
            ))}
          </div>
          <p className="muted small">Applies to unassigned images only (seed {o.seed}).</p>

          <h3>Preprocessing</h3>
          <Field label="Resize">
            <select value={o.preprocessing.resize.mode} onChange={(e) => set("preprocessing.resize.mode", e.target.value)}>
              <option value="none">Original size</option>
              <option value="stretch">Stretch</option>
              <option value="fit">Fit with padding (letterbox)</option>
              <option value="fill">Fill and centre crop</option>
              <option value="fit-inside">Fit inside</option>
            </select>
          </Field>
          {o.preprocessing.resize.mode !== "none" && (
            <div className="split-row">
              <Field label="Width">
                <input type="number" value={o.preprocessing.resize.width} onChange={(e) => set("preprocessing.resize.width", Number(e.target.value))} />
              </Field>
              <Field label="Height">
                <input type="number" value={o.preprocessing.resize.height} onChange={(e) => set("preprocessing.resize.height", Number(e.target.value))} />
              </Field>
              {o.preprocessing.resize.mode === "fit" && (
                <Field label="Padding">
                  <input type="color" value={o.preprocessing.resize.background} onChange={(e) => set("preprocessing.resize.background", e.target.value)} />
                </Field>
              )}
            </div>
          )}
          <label className="check">
            <input type="checkbox" checked={o.preprocessing.grayscale} onChange={(e) => set("preprocessing.grayscale", e.target.checked)} /> Grayscale
          </label>
        </section>

        <section className="card">
          <h3>Augmentation (training set)</h3>
          <Field label={`Outputs per training image: ${o.augmentation.outputs}`} hint="1: no augmentation. The original is kept plus outputs − 1 augmented copies.">
            <input type="range" min="1" max="10" value={o.augmentation.outputs} onChange={(e) => set("augmentation.outputs", Number(e.target.value))} />
          </Field>
          <div className={o.augmentation.outputs < 2 ? "disabled-block" : ""}>
            {AUG.map(([k, label, unit, min, max]) =>
              unit === "bool" ? (
                <label key={k} className="check">
                  <input type="checkbox" checked={!!o.augmentation[k]} onChange={(e) => set(`augmentation.${k}`, e.target.checked)} /> {label}
                </label>
              ) : (
                <div key={k} className="aug-row">
                  <span>{label}</span>
                  <input type="range" aria-label={label} min={min} max={max} step={max <= 10 ? 0.5 : 1} value={o.augmentation[k]} onChange={(e) => set(`augmentation.${k}`, Number(e.target.value))} />
                  <span className="muted small">
                    {o.augmentation[k]} {unit}
                  </span>
                </div>
              ),
            )}
            <Field label={`Minimum visible area: ${Math.round(o.minVisibility * 100)}%`}>
              <input type="range" min="0" max="0.9" step="0.05" value={o.minVisibility} onChange={(e) => set("minVisibility", Number(e.target.value))} />
            </Field>
          </div>
          <div className="row between">
            <span className="muted">
              {included} source images → approx. <b>{estimate}</b> images
            </span>
            <div className="row">
              <button className="ghost" onClick={() => setOpt(() => null)}>
                Reset
              </button>
              <button className="primary" disabled={!included || job?.state === "running"} onClick={generate}>
                <Icon name="layers" /> Generate
              </button>
            </div>
          </div>
          <JobCard job={job} />
        </section>
      </div>

      <h2>Generated versions</h2>
      {versions.data?.length === 0 && <p className="muted">No versions</p>}
      <div className="version-list">
        {versions.data?.map((v) => (
          <div key={v.id} className="card version">
            <div className="row between">
              <div>
                <h3>{v.name}</h3>
                <div className="muted small">
                  {fmtDate(v.createdAt)} {v.createdBy ? `by ${v.createdBy}` : ""}
                </div>
              </div>
              <div className="row">
                <button onClick={() => setOpen(v)}>
                  <Icon name="download" /> Export
                </button>
                <button
                  className="danger ghost"
                  onClick={async () => {
                    if (!(await dialog.confirm({ title: "Delete version", message: `Delete version ${v.name}?`, confirmLabel: "Delete", danger: true }))) return;
                    api
                      .deleteVersion(pid, v.id)
                      .then(versions.reload)
                      .catch((e) => toast(e.message, "error"));
                  }}
                >
                  <Icon name="trash" /> Delete
                </button>
              </div>
            </div>
            <div className="row small">
              <span className="badge">train {v.counts.train}</span>
              <span className="badge">valid {v.counts.valid}</span>
              <span className="badge">test {v.counts.test}</span>
              <span className="muted">{v.annotations} annotations</span>
              <span className="muted">{describe(v.options)}</span>
            </div>
          </div>
        ))}
      </div>
      {open && <ExportModal pid={pid} project={project} version={open} formats={defaults.data.formats} onClose={() => setOpen(null)} />}
    </>
  );
}

function ExportModal({ pid, project, version, formats, onClose }) {
  const toast = useToast();
  const dialog = useDialog();
  const usable = Object.entries(formats).filter(([, f]) => f.types.includes(version.projectType || project.type));
  const [format, setFormat] = useState(usable[0][0]);
  const [browse, setBrowse] = useState(false);
  const detail = useLoad(() => api.version(pid, version.id), [version.id]);
  const toDir = async (dir) => {
    setBrowse(false);
    const send = (overwrite) => api.exportToDir(pid, version.id, { format, dir, overwrite });
    try {
      let r;
      try {
        r = await send(false);
      } catch (e) {
        if (!/is not empty/.test(e.message)) throw e;
        const ok = await dialog.confirm({
          title: "Folder is not empty",
          message: `${dir} already contains files. Files with the same names are overwritten.`,
          confirmLabel: "Export anyway",
        });
        if (!ok) return;
        r = await send(true);
      }
      toast(`${r.images} images exported to ${r.dir}`, "ok");
    } catch (e) {
      toast(e.message, "error");
    }
  };
  return (
    <Modal title={`Version ${version.name}`} onClose={onClose} wide>
      <div className="row wrap">
        <select value={format} onChange={(e) => setFormat(e.target.value)}>
          {usable.map(([k, f]) => (
            <option key={k} value={k}>
              {f.label}
            </option>
          ))}
        </select>
        <a className="button primary" href={api.exportUrl(pid, version.id, format)} download>
          <Icon name="download" /> Download ZIP
        </a>
        <button onClick={() => setBrowse(true)}>
          <Icon name="folder" /> Export to folder
        </button>
      </div>
      <div className="preview-grid">
        {detail.data?.preview.map((p) => (
          <figure key={p.file}>
            <img src={`/api/projects/${pid}/versions/${version.id}/images/${p.file}`} loading="lazy" alt="" />
            <figcaption className="small muted">
              {p.split}
              {p.augmented ? " · augmented" : ""} · {p.annotations} ann.
            </figcaption>
          </figure>
        ))}
      </div>
      {browse && <FolderBrowser title="Export to folder" pickLabel="Export" onPick={toDir} onClose={() => setBrowse(false)} />}
    </Modal>
  );
}

function describe(o) {
  const parts = [];
  const r = o.preprocessing.resize;
  if (r.mode !== "none") parts.push(`${r.mode} ${r.width}×${r.height}`);
  if (o.preprocessing.grayscale) parts.push("grayscale");
  if (o.augmentation.outputs > 1) {
    const on = AUG.filter(([k]) => o.augmentation[k]).map(([k]) => k);
    parts.push(`${o.augmentation.outputs}× (${on.join(", ") || "no augmentations"})`);
  }
  return parts.join(" · ");
}

function merge(base, over) {
  const out = structuredClone(base);
  for (const [k, v] of Object.entries(over || {})) {
    out[k] = v && typeof v === "object" && !Array.isArray(v) ? merge(base[k] || {}, v) : v;
  }
  return out;
}
