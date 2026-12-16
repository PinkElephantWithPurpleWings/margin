# Margin

Margin is your own "Google Drive + GoodNotes". It's a handwriting and file app that installs from the browser and syncs through CouchDB on your Unraid server (Tower).

- **Drive.** Folders, upload anything (drag and drop works, including whole folders), previews, star, search, trash, and version history for files.
- **Notebooks.** Pen, highlighter, two erasers, lasso, shapes, text, images and a laser pointer. Ruled, grid, dots, Cornell and more paper types.
- **Lecture slides.** Import a PDF or PowerPoint and get one page per slide with a notes pad, either below or beside the slide. Swipe a slide away to delete it and its notes, with **Undo**.
- **Write on PDFs and images,** then save a flattened copy.
- **Works offline.** Everything is saved on the device first and syncs when the server is reachable. Two devices editing at the same time never lose strokes.

## Try it on this PC

```powershell
python -m http.server 8766 --bind 127.0.0.1 --directory app
```

Then open:

- **http://localhost:8766/?demo** for the demo, filled with sample notes. It never syncs.
- **http://localhost:8766/** for an empty app.

Self tests: http://localhost:8766/tests/

## Put it on your server (Unraid)

Two lines in the Unraid terminal install everything. You need Docker Compose Manager, and a read-only GitHub token because the repo is private; the guide shows how to make one:

```bash
read -rsp "GitHub token: " GITHUB_TOKEN; echo; export GITHUB_TOKEN
bash <(curl -fsSL -H "Authorization: Bearer $GITHUB_TOKEN" -H "Accept: application/vnd.github.raw" https://api.github.com/repos/PinkElephantWithPurpleWings/margin/contents/install.sh)
```

Details, device setup and troubleshooting: **[docs/SERVER-GUIDE.md](docs/SERVER-GUIDE.md)**.

## Folder map

| Path | What |
|---|---|
| `app/` | The whole app. Static files, no build step. Copy this folder to the server. |
| `app/js/` | `store` (data and merge), `sync`, `pageview` (pen engine), `editor`, `drive`, `viewer`, `export` (PDF), `importer`, `demo` |
| `app/tests/` | In-browser tests: point codec, page ordering, merge, slide anchoring, two-device sync, lasso speed, file chunks |
| `server/` | Docker stack: CouchDB, nginx and the helper (PowerPoint→PDF plus nightly backup) |
| `tools/` | `fetch-vendor.ps1` (optional offline copies of the libraries), `make_icons.py` (app icons) |
| `install.sh` | One-command installer / updater for Unraid |
| `docs/` | Server guide and manual setup |

See [CHANGES.md](CHANGES.md) for what was built and where it differs from the spec.
