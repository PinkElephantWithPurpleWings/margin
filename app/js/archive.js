// Archive: things tucked away out of the folder view (still searchable, starred and openable). Claude's files you
// haven't opened or changed for a while archive themselves; anything can be archived or brought back by hand.
// Fields: arch = when it was archived (null = not), va = when you last opened it.
import { idx, idOf, patch } from './store.js';
import { setting } from './tools.js';

const CLAUDE = 'fromclaude';
export const isArch = d => !!(d && d.arch);

// inside "From Claude" (any depth)?
export function inClaude(d) {
  let p = d && d.parent, guard = 0;
  while (p && p !== 'root' && guard++ < 64) { if (p === CLAUDE) return true; const f = idx.folders.get(p); p = f && f.parent; }
  return false;
}
// the last time anything happened to it
export function lastActive(d) {
  let t = Math.max(d.va || 0, d.mt || 0, d.t || 0, (d.claude && d.claude.at) || 0);
  if (d._id.startsWith('fi:')) { const a = idx.annBySrc.get(idOf(d._id)); const n = a && idx.notebooks.get(a); if (n) t = Math.max(t, n.mt || 0); }
  return t;
}
// you opened it: it's active again
export function seen(d) {
  if (!d) return;
  const now = Date.now();
  if (d.arch) patch(d._id, { arch: null, archAuto: null, va: now }, { touch: false }).catch(() => {});
  else if (!d.va || now - d.va > 3600e3) patch(d._id, { va: now }, { touch: false }).catch(() => {});
}
export function setArchived(list, on) {
  const now = Date.now();
  return Promise.all(list.map(d => patch(d._id, on ? { arch: now, archAuto: false } : { arch: null, archAuto: null, va: now }, { touch: false })));
}
// a folder whose contents are all archived (and isn't empty) counts as archived too
export function folderArchived(fid, depth = 0) {
  const f = idx.folders.get(fid); if (!f) return false;
  if (f.arch) return true;
  if (depth > 32) return false;
  let any = false;
  for (const x of idx.files.values()) if ((x.parent || 'root') === fid && !x.trashedAt && !x.att) { if (!x.arch) return false; any = true; }
  for (const n of idx.notebooks.values()) if ((n.parent || 'root') === fid && !n.trashedAt && n.kind !== 'ann') { if (!n.arch) return false; any = true; }
  for (const s of idx.folders.values()) if ((s.parent || 'root') === fid && !s.trashedAt) { if (!folderArchived(idOf(s._id), depth + 1)) return false; any = true; }
  return any;
}
// days before Claude's untouched files tuck themselves away (0 = never)
export const archiveDays = () => { const v = setting('claudeArchiveDays'); return v == null ? 30 : +v; };
export async function autoArchive() {
  const days = archiveDays(); if (!days) return 0;
  const cut = Date.now() - days * 864e5, now = Date.now();
  const due = [];
  for (const d of [...idx.files.values(), ...idx.notebooks.values()]) {
    if (d.trashedAt || d.arch || d.star || d.att || d.kind === 'ann' || !inClaude(d)) continue;
    if (lastActive(d) < cut) due.push(d);
  }
  for (const d of due) await patch(d._id, { arch: now, archAuto: true }, { touch: false });
  return due.length;
}
