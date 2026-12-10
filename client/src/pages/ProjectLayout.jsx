import { api } from "../api.js";
import { Icon } from "../components/icons.jsx";
import { useEvents, useLoad } from "../hooks.js";
import AutoLabelPage from "./AutoLabelPage.jsx";
import ClassesPage from "./ClassesPage.jsx";
import ImagesPage from "./ImagesPage.jsx";
import Overview from "./Overview.jsx";
import SettingsPage from "./SettingsPage.jsx";
import TeamPage from "./TeamPage.jsx";
import UploadPage from "./UploadPage.jsx";
import VersionsPage from "./VersionsPage.jsx";

const TABS = [
  ["overview", "overview", "Overview"],
  ["upload", "upload", "Upload"],
  ["images", "annotate", "Annotate"],
  ["classes", "classes", "Classes"],
  ["autolabel", "zap", "Auto-label"],
  ["versions", "layers", "Versions"],
  ["team", "team", "Team"],
  ["settings", "settings", "Settings"],
];

const TYPE_LABEL = { detection: "Object detection", segmentation: "Segmentation", classification: "Classification" };

export default function ProjectLayout({ pid, tab, query }) {
  const p = useLoad(() => api.project(pid), [pid]);
  useEvents((e) => {
    if (e.projectId !== pid) return;
    if (e.type === "project" || (e.type === "job" && e.job.state !== "running") || (e.type === "image" && (e.added || e.deleted))) p.reload();
  });
  if (p.error)
    return (
      <main className="page">
        <div className="error-box">{p.error.message}</div>
        <a href="#/">Back to projects</a>
      </main>
    );
  if (!p.data) return <main className="page muted">Loading…</main>;
  const { project, stats } = p.data;
  const props = { pid, project, stats, query, reload: p.reload };
  const Page = { overview: Overview, upload: UploadPage, images: ImagesPage, classes: ClassesPage, autolabel: AutoLabelPage, versions: VersionsPage, team: TeamPage, settings: SettingsPage }[tab] || Overview;
  return (
    <div className="project">
      <nav className="side">
        <div className="side-title">
          <a href="#/" className="back-link small">
            <Icon name="back" size={14} /> All projects
          </a>
          <h2 className="ellipsis" title={project.name}>
            {project.name}
          </h2>
          <div className="muted small">
            {TYPE_LABEL[project.type]} · {stats.images} images
          </div>
        </div>
        {TABS.filter(([id]) => !(id === "autolabel" && project.type === "classification")).map(([id, icon, label]) => (
          <a key={id} href={`#/p/${pid}/${id}`} className={tab === id ? "on" : ""}>
            <Icon name={icon} className="nav-icon" />
            <span>{label}</span>
          </a>
        ))}
      </nav>
      <main className="page">
        <Page {...props} />
      </main>
    </div>
  );
}
