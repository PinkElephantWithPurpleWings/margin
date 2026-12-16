// Demo content (open the app with ?demo). Lives in its own database, never syncs, never touches
// real notes. Handwriting is generated from a tiny single-line stroke font with natural jitter.
import { idx, idOf, create, createFile, putNewMany, strokeId, itemId, putBlob, pagesOf, patch } from './store.js';
import { packPts } from './geom.js';
import { orderSeq } from './util.js';
import { PDFLib } from './libs.js';
import { openPdfBytes, pageAspects } from './pdfdoc.js';
import { regionsOf } from './render.js';

// ---------- stroke font: baseline y=0, x-height -1, ascender -1.8, descender .7 ----------
const A = (cx, cy, rx, ry, a0, a1, n = 16) => { const o = []; for (let i = 0; i <= n; i++) { const a = (a0 + (a1 - a0) * i / n) * Math.PI / 180; o.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a)]); } return o; };
const L = (...p) => p;
const J = (...parts) => [].concat(...parts);
const DOT = (x, y) => [[x, y], [x + 0.02, y + 0.02]];
const G = {
  a: [[A(.42, -.5, .42, .5, -20, -380), L([.84, -1], [.84, 0])], .95],
  b: [[L([0, -1.8], [0, 0]), A(.42, -.5, .42, .5, 180, -180)], .95],
  c: [[A(.42, -.5, .42, .5, -40, -320)], .85],
  d: [[A(.42, -.5, .42, .5, 0, -360), L([.84, -1.8], [.84, 0])], .95],
  e: [[J(L([.04, -.5], [.82, -.5]), A(.42, -.5, .4, .5, 0, -320))], .88],
  f: [[J(A(.62, -1.55, .25, .25, -20, -180), L([.37, -1.55], [.37, 0])), L([.05, -1], [.7, -1])], .7],
  g: [[A(.42, -.5, .42, .5, 0, -360), J(L([.84, -1], [.84, .45]), A(.42, .45, .42, .3, 0, 160))], .95],
  h: [[L([0, -1.8], [0, 0]), J(A(.38, -.6, .38, .4, 180, 360), L([.76, -.6], [.76, 0]))], .9],
  i: [[L([.1, -1], [.1, 0]), DOT(.1, -1.38)], .35],
  j: [[J(L([.32, -1], [.32, .5]), A(.07, .5, .25, .22, 0, 150)), DOT(.32, -1.38)], .45],
  k: [[L([0, -1.8], [0, 0]), L([.7, -1], [.04, -.42], [.76, 0])], .82],
  l: [[L([.1, -1.8], [.1, -.1], [.25, 0])], .4],
  m: [[L([0, -1], [0, 0]), J(A(.3, -.6, .3, .4, 180, 360), L([.6, -.6], [.6, 0])), J(A(.9, -.6, .3, .4, 180, 360), L([1.2, -.6], [1.2, 0]))], 1.35],
  n: [[L([0, -1], [0, 0]), J(A(.38, -.6, .38, .4, 180, 360), L([.76, -.6], [.76, 0]))], .9],
  o: [[A(.42, -.5, .42, .5, -90, 275)], .9],
  p: [[L([0, -1], [0, .7]), A(.42, -.5, .42, .5, 180, -180)], .95],
  q: [[A(.42, -.5, .42, .5, 0, -360), L([.84, -1], [.84, .7])], .95],
  r: [[L([0, -1], [0, 0]), A(.42, -.55, .42, .45, 180, 300)], .65],
  s: [[L([.7, -.88], [.42, -1], [.12, -.88], [.14, -.62], [.45, -.5], [.72, -.36], [.68, -.1], [.38, 0], [.04, -.12])], .8],
  t: [[L([.3, -1.5], [.3, -.12], [.58, 0]), L([0, -1], [.62, -1])], .68],
  u: [[J(L([0, -1], [0, -.4]), A(.38, -.4, .38, .4, 180, 0)), L([.76, -1], [.76, 0])], .9],
  v: [[L([0, -1], [.4, 0], [.8, -1])], .85],
  w: [[L([0, -1], [.3, 0], [.6, -.8], [.9, 0], [1.2, -1])], 1.3],
  x: [[L([0, -1], [.75, 0]), L([.75, -1], [0, 0])], .82],
  y: [[L([0, -1], [.42, 0]), L([.84, -1], [.3, .7])], .9],
  z: [[L([0, -1], [.75, -1], [0, 0], [.8, 0])], .88],
  0: [[A(.42, -.9, .42, .9, -90, 275)], .95],
  1: [[L([.05, -1.45], [.38, -1.8], [.38, 0])], .6],
  2: [[J(A(.4, -1.35, .38, .45, -170, 20), L([.76, -1.2], [0, 0], [.82, 0]))], .9],
  3: [[J(A(.38, -1.36, .36, .42, -160, 90), A(.38, -.45, .42, .46, -90, 150))], .88],
  4: [[L([.62, 0], [.62, -1.8], [0, -.5], [.86, -.5])], .9],
  5: [[J(L([.76, -1.8], [.14, -1.8], [.1, -1.02]), A(.4, -.55, .42, .55, -140, 150))], .88],
  6: [[J(L([.66, -1.75], [.28, -1.3], [.03, -.52]), A(.42, -.45, .4, .45, 180, 540))], .9],
  7: [[L([0, -1.8], [.82, -1.8], [.3, 0])], .85],
  8: [[A(.42, -1.36, .32, .42, 90, 450), A(.42, -.45, .42, .45, -90, 270)], .9],
  9: [[A(.4, -1.3, .4, .45, 0, -360), L([.8, -1.3], [.7, 0])], .88],
  '.': [[DOT(.08, -.04)], .3], ',': [[L([.12, -.08], [.02, .26])], .3], ':': [[DOT(.1, -.85), DOT(.1, -.05)], .35],
  '-': [[L([.05, -.55], [.6, -.55])], .7], '=': [[L([.05, -.7], [.7, -.7]), L([.05, -.3], [.7, -.3])], .8],
  '+': [[L([.05, -.55], [.75, -.55]), L([.4, -.9], [.4, -.2])], .85], '/': [[L([.6, -1.8], [0, .2])], .65],
  '(': [[A(.55, -.8, .5, 1.15, -130, -230)], .5], ')': [[A(-.05, -.8, .5, 1.15, -50, 50)], .5],
  '!': [[L([.12, -1.8], [.12, -.45]), DOT(.12, -.05)], .35], '?': [[J(A(.38, -1.38, .36, .4, -170, 80), L([.38, -.98], [.38, -.5])), DOT(.38, -.05)], .8],
  "'": [[L([.1, -1.8], [.06, -1.35])], .25], '>': [[L([0, -1], [.7, -.5], [0, 0])], .8], '<': [[L([.7, -1], [0, -.5], [.7, 0])], .8],
  '→': [[L([0, -.55], [1.1, -.55]), L([.8, -.85], [1.12, -.55], [.8, -.25])], 1.3], '^': [[L([0, -1.2], [.3, -1.6], [.6, -1.2])], .7],
  '*': [[L([.3, -1.4], [.3, -.6]), L([0, -1.2], [.6, -.8]), L([.6, -1.2], [0, -.8])], .7],
};

