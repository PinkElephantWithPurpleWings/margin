// Service worker: the app works with no connection after the first visit.
// App files: network first (so updates arrive), falling back to the cache when offline.
// Libraries from the CDN: cache first (they are versioned and never change).
// The database (/db/) and the converter (/helper/) are never cached.
const VERSION = 'margin-v14';
const SHELL = [
  './', 'index.html', 'manifest.webmanifest', 'css/app.css',
  'js/main.js', 'js/util.js', 'js/icons.js', 'js/theme.js', 'js/tools.js', 'js/geom.js', 'js/libs.js', 'js/store.js',
  'js/render.js', 'js/pdfdoc.js', 'js/pagecanvas.js', 'js/editor.js', 'js/ui.js', 'js/drive.js', 'js/viewer.js', 'js/pagestate.js', 'js/shapes.js', 'js/htmlthumb.js', 'js/archive.js',
  'js/settings.js', 'js/sync.js', 'js/importer.js', 'js/export.js', 'js/demo.js', 'js/updates.js', 'js/signin.js', 'js/relay.js', 'js/goodnotes.js', 'version.json',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png',
];
const LIBS = [
  'https://cdn.jsdelivr.net/npm/pouchdb@9.0.0/dist/pouchdb.min.js',
  'https://cdn.jsdelivr.net/npm/pdf-lib@1.17.1/dist/pdf-lib.min.js',
  'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.min.mjs',
  'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.worker.min.mjs',
];

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const c = await caches.open(VERSION);
    await c.addAll(SHELL).catch(() => {});
    for (const u of LIBS) { try { const r = await fetch(u, { mode: 'cors' }); if (r.ok) await c.put(u, r); } catch (x) { /* offline install */ } }
    self.skipWaiting();
  })());
});
self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== VERSION) await caches.delete(k);
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET') return;
  if (url.origin === location.origin && (url.pathname.includes('/db/') || url.pathname.includes('/helper/') || url.pathname.includes('/_session'))) return;
  if (url.hostname === 'cdn.jsdelivr.net') {
    e.respondWith(caches.match(req).then(hit => hit || fetch(req).then(r => { if (r.ok) caches.open(VERSION).then(c => c.put(req, r.clone())); return r; })));
    return;
  }
  if (url.origin !== location.origin) return;
  e.respondWith((async () => {
    try {
      const r = await fetch(req, { cache: 'no-cache' });   // always check the server, so updates arrive right away
      if (r.ok && r.type === 'basic') { const c = await caches.open(VERSION); c.put(req, r.clone()); }
      return r;
    } catch (x) {
      const hit = await caches.match(req, { ignoreSearch: true });
      if (hit) return hit;
      if (req.mode === 'navigate') return caches.match('index.html');
      throw x;
    }
  })());
});
