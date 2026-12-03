// Synthetic test data with known ground truth: star-trail sequences with airplane and satellite trails,
// shifted/rotated deep-sky frames, and macro focus stacks with focus breathing.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { writeFits } from '../src/engine/fits';
import { writeTiff, makeIcc } from '../src/engine/exporter';
import { linearToSrgb, type Img } from '../src/engine/image';

export function rng(seed: number) { let a = seed >>> 0; const f = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const g = () => Math.sqrt(-2 * Math.log(f() + 1e-12)) * Math.cos(2 * Math.PI * f()); return { f, g }; }
export const blank = (w: number, h: number, v = 0): Img => ({ w, h, c: 3, data: new Float32Array(w * h * 3).fill(v) });

export function addStar(img: Img, x: number, y: number, amp: number, sigma: number, col = [1, 1, 1]): void {
  const r = Math.ceil(sigma * 4); for (let yy = Math.max(0, Math.floor(y - r)); yy <= Math.min(img.h - 1, Math.ceil(y + r)); yy++) for (let xx = Math.max(0, Math.floor(x - r)); xx <= Math.min(img.w - 1, Math.ceil(x + r)); xx++) {
    const v = amp * Math.exp(-((xx - x) ** 2 + (yy - y) ** 2) / (2 * sigma * sigma)); const i = (yy * img.w + xx) * 3; for (let k = 0; k < 3; k++) img.data[i + k] += v * col[k]; }
}
/** Soft line; combine = 'max' keeps the brighter value (a light moving during one exposure), 'add' sums. dash > 0 makes a blinking light. */
export function addLine(img: Img, x0: number, y0: number, x1: number, y1: number, amp: number, sigma: number, col = [1, 1, 1], dash = 0, combine: 'max' | 'add' = 'max'): void {
  const r = sigma * 4, dx = x1 - x0, dy = y1 - y0, len = Math.hypot(dx, dy), len2 = len * len || 1e-9;
  for (let y = Math.max(0, Math.floor(Math.min(y0, y1) - r)); y <= Math.min(img.h - 1, Math.ceil(Math.max(y0, y1) + r)); y++) for (let x = Math.max(0, Math.floor(Math.min(x0, x1) - r)); x <= Math.min(img.w - 1, Math.ceil(Math.max(x0, x1) + r)); x++) {
    let t = ((x - x0) * dx + (y - y0) * dy) / len2; t = t < 0 ? 0 : t > 1 ? 1 : t; if (dash > 0 && Math.floor((t * len) / dash) % 2 === 1) continue;
    const d2 = (x - (x0 + t * dx)) ** 2 + (y - (y0 + t * dy)) ** 2; const v = amp * Math.exp(-d2 / (2 * sigma * sigma)); const i = (y * img.w + x) * 3;
    for (let k = 0; k < 3; k++) img.data[i + k] = combine === 'max' ? Math.max(img.data[i + k], v * col[k]) : img.data[i + k] + v * col[k]; }
}
export function addNoise(img: Img, sigma: number, r: ReturnType<typeof rng>): void { for (let i = 0; i < img.data.length; i++) img.data[i] += r.g() * sigma; }
export async function saveTiff16(path: string, img: Img): Promise<void> { const enc: Img = { ...img, data: Float32Array.from(img.data, linearToSrgb) }; await writeTiff(path, enc, 16, makeIcc('srgb')); }

