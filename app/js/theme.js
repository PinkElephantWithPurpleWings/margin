// Colours from SPEC.md §2 and theme handling (system / light / dark).
import { Emitter } from './util.js';

export const PEN = { ink: null, blue: '#2563EB', red: '#DC2626', green: '#15803D', orange: '#EA7A0C' };
// highlighter colour keys: ink(=yellow) blue red(=pink) green orange
export const HL_LIGHT = { ink: '#FFE45C', blue: '#9FD3FF', red: '#FFB0B0', green: '#AEF0B8', orange: '#FFD08A' };
export const HL_DARK = { ink: '#6E5C00', blue: '#14466E', red: '#6E2222', green: '#145C2A', orange: '#6E4200' };
export const PAL = {
  light: { ink: '#1A2030', paper: '#FFFFFF', bg: '#F5F6F9', rule: '#DDE1EA', accent: '#0F6E7A', muted: '#5B6377' },
  dark: { ink: '#E3E7EF', paper: '#1A1F29', bg: '#12151C', rule: '#2C3341', accent: '#7FD3DC', muted: '#9AA3B5' },
};

export const theme = new Emitter();
let pref = localStorage.getItem('nd.theme') || 'system';
let dark = false;
const mq = matchMedia('(prefers-color-scheme: dark)');

function compute() {
  const d = pref === 'dark' || (pref === 'system' && mq.matches);
  const changed = d !== dark;
  dark = d;
  document.documentElement.dataset.theme = d ? 'dark' : 'light';
  const meta = document.querySelector('meta[name=theme-color]');
  if (meta) meta.content = d ? PAL.dark.bg : PAL.light.bg;
  if (changed) theme.emit('change', dark);
}
mq.addEventListener('change', compute);
compute();

let forced = null;
// run fn with the light (or dark) palette regardless of the current theme — used for PDF export
export function withTheme(d, fn) { const o = forced; forced = d; try { return fn(); } finally { forced = o; } }
export function isDark() { return forced == null ? dark : forced; }
export function themePref() { return pref; }
export function setThemePref(p) { pref = p; localStorage.setItem('nd.theme', p); compute(); theme.emit('change', dark); }
export function pal() { return isDark() ? PAL.dark : PAL.light; }
// Highlighter. Light theme: the highlight layer is blended with "darken", so text under it stays crisp
// (SPEC §2). Dark theme: the SPEC's dark colours + "lighten" disappear on white slides and PDFs, so the
// layer is drawn with the bright colours at 42% opacity instead — visible on dark paper and on slides.
export function hlColor(key) { return HL_LIGHT[key] || HL_LIGHT.ink; }
export function hlLayerAlpha() { return isDark() ? 0.42 : 1; }
// The default pen ("ink") picks black or white by what's under it: the theme's paper on note pages, and on slides
// and PDF pages the page's own colour (bk = it was dark where the stroke started).
export const INK_ON_LIGHT = '#1A2030', INK_ON_DARK = '#F1F3F8';
export function inkColor(c, sheet, bk) { return c || (sheet ? (bk ? INK_ON_DARK : INK_ON_LIGHT) : pal().ink); }
export function hlBlend() { return isDark() ? 'source-over' : 'darken'; }
// notebook cover thumbnails are kept per theme, so every cover matches the current one
export function coverKey(nbId) { return 'thumb:' + nbId + (isDark() ? ':d' : ':l'); }
