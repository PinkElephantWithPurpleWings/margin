// Creating things: uploads, notebooks, slide decks, annotation layers on drive files.
import { baseName, extOf, orderSeq, pickFiles } from './util.js';
import * as store from './store.js';
import { idx, create, createFile, addPage, putNewMany, idOf, localGet, localPut } from './store.js';
import { pdfOf, pageAspects, openPdfBytes, imageFromBlob } from './pdfdoc.js';
import { progress, toast, snack } from './ui.js';
import { setting } from './tools.js';
import { syncConfig, serverBase } from './sync.js';

export const PDF = 'application/pdf';
export function isPdf(f) { return (f.mime || f.type || '') === PDF || extOf(f.name) === 'pdf'; }
export function isImage(f) { return /^image\//.test(f.mime || f.type || '') || ['png', 'jpg', 'jpeg', 'gif', 'webp', 'heic', 'bmp', 'svg'].includes(extOf(f.name)); }
export function isPptx(f) { return ['ppt', 'pptx', 'key', 'odp'].includes(extOf(f.name)); }
export function isOffice(f) { return ['doc', 'docx', 'odt', 'rtf', 'xls', 'xlsx', 'ods', 'ppt', 'pptx', 'odp'].includes(extOf(f.name)); }

export async function uploadFiles(folderId, files) {
  if (!files.length) return [];
  const pr = progress(files.length === 1 ? `Uploading ${files[0].name}` : `Uploading ${files.length} files`);
  const ids = [];
  try {
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      const fid = await createFile(folderId, f, x => pr.set((i + x) / files.length, `Uploading ${f.name}`));
      ids.push(fid);
      if (isPdf(f)) setTimeout(() => import('./pdfdoc.js').then(m => m.pdfText(fid)).catch(() => {}), 2000);
    }
  } finally { pr.done(); }
  toast(files.length === 1 ? 'Uploaded' : `Uploaded ${files.length} files`);
  // a study guide's notes file goes straight into its guide
  files.forEach((f, i) => { if (/\.json$/i.test(f.name || '')) absorbSoon(ids[i]); });
  return ids;
}
export function absorbSoon(fid) {
  import('./pagestate.js').then(async P => {
    const r = await P.absorbNotesFile(fid);
    if (!r) return;
    if (r.guide) snack(`Added your notes to ${r.guide.name}${r.strokes ? '' : ' (you already had all of them)'}. The notes file went to the trash.`, { action: 'Open guide', onAction: () => { location.hash = '#/file/' + idOf(r.guide._id); }, ms: 8000 });
    else toast(`These are notes from “${r.title}”, but that guide isn’t in Margin yet. Add the guide, then open the notes file.`, 5000);
  }).catch(e => console.warn('notes file', e));
}

const COVERS = ['#0F6E7A', '#2563EB', '#7C3AED', '#DB2777', '#EA7A0C', '#15803D', '#475569', '#B45309'];
export function randomCover() { return COVERS[Math.floor(Math.random() * COVERS.length)]; }
export { COVERS };

export async function newNotebook(folderId, { name = 'Untitled notebook', tpl = setting('defaultTemplate') || 'ruled', size = 'stretch', cover = randomCover() } = {}) {
  const nb = await create('notebook', { kind: 'notes', name, parent: folderId, tpl, size, cover, star: false, trashedAt: null });
  await addPage(nb, { tpl, size });
  return nb;
}

// ---------------- slide decks ----------------
export function helperUrl() {
  const o = localStorage.getItem('nd.helper');
  if (o) return o.replace(/\/+$/, '');
  const c = syncConfig();
  return c ? serverBase(c.url).replace(/\/db$/, '') + '/helper' : null;
}
export async function convertToPdf(file) {
  const url = helperUrl();
  if (!url) throw new Error('PowerPoint files are converted to PDF by the helper on your server. Connect to your server in Settings first, or export the deck as PDF and import that.');
  const fd = new FormData(); fd.append('file', file, file.name);
  let r;
  try { r = await fetch(url + '/convert', { method: 'POST', body: fd, credentials: 'include' }); }
  catch (e) { throw new Error('Could not reach the converter on your server. Is Tailscale on? You can also export the deck as PDF and import that.'); }
  if (!r.ok) throw new Error('The converter failed (' + r.status + '). Try exporting the deck as PDF instead.');
  const blob = await r.blob();
  return new File([blob], baseName(file.name) + '.pdf', { type: PDF });
}

export async function importSlides(folderId, file, { layout = null } = {}) {
  const pr = progress('Importing ' + file.name);
  try {
    let pdfFile = file;
    if (isPptx(file)) { pr.set(0.05, 'Converting to PDF on your server…'); pdfFile = await convertToPdf(file); }
    else if (!isPdf(file)) throw new Error('Choose a PDF or PowerPoint file.');
    pr.set(0.2, 'Reading slides…');
    const pdf = await openPdfBytes(new Uint8Array(await pdfFile.arrayBuffer()));
    const n = pdf.numPages;
    const ars = await pageAspects(pdf);
    pr.set(0.4, 'Saving the deck…');
    const fileId = await createFile(folderId, pdfFile, x => pr.set(0.4 + x * 0.3));
    const nbName = baseName(file.name);
    const lay = layout || (innerWidth > 1100 && innerWidth > innerHeight ? 'beside' : 'below');
    const nb = await create('notebook', { kind: 'slides', name: nbName, parent: folderId, src: fileId, deck: pdfFile.name, tpl: 'ruled', cover: '#0F6E7A', star: false, trashedAt: null, layout: lay });
    // one page per slide, each with its own notes pad
    const orders = orderSeq(n);
    const now = Date.now();
    const docs = [];
    for (let i = 0; i < n; i++) {
      docs.push({ nb, order: orders[i], del: false, tpl: 'ruled', slide: { f: fileId, p: i + 1, ar: Math.round(ars[i] * 1e5) / 1e5 }, layout: lay, padH: lay === 'beside' ? null : 0.55, nopad: true });
    }
    for (let i = 0; i < docs.length; i++) {
      await create('page', docs[i]);
      if (i % 5 === 0) pr.set(0.7 + 0.3 * i / n, `Slide ${i + 1} of ${n}`);
    }
    pr.done();
    snack(`Imported ${n} slide${n === 1 ? '' : 's'} into "${nbName}"`, { ms: 4000 });
    return nb;
  } catch (e) { pr.done(); throw e; }
}

