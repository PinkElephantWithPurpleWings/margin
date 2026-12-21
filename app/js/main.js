// App start-up and the hash router.
//   #/                 My Drive          #/f/<folder>      a folder
//   #/recent #/starred #/notebooks #/trash #/settings #/search/<q>
//   #/nb/<notebook>[/<page>]   notebook editor      #/file/<file>   file preview
import { h, clear } from './util.js';
import { icon } from './icons.js';
import { openStore, idx, purgeTrash, getDB, memoryOnly, useServerFiles } from './store.js';
import { Drive } from './drive.js';
import { Editor } from './editor.js';
import { Viewer } from './viewer.js';
import { start as startSync, syncConfig, sync } from './sync.js';
import { signIn, onServer, shouldAsk } from './signin.js';
import { dialog, progress, toast, closeMenu, errSnack } from './ui.js';
import './theme.js';

class App {
  constructor() {
    // ?demo, or running inside the showcase page's frame (named margin-demo)
    this.demo = new URLSearchParams(location.search).has('demo') || window.name === 'margin-demo';
    this.root = document.getElementById('app');
    this.clipboard = null;
    this.screen = null;
    this.history = [];
    this.memNav = /[?&]memnav\b/.test(location.search) || window.name === 'margin-demo'; // ?memnav tests the frame-can't-change-address path
    this.memPath = location.hash || '#/';
  }
  async boot() {
    const splash = document.getElementById('splash');
    try {
      await openStore(this.demo ? 'margin-demo' : 'notesdrive', { memoryFallback: this.demo });
    } catch (e) {
      console.error(e);
      splash.querySelector('p').className = 'splash-err'; splash.querySelector('p').textContent = 'Could not open storage: ' + (e.message || e) + '. If you are offline on first launch, connect once so the app can finish installing.';
      return;
    }
    if (this.demo) {
      document.documentElement.classList.add('demo');
      if (!idx.folders.size && !idx.notebooks.size) {
        window.__boot = 'setting up the demo';
        const pr = progress('Setting up the demo…');
        try { const { seedDemo } = await import('./demo.js'); await seedDemo((f, t) => pr.set(f, t)); } finally { pr.done(); }
      }
    } else {
      // on your server and not signed in on this device yet: the sign-in screen comes first
      let fresh = false;
      if (!syncConfig()) {
        window.__boot = 'checking for your server';
        this.onServer = await onServer();   // also used by the sidebar "Sign in" button
        if (this.onServer && shouldAsk()) {
          window.__boot = 'waiting for sign-in';
          splash.classList.add('gone');
          fresh = await signIn();
        }
      }
      if (syncConfig()) {
        if (!fresh) startSync();   // signing in already started it
        // signed in to this Margin server: big files live on its hard drives, and Claude's files come in
        if ((syncConfig().url || '').startsWith(location.origin + '/')) {
          useServerFiles(true);
          import('./relay.js').then(m => m.startRelay()).catch(() => {});
        }
        setTimeout(() => import('./updates.js').then(m => m.autoCheck()), 4000);
      }
      // the sign-in ran out (after 30 days unused): ask again, once per visit
      let askedAgain = false;
      sync.on('status', st => {
        if (st.status !== 'auth' || askedAgain) return;
        askedAgain = true;
        const c = syncConfig();
        signIn({ again: true, user: c && c.user, url: c && c.url }).then(ok => { if (ok) askedAgain = false; });
      });
      const last = +(localStorage.getItem('nd.purged') || 0);
      if (Date.now() - last > 864e5) { localStorage.setItem('nd.purged', String(Date.now())); purgeTrash({ olderThanDays: 30 }).catch(() => {}); }
    }
    window.__boot = 'drawing the screen';
    // Home is the start screen
    if (!location.hash || location.hash === '#' || location.hash === '#/') { try { history.replaceState(null, '', '#/home'); } catch (e) { /* ignore */ } this.memPath = '#/home'; }
    this.drive = new Drive(this);
    window.addEventListener('hashchange', () => { if (!this.memNav) this.route(); });
    // in-app links (#/...) go through go(), so they also work where the address can't change
    document.addEventListener('click', e => {
      const a = e.target.closest && e.target.closest('a[href^="#/"]');
      if (!a || e.defaultPrevented || e.button > 0 || e.metaKey || e.ctrlKey || e.shiftKey) return;
      e.preventDefault(); this.go(a.getAttribute('href'));
    });
    // errors after startup: tell the user instead of silently doing nothing
    const oops = e => { const m = String((e && e.message) || e || ''); if (!m || /ResizeObserver loop/i.test(m)) return; errSnack(e); };
    window.addEventListener('error', e => oops(e.error || e.message));
    window.addEventListener('unhandledrejection', e => oops(e.reason));
    document.addEventListener('keydown', e => { if (this.screen === this.drive) this.drive.key(e); if (e.key === '?' && !e.target.closest('input,textarea')) this.shortcutsHelp(); });
    splash.classList.add('gone'); setTimeout(() => splash.remove(), 400);
    this.route();
    if (!this.demo) this.tips();
    else if (memoryOnly) setTimeout(() => toast('This browser blocks storage here, so the demo runs in memory. Changes reset when you reload.', 6000), 800);
    if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(e => console.warn('sw', e));
    // read the text on PDFs and slides in the background, so search can find it
    setTimeout(() => import('./pdfdoc.js').then(m => m.indexAllPdfs()).catch(() => {}), 12000);
    // Claude's files nobody opened for a while tuck themselves away (Settings → Claude relay)
    setTimeout(() => import('./archive.js').then(A => A.autoArchive()).catch(() => {}), 9000);
    // study-guide notes files waiting to go into their guides
    setTimeout(() => import('./pagestate.js').then(async m => {
      const done = await m.absorbPending();
      if (!done.length) return;
      const u = await import('./ui.js');
      await u.whenQuiet();
      u.snack(done.length === 1 ? `Added your notes to ${done[0].guide.name}` : `Added your notes to ${done.length} guides`, { action: 'Open', onAction: () => { location.hash = '#/file/' + done[0].guide._id.slice(3); }, ms: 8000 });
    }).catch(e => console.warn('notes files', e)), 6000);
    window.app = this; // handy for debugging
  }
  // Navigation. Normally the screen lives in the address (#/nb/…) so back/forward and bookmarks work.
  // Some embedded frames don't let a page change its address; then the screen is kept in memory.
  where() { return this.memNav ? this.memPath : location.hash; }
  go(path, replace = false) {
    path = path || '#/';
    if (!this.memNav) {
      try { if (replace) location.replace(path); else location.hash = path; } catch (e) { /* blocked */ }
      const now = location.hash;
      if (now === path || decodeURIComponent(now) === decodeURIComponent(path)) return; // hashchange will route
      this.memNav = true;
      console.warn('address changes are blocked here; navigating in memory');
    }
    if (replace && this.history.length) this.history.pop();
    this.memPath = path;
    this.route();
  }
  parse() {
    const parts = (this.where().replace(/^#\/?/, '') || '').split('/').filter(Boolean).map(decodeURIComponent);
    const [a, b, c] = parts;
    if (!a) return { view: 'folder', id: 'root' };
    if (a === 'f') return { view: 'folder', id: b || 'root' };
    if (a === 'nb') return { view: 'nb', id: b, page: c || null };
    if (a === 'file') return { view: 'file', id: b };
    if (a === 'search') return { view: 'search', q: parts.slice(1).join('/') };
    if (a === 'open') return { view: 'open', name: parts.slice(1).join('/') };
    return { view: a };
  }
  async route() {
    closeMenu();
    const r = this.parse();
    const key = this.where();
    if (this.history[this.history.length - 1] !== key) this.history.push(key);
    if (r.view === 'open') {
      // #/open/<notebook or folder name>[/<page number>] — handy links and bookmarks
      const [name, n] = r.name.split('/');
      const nb = [...idx.notebooks.values()].find(x => x.name === name && !x.trashedAt);
      const fo = [...idx.folders.values()].find(x => x.name === name && !x.trashedAt);
      if (nb) { const { pagesOf, idOf } = await import('./store.js'); const pg = n ? pagesOf(idOf(nb._id))[+n - 1] : null; this.go('#/nb/' + idOf(nb._id) + (pg ? '/' + idOf(pg._id) : ''), true); }
      else if (fo) this.go('#/f/' + fo._id.slice(3), true);
      else this.go('#/', true);
      return;
    }
    if (r.view === 'nb') {
      if (!idx.notebooks.get(r.id)) { toast('That notebook is not on this device (yet)'); this.go('#/', true); return; }
      if (this.screen instanceof Editor && this.screen.nbId === r.id) { if (r.page) this.screen.scrollToPage(r.page); return; }
      this.swap(new Editor(this, r.id, { pageId: r.page }));
      import('./archive.js').then(A => { const nb = idx.notebooks.get(r.id); A.seen(nb); if (nb && nb.kind === 'ann') A.seen(idx.files.get(nb.src)); });
    } else if (r.view === 'file') {
      this.swap(new Viewer(this, r.id));
      import('./archive.js').then(A => A.seen(idx.files.get(r.id)));
    } else {
      if (this.screen !== this.drive) this.swap(this.drive);
      this.drive.show(r);
    }
  }
  swap(next) {
    const prev = this.screen;
    if (prev && prev !== this.drive) prev.destroy();
    else if (prev === this.drive) this.drive.el.remove();
    clear(this.root);
    this.screen = next;
    if (next === this.drive) this.root.appendChild(this.drive.el);
    else next.mount(this.root);
    document.documentElement.classList.toggle('in-editor', next instanceof Editor);
  }
  back() {
    // go to the previous screen in this app, or to the containing folder
    if (this.history.length > 1) {
      this.history.pop();
      if (this.memNav) { this.memPath = this.history[this.history.length - 1]; this.route(); } else history.back();
      return;
    }
    const r = this.parse();
    let folder = 'root';
    if (r.view === 'nb') { const nb = idx.notebooks.get(r.id); if (nb) folder = nb.parent || 'root'; }
    if (r.view === 'file') { const f = idx.files.get(r.id); if (f) folder = f.parent || 'root'; }
    this.go(folder === 'root' ? '#/' : '#/f/' + folder);
  }
  shortcutsHelp() {
    const row = (k, d) => h('div.kb-r', h('span', ...[].concat(k).map(x => h('kbd', x))), h('span', d));
    dialog({ title: 'Shortcuts & gestures', wide: true, body: h('div.kb',
      h('div.kb-c', h('h4', 'Tools'), row('P', 'Pen'), row('H', 'Highlighter'), row('E', 'Eraser'), row('S', 'Stroke eraser'), row('L', 'Lasso'), row('T', 'Text'), row('K', 'Laser pointer'),
        h('h4', 'Editing'), row(['Ctrl', 'Z'], 'Undo'), row(['Ctrl', 'Shift', 'Z'], 'Redo'), row(['Ctrl', 'C / X / V'], 'Copy, cut, paste selection'), row(['Ctrl', 'D'], 'Duplicate selection'), row('Del', 'Delete selection'), row('B', 'Bookmark page')),
      h('div.kb-c', h('h4', 'View'), row(['Ctrl', 'scroll'], 'Zoom at the pointer'), row('+ / −', 'Zoom in / out'), row('0', 'Reset zoom'), row('← → / J K', 'Previous / next page'),
        h('h4', 'Drive'), row('N', 'New notebook'), row('U', 'Upload files'), row('/', 'Search'), row('F2', 'Rename selected'), row(['Ctrl', 'click'], 'Select several'),
        h('h4', 'iPad gestures'), h('p.kb-g', 'Two fingers: pinch to zoom, drag to pan. Two-finger tap: undo. Three-finger tap: redo. Double-tap with one finger: pen ↔ eraser. Draw a shape and hold: it straightens. Swipe a slide sideways: delete it (with undo). Long-press in the drive: select.'))) });
  }
  tips(force) {
    if (!force && localStorage.getItem('nd.tips') === '1') return;
    localStorage.setItem('nd.tips', '1');
    const tip = (ic, t, d) => h('div.tip', h('span.tip-ic', icon(ic, 22)), h('div', h('b', t), h('small', d)));
    dialog({ title: 'Welcome to Margin', wide: true, body: h('div.tips',
      tip('pen', 'Write anywhere', 'Notebooks, slides and any PDF or picture in your drive. Apple Pencil writes, fingers scroll.'),
      tip('slides', 'Slides with a notes pad', 'Import a PDF or PowerPoint. Each slide gets its own notes pad below or beside it; drag the bottom edge for more room.'),
      tip('swipe', 'Swipe slides away', 'Swipe a slide sideways to delete it and its notes. Undo pops up right away.'),
      tip('shape', 'Hold for perfect shapes', 'Draw a circle, box, line or arrow and hold still — it snaps clean.'),
      tip('undo', 'Two-finger tap = undo', 'Three-finger tap redoes. Double-tap with one finger toggles the eraser.'),
      tip('cloud', 'Works offline, syncs at home', 'Everything saves on this device first. Connect your server in Settings to sync between iPad, laptop and phone.'),
    ), actions: [{ label: 'Open the demo', onClick: () => { location.href = '?demo'; } }, { label: 'Start writing', primary: true }] });
  }
}

new App().boot();
