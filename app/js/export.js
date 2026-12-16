// Flattened PDF export. Ink is written as vector paths (pressure widths kept), highlighter with a
// Multiply blend so it stays under the ink. Original slides / PDF pages are embedded as vectors too.
// Pages that use the pixel eraser fall back to a high-resolution raster of the ink layer.
import { PDFLib } from './libs.js';
import { idx, loadInk, getBlob } from './store.js';
import { regionsOf, pageHeight, buildStroke, cmpStroke, RULE, regionById, renderPageTo, itemBox, isStretch, PAGE_SIZES, penFactor, glowOf } from './render.js';
import { HL_LIGHT, PAL, withTheme } from './theme.js';

const PW = 612; // points (8.5 in)

function rgbHex(L, hex) { const n = parseInt(hex.slice(1), 16); return L.rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255); }

export async function exportNotebook(nbId, pageIds, onProgress = () => {}, images = new Map()) {
  const L = await PDFLib();
  const out = await L.PDFDocument.create();
  const nb = idx.notebooks.get(nbId);
  out.setTitle(nb ? nb.name : 'Notes'); out.setCreator('Margin'); out.setProducer('Margin');
  const ctx = { font: await out.embedFont(L.StandardFonts.Helvetica), srcCache: new Map(), imgCache: new Map() };
  const LH = PAGE_SIZES.letter;
  let i = 0;
  for (const pid of pageIds) {
    const p = idx.pages.get(pid); if (!p || p.del) continue;
    onProgress(i / pageIds.length, `Page ${i + 1} of ${pageIds.length}`);
    const regions = regionsOf(p), hN = pageHeight(p), PH = hN * PW;
    const ink = await loadInk(pid);
    if (isStretch(p) && hN > LH + 0.01) {
      // a long stretchy page becomes letter-size PDF pages (blank pages after your last writing are left out)
      const n = Math.max(1, Math.min(Math.ceil(hN / LH - 1e-3), Math.ceil((contentBottom(ink, regions) + 0.02) / LH)));
      const tmp = await L.PDFDocument.create();
      const tctx = { font: await tmp.embedFont(L.StandardFonts.Helvetica), srcCache: new Map(), imgCache: new Map() };
      await drawPage(L, tmp, tmp.addPage([PW, PH]), p, ink, regions, PH, tctx, images);
      const tall = (await L.PDFDocument.load(await tmp.save())).getPage(0);
      const ph = LH * PW;
      for (let k = 0; k < n; k++) {
        const top = PH - k * ph, bottom = Math.max(0, top - ph);
        const emb = await out.embedPage(tall, { left: 0, bottom, right: PW, top });
        out.addPage([PW, ph]).drawPage(emb, { x: 0, y: ph - (top - bottom), width: PW, height: top - bottom });
      }
    } else {
      await drawPage(L, out, out.addPage([PW, PH]), p, ink, regions, PH, ctx, images);
    }
    i++;
  }
  onProgress(1, 'Saving…');
  const bytes = await out.save();
  return new Blob([bytes], { type: 'application/pdf' });
}

function contentBottom(ink, regions) {
  let b = 0;
  for (const d of ink.strokes) if (!d.del) { const S = buildStroke(d, regions); b = Math.max(b, S.box[3]); }
  for (const it of ink.items) if (!it.del) { const B = itemBox(it, regions); b = Math.max(b, B.y + B.h); }
  return b;
}

