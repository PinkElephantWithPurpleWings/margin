// Shapes for "draw and hold": the stroke is recognised as a shape model (line, angle, triangle/polygon, box,
// circle/ellipse, arc, parabola). While the pen is still down, moving it adjusts the shape; afterwards the shape
// shows handles you can drag. Angles snap to 0°, 90°, 180° and 270° when you're close.
// Every model is in world units (page width = 1). render() turns it into stroke points.

const TAU = Math.PI * 2, RIGHT = Math.PI / 2;
const SNAP = 7 * Math.PI / 180;   // how close (in angle) counts as "meant to be straight"
const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1]];
const mulv = (a, k) => [a[0] * k, a[1] * k];
const len = a => Math.hypot(a[0], a[1]);
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
const dir = th => [Math.cos(th), Math.sin(th)];
const P2 = q => [q[0], q[1]];

// nearest multiple of 90° if within SNAP, else the angle itself
export function snapAngle(th, tol = SNAP) {
  const k = Math.round(th / RIGHT), s = k * RIGHT;
  return Math.abs(th - s) < tol ? s : th;
}
// point p moved so the line from `from` is exactly horizontal/vertical when it nearly is
function snapFrom(from, p) {
  const d = sub(p, from), r = len(d); if (r < 1e-6) return p;
  const th = Math.atan2(d[1], d[0]), s = snapAngle(th);
  return s === th ? p : add(from, mulv(dir(s), r));
}
// the angle of an axis (mod 180°)
const axisSnap = th => { const s = snapAngle(th); return s; };

