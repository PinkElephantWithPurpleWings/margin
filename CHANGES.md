# Margin — changes

## 1.0.3 (2026-12-16)

- **Sign-in comes first.** Opened from your server on a device that isn't signed in yet, Margin starts with a sign-in screen, and the database address is filled in for you. "Use on this device only" skips it.
- If a sign-in runs out (30 days unused), the same screen asks you to sign in again, with your username filled in.
- The dot next to "Margin" turns into a **Sign in** button whenever the device isn't syncing.

## 1.0.2 (2026-12-16)

- Fix: Margin wouldn't open in browsers with an ad or tracker blocker (Brave Shields, uBlock). One of its files had a name that blocklists treat as a tracker. It's renamed, and the start-up error now mentions blockers.

## 1.0.1 (2026-12-16)

- Fix: on the server, the app could get stuck on "Could not load the app files". The web server answered missing files with the app page, so the app wrongly thought local library copies existed. Missing files are now a plain "not found", and the app double-checks too.
- Installer: running it again now really serves the new files (the folder is updated in place and the web container restarted).
- Server change: run the install command once to get this version.

## 1.0.0 (2026-12-16)

- **In-app updates.** Margin checks GitHub releases through the helper on your server. "Update now" installs the new app files on the server, and every device gets them the next time it opens. Updates that change the server containers show the one install command instead.
- **One-command installer** for Unraid (`install.sh`). It generates passwords, starts the stack, creates your login and adds the Caddy entry (with a backup and automatic rollback).
- The demo works inside embedded frames: it falls back to in-memory storage and in-memory navigation, and startup errors appear on screen.
- Uploads and other file features now work over plain `http://` home addresses, using a built-in SHA-256 fallback.

## What was built

Margin was built from a written spec (pen feel, sync, slides) and a reference pen engine.

## Everything the spec asked for

- **Drive**
  - Folders, upload, move, rename, star, trash with a 30-day auto-delete.
  - Files are stored as 2 MB content-addressed chunks, so re-uploads are de-duplicated.
  - Version history for files ("upload new version", restore older ones).
- **Notebooks**
  - Pen engine ported from the reference: pressure, smoothing, palm rejection, Apple Pencil, hold-to-shape.
  - Tools: highlighter, pixel and stroke eraser, lasso (move, resize, recolour, copy/cut/paste, duplicate, delete), text boxes, images, laser pointer.
- **Paper**
  - Blank, ruled, college-ruled, grid, dots, Cornell, music.
  - Page sizes: Letter, A4, A5, 16:9, "endless".
  - Pages and notes pads grow on their own when you write near the bottom.
- **Slides**
  - PDF or PowerPoint → one page per slide, with a notes pad below or beside it.
  - The pad can be resized and moved.
  - Ink can be pinned to the slide or to the notes.
- **Annotating** PDFs and images, plus "save annotated copy" (a flattened PDF in the drive).
- **Sync**
  - CouchDB/PouchDB, live and two-way, with a sign-in cookie (no password stored on the device).
  - Works offline; shows how many changes are waiting.
  - Conflicts are merged field by field, using a hybrid logical clock.
- **Undo/redo** for everything, with a two-finger tap to undo and a three-finger tap to redo.
- **PDF export** with vector ink, a real multiply highlighter, embedded slides and images, and selectable text.

## Your requests

- **Swipe a slide away to delete it.** In a slides notebook, swipe a slide sideways with one finger (or flick it). The slide and its notes slide off and are deleted, and an **Undo** button appears. Undo brings back the slide, its notes and its position. The pages panel and Ctrl+Z can undo it too. It can be turned off in Settings.
- **Sync a selected folder, not the whole drive.** See "Deferred" below. The server side is built so this can be added without changing data.
- **Server side.** Step-by-step guide in `docs/SERVER-GUIDE.md`, plus a ready Docker stack in `server/`.

## Features added from other writing apps

These are inspired by GoodNotes, Notability, Noteshelf, OneNote and Google Drive:

