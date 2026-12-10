import { useState } from "react";
import { api } from "../api.js";
import { Icon } from "../components/icons.jsx";
import { PageHead, plural, useDialog, useToast } from "../components/ui.jsx";

export default function ClassesPage({ pid, project, stats, reload }) {
  const toast = useToast();
  const dialog = useDialog();
  const [names, setNames] = useState("");
  const run = async (fn, ok) => {
    try {
      await fn();
      if (ok) toast(ok, "ok");
      reload();
      return true;
    } catch (e) {
      toast(e.message, "error");
      return false;
    }
  };
  const add = async () => {
    const list = names.split(/[,\n]/).map((s) => s.trim()).filter(Boolean);
    if (list.length && (await run(() => api.addClasses(pid, list), `${list.length} class(es) added`))) setNames("");
  };
  const remove = async (c) => {
    const others = project.classes.filter((k) => k.id !== c.id);
    const used = stats.byClass[c.id]?.annotations || stats.byClass[c.id]?.images || 0;
    let mergeInto;
    if (used && others.length) {
      const answer = await dialog.prompt({
        title: `Delete class "${c.name}"`,
        message: `This class is used ${plural(used, "time")}. Choose what happens to its annotations.`,
        options: [["", "Delete the annotations"], ...others.map((k) => [String(k.id), `Move to "${k.name}"`])],
        defaultValue: "",
        confirmLabel: "Delete class",
        danger: true,
      });
      if (answer === null) return;
      if (answer) mergeInto = Number(answer);
    } else if (!(await dialog.confirm({ title: "Delete class", message: `Delete class "${c.name}"?`, confirmLabel: "Delete", danger: true }))) return;
    run(() => api.deleteClass(pid, c.id, mergeInto), mergeInto != null ? "Class merged" : "Class deleted");
  };
  return (
    <>
      <PageHead title="Classes" />
      <div className="card">
        <div className="row">
          <input
            value={names}
            onChange={(e) => setNames(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && add()}
            placeholder="New classes, separated by commas"
            aria-label="New classes"
          />
          <button className="primary" onClick={add} disabled={!names.trim()}>
            <Icon name="plus" /> Add
          </button>
        </div>
      </div>
      <div className="card flush">
        <table className="table">
          <thead>
            <tr>
              <th>Key</th>
              <th>Name</th>
              <th>Colour</th>
              <th>Usage</th>
              <th>Export index</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {project.classes.map((c, i) => (
              <tr key={c.id}>
                <td className="muted">{i < 9 ? <kbd>{i + 1}</kbd> : ""}</td>
                <td>
                  <input
                    className="inline"
                    defaultValue={c.name}
                    aria-label={`Name of class ${c.name}`}
                    onBlur={(e) => {
                      const v = e.target.value.trim();
                      if (v === c.name) return;
                      if (!v) {
                        e.target.value = c.name;
                        return;
                      }
                      run(() => api.updateClass(pid, c.id, { name: v }), "Class renamed").then((ok) => ok || (e.target.value = c.name));
                    }}
                    onKeyDown={(e) => e.key === "Enter" && e.target.blur()}
                  />
                </td>
                <td>
                  <input type="color" value={c.color} aria-label={`Colour of class ${c.name}`} onChange={(e) => run(() => api.updateClass(pid, c.id, { color: e.target.value }))} />
                </td>
                <td className="muted">
                  {stats.byClass[c.id]?.annotations || 0} annotations · {stats.byClass[c.id]?.images || 0} images
                </td>
                <td className="muted">{i}</td>
                <td className="right">
                  <button className="danger ghost" onClick={() => remove(c)}>
                    <Icon name="trash" /> Delete
                  </button>
                </td>
              </tr>
            ))}
            {!project.classes.length && (
              <tr>
                <td colSpan={6} className="muted center">
                  No classes
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <p className="muted small">Keys 1–9 select a class in the editor. The export index is the YOLO class number (COCO: index + 1).</p>
    </>
  );
}
