// Live two-way replication with CouchDB on the home server (like Obsidian Self-hosted LiveSync).
// Every change is written to this device first, then pushed within about a second.
// Works offline and catches up on reconnect. Sign-in uses a CouchDB session cookie, so no
// password is stored on the device.
import { Emitter } from './util.js';
import { PouchDB } from './libs.js';
import { getDB } from './store.js';

export const sync = new Emitter();
sync.state = { status: 'off', pending: 0, last: null, error: null, user: null };

const KEY = 'nd.sync';
let rep = null, remote = null, timer = 0;
let pushSeq = +(localStorage.getItem('nd.pushseq') || 0);
function setPushSeq(n) { pushSeq = n; localStorage.setItem('nd.pushseq', String(n)); }

export function syncConfig() { try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { return null; } }
function saveConfig(c) { if (c) localStorage.setItem(KEY, JSON.stringify(c)); else localStorage.removeItem(KEY); }
function set(st) { Object.assign(sync.state, st); sync.emit('status', sync.state); }

export function serverBase(dbUrl) { return dbUrl.replace(/\/+$/, '').replace(/\/[^/]+$/, ''); }
function withCreds(P) {
  return (url, opts = {}) => { opts.credentials = 'include'; return P.fetch(url, opts); };
}

export async function login(dbUrl, user, password) {
  dbUrl = dbUrl.trim().replace(/\/+$/, '');
  const base = serverBase(dbUrl);
  let r;
  try {
    r = await fetch(base + '/_session', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: user, password }) });
  } catch (e) { throw new Error('Could not reach the server. Is Tailscale on, and is the address right?'); }
  if (r.status === 401) throw new Error('Wrong username or password.');
  if (!r.ok) throw new Error('Server answered ' + r.status + '.');
  // check the database exists and we may use it
  const info = await fetch(dbUrl, { credentials: 'include' });
  if (info.status === 404) throw new Error('The database does not exist yet. Create it on the server first (see the server guide, step 6).');
  if (info.status === 401 || info.status === 403) throw new Error('Signed in, but this account is not allowed to use that database (add it as a member — server guide, step 6).');
  saveConfig({ url: dbUrl, user });
  await start();
}
export async function logout() {
  const c = syncConfig();
  stop();
  if (c) { try { await fetch(serverBase(c.url) + '/_session', { method: 'DELETE', credentials: 'include' }); } catch (e) { /* ignore */ } }
  saveConfig(null);
  set({ status: 'off', pending: 0, user: null });
}
export function stop() { if (rep) { try { rep.cancel(); } catch (e) { /* ignore */ } rep = null; } clearInterval(timer); }

export async function start() {
  const c = syncConfig();
  if (!c) { set({ status: 'off' }); return; }
  const P = await PouchDB();
  const db = getDB();
  stop();
  remote = new P(c.url, { fetch: withCreds(P), skip_setup: true });
  set({ status: navigator.onLine ? 'syncing' : 'offline', user: c.user, error: null });
  rep = db.sync(remote, {
    live: true, retry: true, batch_size: 200, batches_limit: 5,
    back_off_function: d => (d === 0 ? 1000 : Math.min(d * 2, 30000)),
  })
    .on('change', info => {
      if (info.direction === 'push' && info.change && info.change.last_seq != null) setPushSeq(seqNum(info.change.last_seq));
      refreshPending();
    })
    .on('active', () => set({ status: 'syncing', error: null }))
    .on('paused', err => {
      if (err || !navigator.onLine) set({ status: 'offline' });
      else {
        set({ status: 'synced', last: Date.now(), error: null, pending: 0 });
        getDB().info().then(i => setPushSeq(seqNum(i.update_seq))).catch(() => {});
      }
      refreshPending();
    })
    .on('denied', e => { console.warn('denied', e); set({ status: 'error', error: 'A change was refused by the server.' }); })
    .on('error', e => {
      console.warn('sync error', e);
      if (e && (e.status === 401 || e.status === 403)) set({ status: 'auth', error: 'Signed out — sign in again in Settings.' });
      else set({ status: 'error', error: (e && (e.message || e.reason)) || 'Sync error' });
    });
  clearInterval(timer);
  timer = setInterval(refreshPending, 5000);
}
function seqNum(s) { return typeof s === 'number' ? s : parseInt(String(s).split('-')[0], 10) || 0; }
async function refreshPending() {
  try {
    const db = getDB(); if (!db) return;
    const info = await db.info();
    const n = Math.max(0, seqNum(info.update_seq) - pushSeq);
    if (sync.state.status === 'synced' && n > 0 && !navigator.onLine) set({ status: 'offline' });
    const want = sync.state.status === 'synced' ? 0 : n;
    if (want !== sync.state.pending) set({ pending: want });
  } catch (e) { /* ignore */ }
}
export function syncNow() { return start(); }

window.addEventListener('online', () => { if (syncConfig()) start(); });
window.addEventListener('offline', () => { if (syncConfig()) set({ status: 'offline' }); });
