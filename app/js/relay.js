// Claude → Margin relay (app side). The server's helper watches one Google Drive folder and keeps the
// files on its hard drives; this adds them to the "From Claude" folder. A changed file becomes a new
// version of the same Margin file, so anything you wrote on it stays. Subfolders in Drive become the same
// subfolders inside "From Claude".
import { idx, create, setFileVersion, pieceVersion, serverFilesOn, patch } from './store.js';
import { toast } from './ui.js';

const FOLDER = 'fromclaude';
let timer = 0, busy = false;

export function startRelay() {
  if (timer) return;
  const tick = () => relayTick().catch(e => console.warn('relay', e));
  setTimeout(tick, 6000);
  timer = setInterval(tick, 3 * 60 * 1000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });
}

// Drive file ids are letters, digits, - and _ : safe as part of a Margin id, so every device makes the same
// Margin file for the same Drive file (no duplicates when two devices import at once).
const fileIdFor = id => 'cl' + id;

async function inbox() {
  if (idx.folders.get(FOLDER)) {
    const f = idx.folders.get(FOLDER);
    if (f.trashedAt) await patch(f._id, { trashedAt: null });
    return FOLDER;
  }
  try { await create('folder', { name: 'From Claude', parent: 'root', star: true, trashedAt: null, claude: true }, FOLDER); } catch (e) { /* another device made it */ }
  return FOLDER;
}

// The Drive folders above a file, made inside "From Claude" (same ids on every device, so no duplicates).
// A top folder called "Claude" is skipped: inside "From Claude" it would only repeat the name.
async function folderFor(path) {
  let parent = await inbox();
  const list = (path || []).filter((x, i) => !(i === 0 && /^claude$/i.test(String(x[1]).trim())));
  for (const [id, name] of list) {
    const fid = fileIdFor(id), f = idx.folders.get(fid);
    if (!f) {
      try { await create('folder', { name, cname: name, parent, star: false, trashedAt: null, claude: true }, fid); } catch (e) { if (e.status !== 409) throw e; }
    } else {
      const ch = {};
      if (f.trashedAt) ch.trashedAt = null;
      // renamed in Drive, and you haven't renamed it in Margin: follow Drive
      if (f.cname !== name && (f.name === f.cname || !f.cname)) { ch.name = name; ch.cname = name; }
      if (Object.keys(ch).length) await patch(f._id, ch);
    }
    parent = fid;
  }
  return parent;
}

export async function relayTick({ quiet = false } = {}) {
  if (busy || !serverFilesOn()) return 0;
  busy = true;
  try {
    const r = await fetch(location.origin + '/helper/relay/list', { credentials: 'same-origin', cache: 'no-store' });
    if (!r.ok) return 0;
    const { items = [] } = await r.json();
    let added = 0, updated = 0;
    for (const it of items) {
      if (!it.ch || !it.ch.length) continue;
      const fid = fileIdFor(it.id), f = idx.files.get(fid);
      const piece = { name: it.name, ch: it.ch, size: it.size, mime: it.mime };
      const dir = await folderFor(it.path);
      if (!f) {
        try {
          await create('file', { name: it.name, parent: dir, mime: it.mime, size: it.size, cur: pieceVersion(piece), vers: [], star: false, trashedAt: null,
            claude: { id: it.id, rev: it.rev, kind: 'added', at: Date.now(), dir } }, fid);
          added++;
          if (/\.json$/i.test(it.name || '')) import('./importer.js').then(m => m.absorbSoon(fid));
        } catch (e) { if (e.status !== 409) throw e; }
      } else if (f.claude && f.claude.rev !== it.rev && !f.trashedAt) {
        await setFileVersion(fid, piece, { claude: { id: it.id, rev: it.rev, kind: 'updated', at: Date.now(), dir: f.claude.dir || dir }, arch: null, archAuto: null });
        updated++;
      } else if (f.claude && !f.trashedAt && (f.claude.dir || FOLDER) !== dir && (f.parent || 'root') === (f.claude.dir || FOLDER)) {
        // moved to another folder in Drive (and not moved by you in Margin): move it here too
        await patch(f._id, { parent: dir, claude: Object.assign({}, f.claude, { dir }) });
      }
    }
    if (!quiet && (added || updated)) toast(`Claude ${added ? `added ${added} file${added > 1 ? 's' : ''}` : ''}${added && updated ? ' and ' : ''}${updated ? `updated ${updated}` : ''}`, 3500);
    return added + updated;
  } finally { busy = false; }
}

// settings page helpers
const H = p => location.origin + '/helper/relay/' + p;
export async function relayStatus() { const r = await fetch(H('status'), { credentials: 'same-origin', cache: 'no-store' }); if (!r.ok) throw new Error(r.status === 404 ? 'old-server' : 'HTTP ' + r.status); return r.json(); }
export async function relaySetup(key, folder) {
  const r = await fetch(H('config'), { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key, folder }) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}
export async function relaySyncNow() { await fetch(H('sync'), { method: 'POST', credentials: 'same-origin' }); }
export async function relayForget() { await fetch(H('forget'), { method: 'POST', credentials: 'same-origin' }); }
export async function storageInfo() { const r = await fetch(location.origin + '/helper/storage', { credentials: 'same-origin', cache: 'no-store' }); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }
export async function tidyNow() { await fetch(location.origin + '/helper/storage/tidy', { method: 'POST', credentials: 'same-origin' }); }
