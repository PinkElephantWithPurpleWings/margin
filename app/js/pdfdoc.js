// PDF loading and page rendering (pdf.js), with small caches so scrolling stays smooth.
import { pdfjs } from './libs.js';
import { idx, getBlob } from './store.js';

const docs = new Map();      // fileId+version -> Promise<PDFDocumentProxy>
const bitmaps = new Map();   // key -> {w, canvas}
const MAX_BITMAPS = 48;
const inflight = new Map();

export async function openPdfBytes(bytes) {
  const lib = await pdfjs();
  return lib.getDocument({ data: bytes, isEvalSupported: false }).promise;
}
export function fileVersionKey(fileId) {
  const f = idx.files.get(fileId);
  return f && f.cur ? fileId + '@' + f.cur.v : fileId;
}
export async function pdfOf(fileId) {
  const key = fileVersionKey(fileId);
  if (!docs.has(key)) {
    docs.set(key, (async () => {
      const f = idx.files.get(fileId);
      if (!f) throw new Error('File not found');
      const blob = await getBlob(f.cur);
      return openPdfBytes(new Uint8Array(await blob.arrayBuffer()));
    })());
    docs.get(key).catch(() => docs.delete(key));
  }
  return docs.get(key);
}
export async function pageAspects(pdf) {
  const out = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const p = await pdf.getPage(i); const vp = p.getViewport({ scale: 1 });
    out.push(vp.height / vp.width);
  }
  return out;
}

// Render page `pageNo` (1-based) at about `widthPx` pixels wide. Width is bucketed so zooming
// re-uses renders. Returns a canvas.
export async function renderPdfPage(fileId, pageNo, widthPx) {
  const bucket = Math.min(4096, Math.max(256, Math.ceil(widthPx / 256) * 256));
  const key = fileVersionKey(fileId) + '#' + pageNo + '@' + bucket;
  const hit = bitmaps.get(key);
  if (hit) { bitmaps.delete(key); bitmaps.set(key, hit); return hit; }
  if (inflight.has(key)) return inflight.get(key);
  const pr = (async () => {
    const pdf = await pdfOf(fileId);
    const page = await pdf.getPage(pageNo);
    const vp1 = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale: bucket / vp1.width });
    const c = document.createElement('canvas');
    c.width = Math.round(vp.width); c.height = Math.round(vp.height);
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    await page.render({ canvasContext: g, viewport: vp }).promise;
    bitmaps.set(key, c);
    while (bitmaps.size > MAX_BITMAPS) { const k = bitmaps.keys().next().value; const old = bitmaps.get(k); bitmaps.delete(k); if (old) { old.width = 0; old.height = 0; } }
    return c;
  })();
  inflight.set(key, pr);
  try { return await pr; } finally { inflight.delete(key); }
}
// best already-rendered bitmap for a page (any size) — used while a sharper one renders
export function anyRendered(fileId, pageNo) {
  const pre = fileVersionKey(fileId) + '#' + pageNo + '@';
  let best = null, bw = 0;
  for (const [k, c] of bitmaps) if (k.startsWith(pre) && c.width > bw) { best = c; bw = c.width; }
  return best;
}

// Images (for picture annotations and image items)
const imgs = new Map();
export async function imageFromBlob(key, blobFn) {
  if (imgs.has(key)) return imgs.get(key);
  const pr = (async () => {
    const blob = await blobFn();
    if (window.createImageBitmap) { try { return await createImageBitmap(blob); } catch (e) { /* fall through */ } }
    return await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = URL.createObjectURL(blob); });
  })();
  imgs.set(key, pr);
  pr.catch(() => imgs.delete(key));
  return pr;
}
