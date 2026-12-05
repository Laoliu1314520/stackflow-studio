// Whole-frame tasks. They run inside worker threads (or inline when the pool has no workers).
import sharp from 'sharp';
import { mkdir, rename, rm } from 'node:fs/promises';
import { basename, dirname } from 'node:path';
import type { FrameMeta, FrameQuality } from '../shared/types';
import { autoStretch, mtf, stretchToMtf } from '../shared/adjust';
import { decodeImage, decodePreview, decodeRgb8 } from './decode';
import { binImg, binPlane, encodeLut, luminance, maxPoolPlane, noiseEstimate, robustStats, sharedF32, srgb8Lut, type Img } from './image';
import { kernels } from './kernels';
import { detectStars, type StarField } from './stars';
import { detectStreaks, trailCandidates, type Candidate, type Streak } from './streaks';
import { photoMetrics, videoFrame } from './photo';
import { prepLuma } from './shift';
import { fuseExposures } from './fuse';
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
/** How the picture tools write a JPEG. The Huffman tables are not optimised: to do that the encoder holds the whole picture's coefficients in memory (over 1 GB more for a picture of 180 megapixels, measured), for a file a few per cent smaller. */
const JPEG_BIG = { quality: 95, chromaSubsampling: '4:4:4', optimiseCoding: false } as const;
/** Why a photograph could not be read, with its name: the picture tools read many files, and "unsupported image format" alone does not say which one. */
export function unreadable(path: string, e: any): Error {
  const msg = String(e?.message ?? e), name = basename(path); if (/Cancelled/.test(msg)) return e instanceof Error ? e : new Error(msg);
  if (/is missing|ENOENT|no such file/i.test(msg)) return new Error(`${name} is no longer where it was (moved, renamed, or on a drive that was removed)`);
  if (/unsupported image format|premature end|corrupt|bad seek|not a known|invalid|could not be opened|could not be decoded|VipsJpeg|vips/i.test(msg)) return new Error(`${name} could not be read: it is damaged, empty, or not a picture this program can open`);
  return new Error(`${name} could not be read: ${msg}`);
}
const sameSize = (path: string, r: { w: number; h: number }, w: number, h: number) => { if (r.w !== w || r.h !== h) throw new Error(`The frames are not all the same size (${basename(path)} is ${r.w} × ${r.h}, the others are ${w} × ${h})`); };
async function rgb8(path: string, maxSize = 100000): Promise<{ data: Buffer; w: number; h: number }> {
  try { const direct = await decodeRgb8(path, maxSize); if (direct) return direct; const { img, linearSource } = await decodePreview(path, maxSize); return { data: toDisplay8(img, linearSource), w: img.w, h: img.h }; }
  catch (e) { throw unreadable(path, e); }
}
/**
 * Writes a picture so that a file of that name is replaced only by a finished picture: it is written beside it under a temporary name
 * and renamed at the end. A failure, a cancel (then the result is -1) or a full disk leaves whatever was there before, and no half-written file. On Windows a
 * virus scanner may hold a new file for a moment, so the rename is tried a few times.
 */
