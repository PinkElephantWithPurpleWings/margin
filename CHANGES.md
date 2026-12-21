# Margin — changes

## 1.5.0

- **A cleaner look.** Easier-to-read grey text in light and dark mode, rounder search box and cards, a tidier sidebar, bigger section headings, and empty folders now offer a button to get started. Refreshed toolbar icons for the pen, highlighter, glow pen and stroke eraser.
- **Start-up messages wait their turn.** "Update available" and "Added your notes" no longer pop up over the welcome screen, the sign-in screen or each other; they appear one at a time.

## 1.4.5

- **Move things out of folders.** Drag onto My Drive, a sidebar folder or the folder path at the top, or use ⋯ → Move out of.

## 1.4.4

- **Better on phones.** The notebook's top bar fits on one line: the page counter no longer stacks up vertically, the title gets the room, the "Saved" words become just the coloured dot, and Export/Import live in the ⋯ and + menus. The toolbar wraps onto a second line so every tool and colour is visible instead of hidden off the edge. In folders, the top shows the folder's full name.
- **Stronger palm rejection.** While the Apple Pencil is writing, hovering, or has just lifted, touches from your palm are ignored completely: they can't scroll the page, zoom, swipe a slide away, trigger two-finger undo, switch to the eraser or draw (even with "Draw with finger" on). Wide contact patches count as palms too, and the page holds still while the Pencil is down. Two-finger undo now needs both fingers to land together.

## 1.4.3

- **Add notes sits under the slide.** A slide without notes shows an **Add notes** button right below it.
- **Swipe notes away like a slide.** Swipe sideways on a slide's notes area to delete just the notes (the slide stays). Margin asks Keep or Delete first, and Undo brings them back. Swiping on the slide itself still deletes the whole slide.

## 1.4.2

- **Slides start clean.** New slide decks show just the slides, with no handwritten notes area. Tap **Add notes** on a slide when you want one, or ⋯ → **Add notes to every slide**. An empty notes area can be removed again from the slide's ⋯ menu. Undo works for all of it.
- **Much clearer "open as slides" offer.** A PDF whose pages look like slides now shows a banner across the top with **Open as slides** and **Keep as PDF**, instead of a small message at the bottom.
- **Open as slides button.** Any PDF has an **Open as slides** button in the top bar (and in ⋯). Slide decks have ⋯ → **Write on it as a plain PDF** to go the other way.
- The auto black/white pen now shows a **yin-yang** swatch, so it's clear it changes colour with the page.

## 1.4.1

- **Slides saved as PDFs open as slides.** Margin looks at the page shape: wide pages (16:9, 16:10 or 4:3) mean a slide deck, so the PDF opens with notes beside each slide. Tap **Use as a plain PDF** in the message (or pick it from the ⋯ menu) if you'd rather write right on the pages. A PDF you already wrote on stays as it is, and Margin offers **Open as slides** instead.
- **Writing space is easy to remove.** Each added space now has a **Delete space** button on its bar, and adding or deleting one shows an **Undo** button. Undo/redo in the toolbar works for it too.

## 1.4.0

- **Archive.** Files and notebooks in "From Claude" that you haven't opened or changed for a month tuck themselves into an **Archived** section at the bottom of their folder, so the folder only shows what you're using. Starred ones never move. Opening one brings it back, and so does Claude updating it.
- Archive anything yourself from its ⋯ (or right-click) menu, and use **Bring back from archive** or **Bring all back** to undo. Archived things still show up in search and Starred.
- Choose how long before Claude's files tuck away (2 weeks, 1 month, 3 months or never) in Settings → Claude relay.

## 1.3.1

- Fixed: study-guide notes files didn't find their guide when the guide's name had extra words, like "CE 321 Fluids Final Guide (offline copy).html". Notes files that arrived before Margin could merge them now go into their guides by themselves a few seconds after Margin opens.
- **Right-click empty space** (or long-press on iPad) in Home, My Drive or a folder to get the New menu right there: notebook, folder, upload and the rest.

## 1.3.0

