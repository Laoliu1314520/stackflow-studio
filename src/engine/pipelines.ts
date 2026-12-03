// Stacking pipelines for Star Trails and Deep Sky, plus the helpers shared with focus stacking.
import type { CommonSettings, DeepSkySettings, Detection, Frame, MaskStroke, Rect, TrailsSettings } from '../shared/types';
import { allocImg, sharedF32, type Img } from './image';
import type { Mat } from './kernels';
import type { PoolApi } from './pool';
import { kindOf } from './decode';
import { IDENTITY, registerStars, type Star } from './stars';
import { detectStreaks, findLines, rasterLine, type Streak } from './streaks';
import type { DecodeArgs, DecodeResult, Proxy } from './tasks';

export class CancelError extends Error { constructor() { super('Cancelled'); this.name = 'CancelError'; } }

export interface JobCtx {
  pool: PoolApi; threads: number; memBytes: number;
  /** How many frames may be decoded at the same time (camera RAW is limited by the decoder's own memory). */
  decodes: number;
  /** True while the system is nearly out of memory: work on one frame at a time. */
  tight(): boolean;
  isCancelled(): boolean;
  stage(name: string, total: number): void;
  tick(): void;
  count(p: { accepted?: number; rejected?: number; airplanes?: number; satellites?: number }): void;
  warn(msg: string): void;
  preview(img: Img, weight?: Float32Array): void;
  frame(id: string, patch: Partial<Frame>): void;
}
export interface FrameRef { id: string; path: string; name: string; masks?: MaskStroke[]; /** Trails found by the scan before stacking. When `scanned`, these are used and the frame is not examined again. */ detections?: Detection[]; scanned?: boolean }
export interface StackOutput { img: Img; frames: number; summary: string; suggestedCrop?: Rect; integration?: number; frameNoise?: number; dropped?: { name: string; reason: string }[] }

export const check = (ctx: JobCtx): void => { if (ctx.isCancelled()) throw new CancelError(); };

/** How many decoded frames may be in flight, given the memory budget and the buffers a pipeline keeps. */
export function lookahead(ctx: JobCtx, w: number, h: number, c: number, reservedBuffers: number): number {
  if (ctx.tight()) return 1;
  const frame = w * h * c * 4; const avail = ctx.memBytes - reservedBuffers * frame;
  return Math.max(1, Math.min(ctx.threads, ctx.decodes, Math.floor(avail / (frame * 1.6))));
}

export interface Decoded<T> { item: T; index: number; res?: DecodeResult; error?: Error }

/** Decodes items on the pool with bounded look-ahead and yields them in order. */
export async function* decodeOrdered<T>(ctx: JobCtx, items: T[], k: () => number, args: (item: T) => DecodeArgs): AsyncGenerator<Decoded<T>> {
  const started: (Promise<Decoded<T>> | undefined)[] = new Array(items.length); let next = 0;
  const start = (i: number) => { const item = items[i];
    const a = args(item); started[i] = ctx.pool.run<DecodeResult>('decode', a, { raw: kindOf(a.path) === 'raw' }).then((res) => ({ item, index: i, res }), (error) => ({ item, index: i, error })); };
  try {
    for (let i = 0; i < items.length; i++) {
      check(ctx); const limit = Math.min(items.length, i + Math.max(1, k()));
      while (next < limit) start(next++);
      const r = await started[i]!; started[i] = undefined; check(ctx); yield r;
    }
  } finally { ctx.pool.clearQueue('cancelled'); for (const p of started) p?.catch(() => {}); }
}

