// Star detection and star-pattern registration.
import { quickselect } from './image';
import type { Mat } from './kernels';

export interface Star { x: number; y: number; flux: number; fwhm: number; peak: number; /** elongation 0..1 */ ecc: number; /** orientation of the long axis, radians */ theta: number }
export interface StarField { stars: Star[]; background: number; noise: number }

/** Detects stars on a linear luminance plane. Coordinates are sub-pixel centroids in plane pixels. */
export function detectStars(lum: Float32Array, w: number, h: number, opts: { sigma?: number; max?: number } = {}): StarField {
  const kSigma = opts.sigma ?? 5, maxStars = opts.max ?? 300; const cell = 64;
  const gw = Math.max(1, Math.ceil(w / cell)), gh = Math.max(1, Math.ceil(h / cell)); const bg = new Float32Array(gw * gh), sg = new Float32Array(gw * gh);
  const samp = new Float32Array(100);
  for (let gy = 0; gy < gh; gy++) for (let gx = 0; gx < gw; gx++) {
    const x0 = gx * cell, y0 = gy * cell, cw = Math.min(cell, w - x0), ch = Math.min(cell, h - y0); let n = 0;
    const sx = Math.max(1, Math.floor(cw / 10)), sy = Math.max(1, Math.floor(ch / 10));
    for (let y = y0; y < y0 + ch && n < 100; y += sy) for (let x = x0; x < x0 + cw && n < 100; x += sx) samp[n++] = lum[y * w + x];
    const med = quickselect(samp, n >> 1, n); for (let i = 0; i < n; i++) samp[i] = Math.abs(samp[i] - med);
    bg[gy * gw + gx] = med; sg[gy * gw + gx] = quickselect(samp, n >> 1, n) * 1.4826;
  }
  // Median of the cell statistics guards against cells dominated by a bright object.
  const all = Float32Array.from(sg); const sgMed = quickselect(all, all.length >> 1); const bgAll = Float32Array.from(bg); const bgMed = quickselect(bgAll, bgAll.length >> 1);
  for (let i = 0; i < sg.length; i++) sg[i] = Math.max(sg[i], sgMed * 0.5, 1e-5);
  const stars: Star[] = []; const R = 4;
  for (let y = R + 1; y < h - R - 1; y++) {
    const gy = Math.min(gh - 1, (y / cell) | 0) * gw;
    for (let x = R + 1; x < w - R - 1; x++) {
      const i = y * w + x, v = lum[i]; const g = gy + Math.min(gw - 1, (x / cell) | 0); const b = bg[g], s = sg[g];
      if (v <= b + kSigma * s) continue;
      // local maximum over 5x5 (strict on earlier pixels so plateaus yield one candidate)
      let isMax = true;
      for (let dy = -2; dy <= 2 && isMax; dy++) for (let dx = -2; dx <= 2; dx++) { if (!dx && !dy) continue; const u = lum[i + dy * w + dx]; if (u > v || (u === v && (dy < 0 || (dy === 0 && dx < 0)))) { isMax = false; break; } }
      if (!isMax) continue;
      let sum = 0, sxv = 0, syv = 0, above = 0; const lim = b + 3 * s;
      for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) { const u = lum[i + dy * w + dx]; const d = u - b; if (d <= 0) continue; sum += d; sxv += d * dx; syv += d * dy; if (u > lim && dx >= -1 && dx <= 1 && dy >= -1 && dy <= 1) above++; }
      if (sum <= 0 || above < 3) continue; // single hot pixels have no neighbours above the noise
      const cx = sxv / sum, cy = syv / sum; if (Math.abs(cx) > 1.5 || Math.abs(cy) > 1.5) continue;
      let mxx = 0, myy = 0, mxy = 0;
      for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) { const d = lum[i + dy * w + dx] - b; if (d <= 0) continue; const ex = dx - cx, ey = dy - cy; mxx += d * ex * ex; myy += d * ey * ey; mxy += d * ex * ey; }
      mxx /= sum; myy /= sum; mxy /= sum;
      const tr = mxx + myy, det = mxx * myy - mxy * mxy; const disc = Math.sqrt(Math.max(0, (tr * tr) / 4 - det)); const l1 = tr / 2 + disc, l2 = Math.max(1e-6, tr / 2 - disc);
      if (l1 / l2 > 6.25) continue; // elongated: trail or line, not a star
      const fwhm = 2.3548 * Math.sqrt(Math.max(1e-6, tr / 2)); if (fwhm < 0.8) continue;
      stars.push({ x: x + cx, y: y + cy, flux: sum, fwhm, peak: v - b, ecc: Math.sqrt(Math.max(0, 1 - l2 / l1)), theta: 0.5 * Math.atan2(2 * mxy, mxx - myy) });
    }
  }
  stars.sort((p, q) => q.flux - p.flux); if (stars.length > maxStars) stars.length = maxStars;
  return { stars, background: bgMed, noise: sgMed };
}

