// Row-band kernels. Every kernel processes destination rows [y0, y1) and only writes those rows,
// so several worker threads can run the same kernel on disjoint bands of shared buffers.

import { applyAdjust } from '../shared/adjust';

export type Mat = [number, number, number, number, number, number]; // sx = a*x + b*y + tx, sy = c*x + d*y + ty
export type Interp = 'bilinear' | 'bicubic' | 'lanczos';

const cubic = (t: number): number => { t = Math.abs(t); return t < 1 ? (1.5 * t - 2.5) * t * t + 1 : t < 2 ? ((-0.5 * t + 2.5) * t - 4) * t + 2 : 0; };
const lanczos3 = (t: number): number => {
  if (t === 0) return 1; t = Math.abs(t); if (t >= 3) return 0;
  const p = Math.PI * t; return (3 * Math.sin(p) * Math.sin(p / 3)) / (p * p);
};

/** Returns a function sampling `src` at a sub-pixel position into `out`; false when outside the image. */
export function makeSampler(src: Float32Array, sw: number, sh: number, c: number, interp: Interp, clampEdges = false) {
  const maxX = sw - 1, maxY = sh - 1;
  if (interp === 'bilinear') {
    return (sx: number, sy: number, out: Float32Array): boolean => {
      if (sx < 0 || sy < 0 || sx > maxX || sy > maxY) {
        if (!clampEdges) return false;
        sx = sx < 0 ? 0 : sx > maxX ? maxX : sx; sy = sy < 0 ? 0 : sy > maxY ? maxY : sy;
      }
      let x0 = sx | 0, y0 = sy | 0; if (x0 >= maxX) x0 = maxX - 1; if (y0 >= maxY) y0 = maxY - 1;
      const fx = sx - x0, fy = sy - y0; const i = (y0 * sw + x0) * c, j = i + sw * c;
      const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy;
      for (let k = 0; k < c; k++) out[k] = src[i + k] * w00 + src[i + c + k] * w10 + src[j + k] * w01 + src[j + c + k] * w11;
      return true;
    };
  }
  const N = interp === 'bicubic' ? 4 : 6, half = N / 2, kern = interp === 'bicubic' ? cubic : lanczos3;
  const wx = new Float64Array(N), wy = new Float64Array(N), xi = new Int32Array(N), yi = new Int32Array(N);
  return (sx: number, sy: number, out: Float32Array): boolean => {
    if (sx < 0 || sy < 0 || sx > maxX || sy > maxY) {
      if (!clampEdges) return false;
      sx = sx < 0 ? 0 : sx > maxX ? maxX : sx; sy = sy < 0 ? 0 : sy > maxY ? maxY : sy;
    }
    const fx0 = Math.floor(sx), fy0 = Math.floor(sy); let sxw = 0, syw = 0;
    for (let i = 0; i < N; i++) {
      const px = fx0 - half + 1 + i, py = fy0 - half + 1 + i;
      wx[i] = kern(sx - px); wy[i] = kern(sy - py); sxw += wx[i]; syw += wy[i];
      xi[i] = (px < 0 ? 0 : px > maxX ? maxX : px) * c; yi[i] = (py < 0 ? 0 : py > maxY ? maxY : py) * sw * c;
    }
    const norm = 1 / (sxw * syw);
    const cx0 = xi[half - 1], cx1 = xi[half], cy0 = yi[half - 1], cy1 = yi[half];
    for (let k = 0; k < c; k++) {
      let s = 0;
      for (let j = 0; j < N; j++) { let r = 0; const row = yi[j] + k; for (let i = 0; i < N; i++) r += src[row + xi[i]] * wx[i]; s += r * wy[j]; }
      s *= norm;
      // Anti-ringing: keep the result inside the range of the four nearest samples.
      const a = src[cy0 + cx0 + k], b = src[cy0 + cx1 + k], d = src[cy1 + cx0 + k], e = src[cy1 + cx1 + k];
      const lo = Math.min(a, b, d, e), hi = Math.max(a, b, d, e);
      out[k] = s < lo ? lo : s > hi ? hi : s;
    }
    return true;
  };
}

