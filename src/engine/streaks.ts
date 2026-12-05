// Airplane / satellite trail detection for star-trail sequences, and mask rasterisation.
// Works on small max-pooled luminance proxies: a trail that exists in one frame but not in its
// neighbours, and that forms a long straight line, is an artifact. Stars move only slightly per frame.
import { maxFilterPlane, robustStats, blurPlane, quickselect } from './image';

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

/** A possible trail in one frame, before the neighbouring frames have had their say. `score` is how solid the line is (0..1). */
export interface Candidate extends Streak { score: number; /** a row of dashes (a blinking light) rather than one unbroken line */ dashed: boolean }
export interface TrailOptions { /** sensitivity: lower finds fainter trails (the "detection threshold" setting; 6 is the default) */ sigma: number; /** shortest trail, in pixels of this picture */ minLength: number; segment?: number }

/** Noise level around every pixel, from 32-pixel tiles of a frame difference (median absolute deviation, so stars and trails do not count). */
function tileSigma(d: Float32Array, level: Float32Array, w: number, h: number, tile = 32): Float32Array {
  const tw = Math.max(1, Math.ceil(w / tile)), th = Math.max(1, Math.ceil(h / tile)); const grid = new Float32Array(tw * th); const buf = new Float32Array(tile * tile);
  for (let ty = 0; ty < th; ty++) for (let tx = 0; tx < tw; tx++) {
    let n = 0; const y1 = Math.min(h, (ty + 1) * tile), x1 = Math.min(w, (tx + 1) * tile);
    let lv = 0; for (let y = ty * tile; y < y1; y++) for (let x = tx * tile; x < x1; x++) { buf[n++] = d[y * w + x]; lv += level[y * w + x]; }
    // The previews are 8-bit pictures: nothing smaller than about one brightness step is real, however smooth the sky looks (compression blocks).
    const step = (2.2 * Math.pow(Math.max(lv / n, 1e-4), 0.545)) / 255;
    // And a trail has to stand out from the brightness around it by a few percent: on a bright, smooth cloud the noise is tiny and every
    // wisp would count otherwise.
    const med = quickselect(buf, n >> 1, n); for (let k = 0; k < n; k++) buf[k] = Math.abs(buf[k] - med);
    grid[ty * tw + tx] = Math.max(step, 0.02 * (lv / n), (quickselect(buf, n >> 1, n) * 1.4826) / Math.SQRT2);
  }
  return spread(grid, tw, th, w, h, tile);
}

/** Bilinear enlargement of a grid of tile values (one value per `tile`×`tile` block, taken to sit at the block's centre) to the full picture. */
function spread(grid: Float32Array, tw: number, th: number, w: number, h: number, tile: number): Float32Array {
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) { const gy = Math.max(0, Math.min(th - 1, (y + 0.5) / tile - 0.5)); const y0 = Math.floor(gy), y1 = Math.min(th - 1, y0 + 1), fy = gy - y0;
    for (let x = 0; x < w; x++) { const gx = Math.max(0, Math.min(tw - 1, (x + 0.5) / tile - 0.5)); const x0 = Math.floor(gx), x1 = Math.min(tw - 1, x0 + 1), fx = gx - x0;
      out[y * w + x] = (grid[y0 * tw + x0] * (1 - fx) + grid[y0 * tw + x1] * fx) * (1 - fy) + (grid[y1 * tw + x0] * (1 - fx) + grid[y1 * tw + x1] * fx) * fy; } }
  return out;
}

/** A wide blur (about 9 pixels) of a picture, computed on 4×4 block averages and enlarged again: the broad part needs no more detail than that. */
function broadBlur(d: Float32Array, w: number, h: number): Float32Array {
  const T = 4, tw = Math.max(1, Math.ceil(w / T)), th = Math.max(1, Math.ceil(h / T)); const grid = new Float32Array(tw * th), cnt = new Uint16Array(tw * th);
  for (let y = 0; y < h; y++) { const ty = Math.min(th - 1, (y / T) | 0) * tw; for (let x = 0; x < w; x++) { const t = ty + Math.min(tw - 1, (x / T) | 0); grid[t] += d[y * w + x]; cnt[t]++; } }
  for (let t = 0; t < tw * th; t++) grid[t] /= cnt[t] || 1;
  return spread(blurPlane(grid, tw, th, 9 / T), tw, th, w, h, T);
}

