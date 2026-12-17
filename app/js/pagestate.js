// What web pages (study guides and the like) save, kept in the synced database so it follows you to every
// device. One small doc per saved thing: hs:<file>:<db|ls>:<key>. "db" is the page's notes database (what
// Claude's study-guide pads use), "ls" is its localStorage. Field-level merge, like everything else.
import { getDB, get, patch, putNew, ev, localGet, localPut, idx, idOf, getBlob } from './store.js';
import { deviceId } from './util.js';

const pre = fileId => 'hs:' + fileId + ':';

// everything this page saved: { db: {key: value}, ls: {key: value} }
export async function loadState(fileId) {
  const out = { db: {}, ls: {} };
  const r = await getDB().allDocs({ startkey: pre(fileId), endkey: pre(fileId) + '￿', include_docs: true });
  for (const row of r.rows) {
    const d = row.doc; if (!d || d.gone || d.v === undefined) continue;
    const rest = d._id.slice(pre(fileId).length), i = rest.indexOf(':');
    const ns = rest.slice(0, i), key = rest.slice(i + 1);
    if (out[ns]) out[ns][key] = d.v;
  }
  // 1.2.1 kept page saves on this device only: move them into the synced database once
  const old = await localGet('html:' + fileId);
  if (old && old.data && !old.moved) {
    for (const k in old.data) if (!(k in out.ls)) { out.ls[k] = old.data[k]; await saveState(fileId, 'ls', k, old.data[k]); }
    await localPut('html:' + fileId, { data: {}, moved: true, t: Date.now() });
  }
  return out;
}

// saves for one key happen in order; different keys in parallel
const chains = new Map();
export function saveState(fileId, ns, key, val) {
  const id = pre(fileId) + ns + ':' + key;
  const run = async () => {
    const fields = val === undefined ? { v: undefined, gone: true, dev: deviceId() } : { v: val, gone: false, dev: deviceId() };
    if (await get(id)) { await patch(id, fields, { touch: false }); return; }
    if (val === undefined) return;
    try { await putNew({ _id: id, v: val, gone: false, t: Date.now(), dev: deviceId() }); }
    catch (e) { if (e.status === 409) await patch(id, fields, { touch: false }); else throw e; }
  };
  const p = (chains.get(id) || Promise.resolve()).then(run, run);
  chains.set(id, p.catch(() => {}));
  return p;
}

// changes made on other devices while the page is open
export function onRemoteState(fileId, cb) {
  return ev.on('doc', d => {
    if (!d._id.startsWith(pre(fileId)) || d.dev === deviceId()) return;
    const rest = d._id.slice(pre(fileId).length), i = rest.indexOf(':');
    cb(rest.slice(0, i), rest.slice(i + 1), d.gone || d._deleted ? undefined : d.v);
  });
}