type K = (a: any, y0: number, y1: number) => any;

/**
 * Accumulate a frame that needs no geometric transform (star trails, calibration masters, pyramid base).
 * `offset` equalises the frame's sky level; `mean` and `cnt` keep a per-pixel sum and sample count for the clean-background blend.
 */
const accum: K = (a, y0, y1) => {
  const src: Float32Array = a.src, acc: Float32Array = a.acc; const w: number = a.w, h: number = a.h, c: number = a.c;
  const mask: Uint8Array | undefined = a.mask; const mw: number = a.mw, mh: number = a.mh; const mode: string = a.mode;
  if (mode === 'sum') { for (let i = y0 * w * c, e = y1 * w * c; i < e; i++) acc[i] += src[i]; return; }
  if (mode === 'minmax') { const mn: Float32Array = a.mn; for (let i = y0 * w * c, e = y1 * w * c; i < e; i++) { const v = src[i]; if (v > acc[i]) acc[i] = v; if (v < mn[i]) mn[i] = v; } return; }
  const decay: number = a.decay ?? 1, thr: number = a.thr ?? 0, soft: number = a.soft ?? 1; const off: number[] = a.offset ?? ZERO; const mean: Float32Array | undefined = a.mean; const cnt: Float32Array | undefined = a.cnt;
  for (let y = y0; y < y1; y++) {
    const mrow = mask ? Math.min(mh - 1, Math.floor((y * mh) / h)) * mw : 0;
    const yu = (y > 0 ? y - 1 : y) * w, yd = (y < h - 1 ? y + 1 : y) * w, yc = y * w;
    for (let x = 0; x < w; x++) {
      const i = (yc + x) * c;
      const masked = mask !== undefined && mask[mrow + Math.min(mw - 1, Math.floor((x * mw) / w))] !== 0;
      if (mean && !masked) { cnt![yc + x] += 1; for (let k = 0; k < c; k++) { const v = src[i + k] + off[k]; mean[i + k] += v > 0 ? v : 0; } } // masked samples are simply not part of the average
      if (mode === 'comet') {
        for (let k = 0; k < c; k++) { const d = acc[i + k] * decay; let v = src[i + k] + off[k]; if (v < 0) v = 0; acc[i + k] = !masked && v > d ? v : d; }
      } else if (masked) {
        continue;
      } else if (mode === 'max') {
        for (let k = 0; k < c; k++) { const v = src[i + k] + off[k]; if (v > acc[i + k]) acc[i + k] = v; }
      } else { // gapfill: widen bright (star) pixels by one pixel so short gaps between exposures close
        const xl = x > 0 ? x - 1 : x, xr = x < w - 1 ? x + 1 : x; let lumG = 0;
        for (let k = 0; k < c; k++) {
          let g = src[i + k]; let v: number;
          v = src[(yu + xl) * c + k]; if (v > g) g = v; v = src[(yu + x) * c + k]; if (v > g) g = v; v = src[(yu + xr) * c + k]; if (v > g) g = v;
          v = src[(yc + xl) * c + k]; if (v > g) g = v; v = src[(yc + xr) * c + k]; if (v > g) g = v;
          v = src[(yd + xl) * c + k]; if (v > g) g = v; v = src[(yd + x) * c + k]; if (v > g) g = v; v = src[(yd + xr) * c + k]; if (v > g) g = v;
          G[k] = g + off[k]; lumG += G[k] * (c === 1 ? 1 : k === 0 ? 0.2126 : k === 1 ? 0.7152 : 0.0722);
        }
        let m = (lumG - thr) / soft; m = m < 0 ? 0 : m > 1 ? 1 : m;
        for (let k = 0; k < c; k++) { const s0 = src[i + k] + off[k]; const v = s0 + (G[k] - s0) * m; if (v > acc[i + k]) acc[i + k] = v; }
      }
    }
  }
};
const ZERO = [0, 0, 0, 0];
const G = new Float32Array(4);

