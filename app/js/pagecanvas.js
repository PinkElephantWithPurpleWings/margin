// One page on screen: canvases, input, ink, lasso, items. Port of reference/pad.js (SPEC §2–§7)
// extended with regions (slide + notes pad), text boxes, images, shapes, laser and selection tools.
import { h, rid, clamp } from './util.js';
import { idOf, strokeId, itemId, putNew, patch, patchMany, idx, putBlob } from './store.js';
import { packPts, inPoly, dseg, bboxOf, boxHit, translate, scaleAbout, mul, I, isIdentity, roundM, unionBox, boxesOverlap, apply, mscale } from './geom.js';
import { rscale, itemBox, regionsOf, pageHeight, regionAt, regionById, originY, renderPageTo, buildStroke, placeStroke, drawStroke, drawInk, glowOf, GLOW, HALO, haloExtra, isLightColor, drawBackground, strokeColor, segWidth, cmpStroke, RULE, PAD_GAP, FONT, wrapText } from './render.js';
import { tool, toggleEraser, MODE_LABEL, setting } from './tools.js';
import { PEN, pal, isDark, hlBlend, withTheme } from './theme.js';
import { icon } from './icons.js';
import * as SH from './shapes.js';

const MIN_PAGE_PX = 200;

export class PageView {
  constructor(ed, page) {
    this.ed = ed; this.page = page; this.id = idOf(page._id);
    this.regions = regionsOf(page); this.hN = pageHeight(page);
    this.v = { s: 1, ox: 0, oy: 0 };
    this.strokes = new Map(); this.list = []; this.items = new Map(); this.itemList = [];
    this.loaded = false; this.mounted = false; this.W = 0; this.dpr = 1; this.pending = []; this.winY = 0; this.winH = 0;
    this.cur = null; this.lasso = null; this.sel = null; this.drag = null; this.sweep = null; this.laser = null;
    this.rq = 0; this.bgq = 0; this.lastSize = '';
    this.build();
  }

  // ---------------- DOM ----------------
  build() {
    const p = this.page;
    this.el = h('section.pg', { 'data-id': this.id });
    this.head = h('div.pg-head');
    this.el.appendChild(this.head);
    this.surf = h('div.pg-surf');
    this.bg = h('canvas.pg-bg'); this.hl = h('canvas.pg-hl'); this.ink = h('canvas.pg-ink'); this.ov = h('canvas.pg-ov');
    this.surf.append(this.bg, this.hl, this.ink, this.ov);
    this.el.appendChild(this.surf);
    this.divider = h('div.pg-divider', { title: 'Drag to move the notes pad' }, h('span'));
    this.surf.appendChild(this.divider);
    this.addNotesBtn = h('button.add-notes-below', { title: 'Add a handwritten notes area under this slide', onpointerdown: e => e.stopPropagation(),
      onclick: e => { e.stopPropagation(); this.ed.commitPage(this, { nopad: true }, { nopad: null }, 'Add notes'); } }, icon('plus', 16), 'Add notes');
    this.surf.appendChild(this.addNotesBtn);
    this.grip = h('div.pg-grip', { title: 'Drag down to extend' }, h('span.pg-grip-bar'), h('span.pg-grip-txt', 'drag to extend'));
    this.el.appendChild(this.grip);
    this.updateChrome();
    this.bindInput();
    this.bindGrip(this.grip, 'grow');
    this.bindGrip(this.divider, 'move');
  }
  updateChrome() {
    const p = this.page;
    // notes pages grow by themselves as you scroll and write; the drag handle is only for a slide's notes pad
    this.grip.style.display = p.slide && !p.nopad ? '' : 'none';
    this.divider.style.display = p.slide && p.layout !== 'beside' ? '' : 'none';
    const gids = (p.doc && p.gaps || []).map(g => g.id).join(',');
    if (gids !== this.gapKey) {
      this.gapKey = gids;
      for (const el of this.gapGrips || []) el.remove();
      this.gapGrips = (p.doc && p.gaps || []).map(g => {
        const del = h('button.gap-del', { title: 'Delete this writing space (and what’s written in it)', 'aria-label': 'Delete this writing space',
          onpointerdown: e => e.stopPropagation(), onclick: e => { e.stopPropagation(); this.ed.removeGap(this, g.id); } }, icon('x', 14), 'Delete space');
        const el = h('div.pg-divider.gap-grip', { title: 'Drag to resize this space' }, h('span'), del);
        el.dataset.gap = g.id; this.surf.appendChild(el); this.bindGapGrip(el, g.id); return el;
      });
    }
    this.ed.renderPageHead(this);
    this.placeDivider();
  }
  // drag handles under each writing space inserted into a file page
  placeGapGrips() {
    if (!this.gapGrips || !this.W) return;
    const s = this.v.s;
    for (const el of this.gapGrips) {
      const r = regionById(this.regions, 'gap~' + el.dataset.gap);
      if (!r || r.kind !== 'gap') { el.style.display = 'none'; continue; }
      const y = ((r.y + r.h) - this.v.oy) * this.W * s;
      el.style.top = y + 'px'; el.style.display = (y < 0 || y > this.hN * this.W * s) ? 'none' : '';
    }
  }
  bindGapGrip(el, gid) {
    let g = null;
    el.addEventListener('pointerdown', e => {
      e.preventDefault(); e.stopPropagation();
      const gap = (this.page.gaps || []).find(q => q.id === gid); if (!gap) return;
      try { el.setPointerCapture(e.pointerId); } catch (x) { /* ignore */ }
      g = { y: e.clientY, h: gap.h, before: this.page.gaps }; el.classList.add('on');
    });
    el.addEventListener('pointermove', e => {
      if (!g) return; e.preventDefault();
      const dy = (e.clientY - g.y) / (this.W * this.v.s);
      this.setPage(Object.assign({}, this.page, { gaps: this.page.gaps.map(q => q.id === gid ? Object.assign({}, q, { h: Math.max(0.06, r4(g.h + dy)) }) : q) }));
    });
    const end = () => {
      if (!g) return; const before = g.before; g = null; el.classList.remove('on');
      if (JSON.stringify(before) !== JSON.stringify(this.page.gaps)) this.ed.commitPage(this, { gaps: before }, { gaps: this.page.gaps }, 'Resize space');
    };
    el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
    el.addEventListener('touchstart', e => e.preventDefault(), { passive: false });
  }
  placeDivider() {
    this.placeGapGrips();
    this.addNotesBtn.style.display = 'none';
    if (this.page.slide && this.page.nopad) {
      this.divider.style.display = 'none';
      if (this.W) { const sl = this.regions[0], s = this.v.s; this.addNotesBtn.style.display = ''; this.addNotesBtn.style.top = ((sl.y + sl.h + 0.012) - this.v.oy) * this.W * s + 'px'; }
      return;
    }
    if (!this.page.slide || this.page.layout === 'beside' || !this.W) return;
    const pad = regionById(this.regions, 'pad'), s = this.v.s;
    const y = ((pad.y - PAD_GAP / 2) - this.v.oy) * this.W * s;
    this.divider.style.top = y + 'px';
    this.divider.style.display = (y < 0 || y > this.hN * this.W) ? 'none' : '';
  }

  // ---------------- data ----------------
  setPage(page) {
    const old = this.page; this.page = page;
    const oldRegions = this.regions;
    this.regions = regionsOf(page);
    const moved = JSON.stringify(oldRegions) !== JSON.stringify(this.regions);
    this.hN = pageHeight(page);
    if (moved) for (const S of this.list) placeStroke(S, this.regions);
    this.updateChrome();
    if (this.mounted) { this.size(); this.redraw(); }
    return old;
  }
  async load() {
    if (this.loaded) return;
    const { strokes, items } = await this.ed.loadInk(this.id);
    for (const d of strokes) this.addStrokeDoc(d, false);
    for (const d of items) this.addItemDoc(d, false);
    this.list.sort(cmpStroke);
    this.sortItems();
    this.loaded = true;
    for (const d of this.pending) this.onDoc(d);
    this.pending = [];
  }
  addStrokeDoc(d, sort = true) {
    const S = buildStroke(d, this.regions);
    const old = this.strokes.get(d._id);
    if (old) { const i = this.list.indexOf(old); if (i >= 0) this.list[i] = S; }
    else { this.list.push(S); if (sort) this.list.sort(cmpStroke); }
    this.strokes.set(d._id, S);
    return S;
  }
  addItemDoc(d) {
    const old = this.items.get(d._id);
    this.items.set(d._id, d);
    if (!old) this.itemList.push(d); else this.itemList[this.itemList.indexOf(old)] = d;
    if (d.kind === 'image') this.ed.ensureItemImage(d, () => this.reqBg());
  }
  sortItems() { this.itemList.sort((a, b) => (a.t || 0) - (b.t || 0)); }
  // remote or local change for one stroke/item doc
  onDoc(d) {
    if (!this.loaded) { this.pending.push(d); return; }
    if (this.active()) { this.pending.push(d); return; }
    const isItem = d._id.startsWith('it:');
    if (d._deleted) {
      if (isItem) { const o = this.items.get(d._id); if (o) { this.items.delete(d._id); this.itemList.splice(this.itemList.indexOf(o), 1); this.reqBg(); } }
      else { const o = this.strokes.get(d._id); if (o) { this.strokes.delete(d._id); this.list.splice(this.list.indexOf(o), 1); this.req(); } }
      return;
    }
    if (isItem) {
      const o = this.items.get(d._id); if (o && o._rev === d._rev) return;
      this.addItemDoc(d); this.sortItems(); this.reqBg();
    } else {
      const o = this.strokes.get(d._id); if (o && o.doc._rev === d._rev) return;
      this.addStrokeDoc(d); this.req();
    }
    this.ed.pageChanged(this);
  }
  flushPending() { const p = this.pending; this.pending = []; for (const d of p) this.onDoc(d); }
  // optimistic local patch (undo/redo, erase, move…)
  localPatch(_id, f) {
    if (_id.startsWith('it:')) {
      const d = this.items.get(_id); if (!d) return;
      const nd = Object.assign({}, d, f); for (const k in f) if (f[k] === undefined) delete nd[k];
      this.addItemDoc(nd); this.reqBg();
    } else {
      const S = this.strokes.get(_id); if (!S) return;
      const nd = Object.assign({}, S.doc, f); for (const k in f) if (f[k] === undefined || f[k] === null) { if (k === 'm' || k === 'c') delete nd[k]; }
      this.addStrokeDoc(nd); this.req();
    }
  }
  // lowest point of anything written on the page (page widths)
  contentBottom() {
    let b = 0;
    for (const S of this.strokes.values()) if (!S.del && S.box) b = Math.max(b, S.box[3]);
    for (const it of this.itemList) if (!it.del) { const B = itemBox(it, this.regions); b = Math.max(b, B.y + B.h); }
    return b;
  }
  active() { return !!(this.cur || this.clipSel || this.lasso || this.drag || this.sweep || this.editing); }
  liveStrokes() { return this.list.filter(S => !S.del); }
  liveItems() { return this.itemList.filter(i => !i.del); }
  snapshotData() {
    return this.list.filter(S => !S.del).map(S => [S.id, S.doc.m || 0, S.doc.c || 0, S.rg])
      .concat(this.itemList.filter(i => !i.del).map(i => [i._id, 0, 0, i.rg, { x: i.x, y: i.y, w: i.w, h: i.h, fs: i.fs, text: i.text }]));
  }

