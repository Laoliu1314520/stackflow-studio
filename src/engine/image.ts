// Basic image containers and single-threaded helpers. All pixel data is linear light, 0..1, interleaved.

export interface Img { w: number; h: number; c: number; data: Float32Array }

export const sharedF32 = (n: number): Float32Array => new Float32Array(new SharedArrayBuffer(n * 4));
export const allocImg = (w: number, h: number, c: number): Img => ({ w, h, c, data: sharedF32(w * h * c) });

const SRGB8 = new Float32Array(256);
for (let i = 0; i < 256; i++) { const v = i / 255; SRGB8[i] = v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }
let SRGB16: Float32Array | null = null;
export function srgb8Lut(): Float32Array { return SRGB8; }
export function srgb16Lut(): Float32Array {
  if (!SRGB16) {
    SRGB16 = new Float32Array(65536);
    for (let i = 0; i < 65536; i++) { const v = i / 65535; SRGB16[i] = v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }
  }
  return SRGB16;
}
export const linearToSrgb = (v: number): number => (v <= 0 ? 0 : v >= 1 ? 1 : v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);

/** 4096-entry linear -> sRGB 8-bit table for fast preview encoding. */
let ENC: Uint8Array | null = null;
export function encodeLut(): Uint8Array {
  if (!ENC) { ENC = new Uint8Array(4097); for (let i = 0; i <= 4096; i++) ENC[i] = Math.round(linearToSrgb(i / 4096) * 255); }
  return ENC;
}

export const LUM = [0.2126, 0.7152, 0.0722];

export function luminance(img: Img, out?: Float32Array): Float32Array {
  const { w, h, c, data } = img; const n = w * h; const l = out ?? new Float32Array(n);
  if (c === 1) { l.set(data.subarray(0, n)); return l; }
  for (let i = 0, j = 0; i < n; i++, j += c) l[i] = 0.2126 * data[j] + 0.7152 * data[j + 1] + 0.0722 * data[j + 2];
  return l;
}

/** Box-average downsample of a single-channel plane by an integer factor. */
export function binPlane(src: Float32Array, w: number, h: number, f: number): { data: Float32Array; w: number; h: number } {
  if (f <= 1) return { data: src, w, h };
  const ow = Math.floor(w / f), oh = Math.floor(h / f); const out = new Float32Array(ow * oh); const inv = 1 / (f * f);
  for (let y = 0; y < oh; y++) for (let x = 0; x < ow; x++) {
    let s = 0;
    for (let dy = 0; dy < f; dy++) { const r = (y * f + dy) * w + x * f; for (let dx = 0; dx < f; dx++) s += src[r + dx]; }
    out[y * ow + x] = s * inv;
  }
  return { data: out, w: ow, h: oh };
}

/** Max-pool downsample: keeps thin bright lines visible in small proxies. */
export function maxPoolPlane(src: Float32Array, w: number, h: number, f: number): { data: Float32Array; w: number; h: number } {
  if (f <= 1) return { data: src, w, h };
  const ow = Math.floor(w / f), oh = Math.floor(h / f); const out = new Float32Array(ow * oh);
  for (let y = 0; y < oh; y++) for (let x = 0; x < ow; x++) {
    let m = -Infinity;
    for (let dy = 0; dy < f; dy++) { const r = (y * f + dy) * w + x * f; for (let dx = 0; dx < f; dx++) { const v = src[r + dx]; if (v > m) m = v; } }
    out[y * ow + x] = m;
  }
  return { data: out, w: ow, h: oh };
}

/** Box downsample of an interleaved image by an integer factor (used for previews and view pyramids). */
export function binImg(img: Img, f: number): Img {
  if (f <= 1) return img;
  const { w, h, c, data } = img; const ow = Math.max(1, Math.floor(w / f)), oh = Math.max(1, Math.floor(h / f));
  const out = new Float32Array(ow * oh * c); const inv = 1 / (f * f);
  for (let y = 0; y < oh; y++) for (let x = 0; x < ow; x++) {
    const o = (y * ow + x) * c;
    for (let dy = 0; dy < f; dy++) {
      let r = ((y * f + dy) * w + x * f) * c;
      for (let dx = 0; dx < f; dx++) for (let k = 0; k < c; k++) out[o + k] += data[r++];
    }
    for (let k = 0; k < c; k++) out[o + k] *= inv;
  }
  return { w: ow, h: oh, c, data: out };
}

/** In-place quickselect; returns the k-th smallest value of a (a is reordered). */
export function quickselect(a: Float32Array | number[], k: number, n = a.length): number {
  let lo = 0, hi = n - 1;
  while (lo < hi) {
    const p = a[(lo + hi) >> 1]; let i = lo, j = hi;
    while (i <= j) { while (a[i] < p) i++; while (a[j] > p) j--; if (i <= j) { const t = a[i]; a[i] = a[j]; a[j] = t; i++; j--; } }
    if (k <= j) hi = j; else if (k >= i) lo = i; else break;
  }
  return a[k];
}

