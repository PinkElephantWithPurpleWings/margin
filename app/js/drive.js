// The Drive: folders, files and notebooks, like Google Drive. Recent, Starred, Trash, search.
import { h, clear, fmtSize, fmtDate, extOf, baseName, debounce, pickFiles, downloadBlob, isTouchDevice, fmtWhen } from './util.js';
import { icon } from './icons.js';
import * as store from './store.js';
import { idx, ev, idOf, children, folderPath, isHidden, isInside, patch, create, getBlob, pagesOf, loadInk, localGet, localPut, replaceFileContent, restoreFileVersion, deleteForever, purgeTrash, getDB } from './store.js';
import { menu, closeMenu, dialog, promptText, confirmDlg, choose, toast, snack, errSnack, progress } from './ui.js';
import { looksLikeSlides, slidesFromFile, slidesNbFor } from './importer.js';
import { uploadFiles, newNotebook, importSlides, annotationNotebook, saveFlattenedCopy, isPdf, isImage, isPptx, COVERS, randomCover } from './importer.js';
import { renderPageTo, regionsOf } from './render.js';
import { renderPdfPage, imageFromBlob, pdfText, pdfTextCached } from './pdfdoc.js';
import { sync, syncConfig } from './sync.js';
import { theme, coverKey } from './theme.js';
import { renderSettings } from './settings.js';
import { folderArchived, setArchived, archiveDays, inClaude } from './archive.js';

const KIND_ICON = { notes: 'notebook', slides: 'slides', ann: 'file' };
const VIEW_KEY = 'nd.view', SORT_KEY = 'nd.sort';
const SORT_NAMES = { modified: 'Last modified', name: 'Name', created: 'Date created', size: 'Size' };
const COVER_NAMES = ['Teal', 'Blue', 'Purple', 'Pink', 'Orange', 'Green', 'Slate', 'Amber'];
// "5 min ago", "3h ago", "yesterday", then the date
function ago(t) {
  const s = (Date.now() - t) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return Math.floor(s / 60) + ' min ago';
  if (s < 86400) return Math.floor(s / 3600) + 'h ago';
  if (s < 172800) return 'yesterday';
  return new Date(t).toLocaleDateString([], { month: 'short', day: 'numeric' });
}
const thumbCache = new Map();

export function fileIcon(f) {
  const e = extOf(f.name), m = f.mime || '';
  if (isPdf(f)) return ['file', 'pdf', 'PDF'];
  if (m.startsWith('image/')) return ['image', 'img', e.toUpperCase() || 'IMG'];
  if (m.startsWith('video/')) return ['file', 'vid', e.toUpperCase() || 'VIDEO'];
  if (m.startsWith('audio/')) return ['file', 'aud', e.toUpperCase() || 'AUDIO'];
  if (['doc', 'docx', 'odt', 'rtf', 'txt', 'md'].includes(e)) return ['file', 'doc', e.toUpperCase()];
  if (['xls', 'xlsx', 'csv', 'ods'].includes(e)) return ['file', 'xls', e.toUpperCase()];
  if (['ppt', 'pptx', 'key', 'odp'].includes(e)) return ['slides', 'ppt', e.toUpperCase()];
  if (['zip', '7z', 'rar', 'tar', 'gz'].includes(e)) return ['file', 'zip', e.toUpperCase()];
  return ['file', 'gen', (e || 'FILE').toUpperCase()];
}

export class Drive {
  constructor(app) {
    this.app = app;
    this.view = localStorage.getItem(VIEW_KEY) || 'grid';
    this.sort = localStorage.getItem(SORT_KEY) || 'modified';
    this.sel = new Set();
    this.el = h('div.drive');
    this.build();
    this.offs = [
      ev.on('tree', debounce(() => this.refresh(), 120)),
      sync.on('status', () => this.syncBadge()),
      theme.on('change', () => { thumbCache.clear(); this.refresh(); }),
    ];
  }

  build() {
    this.side = h('aside.side');
    this.main = h('main.dmain');
    this.top = h('header.dtop');
    this.content = h('div.dcontent');
    this.fab = h('button.fab-new', { 'aria-label': 'New', onclick: e => this.newMenu(e.currentTarget) }, icon('plus', 24), h('span', 'New'));
    this.main.append(this.top, this.content, this.fab);
    // right-click (or long-press) on empty space: the New menu, right where you clicked
    this.content.addEventListener('contextmenu', e => {
      if (e.defaultPrevented || ['trash', 'settings'].includes(this.route.view)) return;
      if (e.target.closest('input, textarea, [contenteditable], a[href]')) return;
      e.preventDefault();
      this.newMenu(null, [e.clientX, e.clientY]);
    });
    this.scrim = h('div.scrim', { onclick: () => this.drawer(false) });
    this.el.append(this.side, this.scrim, this.main);
    this.bindDrop();
  }
  drawer(on) { this.el.classList.toggle('drawer', on); }

  // ---------------- sidebar ----------------
  renderSide() {
    const s = this.side; clear(s);
    const r = this.route;
    const nav = (key, ic, label, href, extra) => h('a.nav' + (r.view === key ? '.on' : ''), { href, onclick: () => this.drawer(false) }, icon(ic, 20), h('span', label), extra || null);
    s.append(
      h('div.brand', h('span.brand-mark', icon('pen', 18)), h('b', 'Margin'), this.badge = h('button.sync-pill', { type: 'button', onclick: () => this.syncClick() }, this.badgeDot = h('span.sync-dot'), this.badgeTxt = h('span.sync-txt'))),
      h('button.new-btn', { onclick: e => this.newMenu(e.currentTarget) }, icon('plus', 22), 'New'),
      h('nav.navs',
        nav('home', 'home', 'Home', '#/home'),
        this.rootNav = nav('folder', 'folder', 'My Drive', '#/'),
        this.tree(),
        nav('notebooks', 'notebook', 'Notebooks', '#/notebooks'),
        nav('recent', 'clock', 'Recent', '#/recent'),
        nav('starred', 'star', 'Starred', '#/starred'),
        nav('trash', 'trash', 'Trash', '#/trash'),
      ),
      h('div.grow'),
      this.storageEl = h('div.storage'),
      nav('settings', 'settings', 'Settings', '#/settings'),
    );
    this.dropTarget(this.rootNav, 'root');          // drag anything onto "My Drive" to move it to the top level
    this.syncBadge();
    this.renderStorage();
  }
  tree() {
    const open = new Set(JSON.parse(localStorage.getItem('nd.treeOpen') || '[]'));
    const cur = this.route.view === 'folder' ? this.route.id : null;
    const curPath = new Set(cur ? folderPath(cur).map(f => idOf(f._id)) : []);
    const wrap = h('div.tree');
    const walk = (parent, depth, into) => {
      const kids = [...idx.folders.values()].filter(f => (f.parent || 'root') === parent && !f.trashedAt).sort((a, b) => a.name.localeCompare(b.name));
      for (const f of kids) {
        const id = idOf(f._id);
        const hasKids = [...idx.folders.values()].some(x => x.parent === id && !x.trashedAt);
        const isOpen = open.has(id) || curPath.has(id);
        const row = h('a.tree-r' + (cur === id ? '.on' : ''), { href: '#/f/' + id, style: { paddingLeft: (10 + depth * 14) + 'px' }, onclick: () => this.drawer(false) },
          h('button.tree-tw' + (hasKids ? '' : '.none'), { onclick: e => { e.preventDefault(); e.stopPropagation(); if (open.has(id)) open.delete(id); else open.add(id); localStorage.setItem('nd.treeOpen', JSON.stringify([...open])); this.renderSide(); } }, icon(isOpen ? 'chevD' : 'chevR', 14)),
          icon('folder', 17), h('span', f.name));
        this.dropTarget(row, id);
        row.draggable = true;                        // drag a folder in the sidebar onto another folder / My Drive
        row.addEventListener('dragstart', e => { e.dataTransfer.setData('application/x-nd', JSON.stringify([f._id])); e.dataTransfer.effectAllowed = 'move'; });
        into.appendChild(row);
        if (isOpen && hasKids) walk(id, depth + 1, into);
      }
    };
    walk('root', 1, wrap);
    return wrap;
  }
  syncBadge() {
    if (!this.badge) return;
    const s = sync.state.status;
    const p = sync.state.pending;
    const map = { off: ['local', 'On this device', 'Saved on this device only. Tap to set up sync.'], synced: ['ok', 'Synced', 'Everything is saved and synced with your server'], syncing: ['busy', 'Syncing…', 'Sending changes to your server'], offline: ['warn', p ? `Offline · ${p} waiting` : 'Offline', 'Changes are saved here and sync when your server is back'], error: ['err', 'Sync problem', 'Saved here, but syncing failed. Tap for details.'], auth: ['warn', 'Sign in', 'Sign in again to keep syncing'] }[s] || ['local', '', ''];
    // not syncing: say so, and make it the way in
    const ask = !this.app.demo && (s === 'auth' || (s === 'off' && this.app.onServer));
    this.badgeDot.dataset.kind = map[0]; this.badge.title = map[2]; this.badge.setAttribute('aria-label', (ask ? 'Sign in. ' : map[1] + '. ') + map[2]);
    this.badgeTxt.textContent = ask ? 'Sign in' : map[1];
    this.badge.classList.toggle('ask', ask);
    this.badge.classList.toggle('warn', !ask && (map[0] === 'warn' || map[0] === 'err'));
  }
  async syncClick() {
    const s = sync.state.status;
    if (!this.app.demo && (s === 'auth' || (s === 'off' && this.app.onServer))) {
      const { signIn } = await import('./signin.js');
      const c = syncConfig();
      await signIn({ again: s === 'auth', user: c ? c.user : '', url: c ? c.url : '' });
      this.syncBadge();
    } else this.app.go('#/settings');
  }
  async renderStorage() {
    try {
      const st = await store.stats();
      if (!this.storageEl || !st.est) return;
      const used = st.est.usage || 0, q = st.est.quota || 1;
      clear(this.storageEl);
      this.storageEl.append(
        h('div.storage-l', icon('cloud', 16), h('span', `${fmtSize(used)} used on this device`)),
        h('div.storage-bar', h('i', { style: { width: Math.max(2, Math.min(100, used / q * 100)) + '%' } })),
      );
    } catch (e) { /* ignore */ }
  }

