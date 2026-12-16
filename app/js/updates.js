// In-app updates. The helper on your server compares the installed version with the newest GitHub
// release; "Update now" makes the helper download it and replace the app files. Every device then
// loads the new version the next time Margin opens.
import { h } from './util.js';
import { helperUrl } from './importer.js';
import { dialog, snack, toast, progress } from './ui.js';

const CHECKED = 'nd.updChecked', SKIPPED = 'nd.updSkipped';
export const INSTALL_CMD = 'bash <(curl -fsSL https://raw.githubusercontent.com/PinkElephantWithPurpleWings/margin/main/install.sh)';

export async function versionInfo(force = false) {
  const base = helperUrl();
  if (!base) throw new Error('Connect to your server in Settings → Sync first.');
  const r = await fetch(base + '/version' + (force ? '?force=1' : ''), { credentials: 'include', cache: 'no-store' });
  if (r.status === 401) throw new Error('Sign in to sync first.');
  if (!r.ok) throw new Error('The server answered ' + r.status + '.');
  return r.json();
}

// on launch: at most every 6 hours, quietly; offers the update with a snackbar
export async function autoCheck() {
  try {
    if (!helperUrl()) return;
    const last = +(localStorage.getItem(CHECKED) || 0);
    if (Date.now() - last < 6 * 3600e3) return;
    localStorage.setItem(CHECKED, String(Date.now()));
    const v = await versionInfo();
    if (v.available && localStorage.getItem(SKIPPED) !== v.latest) {
      snack(`Margin ${v.latest} is available`, { action: 'See what’s new', onAction: () => showUpdate(v), ms: 12000 });
    }
  } catch (e) { console.warn('update check', e); }
}

export function showUpdate(v) {
  const notes = (v.notes || '').trim();
  dialog({
    title: `Update to Margin ${v.latest}`,
    body: [
      h('p', `You have ${v.current}. The update is installed on your server, and each device picks it up the next time Margin opens. Your notes are not touched.`),
      notes ? h('pre.upd-notes', notes) : null,
    ].filter(Boolean),
    actions: [
      { label: 'Later', onClick: () => { localStorage.setItem(SKIPPED, v.latest); } },
      { label: 'Update now', primary: true, onClick: () => { runUpdate(v); } },
    ],
  });
}

export async function runUpdate(v) {
  const pr = progress(`Updating to ${v.latest}…`);
  pr.set(0.3);
  let r, data;
  try {
    r = await fetch(helperUrl() + '/update', { method: 'POST', credentials: 'include', cache: 'no-store' });
    data = await r.json().catch(() => ({}));
  } catch (e) { data = { ok: false, error: 'Could not reach your server.' }; }
  pr.set(1); pr.done();
  if (data.ok) {
    toast(`Updated to ${data.version} — reloading`, 1500);
    setTimeout(() => location.reload(), 1200);
  } else if (data.needsServer) {
    serverUpdateDialog(data.version);
  } else {
    dialog({ title: 'Update didn’t work', body: h('p', (data.error || 'Unknown error') + ' Nothing was changed; Margin keeps working as before.'), actions: [{ label: 'OK', primary: true }] });
  }
}

function serverUpdateDialog(version) {
  const code = h('code.upd-cmd', INSTALL_CMD);
  dialog({
    title: `Margin ${version} needs a server update`,
    wide: true,
    body: [
      h('p', 'This version also changes the server containers, which the app can’t do by itself. On your Unraid server, open the terminal (>_ at the top right) and paste this — it keeps your notes, passwords and login:'),
      code,
    ],
    actions: [
      { label: 'Copy command', onClick: () => { navigator.clipboard.writeText(INSTALL_CMD).then(() => toast('Copied'), () => toast('Select the text and copy it')); return false; } },
      { label: 'Done', primary: true },
    ],
  });
}