// ---------------- a PDF that is really a slide deck (PowerPoint/Keynote/Slides saved as PDF) ----------------
// Slide decks are landscape: 16:9 (0.5625), 16:10 (0.625) or 4:3 (0.75) pages. Letter/A4 documents are portrait.
const slideShaped = ar => ar >= 0.5 && ar <= 0.8;
export async function looksLikeSlides(fileId) {
  const f = idx.files.get(fileId); if (!f || !isPdf(f) || !f.cur) return false;
  const key = 'slideish:' + fileId + ':' + f.cur.v;
  const c = await localGet(key); if (c && typeof c.v === 'boolean') return c.v;
  let v = false;
  try {
    const pdf = await pdfOf(fileId), n = Math.min(pdf.numPages, 12), ars = [];
    for (let i = 1; i <= n; i++) { const vp = (await pdf.getPage(i)).getViewport({ scale: 1 }); ars.push(vp.height / vp.width); }
    v = ars.length > 0 && ars.filter(slideShaped).length / ars.length >= 0.75;
  } catch (e) { v = false; }
  await localPut(key, { v });
  return v;
}
export const slidesNbFor = fileId => [...idx.notebooks.values()].find(n => n.kind === 'slides' && n.src === fileId && !n.trashedAt);
// make (or reuse) a slides notebook for a PDF that's already in Margin; no second copy of the file
export async function slidesFromFile(fileId, { layout = null } = {}) {
  const have = slidesNbFor(fileId); if (have) return idOf(have._id);
  const f = idx.files.get(fileId); if (!f) throw new Error('File not found');
  const pdf = await pdfOf(fileId), n = pdf.numPages, ars = await pageAspects(pdf);
  const lay = layout || (innerWidth > 1100 && innerWidth > innerHeight ? 'beside' : 'below');
  const nb = await create('notebook', { kind: 'slides', name: baseName(f.name), parent: f.parent || 'root', src: fileId, deck: f.name, tpl: 'ruled', cover: '#0F6E7A', star: false, trashedAt: null, layout: lay });
  const orders = orderSeq(n);
  for (let i = 0; i < n; i++) await create('page', { nb, order: orders[i], del: false, tpl: 'ruled', slide: { f: fileId, p: i + 1, ar: Math.round(ars[i] * 1e5) / 1e5 }, layout: lay, padH: lay === 'beside' ? null : 0.55, nopad: true });
  return nb;
}

// ---------------- write on any PDF or picture (non-destructive) ----------------
export async function annotationNotebook(fileId) {
  const f = idx.files.get(fileId); if (!f) throw new Error('File not found');
  let nbId = idx.annBySrc.get(fileId);
  if (!nbId) nbId = await create('notebook', { kind: 'ann', name: f.name, parent: f.parent || 'root', src: fileId, star: false, trashedAt: null });
  // make sure there is one page per PDF page (a new upload may have more pages)
  const existing = store.pagesOf(nbId, { withDeleted: true });
  if (isPdf(f)) {
    const pdf = await pdfOf(fileId);
    const have = new Set(existing.map(p => p.doc && p.doc.p));
    const missing = [];
    for (let i = 1; i <= pdf.numPages; i++) if (!have.has(i)) missing.push(i);
    if (missing.length) {
      const ars = await pageAspects(pdf);
      let last = existing.length ? existing[existing.length - 1].order : '';
      const orders = orderSeq(missing.length, last);
      for (let k = 0; k < missing.length; k++) {
        const i = missing[k];
        await create('page', { nb: nbId, order: orders[k], del: false, doc: { f: fileId, p: i, ar: Math.round(ars[i - 1] * 1e5) / 1e5 } });
      }
    }
  } else if (isImage(f)) {
    if (!existing.length) {
      const bmp = await imageFromBlob(f._id, () => store.getBlob(f.cur));
      const ar = (bmp.height || bmp.naturalHeight) / (bmp.width || bmp.naturalWidth);
      await create('page', { nb: nbId, order: 'i', del: false, doc: { f: fileId, p: 0, ar: Math.round(ar * 1e5) / 1e5 } });
    }
  } else throw new Error('Only PDFs and pictures can be written on.');
  return nbId;
}

// Save an annotated copy as a new flattened PDF in the same folder
export async function saveFlattenedCopy(fileId) {
  const nbId = await annotationNotebook(fileId);
  const { exportNotebook } = await import('./export.js');
  const f = idx.files.get(fileId);
  const ids = store.pagesOf(nbId).map(p => idOf(p._id));
  const pr = progress('Making annotated copy…');
  try {
    const blob = await exportNotebook(nbId, ids, (x, t) => pr.set(x, t));
    const file = new File([blob], baseName(f.name) + ' (annotated).pdf', { type: PDF });
    await createFile(f.parent || 'root', file);
  } finally { pr.done(); }
  toast('Saved an annotated copy next to the original');
}
