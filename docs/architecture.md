# Architecture

```
 browser (React UI) ──HTTP /api + SSE──┐
                                       ├── Express server ── Store (files on disk)
 MCP client ── mcp/server.js ──HTTP────┘        │
                                                ├── JobManager (long tasks, progress over SSE)
                                                ├── Versions (preprocess + augment + export)
                                                ├── AutoLabeler ── Python worker (Ultralytics) / HTTP endpoint
                                                └── TeamSync ── Google Drive REST API
```

## Storage

There is no database. One project is one folder, and one image is one record file. This keeps the data easy to
inspect and back up, and it makes team sync a file-level problem:

- `project.json`: name, type, classes `{id, name, color}`, auto-label settings, members, Drive link
- `images/<id>.<ext>`: the image as uploaded (EXIF orientation applied; uncommon formats converted to PNG)
- `records/<id>.json`: `{ id, fileName, width, height, md5, status, split, assignee, batch, tags, comments,
  annotations, updatedAt, updatedBy, deletedAt? }`
- `history/<id>/`: copies of the image and its record from before each image edit, used for undo
- `versions/<vid>/version.json` + `images/<split>/…`: generated dataset versions

Writes are atomic (write to a temporary file, then rename). `PATCH /images/:id` accepts `baseUpdatedAt`. If the
record changed since then, for example because a teammate's sync arrived, the server answers 409 and the editor
reloads instead of overwriting.

## Annotations and geometry

Coordinates are original image pixels. Boxes are `{x, y, w, h}` (top-left corner), polygons are `[[x, y], …]`.
Export converts to the target format (normalized YOLO, COCO `[x, y, w, h]` with 1-based category ids, VOC corners).

Every geometric image operation (rotate, flip, crop, resize, pad) is planned as a 2×3 affine matrix
(`server/lib/geometry.js` `planOps`). The same plan drives both sides:

- `imageops.applyGeometry` executes it on the pixels with sharp, one step at a time, and checks that the output
  size matches the plan.
- `transformAnnotations` maps every polygon point or box corner through the matrix, clips the result to the new
  image, and drops shapes whose remaining area falls below the visibility threshold. A rotated box becomes the
  bounding box of its four rotated corners.

`test/imageops.test.js` draws a marker, runs real image operations, finds the marker again in the output pixels,
and checks it against the matrix. That keeps pixels and labels from drifting apart.

Dataset augmentation (`versions.js`) uses the same functions with a seeded random generator, so a version can
be reproduced from its settings.

## Jobs

Imports, batch auto-labeling, version generation and Drive sync run as jobs. A job reports progress and messages,
which are published as server-sent events on `/api/events`, and the UI shows them live. Jobs can be cancelled.

## Auto-labeling

The `ultralytics` provider starts one long-lived Python process (`server/python/ultralytics_worker.py`) and talks
JSON lines over stdin/stdout, so the model stays loaded between images. Replies are prefixed with `@@` so that
library log output cannot be mistaken for them. The `http` provider posts the image to a URL and accepts
Roboflow-style `predictions` or a plain `detections` list. Model classes are mapped onto project classes by name
or by the project's `classMap`.

### HTTP inference endpoint

The image is sent as a `multipart/form-data` POST with the fields `image` (the file) and `conf` (the confidence
threshold). With the setting `httpBody: "base64"` it is sent as JSON instead: `{ "image": "<base64>", "conf": 0.25 }`.
Extra request headers (for example an API key) come from the `headers` setting. The reply must be JSON in one
of these forms, with coordinates in pixels of the image that was sent:

```json
{ "predictions": [{ "class": "car", "confidence": 0.91, "x": 320, "y": 240, "width": 120, "height": 80 }] }
```

`x`/`y` are box centres (Roboflow style). An optional `points: [{ "x": 1, "y": 2 }, ...]` gives a polygon.

```json
{ "detections": [{ "name": "car", "conf": 0.91, "box": [260, 200, 380, 280], "polygon": [[260, 200], [380, 200], [380, 280]] }] }
```

`box` is `[x1, y1, x2, y2]`; `polygon` is optional. Predictions below the threshold are ignored. An endpoint that
cannot be reached or does not answer with JSON gives a 502 error.

## Team sync

See [google-drive.md](google-drive.md). The sync algorithm (`server/lib/drive/sync.js`) works against a small
interface (`list`, `download`, `upload`), and the tests run it against an in-memory fake of the Drive API.

## Security model

The server is meant for one user on one computer and listens on 127.0.0.1 by default. To block DNS-rebinding
and cross-site requests from other web pages, `/api` rejects requests whose `Host` or `Origin` is not a local name.
Zip extraction rejects paths that leave the target folder, and folder exports refuse to write outside the
chosen directory. OAuth tokens are stored in the data folder, never in the project folders that are synced.