let seed = 7;
function rnd() { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }
function densify(pts, step) {
  const out = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], d = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(1, Math.ceil(d / step));
    for (let k = 1; k <= n; k++) out.push([a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n]);
  }
  return out;
}
// returns strokes [{pts:[[x,y,p]...]}] in normalized page units, and the end x
export function handwrite(text, x, y, size, { slant = 0.16, wobble = 1 } = {}) {
  const strokes = []; let cx = x;
  for (const ch0 of text) {
    if (ch0 === ' ') { cx += size * 0.55; continue; }
    const upper = ch0 !== ch0.toLowerCase();
    const ch = ch0.toLowerCase();
    const g = G[ch]; if (!g) { cx += size * 0.6; continue; }
    const s = size * (upper ? 1.45 : 1) * (0.96 + rnd() * 0.08);
    const dy = (rnd() - 0.5) * size * 0.06 * wobble;
    for (const poly of g[0]) {
      const raw = poly.map(([px, py]) => [cx + (px - py * slant) * s + (rnd() - .5) * s * .025 * wobble, y + py * s + dy + (rnd() - .5) * s * .025 * wobble]);
      const d = densify(raw, size * 0.09);
      const n = d.length, ph = rnd() * 6;
      strokes.push({ pts: d.map((q, i) => [q[0], q[1], Math.round((0.42 + 0.22 * Math.sin(i / n * Math.PI) + 0.06 * Math.sin(i * 0.7 + ph)) * 100) / 100]) });
    }
    cx += g[1] * s + size * 0.16;
  }
  return { strokes, x: cx };
}

