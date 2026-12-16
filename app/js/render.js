// Pure page drawing, shared by the live page, thumbnails and PDF export.
// All geometry is normalized to page width (x / W, y / W) so a page looks identical on every device.
import { unpackPts, apply, mscale, bboxOf } from './geom.js';
import { pal, hlColor, inkColor, hlBlend, isDark, hlLayerAlpha } from './theme.js';

export const RULE = 32 / 768;          // ruled spacing: 32 px on a 768 px-wide page (iPad portrait)
export const PAGE_SIZES = { stretch: 1.294, a4: 1.4142, letter: 1.2941, square: 1, wide: 0.5625 };
export const PAD_GAP = 0.025;          // gap between slide and notes pad
export const MARGIN = 0.03;

// ---------- regions ----------
// Every page has one or more regions. A stroke is anchored to the region it started in and stored
// relative to that region's origin, so moving a region moves its ink with it.
export function regionsOf(p) {
  if (p.slide) {
    const ar = p.slide.ar || 0.5625;
    if (p.layout === 'beside') {
      const sw = 0.6;
      const slide = { id: 'slide', kind: 'slide', x: MARGIN * 0.5, y: MARGIN * 0.5, w: sw, h: sw * ar };
      const px = slide.x + sw + PAD_GAP * 0.6;
      const pad = { id: 'pad', kind: 'pad', x: px, y: (p.padY != null ? p.padY : slide.y), w: 1 - px - MARGIN * 0.5, h: p.padH || Math.max(slide.h, 0.55) };
      return [slide, pad];
    }
    const slide = { id: 'slide', kind: 'slide', x: MARGIN, y: MARGIN * 0.6, w: 1 - 2 * MARGIN, h: (1 - 2 * MARGIN) * ar };
    const py = p.padY != null ? p.padY : slide.y + slide.h + PAD_GAP;
    const pad = { id: 'pad', kind: 'pad', x: MARGIN, y: py, w: 1 - 2 * MARGIN, h: p.padH || 0.55 };
    return [slide, pad];
  }
  if (p.doc) {
    return [{ id: 'doc', kind: 'doc', x: 0, y: 0, w: 1, h: p.doc.ar || 1.294 }];
  }
  return [{ id: 'page', kind: 'page', x: 0, y: 0, w: 1, h: pageHeight(p) }];
}
export function pageHeight(p) {
  if (p.slide) {
    const r = regionsOf(Object.assign({}, p, { _measure: 1 }));
    let b = 0; for (const g of r) b = Math.max(b, g.y + g.h);
    return Math.max(b + MARGIN * 0.8, p.hN || 0);
  }
  if (p.doc) return Math.max(p.doc.ar || 1.294, p.hN || 0);
  if (p.size && p.size !== 'stretch' && PAGE_SIZES[p.size]) return PAGE_SIZES[p.size];
  return p.hN || PAGE_SIZES.stretch;
}
export function regionById(regions, id) { return regions.find(r => r.id === id) || regions[0]; }
// Ink on a slide is stored in units of the slide's own width, so it stays glued to the slide content
// when the slide is shown bigger or smaller (notes below vs. notes beside). Notes pads and plain pages
// use page-width units (writing there never shrinks).
export function rscale(r) { return r && r.kind === 'slide' ? r.w : 1; }
// world-space box of a page item (text box / image)
export function itemBox(it, regions) {
  const r = regionById(regions, it.rg), k = rscale(r);
  return { x: r.x + it.x * k, y: r.y + it.y * k, w: it.w * k, h: (it.h || 0.05) * k, fs: (it.fs || 0.022) * k, k, r };
}
export function regionAt(regions, x, y) {
  // inside a region (pad has priority over slide when they touch), else the nearest one
  let best = null, bd = 1e9;
  for (const r of regions) {
    if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) { if (!best || r.kind === 'pad') { best = r; bd = 0; } continue; }
    if (bd === 0) continue;
    const dx = Math.max(r.x - x, 0, x - (r.x + r.w)), dy = Math.max(r.y - y, 0, y - (r.y + r.h)), d = Math.hypot(dx, dy);
    if (d < bd) { bd = d; best = r; }
  }
  return best || regions[0];
}

