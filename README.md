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

One command in the Unraid terminal installs everything (you need Docker Compose Manager):

```bash
bash <(curl -fsSL https://raw.githubusercontent.com/PinkElephantWithPurpleWings/margin/main/install.sh)
```

After that, Margin updates itself: it checks GitHub when it opens and offers **Update now** (also under Settings → Updates).

Details, device setup and troubleshooting: **[docs/SERVER-GUIDE.md](docs/SERVER-GUIDE.md)**.

## Folder map

| Path | What |
|---|---|
| `app/` | The whole app. Static files, no build step. Copy this folder to the server. |
| `app/js/` | `store` (data and merge), `sync`, `pagecanvas` (pen engine), `editor`, `drive`, `viewer`, `export` (PDF), `importer`, `demo` |
| `app/tests/` | In-browser tests: point codec, page ordering, merge, slide anchoring, two-device sync, lasso speed, file chunks |
| `server/` | Docker stack: CouchDB, nginx and the helper (PowerPoint→PDF, nightly backup, big files on the hard drives, Claude relay) |
| `tools/` | `fetch-vendor.ps1` (optional offline copies of the libraries), `make_icons.py` (app icons) |
| `install.sh` | One-command installer / updater for Unraid |
| `docs/` | Server guide, manual setup, and the Claude relay guide |

See [CHANGES.md](CHANGES.md) for what was built and where it differs from the spec.