/** Resample a frame into the reference geometry and accumulate statistics, or accumulate with rejection. */
const warpAccum: K = (a, y0, y1) => {
  const c: number = a.c, w: number = a.w; const m: Mat = a.m; const gain: number[] = a.gain, offset: number[] = a.offset;
  const identity = m[0] === 1 && m[1] === 0 && m[2] === 0 && m[3] === 0 && m[4] === 1 && m[5] === 0 && a.sw === w;
  const sample = makeSampler(a.src, a.sw, a.sh, c, a.interp); const src: Float32Array = a.src; const px = new Float32Array(c);
  const sum: Float32Array = a.sum; let rejected = 0; const wt: number = a.weight ?? 1; // frame weight: 1 unless quality weighting is on
  if (a.mode === 'stats') {
    const sumsq: Float32Array = a.sumsq, mx: Float32Array = a.mx, mn: Float32Array = a.mn, cnt: Float32Array = a.cnt;
    for (let y = y0; y < y1; y++) for (let x = 0; x < w; x++) {
      const p = y * w + x, i = p * c;
      if (identity) { for (let k = 0; k < c; k++) px[k] = src[i + k]; }
      else if (!sample(m[0] * x + m[1] * y + m[2], m[3] * x + m[4] * y + m[5], px)) continue;
      cnt[p] += wt;
      for (let k = 0; k < c; k++) {
        const v = px[k] * gain[k] + offset[k];
        sum[i + k] += v * wt; sumsq[i + k] += v * v * wt; if (v > mx[i + k]) mx[i + k] = v; if (v < mn[i + k]) mn[i + k] = v;
      }
    }
    return 0;
  }
  const mean: Float32Array = a.mean, std: Float32Array = a.std, cnt2: Float32Array = a.cnt2; const kappa: number = a.kappa;
  const rej: Uint16Array | undefined = a.rej; const rw: number = a.rw, rh: number = a.rh, h: number = a.h;
  for (let y = y0; y < y1; y++) {
    const rrow = rej ? Math.min(rh - 1, Math.floor((y * rh) / h)) * rw : 0;
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * c;
      if (identity) { for (let k = 0; k < c; k++) px[k] = src[i + k]; }
      else if (!sample(m[0] * x + m[1] * y + m[2], m[3] * x + m[4] * y + m[5], px)) continue;
      let high = false;
      for (let k = 0; k < c; k++) {
        const v = px[k] * gain[k] + offset[k]; const d = v - mean[i + k]; const lim = kappa * std[i + k];
        if (d > lim) { rejected++; if (d > 2 * lim) high = true; } else if (d < -lim) { rejected++; } else { sum[i + k] += v * wt; cnt2[i + k] += wt; }
      }
      if (high && rej) { const j = rrow + Math.min(rw - 1, Math.floor((x * rw) / w)); if (rej[j] < 65535) rej[j]++; }
    }
  }
  return rejected;
};

/** Resample a whole frame into dst (used by focus stacking; edges are replicated instead of left black). */
const warp: K = (a, y0, y1) => {
  const c: number = a.c, w: number = a.w; const m: Mat = a.m; const dst: Float32Array = a.dst; const g: number = a.gain ?? 1;
  const sample = makeSampler(a.src, a.sw, a.sh, c, a.interp, true); const px = new Float32Array(c);
  for (let y = y0; y < y1; y++) for (let x = 0; x < w; x++) {
    sample(m[0] * x + m[1] * y + m[2], m[3] * x + m[4] * y + m[5], px);
    const i = (y * w + x) * c; for (let k = 0; k < c; k++) dst[i + k] = px[k] * g;
  }
};

/** Horizontal convolution with optional decimation: src (w,h,c) -> dst (ceil(w/step), h, c). */
const convH: K = (a, y0, y1) => {
  const src: Float32Array = a.src, dst: Float32Array = a.dst, k: Float32Array = a.k; const w: number = a.w, c: number = a.c, step: number = a.step;
  const ow = Math.ceil(w / step), r = (k.length - 1) >> 1;
  for (let y = y0; y < y1; y++) for (let ox = 0; ox < ow; ox++) {
    const x = ox * step, o = (y * ow + ox) * c;
    for (let ch = 0; ch < c; ch++) {
      let s = 0;
      for (let i = -r; i <= r; i++) { const xx = x + i < 0 ? 0 : x + i >= w ? w - 1 : x + i; s += src[(y * w + xx) * c + ch] * k[i + r]; }
      dst[o + ch] = s;
    }
  }
};

