// Shared UI: toast, snackbar with undo, popover menus, dialogs.
import { h, clear } from './util.js';
import { icon } from './icons.js';

let toastEl = null, toastT = 0;
export function toast(text, ms = 900) {
  if (!toastEl) { toastEl = h('div.toast'); document.body.appendChild(toastEl); }
  toastEl.textContent = text;
  toastEl.classList.add('on');
  clearTimeout(toastT);
  toastT = setTimeout(() => toastEl.classList.remove('on'), ms);
}

let snackEl = null, snackT = 0;
export function snack(text, { action = null, onAction = null, ms = 6000, kind = '' } = {}) {
  if (!snackEl) { snackEl = h('div.snack'); document.body.appendChild(snackEl); }
  clear(snackEl);
  snackEl.className = 'snack' + (kind ? ' ' + kind : '');
  snackEl.appendChild(h('span.snack-t', text));
  if (action) snackEl.appendChild(h('button.snack-b', { onclick: () => { hideSnack(); onAction && onAction(); } }, action));
  snackEl.appendChild(h('button.snack-x', { 'aria-label': 'Dismiss', onclick: hideSnack }, icon('x', 16)));
  requestAnimationFrame(() => snackEl.classList.add('on'));
  clearTimeout(snackT);
  snackT = setTimeout(hideSnack, ms);
}
export function hideSnack() { if (snackEl) snackEl.classList.remove('on'); }

// Start-up notices wait their turn: no dialog, sign-in screen or other snackbar on screen.
// Chained so two waiters never fire together and overwrite each other.
let quietChain = Promise.resolve();
const busy = () => document.querySelector('.dlg-back, .signin') || (snackEl && snackEl.classList.contains('on'));
export function whenQuiet() {
  const p = quietChain.then(() => new Promise(res => { const t = () => busy() ? setTimeout(t, 500) : res(); t(); }));
  quietChain = p.then(() => new Promise(res => setTimeout(res, 600)));
  return p;
}