// ---------------- fitting ----------------
function bbox(pts) { let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity; for (const q of pts) { if (q[0] < a) a = q[0]; if (q[1] < b) b = q[1]; if (q[0] > c) c = q[0]; if (q[1] > d) d = q[1]; } return [a, b, c, d]; }
function rdp(pts, eps) {
  if (pts.length < 3) return pts.slice();
  const a = pts[0], b = pts[pts.length - 1]; let dmax = 0, idx = 0;
  for (let i = 1; i < pts.length - 1; i++) { const d = segDist(pts[i], a, b); if (d > dmax) { dmax = d; idx = i; } }
  if (dmax > eps) { const l = rdp(pts.slice(0, idx + 1), eps), r = rdp(pts.slice(idx), eps); return l.slice(0, -1).concat(r); }
  return [a, b];
}
function segDist(p, a, b) {
  const d = sub(b, a), L = dot(d, d); let t = L ? dot(sub(p, a), d) / L : 0; t = Math.max(0, Math.min(1, t));
  return dist(p, add(a, mulv(d, t)));
}
// circle through the points (least squares, Kåsa); null if they're nearly straight
function fitCircle(pts) {
  let mx = 0, my = 0; for (const q of pts) { mx += q[0]; my += q[1]; } mx /= pts.length; my /= pts.length;
  let suu = 0, svv = 0, suv = 0, suuu = 0, svvv = 0, suvv = 0, svuu = 0;
  for (const q of pts) { const u = q[0] - mx, v = q[1] - my; suu += u * u; svv += v * v; suv += u * v; suuu += u * u * u; svvv += v * v * v; suvv += u * v * v; svuu += v * u * u; }
  const det = suu * svv - suv * suv; if (Math.abs(det) < 1e-14) return null;
  const A = 0.5 * (suuu + suvv), B = 0.5 * (svvv + svuu);
  const uc = (A * svv - B * suv) / det, vc = (B * suu - A * suv) / det;
  const c = [uc + mx, vc + my], r = Math.sqrt(uc * uc + vc * vc + (suu + svv) / pts.length);
  let e = 0; for (const q of pts) { const d = dist(q, c) - r; e += d * d; }
  return { c, r, rms: Math.sqrt(e / pts.length) };
}
// parabola with an axis at angle th (direction it opens): fit w = a u² + b u + c in that frame
function fitParabola(pts, th) {
  const A = dir(th), U = [-A[1], A[0]];
  let s0 = 0, s1 = 0, s2 = 0, s3 = 0, s4 = 0, t0 = 0, t1 = 0, t2 = 0;
  const loc = pts.map(q => [dot(q, U), dot(q, A)]);
  for (const [u, w] of loc) { const u2 = u * u; s0++; s1 += u; s2 += u2; s3 += u2 * u; s4 += u2 * u2; t0 += w; t1 += u * w; t2 += u2 * w; }
  // normal equations, 3x3
  const M = [[s4, s3, s2], [s3, s2, s1], [s2, s1, s0]], R = [t2, t1, t0];
  const sol = solve3(M, R); if (!sol) return null;
  const [a, b, c] = sol;
  if (Math.abs(a) < 1e-9) return null;
  let e = 0; for (const [u, w] of loc) { const d = a * u * u + b * u + c - w; e += d * d; }
  const uv = -b / (2 * a), wv = c - b * b / (4 * a);
  // put it in the "opens along +A" form: flip the axis if a < 0
  let th2 = th, a2 = a, uV = uv, wV = wv;
  const V = add(mulv(U, uV), mulv(A, wV));
  if (a < 0) { th2 = th + Math.PI; a2 = -a; }
  const A2 = dir(th2), U2 = [-A2[1], A2[0]];
  const us = loc.map(([u, w]) => dot(sub(add(mulv(U, u), mulv(A, w)), V), U2));
  return { V, th: th2, a: a2, u0: us[0], u1: us[us.length - 1], rms: Math.sqrt(e / pts.length) };
}
function solve3(M, R) {
  const m = M.map((r, i) => r.concat([R[i]]));
  for (let i = 0; i < 3; i++) {
    let p = i; for (let j = i + 1; j < 3; j++) if (Math.abs(m[j][i]) > Math.abs(m[p][i])) p = j;
    if (Math.abs(m[p][i]) < 1e-14) return null;
    [m[i], m[p]] = [m[p], m[i]];
    for (let j = 0; j < 3; j++) if (j !== i) { const f = m[j][i] / m[i][i]; for (let k = i; k < 4; k++) m[j][k] -= f * m[i][k]; }
  }
  return [m[0][3] / m[0][0], m[1][3] / m[1][1], m[2][3] / m[2][2]];
}
// main axis of a point cloud
function pca(pts) {
  let mx = 0, my = 0; for (const q of pts) { mx += q[0]; my += q[1]; } mx /= pts.length; my /= pts.length;
  let xx = 0, yy = 0, xy = 0; for (const q of pts) { const u = q[0] - mx, v = q[1] - my; xx += u * u; yy += v * v; xy += u * v; }
  return { c: [mx, my], th: 0.5 * Math.atan2(2 * xy, xx - yy) };
}
const angDiff = (a, b) => { let d = (a - b) % TAU; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; return d; };

