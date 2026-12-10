import { STATUS_LABELS } from "../api.js";
import { Icon } from "../components/icons.jsx";
import { Empty, PageHead } from "../components/ui.jsx";

export default function Overview({ pid, project, stats }) {
  if (!stats.images) {
    return (
      <Empty icon="upload" title="No images">
        <a className="button primary" href={`#/p/${pid}/upload`}>
          <Icon name="upload" /> Upload images
        </a>
      </Empty>
    );
  }
  const maxAnn = Math.max(1, ...Object.values(stats.byClass).map((c) => c.annotations));
  return (
    <>
      <PageHead title="Overview">
        <a className="button primary" href={`#/p/${pid}/images?status=unannotated`}>
          <Icon name="annotate" /> Continue annotating
        </a>
      </PageHead>
      <div className="stat-row">
        <Stat label="Images" value={stats.images} />
        <Stat label="Annotations" value={stats.annotations} />
        {Object.entries(STATUS_LABELS).map(([k, l]) => (
          <a key={k} href={`#/p/${pid}/images?status=${k}`} className="stat link-card">
            <span className={`dot ${k}`} />
            <b>{stats.byStatus[k] || 0}</b>
            <span className="muted small">{l}</span>
          </a>
        ))}
      </div>
      <div className="grid-2">
        <section className="card">
          <h3>Classes</h3>
          {!project.classes.length && <p className="muted">No classes yet.</p>}
          <table className="table">
            <thead>
              <tr>
                <th>Class</th>
                <th>{project.type === "classification" ? "Images" : "Annotations"}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {project.classes.map((c) => {
                const s = stats.byClass[c.id] || { annotations: 0, images: 0 };
                const v = project.type === "classification" ? s.images : s.annotations;
                return (
                  <tr key={c.id}>
                    <td className="nowrap">
                      <span className="swatch" style={{ background: c.color }} /> {c.name}
                    </td>
                    <td>{v}</td>
                    <td className="bar-cell">
                      <div className="hbar" style={{ width: `${(100 * v) / (project.type === "classification" ? stats.images || 1 : maxAnn)}%`, background: c.color }} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
        <section className="card">
          <h3>Split</h3>
          <table className="table">
            <tbody>
              {Object.entries(stats.bySplit).map(([k, v]) => (
                <tr key={k}>
                  <td>{{ train: "Train", valid: "Validation", test: "Test", none: "Unassigned" }[k]}</td>
                  <td>{v}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="muted small">
            {(stats.annotations / Math.max(1, stats.images - (stats.byStatus.unannotated || 0))).toFixed(1)} annotations per annotated image
          </p>
        </section>
      </div>
    </>
  );
}

const Stat = ({ label, value }) => (
  <div className="stat">
    <b>{value}</b>
    <span className="muted small">{label}</span>
  </div>
);