- **Smarter shapes.** Draw and hold to snap a line, angle, triangle, box, circle, ellipse, **arc** or **parabola**. Keep holding and move the pen to adjust it: a circle grows, a line's end follows the pen, a box's corner stretches. Lines and sides snap to 0°, 90°, 180° and 270° when you're close.
- **Adjust shapes afterwards.** A new shape shows handles: drag them to change it (ends, corners, radius, the middle of an arc, a parabola's ends). Box handles include one to rotate it. Tap a shape with the lasso to get its handles back later. Undo works as usual.
- **The default pen picks black or white by itself.** On slides and PDF pages it checks the colour under the pen: black on light pages, white on dark slides. On note pages it follows light or dark mode.
- **Study-guide notes from claude.ai merge in by themselves.** Upload the guide's notes file (from its *Export notes for Margin* button), or let Claude put it in your Drive inbox. Margin finds the matching guide, adds the handwriting to what you already wrote there, and puts the notes file in the trash. Opening a notes file shows an *Add to the guide* button.
- Fixed: on iPad, notes written in web pages were kept only in a throwaway copy and lost when the page closed. They now always go into Margin's synced database.
- **HTML files show a picture of the page** in the file grid instead of their code.
- Settings explains the storage numbers: they're what the browser on that device lets Margin keep offline (an iPad allows much more than a desktop browser), not your server's drives. After the next server install, Settings also shows the free space on the server's drives.

## 1.2.3

- Fixed: web-page notes (study-guide pads) now also work when the iPad has no internet.

## 1.2.2

- **Notes in web pages sync everywhere.** What you write in a study guide's pads (and anything else a page saves) now goes into Margin's synced database instead of staying on one device. It shows up on your PC and iPad, and live: a page that's open on both updates as you write.
- Notes you wrote in a page with 1.2.1 (saved on that device only) move into sync the first time you open the page again on that device.
- **Import notes** on a web page brings in notes you wrote in the same guide on claude.ai (from the guide's *Export notes for Margin* file).

## 1.2.1

- **Web pages run for real.** HTML files (like the study guides Claude makes) open as working pages instead of code: buttons, hidden solutions, drawing pads and scripts all work. They run in a locked frame, so a page can't see Margin, your notes or your sign-in. Anything a page saves (checked-off answers and so on) is kept on that device. **Show code** at the top switches to the source.

## 1.2.0

**Server change: run the install command once** (Settings → Updates shows it). Needed for the Claude relay change.

Claude relay
- **Subfolders work.** Files Claude puts in folders inside your Drive inbox now arrive, in the same folders inside **From Claude** (a top folder named "Claude" is skipped, since it would only repeat the name). Before, only files sitting directly in the inbox were picked up.

Safer
- **Swiping a slide away asks first:** let go, then tap **Delete**. The Undo after deleting brings back that slide, even if you wrote something since.
- **Recently deleted pages** (notebook ⋯ menu): slides and pages you deleted in the last 30 days, with their notes, back in one tap.
- **You can always see whether your notes are saved:** the sidebar says Synced / Offline · 3 waiting / Sync problem in words, and the notebook shows its status and page number at every screen size.
- Errors are plain sentences with a next step; the technical text is behind **Details**.

Writing
- **One-row toolbar** by default: tools, colours and size. Zoom, **Clear page** and **Draw with finger** are in the toolbar's handle menu. Want the second row back? Settings → Writing → Two-row toolbar, or the handle menu.
- On an upright iPad the toolbar shows icons only, so the page starts much higher.
- **Import** moved from floating over the page to the top bar. A small mark on the selected pen, highlighter or Clip shows a second tap opens more.
- Page headers use one numbering: "Page 3 of 5 · Homework.pdf p.1". Dashed lines on endless pages say "PDF page break".

Finding things
- **Search reads the text on your PDFs and slides** ("longitudinal" finds Lecture 7, slide 2) and says plainly when nothing matches.
- Folders sort by **Last modified** by default, with a sort button that says what it's sorting by.
- **Jump back in** on Home includes starred notebooks.

iPad and keyboard
- A **New** button at the bottom right when the sidebar is hidden (upright iPad).
- Bigger tap areas for small buttons, easier-to-read faint text, cover colours with names and swatches, and a **PDF to write on (homework)** entry in New.
- Menus close with Escape and when you move to another screen; arrow keys move through them. Cards open with Enter; dialogs keep keyboard focus inside.
- Respects "Reduce motion".

## 1.1.2

- **Fixed: writing got laggy on long pages.** Each page used to be drawn on four canvases as tall as the whole page; on an iPad an endless page several pages long used hundreds of MB and every stroke crawled. Long pages now only draw the part on screen (plus a margin) and the canvases move along as you scroll.
- **Truly endless notes pages:** the last notes page keeps growing as you scroll (it used to stop about two screens past your writing). Blank space past your writing is trimmed when you leave the notebook.
- **No more drag handle** under notes pages (it stays only on slides, where it resizes the notes pad). The bottom "Add page" button is hidden under an endless page; use **+** at the top.

## 1.1.1

- **Import button** in every notebook (bottom left): puts a PDF, picture or PowerPoint after the page you're on. The note runs to the end of its page first, so the file starts on a fresh page when you export, and an endless notes page follows it.
- **Keep writing around a file:** a "Keep writing on this page" bar under the page before a file makes it one page longer; a "Notes page after this file" bar adds an endless page after a file when there isn't one.
- **Pen settings from the toolbar:** tap the Pen, Glow pen or Highlighter again (when it's already selected) to open its size, style and colour settings.
- **Fixed:** Settings (and folders) were cut off at the bottom on an upright iPad instead of scrolling.

## 1.1.0 (2026-12-16)

**Server change: run the install command once** (first make the `margin-files` share; see docs/SERVER-GUIDE.md).

Writing
- **Toolbar at the top**, and you can drag it (the handle on its left) to the bottom or either side. Tap the handle for a menu.
- **Endless pages:** the last notes page grows as you scroll down. Dashed lines show where the PDF pages will break.
- **Insert a file** (homework, handout, PowerPoint, picture) from the **+** page menu. Your current note runs to the end of its PDF page, so the file starts on a fresh page when you export.
- **Write on file pages** and add **writing space** inside them: tap **Space**, then tap below a problem. The space grows as you write near its bottom, can be dragged bigger, and exports as a gap in the file with your notes in it.
- **Collapse** a finished file into one bar (Collapse on its first page).
- **Clip tool** (next to Lasso): drag a box (or tap Clip again and draw a loop) around part of a file to copy it as a picture you can move, resize or paste onto another page.
- **Glow pen:** a pen line with a soft highlight behind it. Pick the glow colour, or use preset combos (Classic, Ocean, Rose, Mint, Sunset, Night), and save your own.
- **Pen styles:** Fountain, Ballpoint, Fineliner and Brush. A **size slider** for pen and highlighter, and each tool remembers its own colour.
- **Better Apple Pencil pressure:** smoother line width and a Light / Medium / Firm setting. Hover shows where the Pencil will draw.
- Dark mode: light ink on a white slide or file gets a thin dark outline so you can see it.
- The laser pointer button is gone.
- Export: long pages are split into letter-size pages, and blank pages after your last writing are left out.

Drive
- **Home screen:** what Claude sent you, your starred notebooks and files, and where you left off.
- **Claude relay:** files Claude saves to a Google Drive folder appear in Margin ("Claude added" or "Claude updated"). A changed file keeps your notes. Setup: docs/CLAUDE-RELAY.md.
- **Big files on the hard drives:** photos, videos and big uploads go to the server's hard drives, not the SSD. Every night, files and notebooks nobody touched for 45 days, old versions and the trash move there too. Videos stream and can seek.
- **Import from GoodNotes:** New → Import from GoodNotes takes PDFs exported from GoodNotes, or the .zip from "Export all" (folders kept). Each becomes a notebook you can keep writing in.
- Unraid shows icons for the three Margin containers, and **WebUI** opens Margin.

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