type P = { x: number; y: number };

export function fitSimilarity(src: P[], dst: P[]): Mat {
  const n = src.length; let sx = 0, sy = 0, dx = 0, dy = 0;
  for (let i = 0; i < n; i++) { sx += src[i].x; sy += src[i].y; dx += dst[i].x; dy += dst[i].y; }
  sx /= n; sy /= n; dx /= n; dy /= n; let a = 0, b = 0, d = 0;
  for (let i = 0; i < n; i++) { const px = src[i].x - sx, py = src[i].y - sy, qx = dst[i].x - dx, qy = dst[i].y - dy; a += px * qx + py * qy; b += px * qy - py * qx; d += px * px + py * py; }
  a /= d; b /= d;
  return [a, -b, dx - (a * sx - b * sy), b, a, dy - (b * sx + a * sy)];
}

function solve3(A: number[][], b: number[]): number[] | null {
  const M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < 3; c++) {
    let p = c; for (let r = c + 1; r < 3; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-12) return null; [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < 3; r++) { if (r === c) continue; const f = M[r][c] / M[c][c]; for (let k = c; k < 4; k++) M[r][k] -= f * M[c][k]; }
  }
  return [M[0][3] / M[0][0], M[1][3] / M[1][1], M[2][3] / M[2][2]];
}

export function fitAffine(src: P[], dst: P[]): Mat | null {
  const A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], bx = [0, 0, 0], by = [0, 0, 0];
  for (let i = 0; i < src.length; i++) { const v = [src[i].x, src[i].y, 1];
    for (let r = 0; r < 3; r++) { for (let c = 0; c < 3; c++) A[r][c] += v[r] * v[c]; bx[r] += v[r] * dst[i].x; by[r] += v[r] * dst[i].y; } }
  const X = solve3(A, bx), Y = solve3(A, by); return X && Y ? [X[0], X[1], X[2], Y[0], Y[1], Y[2]] : null;
}

export const applyMat = (m: Mat, x: number, y: number): [number, number] => [m[0] * x + m[1] * y + m[2], m[3] * x + m[4] * y + m[5]];
/** Composition: result(p) = a(b(p)). */
export const composeMat = (a: Mat, b: Mat): Mat => [a[0] * b[0] + a[1] * b[3], a[0] * b[1] + a[1] * b[4], a[0] * b[2] + a[1] * b[5] + a[2], a[3] * b[0] + a[4] * b[3], a[3] * b[1] + a[4] * b[4], a[3] * b[2] + a[4] * b[5] + a[5]];
export const IDENTITY: Mat = [1, 0, 0, 0, 1, 0];