// ---------- builders ----------
// demo coordinates on slides are written in page units of the "notes below" layout (slide 0.94 wide);
// stored ink on a slide is in slide-width units
const SK = rg => (rg === 'slide' ? 1 / 0.94 : 1);
function mkStroke(pg, rg, pts, { k = 'p', w = 0.0034, c, t }) {
  const f = SK(rg); if (f !== 1) { pts = pts.map(q => [q[0] * f, q[1] * f, q[2]]); w *= f; }
  const d = { _id: strokeId(pg), pg, rg, k, w, d: packPts(pts.map(q => [Math.round(q[0] * 1e5) / 1e5, Math.round(q[1] * 1e5) / 1e5, q[2] == null ? 0.5 : q[2]])), t, del: false };
  if (c) d.c = c;
  return d;
}
class Ink {
  constructor(pg, page) { this.pg = pg; this.regions = regionsOf(page); this.docs = []; this.t = Date.now() - 3600e3; }
  reg(id) { return this.regions.find(r => r.id === id) || this.regions[0]; }
  // write text; x, y are relative to region rg
  write(rg, text, x, y, size = 0.03, opt = {}) {
    size *= 0.74; // keeps letters between the ruled lines
    const r = this.reg(rg), { strokes, x: ex } = handwrite(text, x, y, size, opt);
    for (const s of strokes) this.docs.push(mkStroke(this.pg, rg, s.pts, { w: opt.w || 0.0029, c: opt.c, t: this.t++ }));
    return ex;
  }
  line(rg, pts, opt = {}) { this.docs.push(mkStroke(this.pg, rg, densify(pts, 0.004).map(q => [q[0], q[1], 0.5]), { w: opt.w || 0.003, c: opt.c, k: opt.k || 'p', t: this.t++ })); }
  hl(rg, x0, x1, y, opt = {}) { this.docs.push(mkStroke(this.pg, rg, densify([[x0, y], [x1, y + (rnd() - .5) * 0.002]], 0.01), { k: 'h', w: opt.w || 0.022, c: opt.c || 'ink', t: this.t++ })); }
  circle(rg, cx, cy, rx, ry, opt = {}) { this.line(rg, A(cx, cy, rx, ry, -100, 275, 40).map(q => [q[0] + (rnd() - .5) * 0.002, q[1] + (rnd() - .5) * 0.002]), opt); }
  arrow(rg, a, b, opt = {}) {
    this.line(rg, [a, b], opt);
    const ang = Math.atan2(b[1] - a[1], b[0] - a[0]), l = 0.02;
    this.line(rg, [[b[0] - l * Math.cos(ang - .5), b[1] - l * Math.sin(ang - .5)], b, [b[0] - l * Math.cos(ang + .5), b[1] - l * Math.sin(ang + .5)]], opt);
  }
  text(rg, text, x, y, w, fs = 0.022, color = null) {
    const lines = Math.max(1, Math.ceil(text.length * fs * 0.5 / w) + (text.split('\n').length - 1));
    this.docs.push({ _id: itemId(this.pg), pg: this.pg, rg, kind: 'text', x, y, w, h: lines * fs * 1.3, fs, text, color, t: this.t++, del: false });
  }
  image(rg, info, x, y, w, iw, ih) { this.docs.push({ _id: itemId(this.pg), pg: this.pg, rg, kind: 'image', x, y, w, h: w * ih / iw, img: { ch: info.ch, mime: info.mime, iw, ih }, t: this.t++, del: false }); }
  async save() { if (this.docs.length) await putNewMany(this.docs); }
}