/** Vertical convolution with optional decimation: src (w,h,c) -> dst (w, ceil(h/step), c). Bands are destination rows. */
const convV: K = (a, y0, y1) => {
  const src: Float32Array = a.src, dst: Float32Array = a.dst, k: Float32Array = a.k; const w: number = a.w, h: number = a.h, c: number = a.c, step: number = a.step;
  const r = (k.length - 1) >> 1; const n = w * c;
  for (let oy = y0; oy < y1; oy++) {
    const y = oy * step, o = oy * n; for (let i = 0; i < n; i++) dst[o + i] = 0;
    for (let j = -r; j <= r; j++) { const yy = y + j < 0 ? 0 : y + j >= h ? h - 1 : y + j; const s = yy * n, kk = k[j + r]; for (let i = 0; i < n; i++) dst[o + i] += src[s + i] * kk; }
  }
};

/** out = fine -/+ expand(coarse). expand() is the 5-tap pyramid upsampling ([1 4 6 4 1]/8 on a zero-stuffed grid). */
const up2: K = (a, y0, y1) => {
  const coarse: Float32Array = a.coarse, fine: Float32Array = a.fine, out: Float32Array = a.out; const cw: number = a.cw, chh: number = a.ch, w: number = a.w, c: number = a.c;
  const sign = a.op === 'sub' ? -1 : 1; const row = new Float32Array(cw * c); const n = cw * c;
  for (let y = y0; y < y1; y++) {
    const i = y >> 1;
    if ((y & 1) === 0) {
      const r0 = Math.max(0, i - 1) * n, r1 = Math.min(chh - 1, i) * n, r2 = Math.min(chh - 1, i + 1) * n;
      for (let j = 0; j < n; j++) row[j] = (coarse[r0 + j] + 6 * coarse[r1 + j] + coarse[r2 + j]) * 0.125;
    } else {
      const r1 = Math.min(chh - 1, i) * n, r2 = Math.min(chh - 1, i + 1) * n;
      for (let j = 0; j < n; j++) row[j] = (coarse[r1 + j] + coarse[r2 + j]) * 0.5;
    }
    for (let x = 0; x < w; x++) {
      const j = x >> 1, o = (y * w + x) * c;
      if ((x & 1) === 0) {
        const a0 = Math.max(0, j - 1) * c, a1 = Math.min(cw - 1, j) * c, a2 = Math.min(cw - 1, j + 1) * c;
        for (let k = 0; k < c; k++) out[o + k] = fine[o + k] + sign * (row[a0 + k] + 6 * row[a1 + k] + row[a2 + k]) * 0.125;
      } else {
        const a1 = Math.min(cw - 1, j) * c, a2 = Math.min(cw - 1, j + 1) * c;
        for (let k = 0; k < c; k++) out[o + k] = fine[o + k] + sign * (row[a1 + k] + row[a2 + k]) * 0.5;
      }
    }
  }
};

/** Laplacian-pyramid fusion: keep the coefficient whose 3x3 neighbourhood has the most detail energy. */
const fuse: K = (a, y0, y1) => {
  const lap: Float32Array = a.lap, bestE: Float32Array = a.bestE, bestL: Float32Array = a.bestL; const w: number = a.w, h: number = a.h, c: number = a.c;
  for (let y = y0; y < y1; y++) for (let x = 0; x < w; x++) {
    let e = 0;
    for (let dy = -1; dy <= 1; dy++) { const yy = y + dy < 0 ? 0 : y + dy >= h ? h - 1 : y + dy;
      for (let dx = -1; dx <= 1; dx++) { const xx = x + dx < 0 ? 0 : x + dx >= w ? w - 1 : x + dx; const i = (yy * w + xx) * c; for (let k = 0; k < c; k++) e += Math.abs(lap[i + k]); } }
    const p = y * w + x;
    if (e > bestE[p]) { bestE[p] = e; const i = p * c; for (let k = 0; k < c; k++) bestL[i + k] = lap[i + k]; }
  }
};

