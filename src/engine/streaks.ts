// Airplane / satellite trail detection for star-trail sequences, and mask rasterisation.
// Works on small max-pooled luminance proxies: a trail that exists in one frame but not in its
// neighbours, and that forms a long straight line, is an artifact. Stars move only slightly per frame.
import { maxFilterPlane, robustStats } from './image';

export interface Streak { x0: number; y0: number; x1: number; y1: number; width: number; strength: number; kind: 'airplane' | 'satellite'; segments: number }

interface Comp { n: number; cx: number; cy: number; ang: number; tmin: number; tmax: number; wid: number; rms: number; sum: number }

/** 8-connected components of a binary plane with PCA line statistics (optionally weighted by `val`). */
function components(bin: Uint8Array, w: number, h: number, minPix: number, val?: Float32Array): Comp[] {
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
    let cx = 0, cy = 0; for (let k = 0; k < n; k++) { cx += xs[k]; cy += ys[k]; } cx /= n; cy /= n;
    let mxx = 0, myy = 0, mxy = 0; for (let k = 0; k < n; k++) { const ex = xs[k] - cx, ey = ys[k] - cy; mxx += ex * ex; myy += ey * ey; mxy += ex * ey; }
    mxx /= n; myy /= n; mxy /= n; const ang = 0.5 * Math.atan2(2 * mxy, mxx - myy); const ca = Math.cos(ang), sa = Math.sin(ang);
    let tmin = Infinity, tmax = -Infinity, smin = Infinity, smax = -Infinity, ss = 0;
    for (let k = 0; k < n; k++) { const ex = xs[k] - cx, ey = ys[k] - cy; const t = ex * ca + ey * sa, u = -ex * sa + ey * ca; if (t < tmin) tmin = t; if (t > tmax) tmax = t; if (u < smin) smin = u; if (u > smax) smax = u; ss += u * u; }
    out.push({ n, cx, cy, ang, tmin, tmax, wid: smax - smin + 1, rms: Math.sqrt(ss / n), sum });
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
  const diff = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) { const nb = dp && dn ? Math.max(dp[i], dn[i]) : dp ? dp[i] : dn![i]; diff[i] = cur[i] - nb; }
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
  const cand = components(bin, w, h, 5, diff).filter((c) => { const L = c.tmax - c.tmin + 1; return L >= Math.max(6, minLen * 0.2) && L / Math.max(1, c.wid - 2) >= 2.2 && c.rms <= Math.max(2.6, 0.03 * L); })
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
  return out;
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