// Turn an error into a plain sentence with a next step. The raw text stays behind "Details".
export function friendly(e) {
  const m = String((e && e.message) || e || '');
  if (/failed to fetch|networkerror|network request failed|load failed|timed? ?out|ECONN|offline/i.test(m)) return 'Couldn’t reach your server. Your notes are safe on this device and sync later.';
  if (/401|403|unauthori[sz]ed|forbidden|name or password/i.test(m)) return 'Your server didn’t accept the sign-in. Check the username and password.';
  if (/quota|storage.*full|QuotaExceeded/i.test(m)) return 'This device is out of storage space. Empty the trash or free some space, then try again.';
  if (/helper|libreoffice|convert/i.test(m)) return 'The server helper couldn’t convert that file. Try exporting it as a PDF first.';
  if (/password|encrypted/i.test(m)) return 'That file is password-protected. Remove the password and import it again.';
  if (/invalid pdf|not a pdf|bad xref|corrupt/i.test(m)) return 'That file looks damaged, so it couldn’t be opened.';
  // Margin's own messages are already written for people; only code-speak gets replaced
  if (m && m.length < 220 && !/TypeError|ReferenceError|SyntaxError|RangeError|undefined|null|NaN|is not a function|is not defined|Cannot (read|set)|Unexpected token|JSON|\bstatus \d|^\w*Error\b|\bat \w+ \(|DOMException|object Object/i.test(m)) return m;
  return 'That didn’t work. Your notes are fine. Try again.';
}
export function errSnack(e, prefix = '') {
  const raw = String((e && e.message) || e || 'Unknown error');
  console.error(e);
  snack((prefix ? prefix + ' ' : '') + friendly(e), { kind: 'err', ms: 9000, action: 'Details', onAction: () => dialog({ title: 'What went wrong', body: h('pre.err-raw', raw), actions: [{ label: 'Close', value: null }] }) });
}

// ---------- popover menu ----------
let menuEl = null, menuClose = null, menuKey = null, menuFrom = null;
export function closeMenu({ refocus = false } = {}) {
  if (menuEl) { menuEl.remove(); menuEl = null; }
  if (menuClose) { document.removeEventListener('pointerdown', menuClose, true); menuClose = null; }
  if (menuKey) { document.removeEventListener('keydown', menuKey, true); menuKey = null; }
  if (refocus && menuFrom && menuFrom.isConnected) menuFrom.focus();
  menuFrom = null;
}
// items: [{label, icon, onClick, danger, disabled, sub:[...], sep:true, checked}]
export function menu(anchor, items, { align = 'left', at = null } = {}) {
  closeMenu();
  const el = h('div.menu', { role: 'menu' });
  const render = (list) => {
    clear(el);
    for (const it of list) {
      if (!it) continue;
      if (it.sep) { el.appendChild(h('div.menu-sep')); continue; }
      if (it.title) { el.appendChild(h('div.menu-title', it.title)); continue; }
      const b = h('button.menu-item', { role: it.checked != null ? 'menuitemcheckbox' : 'menuitem', 'aria-checked': it.checked != null ? String(!!it.checked) : null, disabled: !!it.disabled, class: 'menu-item' + (it.danger ? ' danger' : '') + (it.checked ? ' checked' : '') },
        it.swatch ? h('span.menu-sw', { style: { background: it.swatch } }) : it.icon ? icon(it.icon, 18) : h('span.ic'), h('span.menu-l', it.label), it.hint ? h('span.menu-h', it.hint) : null, it.sub ? icon('chevR', 16) : (it.checked ? icon('check', 16) : null));
      b.addEventListener('click', e => {
        e.stopPropagation();
        if (it.sub) { render([{ label: 'Back', icon: 'chevL', onClick: () => { render(list); focusFirst(); }, keep: true }, { sep: true }].concat(it.sub)); focusFirst(); return; }
        if (!it.keep) closeMenu();
        it.onClick && it.onClick();
      });
      el.appendChild(b);
    }
  };
  const btns = () => [...el.querySelectorAll('.menu-item:not([disabled])')];
  const focusFirst = () => { const b = btns()[0]; if (b) b.focus({ preventScroll: true }); };
  render(items);
  document.body.appendChild(el);
  const r = at ? { left: at[0], right: at[0], top: at[1], bottom: at[1] } : anchor.getBoundingClientRect();
  const mw = el.offsetWidth, mh = el.offsetHeight, vw = innerWidth, vh = innerHeight;
  let x = align === 'right' ? r.right - mw : r.left;
  let y = r.bottom + 6;
  if (y + mh > vh - 8) y = Math.max(8, r.top - mh - 6);
  x = Math.max(8, Math.min(vw - mw - 8, x));
  el.style.left = x + 'px'; el.style.top = y + 'px';
  menuEl = el; menuFrom = anchor || document.activeElement;
  menuClose = e => { if (!el.contains(e.target) && (!anchor || !anchor.contains(e.target))) closeMenu(); };
  setTimeout(() => document.addEventListener('pointerdown', menuClose, true), 0);
  // keyboard: Escape closes, arrows move, Tab leaves
  menuKey = e => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeMenu({ refocus: true }); return; }
    if (e.key === 'Tab') { closeMenu(); return; }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    const list = btns(); if (!list.length) return;
    const i = list.indexOf(document.activeElement);
    const n = e.key === 'Home' ? 0 : e.key === 'End' ? list.length - 1 : e.key === 'ArrowDown' ? (i + 1) % list.length : (i <= 0 ? list.length - 1 : i - 1);
    list[n].focus();
  };
  document.addEventListener('keydown', menuKey, true);
  // keyboard users land in the menu; touch users don't get a focus ring flash
  if (!matchMedia('(pointer: coarse)').matches) focusFirst();
  return el;
}