  // ---------------- routing ----------------
  show(route) {
    this.route = route; this.sel.clear();
    if (route.view === 'folder' && route.id !== 'root' && !idx.folders.get(route.id)) { this.app.go('#/'); return; }
    this.renderSide();
    this.refresh();
  }
  refresh() {
    if (!this.route) return;
    this.renderTop();
    this.renderContent();
    this.syncBadge();
  }

  // ---------------- top bar ----------------
  renderTop() {
    const t = this.top; clear(t);
    const r = this.route;
    this.fab.hidden = r.view === 'settings' || r.view === 'trash';
    const crumbs = h('div.crumbs');
    if (r.view === 'folder') {
      const top = h('a.crumb', { href: '#/' }, 'My Drive'); this.dropTarget(top, 'root'); crumbs.appendChild(top);
      for (const f of folderPath(r.id)) { const c = h('a.crumb', { href: '#/f/' + idOf(f._id) }, f.name); this.dropTarget(c, idOf(f._id)); crumbs.append(icon('chevR', 14), c); }
      if (r.id !== 'root') crumbs.appendChild(h('button.icon-btn.sm', { title: 'Folder options', onclick: e => this.itemMenu(idx.folders.get(r.id), e.currentTarget) }, icon('chevD', 16)));
    } else if (r.view !== 'home') crumbs.appendChild(h('span.crumb', { notebooks: 'Notebooks', recent: 'Recent', starred: 'Starred', trash: 'Trash', search: 'Search results', settings: 'Settings' }[r.view] || ''));
    this.search = h('input.search', { type: 'search', placeholder: 'Search names, typed text and PDFs', 'aria-label': 'Search', value: r.view === 'search' ? r.q : '', enterkeyhint: 'search' });
    this.search.addEventListener('input', debounce(() => { const q = this.search.value.trim(); if (q) this.app.go('#/search/' + encodeURIComponent(q)); else if (this.route.view === 'search') this.app.go('#/'); }, 250));
    t.append(
      h('button.icon-btn.only-mobile', { 'aria-label': 'Menu', onclick: () => this.drawer(true) }, icon('menu')),
      r.view === 'home' ? this.greeting() : crumbs, h('div.grow'),
      h('label.search-w', icon('search', 18), this.search),
    );
    if (r.view !== 'settings' && r.view !== 'home') t.append(
      h('button.icon-btn', { title: this.view === 'grid' ? 'List view' : 'Grid view', 'aria-label': this.view === 'grid' ? 'List view' : 'Grid view', onclick: () => { this.view = this.view === 'grid' ? 'list' : 'grid'; localStorage.setItem(VIEW_KEY, this.view); this.refresh(); } }, icon(this.view === 'grid' ? 'list' : 'grid')),
      r.view === 'recent' ? null : h('button.sort-btn', { title: 'Sort', 'aria-label': 'Sort by ' + SORT_NAMES[this.sort], onclick: e => this.sortMenu(e.currentTarget) }, icon('sort', 18), h('span.sort-l', SORT_NAMES[this.sort] || 'Sort'), icon('chevD', 14)),
    );
    if (r.view === 'search') setTimeout(() => { this.search.focus(); const v = this.search.value; this.search.setSelectionRange(v.length, v.length); }, 0);
  }
  sortMenu(a) {
    const set = s => { this.sort = s; localStorage.setItem(SORT_KEY, s); this.refresh(); };
    menu(a, [{ title: 'Sort by' }, ['modified', 'Last modified'], ['name', 'Name'], ['created', 'Date created'], ['size', 'Size']].map(x => Array.isArray(x) ? { label: x[1], checked: this.sort === x[0], onClick: () => set(x[0]) } : x), { align: 'right' });
  }
  sorted(list) {
    const k = this.sort;
    return list.slice().sort((a, b) => k === 'modified' ? (b.mt || 0) - (a.mt || 0) : k === 'created' ? (b.t || 0) - (a.t || 0) : k === 'size' ? (b.size || 0) - (a.size || 0) : (a.name || '').localeCompare(b.name || '', undefined, { numeric: true }));
  }

