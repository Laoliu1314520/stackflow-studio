// Airplane / satellite trail detection for star-trail sequences, and mask rasterisation.
// Works on small max-pooled luminance proxies: a trail that exists in one frame but not in its
// neighbours, and that forms a long straight line, is an artifact. Stars move only slightly per frame.
import { maxFilterPlane, robustStats, blurPlane } from './image';

export interface Streak { x0: number; y0: number; x1: number; y1: number; width: number; strength: number; kind: 'airplane' | 'satellite'; segments: number }

interface Comp { n: number; cx: number; cy: number; ang: number; tmin: number; tmax: number; wid: number; rms: number; sum: number }

/** PCA line statistics of a set of pixels. */
function lineStats(xs: ArrayLike<number>, ys: ArrayLike<number>, n: number, sum: number): Comp {
  let cx = 0, cy = 0; for (let k = 0; k < n; k++) { cx += xs[k]; cy += ys[k]; } cx /= n; cy /= n;
  let mxx = 0, myy = 0, mxy = 0; for (let k = 0; k < n; k++) { const ex = xs[k] - cx, ey = ys[k] - cy; mxx += ex * ex; myy += ey * ey; mxy += ex * ey; }
  mxx /= n; myy /= n; mxy /= n; const ang = 0.5 * Math.atan2(2 * mxy, mxx - myy); const ca = Math.cos(ang), sa = Math.sin(ang);
  let tmin = Infinity, tmax = -Infinity, smin = Infinity, smax = -Infinity, ss = 0;
  for (let k = 0; k < n; k++) { const ex = xs[k] - cx, ey = ys[k] - cy; const t = ex * ca + ey * sa, u = -ex * sa + ey * ca; if (t < tmin) tmin = t; if (t > tmax) tmax = t; if (u < smin) smin = u; if (u > smax) smax = u; ss += u * u; }
  return { n, cx, cy, ang, tmin, tmax, wid: smax - smin + 1, rms: Math.sqrt(ss / n), sum };
}
const lineLike = (c: Comp): boolean => { const L = c.tmax - c.tmin + 1; return L / Math.max(1, c.wid - 2) >= 2.2 && c.rms <= Math.max(2.6, 0.03 * L); };

/**
 * A connected shape that is not one line may be several trails touching (two satellites crossing, a trail running into another).
 * Pulls straight lines out of it one at a time: the line through two of its pixels that passes through the most pixels wins, its pixels are
 * removed, and the search repeats. A chord through a solid patch (cloud, glow) is refused: a trail has almost nothing beside it.
 * Deterministic: the pixel pairs come from a fixed sequence.
 */
function splitLines(xs: number[], ys: number[], w: number, val: Float32Array | undefined, minLen: number): Comp[] {
  let px = Int32Array.from(xs), py = Int32Array.from(ys); const out: Comp[] = []; let seed = (px.length * 2654435761) >>> 0;
  const rnd = (m: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return Math.floor((seed / 4294967296) * m); };
  for (let round = 0; round < 4 && px.length >= minLen; round++) {
    const n = px.length; let best = 0, bx = 0, by = 0, bux = 1, buy = 0;
    for (let it = 0; it < 220; it++) {
      const a = rnd(n), b = rnd(n); const dx = px[b] - px[a], dy = py[b] - py[a]; const len = Math.hypot(dx, dy); if (len < minLen * 0.6) continue;
      const ux = dx / len, uy = dy / len, ax = px[a], ay = py[a]; let cnt = 0; for (let k = 0; k < n; k++) { const d = (px[k] - ax) * uy - (py[k] - ay) * ux; if (d < 1.6 && d > -1.6) cnt++; }
      if (cnt > best) { best = cnt; bx = ax; by = ay; bux = ux; buy = uy; }
    }
    if (best < minLen) break;
    const ix: number[] = [], iy: number[] = [], kx: number[] = [], ky: number[] = []; let wide = 0, sum = 0;
    for (let k = 0; k < n; k++) { const d = Math.abs((px[k] - bx) * buy - (py[k] - by) * bux); if (d <= 2) { ix.push(px[k]); iy.push(py[k]); if (val) sum += val[py[k] * w + px[k]]; } if (d <= 7) wide++; if (d > 3) { kx.push(px[k]); ky.push(py[k]); } }
    px = Int32Array.from(kx); py = Int32Array.from(ky);
    if (ix.length < wide * 0.55) continue;
    const c = lineStats(ix, iy, ix.length, sum); if (lineLike(c)) out.push(c);
  }
  return out;
}