// ---------------- recognise ----------------
// pts: the raw stroke ([x, y, pressure]). Returns a model or null to leave the stroke as it was drawn.
export function recognize(pts) {
  if (pts.length < 4) return null;
  const b = bbox(pts), diag = Math.hypot(b[2] - b[0], b[3] - b[1]);
  if (diag < 0.01) return null;
  const first = P2(pts[0]), last = P2(pts[pts.length - 1]);
  const closed = dist(first, last) < diag * 0.22;
  if (!closed) return recognizeOpen(pts, diag, first, last);
  return recognizeClosed(pts, diag, b);
}
function recognizeOpen(pts, diag, first, last) {
  const s = rdp(pts, diag * 0.05);
  if (s.length === 2) return { k: 'line', a: first, b: snapFrom(first, last) };
  // a curve? try an arc and an up/down/left/right parabola, keep whichever fits best
  const P = pts.map(P2);
  const tol = diag * 0.035;
  const cands = [];
  const C = fitCircle(P);
  if (C && C.r < diag * 4) {
    let sweep = 0; for (let i = 1; i < P.length; i++) sweep += angDiff(Math.atan2(P[i][1] - C.c[1], P[i][0] - C.c[0]), Math.atan2(P[i - 1][1] - C.c[1], P[i - 1][0] - C.c[0]));
    if (Math.abs(sweep) > 0.5 && Math.abs(sweep) < TAU * 0.94) {
      const mid = P[Math.floor(P.length / 2)];
      const onC = q => add(C.c, mulv(sub(q, C.c), C.r / (dist(q, C.c) || 1)));
      cands.push({ rms: C.rms, m: { k: 'arc', a: onC(first), m: onC(mid), b: onC(last) } });
    }
  }
  for (const th of [0, RIGHT]) {
    const f = fitParabola(P, th);
    if (f && Math.abs(f.u1 - f.u0) > diag * 0.3) cands.push({ rms: f.rms * 1.08, m: { k: 'para', V: f.V, th: snapAngle(f.th, 0.01), a: f.a, u0: f.u0, u1: f.u1 } });
  }
  cands.sort((x, y) => x.rms - y.rms);
  if (cands.length && cands[0].rms < tol) return cands[0].m;
  if (s.length === 3) return { k: 'poly', v: [first, snapFrom(first, P2(s[1])), snapFrom(P2(s[1]), last)].map((q, i, v) => i === 2 ? snapFrom(v[1], last) : q), closed: false };
  return null;
}
function recognizeClosed(pts, diag, b) {
  const first = P2(pts[0]);
  const s = rdp(pts.concat([pts[0]]), diag * 0.09);
  let poly = s.slice(0, -1).map(P2);
  poly = poly.filter((q, i) => i === 0 || dist(q, poly[i - 1]) > diag * 0.08);
  if (poly.length > 2 && dist(poly[0], poly[poly.length - 1]) < diag * 0.08) poly.pop();
  const P = pts.map(P2);
  // circle / ellipse first if it's round: fit and check
  const ell = fitEllipse(P);
  const roundErr = ellErr(P, ell);
  if (poly.length >= 5 || roundErr < diag * 0.03) return ell;
  if (poly.length === 3) return { k: 'poly', v: snapPoly(poly), closed: true };
  if (poly.length === 4) {
    // a box if the corners are near right angles
    const ok = poly.every((q, i) => { const a = sub(poly[(i + 3) % 4], q), c = sub(poly[(i + 1) % 4], q); return Math.abs(dot(a, c)) / (len(a) * len(c) || 1) < 0.3; });
    if (ok) {
      const th = axisSnap(Math.atan2(poly[1][1] - poly[0][1], poly[1][0] - poly[0][0]));
      const U = dir(th), V = [-U[1], U[0]];
      let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
      for (const q of P) { const u = dot(q, U), v = dot(q, V); u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v); }
      // use the corners (not the overshoot) for the size: average the extremes a little inward
      const cu = (u0 + u1) / 2, cv = (v0 + v1) / 2;
      const c = add(mulv(U, cu), mulv(V, cv));
      return { k: 'rect', c, w: (u1 - u0), h: (v1 - v0), th: th % Math.PI };
    }
    return { k: 'poly', v: snapPoly(poly), closed: true };
  }
  return ell;
}
function fitEllipse(P) {
  const { c, th } = pca(P);
  const t = axisSnap(th);
  const U = dir(t), V = [-U[1], U[0]];
  let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
  for (const q of P) { const d = sub(q, c), u = dot(d, U), v = dot(d, V); u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v); }
  const cc = add(c, add(mulv(U, (u0 + u1) / 2), mulv(V, (v0 + v1) / 2)));
  let rx = (u1 - u0) / 2, ry = (v1 - v0) / 2;
  const circ = Math.abs(rx - ry) < Math.max(rx, ry) * 0.14;
  if (circ) rx = ry = (rx + ry) / 2;
  return { k: 'ell', c: cc, rx, ry, th: circ ? 0 : t, circ };
}
function ellErr(P, e) {
  const U = dir(e.th), V = [-U[1], U[0]]; let s = 0;
  for (const q of P) { const d = sub(q, e.c), u = dot(d, U) / (e.rx || 1e-6), v = dot(d, V) / (e.ry || 1e-6), r = Math.hypot(u, v); s += Math.abs(r - 1) * Math.min(e.rx, e.ry); }
  return s / P.length;
}
// sides that are nearly straight become straight
function snapPoly(v) {
  const out = v.map(q => q.slice());
  for (let i = 0; i < out.length; i++) {
    const p = out[i], n = out[(i + 1) % out.length], d = sub(n, p), r = len(d);
    if (r < 1e-6) continue;
    const th = Math.atan2(d[1], d[0]), s = snapAngle(th);
    if (s !== th) { if (Math.abs(Math.sin(s)) < 0.5) n[1] = p[1]; else n[0] = p[0]; }
  }
  return out;
}

