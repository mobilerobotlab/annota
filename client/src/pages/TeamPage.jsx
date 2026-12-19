import { useState } from "react";
import { api, waitForJob } from "../api.js";
import { Icon } from "../components/icons.jsx";
import { Field, JobCard, PageHead, fmtDate, useDialog, useToast } from "../components/ui.jsx";
import { useEvents, useLoad } from "../hooks.js";

/** Google Drive account, project folder link, sharing and sync. */
export default function TeamPage({ pid, project, reload }) {
  const toast = useToast();
  const dialog = useDialog();
  const account = useLoad(() => api.driveStatus(), []);
  const status = useLoad(() => api.projectDrive(pid), [pid]);
  const [job, setJob] = useState(null);
  useEvents((e) => e.type === "drive" && account.reload());

  const sync = async () => {
    try {
      const { job } = await api.driveSync(pid);
      const done = await waitForJob(job, setJob);
      if (done.state === "done") {
        const r = done.result;
        toast(`Synced: ${r.uploaded} uploaded, ${r.downloaded} downloaded, ${r.merged} merged${r.conflicts.length ? `, ${r.conflicts.length} conflicts` : ""}`, "ok");
      } else if (done.state === "failed") toast(done.message, "error");
      status.reload();
      reload();
    } catch (e) {
      toast(e.message, "error");
    }
  };

  const unlink = async () => {
    const ok = await dialog.confirm({
      title: "Unlink Drive folder",
      message: "Stops syncing this project. The Drive folder and teammates' copies are not changed.",
      confirmLabel: "Unlink",
      danger: true,
    });
    if (!ok) return;
    try {
      await api.driveUnlink(pid);
      toast("Project unlinked", "ok");
      status.reload();
      reload();
    } catch (e) {
      toast(e.message, "error");
    }
  };

  return (
    <>
      <PageHead title="Team" />
      <p className="muted small">
        Projects are shared through a Google Drive folder. When two members change the same image, the newer change is kept and the other is saved
        in the project's <code>conflicts</code> folder.
      </p>
      <DriveAccount status={account.data} reload={account.reload} />
      {account.data?.connected && status.data && (
        <>
          {project.drive?.folderId ? (
            <section className="card">
              <div className="row between">
                <div>
                  <h3>Shared folder</h3>
                  <a href={project.drive.folderUrl} target="_blank" rel="noreferrer">
                    {project.drive.folderUrl}
                  </a>
                  <div className="muted small">
                    Last sync: {status.data.lastSync ? fmtDate(status.data.lastSync) : "never"}
                    {status.data.lastResult &&
                      ` · ${status.data.lastResult.uploaded} uploaded, ${status.data.lastResult.downloaded} downloaded, ${status.data.lastResult.conflicts} conflicts`}
                  </div>
                </div>
                <div className="row">
                  <button className="primary" onClick={sync} disabled={job?.state === "running"}>
                    <Icon name="sync" /> Sync now
                  </button>
                  <select
                    value={String(status.data.autoMinutes || 0)}
                    aria-label="Auto-sync interval"
                    onChange={(e) =>
                      api
                        .driveAuto(pid, Number(e.target.value))
                        .then(() => (status.reload(), toast("Auto-sync updated", "ok")))
                        .catch((err) => toast(err.message, "error"))
                    }
                    title="Automatic sync while the application runs"
                  >
                    <option value="0">Auto-sync off</option>
                    <option value="2">Every 2 minutes</option>
                    <option value="5">Every 5 minutes</option>
                    <option value="15">Every 15 minutes</option>
                  </select>
                  <button className="ghost" onClick={unlink} disabled={job?.state === "running"}>
                    Unlink
                  </button>
                </div>
              </div>
              <JobCard job={job} />
              <p className="muted small">Members join from Projects → Join team project with this folder link. Dataset versions are not synced.</p>
            </section>
          ) : (
            <LinkFolder pid={pid} onLinked={() => (status.reload(), reload())} />
          )}
          {project.drive?.folderId && <Members pid={pid} project={project} reload={reload} />}
        </>
      )}
    </>
  );
}

