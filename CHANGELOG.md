# Changelog

All notable changes are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [1.0.0] - 2026-12-31

First stable release, with a Windows installer (`Annota-Setup-1.0.0.exe`) on the GitHub Releases page.

### Changed

- The application is now named Annota (package `annota`, commands `annota` and `annota-mcp`). The MCP server reads
  `ANNOTA_URL`; `ANNOTATION_TOOL_URL` still works.

### Added

- Windows desktop app (Electron) with an NSIS installer: `npm run dist`
- Redesigned interface with a remembered light and dark mode
- In-app confirm and input dialogs instead of browser pop-ups
- Team page: unlink a project from its Drive folder

### Fixed

- Upload of files with non-Latin names (for example Bangla) failed or overwrote each other
- Undoing an image edit lost annotations drawn after the edit
- Search by image ID; duplicate default version names; auto-sync interval not shown after reload
- Invalid version options, transform operations and unreachable inference endpoints caused 500 errors
- Editor: boxes could not be drawn inside the selected box; double-click did not remove polygon vertices
- Versions page layout overflowed with letterbox resize; Images search box kept stale text
- `npm test` did not find the test files on Node 20

## [0.1.0] - 2026-12-15

First preview (not published as a release).

### Added

- Projects for object detection, instance segmentation and (multi-label) classification
- Editor with boxes, polygons, tags, zoom/pan, undo/redo, autosave, copy/paste and keyboard shortcuts
- Review workflow: statuses, comments, assignees, batches, filters and bulk actions
- Image rotation (any angle), flip, crop, resize and pad, with annotations transformed and undo
- Import and export: YOLO, YOLO segmentation, COCO, Pascal VOC, class folders, CSV; zip and folder upload
- Dataset versions with split, preprocessing and training-only augmentation
- Model-assisted labeling with Ultralytics YOLO (detect, segment, OBB) or an HTTP endpoint
- Team sync through Google Drive with per-image merge and conflict copies
- MCP server for AI agents