async function drawPage(L, doc, page, p, ink, regions, PH, ctx, images) {
  const Y = y => PH - y * PW; // normalized top-down -> PDF bottom-up
  // ---- backgrounds ----
  for (const r of regions) {
    if (r.kind === 'page') drawTpl(L, page, p.tpl || 'ruled', r, PH);
    else if (r.kind === 'pad' || r.kind === 'gap') {
      page.drawRectangle({ x: r.x * PW, y: Y(r.y + r.h), width: r.w * PW, height: r.h * PW, color: rgbHex(L, '#FBFCFE'), borderColor: rgbHex(L, PAL.light.rule), borderWidth: r.kind === 'gap' ? 0.5 : 0.8 });
      drawTpl(L, page, r.kind === 'gap' ? 'ruled' : (p.tpl && p.tpl !== 'blank' ? p.tpl : 'ruled'), r, PH);
    } else if (r.kind === 'slide' || r.kind === 'doc') {
      const src = r.kind === 'slide' ? p.slide : p.doc;
      try { await drawSource(L, doc, page, src, r, Y, ctx.srcCache, ctx.imgCache); }
      catch (e) { console.warn('source page', e); page.drawRectangle({ x: r.x * PW, y: Y(r.y + r.h), width: r.w * PW, height: r.h * PW, borderColor: rgbHex(L, PAL.light.rule), borderWidth: 0.8 }); }
      if (r.kind === 'slide') page.drawRectangle({ x: r.x * PW, y: Y(r.y + r.h), width: r.w * PW, height: r.h * PW, borderColor: rgbHex(L, PAL.light.rule), borderWidth: 0.6 });
    }
  }
  // ---- items ----
  for (const it of ink.items) {
    if (it.del) continue;
    const B = itemBox(it, regions);
    const x = B.x * PW, yTop = B.y;
    if (it.kind === 'image' && it.img) {
      try {
        const key = it.img.ch.join(',');
        let em = ctx.imgCache.get(key);
        if (!em) { em = await embedImage(L, doc, await getBlob({ ch: it.img.ch, mime: it.img.mime })); ctx.imgCache.set(key, em); }
        page.drawImage(em, { x, y: Y(yTop + B.h), width: B.w * PW, height: B.h * PW });
      } catch (e) { console.warn('image', e); }
    } else if (it.kind === 'text') {
      const fs = B.fs * PW;
      const col = rgbHex(L, it.color || PAL.light.ink);
      const lines = wrap(ctx.font, clean(it.text || ''), fs, B.w * PW);
      lines.forEach((ln, k) => page.drawText(ln, { x, y: Y(yTop) - fs * 0.85 - k * fs * 1.3, size: fs, font: ctx.font, color: col }));
    }
  }
  // ---- ink ----
  const list = ink.strokes.filter(d => !d.del).map(d => buildStroke(d, regions)).sort(cmpStroke);
  if (list.some(S => S.k === 'e')) {
    // pixel-eraser strokes can't be expressed as vectors: embed the ink layer as a sharp PNG
    const c = document.createElement('canvas');
    withTheme(false, () => renderPageTo(c, p, ink.strokes, [], 2400, images, { inkOnly: true }));
    const png = await new Promise(res => c.toBlob(res, 'image/png'));
    const em = await doc.embedPng(new Uint8Array(await png.arrayBuffer()));
    page.drawImage(em, { x: 0, y: 0, width: PW, height: PH });
  } else {
    for (const S of list) if (S.k === 'h') vecStroke(L, page, S, PH, true); else if (S.k === 'p' && S.g) vecStroke(L, page, glowOf(S), PH, true);
    for (const S of list) if (S.k === 'p') vecStroke(L, page, S, PH, false);
  }
}

const gsNames = new WeakMap();
function vecStroke(L, page, S, PH, isHl) {
  const p = S.world; if (!p.length) return;
  const colHex = isHl ? (S.c && S.c[0] === '#' ? S.c : HL_LIGHT[S.c || 'ink'] || HL_LIGHT.ink) : (S.c || PAL.light.ink);
  const n = parseInt(colHex.slice(1), 16), col = L.rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
  const wAt = q => (isHl ? S.w : S.w * penFactor(S.st, q[2])) * PW * S.ws;
  const ops = [L.pushGraphicsState()];
  if (isHl) {
    // Multiply blend through an ExtGState so highlights never cover the writing
    let name = gsNames.get(page);
    if (!name) {
      const ref = page.doc.context.register(page.doc.context.obj({ Type: 'ExtGState', BM: 'Multiply' }));
      name = page.node.newExtGState('GSHL', ref); gsNames.set(page, name);
    }
    ops.push(L.setGraphicsState(name));
  }
  ops.push(L.setLineCap(L.LineCapStyle.Round), L.setLineJoin(L.LineJoinStyle.Round), L.setStrokingColor(col));
  if (p.length === 1) {
    ops.push(L.setLineWidth(wAt(p[0])), L.moveTo(p[0][0] * PW, PH - p[0][1] * PW), L.lineTo(p[0][0] * PW + 0.01, PH - p[0][1] * PW), L.stroke());
  } else {
    let cw = -1;
    for (let i = 1; i < p.length; i++) {
      const lw = Math.round(wAt(p[i]) * 6) / 6;
      if (lw !== cw) { if (cw > 0) ops.push(L.stroke()); ops.push(L.setLineWidth(lw), L.moveTo(p[i - 1][0] * PW, PH - p[i - 1][1] * PW)); cw = lw; }
      ops.push(L.lineTo(p[i][0] * PW, PH - p[i][1] * PW));
    }
    ops.push(L.stroke());
  }
  ops.push(L.popGraphicsState());
  page.pushOperators(...ops);
}

