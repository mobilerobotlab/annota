import { useState } from "react";
import { api } from "../api.js";
import { Icon } from "../components/icons.jsx";
import { Field, PageHead, useDialog, useToast } from "../components/ui.jsx";
import { go } from "../hooks.js";

export default function SettingsPage({ pid, project, reload }) {
  const toast = useToast();
  const dialog = useDialog();
  const [name, setName] = useState(project.name);
  const [description, setDescription] = useState(project.description || "");
  const save = async () => {
    try {
      await api.updateProject(pid, { name, description });
      toast("Settings saved", "ok");
      reload();
    } catch (e) {
      toast(e.message, "error");
    }
  };
  const remove = async () => {
    const typed = await dialog.prompt({
      title: "Delete project",
      message: `All images and annotations of this project are deleted from this computer. Type "${project.name}" to confirm.`,
      mustEqual: project.name,
      confirmLabel: "Delete project",
      danger: true,
    });
    if (typed !== project.name) return;
    try {
      await api.deleteProject(pid);
      go("");
    } catch (e) {
      toast(e.message, "error");
    }
  };
  return (
    <>
      <PageHead title="Settings" />
      <section className="card">
        <Field label="Project name">
          <input value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Description">
          <textarea rows={3} value={description} onChange={(e) => setDescription(e.target.value)} />
        </Field>
        <Field label="Project ID" hint="Used by the REST API and the MCP server.">
          <code className="selectable">{project.id}</code>
        </Field>
        {project.type === "classification" && (
          <label className="check">
            <input
              type="checkbox"
              checked={!!project.multiLabel}
              onChange={(e) =>
                api
                  .updateProject(pid, { multiLabel: e.target.checked })
                  .then(reload)
                  .catch((err) => toast(err.message, "error"))
              }
            />
            Multi-label (several classes per image)
          </label>
        )}
        <div className="row">
          <button className="primary" onClick={save} disabled={!name.trim()}>
            Save
          </button>
        </div>
      </section>
      <section className="card danger-zone">
        <h3>Delete project</h3>
        <p className="muted">
          Removes the project from this computer.{project.drive?.folderId ? " The Google Drive folder and teammates' copies are not affected." : ""}
        </p>
        <button className="danger" onClick={remove}>
          <Icon name="trash" /> Delete project
        </button>
      </section>
    </>
  );
}
