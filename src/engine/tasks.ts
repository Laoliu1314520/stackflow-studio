// Whole-frame tasks. They run inside worker threads (or inline when the pool has no workers).
import sharp from 'sharp';
import { mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { FrameMeta, FrameQuality } from '../shared/types';
import { autoStretch, mtf, stretchToMtf } from '../shared/adjust';
import { decodeImage, decodePreview } from './decode';
import { binImg, binPlane, encodeLut, luminance, maxPoolPlane, noiseEstimate, robustStats, sharedF32, srgb8Lut, type Img } from './image';
import { kernels } from './kernels';
import { detectStars, type StarField } from './stars';
import { detectStreaks, trailCandidates, type Candidate, type Streak } from './streaks';
import { photoMetrics, videoFrame } from './photo';
import type { PhotoMetrics } from '../shared/tools';

export interface TaskResult<T = any> { value: T; transfer?: ArrayBuffer[] }

/** Encodes a linear image to 8-bit sRGB, optionally with an automatic stretch for scene-linear sources. */
export function toDisplay8(img: Img, stretch: boolean): Buffer {
  const { w, h, c, data } = img; const out = Buffer.alloc(w * h * 3); const lut = encodeLut();
  let black = 0, m = 0.5;
  if (stretch) { const l = luminance(img); const st = robustStats(l); const a = autoStretch([st.median], [st.mad]); black = a.blacks; m = stretchToMtf(a.stretch); }
  for (let i = 0, n = w * h; i < n; i++) for (let k = 0; k < 3; k++) {
    let v = data[i * c + Math.min(k, c - 1)]; if (stretch) v = mtf((v - black) / (1 - black), m);
    out[i * 3 + k] = lut[v <= 0 ? 0 : v >= 1 ? 4096 : (v * 4096) | 0];
  }
  return out;
}

export interface AnalyzeArgs { path: string; thumbPath: string; thumbSize: number }
export interface AnalyzeResult { meta: FrameMeta; quality: FrameQuality; thumb: string }

/** Thumbnail + quality metrics from a reduced-size decode. */
async function analyze(a: AnalyzeArgs): Promise<TaskResult<AnalyzeResult>> {
  const { img, meta, linearSource } = await decodePreview(a.path, 1600);
  const f = Math.max(1, Math.ceil(Math.max(img.w, img.h) / a.thumbSize)); const small = binImg(img, f);
  await mkdir(dirname(a.thumbPath), { recursive: true });
  await sharp(toDisplay8(small, linearSource), { raw: { width: small.w, height: small.h, channels: 3 } }).jpeg({ quality: 84 }).toFile(a.thumbPath);
  const lum = luminance(img); const field = detectStars(lum, img.w, img.h, { sigma: 5, max: 400 });
  const scale = meta.width / img.w; const fw = field.stars.map((s) => s.fwhm).sort((p, q) => p - q);
  // Sharpness: mean of the strongest 2% of the focus measure (robust to large out-of-focus areas).
  const smlBuf = new Float32Array(img.w * img.h); kernels.sml({ src: lum, dst: smlBuf, w: img.w, h: img.h }, 0, img.h);
  const sorted = smlBuf.slice().sort(); const top = Math.max(1, Math.floor(sorted.length * 0.02)); let acc = 0; for (let i = sorted.length - top; i < sorted.length; i++) acc += sorted[i];
  // Clipping and star shape complete the per-frame measurements; judging them against the
  // rest of the project happens in shared/assess.ts.
  let clip = 0; for (let i = 0, n = img.w * img.h; i < n; i++) if (img.data[i * 3] >= 0.98 || img.data[i * 3 + 1] >= 0.98 || img.data[i * 3 + 2] >= 0.98) clip++;
  const round = field.stars.filter((s) => s.peak < 0.9); const ecc = round.map((s) => s.ecc).sort((p, q) => p - q); let cs = 0, sn = 0, en = 0; for (const s of round) { if (s.ecc > 0.45) { cs += Math.cos(2 * s.theta); sn += Math.sin(2 * s.theta); en++; } }
  const quality: FrameQuality = { stars: field.stars.length, fwhm: fw.length ? fw[fw.length >> 1] * scale : undefined, background: field.background, noise: field.noise, sharpness: acc / top,
    clipped: clip / (img.w * img.h), eccentricity: ecc.length >= 5 ? ecc[ecc.length >> 1] : undefined, elongCoherence: en >= 5 ? Math.hypot(cs, sn) / en : undefined };
  return { value: { meta, quality, thumb: a.thumbPath } };
}

export interface DecodeArgs {
  path: string; demosaic: 'fast' | 'quality';
  dark?: Float32Array; flat?: Float32Array; calibW?: number; calibH?: number;
  /** Max-pooled luminance proxy with this long edge (streak detection). */
  streakProxy?: number;
  /** Box-binned luminance proxy with this long edge (alignment of focus stacks). */
  alignProxy?: number;
  stars?: { sigma: number; max: number };
  stats?: boolean;
  /** A frame buffer the pipeline no longer needs; reused when the size matches. */
  reuse?: Float32Array;
}
export interface Proxy { data: Float32Array; w: number; h: number; f: number }
export interface DecodeResult { img: Img; meta: FrameMeta; streakProxy?: Proxy; alignProxy?: Proxy; field?: StarField; median?: number[]; sigma?: number[]; lumMedian?: number; lumSigma?: number; /** pixel noise of the luminance, free of gradients and stars */ noise?: number }

async function decode(a: DecodeArgs): Promise<TaskResult<DecodeResult>> {
  const { img, meta } = await decodeImage(a.path, { demosaic: a.demosaic, target: a.reuse });
  if (a.dark || a.flat) {
    if (a.calibW !== img.w || a.calibH !== img.h) throw new Error(`Calibration frames are ${a.calibW}×${a.calibH} but this frame is ${img.w}×${img.h}`);
    kernels.calib({ img: img.data, dark: a.dark, flat: a.flat, w: img.w, c: img.c }, 0, img.h);
  }
  const res: DecodeResult = { img, meta }; const transfer: ArrayBuffer[] = [];
  if (a.streakProxy || a.alignProxy || a.stars || a.stats) {
    const lum = luminance(img); const long = Math.max(img.w, img.h);
    if (a.streakProxy) { const f = Math.max(1, Math.ceil(long / a.streakProxy)); const p = maxPoolPlane(lum, img.w, img.h, f); const data = f === 1 ? p.data.slice() : p.data; res.streakProxy = { ...p, data, f }; transfer.push(data.buffer as ArrayBuffer); }
    if (a.alignProxy) { const f = Math.max(1, Math.ceil(long / a.alignProxy)); const p = binPlane(lum, img.w, img.h, f); const data = f === 1 ? p.data.slice() : p.data; res.alignProxy = { ...p, data, f }; transfer.push(data.buffer as ArrayBuffer); }
    if (a.stars) {
      // Detect on a 2x binned plane for large frames: faster, and noise is halved; centroids stay sub-pixel.
      const f = long > 3000 ? 2 : 1; const p = binPlane(lum, img.w, img.h, f); const field = detectStars(p.data, p.w, p.h, a.stars);
      if (f > 1) for (const s of field.stars) { s.x = s.x * f + (f - 1) / 2; s.y = s.y * f + (f - 1) / 2; s.fwhm *= f; }
      res.field = field;
    }
    if (a.stats) {
      const st = robustStats(lum); res.lumMedian = st.median; res.lumSigma = st.sigma; res.noise = noiseEstimate(lum, img.w, img.h); res.median = []; res.sigma = [];
      for (let k = 0; k < img.c; k++) { const s = robustStats(img.data, img.data.length, k, img.c); res.median.push(s.median); res.sigma.push(s.sigma); }
    }
  }
  return { value: res, transfer };
}

export interface ScanProxy { data: Float32Array; w: number; h: number; /** proxy pixel to full-resolution pixel: x_full = x * sx + ox */ sx: number; sy: number; ox: number; oy: number }
/**
 * Max-pooled luminance at reduced size for the trail scan. Camera RAW files use their embedded JPEG, JPEGs shrink while loading, so this is
 * many times cheaper than a full decode: the whole sequence can be checked before stacking.
 */
async function scanProxy(a: { path: string; size: number }): Promise<TaskResult<ScanProxy>> {
  const { img, meta, source } = await decodePreview(a.path, a.size * 2);
  const lum = luminance(img); const f = Math.max(1, Math.ceil(Math.max(img.w, img.h) / a.size)); const p = maxPoolPlane(lum, img.w, img.h, f);
  const data = sharedF32(p.w * p.h); data.set(p.data.subarray(0, p.w * p.h));
  // The preview may be a slightly smaller, centred crop of what the full decode returns (camera JPEG against the RAW area).
  const srcW = source?.w ?? meta.width, srcH = source?.h ?? meta.height; const sx = (srcW / img.w) * f, sy = (srcH / img.h) * f;
  return { value: { data, w: p.w, h: p.h, sx, sy, ox: (meta.width - srcW) / 2 + (sx - 1) / 2, oy: (meta.height - srcH) / 2 + (sy - 1) / 2 } };
}
async function detectTrails(a: { cur: Float32Array; prev: Float32Array | null; next: Float32Array | null; w: number; h: number; sigma: number; minLength: number }): Promise<TaskResult<Streak[]>> {
  return { value: detectStreaks(a.cur, a.prev, a.next, a.w, a.h, { sigma: a.sigma, minLength: a.minLength }) };
}

async function candidates(a: { cur: Float32Array; prev: Float32Array | null; next: Float32Array | null; w: number; h: number; sigma: number; minLength: number }): Promise<TaskResult<Candidate[]>> {
  return { value: trailCandidates(a.cur, a.prev, a.next, a.w, a.h, { sigma: a.sigma, minLength: a.minLength }) };
}

export interface PhotoResult { meta: FrameMeta; m: PhotoMetrics; thumb: string }
/** The picture as it is shown: files that hold raw sensor values (no camera preview inside, or FITS) get the automatic stretch first. */
function shown(img: Img, linearSource: boolean): Img { if (!linearSource) return img; const lut = srgb8Lut(); return { w: img.w, h: img.h, c: 3, data: Float32Array.from(toDisplay8(img, true), (v) => lut[v]) }; }
/** Measurements and a thumbnail of one ordinary photograph (tools: pick the best, sort a shoot, time-lapse). */
async function photo(a: { path: string; thumbPath: string }): Promise<TaskResult<PhotoResult>> {
  const { img, meta, linearSource } = await decodePreview(a.path, 2048);
  // Sharpness is judged at half the photograph's own size or smaller, never pixel for pixel: at full size no lens draws a one-pixel edge.
  const big = Math.max(img.w, img.h); const view = big >= 1024 && big > Math.max(meta.width, meta.height) / 1.9 ? binImg(img, 2) : img; const m = photoMetrics(shown(view, linearSource));
  const f = Math.max(1, Math.ceil(Math.max(img.w, img.h) / 360)); const small = binImg(img, f); await mkdir(dirname(a.thumbPath), { recursive: true });
  await sharp(toDisplay8(small, linearSource), { raw: { width: small.w, height: small.h, channels: 3 } }).jpeg({ quality: 82 }).toFile(a.thumbPath);
  return { value: { meta, m, thumb: a.thumbPath } };
}
/** A larger copy for looking closely (comparing two shots): at most `size` pixels on the long side, as a JPEG in the cache. */
async function pview(a: { path: string; out: string; size: number }): Promise<TaskResult<{ path: string; width: number; height: number }>> {
  const { img, linearSource } = await decodePreview(a.path, a.size); await mkdir(dirname(a.out), { recursive: true });
  await sharp(toDisplay8(img, linearSource), { raw: { width: img.w, height: img.h, channels: 3 } }).jpeg({ quality: 90 }).toFile(a.out); return { value: { path: a.out, width: img.w, height: img.h } };
}
// ---- composites made from the pictures as shown (for raw files: the full-size preview the camera stored inside) ----
/** The whole picture as 8-bit RGB. */
async function rgb8(path: string, maxSize = 100000): Promise<{ data: Buffer; w: number; h: number }> { const { img, linearSource } = await decodePreview(path, maxSize); return { data: toDisplay8(img, linearSource), w: img.w, h: img.h }; }
async function psize(a: { path: string }): Promise<TaskResult<{ w: number; h: number }>> { const r = await rgb8(a.path); return { value: { w: r.w, h: r.h } }; }
/** A reduced copy as 8-bit RGB in shared memory (for working out where things moved). */
async function prgb(a: { path: string; size: number }): Promise<TaskResult<{ data: Uint8Array; w: number; h: number }>> { const r = await rgb8(a.path, a.size); const out = new Uint8Array(new SharedArrayBuffer(r.data.length)); out.set(r.data); return { value: { data: out, w: r.w, h: r.h } }; }
/** Copies the rectangle x0..x1, y0..y1 of a photograph into the shared picture `out` (time slice). */
async function sliceBand(a: { path: string; out: Uint8Array; w: number; h: number; x0: number; x1: number; y0: number; y1: number }): Promise<TaskResult<boolean>> {
  const r = await rgb8(a.path); if (r.w !== a.w || r.h !== a.h) throw new Error(`This frame is ${r.w} × ${r.h}; the first one is ${a.w} × ${a.h}`);
  for (let y = a.y0; y < a.y1; y++) a.out.set(r.data.subarray((y * a.w + a.x0) * 3, (y * a.w + a.x1) * 3), (y * a.w + a.x0) * 3); return { value: true };
}
/** Blends a photograph into the shared picture `out` where `mask` (a reduced-size map, 0..1) says the subject is (action sequence); `mask` null copies it whole. */
async function pasteFrame(a: { path: string; out: Uint8Array; w: number; h: number; mask: Float32Array | null; mw: number; mh: number }): Promise<TaskResult<boolean>> {
  const r = await rgb8(a.path); if (r.w !== a.w || r.h !== a.h) throw new Error(`This frame is ${r.w} × ${r.h}; the first one is ${a.w} × ${a.h}`);
  if (!a.mask) { a.out.set(r.data); return { value: true }; }
  const { mask, mw, mh, w, h } = a; const sx = mw / w, sy = mh / h;
  for (let y = 0; y < h; y++) { const fy = Math.min(mh - 1.001, Math.max(0, (y + 0.5) * sy - 0.5)), y0 = Math.floor(fy), ty = fy - y0;
    for (let x = 0; x < w; x++) { const fx = Math.min(mw - 1.001, Math.max(0, (x + 0.5) * sx - 0.5)), x0 = Math.floor(fx), tx = fx - x0; const i = y0 * mw + x0; const m = (mask[i] * (1 - tx) + mask[i + 1] * tx) * (1 - ty) + (mask[i + mw] * (1 - tx) + mask[i + mw + 1] * tx) * ty; if (m <= 0.004) continue; const o = (y * w + x) * 3;
      a.out[o] = a.out[o] + (r.data[o] - a.out[o]) * m; a.out[o + 1] = a.out[o + 1] + (r.data[o + 1] - a.out[o + 1]) * m; a.out[o + 2] = a.out[o + 2] + (r.data[o + 2] - a.out[o + 2]) * m; } }
  return { value: true };
}
/** Writes the shared 8-bit picture as a JPEG (quality 95), or as PNG or TIFF when the file name says so. */
async function saveRgb(a: { data: Uint8Array; w: number; h: number; out: string }): Promise<TaskResult<number>> {
  await mkdir(dirname(a.out), { recursive: true }); const im = sharp(Buffer.from(a.data.buffer, a.data.byteOffset, a.data.byteLength), { raw: { width: a.w, height: a.h, channels: 3 }, limitInputPixels: false });
  const info = await (/\.png$/i.test(a.out) ? im.png() : /\.tiff?$/i.test(a.out) ? im.tiff({ compression: 'lzw' }) : im.jpeg({ quality: 95, chromaSubsampling: '4:4:4' })).toFile(a.out); return { value: info.size };
}
/** One video frame: the photograph filling width×height, brightness corrected, as 8-bit RGBA. */
async function vframe(a: { path: string; width: number; height: number; gain: number }): Promise<TaskResult<{ data: ArrayBuffer }>> {
  const { img, linearSource } = await decodePreview(a.path, Math.max(a.width, a.height) * 2);
  const src = shown(img, linearSource);
  const lut = new Uint8Array(4097); const enc = encodeLut(); for (let i = 0; i <= 4096; i++) lut[i] = enc[i];
  const out = videoFrame(src, a.width, a.height, a.gain, lut); return { value: { data: out.buffer as ArrayBuffer }, transfer: [out.buffer as ArrayBuffer] };
}

export const tasks: Record<string, (a: any) => Promise<TaskResult>> = { analyze, decode, scanProxy, detectTrails, candidates, photo, vframe, pview, psize, prgb, sliceBand, pasteFrame, saveRgb };