// ---------- strokes ----------
// S = { id, doc, k:'p'|'h'|'e', w (normalized), c, local, world, box, t }
export function buildStroke(doc, regions) {
  const local = unpackPts(doc.d);
  const S = { id: doc._id, doc, k: doc.k || 'p', w: doc.w || 0.003, c: doc.c, local, world: null, box: null, t: doc.t || 0, del: !!doc.del, rg: doc.rg || regions[0].id };
  placeStroke(S, regions);
  return S;
}
export function placeStroke(S, regions) {
  const r = regionById(regions, S.rg), m = S.doc.m, ox = r.x, oy = r.y, k = rscale(r);
  const out = new Array(S.local.length);
  for (let i = 0; i < S.local.length; i++) {
    const q = S.local[i];
    if (m) { const a = apply(m, q[0], q[1]); out[i] = [a[0] * k + ox, a[1] * k + oy, q[2]]; }
    else out[i] = [q[0] * k + ox, q[1] * k + oy, q[2]];
  }
  S.world = out;
  S.ws = (m ? mscale(m) : 1) * k; // resized strokes (and strokes on a scaled slide) scale their width too
  S.box = out.length ? bboxOf(out) : [0, 0, 0, 0];
  const pad = S.w * S.ws * 1.6;
  S.box = [S.box[0] - pad, S.box[1] - pad, S.box[2] + pad, S.box[3] + pad];
}
export function strokeColor(S) {
  if (S.k === 'h') return S.c && S.c[0] === '#' ? S.c : hlColor(S.c || 'ink');
  return inkColor(S.c);
}
// Pen width at a point: base × (0.55 + pressure)  (SPEC §2)
export function segWidth(S, p, W) {
  const flat = S.k !== 'p';
  return (flat ? S.w : S.w * (0.55 + (p == null ? 0.5 : p))) * W * S.ws;
}
// Draw a whole stroke as a few paths grouped by (rounded) width (SPEC §6.2)
export function drawStroke(g, S, W, color) {
  const p = S.world; if (!p || !p.length) return;
  const col = color || strokeColor(S);
  g.globalCompositeOperation = S.k === 'e' ? 'destination-out' : (S.k === 'h' ? hlBlend() : 'source-over');
  g.strokeStyle = col; g.fillStyle = col; g.lineCap = 'round'; g.lineJoin = 'round';
  if (p.length === 1) {
    const w0 = segWidth(S, p[0][2], W);
    g.beginPath(); g.arc(p[0][0] * W, p[0][1] * W, w0 / 2, 0, 7); g.fill(); return;
  }
  let cw = -1;
  for (let i = 1; i < p.length; i++) {
    let lw = segWidth(S, p[i][2], W); lw = Math.round(lw * 6) / 6;
    if (lw !== cw) { if (cw > 0) g.stroke(); g.beginPath(); g.lineWidth = lw; cw = lw; g.moveTo(p[i - 1][0] * W, p[i - 1][1] * W); }
    g.lineTo(p[i][0] * W, p[i][1] * W);
  }
  g.stroke();
}
// Draw strokes into the two ink layers: highlighter layer (under) and pen layer (over).
// Pixel-eraser strokes cut through both, in stroke order.
export function drawInk(hl, ink, list, W, opts = {}) {
  const skip = opts.skip, only = opts.only;
  for (const S of list) {
    if (S.del) continue;
    if (skip && skip.has(S.id)) continue;
    if (only && !only.has(S.id)) continue;
    if (S.k === 'h') drawStroke(hl, S, W);
    else if (S.k === 'e') { drawStroke(hl, S, W); drawStroke(ink, S, W); }
    else drawStroke(ink, S, W);
  }
  hl.globalCompositeOperation = 'source-over'; ink.globalCompositeOperation = 'source-over';
}

