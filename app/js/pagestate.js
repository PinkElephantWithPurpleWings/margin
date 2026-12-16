// What web pages (study guides and the like) save, kept in the synced database so it follows you to every
// device. One small doc per saved thing: hs:<file>:<db|ls>:<key>. "db" is the page's notes database (what
// Claude's study-guide pads use), "ls" is its localStorage. Field-level merge, like everything else.
import { getDB, get, patch, putNew, ev, localGet, localPut } from './store.js';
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