- Slide strip across the top of slide decks and a pages panel with drag-to-reorder.
- Bookmarks on pages, and a "page 3 of 12" jump.
- Search covers notebook and file names **and** typed text in notebooks.
- Page history: every page keeps snapshots, and you can restore an older version of a single page.
- Covers with colours, plus live thumbnails of the first page.
- Pin to slide / pin to notes for selected ink.
- Laser pointer for presenting. It fades and saves nothing.
- Shape snapping (line, arrow, circle, ellipse, rectangle, triangle) by holding the pen still.
- Finger-drawing toggle, so a finger scrolls while the pen writes.
- Double-tap with a finger to switch between pen and eraser, like Apple Pencil's double-tap.
- Dark mode, with ink that stays readable and highlighter that works on white slides.
- Phone layout with a compact toolbar. Installable as an app (PWA) with an icon.

## Quality-of-life touches

- **Undo everywhere.** Deleting a page, slide, file, folder or selection shows an Undo snackbar.
- **Recent row** on the home screen; the last page you were on reopens automatically.
- **Drag and drop:** drop files or whole folders anywhere to upload them (folder structure is kept); drag items onto a folder to move them.
- **Multi-select** with Ctrl/Shift-click, or long-press on touch, plus a bulk action bar.
- **Keyboard shortcuts** (press `?`): P pen, H highlighter, E eraser, L lasso, T text, Ctrl+Z/Y, Ctrl+C/V, Delete, arrows to change page.
- The status line in the toolbar always says where your work is ("saved on this device", "synced", "3 changes waiting").
- A storage meter, and a welcome tour on first launch.
- Links like `#/open/Physics notes/2` open a notebook (or folder) by name at a page, which is handy for bookmarks.

## Where it differs from SPEC.md, and why

1. **Coordinates.** Ink and items are stored in units of the page's *width*. Ink on a slide is stored in units of the *slide's* width. So changing a slide from "below" to "beside" (which resizes the slide) keeps your annotations exactly on the slide. The spec's page-relative units would have shifted them.
2. **Dark-mode highlighter.** The spec's dark colours with a "lighten" blend were invisible on white slides. Dark mode now draws the normal highlighter colours on their own layer at 42% opacity. Light mode uses multiply, as in the spec.
3. **Libraries** (PouchDB 9, pdf.js 4.10, pdf-lib 1.17) load from the jsDelivr CDN and are then cached for offline use. Run `tools/fetch-vendor.ps1` once if you want them served from Tower instead. I didn't download them for you, because that's your call.
4. **No build step.** The spec assumed npm/Vite, but this PC has no Node. The app is plain modern JavaScript modules, so it's easier to host and change.
5. **Notes pad position** is stored per page (`layout`, `padY`, `padH`), so every slide can have its own layout.

## Deferred (needs your input)

- **Sync only selected folders** (like Syncthing). Today every device gets the whole drive.
  - The data already records each item's folder, so this can be added as a "Synced folders" list in Settings without migrating anything.
  - I'd like you to decide how it should behave first. For example, should notebooks outside synced folders still sync? Should files show as cloud-only placeholders?
- **End-to-end encryption.** Left out on purpose for now. The server is only reachable over Tailscale and uses HTTPS. Encryption would break server-side search, backups you can read, and PowerPoint conversion, so it needs a decision.
- **PowerPoint conversion** is written but not yet tested on Tower. It needs the stack running. PDF import works today.

## Tested

- `app/tests/`: 9/9 pass. This covers the point codec, page ordering after 400 random inserts, field merge, slide anchoring across layouts, shape recognition, lasso over 3000 strokes in about 3 ms, two devices writing offline then syncing (75/75 strokes kept), offline edits to the same page merging, and 5 MB file chunking with de-duplication.
- Manually in the browser:
  - drawing, undo/redo saved to the database
  - lasso move, recolour and delete with undo
  - swipe-to-delete plus Undo
  - text boxes
  - PDF export of every demo notebook (checked visually)
  - search, trash and settings
  - phone layout, dark mode
