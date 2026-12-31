# Annota

[![Latest release](https://img.shields.io/github/v/release/mobilerobotlab/annota?label=download&color=2ea44f)](https://github.com/mobilerobotlab/annota/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/mobilerobotlab/annota/total)](https://github.com/mobilerobotlab/annota/releases)
[![CI](https://github.com/mobilerobotlab/annota/actions/workflows/ci.yml/badge.svg)](https://github.com/mobilerobotlab/annota/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![GitHub stars](https://img.shields.io/github/stars/mobilerobotlab/annota?style=social)](https://github.com/mobilerobotlab/annota/stargazers)

> ⭐ **Like Annota? Please give it a star!** A star costs you one click, helps other people find the project
> and keeps us motivated to add new features. Contributions are very welcome too: see
> [Support and contribute](#-support-and-contribute).
>
> 🎬 **New here?** Watch the [video tutorials](#-video-tutorials) · ⬇️ [Download for Windows](https://github.com/mobilerobotlab/annota/releases/latest)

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

## Download and install (Windows)

No programming tools are needed to use Annota on Windows.

1. Open the [latest release](https://github.com/mobilerobotlab/annota/releases/latest) and download **`Annota-Setup-1.0.0.exe`**
   (under *Assets*).
2. Double-click the downloaded file. Windows may show *"Windows protected your PC"* because the installer is
   not code-signed yet: click **More info**, then **Run anyway**.
3. Follow the setup wizard (you can choose the install folder). It creates a desktop and Start menu shortcut.
4. Start **Annota** from the shortcut. Create a project, drop in your images and start labeling.

Requirements: Windows 10 or 11, 64-bit. Your projects are stored in `%APPDATA%\Annota\data` and are kept when you
update or reinstall. To update, install the newer release over the old one. To remove Annota, use
*Settings → Apps → Installed apps → Annota → Uninstall*.

Auto-labeling with YOLO models is optional and needs Python 3.9+ with `pip install ultralytics`.

Watch the [video tutorials](#-video-tutorials) to learn the tool in a few minutes.

## 🎬 Video tutorials

New to Annota? These step-by-step videos show how to use the tool (English voice-over, captions and chapters).
All videos are in the [Annota Tutorials playlist](https://www.youtube.com/@mobilerobotlab/playlists) on the Mobile Robot Lab YouTube channel.

| Getting started (10 min) | Instance segmentation (4 min) | Image classification (4 min) |
|:---:|:---:|:---:|
| [![Annota getting started tutorial](docs/images/tutorial-getting-started.jpg)](https://youtu.be/f2cpctX2p1k) | [![Annota instance segmentation tutorial](docs/images/tutorial-segmentation.jpg)](https://youtu.be/CVTsZAUAy4g) | [![Annota image classification tutorial](docs/images/tutorial-classification.jpg)](https://youtu.be/NmvyoTb3aFE) |
| Install Annota, create a project, import images, draw boxes, review, auto-label with YOLO and export a dataset. | Draw and edit polygons, auto-label dozens of objects with AI and export in YOLO segmentation format. | Import class folders, tag photos with the keyboard, review, export and use multi-label classification. |
| [▶ Watch on YouTube](https://youtu.be/f2cpctX2p1k) | [▶ Watch on YouTube](https://youtu.be/CVTsZAUAy4g) | [▶ Watch on YouTube](https://youtu.be/NmvyoTb3aFE) |

## Desktop app (Windows)

The installer `Annota-Setup-<version>.exe` installs a desktop app that runs the server inside the
application and opens the UI in its own window. Data is stored in `%APPDATA%\Annota\data`. The app
listens on `127.0.0.1` on the first free port from 5181; set `ANNOTA_URL` to that address when you use
the MCP server with it. Web links and Google sign-in open in the default browser.

Build the installer yourself (Electron and electron-builder caches are kept in `.cache/`, output in `release/`):

```bash
npm install
npm run dist          # release/Annota-Setup-1.0.0.exe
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

## ⭐ Support and contribute

If Annota saves you time, please **[give it a star on GitHub](https://github.com/mobilerobotlab/annota/stargazers)** (the ⭐ *Star* button at the
top right of the repository page). Stars help other students, researchers and teams discover the project.

Want to make Annota better? New features are very welcome, for example:

- more export formats (for example YOLO OBB, Label Studio, CreateML) and import formats
- new annotation tools (key points, brush masks, smart polygon with SAM)
- video frame extraction and labeling
- translations of the interface
- builds for macOS and Linux

How to contribute:

1. **Star** ⭐ and **fork** the repository.
2. Create a branch: `git checkout -b feat/my-feature`.
3. Make your change, add a test, and run `npm test` and `npm run build`.
4. Open a pull request that explains what you changed and why.

Found a bug or have an idea? [Open an issue](https://github.com/mobilerobotlab/annota/issues/new). Details are in [CONTRIBUTING.md](CONTRIBUTING.md);
security issues: [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE)