/**
 * For every lit pixel: the largest share of lit pixels along a straight line of `len` pixels through it, over `K` directions.
 * The lines are three pixels thick, so a trail that wanders by a pixel still counts. A trail lights most of its line; star
 * residue and noise light a few scattered pixels of any line. Each direction is one pass over the picture (running sums along
 * discrete lines), and only lit pixels are evaluated.
 */
function lineShare(on: Uint8Array, w: number, h: number, len: number, K: number): Float32Array {
  const onV = new Uint8Array(w * h), onH = new Uint8Array(w * h); const lit: number[] = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; if (!on[i]) continue; lit.push(i); onV[i] = 1; if (y > 0) onV[i - w] = 1; if (y < h - 1) onV[i + w] = 1; onH[i] = 1; if (x > 0) onH[i - 1] = 1; if (x < w - 1) onH[i + 1] = 1; }
  const best = new Float32Array(w * h); const half = len >> 1, minN = Math.ceil(len * 0.6); const Kh = Math.max(2, K >> 1);
  // One table of steps per direction: `Kh` directions closer to horizontal (read from the vertically thickened picture), then `Kh` closer
  // to vertical (read from the horizontally thickened one).
  const dxs = new Int8Array(2 * Kh * len), dys = new Int8Array(2 * Kh * len);
  for (let k = 0; k < Kh; k++) { const sl = Math.tan(-Math.PI / 4 + ((k + 0.5) * (Math.PI / 2)) / Kh); for (let d = -half; d <= half; d++) { dxs[k * len + d + half] = d; dys[k * len + d + half] = Math.round(d * sl); dxs[(Kh + k) * len + d + half] = Math.round(d * sl); dys[(Kh + k) * len + d + half] = d; } }
  const count = (i: number, x: number, y: number, dir: number): number => {
    const src = dir < Kh ? onV : onH; const o = dir * len; let n = 0, c = 0;
    if (x >= half + 1 && y >= half + 1 && x < w - half - 1 && y < h - half - 1) { for (let q = 0; q < len; q++) c += src[i + dys[o + q] * w + dxs[o + q]]; return c / len; }
    for (let q = 0; q < len; q++) { const xx = x + dxs[o + q], yy = y + dys[o + q]; if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue; n++; c += src[yy * w + xx]; }
    return n >= minN ? c / n : 0;
  };
  // Only lit pixels are looked at, and in two rounds: every third direction first; the directions in between only where that found the
  // makings of a line (the lines are three pixels thick, so a line shows up clearly even 7 degrees off its true direction).
  const STEP = 3, WORTH = 0.3;
  for (const i of lit) {
    const x = i % w, y = (i - x) / w; let m = 0;
    for (let dir = 1; dir < 2 * Kh; dir += STEP) { const f = count(i, x, y, dir); if (f > m) m = f; }
    if (m >= WORTH) for (let dir = 0; dir < 2 * Kh; dir++) { if (dir % STEP === 1) continue; const f = count(i, x, y, dir); if (f > m) m = f; }
    best[i] = m;
  }
  return best;
}

/**
 * Possible trails in one frame. The frame is compared with the brighter of its two neighbours, pixel by pixel, in units of the local
 * noise. Stars drift only a little between frames, so they mostly cancel; what they leave is short and scattered. A trail is found as a
 * line that is lit along most of its length.
 *
 * When each exposure is long enough for the stars to draw dashes themselves (`segment` above 3.5 px), the neighbours are widened by
 * half a dash first, so that a star's own dash is not taken for a trail. That costs sensitivity and is only done then.
 */
