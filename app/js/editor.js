// Notebook editor: pages, bottom toolbar, undo/redo, selection menu, page panel, slide strip.
import { h, clear, debounce, fmtWhen, rid, pickFiles, downloadBlob, baseName } from './util.js';
import { icon } from './icons.js';
import * as store from './store.js';
import { idx, idOf, ev, pagesOf, patch, patchMany, putNew, putNewMany, loadInk, addPage, duplicatePage, snapshotPage, listSnapshots, putBlob, getBlob } from './store.js';
import { PageView } from './pagecanvas.js';
import { tools, tool, setMode, setColor, setWidth, setFinger, addCustomColor, MODE_LABEL, setting, setSetting, toggleEraser, setHlWidth, setPenStyle, setGlowColor, setCombo, saveCombo, removeCombo, setClipShape, PEN_STYLES, GLOW_COMBOS, GLOW_COLORS } from './tools.js';
import { PEN, theme, pal, isDark, coverKey } from './theme.js';
import { toast, snack, errSnack, menu, closeMenu, dialog, confirmDlg, promptText, choose, progress } from './ui.js';
import { renderPageTo, regionsOf, pageHeight, PAGE_SIZES, isStretch, regionAt, penFactor, GLOW as GLOW_W } from './render.js';
import { renderPdfPage, anyRendered, imageFromBlob, pdfOf, pageAspects } from './pdfdoc.js';
import { sync } from './sync.js';
import { orderBetween } from './util.js';

const DOCKS = ['top', 'bottom', 'left', 'right'];
const LETTER = PAGE_SIZES.letter;   // one exported PDF page, in page widths

const TEMPLATES = [['blank', 'Blank'], ['ruled', 'Ruled'], ['grid', 'Grid'], ['dots', 'Dots'], ['cornell', 'Cornell notes']];
const SIZES = [['stretch', 'Stretchy (drag to extend)'], ['letter', 'Letter (fixed)'], ['a4', 'A4 (fixed)'], ['square', 'Square (fixed)']];

export class Editor {
  constructor(app, nbId, { pageId = null } = {}) {
    this.app = app; this.nbId = nbId; this.nb = idx.notebooks.get(nbId);
    this.views = new Map(); this.order = [];
    this.undoStack = []; this.redoStack = [];
    this.images = new Map(); this.imgWant = new Map();
    this.active = null; this.dirty = new Set(); this.thumbs = new Map();
    this.offs = [];
    this.startPage = pageId;
    this.el = h('div.editor' + (this.nb && this.nb.kind === 'slides' ? '.slides' : ''));
    this.build();
  }

  // ---------------- layout ----------------
  build() {
    const nb = this.nb;
    this.titleEl = h('button.ed-title', { title: 'Rename', onclick: () => this.rename() }, nb.name);
    this.pageInd = h('span.ed-pageind');
    this.statusEl = h('span.tb-status', { role: 'status' });
    this.top = h('header.ed-top',
      h('button.icon-btn', { 'aria-label': 'Back', title: 'Back', onclick: () => this.app.back() }, icon('back')),
      this.titleEl,
      h('div.grow'),
      this.statusEl,
      this.pageInd,
      h('button.icon-btn', { title: 'Pages', 'aria-label': 'Pages', onclick: () => this.togglePanel() }, icon('pages')),
      nb.kind === 'notes' ? h('button.ed-imp.ed-imp-file', { title: 'Import a file (PDF, picture, PowerPoint) after the page you are on', onclick: () => this.insertFile() }, icon('upload', 18), h('span.ed-imp-l', 'Import')) : null,
      nb.kind === 'notes' ? h('button.icon-btn', { title: 'Add page', 'aria-label': 'Add page', onclick: e => this.addPageMenu(e.currentTarget) }, icon('plus')) : null,
      this.isPdfAnn() ? h('button.ed-imp', { title: 'Open this PDF as slides, with a notes area for each slide', onclick: () => this.openAsSlides() }, icon('slides', 18), h('span.ed-imp-l', 'Open as slides')) : null,
      h('button.icon-btn.ed-exp', { title: 'Export PDF', 'aria-label': 'Export', onclick: () => this.exportPdf() }, icon('export')),
      h('button.icon-btn', { title: 'More', 'aria-label': 'More', onclick: e => this.moreMenu(e.currentTarget) }, icon('more')),
    );
    this.strip = h('div.ed-strip');
    this.scroller = h('main.ed-scroll');
    this.pagesEl = h('div.ed-pages');
    this.scroller.appendChild(this.pagesEl);
    this.endCap = h('div.ed-endcap');
    this.pagesEl.appendChild(this.endCap);
    this.panel = h('aside.ed-panel', h('div.ed-panel-h', h('b', 'Pages'), h('button.icon-btn', { onclick: () => this.togglePanel(false) }, icon('x', 18))), h('div.ed-panel-list'));
    this.selMenu = h('div.selmenu');
    this.toolbar = this.buildToolbar();
    this.mini = h('button.ed-mini', { title: 'Show toolbar', onclick: () => this.showToolbar(true) }, icon('pen', 22));
    this.edMain = h('div.ed-main', this.strip, this.scroller);
    const body = h('div.ed-body', this.panel, this.edMain);
    if (this.isPdfAnn()) this.slidesBanner();
    this.penDot = h('div.pen-hover');
    this.el.append(this.top, this.toolbar, body, this.mini, this.selMenu, this.penDot);
    const dock = localStorage.getItem('nd.tbDock');
    this.el.dataset.dock = DOCKS.includes(dock) ? dock : 'top';
    if (nb.kind !== 'slides') this.strip.style.display = 'none';
    if (localStorage.getItem('nd.tbHidden') === '1') this.showToolbar(false);
  }

  async mount(container) {
    container.appendChild(this.el);
    this.io = new IntersectionObserver(ents => {
      for (const e of ents) {
        const pv = this.views.get(e.target.dataset.id); if (!pv) continue;
        if (e.isIntersecting) pv.mount(); else pv.unmount();
      }
      this.updateIndicator();
    }, { root: this.scroller, rootMargin: '120% 0px 120% 0px' });
    this.renderPages();
    this.offs.push(ev.on('page', d => { if (d.nb === this.nbId || this.views.has(idOf(d._id))) this.onPageDoc(d); }));
    this.offs.push(ev.on('ink', d => { const pv = this.views.get(d.pg); if (pv) pv.onDoc(d); }));
    this.offs.push(ev.on('notebook', d => { if (idOf(d._id) === this.nbId) { const was = JSON.stringify(this.nb.collapsed || []); this.nb = d; this.titleEl.textContent = d.name; if (JSON.stringify(d.collapsed || []) !== was) this.applyCollapse(); } }));
    this.offs.push(tools.on('change', () => this.syncToolbar()));
    // never leave the page frozen: any Pencil lift anywhere ends the Pencil's turn
    const penUp = e => { if (e.pointerType === 'pen' && this.penDown) this.penEnd(); };
    window.addEventListener('pointerup', penUp, true); window.addEventListener('pointercancel', penUp, true);
    this.offs.push(() => { window.removeEventListener('pointerup', penUp, true); window.removeEventListener('pointercancel', penUp, true); });
    this.offs.push(theme.on('change', () => { for (const pv of this.views.values()) pv.redraw(); this.syncToolbar(); }));
    this.offs.push(sync.on('status', () => this.syncStatus()));
    this.onResize = debounce(() => { for (const pv of this.views.values()) { pv.layoutHeight(); if (pv.mounted) pv.redraw(); } }, 120);
    window.addEventListener('resize', this.onResize);
    this.onKey = e => this.key(e);
    document.addEventListener('keydown', this.onKey);
    this.onHide = () => { if (document.visibilityState === 'hidden') this.flushSnapshots(); };
    document.addEventListener('visibilitychange', this.onHide);
    this.scroller.addEventListener('scroll', () => { this.updateIndicator(); this.growSoon(); this.winSoon(); }, { passive: true });
    // Apple Pencil double-tap / squeeze. Safari doesn't pass these to web pages, so they come from a
    // native wrapper app when there is one: window.marginPencil('doubleTap' | 'squeeze').
    this.onPencil = e => this.pencilAction(e.detail);
    window.addEventListener('margin-pencil', this.onPencil);
    this.syncToolbar(); this.syncStatus();
    if (this.startPage) setTimeout(() => this.scrollToPage(this.startPage, false), 60);
    else {
      const last = localStorage.getItem('nd.lastpage.' + this.nbId);
      if (last && this.views.has(last)) setTimeout(() => this.scrollToPage(last, false), 60);
    }
    this.renderStrip();
  }
  destroy() {
    this.dead = true;
    this.trimEnd();
    this.flushSnapshots();
    this.saveCover();
    for (const o of this.offs) o();
    this.io && this.io.disconnect();
    window.removeEventListener('resize', this.onResize);
    document.removeEventListener('keydown', this.onKey);
    document.removeEventListener('visibilitychange', this.onHide);
    window.removeEventListener('margin-pencil', this.onPencil);
    this.closePalette(); this.closePen();
    for (const pv of this.views.values()) { if (pv.editing) pv.commitEditor(); pv.unmount(); }
    closeMenu();
    this.el.remove();
  }

  pageWidth() { return Math.min(this.scroller.clientWidth - 24, 980); }

  // ---------------- pages ----------------
  renderPages() {
    const pages = pagesOf(this.nbId);
    const want = pages.map(p => idOf(p._id));
    for (const [id, pv] of this.views) if (!want.includes(id)) { this.io.unobserve(pv.el); pv.unmount(); pv.el.remove(); this.views.delete(id); }
    let prev = null;
    pages.forEach((p, i) => {
      const id = idOf(p._id);
      let pv = this.views.get(id);
      if (!pv) { pv = new PageView(this, p); this.views.set(id, pv); this.io.observe(pv.el); }
      else if (pv.page !== p) pv.setPage(p);
      pv.index = i;
      const ref = prev ? prev.el.nextSibling : this.pagesEl.firstChild;
      if (pv.el !== ref) this.pagesEl.insertBefore(pv.el, ref);
      prev = pv;
    });
    this.order = want;
    if (this.endCap.parentNode !== this.pagesEl || this.pagesEl.lastChild !== this.endCap) this.pagesEl.appendChild(this.endCap);
    this.renderEndCap();
    for (const pv of this.views.values()) { pv.layoutHeight(); this.renderPageHead(pv); }
    this.applyCollapse();
    this.applyBridges();
    this.updateIndicator();
    if (this.panelOpen) this.renderPanel();
    this.renderStripSoon();
  }
  onPageDoc(d) {
    const id = idOf(d._id), pv = this.views.get(id);
    if (d._deleted || d.del || d.nb !== this.nbId) { this.renderPages(); return; }
    if (!pv) { this.renderPages(); return; }
    const orderChanged = pv.page.order !== d.order;
    pv.setPage(d);
    if (orderChanged) this.renderPages();
    else { this.renderPageHead(pv); this.renderStripSoon(); }
  }
  renderEndCap() {
    clear(this.endCap);
    const kind = this.nb.kind;
    if (kind === 'notes') {
      const last = idx.pages.get(this.order[this.order.length - 1]);
      if (last && isStretch(last) && !last.doc && !last.slide && setting('autoExtend')) return;   // endless page: nothing to reach
      this.endCap.append(h('button.endcap-btn', { onclick: () => this.addNotesPage() }, icon('plus', 18), 'Add page'));
    } else if (kind === 'slides') {
      const n = this.order.length;
      this.endCap.append(h('div.endcap-note', n ? `${n} slide${n === 1 ? '' : 's'} · swipe a slide sideways to delete it` : 'All slides deleted.'));
    }
  }
  renderPageHead(pv) {
    const p = pv.page, head = pv.head; clear(head);
    const n = this.order.indexOf(pv.id) + 1, total = this.order.length;
    if (p.slide) {
      const f = idx.files.get(p.slide.f);
      head.append(
        h('span.pg-num', `Slide ${p.slide.p}`),
        h('span.pg-src', f ? f.name : (this.nb.deck || '')),
        h('div.grow'),
        p.nopad ? '' : h('button.pg-hbtn', { title: p.layout === 'beside' ? 'Notes below' : 'Notes beside', onclick: () => this.toggleLayout(pv) }, icon(p.layout === 'beside' ? 'layoutBelow' : 'layoutBeside', 18)),
        h('button.pg-hbtn' + (p.bm ? '.on' : ''), { title: 'Bookmark', onclick: () => this.commitPage(pv, { bm: !!p.bm }, { bm: !p.bm }, 'Bookmark') }, icon('bookmark', 17)),
        h('button.pg-hbtn', { title: 'Slide options', onclick: e => this.pageMenu(pv, e.currentTarget) }, icon('more', 18)),
      );
    } else {
      const file = p.doc && this.nb.kind === 'notes' ? idx.files.get(p.doc.f) : null;
      head.append(
        h('span.pg-num', `Page ${n}`), h('span.pg-src', `of ${total}` + (file ? ` · ${file.name} p.${p.doc.p || 1}` : '')), h('div.grow'),
        p.doc ? h('button.pg-hbtn.txt', { title: 'Add writing space inside this page (tap where it goes)', onclick: () => this.armGap(pv) }, icon('plus', 16), 'Writing space') : '',
        this.firstOfFile(pv) ? h('button.pg-hbtn.txt', { title: 'Fold this file into one bar', onclick: () => this.setCollapsed(p.doc.f, true) }, icon('minus', 16), 'Collapse') : '',
        h('button.pg-hbtn' + (p.bm ? '.on' : ''), { title: 'Bookmark', onclick: () => this.commitPage(pv, { bm: !!p.bm }, { bm: !p.bm }, 'Bookmark') }, icon('bookmark', 17)),
        h('button.pg-hbtn', { title: 'Page options', onclick: e => this.pageMenu(pv, e.currentTarget) }, icon('more', 18)),
      );
    }
  }
  loadInk(pid) { return loadInk(pid); }
  scrollToPage(pid, smooth = true) {
    const pv = this.views.get(pid); if (!pv) return;
    this.scroller.scrollTo({ top: pv.el.offsetTop - 8, behavior: smooth ? 'smooth' : 'auto' });
  }
  currentPage() {
    const mid = this.scroller.scrollTop + this.scroller.clientHeight * 0.35;
    let best = null;
    for (const id of this.order) { const pv = this.views.get(id); if (!pv) continue; if (pv.el.offsetTop <= mid) best = pv; else break; }
    return best || this.views.get(this.order[0]);
  }
  updateIndicator() {
    const pv = this.currentPage();
    if (!pv) { this.pageInd.textContent = ''; return; }
    const n = this.order.indexOf(pv.id) + 1;
    this.pageInd.textContent = `${n} / ${this.order.length}`;
    if (this.curPid !== pv.id) {
      this.curPid = pv.id;
      localStorage.setItem('nd.lastpage.' + this.nbId, pv.id);
      this.highlightStrip();
      if (!this.active || !this.active.mounted) this.activate(pv, true);
    }
  }
  activate(pv, quiet) { if (this.active === pv) return; this.active = pv; this.syncZoom(); }
  zoomChanged(pv) { if (pv === this.active) this.syncZoom(); }