  // ---------------- content ----------------
  gather() {
    const r = this.route;
    if (r.view === 'folder') return children(r.id);
    const all = { folders: [], files: [], notebooks: [] };
    const live = d => !isHidden(d);
    if (r.view === 'trash') {
      // only top-level trashed items (things inside a trashed folder come back with it)
      const top = d => d.trashedAt && !(d.parent && d.parent !== 'root' && isHidden(idx.folders.get(d.parent) || {}));
      for (const f of idx.folders.values()) if (top(f)) all.folders.push(f);
      for (const f of idx.files.values()) if (top(f)) all.files.push(f);
      for (const n of idx.notebooks.values()) if (n.kind !== 'ann' && top(n)) all.notebooks.push(n);
      return all;
    }
    if (r.view === 'notebooks') { for (const n of idx.notebooks.values()) if (n.kind !== 'ann' && live(n)) all.notebooks.push(n); return all; }
    if (r.view === 'starred') {
      for (const f of idx.folders.values()) if (f.star && live(f)) all.folders.push(f);
      for (const f of idx.files.values()) if (f.star && live(f)) all.files.push(f);
      for (const n of idx.notebooks.values()) if (n.star && n.kind !== 'ann' && live(n)) all.notebooks.push(n);
      return all;
    }
    if (r.view === 'recent') {
      const items = [];
      for (const f of idx.files.values()) if (live(f) && !f.arch) items.push(f);
      for (const n of idx.notebooks.values()) if (n.kind !== 'ann' && live(n) && !n.arch) items.push(n);
      // annotation notebooks make their PDF "recent"
      for (const n of idx.notebooks.values()) if (n.kind === 'ann') { const f = idx.files.get(n.src); if (f && live(f)) f._recent = Math.max(f.mt || 0, n.mt || 0); }
      items.sort((a, b) => (b._recent || b.mt || 0) - (a._recent || a.mt || 0));
      for (const d of items.slice(0, 40)) (d._id.startsWith('nb:') ? all.notebooks : all.files).push(d);
      all.recent = true;
      return all;
    }
    if (r.view === 'search') {
      const q = r.q.toLowerCase();
      for (const f of idx.folders.values()) if (live(f) && f.name.toLowerCase().includes(q)) all.folders.push(f);
      for (const f of idx.files.values()) if (live(f) && f.name.toLowerCase().includes(q)) all.files.push(f);
      for (const n of idx.notebooks.values()) if (n.kind !== 'ann' && live(n) && n.name.toLowerCase().includes(q)) all.notebooks.push(n);
      return all;
    }
    return all;
  }
  renderContent() {
    const c = this.content; const keep = c.scrollTop;
    const r = this.route;
    if (r.view === 'settings') { if (!c.querySelector('.settings')) renderSettings(c, this.app); return; }
    clear(c);
    if (r.view === 'home') { this.home(c); c.scrollTop = keep; return; }
    const g = this.gather();
    // archived things sit in their own section at the bottom of a folder
    let archived = [];
    if (r.view === 'folder') {
      const isA = d => d._id.startsWith('fo:') ? folderArchived(idOf(d._id)) : !!d.arch;
      archived = [...g.folders, ...g.notebooks, ...g.files].filter(isA);
      g.folders = g.folders.filter(d => !isA(d)); g.notebooks = g.notebooks.filter(d => !isA(d)); g.files = g.files.filter(d => !isA(d));
    }
    const folders = this.sorted(g.folders), notebooks = g.recent ? g.notebooks : this.sorted(g.notebooks), files = g.recent ? g.files : this.sorted(g.files);
    if (r.view === 'trash') {
      c.appendChild(h('div.banner', icon('info', 18), h('span', 'Items in the trash are deleted forever after 30 days.'), h('div.grow'),
        (folders.length + notebooks.length + files.length) ? h('button.btn.danger.sm', { onclick: () => this.emptyTrash() }, 'Empty trash') : null));
    }
    if (r.view === 'folder' && r.id === 'root' && !folders.length && !notebooks.length && !files.length) { c.appendChild(this.welcome()); return; }
    if (!folders.length && !notebooks.length && !files.length && !archived.length) {
      c.appendChild(this.empty(r));
      if (r.view === 'search') this.searchText(r.q, c);
      return;
    }
    const sec = (title, list, render) => {
      if (!list.length) return;
      c.appendChild(h('h3.sec', title));
      const box = h('div.' + (this.view === 'grid' ? 'grid' : 'list'));
      for (const d of list) box.appendChild(render(d));
      c.appendChild(box);
    };
    if (r.view === 'folder' && r.id === 'root' && this.view === 'grid') {
      // quick access: the things you touched last, wherever they are
      const recent = [];
      for (const n of idx.notebooks.values()) if (n.kind !== 'ann' && !isHidden(n)) recent.push(n);
      for (const f of idx.files.values()) if (!isHidden(f)) recent.push(f);
      recent.sort((a, b) => (b.mt || 0) - (a.mt || 0));
      const top = recent.filter(d => (d.parent || 'root') !== 'root').slice(0, 4);
      if (top.length) {
        c.appendChild(h('h3.sec', 'Recent'));
        const box = h('div.grid.quick');
        for (const d of top) box.appendChild(d._id.startsWith('nb:') ? this.nbCard(d) : this.fileCard(d));
        c.appendChild(box);
      }
    }
    if (this.view === 'list') {
      c.appendChild(h('div.list-h', h('span', 'Name'), h('span', 'Modified'), h('span', 'Size'), h('span')));
      const box = h('div.list');
      for (const d of folders) box.appendChild(this.row(d));
      for (const d of notebooks) box.appendChild(this.row(d));
      for (const d of files) box.appendChild(this.row(d));
      c.appendChild(box);
    } else {
      sec('Folders', folders, d => this.folderCard(d));
      sec(r.view === 'recent' ? 'Recent notebooks' : 'Notebooks', notebooks, d => this.nbCard(d));
      sec(r.view === 'recent' ? 'Recent files' : 'Files', files, d => this.fileCard(d));
    }
    if (archived.length) c.appendChild(this.archivedSec(this.sorted(archived), r));
    if (r.view === 'search') this.searchText(r.q, c);
    c.scrollTop = keep;
  }
  archivedSec(list, r) {
    const open = this.archOpen === r.id;
    const box = h('div.' + (this.view === 'grid' ? 'grid' : 'list'));
    for (const d of list) box.appendChild(this.view === 'grid' ? (d._id.startsWith('nb:') ? this.nbCard(d) : d._id.startsWith('fo:') ? this.folderCard(d) : this.fileCard(d)) : this.row(d));
    const days = archiveDays();
    const det = h('details.arch-sec', { open },
      h('summary', icon('archive', 16), h('span', `Archived · ${list.length}`),
        h('small', r.id === 'fromclaude' || inClaude(idx.folders.get(r.id) || {}) ? (days ? ` Claude’s files you haven’t opened for ${days >= 60 ? Math.round(days / 30) + ' months' : days + ' days'} go here` : '') : '')),
      box,
      h('div.set-acts', h('button.btn.sm', { onclick: async () => { for (const d of list) { if (d._id.startsWith('fo:')) await this.unarchiveFolder(idOf(d._id)); else await setArchived([d], false); } toast('Brought back'); } }, 'Bring all back')));
    det.addEventListener('toggle', () => { this.archOpen = det.open ? r.id : null; });
    return det;
  }
  async unarchiveFolder(fid) {
    const f = idx.folders.get(fid); if (f && f.arch) await setArchived([f], false);
    const kids = [...idx.files.values(), ...idx.notebooks.values()].filter(x => (x.parent || 'root') === fid && x.arch);
    await setArchived(kids, false);
    for (const s of idx.folders.values()) if ((s.parent || 'root') === fid) await this.unarchiveFolder(idOf(s._id));
  }
  welcome(home = false) {
    return h('div.welcome',
      h('div.welcome-art', icon('pen', 40)),
      h('h2', home ? 'Ready to take notes?' : 'Your drive is empty'),
      h('p', home ? 'Your recent notebooks and starred items will appear here.' : 'Start a notebook, bring in your lecture slides or drop files here.'),
      h('div.welcome-acts',
        h('button.btn.primary', { onclick: () => this.newNotebookDlg() }, icon('notebook', 18), 'New notebook'),
        h('button.btn', { onclick: () => this.importSlidesDlg() }, icon('slides', 18), 'Import slides'),
        h('button.btn', { onclick: () => this.upload() }, icon('upload', 18), 'Upload files'),
        home ? h('a.btn', { href: '#/' }, icon('folder', 18), 'My Drive') : null,
      ),
      h('p.hint', 'Tip: everything is saved on this device first, so it works without internet. Connect your server in Settings to sync.'));
  }
  empty(r) {
    const [ic, title, hint] = {
      folder: ['folder', 'This folder is empty', 'Drop files here or use New to add a notebook.'],
      notebooks: ['notebook', 'No notebooks yet', 'Start a notebook or import your lecture slides.'],
      recent: ['clock', 'Nothing recent', 'Files and notebooks you use will appear here.'],
      starred: ['star', 'Nothing starred', 'Open the ⋯ menu on a notebook, folder or file and choose Star.'],
      trash: ['trash', 'Trash is empty', ''],
      search: ['search', 'Searching…', 'Checking names, typed text, PDFs and slides.'],
    }[r.view] || ['folder', '', ''];
    return h('div.empty', icon(ic, 36), h('b', title), h('small', hint),
      r.view === 'folder' ? h('button.btn.primary', { onclick: () => this.upload() }, icon('upload', 18), 'Upload files') : null,
      r.view === 'notebooks' ? h('button.btn.primary', { onclick: () => this.newNotebookDlg() }, icon('plus', 18), 'New notebook') : null,
      ['starred', 'recent'].includes(r.view) ? h('a.btn', { href: '#/' }, icon('folder', 18), 'My Drive') : null);
  }
  async searchText(q, c) {
    // search typed text boxes across notebooks (handwriting is not searchable without OCR)
    const db = getDB(); const ql = q.toLowerCase();
    const r = await db.allDocs({ startkey: 'it:', endkey: 'it:￿', include_docs: true });
    const hits = [];
    for (const row of r.rows) {
      const d = row.doc; if (d.del || d.kind !== 'text' || !(d.text || '').toLowerCase().includes(ql)) continue;
      const p = idx.pages.get(d.pg); if (!p || p.del) continue;
      const nb = idx.notebooks.get(p.nb); if (!nb || isHidden(nb)) continue;
      hits.push({ d, p, nb });
    }
    const stale = () => this.route.view !== 'search' || this.route.q !== q || !c.isConnected;
    if (stale()) return;
    c.querySelectorAll('.txt-hits').forEach(x => x.remove());
    let found = hits.length;
    if (hits.length) {
    const box = h('div.txt-hits', h('h3.sec', 'Typed text in notebooks'));
    for (const { d, p, nb } of hits.slice(0, 50)) {
      const pages = pagesOf(p.nb).map(x => idOf(x._id)); const n = pages.indexOf(idOf(p._id)) + 1;
      const txt = d.text, i = txt.toLowerCase().indexOf(ql);
      const snippet = [txt.slice(Math.max(0, i - 40), i), h('mark', txt.slice(i, i + q.length)), txt.slice(i + q.length, i + q.length + 60)];
      box.appendChild(h('a.txt-hit', { href: `#/nb/${idOf(nb._id)}/${idOf(p._id)}` }, icon(KIND_ICON[nb.kind] || 'notebook', 18), h('div', h('b', nb.name + (p.slide ? ` · slide ${p.slide.p}` : ` · page ${n}`)), h('small', ...snippet))));
    }
    const empty = c.querySelector('.empty'); if (empty) empty.remove();
    c.appendChild(box);
    }
    // text printed on PDFs and slides (read once per device, then searched instantly)
    const where = new Map();  // "file#page" -> the notebook page showing it
    for (const p of idx.pages.values()) {
      const ref = p.slide || p.doc; if (!ref || p.del) continue;
      const nb = idx.notebooks.get(p.nb); if (!nb || isHidden(nb)) continue;
      const k = ref.f + '#' + (ref.p || 1), old = where.get(k);
      if (!old || (old.nb.kind === 'ann' && nb.kind !== 'ann')) where.set(k, { p, nb });
    }
    const pdfs = [...idx.files.values()].filter(f => !isHidden(f) && f.cur && isPdf(f));
    const pdfHits = []; let read = 0;
    const note = c.querySelector('.empty small');
    for (const f of pdfs) {
      const fid = idOf(f._id);
      let pages = await pdfTextCached(fid);
      if (!pages && read < 15 && (f.size || 0) < 60e6) { read++; if (note) note.textContent = `Reading ${f.name}…`; try { pages = await pdfText(fid); } catch (e) { pages = null; } }
      if (stale()) return;
      if (!pages) continue;
      for (let i = 0; i < pages.length && pdfHits.length < 60; i++) {
        const t = pages[i], at = t.toLowerCase().indexOf(ql); if (at < 0) continue;
        pdfHits.push({ f, fid, n: i + 1, t, at });
      }
    }
    if (pdfHits.length) {
      found += pdfHits.length;
      const box = h('div.txt-hits', h('h3.sec', 'Text on PDFs and slides'));
      for (const { f, fid, n, t, at } of pdfHits) {
        const w = where.get(fid + '#' + n);
        const label = !w ? `${f.name} · page ${n}` : w.p.slide ? `${w.nb.name} · slide ${n}` : w.nb.kind === 'ann' ? `${f.name} · page ${n}` : `${w.nb.name} · ${f.name} p.${n}`;
        const href = w ? `#/nb/${idOf(w.nb._id)}/${idOf(w.p._id)}` : '#/file/' + fid;
        const snippet = [(at > 50 ? '…' : '') + t.slice(Math.max(0, at - 50), at), h('mark', t.slice(at, at + q.length)), t.slice(at + q.length, at + q.length + 70)];
        box.appendChild(h('a.txt-hit', { href }, icon(w && w.p.slide ? 'slides' : 'file', 18), h('div', h('b', label), h('small', ...snippet))));
      }
      const empty = c.querySelector('.empty'); if (empty) empty.remove();
      c.appendChild(box);
    }
    const empty = c.querySelector('.empty');
    if (empty && !found) {
      empty.querySelector('b').textContent = `Nothing found for “${q}”`;
      empty.querySelector('small').textContent = 'Search looks at names, typed text and the text printed on PDFs and slides. Handwriting isn’t searchable yet.';
    }
  }

