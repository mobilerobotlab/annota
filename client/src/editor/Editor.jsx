import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { STATUS_LABELS, api } from "../api.js";
import { Icon } from "../components/icons.jsx";
import { plural, ThemeToggle, useToast } from "../components/ui.jsx";
import { go, useEvents, useLocalStorage } from "../hooks.js";
import {
  HANDLES,
  HANDLE_CURSOR,
  area,
  boxOf,
  handlePoint,
  hit,
  moveBox,
  movePolygon,
  r2,
  rectFrom,
  resizeBox,
  segmentDistance,
} from "./geometry.js";
import ImageTools from "./ImageTools.jsx";

const uid = () => Math.random().toString(36).slice(2, 10);
const SAVE_DELAY = 600;
const HISTORY = 100;

/**
 * Full-window annotation editor.
 *
 * The image and an SVG overlay share one CSS transform (pan + zoom); all geometry is in image pixels.
 * Changes are saved automatically shortly after each edit and before leaving the image.
 */
export default function Editor({ pid, iid, query }) {
  const toast = useToast();
  const [project, setProject] = useState(null);
  const [ids, setIds] = useState([]);
  const [image, setImage] = useState(null);
  const [anns, setAnns] = useState([]);
  const [tags, setTags] = useState([]);
  const [history, setHistory] = useState({ past: [], future: [] });
  const [selected, setSelected] = useState(null);
  const [hover, setHover] = useState(null);
  const [draft, setDraft] = useState(null); // box being drawn or polygon points
  const [save, setSave] = useState({ state: "saved" });
  const [view, setView] = useState({ s: 1, x: 0, y: 0 });
  const [busy, setBusy] = useState("");
  const [editHistory, setEditHistory] = useState(0);
  const [crop, setCrop] = useState(null);
  const [prefs, setPrefs] = useLocalStorage("editor-prefs", {
    tool: "box",
    classId: null,
    fill: 0.15,
    labels: true,
    hide: false,
    alMode: "add",
    panel: "annotations",
  });
  const viewport = useRef(null);
  const svgRef = useRef(null);
  const drag = useRef(null);
  const saveTimer = useRef(null);
  const pending = useRef(null);
  const clipboard = useRef(null);
  const [spaceDown, setSpaceDown] = useState(false);

  const tool = crop ? "crop" : prefs.tool;
  const annsRef = useRef(anns);
  annsRef.current = anns;
  const classes = project?.classes || [];
  const classOf = (id) => classes.find((c) => c.id === id);
  const currentClass = classOf(prefs.classId) ? prefs.classId : classes[0]?.id;
  const W = image?.width || 1;
  const H = image?.height || 1;
  const isClassification = project?.type === "classification";
  const idx = ids.indexOf(iid);

  // ------------------------------------------------------------------ loading
  useEffect(() => {
    api
      .project(pid)
      .then((r) => setProject(r.project))
      .catch((e) => toast(e.message, "error"));
    const { status, classId, split, assignee, search, sort } = query;
    api.imageIds(pid, { status, classId, split, assignee, search, sort }).then((r) => setIds(r.ids));
  }, [pid]); // eslint-disable-line react-hooks/exhaustive-deps

  const load = useCallback(
    async (id) => {
      try {
        const r = await api.image(pid, id);
        setImage(r.image);
        setAnns(r.image.annotations.map((a) => ({ ...a, id: a.id || uid() })));
        setTags(r.image.tags);
        setEditHistory(r.history);
        setHistory({ past: [], future: [] });
        setSelected(null);
        setDraft(null);
        setCrop(null);
        setSave({ state: "saved" });
      } catch (e) {
        toast(e.message, "error");
      }
    },
    [pid, toast],
  );

  useEffect(() => {
    load(iid);
  }, [iid, load]);

  // a teammate (or the MCP server) changed this image: reload when we have nothing unsaved
  useEvents((e) => {
    if (e.type === "project" && e.projectId === pid) api.project(pid).then((r) => setProject(r.project));
    if (e.type === "image" && e.projectId === pid && e.imageId === iid && !pending.current && save.state === "saved") {
      api.image(pid, iid).then((r) => {
        if (r.image.updatedAt !== image?.updatedAt) load(iid);
      });
    }
  });

  // fit the image when it loads
  const fit = useCallback(() => {
    const el = viewport.current;
    if (!el || !image) return;
    const s = Math.min((el.clientWidth - 40) / image.width, (el.clientHeight - 40) / image.height);
    setView({ s, x: (el.clientWidth - image.width * s) / 2, y: (el.clientHeight - image.height * s) / 2 });
  }, [image]);
  useEffect(fit, [image?.id, image?.width, image?.height]); // eslint-disable-line react-hooks/exhaustive-deps

  // ------------------------------------------------------------------ saving
  const flush = useCallback(async () => {
    clearTimeout(saveTimer.current);
    const body = pending.current;
    if (!body) return true;
    pending.current = null;
    setSave({ state: "saving" });
    try {
      const r = await api.saveImage(pid, body.id, body.patch);
      setImage((im) =>
        im && im.id === r.image.id ? { ...im, updatedAt: r.image.updatedAt, status: r.image.status } : im,
      );
      setSave({ state: pending.current ? "dirty" : "saved" });
      return true;
    } catch (e) {
      setSave({ state: "error", message: e.message });
      toast(e.status === 409 ? "Someone else changed this image. Reloading it." : `Not saved: ${e.message}`, "error");
      if (e.status === 409) load(body.id);
      return false;
    }
  }, [pid, toast, load]);

  const queueSave = useCallback(
    (patch) => {
      pending.current = { id: image.id, patch: { ...(pending.current?.patch || {}), ...patch } };
      setSave({ state: "dirty" });
      clearTimeout(saveTimer.current);
      saveTimer.current = setTimeout(flush, SAVE_DELAY);
    },
    [image, flush],
  );

  useEffect(() => {
    const before = (e) => {
      if (pending.current) {
        flush();
        e.preventDefault();
      }
    };
    window.addEventListener("beforeunload", before);
    return () => window.removeEventListener("beforeunload", before);
  }, [flush]);

  const clean = (list) =>
    list.map(({ id, classId, type, bbox, points, confidence, source }) =>
      type === "polygon"
        ? {
            id,
            classId,
            type,
            points: points.map(([x, y]) => [r2(x), r2(y)]),
            ...(confidence != null ? { confidence, source } : source ? { source } : {}),
          }
        : {
            id,
            classId,
            type: "bbox",
            bbox: { x: r2(bbox.x), y: r2(bbox.y), w: r2(bbox.w), h: r2(bbox.h) },
            ...(confidence != null ? { confidence, source } : source ? { source } : {}),
          },
    );

  /** Replaces the annotation list, records undo history and schedules a save. */
  const commit = useCallback(
    (next, prev = anns) => {
      setHistory((h) => ({ past: [...h.past.slice(-HISTORY), prev], future: [] }));
      setAnns(next);
      queueSave({ annotations: clean(next) });
    },
    [anns, queueSave],
  );

  const undo = () => {
    if (!history.past.length) return;
    const prev = history.past.at(-1);
    setHistory((h) => ({ past: h.past.slice(0, -1), future: [anns, ...h.future] }));
    setAnns(prev);
    queueSave({ annotations: clean(prev) });
  };
  const redo = () => {
    if (!history.future.length) return;
    const next = history.future[0];
    setHistory((h) => ({ past: [...h.past, anns], future: h.future.slice(1) }));
    setAnns(next);
    queueSave({ annotations: clean(next) });
  };

  // ------------------------------------------------------------------ navigation
  const goTo = async (id) => {
    if (!id || id === iid) return;
    await flush();
    go(`p/${pid}/annotate/${id}`, query);
  };
  const step = (d) => {
    const next = ids[idx + d];
    if (next) goTo(next);
    else toast(d > 0 ? "Last image in the list" : "First image in the list", "info", 1500);
  };
  const close = async () => {
    await flush();
    go(`p/${pid}/images`, query);
  };
  const setStatus = async (status, next = false) => {
    queueSave({ status });
    await flush();
    setImage((im) => ({ ...im, status }));
    if (next) step(1);
  };

  // preload the next image
  useEffect(() => {
    const n = ids[idx + 1];
    if (n) new Image().src = `/api/projects/${pid}/images/${n}/thumb`;
  }, [ids, idx, pid]);

  // ------------------------------------------------------------------ pointer handling
  const toImage = (e) => {
    const r = svgRef.current.getBoundingClientRect();
    return [((e.clientX - r.left) * W) / r.width, ((e.clientY - r.top) * H) / r.height];
  };
  const clampPt = ([x, y]) => [Math.min(W, Math.max(0, x)), Math.min(H, Math.max(0, y))];

  const onWheel = (e) => {
    const el = viewport.current.getBoundingClientRect();
    const mx = e.clientX - el.left;
    const my = e.clientY - el.top;
    const k = Math.exp(-e.deltaY * 0.0015);
    setView((v) => {
      const s = Math.min(40, Math.max(0.05, v.s * k));
      return { s, x: mx - ((mx - v.x) * s) / v.s, y: my - ((my - v.y) * s) / v.s };
    });
  };

  const zoomBy = (k) => {
    const el = viewport.current;
    const mx = el ? el.clientWidth / 2 : 0;
    const my = el ? el.clientHeight / 2 : 0;
    setView((v) => {
      const s = Math.min(40, Math.max(0.05, v.s * k));
      return { s, x: mx - ((mx - v.x) * s) / v.s, y: my - ((my - v.y) * s) / v.s };
    });
  };

  const pickAt = (p) => {
    const hits = anns.filter((a) => hit(a, p));
    if (!hits.length) return null;
    return hits.sort((a, b) => area(a) - area(b))[0].id; // smallest on top
  };

  const onPointerDown = (e) => {
    if (!image) return;
    const p = toImage(e);
    if (e.button === 1 || e.button === 2 || spaceDown || tool === "pan") {
      drag.current = { type: "pan", sx: e.clientX, sy: e.clientY, v: view };
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }
    if (e.button !== 0 || prefs.hide) return;
    const handle = e.target.dataset?.handle;
    const vertex = e.target.dataset?.vertex;
    e.currentTarget.setPointerCapture(e.pointerId);

    if (tool === "crop") {
      if (handle) drag.current = { type: "crop-resize", handle, start: crop };
      else if (crop && p[0] > crop.x && p[0] < crop.x + crop.w && p[1] > crop.y && p[1] < crop.y + crop.h)
        drag.current = { type: "crop-move", p0: p, start: crop };
      else drag.current = { type: "crop-new", p0: clampPt(p) };
      return;
    }
    if (handle && selected) {
      drag.current = { type: "resize", id: selected, handle, before: anns };
      return;
    }
    if (vertex != null && selected) {
      drag.current = { type: "vertex", id: selected, index: Number(vertex), before: anns };
      return;
    }
    if (tool === "polygon") {
      if (!classes.length) return toast("Add a class first.", "error");
      const pt = clampPt(p);
      const pts = draft?.points || [];
      // clicking the first point closes the polygon
      if (pts.length >= 3 && Math.hypot(pts[0][0] - pt[0], pts[0][1] - pt[1]) < 8 / view.s) {
        finishPolygon(pts);
        setDraft(null);
      } else setDraft({ points: [...pts, pt], cursor: pt });
      return;
    }
    const target = pickAt(p);
    // select tool: pick and drag; box tool: always draw, so boxes can be drawn inside others (a plain click selects)
    if (tool === "select") {
      setSelected(target);
      if (target) drag.current = { type: "move", id: target, p0: p, before: anns };
      return;
    }
    if (tool === "box") {
      if (!classes.length) return toast("Add a class first.", "error");
      setSelected(null);
      drag.current = { type: "draw", p0: clampPt(p) };
      setDraft({ box: { x: p[0], y: p[1], w: 0, h: 0 } });
    }
  };

  const onPointerMove = (e) => {
    const d = drag.current;
    if (!image) return;
    const p = toImage(e);
    if (!d) {
      if (tool === "polygon" && draft?.points) setDraft((dr) => (dr ? { ...dr, cursor: clampPt(p) } : dr));
      if (tool === "box" || tool === "polygon") setCursorPos(p);
      return;
    }
    if (d.type === "pan") {
      setView({ ...d.v, x: d.v.x + e.clientX - d.sx, y: d.v.y + e.clientY - d.sy });
    } else if (d.type === "draw") {
      setDraft({ box: rectFrom(d.p0, clampPt(p)) });
    } else if (d.type === "crop-new") {
      setCrop(rectFrom(d.p0, clampPt(p)));
    } else if (d.type === "crop-move") {
      setCrop(moveBox(d.start, p[0] - d.p0[0], p[1] - d.p0[1], W, H));
    } else if (d.type === "crop-resize") {
      setCrop(resizeBox(d.start, d.handle, p, W, H));
    } else if (d.type === "move") {
      const dx = p[0] - d.p0[0];
      const dy = p[1] - d.p0[1];
      d.moved = true;
      setAnns(
        d.before.map((a) =>
          a.id !== d.id
            ? a
            : a.type === "polygon"
              ? { ...a, points: movePolygon(a.points, dx, dy, W, H) }
              : { ...a, bbox: moveBox(a.bbox, dx, dy, W, H) },
        ),
      );
    } else if (d.type === "resize") {
      d.moved = true;
      setAnns(d.before.map((a) => (a.id === d.id ? { ...a, bbox: resizeBox(a.bbox, d.handle, p, W, H) } : a)));
    } else if (d.type === "vertex") {
      d.moved = true;
      setAnns(
        d.before.map((a) =>
          a.id === d.id ? { ...a, points: a.points.map((q, i) => (i === d.index ? clampPt(p) : q)) } : a,
        ),
      );
    }
  };

  const onPointerUp = () => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (d.type === "draw") {
      const b = draft?.box;
      setDraft(null);
      if (b && b.w * view.s >= 4 && b.h * view.s >= 4) {
        const a = { id: uid(), classId: currentClass, type: "bbox", bbox: b };
        commit([...anns, a]);
        setSelected(a.id);
      } else setSelected(pickAt(d.p0));
    } else if (d.type === "crop-new" && crop && (crop.w < 2 || crop.h < 2)) {
      setCrop({ x: 0, y: 0, w: W, h: H });
    } else if (["move", "resize", "vertex"].includes(d.type) && d.moved) {
      const fixed = annsRef.current.filter((a) => a.type !== "bbox" || (a.bbox.w >= 1 && a.bbox.h >= 1));
      commit(fixed, d.before);
    }
  };

  const [cursorPos, setCursorPos] = useState(null);

  const finishPolygon = (pts) => {
    if (pts.length < 3) return;
    if (!classes.length) return toast("Add a class first.", "error");
    const a = { id: uid(), classId: currentClass, type: "polygon", points: pts };
    commit([...anns, a]);
    setSelected(a.id);
  };

  const onDoubleClick = (e) => {
    if (tool === "polygon" && draft?.points?.length >= 3) {
      finishPolygon(draft.points.slice(0, -1).length >= 3 ? draft.points.slice(0, -1) : draft.points);
      setDraft(null);
      return;
    }
    // double click on a polygon edge inserts a vertex; on a vertex removes it
    const sel = anns.find((a) => a.id === selected);
    if (!sel || sel.type !== "polygon") return;
    // find the vertex by distance: pointer capture retargets the event to the canvas
    const p = toImage(e);
    const vertex = sel.points.findIndex((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < 8 / view.s);
    if (vertex >= 0) {
      if (sel.points.length > 3)
        commit(anns.map((a) => (a.id === sel.id ? { ...a, points: a.points.filter((_, i) => i !== vertex) } : a)));
      return;
    }
    let best = null;
    sel.points.forEach((q, i) => {
      const r = segmentDistance(p, q, sel.points[(i + 1) % sel.points.length]);
      if (!best || r.d < best.d) best = { ...r, i };
    });
    if (best && best.d < 10 / view.s) {
      const pts = [...sel.points];
      pts.splice(best.i + 1, 0, best.q);
      commit(anns.map((a) => (a.id === sel.id ? { ...a, points: pts } : a)));
    }
  };

  // ------------------------------------------------------------------ actions
  const setClass = (classId) => {
    setPrefs({ classId });
    if (selected)
      commit(anns.map((a) => (a.id === selected ? { ...a, classId, source: undefined, confidence: undefined } : a)));
  };
  const remove = (id = selected) => {
    if (!id) return;
    commit(anns.filter((a) => a.id !== id));
    setSelected(null);
  };
  const toggleTag = (classId) => {
    const next = tags.includes(classId)
      ? tags.filter((t) => t !== classId)
      : project.multiLabel
        ? [...tags, classId]
        : [classId];
    setTags(next);
    queueSave({ tags: next });
  };
  const copy = () => {
    clipboard.current = selected ? anns.filter((a) => a.id === selected) : anns;
    toast(`${plural(clipboard.current.length, "annotation")} copied`, "info", 1200);
  };
  const paste = () => {
    const list = clipboard.current;
    if (!list?.length) return;
    const fitIn = (a) =>
      a.type === "polygon"
        ? { ...a, points: a.points.map(([x, y]) => [Math.min(W, x), Math.min(H, y)]) }
        : { ...a, bbox: moveBox(a.bbox, 0, 0, W, H) };
    commit([...anns, ...list.map((a) => fitIn({ ...a, id: uid() }))]);
  };
  const copyFromPrevious = async () => {
    const prev = ids[idx - 1];
    if (!prev) return toast("No previous image", "info");
    if (!classes.length) return;
    const r = await api.image(pid, prev);
    const sx = W / r.image.width;
    const sy = H / r.image.height;
    const moved = r.image.annotations.map((a) =>
      a.type === "polygon"
        ? { ...a, id: uid(), points: a.points.map(([x, y]) => [x * sx, y * sy]) }
        : { ...a, id: uid(), bbox: { x: a.bbox.x * sx, y: a.bbox.y * sy, w: a.bbox.w * sx, h: a.bbox.h * sy } },
    );
    commit([...anns, ...moved]);
    toast(`${moved.length} annotations copied from the previous image`, "ok");
  };

  const autoLabel = async () => {
    if (busy || isClassification) return;
    setBusy("Detecting…");
    try {
      await flush();
      const r = await api.autolabelImage(pid, iid, { mode: prefs.alMode, apply: false });
      const next = r.annotations.map((a) => ({ ...a, id: a.id || uid() }));
      commit(next);
      toast(
        `${r.found} found, ${r.added} added (${(r.ms / 1000).toFixed(1)} s)${r.unmapped.length ? ` · skipped: ${r.unmapped.join(", ")}` : ""}`,
        "ok",
        5000,
      );
    } catch (e) {
      toast(e.message, "error", 8000);
    } finally {
      setBusy("");
    }
  };

  const applyTransform = async (ops, label) => {
    await flush();
    setBusy(label);
    try {
      const r = await api.transform(pid, iid, { ops });
      toast(
        `${label}: ${r.width}×${r.height}, ${r.kept} annotations kept${r.dropped ? `, ${r.dropped} removed` : ""}`,
        "ok",
      );
      setCrop(null);
      await load(iid);
    } catch (e) {
      toast(e.message, "error");
    } finally {
      setBusy("");
    }
  };
  const undoTransform = async () => {
    await flush();
    try {
      await api.undoTransform(pid, iid);
      toast("Image edit undone", "ok");
      await load(iid);
    } catch (e) {
      toast(e.message, "error");
    }
  };

  // ------------------------------------------------------------------ keyboard
  useEffect(() => {
    const down = (e) => {
      if (e.target.closest("input, select, textarea")) return;
      const k = e.key.toLowerCase();
      const mod = e.ctrlKey || e.metaKey;
      if (k === " ") {
        setSpaceDown(true);
        e.preventDefault();
        return;
      }
      if (mod && k === "z") return (e.preventDefault(), e.shiftKey ? redo() : undo());
      if (mod && k === "y") return (e.preventDefault(), redo());
      if (mod && k === "c") return copy();
      if (mod && k === "v") return paste();
      if (mod && k === "s") return (e.preventDefault(), flush());
      if (mod) return;
      if (/^[1-9]$/.test(k) && classes[Number(k) - 1]) {
        const c = classes[Number(k) - 1];
        return isClassification ? toggleTag(c.id) : setClass(c.id);
      }
      switch (k) {
        case "v":
          setPrefs({ tool: "select" });
          break;
        case "b":
        case "w":
          setPrefs({ tool: "box" });
          break;
        case "p":
          if (project?.type !== "detection") setPrefs({ tool: "polygon" });
          break;
        case "delete":
        case "backspace":
          if (draft?.points) setDraft((d) => (d.points.length > 1 ? { ...d, points: d.points.slice(0, -1) } : null));
          else remove();
          e.preventDefault();
          break;
        case "escape":
          if (crop) setCrop(null);
          else if (draft) setDraft(null);
          else setSelected(null);
          break;
        case "enter":
          e.preventDefault();
          if (draft?.points) {
            finishPolygon(draft.points);
            setDraft(null);
          } else if (crop)
            applyTransform([{ op: "crop", x: crop.x, y: crop.y, width: crop.w, height: crop.h }], "Cropped");
          else setStatus(e.shiftKey || image.status === "approved" ? "approved" : "annotated", true);
          break;
        case "a":
        case "arrowleft":
          step(-1);
          break;
        case "d":
        case "arrowright":
          step(1);
          break;
        case "h":
          setPrefs({ hide: !prefs.hide });
          break;
        case "l":
          setPrefs({ labels: !prefs.labels });
          break;
        case "f":
          fit();
          break;
        case "g":
          autoLabel();
          break;
        case "tab": {
          e.preventDefault();
          if (!anns.length) break;
          const i = anns.findIndex((a) => a.id === selected);
          setSelected(anns[(i + (e.shiftKey ? anns.length - 1 : 1)) % anns.length].id);
          break;
        }
        default:
      }
    };
    const up = (e) => e.key === " " && setSpaceDown(false);
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
    };
  });

  // ------------------------------------------------------------------ render
  const s = view.s;
  const sw = 2 / s;
  const hs = 9 / s;
  const fs = 13 / s;
  const sel = anns.find((a) => a.id === selected);
  const counts = useMemo(() => {
    const m = {};
    for (const a of anns) m[a.classId] = (m[a.classId] || 0) + 1;
    return m;
  }, [anns]);
  const cursor =
    drag.current?.type === "pan"
      ? "grabbing"
      : spaceDown || tool === "pan"
        ? "grab"
        : tool === "box" || tool === "polygon" || tool === "crop"
          ? "crosshair"
          : "default";

  if (!project || !image) return <div className="editor loading">Loading…</div>;

  return (
    <div className="editor">
      <header className="ed-top">
        <button className="ghost" onClick={close} title="Back to the image list">
          <Icon name="back" /> <span className="ellipsis ed-project">{project.name}</span>
        </button>
        <span className="ed-name ellipsis" title={image.originalName}>
          {image.originalName}
        </span>
        <span className="muted small nowrap">
          {image.width}×{image.height}
          {idx >= 0 ? ` · ${idx + 1} / ${ids.length}` : ""}
        </span>
        <span className={`status-pill ${image.status}`}>{STATUS_LABELS[image.status]}</span>
        <span className="grow" />
        {!isClassification && (
          <div className="seg">
            <button
              className={tool === "select" ? "on" : ""}
              onClick={() => setPrefs({ tool: "select" })}
              title="Select (V)"
              aria-label="Select tool"
            >
              <Icon name="select" />
            </button>
            <button
              className={tool === "box" ? "on" : ""}
              onClick={() => setPrefs({ tool: "box" })}
              title="Box (B)"
              aria-label="Box tool"
            >
              <Icon name="box" />
            </button>
            {project.type !== "detection" && (
              <button
                className={tool === "polygon" ? "on" : ""}
                onClick={() => setPrefs({ tool: "polygon" })}
                title="Polygon (P)"
                aria-label="Polygon tool"
              >
                <Icon name="polygon" />
              </button>
            )}
            <button
              className={tool === "pan" ? "on" : ""}
              onClick={() => setPrefs({ tool: "pan" })}
              title="Pan (Space or right mouse button)"
              aria-label="Pan tool"
            >
              <Icon name="pan" />
            </button>
          </div>
        )}
        <div className="seg">
          <button onClick={undo} disabled={!history.past.length} title="Undo (Ctrl+Z)" aria-label="Undo">
            <Icon name="undo" />
          </button>
          <button onClick={redo} disabled={!history.future.length} title="Redo (Ctrl+Y)" aria-label="Redo">
            <Icon name="redo" />
          </button>
        </div>
        <div className="seg">
          <button onClick={() => zoomBy(1 / 1.25)} title="Zoom out" aria-label="Zoom out">
            <Icon name="zoomOut" />
          </button>
          <button onClick={fit} title="Fit to window (F)" className="zoom-value">
            {Math.round(s * 100)}%
          </button>
          <button onClick={() => zoomBy(1.25)} title="Zoom in" aria-label="Zoom in">
            <Icon name="zoomIn" />
          </button>
        </div>
        {!isClassification && (
          <button onClick={autoLabel} disabled={!!busy} title="Auto-label this image (G)">
            <Icon name="zap" /> {busy === "Detecting…" ? "Detecting…" : "Auto-label"}
          </button>
        )}
        <span className={`save-state ${save.state}`} title={save.message}>
          {{ saved: "Saved", saving: "Saving…", dirty: "Unsaved", error: "Not saved" }[save.state]}
        </span>
        <div className="seg">
          <button onClick={() => step(-1)} title="Previous image (A / ←)" aria-label="Previous image">
            <Icon name="prev" />
          </button>
          <button onClick={() => step(1)} title="Next image (D / →)" aria-label="Next image">
            <Icon name="next" />
          </button>
        </div>
        <ThemeToggle />
      </header>

      <div className="ed-body">
        <div
          ref={viewport}
          className="ed-canvas"
          style={{ cursor }}
          onWheel={onWheel}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerLeave={() => setCursorPos(null)}
          onDoubleClick={onDoubleClick}
          onContextMenu={(e) => e.preventDefault()}
        >
          <div
            className="ed-stage"
            style={{ width: W, height: H, transform: `translate(${view.x}px, ${view.y}px) scale(${s})` }}
          >
            <img src={api.fileUrl(pid, image)} width={W} height={H} draggable={false} alt="" />
            <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} width={W} height={H}>
              {!prefs.hide &&
                anns.map((a) => {
                  const c = classOf(a.classId)?.color || "#f00";
                  const on = a.id === selected;
                  const hov = a.id === hover;
                  const b = boxOf(a);
                  const label = classOf(a.classId)?.name || "?";
                  return (
                    <g key={a.id} className={on ? "sel" : ""}>
                      {a.type === "polygon" ? (
                        <polygon
                          points={a.points.map((p) => p.join(",")).join(" ")}
                          fill={c}
                          fillOpacity={on ? prefs.fill + 0.15 : prefs.fill}
                          stroke={c}
                          strokeWidth={on || hov ? sw * 1.6 : sw}
                        />
                      ) : (
                        <rect
                          x={a.bbox.x}
                          y={a.bbox.y}
                          width={a.bbox.w}
                          height={a.bbox.h}
                          fill={c}
                          fillOpacity={on ? prefs.fill + 0.15 : prefs.fill}
                          stroke={c}
                          strokeWidth={on || hov ? sw * 1.6 : sw}
                          strokeDasharray={a.source === "model" ? `${6 / s} ${3 / s}` : undefined}
                        />
                      )}
                      {prefs.labels && b.w * s > 28 && (
                        <text
                          x={b.x + 3 / s}
                          y={b.y - 4 / s}
                          fontSize={fs}
                          fill={c}
                          stroke="#000"
                          strokeWidth={3 / s}
                          paintOrder="stroke"
                        >
                          {label}
                          {a.confidence != null ? ` ${Math.round(a.confidence * 100)}%` : ""}
                        </text>
                      )}
                    </g>
                  );
                })}
              {!prefs.hide &&
                sel &&
                tool !== "crop" &&
                sel.type === "bbox" &&
                HANDLES.map((h) => {
                  const [x, y] = handlePoint(sel.bbox, h);
                  return (
                    <rect
                      key={h}
                      data-handle={h}
                      className="handle"
                      x={x - hs / 2}
                      y={y - hs / 2}
                      width={hs}
                      height={hs}
                      strokeWidth={1 / s}
                      style={{ cursor: HANDLE_CURSOR[h] }}
                    />
                  );
                })}
              {!prefs.hide &&
                sel &&
                tool !== "crop" &&
                sel.type === "polygon" &&
                sel.points.map(([x, y], i) => (
                  <circle key={i} data-vertex={i} className="handle" cx={x} cy={y} r={hs / 2} strokeWidth={1 / s} />
                ))}
              {draft?.box && (
                <rect
                  x={draft.box.x}
                  y={draft.box.y}
                  width={draft.box.w}
                  height={draft.box.h}
                  fill="none"
                  stroke={classOf(currentClass)?.color || "#fff"}
                  strokeWidth={sw}
                  strokeDasharray={`${6 / s} ${4 / s}`}
                />
              )}
              {draft?.points && (
                <g>
                  <polyline
                    points={[...draft.points, draft.cursor || draft.points.at(-1)].map((p) => p.join(",")).join(" ")}
                    fill="none"
                    stroke={classOf(currentClass)?.color || "#fff"}
                    strokeWidth={sw}
                  />
                  {draft.points.map(([x, y], i) => (
                    <circle
                      key={i}
                      cx={x}
                      cy={y}
                      r={(i === 0 ? 6 : 3.5) / s}
                      fill={i === 0 ? "#fff" : classOf(currentClass)?.color}
                    />
                  ))}
                </g>
              )}
              {(tool === "box" || tool === "polygon") && cursorPos && !drag.current && (
                <g className="crosshair" strokeWidth={1 / s}>
                  <line x1={0} x2={W} y1={cursorPos[1]} y2={cursorPos[1]} />
                  <line y1={0} y2={H} x1={cursorPos[0]} x2={cursorPos[0]} />
                </g>
              )}
              {crop && (
                <g>
                  <path
                    fill="rgba(0,0,0,.6)"
                    fillRule="evenodd"
                    d={`M0 0H${W}V${H}H0Z M${crop.x} ${crop.y}h${crop.w}v${crop.h}h${-crop.w}Z`}
                    pointerEvents="none"
                  />
                  <rect
                    x={crop.x}
                    y={crop.y}
                    width={crop.w}
                    height={crop.h}
                    fill="none"
                    stroke="#fff"
                    strokeWidth={sw}
                    strokeDasharray={`${8 / s} ${5 / s}`}
                  />
                  {HANDLES.map((h) => {
                    const [x, y] = handlePoint(crop, h);
                    return (
                      <rect
                        key={h}
                        data-handle={h}
                        className="handle"
                        x={x - hs / 2}
                        y={y - hs / 2}
                        width={hs}
                        height={hs}
                        strokeWidth={1 / s}
                        style={{ cursor: HANDLE_CURSOR[h] }}
                      />
                    );
                  })}
                </g>
              )}
            </svg>
          </div>
          {busy && <div className="ed-busy">{busy}</div>}
          {tool === "polygon" && draft?.points && (
            <div className="ed-hint">Enter or double-click: close · Backspace: remove point · Esc: cancel</div>
          )}
        </div>

        <aside className="ed-side">
          <section>
            <div className="row">
              <button
                className="primary grow"
                onClick={() => setStatus(image.status === "approved" ? "approved" : "annotated", true)}
                title="Mark as annotated and open the next image (Enter)"
              >
                <Icon name="check" /> Done, next
              </button>
            </div>
            <div className="row status-row">
              <button
                className={image.status === "approved" ? "on ok" : ""}
                onClick={() => setStatus("approved", true)}
                title="Approve and go to next (Shift+Enter)"
              >
                Approve
              </button>
              <button className={image.status === "rejected" ? "on bad" : ""} onClick={() => setStatus("rejected")}>
                Reject
              </button>
              <button
                className={image.status === "unannotated" ? "on" : ""}
                onClick={() => setStatus("unannotated")}
                title="Mark as unannotated"
              >
                Reset
              </button>
            </div>
          </section>

          {isClassification ? (
            <section>
              <h4>Tags {project.multiLabel ? "(multi-label)" : "(single label)"}</h4>
              {classes.map((c, i) => (
                <label key={c.id} className="class-row">
                  <input
                    type={project.multiLabel ? "checkbox" : "radio"}
                    checked={tags.includes(c.id)}
                    onChange={() => toggleTag(c.id)}
                  />
                  <span className="swatch" style={{ background: c.color }} />
                  <span className="grow">{c.name}</span>
                  {i < 9 && <kbd>{i + 1}</kbd>}
                </label>
              ))}
            </section>
          ) : (
            <>
              <section>
                <h4>Classes</h4>
                {classes.map((c, i) => (
                  <button
                    key={c.id}
                    className={`class-row ${currentClass === c.id ? "on" : ""}`}
                    onClick={() => setClass(c.id)}
                  >
                    <span className="swatch" style={{ background: c.color }} />
                    <span className="grow ellipsis">{c.name}</span>
                    <span className="muted small">{counts[c.id] || ""}</span>
                    {i < 9 && <kbd>{i + 1}</kbd>}
                  </button>
                ))}
                {!classes.length && (
                  <a href={`#/p/${pid}/classes`} className="muted">
                    Add classes
                  </a>
                )}
              </section>
              <section className="ann-list">
                <div className="row between">
                  <h4>Annotations ({anns.length})</h4>
                  <div className="row">
                    <button
                      className="link small"
                      onClick={copyFromPrevious}
                      title="Copy all annotations of the previous image"
                    >
                      Copy previous
                    </button>
                    {anns.length > 0 && (
                      <button className="link small danger" onClick={() => commit([])}>
                        Clear
                      </button>
                    )}
                  </div>
                </div>
                {anns.map((a, i) => (
                  <div
                    key={a.id}
                    className={`ann-row ${a.id === selected ? "on" : ""}`}
                    onMouseEnter={() => setHover(a.id)}
                    onMouseLeave={() => setHover(null)}
                    onClick={() => setSelected(a.id)}
                  >
                    <span className="swatch" style={{ background: classOf(a.classId)?.color }} />
                    <select
                      value={a.classId}
                      aria-label="Annotation class"
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) =>
                        commit(
                          anns.map((x) =>
                            x.id === a.id
                              ? { ...x, classId: Number(e.target.value), source: undefined, confidence: undefined }
                              : x,
                          ),
                        )
                      }
                    >
                      {classes.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                    <span className="muted small">
                      {a.type === "polygon"
                        ? `${a.points.length} pts`
                        : `${Math.round(a.bbox.w)}×${Math.round(a.bbox.h)}`}
                      {a.confidence != null ? ` ${Math.round(a.confidence * 100)}%` : ""}
                    </span>
                    <button
                      className="icon"
                      onClick={(e) => (e.stopPropagation(), remove(a.id))}
                      title="Delete (Del)"
                      aria-label="Delete annotation"
                    >
                      <Icon name="x" size={14} />
                    </button>
                  </div>
                ))}
                {!anns.length && <p className="muted small">No annotations</p>}
              </section>
            </>
          )}

          <ImageTools
            image={image}
            crop={crop}
            setCrop={setCrop}
            busy={!!busy}
            editHistory={editHistory}
            onApply={applyTransform}
            onUndo={undoTransform}
            alMode={prefs.alMode}
            setAlMode={(m) => setPrefs({ alMode: m })}
            showAutoLabel={!isClassification}
          />

          {!isClassification && (
            <section>
              <h4>View</h4>
              <label className="check">
                <input
                  type="checkbox"
                  checked={prefs.labels}
                  onChange={(e) => setPrefs({ labels: e.target.checked })}
                />{" "}
                Labels <kbd>L</kbd>
              </label>
              <label className="check">
                <input type="checkbox" checked={prefs.hide} onChange={(e) => setPrefs({ hide: e.target.checked })} />{" "}
                Hide annotations <kbd>H</kbd>
              </label>
              <label className="field">
                <span>Fill {Math.round(prefs.fill * 100)}%</span>
                <input
                  type="range"
                  min="0"
                  max="0.6"
                  step="0.05"
                  value={prefs.fill}
                  onChange={(e) => setPrefs({ fill: Number(e.target.value) })}
                />
              </label>
            </section>
          )}
          <details className="help">
            <summary>Keyboard shortcuts</summary>
            <table>
              <tbody>
                {[
                  ["B / P / V", "box / polygon / select tool"],
                  ["1 – 9", "choose class (or change selected)"],
                  ["Enter", "done → next image"],
                  ["Shift+Enter", "approve → next"],
                  ["Esc", "cancel drawing / deselect"],
                  ["A D  ← →", "previous / next image"],
                  ["Del", "delete selected"],
                  ["Tab", "select next annotation"],
                  ["Ctrl+Z / Ctrl+Y", "undo / redo"],
                  ["Ctrl+C / Ctrl+V", "copy / paste annotations"],
                  ["G", "auto-label"],
                  ["Wheel", "zoom"],
                  ["Space+drag, right drag", "pan"],
                  ["F", "fit to window"],
                  ["H / L", "hide annotations / names"],
                  ["Double-click", "polygon: add or remove a point"],
                ].map(([k, v]) => (
                  <tr key={k}>
                    <td>
                      <kbd>{k}</kbd>
                    </td>
                    <td>{v}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        </aside>
      </div>
    </div>
  );
}