export interface TrailsSet { dir: string; files: string[]; clean: Img; w: number; h: number; planeFrame: number; satFrame: number; dashFrame: number }
/** Star-trail frames around a celestial pole, with a blinking airplane in one frame and a satellite in another. */
export async function makeTrails(dir: string, n = 12, w = 720, h = 480, opts: { brightFrame?: number; plain?: boolean; /** drifting cloud and a slowly brightening sky, as in real sequences */ clouds?: boolean } = {}): Promise<TrailsSet> {
  mkdirSync(dir, { recursive: true }); const r = rng(7); const stars = Array.from({ length: 140 }, () => ({ rad: 40 + r.f() * 520, ang: r.f() * Math.PI * 2, amp: 0.15 + r.f() ** 2 * 0.8, col: [0.8 + r.f() * 0.2, 0.85 + r.f() * 0.15, 0.8 + r.f() * 0.2] }));
  const cx = w * 0.35, cy = h * 0.2, dth = 0.012; const planeFrame = 4, satFrame = 8, dashFrame = 10; const files: string[] = []; const clean = blank(w, h);
  for (let f = 0; f < n; f++) {
    const base = blank(w, h);
    for (let i = 0; i < w * h; i++) { const y = Math.floor(i / w); const sky = 0.02 + 0.03 * (y / h); base.data[i * 3] = sky; base.data[i * 3 + 1] = sky * 1.05; base.data[i * 3 + 2] = sky * 1.3; }
    for (const s of stars) { const a0 = s.ang + f * dth, a1 = a0 + dth * 0.8; // exposure covers 80% of the interval
      addLine(base, cx + s.rad * Math.cos(a0), cy + s.rad * Math.sin(a0), cx + s.rad * Math.cos(a1), cy + s.rad * Math.sin(a1), s.amp, 0.9, s.col); }
    for (let y = Math.floor(h * 0.86); y < h; y++) for (let x = 0; x < w; x++) { const i = (y * w + x) * 3; base.data[i] = base.data[i + 1] = base.data[i + 2] = 0.004; } // foreground
    addStar(base, w * 0.7, h * 0.93, 0.5, 3, [1, 0.8, 0.5]); // a lit window
    for (let i = 0; i < clean.data.length; i++) clean.data[i] = Math.max(clean.data[i], base.data[i]);
    if (f === opts.brightFrame) for (let i = 0; i < base.data.length; i++) base.data[i] += 0.05; // one exposure with a brighter sky (moonrise, passing car)
    if (!opts.plain && f === planeFrame) { addLine(base, 20, 300, 700, 90, 0.7, 1.4, [1, 0.3, 0.3], 14); addLine(base, 22, 306, 702, 96, 0.5, 1.2, [1, 1, 1]); }
    if (!opts.plain && f === satFrame) addLine(base, 500, 10, 640, 330, 0.35, 0.8);
    if (!opts.plain && f === dashFrame && n > dashFrame + 1) addLine(base, 60, 60, 420, 400, 0.6, 1.3, [1, 0.4, 0.3], 16); // a blinking light only: dashes, no steady trail
    if (opts.clouds) { const ramp = f * 0.004 + (f % 5 === 3 ? 0.05 : 0); // the sky brightens, with an occasional jump (a car, the moon through a gap)
      // Low cloud lit from below: bright, soft-edged patches that move about a tenth of the frame between exposures.
      for (let y = 0; y < Math.floor(h * 0.86); y++) for (let x = 0; x < w; x++) { let g = ramp; for (let k = 0; k < 4; k++) { const bx = (((k * 0.31 + f * 0.09) % 1.3) - 0.15) * w, by = (0.12 + 0.19 * k) * h, sx = 45 + 12 * k, sy = 24 + 5 * k; g += (0.12 + 0.03 * k) * Math.exp(-(((x - bx) ** 2) / (2 * sx * sx) + ((y - by) ** 2) / (2 * sy * sy))); }
        const i = (y * w + x) * 3; base.data[i] += g; base.data[i + 1] += g; base.data[i + 2] += g * 0.95; } }
    addNoise(base, 0.004, r); const p = join(dir, `trail_${String(f).padStart(3, '0')}.tif`); await saveTiff16(p, base); files.push(p);
  }
  return { dir, files, clean, w, h, planeFrame, satFrame, dashFrame };
}

