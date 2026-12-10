import { useState } from "react";
import { api, waitForJob } from "../api.js";
import { Icon } from "../components/icons.jsx";
import { Empty, Field, JobCard, Modal, PageHead, useToast } from "../components/ui.jsx";
import { go, useEvents, useLoad } from "../hooks.js";
import { DriveAccount } from "./TeamPage.jsx";

const TYPES = [
  { id: "detection", title: "Object detection", text: "Bounding boxes" },
  { id: "segmentation", title: "Instance segmentation", text: "Polygons and boxes" },
  { id: "classification", title: "Classification", text: "Image-level tags" },
];

export default function Projects() {
  const list = useLoad(() => api.projects().then((r) => r.projects), []);
  const [creating, setCreating] = useState(false);
  const [joining, setJoining] = useState(false);
  useEvents((e) => e.type === "project" && list.reload());

  return (
    <main className="page">
      <PageHead title="Projects">
        <button onClick={() => setJoining(true)}>
          <Icon name="cloud" /> Join team project
        </button>
        <button className="primary" onClick={() => setCreating(true)}>
          <Icon name="plus" /> New project
        </button>
      </PageHead>
      {list.error && <div className="error-box">{list.error.message}</div>}
      {list.data && !list.data.length && (
        <Empty icon="layers" title="No projects">
          <button className="primary" onClick={() => setCreating(true)}>
            <Icon name="plus" /> New project
          </button>
        </Empty>
      )}
      <div className="cards">
        {list.data?.map((p) => {
          const done = p.stats.images - (p.stats.byStatus.unannotated || 0);
          return (
            <a key={p.id} className="card project-card" href={`#/p/${p.id}`}>
              <div className="row between">
                <h3>{p.name}</h3>
                {p.drive?.folderId && (
                  <span className="badge" title="Shared through Google Drive">
                    <Icon name="cloud" size={12} /> Team
                  </span>
                )}
              </div>
              <div className="muted small">{TYPES.find((t) => t.id === p.type)?.title}</div>
              <div className="class-chips">
                {p.classes.slice(0, 8).map((c) => (
                  <span key={c.id} className="chip" style={{ "--c": c.color }}>
                    {c.name}
                  </span>
                ))}
                {p.classes.length > 8 && <span className="muted small">+{p.classes.length - 8}</span>}
              </div>
              <div className="progress">
                <div style={{ width: `${p.stats.images ? (100 * done) / p.stats.images : 0}%` }} />
              </div>
              <div className="row between small muted">
                <span>{p.stats.images} images</span>
                <span>
                  {done} annotated · {p.stats.byStatus.approved || 0} approved
                </span>
              </div>
            </a>
          );
        })}
      </div>
      {creating && <CreateProject onClose={() => setCreating(false)} />}
      {joining && <JoinProject onClose={() => setJoining(false)} />}
    </main>
  );
}

function CreateProject({ onClose }) {
  const toast = useToast();
  const [name, setName] = useState("");
  const [type, setType] = useState("detection");
  const [classes, setClasses] = useState("");
  const [multiLabel, setMultiLabel] = useState(false);
  const create = async () => {
    try {
      const list = classes.split(/[,\n]/).map((s) => s.trim()).filter(Boolean);
      const { project } = await api.createProject({ name, type, classes: list, multiLabel });
      go(`p/${project.id}/upload`);
    } catch (e) {
      toast(e.message, "error");
    }
  };
  return (
    <Modal
      title="New project"
      onClose={onClose}
      footer={
        <button className="primary" disabled={!name.trim()} onClick={create}>
          Create
        </button>
      }
    >
      <Field label="Name">
        <input autoFocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && name.trim() && create()} />
      </Field>
      <div className="type-grid">
        {TYPES.map((t) => (
          <button key={t.id} className={`type ${type === t.id ? "on" : ""}`} onClick={() => setType(t.id)}>
            <b>{t.title}</b>
            <span className="muted small">{t.text}</span>
          </button>
        ))}
      </div>
      {type === "classification" && (
        <label className="check">
          <input type="checkbox" checked={multiLabel} onChange={(e) => setMultiLabel(e.target.checked)} /> Multi-label (several classes per image)
        </label>
      )}
      <Field label="Classes" hint="Separated by commas or new lines.">
        <textarea rows={3} value={classes} onChange={(e) => setClasses(e.target.value)} placeholder="car, motorcycle, bus" />
      </Field>
    </Modal>
  );
}

function JoinProject({ onClose }) {
  const toast = useToast();
  const drive = useLoad(() => api.driveStatus(), []);
  useEvents((e) => e.type === "drive" && drive.reload());
  const [folder, setFolder] = useState("");
  const [job, setJob] = useState(null);
  const join = async () => {
    try {
      const r = await api.driveJoin(folder);
      await waitForJob(r.job, setJob);
      go(`p/${r.project.id}`);
    } catch (e) {
      toast(e.message, "error");
    }
  };
  return (
    <Modal
      title="Join team project"
      onClose={onClose}
      footer={
        <button className="primary" disabled={!folder || !drive.data?.connected || job?.state === "running"} onClick={join}>
          Join
        </button>
      }
    >
      <DriveAccount status={drive.data} reload={drive.reload} />
      <Field label="Google Drive folder link">
        <input autoFocus value={folder} onChange={(e) => setFolder(e.target.value)} placeholder="https://drive.google.com/drive/folders/…" />
      </Field>
      <JobCard job={job} />
    </Modal>
  );
}
