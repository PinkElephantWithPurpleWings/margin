// Geometry + point encoding.

// ---- compact point encoding (SPEC §8, with finer resolution) ----
// x, y are normalized to page width; stored ×20000 (≈0.04 px on an 800 px page),
// pressure ×100, delta-encoded, comma-joined.
const SC = 20000, PS = 100;
export function packPts(pts) {
  const a = []; let px = 0, py = 0, pp = 0; const n = pts.length;
  for (let i = 0; i < n; i++) {
    const q = pts[i];
    const x = Math.round(q[0] * SC), y = Math.round(q[1] * SC), p = Math.round((q[2] == null ? 0.5 : q[2]) * PS);
    if (i > 0 && i < n - 1 && x === px && y === py) continue;
    a.push(x - px, y - py, p - pp); px = x; py = y; pp = p;
  }
  return a.join(',');
}
export function unpackPts(str) {
  const out = [];
  if (!str) return out;
  const a = str.split(','); let x = 0, y = 0, p = 0;
  for (let i = 0; i + 2 < a.length; i += 3) {
    x += +a[i]; y += +a[i + 1]; p += +a[i + 2];
    out.push([x / SC, y / SC, p / PS]);
  }
  return out;
}

// ---- affine matrices [a,b,c,d,e,f]: x' = a x + c y + e, y' = b x + d y + f ----
export const I = [1, 0, 0, 1, 0, 0];
export function mul(m, n) { // m ∘ n (apply n first, then m)
  return [
    m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}
export function translate(dx, dy) { return [1, 0, 0, 1, dx, dy]; }
export function scaleAbout(sx, sy, cx, cy) { return [sx, 0, 0, sy, cx - sx * cx, cy - sy * cy]; }
export function apply(m, x, y) { return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]; }
export function isIdentity(m) { return !m || (m[0] === 1 && m[1] === 0 && m[2] === 0 && m[3] === 1 && m[4] === 0 && m[5] === 0); }
export function mscale(m) { return m ? Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) : 1; }
export function roundM(m) { return m.map(v => Math.round(v * 1e6) / 1e6); }

// ---- hit testing ----
export function inPoly(x, y, P) {
  let c = false;
  for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
    const a = P[i], b = P[j];
    if (((a[1] > y) !== (b[1] > y)) && (x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0])) c = !c;
  }
  return c;
}
export function dseg(px, py, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy;
  let t = L ? ((px - a[0]) * dx + (py - a[1]) * dy) / L : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - a[0] - t * dx, py - a[1] - t * dy);
}
export function bboxOf(pts) {
  const b = [1e9, 1e9, -1e9, -1e9];
  for (const q of pts) { if (q[0] < b[0]) b[0] = q[0]; if (q[1] < b[1]) b[1] = q[1]; if (q[0] > b[2]) b[2] = q[0]; if (q[1] > b[3]) b[3] = q[1]; }
  return b;
}
export function unionBox(a, b) {
  if (!a) return b ? b.slice() : null; if (!b) return a.slice();
  return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
}
export function boxHit(b, x, y, pad = 0) { return x > b[0] - pad && x < b[2] + pad && y > b[1] - pad && y < b[3] + pad; }
export function boxesOverlap(a, b) { return a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1]; }

// ---- Ramer–Douglas–Peucker simplification ----
export function rdp(pts, eps) {
  if (pts.length < 3) return pts.slice();
  let dmax = 0, idx = 0; const a = pts[0], b = pts[pts.length - 1];
  for (let i = 1; i < pts.length - 1; i++) { const d = dseg(pts[i][0], pts[i][1], a, b); if (d > dmax) { dmax = d; idx = i; } }
  if (dmax > eps) {
    const l = rdp(pts.slice(0, idx + 1), eps), r = rdp(pts.slice(idx), eps);
    return l.slice(0, -1).concat(r);
  }
  return [a, b];
}

// ---- shape recognition for "draw and hold" (GoodNotes / Notability style) ----
// Returns {kind, pts} with a cleaned-up point list, or null to keep the stroke as drawn.
export function recognizeShape(pts) {
  if (pts.length < 4) return null;
  const b = bboxOf(pts), w = b[2] - b[0], hgt = b[3] - b[1], diag = Math.hypot(w, hgt);
  if (diag < 0.01) return null;
  const first = pts[0], last = pts[pts.length - 1];
  const closed = Math.hypot(first[0] - last[0], first[1] - last[1]) < diag * 0.22;
  const pr = avgP(pts);
  if (!closed) {
    const s = rdp(pts, diag * 0.06);
    if (s.length === 2) return { kind: 'Line', pts: [[first[0], first[1], pr], [last[0], last[1], pr]] };
    if (s.length === 3) {
      // arrow-ish / angle: keep as a clean two-segment polyline
      return { kind: 'Angle', pts: s.map(q => [q[0], q[1], pr]) };
    }
    return null;
  }
  // closed shape: count corners
  const s = rdp(pts.concat([first]), diag * 0.09);
  let poly = s.slice(0, -1);
  // merge near-duplicate vertices
  poly = poly.filter((q, i) => i === 0 || Math.hypot(q[0] - poly[i - 1][0], q[1] - poly[i - 1][1]) > diag * 0.08);
  if (poly.length === 3) {
    const t = poly.concat([poly[0]]);
    return { kind: 'Triangle', pts: t.map(q => [q[0], q[1], pr]) };
  }
  if (poly.length === 4) {
    // rectangle (axis-aligned if the sides are close to horizontal/vertical)
    const axis = poly.every((q, i) => { const n = poly[(i + 1) % 4]; const a = Math.abs(Math.atan2(n[1] - q[1], n[0] - q[0])) % (Math.PI / 2); return a < 0.3 || a > Math.PI / 2 - 0.3; });
    if (axis) {
      const r = [[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]], [b[0], b[1]]];
      return { kind: 'Rectangle', pts: r.map(q => [q[0], q[1], pr]) };
    }
    return { kind: 'Shape', pts: poly.concat([poly[0]]).map(q => [q[0], q[1], pr]) };
  }
  // ellipse fitted to the bounding box
  const cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2, rx = w / 2, ry = hgt / 2, out = [];
  const n = 64;
  for (let i = 0; i <= n; i++) { const a = (i / n) * Math.PI * 2; out.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a), pr]); }
  return { kind: Math.abs(rx - ry) < Math.max(rx, ry) * 0.12 ? 'Circle' : 'Ellipse', pts: out };
}
function avgP(pts) { let s = 0; for (const q of pts) s += q[2] == null ? 0.5 : q[2]; return Math.round((s / pts.length) * 100) / 100; }