/** Median and MAD-based sigma from a strided sample of a plane (robust, fast). */
export function robustStats(src: ArrayLike<number>, n = src.length, offset = 0, stride = 1, maxSamples = 200000): { median: number; sigma: number; mad: number } {
  const count = Math.floor((n - offset + stride - 1) / stride); const step = Math.max(1, Math.floor(count / maxSamples));
  const m = Math.ceil(count / step); const s = new Float32Array(m); let k = 0;
  for (let i = 0; i < count && k < m; i += step) { const v = src[offset + i * stride]; if (v === v) s[k++] = v; }
  if (k === 0) return { median: 0, sigma: 0, mad: 0 };
  const median = quickselect(s, k >> 1, k);
  for (let i = 0; i < k; i++) s[i] = Math.abs(s[i] - median);
  const mad = quickselect(s, k >> 1, k);
  return { median, mad, sigma: mad * 1.4826 };
}

export function gaussKernel(sigma: number): Float32Array {
  const r = Math.max(1, Math.ceil(sigma * 2.5)); const k = new Float32Array(2 * r + 1); let s = 0;
  for (let i = -r; i <= r; i++) { k[i + r] = Math.exp(-(i * i) / (2 * sigma * sigma)); s += k[i + r]; }
  for (let i = 0; i < k.length; i++) k[i] /= s;
  return k;
}

/** Separable blur of a single-channel plane (single-threaded; used on proxies). */
export function blurPlane(src: Float32Array, w: number, h: number, sigma: number): Float32Array {
  const k = gaussKernel(sigma), r = (k.length - 1) >> 1; const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let s = 0; for (let i = -r; i <= r; i++) { const xx = x + i < 0 ? 0 : x + i >= w ? w - 1 : x + i; s += src[y * w + xx] * k[i + r]; }
    tmp[y * w + x] = s;
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let s = 0; for (let i = -r; i <= r; i++) { const yy = y + i < 0 ? 0 : y + i >= h ? h - 1 : y + i; s += tmp[yy * w + x] * k[i + r]; }
    out[y * w + x] = s;
  }
  return out;
}

/** 3x3 (radius 1) or larger square max filter on a plane. */
export function maxFilterPlane(src: Float32Array, w: number, h: number, r: number): Float32Array {
  const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let m = -Infinity; const a = Math.max(0, x - r), b = Math.min(w - 1, x + r);
    for (let i = a; i <= b; i++) { const v = src[y * w + i]; if (v > m) m = v; }
    tmp[y * w + x] = m;
  }
  for (let y = 0; y < h; y++) { const a = Math.max(0, y - r), b = Math.min(h - 1, y + r);
    for (let x = 0; x < w; x++) { let m = -Infinity; for (let i = a; i <= b; i++) { const v = tmp[i * w + x]; if (v > m) m = v; } out[y * w + x] = m; }
  }
  return out;
}

// --- half-float conversion for viewer tiles -------------------------------------------------
const f32 = new Float32Array(1), u32 = new Uint32Array(f32.buffer);
const BASE = new Uint16Array(512), SHIFT = new Uint8Array(512);
for (let i = 0; i < 256; i++) {
  const e = i - 127;
  if (e < -24) { BASE[i] = 0; BASE[i | 256] = 0x8000; SHIFT[i] = SHIFT[i | 256] = 24; }
  else if (e < -14) { BASE[i] = 0x0400 >> (-e - 14); BASE[i | 256] = (0x0400 >> (-e - 14)) | 0x8000; SHIFT[i] = SHIFT[i | 256] = -e - 1; }
  else if (e <= 15) { BASE[i] = (e + 15) << 10; BASE[i | 256] = ((e + 15) << 10) | 0x8000; SHIFT[i] = SHIFT[i | 256] = 13; }
  else { BASE[i] = 0x7c00; BASE[i | 256] = 0xfc00; SHIFT[i] = SHIFT[i | 256] = i === 255 ? 13 : 24; }
}
export function toHalf(v: number): number { f32[0] = v; const x = u32[0]; const e = (x >> 23) & 0x1ff; return BASE[e] + ((x & 0x007fffff) >> SHIFT[e]); }

/**
 * Pixel noise of a plane, insensitive to gradients, stars and nebulae: the robust spread of differences between
 * pixels three apart (far enough that resampling does not correlate them), divided by sqrt(2).
 */
export function noiseEstimate(lum: Float32Array, w: number, h: number): number {
  const step = Math.max(1, Math.floor(Math.sqrt((w * h) / 150000))); const d: number[] = [];
  for (let y = 0; y < h; y += step) for (let x = 0; x + 3 < w; x += step) d.push(lum[y * w + x + 3] - lum[y * w + x]);
  return d.length ? robustStats(d).sigma / Math.SQRT2 : 0;
}