  async addNotesPage(after = null, tpl = null) {
    const last = this.order.length ? idx.pages.get(after || this.order[this.order.length - 1]) : null;
    const f = { tpl: tpl || (last && last.tpl) || this.nb.tpl || setting('defaultTemplate'), size: (last && last.size) || this.nb.size || 'stretch' };
    const id = await addPage(this.nbId, f, after ? { after } : {});
    this.pushHistory({ label: 'Add page', changes: [{ _id: 'pg:' + id, before: { del: true }, after: { del: false } }], page: true });
    this.renderPages();
    setTimeout(() => this.scrollToPage(id), 50);
    return id;
  }
  addPageMenu(anchor) {
    menu(anchor, [
      { label: 'Import a file here (PDF, picture, PowerPoint)…', icon: 'upload', onClick: () => this.insertFile() },
      { sep: true },
      { title: 'Add page with template' },
      ...TEMPLATES.map(([k, l]) => ({ label: l, icon: 'template', onClick: () => this.addNotesPage(null, k) })),
    ], { align: 'right' });
  }

  // ---------------- history (undo / redo) ----------------
  // changes: [{_id, before:{fields}, after:{fields}, create?: newDoc}]
  async commit(label, changes, pv, applyLocal) {
    if (!changes.length) return;
    const creates = changes.filter(c => c.create).map(c => c.create);
    const patches = {};
    for (const c of changes) if (!c.create) patches[c._id] = c.after;
    if (applyLocal && pv) for (const c of changes) if (!c.create) pv.localPatch(c._id, c.after);
    this.pushHistory({ label, changes: changes.map(c => ({ _id: c._id, before: c.before, after: c.after })), pid: pv ? pv.id : null });
    try {
      if (creates.length) {
        const docs = await putNewMany(creates.map(d => { const o = Object.assign({}, d); delete o._rev; return o; }));
        if (pv) for (const d of docs) { if (d._id.startsWith('it:')) { const it = pv.items.get(d._id); if (it) it._rev = d._rev; } else { const S = pv.strokes.get(d._id); if (S) S.doc._rev = d._rev; } }
      }
      if (Object.keys(patches).length) await patchMany(patches);
    } catch (e) { console.error(e); toast('Could not save — retrying'); setTimeout(() => this.retrySave(creates, patches), 2000); }
    if (pv) this.pageChanged(pv);
  }
  async retrySave(creates, patches) {
    try { if (creates.length) await putNewMany(creates); if (Object.keys(patches).length) await patchMany(patches); } catch (e) { console.error(e); }
  }
  pushHistory(entry) { this.undoStack.push(entry); if (this.undoStack.length > 300) this.undoStack.shift(); this.redoStack = []; this.syncUndo(); }
  async undo() { const e = this.undoStack.pop(); if (!e) { toast('Nothing to undo'); return; } await this.applyEntry(e, 'before'); this.redoStack.push(e); this.syncUndo(); }
  async redo() { const e = this.redoStack.pop(); if (!e) { toast('Nothing to redo'); return; } await this.applyEntry(e, 'after'); this.undoStack.push(e); this.syncUndo(); }
  async applyEntry(e, side) {
    for (const pv of this.views.values()) if (pv.sel) pv.clearSel();
    const map = {};
    let touchedPages = false;
    for (const c of e.changes) {
      map[c._id] = c[side];
      if (c._id.startsWith('pg:')) { touchedPages = true; continue; }
      const pid = c._id.split(':')[1]; const pv = this.views.get(pid);
      if (pv) pv.localPatch(c._id, c[side]);
    }
    if (touchedPages) {
      for (const c of e.changes) if (c._id.startsWith('pg:')) { const p = idx.pages.get(idOf(c._id)); if (p) { const np = Object.assign({}, p, c[side]); idx.pages.set(idOf(c._id), np); const pv = this.views.get(idOf(c._id)); if (pv && !np.del) pv.setPage(np); } }
      this.renderPages();
    }
    await patchMany(map);
    if (e.label) toast((side === 'before' ? 'Undo ' : 'Redo ') + e.label.toLowerCase(), 800);
    const pid = e.pid || (e.changes[0] && e.changes[0]._id.startsWith('pg:') ? idOf(e.changes[0]._id) : null);
    const pv = pid && this.views.get(pid);
    if (pv) this.pageChanged(pv);
  }
  async commitPage(pv, before, after, label) {
    const p = Object.assign({}, pv.page, after);
    pv.setPage(p); idx.pages.set(pv.id, p);
    this.pushHistory({ label, changes: [{ _id: 'pg:' + pv.id, before, after }], pid: pv.id });
    await patch('pg:' + pv.id, after);
    this.renderPageHead(pv); this.renderStripSoon();
  }
  setPageFields(pv, fields, label) {
    const before = {}; for (const k in fields) before[k] = pv.page[k] == null ? null : pv.page[k];
    return this.commitPage(pv, before, fields, label);
  }
  dropRecentDots(pv, n) {
    // finger double-tap with finger drawing on: remove the 1–2 dots the taps drew
    const recent = pv.list.filter(S => !S.del && S.local.length <= 2 && Date.now() - S.t < 1500);
    const ids = recent.slice(-2).map(S => S.id);
    if (!ids.length) return;
    for (const id of ids) pv.localPatch(id, { del: true });
    patchMany(Object.fromEntries(ids.map(id => [id, { del: true }])));
    // drop their history entries too
    this.undoStack = this.undoStack.filter(e => !e.changes.some(c => ids.includes(c._id)));
    this.syncUndo();
  }