// ---- bringing in notes from the same study guide on claude.ai ----
// The guide's "Export notes for Margin" file has what it saved to the Claude account (docs) and in that browser
// (ls). Pads keep one list of strokes each and the newest copy wins, so we merge: every stroke from both sides,
// saved with a new time so the merged copy wins everywhere.
const Q = 2000;
function enc(st) {
  return JSON.stringify({ h: st.h, s: st.s.map(s => {
    const o = { w: Math.round(s.w * 1000) / 1000 }; if (s.e) o.e = 1; if (s.h) o.h = 1; if (s.c) o.c = s.c;
    const a = []; let px = 0, py = 0; const n = s.p.length;
    s.p.forEach((q, i) => { const x = Math.round(q[0] * Q), y = Math.round(q[1] * Q), p = Math.round((q[2] || 0.5) * 20);
      if (i > 0 && i < n - 1 && Math.abs(x - px) <= 1 && Math.abs(y - py) <= 1) return; a.push(x - px, y - py, p); px = x; py = y; });
    o.p = a.join(','); return o;
  }) });
}
function dec(str) {
  const o = JSON.parse(str);
  return { h: o.h, s: (o.s || []).map(s => { const r = { w: s.w, p: [] }; if (s.e) r.e = true; if (s.h) r.h = 1; if (s.c) r.c = s.c;
    const a = s.p ? s.p.split(',').map(Number) : []; let x = 0, y = 0;
    for (let i = 0; i + 2 < a.length; i += 3) { x += a[i]; y += a[i + 1]; r.p.push([x / Q, y / Q, a[i + 2] / 20]); } return r; }) };
}
// a pad's strokes from a {id: doc} map of db docs (with its ~1, ~2 … parts)
function padFromDocs(m, id) {
  const r = m[id]; if (!r || typeof r.c !== 'string') return null;
  let str = r.c; for (let k = 1; k < (r.n || 1); k++) { const part = m[id + '~' + k]; if (!part) return null; str += part.c; }
  try { return dec(str); } catch (e) { return null; }
}
function padFromLs(v) { try { const o = JSON.parse(v); return o && Array.isArray(o.s) ? o : null; } catch (e) { return null; } }
const sig = s => { const a = s.p[0] || [0, 0], b = s.p[s.p.length - 1] || a, r = v => Math.round(v * 400); return [s.e ? 1 : 0, r(a[0]), r(a[1]), r(b[0]), r(b[1]), s.p.length > 2 ? 1 : 0].join(','); };

export async function importGuideNotes(fileId, j) {
  if (!j || (!Array.isArray(j.docs) && !j.ls)) throw new Error('That isn’t a notes file from a study guide.');
  const DB = 'data/users/me/';
  const cur = await loadState(fileId);
  const curDocs = {}; for (const k in cur.db) if (k.startsWith(DB)) curDocs[k.slice(DB.length)] = cur.db[k];
  const inDocs = {}; for (const d of j.docs || []) if (d && typeof d.id === 'string' && d.data && typeof d.data === 'object') inDocs[d.id] = d.data;
  const inLs = j.ls && typeof j.ls === 'object' ? j.ls : {};
  // the pads' storage prefix (sgpad: unless the guide set its own)
  const lsKeys = Object.keys(inLs).concat(Object.keys(cur.ls)).filter(k => padFromLs(inLs[k] || cur.ls[k]));
  const prefix = (lsKeys[0] && lsKeys[0].slice(0, lsKeys[0].indexOf(':') + 1)) || 'sgpad:';
  const ids = new Set();
  for (const id in inDocs) if (!id.includes('~') && typeof inDocs[id].c === 'string') ids.add(id);
  for (const k in inLs) if (k.startsWith(prefix) && padFromLs(inLs[k])) ids.add(k.slice(prefix.length));
  let pads = 0, added = 0;
  for (const id of ids) {
    // older (claude.ai) first, then what's already in Margin, so Margin's later erasing still applies on top
    const srcs = [padFromDocs(inDocs, id), padFromLs(inLs[prefix + id]), padFromDocs(curDocs, id), padFromLs(cur.ls[prefix + id])].filter(Boolean);
    const seen = new Set(), s = []; let h = 0, mine = 0;
    srcs.forEach((p, i) => { h = Math.max(h, p.h || 0); for (const st of p.s || []) { if (!st || !Array.isArray(st.p) || !st.p.length) continue; const g = sig(st); if (seen.has(g)) continue; seen.add(g); s.push(st); if (i >= 2) mine++; } });
    const before = new Set(); [padFromDocs(curDocs, id), padFromLs(cur.ls[prefix + id])].filter(Boolean).forEach(p => (p.s || []).forEach(st => before.add(sig(st))));
    const fresh = s.filter(st => !before.has(sig(st))).length;
    void mine;
    if (!fresh) continue;
    const st = { h: h || 420, s, t: Date.now() };
    const str = enc(st), parts = [];
    for (let i = 0; i < str.length; i += 180000) parts.push(str.slice(i, i + 180000));
    if (!parts.length) parts.push('');
    for (let k = 1; k < parts.length; k++) await saveState(fileId, 'db', DB + id + '~' + k, { c: parts[k] });
    await saveState(fileId, 'db', DB + id, { c: parts[0], n: parts.length, t: st.t, v: 1 });
    await saveState(fileId, 'ls', prefix + id, JSON.stringify(st));
    pads++; added += fresh;
  }
  // anything else the guide saved that Margin doesn't have yet (checked-off answers and the like)
  for (const k in inLs) if (!k.startsWith(prefix) && !(k in cur.ls)) await saveState(fileId, 'ls', k, String(inLs[k]));
  return { pads, strokes: added };
}