async function writePicture(im: ReturnType<typeof sharp>, out: string, stop?: Int32Array | null): Promise<number> {
  await mkdir(dirname(out), { recursive: true }); const part = out + '.part';
  try {
    const info = await (/\.png$/i.test(out) ? im.png() : /\.tiff?$/i.test(out) ? im.tiff({ compression: 'lzw' }) : im.jpeg(JPEG_BIG)).toFile(part);
    if (stop && Atomics.load(stop, 0)) { await rm(part, { force: true }).catch(() => {}); return -1; } // cancelled while the file was being written: nothing is put in place
    for (let t = 0; ; t++) { try { await rename(part, out); break; } catch (e: any) { if (t >= 5 || !/EPERM|EBUSY|EACCES/.test(String(e?.code))) throw new Error(/EPERM|EBUSY|EACCES/.test(String(e?.code)) ? `${basename(out)} could not be replaced: it is open in another program, or the folder cannot be written to` : String(e?.message ?? e)); await new Promise((r) => setTimeout(r, 200)); } }
    return info.size;
  } catch (e) { await rm(part, { force: true }).catch(() => {}); throw e; }
}
async function psize(a: { path: string }): Promise<TaskResult<{ w: number; h: number }>> { const r = await rgb8(a.path); return { value: { w: r.w, h: r.h } }; }
/** A reduced copy as 8-bit RGB in shared memory (for working out where things moved). */
async function prgb(a: { path: string; size: number }): Promise<TaskResult<{ data: Uint8Array; w: number; h: number }>> { const r = await rgb8(a.path, a.size); const out = new Uint8Array(new SharedArrayBuffer(r.data.length)); out.set(r.data); return { value: { data: out, w: r.w, h: r.h } }; }
/** Copies the rectangle x0..x1, y0..y1 of a photograph into the shared picture `out` (time slice). */
async function sliceBand(a: { path: string; out: Uint8Array; w: number; h: number; x0: number; x1: number; y0: number; y1: number }): Promise<TaskResult<boolean>> {
  const r = await rgb8(a.path); sameSize(a.path, r, a.w, a.h);
  for (let y = a.y0; y < a.y1; y++) a.out.set(r.data.subarray((y * a.w + a.x0) * 3, (y * a.w + a.x1) * 3), (y * a.w + a.x0) * 3); return { value: true };
}
/** For lining frames up: a reduced copy (8-bit RGB) and five full-size brightness patches (centre and four around it), prepared for comparison. */
async function alignData(a: { path: string; size: number; crop: number }): Promise<TaskResult<{ small: Uint8Array; sw: number; sh: number; w: number; h: number; crop: number; patches: Float32Array[] }>> {
  const r = await rgb8(a.path); const { w, h } = r; const f = Math.max(1, Math.ceil(Math.max(w, h) / a.size)), sw = Math.floor(w / f), sh = Math.floor(h / f); const small = new Uint8Array(new SharedArrayBuffer(sw * sh * 3));
  for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) for (let c = 0; c < 3; c++) { let s = 0; for (let yy = 0; yy < f; yy++) for (let xx = 0; xx < f; xx++) s += r.data[((y * f + yy) * w + x * f + xx) * 3 + c]; small[(y * sw + x) * 3 + c] = s / (f * f) + 0.5; }
  const c = Math.min(a.crop, w, h); const patches: Float32Array[] = [];
  for (const [fx, fy] of [[0.5, 0.5], [0.3, 0.3], [0.7, 0.3], [0.3, 0.7], [0.7, 0.7]]) { const x0 = Math.max(0, Math.min(w - c, Math.round(fx * w - c / 2))), y0 = Math.max(0, Math.min(h - c, Math.round(fy * h - c / 2))); const part = new Uint8Array(c * c * 3); for (let y = 0; y < c; y++) part.set(r.data.subarray(((y0 + y) * w + x0) * 3, ((y0 + y) * w + x0 + c) * 3), y * c * 3); const p = prepLuma(part, c, c); const sh2 = new Float32Array(new SharedArrayBuffer(p.byteLength)); sh2.set(p); patches.push(sh2); }
  return { value: { small, sw, sh, w, h, crop: c, patches } };
}
// ---- super-resolution: the frames of a burst placed on a grid twice as fine ----
/**
 * Every pixel of a frame is put where it belongs on the fine grid: its place in the reference, doubled. That place mostly falls between
 * four points of the grid, and the pixel is shared among them by how near each is (in quarters, so that sums and weights stay whole
 * numbers: a pixel that lands exactly on a point gives it weight 4). Measured on three real photographs with known shifts
 * (scripts/sr-experiment.mjs: 4, 8 and 16 frames each) this comes 1.0 to 2.7 dB closer to the scene than moving each pixel to its
 * nearest point and mixing the enlarged first frame in everywhere, and 1.3 to 4.1 dB closer than one frame enlarged.
 */
