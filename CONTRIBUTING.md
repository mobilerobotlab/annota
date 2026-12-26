# Contributing

Thanks for helping. Bug reports, fixes, new import/export formats and UI improvements are all welcome.

## Setup

```bash
npm install
npm run dev        # API on :5180 (restarts on change) + Vite UI on :5181 (hot reload)
npm test
```

Use a throw-away data folder while developing: `ANNOTATION_DATA_DIR=/tmp/at-data npm run dev`.

## Guidelines

- **Keep pixels and labels in sync.** Any new image operation must go through `planOps` / `transformAnnotations`
  and needs a case in `test/imageops.test.js`.
- **No new runtime dependency** without a good reason. The server runs on Node built-ins plus Express, sharp,
  multer, yazl/yauzl and the MCP SDK.
- **Files are the database.** Use `writeFileAtomic` / `writeJson` for every write.
- Add or update tests for behaviour changes (`node:test`, no extra test framework).
- Format with Prettier (`.prettierrc.json`, 120 columns).

## Commits and pull requests

Commit messages follow [Conventional Commits](https://www.conventionalcommits.org):

```
feat(editor): snap polygon points to image edges
fix(import): read COCO files without an info block
docs: explain the auto-label class map
```

Before opening a pull request, run `npm test` and `npm run build`, describe what changed and why, and add
screenshots for UI changes. Note user-visible changes in `CHANGELOG.md` under *Unreleased*.
