import { useEffect, useState } from "react";
import { Icon } from "../components/icons.jsx";

/**
 * Edits the image itself (rotate, flip, crop, resize). The server moves the annotations with the pixels and keeps
 * the previous version, so every edit can be undone.
 */
export default function ImageTools({ image, crop, setCrop, busy, editHistory, onApply, onUndo, alMode, setAlMode, showAutoLabel }) {
  const [angle, setAngle] = useState(0);
  const [size, setSize] = useState({ mode: "percent", pct: 50, w: image.width, h: image.height });
  const [open, setOpen] = useState(false);
  // after a rotate or resize the exact-size fields follow the new image size
  useEffect(() => setSize((o) => ({ ...o, w: image.width, h: image.height })), [image.id, image.width, image.height]);

  const resizeOps = () => {
    if (size.mode === "percent") {
      const k = size.pct / 100;
      return [{ op: "resize", width: Math.max(1, Math.round(image.width * k)), height: Math.max(1, Math.round(image.height * k)) }];
    }
    return [{ op: "resize", width: Number(size.w), height: Number(size.h) }];
  };

  return (
    <section>
      <button className="section-toggle" onClick={() => setOpen(!open)}>
        <h4>Edit image</h4>
        <Icon name={open ? "prev" : "next"} className={`muted chev ${open ? "open" : ""}`} size={14} />
      </button>
      {open && (
        <div className="tools">
          <div className="row wrap">
            <button disabled={busy} onClick={() => onApply([{ op: "rotate", angle: -90 }], "Rotated")} title="Rotate 90° counter-clockwise" aria-label="Rotate left">
              <Icon name="rotateL" />
            </button>
            <button disabled={busy} onClick={() => onApply([{ op: "rotate", angle: 90 }], "Rotated")} title="Rotate 90° clockwise" aria-label="Rotate right">
              <Icon name="rotateR" />
            </button>
            <button disabled={busy} onClick={() => onApply([{ op: "flip", horizontal: true }], "Flipped")} title="Flip horizontally" aria-label="Flip horizontally">
              <Icon name="flipH" />
            </button>
            <button disabled={busy} onClick={() => onApply([{ op: "flip", horizontal: false }], "Flipped")} title="Flip vertically" aria-label="Flip vertically">
              <Icon name="flipV" />
            </button>
          </div>
          <div className="row">
            <input type="number" value={angle} onChange={(e) => setAngle(Number(e.target.value))} style={{ width: 70 }} aria-label="Rotation angle" />°
            <button disabled={busy || !angle} onClick={() => onApply([{ op: "rotate", angle, expand: true }], "Rotated")} title="Rotate clockwise by any angle; the canvas is enlarged">
              Rotate
            </button>
          </div>
          <div className="row">
            {crop ? (
              <>
                <span className="small">
                  {Math.round(crop.w)}×{Math.round(crop.h)}
                </span>
                <button className="primary" disabled={busy || crop.w < 2 || crop.h < 2} onClick={() => onApply([{ op: "crop", x: crop.x, y: crop.y, width: crop.w, height: crop.h }], "Cropped")}>
                  Apply crop
                </button>
                <button className="ghost" onClick={() => setCrop(null)}>
                  Cancel
                </button>
              </>
            ) : (
              <button disabled={busy} onClick={() => setCrop({ x: Math.round(image.width * 0.1), y: Math.round(image.height * 0.1), w: Math.round(image.width * 0.8), h: Math.round(image.height * 0.8) })}>
                <Icon name="crop" /> Crop
              </button>
            )}
          </div>
          <div className="row wrap">
            <select value={size.mode} onChange={(e) => setSize({ ...size, mode: e.target.value })}>
              <option value="percent">Resize by %</option>
              <option value="exact">Resize to size</option>
            </select>
            {size.mode === "percent" ? (
              <input type="number" min="1" max="400" value={size.pct} onChange={(e) => setSize({ ...size, pct: Number(e.target.value) })} style={{ width: 70 }} />
            ) : (
              <>
                <input type="number" value={size.w} onChange={(e) => setSize({ ...size, w: e.target.value })} style={{ width: 70 }} />×
                <input type="number" value={size.h} onChange={(e) => setSize({ ...size, h: e.target.value })} style={{ width: 70 }} />
              </>
            )}
            <button disabled={busy} onClick={() => onApply(resizeOps(), "Resized")}>
              <Icon name="resize" /> Resize
            </button>
          </div>
          <button className="wide" disabled={busy || !editHistory} onClick={onUndo}>
            <Icon name="undo" /> Undo image edit {editHistory ? `(${editHistory})` : ""}
          </button>
        </div>
      )}
      {showAutoLabel && (
        <div className="row al-mode">
          <span className="muted small">Auto-label (G)</span>
          <div className="seg small">
            <button className={alMode === "add" ? "on" : ""} onClick={() => setAlMode("add")} title="Keep your annotations, add what the model finds elsewhere">
              Add
            </button>
            <button className={alMode === "replace" ? "on" : ""} onClick={() => setAlMode("replace")} title="Replace all annotations of this image">
              Replace
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