async function srSplat(a: { path: string; sum: Uint16Array; cnt: Uint8Array; w: number; h: number; dx: number; dy: number; /** where something moved in this frame or in the first one (reduced size, in the first frame's place): pixels there are not placed */ mask?: Float32Array | null; mw?: number; mh?: number }): Promise<TaskResult<boolean>> {
  const r = await rgb8(a.path); const { w, h } = a; sameSize(a.path, r, w, h); const W = 2 * w, H = 2 * h;
  // The shift is the same for every pixel, so the four shares are too.
  const ox = -2 * a.dx, oy = -2 * a.dy, bx = Math.floor(ox), by = Math.floor(oy), tx = ox - bx, ty = oy - by; const share = [Math.round(4 * (1 - tx) * (1 - ty)), Math.round(4 * tx * (1 - ty)), Math.round(4 * (1 - tx) * ty), Math.round(4 * tx * ty)];
  const mask = a.mask ?? null, mw = a.mw ?? 1, mh = a.mh ?? 1, kx = mw / w, ky = mh / h;
  for (let y = 0; y < h; y++) { const my = mask ? Math.min(mh - 1, Math.max(0, Math.round((y - a.dy) * ky))) * mw : 0; for (let x = 0; x < w; x++) { if (mask && mask[my + Math.min(mw - 1, Math.max(0, Math.round((x - a.dx) * kx)))] > 0.3) continue; const i = (y * w + x) * 3, R = r.data[i], G = r.data[i + 1], B = r.data[i + 2];
    for (let q = 0; q < 4; q++) { const wt = share[q]; if (!wt) continue; const X = 2 * x + bx + (q & 1), Y = 2 * y + by + (q >> 1); if (X < 0 || Y < 0 || X >= W || Y >= H) continue; const p = Y * W + X; if (a.cnt[p] + wt > 255) continue; const o = p * 3; a.sum[o] += wt * R; a.sum[o + 1] += wt * G; a.sum[o + 2] += wt * B; a.cnt[p] += wt; } } }
  return { value: true };
}
/** Points of the fine grid on which no pixel of any frame landed are filled from the reference frame, enlarged (bilinear). Returns how many there were. */
async function srBase(a: { path: string; sum: Uint16Array; cnt: Uint8Array; w: number; h: number }): Promise<TaskResult<number>> {
  const r = await rgb8(a.path); const { w, h } = a; sameSize(a.path, r, w, h); const W = 2 * w; let empty = 0;
  for (let Y = 0; Y < 2 * h; Y++) { const fy = Math.min(h - 1.001, Y / 2), y0 = Math.floor(fy), ty = fy - y0; for (let X = 0; X < W; X++) { if (a.cnt[Y * W + X]) continue; empty++; const fx = Math.min(w - 1.001, X / 2), x0 = Math.floor(fx), tx = fx - x0; const i = (y0 * w + x0) * 3, o = (Y * W + X) * 3; // fine point X sits at X/2 of the reference: every second one is a reference pixel itself
    for (let c = 0; c < 3; c++) a.sum[o + c] = (r.data[i + c] * (1 - tx) + r.data[i + 3 + c] * tx) * (1 - ty) + (r.data[i + w * 3 + c] * (1 - tx) + r.data[i + w * 3 + 3 + c] * tx) * ty + 0.5; a.cnt[Y * W + X] = 1; } }
  return { value: empty };
}
/** Divides the sums by the weights (in place, to save memory), restores the edge contrast that placing samples on a grid costs, and writes the file. */
async function srFinish(a: { sum: Uint16Array; cnt: Uint8Array; W: number; H: number; out: string; stop?: Int32Array }): Promise<TaskResult<number>> {
  const bytes = new Uint8Array(a.sum.buffer, a.sum.byteOffset, a.W * a.H * 3); const n = a.W * a.H; for (let p = 0; p < n; p++) { const c = a.cnt[p] || 1; const o = p * 3; const r = a.sum[o] / c, g = a.sum[o + 1] / c, b = a.sum[o + 2] / c; bytes[o] = r + 0.5; bytes[o + 1] = g + 0.5; bytes[o + 2] = b + 0.5; } // (byte i is written after sum element i has been read)
  // A pixel gathers light over its whole width, which softens the merged picture; this much sharpening came closest to the scene on real
  // photographs (scripts/sr-experiment.mjs). It is done in bands of 1024 rows, written back in place: sharpening a picture of 180
  // megapixels in one piece took more than 3 GB of memory. Each band is sharpened with 8 rows of its neighbours on either side (far more
  // than the sharpening reaches), so the bands join exactly; the rows above come from a copy made before they were overwritten.
  const W = a.W, H = a.H, row = W * 3, BAND = 1024, M = 8; let above: Uint8Array | null = null;
  for (let y0 = 0; y0 < H; y0 += BAND) { if (a.stop && Atomics.load(a.stop, 0)) return { value: -1 }; const y1 = Math.min(H, y0 + BAND), top = Math.max(0, y0 - M), bot = Math.min(H, y1 + M); const inp = Buffer.allocUnsafe((bot - top) * row); if (above) inp.set(above, 0); inp.set(bytes.subarray(y0 * row, bot * row), (y0 - top) * row);
    above = bytes.slice(Math.max(y0, y1 - M) * row, y1 * row); const out = await sharp(inp, { raw: { width: W, height: bot - top, channels: 3 }, limitInputPixels: false }).sharpen({ sigma: 0.9, m1: 0.7, m2: 1.2 }).raw().toBuffer(); bytes.set(out.subarray((y0 - top) * row, (y1 - top) * row), y0 * row); }
  return { value: await writePicture(sharp(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength), { raw: { width: a.W, height: a.H, channels: 3 }, limitInputPixels: false }), a.out, a.stop) };
}
// ---- HDR: exposure fusion at reduced size, fine detail carried over at full size ----
async function hdrSmall(a: { frames: Uint8Array[]; w: number; h: number }): Promise<TaskResult<{ fused: Float32Array[]; weights: Float32Array[] }>> { return { value: fuseExposures(a.frames, a.w, a.h) }; }
/** Adds this exposure's fine detail (what its reduced copy does not hold), weighted by how much of each place was taken from it. `sx`, `sy`: whole-pixel shift that lines it up. */
async function hdrDetail(a: { path: string; acc: Int16Array; w: number; h: number; small: Uint8Array; weight: Float32Array; mw: number; mh: number; sx: number; sy: number }): Promise<TaskResult<boolean>> {
  const r = await rgb8(a.path); const { w, h, mw, mh } = a; if (r.w !== w || r.h !== h) throw new Error('The exposures are not all the same size'); const kx = mw / w, ky = mh / h;
  for (let y = 0; y < h; y++) { const yy = y + a.sy; if (yy < 0 || yy >= h) continue; const fy = Math.min(mh - 1.001, Math.max(0, (y + 0.5) * ky - 0.5)), y0 = Math.floor(fy), ty = fy - y0;
    for (let x = 0; x < w; x++) { const xx = x + a.sx; if (xx < 0 || xx >= w) continue; const fx = Math.min(mw - 1.001, Math.max(0, (x + 0.5) * kx - 0.5)), x0 = Math.floor(fx), tx = fx - x0; const j = y0 * mw + x0; const wt = (a.weight[j] * (1 - tx) + a.weight[j + 1] * tx) * (1 - ty) + (a.weight[j + mw] * (1 - tx) + a.weight[j + mw + 1] * tx) * ty; if (wt < 0.004) continue; const i = (yy * w + xx) * 3, o = (y * w + x) * 3, s = j * 3;
      for (let c = 0; c < 3; c++) { const low = (a.small[s + c] * (1 - tx) + a.small[s + 3 + c] * tx) * (1 - ty) + (a.small[s + mw * 3 + c] * (1 - tx) + a.small[s + mw * 3 + 3 + c] * tx) * ty; a.acc[o + c] += Math.round(wt * (r.data[i + c] - low) * 8); } } }
  return { value: true };
}
async function hdrFinish(a: { acc: Int16Array; fused: Float32Array[]; mw: number; mh: number; w: number; h: number; out: string; stop?: Int32Array }): Promise<TaskResult<number>> {
  const { w, h, mw, mh } = a; const bytes = new Uint8Array(a.acc.buffer, a.acc.byteOffset, w * h * 3); const kx = mw / w, ky = mh / h;
  for (let y = 0; y < h; y++) { const fy = Math.min(mh - 1.001, Math.max(0, (y + 0.5) * ky - 0.5)), y0 = Math.floor(fy), ty = fy - y0; for (let x = 0; x < w; x++) { const fx = Math.min(mw - 1.001, Math.max(0, (x + 0.5) * kx - 0.5)), x0 = Math.floor(fx), tx = fx - x0; const j = y0 * mw + x0, o = (y * w + x) * 3;
    for (let c = 0; c < 3; c++) { const f = a.fused[c]; const base = (f[j] * (1 - tx) + f[j + 1] * tx) * (1 - ty) + (f[j + mw] * (1 - tx) + f[j + mw + 1] * tx) * ty; const v = base * 255 + a.acc[o + c] / 8; bytes[o + c] = v <= 0 ? 0 : v >= 255 ? 255 : v + 0.5; } } }
  return saveRgb({ data: bytes, w, h, out: a.out, stop: a.stop });
}
// ---- long exposure and clean scene: the average of the frames, optionally leaving out what moved ----
async function accAdd(a: { path: string; sum: Uint16Array; cnt: Uint8Array | null; w: number; h: number; mask: Float32Array | null; mw: number; mh: number; sx: number; sy: number }): Promise<TaskResult<boolean>> {
  const r = await rgb8(a.path); const { w, h, mw, mh } = a; sameSize(a.path, r, w, h);
  for (let y = 0; y < h; y++) { const yy = Math.min(h - 1, Math.max(0, y + a.sy)); const my = Math.min(mh - 1, Math.floor((y * mh) / h)); for (let x = 0; x < w; x++) { if (a.mask && a.mask[my * mw + Math.min(mw - 1, Math.floor((x * mw) / w))] > 0.3) continue; const xx = Math.min(w - 1, Math.max(0, x + a.sx)); const i = (yy * w + xx) * 3, o = (y * w + x) * 3; a.sum[o] += r.data[i]; a.sum[o + 1] += r.data[i + 1]; a.sum[o + 2] += r.data[i + 2]; if (a.cnt) a.cnt[y * w + x]++; } }
  return { value: true };
}
async function accFinish(a: { sum: Uint16Array; cnt: Uint8Array | null; n: number; w: number; h: number; fallback: Uint8Array | null; mw: number; mh: number; out: string; stop?: Int32Array }): Promise<TaskResult<number>> {
  const { w, h } = a; const bytes = new Uint8Array(a.sum.buffer, a.sum.byteOffset, w * h * 3);
  for (let p = 0; p < w * h; p++) { const o = p * 3; const c = a.cnt ? a.cnt[p] : a.n; if (c > 0) { const r = a.sum[o] / c, g = a.sum[o + 1] / c, b = a.sum[o + 2] / c; bytes[o] = r + 0.5; bytes[o + 1] = g + 0.5; bytes[o + 2] = b + 0.5; } else { const x = p % w, y = (p - x) / w; const j = (Math.min(a.mh - 1, Math.floor((y * a.mh) / h)) * a.mw + Math.min(a.mw - 1, Math.floor((x * a.mw) / w))) * 3; const f = a.fallback!; const v0 = f[j], v1 = f[j + 1], v2 = f[j + 2]; bytes[o] = v0; bytes[o + 1] = v1; bytes[o + 2] = v2; } }
  return saveRgb({ data: bytes, w, h, out: a.out, stop: a.stop });
}
/** The last picture of a time-lapse at full size: this frame laid over what is there, keeping the brighter of the two (`decay` fades the old first). */
async function stillAcc(a: { path: string; acc: Uint8Array; w: number; h: number; gain: number; decay: number; first: boolean }): Promise<TaskResult<boolean>> {
  const r = await rgb8(a.path); sameSize(a.path, r, a.w, a.h); const lut = new Uint8Array(256); for (let v = 0; v < 256; v++) lut[v] = Math.min(255, Math.round(255 * Math.pow(Math.pow(v / 255, 2.2) * a.gain, 1 / 2.2)));
  const n = a.w * a.h * 3; if (a.first || a.decay <= 0) { for (let i = 0; i < n; i++) a.acc[i] = lut[r.data[i]]; } else for (let i = 0; i < n; i++) { const old = a.acc[i] * a.decay, v = lut[r.data[i]]; a.acc[i] = old > v ? old : v; }
  return { value: true };
}
/** Blends a photograph into the shared picture `out` where `mask` (a reduced-size map, 0..1) says the subject is (action sequence); `mask` null copies it whole. */
async function pasteFrame(a: { path: string; out: Uint8Array; w: number; h: number; mask: Float32Array | null; mw: number; mh: number; sx?: number; sy?: number }): Promise<TaskResult<boolean>> {
  const r = await rgb8(a.path); sameSize(a.path, r, a.w, a.h);
  if (!a.mask) { a.out.set(r.data); return { value: true }; }
  const { mask, mw, mh, w, h } = a; const sx = mw / w, sy = mh / h;
  for (let y = 0; y < h; y++) { const fy = Math.min(mh - 1.001, Math.max(0, (y + 0.5) * sy - 0.5)), y0 = Math.floor(fy), ty = fy - y0;
    for (let x = 0; x < w; x++) { const fx = Math.min(mw - 1.001, Math.max(0, (x + 0.5) * sx - 0.5)), x0 = Math.floor(fx), tx = fx - x0; const i = y0 * mw + x0; const m = (mask[i] * (1 - tx) + mask[i + 1] * tx) * (1 - ty) + (mask[i + mw] * (1 - tx) + mask[i + mw + 1] * tx) * ty; if (m <= 0.004) continue; const o = (y * w + x) * 3; const qx = x + (a.sx ?? 0), qy = y + (a.sy ?? 0); if (qx < 0 || qy < 0 || qx >= w || qy >= h) continue; const q = (qy * w + qx) * 3;
      a.out[o] = a.out[o] + (r.data[q] - a.out[o]) * m; a.out[o + 1] = a.out[o + 1] + (r.data[q + 1] - a.out[o + 1]) * m; a.out[o + 2] = a.out[o + 2] + (r.data[q + 2] - a.out[o + 2]) * m; } }
  return { value: true };
}
/** Writes the shared 8-bit picture as a JPEG (quality 95), or as PNG or TIFF when the file name says so. */
async function saveRgb(a: { data: Uint8Array; w: number; h: number; out: string; stop?: Int32Array; /** enlarge to this size first (a picture smaller than asked for) */ toW?: number; toH?: number }): Promise<TaskResult<number>> {
  let im = sharp(Buffer.from(a.data.buffer, a.data.byteOffset, a.data.byteLength), { raw: { width: a.w, height: a.h, channels: 3 }, limitInputPixels: false }); if (a.toW && a.toH && (a.toW !== a.w || a.toH !== a.h)) im = im.resize(a.toW, a.toH, { kernel: 'lanczos3', fit: 'fill' }).sharpen({ sigma: 0.6, m1: 0.4, m2: 0.8 });
  return { value: await writePicture(im, a.out, a.stop) };
}
/** One video frame: the photograph filling width×height, brightness corrected, as 8-bit RGBA. */
async function vframe(a: { path: string; width: number; height: number; gain: number }): Promise<TaskResult<{ data: ArrayBuffer }>> {
  const { img, linearSource } = await decodePreview(a.path, Math.max(a.width, a.height) * 2);
  const src = shown(img, linearSource);
  const lut = new Uint8Array(4097); const enc = encodeLut(); for (let i = 0; i <= 4096; i++) lut[i] = enc[i];
  const out = videoFrame(src, a.width, a.height, a.gain, lut); return { value: { data: out.buffer as ArrayBuffer }, transfer: [out.buffer as ArrayBuffer] };
}

export const tasks: Record<string, (a: any) => Promise<TaskResult>> = { analyze, decode, scanProxy, detectTrails, candidates, photo, vframe, pview, psize, prgb, sliceBand, pasteFrame, saveRgb, alignData, srBase, srSplat, srFinish, hdrSmall, hdrDetail, hdrFinish, accAdd, accFinish, stillAcc };
