// Small shared helpers: ids, hybrid logical clock, ordering keys, DOM builder, misc.

// ---------- ids ----------
// Permanent random ids (128 bits, base32-ish). Never derived from names or positions.
const ALPHA = '0123456789abcdefghijkmnpqrstvwxyz'; // 32 chars, no l/o/u
export function rid(len = 22) {
  const b = new Uint8Array(len);
  crypto.getRandomValues(b);
  let s = '';
  for (let i = 0; i < len; i++) s += ALPHA[b[i] & 31];
  return s;
}

export function deviceId() {
  let d = localStorage.getItem('nd.device');
  if (!d) { d = rid(8); localStorage.setItem('nd.device', d); }
  return d;
}

// ---------- hybrid logical clock ----------
// Lexicographically sortable: <time base36, 9><counter base36, 4><device>.
// Used for field-level last-writer-wins merges, so concurrent edits on two
// devices resolve the same way everywhere.
let hlcLast = 0, hlcCount = 0;
export function hlc() {
  const now = Date.now();
  if (now > hlcLast) { hlcLast = now; hlcCount = 0; } else { hlcCount++; }
  return hlcLast.toString(36).padStart(9, '0') + hlcCount.toString(36).padStart(4, '0') + deviceId();
}
export function hlcObserve(stamp) {
  // keep our clock ahead of anything we have seen (protects against a device whose clock is behind)
  if (!stamp || typeof stamp !== 'string') return;
  const t = parseInt(stamp.slice(0, 9), 36);
  if (t > hlcLast) { hlcLast = t; hlcCount = parseInt(stamp.slice(9, 13), 36) || 0; }
}

// ---------- fractional ordering keys ----------
// Strings that sort between any two neighbours, so reordering never renumbers
// anything and two devices can reorder at the same time.
const DIG = '0123456789abcdefghijklmnopqrstuvwxyz';
export function orderBetween(a, b) {
  a = a || ''; b = b || '';
  let out = '';
  for (let i = 0; ; i++) {
    const ca = i < a.length ? DIG.indexOf(a[i]) : 0;
    const cb = i < b.length ? DIG.indexOf(b[i]) : 36;
    if (cb - ca > 1) {
      return out + DIG[Math.floor((ca + cb) / 2)];
    }
    out += DIG[ca];
    if (cb - ca === 1) {
      // take a's char and then go above a's remainder
      const rest = a.slice(i + 1);
      return out + orderBetween(rest, '');
    }
  }
}
export function orderSeq(n, after = '') {
  const keys = []; let prev = after;
  for (let i = 0; i < n; i++) { prev = orderBetween(prev, ''); keys.push(prev); }
  return keys;
}