// ---------- background: paper, templates, slides, items ----------
export function drawTemplate(g, tpl, r, W, scale) {
  const P = pal();
  const x0 = r.x * W, y0 = r.y * W, x1 = (r.x + r.w) * W, y1 = (r.y + r.h) * W, sp = RULE * W;
  const lw = 1 / scale;
  g.save();
  g.beginPath(); g.rect(x0, y0, x1 - x0, y1 - y0); g.clip();
  g.strokeStyle = P.rule; g.fillStyle = P.rule; g.lineWidth = lw;
  if (tpl === 'ruled' || tpl === 'cornell') {
    g.beginPath();
    for (let y = y0 + sp; y < y1; y += sp) { g.moveTo(x0, Math.round(y * scale) / scale - lw / 2); g.lineTo(x1, Math.round(y * scale) / scale - lw / 2); }
    g.stroke();
    if (tpl === 'cornell') {
      g.strokeStyle = isDark() ? '#5b3a44' : '#e9b8bf'; g.lineWidth = 1.2 / scale;
      const cx = x0 + (x1 - x0) * 0.28, sy = y1 - (y1 - y0) * 0.2;
      g.beginPath(); g.moveTo(cx, y0); g.lineTo(cx, sy); g.moveTo(x0, sy); g.lineTo(x1, sy); g.stroke();
    }
  } else if (tpl === 'grid') {
    g.beginPath();
    for (let y = y0 + sp; y < y1; y += sp) { g.moveTo(x0, y); g.lineTo(x1, y); }
    for (let x = x0 + sp; x < x1; x += sp) { g.moveTo(x, y0); g.lineTo(x, y1); }
    g.stroke();
  } else if (tpl === 'dots') {
    const rad = Math.max(1.1 / scale, W * 0.0013);
    g.fillStyle = isDark() ? '#3a4253' : '#c3c9d6';
    for (let y = y0 + sp; y < y1; y += sp) for (let x = x0 + sp; x < x1; x += sp) { g.beginPath(); g.arc(x, y, rad, 0, 7); g.fill(); }
  }
  g.restore();
}