export function trailCandidates(cur: Float32Array, prev: Float32Array | null, next: Float32Array | null, w: number, h: number, opts: TrailOptions): Candidate[] {
  if (!prev && !next) return [];
  const seg = opts.segment ?? starSegmentLength(cur, w, h); const r = seg > 3.5 ? Math.min(12, Math.ceil(seg / 2)) : 0;
  const re = prev && next ? r : Math.max(r, END_R); // one neighbour only: widen it a little, since the stars cancel on one side only
  const dp = prev ? (re ? maxFilterPlane(prev, w, h, re) : prev) : null, dn = next ? (re ? maxFilterPlane(next, w, h, re) : next) : null; const one = (prev ?? next)!;
  // Real skies change between exposures: drifting cloud, haze, moonrise, a lit foreground. Those changes are broad; a trail is a few pixels
  // wide. The broad change is measured against the plain neighbours, where the stars cancel out, and taken off the difference. (A bright
  // trail in a neighbouring frame leaves a pale band on either side here; `inStructure` recognises it by the trail in that neighbour.)
  const change = new Float32Array(w * h), noise = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) { change[i] = cur[i] - (prev && next ? (prev[i] + next[i]) / 2 : one[i]); noise[i] = cur[i] - one[i]; }
  const broad = broadBlur(change, w, h); const sig = tileSigma(noise, cur, w, h);
  const z = change; // reuse the buffer
  const tlo = Math.max(1.5, Math.min(3.5, opts.sigma / 3)); const on = new Uint8Array(w * h); let lit = 0;
  for (let i = 0; i < w * h; i++) { const nb = dp && dn ? Math.max(dp[i], dn[i]) : dp ? dp[i] : dn![i]; const v = (cur[i] - broad[i] - nb) / sig[i]; z[i] = v; if (v > tlo) { on[i] = 1; lit++; } }
  if (lit < 6 || lit > w * h * 0.25) return []; // nothing, or the whole frame differs from its neighbours (not trails)
  const LEN = 15, TAU = 0.65; const share = lineShare(on, w, h, LEN, 36);
  // Keep lit pixels on a solid line, and their direct neighbours so that the stair-steps of one slanted line join up.
  const core = new Uint8Array(w * h); for (let i = 0; i < w * h; i++) if (share[i] >= TAU) core[i] = 1;
  const mask = new Uint8Array(w * h);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { const i = y * w + x; if (!core[i]) continue; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) mask[i + dy * w + dx] = 1; }
  const minLen = Math.max(11, r ? seg * 3 + 8 : 0); // the user's shortest length is applied when the trails are decided (confirmTrails)
  // How solid a line is: the mean share along all of it, and how much of it is lit at all.
  const measure = (l: Streak): { score: number; lit: number } => {
    const L = Math.hypot(l.x1 - l.x0, l.y1 - l.y0), n = Math.max(2, Math.round(L)); let sum = 0, cnt = 0, nlit = 0;
    for (let k = 0; k <= n; k++) { const x = Math.round(l.x0 + ((l.x1 - l.x0) * k) / n), y = Math.round(l.y0 + ((l.y1 - l.y0) * k) / n); if (x < 1 || y < 1 || x >= w - 1 || y >= h - 1) continue; let m = 0; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const v = share[(y + dy) * w + x + dx]; if (v > m) m = v; } sum += m; cnt++; if (m >= TAU) nlit++; }
    return { score: cnt ? sum / cnt : 0, lit: cnt ? nlit / cnt : 0 };
  };
  const real = (l: Streak) => sharpEdged(l, cur, mask, w, h) && !inStructure(l, cur, prev, next, mask, w, h);
  const out: Candidate[] = [];
  // A blinking light draws a row of short dashes. Each dash alone is too short to give a direction, so rows are looked for separately:
  // several pieces on one line, at least a third of the line lit (stars that happen to line up are mostly gap).
  const loose = new Uint8Array(w * h); for (let i = 0; i < w * h; i++) if (on[i] && share[i] >= 0.45) loose[i] = 1; // the dashes at full length, ends included
  for (const d of findLines(loose, z, w, h, Math.max(60, minLen), 1)) {
    if (d.segments < 4 || !real(d)) continue; const m = measure(d); if (m.lit < 0.35 || m.score >= 0.85) continue; // (an unbroken line is found below)
    out.push({ ...d, kind: m.lit < 0.6 ? 'airplane' : 'satellite', score: m.score, dashed: true }); // mostly gap: a blinking light; mostly lit: a steady one with a few breaks
  }
  const rows = out.slice(); const along = (a: Streak, b: Streak) => { const r = relate(a, b); return r.parallel && r.side <= 6 ? r.shared * Math.min(r.L, r.Lq) : 0; };
  for (const { cover, ...l } of joinLines(mask, z, w, h, minLen)) {
    const L = Math.hypot(l.x1 - l.x0, l.y1 - l.y0); if (rows.some((d) => along(d, l) > 0.5 * L) || !real(l)) continue; // a piece of a row already found
    const m = measure(l); out.push({ ...l, score: m.score, dashed: l.segments >= 4 && cover < 0.8 && L >= 60 && m.lit >= 0.35 });
  }
  return out;
}