interface Tri { r1: number; r2: number; v: [number, number, number] }
function triangles(s: P[], nBright: number): Tri[] {
  const n = Math.min(nBright, s.length); const out: Tri[] = []; const seen = new Set<number>();
  for (let i = 0; i < n; i++) {
    const near: { j: number; d: number }[] = [];
    for (let j = 0; j < n; j++) if (j !== i) near.push({ j, d: (s[i].x - s[j].x) ** 2 + (s[i].y - s[j].y) ** 2 });
    near.sort((p, q) => p.d - q.d); const nb = near.slice(0, 6).map((q) => q.j);
    for (let a = 0; a < nb.length; a++) for (let b = a + 1; b < nb.length; b++) {
      const ids = [i, nb[a], nb[b]].sort((p, q) => p - q); const key = (ids[0] * 4096 + ids[1]) * 4096 + ids[2]; if (seen.has(key)) continue; seen.add(key);
      const d = (p: number, q: number) => Math.hypot(s[p].x - s[q].x, s[p].y - s[q].y);
      // each vertex paired with the length of its opposite side, sorted by that length
      const vs = [{ v: ids[0], o: d(ids[1], ids[2]) }, { v: ids[1], o: d(ids[0], ids[2]) }, { v: ids[2], o: d(ids[0], ids[1]) }].sort((p, q) => p.o - q.o);
      const [sh, mid, lg] = [vs[0].o, vs[1].o, vs[2].o]; if (lg < 8 || sh / mid > 0.94 || mid / lg > 0.94 || sh / lg < 0.12) continue; // ambiguous or degenerate shapes
      out.push({ r1: mid / lg, r2: sh / lg, v: [vs[0].v, vs[1].v, vs[2].v] });
    }
  }
  return out;
}

export interface Registration { m: Mat; inliers: number; rms: number; scale: number; pairs: [number, number][] }

function collectInliers(m: Mat, ref: P[], tgt: P[], tol: number): [number, number][] {
  const pairs: [number, number][] = []; const used = new Uint8Array(tgt.length); const t2 = tol * tol;
  for (let i = 0; i < ref.length; i++) {
    const [x, y] = applyMat(m, ref[i].x, ref[i].y); let best = -1, bd = t2;
    for (let j = 0; j < tgt.length; j++) { if (used[j]) continue; const d = (tgt[j].x - x) ** 2 + (tgt[j].y - y) ** 2; if (d < bd) { bd = d; best = j; } }
    if (best >= 0) { used[best] = 1; pairs.push([i, best]); }
  }
  return pairs;
}

/**
 * Finds the transform mapping reference coordinates to target coordinates from two star lists
 * (triangle similarity matching, hypothesis verification, then a least-squares fit on all inliers).
 */
export function registerStars(ref: Star[], tgt: Star[], opts: { model?: 'similarity' | 'affine'; tol?: number } = {}): Registration | null {
  const tol = opts.tol ?? 2.5; if (ref.length < 5 || tgt.length < 5) return null;
  const ta = triangles(ref, 45), tb = triangles(tgt, 45); if (!ta.length || !tb.length) return null;
  const cands: { a: Tri; b: Tri; d: number }[] = [];
  for (const b of tb) for (const a of ta) { const d = Math.abs(a.r1 - b.r1) + Math.abs(a.r2 - b.r2); if (d < 0.02) cands.push({ a, b, d }); }
  cands.sort((p, q) => p.d - q.d);
  const refTop = ref.slice(0, 120), tgtTop = tgt.slice(0, 160); const want = Math.max(8, Math.floor(0.5 * Math.min(refTop.length, tgtTop.length)));
  let best: [number, number][] = [], bestM: Mat | null = null;
  for (let i = 0; i < Math.min(cands.length, 600); i++) {
    const { a, b } = cands[i]; const m = fitSimilarity(a.v.map((v) => ref[v]), b.v.map((v) => tgt[v]));
    const sc = Math.hypot(m[0], m[3]); if (sc < 0.5 || sc > 2) continue;
    const pairs = collectInliers(m, refTop, tgtTop, tol * 1.5);
    if (pairs.length > best.length) { best = pairs; bestM = m; if (pairs.length >= want) break; }
  }
  if (!bestM || best.length < 5) return null;
  let m = bestM, pairs = best;
  for (let it = 0; it < 3; it++) {
    const s = pairs.map(([i]) => ref[i]), d = pairs.map(([, j]) => tgt[j]);
    const fit = opts.model === 'affine' && pairs.length >= 8 ? fitAffine(s, d) : fitSimilarity(s, d); if (!fit) break; m = fit;
    pairs = collectInliers(m, ref, tgt, tol); if (pairs.length < 5) return null;
  }
  let e = 0; for (const [i, j] of pairs) { const [x, y] = applyMat(m, ref[i].x, ref[i].y); e += (tgt[j].x - x) ** 2 + (tgt[j].y - y) ** 2; }
  return { m, inliers: pairs.length, rms: Math.sqrt(e / pairs.length), scale: Math.hypot(m[0], m[3]), pairs };
}