/** Mean of a set of calibration frames. */
export async function buildMaster(ctx: JobCtx, paths: string[], common: CommonSettings, label: string): Promise<Img | null> {
  if (!paths.length) return null;
  ctx.stage(`Building master ${label}`, paths.length); let acc: Img | null = null, n = 0;
  for await (const d of decodeOrdered(ctx, paths, () => (acc ? lookahead(ctx, acc.w, acc.h, acc.c, 3) : 1), (path) => ({ path, demosaic: common.demosaic }))) {
    if (d.error || !d.res) { ctx.warn(`${label} frame skipped: ${d.error?.message ?? 'decode failed'}`); ctx.tick(); continue; }
    const { img } = d.res;
    if (!acc) acc = allocImg(img.w, img.h, img.c);
    if (img.w !== acc.w || img.h !== acc.h) { ctx.warn(`${label} frame skipped: size ${img.w}×${img.h} differs from the first ${label} frame`); ctx.tick(); continue; }
    await ctx.pool.bands('accum', { src: img.data, acc: acc.data, w: acc.w, h: acc.h, c: acc.c, mode: 'sum' }, acc.h); n++; ctx.tick();
  }
  if (!acc || !n) return null;
  await ctx.pool.bands('finalize', { op: 'scale', acc: acc.data, s: 1 / n, w: acc.w, c: acc.c }, acc.h);
  return acc;
}

const toFull = (v: number, f: number): number => v * f + (f - 1) / 2;
function toDetections(frameId: string, streaks: Streak[], f: number, disabled: Set<string>): Detection[] {
  return streaks.map((s, i) => { const id = `${frameId}:${i}`; return { id, kind: s.kind, x0: toFull(s.x0, f), y0: toFull(s.y0, f), x1: toFull(s.x1, f), y1: toFull(s.y1, f), width: s.width * f, strength: s.strength, enabled: !disabled.has(id) }; });
}

/** Builds a low-resolution exclusion mask from enabled detections and hand-painted strokes. */
function buildMask(mw: number, mh: number, f: number, dets: Detection[], strokes: MaskStroke[] | undefined): Uint8Array | undefined {
  const en = dets.filter((d) => d.enabled); if (!en.length && !strokes?.length) return undefined;
  const mask = new Uint8Array(mw * mh);
  for (const d of en) {
    const dx = d.x1 - d.x0, dy = d.y1 - d.y0, L = Math.hypot(dx, dy) || 1; const ex = (dx / L) * 4 * f, ey = (dy / L) * 4 * f; // extend a little past both ends
    rasterLine(mask, mw, mh, (d.x0 - ex) / f, (d.y0 - ey) / f, (d.x1 + ex) / f, (d.y1 + ey) / f, d.width / f / 2 + 2.5);
  }
  for (const s of strokes ?? []) { const p = s.points; if (p.length === 2) rasterLine(mask, mw, mh, p[0] / f, p[1] / f, p[0] / f, p[1] / f, s.radius / f);
    for (let i = 0; i + 3 < p.length; i += 2) rasterLine(mask, mw, mh, p[i] / f, p[i + 1] / f, p[i + 2] / f, p[i + 3] / f, Math.max(0.75, s.radius / f)); }
  return mask;
}

// ------------------------------------------------------------------------------------------------
export interface TrailsInput { lights: FrameRef[]; darks: string[]; settings: TrailsSettings; common: CommonSettings; disabledDetections: string[] }