  // ---------------- cards ----------------
  common(el, d) {
    const id = d._id;
    el.dataset.id = id;
    el.tabIndex = 0; el.setAttribute('role', 'button'); el.setAttribute('aria-label', d.name);
    el.addEventListener('keydown', e => {
      if (e.target !== el) return;
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (e.ctrlKey || e.metaKey || e.shiftKey || this.sel.size) this.toggleSel(id, el); else this.open(d); }
    });
    el.addEventListener('click', e => {
      if (e.target.closest('.card-more')) return;
      if (e.ctrlKey || e.metaKey || e.shiftKey || this.sel.size) { e.preventDefault(); this.toggleSel(id, el); return; }
      this.open(d);
    });
    el.addEventListener('contextmenu', e => { e.preventDefault(); this.itemMenu(d, null, [e.clientX, e.clientY]); });
    // long-press on touch: select
    let lp = null;
    el.addEventListener('pointerdown', e => { if (e.pointerType !== 'touch') return; lp = setTimeout(() => { lp = 'fired'; this.toggleSel(id, el); if (navigator.vibrate) navigator.vibrate(10); }, 480); });
    const cancel = () => { if (lp && lp !== 'fired') clearTimeout(lp); };
    el.addEventListener('pointermove', cancel); el.addEventListener('pointerup', e => { if (lp === 'fired') { e.preventDefault(); el.addEventListener('click', ev => { ev.stopImmediatePropagation(); ev.preventDefault(); }, { once: true, capture: true }); } cancel(); lp = null; });
    // drag to move into folders (desktop)
    if (this.route.view !== 'trash') {
      el.draggable = true;
      el.addEventListener('dragstart', e => { const ids = this.sel.has(id) ? [...this.sel] : [id]; e.dataTransfer.setData('application/x-nd', JSON.stringify(ids)); e.dataTransfer.effectAllowed = 'move'; });
    }
    if (this.sel.has(id)) el.classList.add('sel');
    return el;
  }
  more(d) { return h('button.card-more', { title: 'More', 'aria-label': 'More', onclick: e => { e.stopPropagation(); this.itemMenu(d, e.currentTarget); } }, icon('moreV', 18)); }
  folderCard(d, featured = false) {
    const n = children(idOf(d._id)); const count = n.folders.length + n.files.length + n.notebooks.length;
    const el = h('div.card.folder' + (featured ? '.featured' : ''),
      featured ? h('div.folder-cover', { 'aria-hidden': 'true' }, h('span.folder-art')) : h('span.f-ic', icon('folder', 22)),
      h('div.card-t', h('b', d.name), h('small', count ? `${count} item${count === 1 ? '' : 's'}` : 'Empty')), d.star ? h('span.star-on', icon('star', 14)) : null, this.more(d));
    this.dropTarget(el, idOf(d._id));
    return this.common(el, d);
  }
  nbCard(d) {
    const img = h('div.nb-cover', { style: { '--cover': d.cover || '#0F6E7A' } });
    const pages = pagesOf(idOf(d._id)).length;
    const slides = d.kind === 'slides';
    const el = h('div.card.nb',
      img,
      h('div.card-t', h('b', d.name), h('small',
        slides ? icon('slides', 15, 'nb-kind') : null,
        `${pages} ${slides ? 'slide' : 'page'}${pages === 1 ? '' : 's'} · ${fmtDate(d.mt)}`)),
      d.star ? h('span.star-on', icon('star', 14)) : null, this.more(d));
    this.cover(d).then(u => { if (u) { img.style.backgroundImage = `url("${u}")`; img.classList.add('has'); } });
    return this.common(el, d);
  }
  // ---------------- Home: what Claude sent, starred things, where you left off ----------------
  greeting() {
    const hr = new Date().getHours();
    return h('div.home-hi', h('h2', hr < 12 ? 'Good morning' : hr < 18 ? 'Good afternoon' : 'Good evening'),
      h('small', new Date().toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })));
  }
  home(c) {
    const live = d => !isHidden(d);
    const sec = (title, ic, list, render, more) => {
      if (!list.length) return false;
      c.appendChild(h('h3.sec.home-sec', icon(ic, 18), h('span', title), more ? h('a.sec-more', { href: more }, 'See all') : null));
      const box = h('div.grid' + (list.length <= 4 ? '.quick' : ''));
      for (const d of list) box.appendChild(render(d));
      c.appendChild(box);
      return true;
    };
    const card = d => d._id.startsWith('nb:') ? this.nbCard(d) : d._id.startsWith('fo:') ? this.folderCard(d, true) : this.fileCard(d);
    const claude = [...idx.files.values()].filter(f => f.claude && live(f) && !f.arch).sort((a, b) => (b.claude.at || 0) - (a.claude.at || 0)).slice(0, 8);
    const starred = [...idx.notebooks.values()].filter(n => n.star && n.kind !== 'ann' && live(n))
      .concat([...idx.files.values()].filter(f => f.star && live(f)), [...idx.folders.values()].filter(f => f.star && live(f) && f._id !== 'fo:fromclaude'))
      .sort((a, b) => (b.mt || 0) - (a.mt || 0));
    const recent = [...idx.notebooks.values()].filter(n => n.kind !== 'ann' && live(n) && !n.arch).sort((a, b) => (b.mt || 0) - (a.mt || 0)).slice(0, 6);
    let any = sec('From Claude', 'sparkle', claude, card, idx.folders.get('fromclaude') ? '#/f/fromclaude' : null);
    any = sec('Starred', 'star', starred, card, '#/starred') || any;
    any = sec('Jump back in', 'clock', recent, card, '#/recent') || any;
    if (!any) c.appendChild(this.welcome(true));
    else if (!starred.length) c.appendChild(h('p.home-tip', icon('star', 16), 'Tip: star your class notebooks (⋯ → Star) and they stay here on Home.'));
  }
  claudeTag(d) {
    if (!d.claude || !d.claude.at || Date.now() - d.claude.at > 14 * 864e5) return null;
    const upd = d.claude.kind === 'updated', notes = upd && idx.annBySrc.get(idOf(d._id));
    return h('span.cl-tag', { title: upd ? 'Claude changed this file. Your notes on it are kept.' : 'Claude added this file' },
      icon('sparkle', 12), notes ? 'Claude updated · notes kept' : `Claude ${upd ? 'updated' : 'added'} · ${ago(d.claude.at)}`);
  }
  fileCard(d) {
    const [ic, cls, label] = fileIcon(d);
    const prev = h('div.f-prev.' + cls, h('span.f-badge', label), icon(ic, 34));
    const ann = idx.annBySrc.get(idOf(d._id));
    const el = h('div.card.file', prev,
      h('div.card-t', h('b', d.name), this.claudeTag(d) || h('small', `${fmtSize(d.size)} · ${fmtDate(d.mt)}`)),
      ann ? h('span.ann-on', { title: 'Has your handwriting', 'aria-label': 'Has your handwriting' }, icon('pen', 13)) : null,
      d.star ? h('span.star-on', icon('star', 14)) : null, this.more(d));
    this.fileThumb(d).then(u => { if (u) { prev.style.backgroundImage = `url("${u}")`; prev.classList.add('has'); } });
    return this.common(el, d);
  }
  row(d) {
    const t = d._id.slice(0, 2);
    let ic, sub = '';
    if (t === 'fo') ic = h('span.r-ic.folder', icon('folder', 18));
    else if (t === 'nb') ic = h('span.r-ic.nb', { style: { background: d.cover || '#0F6E7A' } }, icon(KIND_ICON[d.kind] || 'notebook', 16));
    else { const [i, cls] = fileIcon(d); ic = h('span.r-ic.' + cls, icon(i, 16)); }
    const el = h('div.row', ic, h('span.r-n', d.name, d.star ? h('span.star-on.inl', icon('star', 12)) : null), h('span.r-m', fmtDate(d.mt)), h('span.r-s', t === 'fi' ? fmtSize(d.size) : t === 'nb' ? `${pagesOf(idOf(d._id)).length} pages` : '—'), this.more(d));
    if (t === 'fo') this.dropTarget(el, idOf(d._id));
    return this.common(el, d);
  }

  // ---------------- thumbnails ----------------
  async cover(nb) {
    const id = idOf(nb._id), key = coverKey(id);
    if (thumbCache.has(key)) return thumbCache.get(key);
    const p = (async () => {
      const c = await localGet(key);
      if (c && c.t >= (nb.mt || 0) - 5000) return c.url;
      const first = pagesOf(id)[0]; if (!first) return null;
      const url = await renderThumb(first, 220);
      if (url) localPut(key, { url, t: Date.now() });
      return url;
    })().catch(e => { console.warn('cover', e); return null; });
    thumbCache.set(key, p);
    return p;
  }
  async fileThumb(f) {
    if (!f.cur) return null;
    const isHtml = ['html', 'htm'].includes(extOf(f.name)) || f.mime === 'text/html';
    const key = (isHtml ? 'hthumb:' : 'fthumb:') + idOf(f._id) + ':' + f.cur.v;
    if (thumbCache.has(key)) return thumbCache.get(key);
    const p = (async () => {
      const c = await localGet(key); if (c) return c.url;
      let url = null;
      if (isPdf(f)) { const cv = await renderPdfPage(idOf(f._id), 1, 256); url = cv.toDataURL('image/jpeg', 0.8); }
      else if ((f.mime || '').startsWith('image/') && f.size < 25e6) {
        const bmp = await imageFromBlob('ft:' + key, () => getBlob(f.cur));
        const cv = document.createElement('canvas'); const w = 256, hh = Math.round(256 * (bmp.height || bmp.naturalHeight) / (bmp.width || bmp.naturalWidth));
        cv.width = w; cv.height = Math.min(hh, 512); cv.getContext('2d').drawImage(bmp, 0, 0, w, hh);
        url = cv.toDataURL('image/jpeg', 0.8);
      }
      else if (isHtml) {
        if (f.size < 30e6) { const { htmlThumb } = await import('./htmlthumb.js'); url = htmlThumb(await (await getBlob(f.cur)).text()); }
      }
      else if (/^text\/|json|csv|xml/.test(f.mime || '') || ['txt', 'md', 'csv', 'json', 'log'].includes(extOf(f.name))) {
        if (f.size < 300000) url = textThumb(await (await getBlob(f.cur)).text());
      }
      if (url) localPut(key, { url, t: Date.now() });
      return url;
    })().catch(e => { console.warn('thumb', e); return null; });
    thumbCache.set(key, p);
    return p;
  }

  // ---------------- open ----------------
  open(d) {
    const t = d._id.slice(0, 2), id = idOf(d._id);
    if (this.route.view === 'trash') { this.itemMenu(d, null, null); return; }
    if (t === 'fo') this.app.go('#/f/' + id);
    else if (t === 'nb') this.app.go('#/nb/' + id);
    else if (isPdf(d)) this.writeOn(d);
    else this.app.go('#/file/' + id);
  }

  // ---------------- selection ----------------
  toggleSel(id, el) {
    if (this.sel.has(id)) this.sel.delete(id); else this.sel.add(id);
    if (el) el.classList.toggle('sel', this.sel.has(id));
    this.renderSelBar();
  }
  renderSelBar() {
    let bar = this.main.querySelector('.selbar');
    if (!this.sel.size) { if (bar) bar.remove(); return; }
    if (!bar) { bar = h('div.selbar'); this.main.appendChild(bar); }
    clear(bar);
    const docs = () => [...this.sel].map(docById).filter(Boolean);
    const trash = this.route.view === 'trash';
    bar.append(
      h('button.icon-btn', { title: 'Clear selection', onclick: () => { this.sel.clear(); this.refresh(); this.renderSelBar(); } }, icon('x', 18)),
      h('b', `${this.sel.size} selected`), h('div.grow'),
      trash ? h('button.btn.sm', { onclick: async () => { for (const d of docs()) await this.restore(d, true); this.sel.clear(); this.renderSelBar(); toast('Restored'); } }, icon('restore', 16), 'Restore') : null,
      trash ? h('button.btn.sm.danger', { onclick: async () => { const ds = docs(); if (await confirmDlg(`Delete ${ds.length} item${ds.length === 1 ? '' : 's'} forever?`, 'This cannot be undone.', { ok: 'Delete forever', danger: true })) { for (const d of ds) await deleteForever(d._id); this.sel.clear(); this.renderSelBar(); } } }, 'Delete forever') : null,
      !trash ? h('button.btn.sm', { onclick: () => this.moveDlg(docs()) }, icon('move', 16), 'Move') : null,
      !trash ? h('button.btn.sm', { onclick: async () => { const ds = docs(); const on = !ds.every(d => d.star); for (const d of ds) await patch(d._id, { star: on }); } }, icon('star', 16), 'Star') : null,
      !trash ? h('button.btn.sm.danger', { onclick: () => { const ds = docs(); this.sel.clear(); this.renderSelBar(); this.trash(ds); } }, icon('trash', 16), 'Trash') : null,
    );
  }

  // ---------------- menus ----------------
  newMenu(anchor, at = null) {
    const folder = this.route.view === 'folder' ? this.route.id : 'root';
    menu(anchor, [
      { label: 'Notebook', icon: 'notebook', hint: 'N', onClick: () => this.newNotebookDlg(folder) },
      { label: 'Import slides (PDF / PowerPoint)', icon: 'slides', onClick: () => this.importSlidesDlg(folder) },
      { label: 'PDF to write on (homework)', icon: 'pen', onClick: () => this.homeworkDlg(folder) },
      { sep: true },
      { label: 'Folder', icon: 'folderPlus', onClick: () => this.newFolder(folder) },
      { label: 'Upload files', icon: 'upload', hint: 'U', onClick: () => this.upload(folder) },
      { label: 'Upload a folder', icon: 'folder', onClick: () => this.uploadFolder(folder) },
      isTouchDevice() ? { label: 'Take a photo', icon: 'camera', onClick: () => this.photo(folder) } : null,
      { label: 'Import from GoodNotes', icon: 'download', onClick: () => import('./goodnotes.js').then(m => m.importGoodNotes(folder)).catch(e => errSnack(e)) },
    ], at ? { at } : anchor && anchor.classList.contains('fab-new') ? { align: 'right' } : {});
  }
  async homeworkDlg(folder) {
    const files = await pickFiles({ accept: '.pdf,application/pdf,image/*', multiple: false });
    if (!files.length) return;
    try { const [id] = await uploadFiles(folder, files); const d = idx.files.get(id); if (d) await this.writeOn(d); }
    catch (e) { errSnack(e); }
  }
  itemMenu(d, anchor, at) {
    if (!d) return;
    const t = d._id.slice(0, 2), id = idOf(d._id);
    if (d.trashedAt) {
      menu(anchor, [
        { label: 'Restore', icon: 'restore', onClick: () => this.restore(d) },
        { label: 'Delete forever', icon: 'trash', danger: true, onClick: async () => { if (await confirmDlg(`Delete “${d.name}” forever?`, 'This cannot be undone.', { ok: 'Delete forever', danger: true })) await deleteForever(d._id); } },
      ], { at, align: 'right' });
      return;
    }
    const items = [];
    if (t === 'fo') items.push({ label: 'Open', icon: 'folder', onClick: () => this.open(d) });
    if (t === 'nb') items.push({ label: 'Open', icon: KIND_ICON[d.kind], onClick: () => this.open(d) });
    if (t === 'fi') {
      items.push({ label: 'Open', icon: 'eye', onClick: () => this.open(d) });
      if (isPdf(d) || isImage(d)) items.push({ label: 'Write on it', icon: 'pen', onClick: () => this.writeOn(d) });
      if (isPdf(d)) items.push({ label: 'Use as slides (notes beside each slide)', icon: 'slides', onClick: () => this.pdfToSlides(d) });
      if (isPdf(d)) items.push({ label: 'Write on it as a plain PDF', icon: 'pen', onClick: () => this.writeOn(d, { plain: true }) });
      if (idx.annBySrc.get(id)) items.push({ label: 'Save annotated copy (PDF)', icon: 'export', onClick: () => saveFlattenedCopy(id).catch(e => errSnack(e)) });
    }
    items.push({ sep: true });
    items.push({ label: 'Rename', icon: 'text', hint: 'F2', onClick: () => this.rename(d) });
    items.push({ label: 'Move to…', icon: 'move', onClick: () => this.moveDlg([d]) });
    if (d.parent && d.parent !== 'root' && !d.trashedAt) {
      const par = idx.folders.get(d.parent);
      if (par) items.push({ label: `Move out of “${par.name}”`, icon: 'move', onClick: () => this.moveTo([d], par.parent || 'root') });
    }
    items.push({ label: d.star ? 'Remove star' : 'Star', icon: 'star', onClick: () => patch(d._id, { star: !d.star }) });
    if (t === 'nb') {
      items.push({ label: 'Cover colour', icon: 'palette', sub: COVERS.map((c, i) => ({ label: COVER_NAMES[i] || c, swatch: c, checked: d.cover === c, onClick: () => patch(d._id, { cover: c }) })) });
      items.push({ label: 'Duplicate', icon: 'dup', onClick: () => this.duplicateNb(d) });
      items.push({ label: 'Export PDF', icon: 'export', onClick: () => this.exportNb(d) });
    }
    if (t === 'fi') {
      items.push({ label: 'Download', icon: 'download', onClick: () => this.download(d) });
      items.push({ label: 'Upload new version', icon: 'upload', onClick: () => this.newVersion(d) });
      items.push({ label: 'Version history', icon: 'history', onClick: () => this.versions(d), disabled: !(d.vers && d.vers.length) });
    }
    if (t === 'fo') items.push({ label: 'Download as files', icon: 'download', onClick: () => this.downloadFolder(d) });
    const archNow = t === 'fo' ? folderArchived(id) : !!d.arch;
    items.push(archNow
      ? { label: 'Bring back from archive', icon: 'archive', onClick: async () => { if (t === 'fo') await this.unarchiveFolder(id); else await setArchived([d], false); toast('Brought back'); } }
      : { label: 'Archive', icon: 'archive', onClick: async () => { await setArchived([d], true); toast('Archived. Find it at the bottom of the folder.', 3000); } });
    items.push({ sep: true });
    items.push({ label: 'Move to trash', icon: 'trash', danger: true, hint: 'Del', onClick: () => this.trash([d]) });
    menu(anchor, items, { at, align: 'right' });
  }

  // ---------------- actions ----------------
  async newFolder(parent) {
    const name = await promptText('New folder', { value: 'Untitled folder' });
    if (!name) return;
    await create('folder', { name, parent, star: false, trashedAt: null });
    toast('Folder created');
  }
  newNotebookDlg(parent = this.route && this.route.view === 'folder' ? this.route.id : 'root') {
    const name = h('input.inp', { value: 'Untitled notebook' });
    let tpl = 'ruled', size = 'stretch', cover = randomCover();
    const tpls = h('div.tpl-pick');
    const tplList = [['blank', 'Blank'], ['ruled', 'Ruled'], ['grid', 'Grid'], ['dots', 'Dots'], ['cornell', 'Cornell']];
    const renderTpl = () => { clear(tpls); for (const [k, l] of tplList) tpls.appendChild(h('button.tpl' + (tpl === k ? '.on' : ''), { onclick: () => { tpl = k; renderTpl(); } }, h('span.tpl-prev.' + k), l)); };
    renderTpl();
    const covers = h('div.cover-pick');
    const renderCov = () => { clear(covers); for (const c of COVERS) { const b = h('button.cov' + (cover === c ? '.on' : ''), { 'aria-label': c, onclick: () => { cover = c; renderCov(); } }); b.style.background = c; covers.appendChild(b); } };
    renderCov();
    const sizeSel = h('select.inp', ...[['stretch', 'Stretchy — drag the bottom edge to extend'], ['letter', 'Letter — fixed size'], ['a4', 'A4 — fixed size'], ['square', 'Square — fixed size']].map(([v, l]) => h('option', { value: v }, l)));
    sizeSel.addEventListener('change', () => { size = sizeSel.value; });
    const d = dialog({
      title: 'New notebook', wide: true,
      body: [h('label.lbl', 'Name'), name, h('label.lbl', 'Paper'), tpls, h('label.lbl', 'Page size'), sizeSel, h('label.lbl', 'Cover'), covers],
      actions: [{ label: 'Cancel' }, { label: 'Create', primary: true, onClick: () => { (async () => { const id = await newNotebook(parent, { name: name.value.trim() || 'Untitled notebook', tpl, size, cover }); this.app.go('#/nb/' + id); })(); } }],
    });
    setTimeout(() => { name.focus(); name.select(); }, 50);
    name.addEventListener('keydown', e => { if (e.key === 'Enter') d.box.querySelector('.btn.primary').click(); });
  }
  async importSlidesDlg(parent = this.route && this.route.view === 'folder' ? this.route.id : 'root') {
    const files = await pickFiles({ accept: '.pdf,.ppt,.pptx,.key,.odp,application/pdf', multiple: false });
    if (!files.length) return;
    try { const id = await importSlides(parent, files[0]); this.app.go('#/nb/' + id); }
    catch (e) { errSnack(e); }
  }
  async upload(parent = this.route && this.route.view === 'folder' ? this.route.id : 'root') {
    const files = await pickFiles({ multiple: true });
    if (files.length) await uploadFiles(parent, files);
  }
  async uploadFolder(parent) {
    // keeps the folder structure (like picking a folder to sync)
    const i = h('input', { type: 'file', multiple: true }); i.webkitdirectory = true;
    i.addEventListener('change', async () => {
      const files = [...i.files]; if (!files.length) return;
      await this.uploadTree(parent, files.map(f => ({ file: f, path: f.webkitRelativePath || f.name })));
    });
    i.click();
  }
  async uploadTree(parent, entries) {
    const made = new Map();
    const ensure = async (path) => {
      if (!path) return parent;
      if (made.has(path)) return made.get(path);
      const parts = path.split('/'); const name = parts.pop(); const up = await ensure(parts.join('/'));
      const exist = [...idx.folders.values()].find(f => (f.parent || 'root') === up && f.name === name && !f.trashedAt);
      const id = exist ? idOf(exist._id) : await create('folder', { name, parent: up, star: false, trashedAt: null });
      made.set(path, id); return id;
    };
    const pr = progress(`Uploading ${entries.length} files`);
    try {
      let i = 0;
      for (const { file, path } of entries) {
        const dir = path.split('/').slice(0, -1).join('/');
        const fid = await ensure(dir);
        pr.set(i / entries.length, `Uploading ${path}`);
        await store.createFile(fid, file);
        i++;
      }
    } finally { pr.done(); }
    toast(`Uploaded ${entries.length} files`);
  }
  async photo(parent) {
    const files = await pickFiles({ accept: 'image/*', multiple: false, capture: 'environment' });
    if (files.length) await uploadFiles(parent, files);
  }
  async rename(d) {
    const name = await promptText('Rename', { value: d.name });
    if (name && name !== d.name) await patch(d._id, { name });
  }
  async trash(list) {
    const now = Date.now();
    for (const d of list) await patch(d._id, { trashedAt: now });
    snack(list.length === 1 ? `“${list[0].name}” moved to trash` : `${list.length} items moved to trash`, { action: 'Undo', onAction: async () => { for (const d of list) await patch(d._id, { trashedAt: null }); toast('Restored'); } });
  }
  async restore(d, quiet) {
    // restore into its old folder; if that folder is gone or trashed, into My Drive
    const parent = d.parent && d.parent !== 'root' ? idx.folders.get(d.parent) : null;
    const f = { trashedAt: null };
    if (d.parent && d.parent !== 'root' && (!parent || isHidden(parent))) f.parent = 'root';
    await patch(d._id, f);
    if (!quiet) toast(f.parent === 'root' ? 'Restored to My Drive' : 'Restored');
  }
  async emptyTrash() {
    if (!(await confirmDlg('Empty trash?', 'Everything in the trash will be deleted forever. This cannot be undone.', { ok: 'Empty trash', danger: true }))) return;
    const n = await purgeTrash({ all: true });
    toast(`Deleted ${n} item${n === 1 ? '' : 's'} forever`);
  }
  moveDlg(list) {
    let target = this.route.view === 'folder' ? this.route.id : 'root';
    const tree = h('div.move-tree');
    const moving = new Set(list.filter(d => d._id.startsWith('fo:')).map(d => idOf(d._id)));
    const render = () => {
      clear(tree);
      const walk = (parent, depth) => {
        const kids = [...idx.folders.values()].filter(f => (f.parent || 'root') === parent && !f.trashedAt).sort((a, b) => a.name.localeCompare(b.name));
        for (const f of kids) {
          const id = idOf(f._id); const bad = [...moving].some(m => isInside(id, m));
          tree.appendChild(h('button.move-r' + (target === id ? '.on' : ''), { disabled: bad, style: { paddingLeft: (12 + depth * 18) + 'px' }, onclick: () => { target = id; render(); } }, icon('folder', 17), f.name));
          walk(id, depth + 1);
        }
      };
      tree.appendChild(h('button.move-r' + (target === 'root' ? '.on' : ''), { onclick: () => { target = 'root'; render(); } }, icon('cloud', 17), 'My Drive'));
      walk('root', 1);
    };
    render();
    dialog({ title: list.length === 1 ? `Move “${list[0].name}”` : `Move ${list.length} items`, body: tree,
      actions: [{ label: 'Cancel' }, { label: 'Move here', primary: true, onClick: () => { this.moveTo(list, target); } }] });
  }
  async moveTo(list, target) {
    let n = 0;
    for (const d of list) {
      if (d._id.startsWith('fo:') && isInside(target, idOf(d._id))) continue;
      if ((d.parent || 'root') === target) continue;
      await patch(d._id, { parent: target }); n++;
    }
    if (n) { const f = target === 'root' ? 'My Drive' : (idx.folders.get(target) || {}).name; toast(`Moved to ${f}`); }
    this.sel.clear(); this.renderSelBar();
  }
  async download(d) { downloadBlob(await getBlob(d.cur), d.name); }
  async downloadFolder(d) {
    // browsers can't save folders; download each file (asks once for permission in most browsers)
    const files = []; const walk = id => { for (const f of idx.files.values()) if (f.parent === id && !f.trashedAt && !f.att) files.push(f); for (const f of idx.folders.values()) if (f.parent === id && !f.trashedAt) walk(idOf(f._id)); };
    walk(idOf(d._id));
    if (!files.length) { toast('No files in this folder'); return; }
    if (files.length > 3 && !(await confirmDlg(`Download ${files.length} files?`, 'Your browser will save them one by one into your Downloads folder.', { ok: 'Download' }))) return;
    for (const f of files) { downloadBlob(await getBlob(f.cur), f.name); await new Promise(r => setTimeout(r, 300)); }
  }
  async newVersion(d) {
    const files = await pickFiles({ multiple: false }); if (!files.length) return;
    const pr = progress('Uploading new version'); try { await replaceFileContent(idOf(d._id), files[0]); } finally { pr.done(); }
    snack('New version saved. The old one is in Version history.', { ms: 4000 });
  }
  versions(d) {
    const list = h('div.vers');
    const dd = dialog({ title: 'Version history — ' + d.name, body: list, wide: true });
    list.appendChild(h('div.ver-r.cur', icon('file', 18), h('div', h('b', 'Current version'), h('small', `${fmtSize(d.cur.size)} · ${fmtDate(d.cur.t)}`))));
    for (const v of d.vers || []) {
      list.appendChild(h('div.ver-r', icon('history', 18), h('div', h('b', fmtDate(v.t)), h('small', fmtSize(v.size))), h('div.grow'),
        h('button.btn.sm', { onclick: async () => downloadBlob(await getBlob(v), d.name) }, 'Download'),
        h('button.btn.sm', { onclick: async () => { await restoreFileVersion(idOf(d._id), v.v); dd.close(); toast('Version restored'); } }, 'Restore')));
    }
  }
  // a PDF opens as slides (notes beside each slide) when its pages are slide-shaped, unless you already
  // wrote on it as a plain PDF or chose that
  async writeOn(d, { plain = false } = {}) {
    const fid = idOf(d._id);
    try {
      if (!plain && isPdf(d)) {
        const sn = slidesNbFor(fid); if (sn) { this.app.go('#/nb/' + idOf(sn._id)); return; }
        if (!idx.annBySrc.get(fid) && !d.plainPdf && await looksLikeSlides(fid)) {
          const pr = progress('These look like slides. Setting them up…');
          let id; try { id = await slidesFromFile(fid); } finally { pr.done(); }
          this.app.go('#/nb/' + id);
          snack('Opened as slides, with notes beside each one.', { action: 'Use as a plain PDF', onAction: async () => { await patch(d._id, { plainPdf: true }); const n = idx.notebooks.get(id); if (n) await patch(n._id, { trashedAt: Date.now() }); this.writeOn(idx.files.get(fid), { plain: true }); }, ms: 9000 });
          return;
        }
      }
      // (if it looks like slides, the editor shows a banner offering to open it as slides)
      const nb = await annotationNotebook(fid); this.app.go('#/nb/' + nb);
    } catch (e) { errSnack(e); }
  }
  async pdfToSlides(d) {
    try { const id = await slidesFromFile(idOf(d._id)); this.app.go('#/nb/' + id); }
    catch (e) { errSnack(e); }
  }
  async duplicateNb(d) {
    const id = idOf(d._id), pr = progress('Duplicating…');
    try {
      const f = {}; for (const k in d) if (k[0] !== '_' && !['hv', 't', 'mt', 'dev'].includes(k)) f[k] = d[k];
      f.name = d.name + ' (copy)'; f.star = false;
      const nid = await create('notebook', f);
      const pages = pagesOf(id);
      for (let i = 0; i < pages.length; i++) {
        const p = pages[i], pf = {}; for (const k in p) if (k[0] !== '_' && !['hv', 't', 'mt', 'dev'].includes(k)) pf[k] = p[k];
        pf.nb = nid;
        const pid = await create('page', pf);
        const ink = await loadInk(idOf(p._id));
        const docs = [];
        for (const s of ink.strokes) if (!s.del) docs.push(store.cloneInk(s, store.strokeId(pid), pid));
        for (const s of ink.items) if (!s.del) docs.push(store.cloneInk(s, store.itemId(pid), pid));
        if (docs.length) await store.putNewMany(docs);
        pr.set((i + 1) / pages.length);
      }
      toast('Duplicated');
    } finally { pr.done(); }
  }
  async exportNb(d) {
    const { exportNotebook } = await import('./export.js');
    const id = idOf(d._id), pr = progress('Making PDF…');
    try {
      const blob = await exportNotebook(id, pagesOf(id).map(p => idOf(p._id)), (f, t) => pr.set(f, t));
      downloadBlob(blob, baseName(d.name) + '.pdf');
    } catch (e) { errSnack(e, 'Export failed.'); } finally { pr.done(); }
  }

  // ---------------- drag & drop ----------------
  dropTarget(el, folderId) {
    el.addEventListener('dragover', e => { if (e.dataTransfer.types.includes('application/x-nd') || e.dataTransfer.types.includes('Files')) { e.preventDefault(); e.stopPropagation(); el.classList.add('drop'); } });
    el.addEventListener('dragleave', () => el.classList.remove('drop'));
    el.addEventListener('drop', async e => {
      e.preventDefault(); e.stopPropagation(); el.classList.remove('drop');
      const raw = e.dataTransfer.getData('application/x-nd');
      if (raw) { const ids = JSON.parse(raw); await this.moveTo(ids.map(docById).filter(Boolean), folderId); return; }
      await this.dropFiles(e.dataTransfer, folderId);
    });
  }
  bindDrop() {
    const m = this.main;
    m.addEventListener('dragover', e => { if (e.dataTransfer.types.includes('Files') && this.route && this.route.view === 'folder') { e.preventDefault(); m.classList.add('dropping'); } });
    m.addEventListener('dragleave', e => { if (e.target === m || !m.contains(e.relatedTarget)) m.classList.remove('dropping'); });
    m.addEventListener('drop', async e => { m.classList.remove('dropping'); if (!this.route || this.route.view !== 'folder' || !e.dataTransfer.files.length) return; e.preventDefault(); await this.dropFiles(e.dataTransfer, this.route.id); });
  }
  async dropFiles(dt, folderId) {
    // folders dropped from the desktop keep their structure
    const items = [...(dt.items || [])].map(i => i.webkitGetAsEntry && i.webkitGetAsEntry()).filter(Boolean);
    if (items.some(x => x.isDirectory)) {
      const entries = [];
      const walk = (entry, path) => new Promise(res => {
        if (entry.isFile) entry.file(f => { entries.push({ file: f, path: path + f.name }); res(); }, () => res());
        else { const r = entry.createReader(); const all = []; const read = () => r.readEntries(async es => { if (!es.length) { for (const x of all) await walk(x, path + entry.name + '/'); res(); } else { all.push(...es); read(); } }, () => res()); read(); }
      });
      for (const it of items) await walk(it, '');
      await this.uploadTree(folderId, entries);
    } else if (dt.files.length) await uploadFiles(folderId, [...dt.files]);
  }

  key(e) {
    if (e.target.closest && e.target.closest('input, textarea, select')) return;
    const k = e.key.toLowerCase();
    if (k === '/' ) { e.preventDefault(); this.search && this.search.focus(); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (k === 'n') { e.preventDefault(); this.newNotebookDlg(); }
    else if (k === 'u') { e.preventDefault(); this.upload(); }
    else if (k === 'escape' && this.sel.size) { this.sel.clear(); this.refresh(); this.renderSelBar(); }
    else if (k === 'delete' && this.sel.size && this.route.view !== 'trash') { const ds = [...this.sel].map(docById).filter(Boolean); this.sel.clear(); this.renderSelBar(); this.trash(ds); }
    else if (k === 'f2' && this.sel.size === 1) { this.rename(docById([...this.sel][0])); }
  }
  destroy() { for (const o of this.offs) o(); }
}