/**
 * True when a candidate lies in a part of the picture that has structure of its own: a cloud, its edge, leaves, a lit building. A trail is
 * a line on plain sky, and it was not there in the neighbouring frames. A band of cloud has more cloud beside it, and it was there a moment
 * ago, a little to the side.
 *
 * The brightness across the candidate is measured in this frame and in both neighbours (for each distance from the line, a value that most
 * of the line reaches, so that stars lying on it do not count; for a row of dashes, only where there is a dash). If the brightness beside the line varies by a good part of the line's own
 * height, or the neighbouring frames vary that much in the same place, it is not a trail.
 */
function inStructure(l: Streak, cur: Float32Array, prev: Float32Array | null, next: Float32Array | null, mask: Uint8Array, w: number, h: number): boolean {
  if (STRUCT <= 0) return false;
  const L = Math.hypot(l.x1 - l.x0, l.y1 - l.y0); const ux = (l.x1 - l.x0) / L, uy = (l.y1 - l.y0) / L; const R = 12, N = 2 * R + 1, steps = Math.max(8, Math.min(160, Math.round(L))); const col = new Float32Array(steps + 1);
  const use = new Uint8Array(steps + 1); let lit = 0; for (let k = 0; k <= steps; k++) if (onLine(mask, w, h, l.x0 + ((l.x1 - l.x0) * k) / steps, l.y0 + ((l.y1 - l.y0) * k) / steps)) { use[k] = 1; lit++; } if (lit < 6) use.fill(1); // a row of dashes: across the dashes, not the gaps
  const profile = (img: Float32Array): Float32Array | null => {
    const p = new Float32Array(N);
    for (let o = -R; o <= R; o++) { let n = 0; for (let k = 0; k <= steps; k++) { if (!use[k]) continue; const x = Math.round(l.x0 + ((l.x1 - l.x0) * k) / steps - uy * o), y = Math.round(l.y0 + ((l.y1 - l.y0) * k) / steps + ux * o); if (x < 0 || y < 0 || x >= w || y >= h) continue; col[n++] = img[y * w + x]; } if (n < 6) return null; p[o + R] = quickselect(col, Math.min(n - 1, Math.floor(n * 0.65)), n); }
    return p;
  };
  // the range of a profile once a straight slope is taken off (sky gradients) and it is smoothed over five pixels (so that another thin trail or a star nearby counts for little; cloud is broad); `skip` leaves the line itself out
  const range = (p: Float32Array, skip: number): number => {
    let sx = 0, sy = 0, sxx = 0, sxy = 0, n = 0; for (let o = -R; o <= R; o++) { if (Math.abs(o) < Math.max(skip, 5)) continue; sx += o; sy += p[o + R]; sxx += o * o; sxy += o * p[o + R]; n++; }
    const b = (n * sxy - sx * sy) / (n * sxx - sx * sx), a = (sy - b * sx) / n; let lo = Infinity, hi = -Infinity;
    for (let o = -R + 2; o <= R - 2; o++) { if (skip && Math.abs(o) - 2 < skip) continue; const v = (p[o + R - 2] + p[o + R - 1] + p[o + R] + p[o + R + 1] + p[o + R + 2]) / 5 - (a + b * o); if (v < lo) lo = v; if (v > hi) hi = v; }
    return hi - lo;
  };
  const pc = profile(cur); if (!pc) return false;
  // The line's height above what lies right beside it. Each side is taken at its lowest (a star or a second light there does not count);
  // the higher side decides: a line that is only the lip of a step - a roof or a ridge against a sky that has brightened - has no height.
  const half = Math.min(6, Math.max(3, Math.ceil(l.width / 2) + 1)); let peak = -Infinity; for (let o = -2; o <= 2; o++) peak = Math.max(peak, pc[o + R]);
  const low = (p: Float32Array, from: number, to: number) => { let m = Infinity; for (let o = from; o <= to; o++) m = Math.min(m, p[o + R]); return m; };
  const sl = low(pc, -half - 5, -half), sr = low(pc, half, half + 5); const A = peak - Math.max(sl, sr);
  if (A <= 0.25 * (peak - Math.min(sl, sr))) return true;
  if (range(pc, half + 2) > STRUCT * A) return true;
  for (const img of [prev, next]) { if (!img) continue; const p = profile(img); if (p && range(p, 0) > STRUCT * A) return true; }
  return false;
}