export function DriveAccount({ status, reload }) {
  const toast = useToast();
  const [clientId, setClientId] = useState("");
  const [secret, setSecret] = useState("");
  if (!status) return null;
  const saveClient = async () => {
    try {
      await api.driveClient({ clientId, clientSecret: secret });
      reload();
    } catch (e) {
      toast(e.message, "error");
    }
  };
  const signIn = async () => {
    try {
      const { url } = await api.driveAuthUrl();
      window.open(url, "_blank", "width=520,height=680");
    } catch (e) {
      toast(e.message, "error");
    }
  };
  if (!status.configured) {
    return (
      <section className="card">
        <h3>Google OAuth client</h3>
        <p className="muted small">
          A Google Cloud OAuth client of type <b>Desktop app</b> with the Google Drive API enabled. Setup: <code>docs/google-drive.md</code>.
        </p>
        <div className="grid-2">
          <Field label="Client ID">
            <input value={clientId} onChange={(e) => setClientId(e.target.value)} placeholder="….apps.googleusercontent.com" autoComplete="off" />
          </Field>
          <Field label="Client secret">
            <input type="password" value={secret} onChange={(e) => setSecret(e.target.value)} autoComplete="off" />
          </Field>
        </div>
        <button className="primary" onClick={saveClient} disabled={!clientId || !secret}>
          Save
        </button>
      </section>
    );
  }
  return (
    <section className="card row between">
      <div>
        <h3>Google account</h3>
        {status.connected ? (
          <span>
            Signed in as <b>{status.email}</b>
          </span>
        ) : (
          <span className="muted">Not signed in</span>
        )}
      </div>
      <div className="row">
        {status.connected ? (
          <button className="ghost" onClick={() => api.driveDisconnect().then(reload).catch((e) => toast(e.message, "error"))}>
            Sign out
          </button>
        ) : (
          <>
            <button className="primary" onClick={signIn}>
              Sign in with Google
            </button>
            <button className="ghost" onClick={reload}>
              Refresh
            </button>
          </>
        )}
      </div>
    </section>
  );
}

function LinkFolder({ pid, onLinked }) {
  const toast = useToast();
  const [folder, setFolder] = useState("");
  const link = async (body) => {
    try {
      await api.driveLink(pid, body);
      toast("Project linked to Google Drive", "ok");
      onLinked();
    } catch (e) {
      toast(e.message, "error");
    }
  };
  return (
    <section className="card">
      <h3>Share project</h3>
      <div className="row wrap">
        <button className="primary" onClick={() => link({ create: true })}>
          <Icon name="plus" /> Create Drive folder
        </button>
        <span className="muted">or</span>
        <input value={folder} onChange={(e) => setFolder(e.target.value)} placeholder="Existing empty folder link" aria-label="Drive folder link" />
        <button onClick={() => link({ folder })} disabled={!folder}>
          <Icon name="link" /> Link
        </button>
      </div>
    </section>
  );
}

function Members({ pid, project, reload }) {
  const toast = useToast();
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("writer");
  const add = async () => {
    try {
      await api.driveShare(pid, { email, role });
      toast(`Invitation sent to ${email}`, "ok");
      setEmail("");
      reload();
    } catch (e) {
      toast(e.message, "error");
    }
  };
  return (
    <section className="card">
      <h3>Members</h3>
      <table className="table">
        <tbody>
          {(project.members || []).map((m) => (
            <tr key={m.email || m.name}>
              <td>{m.name}</td>
              <td className="muted">{m.email}</td>
              <td className="capitalize">{m.role}</td>
              <td>
                <a href={`#/p/${pid}/images?assignee=${encodeURIComponent(m.email || m.name)}`}>Assigned images</a>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="row">
        <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="E-mail address" aria-label="E-mail address" />
        <select value={role} onChange={(e) => setRole(e.target.value)} aria-label="Role">
          <option value="writer">Annotator (can edit)</option>
          <option value="reader">Viewer</option>
        </select>
        <button className="primary" onClick={add} disabled={!email}>
          Invite
        </button>
      </div>
    </section>
  );
}