/** Luminance plane from an interleaved image. */
const lum: K = (a, y0, y1) => {
  const src: Float32Array = a.src, dst: Float32Array = a.dst; const w: number = a.w, c: number = a.c;
  if (c === 1) { dst.set(src.subarray(y0 * w, y1 * w), y0 * w); return; }
  for (let i = y0 * w, e = y1 * w, j = y0 * w * c; i < e; i++, j += c) dst[i] = 0.2126 * src[j] + 0.7152 * src[j + 1] + 0.0722 * src[j + 2];
};

/** Sum-modified Laplacian focus measure of a luminance plane. */
const sml: K = (a, y0, y1) => {
  const src: Float32Array = a.src, dst: Float32Array = a.dst; const w: number = a.w, h: number = a.h;
  for (let y = y0; y < y1; y++) { const yu = (y > 0 ? y - 1 : y) * w, yd = (y < h - 1 ? y + 1 : y) * w, yc = y * w;
    for (let x = 0; x < w; x++) { const v = 2 * src[yc + x]; const l = src[yc + (x > 0 ? x - 1 : x)], r = src[yc + (x < w - 1 ? x + 1 : x)];
      dst[yc + x] = Math.abs(v - l - r) + Math.abs(v - src[yu + x] - src[yd + x]); } }
};

/** Sharpness-weighted accumulation (weighted-average focus stacking). */
const weightAccum: K = (a, y0, y1) => {
  const img: Float32Array = a.img, focus: Float32Array = a.focus, accC: Float32Array = a.accC, accW: Float32Array = a.accW; const w: number = a.w, c: number = a.c;
  const power: number = a.power, scale: number = a.scale;
  for (let p = y0 * w, e = y1 * w; p < e; p++) {
    const wt = Math.pow(focus[p] * scale + 1e-4, power); accW[p] += wt; const i = p * c;
    for (let k = 0; k < c; k++) accC[i + k] += img[i + k] * wt;
  }
};

/** Dark subtraction and flat division in place. */
const calib: K = (a, y0, y1) => {
  const img: Float32Array = a.img; const dark: Float32Array | undefined = a.dark, flat: Float32Array | undefined = a.flat; const n = a.w * a.c;
  for (let i = y0 * n, e = y1 * n; i < e; i++) { let v = img[i]; if (dark) v -= dark[i]; if (flat) { const f = flat[i]; v = f > 0.05 ? v / f : v; } img[i] = v; }
};