// ---------------- draw ----------------
export const NAME = { line: 'Line', poly: 'Shape', rect: 'Box', ell: 'Ellipse', arc: 'Arc', para: 'Parabola' };
export function shapeName(m) {
  if (m.k === 'ell') return m.circ ? 'Circle' : 'Ellipse';
  if (m.k === 'rect') return Math.abs(m.w - m.h) < Math.max(m.w, m.h) * 0.04 ? 'Square' : 'Rectangle';
  if (m.k === 'poly') return m.closed ? (m.v.length === 3 ? 'Triangle' : 'Shape') : 'Angle';
  return NAME[m.k];
}
export function render(m, pr = 0.5) {
  const out = [];
  const P = q => out.push([q[0], q[1], pr]);
  if (m.k === 'line') { P(m.a); P(m.b); }
  else if (m.k === 'poly') { m.v.forEach(P); if (m.closed) P(m.v[0]); }
  else if (m.k === 'rect') rectCorners(m).concat([rectCorners(m)[0]]).forEach(P);
  else if (m.k === 'ell') {
    const U = dir(m.th), V = [-U[1], U[0]], n = 72;
    for (let i = 0; i <= n; i++) { const a = i / n * TAU; P(add(m.c, add(mulv(U, m.rx * Math.cos(a)), mulv(V, m.ry * Math.sin(a))))); }
  } else if (m.k === 'arc') {
    const g = arcGeom(m);
    if (!g) { P(m.a); P(m.b); }
    else { const n = Math.max(8, Math.ceil(Math.abs(g.sweep) / TAU * 72)); for (let i = 0; i <= n; i++) P(add(g.c, mulv(dir(g.a0 + g.sweep * i / n), g.r))); }
  } else if (m.k === 'para') {
    const n = 48; for (let i = 0; i <= n; i++) P(paraAt(m, m.u0 + (m.u1 - m.u0) * i / n));
  }
  return out;
}
function rectCorners(m) {
  const U = dir(m.th), V = [-U[1], U[0]], hu = mulv(U, m.w / 2), hv = mulv(V, m.h / 2);
  return [sub(sub(m.c, hu), hv), sub(add(m.c, hu), hv), add(add(m.c, hu), hv), add(sub(m.c, hu), hv)];
}
// circle through a, m, b and the sweep from a to b passing m
function arcGeom(m) {
  const [ax, ay] = m.a, [bx, by] = m.m, [cx, cy] = m.b;
  const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
  if (Math.abs(d) < 1e-12) return null;
  const a2 = ax * ax + ay * ay, b2 = bx * bx + by * by, c2 = cx * cx + cy * cy;
  const ux = (a2 * (by - cy) + b2 * (cy - ay) + c2 * (ay - by)) / d, uy = (a2 * (cx - bx) + b2 * (ax - cx) + c2 * (bx - ax)) / d;
  const c = [ux, uy], r = dist(c, m.a);
  if (r > 50) return null;
  const A = Math.atan2(ay - uy, ax - ux), M = Math.atan2(by - uy, bx - ux), B = Math.atan2(cy - uy, cx - ux);
  const ccw = (x) => ((x % TAU) + TAU) % TAU;
  let sweep = ccw(B - A); if (ccw(M - A) > sweep) sweep -= TAU;
  return { c, r, a0: A, sweep };
}
function paraAt(m, u) { const A = dir(m.th), U = [-A[1], A[0]]; return add(m.V, add(mulv(U, u), mulv(A, m.a * u * u))); }