// ---- a notes file (from a guide's "Export notes for Margin") finds its guide and goes into it by itself ----
// "CE 321 Fluids Final Guide (offline copy).html" and "CE 321 Fluids Final Guide notes.json" both → "ce321fluidsfinalguide"
const norm = t => String(t || '').toLowerCase().replace(/\.(html?|json)$/, '').replace(/\([^)]*\)/g, '')
  .replace(/\b(notes|offline|copy|older|version|latest|final version)\b/g, '').replace(/[^a-z0-9]+/g, '');
export async function readNotesFile(fileId) {
  const f = idx.files.get(fileId); if (!f || !/\.json$/i.test(f.name || '')) return null;
  if ((f.size || 0) > 60e6) return null;
  try { const j = JSON.parse(await (await getBlob(f.cur)).text()); return j && j.margin === 'guide-notes' ? j : null; } catch (e) { return null; }
}
// the HTML file this notes file belongs to: same name, or the same <title> inside
export async function guideFor(j) {
  const want = norm(j.title); if (!want) return null;
  const html = [...idx.files.values()].filter(f => !f.trashedAt && /\.html?$/i.test(f.name || ''));
  const newest = list => list.sort((a, b) => (b.mt || 0) - (a.mt || 0))[0];
  const byName = html.filter(f => norm(f.name) === want);
  if (byName.length) return newest(byName);
  // the <title> inside the page (the guide on claude.ai and its Drive copy share it)
  const byTitle = [];
  for (const f of html.slice(0, 120)) {
    try {
      const head = (await (await getBlob(f.cur)).text()).slice(0, 400000);
      const m = /<title[^>]*>([^<]*)<\/title>/i.exec(head);
      if (m && norm(m[1].replace(/&amp;/g, '&')) === want) byTitle.push(f);
    } catch (e) { /* skip */ }
  }
  if (byTitle.length) return newest(byTitle);
  // close enough: one name contains the other
  const near = html.filter(f => { const n = norm(f.name); return n.length > 6 && (n.includes(want) || want.includes(n)); });
  return near.length ? newest(near) : null;
}
// merge it in and put the notes file in the trash. Returns {guide, strokes} or null if it isn't one / no guide.
export async function absorbNotesFile(fileId) {
  const j = await readNotesFile(fileId); if (!j) return null;
  const g = await guideFor(j); if (!g) return { guide: null, title: j.title };
  const r = await importGuideNotes(idOf(g._id), j);
  await patch('fi:' + fileId, { trashedAt: Date.now() });
  return { guide: g, strokes: r.strokes, pads: r.pads };
}

// notes files that arrived before Margin could merge them (or before their guide did): try them once per
// version, quietly, a little after start-up
export async function absorbPending() {
  const out = [];
  for (const f of [...idx.files.values()]) {
    if (f.trashedAt || !/\.json$/i.test(f.name || '') || !f.cur) continue;
    const key = 'notesfile:' + idOf(f._id) + ':' + f.cur.v;
    const seen = await localGet(key); if (seen && seen.done) continue;
    try {
      const r = await absorbNotesFile(idOf(f._id));
      // not a notes file, or merged: done. A notes file whose guide isn't here yet: try again next time.
      if (!r || r.guide) await localPut(key, { done: true, t: Date.now() });
      if (r && r.guide) out.push(r);
    } catch (e) { console.warn('notes file', e); }
  }
  return out;
}