/** Per-pixel finishing steps over the accumulators. */
const finalize: K = (a, y0, y1) => {
  const w: number = a.w, c: number = a.c; const op: string = a.op;
  if (op === 'scale') { const acc: Float32Array = a.acc, s: number = a.s; for (let i = y0 * w * c, e = y1 * w * c; i < e; i++) acc[i] *= s; return; }
  if (op === 'cleanmax') { // star trails: average where the scene is static, maximum where something bright passed through
    const acc: Float32Array = a.acc, mean: Float32Array = a.mean, cnt: Float32Array = a.cnt; const lo: number = a.lo, hi: number = a.hi;
    for (let p = y0 * w, e = y1 * w; p < e; p++) { const i = p * c; let d = 0; const n = cnt[p]; if (n < 1) continue; // masked in every frame: nothing to average
      for (let k = 0; k < c; k++) { mean[i + k] /= n; d += (acc[i + k] - mean[i + k]) * (c === 1 ? 1 : k === 0 ? 0.2126 : k === 1 ? 0.7152 : 0.0722); }
      let t = (d - lo) / (hi - lo); t = t < 0 ? 0 : t > 1 ? 1 : t; t = t * t * (3 - 2 * t);
      for (let k = 0; k < c; k++) acc[i + k] = mean[i + k] + (acc[i + k] - mean[i + k]) * t; }
    return;
  }
  if (op === 'clamp') { const acc: Float32Array = a.acc, mx: Float32Array = a.mx, mn: Float32Array = a.mn; let n = 0; for (let i = y0 * w * c, e = y1 * w * c; i < e; i++) { const v = acc[i]; if (v > mx[i]) { acc[i] = mx[i]; n++; } else if (v < mn[i]) { acc[i] = mn[i]; n++; } } return n; }
  if (op === 'weighted') { const accC: Float32Array = a.accC, accW: Float32Array = a.accW;
    for (let p = y0 * w, e = y1 * w; p < e; p++) { const inv = accW[p] > 0 ? 1 / accW[p] : 0; const i = p * c; for (let k = 0; k < c; k++) accC[i + k] *= inv; } return; }
  const sum: Float32Array = a.sum, cnt: Float32Array = a.cnt;
  if (op === 'mean') { for (let p = y0 * w, e = y1 * w; p < e; p++) { const n = cnt[p], i = p * c; for (let k = 0; k < c; k++) sum[i + k] = n > 0 ? sum[i + k] / n : 0; } return; }
  const mx: Float32Array = a.mx, mn: Float32Array = a.mn;
  if (op === 'trimmed') {
    for (let p = y0 * w, e = y1 * w; p < e; p++) { const n = cnt[p], i = p * c;
      for (let k = 0; k < c; k++) sum[i + k] = n >= 3 ? (sum[i + k] - mx[i + k] - mn[i + k]) / (n - 2) : n > 0 ? sum[i + k] / n : 0; }
    return;
  }
  if (op === 'robust') { // sum <- mean, sumsq <- std, both estimated without the per-pixel extremes; mx/mn cleared for reuse
    const sumsq: Float32Array = a.sumsq; const corr: number[] = a.corr; const floor: number[] = a.floor;
    for (let p = y0 * w, e = y1 * w; p < e; p++) { const n = cnt[p], i = p * c;
      for (let k = 0; k < c; k++) {
        let m: number, v: number;
        if (n >= 4) { const t = n - 2; m = (sum[i + k] - mx[i + k] - mn[i + k]) / t; v = (sumsq[i + k] - mx[i + k] * mx[i + k] - mn[i + k] * mn[i + k]) / t - m * m; v = v > 0 ? Math.sqrt(v) * corr[Math.min(corr.length - 1, n)] : 0; }
        else if (n > 0) { m = sum[i + k] / n; v = Infinity; } else { m = 0; v = Infinity; }
        // A sigma estimated from a handful of samples can come out absurdly small (thin coverage near the borders);
        // never let it fall below the measured sky noise, or nearly everything there would be rejected.
        sum[i + k] = m; sumsq[i + k] = v < floor[k] ? floor[k] : v; mx[i + k] = 0; mn[i + k] = 0;
      } }
    return;
  }
  if (op === 'clipmean') { // sum2/cnt2 with fallback to the robust mean where everything was rejected
    const sum2: Float32Array = a.sum2, cnt2: Float32Array = a.cnt2, mean: Float32Array = a.mean;
    for (let i = y0 * w * c, e = y1 * w * c; i < e; i++) sum2[i] = cnt2[i] > 0 ? sum2[i] / cnt2[i] : mean[i];
    return;
  }
  throw new Error('finalize: unknown op ' + op);
};

/** Display-referred adjustments in place on a 3-channel image (export). */
const adjust: K = (a, y0, y1) => {
  const img: Float32Array = a.img; const w: number = a.w; const p = a.params;
  for (let i = y0 * w * 3, e = y1 * w * 3; i < e; i += 3) applyAdjust(img[i], img[i + 1], img[i + 2], p, img, i);
};

/** Fill rows of a buffer with a constant. */
const fill: K = (a, y0, y1) => { (a.buf as Float32Array).fill(a.value, y0 * a.stride, y1 * a.stride); };

export const kernels: Record<string, K> = { accum, warpAccum, warp, convH, convV, up2, fuse, lum, sml, weightAccum, calib, finalize, adjust, fill };