export async function stackTrails(ctx: JobCtx, input: TrailsInput): Promise<StackOutput> {
  const { settings: st, common } = input; const disabled = new Set(input.disabledDetections); const reverse = st.blend === 'comet-reverse'; const comet = st.blend === 'comet' || reverse;
  const lights = reverse ? [...input.lights].reverse() : input.lights; // reverse comet: the newest exposure fades, the first stays bright
  const dark = await buildMaster(ctx, input.darks, common, 'dark'); const clean = st.cleanBackground && !comet;
  let acc: Img | null = null, mean: Float32Array | null = null, cnt: Float32Array | null = null, used = 0, planes = 0, sats = 0, integration = 0; const PROXY = 1400; let refMedian: number[] | null = null; const sigmas: number[] = []; const dropped: { name: string; reason: string }[] = [];
  const free: Float32Array[] = []; // frame buffers that have been blended and can be filled again
  const inStack = st.removeStreaks && lights.some((fr) => !fr.scanned); // frames that were not scanned beforehand are examined while stacking
  ctx.stage(st.removeStreaks && (inStack || lights.some((fr) => fr.detections?.some((d) => d.enabled))) ? 'Blending frames and removing trails' : 'Blending frames', lights.length);
  const args = (fr: FrameRef): DecodeArgs => ({ path: fr.path, demosaic: common.demosaic, dark: dark?.data, calibW: dark?.w, calibH: dark?.h, streakProxy: inStack ? PROXY : undefined, stats: true, reuse: free.pop() });
  type Item = { fr: FrameRef; res: DecodeResult };
  const process = async (cur: Item, prev: Proxy | undefined, next: Proxy | undefined): Promise<void> => {
    const { img } = cur.res;
    if (!acc) { acc = allocImg(img.w, img.h, img.c); if (clean) { mean = sharedF32(img.w * img.h * img.c); cnt = sharedF32(img.w * img.h); } }
    if (img.w !== acc.w || img.h !== acc.h) { const reason = `Size ${img.w}×${img.h} differs from the first frame`; ctx.warn(`${cur.fr.name}: ${reason} — skipped`); dropped.push({ name: cur.fr.name, reason }); ctx.frame(cur.fr.id, { flag: 'rejected', autoReason: 'Different image size' }); ctx.count({ rejected: 1 }); ctx.tick(); return; }
    const f = Math.max(1, Math.ceil(Math.max(img.w, img.h) / PROXY)); const mw = Math.floor(img.w / f) || 1, mh = Math.floor(img.h / f) || 1;
    let dets: Detection[] = [];
    if (st.removeStreaks && cur.fr.scanned) {
      dets = (cur.fr.detections ?? []).map((d) => ({ ...d, enabled: d.enabled && !disabled.has(d.id) })); const on = dets.filter((d) => d.enabled);
      for (const d of on) if (d.kind === 'airplane') planes++; else sats++;
      ctx.count({ airplanes: on.filter((d) => d.kind === 'airplane').length, satellites: on.filter((d) => d.kind === 'satellite').length });
    } else if (st.removeStreaks && cur.res.streakProxy) {
      const p = cur.res.streakProxy; const same = (q?: Proxy) => (q && q.w === p.w && q.h === p.h ? q.data : null);
      const streaks = detectStreaks(p.data, same(prev), same(next), p.w, p.h, { sigma: st.streakSigma, minLength: st.streakMinLength * Math.max(p.w, p.h) });
      dets = toDetections(cur.fr.id, streaks, p.f, disabled);
      for (const d of dets) if (d.kind === 'airplane') planes++; else sats++;
      ctx.count({ airplanes: dets.filter((d) => d.kind === 'airplane').length, satellites: dets.filter((d) => d.kind === 'satellite').length });
      ctx.frame(cur.fr.id, { detections: dets });
    }
    const mask = buildMask(mw, mh, f, dets, cur.fr.masks);
    // Sky-level equalisation: an additive offset per channel (stars keep their brightness, the background is matched).
    const med = cur.res.median ?? []; if (!refMedian) refMedian = med; const offset = st.equalize && med.length ? med.map((m, k) => Math.max(-0.2, Math.min(0.2, (refMedian![k] ?? m) - m))) : undefined;
    const thr = (cur.res.lumMedian ?? 0) + (offset ? (offset[1] ?? 0) : 0) + Math.max(6 * (cur.res.lumSigma ?? 0), 0.02); if (cur.res.noise) sigmas.push(cur.res.noise);
    await ctx.pool.bands('accum', { src: img.data, acc: acc.data, w: acc.w, h: acc.h, c: acc.c, mode: st.blend === 'lighten' ? 'max' : comet ? 'comet' : 'gapfill', mask, mw, mh, decay: st.cometDecay, thr, soft: Math.max(thr, 0.02), offset, mean: mean ?? undefined, cnt: cnt ?? undefined }, acc.h);
    used++; integration += cur.res.meta.exposure ?? 0; free.push(img.data); ctx.count({ accepted: 1 }); ctx.tick(); ctx.preview(acc);
  };
  let pending: Item | null = null, prevProxy: Proxy | undefined;
  for await (const d of decodeOrdered(ctx, lights, () => (acc ? lookahead(ctx, acc.w, acc.h, acc.c, clean ? 3 : 2) : 1), args)) {
    if (d.error || !d.res) { const reason = d.error?.message ?? 'could not be decoded'; ctx.warn(`${d.item.name}: ${reason}`); dropped.push({ name: d.item.name, reason }); ctx.frame(d.item.id, { status: 'error', error: d.error?.message }); ctx.count({ rejected: 1 }); ctx.tick(); continue; }
    const cur: Item = { fr: d.item, res: d.res };
    if (pending) { const p: Item = pending; await process(p, prevProxy, cur.res.streakProxy); prevProxy = p.res.streakProxy; }
    pending = cur;
  }
  if (pending) await process(pending, prevProxy, undefined);
  if (!acc || !used) throw new Error('No frames could be stacked');
  const A: Img = acc; sigmas.sort((p, q) => p - q); const sigma = sigmas.length ? sigmas[sigmas.length >> 1] : 0;
  if (clean && mean && used >= 3) {
    // The maximum of N noisy samples sits about sigma*sqrt(2 ln N) above their mean. Differences near that level are noise
    // and get the mean; clearly larger differences are star trails and keep the maximum.
    const lift = sigma * Math.sqrt(2 * Math.log(used)); await ctx.pool.bands('finalize', { op: 'cleanmax', acc: A.data, mean, cnt, lo: lift * 1.4 + 1e-5, hi: lift * 2.8 + 2e-5, w: A.w, c: A.c }, A.h);
  }
  const found = planes + sats; const label = st.blend === 'comet-reverse' ? 'reverse comet' : st.blend === 'gapfill' ? 'lighten with gap filling' : st.blend;
  return { img: A, frames: used, integration, frameNoise: sigma, dropped, summary: `${used} frames blended (${label}${clean && used >= 3 ? ', clean background' : ''})` + (st.removeStreaks ? `, ${found} trail${found === 1 ? '' : 's'} masked` : '') };
}

