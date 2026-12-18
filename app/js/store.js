// Offline-first storage on top of PouchDB (IndexedDB). Every record has a permanent random id.
//
// Doc id prefixes:
//   fo:<id>            folder
//   fi:<id>            drive file (versions point at content-hashed chunks)
//   ch:<sha256>        file chunk (immutable, binary attachment "d")
//   nb:<id>            notebook (kind: notes | slides | ann = annotations on a drive file)
//   pg:<id>            page
//   st:<pageId>:<id>   one ink stroke (points never change; del/m/c/rg are mergeable fields)
//   it:<pageId>:<id>   page item (text box or image)
//   sn:<pageId>:<t>    page snapshot for version history
//
// Mutable fields carry a hybrid-logical-clock stamp in `hv`. When two devices edit the same doc
// offline, the conflict is resolved field by field (newest stamp wins), so nothing is silently
// lost. Strokes are separate docs, so two devices writing on the same page never conflict at all.
import { PouchDB, loadMemoryAdapter } from './libs.js';
import { rid, hlc, hlcObserve, Emitter, orderBetween, sha256Hex, deviceId } from './util.js';

export const ev = new Emitter();
export const idx = {
  folders: new Map(), files: new Map(), notebooks: new Map(), pages: new Map(),
  pagesByNb: new Map(), annBySrc: new Map(),
};
let db = null, local = null, dbName = 'notesdrive';
export function getDB() { return db; }
export function getDBName() { return dbName; }

const CHUNK = 2 * 1024 * 1024;
const PFX = { folder: 'fo', file: 'fi', notebook: 'nb', page: 'pg' };

export function idOf(_id) { const i = _id.indexOf(':'); return _id.slice(i + 1); }
export function typeOf(_id) { return { fo: 'folder', fi: 'file', nb: 'notebook', pg: 'page', st: 'stroke', it: 'item', sn: 'snap', ch: 'chunk' }[_id.slice(0, 2)]; }

// ---------------- open ----------------
const withTimeout = (p, ms, what) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(what + ' did not respond')), ms))]);
export let memoryOnly = false; // true when the browser blocked storage and the demo runs in memory

async function openWith(P, name, opts) {
  const d = new P(name, Object.assign({ auto_compaction: true, revs_limit: 50 }, opts));
  const l = new P(name + '-local', Object.assign({ auto_compaction: true }, opts)); // thumbnails etc. — never synced
  await withTimeout(d.info(), 8000, 'Browser storage');
  return [d, l];
}