/** True when the line-filter mask is set at this point of a line or right beside it. */
function onLine(mask: Uint8Array, w: number, h: number, fx: number, fy: number): boolean {
  const x = Math.round(fx), y = Math.round(fy); if (x < 1 || y < 1 || x >= w - 1 || y >= h - 1) return false; const i = y * w + x;
  return !!(mask[i] || mask[i - 1] || mask[i + 1] || mask[i - w] || mask[i + w]);
}

/**
 * True when the line has edges as sharp as a point of light drawn across the frame: an aircraft or a satellite. A wisp of cloud can be just
 * as long and straight, but its brightness rises and falls gently over several pixels. Measured on short sections of the line (so that a
 * slight curve does not blur it), across the line: the largest step between neighbouring pixels as a share of the line's height, and how
 * many pixels wide the line is at half its height. On hand-labelled real trails the step is 0.64 or more for 95 in 100 and the half-height
 * width at most 3 pixels; on wisps of cloud the step is mostly 0.3 to 0.5 and the width 4 to 9.
 */
function sharpEdged(l: Streak, cur: Float32Array, mask: Uint8Array, w: number, h: number): boolean {
  if (SHARP <= 0) return true;
  const L = Math.hypot(l.x1 - l.x0, l.y1 - l.y0); const ux = (l.x1 - l.x0) / L, uy = (l.y1 - l.y0) / L; const R = 7, N = 2 * R + 1; const nsec = Math.min(5, Math.max(1, Math.floor(L / 24))); const half = Math.min(24, L / 2);
  const col = new Float32Array(2 * Math.ceil(half) + 2), p = new Float32Array(N); const steps: number[] = [], widths: number[] = [];
  for (let s = 0; s < nsec; s++) {
    const c = ((s + 0.5) / nsec) * L; let ok = true;
    let lit = 0; for (let t = c - half; t <= c + half; t++) if (t >= 0 && t <= L && onLine(mask, w, h, l.x0 + ux * t, l.y0 + uy * t)) lit++; const only = lit >= 6; // a row of dashes: measure across the dashes, not the gaps
    for (let o = -R; o <= R && ok; o++) { let n = 0; for (let t = c - half; t <= c + half; t++) { if (t < 0 || t > L || (only && !onLine(mask, w, h, l.x0 + ux * t, l.y0 + uy * t))) continue; const x = Math.round(l.x0 + ux * t - uy * o), y = Math.round(l.y0 + uy * t + ux * o); if (x < 0 || y < 0 || x >= w || y >= h) continue; col[n++] = cur[y * w + x]; } if (n < 6) ok = false; else p[o + R] = quickselect(col, Math.min(n - 1, Math.floor(n * 0.65)), n); }
    if (!ok) continue;
    let k = R - 3; for (let o = R - 3; o <= R + 3; o++) if (p[o] > p[k]) k = o; const sorted = Float32Array.from(p).sort(); const base = (sorted[0] + sorted[1] + sorted[2]) / 3; const A = p[k] - base; if (A <= 0) continue;
    let step = 0; for (let o = Math.max(0, k - 4); o < Math.min(N - 1, k + 4); o++) step = Math.max(step, Math.abs(p[o + 1] - p[o]));
    let a = k, b = k; while (a > 0 && p[a - 1] - base >= 0.5 * A) a--; while (b < N - 1 && p[b + 1] - base >= 0.5 * A) b++;
    steps.push(step / A); widths.push(b - a + 1);
  }
  if (!steps.length) return false;
  const med = (v: number[]) => { v.sort((x, y) => x - y); return v.length % 2 ? v[v.length >> 1] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2; };
  const st = med(steps), wd = med(widths);
  return st >= SHARP + 0.15 || (st >= SHARP && wd <= 3.5);
}

