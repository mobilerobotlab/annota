# Annota

A self-hosted image annotation tool for computer-vision datasets. It runs on your own computer, keeps every
image and label on your own disk, and covers the whole loop from raw images to a training-ready dataset:

- **Annotate:** bounding boxes, polygons (instance segmentation) and whole-image classification
  (single or multi-label), with zoom/pan, undo/redo, autosave and keyboard shortcuts for everything.
- **Review:** the statuses unannotated, annotated, approved and rejected, comments, an assignee per image,
  filters by class, split, batch or status, and bulk actions.
- **Edit images without breaking labels:** rotate (90° steps or any angle), flip, crop and resize.
  Annotations are transformed with the pixels, and every edit can be undone.
- **Model-assisted labeling:** run any [Ultralytics](https://github.com/ultralytics/ultralytics) YOLO model
  (detect, segment or OBB; COCO weights or your own `.pt`) or your own HTTP inference endpoint on one image (`G`)
  or a whole batch. Model classes are mapped onto project classes, and the result either adds missing objects
  or replaces existing ones.
- **Dataset versions:** a frozen snapshot with a train/valid/test split, preprocessing (resize: stretch,
  letterbox, fill, fit-inside; grayscale) and training-only augmentation: flips, 90° rotation, free rotation,
  crop/zoom, brightness, exposure, saturation, hue, blur, noise and grayscale. Boxes that become mostly
  invisible are dropped.
- **Import / export:** YOLO (boxes and segmentation), COCO JSON, Pascal VOC XML, class folders and CSV, with
  format auto-detection on import. Drop in files, folders or a `.zip`, or import a folder by path.
- **Team work through Google Drive:** link a project to a Drive folder, share it with teammates, and sync.
  Merges are per image, the newer change wins, and the losing version is kept in `conflicts/`.
- **MCP server:** Claude (or any MCP client) can list projects, look at images with their annotations drawn
  on, annotate, run the model, edit images, build versions and export.

Everything runs locally. Nothing leaves your computer unless you connect Google Drive or point the
auto-labeler at an HTTP endpoint yourself.

## Desktop app (Windows)

The installer `Annota-Setup-<version>.exe` installs a desktop app that runs the server inside the
application and opens the UI in its own window. Data is stored in `%APPDATA%\Annota\data`. The app
listens on `127.0.0.1` on the first free port from 5181; set `ANNOTA_URL` to that address when you use
the MCP server with it. Web links and Google sign-in open in the default browser.

Build the installer yourself (Electron and electron-builder caches are kept in `.cache/`, output in `release/`):

```bash
npm install
npm run dist          # release/Annota-Setup-0.1.0.exe
npm run desktop       # run the desktop app without installing
```

The interface has a light and a dark mode (button in the top bar); the choice is remembered.

## Requirements

- Node.js 20 or newer
- For auto-labeling with YOLO: Python 3.9+ with `pip install ultralytics` (optional)
- For team sync: a Google Cloud OAuth client (optional, see [docs/google-drive.md](docs/google-drive.md))

## Quick start

```bash
npm install
npm run build
npm start            # http://127.0.0.1:5180
```

For development with hot reload (API on 5180, Vite UI on 5181):

```bash
npm run dev
```

### Configuration

All settings are environment variables:

| Variable | Default | Meaning |
|---|---|---|
| `ANNOTATION_DATA_DIR` | `./data` | Projects, images, versions and tokens |
| `HOST` / `PORT` | `127.0.0.1` / `5180` | Listen address |
| `PYTHON` | `python` (`python3` on Linux/macOS) | Python with `ultralytics`. Can also be set in the UI profile |
| `MAX_UPLOAD_MB` | `2048` | Upload size limit |
| `ALLOWED_HOSTS` | (empty) | Extra comma-separated host names allowed to use the API |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | (empty) | OAuth client for Drive. Can also be entered in the UI |

The API accepts requests only from `localhost` host names and origins, so other websites open in your browser
cannot reach it. If you expose the tool on a network, put it behind your own authentication and add the
host name to `ALLOWED_HOSTS`.

## Using it

1. **Create a project:** pick detection, segmentation or classification and type the class names.
2. **Upload:** drag in images, folders or a zip. Label files next to the images (YOLO `labels/*.txt` with
   `data.yaml`, COCO `*.json`, VOC `*.xml`) are imported too. Class folders work for classification.
3. **Annotate:** open an image from the grid. Main keys:

   | Key | Action |
   |---|---|
   | `B` / `P` / `V` | box tool / polygon tool / select |
   | `1`–`9` | choose the class (or change the selected annotation's class) |
   | `Enter` | mark annotated and go to the next image (`Shift+Enter`: approve) |
   | `A` / `D`, `←` / `→` | previous / next image |
   | `G` | auto-label this image |
   | `Del` | delete the selected annotation (while drawing a polygon: remove the last point) |
   | `Tab` | select the next annotation |
   | `H` / `L` | hide annotations / show class names |
   | `Ctrl+Z` / `Ctrl+Y` | undo / redo |
   | `Ctrl+C` / `Ctrl+V` | copy / paste annotations |
   | `F` | fit to screen. Mouse wheel zooms, `Space`+drag or right-drag pans |

   The full list is in the editor side panel.
4. **Auto-label:** on the *Auto-label* page choose a model (`yolo11n.pt`, `yolo11x.pt`, `yolo11n-seg.pt`, a path
   to your own weights, or an HTTP endpoint), map its classes and run it on all unannotated images. Approved
   images are never touched.
5. **Versions & export:** choose the split, preprocessing and augmentation, generate a version, preview it,
   then download a zip or write it to a folder in any export format.

## MCP server (Claude and other agents)

The MCP server talks to the running app over its REST API, so start the app first (`npm start`).

**Claude Code:**

```bash
claude mcp add annota -- node /path/to/annota/mcp/server.js
```

**Claude Desktop** (`claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "annota": {
      "command": "node",
      "args": ["/path/to/annota/mcp/server.js"],
      "env": { "ANNOTA_URL": "http://127.0.0.1:5180" }
    }
  }
}
```

Tools: `list_projects`, `create_project`, `get_project`, `add_classes`, `import_data`, `list_images`,
`view_image` (returns the image with its annotations and a coordinate grid drawn on it), `annotate_image`,
`set_image_status`, `auto_annotate`, `edit_image`, `generate_version`, `list_versions`, `export_version`,
`sync_drive`. See [docs/mcp.md](docs/mcp.md).

## Project layout

```
server/            Express API
  lib/             storage, geometry, image ops, versions, import/export, auto-label, Drive sync
  routes/          REST endpoints under /api
  python/          Ultralytics worker (JSON lines over stdin/stdout)
client/            React UI (Vite)
electron/          desktop app (Electron main process)
build/             app icon (scripts/make-icon.mjs)
mcp/               MCP server (stdio)
test/              node:test suites (API, geometry, pixel alignment, Drive sync, MCP)
docs/              guides
```

On disk, every project is a folder in the data directory:

```
projects/<id>/project.json     classes, settings, members
projects/<id>/images/          original images
projects/<id>/records/<img>.json   metadata + annotations for one image (pixel coordinates)
projects/<id>/history/         snapshots for undoing image edits
projects/<id>/versions/<v>/    generated dataset versions
```

More detail is in [docs/architecture.md](docs/architecture.md).

## Tests

```bash
npm test
```

The suites start the real server on a random port with a temporary data directory. They check, among other
things, that rotated, cropped and resized pixels still line up with the transformed annotations, and they
run a two-teammate Drive sync against an in-memory fake of the Drive API.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Security issues: [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE)