async function makeDeckPdf() {
  const L = await PDFLib();
  const doc = await L.PDFDocument.create();
  const bold = await doc.embedFont(L.StandardFonts.HelveticaBold), reg = await doc.embedFont(L.StandardFonts.Helvetica);
  const W = 960, H = 540, teal = L.rgb(0.06, 0.43, 0.48), ink = L.rgb(0.1, 0.13, 0.19), grey = L.rgb(0.42, 0.46, 0.55);
  const slides = [
    { title: 'Waves & Oscillations', sub: 'Physics 201 · Lecture 7', cover: true },
    { title: 'What is a wave?', bullets: ['A disturbance that carries energy, not matter', 'Transverse: medium moves perpendicular', 'Longitudinal: medium moves parallel', 'Examples: string, sound, light'] },
    { title: 'Describing a wave', bullets: ['Amplitude A — height of a crest', 'Wavelength λ — distance between crests', 'Period T and frequency f = 1/T', 'Speed v = f λ'], wave: true },
    { title: 'Wave speed on a string', bullets: ['v = √(T / μ)', 'T = tension (N)', 'μ = mass per unit length (kg/m)', 'Tighter string → faster wave'] },
    { title: 'Superposition', bullets: ['Waves add point by point', 'Constructive: crests line up', 'Destructive: crest meets trough'], wave2: true },
    { title: 'Standing waves', bullets: ['Fixed ends → nodes', 'λn = 2L / n', 'fn = n v / 2L', 'Next week: sound & resonance'] },
  ];
  const safe = s => s.replace(/λ/g, 'lambda').replace(/√/g, 'sqrt').replace(/μ/g, 'mu').replace(/→/g, '->');
  for (const s of slides) {
    const p = doc.addPage([W, H]);
    if (s.cover) {
      p.drawRectangle({ x: 0, y: 0, width: W, height: H, color: teal });
      p.drawText(s.title, { x: 70, y: 280, size: 54, font: bold, color: L.rgb(1, 1, 1) });
      p.drawText(s.sub, { x: 72, y: 230, size: 24, font: reg, color: L.rgb(0.85, 0.95, 0.96) });
      for (let i = 0; i < 3; i++) { let prev = null; for (let x = 0; x <= W; x += 8) { const y = 110 + i * 22 + Math.sin(x / 60 + i) * 18; if (prev) p.drawLine({ start: prev, end: { x, y }, thickness: 2, color: L.rgb(1, 1, 1), opacity: 0.25 + i * 0.15 }); prev = { x, y }; } }
      continue;
    }
    p.drawRectangle({ x: 0, y: H - 8, width: W, height: 8, color: teal });
    p.drawText(s.title, { x: 60, y: H - 90, size: 38, font: bold, color: ink });
    (s.bullets || []).forEach((b, i) => { p.drawCircle({ x: 72, y: H - 160 - i * 52 + 7, size: 4, color: teal }); p.drawText(safe(b), { x: 90, y: H - 160 - i * 52, size: 24, font: reg, color: ink }); });
    if (s.wave || s.wave2) {
      const ox = 600, oy = 170; p.drawLine({ start: { x: ox, y: oy }, end: { x: ox + 300, y: oy }, thickness: 1, color: grey });
      let prev = null; for (let x = 0; x <= 300; x += 4) { const y = oy + Math.sin(x / 300 * Math.PI * 4) * 60; if (prev) p.drawLine({ start: prev, end: { x: ox + x, y }, thickness: 3, color: teal }); prev = { x: ox + x, y }; }
      if (s.wave2) { prev = null; for (let x = 0; x <= 300; x += 4) { const y = oy + Math.sin(x / 300 * Math.PI * 4 + 1) * 40; if (prev) p.drawLine({ start: prev, end: { x: ox + x, y }, thickness: 2, color: L.rgb(0.86, 0.15, 0.15), opacity: .7 }); prev = { x: ox + x, y }; } }
    }
    p.drawText('PHYS 201', { x: 60, y: 24, size: 12, font: reg, color: grey });
  }
  return new File([await doc.save()], 'Lecture 7 - Waves.pdf', { type: 'application/pdf' });
}
async function makeHandoutPdf() {
  const L = await PDFLib();
  const doc = await L.PDFDocument.create();
  const bold = await doc.embedFont(L.StandardFonts.HelveticaBold), reg = await doc.embedFont(L.StandardFonts.Helvetica);
  const p = doc.addPage([612, 792]); const ink = L.rgb(0.1, 0.12, 0.18);
  p.drawText('Lab 3 — Measuring the Speed of a Wave', { x: 56, y: 720, size: 20, font: bold, color: ink });
  p.drawText('Name: ____________________     Partner: ____________________', { x: 56, y: 690, size: 11, font: reg, color: ink });
  const para = ['Goal: find the wave speed on a stretched string by measuring the frequency and the', 'wavelength of a standing wave, and compare it with v = sqrt(T / mu).', '', '1. Hang a 200 g mass from the string and switch on the driver.', '2. Adjust the frequency until you see a clean pattern with 3 loops.', '3. Measure the distance between nodes. Record f and lambda below.', '4. Repeat with 4 and 5 loops.'];
  para.forEach((t, i) => p.drawText(t, { x: 56, y: 650 - i * 18, size: 11.5, font: reg, color: ink }));
  const ty = 470; const cols = ['Loops', 'f (Hz)', 'lambda (m)', 'v = f lambda'];
  cols.forEach((c, i) => p.drawText(c, { x: 70 + i * 125, y: ty, size: 11, font: bold, color: ink }));
  for (let r = 0; r <= 3; r++) p.drawLine({ start: { x: 56, y: ty - 12 - r * 32 }, end: { x: 556, y: ty - 12 - r * 32 }, thickness: 0.8, color: ink });
  p.drawText('Questions', { x: 56, y: 300, size: 14, font: bold, color: ink });
  ['a) Does the speed depend on the number of loops? Why?', 'b) What happens to v if you double the tension?', 'c) Estimate mu from your data.'].forEach((t, i) => p.drawText(t, { x: 56, y: 274 - i * 60, size: 11.5, font: reg, color: ink }));
  const p2 = doc.addPage([612, 792]);
  p2.drawText('Notes & sketches', { x: 56, y: 720, size: 16, font: bold, color: ink });
  return new File([await doc.save()], 'Lab 3 handout.pdf', { type: 'application/pdf' });
}
async function canvasFile(name, w, hh, draw) {
  const c = document.createElement('canvas'); c.width = w; c.height = hh; draw(c.getContext('2d'), w, hh);
  const b = await new Promise(r => c.toBlob(r, 'image/png'));
  return new File([b], name, { type: 'image/png' });
}