export function docById(_id) {
  const t = _id.slice(0, 2), id = idOf(_id);
  return t === 'fo' ? idx.folders.get(id) : t === 'fi' ? idx.files.get(id) : t === 'nb' ? idx.notebooks.get(id) : null;
}

function textThumb(txt) {
  const c = document.createElement('canvas'); c.width = 256; c.height = 300;
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 256, 300);
  g.fillStyle = '#334155'; g.font = '13px ui-monospace, Consolas, monospace';
  txt.split(/\r?\n/).slice(0, 20).forEach((ln, i) => g.fillText(ln.slice(0, 34), 14, 40 + i * 17));
  return c.toDataURL('image/jpeg', 0.8);
}

// thumbnail for a page (cover image), rendered off-screen
const thumbImages = new Map();
export async function renderThumb(p, width) {
  for (const r of regionsOf(p)) {
    const src = r.kind === 'slide' ? p.slide : r.kind === 'doc' ? p.doc : null;
    if (!src) continue;
    const key = src.f + '#' + src.p;
    if (thumbImages.has(key)) continue;
    try {
      if (src.p === 0) { const f = idx.files.get(src.f); thumbImages.set(key, await imageFromBlob(src.f, () => getBlob(f.cur))); }
      else thumbImages.set(key, await renderPdfPage(src.f, src.p, Math.max(256, width * 2 * r.w)));
    } catch (e) { /* missing */ }
  }
  const ink = await loadInk(idOf(p._id));
  for (const it of ink.items) if (it.kind === 'image' && it.img) {
    const key = 'img:' + it.img.ch.join(',');
    if (!thumbImages.has(key)) try { thumbImages.set(key, await imageFromBlob(key, () => getBlob({ ch: it.img.ch, mime: it.img.mime }))); } catch (e) { /* ignore */ }
  }
  const c = document.createElement('canvas');
  renderPageTo(c, p, ink.strokes, ink.items, width * 2, thumbImages);
  // covers are cropped to a 4:3 card; keep the top of the page
  const out = document.createElement('canvas'); out.width = c.width; out.height = Math.min(c.height, Math.round(c.width * 1.15));
  out.getContext('2d').drawImage(c, 0, 0);
  const url = out.toDataURL('image/jpeg', 0.84);
  c.width = 0; out.width = 0;
  return url;
}
