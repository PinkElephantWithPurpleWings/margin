// The current tool is ONE shared setting for every page, remembered across reloads (SPEC §1, §5).
import { Emitter } from './util.js';

const KEY = 'nd.tool';
const DEF = { mode: 'pen', color: 'ink', lastEraser: 'eraser', lastDraw: 'pen', width: 1, style: 'fountain', hlWidth: 1, finger: false, custom: [], colors: {}, glowC: '#FFE45C', combos: [] };
const DRAW = ['pen', 'hl', 'glow'];   // drawing tools; each remembers its own colour
// Glow pen: a pen line with a soft highlight behind it. Preset pen + glow colour combos:
export const GLOW_COMBOS = [['Classic', 'ink', '#FFE45C'], ['Ocean', 'blue', '#9FD3FF'], ['Rose', 'red', '#FFB0C8'], ['Mint', 'green', '#AEF0B8'], ['Sunset', '#C2410C', '#FFD08A'], ['Night', '#3730A3', '#C4B5FD']];
export const GLOW_COLORS = ['#FFE45C', '#9FD3FF', '#FFB0C8', '#AEF0B8', '#FFD08A', '#C4B5FD', '#FFC4E1', '#B5F5EC'];
// pen styles: how the line responds to pressure (stored on each stroke, so old writing never changes)
export const PEN_STYLES = [['fountain', 'Fountain'], ['ball', 'Ballpoint'], ['fine', 'Fineliner'], ['brush', 'Brush']];
let T = Object.assign({}, DEF);
try { Object.assign(T, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch (e) { /* ignore */ }
if (T.mode === 'laser') T.mode = 'pen';   // the laser pointer was removed from the toolbar

export const tools = new Emitter();
function save() { try { localStorage.setItem(KEY, JSON.stringify(T)); } catch (e) { /* ignore */ } }

export function tool() { return T; }
export function setMode(m) {
  if (m === T.mode) { tools.emit('change', T); return; }
  T.mode = m;
  if (m === 'eraser' || m === 'serase') T.lastEraser = m;
  if (DRAW.includes(m)) { T.lastDraw = m; const c = (T.colors || {})[m]; if (c) T.color = c; }
  save(); tools.emit('change', T);
}
export function setColor(c) {
  // Tapping a colour keeps you in the drawing tool you're using; from any other tool it switches to pen (SPEC §2).
  if (!DRAW.includes(T.mode)) { T.mode = 'pen'; T.lastDraw = 'pen'; }
  T.color = c; T.colors = Object.assign({}, T.colors, { [T.mode]: c });
  save(); tools.emit('change', T);
}
export function setWidth(w) { T.width = Math.round(w * 100) / 100; save(); tools.emit('change', T); }
export function setHlWidth(w) { T.hlWidth = Math.round(w * 100) / 100; save(); tools.emit('change', T); }
export function setPenStyle(st) { T.style = st; if (T.mode !== 'pen' && T.mode !== 'glow') setMode('pen'); save(); tools.emit('change', T); }
export function setGlowColor(hex) { T.glowC = hex; if (T.mode !== 'glow') setMode('glow'); save(); tools.emit('change', T); }
export function setCombo(pen, glow) { if (T.mode !== 'glow') setMode('glow'); T.color = pen; T.glowC = glow; T.colors = Object.assign({}, T.colors, { glow: pen }); save(); tools.emit('change', T); }
export function saveCombo() { T.combos = [{ c: T.color, g: T.glowC }, ...(T.combos || []).filter(x => x.c !== T.color || x.g !== T.glowC)].slice(0, 6); save(); tools.emit('change', T); }
export function removeCombo(i) { T.combos = (T.combos || []).filter((x, k) => k !== i); save(); tools.emit('change', T); }
export function setClipShape(s) { T.clipShape = s; save(); tools.emit('change', T); }
export function setFinger(f) { T.finger = !!f; save(); tools.emit('change', T); }
export function addCustomColor(hex) {
  T.custom = [hex, ...(T.custom || []).filter(x => x !== hex)].slice(0, 6);
  if (!DRAW.includes(T.mode)) { T.mode = 'pen'; T.lastDraw = 'pen'; }
  T.color = hex; T.colors = Object.assign({}, T.colors, { [T.mode]: hex });
  save(); tools.emit('change', T);
}
// Finger double-tap: pen ↔ last-used eraser, highlighter ↔ eraser.
export function toggleEraser() {
  const m = T.mode;
  if (DRAW.includes(m)) setMode(T.lastEraser || 'eraser');
  else setMode(T.lastDraw || 'pen');
  return T.mode;
}
export const MODE_LABEL = { pen: 'Pen', hl: 'Highlighter', eraser: 'Eraser', serase: 'Stroke erase', lasso: 'Lasso', text: 'Text', laser: 'Laser', shape: 'Shapes', clip: 'Clip', glow: 'Glow pen' };

// Settings that are not the tool itself
const SKEY = 'nd.settings';
const SDEF = { claudeArchiveDays: 30, pressure: 'medium', autoExtend: true, holdShape: true, twoFingerUndo: true, defaultTemplate: 'ruled', pageSize: 'stretch', swipeDelete: true, palmGuard: true, scrollPages: 'vertical', toolbarRows: 1 };
let S = Object.assign({}, SDEF);
try { Object.assign(S, JSON.parse(localStorage.getItem(SKEY) || '{}')); } catch (e) { /* ignore */ }
export const settings = new Emitter();
export function setting(k) { return S[k]; }
export function setSetting(k, v) { S[k] = v; try { localStorage.setItem(SKEY, JSON.stringify(S)); } catch (e) { /* ignore */ } settings.emit('change', k, v); }
