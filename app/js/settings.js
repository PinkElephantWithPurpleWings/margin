// Settings page: sync server, appearance, writing behaviour, storage.
import { h, clear, fmtSize, fmtWhen } from './util.js';
import { icon } from './icons.js';
import { sync, syncConfig, login, logout, syncNow } from './sync.js';
import { themePref, setThemePref } from './theme.js';
import { setting, setSetting, tool, setFinger } from './tools.js';
import { stats, purgeTrash, getDBName } from './store.js';
import { toast, confirmDlg } from './ui.js';
import { helperUrl } from './importer.js';
import { versionInfo, showUpdate } from './updates.js';

export function renderSettings(c, app) {
  clear(c);
  const wrap = h('div.settings');
  c.appendChild(wrap);
  const sec = (title, sub, ...kids) => wrap.appendChild(h('section.set-sec', h('h3', title), sub ? h('p.set-sub', sub) : null, ...kids));
  const toggle = (label, desc, get, set) => {
    const inp = h('input', { type: 'checkbox', checked: !!get(), onchange: e => { set(e.target.checked); toast('Saved'); } });
    return h('label.set-row', h('div', h('b', label), desc ? h('small', desc) : null), h('span.switch', inp, h('i')));
  };
  const select = (label, desc, opts, get, set) => {
    const s = h('select.inp.sm', ...opts.map(([v, l]) => h('option', { value: v, selected: get() === v }, l)));
    s.addEventListener('change', () => { set(s.value); toast('Saved'); });
    return h('label.set-row', h('div', h('b', label), desc ? h('small', desc) : null), s);
  };

  // ---- sync ----
  const syncBox = h('div.sync-box');
  const renderSync = () => {
    clear(syncBox);
    const cfg = syncConfig(), st = sync.state;
    if (app.demo) { syncBox.appendChild(h('p.set-sub', 'This is the demo. It never syncs and never touches your real notes.')); return; }
    if (cfg) {
      const label = { synced: 'Synced', syncing: 'Syncing…', offline: `Offline${st.pending ? ` · ${st.pending} changes waiting` : ''}`, error: 'Error — retrying', auth: 'Signed out', off: 'Off' }[st.status] || st.status;
      syncBox.append(
        h('div.sync-state', h('span.sync-dot', { 'data-kind': { synced: 'ok', syncing: 'busy', offline: 'warn', error: 'err', auth: 'warn' }[st.status] || 'local' }), h('b', label), st.last ? h('small', ' · last synced ' + fmtWhen(st.last)) : null),
        h('div.set-kv', h('span', 'Server'), h('code', cfg.url)),
        h('div.set-kv', h('span', 'Signed in as'), h('code', cfg.user)),
        st.error ? h('p.err-text', st.error) : null,
        h('div.set-acts', h('button.btn.sm', { onclick: () => { syncNow(); toast('Syncing'); } }, icon('refresh', 16), 'Sync now'),
          h('button.btn.sm', { onclick: async () => { if (await confirmDlg('Sign out of sync?', 'Your notes stay on this device. They just stop syncing until you sign in again.', { ok: 'Sign out' })) { await logout(); renderSync(); } } }, 'Sign out')),
      );
      if (st.status === 'auth') syncBox.appendChild(form(cfg.url, cfg.user));
    } else syncBox.appendChild(form(defaultUrl(), ''));
  };
  const form = (url, user) => {
    const u = h('input.inp', { value: url, placeholder: 'https://notes.yourdomain.com/db/notes', autocomplete: 'url' });
    const n = h('input.inp', { value: user, placeholder: 'username', autocomplete: 'username', autocapitalize: 'off' });
    const p = h('input.inp', { type: 'password', placeholder: 'password', autocomplete: 'current-password' });
    const err = h('p.err-text');
    const go = h('button.btn.primary', { onclick: async () => {
      err.textContent = ''; go.disabled = true; go.textContent = 'Connecting…';
      try { await login(u.value, n.value.trim(), p.value); p.value = ''; toast('Connected — syncing'); renderSync(); }
      catch (e) { err.textContent = e.message; } finally { go.disabled = false; go.textContent = 'Connect'; }
    } }, 'Connect');
    p.addEventListener('keydown', e => { if (e.key === 'Enter') go.click(); });
    return h('div.sync-form', h('label.lbl', 'Database address'), u, h('div.two', h('div', h('label.lbl', 'Username'), n), h('div', h('label.lbl', 'Password'), p)), err, go,
      h('p.set-sub', 'Your password is only sent to your own server to start a session. It is not stored on this device. Use the address from the server guide (Tailscale must be on).'));
  };
  renderSync();
  const off = sync.on('status', () => { if (wrap.isConnected) renderSync(); else off(); });
  sec('Sync', 'Two-way live sync with CouchDB on your home server. Everything is saved on this device first, so it keeps working offline.', syncBox);

  // ---- appearance ----
  sec('Appearance', null,
    select('Theme', 'Pages, ink colours and highlighter follow the theme.', [['system', 'Match system'], ['light', 'Light'], ['dark', 'Dark']], themePref, setThemePref),
  );

  // ---- writing ----
  sec('Writing', null,
    toggle('Draw with finger', 'Off: finger scrolls and only Apple Pencil / stylus / mouse writes (palm rejection). Also in the toolbar.', () => tool().finger, setFinger),
    toggle('Hold to make a shape', 'Draw a line, circle, box or triangle and keep the pen still for half a second to straighten it.', () => setting('holdShape'), v => setSetting('holdShape', v)),
    toggle('Auto-extend pages', 'When you write near the bottom of a stretchy page or notes pad, it grows by itself.', () => setting('autoExtend'), v => setSetting('autoExtend', v)),
    toggle('Two-finger tap to undo', 'Three-finger tap redoes. Double-tap with one finger switches pen ↔ eraser.', () => setting('twoFingerUndo'), v => setSetting('twoFingerUndo', v)),
    toggle('Swipe slides away to delete', 'In slide decks, swipe a slide sideways with one finger to delete it and its notes. Undo is offered right away.', () => setting('swipeDelete'), v => setSetting('swipeDelete', v)),
    select('Default paper for new notebooks', null, [['ruled', 'Ruled'], ['grid', 'Grid'], ['dots', 'Dots'], ['blank', 'Blank'], ['cornell', 'Cornell']], () => setting('defaultTemplate'), v => setSetting('defaultTemplate', v)),
  );

  // ---- slides ----
  const hu = h('input.inp', { value: localStorage.getItem('nd.helper') || '', placeholder: helperUrl() || 'https://notes.yourdomain.com/helper' });
  hu.addEventListener('change', () => { if (hu.value.trim()) localStorage.setItem('nd.helper', hu.value.trim()); else localStorage.removeItem('nd.helper'); toast('Saved'); });
  sec('PowerPoint conversion', 'PowerPoint files are turned into PDF by the helper container on your server (LibreOffice). Leave empty to use the default next to your sync server.', h('label.lbl', 'Helper address'), hu);

  // ---- updates ----
  const ub = h('div.set-upd', h('div.set-kv', h('span', 'This version'), h('b.upd-cur', '…')), h('div.upd-st', ''));
  const curEl = ub.querySelector('.upd-cur'), stEl = ub.querySelector('.upd-st');
  fetch('version.json', { cache: 'no-store' }).then(r => r.json()).then(v => { curEl.textContent = v.version; }).catch(() => { curEl.textContent = '?'; });
  const check = async (force) => {
    stEl.textContent = 'Checking GitHub…';
    try {
      const v = await versionInfo(force);
      clear(stEl);
      if (v.error) stEl.textContent = 'Couldn’t check: ' + v.error;
      else if (v.available) stEl.append(h('span', `Margin ${v.latest} is available. `), h('button.btn.sm.primary', { onclick: () => showUpdate(v) }, 'See what’s new'));
      else stEl.textContent = `You’re up to date (newest is ${v.latest}).`;
    } catch (e) { stEl.textContent = e.message; }
  };
  sec('Updates', 'Margin checks GitHub for new versions when it opens. Updating installs the new version on your server, so every device gets it.', ub,
    h('div.set-acts', h('button.btn.sm', { onclick: () => check(true) }, 'Check for updates')));
  if (helperUrl()) check(false); else stEl.textContent = 'Connect to your server (Sync, above) to get updates.';

  // ---- storage ----
  const st = h('div.set-storage', 'Checking…');
  sec('Storage on this device', null, st,
    h('div.set-acts', h('button.btn.sm', { onclick: async () => { const n = await purgeTrash({ olderThanDays: 30 }); toast(n ? `Removed ${n} old item${n === 1 ? '' : 's'}` : 'Nothing older than 30 days in the trash'); } }, 'Clean up old trash')));
  stats().then(s => {
    clear(st);
    st.append(
      h('div.set-kv', h('span', 'Used'), h('b', s.est ? fmtSize(s.est.usage) : '?')),
      h('div.set-kv', h('span', 'Available to this app'), h('b', s.est ? fmtSize(s.est.quota) : '?')),
      h('div.set-kv', h('span', 'Records'), h('b', String(s.docs))),
      h('div.set-kv', h('span', 'Protected from browser clean-up'), h('b', s.persisted ? 'Yes' : 'Not yet — add the app to your Home Screen')),
      h('div.set-kv', h('span', 'Database'), h('code', getDBName())),
    );
  });

  sec('Help', null,
    h('div.set-acts',
      h('button.btn.sm', { onclick: () => app.shortcutsHelp() }, icon('keyboard', 16), 'Keyboard shortcuts & gestures'),
      h('button.btn.sm', { onclick: () => app.tips(true) }, icon('info', 16), 'Show tips again'),
      app.demo ? h('a.btn.sm', { href: './' }, 'Leave demo') : h('a.btn.sm', { href: '?demo' }, 'Open the demo'),
    ),
    h('p.set-sub', 'Margin · version 1.0 · your notes never leave your devices and your own server.'));
}

function defaultUrl() {
  // when served by the server stack, the database lives at /db/notes on the same address
  if (/^https?:/.test(location.protocol) && !/localhost|127\.0\.0\.1/.test(location.hostname)) return location.origin + '/db/notes';
  return '';
}