// opts: { scale, images: Map(key -> drawable), items: [...], itemOffset: {ids:Set, dx, dy, s}, paperOnly }
export function drawBackground(g, page, regions, W, H, opts = {}) {
  const P = pal(), scale = opts.scale || 1;
  g.globalCompositeOperation = 'source-over';
  g.fillStyle = P.paper; g.fillRect(0, 0, W, H);
  for (const r of regions) {
    if (r.kind === 'page') drawTemplate(g, page.tpl || 'ruled', r, W, scale);
    else if (r.kind === 'pad') {
      const x = r.x * W, y = r.y * W, w = r.w * W, h = r.h * W;
      g.save();
      roundRect(g, x, y, w, h, 10 / Math.max(1, scale) + W * 0.004);
      g.fillStyle = isDark() ? '#1d2330' : '#fbfcfe'; g.fill();
      g.restore();
      drawTemplate(g, page.tpl && page.tpl !== 'blank' ? page.tpl : 'ruled', r, W, scale);
      g.save(); roundRect(g, x, y, w, h, 10 / Math.max(1, scale) + W * 0.004);
      g.strokeStyle = P.rule; g.lineWidth = 1.2 / scale; g.stroke(); g.restore();
    } else if (r.kind === 'slide' || r.kind === 'doc') {
      const src = r.kind === 'slide' ? page.slide : page.doc;
      const key = src ? src.f + '#' + src.p : '';
      const img = opts.images && opts.images.get(key);
      const x = r.x * W, y = r.y * W, w = r.w * W, h = r.h * W;
      if (r.kind === 'slide') {
        g.save(); g.shadowColor = isDark() ? 'rgba(0,0,0,.5)' : 'rgba(20,30,50,.16)'; g.shadowBlur = 14; g.shadowOffsetY = 3;
        g.fillStyle = '#fff'; g.fillRect(x, y, w, h); g.restore();
      }
      if (img) {
        g.save();
        if (isDark() && r.kind === 'doc' && opts.dimDocs) g.filter = 'brightness(.92)';
        g.drawImage(img, x, y, w, h); g.restore();
      } else {
        g.fillStyle = isDark() ? '#232a37' : '#eef1f6'; g.fillRect(x, y, w, h);
        g.fillStyle = P.muted; g.font = `${Math.max(11, W * 0.018)}px system-ui, sans-serif`; g.textAlign = 'center';
        g.fillText(opts.missingText || 'Loading…', x + w / 2, y + h / 2); g.textAlign = 'left';
      }
      if (r.kind === 'slide') { g.strokeStyle = P.rule; g.lineWidth = 1 / scale; g.strokeRect(x, y, w, h); }
    }
  }
  if (opts.items) drawItems(g, opts.items, regions, W, opts);
}
export function drawItems(g, items, regions, W, opts = {}) {
  const off = opts.itemOffset;
  for (const it of items) {
    if (it.del || (opts.skipItem && opts.skipItem === it._id)) continue;
    const B = itemBox(it, regions);
    let x = B.x * W, y = B.y * W, w = B.w * W, hh = B.h * W;
    if (off && off.ids.has(it._id)) {
      const s = off.s || 1; const ax = off.ax * W, ay = off.ay * W;
      x = ax + (x - ax) * s + off.dx * W; y = ay + (y - ay) * s + off.dy * W; w *= s; hh *= s;
    }
    if (it.kind === 'image') {
      const img = opts.images && opts.images.get('img:' + (it.img && it.img.ch.join(',')));
      if (img) g.drawImage(img, x, y, w, hh);
      else { g.fillStyle = isDark() ? '#232a37' : '#eef1f6'; g.fillRect(x, y, w, hh); }
    } else if (it.kind === 'text') {
      const fs = B.fs * W * (off && off.ids.has(it._id) ? (off.s || 1) : 1);
      g.fillStyle = inkColor(it.color); g.font = `${it.bold ? '600 ' : ''}${fs}px ${FONT}`; g.textBaseline = 'top';
      const lines = wrapText(g, it.text || '', w);
      lines.forEach((ln, i) => g.fillText(ln, x, y + i * fs * 1.3));
      g.textBaseline = 'alphabetic';
    }
  }
}
export const FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif';
export function wrapText(g, text, maxW) {
  const out = [];
  for (const para of String(text).split('\n')) {
    const words = para.split(/(\s+)/); let line = '';
    for (const w of words) {
      const t = line + w;
      if (g.measureText(t).width > maxW && line.trim()) { out.push(line.trimEnd()); line = w.trimStart(); }
      else line = t;
    }
    out.push(line);
  }
  return out;
}
export function roundRect(g, x, y, w, h, r) {
  g.beginPath(); g.moveTo(x + r, y); g.lineTo(x + w - r, y); g.quadraticCurveTo(x + w, y, x + w, y + r);
  g.lineTo(x + w, y + h - r); g.quadraticCurveTo(x + w, y + h, x + w - r, y + h); g.lineTo(x + r, y + h);
  g.quadraticCurveTo(x, y + h, x, y + h - r); g.lineTo(x, y + r); g.quadraticCurveTo(x, y, x + r, y); g.closePath();
}

// Render a whole page (background + ink) into one canvas — for thumbnails and raster export.
export function renderPageTo(canvas, page, strokesDocs, itemDocs, widthPx, images, opts = {}) {
  const regions = regionsOf(page), hN = pageHeight(page);
  const W = widthPx, H = Math.round(hN * W);
  canvas.width = W; canvas.height = H;
  const g = canvas.getContext('2d');
  const list = strokesDocs.filter(d => !d.del).map(d => buildStroke(d, regions)).sort(cmpStroke);
  if (!opts.inkOnly) drawBackground(g, page, regions, W, H, { scale: W / 800, images, items: itemDocs.filter(i => !i.del), missingText: '' });
  else g.clearRect(0, 0, W, H);
  const a = document.createElement('canvas'), b = document.createElement('canvas');
  a.width = b.width = W; a.height = b.height = H;
  const ga = a.getContext('2d'), gb = b.getContext('2d');
  drawInk(ga, gb, list, W);
  g.globalCompositeOperation = opts.inkOnly ? 'source-over' : hlBlend();
  g.globalAlpha = opts.inkOnly ? 1 : hlLayerAlpha();
  g.drawImage(a, 0, 0);
  g.globalAlpha = 1;
  g.globalCompositeOperation = 'source-over';
  g.drawImage(b, 0, 0);
  return canvas;
}
export function cmpStroke(a, b) { return a.t - b.t || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0); }