// ------------------------------------------------------------------------------------------------
export interface DeepSkyInput { lights: FrameRef[]; darks: string[]; flats: string[]; biases: string[]; settings: DeepSkySettings; common: CommonSettings; referenceId?: string }

let CORR: number[] | null = null;
/** Factor that makes a standard deviation computed without the min and max sample unbiased for n Gaussian samples. */
export function trimCorrection(): number[] {
  if (CORR) return CORR;
  let seed = 12345; const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return (seed + 0.5) / 4294967296; };
  const gauss = () => Math.sqrt(-2 * Math.log(rnd())) * Math.cos(2 * Math.PI * rnd());
  const out = [1, 1, 1, 1]; const v = new Float64Array(64);
  for (let n = 4; n <= 64; n++) {
    let acc = 0; const trials = 3000;
    for (let t = 0; t < trials; t++) { let s = 0, q = 0, mx = -Infinity, mn = Infinity; for (let i = 0; i < n; i++) { const x = gauss(); v[i] = x; s += x; q += x * x; if (x > mx) mx = x; if (x < mn) mn = x; }
      const m = (s - mx - mn) / (n - 2); acc += Math.sqrt(Math.max(1e-12, (q - mx * mx - mn * mn) / (n - 2) - m * m)); }
    out.push(1 / (acc / trials));
  }
  CORR = out; return out;
}

