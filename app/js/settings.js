// Settings page: sync server, appearance, writing behaviour, storage.
import { h, clear, fmtSize, fmtWhen } from './util.js';
import { icon } from './icons.js';
import { sync, syncConfig, login, logout, syncNow } from './sync.js';
import { themePref, setThemePref } from './theme.js';
import { setting, setSetting, tool, setFinger } from './tools.js';
import { stats, purgeTrash, getDBName, serverFilesOn } from './store.js';
import { toast, confirmDlg, friendly } from './ui.js';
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
      const label = { synced: 'Synced', syncing: 'Syncing…', offline: `Offline${st.pending ? ` · ${st.pending} changes waiting` : ''}`, error: 'Sync problem · retrying', auth: 'Signed out', off: 'Off' }[st.status] || st.status;
      syncBox.append(
        h('div.sync-state', h('span.sync-dot', { 'data-kind': { synced: 'ok', syncing: 'busy', offline: 'warn', error: 'err', auth: 'warn' }[st.status] || 'local' }), h('b', label), st.last ? h('small', ' · last synced ' + fmtWhen(st.last)) : null),
        h('div.set-kv', h('span', 'Server'), h('code', cfg.url)),
        h('div.set-kv', h('span', 'Signed in as'), h('code', cfg.user)),
        st.error ? h('p.err-text', friendly(st.error)) : null,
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
      catch (e) { err.textContent = friendly(e); } finally { go.disabled = false; go.textContent = 'Connect'; }
    } }, 'Connect');
    p.addEventListener('keydown', e => { if (e.key === 'Enter') go.click(); });
    return h('div.sync-form', h('label.lbl', 'Database address'), u, h('div.two', h('div', h('label.lbl', 'Username'), n), h('div', h('label.lbl', 'Password'), p)), err, go,
      h('p.set-sub', 'Your password only goes to your own server to sign in. It is not stored on this device. Use the address from the server guide, with Tailscale turned on.'));
  };
  renderSync();
  const off = sync.on('status', () => { if (wrap.isConnected) renderSync(); else off(); });
  sec('Sync', 'Keeps your notes the same on your iPad and PC through your server. Everything is saved on this device first, so it keeps working offline.', syncBox);

  // ---- Claude relay + server storage (need the server helper, version 3+) ----
  if (serverFilesOn()) {
    const rb = h('div.relay-box', h('p.set-sub', 'Checking…'));
    const drawRelay = async () => {
      const R = await import('./relay.js');
      let s; try { s = await R.relayStatus(); } catch (e) {
        clear(rb); rb.appendChild(h('p.set-sub', e.message === 'old-server' ? 'Your server needs the newer server files for this. Run the installer command again on Tower (Settings → Updates tells you when).' : 'The server helper can’t be reached right now.'));
        return;
      }
      clear(rb);
      if (s.configured) {
        rb.append(
          h('div.sync-state', h('span.sync-dot', { 'data-kind': s.error ? 'err' : 'ok' }), h('b', s.error ? 'Problem' : 'Watching'), h('small', ` · folder “${s.folderName}” · ${s.count} file${s.count === 1 ? '' : 's'}${s.last ? ' · checked ' + fmtWhen(s.last * 1000) : ''}`)),
          s.error ? h('p.err-text', s.error) : null,
          h('div.set-kv', h('span', 'Robot account'), h('code', s.robot)),
          h('div.set-acts',
            h('button.btn.sm', { onclick: async () => { await R.relaySyncNow(); toast('Checking the folder…'); setTimeout(async () => { const n = await R.relayTick(); toast(n ? 'Done' : 'Nothing new'); drawRelay(); }, 6000); } }, icon('refresh', 16), 'Check now'),
            h('button.btn.sm.ghost', { onclick: async () => { if (await confirmDlg('Stop the Claude relay?', 'Files already in Margin stay. The robot key is deleted from your server.', { ok: 'Stop relay', danger: true })) { await R.relayForget(); drawRelay(); } } }, 'Stop relay')));
      } else {
        const key = h('textarea.inp.relay-key', { rows: 4, placeholder: 'Paste the whole robot key file here (it starts with { "type": "service_account" …)', spellcheck: false });
        const file = h('input', { type: 'file', accept: '.json,application/json', onchange: async e => { const f = e.target.files[0]; if (f) key.value = await f.text(); } });
        const folder = h('input.inp', { placeholder: 'https://drive.google.com/drive/folders/…' });
        const msg = h('p.set-sub');
        rb.append(
          h('p.set-sub', 'Files Claude saves into one Google Drive folder show up in Margin under “From Claude”. If Claude changes a file, Margin gets the new version and your notes on it stay. The step-by-step guide is in docs/CLAUDE-RELAY.md.'),
          h('label.lbl', 'Robot key (.json)'), key, h('label.btn.sm.ghost.relay-file', icon('upload', 16), 'Choose the .json file', file),
          h('label.lbl', 'Google Drive folder link'), folder, msg,
          h('div.set-acts', h('button.btn.sm.primary', { onclick: async ev => {
            ev.target.disabled = true; msg.textContent = 'Checking with Google…'; msg.className = 'set-sub';
            try { const r = await R.relaySetup(key.value.trim(), folder.value.trim()); if (r.ok) { key.value = ''; toast(`Connected to “${r.folderName}”`); drawRelay(); } else { msg.textContent = r.error; msg.className = 'err-text'; } }
            catch (e) { msg.textContent = 'Could not reach your server helper.'; msg.className = 'err-text'; }
            ev.target.disabled = false;
          } }, 'Connect')));
      }
    };
    sec('Claude relay', null, rb,
      select('Tuck away Claude’s files after', 'Files and notebooks in “From Claude” you haven’t opened or changed for this long move to an Archived section at the bottom of their folder. Starred ones stay. Opening one brings it back, and you can archive anything yourself from its ⋯ menu.',
        [['14', '2 weeks'], ['30', '1 month'], ['90', '3 months'], ['0', 'Never']], () => String(setting('claudeArchiveDays') == null ? 30 : setting('claudeArchiveDays')), v => { setSetting('claudeArchiveDays', +v); import('./archive.js').then(A => A.autoArchive()); }));
    drawRelay();

    const sb = h('div', h('p.set-sub', 'Checking…'));
    import('./relay.js').then(async R => {
      let u; try { u = await R.storageInfo(); } catch (e) { clear(sb); sb.appendChild(h('p.set-sub', 'Needs the newer server files (run the installer again on Tower).')); return; }
      clear(sb);
      sb.append(
        h('div.set-kv', h('span', 'Margin files on the hard drives'), h('code', `${fmtSize(u.bytes)} (${u.pieces} pieces)`)),
        u.free != null ? h('div.set-kv', h('span', 'Free space on those drives'), h('code', `${fmtSize(u.free)} of ${fmtSize(u.total)}`)) : null,
        h('div.set-kv', h('span', 'Last tidy-up'), h('code', u.tier && u.tier.last ? `${fmtWhen(u.tier.last * 1000)} · moved ${fmtSize(u.tier.bytes || 0)}` : 'not yet (runs every night)')),
        u.tier && u.tier.error ? h('p.err-text', u.tier.error) : null,
        h('div.set-acts', h('button.btn.sm', { onclick: async () => { await R.tidyNow(); toast('Moving cold files to the hard drives…'); } }, 'Tidy up now')));
    });
    sec('Server storage', `Photos, videos and big files are stored on your server's hard drives, not its SSD. Every night, notebooks and files nobody touched for a while (45 days by default), old versions and the trash move there too. Your handwriting stays in the fast database. Things on the hard drives open over the network and are then kept on this device for a while.`, sb);
  }

  // ---- appearance ----
  sec('Appearance', null,
    select('Theme', 'Pages, ink colours and highlighter follow the theme.', [['system', 'Match system'], ['light', 'Light'], ['dark', 'Dark']], themePref, setThemePref),
  );

  // ---- writing ----
  sec('Writing', null,
    toggle('Draw with finger', 'Off: finger scrolls and only Apple Pencil / stylus / mouse writes (palm rejection). Also in the toolbar’s handle menu.', () => tool().finger, setFinger),
    select('Pencil pressure', 'How hard you need to press for thick lines with Apple Pencil.', [['light', 'Light touch'], ['medium', 'Medium'], ['firm', 'Firm']], () => setting('pressure') || 'medium', v => setSetting('pressure', v)),
    toggle('Hold to make a shape', 'Draw a line, circle, box or triangle and keep the pen still for half a second to straighten it.', () => setting('holdShape'), v => setSetting('holdShape', v)),
    toggle('Auto-extend pages', 'When you write near the bottom of a stretchy page or notes pad, it grows by itself.', () => setting('autoExtend'), v => setSetting('autoExtend', v)),
    toggle('Two-finger tap to undo', 'Three-finger tap redoes. Double-tap with one finger switches pen ↔ eraser.', () => setting('twoFingerUndo'), v => setSetting('twoFingerUndo', v)),
    toggle('Swipe slides away to delete', 'In slide decks, swipe a slide sideways, then tap Delete to remove it and its notes. Deleted slides can come back from the notebook’s ⋯ menu → Recently deleted pages.', () => setting('swipeDelete'), v => setSetting('swipeDelete', v)),
    toggle('Two-row toolbar', 'Off: one row with tools, colours and size. Zoom, Clear page and Draw with finger are in the toolbar’s handle menu. On: they get their own row.', () => setting('toolbarRows') === 2, v => setSetting('toolbarRows', v ? 2 : 1)),
    select('Default paper for new notebooks', null, [['ruled', 'Ruled'], ['grid', 'Grid'], ['dots', 'Dots'], ['blank', 'Blank'], ['cornell', 'Cornell']], () => setting('defaultTemplate'), v => setSetting('defaultTemplate', v)),
  );

  // ---- slides ----
  const hu = h('input.inp', { value: localStorage.getItem('nd.helper') || '', placeholder: helperUrl() || 'https://notes.yourdomain.com/helper' });
  hu.addEventListener('change', () => { if (hu.value.trim()) localStorage.setItem('nd.helper', hu.value.trim()); else localStorage.removeItem('nd.helper'); toast('Saved'); });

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
  sec('Storage on this device', 'This is the space the browser on this device lets Margin use for its offline copy, not your server’s drives. Each device has its own limit: an iPad usually allows much more than a desktop browser. Your server keeps the full copy either way.', st,
    h('div.set-acts', h('button.btn.sm', { onclick: async () => { const n = await purgeTrash({ olderThanDays: 30 }); toast(n ? `Removed ${n} old item${n === 1 ? '' : 's'}` : 'Nothing older than 30 days in the trash'); } }, 'Clean up old trash')));
  const adv = h('div.set-adv-b');
  stats().then(s => {
    clear(st);
    st.append(
      h('div.set-kv', h('span', 'Offline copy on this device'), h('b', s.est ? fmtSize(s.est.usage) : '?')),
      h('div.set-kv', h('span', 'Most this browser lets Margin keep here'), h('b', s.est ? fmtSize(s.est.quota) : '?')),
      h('div.set-kv', h('span', 'Safe from the browser deleting it'), h('b', s.persisted ? 'Yes' : 'Not yet: add Margin to your Home Screen')),
    );
    adv.prepend(h('div.set-kv', h('span', 'Saved items'), h('b', String(s.docs))), h('div.set-kv', h('span', 'Database name'), h('code', getDBName())));
  });
  // rarely needed: tucked away
  adv.append(h('label.lbl', 'PowerPoint helper address'), hu, h('p.set-sub', 'PowerPoint files are turned into PDFs by a helper on your server. Leave this empty to use the one next to your sync server.'));
  wrap.appendChild(h('details.set-sec.set-adv', h('summary', h('h3', 'Advanced')), adv));

  sec('Help', null,
    h('div.set-acts',
      h('button.btn.sm', { onclick: () => app.shortcutsHelp() }, icon('keyboard', 16), 'Gestures & shortcuts'),
      h('button.btn.sm', { onclick: () => app.tips(true) }, icon('info', 16), 'Show tips again'),
      app.demo ? h('a.btn.sm', { href: './' }, 'Leave demo') : h('a.btn.sm', { href: '?demo' }, 'Open the demo'),
    ),
    h('p.set-sub', 'Your notes never leave your devices and your own server.'));
}

function defaultUrl() {
  // when served by the server stack, the database lives at /db/notes on the same address
  if (/^https?:/.test(location.protocol) && !/localhost|127\.0\.0\.1/.test(location.hostname)) return location.origin + '/db/notes';
  return '';
}