export async function openStore(name = 'notesdrive', { memoryFallback = false } = {}) {
  dbName = name;
  window.__boot = 'loading the database library';
  const P = await PouchDB();
  window.__boot = 'opening browser storage';
  try {
    if (window.__ndMemoryOnly && memoryFallback) throw new Error('storage blocked');
    [db, local] = await openWith(P, name, {});
  } catch (e) {
    if (!memoryFallback) throw e;
    // Storage is blocked here (e.g. inside an embedded frame). The demo can live in memory instead.
    console.warn('storage unavailable, demo runs in memory:', e);
    window.__boot = 'loading the in-memory database';
    await loadMemoryAdapter();
    [db, local] = await openWith(P, name, { adapter: 'memory' });
    memoryOnly = true;
  }
  try { if (!memoryOnly && navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) { /* ignore */ }
  window.__boot = 'reading your notes';
  for (const p of ['fo', 'fi', 'nb', 'pg']) {
    const r = await db.allDocs({ startkey: p + ':', endkey: p + ':\uffff', include_docs: true, conflicts: true });
    for (const row of r.rows) { indexDoc(row.doc); if (row.doc._conflicts) queueResolve(row.doc); }
  }
  db.changes({ since: 'now', live: true, include_docs: true, conflicts: true })
    .on('change', ch => onChange(ch.doc))
    .on('error', e => console.error('changes feed', e));
  return db;
}

function onChange(doc) {
  if (!doc) return;
  if (doc.hv) for (const k in doc.hv) hlcObserve(doc.hv[k]);
  if (doc._conflicts && doc._conflicts.length) queueResolve(doc);
  const t = typeOf(doc._id);
  if (t === 'folder' || t === 'file' || t === 'notebook' || t === 'page') {
    indexDoc(doc);
    ev.emit(t, doc);
    ev.emit('tree', doc);
  } else if (t === 'stroke' || t === 'item') {
    ev.emit('ink:' + doc.pg, doc);
    ev.emit('ink', doc);
  } else if (t === 'snap') ev.emit('snap', doc);
  ev.emit('doc', doc);
}

function indexDoc(doc) {
  const t = typeOf(doc._id), id = idOf(doc._id);
  const map = { folder: idx.folders, file: idx.files, notebook: idx.notebooks, page: idx.pages }[t];
  if (!map) return;
  if (doc._deleted) {
    const old = map.get(id); map.delete(id);
    if (t === 'page' && old) { const s = idx.pagesByNb.get(old.nb); if (s) s.delete(id); }
    if (t === 'notebook' && old && old.src) idx.annBySrc.delete(old.src);
    return;
  }
  const old = map.get(id);
  map.set(id, doc);
  if (t === 'page') {
    if (old && old.nb !== doc.nb) { const s = idx.pagesByNb.get(old.nb); if (s) s.delete(id); }
    if (!idx.pagesByNb.has(doc.nb)) idx.pagesByNb.set(doc.nb, new Set());
    idx.pagesByNb.get(doc.nb).add(id);
  }
  if (t === 'notebook' && doc.kind === 'ann' && doc.src) idx.annBySrc.set(doc.src, id);
}

// ---------------- conflict resolution ----------------
const resolving = new Set();
function queueResolve(doc) {
  if (resolving.has(doc._id)) return;
  resolving.add(doc._id);
  setTimeout(() => resolveConflicts(doc._id).catch(e => console.warn('resolve', e)).finally(() => resolving.delete(doc._id)), 50);
}
export function mergeDocs(a, b) {
  // field-level last-writer-wins on `hv` stamps
  const out = Object.assign({}, a, { hv: Object.assign({}, a.hv || {}) });
  const bh = b.hv || {};
  for (const k in bh) {
    if ((bh[k] || '') > (out.hv[k] || '')) {
      if (b[k] === undefined) delete out[k]; else out[k] = b[k];
      out.hv[k] = bh[k];
    }
  }
  return out;
}
async function resolveConflicts(_id) {
  const doc = await db.get(_id, { conflicts: true });
  if (!doc._conflicts || !doc._conflicts.length) return;
  let merged = doc;
  const losers = [];
  for (const rev of doc._conflicts) {
    let other; try { other = await db.get(_id, { rev }); } catch (e) { continue; }
    losers.push(other);
    if (typeOf(_id) === 'file' && other.cur && merged.cur && other.cur.v !== merged.cur.v &&
        !(merged.vers || []).some(v => v.v === other.cur.v) && !(other.vers || []).some(v => v.v === merged.cur.v)) {
      // two devices replaced the same file offline: keep both, like Google Drive
      await makeConflictCopy(other);
      const o2 = Object.assign({}, other); delete o2.hv.cur; // don't let the content win the merge
      merged = mergeDocs(merged, Object.assign(o2, { cur: merged.cur }));
    } else merged = mergeDocs(merged, other);
  }
  const ops = [Object.assign({}, merged, { _rev: doc._rev })];
  delete ops[0]._conflicts;
  for (const l of losers) ops.push({ _id, _rev: l._rev, _deleted: true });
  await db.bulkDocs(ops);
}
async function makeConflictCopy(other) {
  const when = new Date((other.cur && other.cur.t) || Date.now());
  const stamp = when.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const m = /^(.*?)(\.[a-z0-9]{1,8})?$/i.exec(other.name || 'file');
  await create('file', {
    name: `${m[1]} (conflict copy ${stamp})${m[2] || ''}`, parent: other.parent, mime: other.mime,
    size: other.cur.size, cur: other.cur, vers: [], star: false, trashedAt: null,
  });
}

// ---------------- basic CRUD ----------------
const META = ['t', 'dev'];
function stampAll(doc, fields) {
  doc.hv = doc.hv || {};
  const s = hlc();
  for (const k of fields) if (!META.includes(k) && k !== 'hv' && k[0] !== '_') doc.hv[k] = s;
  return doc;
}
export async function create(type, fields, id = rid()) {
  const now = Date.now();
  const doc = Object.assign({ _id: PFX[type] + ':' + id, t: now, mt: now, dev: deviceId() }, fields);
  stampAll(doc, Object.keys(fields).concat(['mt']));
  await db.put(doc);
  indexDoc(doc);
  return id;
}
export async function get(_id) { try { return await db.get(_id); } catch (e) { return null; } }

// patch fields; retries on conflicts. null = clear the field.
export async function patch(_id, fields, { touch = true } = {}) {
  for (let attempt = 0; attempt < 6; attempt++) {
    let doc = await get(_id);
    if (!doc) return null;
    const keys = Object.keys(fields);
    for (const k of keys) { if (fields[k] === undefined) delete doc[k]; else doc[k] = fields[k]; }
    if (touch && !('mt' in fields)) { doc.mt = Date.now(); keys.push('mt'); }
    stampAll(doc, keys);
    try { const r = await db.put(doc); doc._rev = r.rev; indexDoc(doc); return doc; }
    catch (e) { if (e.status !== 409) throw e; }
  }
  throw new Error('Could not save ' + _id);
}
// patch many docs at once (e.g. erase 30 strokes). fields: map _id -> fields
export async function patchMany(map) {
  const ids = Object.keys(map);
  if (!ids.length) return;
  const r = await db.allDocs({ keys: ids, include_docs: true });
  const s = hlc(), docs = [];
  for (const row of r.rows) {
    if (!row.doc) continue;
    const doc = row.doc, f = map[doc._id];
    doc.hv = doc.hv || {};
    for (const k in f) { if (f[k] === undefined) delete doc[k]; else doc[k] = f[k]; doc.hv[k] = s; }
    docs.push(doc);
  }
  const res = await db.bulkDocs(docs);
  const retry = [];
  res.forEach((x, i) => { if (x.error && x.status === 409) retry.push(docs[i]._id); });
  for (const id of retry) await patch(id, map[id], { touch: false });
}
export async function putNew(doc) { // new stroke/item/snapshot (doc already has _id)
  doc.dev = doc.dev || deviceId();
  if (!doc.hv) stampAll(doc, Object.keys(doc));
  const r = await db.put(doc); doc._rev = r.rev; return doc;
}
export async function putNewMany(docs) {
  for (const d of docs) { d.dev = d.dev || deviceId(); if (!d.hv) stampAll(d, Object.keys(d)); }
  const r = await db.bulkDocs(docs);
  r.forEach((x, i) => { if (x.ok) docs[i]._rev = x.rev; });
  return docs;
}
export async function hardDelete(_ids) {
  if (!_ids.length) return;
  const r = await db.allDocs({ keys: _ids });
  const ops = r.rows.filter(x => x.value && !x.value.deleted).map(x => ({ _id: x.id, _rev: x.value.rev, _deleted: true }));
  if (ops.length) await db.bulkDocs(ops);
}

// ---------------- pages + ink ----------------
export function pagesOf(nbId, { withDeleted = false } = {}) {
  const s = idx.pagesByNb.get(nbId);
  if (!s) return [];
  const out = [];
  for (const id of s) { const p = idx.pages.get(id); if (p && (withDeleted || !p.del)) out.push(p); }
  out.sort((a, b) => (a.order < b.order ? -1 : a.order > b.order ? 1 : (a._id < b._id ? -1 : 1)));
  return out;
}
export async function loadInk(pgId) {
  const [s, i] = await Promise.all([
    db.allDocs({ startkey: 'st:' + pgId + ':', endkey: 'st:' + pgId + ':￿', include_docs: true }),
    db.allDocs({ startkey: 'it:' + pgId + ':', endkey: 'it:' + pgId + ':￿', include_docs: true }),
  ]);
  return { strokes: s.rows.map(r => r.doc), items: i.rows.map(r => r.doc) };
}
export function strokeId(pgId) { return 'st:' + pgId + ':' + rid(16); }
export function itemId(pgId) { return 'it:' + pgId + ':' + rid(16); }

export async function addPage(nbId, fields, { after = null, before = null } = {}) {
  let a = '', b = '';
  const pages = pagesOf(nbId);
  if (after) { const i = pages.findIndex(p => idOf(p._id) === after); a = pages[i] ? pages[i].order : ''; b = pages[i + 1] ? pages[i + 1].order : ''; }
  else if (before) { const i = pages.findIndex(p => idOf(p._id) === before); b = pages[i] ? pages[i].order : ''; a = pages[i - 1] ? pages[i - 1].order : ''; }
  else { a = pages.length ? pages[pages.length - 1].order : ''; }
  const order = orderBetween(a, b);
  return create('page', Object.assign({ nb: nbId, order, del: false }, fields));
}

// Copy a page with all of its live ink (for "Duplicate page")
export async function duplicatePage(pgId) {
  const p = idx.pages.get(pgId); if (!p) return null;
  const f = {}; for (const k of ['tpl', 'size', 'hN', 'slide', 'doc', 'layout', 'padY', 'padH', 'nopad']) if (p[k] !== undefined) f[k] = p[k];
  const nid = await addPage(p.nb, f, { after: pgId });
  const ink = await loadInk(pgId);
  const docs = [];
  for (const s of ink.strokes) if (!s.del) docs.push(cloneInk(s, 'st:' + nid + ':' + rid(16), nid));
  for (const s of ink.items) if (!s.del) docs.push(cloneInk(s, 'it:' + nid + ':' + rid(16), nid));
  if (docs.length) await putNewMany(docs);
  return nid;
}
export function cloneInk(d, newId, pg) {
  const o = {}; for (const k in d) if (k[0] !== '_' && k !== 'hv') o[k] = d[k];
  o._id = newId; o.pg = pg; o.t = Date.now(); delete o.hv; return o;
}

// ---------------- snapshots (page version history) ----------------
export async function snapshotPage(pgId, live) {
  const t = Date.now();
  await putNew({ _id: 'sn:' + pgId + ':' + t.toString(36).padStart(9, '0'), pg: pgId, t, live });
  // keep the newest 60 per page
  const r = await db.allDocs({ startkey: 'sn:' + pgId + ':', endkey: 'sn:' + pgId + ':￿' });
  if (r.rows.length > 60) await hardDelete(r.rows.slice(0, r.rows.length - 60).map(x => x.id));
}
export async function listSnapshots(pgId) {
  const r = await db.allDocs({ startkey: 'sn:' + pgId + ':', endkey: 'sn:' + pgId + ':￿', include_docs: true, descending: false });
  return r.rows.map(x => x.doc).reverse();
}

// ---------------- binary content (content-addressed chunks) ----------------
// ---------------- big files on the server's hard drives ----------------
// When signed in to a Margin server, photos, videos and other big uploads go straight to the server's hard
// drives (the helper's /blob store) instead of the database, and cold files are moved there every night.
// Pieces this device doesn't have are fetched from the server when needed (and kept in a cache).
let serverFiles = false;
export function useServerFiles(on) { serverFiles = !!on; }
export function serverFilesOn() { return serverFiles; }
const BLOB_URL = h => location.origin + '/helper/blob/' + h;
const BLOB_CACHE = 'margin-blobs', CACHE_MAX = 600 * 1024 * 1024;
export function wantsServer(mime, size) { return serverFiles && (/^(image|video|audio)\//.test(mime || '') || size > 8 * 1024 * 1024); }
async function remoteHas(h) { try { return (await fetch(BLOB_URL(h), { method: 'HEAD', credentials: 'same-origin' })).ok; } catch (e) { return false; } }
async function remotePut(h, buf) {
  const r = await fetch(BLOB_URL(h), { method: 'PUT', body: buf, credentials: 'same-origin', headers: { 'Content-Type': 'application/octet-stream' } });
  if (!r.ok) throw new Error('upload failed (' + r.status + ')');
}
async function remoteGet(h) {
  let cache = null;
  try { cache = await caches.open(BLOB_CACHE); const hit = await cache.match(BLOB_URL(h)); if (hit) { touchCache(h, 0); return await hit.blob(); } } catch (e) { cache = null; }
  const r = await fetch(BLOB_URL(h), { credentials: 'same-origin' });
  if (!r.ok) throw new Error(r.status === 401 ? 'Sign in to open this file (it is stored on your server).' : 'This file is stored on your server, which can’t be reached right now.');
  const b = await r.blob();
  if (cache) { try { await cache.put(BLOB_URL(h), new Response(b)); touchCache(h, b.size, cache); } catch (e) { /* cache full: fine */ } }
  return b;
}
function touchCache(h, size, cache) {
  let L; try { L = JSON.parse(localStorage.getItem('nd.blobLRU') || '[]'); } catch (e) { L = []; }
  const old = L.find(x => x[0] === h); L = L.filter(x => x[0] !== h); L.push([h, size || (old && old[1]) || 0]);
  let total = L.reduce((a, x) => a + x[1], 0);
  while (cache && total > CACHE_MAX && L.length > 1) { const [k, s] = L.shift(); total -= s; cache.delete(BLOB_URL(k)).catch(() => {}); }
  try { localStorage.setItem('nd.blobLRU', JSON.stringify(L)); } catch (e) { /* ignore */ }
}
// a direct link that streams a whole file from the server (videos can seek), or null
export function fileStreamUrl(fileId, ver) { return serverFiles ? location.origin + '/helper/file/' + encodeURIComponent(fileId) + (ver ? '?v=' + encodeURIComponent(ver) : '') : null; }

export async function putBlob(blob, onProgress, { remote = false } = {}) {
  const chunks = [];
  remote = remote && serverFiles;
  for (let off = 0; off < blob.size || (off === 0 && blob.size === 0); off += CHUNK) {
    const part = blob.slice(off, off + CHUNK);
    const buf = await part.arrayBuffer();
    const hsh = await sha256Hex(buf);
    chunks.push(hsh);
    if (remote) {
      try { if (!(await remoteHas(hsh))) await remotePut(hsh, buf); if (onProgress) onProgress(Math.min(1, (off + CHUNK) / Math.max(1, blob.size))); if (blob.size === 0) break; continue; }
      catch (e) { console.warn('server upload failed, keeping this file in the database for now', e); remote = false; }
    }
    const id = 'ch:' + hsh;
    let have = false;
    try { await db.get(id); have = true; } catch (e) { /* new chunk */ }
    if (!have) {
      try {
        await db.put({ _id: id, _attachments: { d: { content_type: 'application/octet-stream', data: new Blob([buf]) } } });
      } catch (e) { if (e.status !== 409) throw e; }
    }
    if (onProgress) onProgress(Math.min(1, (off + CHUNK) / Math.max(1, blob.size)));
    if (blob.size === 0) break;
  }
  return { ch: chunks, size: blob.size, mime: blob.type || 'application/octet-stream' };
}
const blobCache = new Map();
export async function getBlob(ver) {
  const key = ver.ch.join(',');
  if (blobCache.has(key)) return blobCache.get(key);
  const parts = [];
  for (const h of ver.ch) {
    let p = null;
    try { p = await db.getAttachment('ch:' + h, 'd'); } catch (e) { /* not in the database: on the server's hard drives */ }
    parts.push(p || await remoteGet(h));
  }
  const b = new Blob(parts, { type: ver.mime || 'application/octet-stream' });
  if (blobCache.size > 40) blobCache.delete(blobCache.keys().next().value);
  blobCache.set(key, b);
  return b;
}
export async function hasBlob(ver) {
  for (const h of ver.ch) { try { await db.get('ch:' + h); } catch (e) { if (!serverFiles || !(await remoteHas(h))) return false; } }
  return true;
}

// ---------------- drive helpers ----------------
export async function createFile(parent, file, onProgress, extra = null) {
  const v = await putBlob(file, onProgress, { remote: !(extra && extra.att) && wantsServer(file.type, file.size) });
  const ver = Object.assign({ v: rid(10), t: Date.now(), dev: deviceId(), name: file.name }, v);
  return create('file', Object.assign({ name: file.name || 'Untitled', parent, mime: v.mime, size: v.size, cur: ver, vers: [], star: false, trashedAt: null }, extra || {}));
}
export async function replaceFileContent(fileId, blob) {
  const f = idx.files.get(fileId); if (!f) return;
  const v = await putBlob(blob, null, { remote: wantsServer(blob.type || f.mime, blob.size) });
  const ver = Object.assign({ v: rid(10), t: Date.now(), dev: deviceId(), name: f.name }, v);
  const vers = [f.cur].concat(f.vers || []).slice(0, 30);
  await patch(f._id, { cur: ver, vers, size: v.size, mime: v.mime });
}
// a new version made of pieces already on the server (Claude relay); notes written on the file stay
export async function setFileVersion(fileId, piece, fields = {}) {
  const f = idx.files.get(fileId); if (!f) return;
  const ver = { v: rid(10), t: Date.now(), dev: deviceId(), name: piece.name || f.name, ch: piece.ch, size: piece.size, mime: piece.mime };
  await patch(f._id, Object.assign({ cur: ver, vers: [f.cur].concat(f.vers || []).slice(0, 30), size: ver.size, mime: ver.mime }, fields));
}
export function pieceVersion(piece) { return { v: rid(10), t: Date.now(), dev: deviceId(), name: piece.name, ch: piece.ch, size: piece.size, mime: piece.mime }; }
export async function restoreFileVersion(fileId, v) {
  const f = idx.files.get(fileId); if (!f) return;
  const old = (f.vers || []).find(x => x.v === v); if (!old) return;
  const ver = Object.assign({}, old, { v: rid(10), t: Date.now(), dev: deviceId(), restoredFrom: old.v });
  await patch(f._id, { cur: ver, vers: [f.cur].concat(f.vers || []).slice(0, 30), size: ver.size, mime: ver.mime });
}

export function children(folderId, { trashed = false } = {}) {
  const folders = [], files = [], notebooks = [];
  for (const f of idx.folders.values()) if ((f.parent || 'root') === folderId && !!f.trashedAt === trashed) folders.push(f);
  for (const f of idx.files.values()) if ((f.parent || 'root') === folderId && !!f.trashedAt === trashed && !f.att) files.push(f);
  for (const n of idx.notebooks.values()) if (n.kind !== 'ann' && (n.parent || 'root') === folderId && !!n.trashedAt === trashed) notebooks.push(n);
  return { folders, files, notebooks };
}
export function isHidden(doc) {
  if (doc && doc.att) return true;   // a file inserted into a notebook lives inside that notebook, not in the drive
  // trashed itself or inside a trashed folder
  let cur = doc, guard = 0;
  while (cur && guard++ < 64) {
    if (cur.trashedAt) return true;
    const p = cur.parent; if (!p || p === 'root') return false;
    cur = idx.folders.get(p);
  }
  return false;
}
export function folderPath(folderId) {
  const out = []; let id = folderId, guard = 0;
  while (id && id !== 'root' && guard++ < 64) { const f = idx.folders.get(id); if (!f) break; out.unshift(f); id = f.parent; }
  return out;
}
export function isInside(folderId, maybeAncestor) {
  let id = folderId, guard = 0;
  while (id && guard++ < 64) { if (id === maybeAncestor) return true; const f = idx.folders.get(id); id = f ? f.parent : null; }
  return false;
}

// Permanently remove things that have been in the trash for more than 30 days.
export async function purgeTrash({ olderThanDays = 30, all = false } = {}) {
  const cut = Date.now() - olderThanDays * 864e5;
  const victims = [];
  const old = d => d.trashedAt && (all || d.trashedAt < cut);
  for (const f of idx.folders.values()) if (old(f)) victims.push(f);
  for (const f of idx.files.values()) if (old(f)) victims.push(f);
  for (const n of idx.notebooks.values()) if (old(n)) victims.push(n);
  for (const v of victims) await deleteForever(v._id);
  return victims.length;
}
export async function deleteForever(_id) {
  const t = typeOf(_id), id = idOf(_id), kill = [_id];
  if (t === 'folder') {
    for (const f of idx.folders.values()) if (f.parent === id) await deleteForever(f._id);
    for (const f of idx.files.values()) if (f.parent === id) await deleteForever(f._id);
    for (const n of idx.notebooks.values()) if (n.parent === id && n.kind !== 'ann') await deleteForever(n._id);
  }
  if (t === 'file') {
    const a = idx.annBySrc.get(id); if (a) await deleteForever('nb:' + a);
    // what a web page saved (study-guide pads)
    const r = await db.allDocs({ startkey: 'hs:' + id + ':', endkey: 'hs:' + id + ':\uffff' });
    r.rows.forEach(x => kill.push(x.id));
  }
  if (t === 'notebook') {
    for (const p of pagesOf(id, { withDeleted: true })) {
      const pid = idOf(p._id); kill.push(p._id);
      for (const pre of ['st:', 'it:', 'sn:']) {
        const r = await db.allDocs({ startkey: pre + pid + ':', endkey: pre + pid + ':￿' });
        r.rows.forEach(x => kill.push(x.id));
      }
    }
  }
  await hardDelete(kill);
}

// ---------------- local-only cache (thumbnails) ----------------
export async function localGet(id) { try { return await local.get(id); } catch (e) { return null; } }
export async function localPut(id, data) {
  const old = await localGet(id);
  try { await local.put(Object.assign({ _id: id }, data, old ? { _rev: old._rev } : {})); } catch (e) { /* ignore */ }
}

export async function stats() {
  const info = await db.info();
  let est = null; try { est = await navigator.storage.estimate(); } catch (e) { /* ignore */ }
  let persisted = null; try { persisted = await navigator.storage.persisted(); } catch (e) { /* ignore */ }
  return { docs: info.doc_count, est, persisted };
}