  // ---------------- mount / size ----------------
  async mount() {
    if (this.mounted) return;
    this.mounted = true;
    this.g = { bg: this.bg.getContext('2d'), hl: this.hl.getContext('2d'), ink: this.ink.getContext('2d'), ov: this.ov.getContext('2d') };
    this.lastSize = '';
    this.size();
    this.redrawBg();
    await this.load();
    if (!this.mounted) return;
    this.redraw();
  }
  unmount() {
    if (!this.mounted || this.active()) return;
    this.mounted = false;
    for (const c of [this.bg, this.hl, this.ink, this.ov]) { c.width = 0; c.height = 0; }
    this.lastSize = '';
  }
  size() {
    const w = this.surf.clientWidth || this.el.clientWidth;
    if (!w) return false;
    const d = window.devicePixelRatio || 1;
    const H = Math.max(MIN_PAGE_PX, Math.round(this.hN * w));
    this.surf.style.height = H + 'px';
    this.W = w; this.dpr = d; this.H = H;
    // Long (endless) pages: the canvases only cover the part of the page on screen plus a margin,
    // and move along as you scroll. Full-page canvases on a long page use hundreds of MB on an iPad
    // and make writing lag.
    const [wy, wh] = this.winCalc();
    this.winY = wy; this.winH = wh;
    const key = w + 'x' + H + '@' + d + ':' + wy + '+' + wh;
    if (this.mounted && key !== this.lastSize) {
      for (const c of [this.bg, this.hl, this.ink, this.ov]) { c.width = Math.round(w * d); c.height = Math.round(wh * d); c.style.top = wy + 'px'; c.style.height = wh + 'px'; }
      this.lastSize = key;
    }
    this.clampView();
    return true;
  }
  // which slice of the page the canvases cover: [top, height] in CSS px of the page
  winCalc() {
    const H = this.H, sc = this.ed.scroller;
    const vh = (sc && sc.clientHeight) || innerHeight;
    if (H <= vh * 1.8) return [0, H];                 // short page: cover it all, as before
    const sr = sc.getBoundingClientRect(), fr = this.surf.getBoundingClientRect();
    const top = sr.top - fr.top, margin = Math.round(vh * 0.4), wh = Math.min(H, vh + 2 * margin);
    const y = Math.round(Math.max(0, Math.min(H - wh, top - margin)));
    return [y, wh];
  }
  // called on scroll: move the canvases when the visible part gets near the edge of what they cover
  checkWindow() {
    if (!this.mounted || !this.W || this.winH >= this.H || this.active()) return;
    const sc = this.ed.scroller, sr = sc.getBoundingClientRect(), fr = this.surf.getBoundingClientRect();
    const top = sr.top - fr.top, bot = sr.bottom - fr.top, slack = sc.clientHeight * 0.15;
    if (bot < 0 || top > this.H) return;             // page not on screen
    if ((top < this.winY + slack && this.winY > 0) || (bot > this.winY + this.winH - slack && this.winY + this.winH < this.H)) this.redraw();
  }
  layoutHeight() { // used by the editor before mounting, to reserve space
    const w = this.surf.clientWidth || this.ed.pageWidth();
    this.surf.style.height = Math.max(MIN_PAGE_PX, Math.round(this.hN * w)) + 'px';
  }
  clampView() {
    const v = this.v; v.s = clamp(v.s, 1, 5);
    v.ox = clamp(v.ox, 0, 1 - 1 / v.s);
    const Hw = (this.H || this.hN * this.W) / this.W;
    v.oy = clamp(v.oy, 0, Math.max(0, Hw - Hw / v.s));
  }
  // is the page dark under world point w? (reads the drawn background around it)
  darkUnder(w) {
    try {
      const { s, ox, oy } = this.v, W = this.W, d = this.dpr;
      const px = Math.round((w[0] - ox) * W * s * d), py = Math.round(((w[1] - oy) * W * s - (this.winY || 0)) * d);
      const R = Math.max(3, Math.round(6 * d)), x0 = Math.max(0, px - R), y0 = Math.max(0, py - R);
      const cw = Math.min(this.bg.width - x0, 2 * R), ch = Math.min(this.bg.height - y0, 2 * R);
      if (cw <= 0 || ch <= 0) return false;
      const a = this.g.bg.getImageData(x0, y0, cw, ch).data;
      let L = 0, n = 0;
      for (let i = 0; i < a.length; i += 4) { if (a[i + 3] < 128) continue; L += 0.2126 * a[i] + 0.7152 * a[i + 1] + 0.0722 * a[i + 2]; n++; }
      return n > 0 && L / n < 110;
    } catch (e) { return false; }
  }
  view(g) { const { s, ox, oy } = this.v, W = this.W, d = this.dpr; g.setTransform(d * s, 0, 0, d * s, -ox * W * d * s, -oy * W * d * s - (this.winY || 0) * d); }
  toWorld(cx, cy) { const r = this.surf.getBoundingClientRect(); return [this.v.ox + (cx - r.left) / (this.W * this.v.s), this.v.oy + (cy - r.top) / (this.W * this.v.s)]; }
  toScreen(x, y) { const r = this.surf.getBoundingClientRect(); return [r.left + (x - this.v.ox) * this.W * this.v.s, r.top + (y - this.v.oy) * this.W * this.v.s]; }

