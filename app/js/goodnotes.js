// Import from GoodNotes. GoodNotes can export notebooks as PDF (your handwriting is drawn into the PDF), and
// "export all" gives a .zip of PDFs in folders. Each PDF becomes a Margin notebook whose pages you can keep
// writing on (the PDF is the page background, like an inserted file). A .goodnotes file is GoodNotes' own
// format: its handwriting is stored in a private format Margin can't read, so from those we take any PDFs
// that were imported into it and tell you to export as PDF to keep the handwriting.
import { baseName, extOf, orderSeq, pickFiles } from './util.js';
import { idx, create, createFile, idOf } from './store.js';
import { openPdfBytes, pageAspects } from './pdfdoc.js';
import { progress, snack, confirmDlg } from './ui.js';
import { randomCover } from './importer.js';

// ---- tiny zip reader (stored + deflate, uses the browser's DecompressionStream) ----
async function unzip(blob) {
  const buf = new Uint8Array(await blob.arrayBuffer()), dv = new DataView(buf.buffer);
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 70000); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('This file is not a zip archive.');
  const n = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const out = [], dec = new TextDecoder();
  for (let k = 0; k < n; k++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true);
    const nlen = dv.getUint16(p + 28, true), xlen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true), loc = dv.getUint32(p + 42, true);
    const name = dec.decode(buf.subarray(p + 46, p + 46 + nlen));
    p += 46 + nlen + xlen + clen;
    if (name.endsWith('/') || /(^|\/)(__MACOSX|\.DS_Store)/.test(name)) continue;
    const start = loc + 30 + dv.getUint16(loc + 26, true) + dv.getUint16(loc + 28, true);
    const data = buf.subarray(start, start + csize);
    out.push({ name, read: async () => {
      if (method === 0) return new Blob([data]);
      if (method !== 8) throw new Error('Unsupported zip compression in ' + name);
      return await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob();
    } });
  }
  return out;
}

async function folderPath(root, parts) {
  let parent = root;
  for (const name of parts) {
    const ex = [...idx.folders.values()].find(f => f.parent === parent && f.name === name && !f.trashedAt);
    parent = ex ? idOf(ex._id) : await create('folder', { name, parent, star: false, trashedAt: null });
  }
  return parent;
}

async function pdfToNotebook(folder, name, blob, pr, frac) {
  const file = new File([blob], name.endsWith('.pdf') ? name : name + '.pdf', { type: 'application/pdf' });
  const ars = await pageAspects(await openPdfBytes(new Uint8Array(await file.arrayBuffer())));
  const nb = await create('notebook', { kind: 'notes', name: baseName(name), parent: folder, tpl: 'blank', size: 'stretch', cover: randomCover(), star: false, trashedAt: null, from: 'goodnotes' });
  const fid = await createFile(folder, file, x => pr && pr.set(frac(x * 0.6)), { att: nb });
  const orders = orderSeq(ars.length);
  for (let i = 0; i < ars.length; i++) await create('page', { nb, order: orders[i], del: false, tpl: 'blank', doc: { f: fid, p: i + 1, ar: Math.round(ars[i] * 1e5) / 1e5 } });
  return { nb, pages: ars.length };
}

export async function importGoodNotes(folderId) {
  const ok = await confirmDlg('Import from GoodNotes',
    'In GoodNotes, open a notebook (or select several in the library), tap Share → Export → PDF, and save it to Files. To move everything at once: GoodNotes Settings → Export all → PDF gives a .zip. Then choose the PDFs or the .zip here. Your handwriting comes along drawn into the pages, and you can keep writing on top.',
    { ok: 'Choose files' });
  if (!ok) return;
  const files = await pickFiles({ accept: '.pdf,.zip,.goodnotes,application/pdf,application/zip', multiple: true });
  if (!files.length) return;
  const pr = progress('Importing from GoodNotes');
  let books = 0, pages = 0, skipped = 0, gnOnly = 0;
  try {
    const jobs = [];   // { folderParts, name, read }
    for (const f of files) {
      const e = extOf(f.name);
      if (e === 'pdf') jobs.push({ parts: [], name: f.name, read: async () => f });
      else if (e === 'zip' || e === 'goodnotes') {
        pr.set(0.02, 'Opening ' + f.name + '…');
        const entries = await unzip(f);
        const pdfs = entries.filter(x => /\.pdf$/i.test(x.name));
        if (e === 'goodnotes') {
          gnOnly++;
          // PDFs that were imported into this GoodNotes notebook (no handwriting)
          pdfs.forEach((x, i) => jobs.push({ parts: [], name: baseName(f.name) + (pdfs.length > 1 ? ` (${i + 1})` : '') + '.pdf', read: x.read }));
        } else {
          const root = baseName(f.name);
          for (const x of pdfs) { const segs = x.name.split('/'); jobs.push({ parts: [root, ...segs.slice(0, -1)], name: segs[segs.length - 1], read: x.read }); }
          skipped += entries.length - pdfs.length;
        }
      } else skipped++;
    }
    for (let i = 0; i < jobs.length; i++) {
      const j = jobs[i], frac = x => (i + x) / jobs.length;
      pr.set(frac(0), `Notebook ${i + 1} of ${jobs.length}: ${baseName(j.name)}`);
      try {
        const folder = await folderPath(folderId, j.parts);
        const r = await pdfToNotebook(folder, j.name, await j.read(), pr, frac);
        books++; pages += r.pages;
      } catch (e) { console.warn('GoodNotes import', j.name, e); skipped++; }
    }
  } finally { pr.done(); }
  let msg = `Imported ${books} notebook${books === 1 ? '' : 's'} (${pages} pages) from GoodNotes.`;
  if (gnOnly) msg += ' .goodnotes files keep handwriting in a private format: export them as PDF in GoodNotes to bring the writing too.';
  if (skipped) msg += ` ${skipped} item${skipped === 1 ? ' was' : 's were'} skipped.`;
  snack(msg, { ms: 9000, kind: books ? '' : 'err' });
}