export interface DeepSet { dir: string; files: string[]; truth: Img; transforms: { dx: number; dy: number; rot: number }[]; noise: number; w: number; h: number; satFrames: number[]; darks: string[]; flats: string[] }
/** Deep-sky frames: the same star field and nebula, each frame shifted and rotated, with noise, hot pixels, vignetting and two satellite trails. */
export async function makeDeepSky(dir: string, n = 10, w = 800, h = 600, format: 'fits' | 'tiff' = 'fits', opts: { noisyFrame?: number; gradient?: boolean; blurFrame?: number; cloudFrame?: number; trailFrame?: number } = {}): Promise<DeepSet> {
  mkdirSync(dir, { recursive: true }); const r = rng(21); const noise = 0.012; const cx = (w - 1) / 2, cy = (h - 1) / 2;
  const stars = Array.from({ length: 220 }, () => ({ x: -60 + r.f() * (w + 120), y: -60 + r.f() * (h + 120), amp: 0.04 + r.f() ** 3 * 0.9, sig: 1.3 + r.f() * 0.4 }));
  const hot = Array.from({ length: 40 }, () => ({ x: Math.floor(r.f() * w), y: Math.floor(r.f() * h), v: 0.2 + r.f() * 0.5 }));
  const vig = (x: number, y: number) => 1 - 0.35 * (((x - cx) / cx) ** 2 + ((y - cy) / cy) ** 2) / 2;
  const scene = (dx: number, dy: number, rot: number, f = -1): Img => { const im = blank(w, h, 0.05); const c = Math.cos(rot), s = Math.sin(rot); const wide = f === opts.blurFrame ? 2.2 : 1, dim = f === opts.cloudFrame ? 0.12 : 1, drag = f === opts.trailFrame;
    const tf = (x: number, y: number): [number, number] => [c * (x - cx) - s * (y - cy) + cx + dx, s * (x - cx) + c * (y - cy) + cy + dy];
    const [nx, ny] = tf(w * 0.55, h * 0.5); addStar(im, nx, ny, 0.06, 70, [1, 0.45, 0.5]);
    for (const st of stars) { const [x, y] = tf(st.x, st.y); if (drag) addLine(im, x - 5, y - 2, x + 5, y + 2, st.amp * 0.5, st.sig, [1, 1, 1], 0, 'add'); else addStar(im, x, y, (st.amp * dim) / (wide * wide), st.sig * wide); }
    if (f === opts.cloudFrame) for (let i = 0; i < im.data.length; i++) im.data[i] += 0.03; return im; };
  const truth = scene(0, 0, 0); const transforms: DeepSet['transforms'] = []; const files: string[] = []; const satFrames = [3, 6];
  const write = async (name: string, im: Img) => { const p = join(dir, name + (format === 'fits' ? '.fits' : '.tif')); if (format === 'fits') await writeFits(p, im, { EXPTIME: 30 }); else await saveTiff16(p, im); return p; };
  for (let f = 0; f < n; f++) {
    const t = f === 0 ? { dx: 0, dy: 0, rot: 0 } : { dx: (r.f() - 0.5) * 30, dy: (r.f() - 0.5) * 30, rot: (r.f() - 0.5) * 0.02 }; transforms.push(t);
    const im = scene(t.dx, t.dy, t.rot, f);
    if (opts.gradient) for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const u = x / w, v = y / h, i = (y * w + x) * 3; const g = 0.06 * u + 0.04 * v * v; im.data[i] += g; im.data[i + 1] += g * 0.8; im.data[i + 2] += g * 0.5; } // light-pollution gradient, fixed to the sensor frame
    if (f === satFrames[0]) addLine(im, 40, 80, 760, 420, 0.25, 0.9, [1, 1, 1], 0, 'add'); if (f === satFrames[1]) addLine(im, 100, 560, 620, 30, 0.3, 0.9, [1, 1, 1], 0, 'add');
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y * w + x) * 3, v = vig(x, y); for (let k = 0; k < 3; k++) im.data[i + k] *= v; }
    for (const p of hot) { const i = (p.y * w + p.x) * 3; for (let k = 0; k < 3; k++) im.data[i + k] += p.v; }
    addNoise(im, f === opts.noisyFrame ? noise * 3 : noise, r); files.push(await write(`light_${String(f).padStart(3, '0')}`, im));
  }
  const darks: string[] = [], flats: string[] = [];
  for (let f = 0; f < 6; f++) { const d = blank(w, h, 0); for (const p of hot) { const i = (p.y * w + p.x) * 3; for (let k = 0; k < 3; k++) d.data[i + k] += p.v; } addNoise(d, noise * 0.5, r); darks.push(await write(`dark_${f}`, d)); }
  for (let f = 0; f < 6; f++) { const fl = blank(w, h, 0); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y * w + x) * 3; for (let k = 0; k < 3; k++) fl.data[i + k] = 0.5 * vig(x, y); } addNoise(fl, 0.003, r); flats.push(await write(`flat_${f}`, fl)); }
  return { dir, files, truth, transforms, noise, w, h, satFrames, darks, flats };
}

