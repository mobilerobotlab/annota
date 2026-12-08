import { useState } from "react";
import { api } from "./api.js";
import { Icon } from "./components/icons.jsx";
import { Field, Modal, ThemeToggle, useToast } from "./components/ui.jsx";
import Editor from "./editor/Editor.jsx";
import { go, useLoad, useRoute } from "./hooks.js";
import ProjectLayout from "./pages/ProjectLayout.jsx";
import Projects from "./pages/Projects.jsx";

export default function App() {
  const { parts, query } = useRoute();
  const settings = useLoad(() => api.settings().then((r) => r.settings), []);
  const [profileOpen, setProfileOpen] = useState(false);
  const user = settings.data?.user;
  const profile = (profileOpen || (settings.data && !user?.name)) && (
    <Profile settings={settings.data} onClose={() => setProfileOpen(false)} onSaved={settings.reload} />
  );

  // the editor takes the whole window
  if (parts[0] === "p" && parts[2] === "annotate" && parts[3]) {
    return (
      <>
        <Editor key={parts[1]} pid={parts[1]} iid={parts[3]} query={query} />
        {profile}
      </>
    );
  }

  return (
    <div className="app">
      <header className="topbar">
        <a className="brand" href="#/">
          <span className="logo">
            <Icon name="logo" size={16} />
          </span>
          Annota
        </a>
        <span className="grow" />
        <ThemeToggle />
        <button className="ghost user-btn" onClick={() => setProfileOpen(true)} title="Profile and preferences">
          <span className="avatar">{(user?.name || "?").slice(0, 1).toUpperCase()}</span>
          <span className="user-name">{user?.name || "Profile"}</span>
        </button>
      </header>
      {parts[0] === "p" && parts[1] ? <ProjectLayout pid={parts[1]} tab={parts[2] || "overview"} query={query} /> : <Projects />}
      {profile}
    </div>
  );
}

function Profile({ settings, onClose, onSaved }) {
  const toast = useToast();
  const [name, setName] = useState(settings?.user?.name || "");
  const [email, setEmail] = useState(settings?.user?.email || "");
  const [python, setPython] = useState(settings?.python || "");
  const required = !settings?.user?.name;
  const save = async () => {
    if (!name.trim()) return toast("Name is required.", "error");
    try {
      await api.saveSettings({ user: { name: name.trim(), email: email.trim() }, python: python.trim() });
      onSaved();
      onClose();
    } catch (e) {
      toast(e.message, "error");
    }
  };
  return (
    <Modal
      title={required ? "Welcome" : "Profile"}
      onClose={required ? undefined : onClose}
      footer={
        <button className="primary" onClick={save}>
          Save
        </button>
      }
    >
      {required && <p className="muted">Enter your name. It is recorded with every change you make.</p>}
      <Field label="Name">
        <input autoFocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && save()} />
      </Field>
      <Field label="E-mail (optional)">
        <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
      </Field>
      <Field label="Python interpreter (optional)" hint="Python with the ultralytics package, used for auto-labeling. Empty: python on PATH.">
        <input value={python} onChange={(e) => setPython(e.target.value)} placeholder="C:\path\to\python.exe" />
      </Field>
    </Modal>
  );
}

export { go };
