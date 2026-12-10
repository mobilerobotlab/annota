import { useEffect, useState } from "react";
import { STATUS_LABELS, api } from "../api.js";
import { Icon } from "../components/icons.jsx";
import { Empty, PageHead, plural, useDialog, useToast } from "../components/ui.jsx";
import { go, useEvents, useLoad, useThrottle } from "../hooks.js";

const PAGE = 120;

/** Image grid with filters, selection and bulk actions. Clicking an image opens the editor with the same filter. */
export default function ImagesPage({ pid, project, query, reload: reloadProject }) {
  const toast = useToast();
  const dialog = useDialog();
  const filter = {
    status: query.status || "",
    classId: query.classId || "",
    split: query.split || "",
    assignee: query.assignee || "",
    search: query.search || "",
    sort: query.sort || "uploaded",
  };
  const setFilter = (patch) => go(`p/${pid}/images`, { ...filter, ...patch });
  const [limit, setLimit] = useState(PAGE);
  const [selected, setSelected] = useState(new Set());
  const list = useLoad(() => api.images(pid, { ...filter, limit, offset: 0 }), [pid, JSON.stringify(filter), limit]);
  const reloadSoon = useThrottle(list.reload, 1500);
  useEvents((e) => e.projectId === pid && e.type === "image" && reloadSoon());
  useEffect(() => setSelected(new Set()), [JSON.stringify(filter)]); // eslint-disable-line react-hooks/exhaustive-deps

  const [search, setSearch] = useState(filter.search);
  // keep the box in step with the URL (back/forward, links, "All"), so a stale text is never applied on blur
  useEffect(() => setSearch(filter.search), [filter.search]);
  const images = list.data?.images || [];
  const total = list.data?.total ?? 0;
  const color = (id) => project.classes.find((c) => c.id === id)?.color || "#888";
  const members = project.members || [];

  const toggle = (id, e) => {
    e.stopPropagation();
    e.preventDefault();
    setSelected((s) => {
      const n = new Set(s);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });
  };

  const bulk = async (body, label) => {
    if (
      body.delete &&
      !(await dialog.confirm({
        title: "Delete images",
        message: `Delete ${plural(selected.size, "image")}? Shared projects remove them from teammates' copies at the next sync.`,
        confirmLabel: "Delete",
        danger: true,
      }))
    )
      return;
    try {
      const r = await api.bulk(pid, { ids: [...selected], ...body });
      toast(`${label}: ${plural(r.changed, "image")}`, r.errors.length ? "error" : "ok");
      setSelected(new Set());
      list.reload();
      reloadProject();
    } catch (e) {
      toast(e.message, "error");
    }
  };

  const open = (im) => go(`p/${pid}/annotate/${im.id}`, filter);

  return (
    <>
      <PageHead title="Annotate">
        {images.length > 0 && (
          <button className="primary" onClick={() => open(images.find((i) => i.status === "unannotated") || images[0])}>
            <Icon name="annotate" /> Start annotating
          </button>
        )}
      </PageHead>
      <div className="filters">
        <div className="tabs">
          <button className={!filter.status ? "on" : ""} onClick={() => setFilter({ status: "" })}>
            All
          </button>
          {Object.entries(STATUS_LABELS).map(([k, l]) => (
            <button key={k} className={filter.status === k ? "on" : ""} onClick={() => setFilter({ status: k })}>
              <span className={`dot ${k}`} /> {l}
            </button>
          ))}
        </div>
        <select value={filter.classId} onChange={(e) => setFilter({ classId: e.target.value })} aria-label="Class filter">
          <option value="">Any class</option>
          {project.classes.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <select value={filter.split} onChange={(e) => setFilter({ split: e.target.value })} aria-label="Split filter">
          <option value="">Any split</option>
          <option value="train">Train</option>
          <option value="valid">Validation</option>
          <option value="test">Test</option>
          <option value="none">Unassigned</option>
        </select>
        {members.length > 0 && (
          <select aria-label="Assignee filter" value={filter.assignee} onChange={(e) => setFilter({ assignee: e.target.value })}>
            <option value="">Anyone</option>
            <option value="none">Unassigned</option>
            {members.map((m) => (
              <option key={m.email || m.name} value={m.email || m.name}>
                {m.name || m.email}
              </option>
            ))}
          </select>
        )}
        <select value={filter.sort} onChange={(e) => setFilter({ sort: e.target.value })} aria-label="Sort order">
          <option value="uploaded">Upload order</option>
          <option value="name">File name</option>
          <option value="updated">Last changed</option>
        </select>
        <input
          className="search"
          aria-label="Search"
          placeholder="Search file name or ID"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && setFilter({ search })}
          onBlur={() => search !== filter.search && setFilter({ search })}
        />
      </div>

      {selected.size > 0 && (
        <div className="bulk-bar">
          <b>{selected.size} selected</b>
          <button onClick={() => setSelected(new Set(images.map((i) => i.id)))}>Select all shown</button>
          <select value="" onChange={(e) => e.target.value && bulk({ patch: { status: e.target.value } }, "Status changed")}>
            <option value="">Set status…</option>
            {Object.entries(STATUS_LABELS).map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </select>
          <select value="" onChange={(e) => e.target.value && bulk({ patch: { split: e.target.value === "none" ? null : e.target.value } }, "Split changed")}>
            <option value="">Set split…</option>
            <option value="train">Train</option>
            <option value="valid">Validation</option>
            <option value="test">Test</option>
            <option value="none">Unassigned</option>
          </select>
          {members.length > 0 && (
            <select value="" onChange={(e) => e.target.value && bulk({ patch: { assignee: e.target.value === "none" ? null : e.target.value } }, "Assigned")}>
              <option value="">Assign to…</option>
              <option value="none">Nobody</option>
              {members.map((m) => (
                <option key={m.email || m.name} value={m.email || m.name}>
                  {m.name || m.email}
                </option>
              ))}
            </select>
          )}
          <button className="danger" onClick={() => bulk({ delete: true }, "Deleted")}>
            <Icon name="trash" /> Delete
          </button>
          <button className="ghost" onClick={() => setSelected(new Set())}>
            Clear
          </button>
        </div>
      )}

      <div className="muted small">{list.loading && !list.data ? "Loading…" : `${total} ${total === 1 ? "image" : "images"}`}</div>
      {list.data && !total && (
        <Empty icon="search" title="No matching images">
          <a href={`#/p/${pid}/upload`}>Upload images</a>
        </Empty>
      )}
      <div className="grid">
        {images.map((im) => (
          <a key={im.id} className={`tile ${selected.has(im.id) ? "sel" : ""}`} href={`#/p/${pid}/annotate/${im.id}?${new URLSearchParams(Object.entries(filter).filter(([, v]) => v))}`}>
            <img src={api.thumbUrl(pid, im)} loading="lazy" alt="" />
            <span className={`check ${selected.size ? "show" : ""}`} onClick={(e) => toggle(im.id, e)} role="checkbox" aria-checked={selected.has(im.id)} aria-label="Select image">
              {selected.has(im.id) && <Icon name="check" size={13} />}
            </span>
            <span className={`status-pill ${im.status}`}>{STATUS_LABELS[im.status]}</span>
            <div className="tile-foot">
              <span className="ellipsis" title={im.originalName}>
                {im.originalName}
              </span>
              <span className="tile-classes">
                {im.classIds.slice(0, 5).map((id) => (
                  <i key={id} style={{ background: color(id) }} />
                ))}
                {project.type === "classification"
                  ? im.tags.map((t) => project.classes.find((c) => c.id === t)?.name).join(", ")
                  : im.annotationCount}
              </span>
            </div>
          </a>
        ))}
      </div>
      {images.length < total && (
        <div className="center-row">
          <button onClick={() => setLimit((l) => l + PAGE * 2)}>Show more ({total - images.length} remaining)</button>
        </div>
      )}
    </>
  );
}