function blur(src: Float32Array, w: number, h: number, sigma: number): Float32Array {
  if (sigma < 0.05) return src.slice(); const rad = Math.ceil(sigma * 3), k: number[] = []; let s = 0; for (let i = -rad; i <= rad; i++) { const v = Math.exp(-(i * i) / (2 * sigma * sigma)); k.push(v); s += v; }
  const tmp = new Float32Array(src.length), out = new Float32Array(src.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) { let a = 0; for (let i = -rad; i <= rad; i++) { const xx = Math.min(w - 1, Math.max(0, x + i)); a += src[(y * w + xx) * 3 + c] * k[i + rad]; } tmp[(y * w + x) * 3 + c] = a / s; }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) { let a = 0; for (let i = -rad; i <= rad; i++) { const yy = Math.min(h - 1, Math.max(0, y + i)); a += tmp[(yy * w + x) * 3 + c] * k[i + rad]; } out[(y * w + x) * 3 + c] = a / s; }
  return out;
}
export interface MacroSet { dir: string; files: string[]; truth: Img; /** Best composite any method could reach: every pixel taken from the frame focused nearest to its depth. */ oracle: Img; w: number; h: number; scales: number[] }
/** Focus stack of a textured, tilted surface: each frame is sharp in one depth band, with focus breathing and a small drift. */
export async function makeMacro(dir: string, n = 8, w = 640, h = 480): Promise<MacroSet> {
  mkdirSync(dir, { recursive: true }); const r = rng(99); const sharp = blank(w, h, 0.25);
  for (let i = 0; i < 1400; i++) addStar(sharp, r.f() * w, r.f() * h, (r.f() - 0.35) * 0.35, 0.8 + r.f() * 2.2, [0.6 + r.f() * 0.4, 0.6 + r.f() * 0.4, 0.6 + r.f() * 0.4]);
  for (let i = 0; i < 60; i++) addLine(sharp, r.f() * w, r.f() * h, r.f() * w, r.f() * h, 0.15 + r.f() * 0.3, 0.7, [0.3 + r.f() * 0.7, 0.8, 0.3 + r.f() * 0.7], 0, 'add');
  for (let i = 0; i < sharp.data.length; i++) sharp.data[i] = Math.min(1, Math.max(0.01, sharp.data[i]));
  const depth = (x: number, y: number) => Math.min(1, Math.max(0, x / w * 0.8 + 0.2 * Math.sin(y / 60) * 0.5 + 0.1));
  const sig = [0, 1, 2, 3.5, 5.5, 8]; const stackB = sig.map((s) => blur(sharp.data, w, h, s)); const files: string[] = []; const scales: number[] = []; const cx = (w - 1) / 2, cy = (h - 1) / 2;
  for (let f = 0; f < n; f++) {
    const focus = f / (n - 1); const im = blank(w, h); const scale = 1 + 0.004 * f, sx = 0.6 * f, sy = -0.4 * f; scales.push(scale); const gain = 1 + (f % 3 - 1) * 0.02;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      // sample the scene at the breathing-transformed position
      const ux = (x - cx - sx) / scale + cx, uy = (y - cy - sy) / scale + cy; const xi = Math.min(w - 2, Math.max(0, Math.floor(ux))), yi = Math.min(h - 2, Math.max(0, Math.floor(uy))); const fx = Math.min(1, Math.max(0, ux - xi)), fy = Math.min(1, Math.max(0, uy - yi));
      const need = Math.abs(depth(ux, uy) - focus) * 14; let li = 0; while (li < sig.length - 2 && sig[li + 1] < need) li++; const t = Math.min(1, Math.max(0, (need - sig[li]) / (sig[li + 1] - sig[li])));
      for (let c = 0; c < 3; c++) { const smp = (b: Float32Array) => b[(yi * w + xi) * 3 + c] * (1 - fx) * (1 - fy) + b[(yi * w + xi + 1) * 3 + c] * fx * (1 - fy) + b[((yi + 1) * w + xi) * 3 + c] * (1 - fx) * fy + b[((yi + 1) * w + xi + 1) * 3 + c] * fx * fy;
        im.data[(y * w + x) * 3 + c] = (smp(stackB[li]) * (1 - t) + smp(stackB[li + 1]) * t) * gain; }
    }
    addNoise(im, 0.002, r); const p = join(dir, `focus_${String(f).padStart(3, '0')}.tif`); await saveTiff16(p, im); files.push(p);
  }
  const oracle = blank(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let need = Infinity; for (let f = 0; f < n; f++) need = Math.min(need, Math.abs(depth(x, y) - f / (n - 1)) * 14);
    let li = 0; while (li < sig.length - 2 && sig[li + 1] < need) li++; const t = Math.min(1, Math.max(0, (need - sig[li]) / (sig[li + 1] - sig[li])));
    for (let c = 0; c < 3; c++) oracle.data[(y * w + x) * 3 + c] = stackB[li][(y * w + x) * 3 + c] * (1 - t) + stackB[li + 1][(y * w + x) * 3 + c] * t; }
  return { dir, files, truth: sharp, oracle, w, h, scales };
}
