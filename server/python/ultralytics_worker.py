"""Inference worker for model-assisted labeling with Ultralytics YOLO models.

Protocol: one JSON request per line on stdin, one reply per line on stdout prefixed with "@@" (anything else
printed by libraries is ignored by the Node side).

    request  {"id": 1, "image": "path.jpg", "model": "yolo11n.pt", "conf": 0.25, "iou": 0.5, "imgsz": 640,
              "device": null}
    reply    {"id": 1, "ok": true, "width": W, "height": H,
              "detections": [{"name": "car", "conf": 0.91, "box": [x1, y1, x2, y2],
                              "polygon": [[x, y], ...] | null}]}

Works with detection, segmentation (polygons from masks) and oriented-box (OBB, corner polygons) models.
Loaded models are cached, so only the first request for a model is slow.
"""

import json
import sys
import traceback

MODELS = {}


def reply(obj):
    sys.stdout.write("@@" + json.dumps(obj) + "\n")
    sys.stdout.flush()


def load(name):
    if name not in MODELS:
        from ultralytics import YOLO

        MODELS[name] = YOLO(name)
    return MODELS[name]


def predict(req):
    model = load(req["model"])
    kwargs = dict(conf=float(req.get("conf", 0.25)), iou=float(req.get("iou", 0.5)), verbose=False)
    if req.get("imgsz"):
        kwargs["imgsz"] = int(req["imgsz"])
    if req.get("device"):
        kwargs["device"] = req["device"]
    r = model.predict(req["image"], **kwargs)[0]
    h, w = r.orig_shape[:2]
    names = r.names
    dets = []
    if getattr(r, "obb", None) is not None and r.obb is not None and len(r.obb):
        corners = r.obb.xyxyxyxy.cpu().numpy().tolist()
        for i, (c, s) in enumerate(zip(r.obb.cls.tolist(), r.obb.conf.tolist())):
            pts = [[float(x), float(y)] for x, y in corners[i]]
            xs, ys = [p[0] for p in pts], [p[1] for p in pts]
            dets.append(dict(name=names[int(c)], conf=float(s), box=[min(xs), min(ys), max(xs), max(ys)], polygon=pts))
    elif r.boxes is not None:
        polys = None
        if getattr(r, "masks", None) is not None and r.masks is not None:
            polys = [[[float(x), float(y)] for x, y in p] for p in r.masks.xy]
        for i, (b, c, s) in enumerate(zip(r.boxes.xyxy.tolist(), r.boxes.cls.tolist(), r.boxes.conf.tolist())):
            poly = polys[i] if polys is not None and i < len(polys) and len(polys[i]) >= 3 else None
            dets.append(dict(name=names[int(c)], conf=float(s), box=[float(v) for v in b], polygon=poly))
    return dict(width=int(w), height=int(h), detections=dets)


def main():
    reply({"id": 0, "ok": True, "ready": True})
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        rid = None
        try:
            req = json.loads(line)
            rid = req.get("id")
            if req.get("type") == "info":
                import ultralytics

                out = {"version": ultralytics.__version__}
                if req.get("model"):
                    out["names"] = load(req["model"]).names
                reply({"id": rid, "ok": True, **out})
            else:
                reply({"id": rid, "ok": True, **predict(req)})
        except Exception as e:  # report and keep serving
            reply({"id": rid, "ok": False, "error": f"{type(e).__name__}: {e}", "trace": traceback.format_exc()[-1500:]})


if __name__ == "__main__":
    main()