const STRUCT = 0.8, SHARP = 0.45;
/** One neighbour only (first and last frame): it is widened by this many pixels, since the stars cancel on one side only. */
const END_R = 1;
/** Clear enough to be a trail without help from the neighbouring frames: a long line lit nearly all the way, or a long regular row of dashes. */
function strong(c: Candidate, minLen = 20): boolean { return Math.hypot(c.x1 - c.x0, c.y1 - c.y0) >= minLen && (c.score >= 0.85 || c.dashed); }
const plain = ({ score: _score, dashed: _dashed, ...s }: Candidate): Streak => s;

/**
 * Turns the mask of solid-line pixels into trails: connected pieces are fitted with a line, and pieces lying on one line are joined
 * across small gaps (blinking lights, places where a star hides the trail), longest first.
 */
function joinLines(mask: Uint8Array, z: Float32Array, w: number, h: number, minLen: number): (Streak & { cover: number })[] {
  const parts = components(mask, w, h, 5, z).filter((c) => c.tmax - c.tmin + 1 >= 6 && lineLike(c))
    .map((c) => { const dx = Math.cos(c.ang), dy = Math.sin(c.ang); return { ax: c.cx + dx * c.tmin, ay: c.cy + dy * c.tmin, bx: c.cx + dx * c.tmax, by: c.cy + dy * c.tmax, dx, dy, L: c.tmax - c.tmin + 1, wid: c.wid, n: c.n, sum: c.sum }; })
    .sort((p, q) => q.L - p.L);
  const used = new Uint8Array(parts.length); const out: (Streak & { cover: number })[] = [];
  for (let i = 0; i < parts.length; i++) {
    if (used[i]) continue; used[i] = 1; const s = parts[i]; let ax = s.ax, ay = s.ay, bx = s.bx, by = s.by; let cover = s.L, wid = s.wid, n = s.n, sum = s.sum, pieces = 1; let changed = true;
    while (changed) { changed = false;
      for (let j = 0; j < parts.length; j++) { if (used[j]) continue; const q = parts[j]; const L = Math.hypot(bx - ax, by - ay) || 1; const dx = (bx - ax) / L, dy = (by - ay) / L;
        if (Math.abs(dx * q.dy - dy * q.dx) > 0.12) continue;
        const t0 = (q.ax - ax) * dx + (q.ay - ay) * dy, t1 = (q.bx - ax) * dx + (q.by - ay) * dy; const u0 = Math.abs((q.ax - ax) * dy - (q.ay - ay) * dx), u1 = Math.abs((q.bx - ax) * dy - (q.by - ay) * dx);
        const over = (t: number) => Math.max(0, -t, t - L); if (u0 > 2.5 + 0.03 * over(t0) || u1 > 2.5 + 0.03 * over(t1)) continue;
        const lo = Math.min(t0, t1), hi = Math.max(t0, t1); if (Math.max(0, lo - L, -hi) > Math.max(12 + 0.35 * L, 8 + 1.6 * q.L)) continue; // the second term lets the dashes of a blinking light join up
        const a = Math.min(0, lo), b = Math.max(L, hi); const nax = ax + dx * a, nay = ay + dy * a; bx = ax + dx * b; by = ay + dy * b; ax = nax; ay = nay;
        cover += q.L; wid = Math.max(wid, q.wid); n += q.n; sum += q.sum; pieces++; used[j] = 1; changed = true; } }
    const L = Math.hypot(bx - ax, by - ay); const frac = cover / L; if (L < minLen || frac < (pieces >= 4 ? 0.3 : 0.45)) continue;
    // Width: the average brightness profile across the trail, measured where it stands above a sixth of its peak (a second, fainter light beside the first counts). (The lit mask would not
    // do: how far a trail's soft edges stay above the noise depends on how bright it is.)
    const ux = (bx - ax) / L, uy = (by - ay) / L, R = 9, prof = new Float32Array(2 * R + 1), steps = Math.max(8, Math.min(240, Math.round(L)));
    for (let k = 0; k <= steps; k++) { const px = ax + ((bx - ax) * k) / steps, py = ay + ((by - ay) * k) / steps; for (let o = -R; o <= R; o++) { const x = Math.round(px - uy * o), y = Math.round(py + ux * o); if (x < 0 || y < 0 || x >= w || y >= h) continue; const v = z[y * w + x]; if (v > 0) prof[o + R] += v; } }
    const sorted = Float32Array.from(prof).sort(); const bg = (sorted[0] + sorted[1] + sorted[2] + sorted[3]) / 4; /* the level beside the trail: the lowest part of the profile */ let peak = 0; for (let o = R - 3; o <= R + 3; o++) if (prof[o] > peak) peak = prof[o];
    let first = R, last = R; const lvl = bg + 0.18 * (peak - bg); for (let o = 0; o <= 2 * R; o++) if (prof[o] >= lvl) { if (o < first) first = o; if (o > last) last = o; }
    const width = Math.max(1, last - first + 1); const strength = sum / Math.max(1, n);
    out.push({ x0: ax, y0: ay, x1: bx, y1: by, width, strength, segments: pieces, cover: frac, kind: (pieces >= 3 && frac < 0.8) || width >= 6 ? 'airplane' : 'satellite' });
  }
  return out;
}

