// The current tool is ONE shared setting for every page, remembered across reloads (SPEC §1, §5).
import { Emitter } from './util.js';

const KEY = 'nd.tool';
const DEF = { mode: 'pen', color: 'ink', lastEraser: 'eraser', lastDraw: 'pen', width: 1, finger: false, custom: [] };
let T = Object.assign({}, DEF);
try { Object.assign(T, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch (e) { /* ignore */ }

export const tools = new Emitter();
function save() { try { localStorage.setItem(KEY, JSON.stringify(T)); } catch (e) { /* ignore */ } }

export function tool() { return T; }
export function setMode(m) {
  if (m === T.mode) { tools.emit('change', T); return; }
  T.mode = m;
  if (m === 'eraser' || m === 'serase') T.lastEraser = m;
  if (m === 'pen' || m === 'hl') T.lastDraw = m;
  save(); tools.emit('change', T);
}
export function setColor(c) {
  T.color = c;
  // Tapping a colour keeps you in highlighter mode; from any other tool it switches to pen (SPEC §2).
  if (T.mode !== 'pen' && T.mode !== 'hl') { T.mode = 'pen'; T.lastDraw = 'pen'; }
  save(); tools.emit('change', T);
}
export function setWidth(w) { T.width = w; save(); tools.emit('change', T); }
export function setFinger(f) { T.finger = !!f; save(); tools.emit('change', T); }
export function addCustomColor(hex) {
  T.custom = [hex, ...(T.custom || []).filter(x => x !== hex)].slice(0, 6);
  T.color = hex; if (T.mode !== 'pen' && T.mode !== 'hl') T.mode = 'pen';
  save(); tools.emit('change', T);
}
// Finger double-tap: pen ↔ last-used eraser, highlighter ↔ eraser.
export function toggleEraser() {
  const m = T.mode;
  if (m === 'pen' || m === 'hl') setMode(T.lastEraser || 'eraser');
  else setMode(T.lastDraw || 'pen');
  return T.mode;
}
export const MODE_LABEL = { pen: 'Pen', hl: 'Highlighter', eraser: 'Eraser', serase: 'Stroke erase', lasso: 'Lasso', text: 'Text', laser: 'Laser', shape: 'Shapes' };

// Settings that are not the tool itself
const SKEY = 'nd.settings';
const SDEF = { autoExtend: true, holdShape: true, twoFingerUndo: true, defaultTemplate: 'ruled', pageSize: 'stretch', swipeDelete: true, palmGuard: true, scrollPages: 'vertical' };
let S = Object.assign({}, SDEF);
try { Object.assign(S, JSON.parse(localStorage.getItem(SKEY) || '{}')); } catch (e) { /* ignore */ }
export const settings = new Emitter();
export function setting(k) { return S[k]; }
export function setSetting(k, v) { S[k] = v; try { localStorage.setItem(SKEY, JSON.stringify(S)); } catch (e) { /* ignore */ } settings.emit('change', k, v); }
