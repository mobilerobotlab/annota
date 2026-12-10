import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { api } from "../api.js";
import { useTheme } from "../hooks.js";
import { Icon } from "./icons.jsx";

export function Modal({ title, onClose, children, wide, footer }) {
  useEffect(() => {
    const k = (e) => e.key === "Escape" && onClose?.();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose?.()}>
      <div className={`modal ${wide ? "wide" : ""}`} role="dialog" aria-modal="true" aria-label={title}>
        <header>
          <h2>{title}</h2>
          {onClose && (
            <button className="icon" onClick={onClose} aria-label="Close">
              <Icon name="x" />
            </button>
          )}
        </header>
        <div className="modal-body">{children}</div>
        {footer && <footer>{footer}</footer>}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ toasts

const ToastCtx = createContext(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const push = useCallback((text, kind = "info", ms = 3500) => {
    const id = Math.random();
    setToasts((t) => [...t, { id, text, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), ms);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`}>
            {t.text}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

// ------------------------------------------------------------------ confirm / prompt dialogs
// window.confirm and window.prompt block the page and window.prompt does not exist in Electron, so the app uses
// its own dialogs: `await dialog.confirm({...})` -> boolean, `await dialog.prompt({...})` -> string | null.

const DialogCtx = createContext(null);
export const useDialog = () => useContext(DialogCtx);

export function DialogProvider({ children }) {
  const [req, setReq] = useState(null);
  const open = useCallback((kind, opts) => new Promise((resolve) => setReq({ kind, opts, resolve })), []);
  const api = useRef({ confirm: (o) => open("confirm", o), prompt: (o) => open("prompt", o) }).current;
  const close = (value) => {
    req.resolve(value);
    setReq(null);
  };
  return (
    <DialogCtx.Provider value={api}>
      {children}
      {req && <DialogBox req={req} onClose={close} />}
    </DialogCtx.Provider>
  );
}

function DialogBox({ req, onClose }) {
  const { kind, opts } = req;
  const [value, setValue] = useState(opts.defaultValue || "");
  const cancel = () => onClose(kind === "prompt" ? null : false);
  const ok = () => {
    if (kind === "prompt" && opts.mustEqual != null && value !== opts.mustEqual) return;
    onClose(kind === "prompt" ? value : true);
  };
  const blocked = kind === "prompt" && opts.mustEqual != null && value !== opts.mustEqual;
  return (
    <Modal
      title={opts.title || "Confirm"}
      onClose={cancel}
      footer={
        <>
          <button className="ghost" onClick={cancel}>
            {opts.cancelLabel || "Cancel"}
          </button>
          <button className={opts.danger ? "danger solid" : "primary"} onClick={ok} disabled={blocked} autoFocus={kind === "confirm"}>
            {opts.confirmLabel || "OK"}
          </button>
        </>
      }
    >
      {opts.message && <p className="dialog-message">{opts.message}</p>}
      {kind === "prompt" &&
        (opts.options ? (
          <select autoFocus value={value} onChange={(e) => setValue(e.target.value)}>
            {opts.options.map(([v, label]) => (
              <option key={v} value={v}>
                {label}
              </option>
            ))}
          </select>
        ) : (
          <input
            autoFocus
            value={value}
            placeholder={opts.placeholder}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && ok()}
            aria-label={opts.title}
          />
        ))}
    </Modal>
  );
}

// ------------------------------------------------------------------ small building blocks

export function Progress({ value, total, label }) {
  const pct = total ? Math.min(100, (100 * value) / total) : 0;
  return (
    <div className="progress" title={label} role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}>
      <div style={{ width: `${pct}%` }} />
    </div>
  );
}

const JOB_STATE = { running: "Running", done: "Completed", failed: "Failed", cancelled: "Cancelled" };

export function JobCard({ job, onDone }) {
  useEffect(() => {
    if (job && job.state !== "running") onDone?.(job);
  }, [job?.state]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!job) return null;
  return (
    <div className={`job-card ${job.state}`}>
      <div className="row between">
        <b>{job.title}</b>
        <span className="row small">
          <span className={`job-state ${job.state}`}>{job.state === "running" ? `${job.done} / ${job.total || "…"}` : JOB_STATE[job.state]}</span>
          {job.state === "running" && (
            <button className="link" onClick={() => api.cancelJob(job.id)}>
              Cancel
            </button>
          )}
        </span>
      </div>
      {job.state === "running" && <Progress value={job.done} total={job.total} />}
      {job.state === "running" && job.current && <div className="muted small ellipsis">{job.current}</div>}
      {job.message && <div className={job.state === "failed" ? "error-text" : "muted small"}>{job.message}</div>}
      {job.errors?.length > 0 && (
        <details>
          <summary className="small">{plural(job.errors.length, "issue")}</summary>
          <pre className="small">{job.errors.slice(0, 50).join("\n")}</pre>
        </details>
      )}
    </div>
  );
}

export function Empty({ icon = "overview", title, children }) {
  return (
    <div className="empty">
      <div className="empty-icon">
        <Icon name={icon} size={26} />
      </div>
      <h3>{title}</h3>
      {children}
    </div>
  );
}

export function Field({ label, hint, children }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {hint && <small className="muted">{hint}</small>}
    </label>
  );
}

export function PageHead({ title, children }) {
  return (
    <div className="page-head">
      <h1>{title}</h1>
      {children && <div className="row">{children}</div>}
    </div>
  );
}

/** Lets the user pick a folder on the machine running the server. */
export function FolderBrowser({ onPick, onClose, title = "Select folder", pickLabel = "Select" }) {
  const [state, setState] = useState({ path: "", dirs: [], parent: null });
  const [err, setErr] = useState("");
  const open = (p) =>
    api
      .fs(p)
      .then((s) => {
        setState(s);
        setErr("");
      })
      .catch((e) => setErr(e.message));
  useEffect(() => {
    open("");
  }, []);
  return (
    <Modal
      title={title}
      onClose={onClose}
      footer={
        <>
          <span className="muted small ellipsis grow">{state.path || "No folder selected"}</span>
          <button className="ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="primary" disabled={!state.path} onClick={() => onPick(state.path)}>
            {pickLabel}
          </button>
        </>
      }
    >
      <div className="row">
        <input
          autoFocus
          value={state.path}
          aria-label="Folder path"
          onChange={(e) => setState({ ...state, path: e.target.value })}
          onKeyDown={(e) => e.key === "Enter" && open(state.path)}
        />
        <button onClick={() => open(state.path)}>Open</button>
      </div>
      {err && <div className="error-text">{err}</div>}
      <div className="folder-list">
        {state.parent !== null && state.path && (
          <div onClick={() => open(state.parent)}>
            <Icon name="folderUp" /> ..
          </div>
        )}
        {state.dirs.map((d) => (
          <div key={d.path} onClick={() => open(d.path)}>
            <Icon name="folder" /> {d.name}
          </div>
        ))}
        {!state.dirs.length && <div className="muted">{state.files ? `${state.files} files, no subfolders` : "Empty folder"}</div>}
      </div>
    </Modal>
  );
}

export const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

export const fmtDate = (s) => (s ? new Date(s).toLocaleString() : "");

export function ThemeToggle() {
  const [theme, setTheme] = useTheme();
  const next = theme === "dark" ? "light" : "dark";
  return (
    <button className="icon theme-toggle" onClick={() => setTheme(next)} title={`Switch to ${next} mode`} aria-label={`Switch to ${next} mode`}>
      <Icon name={theme === "dark" ? "sun" : "moon"} />
    </button>
  );
}
