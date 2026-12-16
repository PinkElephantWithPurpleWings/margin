// Third-party libraries. Loaded from ./vendor/ if present (run tools\fetch-vendor.ps1 once to make
// the app fully self-contained), otherwise from the jsDelivr CDN. The service worker caches them,
// so after the first load the app works offline either way.
const CDN = 'https://cdn.jsdelivr.net/npm/';
export const LIBS = {
  pouchdb: { local: 'vendor/pouchdb.min.js', cdn: CDN + 'pouchdb@9.0.0/dist/pouchdb.min.js', global: 'PouchDB' },
  pdflib: { local: 'vendor/pdf-lib.min.js', cdn: CDN + 'pdf-lib@1.17.1/dist/pdf-lib.min.js', global: 'PDFLib' },
  pdfjs: { local: 'vendor/pdf.min.mjs', cdn: CDN + 'pdfjs-dist@4.10.38/build/pdf.min.mjs' },
  pdfjsWorker: { local: 'vendor/pdf.worker.min.mjs', cdn: CDN + 'pdfjs-dist@4.10.38/build/pdf.worker.min.mjs' },
};

const cache = {};
function base() { return new URL('.', document.baseURI).href; }

// tools\fetch-vendor.ps1 writes vendor/ok.txt; one check tells us whether local copies exist
let vendorP = null;
function haveVendor() {
  if (!vendorP) vendorP = fetch('vendor/ok.txt', { method: 'HEAD', cache: 'no-store' })
    // a server that answers missing files with the app page (text/html) must not count as "copies exist"
    .then(r => r.ok && !/text\/html/i.test(r.headers.get('content-type') || '')).catch(() => false);
  return vendorP;
}
async function pick(lib) {
  return (await haveVendor()) ? base() + lib.local : lib.cdn;
}
function loadScript(src) {
  return new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = src; s.async = true; s.crossOrigin = 'anonymous';
    s.onload = res; s.onerror = () => rej(new Error('Could not load ' + src));
    document.head.appendChild(s);
  });
}
async function loadGlobal(name) {
  const lib = LIBS[name];
  if (window[lib.global]) return window[lib.global];
  if (!cache[name]) cache[name] = (async () => { await loadScript(await pick(lib)); return window[lib.global]; })();
  return cache[name];
}

export function PouchDB() { return loadGlobal('pouchdb'); }
// in-memory database (only used when the browser blocks storage, e.g. the demo inside an embedded frame)
export async function loadMemoryAdapter() {
  await PouchDB();
  if (!cache.memory) cache.memory = loadScript(CDN + 'pouchdb@9.0.0/dist/pouchdb.memory.min.js');
  return cache.memory;
}
export function PDFLib() { return loadGlobal('pdflib'); }

export function pdfjs() {
  if (!cache.pdfjs) cache.pdfjs = (async () => {
    const lib = await import(await pick(LIBS.pdfjs));
    const wsrc = await pick(LIBS.pdfjsWorker);
    try {
      // A cross-origin worker can't be started directly; a tiny same-origin blob module imports it.
      const blob = new Blob([`import ${JSON.stringify(wsrc)};`], { type: 'text/javascript' });
      lib.GlobalWorkerOptions.workerPort = new Worker(URL.createObjectURL(blob), { type: 'module' });
    } catch (e) {
      lib.GlobalWorkerOptions.workerSrc = wsrc;
    }
    return lib;
  })();
  return cache.pdfjs;
}