/** True when two of the lines cross or meet away from the ends of at least one of them: two trails, not the chords of one curved trail. */
function crossing(parts: Comp[]): boolean {
  for (let i = 0; i < parts.length; i++) for (let j = i + 1; j < parts.length; j++) { const a = parts[i], b = parts[j];
    const ax = Math.cos(a.ang), ay = Math.sin(a.ang), bx = Math.cos(b.ang), by = Math.sin(b.ang); const det = ax * by - ay * bx; if (Math.abs(det) < 0.12) continue;
    const ex = b.cx - a.cx, ey = b.cy - a.cy; const t = (ex * by - ey * bx) / det, u = (ex * ay - ey * ax) / det;
    const fa = (t - a.tmin) / Math.max(1, a.tmax - a.tmin), fb = (u - b.tmin) / Math.max(1, b.tmax - b.tmin);
    if (fa < -0.02 || fa > 1.02 || fb < -0.02 || fb > 1.02) continue;
    if ((fa > 0.08 && fa < 0.92) || (fb > 0.08 && fb < 0.92)) return true; }
  return false;
}

/** 8-connected components of a binary plane with PCA line statistics (optionally weighted by `val`). With `split` > 0, shapes that are not one clean line are searched for crossing lines at least that long. */
function components(bin: Uint8Array, w: number, h: number, minPix: number, val?: Float32Array, split = 0): Comp[] {
  const out: Comp[] = []; const stack = new Int32Array(w * h); const xs: number[] = [], ys: number[] = [];
  for (let s = 0; s < w * h; s++) {
    if (bin[s] !== 1) continue;
    let sp = 0; stack[sp++] = s; bin[s] = 2; xs.length = 0; ys.length = 0; let sum = 0;
    while (sp > 0) {
      const i = stack[--sp]; const x = i % w, y = (i / w) | 0; xs.push(x); ys.push(y); if (val) sum += val[i];
      for (let dy = -1; dy <= 1; dy++) { const yy = y + dy; if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx++) { const xx = x + dx; if (xx < 0 || xx >= w) continue; const j = yy * w + xx; if (bin[j] === 1) { bin[j] = 2; stack[sp++] = j; } } }
    }
    const n = xs.length; if (n < minPix) continue;
    const c = lineStats(xs, ys, n, sum);
    if (split > 0 && n >= split && n <= 40000 && c.tmax - c.tmin + 1 >= split && (!lineLike(c) || (c.wid > 8 && c.rms > 2.6))) { const parts = splitLines(xs, ys, w, val, split); if (crossing(parts)) { for (const q of parts) out.push(q); continue; } }
    out.push(c);
  }
  return out;
}

/** Typical length (proxy px) of a star's trail segment within one frame, used to size the neighbour tolerance. */
export function starSegmentLength(cur: Float32Array, w: number, h: number): number {
  const st = robustStats(cur); const thr = st.median + Math.max(8 * st.sigma, 0.01); const bin = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) bin[i] = cur[i] > thr ? 1 : 0;
  const comps = components(bin, w, h, 2).filter((c) => c.n < 400); if (comps.length < 5) return 3;
  const lens = Float32Array.from(comps.map((c) => c.tmax - c.tmin + 1)).sort(); return Math.max(2, lens[Math.floor(lens.length * 0.6)]);
}