// ---------- hashing ----------
export async function sha256Hex(buf) {
  // crypto.subtle only exists on https:// or localhost; plain http:// (e.g. a home IP address) uses the fallback
  if (window.crypto && crypto.subtle) {
    const h = await crypto.subtle.digest('SHA-256', buf);
    return [...new Uint8Array(h)].map(x => x.toString(16).padStart(2, '0')).join('');
  }
  return sha256Fallback(new Uint8Array(buf instanceof ArrayBuffer ? buf : buf.buffer || buf));
}
const K256 = new Uint32Array([0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2]);
function sha256Fallback(data) {
  const len = data.length, total = ((len + 9 + 63) >> 6) << 6, m = new Uint8Array(total);
  m.set(data); m[len] = 0x80;
  const dv = new DataView(m.buffer); dv.setUint32(total - 8, Math.floor(len / 0x20000000)); dv.setUint32(total - 4, (len << 3) >>> 0);
  const H = new Uint32Array([0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19]), W = new Uint32Array(64);
  const r = (x, n) => (x >>> n) | (x << (32 - n));
  for (let o = 0; o < total; o += 64) {
    for (let i = 0; i < 16; i++) W[i] = dv.getUint32(o + i * 4);
    for (let i = 16; i < 64; i++) { const a = W[i - 15], b = W[i - 2]; W[i] = (W[i - 16] + (r(a, 7) ^ r(a, 18) ^ (a >>> 3)) + W[i - 7] + (r(b, 17) ^ r(b, 19) ^ (b >>> 10))) >>> 0; }
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const t1 = (h + (r(e, 6) ^ r(e, 11) ^ r(e, 25)) + ((e & f) ^ (~e & g)) + K256[i] + W[i]) >>> 0;
      const t2 = ((r(a, 2) ^ r(a, 13) ^ r(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    H[0] += a; H[1] += b; H[2] += c; H[3] += d; H[4] += e; H[5] += f; H[6] += g; H[7] += h;
  }
  return [...H].map(x => x.toString(16).padStart(8, '0')).join('');
}
export const _sha256Fallback = sha256Fallback; // for the self tests

// ---------- timing ----------
export function debounce(fn, ms) {
  let t = 0;
  const d = (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
  d.flush = (...a) => { clearTimeout(t); fn(...a); };
  d.cancel = () => clearTimeout(t);
  return d;
}
export const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---------- DOM ----------
// h('div.cls#id', {attrs/props/on*}, children...)
export function h(sel, props, ...kids) {
  if (props == null || typeof props !== 'object' || props instanceof Node || Array.isArray(props)) {
    if (props != null) kids.unshift(props);
    props = {};
  }
  const m = sel.match(/^([a-z0-9-]*)((?:[.#][\w-]+)*)$/i);
  const el = document.createElement(m && m[1] ? m[1] : 'div');
  if (m && m[2]) {
    for (const part of m[2].match(/[.#][\w-]+/g)) {
      if (part[0] === '.') el.classList.add(part.slice(1)); else el.id = part.slice(1);
    }
  }
  for (const k in props) {
    const v = props[k];
    if (v == null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k === 'html') el.innerHTML = v;
    else if (k === 'text') el.textContent = v;
    else if (k === 'class') el.className = v;
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  append(el, kids);
  return el;
}
function append(el, kids) {
  for (const k of kids) {
    if (k == null || k === false) continue;
    if (Array.isArray(k)) append(el, k);
    else el.appendChild(k instanceof Node ? k : document.createTextNode(String(k)));
  }
}
export function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); return el; }

// ---------- formatting ----------
export function fmtSize(n) {
  if (n == null) return '';
  if (n < 1024) return n + ' B';
  if (n < 1048576) return (n / 1024).toFixed(n < 10240 ? 1 : 0) + ' KB';
  if (n < 1073741824) return (n / 1048576).toFixed(1) + ' MB';
  return (n / 1073741824).toFixed(2) + ' GB';
}
export function fmtDate(t) {
  if (!t) return '';
  const d = new Date(t), now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  if (sameDay) return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return 'Yesterday';
  if (d.getFullYear() === now.getFullYear()) return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
  return d.toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' });
}
export function fmtWhen(t) {
  const d = new Date(t);
  return d.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}
export function extOf(name) { const m = /\.([a-z0-9]{1,8})$/i.exec(name || ''); return m ? m[1].toLowerCase() : ''; }
export function baseName(name) { return (name || '').replace(/\.[a-z0-9]{1,8}$/i, ''); }

export function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

// Tiny event emitter
export class Emitter {
  constructor() { this.m = new Map(); }
  on(ev, fn) { if (!this.m.has(ev)) this.m.set(ev, new Set()); this.m.get(ev).add(fn); return () => this.off(ev, fn); }
  off(ev, fn) { const s = this.m.get(ev); if (s) s.delete(fn); }
  emit(ev, ...a) { const s = this.m.get(ev); if (s) for (const fn of [...s]) { try { fn(...a); } catch (e) { console.error(e); } } }
}

export function isTouchDevice() { return matchMedia('(pointer: coarse)').matches; }

export function downloadBlob(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
}

export function pickFiles({ accept = '', multiple = true, capture = null } = {}) {
  return new Promise(resolve => {
    const i = document.createElement('input');
    i.type = 'file'; i.accept = accept; i.multiple = multiple;
    if (capture) i.setAttribute('capture', capture);
    i.style.display = 'none';
    i.addEventListener('change', () => { resolve([...i.files]); i.remove(); });
    // resolve empty if the dialog is cancelled (best effort)
    window.addEventListener('focus', () => setTimeout(() => { if (!i.files || !i.files.length) { resolve([]); i.remove(); } }, 800), { once: true });
    document.body.appendChild(i);
    i.click();
  });
}