export async function stackDeepSky(ctx: JobCtx, input: DeepSkyInput): Promise<StackOutput> {
  const { settings: st, common } = input; let lights = input.lights;
  const bias = await buildMaster(ctx, input.biases, common, 'bias');
  const darkM = await buildMaster(ctx, input.darks, common, 'dark');
  let flat = await buildMaster(ctx, input.flats, common, 'flat');
  const dark = darkM ?? bias; // a dark already contains the bias signal
  if (flat) {
    if (bias && bias.w === flat.w && bias.h === flat.h) for (let i = 0; i < flat.data.length; i++) flat.data[i] -= bias.data[i];
    const n = flat.w * flat.h; const mean = new Array(flat.c).fill(0);
    for (let i = 0; i < n; i++) for (let k = 0; k < flat.c; k++) mean[k] += flat.data[i * flat.c + k] / n;
    if (mean.some((m) => m <= 1e-4)) { ctx.warn('Flat frames are too dark to use — flat correction skipped'); flat = null; }
    else for (let i = 0; i < n; i++) for (let k = 0; k < flat.c; k++) flat.data[i * flat.c + k] /= mean[k];
  }
  const refIdx = Math.max(0, lights.findIndex((l) => l.id === input.referenceId)); lights = [lights[refIdx], ...lights.filter((_, i) => i !== refIdx)];
  const sigma = st.method === 'sigma';
  ctx.stage(sigma ? 'Aligning frames and measuring noise' : 'Aligning and stacking', lights.length);
  const free: Float32Array[] = [];
  const args = (fr: FrameRef, withStars = true): DecodeArgs => ({ path: fr.path, demosaic: common.demosaic, dark: dark?.data, flat: flat?.data, calibW: (dark ?? flat)?.w, calibH: (dark ?? flat)?.h,
    stars: withStars ? { sigma: st.detectSigma, max: st.maxStars } : undefined, stats: withStars, reuse: free.pop() });
  let w = 0, h = 0, c = 3; let sum!: Float32Array, sumsq!: Float32Array, mx!: Float32Array, mn!: Float32Array, cnt!: Float32Array;
  let refStars: Star[] = [], refMedian: number[] = []; let used = 0, integration = 0, refNoise = 0, refFwhm = 0; const dropped: { name: string; reason: string }[] = []; const lumNoise: number[] = [];
  const reg: { fr: FrameRef; m: Mat; gain: number[]; offset: number[]; weight: number }[] = []; const noise: number[][] = [];
  for await (const d of decodeOrdered(ctx, lights, () => (w ? lookahead(ctx, w, h, c, 5) : 1), (fr) => args(fr))) {
    const fr = d.item; const fail = (reason: string, isRef: boolean) => { if (isRef) throw new Error(`Reference frame ${fr.name}: ${reason}`); ctx.warn(`${fr.name}: ${reason} — frame left out`); dropped.push({ name: fr.name, reason }); ctx.frame(fr.id, { flag: 'rejected', autoReason: reason }); ctx.count({ rejected: 1 }); ctx.tick(); };
    const isRef = d.index === 0;
    if (d.error || !d.res) { fail(d.error?.message ?? 'could not be decoded', isRef); continue; }
    const { img, field } = d.res; const stars = field?.stars ?? [];
    let m: Mat = IDENTITY;
    if (isRef) {
      if (stars.length < 8) throw new Error(`Reference frame ${fr.name}: only ${stars.length} stars were found — deep-sky alignment needs at least 8`);
      w = img.w; h = img.h; c = img.c; refStars = stars; refMedian = d.res.median ?? new Array(c).fill(0);
      sum = sharedF32(w * h * c); sumsq = sharedF32(w * h * c); mx = sharedF32(w * h * c); mn = sharedF32(w * h * c); cnt = sharedF32(w * h);
      await ctx.pool.bands('fill', { buf: mx, value: -Infinity, stride: w * c }, h); await ctx.pool.bands('fill', { buf: mn, value: Infinity, stride: w * c }, h);
    } else {
      if (img.w !== w || img.h !== h) { fail(`size ${img.w}×${img.h} differs from the reference`, false); continue; }
      const r = registerStars(refStars, stars, { model: st.transform, tol: 2.5 });
      if (!r) { fail(`could not be aligned (${stars.length} stars found)`, false); continue; }
      m = r.m;
    }
    const gain = new Array(c).fill(1); const offset = new Array(c).fill(0);
    if (st.normalize && d.res.median) for (let k = 0; k < c; k++) offset[k] = refMedian[k] - d.res.median[k];
    // Quality weight: inverse noise variance, times how tight the stars are, relative to the reference frame.
    const fw = stars.map((x) => x.fwhm).sort((p, q) => p - q); const fwhm = fw.length ? fw[fw.length >> 1] : 0; const ns = d.res.noise ?? 0; if (isRef) { refNoise = ns; refFwhm = fwhm; }
    const weight = st.weighting && refNoise > 0 && ns > 0 ? Math.max(0.2, Math.min(2.5, (refNoise / ns) ** 2 * (refFwhm > 0 && fwhm > 0 ? refFwhm / fwhm : 1))) : 1;
    await ctx.pool.bands('warpAccum', { mode: 'stats', src: img.data, sw: img.w, sh: img.h, c, w, h, m, interp: st.interpolation, gain, offset, sum, sumsq, mx, mn, cnt, weight: st.method === 'average' ? weight : 1 }, h);
    free.push(img.data); reg.push({ fr, m, gain, offset, weight }); if (d.res.sigma) noise.push(d.res.sigma); if (ns) lumNoise.push(ns); integration += d.res.meta.exposure ?? 0; used++; ctx.count({ accepted: 1 }); ctx.tick(); ctx.preview({ w, h, c, data: sum }, cnt);
  }
  if (used < 2) throw new Error('Deep-sky stacking needs at least two frames that can be aligned');
  let trails = 0;
  if (!sigma || used < 4) {
    if (sigma) ctx.warn('Kappa-sigma rejection needs at least 4 frames — a plain average was used');
    const op = st.method === 'trimmed' && used >= 3 ? 'trimmed' : 'mean';
    if (st.method === 'trimmed' && used < 3) ctx.warn('Trimmed average needs at least 3 frames — a plain average was used');
    await ctx.pool.bands('finalize', { op, sum, cnt, mx, mn, w, c }, h);
  } else {
    const floor = new Array(c).fill(0).map((_, k) => { const v = noise.map((n) => n[k]).sort((a, b) => a - b); return v.length ? 0.7 * v[v.length >> 1] : 0; });
    await ctx.pool.bands('finalize', { op: 'robust', sum, sumsq, mx, mn, cnt, corr: trimCorrection(), floor, w, c }, h);
    const mean = sum, std = sumsq, sum2 = mx, cnt2 = mn; // extremes buffers were cleared by the kernel and are reused
    ctx.stage('Rejecting outliers and stacking', reg.length);
    // The rejection map counts only strong positive outliers per cell, so random noise rejections cannot look like a trail.
    const long = Math.max(w, h); const rf = Math.max(4, Math.ceil(long / 1200)); const rw = Math.floor(w / rf) || 1, rh = Math.floor(h / rf) || 1;
    const need = 3; // strongly deviating pixels (beyond 2 kappa sigma) needed in a cell before it counts towards a trail
    for await (const d of decodeOrdered(ctx, reg, () => lookahead(ctx, w, h, c, 5), (r) => args(r.fr, false))) {
      const r = d.item;
      if (d.error || !d.res) { ctx.warn(`${r.fr.name}: ${d.error?.message ?? 'could not be decoded'} in the second pass`); ctx.tick(); continue; }
      const rej = new Uint16Array(new SharedArrayBuffer(rw * rh * 2));
      await ctx.pool.bands('warpAccum', { mode: 'clip', src: d.res.img.data, sw: w, sh: h, c, w, h, m: r.m, interp: st.interpolation, gain: r.gain, offset: r.offset, weight: r.weight, sum: sum2, cnt2, mean, std, kappa: st.kappa, rej, rw, rh }, h);
      // Lines in the per-frame rejection map are satellite or airplane trails that this frame contributed.
      const bin = new Uint8Array(rw * rh), val = new Float32Array(rw * rh); for (let i = 0; i < bin.length; i++) { val[i] = rej[i]; bin[i] = rej[i] >= need ? 1 : 0; }
      const lines = findLines(bin, val, rw, rh, 0.05 * Math.max(rw, rh), 1);
      free.push(d.res.img.data);
      if (lines.length) { const dets = toDetections(r.fr.id, lines, rf, new Set()); trails += dets.length; ctx.frame(r.fr.id, { detections: dets }); ctx.count({ airplanes: dets.filter((x) => x.kind === 'airplane').length, satellites: dets.filter((x) => x.kind === 'satellite').length }); }
      ctx.tick(); ctx.preview({ w, h, c, data: sum2 }, undefined);
    }
    await ctx.pool.bands('finalize', { op: 'clipmean', sum2, cnt2, mean, w, c }, h);
    sum = sum2;
  }
  const label = st.method === 'sigma' && used >= 4 ? `kappa-sigma ${st.kappa}` : st.method === 'trimmed' && used >= 3 ? 'trimmed average' : 'average';
  lumNoise.sort((p, q) => p - q);
  return { img: { w, h, c, data: sum }, frames: used, integration, dropped, frameNoise: lumNoise.length ? lumNoise[lumNoise.length >> 1] : 0, summary: `${used} frames aligned and stacked (${label}${st.weighting && st.method !== 'trimmed' ? ', quality-weighted' : ''})` + (trails ? `, ${trails} trail${trails === 1 ? '' : 's'} rejected` : '') };
}