// ---------- dialogs ----------
export function dialog({ title, body, actions = [], wide = false, onClose = null }) {
  closeMenu();
  const back = h('div.dlg-back');
  const tid = 'dlg-' + Math.random().toString(36).slice(2, 8);
  const box = h('div.dlg' + (wide ? '.wide' : ''), { role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': tid, tabindex: '-1' });
  const from = document.activeElement;
  let shut = false;
  const close = (v) => { if (shut) return; shut = true; back.classList.remove('on'); setTimeout(() => back.remove(), 180); document.removeEventListener('keydown', key); if (from && from.isConnected && from.focus) from.focus({ preventScroll: true }); onClose && onClose(v); };
  // Escape closes; Tab stays inside the dialog
  const key = e => {
    if (e.key === 'Escape') { close(null); return; }
    if (e.key !== 'Tab') return;
    const f = [...box.querySelectorAll('button:not([disabled]), [href], input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])')].filter(x => x.offsetParent !== null);
    if (!f.length) return;
    const first = f[0], last = f[f.length - 1];
    if (e.shiftKey && (document.activeElement === first || document.activeElement === box)) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  };
  document.addEventListener('keydown', key);
  box.appendChild(h('div.dlg-h', h('h2', { id: tid }, title), h('button.icon-btn', { 'aria-label': 'Close', onclick: () => close(null) }, icon('x', 18))));
  const b = h('div.dlg-b'); if (body) b.append(...[].concat(body)); box.appendChild(b);
  if (actions.length) {
    const f = h('div.dlg-f');
    for (const a of actions) f.appendChild(h('button.btn' + (a.primary ? '.primary' : '') + (a.danger ? '.danger' : ''), { onclick: () => { const r = a.onClick ? a.onClick() : a.value; if (r !== false) close(a.value); } }, a.label));
    box.appendChild(f);
  }
  back.appendChild(box);
  back.addEventListener('pointerdown', e => { if (e.target === back) close(null); });
  document.body.appendChild(back);
  requestAnimationFrame(() => { back.classList.add('on'); if (!box.contains(document.activeElement)) box.focus({ preventScroll: true }); });
  return { close, box, body: b };
}
export function promptText(title, { value = '', placeholder = '', ok = 'Save', select = true } = {}) {
  return new Promise(res => {
    const inp = h('input.inp', { value, placeholder, type: 'text' });
    let done = false;
    const d = dialog({
      title, body: inp, onClose: v => { if (!done) res(null); },
      actions: [{ label: 'Cancel', value: null }, { label: ok, primary: true, onClick: () => { done = true; res(inp.value.trim() || null); } }],
    });
    inp.addEventListener('keydown', e => { if (e.key === 'Enter') { done = true; res(inp.value.trim() || null); d.close(); } });
    setTimeout(() => { inp.focus(); if (select) { const dot = value.lastIndexOf('.'); inp.setSelectionRange(0, dot > 0 ? dot : value.length); } }, 50);
  });
}
export function confirmDlg(title, text, { ok = 'OK', danger = false } = {}) {
  return new Promise(res => {
    let done = false;
    dialog({ title, body: h('p.dlg-text', text), onClose: () => { if (!done) res(false); },
      actions: [{ label: 'Cancel', value: false }, { label: ok, primary: !danger, danger, onClick: () => { done = true; res(true); } }] });
  });
}
export function choose(title, options, { text = '' } = {}) {
  // options: [{label, value, icon, desc}]
  return new Promise(res => {
    let done = false;
    const list = h('div.choose');
    const d = dialog({ title, body: [text ? h('p.dlg-text', text) : null, list].filter(Boolean), onClose: () => { if (!done) res(null); } });
    for (const o of options) {
      list.appendChild(h('button.choose-o', { onclick: () => { done = true; res(o.value); d.close(); } },
        o.icon ? icon(o.icon, 22) : null, h('span.choose-t', h('b', o.label), o.desc ? h('small', o.desc) : null)));
    }
  });
}

// progress overlay for long operations
export function progress(title) {
  const bar = h('div.prog-bar', h('div.prog-fill'));
  const txt = h('div.prog-t', title);
  const el = h('div.prog', txt, bar);
  document.body.appendChild(el);
  requestAnimationFrame(() => el.classList.add('on'));
  return {
    set(f, t) { bar.firstChild.style.width = Math.round(Math.max(0, Math.min(1, f)) * 100) + '%'; if (t) txt.textContent = t; },
    done() { el.classList.remove('on'); setTimeout(() => el.remove(), 200); },
  };
}