export function detectStreaks(cur: Float32Array, prev: Float32Array | null, next: Float32Array | null, w: number, h: number,
  opts: { sigma: number; minLength: number; segment?: number }): Streak[] {
  if (!prev && !next) return [];
  const seg = opts.segment ?? starSegmentLength(cur, w, h); const r = Math.min(12, Math.ceil(seg / 2) + 1);
  const dp = prev ? maxFilterPlane(prev, w, h, r) : null, dn = next ? maxFilterPlane(next, w, h, r) : null;
  // Real skies change between exposures: drifting cloud, haze, moonrise, a lit foreground. Those changes are broad; a trail is a few pixels
  // wide. The broad change is measured on the plain (undilated) neighbours, where the stars cancel out, and taken off the difference.
  const change = new Float32Array(w * h); for (let i = 0; i < w * h; i++) change[i] = cur[i] - (prev && next ? (prev[i] + next[i]) / 2 : prev ? prev[i] : next![i]);
  const broad = blurPlane(change, w, h, 9);
  const diff = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) { const nb = dp && dn ? Math.max(dp[i], dn[i]) : dp ? dp[i] : dn![i]; diff[i] = cur[i] - nb - broad[i]; }
  const st = robustStats(diff); const sigma = Math.max(st.sigma, 1e-4); const thr = Math.max(opts.sigma * sigma, 0.004);
  const raw = new Uint8Array(w * h); let on = 0; for (let i = 0; i < w * h; i++) if (diff[i] > thr) { raw[i] = 1; on++; }
  if (on < 6 || on > w * h * 0.2) return []; // nothing, or a global brightness change (clouds, dawn) rather than trails
  return findLines(raw, diff, w, h, Math.max(opts.minLength, seg * 3 + 8), sigma);
}