  // ---------------- drawing ----------------
  req() { if (!this.mounted) return; if (!this.rq) this.rq = requestAnimationFrame(() => { this.rq = 0; if (this.drag && this.drag.layers) this.dragFrame(); else this.redrawInk(), this.redrawOv(); }); }
  reqBg() { if (!this.mounted) return; if (!this.bgq) this.bgq = requestAnimationFrame(() => { this.bgq = 0; this.redrawBg(); }); }
  redraw() { if (!this.mounted || !this.size()) return; this.redrawBg(); this.redrawInk(); this.redrawOv(); this.placeDivider(); this.ed.positionSelMenu(this); this.positionEditor(); }
  redrawBg(itemOffset) {
    if (!this.mounted || !this.W) return;
    const g = this.g.bg; g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, this.bg.width, this.bg.height);
    this.view(g);
    const images = this.ed.images;
    this.requestDocImages();
    drawBackground(g, this.page, this.regions, this.W, this.H / this.W * this.W, { scale: this.v.s, images, items: this.itemList, itemOffset, skipItem: this.editing && this.editing.id });
  }
  requestDocImages() {
    for (const r of this.regions) {
      const src = r.kind === 'slide' ? this.page.slide : r.kind === 'doc' ? this.page.doc : null;
      if (!src) continue;
      const want = r.w * this.W * this.dpr * Math.min(this.v.s, 3.2);
      this.ed.ensureDocImage(src, want, () => this.reqBg());
    }
  }
  redrawInk() {
    if (!this.mounted || !this.W) return;
    const { hl, ink } = this.g;
    for (const g of [hl, ink]) { g.setTransform(1, 0, 0, 1, 0, 0); g.globalCompositeOperation = 'source-over'; g.clearRect(0, 0, this.hl.width, this.hl.height); this.view(g); }
    drawInk(hl, ink, this.list, this.W, { skip: this.sweepHidden });
  }
  redrawOv() {
    if (!this.mounted || !this.W) return;
    const g = this.g.ov, s = this.v.s, W = this.W;
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, this.ov.width, this.ov.height); this.view(g);
    const acc = pal().accent;
    if (this.clipSel) {
      // Clip tool outline: a box, or the loop you draw
      const C = this.clipSel; g.setLineDash([7 / s, 5 / s]); g.lineWidth = 2 / s; g.strokeStyle = acc;
      g.fillStyle = isDark() ? 'rgba(127,211,220,0.10)' : 'rgba(15,110,122,0.08)'; g.beginPath();
      if (C.shape === 'free') { g.moveTo(C.pts[0][0] * W, C.pts[0][1] * W); for (const q of C.pts) g.lineTo(q[0] * W, q[1] * W); g.closePath(); }
      else { const b = this.clipBox(); g.rect(b[0] * W, b[1] * W, (b[2] - b[0]) * W, (b[3] - b[1]) * W); }
      g.fill(); g.stroke(); g.setLineDash([]);
    }
    if (this.lasso && this.lasso.length > 1) {
      g.setLineDash([6 / s, 5 / s]); g.lineWidth = 1.5 / s; g.strokeStyle = acc; g.beginPath();
      g.moveTo(this.lasso[0][0] * W, this.lasso[0][1] * W); for (const q of this.lasso) g.lineTo(q[0] * W, q[1] * W); g.stroke(); g.setLineDash([]);
    }
    if (this.sel) {
      const b = this.selBox(), pad = 8 / (W * s);
      const x = (b[0] - pad) * W, y = (b[1] - pad) * W, w = (b[2] - b[0] + 2 * pad) * W, hh = (b[3] - b[1] + 2 * pad) * W;
      g.setLineDash([6 / s, 4 / s]); g.lineWidth = 1.5 / s; g.strokeStyle = acc;
      g.fillStyle = isDark() ? 'rgba(127,211,220,0.08)' : 'rgba(15,110,122,0.07)';
      g.fillRect(x, y, w, hh); g.strokeRect(x, y, w, hh); g.setLineDash([]);
      // resize handle (bottom-right)
      const r = 7 / s; g.fillStyle = pal().paper; g.strokeStyle = acc; g.lineWidth = 2 / s;
      g.beginPath(); g.arc(x + w, y + hh, r, 0, 7); g.fill(); g.stroke();
    }
    if (this.shapeEd) this.drawShapeHandles(g);
    if (this.laser) this.drawLaser(g);
  }
  // ---- shapes you can still adjust: handles on the last shape (or one you tapped with the lasso) ----
  shapeWorld(S) {
    if (!S || S.del || !S.doc.shp) return null;
    const r = regionById(this.regions, S.rg), k = rscale(r), ox = r.x, oy = originY(r), m = S.doc.m;
    const f = q => { const a = m ? apply(m, q[0], q[1]) : q; return [a[0] * k + ox, a[1] * k + oy]; };
    return SH.mapModel(S.doc.shp, f, (m ? mscale(m) : 1) * k);
  }
  drawShapeHandles(g) {
    const S = this.strokes.get(this.shapeEd.id), M = this.shapeWorld(S);
    if (!M) { this.shapeEd = null; return; }
    const s = this.v.s, W = this.W, acc = pal().accent, r = 7 / s;
    g.lineWidth = 2 / s; g.strokeStyle = acc;
    for (const hd of SH.handles(M)) {
      if (hd.rot) { const c = M.c; g.setLineDash([4 / s, 3 / s]); g.beginPath(); g.moveTo(c[0] * W, c[1] * W); g.lineTo(hd.p[0] * W, hd.p[1] * W); g.stroke(); g.setLineDash([]); }
      g.fillStyle = hd.move ? acc : pal().paper;
      g.beginPath(); g.arc(hd.p[0] * W, hd.p[1] * W, hd.move ? r * 0.7 : r, 0, 7); g.fill(); g.stroke();
      if (hd.rot) { g.beginPath(); g.arc(hd.p[0] * W, hd.p[1] * W, r * 0.45, 0.6, 5.4); g.stroke(); }
    }
  }
  shapeHandleAt(w) {
    if (!this.shapeEd) return null;
    const S = this.strokes.get(this.shapeEd.id), M = this.shapeWorld(S); if (!M) return null;
    const tol = 22 / (this.W * this.v.s); let best = null, bd = tol;
    for (const hd of SH.handles(M)) { const d = Math.hypot(hd.p[0] - w[0], hd.p[1] - w[1]); if (d < bd) { bd = d; best = hd; } }
    return best ? { S, M, hd: best } : null;
  }
  // world model → what the stroke doc stores (its region's own units, no move/resize matrix)
  shapeFields(S, M) {
    const r = regionById(this.regions, S.rg), k = rscale(r), ox = r.x, oy = originY(r);
    const loc = SH.mapModel(M, q => [(q[0] - ox) / k, (q[1] - oy) / k], 1 / k);
    const pr = S.doc.shp && S.doc.shp.pr != null ? S.doc.shp.pr : 0.5;
    const pts = SH.render(loc, pr).map(q => [Math.round(q[0] * 1e5) / 1e5, Math.round(q[1] * 1e5) / 1e5, q[2]]);
    return { d: packPts(pts), shp: SH.packModel(Object.assign(loc, { pr })), m: null };
  }
  shapeDragMove(w) {
    const D = this.shapeDrag; D.w = w;
    if (D.raf) return;
    D.raf = requestAnimationFrame(() => {
      D.raf = 0;
      const M = SH.dragHandle(D.M0, D.hd.id, D.hd.move ? [D.hd.p[0] + D.w[0] - D.w0[0], D.hd.p[1] + D.w[1] - D.w0[1]] : D.w);
      D.after = this.shapeFields(D.S, M);
      this.localPatch(D.S.id, D.after); this.redrawOv();
    });
  }
  shapeDragEnd() {
    const D = this.shapeDrag; this.shapeDrag = null;
    if (D.raf) cancelAnimationFrame(D.raf);
    if (!D.after) return;
    const M = SH.dragHandle(D.M0, D.hd.id, D.hd.move ? [D.hd.p[0] + D.w[0] - D.w0[0], D.hd.p[1] + D.w[1] - D.w0[1]] : D.w);
    D.after = this.shapeFields(D.S, M);
    this.ed.commit('Adjust shape', [{ _id: D.S.id, before: D.before, after: D.after }], this, true);
    this.redrawOv();
  }
  drawLaser(g) {
    const W = this.W, now = performance.now(), pts = this.laser.pts;
    g.lineCap = 'round'; g.lineJoin = 'round';
    for (let i = 1; i < pts.length; i++) {
      const age = now - pts[i][2]; const a = Math.max(0, 1 - age / 900);
      if (a <= 0) continue;
      g.strokeStyle = `rgba(239,68,68,${a})`; g.lineWidth = 4 / this.v.s;
      g.shadowColor = `rgba(239,68,68,${a * 0.8})`; g.shadowBlur = 10;
      g.beginPath(); g.moveTo(pts[i - 1][0] * W, pts[i - 1][1] * W); g.lineTo(pts[i][0] * W, pts[i][1] * W); g.stroke();
    }
    g.shadowBlur = 0;
  }
  // incremental drawing of the stroke being written (SPEC §6.1 — never redraw everything per move)
  liveSeg(S, a, b) {
    if (S.k === 'p' && S.g) {
      const g = this.g.hl; this.view(g);
      g.globalCompositeOperation = hlBlend(); g.strokeStyle = S.g; g.fillStyle = S.g; g.lineCap = 'round'; g.lineJoin = 'round';
      g.lineWidth = S.w * GLOW * this.W * S.ws; g.beginPath();
      if (a === b) { g.arc(a[0] * this.W, a[1] * this.W, g.lineWidth / 2, 0, 7); g.fill(); }
      else { g.moveTo(a[0] * this.W, a[1] * this.W); g.lineTo(b[0] * this.W, b[1] * this.W); g.stroke(); }
      g.globalCompositeOperation = 'source-over';
    }
    if (S.k === 'p' && S.sheet && !S.bk && isDark() && isLightColor(this.curColor)) {
      // outline under light ink on a white slide (dark mode); drawn behind what's already there
      const g = this.g.ink; this.view(g); g.save(); g.globalCompositeOperation = 'destination-over'; g.strokeStyle = g.fillStyle = HALO; g.lineCap = 'round'; g.lineJoin = 'round';
      g.lineWidth = segWidth(S, b[2], this.W) + haloExtra(this.W); g.beginPath();
      if (a === b) { g.arc(a[0] * this.W, a[1] * this.W, g.lineWidth / 2, 0, 7); g.fill(); }
      else { g.moveTo(a[0] * this.W, a[1] * this.W); g.lineTo(b[0] * this.W, b[1] * this.W); g.stroke(); }
      g.restore();
    }
    const targets = S.k === 'h' ? [this.g.hl] : S.k === 'e' ? [this.g.hl, this.g.ink] : [this.g.ink];
    for (const g of targets) {
      this.view(g);
      g.globalCompositeOperation = S.k === 'e' ? 'destination-out' : (S.k === 'h' ? hlBlend() : 'source-over');
      const col = S.k === 'e' ? '#000' : this.curColor; g.strokeStyle = col; g.fillStyle = col;
      g.lineCap = 'round'; g.lineJoin = 'round';
      g.lineWidth = segWidth(S, b[2], this.W);
      g.beginPath();
      if (a === b) { g.arc(a[0] * this.W, a[1] * this.W, g.lineWidth / 2, 0, 7); g.fill(); }
      else { g.moveTo(a[0] * this.W, a[1] * this.W); g.lineTo(b[0] * this.W, b[1] * this.W); g.stroke(); }
      g.globalCompositeOperation = 'source-over';
    }
  }

  // ---------------- input ----------------
  bindInput() {
    const ov = this.ov;
    // Apple Pencil blocks scrolling (palm rejection); two fingers pinch/pan; finger taps
    ov.addEventListener('touchstart', e => this.onTouchStart(e), { passive: false });
    ov.addEventListener('touchmove', e => this.onTouchMove(e), { passive: false });
    ov.addEventListener('touchend', e => this.onTouchEnd(e), { passive: false });
    ov.addEventListener('touchcancel', e => this.onTouchEnd(e), { passive: false });
    ov.addEventListener('gesturestart', e => e.preventDefault());
    ov.addEventListener('pointerdown', e => this.onDown(e));
    ov.addEventListener('pointermove', e => this.onMove(e));
    ov.addEventListener('pointerup', e => this.onUp(e));
    ov.addEventListener('pointercancel', e => this.onCancel(e));
    ov.addEventListener('pointerleave', e => { if (e.pointerType === 'pen') this.ed.penHover(null); });
    ov.addEventListener('wheel', e => this.onWheel(e), { passive: false });
    ov.addEventListener('contextmenu', e => { if (tool().mode === 'lasso' || this.sel) e.preventDefault(); });
    ov.addEventListener('dblclick', e => { if (e.pointerType !== 'touch' && tool().mode !== 'text') this.tryEditItemAt(e); });
  }
  // ---- palm rejection ----
  // A palm is a touch that lands while the Pencil is writing, hovering or has just lifted, or a wide
  // contact patch. Palms never scroll, zoom, swipe, undo, switch tools or draw.
  isPalmTouch(t) { return (t.radiusX || 0) > 24 || (t.radiusY || 0) > 24; }
  onTouchStart(e) {
    for (let i = 0; i < e.touches.length; i++) if (e.touches[i].touchType === 'stylus') { e.preventDefault(); return; }
    if (this.palm || this.ed.penRecent() || [...e.changedTouches].some(t => this.isPalmTouch(t))) {
      this.palm = true; this.mt = null; this.ft = null; this.lastTap = null; this.pinch = null; this.swipeCancel();
      if (e.cancelable) e.preventDefault();
      return;
    }
    // multi-finger tap tracking (two-finger tap = undo, three = redo)
    if (!this.mt) this.mt = { t0: Date.now(), max: 0, moved: 0, start: new Map() };
    else if (Date.now() - this.mt.t0 > 160) this.mt.late = true;
    for (const t of e.changedTouches) this.mt.start.set(t.identifier, [t.clientX, t.clientY]);
    this.mt.max = Math.max(this.mt.max, e.touches.length);
    this.tapStart(e);
    if (e.touches.length >= 2) {
      this.ft = null; this.swipeCancel();
      if (e.cancelable) e.preventDefault();
      if (this.cur && this.cur.pts.length < 6) { this.cur = null; this.redrawInk(); }
      this.lasso = null; if (this.clipSel) { this.clipSel = null; this.redrawOv(); }
      if (e.touches.length === 2) {
        const m = mid(e.touches);
        this.pinch = { d: dist(e.touches), m, s: this.v.s, w: this.toWorld(m[0], m[1]), live: false };
      }
      return;
    }
    if (tool().finger && e.cancelable) e.preventDefault();
  }
  onTouchMove(e) {
    if (this.palm || this.ed.penDown) { if (e.cancelable) e.preventDefault(); return; }
    if (this.mt) for (const t of e.changedTouches) { const s = this.mt.start.get(t.identifier); if (s) this.mt.moved = Math.max(this.mt.moved, Math.hypot(t.clientX - s[0], t.clientY - s[1])); }
    this.tapMove(e);
    if (this.pinch && e.touches.length === 2) {
      if (e.cancelable) e.preventDefault();
      const m = mid(e.touches), d = dist(e.touches), r = this.surf.getBoundingClientRect();
      if (!this.pinch.live && Math.abs(d - this.pinch.d) < 8 && Math.hypot(m[0] - this.pinch.m[0], m[1] - this.pinch.m[1]) < 8) return;
      this.pinch.live = true;
      const v = this.v;
      v.s = clamp(this.pinch.s * d / this.pinch.d, 1, 5);
      v.ox = this.pinch.w[0] - (m[0] - r.left) / (this.W * v.s);
      v.oy = this.pinch.w[1] - (m[1] - r.top) / (this.W * v.s);
      this.clampView(); this.ed.zoomChanged(this);
      this.reqAll();
      return;
    }
    if ((this.cur || this.lasso || this.drag || this.sweep || tool().finger || (this.sw && this.sw.active)) && e.cancelable) e.preventDefault();
  }
  onTouchEnd(e) {
    if (this.palm) { if (e.touches.length === 0) this.palm = false; if (e.cancelable) e.preventDefault(); return; }
    if (this.pinch && e.touches.length < 2) { const was = this.pinch.live; this.pinch = null; if (was) this.redraw(); }
    if (e.touches.length === 0 && this.mt) {
      const m = this.mt; this.mt = null;
      if (setting('twoFingerUndo') && !m.late && Date.now() - m.t0 < 320 && m.moved < 12 && !this.ed.penRecent(1500)) {
        if (m.max === 2) { this.ed.undo(); this.ed.toast('Undo'); this.lastTap = null; this.ft = null; return; }
        if (m.max === 3) { this.ed.redo(); this.ed.toast('Redo'); this.lastTap = null; this.ft = null; return; }
      }
    }
    this.tapEnd(e);
  }
  // quick finger double-tap toggles pen ↔ eraser (SPEC §4)
  tapStart(e) { if (e.touches.length === 1) { const t = e.touches[0]; this.ft = { t0: Date.now(), x: t.clientX, y: t.clientY, id: t.identifier, moved: 0, n: this.list.length }; } else this.ft = null; }
  tapMove(e) { if (!this.ft) return; for (const t of e.changedTouches) if (t.identifier === this.ft.id) this.ft.moved = Math.max(this.ft.moved, Math.hypot(t.clientX - this.ft.x, t.clientY - this.ft.y)); }
  tapEnd(e) {
    if (!this.ft || e.touches.length > 0) { if (e.touches.length === 0) this.ft = null; return; }
    const now = Date.now(), me = this.ft; this.ft = null;
    const isTap = now - me.t0 < 280 && me.moved < 14 && !this.ed.penRecent(1500);
    if (!isTap) { this.lastTap = null; return; }
    const lt = this.lastTap;
    if (lt && now - lt.t < 380 && Math.hypot(me.x - lt.x, me.y - lt.y) < 45) {
      // with finger drawing on, remove the 1–2 dots the taps drew
      if (tool().finger) this.ed.dropRecentDots(this, lt.n);
      this.lastTap = null;
      const m = toggleEraser();
      this.ed.toast(MODE_LABEL[m]);
    } else this.lastTap = { t: now, x: me.x, y: me.y, n: me.n };
  }

  onWheel(e) {
    if (!e.ctrlKey && this.v.s === 1) return;
    e.preventDefault();
    if (e.ctrlKey) this.zoomAt(this.v.s * Math.exp(-e.deltaY / 200), e.clientX, e.clientY);
    else { this.v.ox += e.deltaX / (this.W * this.v.s); this.v.oy += e.deltaY / (this.W * this.v.s); this.clampView(); this.reqAll(); }
  }
  zoomAt(ns, cx, cy) {
    const w = this.toWorld(cx, cy), r = this.surf.getBoundingClientRect(), v = this.v;
    v.s = clamp(ns, 1, 5);
    v.ox = w[0] - (cx - r.left) / (this.W * v.s); v.oy = w[1] - (cy - r.top) / (this.W * v.s);
    this.clampView(); this.ed.zoomChanged(this); this.redraw();
  }
  zoomCenter(ns) {
    const r = this.surf.getBoundingClientRect();
    const cy = r.top + Math.min(r.height, window.innerHeight - Math.max(0, r.top)) / 2 + Math.max(0, -r.top);
    this.zoomAt(ns, r.left + r.width / 2, Math.min(cy, r.bottom));
  }
  resetZoom() { this.v = { s: 1, ox: 0, oy: 0 }; this.ed.zoomChanged(this); this.redraw(); }
  reqAll() { if (!this.raf) this.raf = requestAnimationFrame(() => { this.raf = 0; this.redraw(); }); }

  pt(e) {
    const w = this.toWorld(e.clientX, e.clientY);
    const p = e.pointerType === 'pen' ? this.pressure(e.pressure) : 0.5;
    return [Math.round(w[0] * 1e5) / 1e5, Math.round(w[1] * 1e5) / 1e5, Math.round(p * 100) / 100];
  }

  // Apple Pencil pressure: a sensitivity curve (Settings → Pressure) plus light smoothing, so lines
  // don't flicker in width. The very first reading of a stroke is often 0, which counts as a light touch.
  pressure(raw) {
    const g = { light: 0.6, medium: 0.85, firm: 1.25 }[setting('pressure')] || 0.85;
    const v = Math.pow(Math.min(1, Math.max(0.02, raw || 0.35)), g);
    this.pPrev = this.pPrev == null ? v : this.pPrev + (v - this.pPrev) * 0.45;
    return this.pPrev;
  }
  onDown(e) {
    if (e.button === 2) return;
    this.pPrev = null;
    this.ed.penHover(null);
    if (this.ed.gapArm === this) { e.preventDefault(); this.ed.placeGap(this, this.toWorld(e.clientX, e.clientY)[1]); return; }
    const T = tool();
    if (e.pointerType === 'pen') this.ed.penStart();
    // finger drawing on: still never draw with a palm or right after the Pencil
    if (e.pointerType === 'touch' && T.finger && (this.palm || this.ed.penRecent() || (e.width || 0) > 48 || (e.height || 0) > 48)) { e.preventDefault(); return; }
    if (e.pointerType === 'touch' && (!T.finger || this.pinch)) {
      // one finger: scroll (browser) — but watch for a sideways swipe to delete a slide
      if (!this.pinch) this.swipeStart(e);
      return;
    }
    if (this.editing) { this.commitEditor(); }
    e.preventDefault();
    this.ed.activate(this);
    try { this.ov.setPointerCapture(e.pointerId); } catch (x) { /* ignore */ }
    this.pointerType = e.pointerType;
    const w = this.toWorld(e.clientX, e.clientY);
    const mode = T.mode;
    if (this.shapeEd && mode !== 'eraser' && mode !== 'serase') {
      const hit = this.shapeHandleAt(w);
      if (hit) {
        const d = hit.S.doc;
        this.shapeDrag = { S: hit.S, M0: hit.M, hd: hit.hd, w0: w, w, before: { d: d.d, shp: d.shp, m: d.m || null } };
        return;
      }
    }
    if (this.shapeEd) { this.shapeEd = null; this.redrawOv(); }
    if (this.sel && mode !== 'lasso' && !this.inSelHandle(w) && !this.inSel(w)) this.clearSel();
    if (this.sel && (this.inSelHandle(w) || this.inSel(w)) && (mode === 'lasso' || true)) {
      if (this.inSelHandle(w)) return this.startDrag(w, 'scale');
      if (mode === 'lasso' || this.selFromLasso) return this.startDrag(w, 'move');
    }
    if (mode === 'clip') { if (this.sel) this.clearSel(); this.clipSel = { shape: tool().clipShape === 'free' ? 'free' : 'box', a: w, b: w, pts: [w] }; return; }
    if (mode === 'lasso') { if (this.sel) this.clearSel(); this.lasso = [w]; this.lassoT = performance.now(); return; }
    if (mode === 'serase') { this.sweep = []; this.sweepHidden = new Set(); this.sweepAt(w); return; }
    if (mode === 'text') { this.textAt(w); return; }
    if (mode === 'laser') { this.laser = { pts: [[w[0], w[1], performance.now()]], down: true }; this.animLaser(); return; }
    const R0 = regionAt(this.regions, w[0], w[1]), rg = R0.id, s = this.v.s, W = this.W;
    let S;
    if (mode === 'hl') {
      const c = T.color && T.color[0] === '#' ? T.color : (T.color || 'ink');
      S = { k: 'h', w: 14 * (T.hlWidth || 1) / s / W, c, ws: 1, pts: [this.pt(e)], rg };
    } else if (mode === 'eraser') {
      S = { k: 'e', w: 22 / s / W, ws: 1, pts: [this.pt(e)], rg };
    } else {
      const base = (e.pointerType === 'pen' ? 2.2 : 2.4) * (T.width || 1);
      S = { k: 'p', st: T.style || 'fountain', w: base / s / W, ws: 1, pts: [this.pt(e)], rg };
      if (mode === 'glow') S.g = T.glowC || '#FFE45C';
      S.sheet = R0.kind === 'slide' || R0.kind === 'doc';
      const c = T.color && T.color[0] === '#' ? T.color : PEN[T.color];
      if (c) S.c = c;
      else if (S.sheet && this.darkUnder(w)) S.bk = 1;
    }
    this.cur = S;
    this.curColor = S.k === 'e' ? '#000' : strokeColor({ k: S.k, c: S.c, sheet: S.sheet, bk: S.bk });
    this.liveSeg(S, S.pts[0], S.pts[0]);
    this.holdArm(e);
  }
  onMove(e) {
    if (e.pointerType === 'pen') this.ed.penAt = Date.now();
    if (e.pointerType === 'touch' && this.sw) { this.swipeMove(e); if (!this.cur) return; }
    if (this.pinch) { if (this.cur) { this.cur = null; this.redrawInk(); } return; }
    if (e.pointerType === 'pen' && !e.buttons && !this.cur) { this.ed.penHover(e, this); return; }   // Apple Pencil hovering
    if (this.shapeDrag) { e.preventDefault(); this.shapeDragMove(this.toWorld(e.clientX, e.clientY)); return; }
    if (!(this.cur || this.clipSel || this.lasso || this.drag || this.sweep || (this.laser && this.laser.down))) return;
    e.preventDefault();
    if (this.clipSel) {
      const C = this.clipSel, w = this.toWorld(e.clientX, e.clientY); C.b = w;
      if (C.shape === 'free') { const l = C.pts[C.pts.length - 1]; if (Math.abs(w[0] - l[0]) + Math.abs(w[1] - l[1]) > 2 / (this.W * this.v.s)) C.pts.push(w); }
      this.redrawOv(); return;
    }
    let list = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
    if (!list || !list.length) list = [e];
    if (this.drag) { const w = this.toWorld(e.clientX, e.clientY); this.dragMove(w); return; }
    if (this.laser && this.laser.down) { for (const ev of list) { const q = this.toWorld(ev.clientX, ev.clientY); this.laser.pts.push([q[0], q[1], performance.now()]); } return; }
    if (this.lasso) {
      const g = this.g.ov, s = this.v.s, W = this.W; this.view(g);
      g.globalCompositeOperation = 'source-over'; g.setLineDash([6 / s, 5 / s]); g.lineWidth = 1.5 / s; g.strokeStyle = pal().accent; g.beginPath();
      const last = this.lasso[this.lasso.length - 1]; g.moveTo(last[0] * W, last[1] * W); const minD = 2 / (W * s);
      for (const ev of list) { const q = this.toWorld(ev.clientX, ev.clientY), l = this.lasso[this.lasso.length - 1]; if (Math.abs(q[0] - l[0]) + Math.abs(q[1] - l[1]) < minD) continue; this.lasso.push(q); g.lineTo(q[0] * W, q[1] * W); }
      g.stroke(); g.setLineDash([]); return;
    }
    if (this.sweep) { for (const ev of list) this.sweepAt(this.toWorld(ev.clientX, ev.clientY)); return; }
    const S = this.cur;
    if (S.locked) { if (S.shape) this.holdAdjust(S, this.toWorld(e.clientX, e.clientY)); return; }
    for (const ev of list) { const q = this.pt(ev), a = S.pts[S.pts.length - 1]; this.liveSeg(S, a, q); S.pts.push(q); }
    this.holdMove(e);
  }
  onUp(e) {
    if (e.pointerType === 'pen') this.ed.penEnd();
    if (e.pointerType === 'touch' && this.sw) { this.swipeEnd(e); if (!this.cur && !this.drag) return; }
    this.end();
  }
  onCancel(e) {
    if (e.pointerType === 'pen') this.ed.penEnd();
    if (e.pointerType === 'touch' && this.sw) { this.swipeCancel(); }
    this.end();
  }

  // ---- draw-and-hold → clean shape ----
  holdArm(e) { this.hold = { x: e.clientX, y: e.clientY }; this.holdTimer(); }
  holdMove(e) { if (!this.hold) return; if (Math.hypot(e.clientX - this.hold.x, e.clientY - this.hold.y) > 4) { this.hold.x = e.clientX; this.hold.y = e.clientY; this.holdTimer(); } }
  holdTimer() {
    clearTimeout(this.holdT);
    if (!setting('holdShape')) return;
    this.holdT = setTimeout(() => {
      const S = this.cur; if (!S || S.k === 'e' || S.locked || S.pts.length < 6) return;
      const m = SH.recognize(S.pts);
      if (!m) return;
      let pr = 0; for (const q of S.pts) pr += q[2] == null ? 0.5 : q[2]; pr = Math.round(pr / S.pts.length * 100) / 100;
      const last = S.pts[S.pts.length - 1];
      S.shape0 = m; S.shape = m; S.shapePr = pr; S.holdP0 = [last[0], last[1]];
      S.pts = SH.render(m, pr); S.locked = true;
      this.drawHeldShape(S);
      this.ed.toast(SH.shapeName(m) + ' · keep holding and move to adjust', 1400);
    }, 520);
  }
  drawHeldShape(S) {
    this.redrawInk();
    // the cleaned shape on top as the live preview
    const tmp = { k: S.k, st: S.st, g: S.g, w: S.w, ws: 1, c: S.c, sheet: S.sheet, bk: S.bk, world: S.pts };
    if (S.g) { drawStroke(this.g.hl, glowOf(tmp), this.W); this.g.hl.globalCompositeOperation = 'source-over'; }
    drawStroke(S.k === 'h' ? this.g.hl : this.g.ink, tmp, this.W, this.curColor);
    this.g.hl.globalCompositeOperation = 'source-over'; this.g.ink.globalCompositeOperation = 'source-over';
  }
  // pen still down after the snap: moving it reshapes the shape
  holdAdjust(S, w) {
    S.holdW = w;
    if (S.holdRaf) return;
    S.holdRaf = requestAnimationFrame(() => {
      S.holdRaf = 0; if (this.cur !== S) return;
      S.shape = SH.holdDrag(S.shape0, S.holdP0, S.holdW);
      S.pts = SH.render(S.shape, S.shapePr);
      this.drawHeldShape(S);
    });
  }

  end() {
    clearTimeout(this.holdT); this.hold = null;
    if (this.shapeDrag) { this.shapeDragEnd(); return; }
    if (this.drag) { this.dragEnd(); return; }
    if (this.laser && this.laser.down) { this.laser.down = false; return; }
    if (this.clipSel) { this.clipEnd(); return; }
    if (this.lasso) { this.lassoEnd(); return; }
    if (this.sweep) {
      const ids = this.sweep; this.sweep = null;
      if (ids.length) {
        for (const id of ids) { const S = this.strokes.get(id); if (S) { S.del = true; S.doc = Object.assign({}, S.doc, { del: true }); } }
        this.ed.commit('Erase', ids.map(id => ({ _id: id, before: { del: false }, after: { del: true } })), this, true);
      }
      this.sweepHidden = null; this.req();
      this.flushPending();
      return;
    }
    const S = this.cur; if (!S) return;
    this.cur = null;
    this.saveStroke(S);
    this.flushPending();
  }
  async saveStroke(S) {
    const r = regionById(this.regions, S.rg), k = rscale(r);
    const local = S.pts.map(q => [Math.round((q[0] - r.x) / k * 1e5) / 1e5, Math.round((q[1] - originY(r)) / k * 1e5) / 1e5, q[2]]);
    const doc = { _id: strokeId(this.id), pg: this.id, rg: S.rg, k: S.k, w: Math.round(S.w / k * 1e7) / 1e7, d: packPts(local), t: Date.now(), del: false };
    if (S.c) doc.c = S.c;
    if (S.bk) doc.bk = 1;
    if (S.k === 'p' && S.st && S.st !== 'fountain') doc.st = S.st;
    if (S.k === 'p' && S.g) doc.g = S.g;
    if (S.shape) {
      if (S.holdRaf) cancelAnimationFrame(S.holdRaf);
      const loc = SH.mapModel(S.shape, q => [(q[0] - r.x) / k, (q[1] - originY(r)) / k], 1 / k);
      doc.shp = SH.packModel(Object.assign(loc, { pr: S.shapePr }));
      doc.d = packPts(SH.render(loc, S.shapePr).map(q => [Math.round(q[0] * 1e5) / 1e5, Math.round(q[1] * 1e5) / 1e5, q[2]]));
    }
    const BS = this.addStrokeDoc(doc);
    if (S.shape) { this.shapeEd = { id: doc._id }; this.redrawOv(); }
    // the incremental drawing used per-segment paths; a full stroke redraw is not needed (SPEC §6)
    if (S.locked) this.req();
    this.ed.commit(S.k === 'e' ? 'Erase' : 'Stroke', [{ _id: doc._id, before: { del: true }, after: { del: false }, create: doc }], this, false);
    this.maybeAutoExtend(BS);
  }
  maybeAutoExtend(S) {
    if (!setting('autoExtend') || S.k === 'e') return;
    const p = this.page, b = S.box, near = 70 / this.W;
    if (p.doc && S.rg && S.rg.startsWith('gap~')) {
      // writing near the bottom of an inserted space makes it bigger, like a notes page
      const r = regionById(this.regions, S.rg);
      if (r && r.kind === 'gap' && b[3] > r.y + r.h - near) this.ed.setPageFields(this, { gaps: (p.gaps || []).map(g => g.id === r.gap ? Object.assign({}, g, { h: r4(g.h + 0.2) }) : g) }, 'Extend space');
      return;
    }
    if (p.slide) {
      const pad = regionById(this.regions, 'pad');
      if (S.rg === 'pad' && pad.kind === 'pad' && b[3] > pad.y + pad.h - near) this.ed.setPageFields(this, { padH: Math.round((pad.h + 0.22) * 1e4) / 1e4 }, 'Extend notes');
    } else if (!p.doc && (!p.size || p.size === 'stretch')) {
      if (b[3] > this.hN - near) this.ed.setPageFields(this, { hN: Math.round((this.hN + 0.35) * 1e4) / 1e4 }, 'Extend page');
    }
  }

  // ---- stroke eraser: remove any stroke the tip passes near (SPEC §2) ----
  sweepAt(w) {
    const r = 9 / (this.W * this.v.s); let hit = false;
    for (let i = this.list.length - 1; i >= 0; i--) {
      const S = this.list[i]; if (S.del || S.k === 'e' || this.sweepHidden.has(S.id)) continue;
      if (!boxHit(S.box, w[0], w[1], r)) continue;
      const p = S.world, half = (S.w * S.ws) / 2;
      let near = false;
      if (p.length === 1) near = Math.hypot(w[0] - p[0][0], w[1] - p[0][1]) < r + S.w;
      for (let k = 1; k < p.length && !near; k++) if (dseg(w[0], w[1], p[k - 1], p[k]) < r + half) near = true;
      if (near) { this.sweep.push(S.id); this.sweepHidden.add(S.id); hit = true; }
    }
    if (hit) this.req();
  }

  // ---- lasso (SPEC §2: ≥60% of ≤40 sampled points inside; bbox first) ----
  lassoEnd() {
    const P = this.lasso; this.lasso = null;
    if (P.length <= 3) {
      // a tap: if it's on a shape, show its handles so you can adjust it
      const w = P[0], tol = 14 / (this.W * this.v.s);
      for (let i = this.list.length - 1; i >= 0; i--) {
        const S = this.list[i]; if (S.del || !S.doc.shp || !boxHit(S.box, w[0], w[1], tol)) continue;
        const pts = S.world; let near = false;
        for (let j = 1; j < pts.length && !near; j++) if (dseg(w[0], w[1], pts[j - 1], pts[j]) < tol) near = true;
        if (near) { this.sel = null; this.shapeEd = { id: S.id }; this.redrawOv(); this.ed.showSelMenu(this); return; }
      }
    }
    const ids = new Set(), items = new Set();
    if (P.length > 3) {
      const lb = bboxOf(P);
      for (const S of this.list) {
        if (S.del || !boxesOverlap(S.box, lb)) continue;
        const pts = S.world; let n = 0, m = 0; const step = Math.max(1, Math.floor(pts.length / 40));
        for (let k = 0; k < pts.length; k += step) { const q = pts[k]; m++; if (q[0] >= lb[0] && q[0] <= lb[2] && q[1] >= lb[1] && q[1] <= lb[3] && inPoly(q[0], q[1], P)) n++; }
        if (n > 0 && n >= 0.6 * m) ids.add(S.id);
      }
      for (const it of this.itemList) {
        if (it.del) continue;
        const B = itemBox(it, this.regions);
        const cx = B.x + B.w / 2, cy = B.y + B.h / 2;
        if (inPoly(cx, cy, P)) items.add(it._id);
      }
    }
    this.sel = (ids.size || items.size) ? { ids, items } : null;
    this.selFromLasso = !!this.sel;
    this.redrawOv();
    this.ed.showSelMenu(this);
  }
  // ---- Clip tool: copy part of the page (a file, a slide, your writing) as a picture you can move ----
  clipBox() {
    const C = this.clipSel;
    const b = C.shape === 'free' ? bboxOf(C.pts) : [Math.min(C.a[0], C.b[0]), Math.min(C.a[1], C.b[1]), Math.max(C.a[0], C.b[0]), Math.max(C.a[1], C.b[1])];
    return [clamp(b[0], 0, 1), clamp(b[1], 0, this.hN), clamp(b[2], 0, 1), clamp(b[3], 0, this.hN)];
  }
  async clipEnd() {
    const C = this.clipSel, B = this.clipBox(); this.clipSel = null; this.redrawOv();
    const minS = 14 / (this.W * this.v.s);
    if (B[2] - B[0] < minS || B[3] - B[1] < minS || (C.shape === 'free' && C.pts.length < 4)) return;
    try {
      // sharp copy: about 2.5 screen pixels per page pixel, kept under 4000 px on the long side
      const px = Math.min(2600, 4000 / Math.max(B[2] - B[0], B[3] - B[1]));
      const strokes = [...this.strokes.values()].filter(S => !S.del).map(S => S.doc);
      const items = this.itemList.filter(i => !i.del);
      let cv = document.createElement('canvas');
      withTheme(false, () => renderPageTo(cv, this.page, strokes, items, px, this.ed.images, { crop: B }));
      if (C.shape === 'free') {
        const m = document.createElement('canvas'); m.width = cv.width; m.height = cv.height;
        const g = m.getContext('2d'); g.beginPath();
        C.pts.forEach((q, k) => g[k ? 'lineTo' : 'moveTo']((q[0] - B[0]) * px, (q[1] - B[1]) * px)); g.closePath(); g.clip();
        g.drawImage(cv, 0, 0); cv = m;
      }
      const blob = await new Promise(res => cv.toBlob(res, 'image/png'));
      const info = await putBlob(blob);
      this.ed.images.set('img:' + info.ch.join(','), cv);
      // the copy appears just next to the original, selected, ready to drag (or copy to another page)
      const off = 0.025, x = Math.min(1 - (B[2] - B[0]), B[0] + off), y = B[1] + off;
      const r = regionAt(this.regions, x + (B[2] - B[0]) / 2, y + (B[3] - B[1]) / 2) || this.regions[0], k = rscale(r);
      const doc = { _id: itemId(this.id), pg: this.id, rg: r.id, kind: 'image', x: r4((x - r.x) / k), y: r4((y - originY(r)) / k), w: r4((B[2] - B[0]) / k), h: r4((B[3] - B[1]) / k), img: { ch: info.ch, mime: 'image/png', iw: cv.width, ih: cv.height }, t: Date.now(), del: false };
      this.addItemDoc(doc); this.sortItems();
      this.ed.commit('Clip', [{ _id: doc._id, before: { del: true }, after: { del: false }, create: doc }], this, false);
      this.reqBg();
      this.selectIds([], [doc._id]);
      this.ed.toast('Copied: drag it where you want it', 1400);
    } catch (e) { console.error(e); this.ed.toast('Could not copy that part'); }
  }
  selectIds(ids, items = []) {
    this.sel = { ids: new Set(ids), items: new Set(items) }; this.selFromLasso = true;
    this.redrawOv(); this.ed.showSelMenu(this);
  }
  selBox() {
    let b = null;
    for (const id of this.sel.ids) { const S = this.strokes.get(id); if (S && !S.del) b = unionBox(b, S.box); }
    for (const id of this.sel.items) { const it = this.items.get(id); if (it && !it.del) { const B = itemBox(it, this.regions); b = unionBox(b, [B.x, B.y, B.x + B.w, B.y + B.h]); } }
    return b || [0, 0, 0, 0];
  }
  inSel(w) { if (!this.sel) return false; return boxHit(this.selBox(), w[0], w[1], 14 / (this.W * this.v.s)); }
  inSelHandle(w) {
    if (!this.sel) return false;
    const b = this.selBox(), pad = 8 / (this.W * this.v.s);
    return Math.hypot(w[0] - (b[2] + pad), w[1] - (b[3] + pad)) < 18 / (this.W * this.v.s);
  }
  clearSel() { if (!this.sel) return; this.sel = null; this.selFromLasso = false; this.redrawOv(); this.ed.hideSelMenu(this); }

  // ---- dragging a selection: two offscreen bitmaps per layer, blit with offset (SPEC §6.7) ----
  layer() { const c = document.createElement('canvas'); c.width = this.ink.width; c.height = this.ink.height; const g = c.getContext('2d'); this.view(g); return [c, g]; }
  startDrag(w, mode) {
    const b = this.selBox(), pad = 8 / (this.W * this.v.s);
    this.drag = { mode, w0: w, dx: 0, dy: 0, s: 1, ax: b[0] - pad, ay: b[1] - pad, box: b };
    this.ed.hideSelMenu(this, true);
    if (mode === 'move') {
      try {
        const A = this.layer(), B = this.layer(), C = this.layer(), D = this.layer();
        const only = this.sel.ids;
        drawInk(A[1], B[1], this.list, this.W, { skip: only });
        drawInk(C[1], D[1], this.list, this.W, { only });
        this.drag.layers = { hlBase: A[0], inkBase: B[0], hlSel: C[0], inkSel: D[0] };
      } catch (x) { this.drag.layers = null; }
    }
  }
  dragMove(w) {
    const d = this.drag;
    if (d.mode === 'move') { d.dx = w[0] - d.w0[0]; d.dy = w[1] - d.w0[1]; }
    else {
      const b = d.box, ow = Math.max(1e-4, b[2] - d.ax), nw = Math.max(0.01, w[0] - d.ax);
      const oh = Math.max(1e-4, b[3] - d.ay), nh = Math.max(0.01, w[1] - d.ay);
      d.s = clamp(Math.max(nw / ow, nh / oh), 0.15, 8);
    }
    if (d.layers && d.mode === 'move') this.req();
    else { this.redrawInkWithTransform(); }
    if (this.sel.items.size) this.redrawBg({ ids: this.sel.items, dx: d.dx, dy: d.dy, s: d.s, ax: d.ax, ay: d.ay });
  }
  dragFrame() {
    const d = this.drag, L = d.layers, ox = d.dx * this.W * this.v.s * this.dpr, oy = d.dy * this.W * this.v.s * this.dpr;
    for (const [g, base, sel] of [[this.g.hl, L.hlBase, L.hlSel], [this.g.ink, L.inkBase, L.inkSel]]) {
      g.setTransform(1, 0, 0, 1, 0, 0); g.globalCompositeOperation = 'source-over'; g.clearRect(0, 0, this.ink.width, this.ink.height);
      g.drawImage(base, 0, 0); g.drawImage(sel, ox, oy);
    }
    this.drawDragBox();
  }
  redrawInkWithTransform() {
    // scaling: redraw the selected strokes with a temporary transform (cheap enough while resizing)
    const d = this.drag, { hl, ink } = this.g;
    for (const g of [hl, ink]) { g.setTransform(1, 0, 0, 1, 0, 0); g.globalCompositeOperation = 'source-over'; g.clearRect(0, 0, this.ink.width, this.ink.height); this.view(g); }
    const tmp = [];
    for (const S of this.list) {
      if (S.del) continue;
      if (this.sel.ids.has(S.id)) {
        const w = S.world.map(q => [d.ax + (q[0] - d.ax) * d.s + d.dx, d.ay + (q[1] - d.ay) * d.s + d.dy, q[2]]);
        tmp.push(Object.assign({}, S, { world: w, ws: S.ws * d.s }));
      } else tmp.push(S);
    }
    drawInk(hl, ink, tmp, this.W);
    this.drawDragBox();
  }
  drawDragBox() {
    const d = this.drag, g = this.g.ov, s = this.v.s, W = this.W, b = d.box, pad = 8 / (W * s);
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, this.ov.width, this.ov.height); this.view(g);
    const x0 = d.ax + d.dx, y0 = d.ay + d.dy, w = (b[2] + pad - d.ax) * d.s, hh = (b[3] + pad - d.ay) * d.s;
    g.setLineDash([6 / s, 4 / s]); g.lineWidth = 1.5 / s; g.strokeStyle = pal().accent;
    g.strokeRect(x0 * W, y0 * W, w * W, hh * W); g.setLineDash([]);
  }
  dragEnd() {
    const d = this.drag; this.drag = null;
    const moved = d.mode === 'move' ? (d.dx || d.dy) : Math.abs(d.s - 1) > 1e-3;
    if (moved) {
      const changes = [];
      for (const id of this.sel.ids) {
        const S = this.strokes.get(id); if (!S) continue;
        const r = regionById(this.regions, S.rg), k = rscale(r);
        const M = mul(translate(d.dx / k, d.dy / k), mul(scaleAbout(d.s, d.s, (d.ax - r.x) / k, (d.ay - originY(r)) / k), S.doc.m || I));
        const nm = isIdentity(M) ? null : roundM(M);
        changes.push({ _id: id, before: { m: S.doc.m || null }, after: { m: nm } });
      }
      for (const id of this.sel.items) {
        const it = this.items.get(id); if (!it) continue;
        const r = regionById(this.regions, it.rg), k = rscale(r);
        const ax = (d.ax - r.x) / k, ay = (d.ay - originY(r)) / k;
        const after = { x: r4(ax + (it.x - ax) * d.s + d.dx / k), y: r4(ay + (it.y - ay) * d.s + d.dy / k), w: r4(it.w * d.s), h: r4((it.h || 0.05) * d.s) };
        if (it.kind === 'text') after.fs = r4((it.fs || 0.022) * d.s);
        const before = { x: it.x, y: it.y, w: it.w, h: it.h }; if (it.kind === 'text') before.fs = it.fs;
        changes.push({ _id: id, before, after });
      }
      this.ed.commit(d.mode === 'move' ? 'Move' : 'Resize', changes, this, true);
    }
    this.redraw();
    this.ed.showSelMenu(this);
  }

  // ---- selection actions ----
  selChanges(fn) {
    const changes = [];
    for (const id of this.sel.ids) { const S = this.strokes.get(id); if (S) { const c = fn(S, false); if (c) changes.push(Object.assign({ _id: id }, c)); } }
    for (const id of this.sel.items) { const it = this.items.get(id); if (it) { const c = fn(it, true); if (c) changes.push(Object.assign({ _id: id }, c)); } }
    return changes;
  }
  deleteSel() {
    if (!this.sel) return;
    const ch = this.selChanges(() => ({ before: { del: false }, after: { del: true } }));
    this.clearSel();
    this.ed.commit('Delete', ch, this, true);
  }
  recolorSel(colorKey) {
    if (!this.sel) return;
    const ch = this.selChanges((x, isItem) => {
      if (isItem) { if (x.kind !== 'text') return null; const nc = PEN[colorKey] || (colorKey && colorKey[0] === '#' ? colorKey : null); return { before: { color: x.color || null }, after: { color: nc } }; }
      if (x.k === 'e') return null;
      if (x.k === 'h') { return { before: { c: x.doc.c || null }, after: { c: colorKey && colorKey[0] === '#' ? colorKey : (colorKey || 'ink') } }; }
      const nc = colorKey && colorKey[0] === '#' ? colorKey : PEN[colorKey];
      return { before: { c: x.doc.c || null }, after: { c: nc || null } };
    });
    this.ed.commit('Recolor', ch, this, true);
    this.redrawOv();
  }
  anchorSel(target) {
    if (!this.sel) return 0;
    const T = regionById(this.regions, target);
    const ch = this.selChanges((x, isItem) => {
      const rgId = isItem ? x.rg : x.rg; if (rgId === target) return null;
      const R = regionById(this.regions, rgId), kR = rscale(R), kT = rscale(T), f = kR / kT;
      const dx = (R.x - T.x) / kT, dy = (originY(R) - originY(T)) / kT;
      if (isItem) {
        const after = { rg: target, x: r4(dx + x.x * f), y: r4(dy + x.y * f), w: r4(x.w * f), h: r4((x.h || 0.05) * f) };
        const before = { rg: x.rg, x: x.x, y: x.y, w: x.w, h: x.h };
        if (x.kind === 'text') { after.fs = r4((x.fs || 0.022) * f); before.fs = x.fs; }
        return { before, after };
      }
      const M = mul(translate(dx, dy), mul([f, 0, 0, f, 0, 0], x.doc.m || I));
      return { before: { rg: x.rg, m: x.doc.m || null }, after: { rg: target, m: isIdentity(M) ? null : roundM(M) } };
    });
    this.ed.commit(target === 'pad' ? 'Anchor to notes' : 'Anchor to slide', ch, this, true);
    return ch.length;
  }
  copySel() {
    if (!this.sel) return null;
    const b = this.selBox();
    const strokes = [], items = [];
    for (const id of this.sel.ids) {
      const S = this.strokes.get(id); if (!S || S.del) continue;
      strokes.push({ k: S.k, w: S.w * S.ws, c: S.doc.c, st: S.doc.st, g: S.doc.g, d: packPts(S.world.map(q => [q[0] - b[0], q[1] - b[1], q[2]])) });
    }
    for (const id of this.sel.items) {
      const it = this.items.get(id); if (!it || it.del) continue;
      const B = itemBox(it, this.regions);
      const o = {}; for (const k in it) if (k[0] !== '_' && k !== 'hv' && k !== 'pg' && k !== 'rg') o[k] = it[k];
      o.x = B.x - b[0]; o.y = B.y - b[1]; o.w = B.w; o.h = B.h; if (it.kind === 'text') o.fs = B.fs; items.push(o);
    }
    return { strokes, items, w: b[2] - b[0], h: b[3] - b[1] };
  }
  // paste clipboard content with its top-left at world (x, y)
  async paste(clip, x, y) {
    const creates = [], newIds = [], newItems = [];
    const now = Date.now();
    clip.strokes.forEach((s, i) => {
      const r = regionAt(this.regions, x + 0.001, y + 0.001), k = rscale(r);
      const pts = unpackPtsShift(s.d, x - r.x, y - originY(r)).map(q => [Math.round(q[0] / k * 1e5) / 1e5, Math.round(q[1] / k * 1e5) / 1e5, q[2]]);
      const doc = { _id: strokeId(this.id), pg: this.id, rg: r.id, k: s.k, w: s.w / k, d: packPts(pts), t: now + i, del: false };
      if (s.c) doc.c = s.c;
      if (s.st) doc.st = s.st;
      if (s.g) doc.g = s.g;
      // default ink pasted onto a dark slide turns white, like ink written there
      if (!s.c && s.k === 'p' && (r.kind === 'slide' || r.kind === 'doc') && this.darkUnder([x + 0.001, y + 0.001])) doc.bk = 1;
      this.addStrokeDoc(doc); creates.push({ _id: doc._id, before: { del: true }, after: { del: false }, create: doc }); newIds.push(doc._id);
    });
    clip.items.forEach((it, i) => {
      const r = regionAt(this.regions, x + it.x, y + it.y), k = rscale(r);
      const doc = Object.assign({}, it, { _id: itemId(this.id), pg: this.id, rg: r.id, x: r4((x + it.x - r.x) / k), y: r4((y + it.y - originY(r)) / k), w: r4(it.w / k), h: r4(it.h / k), t: now + i, del: false });
      if (it.fs) doc.fs = r4(it.fs / k);
      this.addItemDoc(doc); creates.push({ _id: doc._id, before: { del: true }, after: { del: false }, create: doc }); newItems.push(doc._id);
    });
    this.sortItems();
    this.ed.commit('Paste', creates, this, false);
    this.redraw();
    this.selectIds(newIds, newItems);
  }

  // ---- text boxes ----
  itemAt(w) {
    for (let i = this.itemList.length - 1; i >= 0; i--) {
      const it = this.itemList[i]; if (it.del) continue;
      const B = itemBox(it, this.regions);
      if (boxHit([B.x, B.y, B.x + B.w, B.y + B.h], w[0], w[1], 6 / this.W)) return it;
    }
    return null;
  }
  tryEditItemAt(e) { const w = this.toWorld(e.clientX, e.clientY); const it = this.itemAt(w); if (it && it.kind === 'text') this.openEditor(it); }
  textAt(w) {
    const it = this.itemAt(w);
    if (it && it.kind === 'text') { this.openEditor(it); return; }
    const r = regionAt(this.regions, w[0], w[1]), k = rscale(r);
    const T = tool();
    const color = T.color && T.color[0] === '#' ? T.color : PEN[T.color] || null;
    // about 17 px text at the current zoom, worked out in page units, then in the region's units
    const fsW = 17 / (Math.min(this.W, 800) * this.v.s);
    let xW = w[0], wW = Math.min(0.5, r.x + r.w - w[0] - 0.01);
    if (wW < 0.12) { wW = Math.min(0.3, r.w - 0.01); xW = r.x + r.w - wW - 0.005; }
    const doc = { _id: itemId(this.id), pg: this.id, rg: r.id, kind: 'text', x: r4((xW - r.x) / k), y: r4((w[1] - originY(r) - fsW * 0.6) / k), w: r4(wW / k), h: r4(fsW * 1.4 / k), fs: r4(fsW / k), text: '', color, t: Date.now(), del: false, _new: true };
    this.openEditor(doc);
  }
  openEditor(it) {
    if (this.editing) this.commitEditor();
    const ta = h('textarea.pg-text', { spellcheck: true, placeholder: 'Type…' });
    ta.value = it.text || '';
    this.editing = { id: it._id, it, ta };
    this.surf.appendChild(ta);
    this.positionEditor();
    this.reqBg();
    const fit = () => { ta.style.height = 'auto'; ta.style.height = ta.scrollHeight + 'px'; };
    ta.addEventListener('input', fit);
    ta.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); this.commitEditor(); } e.stopPropagation(); });
    ta.addEventListener('blur', () => setTimeout(() => { if (this.editing && this.editing.ta === ta) this.commitEditor(); }, 120));
    setTimeout(() => { ta.focus(); fit(); }, 20);
  }
  positionEditor() {
    if (!this.editing) return;
    const { it, ta } = this.editing, B = itemBox(it, this.regions), s = this.v.s, W = this.W;
    ta.style.left = ((B.x - this.v.ox) * W * s) + 'px';
    ta.style.top = ((B.y - this.v.oy) * W * s) + 'px';
    ta.style.width = (B.w * W * s) + 'px';
    ta.style.fontSize = (B.fs * W * s) + 'px';
    ta.style.fontFamily = FONT;
    ta.style.color = it.color || pal().ink;
  }
  commitEditor() {
    const e = this.editing; if (!e) return;
    this.editing = null;
    const text = e.ta.value.replace(/\s+$/, '');
    e.ta.remove();
    const it = e.it;
    // measure height
    const c = document.createElement('canvas').getContext('2d'), B = itemBox(it, this.regions);
    c.font = `${B.fs * this.W}px ${FONT}`;
    const lines = wrapText(c, text, B.w * this.W);
    const hgt = r4(Math.max(1, lines.length) * (it.fs || 0.022) * 1.3);
    if (it._new) {
      if (!text) { this.reqBg(); return; }
      const doc = Object.assign({}, it, { text, h: hgt }); delete doc._new;
      this.addItemDoc(doc); this.sortItems();
      this.ed.commit('Text', [{ _id: doc._id, before: { del: true }, after: { del: false }, create: doc }], this, false);
    } else if (text !== (it.text || '')) {
      if (!text) this.ed.commit('Delete text', [{ _id: it._id, before: { del: false }, after: { del: true } }], this, true);
      else this.ed.commit('Edit text', [{ _id: it._id, before: { text: it.text, h: it.h }, after: { text, h: hgt } }], this, true);
    }
    this.reqBg();
  }
  async addImage(blobInfo, iw, ih, at) {
    const r = at ? regionAt(this.regions, at[0], at[1]) : this.regions[this.regions.length - 1];
    const maxW = Math.min(0.6, r.w * 0.8);
    const w = r4(maxW), hgt = r4(maxW * ih / iw);
    const cx = at ? at[0] - r.x - w / 2 : (r.w - w) / 2;
    const cy = at ? at[1] - originY(r) - hgt / 2 : Math.min(r.h - hgt, 0.08 + (this.v.oy));
    const k = rscale(r);
    const doc = { _id: itemId(this.id), pg: this.id, rg: r.id, kind: 'image', x: r4(Math.max(0, cx) / k), y: r4(Math.max(0, cy) / k), w: r4(w / k), h: r4(hgt / k), img: { ch: blobInfo.ch, mime: blobInfo.mime, iw, ih }, t: Date.now(), del: false };
    this.addItemDoc(doc); this.sortItems();
    this.ed.commit('Image', [{ _id: doc._id, before: { del: true }, after: { del: false }, create: doc }], this, false);
    this.reqBg();
    this.selectIds([], [doc._id]);
  }

  // ---- laser pointer (not saved) ----
  animLaser() {
    if (this.laserRaf) return;
    const step = () => {
      this.laserRaf = 0;
      if (!this.laser) return;
      const now = performance.now();
      this.laser.pts = this.laser.pts.filter(q => now - q[2] < 900);
      this.redrawOv();
      if (this.laser.down || this.laser.pts.length) this.laserRaf = requestAnimationFrame(step);
      else { this.laser = null; this.redrawOv(); }
    };
    this.laserRaf = requestAnimationFrame(step);
  }

  // ---- swipe a page away (slides) ----
  swipeStart(e) {
    if (!setting('swipeDelete') || !this.ed.swipeEnabled(this) || this.v.s > 1.01 || this.palm || this.ed.penRecent(1500)) return;
    // starting on the notes pad swipes just the notes away; anywhere else, the whole slide
    const [wx, wy] = this.toWorld(e.clientX, e.clientY), pad = this.page.slide && !this.page.nopad && this.regions.find(r => r.kind === 'pad');
    const part = pad && wx >= pad.x && wx <= pad.x + pad.w && wy >= pad.y && wy <= pad.y + pad.h ? 'pad' : 'page';
    this.sw = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now(), active: false, dx: 0, part };
  }
  swipeMove(e) {
    const sw = this.sw; if (!sw || e.pointerId !== sw.id) return;
    const dx = e.clientX - sw.x, dy = e.clientY - sw.y;
    if (!sw.active) {
      if (Math.abs(dy) > 16 && Math.abs(dy) > Math.abs(dx)) { this.sw = null; return; }
      if (Math.abs(dx) > 18 && Math.abs(dx) > Math.abs(dy) * 1.8) { sw.active = true; if (sw.part === 'pad') this.padGhost(); else this.el.classList.add('swiping'); try { this.ov.setPointerCapture(e.pointerId); } catch (x) { /* ignore */ } }
      else return;
    }
    sw.dx = dx;
    const w = this.el.clientWidth;
    if (sw.part === 'pad' && this.ghost) {
      this.ghost.style.transform = `translateX(${dx}px) rotate(${dx / w * 2}deg)`;
      this.ghost.style.opacity = String(1 - Math.min(0.7, Math.abs(dx) / w));
      this.ghost.classList.toggle('armed', Math.abs(dx) > w * 0.33);
      return;
    }
    this.el.style.transform = `translateX(${dx}px) rotate(${dx / w * 3}deg)`;
    this.el.style.opacity = String(1 - Math.min(0.7, Math.abs(dx) / w));
    this.el.classList.toggle('swipe-armed', Math.abs(dx) > w * 0.33);
  }
  swipeEnd(e) {
    const sw = this.sw; this.sw = null;
    if (!sw || !sw.active) return;
    const w = this.el.clientWidth, v = Math.abs(sw.dx) / Math.max(1, performance.now() - sw.t);
    const go = Math.abs(sw.dx) > w * 0.33 || (v > 1.1 && Math.abs(sw.dx) > w * 0.18);
    this.el.classList.remove('swipe-armed');
    if (sw.part === 'pad') { if (go) this.ed.notesSwipeAsk(this, Math.sign(sw.dx)); else this.ghostBack(); return; }
    if (go) this.ed.swipeAsk(this, Math.sign(sw.dx));
    else this.swipeReset();
  }
  // a copy of the notes pad that slides sideways while the real one is covered up
  padGhost() {
    const pad = this.regions.find(r => r.kind === 'pad'); if (!pad) return;
    const s = this.v.s, W = this.W, d = this.dpr || 1;
    const x = (pad.x - this.v.ox) * W * s, y = (pad.y - this.v.oy) * W * s, w = pad.w * W * s, hh = pad.h * W * s;
    const c = h('canvas'); c.width = Math.round(w * d); c.height = Math.round(hh * d); c.style.width = w + 'px'; c.style.height = hh + 'px';
    const g = c.getContext('2d');
    for (const src of [this.bg, this.hl, this.ink]) { try { g.drawImage(src, x * d, (y - this.winY) * d, w * d, hh * d, 0, 0, w * d, hh * d); } catch (e) { /* off screen */ } }
    const pos = { left: x + 'px', top: y + 'px', width: w + 'px', height: hh + 'px' };
    this.ghostCover = h('div.pad-cover', { style: pos });
    this.ghost = h('div.pad-ghost', { style: pos }, c, h('span.pad-ghost-l', icon('trash', 16), 'Delete notes'));
    this.surf.append(this.ghostCover, this.ghost);
  }
  ghostBack() {
    const g = this.ghost, cv = this.ghostCover; if (!g) return;
    this.ghost = this.ghostCover = null;
    g.classList.add('back'); g.style.transform = ''; g.style.opacity = '';
    setTimeout(() => { g.remove(); if (cv) cv.remove(); }, 260);
  }
  ghostAway(dir) {
    const g = this.ghost, cv = this.ghostCover; if (!g) return;
    this.ghost = this.ghostCover = null;
    g.classList.add('back'); g.style.transform = `translateX(${dir * 110}%) rotate(${dir * 5}deg)`; g.style.opacity = '0';
    setTimeout(() => { g.remove(); if (cv) cv.remove(); }, 260);
  }
  swipeCancel() { if (this.sw && this.sw.active) { if (this.sw.part === 'pad') this.ghostBack(); else this.swipeReset(); } this.sw = null; }
  swipeReset() {
    this.el.classList.add('swipe-back'); this.el.classList.remove('swiping', 'swipe-armed');
    this.el.style.transform = ''; this.el.style.opacity = '';
    setTimeout(() => this.el.classList.remove('swipe-back'), 260);
  }

  // ---- grips: extend the page / notes pad, move the pad ----
  bindGrip(el, kind) {
    let g = null;
    el.addEventListener('pointerdown', e => {
      e.preventDefault(); e.stopPropagation();
      try { el.setPointerCapture(e.pointerId); } catch (x) { /* ignore */ }
      const p = this.page, pad = p.slide ? regionById(this.regions, 'pad') : null;
      g = { y: e.clientY, hN: this.hN, padH: pad ? pad.h : 0, padY: pad ? pad.y : 0, before: { hN: p.hN, padH: p.padH, padY: p.padY } };
      el.classList.add('on');
    });
    el.addEventListener('pointermove', e => {
      if (!g) return; e.preventDefault();
      const dy = (e.clientY - g.y) / (this.W * this.v.s);
      const p = Object.assign({}, this.page);
      if (kind === 'grow') {
        if (p.slide) p.padH = Math.max(MIN_PAGE_PX / this.W * 0.6, r4(g.padH + dy));
        else p.hN = Math.max(MIN_PAGE_PX / this.W, r4(g.hN + dy));
      } else {
        const slide = regionById(this.regions, 'slide');
        p.padY = Math.max(slide.y + slide.h + PAD_GAP, r4(g.padY + dy));
      }
      this.setPage(p);
    });
    const end = () => {
      if (!g) return; const before = g.before; g = null; el.classList.remove('on');
      const p = this.page, after = { hN: p.hN, padH: p.padH, padY: p.padY };
      const b = {}, a = {}; for (const k in after) if (after[k] !== before[k]) { b[k] = before[k] == null ? null : before[k]; a[k] = after[k]; }
      if (Object.keys(a).length) this.ed.commitPage(this, b, a, kind === 'grow' ? 'Resize page' : 'Move notes pad');
    };
    el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
    el.addEventListener('touchstart', e => e.preventDefault(), { passive: false });
  }
}

function r4(v) { return Math.round(v * 1e5) / 1e5; }
function mid(t) { return [(t[0].clientX + t[1].clientX) / 2, (t[0].clientY + t[1].clientY) / 2]; }
function dist(t) { return Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY); }
function unpackPtsShift(d, dx, dy) {
  const a = d.split(','), out = []; let x = 0, y = 0, p = 0;
  for (let i = 0; i + 2 < a.length; i += 3) { x += +a[i]; y += +a[i + 1]; p += +a[i + 2]; out.push([x / 20000 + dx, y / 20000 + dy, p / 100]); }
  return out;
}