  // ---------------- toolbar ----------------
  buildToolbar() {
    const tb = h('footer.tb');
    const btn = (k, ic, label, title) => h('button.tb-tool', { 'data-tool': k, 'aria-label': label, 'data-more': ['pen', 'glow', 'hl', 'clip'].includes(k) ? '1' : null, title: title || label, onclick: e => {
      // tap the pen, glow pen or highlighter again to open its size / style / colour settings
      if ((k === 'pen' || k === 'glow' || k === 'hl') && tool().mode === k) { this.penPanel(e.currentTarget); return; }
      // tap Clip again to switch between a box and a freehand loop
      if (k === 'clip' && tool().mode === 'clip') { const f = tool().clipShape === 'free' ? 'box' : 'free'; setClipShape(f); toast(f === 'free' ? 'Clip: draw a loop' : 'Clip: drag a box', 1000); return; }
      setMode(k);
      if (k === 'clip') toast(tool().clipShape === 'free' ? 'Clip: draw a loop around it' : 'Clip: drag a box around it (tap Clip again for a loop)', 1800);
      if ((k === 'pen' || k === 'glow' || k === 'hl') && !localStorage.getItem('nd.hint.tapAgain')) { localStorage.setItem('nd.hint.tapAgain', '1'); toast('Tip: tap it again for size, style and colours', 2600); }
    } }, icon(ic, 20), h('span.tb-l', label));
    this.undoBtn = h('button.tb-tool', { title: 'Undo (Ctrl+Z, two-finger tap)', onclick: () => this.undo() }, icon('undo', 20), h('span.tb-l', 'Undo'));
    this.redoBtn = h('button.tb-tool', { title: 'Redo (Ctrl+Shift+Z, three-finger tap)', onclick: () => this.redo() }, icon('redo', 20), h('span.tb-l', 'Redo'));
    const grip = h('button.tb-grip', { title: 'Drag to move the toolbar (top, bottom or sides). Tap for options.', 'aria-label': 'Move toolbar', onpointerdown: e => this.dragToolbar(e) }, icon('move', 18));
    const row1 = h('div.tb-row',
      grip,
      btn('pen', 'pen', 'Pen'), btn('glow', 'glow', 'Glow pen', 'Glow pen: writing with a soft highlight behind it'), btn('hl', 'hl', 'Highlight'), btn('eraser', 'eraser', 'Eraser'), btn('serase', 'serase', 'Stroke erase'),
      btn('lasso', 'lasso', 'Lasso'), btn('clip', 'crop', 'Clip', 'Clip: box or loop part of a file to copy it and move it'), btn('text', 'text', 'Text'),
      h('button.tb-tool', { title: 'Insert image', onclick: () => this.insertImage() }, icon('image', 20), h('span.tb-l', 'Image')),
      h('span.tb-sep'), this.undoBtn, this.redoBtn,
    );
    this.oneSep = h('span.tb-sep');
    this.swatches = h('div.tb-palette');
    this.customPicker = h('input.sw-pick', { type: 'color', value: '#7c3aed', title: 'Custom colour', onchange: e => addCustomColor(e.target.value) });
    const colours = h('div.tb-sw', this.swatches, h('label.sw.sw-add', { title: 'Custom colour' }, icon('plus', 16), this.customPicker));
    this.widthBtn = h('button.tb-mini.tb-size', { 'aria-label': 'Size, style and colours', title: 'Size, style and colours', onclick: e => this.widthMenu(e.currentTarget) });
    this.zl = h('button.tb-mini.zl', { title: 'Reset zoom', onclick: () => this.active && this.active.resetZoom() }, '100%');
    this.clearBtn = h('button.tb-mini', { title: 'Remove everything you wrote on the page you are on (tap twice)', onclick: () => this.clearTap() }, 'Clear page');
    this.fingerChk = h('input', { type: 'checkbox', onchange: e => setFinger(e.target.checked) });
    this.pasteBtn = h('button.tb-mini.tb-paste', { 'aria-label': 'Paste', title: 'Paste', onclick: () => this.pasteHere() }, icon('paste', 18), h('span', 'Paste'));
    this.colorGrp = h('div.tb-grp.tb-colours', colours, this.widthBtn);
    const row2 = h('div.tb-row.tb-row2',
      h('span.tb-sep.tb-sep2'),
      h('button.tb-mini', { title: 'Zoom out', onclick: () => this.active && this.active.zoomCenter(this.active.v.s / 1.5) }, '−'),
      this.zl,
      h('button.tb-mini', { title: 'Zoom in', onclick: () => this.active && this.active.zoomCenter(this.active.v.s * 1.5) }, '+'),
      h('span.tb-sep'), this.clearBtn, h('label.tb-chk', { title: 'On: your finger draws too (palm rejection off)' }, this.fingerChk, 'Draw with finger'), this.pasteSlot = h('span.tb-grp'),
      h('div.grow'),
      h('button.tb-mini', { title: 'Hide toolbar', onclick: () => this.showToolbar(false) }, 'Hide'),
    );
    this.row1 = row1; this.row2 = row2;
    tb.append(row1, row2);
    this.applyRows(true);
    return tb;
  }
  // one row by default (tools, colours, size); Settings → Writing can bring back the second row
  applyRows(first = false) {
    const two = setting('toolbarRows') === 2;
    if (two) { this.row2.prepend(this.colorGrp); this.pasteSlot.appendChild(this.pasteBtn); this.oneSep.remove(); }
    else { this.row1.append(this.oneSep, this.colorGrp, this.pasteBtn); }
    this.row2.style.display = two ? '' : 'none';
    if (this.row1.parentNode) this.row1.parentNode.classList.toggle('two', two);
    if (!first && this.onResize) this.onResize();
  }
  // ---- toolbar position: docked at the top (default), bottom, left or right ----
  setDock(k) {
    if (!DOCKS.includes(k)) return;
    this.el.dataset.dock = k; localStorage.setItem('nd.tbDock', k);
    if (this.onResize) this.onResize();
  }
  dockMenu(anchor) {
    const cur = this.el.dataset.dock;
    const one = setting('toolbarRows') !== 2, pv = () => this.active || this.currentPage();
    const page = one ? [
      { sep: true }, { title: 'This page' },
      { label: 'Zoom in', icon: 'zin', keep: false, onClick: () => { const p = pv(); if (p) p.zoomCenter(p.v.s * 1.5); } },
      { label: 'Zoom out', icon: 'zout', onClick: () => { const p = pv(); if (p) p.zoomCenter(p.v.s / 1.5); } },
      { label: 'Back to 100%', icon: 'resize', onClick: () => { const p = pv(); if (p) p.resetZoom(); } },
      { label: 'Draw with finger', icon: 'hand', checked: !!tool().finger, onClick: () => { setFinger(!tool().finger); this.fingerChk.checked = !!tool().finger; toast(tool().finger ? 'Your finger draws now' : 'Finger scrolls, Pencil writes', 1400); } },
      { label: 'Clear page…', icon: 'serase', danger: true, onClick: async () => { if (await confirmDlg('Clear this page?', 'Removes all ink, text and images from the page you are on. You can undo it.', { ok: 'Clear page', danger: true })) { this.clearBtn.dataset.arm = '1'; this.clearTap(); } } },
    ] : [];
    menu(anchor, [{ title: 'Toolbar position' }, ...[['top', 'Top'], ['bottom', 'Bottom'], ['left', 'Left side'], ['right', 'Right side']].map(([k, l]) => ({ label: l, checked: cur === k, onClick: () => this.setDock(k) })),
      ...page,
      { sep: true },
      { label: one ? 'Show a second row' : 'Use one row', icon: 'list', onClick: () => { setSetting('toolbarRows', one ? 2 : 1); this.applyRows(); } },
      { label: 'Hide toolbar', icon: 'eye', onClick: () => this.showToolbar(false) }]);
  }
  dragToolbar(e) {
    if (e.button > 0) return;
    e.preventDefault();
    const tb = this.toolbar, grip = e.currentTarget, x0 = e.clientX, y0 = e.clientY;
    const r0 = tb.getBoundingClientRect(), offX = x0 - r0.left, offY = y0 - r0.top;
    let moved = false, pick = this.el.dataset.dock;
    const zones = h('div.tb-zones', ...DOCKS.map(k => h('div.tb-zone', { 'data-k': k }, h('span', { top: 'Top', bottom: 'Bottom', left: 'Left', right: 'Right' }[k]))));
    const nearest = (x, y) => {
      const a = this.el.querySelector('.ed-body').getBoundingClientRect();
      const d = { top: (y - a.top) / a.height, bottom: (a.bottom - y) / a.height, left: (x - a.left) / a.width, right: (a.right - x) / a.width };
      return DOCKS.reduce((m, k) => (d[k] < d[m] ? k : m), 'top');
    };
    try { grip.setPointerCapture(e.pointerId); } catch (x) { /* ignore */ }
    const move = ev => {
      if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 8) return;
      if (!moved) {
        moved = true;
        Object.assign(tb.style, { position: 'fixed', width: r0.width + 'px', margin: '0', zIndex: '60' });
        tb.classList.add('dragging'); this.el.appendChild(zones);
      }
      tb.style.left = (ev.clientX - offX) + 'px'; tb.style.top = (ev.clientY - offY) + 'px';
      pick = nearest(ev.clientX, ev.clientY);
      zones.querySelectorAll('.tb-zone').forEach(z => z.classList.toggle('on', z.dataset.k === pick));
    };
    const up = () => {
      grip.removeEventListener('pointermove', move); grip.removeEventListener('pointerup', up); grip.removeEventListener('pointercancel', up);
      if (!moved) { this.dockMenu(grip); return; }
      for (const k of ['position', 'width', 'margin', 'zIndex', 'left', 'top']) tb.style[k] = '';
      tb.classList.remove('dragging'); zones.remove();
      this.setDock(pick);
    };
    grip.addEventListener('pointermove', move); grip.addEventListener('pointerup', up); grip.addEventListener('pointercancel', up);
  }

  // ---- Apple Pencil: hover preview, double-tap and squeeze ----
  penHover(e, pv) {
    if (!e) { this.penDot.classList.remove('on'); return; }
    this.lastPen = { x: e.clientX, y: e.clientY };
    const T = tool(), s = pv ? pv.v.s : 1, W = pv ? pv.W : 800;
    const d = T.mode === 'eraser' ? 22 : T.mode === 'hl' ? Math.max(10, 0.02 * W * s) : Math.max(5, 2.2 * (T.width || 1) * s * 1.3);
    const col = T.mode === 'hl' ? 'rgba(255, 214, 10, .55)' : (T.mode === 'pen' || T.mode === 'glow') ? (T.color === 'ink' ? pal().ink : (PEN[T.color] || T.color)) : 'transparent';
    Object.assign(this.penDot.style, { width: d + 'px', height: d + 'px', background: col, transform: `translate(${e.clientX - d / 2}px, ${e.clientY - d / 2}px)` });
    this.penDot.dataset.mode = T.mode;
    this.penDot.classList.add('on');
    clearTimeout(this.penDotT); this.penDotT = setTimeout(() => this.penDot.classList.remove('on'), 900);
  }
  pencilAction(kind) {
    if (kind === 'doubleTap') { const m = toggleEraser(); toast(MODE_LABEL[m] || m, 700); }
    else if (kind === 'squeeze') { if (this.pal) this.closePalette(); else this.quickPalette(); }
  }
  // Pencil Pro squeeze: tools, colours and sizes right next to the pen tip
  quickPalette() {
    this.closePalette();
    const T = tool();
    const x = this.lastPen ? this.lastPen.x : innerWidth / 2, y = this.lastPen ? this.lastPen.y : innerHeight / 2;
    const done = f => () => { f(); this.closePalette(); };
    const tb = (k, ic, l) => h('button.qp-t' + (T.mode === k ? '.on' : ''), { title: l, 'aria-label': l, onclick: done(() => setMode(k)) }, icon(ic, 20));
    const cols = ['ink', 'blue', 'red', 'green', 'orange'].map(k => {
      const b = h('button.qp-c' + (T.color === k ? '.on' : ''), { title: k, 'aria-label': k, onclick: done(() => this.pickColor(k)) });
      if (k === 'ink') b.classList.add('sw-auto'); else b.style.background = PEN[k]; return b;
    });
    const widths = [[0.7, 'Fine'], [1, 'Normal'], [1.5, 'Bold'], [2.2, 'Marker']].map(([v, l]) =>
      h('button.qp-w' + ((T.width || 1) === v ? '.on' : ''), { title: l, 'aria-label': l, onclick: done(() => setWidth(v)) }, h('span', { style: { width: (3 + v * 3) + 'px', height: (3 + v * 3) + 'px' } })));
    this.pal = h('div.qpal',
      h('div.qp-row', tb('pen', 'pen', 'Pen'), tb('glow', 'glow', 'Glow pen'), tb('hl', 'hl', 'Highlighter'), tb('eraser', 'eraser', 'Eraser'), tb('lasso', 'lasso', 'Lasso'), tb('text', 'text', 'Text'),
        h('button.qp-t', { title: 'Undo', 'aria-label': 'Undo', onclick: () => this.undo() }, icon('undo', 20))),
      h('div.qp-row', ...cols), h('div.qp-row', ...widths));
    document.body.appendChild(this.pal);
    const r = this.pal.getBoundingClientRect();
    this.pal.style.left = Math.max(8, Math.min(innerWidth - r.width - 8, x - r.width / 2)) + 'px';
    this.pal.style.top = Math.max(8, Math.min(innerHeight - r.height - 8, y - r.height - 28)) + 'px';
    setTimeout(() => { this.palAway = ev => { if (this.pal && !this.pal.contains(ev.target)) this.closePalette(); }; document.addEventListener('pointerdown', this.palAway, true); }, 0);
  }
  closePalette() {
    if (this.pal) { this.pal.remove(); this.pal = null; }
    if (this.palAway) { document.removeEventListener('pointerdown', this.palAway, true); this.palAway = null; }
  }

  // ---- stretchy pages: the last page grows as you scroll down (an endless vertical canvas) ----
  winSoon() { if (!this.winT) this.winT = requestAnimationFrame(() => { this.winT = 0; for (const pv of this.views.values()) pv.checkWindow(); }); }
  // leaving the notebook: shrink the endless last page back to a page past your last writing
  trimEnd() {
    const pv = this.views.get(this.order[this.order.length - 1]);
    if (!pv || !pv.loaded || this.nb.kind !== 'notes' || !isStretch(pv.page) || pv.page.doc || pv.page.slide) return;
    const want = Math.round(Math.max(LETTER, pv.contentBottom() + 0.7) * 1e4) / 1e4;
    if (pv.hN > want + 0.25) { clearTimeout(this.growSave); patch('pg:' + pv.id, { hN: want }).catch(() => {}); }
  }
  growSoon() { if (!this.growT) this.growT = requestAnimationFrame(() => { this.growT = 0; this.maybeGrow(); }); }
  maybeGrow() {
    if (this.nb.kind !== 'notes' || !setting('autoExtend')) return;
    const pv = this.views.get(this.order[this.order.length - 1]);
    if (!pv || !pv.mounted || !isStretch(pv.page) || !pv.W) return;
    const sr = this.scroller.getBoundingClientRect(), r = pv.el.getBoundingClientRect();
    if (r.bottom - sr.bottom > sr.height * 0.6) return;            // not near the end yet
    const screen = sr.height / pv.W;
    // endless: keeps growing as long as you scroll; blank space past your writing is trimmed when you leave
    const hN = Math.round((pv.hN + screen * 0.9) * 1e4) / 1e4;
    const p = Object.assign({}, pv.page, { hN });
    pv.setPage(p); idx.pages.set(pv.id, p);
    clearTimeout(this.growSave); this.growSave = setTimeout(() => patch('pg:' + pv.id, { hN: pv.page.hN }).catch(() => {}), 1200);
  }

  // ---- insert a file (homework, handout…) after the current page, starting on a fresh export page ----
  async insertFile() {
    const [file] = await pickFiles({ accept: '.pdf,.ppt,.pptx,.key,.odp,image/*', multiple: false });
    if (!file) return;
    const { isPdf, isImage, isPptx, convertToPdf } = await import('./importer.js');
    const { openPdfBytes, pageAspects } = await import('./pdfdoc.js');
    if (!isPdf(file) && !isImage(file) && !isPptx(file)) { snack('Choose a PDF, a picture or a PowerPoint file.', { kind: 'err' }); return; }
    const cur = this.currentPage();
    const pr = progress('Inserting ' + file.name);
    try {
      let src = file, ars;
      if (isPptx(file)) { pr.set(0.05, 'Converting to PDF on your server…'); src = await convertToPdf(file); }
      const picture = isImage(src);
      if (picture) {
        const url = URL.createObjectURL(src);
        const im = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('Could not read that picture.')); i.src = url; });
        URL.revokeObjectURL(url); ars = [im.naturalHeight / im.naturalWidth];
      } else {
        pr.set(0.15, 'Reading pages…');
        ars = await pageAspects(await openPdfBytes(new Uint8Array(await src.arrayBuffer())));
      }
      pr.set(0.3, 'Saving the file…');
      const fileId = await store.createFile(this.nb.parent || 'root', src, x => pr.set(0.3 + x * 0.4), { att: this.nbId });
      const changes = [];
      // 1. the current note runs to the end of an export page, so the file starts on a fresh PDF page
      if (cur && isStretch(cur.page)) {
        const hN = Math.max(LETTER, Math.ceil((cur.contentBottom() + 0.02) / LETTER) * LETTER);
        if (Math.abs(hN - cur.hN) > 1e-3) {
          const before = { hN: cur.page.hN == null ? null : cur.page.hN };
          const p = Object.assign({}, cur.page, { hN }); cur.setPage(p); idx.pages.set(cur.id, p);
          await patch('pg:' + cur.id, { hN });
          changes.push({ _id: 'pg:' + cur.id, before, after: { hN } });
        }
      }
      // 2. the file's pages go right after it
      const pages = pagesOf(this.nbId);
      const i = cur ? pages.findIndex(p => idOf(p._id) === cur.id) : pages.length - 1;
      let prev = pages[i] ? pages[i].order : '';
      const next = pages[i + 1] ? pages[i + 1].order : '';
      const docs = ars.map((ar, k) => { prev = orderBetween(prev, next); return { nb: this.nbId, order: prev, del: false, doc: { f: fileId, p: picture ? 0 : k + 1, ar: Math.round(ar * 1e5) / 1e5 } }; });
      // 3. an endless notes page follows the file (unless one is already there), so you can keep writing
      if (!next || !isStretch(pages[i + 1])) docs.push({ nb: this.nbId, order: orderBetween(prev, ''), del: false, tpl: (cur && cur.page.tpl) || this.nb.tpl || setting('defaultTemplate'), size: 'stretch' });
      pr.set(0.75, 'Adding pages…');
      const made = [];
      for (const d of docs) made.push(await store.create('page', d));
      for (const id of made) changes.push({ _id: 'pg:' + id, before: { del: true }, after: { del: false } });
      this.pushHistory({ label: 'Insert ' + file.name, changes, page: true });
      pr.done();
      this.renderPages();
      const first = made[0];
      if (first) setTimeout(() => this.scrollToPage(first), 80);
      snack(`Inserted ${ars.length} page${ars.length === 1 ? '' : 's'} from “${file.name}”`, { ms: 3500 });
    } catch (e) { pr.done(); console.error(e); errSnack(e); }
  }

  // ---- collapse a finished file: its pages fold into one bar ----
  applyCollapse() {
    for (const b of [...this.pagesEl.querySelectorAll('.file-bar')]) b.remove();
    const col = new Set(this.nb.kind === 'notes' ? (this.nb.collapsed || []) : []);
    let i = 0;
    while (i < this.order.length) {
      const pv = this.views.get(this.order[i]); const f = pv && pv.page.doc && pv.page.doc.f;
      if (!f) { if (pv) pv.el.classList.remove('pg-folded'); i++; continue; }
      const grp = [];
      while (i < this.order.length) { const q = this.views.get(this.order[i]); if (!q || !q.page.doc || q.page.doc.f !== f) break; grp.push(q); i++; }
      const folded = col.has(f);
      for (const q of grp) q.el.classList.toggle('pg-folded', folded);
      if (folded) {
        const file = idx.files.get(f);
        this.pagesEl.insertBefore(h('button.file-bar', { onclick: () => this.setCollapsed(f, false), title: 'Show this file again' },
          icon('file', 18), h('b', file ? file.name : 'File'), h('span', `${grp.length} page${grp.length === 1 ? '' : 's'}`), h('div.grow'), h('span.file-bar-open', 'Expand')), grp[0].el);
      }
    }
  }
  // Around an inserted file: keep writing on the page before it, or start a notes page after it
  applyBridges() {
    for (const b of [...this.pagesEl.querySelectorAll('.pg-bridge')]) b.remove();
    if (this.nb.kind !== 'notes') return;
    for (let i = 0; i < this.order.length; i++) {
      const pv = this.views.get(this.order[i]), nx = this.views.get(this.order[i + 1]);
      if (!pv) continue;
      const p = pv.page, n = nx && nx.page;
      if (isStretch(p) && n && n.doc) {
        pv.el.after(h('button.pg-bridge', { title: 'Make this page one page longer', onclick: () => this.continuePage(pv) }, icon('plus', 16), 'Keep writing on this page'));
      }
      const lastOfFile = p.doc && !(n && n.doc && n.doc.f === p.doc.f);
      if (lastOfFile && !(n && isStretch(n))) {
        const anchor = pv.el.classList.contains('pg-folded') ? pv.el.previousElementSibling && pv.el.previousElementSibling.classList.contains('file-bar') ? pv.el : pv.el : pv.el;
        anchor.after(h('button.pg-bridge', { title: 'Add an endless notes page after this file', onclick: () => this.addNotesPage(pv.id, (this.nb.tpl && this.nb.tpl !== 'blank') ? this.nb.tpl : setting('defaultTemplate')) }, icon('plus', 16), 'Notes page after this file'));
      }
    }
  }
  continuePage(pv) {
    this.setPageFields(pv, { hN: Math.round((pv.hN + LETTER) * 1e4) / 1e4 }, 'Extend page');
    setTimeout(() => { const top = pv.el.offsetTop + (pv.hN - LETTER) * pv.W - this.scroller.clientHeight * 0.3; this.scroller.scrollTo({ top, behavior: 'smooth' }); }, 60);
  }
  setCollapsed(f, on) {
    const s = new Set(this.nb.collapsed || []); if (on) s.add(f); else s.delete(f);
    const v = [...s];
    this.nb = Object.assign({}, this.nb, { collapsed: v });
    patch('nb:' + this.nbId, { collapsed: v }).catch(() => {});
    this.applyCollapse(); this.applyBridges();
    for (const pv of this.views.values()) this.renderPageHead(pv);
    if (on) toast('File collapsed', 900);
  }
  firstOfFile(pv) {
    const p = pv.page; if (!p.doc || this.nb.kind !== 'notes') return false;
    const prev = idx.pages.get(this.order[this.order.indexOf(pv.id) - 1]);
    return !(prev && prev.doc && prev.doc.f === p.doc.f);
  }

  // ---- writing space inside a file page (below a problem, say); it grows like a notes page ----
  armGap(pv) {
    if (this.gapArm) this.gapArm.el.classList.remove('gap-arm');
    this.gapArm = pv; pv.el.classList.add('gap-arm');
    toast('Tap the page where the space should go', 2600);
    clearTimeout(this.gapArmT); this.gapArmT = setTimeout(() => { if (this.gapArm) { this.gapArm.el.classList.remove('gap-arm'); this.gapArm = null; } }, 15000);
  }
  async placeGap(pv, worldY) {
    pv.el.classList.remove('gap-arm'); this.gapArm = null; clearTimeout(this.gapArmT);
    const r = regionAt(pv.regions, 0.5, worldY);
    if (!r) return;
    if (r.kind === 'gap') { this.setPageFields(pv, { gaps: pv.page.gaps.map(g => g.id === r.gap ? Object.assign({}, g, { h: Math.round((g.h + 0.25) * 1e5) / 1e5 }) : g) }, 'Extend space'); return; }
    if (r.kind !== 'doc') return;
    const cut = Math.round(Math.min(r.ar - 0.01, Math.max(0.01, worldY - r.oy)) * 1e5) / 1e5;
    const g = { id: rid(6), y: cut, h: 0.32 };
    const newId = 'doc~' + g.id;
    // ink on this part of the sheet that sits below the cut now belongs to the part below the new space
    const moves = [];
    for (const S of pv.strokes.values()) {
      if (S.del || S.rg !== r.id) continue;
      if ((S.box[1] + S.box[3]) / 2 - r.oy > cut) moves.push({ _id: S.id, before: { rg: r.id }, after: { rg: newId } });
    }
    for (const it of pv.itemList) {
      if (it.del || (it.rg || 'doc') !== r.id) continue;
      if (it.y + (it.h || 0.05) / 2 > cut) moves.push({ _id: it._id, before: { rg: r.id }, after: { rg: newId } });
    }
    const before = pv.page.gaps || null, gaps = (pv.page.gaps || []).concat([g]);
    const p = Object.assign({}, pv.page, { gaps }); pv.setPage(p); idx.pages.set(pv.id, p);
    for (const m of moves) pv.localPatch(m._id, m.after);
    const map = { ['pg:' + pv.id]: { gaps } }; for (const m of moves) map[m._id] = m.after;
    this.pushHistory({ label: 'Insert space', changes: [{ _id: 'pg:' + pv.id, before: { gaps: before }, after: { gaps } }, ...moves], pid: pv.id });
    await patchMany(map);
    this.pageChanged(pv); this.renderStripSoon();
    snack('Writing space added. Drag its bar to resize, × to delete.', { action: 'Undo', onAction: () => this.undo(), ms: 6000 });
  }
  async removeGap(pv, gid) {
    const regions = pv.regions, gi = regions.findIndex(q => q.id === 'gap~' + gid); if (gi < 1) return;
    const above = regions[gi - 1].id, below = 'doc~' + gid;
    const changes = [];
    for (const S of pv.strokes.values()) {
      if (S.del) continue;
      if (S.rg === 'gap~' + gid) changes.push({ _id: S.id, before: { del: false }, after: { del: true } });
      else if (S.rg === below) changes.push({ _id: S.id, before: { rg: below }, after: { rg: above } });
    }
    for (const it of pv.itemList) {
      if (it.del) continue;
      if (it.rg === 'gap~' + gid) changes.push({ _id: it._id, before: { del: false }, after: { del: true } });
      else if (it.rg === below) changes.push({ _id: it._id, before: { rg: below }, after: { rg: above } });
    }
    const before = pv.page.gaps, gaps = before.filter(g => g.id !== gid);
    for (const c of changes) pv.localPatch(c._id, c.after);
    const p = Object.assign({}, pv.page, { gaps }); pv.setPage(p); idx.pages.set(pv.id, p);
    const map = { ['pg:' + pv.id]: { gaps } }; for (const c of changes) map[c._id] = c.after;
    this.pushHistory({ label: 'Remove space', changes: [{ _id: 'pg:' + pv.id, before: { gaps: before }, after: { gaps } }, ...changes], pid: pv.id });
    await patchMany(map);
    this.pageChanged(pv); this.renderStripSoon();
    snack('Writing space deleted.', { action: 'Undo', onAction: () => this.undo(), ms: 6000 });
  }

  showToolbar(on) {
    this.toolbar.classList.toggle('hidden', !on);
    this.mini.classList.toggle('on', !on);
    this.el.classList.toggle('tb-hidden', !on);
    localStorage.setItem('nd.tbHidden', on ? '0' : '1');
  }
  syncToolbar() {
    const T = tool();
    this.toolbar.querySelectorAll('[data-tool]').forEach(b => b.classList.toggle('on', b.dataset.tool === T.mode));
    clear(this.swatches);
    const keys = ['ink', 'blue', 'red', 'green', 'orange'];
    const isHl = T.mode === 'hl';
    for (const k of keys) {
      const col = k === 'ink' ? pal().ink : PEN[k];
      const b = h('button.sw', { 'aria-label': k, title: k === 'ink' ? (isHl ? 'Yellow' : 'Ink') : k[0].toUpperCase() + k.slice(1), onclick: () => this.pickColor(k) });
      if (!isHl && k === 'ink') { b.classList.add('sw-auto'); b.title = 'Auto: black on light pages, white on dark'; }
      else b.style.background = isHl ? { ink: '#FFE45C', blue: '#9FD3FF', red: '#FFB0B0', green: '#AEF0B8', orange: '#FFD08A' }[k] : col;
      if (T.color === k) b.classList.add('on');
      this.swatches.appendChild(b);
    }
    for (const c of (T.custom || [])) {
      const b = h('button.sw', { title: c, onclick: () => this.pickColor(c) }); b.style.background = c;
      if (T.color === c) b.classList.add('on');
      this.swatches.appendChild(b);
    }
    // Keep the colour picker outside the scrolling swatches. Reset it for repeat picks.
    this.customPicker.value = '#7c3aed';
    const wv = T.mode === 'hl' ? (T.hlWidth || 1) : (T.width || 1), dot = Math.min(16, 3 + wv * 3);
    const dotEl = h('span.wdot', { style: { width: dot + 'px', height: dot + 'px' } });
    if (T.mode === 'glow') dotEl.style.boxShadow = `0 0 0 3px ${T.glowC || '#FFE45C'}`;
    clear(this.widthBtn); this.widthBtn.append(dotEl, 'Size');
    this.fingerChk.checked = !!T.finger;
    this.el.classList.toggle('finger', !!T.finger);
    for (const pv of this.views.values()) {
      pv.ov.style.touchAction = T.finger ? 'none' : 'pan-y';
      pv.ov.dataset.mode = T.mode;
      if (pv.sel && T.mode !== 'lasso' && !pv.dragging) { /* keep selection visible until next action */ }
    }
    this.pasteBtn.style.display = this.app.clipboard ? '' : 'none';
    // A pen preset or the colour picker may select a swatch outside the visible strip.
    if (T.custom?.length || this.app.clipboard) {
      const list = this.swatches, selected = list.querySelector('.on');
      if (selected && list.clientWidth && list.scrollWidth > list.clientWidth) {
        const left = selected.offsetLeft - 4, right = selected.offsetLeft + selected.offsetWidth + 4;
        if (left < list.scrollLeft) list.scrollLeft = left;
        else if (right > list.scrollLeft + list.clientWidth) list.scrollLeft = right - list.clientWidth;
      }
    }
    this.syncUndo(); this.syncZoom();
  }
  pickColor(k) {
    const T = tool();
    // recolour an active lasso selection instead of changing the pen, if there is one
    const pv = [...this.views.values()].find(v => v.sel);
    if (pv && T.mode === 'lasso') { pv.recolorSel(k); return; }
    setColor(k);
  }
  widthMenu(anchor) { this.penPanel(anchor); }
  // ---- pen / highlighter / glow pen settings: size, style, colours, combos, pressure ----
  penPanel(anchor) {
    if (this.pp) { this.closePen(); return; }
    const box = h('div.penpop');
    let quiet = false;
    const sw = (col, on, title, fn) => { const b = h('button.pp-sw' + (on ? '.on' : ''), { title, 'aria-label': title, onclick: fn }); b.style.background = col; return b; };
    const penCol = c => c === 'ink' ? pal().ink : (PEN[c] || c);
    const sample = (st, wMul, col, glow, w = 200, hh = 44) => {
      const c = h('canvas.pp-prev'); c.width = w * 2; c.height = hh * 2; c.style.width = w + 'px'; c.style.height = hh + 'px';
      const g = c.getContext('2d'); g.scale(2, 2); g.lineCap = 'round'; g.lineJoin = 'round';
      const pts = []; for (let i = 0; i <= 60; i++) { const t = i / 60; pts.push([10 + t * (w - 20), hh / 2 + Math.sin(t * Math.PI * 2.2) * (hh * 0.26), 0.15 + 0.85 * Math.sin(t * Math.PI)]); }
      const base = 2.2 * wMul;
      if (glow) { g.globalAlpha = 0.75; g.strokeStyle = glow; g.lineWidth = base * GLOW_W; g.beginPath(); pts.forEach((q, i) => g[i ? 'lineTo' : 'moveTo'](q[0], q[1])); g.stroke(); g.globalAlpha = 1; }
      g.strokeStyle = col;
      for (let i = 1; i < pts.length; i++) { g.lineWidth = st === 'hl' ? 14 * wMul : base * penFactor(st, pts[i][2]); g.beginPath(); g.moveTo(pts[i - 1][0], pts[i - 1][1]); g.lineTo(pts[i][0], pts[i][1]); g.stroke(); }
      return c;
    };
    const render = () => {
      clear(box);
      const T = tool(), m = T.mode === 'hl' ? 'hl' : T.mode === 'glow' ? 'glow' : 'pen';
      const hlCol = T.color && T.color[0] === '#' ? T.color : ({ ink: '#FFE45C', blue: '#9FD3FF', red: '#FFB0B0', green: '#AEF0B8', orange: '#FFD08A' }[T.color] || '#FFE45C');
      const col = m === 'hl' ? hlCol : penCol(T.color);
      const wv = m === 'hl' ? (T.hlWidth || 1) : (T.width || 1);
      const prev = h('div.pp-prevbox', sample(m === 'hl' ? 'hl' : (T.style || 'fountain'), wv, col, m === 'glow' ? T.glowC : null, 236, 48));
      const num = h('span.pp-num', Math.round(wv * 100) + '%');
      const range = h('input.pp-range', { type: 'range', min: '0.4', max: m === 'hl' ? '3' : '4', step: '0.05', value: String(wv), 'aria-label': 'Size',
        oninput: e => { const v = +e.target.value; quiet = true; (m === 'hl' ? setHlWidth : setWidth)(v); quiet = false; num.textContent = Math.round(v * 100) + '%';
          clear(prev); prev.append(sample(m === 'hl' ? 'hl' : (tool().style || 'fountain'), v, col, m === 'glow' ? tool().glowC : null, 236, 48)); } });
      const tabs = h('div.pp-tabs', ...[['pen', 'Pen'], ['glow', 'Glow pen'], ['hl', 'Highlighter']].map(([k, l]) => h('button' + (m === k ? '.on' : ''), { onclick: () => setMode(k) }, l)));
      box.append(tabs, prev, h('div.pp-h', 'Size', num), h('div.pp-row', h('button.pp-step', { 'aria-label': 'Smaller', onclick: () => (m === 'hl' ? setHlWidth : setWidth)(Math.max(0.4, wv - 0.1)) }, '−'), range,
        h('button.pp-step', { 'aria-label': 'Bigger', onclick: () => (m === 'hl' ? setHlWidth : setWidth)(Math.min(m === 'hl' ? 3 : 4, wv + 0.1)) }, '+')),
        h('div.pp-row.pp-presets', ...(m === 'hl' ? [[0.6, 'Thin'], [1, 'Normal'], [1.6, 'Wide'], [2.4, 'Huge']] : [[0.6, 'Fine'], [1, 'Normal'], [1.5, 'Bold'], [2.2, 'Marker']]).map(([v, l]) =>
          h('button' + (Math.abs(wv - v) < 0.01 ? '.on' : ''), { onclick: () => (m === 'hl' ? setHlWidth : setWidth)(v) }, l))));
      if (m !== 'hl') {
        box.append(h('div.pp-h', 'Pen style'), h('div.pp-styles', ...PEN_STYLES.map(([k, l]) =>
          h('button.pp-style' + ((T.style || 'fountain') === k ? '.on' : ''), { onclick: () => setPenStyle(k) }, sample(k, 1.2, col, null, 96, 30), h('span', l)))));
      }
      if (m === 'glow') {
        box.append(h('div.pp-h', 'Glow colour'), h('div.pp-row.pp-wrap', ...GLOW_COLORS.map(c => sw(c, T.glowC === c, c, () => setGlowColor(c))),
          h('label.pp-sw.pp-add', { title: 'Any colour' }, icon('plus', 14), h('input', { type: 'color', value: T.glowC || '#FFE45C', onchange: e => setGlowColor(e.target.value) }))));
        const combo = (pen, glow, label, rm) => h('div.pp-combo' + (T.color === pen && T.glowC === glow ? '.on' : ''),
          h('button.pp-combo-b', { title: label, onclick: () => setCombo(pen, glow) }, h('span.pp-combo-g', { style: { background: glow } }, h('span.pp-combo-p', { style: { background: penCol(pen) } })), h('span', label)),
          rm ? h('button.pp-x', { title: 'Remove this combo', 'aria-label': 'Remove', onclick: rm }, '×') : null);
        box.append(h('div.pp-h', 'Combos'), h('div.pp-combos', ...GLOW_COMBOS.map(([l, p, g]) => combo(p, g, l)),
          ...(T.combos || []).map((x, i) => combo(x.c, x.g, 'Mine', () => removeCombo(i))),
          h('button.pp-save', { onclick: () => { saveCombo(); toast('Combo saved', 900); } }, icon('plus', 14), 'Save current')));
      }
      if (m === 'hl') box.append(h('div.pp-note', 'Pick the highlighter colour in the toolbar. Each tool keeps its own colour and size.'));
      else box.append(h('div.pp-h', 'Pencil pressure'), h('div.pp-tabs', ...[['light', 'Light touch'], ['medium', 'Medium'], ['firm', 'Firm']].map(([k, l]) =>
        h('button' + ((setting('pressure') || 'medium') === k ? '.on' : ''), { onclick: () => { setSetting('pressure', k); render(); } }, l))),
        h('div.pp-note', 'Light touch: thick lines come easily. Firm: you need to press harder for thick lines.'));
    };
    render();
    document.body.appendChild(box); this.pp = box;
    const off = tools.on('change', () => { if (!quiet && this.pp === box) render(); });
    const place = () => {
      const a = anchor.getBoundingClientRect(), r = box.getBoundingClientRect();
      let x = a.left + a.width / 2 - r.width / 2, y = a.bottom + 8;
      if (y + r.height > innerHeight - 8) y = a.top - r.height - 8;
      if (y < 8) { y = Math.max(8, Math.min(innerHeight - r.height - 8, a.top)); x = a.right + 8; if (x + r.width > innerWidth - 8) x = a.left - r.width - 8; }
      box.style.left = Math.max(8, Math.min(innerWidth - r.width - 8, x)) + 'px'; box.style.top = Math.max(8, y) + 'px';
    };
    place();
    const away = ev => { if (!box.contains(ev.target) && !anchor.contains(ev.target)) this.closePen(); };
    const esc = ev => { if (ev.key === 'Escape') this.closePen(); };
    setTimeout(() => { document.addEventListener('pointerdown', away, true); document.addEventListener('keydown', esc); }, 0);
    this.ppOff = () => { off(); document.removeEventListener('pointerdown', away, true); document.removeEventListener('keydown', esc); };
  }
  closePen() { if (this.pp) { this.pp.remove(); this.pp = null; } if (this.ppOff) { this.ppOff(); this.ppOff = null; } }
  syncUndo() { if (this.undoBtn) { this.undoBtn.disabled = !this.undoStack.length; this.redoBtn.disabled = !this.redoStack.length; } }
  syncZoom() { if (this.zl) this.zl.textContent = Math.round(((this.active && this.active.v.s) || 1) * 100) + '%'; }
  syncStatus() {
    if (!this.statusEl) return;
    const s = sync.state;
    const map = {
      off: ['Saved here', 'local', 'Saved on this device. It does not sync.'], synced: ['Synced', 'ok', 'Saved and synced with your server'], syncing: ['Syncing…', 'busy', 'Sending your changes to your server'],
      offline: [`Offline${s.pending ? ` · ${s.pending} waiting` : ''}`, 'warn', 'Saved on this device. It syncs when the server is back.'],
      error: ['Sync problem', 'err', 'Saved on this device. Syncing failed and is retrying.'], auth: ['Sign in to sync', 'warn', 'Saved on this device. Sign in again in Settings to sync.'],
    }[s.status] || ['', '', ''];
    this.statusEl.textContent = map[0]; this.statusEl.dataset.kind = map[1]; this.statusEl.title = map[2];
  }
  clearTap() {
    const b = this.clearBtn;
    if (b.dataset.arm !== '1') { b.dataset.arm = '1'; b.textContent = 'Tap again'; b.classList.add('armed'); this.clearT = setTimeout(() => { b.dataset.arm = '0'; b.textContent = 'Clear page'; b.classList.remove('armed'); }, 2500); return; }
    clearTimeout(this.clearT); b.dataset.arm = '0'; b.textContent = 'Clear page'; b.classList.remove('armed');
    const pv = this.active || this.currentPage(); if (!pv) return;
    const ch = [];
    for (const S of pv.list) if (!S.del) ch.push({ _id: S.id, before: { del: false }, after: { del: true } });
    for (const it of pv.itemList) if (!it.del) ch.push({ _id: it._id, before: { del: false }, after: { del: true } });
    pv.clearSel();
    this.commit('Clear page', ch, pv, true);
    pv.resetZoom();
  }

  // ---------------- selection menu ----------------
  showSelMenu(pv) {
    if (!pv.sel) { this.hideSelMenu(pv); return; }
    this.selPv = pv;
    const m = this.selMenu; clear(m);
    const b = (ic, label, fn, cls = '') => h('button.selm-b' + cls, { title: label, onclick: e => { e.stopPropagation(); fn(); } }, icon(ic, 18), h('span', label));
    m.append(...[
      b('copy', 'Copy', () => { this.app.clipboard = pv.copySel(); toast('Copied'); this.syncToolbar(); }),
      b('cut', 'Cut', () => { this.app.clipboard = pv.copySel(); pv.deleteSel(); toast('Cut'); this.syncToolbar(); }),
      b('dup', 'Duplicate', () => { const c = pv.copySel(); const bx = pv.selBox(); pv.clearSel(); pv.paste(c, bx[0] + 0.03, bx[1] + 0.03); }),
      h('span.selm-sep'),
      ...['ink', 'blue', 'red', 'green', 'orange'].map(k => { const s = h('button.sw.small', { title: 'Recolour', onclick: e => { e.stopPropagation(); pv.recolorSel(k); } }); if (k === 'ink') s.classList.add('sw-auto'); else s.style.background = PEN[k]; return s; }),
      h('span.selm-sep'),
      pv.page.slide ? b('anchor', pv.sel && [...pv.sel.ids].every(id => (pv.strokes.get(id) || {}).rg === 'pad') ? 'Pin to slide' : 'Pin to notes', () => {
        const toPad = !(pv.sel && [...pv.sel.ids].every(id => (pv.strokes.get(id) || {}).rg === 'pad'));
        const n = pv.anchorSel(toPad ? 'pad' : 'slide'); toast(n ? (toPad ? 'Now moves with the notes pad' : 'Now stays on the slide') : 'Already anchored there'); this.showSelMenu(pv);
      }) : null,
      b('trash', 'Delete', () => pv.deleteSel(), '.danger'),
    ].filter(Boolean));
    m.classList.add('on');
    this.positionSelMenu(pv);
  }
  hideSelMenu(pv, temp) { if (!pv || this.selPv === pv) { this.selMenu.classList.remove('on'); if (!temp) this.selPv = null; } }
  positionSelMenu(pv) {
    if (this.selPv !== pv || !pv.sel || !this.selMenu.classList.contains('on')) return;
    const b = pv.selBox(); const [x0, y0] = pv.toScreen(b[0], b[1]); const [x1, y1] = pv.toScreen(b[2], b[3]);
    const m = this.selMenu, mw = m.offsetWidth, mh = m.offsetHeight;
    let x = (x0 + x1) / 2 - mw / 2, y = y0 - mh - 18;
    if (y < 60) y = y1 + 20;
    x = Math.max(8, Math.min(innerWidth - mw - 8, x)); y = Math.max(56, Math.min(innerHeight - mh - 130, y));
    m.style.left = x + 'px'; m.style.top = y + 'px';
  }
  pasteHere() {
    const clip = this.app.clipboard; if (!clip) return;
    const pv = this.active || this.currentPage(); if (!pv) return;
    const vy = pv.v.oy + Math.max(0, (this.scroller.scrollTop - pv.el.offsetTop) / pv.W) + 0.1;
    const x = Math.max(0.02, Math.min(0.98 - clip.w, 0.5 - clip.w / 2));
    pv.paste(clip, x, Math.min(pv.hN - clip.h - 0.02, vy));
  }

  // ---------------- images ----------------
  async insertImage(file) {
    const files = file ? [file] : await pickFiles({ accept: 'image/*', multiple: false });
    if (!files.length) return;
    const pv = this.active || this.currentPage(); if (!pv) return;
    const f = files[0];
    const bmp = await imageFromBlob('tmp:' + rid(), async () => f);
    const info = await putBlob(f);
    this.images.set('img:' + info.ch.join(','), bmp);
    const iw = bmp.width || bmp.naturalWidth, ih = bmp.height || bmp.naturalHeight;
    const center = [0.5, pv.v.oy + Math.max(0.15, (this.scroller.scrollTop - pv.el.offsetTop + this.scroller.clientHeight / 2) / pv.W)];
    center[1] = Math.min(center[1], pv.hN - 0.1);
    await pv.addImage(info, iw, ih, center);
  }
  ensureItemImage(it, cb) {
    if (!it.img) return;
    const key = 'img:' + it.img.ch.join(',');
    if (this.images.has(key)) return;
    this.images.set(key, null);
    imageFromBlob(key, () => getBlob({ ch: it.img.ch, mime: it.img.mime })).then(b => { this.images.set(key, b); cb && cb(); }).catch(() => this.images.delete(key));
  }
  // slide / PDF page / picture backgrounds, re-rendered sharper when zoomed in
  ensureDocImage(src, wantPx, cb) {
    const key = src.f + '#' + src.p;
    const have = this.images.get(key);
    const haveW = have ? (have.width || 0) : 0;
    if (src.p === 0) {
      if (have || this.imgWant.has(key)) return;
      this.imgWant.set(key, 1);
      const f = idx.files.get(src.f); if (!f) return;
      imageFromBlob(key, () => getBlob(f.cur)).then(b => { this.images.set(key, b); cb(); }).catch(e => console.warn(e));
      return;
    }
    if (haveW >= wantPx * 0.9) return;
    if (!have) { const any = anyRendered(src.f, src.p); if (any) this.images.set(key, any); }
    const want = Math.min(4096, Math.ceil(wantPx / 256) * 256);
    if ((this.imgWant.get(key) || 0) >= want) return;
    this.imgWant.set(key, want);
    renderPdfPage(src.f, src.p, want).then(c => {
      const cur = this.images.get(key);
      if (!cur || (cur.width || 0) < c.width) { this.images.set(key, c); cb(); }
    }).catch(e => { console.warn('render', e); this.imgWant.delete(key); });
  }

  // ---------------- page changes: thumbnails, snapshots, modified time ----------------
  pageChanged(pv) {
    this.dirty.add(pv.id);
    this.thumbs.delete(pv.id);
    this.renderStripSoon();
    if (this.panelOpen) this.renderPanelSoon();
    clearTimeout(this.snapT); this.snapT = setTimeout(() => this.flushSnapshots(), 60000);
    this.touchNb();
  }
  touchNb = debounce(() => { patch('nb:' + this.nbId, { mt: Date.now() }).catch(() => {}); }, 4000);
  flushSnapshots() {
    for (const pid of this.dirty) { const pv = this.views.get(pid); if (pv && pv.loaded) snapshotPage(pid, pv.snapshotData()).catch(() => {}); }
    this.dirty.clear();
  }
  async thumbFor(pid, width = 180) {
    if (this.thumbs.has(pid)) return this.thumbs.get(pid);
    const p = idx.pages.get(pid); if (!p) return null;
    const pv = this.views.get(pid);
    let strokes, items;
    if (pv && pv.loaded) { strokes = pv.list.map(S => S.doc); items = pv.itemList; }
    else { const ink = await loadInk(pid); strokes = ink.strokes; items = ink.items; }
    const imgs = new Map(this.images);
    for (const r of regionsOf(p)) {
      const src = r.kind === 'slide' ? p.slide : r.kind === 'doc' ? p.doc : null;
      if (!src) continue;
      const key = src.f + '#' + src.p;
      try {
        if (src.p === 0) { const f = idx.files.get(src.f); if (f) imgs.set(key, await imageFromBlob(key, () => getBlob(f.cur))); }
        else if (!imgs.get(key)) imgs.set(key, await renderPdfPage(src.f, src.p, Math.max(256, width * 2 * r.w)));
      } catch (e) { /* not on this device yet */ }
    }
    for (const it of items) if (it.kind === 'image' && it.img) {
      const key = 'img:' + it.img.ch.join(',');
      if (!imgs.get(key)) try { imgs.set(key, await imageFromBlob(key, () => getBlob({ ch: it.img.ch, mime: it.img.mime }))); } catch (e) { /* ignore */ }
    }
    const c = document.createElement('canvas');
    renderPageTo(c, p, strokes, items, width * Math.min(2, window.devicePixelRatio || 1), imgs);
    const url = c.toDataURL('image/jpeg', 0.82);
    c.width = 0;
    this.thumbs.set(pid, url);
    return url;
  }
  async saveCover() {
    const first = this.order[0]; if (!first) return;
    try { const url = await this.thumbFor(first, 220); if (url) await store.localPut(coverKey(this.nbId), { url, t: Date.now() }); } catch (e) { /* ignore */ }
  }

  // ---------------- slide strip ----------------
  renderStripSoon = debounce(() => this.renderStrip(), 400);
  async renderStrip() {
    if (this.nb.kind !== 'slides') return;
    const s = this.strip, key = this.order.join(',') + '|' + this.order.map(pid => (idx.pages.get(pid) || {}).bm ? 1 : 0).join('');
    if (this.stripKey === key && this.stripImgs) {
      // same slides: only refresh thumbnails whose page changed
      for (const pid of this.order) if (!this.thumbs.has(pid)) { const img = this.stripImgs.get(pid); this.thumbFor(pid, 120).then(u => { if (u && img) img.src = u; }); }
      return;
    }
    this.stripKey = key; this.stripImgs = new Map();
    const keep = s.scrollLeft;
    clear(s);
    for (const pid of this.order) {
      const p = idx.pages.get(pid); if (!p) continue;
      const img = h('img', { alt: '' });
      this.stripImgs.set(pid, img);
      const t = h('button.strip-t' + (pid === this.curPid ? '.on' : ''), { 'data-id': pid, title: 'Slide ' + (p.slide ? p.slide.p : ''), onclick: () => this.scrollToPage(pid) },
        img, h('span', String(p.slide ? p.slide.p : '')), p.bm ? h('i.strip-bm') : null);
      s.appendChild(t);
      this.thumbFor(pid, 120).then(u => { if (u) img.src = u; });
    }
    s.scrollLeft = keep;
  }
  highlightStrip() {
    if (this.nb.kind !== 'slides') return;
    for (const b of this.strip.children) b.classList.toggle('on', b.dataset.id === this.curPid);
    const on = this.strip.querySelector('.on'); if (on) { const r = on.offsetLeft - this.strip.clientWidth / 2 + on.clientWidth / 2; this.strip.scrollTo({ left: r, behavior: 'smooth' }); }
  }

  // ---------------- pages panel (thumbnails, reorder) ----------------
  togglePanel(on) {
    this.panelOpen = on == null ? !this.panelOpen : on;
    this.el.classList.toggle('panel-open', this.panelOpen);
    if (this.panelOpen) this.renderPanel();
    setTimeout(() => this.onResize(), 260);
  }
  renderPanelSoon = debounce(() => this.renderPanel(), 500);
  renderPanel() {
    const list = this.panel.querySelector('.ed-panel-list'); clear(list);
    this.order.forEach((pid, i) => {
      const p = idx.pages.get(pid); if (!p) return;
      const img = h('img', { alt: '' });
      const card = h('div.pthumb' + (pid === this.curPid ? '.on' : ''), { 'data-id': pid },
        h('div.pthumb-img', img, p.bm ? h('i.strip-bm') : null),
        h('div.pthumb-l', h('span', p.slide ? `Slide ${p.slide.p}` : `${i + 1}`), h('button.pg-hbtn', { onclick: e => { e.stopPropagation(); this.pageMenu(this.views.get(pid), e.currentTarget); } }, icon('more', 16))));
      card.addEventListener('click', () => this.scrollToPage(pid));
      this.dragReorder(card, pid);
      list.appendChild(card);
      this.thumbFor(pid, 150).then(u => { if (u) img.src = u; });
    });
  }
  dragReorder(card, pid) {
    let st = null;
    card.addEventListener('pointerdown', e => {
      if (e.target.closest('button')) return;
      st = { y: e.clientY, x: e.clientX, t: setTimeout(() => { st && (st.go = true); card.classList.add('dragging'); }, e.pointerType === 'mouse' ? 120 : 380) };
    });
    card.addEventListener('pointermove', e => {
      if (!st) return;
      if (!st.go) { if (Math.hypot(e.clientX - st.x, e.clientY - st.y) > 8) { clearTimeout(st.t); st = null; } return; }
      e.preventDefault(); try { card.setPointerCapture(e.pointerId); } catch (x) { /* ignore */ }
      card.style.transform = `translateY(${e.clientY - st.y}px)`;
      st.dy = e.clientY - st.y;
    });
    const end = async e => {
      if (!st) return; clearTimeout(st.t);
      const s = st; st = null;
      card.classList.remove('dragging'); card.style.transform = '';
      if (!s.go || !s.dy) return;
      const cards = [...card.parentNode.children]; const r = card.getBoundingClientRect();
      const y = r.top + r.height / 2 + s.dy;
      let target = cards.findIndex(c => c !== card && c.getBoundingClientRect().top + c.clientHeight / 2 > y);
      if (target === -1) target = cards.length;
      const ids = this.order.filter(x => x !== pid);
      const before = cards[target] && cards[target] !== card ? cards[target].dataset.id : null;
      const at = before ? ids.indexOf(before) : ids.length;
      const prev = at > 0 ? idx.pages.get(ids[at - 1]).order : '';
      const next = at < ids.length ? idx.pages.get(ids[at]).order : '';
      const { orderBetween } = await import('./util.js');
      const nord = orderBetween(prev, next);
      const pv = this.views.get(pid);
      await this.commitPage(pv, { order: pv.page.order }, { order: nord }, 'Move page');
      this.renderPages();
    };
    card.addEventListener('pointerup', end); card.addEventListener('pointercancel', end);
  }

  // ---------------- page menu ----------------
  pageMenu(pv, anchor) {
    if (!pv) return;
    const p = pv.page, slide = !!p.slide, kind = this.nb.kind;
    const items = [];
    if (kind === 'notes') {
      items.push({ label: 'Insert page after', icon: 'plus', onClick: () => this.addNotesPage(pv.id) });
      items.push({ label: 'Duplicate page', icon: 'dup', onClick: () => this.duplicate(pv) });
    }
    if (slide && p.nopad) items.push({ label: 'Add notes', icon: 'plus', onClick: () => this.commitPage(pv, { nopad: true }, { nopad: null }, 'Add notes') });
    if (slide && !p.nopad) {
      items.push({ label: 'Delete notes area', icon: 'trash', onClick: () => this.removeNotes(pv) });
    }
    if (p.doc) {
      items.push({ label: 'Insert writing space…', icon: 'plus', onClick: () => this.armGap(pv) });
      (p.gaps || []).slice().sort((a, b) => a.y - b.y).forEach((g, k) => items.push({ label: `Remove space ${k + 1} (and its writing)`, icon: 'minus', onClick: () => this.removeGap(pv, g.id) }));
      if (this.firstOfFile(pv)) items.push({ label: 'Collapse this file', icon: 'minus', onClick: () => this.setCollapsed(p.doc.f, true) });
    }
    if (!p.doc) {
      items.push({ label: slide ? 'Notes paper' : 'Template', icon: 'template', sub: TEMPLATES.map(([k, l]) => ({ label: l, checked: (p.tpl || 'ruled') === k, onClick: () => this.setPageFields(pv, { tpl: k }, 'Template') })) });
    }
    if (kind === 'notes') items.push({ label: 'Page size', icon: 'resize', sub: SIZES.map(([k, l]) => ({ label: l, checked: (p.size || 'stretch') === k, onClick: () => this.setPageFields(pv, { size: k }, 'Page size') })) });
    if (slide) items.push({ label: p.layout === 'beside' ? 'Notes below the slide' : 'Notes beside the slide', icon: p.layout === 'beside' ? 'layoutBelow' : 'layoutBeside', onClick: () => this.toggleLayout(pv) });
    items.push({ label: 'Page history', icon: 'history', onClick: () => this.pageHistory(pv) });
    items.push({ label: 'Export this page', icon: 'export', onClick: () => this.exportPdf([pv.id]) });
    items.push({ sep: true });
    items.push({ label: 'Clear ink on this page', icon: 'serase', onClick: async () => { if (await confirmDlg('Clear this page?', 'Removes all ink, text and images from this page. You can undo it.', { ok: 'Clear', danger: true })) { this.active = pv; this.clearBtn.dataset.arm = '1'; this.clearTap(); } } });
    if (kind !== 'ann') items.push({ label: slide ? 'Delete slide + notes' : 'Delete page', icon: 'trash', danger: true, onClick: () => this.deletePage(pv) });
    menu(anchor, items, { align: 'right' });
  }
  async duplicate(pv) {
    const nid = await duplicatePage(pv.id);
    this.pushHistory({ label: 'Duplicate page', changes: [{ _id: 'pg:' + nid, before: { del: true }, after: { del: false } }] });
    this.renderPages(); setTimeout(() => this.scrollToPage(nid), 60);
  }
  async deletePage(pv, { animate = true } = {}) {
    const label = pv.page.slide ? `Slide ${pv.page.slide.p} deleted` : 'Page deleted';
    if (animate) { pv.el.classList.add('removing'); await new Promise(r => setTimeout(r, 220)); }
    pv.page = Object.assign({}, pv.page, { del: true });
    const pid = pv.id;
    this.pushHistory({ label: pv.page.slide ? 'Delete slide' : 'Delete page', changes: [{ _id: 'pg:' + pid, before: { del: false }, after: { del: true } }], pid });
    await patch('pg:' + pid, { del: true, delAt: Date.now() });
    this.renderPages();
    snack(label, { action: 'Undo', onAction: () => this.restorePages([pid]) });
  }
  // put deleted pages back exactly where they were (their place in the order never changes)
  async restorePages(ids) {
    if (!ids.length) return;
    this.pushHistory({ label: 'Restore page', changes: ids.map(id => ({ _id: 'pg:' + id, before: { del: true }, after: { del: false } })) });
    await patchMany(Object.fromEntries(ids.map(id => ['pg:' + id, { del: false }])));
    this.renderPages();
    toast(ids.length === 1 ? 'Page is back' : `${ids.length} pages are back`);
    setTimeout(() => this.scrollToPage(ids[0]), 80);
  }
  deletedDlg() {
    const month = 30 * 864e5;
    const gone = pagesOf(this.nbId, { withDeleted: true }).filter(p => p.del && (!p.delAt || Date.now() - p.delAt < month)).sort((a, b) => (b.delAt || 0) - (a.delAt || 0));
    const list = h('div.del-list');
    dialog({ title: 'Recently deleted pages', body: [h('p.dlg-text', gone.length ? 'Pages and slides you deleted from this notebook in the last 30 days, with their notes. Restore puts one back where it was.' : 'Nothing was deleted from this notebook in the last 30 days.'), list], actions: [{ label: 'Done', primary: true, value: null }] });
    for (const p of gone) {
      const id = idOf(p._id), f = p.slide ? idx.files.get(p.slide.f) : p.doc ? idx.files.get(p.doc.f) : null;
      const name = p.slide ? `Slide ${p.slide.p}` : p.doc ? `${f ? f.name : 'File'} p.${p.doc.p || 1}` : 'Notes page';
      const row = h('div.del-row', h('div.del-t', h('b', name), h('small', p.delAt ? 'Deleted ' + fmtWhen(p.delAt) : 'Deleted a while ago')),
        h('button.btn.sm', { onclick: async () => { await this.restorePages([id]); row.remove(); } }, icon('restore', 16), 'Restore'));
      list.appendChild(row);
    }
  }
  // ---- palm rejection: the Pencil's recent activity, shared by every page ----
  penRecent(ms = 900) { return this.penDown || Date.now() - (this.penAt || 0) < ms; }
  penStart() {
    this.penDown = true; this.penAt = Date.now();
    // the Pencil wins: stop anything a resting palm started, and freeze the page so it can't drift
    for (const pv of this.views.values()) { pv.pinch = null; pv.mt = null; pv.ft = null; pv.lastTap = null; if (pv.sw) pv.swipeCancel(); }
    this.scroller.style.overflowY = 'hidden';
  }
  penEnd() { this.penDown = false; this.penAt = Date.now(); this.scroller.style.overflowY = ''; }
  swipeEnabled(pv) { return this.nb.kind === 'slides' && !!pv.page.slide; }
  // a swipe only asks; deleting takes a tap on the red button
  swipeAsk(pv, dir) {
    pv.swipeReset();
    this.clearSwipeAsk();
    const stop = e => e.stopPropagation();
    const bar = h('div.pg-ask', { onpointerdown: stop },
      h('span', 'Delete this slide and its notes?'),
      h('button.btn.sm', { onclick: e => { stop(e); this.clearSwipeAsk(); } }, 'Keep'),
      h('button.btn.sm.danger', { onclick: e => { stop(e); this.clearSwipeAsk(); this.swipeDelete(pv, dir); } }, icon('trash', 16), 'Delete'));
    pv.el.appendChild(bar); this.askEl = bar;
    this.askT = setTimeout(() => this.clearSwipeAsk(), 6000);
  }
  // swiping just the notes pad: ask, then delete the pad and what's written on it (undoable)
  notesSwipeAsk(pv, dir) {
    this.clearSwipeAsk();
    const stop = e => e.stopPropagation();
    const bar = h('div.pg-ask', { onpointerdown: stop },
      h('span', 'Delete these notes?'),
      h('button.btn.sm', { onclick: e => { stop(e); this.clearSwipeAsk(); } }, 'Keep'),
      h('button.btn.sm.danger', { onclick: e => { stop(e); this.askEl = null; bar.remove(); clearTimeout(this.askT); pv.ghostAway(dir); setTimeout(() => this.removeNotes(pv), 240); } }, icon('trash', 16), 'Delete'));
    pv.el.appendChild(bar); this.askEl = bar; this.askPv = pv;
    this.askT = setTimeout(() => this.clearSwipeAsk(), 6000);
  }
  async removeNotes(pv) {
    const changes = [{ _id: 'pg:' + pv.id, before: { nopad: null }, after: { nopad: true } }];
    for (const S of pv.strokes.values()) if (!S.del && S.rg === 'pad') changes.push({ _id: S.id, before: { del: false }, after: { del: true } });
    for (const it of pv.itemList) if (!it.del && it.rg === 'pad') changes.push({ _id: it._id, before: { del: false }, after: { del: true } });
    for (const c of changes.slice(1)) pv.localPatch(c._id, c.after);
    const p = Object.assign({}, pv.page, { nopad: true }); pv.setPage(p); idx.pages.set(pv.id, p);
    this.pushHistory({ label: 'Delete notes', changes, pid: pv.id });
    await patchMany(Object.fromEntries(changes.map(c => [c._id, c.after])));
    this.renderPageHead(pv); this.pageChanged(pv); this.renderStripSoon();
    snack('Notes deleted.', { action: 'Undo', onAction: () => this.undo(), ms: 6000 });
  }
  clearSwipeAsk() { clearTimeout(this.askT); if (this.askEl) { this.askEl.remove(); this.askEl = null; } if (this.askPv) { this.askPv.ghostBack(); this.askPv = null; } }
  async swipeDelete(pv, dir) {
    const el = pv.el;
    el.classList.add('swipe-out'); el.style.transform = `translateX(${dir * 110}%) rotate(${dir * 6}deg)`; el.style.opacity = '0';
    await new Promise(r => setTimeout(r, 230));
    el.style.height = el.offsetHeight + 'px';
    el.classList.add('collapse');
    requestAnimationFrame(() => { el.style.height = '0px'; el.style.marginTop = '0px'; el.style.marginBottom = '0px'; });
    await new Promise(r => setTimeout(r, 260));
    el.classList.remove('swipe-out', 'collapse', 'swiping'); el.style.cssText = '';
    await this.deletePage(pv, { animate: false });
  }
  async toggleLayout(pv) {
    const p = pv.page, next = p.layout === 'beside' ? 'below' : 'beside';
    // the pad moves to its default place in the new layout; strokes anchored to it move with it
    await this.commitPage(pv, { layout: p.layout || 'below', padY: p.padY == null ? null : p.padY, padH: p.padH == null ? null : p.padH }, { layout: next, padY: null, padH: p.padH || null }, next === 'beside' ? 'Notes beside' : 'Notes below');
    pv.size(); pv.redraw();
  }
  async pageHistory(pv) {
    const snaps = await listSnapshots(pv.id);
    const list = h('div.hist');
    const d = dialog({ title: 'Page history', body: [h('p.dlg-text', snaps.length ? 'Snapshots are saved automatically about a minute after you stop writing. Restoring is undoable.' : 'No snapshots yet. They are saved automatically about a minute after you stop writing on a page.'), list], wide: true });
    for (const sn of snaps) {
      const img = h('img');
      const row = h('div.hist-r', img, h('div.hist-m', h('b', fmtWhen(sn.t)), h('small', `${sn.live.length} item${sn.live.length === 1 ? '' : 's'}`)),
        h('button.btn', { onclick: async () => { await this.restoreSnapshot(pv, sn); d.close(); } }, 'Restore'));
      list.appendChild(row);
      (async () => {
        const ink = await loadInk(pv.id);
        const live = new Map(sn.live.map(x => [x[0], x]));
        const strokes = ink.strokes.filter(s => live.has(s._id)).map(s => { const l = live.get(s._id); return Object.assign({}, s, { del: false, m: l[1] || undefined, c: l[2] || s.c, rg: l[3] || s.rg }); });
        const items = ink.items.filter(s => live.has(s._id)).map(s => Object.assign({}, s, live.get(s._id)[4] || {}, { del: false }));
        const c = document.createElement('canvas');
        renderPageTo(c, pv.page, strokes, items, 220, this.images);
        img.src = c.toDataURL('image/jpeg', 0.8);
      })();
    }
  }
  async restoreSnapshot(pv, sn) {
    const live = new Map(sn.live.map(x => [x[0], x]));
    const changes = [];
    for (const S of pv.list) {
      const l = live.get(S.id);
      if (l) {
        const after = { del: false, m: l[1] || null, c: l[2] || (S.doc.c || null), rg: l[3] || S.rg };
        const before = { del: !!S.doc.del, m: S.doc.m || null, c: S.doc.c || null, rg: S.rg };
        if (JSON.stringify(after) !== JSON.stringify(before)) changes.push({ _id: S.id, before, after });
      } else if (!S.del) changes.push({ _id: S.id, before: { del: false }, after: { del: true } });
    }
    for (const it of pv.itemList) {
      const l = live.get(it._id);
      if (l) { const after = Object.assign({ del: false }, l[4] || {}); const before = { del: !!it.del }; for (const k in after) before[k] = it[k] == null ? null : it[k]; changes.push({ _id: it._id, before, after }); }
      else if (!it.del) changes.push({ _id: it._id, before: { del: false }, after: { del: true } });
    }
    await this.commit('Restore page', changes, pv, true);
    toast('Page restored');
  }

  // ---------------- notebook-level ----------------
  async rename() {
    const n = await promptText('Rename notebook', { value: this.nb.name, select: false });
    if (n) await patch('nb:' + this.nbId, { name: n });
  }
  // ---- a PDF that is really a slide deck ----
  isPdfAnn() { const f = this.nb.kind === 'ann' && idx.files.get(this.nb.src); return !!(f && /\.pdf$/i.test(f.name || '') || f && f.mime === 'application/pdf'); }
  async slidesBanner() {
    const fid = this.nb.src, f = idx.files.get(fid); if (!f) return;
    const { looksLikeSlides } = await import('./importer.js');
    if (f.slidesAsk === false || !(await looksLikeSlides(fid)) || this.dead) return;
    const bar = h('div.slides-ask', { role: 'status' },
      icon('slides', 22),
      h('div.slides-ask-t', h('b', 'These pages look like lecture slides'), h('span', 'Open them as slides to get a notes area beside or under each slide. What you wrote here stays on this copy.')),
      h('button.btn.primary', { onclick: () => this.openAsSlides() }, 'Open as slides'),
      h('button.btn.ghost', { title: 'Don’t ask again for this file', onclick: () => { bar.remove(); patch(f._id, { slidesAsk: false }, { touch: false }); } }, 'Keep as PDF'));
    this.edMain.prepend(bar);
  }
  async openAsSlides() {
    const pr = progress('Setting up the slides…');
    try { const { slidesFromFile } = await import('./importer.js'); const id = await slidesFromFile(this.nb.src); pr.done(); this.app.go('#/nb/' + id); }
    catch (e) { pr.done(); errSnack(e); }
  }
  moreMenu(anchor) {
    const kind = this.nb.kind;
    const items = [
      { label: 'Rename', icon: 'text', onClick: () => this.rename() },
      { label: 'Export as PDF', icon: 'export', onClick: () => this.exportPdf() },
    ];
    if (kind === 'slides') {
      items.push({ label: 'All slides: notes below', icon: 'layoutBelow', onClick: () => this.layoutAll('below') });
      items.push({ label: 'All slides: notes beside', icon: 'layoutBeside', onClick: () => this.layoutAll('beside') });
      items.push({ label: 'Bookmarked slides only', icon: 'bookmark', onClick: () => this.jumpBookmarks() });
    }
    if (kind === 'slides' && this.nb.src && idx.files.get(this.nb.src)) {
      items.push({ label: 'Write on it as a plain PDF', icon: 'pen', onClick: async () => { const { annotationNotebook } = await import('./importer.js'); await patch('fi:' + this.nb.src, { plainPdf: true }, { touch: false }); this.app.go('#/nb/' + await annotationNotebook(this.nb.src)); } });
      items.push({ label: 'Add notes to every slide', icon: 'plus', onClick: () => this.notesAll(true) });
    }
    if (this.isPdfAnn()) items.push({ label: 'Open as slides', icon: 'slides', onClick: () => this.openAsSlides() });
    if (kind === 'ann') {
      items.push({ label: 'Save annotated copy to the drive', icon: 'export', onClick: async () => { const { saveFlattenedCopy } = await import('./importer.js'); saveFlattenedCopy(this.nb.src).catch(e => errSnack(e)); } });
      items.push({ label: 'Show the original file', icon: 'file', onClick: () => { this.app.go('#/file/' + this.nb.src); } });
    }
    if (kind === 'notes') items.push({ label: 'Default template', icon: 'template', sub: TEMPLATES.map(([k, l]) => ({ label: l, checked: (this.nb.tpl || 'ruled') === k, onClick: () => patch('nb:' + this.nbId, { tpl: k }) })) });
    if (kind !== 'ann') items.push({ label: 'Recently deleted pages', icon: 'restore', onClick: () => this.deletedDlg() });
    items.push({ sep: true });
    items.push({ label: 'Gestures & shortcuts', icon: 'keyboard', onClick: () => this.app.shortcutsHelp() });
    menu(anchor, items, { align: 'right' });
  }
  async layoutAll(layout) {
    const changes = [];
    for (const pid of this.order) { const p = idx.pages.get(pid); if (p && p.slide && (p.layout || 'below') !== layout) changes.push({ _id: 'pg:' + pid, before: { layout: p.layout || 'below', padY: p.padY == null ? null : p.padY }, after: { layout, padY: null } }); }
    if (!changes.length) return;
    this.pushHistory({ label: 'Layout', changes });
    await patchMany(Object.fromEntries(changes.map(c => [c._id, c.after])));
    toast(layout === 'beside' ? 'Notes beside every slide' : 'Notes below every slide');
  }
  async notesAll(on) {
    const changes = [];
    for (const pid of this.order) { const p = idx.pages.get(pid); if (p && p.slide && !!p.nopad === on) changes.push({ _id: 'pg:' + pid, before: { nopad: p.nopad || null }, after: { nopad: on ? null : true } }); }
    if (!changes.length) { toast('Every slide already has notes'); return; }
    this.pushHistory({ label: 'Add notes', changes });
    await patchMany(Object.fromEntries(changes.map(c => [c._id, c.after])));
    toast('Added a notes area to every slide');
  }
  jumpBookmarks() {
    const bm = this.order.filter(pid => (idx.pages.get(pid) || {}).bm);
    if (!bm.length) { toast('No bookmarked slides yet'); return; }
    const cur = this.order.indexOf(this.curPid);
    const next = bm.find(pid => this.order.indexOf(pid) > cur) || bm[0];
    this.scrollToPage(next);
  }
  async exportPdf(onlyIds = null) {
    const { exportNotebook } = await import('./export.js');
    const ids = onlyIds || this.order;
    const pr = progress('Making PDF…');
    try {
      const blob = await exportNotebook(this.nbId, ids, (f, t) => pr.set(f, t), this.images);
      pr.done();
      downloadBlob(blob, baseName(this.nb.name) + (onlyIds && onlyIds.length === 1 ? ' (page)' : '') + '.pdf');
      snack('PDF exported. Ink is saved as vectors.', { ms: 4000 });
    } catch (e) { pr.done(); console.error(e); errSnack(e, 'Export failed.'); }
  }

  // ---------------- keyboard ----------------
  key(e) {
    if (e.target.closest && e.target.closest('input, textarea, [contenteditable]')) return;
    const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
    if (mod && k === 'z') { e.preventDefault(); e.shiftKey ? this.redo() : this.undo(); return; }
    if (mod && k === 'y') { e.preventDefault(); this.redo(); return; }
    const pv = [...this.views.values()].find(v => v.sel);
    if (pv) {
      if (k === 'delete' || k === 'backspace') { e.preventDefault(); pv.deleteSel(); return; }
      if (mod && k === 'c') { e.preventDefault(); this.app.clipboard = pv.copySel(); toast('Copied'); this.syncToolbar(); return; }
      if (mod && k === 'x') { e.preventDefault(); this.app.clipboard = pv.copySel(); pv.deleteSel(); this.syncToolbar(); return; }
      if (mod && k === 'd') { e.preventDefault(); const c = pv.copySel(), b = pv.selBox(); pv.clearSel(); pv.paste(c, b[0] + 0.03, b[1] + 0.03); return; }
      if (k === 'escape') { pv.clearSel(); return; }
    }
    if (mod && k === 'v') { e.preventDefault(); this.pasteHere(); return; }
    if (mod) return;
    const map = { p: 'pen', g: 'glow', h: 'hl', e: 'eraser', s: 'serase', l: 'lasso', c: 'clip', t: 'text' };
    if (map[k]) { setMode(map[k]); toast(MODE_LABEL[map[k]]); return; }
    if (k === '=' || k === '+') { this.active && this.active.zoomCenter(this.active.v.s * 1.25); return; }
    if (k === '-') { this.active && this.active.zoomCenter(this.active.v.s / 1.25); return; }
    if (k === '0') { this.active && this.active.resetZoom(); return; }
    if (k === 'pagedown' || k === 'arrowright' || k === 'j') { const i = this.order.indexOf(this.curPid); if (this.order[i + 1]) { e.preventDefault(); this.scrollToPage(this.order[i + 1]); } return; }
    if (k === 'pageup' || k === 'arrowleft' || k === 'k') { const i = this.order.indexOf(this.curPid); if (i > 0) { e.preventDefault(); this.scrollToPage(this.order[i - 1]); } return; }
    if (k === 'b' && this.curPid) { const pv2 = this.views.get(this.curPid); if (pv2) this.commitPage(pv2, { bm: !!pv2.page.bm }, { bm: !pv2.page.bm }, 'Bookmark'); return; }
  }

  toast(t, ms) { toast(t, ms); }
}
