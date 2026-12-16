// Sign-in screen. When Margin is opened from your server and this device isn't signed in yet, this is
// the first thing you see, so sync can't be forgotten. It comes back if the sign-in ever runs out.
import { h } from './util.js';
import { icon } from './icons.js';
import { login, syncConfig } from './sync.js';

const SKIP = 'nd.localOnly';             // "Use on this device only" was chosen on this device

export function serverDbUrl() { return location.origin + '/db/notes'; }

// Is this page served by the Margin server stack? Its /db/ answers with CouchDB's welcome.
export async function onServer() {
  if (!/^https?:$/.test(location.protocol)) return false;
  try {
    const r = await fetch(location.origin + '/db/', { cache: 'no-store', credentials: 'omit' });
    if (!r.ok) return false;
    const j = await r.json();
    return !!(j && j.couchdb);
  } catch (e) { return false; }   // offline: don't block the app, ask next time
}

export function shouldAsk() { return !syncConfig() && localStorage.getItem(SKIP) !== '1'; }

let open = null;
// again = the sign-in ran out (the username is filled in and "Not now" only hides it for now)
// Resolves true when signed in, false when skipped.
export function signIn({ user = '', again = false, url = '' } = {}) {
  if (open) return open;
  open = new Promise(resolve => {
    const n = h('input.inp', { name: 'username', value: user, placeholder: 'username', autocomplete: 'username', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', required: true });
    const p = h('input.inp', { name: 'password', type: 'password', placeholder: 'password', autocomplete: 'current-password', required: true });
    const err = h('p.err-text', { role: 'alert' });
    const go = h('button.btn.primary.signin-go', { type: 'submit' }, again ? 'Sign in again' : 'Sign in');
    const finish = ok => {
      wrap.classList.add('gone');
      setTimeout(() => wrap.remove(), 300);
      open = null; resolve(ok);
    };
    const form = h('form.signin-card', { onsubmit: async e => {
      e.preventDefault();
      err.textContent = ''; go.disabled = true; go.textContent = 'Signing in…';
      try {
        await login(url || serverDbUrl(), n.value.trim(), p.value);
        p.value = ''; localStorage.removeItem(SKIP); finish(true);
      } catch (x) {
        err.textContent = x.message || String(x);
        go.disabled = false; go.textContent = again ? 'Sign in again' : 'Sign in';
        p.select();
      }
    } },
      h('span.splash-mark', icon('pen', 30)),
      h('h1', again ? 'Sign in again' : 'Sign in to Margin'),
      h('p.signin-sub', again
        ? 'Your sign-in ran out, so syncing is paused. Your notes are safe on this device and catch up as soon as you sign in.'
        : 'Use the username and password you made when installing Margin. Your notes then sync between your iPad, laptop and phone.'),
      h('label.lbl', { for: 'si-user' }, 'Username'), Object.assign(n, { id: 'si-user' }),
      h('label.lbl', { for: 'si-pass' }, 'Password'), Object.assign(p, { id: 'si-pass' }),
      err, go,
      h('button.signin-skip', { type: 'button', onclick: () => { if (!again) localStorage.setItem(SKIP, '1'); finish(false); } },
        again ? 'Not now' : 'Use on this device only'),
      again ? null : h('small.signin-note', 'You can sign in later from the “Sign in” button next to Margin, or in Settings.'),
    );
    const wrap = h('div.signin', form);
    document.body.appendChild(wrap);
    requestAnimationFrame(() => (user ? p : n).focus());
  });
  return open;
}
