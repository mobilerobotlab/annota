import { useState } from "react";
import { api, waitForJob } from "../api.js";
import { Icon } from "../components/icons.jsx";
import { Field, JobCard, PageHead, plural, useToast } from "../components/ui.jsx";

export default function AutoLabelPage({ pid, project, stats, reload }) {
  const toast = useToast();
  const [s, setS] = useState(project.autolabel || {});
  const [names, setNames] = useState(null);
  const [checking, setChecking] = useState(false);
  const [scope, setScope] = useState("unannotated");
  const [mode, setMode] = useState("add");
  const [job, setJob] = useState(null);
  const set = (patch) => setS((o) => ({ ...o, ...patch }));
  const map = s.classMap || {};

  const save = async () => {
    try {
      await api.updateProject(pid, { autolabel: s });
      toast("Auto-label settings saved", "ok");
      reload();
    } catch (e) {
      toast(e.message, "error");
    }
  };

  const check = async () => {
    setChecking(true);
    try {
      const r = await api.modelInfo(pid, s);
      setNames(r.names || []);
      toast(`Model loaded: ${r.names?.length} classes (Ultralytics ${r.version})`, "ok");
    } catch (e) {
      toast(e.message, "error");
    } finally {
      setChecking(false);
    }
  };

  const run = async () => {
    try {
      await api.updateProject(pid, { autolabel: s });
      const { job } = await api.autolabelBatch(pid, { scope, mode });
      const done = await waitForJob(job, setJob);
      if (done.state === "done") toast(`${plural(done.result.images, "image")} labeled, ${plural(done.result.added, "annotation")} added`, "ok");
      else if (done.state === "failed") toast(done.message, "error");
      reload();
    } catch (e) {
      toast(e.message, "error");
    }
  };

  const sameName = (n) => project.classes.find((c) => c.name.toLowerCase() === n.toLowerCase())?.name;
  // what the server will do with model class n: mapped, same-name class, new class (createClasses) or ignored
  const target = (n) => (Object.prototype.hasOwnProperty.call(map, n) ? map[n] : sameName(n) ?? (s.createClasses ? "__create" : ""));
  const setTarget = (n, v) => {
    const next = { ...map };
    if (v === "__create") delete next[n];
    else next[n] = v;
    set({ classMap: next });
  };

  return (
    <>
      <PageHead title="Auto-label" />
      <div className="grid-2">
        <section className="card">
          <h3>Model</h3>
          <Field label="Provider">
            <select value={s.provider} onChange={(e) => set({ provider: e.target.value })}>
              <option value="ultralytics">Ultralytics YOLO (local Python)</option>
              <option value="http">HTTP inference endpoint</option>
            </select>
          </Field>
          {s.provider !== "http" ? (
            <>
              <Field label="Model" hint="Path to a .pt file, or a model name such as yolo11n.pt (downloaded by Ultralytics on first use).">
                <input value={s.model || ""} onChange={(e) => set({ model: e.target.value })} />
              </Field>
              <div className="split-row">
                <Field label="Image size">
                  <input type="number" value={s.imgsz || 640} onChange={(e) => set({ imgsz: Number(e.target.value) })} />
                </Field>
                <Field label="Device" hint="Empty: automatic. cpu, 0, 1 …">
                  <input value={s.device || ""} onChange={(e) => set({ device: e.target.value })} />
                </Field>
              </div>
            </>
          ) : (
            <>
              <Field label="URL" hint="Receives the image as multipart field “image”. See docs/architecture.md for the reply format.">
                <input value={s.url || ""} onChange={(e) => set({ url: e.target.value })} placeholder="http://localhost:9001/predict" />
              </Field>
              <Field label="Authorization header (optional)">
                <input
                  value={s.headers?.Authorization || ""}
                  onChange={(e) => set({ headers: e.target.value ? { Authorization: e.target.value } : {} })}
                  placeholder="Bearer …"
                />
              </Field>
            </>
          )}
          <Field label={`Confidence threshold: ${(s.conf ?? 0.25).toFixed(2)}`}>
            <input type="range" min="0.05" max="0.95" step="0.05" value={s.conf ?? 0.25} onChange={(e) => set({ conf: Number(e.target.value) })} />
          </Field>
          <Field label={`NMS IoU threshold: ${(s.iou ?? 0.5).toFixed(2)}`}>
            <input type="range" min="0.1" max="0.9" step="0.05" value={s.iou ?? 0.5} onChange={(e) => set({ iou: Number(e.target.value) })} />
          </Field>
          <label className="check">
            <input type="checkbox" checked={!!s.createClasses} onChange={(e) => set({ createClasses: e.target.checked })} /> Create classes for
            unmatched model classes
          </label>
          <div className="row">
            <button className="primary" onClick={save}>
              Save settings
            </button>
            {s.provider !== "http" && (
              <button onClick={check} disabled={checking}>
                {checking ? "Loading model…" : "Load model classes"}
              </button>
            )}
          </div>
        </section>

        <section className="card">
          <h3>Class mapping</h3>
          <p className="muted small">Model classes map to the project class with the same name by default.</p>
          {!names && !Object.keys(map).length && <p className="muted">Load the model to list its classes.</p>}
          <div className="map-list">
            {(names || Object.keys(map)).map((n) => (
              <div key={n} className="map-row">
                <span className="ellipsis">{n}</span>→
                <select value={target(n)} onChange={(e) => setTarget(n, e.target.value)} aria-label={`Project class for ${n}`}>
                  <option value="">Ignore</option>
                  {s.createClasses && !sameName(n) && <option value="__create">New class “{n}”</option>}
                  {project.classes.map((c) => (
                    <option key={c.id} value={c.name}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
            ))}
          </div>
        </section>
      </div>

      <section className="card">
        <h3>Batch labeling</h3>
        <div className="row wrap">
          <select value={scope} onChange={(e) => setScope(e.target.value)}>
            <option value="unannotated">Unannotated images ({stats.byStatus.unannotated || 0})</option>
            <option value="all">All except approved ({stats.images - (stats.byStatus.approved || 0)})</option>
          </select>
          <select value={mode} onChange={(e) => setMode(e.target.value)}>
            <option value="add">Keep existing, add new</option>
            <option value="replace">Replace existing</option>
          </select>
          <button className="primary" onClick={run} disabled={job?.state === "running"}>
            <Icon name="zap" /> Start
          </button>
        </div>
        <JobCard job={job} />
        {job?.result?.unmapped?.length > 0 && (
          <p className="muted small">Skipped model classes: {job.result.unmapped.join(", ")}</p>
        )}
      </section>
    </>
  );
}