/** Straight-line finder on a binary plane: closes small gaps, extracts line-like components and merges collinear pieces. */
export function findLines(raw: Uint8Array, diff: Float32Array, w: number, h: number, minLen: number, sigma: number): Streak[] {
  // Close one-pixel gaps so the dashes of a blinking light join into pieces.
  const bin = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { if (!raw[y * w + x]) continue;
    for (let dy = -1; dy <= 1; dy++) { const yy = y + dy; if (yy < 0 || yy >= h) continue; for (let dx = -1; dx <= 1; dx++) { const xx = x + dx; if (xx >= 0 && xx < w) bin[yy * w + xx] = 1; } } }
  const cand = components(bin, w, h, 5, diff, Math.max(12, minLen)).filter((c) => c.tmax - c.tmin + 1 >= Math.max(6, minLen * 0.2) && lineLike(c))
    .sort((a, b) => (b.tmax - b.tmin) - (a.tmax - a.tmin));
  const used = new Uint8Array(cand.length); const out: Streak[] = [];
  for (let i = 0; i < cand.length; i++) {
    if (used[i]) continue; used[i] = 1; const a = cand[i]; const ca = Math.cos(a.ang), sa = Math.sin(a.ang);
    let tmin = a.tmin, tmax = a.tmax, sum = a.sum, n = a.n, segs = 1, lights = 1; let umin = -a.wid / 2, umax = a.wid / 2; const longest = a.tmax - a.tmin + 1; let covered = longest;
    for (let j = i + 1; j < cand.length; j++) {
      if (used[j]) continue; const b = cand[j]; let da = Math.abs(a.ang - b.ang); if (da > Math.PI / 2) da = Math.PI - da; if (da > 0.07) continue;
      const ex = b.cx - a.cx, ey = b.cy - a.cy; const t = ex * ca + ey * sa, u = -ex * sa + ey * ca;
      const collinear = Math.abs(u) <= 3 + 0.02 * Math.abs(t);
      // A second light of the same aircraft: parallel, close, and alongside the first trail.
      const parallel = !collinear && Math.abs(u) <= 14 && t + b.tmax > tmin && t + b.tmin < tmax;
      if (!collinear && !parallel) continue;
      used[j] = 1; if (collinear) { segs++; covered += b.tmax - b.tmin + 1; } else lights++; tmin = Math.min(tmin, t + b.tmin); tmax = Math.max(tmax, t + b.tmax); umin = Math.min(umin, u - b.wid / 2); umax = Math.max(umax, u + b.wid / 2); sum += b.sum; n += b.n;
    }
    const wid = umax - umin; const uc = (umin + umax) / 2; const ox = -sa * uc, oy = ca * uc;
    const L = tmax - tmin + 1; if (L < minLen) continue;
    // A blinking light is a row of short dashes: accept it only as a real row (several pieces covering a fair share of the line).
    if (longest < minLen * 0.5 && (segs < 3 || covered / L < 0.3)) continue;
    const width = Math.max(1, wid - 2);
    out.push({ x0: a.cx + ox + tmin * ca, y0: a.cy + oy + tmin * sa, x1: a.cx + ox + tmax * ca, y1: a.cy + oy + tmax * sa, width, strength: sum / Math.max(1, n) / sigma,
      segments: segs, kind: (segs >= 3 && covered / L < 0.75) || lights >= 2 || width >= 9 ? 'airplane' : 'satellite' });
  }
  // One object, one detection. A piece whose direction was measured slightly differently (dashes run together with something they cross)
  // escapes the grouping above and would be counted as a second trail lying on the first. Fold it into the longer trail it lies on.
  const len = (q: Streak) => Math.hypot(q.x1 - q.x0, q.y1 - q.y0); out.sort((p, q) => len(q) - len(p)); const gone = new Uint8Array(out.length);
  for (let i = 0; i < out.length; i++) { if (gone[i]) continue; const l = out[i];
    for (let j = i + 1; j < out.length; j++) { if (gone[j]) continue; const q = out[j]; const L = len(l) || 1, ql = len(q) || 1; const ux = (l.x1 - l.x0) / L, uy = (l.y1 - l.y0) / L;
      if (Math.abs(((q.x1 - q.x0) * uy - (q.y1 - q.y0) * ux) / ql) > 0.09) continue; // not nearly parallel
      const mx = (q.x0 + q.x1) / 2 - l.x0, my = (q.y0 + q.y1) / 2 - l.y0; if (Math.abs(mx * uy - my * ux) > 3 + l.width / 2) continue; // its middle is not on the longer trail
      const t0 = (q.x0 - l.x0) * ux + (q.y0 - l.y0) * uy, t1 = (q.x1 - l.x0) * ux + (q.y1 - l.y0) * uy; const lo = Math.min(t0, t1), hi = Math.max(t0, t1); const gap = 0.1 * L + 10; if (hi < -gap || lo > L + gap) continue; // somewhere else along the line
      const a = Math.min(0, lo), b = Math.max(L, hi); const x0 = l.x0 + a * ux, y0 = l.y0 + a * uy; l.x1 = l.x0 + b * ux; l.y1 = l.y0 + b * uy; l.x0 = x0; l.y0 = y0;
      l.width = Math.max(l.width, Math.min(q.width, l.width * 1.5 + 2)); l.segments += q.segments; l.strength = Math.max(l.strength, q.strength); gone[j] = 1; } }
  return out.filter((_, i) => !gone[i]);
}

/** Marks a thick line segment in a mask plane. */
export function rasterLine(mask: Uint8Array, w: number, h: number, x0: number, y0: number, x1: number, y1: number, radius: number): void {
  const minX = Math.max(0, Math.floor(Math.min(x0, x1) - radius)), maxX = Math.min(w - 1, Math.ceil(Math.max(x0, x1) + radius));
  const minY = Math.max(0, Math.floor(Math.min(y0, y1) - radius)), maxY = Math.min(h - 1, Math.ceil(Math.max(y0, y1) + radius));
  const dx = x1 - x0, dy = y1 - y0, len2 = dx * dx + dy * dy || 1e-9, r2 = radius * radius;
  for (let y = minY; y <= maxY; y++) for (let x = minX; x <= maxX; x++) {
    let t = ((x - x0) * dx + (y - y0) * dy) / len2; t = t < 0 ? 0 : t > 1 ? 1 : t;
    const ex = x - (x0 + t * dx), ey = y - (y0 + t * dy); if (ex * ex + ey * ey <= r2) mask[y * w + x] = 1;
  }
}