// ---------------- handles ----------------
// [{id, p}] the points you can grab
export function handles(m) {
  if (m.k === 'line') return [{ id: 'a', p: m.a }, { id: 'b', p: m.b }];
  if (m.k === 'poly') return m.v.map((p, i) => ({ id: 'v' + i, p }));
  if (m.k === 'rect') {
    const cs = rectCorners(m), U = dir(m.th), V = [-U[1], U[0]];
    return cs.map((p, i) => ({ id: 'c' + i, p })).concat([{ id: 'rot', p: sub(m.c, mulv(V, m.h / 2 + 0.03)), rot: true }, { id: 'mv', p: m.c, move: true }]);
  }
  if (m.k === 'ell') {
    const U = dir(m.th), V = [-U[1], U[0]];
    if (m.circ) return [{ id: 'r', p: add(m.c, mulv(U, m.rx)) }, { id: 'mv', p: m.c, move: true }];
    return [{ id: 'rx', p: add(m.c, mulv(U, m.rx)) }, { id: 'ry', p: add(m.c, mulv(V, m.ry)) }, { id: 'mv', p: m.c, move: true }];
  }
  if (m.k === 'arc') return [{ id: 'a', p: m.a }, { id: 'm', p: m.m }, { id: 'b', p: m.b }];
  if (m.k === 'para') return [{ id: 's', p: paraAt(m, m.u0) }, { id: 'v', p: m.V }, { id: 'e', p: paraAt(m, m.u1) }];
  return [];
}
// the shape with handle `id` dragged to p
export function dragHandle(m, id, p) {
  m = clone(m);
  if (m.k === 'line') { if (id === 'a') m.a = snapFrom(m.b, p); else m.b = snapFrom(m.a, p); return m; }
  if (m.k === 'poly') {
    const i = +id.slice(1), n = m.v.length; let q = p.slice();
    const nb = []; if (m.closed || i > 0) nb.push(m.v[(i - 1 + n) % n]); if (m.closed || i < n - 1) nb.push(m.v[(i + 1) % n]);
    for (const o of nb) { const d = sub(q, o), r = len(d); if (r < 1e-6) continue; const th = Math.atan2(d[1], d[0]), s = snapAngle(th); if (s !== th) { if (Math.abs(Math.sin(s)) < 0.5) q[1] = o[1]; else q[0] = o[0]; } }
    m.v[i] = q; return m;
  }
  if (m.k === 'rect') {
    if (id === 'mv') { m.c = p.slice(); return m; }
    if (id === 'rot') { const d = sub(p, m.c); m.th = snapAngle(Math.atan2(d[1], d[0]) + RIGHT); return m; }
    const i = +id.slice(1), cs = rectCorners(m), opp = cs[(i + 2) % 4], U = dir(m.th), V = [-U[1], U[0]];
    const d = sub(p, opp), du = dot(d, U), dv = dot(d, V);
    m.w = Math.max(0.004, Math.abs(du)); m.h = Math.max(0.004, Math.abs(dv));
    m.c = add(opp, add(mulv(U, du / 2), mulv(V, dv / 2)));
    return m;
  }
  if (m.k === 'ell') {
    if (id === 'mv') { m.c = p.slice(); return m; }
    const d = sub(p, m.c);
    if (id === 'r') { m.rx = m.ry = Math.max(0.003, len(d)); return m; }
    if (id === 'rx') { m.rx = Math.max(0.003, len(d)); m.th = snapAngle(Math.atan2(d[1], d[0])); }
    if (id === 'ry') { const V = [-Math.sin(m.th), Math.cos(m.th)]; m.ry = Math.max(0.003, Math.abs(dot(d, V))); }
    if (Math.abs(m.rx - m.ry) < Math.max(m.rx, m.ry) * 0.03) { m.rx = m.ry = (m.rx + m.ry) / 2; }
    return m;
  }
  if (m.k === 'arc') { m[id] = p.slice(); return m; }
  if (m.k === 'para') {
    if (id === 'v') { m.V = p.slice(); return m; }
    const A = dir(m.th), U = [-A[1], A[0]], d = sub(p, m.V), u = dot(d, U), w = dot(d, A);
    if (Math.abs(u) > 0.003 && w > 0) m.a = w / (u * u);
    if (id === 's') m.u0 = u; else m.u1 = u;
    return m;
  }
  return m;
}
// pen still down after the shape snapped: moving it from p0 to p adjusts the shape
export function holdDrag(m0, p0, p) {
  if (m0.k === 'line') return dragHandle(m0, 'b', p);
  if (m0.k === 'poly' && !m0.closed) return dragHandle(m0, 'v' + (m0.v.length - 1), p);
  if (m0.k === 'rect') {
    const hs = handles(m0).filter(h => h.id[0] === 'c'); let best = hs[0];
    for (const h of hs) if (dist(h.p, p0) < dist(best.p, p0)) best = h;
    return dragHandle(m0, best.id, add(best.p, sub(p, p0)));
  }
  if (m0.k === 'ell') {
    const m = clone(m0), U = dir(m.th), V = [-U[1], U[0]], d0 = sub(p0, m.c), d = sub(p, m.c);
    if (m.circ) { const r0 = len(d0) || m.rx; m.rx = m.ry = Math.max(0.003, m0.rx * len(d) / r0); return m; }
    const u0 = dot(d0, U), v0 = dot(d0, V);
    if (Math.abs(u0) > m0.rx * 0.25) m.rx = Math.max(0.003, m0.rx * Math.abs(dot(d, U) / u0));
    if (Math.abs(v0) > m0.ry * 0.25) m.ry = Math.max(0.003, m0.ry * Math.abs(dot(d, V) / v0));
    return m;
  }
  if (m0.k === 'para') return dragHandle(m0, 'e', add(paraAt(m0, m0.u1), sub(p, p0)));
  // arc and closed polygons: turn and resize around the start (arc) or the middle (polygon), like a pinch
  const piv = m0.k === 'arc' ? m0.a : centroid(m0.v);
  const a = sub(p0, piv), b = sub(p, piv), la = len(a);
  if (la < 1e-4) return m0;
  let rot = Math.atan2(b[1], b[0]) - Math.atan2(a[1], a[0]);
  const k = len(b) / la;
  rot = snapAngle(rot, 5 * Math.PI / 180);   // easy to keep it straight
  const f = q => { const d = sub(q, piv), c = Math.cos(rot), s = Math.sin(rot); return add(piv, mulv([d[0] * c - d[1] * s, d[0] * s + d[1] * c], k)); };
  const m = clone(m0);
  if (m.k === 'arc') { m.m = f(m.m); m.b = f(m.b); } else m.v = m.v.map(f);
  return m;
}
const centroid = v => { let x = 0, y = 0; for (const q of v) { x += q[0]; y += q[1]; } return [x / v.length, y / v.length]; };
export function clone(m) { return JSON.parse(JSON.stringify(m)); }

// ---------------- moving between world and a region's own units ----------------
// f maps a point; s is how much lengths scale (uniform)
export function mapModel(m, f, s) {
  m = clone(m);
  if (m.k === 'line') { m.a = f(m.a); m.b = f(m.b); }
  else if (m.k === 'poly') m.v = m.v.map(f);
  else if (m.k === 'rect') { m.c = f(m.c); m.w *= s; m.h *= s; }
  else if (m.k === 'ell') { m.c = f(m.c); m.rx *= s; m.ry *= s; }
  else if (m.k === 'arc') { m.a = f(m.a); m.m = f(m.m); m.b = f(m.b); }
  else if (m.k === 'para') { m.V = f(m.V); m.a /= s; m.u0 *= s; m.u1 *= s; }
  return m;
}
// rounded for saving
export function packModel(m) {
  const r = v => Array.isArray(v) ? v.map(r) : typeof v === 'number' ? Math.round(v * 1e6) / 1e6 : v;
  const o = {}; for (const k in m) o[k] = r(m[k]); return o;
}