/** Where `q` lies relative to `s`: same direction, sideways distance of its middle from the line of `s`, and how much of the shorter one they share lengthwise. */
function relate(s: Streak, q: Streak): { parallel: boolean; side: number; dist: number; shared: number; gap: number; L: number; Lq: number } {
  const L = Math.hypot(s.x1 - s.x0, s.y1 - s.y0) || 1; const dx = (s.x1 - s.x0) / L, dy = (s.y1 - s.y0) / L; const Lq = Math.hypot(q.x1 - q.x0, q.y1 - q.y0) || 1; const qx = (q.x1 - q.x0) / Lq, qy = (q.y1 - q.y0) / Lq;
  const mx = (q.x0 + q.x1) / 2 - s.x0, my = (q.y0 + q.y1) / 2 - s.y0; const t0 = (q.x0 - s.x0) * dx + (q.y0 - s.y0) * dy, t1 = (q.x1 - s.x0) * dx + (q.y1 - s.y0) * dy; const lo = Math.min(t0, t1), hi = Math.max(t0, t1);
  return { parallel: Math.abs(dx * qy - dy * qx) <= 0.14, side: Math.abs(mx * dy - my * dx), dist: Math.hypot(mx, my), shared: Math.max(0, Math.min(L, hi) - Math.max(0, lo)) / Math.min(L, Lq), gap: Math.max(lo - L, -hi, 0), L, Lq };
}

/** True when `s` has a continuation in a neighbouring frame: a candidate on the same line, next to it, that is not at the same place. */
function continues(s: Streak, others: Streak[]): boolean {
  for (const q of others) { const r = relate(s, q); if (r.parallel && r.side <= 3 + 0.04 * r.dist && r.shared <= 0.5 && r.gap <= 10 + Math.max(r.L, r.Lq)) return true; }
  return false;
}

/**
 * Decides which candidates of a frame are trails. An aircraft or satellite keeps moving, so its trail in one frame carries on in the
 * next frame along the same line: a candidate with such a continuation is accepted even when it is short or faint. Without one, only a
 * long and solid line is accepted (something that crossed the frame within one exposure); `minLength` is the shortest of those.
 */
export function confirmTrails(cands: Candidate[], before: Candidate[] | null, after: Candidate[] | null, minLength = 20): Streak[] {
  const others = [...(before ?? []), ...(after ?? [])]; const out: Streak[] = [];
  for (const c of cands) { if (strong(c, Math.max(20, minLength)) || continues(c, others)) out.push(plain(c)); }
  return out;
}

/**
 * Trails in one frame from the frame and its neighbours alone (no knowledge of what was found in the neighbours): the solid, long
 * candidates. The scan before stacking uses `trailCandidates` + `confirmTrails`, which also accepts fainter and shorter trails.
 */
export function detectStreaks(cur: Float32Array, prev: Float32Array | null, next: Float32Array | null, w: number, h: number, opts: TrailOptions): Streak[] {
  return trailCandidates(cur, prev, next, w, h, opts).filter((c) => strong(c, Math.max(20, opts.minLength))).map(plain);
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