export async function seedDemo(progress = () => {}) {
  seed = 7;
  const folder = (name, parent = 'root', extra = {}) => create('folder', Object.assign({ name, parent, star: false, trashedAt: null }, extra));
  progress(0.05, 'Making folders');
  const school = await folder('School', 'root', { star: true });
  const phys = await folder('Physics 201', school);
  const hist = await folder('History', school);
  const personal = await folder('Personal');
  await folder('Photos', personal);

  // ---------- slide deck with notes ----------
  progress(0.15, 'Making a slide deck');
  const deck = await makeDeckPdf();
  const deckId = await createFile(phys, deck);
  const pdf = await openPdfBytes(new Uint8Array(await deck.arrayBuffer()));
  const ars = await pageAspects(pdf);
  const nb = await create('notebook', { kind: 'slides', name: 'Lecture 7 — Waves', parent: phys, src: deckId, deck: deck.name, tpl: 'ruled', cover: '#0F6E7A', star: true, trashedAt: null, layout: 'below' });
  const orders = orderSeq(ars.length);
  const pids = [];
  for (let i = 0; i < ars.length; i++) pids.push(await create('page', { nb, order: orders[i], del: false, tpl: 'ruled', slide: { f: deckId, p: i + 1, ar: Math.round(ars[i] * 1e5) / 1e5 }, layout: i === 2 ? 'beside' : 'below', padH: i === 2 ? 0.62 : (i === 1 ? 0.5 : 0.42), bm: i === 2 }));
  const page = i => idx.pages.get(pids[i]);
  progress(0.3, 'Writing notes');
  {
    const k = new Ink(pids[0], page(0));
    k.write('pad', 'Exam 2 covers ch. 15-16', 0.04, 0.07, 0.026);
    k.write('pad', 'office hours thu 3pm', 0.04, 0.13, 0.024, { c: '#2563EB' });
    k.line('pad', [[0.04, 0.165], [0.42, 0.163]], { c: '#2563EB', w: 0.0025 });
    await k.save();
  }
  {
    const k = new Ink(pids[1], page(1));
    k.hl('slide', 0.085, 0.62, 0.149, { c: 'ink' });
    k.write('pad', 'energy moves, the rope does not travel!', 0.04, 0.07, 0.025);
    k.write('pad', 'sound = longitudinal, light = transverse', 0.04, 0.135, 0.025, { c: '#DC2626' });
    k.arrow('slide', [0.6, 0.355], [0.46, 0.31], { c: '#DC2626' });
    k.write('slide', 'on exam', 0.61, 0.375, 0.026, { c: '#DC2626' });
    k.circle('pad', 0.27, 0.115, 0.23, 0.035, { c: '#EA7A0C', w: 0.0028 });
    await k.save();
  }
  {
    const k = new Ink(pids[2], page(2));
    k.hl('slide', 0.085, 0.3, 0.302, { c: 'green' });
    k.circle('slide', 0.235, 0.3, 0.08, 0.03, { c: '#DC2626' });
    k.write('pad', 'v = f x wavelength', 0.03, 0.06, 0.022);
    k.write('pad', 'f = 1/T', 0.03, 0.11, 0.022);
    k.write('pad', 'ex: f = 5 Hz', 0.03, 0.17, 0.02, { c: '#2563EB' });
    k.write('pad', 'L = 2 m', 0.03, 0.21, 0.02, { c: '#2563EB' });
    k.write('pad', 'v = 10 m/s', 0.03, 0.25, 0.02, { c: '#2563EB' });
    k.line('pad', [[0.02, 0.265], [0.24, 0.265]], { c: '#2563EB', w: 0.0022 });
    k.line('pad', [[0.02, 0.272], [0.24, 0.272]], { c: '#2563EB', w: 0.0022 });
    // a small sketch of a wave with amplitude marked
    const pts = []; for (let x = 0; x <= 0.3; x += 0.004) pts.push([0.03 + x, 0.38 + Math.sin(x / 0.3 * Math.PI * 2) * 0.04]);
    k.line('pad', pts, { w: 0.0028 });
    k.line('pad', [[0.03, 0.38], [0.34, 0.38]], { w: 0.0015, c: '#5B6377' });
    k.arrow('pad', [0.105, 0.38], [0.105, 0.343], { c: '#15803D', w: 0.0022 });
    k.write('pad', 'A', 0.115, 0.37, 0.018, { c: '#15803D' });
    await k.save();
  }
  {
    const k = new Ink(pids[3], page(3));
    k.hl('slide', 0.085, 0.28, 0.149, { c: 'blue' });
    k.write('pad', 'double T -> v goes up by 1.41', 0.04, 0.07, 0.025);
    k.write('pad', 'units: sqrt(N / (kg/m)) = m/s', 0.04, 0.13, 0.023, { c: '#5B6377' });
    k.text('pad', 'Ask in class: does temperature change μ?', 0.04, 0.2, 0.7, 0.022, '#7C3AED');
    await k.save();
  }
  {
    const k = new Ink(pids[4], page(4));
    k.write('pad', 'think noise-cancelling headphones', 0.04, 0.07, 0.025);
    k.arrow('slide', [0.55, 0.47], [0.64, 0.42], { c: '#2563EB' });
    k.write('slide', 'red + teal', 0.41, 0.5, 0.024, { c: '#2563EB' });
    await k.save();
  }
  {
    const k = new Ink(pids[5], page(5));
    k.hl('slide', 0.085, 0.27, 0.2, { c: 'orange' });
    k.hl('slide', 0.085, 0.26, 0.251, { c: 'orange' });
    k.write('pad', 'n = number of loops', 0.04, 0.07, 0.025);
    k.write('pad', 'HW 7 due monday', 0.04, 0.14, 0.026, { c: '#DC2626' });
    k.circle('pad', 0.2, 0.125, 0.18, 0.035, { c: '#DC2626' });
    await k.save();
  }

  // ---------- handwritten notebook ----------
  progress(0.5, 'Writing a notebook');
  const nb2 = await create('notebook', { kind: 'notes', name: 'Physics notes', parent: phys, tpl: 'ruled', size: 'stretch', cover: '#2563EB', star: false, trashedAt: null });
  const p1 = await create('page', { nb: nb2, order: 'h', del: false, tpl: 'ruled', size: 'stretch' });
  const p2 = await create('page', { nb: nb2, order: 'q', del: false, tpl: 'grid', size: 'stretch' });
  {
    const k = new Ink(p1, idx.pages.get(p1)), R = 32 / 768;
    k.write('page', 'Simple Harmonic Motion', 0.07, R * 3 - 0.006, 0.04, { w: 0.0042 });
    k.line('page', [[0.07, R * 3 + 0.012], [0.62, R * 3 + 0.01]], { c: '#0F6E7A', w: 0.003 });
    k.hl('page', 0.07, 0.62, R * 3 - 0.012, { c: 'ink', w: 0.03 });
    const lines = [
      ['restoring force is proportional to displacement', null],
      ['F = -kx  (hooke)', '#2563EB'],
      ['x(t) = A cos(wt + phase)', null],
      ['w = sqrt(k/m)   T = 2 pi / w', null],
      ['energy: E = 1/2 k A^2  stays constant', '#15803D'],
    ];
    lines.forEach(([t, c], i) => k.write('page', t, 0.08, R * (5 + i * 1.5) - 0.007, 0.026, { c }));
    k.text('page', 'Typed notes work too — search finds them. Try searching “pendulum”.', 0.08, R * 11.7, 0.55, 0.021, null);
    k.write('page', 'pendulum: T = 2 pi sqrt(L/g)', 0.08, R * 15 - 0.007, 0.026, { c: '#DC2626' });
    // boxed key result
    k.line('page', [[0.06, R * 13.7], [0.64, R * 13.7], [0.64, R * 15.4], [0.06, R * 15.4], [0.06, R * 13.7]], { c: '#DC2626', w: 0.0026 });
    // spring sketch
    const sx = 0.87; const sp = [[sx, R * 5]]; for (let i = 0; i <= 14; i++) sp.push([sx + (i % 2 ? 0.04 : -0.04), R * 5.5 + i * 0.012]); sp.push([sx, R * 5.5 + 15 * 0.012]);
    k.line('page', [[sx - 0.08, R * 5], [sx + 0.08, R * 5]], { w: 0.004 });
    k.line('page', sp, { w: 0.0026 });
    k.line('page', [[sx - 0.04, R * 5.5 + 15 * 0.012], [sx + 0.04, R * 5.5 + 15 * 0.012], [sx + 0.04, R * 5.5 + 15 * 0.012 + 0.07], [sx - 0.04, R * 5.5 + 15 * 0.012 + 0.07], [sx - 0.04, R * 5.5 + 15 * 0.012]], { w: 0.003 });
    k.write('page', 'm', sx - 0.012, R * 5.5 + 15 * 0.012 + 0.045, 0.024);
    k.arrow('page', [sx + 0.08, R * 5.5 + 15 * 0.012 + 0.035], [sx + 0.08, R * 5.5 + 15 * 0.012 + 0.1], { c: '#2563EB', w: 0.0024 });
    k.write('page', 'x', sx + 0.095, R * 5.5 + 15 * 0.012 + 0.09, 0.022, { c: '#2563EB' });
    await k.save();
  }
  {
    const k = new Ink(p2, idx.pages.get(p2));
    const ox = 0.1, oy = 0.4;
    k.arrow('page', [ox, oy + 0.2], [ox, oy - 0.25], { w: 0.003 });
    k.arrow('page', [ox - 0.02, oy], [0.9, oy], { w: 0.003 });
    const s1 = [], s2 = [];
    for (let x = 0; x <= 0.75; x += 0.004) { s1.push([ox + x, oy - Math.sin(x / 0.75 * Math.PI * 3) * 0.15]); s2.push([ox + x, oy - Math.cos(x / 0.75 * Math.PI * 3) * 0.15 * Math.exp(-x * 2)]); }
    k.line('page', s1, { c: '#2563EB', w: 0.0032 });
    k.line('page', s2, { c: '#DC2626', w: 0.0032 });
    k.write('page', 'x(t)', ox + 0.01, oy - 0.2, 0.026);
    k.write('page', 't', 0.88, oy + 0.04, 0.026);
    k.write('page', 'blue: no friction', 0.5, 0.68, 0.024, { c: '#2563EB' });
    k.write('page', 'red: damped', 0.5, 0.73, 0.024, { c: '#DC2626' });
    k.write('page', 'Graphs', 0.1, 0.1, 0.038, { w: 0.0042 });
    await k.save();
  }

  // ---------- cornell notebook ----------
  progress(0.65, 'Writing history notes');
  const nb3 = await create('notebook', { kind: 'notes', name: 'Industrial Revolution', parent: hist, tpl: 'cornell', size: 'letter', cover: '#B45309', star: false, trashedAt: null });
  const p3 = await create('page', { nb: nb3, order: 'h', del: false, tpl: 'cornell', size: 'letter' });
  {
    const k = new Ink(p3, idx.pages.get(p3)), R = 32 / 768;
    k.write('page', 'Industrial Revolution', 0.32, R * 2 - 0.006, 0.034, { w: 0.004 });
    [['when?', 4], ['why britain?', 7], ['effects', 11]].forEach(([t, r]) => k.write('page', t, 0.03, R * r - 0.007, 0.024, { c: '#0F6E7A' }));
    [['1760 - 1840', 4], ['coal + iron close together', 7], ['colonies = markets', 8.5], ['cities grew fast', 11], ['child labour, then reforms', 12.5]].forEach(([t, r]) => k.write('page', t, 0.31, R * r - 0.007, 0.024));
    k.hl('page', 0.31, 0.58, R * 7 - 0.012, { c: 'ink' });
    k.write('page', 'summary: new machines + coal changed how people', 0.03, R * 26.6 - 0.007, 0.022, { c: '#5B6377' });
    k.write('page', 'lived and worked', 0.03, R * 28 - 0.007, 0.022, { c: '#5B6377' });
    await k.save();
  }

  // ---------- personal ----------
  const nb4 = await create('notebook', { kind: 'notes', name: 'Trip ideas', parent: personal, tpl: 'dots', size: 'stretch', cover: '#7C3AED', star: false, trashedAt: null });
  const p4 = await create('page', { nb: nb4, order: 'h', del: false, tpl: 'dots', size: 'stretch' });
  {
    const k = new Ink(p4, idx.pages.get(p4));
    k.write('page', 'Summer road trip', 0.08, 0.1, 0.04, { w: 0.0042 });
    ['tent + sleeping bags', 'national park pass', 'camera + charger', 'snacks!'].forEach((t, i) => { k.line('page', [[0.09, 0.18 + i * 0.06 - 0.02], [0.115, 0.18 + i * 0.06 - 0.02], [0.115, 0.18 + i * 0.06 + 0.005], [0.09, 0.18 + i * 0.06 + 0.005], [0.09, 0.18 + i * 0.06 - 0.02]], { w: 0.0024 }); k.write('page', t, 0.14, 0.18 + i * 0.06, 0.026); });
    k.line('page', [[0.093, 0.165], [0.102, 0.178], [0.118, 0.152]], { c: '#15803D', w: 0.003 });
    k.line('page', [[0.093, 0.225], [0.102, 0.238], [0.118, 0.212]], { c: '#15803D', w: 0.003 });
    await k.save();
  }

  // ---------- drive files ----------
  progress(0.75, 'Adding files');
  const handout = await makeHandoutPdf();
  const hId = await createFile(phys, handout);
  {
    const hp = await openPdfBytes(new Uint8Array(await handout.arrayBuffer()));
    const har = await pageAspects(hp);
    const ann = await create('notebook', { kind: 'ann', name: handout.name, parent: phys, src: hId, star: false, trashedAt: null });
    const ap = await create('page', { nb: ann, order: 'h', del: false, doc: { f: hId, p: 1, ar: har[0] } });
    await create('page', { nb: ann, order: 'q', del: false, doc: { f: hId, p: 2, ar: har[1] } });
    const k = new Ink(ap, idx.pages.get(ap));
    k.write('doc', 'Alex Rivera', 0.2, 0.135, 0.022, { c: '#2563EB' });
    k.write('doc', 'Sam', 0.6, 0.135, 0.022, { c: '#2563EB' });
    const rows = [['3', '24', '1.33', '32'], ['4', '32', '1.0', '32'], ['5', '40', '0.8', '32']];
    rows.forEach((r, i) => r.forEach((v, j) => k.write('doc', v, 0.13 + j * 0.205, 0.43 + i * 0.052, 0.022, { c: '#2563EB' })));
    k.circle('doc', 0.74, 0.48, 0.06, 0.09, { c: '#DC2626' });
    k.write('doc', 'same!', 0.82, 0.49, 0.022, { c: '#DC2626' });
    k.write('doc', 'no, v only depends on T and mu', 0.12, 0.72, 0.021, { c: '#2563EB' });
    k.hl('doc', 0.09, 0.66, 0.656, { c: 'ink' });
    await k.save();
  }
  await createFile(phys, await canvasFile('Whiteboard photo.png', 1200, 800, (g, w, hh) => {
    g.fillStyle = '#f4f6f4'; g.fillRect(0, 0, w, hh);
    g.strokeStyle = '#1d4ed8'; g.lineWidth = 6; g.lineCap = 'round';
    g.beginPath(); for (let x = 80; x < 1120; x += 4) g.lineTo(x, 400 + Math.sin(x / 70) * 120); g.stroke();
    g.fillStyle = '#b91c1c'; g.font = 'italic 64px Georgia'; g.fillText('y = A sin(kx - ωt)', 260, 160);
    g.fillStyle = '#334155'; g.font = '40px Georgia'; g.fillText('k = 2π / λ     ω = 2π f', 300, 700);
  }));
  await createFile(personal, new File(['Books to read\n\n- The Feynman Lectures, vol. 1\n- Six Easy Pieces\n- A Short History of Nearly Everything\n- The Elegant Universe\n'], 'Reading list.txt', { type: 'text/plain' }));
  await createFile(personal, await canvasFile('Mountain sunset.png', 1200, 800, (g, w, hh) => {
    const gr = g.createLinearGradient(0, 0, 0, hh); gr.addColorStop(0, '#f97316'); gr.addColorStop(0.55, '#fcd34d'); gr.addColorStop(1, '#fde68a');
    g.fillStyle = gr; g.fillRect(0, 0, w, hh);
    g.fillStyle = '#fff7'; g.beginPath(); g.arc(820, 420, 90, 0, 7); g.fill();
    g.fillStyle = '#7c2d12'; g.beginPath(); g.moveTo(0, 800); g.lineTo(260, 380); g.lineTo(480, 620); g.lineTo(700, 330); g.lineTo(1000, 640); g.lineTo(1200, 480); g.lineTo(1200, 800); g.fill();
    g.fillStyle = '#431407'; g.beginPath(); g.moveTo(0, 800); g.lineTo(0, 640); g.lineTo(380, 720); g.lineTo(760, 600); g.lineTo(1200, 740); g.lineTo(1200, 800); g.fill();
  }));
  await createFile(hist, new File(['Week,Topic,Reading\n1,Origins,Ch. 1\n2,Steam power,Ch. 2\n3,Factories,Ch. 3\n'], 'Syllabus.csv', { type: 'text/csv' }));

  // image item on the physics notebook page 2
  const img = await canvasFile('graph.png', 600, 360, (g, w, hh) => {
    g.fillStyle = '#fff'; g.fillRect(0, 0, w, hh); g.strokeStyle = '#94a3b8'; g.lineWidth = 1;
    for (let x = 0; x < w; x += 30) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, hh); g.stroke(); }
    for (let y = 0; y < hh; y += 30) { g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); }
    g.strokeStyle = '#0f6e7a'; g.lineWidth = 4; g.beginPath(); for (let x = 0; x < w; x += 3) g.lineTo(x, 180 - Math.sin(x / 40) * 120 * Math.exp(-x / 300)); g.stroke();
    g.fillStyle = '#0f172a'; g.font = 'bold 22px sans-serif'; g.fillText('Lab data — damping', 16, 30);
  });
  {
    const info = await putBlob(img);
    const k = new Ink(p2, idx.pages.get(p2));
    k.image('page', info, 0.1, 0.8, 0.45, 600, 360);
    k.write('page', 'from lab, matches red curve', 0.58, 0.93, 0.022, { c: '#DC2626' });
    k.arrow('page', [0.58, 0.95], [0.5, 0.97], { c: '#DC2626', w: 0.0024 });
    await k.save();
    await patch('pg:' + p2, { hN: 1.25 });
  }

  // something in the trash, to show the trash
  const old = await create('notebook', { kind: 'notes', name: 'Old scratch notes', parent: 'root', tpl: 'blank', size: 'stretch', cover: '#475569', star: false, trashedAt: Date.now() - 3 * 864e5 });
  await create('page', { nb: old, order: 'h', del: false, tpl: 'blank' });
  // make the notebooks the most recent things (they were written first)
  for (const id of [nb4, nb3, nb2, nb]) { await new Promise(r => setTimeout(r, 5)); await patch('nb:' + id, { star: id === nb }); }
  progress(1, 'Ready');
  return { deckNb: nb, notesNb: nb2 };
}