function drawTpl(L, page, tpl, r, PH) {
  if (tpl === 'blank') return;
  const col = rgbHex(L, PAL.light.rule), sp = RULE * PW;
  const x0 = r.x * PW, x1 = (r.x + r.w) * PW, top = r.y * PW, bot = (r.y + r.h) * PW;
  const Yp = y => PH - y;
  if (tpl === 'ruled' || tpl === 'cornell') {
    for (let y = top + sp; y < bot; y += sp) page.drawLine({ start: { x: x0, y: Yp(y) }, end: { x: x1, y: Yp(y) }, thickness: 0.6, color: col });
    if (tpl === 'cornell') {
      const pink = rgbHex(L, '#E9B8BF'), cx = x0 + (x1 - x0) * 0.28, sy = bot - (bot - top) * 0.2;
      page.drawLine({ start: { x: cx, y: Yp(top) }, end: { x: cx, y: Yp(sy) }, thickness: 0.9, color: pink });
      page.drawLine({ start: { x: x0, y: Yp(sy) }, end: { x: x1, y: Yp(sy) }, thickness: 0.9, color: pink });
    }
  } else if (tpl === 'grid') {
    for (let y = top + sp; y < bot; y += sp) page.drawLine({ start: { x: x0, y: Yp(y) }, end: { x: x1, y: Yp(y) }, thickness: 0.5, color: col });
    for (let x = x0 + sp; x < x1; x += sp) page.drawLine({ start: { x, y: Yp(top) }, end: { x, y: Yp(bot) }, thickness: 0.5, color: col });
  } else if (tpl === 'dots') {
    const dc = rgbHex(L, '#C3C9D6');
    for (let y = top + sp; y < bot; y += sp) for (let x = x0 + sp; x < x1; x += sp) page.drawCircle({ x, y: Yp(y), size: 0.8, color: dc });
  }
}

async function drawSource(L, out, page, src, r, Y, srcCache, imgCache) {
  const f = idx.files.get(src.f); if (!f) throw new Error('missing file');
  // a slice of a file page (writing space was inserted): draw the whole sheet where it would sit, clipped to the slice
  const slice = r.kind === 'doc' && r.ar && (r.oy || r.h < r.ar - 1e-6);
  const box = slice ? { x: 0, y: Y(r.oy + r.ar), width: PW, height: r.ar * PW } : { x: r.x * PW, y: Y(r.y + r.h), width: r.w * PW, height: r.h * PW };
  if (slice) page.pushOperators(L.pushGraphicsState(), L.rectangle(r.x * PW, Y(r.y + r.h), r.w * PW, r.h * PW), L.clip(), L.endPath());
  try {
    if (src.p === 0) {
      let em = imgCache.get(src.f);
      if (!em) { em = await embedImage(L, out, await getBlob(f.cur)); imgCache.set(src.f, em); }
      page.drawImage(em, box);
      return;
    }
    let pdf = srcCache.get(src.f);
    if (!pdf) { pdf = await L.PDFDocument.load(new Uint8Array(await (await getBlob(f.cur)).arrayBuffer()), { ignoreEncryption: true }); srcCache.set(src.f, pdf); }
    const key = 'emb:' + src.f + '#' + src.p;
    let emb = imgCache.get(key);
    if (!emb) { [emb] = await out.embedPdf(pdf, [src.p - 1]); imgCache.set(key, emb); }
    page.drawPage(emb, box);
  } finally { if (slice) page.pushOperators(L.popGraphicsState()); }
}

async function embedImage(L, out, blob) {
  const t = (blob.type || '').toLowerCase();
  const bytes = new Uint8Array(await blob.arrayBuffer());
  if (t.includes('jpeg') || t.includes('jpg')) return out.embedJpg(bytes);
  if (t.includes('png')) return out.embedPng(bytes);
  // other formats (webp, gif, heic…) → convert through a canvas
  const bmp = await createImageBitmap(blob);
  const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
  c.getContext('2d').drawImage(bmp, 0, 0);
  const png = await new Promise(res => c.toBlob(res, 'image/png'));
  return out.embedPng(new Uint8Array(await png.arrayBuffer()));
}

function clean(s) { return String(s).replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-').replace(/…/g, '...').replace(/[^\x0A\x20-\x7E\xA0-\xFF]/g, '?'); }
function wrap(font, text, size, maxW) {
  const out = [];
  for (const para of text.split('\n')) {
    let line = '';
    for (const w of para.split(/(\s+)/)) {
      const t = line + w;
      if (font.widthOfTextAtSize(t, size) > maxW && line.trim()) { out.push(line.trimEnd()); line = w.trimStart(); } else line = t;
    }
    out.push(line);
  }
  return out;
}
