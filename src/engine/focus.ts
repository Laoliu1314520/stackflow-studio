// Focus stacking for macro photography: frame-to-frame alignment (shift, rotation, focus-breathing scale)
// and two fusion methods — Laplacian-pyramid fusion and sharpness-weighted averaging.
import type { CommonSettings, MacroSettings, Rect } from '../shared/types';
import { binPlane, gaussKernel, sharedF32, type Img } from './image';
import type { Mat } from './kernels';
import { check, decodeOrdered, lookahead, type FrameRef, type JobCtx, type StackOutput } from './pipelines';
import { IDENTITY, applyMat, composeMat } from './stars';
import type { DecodeArgs, Proxy } from './tasks';

function solveN(A: Float64Array, b: Float64Array, n: number): Float64Array | null {
  const M = new Float64Array(n * (n + 1)); for (let r = 0; r < n; r++) { for (let c = 0; c < n; c++) M[r * (n + 1) + c] = A[r * n + c]; M[r * (n + 1) + n] = b[r]; }
  for (let c = 0; c < n; c++) {
    let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r * (n + 1) + c]) > Math.abs(M[p * (n + 1) + c])) p = r;
    if (Math.abs(M[p * (n + 1) + c]) < 1e-12) return null;
    if (p !== c) for (let k = 0; k <= n; k++) { const t = M[c * (n + 1) + k]; M[c * (n + 1) + k] = M[p * (n + 1) + k]; M[p * (n + 1) + k] = t; }
    for (let r = 0; r < n; r++) { if (r === c) continue; const f = M[r * (n + 1) + c] / M[c * (n + 1) + c]; if (f !== 0) for (let k = c; k <= n; k++) M[r * (n + 1) + k] -= f * M[c * (n + 1) + k]; }
  }
  const x = new Float64Array(n); for (let i = 0; i < n; i++) x[i] = M[i * (n + 1) + n] / M[i * (n + 1) + i]; return x;
}

function normalise(src: Float32Array): Float32Array {
  let m = 0; for (let i = 0; i < src.length; i++) m += src[i]; m /= src.length; let v = 0; for (let i = 0; i < src.length; i++) v += (src[i] - m) ** 2;
  const s = 1 / Math.sqrt(v / src.length + 1e-12); const out = new Float32Array(src.length); for (let i = 0; i < src.length; i++) out[i] = (src[i] - m) * s; return out;
}

/**
 * Direct (intensity-based) similarity registration, coarse to fine. Returns the matrix mapping
 * coordinates of `ref` to coordinates of `tgt`, both of size w x h.
 */
export function alignSimilarity(ref: Float32Array, tgt: Float32Array, w: number, h: number): { m: Mat; ok: boolean } {
  const levels: { T: Float32Array; I: Float32Array; w: number; h: number }[] = []; let T = ref, I = tgt, lw = w, lh = h;
  for (;;) { levels.push({ T: normalise(T), I: normalise(I), w: lw, h: lh }); if (Math.min(lw, lh) < 96 || levels.length >= 5) break; const a = binPlane(T, lw, lh, 2), b = binPlane(I, lw, lh, 2); T = a.data; I = b.data; lw = a.w; lh = a.h; }
  let pa = 0, pb = 0, tx = 0, ty = 0, ok = true;
  for (let li = levels.length - 1; li >= 0; li--) {
    const L = levels[li]; const W = L.w, H = L.h, cx = (W - 1) / 2, cy = (H - 1) / 2; if (li < levels.length - 1) { tx *= 2; ty *= 2; }
    const gx = new Float32Array(W * H), gy = new Float32Array(W * H);
    for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) { const i = y * W + x; gx[i] = (L.I[i + 1] - L.I[i - 1]) * 0.5; gy[i] = (L.I[i + W] - L.I[i - W]) * 0.5; }
    const step = Math.max(1, Math.floor(Math.sqrt((W * H) / 250000))); const A = new Float64Array(16), g = new Float64Array(4), J = new Float64Array(4);
    for (let it = 0; it < 40; it++) {
      A.fill(0); g.fill(0); let n = 0;
      for (let y = 2; y < H - 2; y += step) for (let x = 2; x < W - 2; x += step) {
        const X = x - cx, Y = y - cy; const sx = (1 + pa) * X - pb * Y + cx + tx, sy = pb * X + (1 + pa) * Y + cy + ty;
        if (sx < 1 || sy < 1 || sx > W - 2 || sy > H - 2) continue;
        const x0 = sx | 0, y0 = sy | 0, fx = sx - x0, fy = sy - y0, i = y0 * W + x0; const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy;
        const iv = L.I[i] * w00 + L.I[i + 1] * w10 + L.I[i + W] * w01 + L.I[i + W + 1] * w11;
        const ix = gx[i] * w00 + gx[i + 1] * w10 + gx[i + W] * w01 + gx[i + W + 1] * w11, iy = gy[i] * w00 + gy[i + 1] * w10 + gy[i + W] * w01 + gy[i + W + 1] * w11;
        const e = L.T[y * W + x] - iv; J[0] = ix * X + iy * Y; J[1] = -ix * Y + iy * X; J[2] = ix; J[3] = iy;
        for (let r = 0; r < 4; r++) { g[r] += J[r] * e; for (let c = 0; c < 4; c++) A[r * 4 + c] += J[r] * J[c]; } n++;
      }
      if (n < 50) { ok = false; break; }
      const d = solveN(A, g, 4); if (!d) { ok = false; break; }
      pa += d[0]; pb += d[1]; tx += d[2]; ty += d[3];
      if (Math.abs(d[2]) < 0.003 && Math.abs(d[3]) < 0.003 && Math.abs(d[0]) * W < 0.003 && Math.abs(d[1]) * W < 0.003) break;
    }
    if (!ok) break;
  }
  // Refuse implausible solutions instead of producing a smeared stack.
  if (!ok || Math.abs(pa) > 0.25 || Math.abs(pb) > 0.25 || Math.abs(tx) > w * 0.25 || Math.abs(ty) > h * 0.25) return { m: IDENTITY, ok: false };
  const cx = (w - 1) / 2, cy = (h - 1) / 2;
  return { m: [1 + pa, -pb, cx + tx - (1 + pa) * cx + pb * cy, pb, 1 + pa, cy + ty - pb * cx - (1 + pa) * cy], ok: true };
}

/** Converts a matrix expressed in proxy pixels (box-binned by f) to full-resolution pixels. */
export function scaleMat(m: Mat, f: number): Mat {
  const o = (f - 1) / 2; return [m[0], m[1], f * m[2] + o - (m[0] * o + m[1] * o), m[3], m[4], f * m[5] + o - (m[3] * o + m[4] * o)];
}

export interface MacroInput { lights: FrameRef[]; settings: MacroSettings; common: CommonSettings }

export async function stackMacro(ctx: JobCtx, input: MacroInput): Promise<StackOutput> {
  const { lights, settings: st, common } = input; const { pool } = ctx;
  ctx.stage(st.align ? 'Aligning and fusing frames' : 'Fusing frames', lights.length);
  const free: Float32Array[] = [];
  const args = (fr: FrameRef): DecodeArgs => ({ path: fr.path, demosaic: common.demosaic, alignProxy: 1100, stats: true, reuse: free.pop() });
  let w = 0, h = 0, c = 3, used = 0, failedAlign = 0; let prevProxy: Proxy | undefined, chain: Mat = IDENTITY, refMean = 0, focusScale = 0;
  let aligned!: Float32Array; const K5 = new Float32Array([1 / 16, 4 / 16, 6 / 16, 4 / 16, 1 / 16]);
  // pyramid buffers
  let nLev = 0; const gw: number[] = [], gh: number[] = []; const G: Float32Array[] = [], bestL: Float32Array[] = [], bestE: Float32Array[] = []; let tmp!: Float32Array, base!: Float32Array;
  // weighted buffers
  let lumB!: Float32Array, foc!: Float32Array, foc2!: Float32Array, accC!: Float32Array, accW!: Float32Array;
  let x0 = 0, y0 = 0, x1 = 0, y1 = 0; let mxB: Float32Array | null = null, mnB: Float32Array | null = null; const dropped: { name: string; reason: string }[] = []; let clamped = 0;
  const setup = (W: number, H: number, C: number) => {
    w = W; h = H; c = C; aligned = sharedF32(w * h * c); x1 = w - 1; y1 = h - 1;
    if (st.method === 'pyramid') {
      nLev = st.levels > 0 ? st.levels : Math.max(3, Math.min(8, Math.floor(Math.log2(Math.min(w, h))) - 3));
      gw.push(w); gh.push(h); for (let l = 1; l <= nLev; l++) { gw.push(Math.ceil(gw[l - 1] / 2)); gh.push(Math.ceil(gh[l - 1] / 2)); }
      G.push(aligned); for (let l = 1; l <= nLev; l++) G.push(sharedF32(gw[l] * gh[l] * c));
      for (let l = 0; l < nLev; l++) { bestL.push(sharedF32(gw[l] * gh[l] * c)); bestE.push(sharedF32(gw[l] * gh[l])); }
      tmp = sharedF32(gw[1] * gh[0] * c); base = sharedF32(gw[nLev] * gh[nLev] * c);
      if (st.haloClamp) { mxB = sharedF32(w * h * c); mnB = sharedF32(w * h * c); mxB.fill(-Infinity); mnB.fill(Infinity); }
    } else { lumB = sharedF32(w * h); foc = sharedF32(w * h); foc2 = sharedF32(w * h); accC = sharedF32(w * h * c); accW = sharedF32(w * h); }
  };
  for await (const d of decodeOrdered(ctx, lights, () => (w ? lookahead(ctx, w, h, c, st.method === 'pyramid' ? 5 : 4) : 1), args)) {
    const fr = d.item;
    if (d.error || !d.res) { ctx.warn(`${fr.name}: ${d.error?.message ?? 'could not be decoded'}`); ctx.frame(fr.id, { status: 'error', error: d.error?.message }); ctx.count({ rejected: 1 }); ctx.tick(); continue; }
    const { img } = d.res; const proxy = d.res.alignProxy!;
    if (!w) { setup(img.w, img.h, img.c); refMean = d.res.lumMedian || 0; }
    if (img.w !== w || img.h !== h) { ctx.warn(`${fr.name}: size differs from the first frame — skipped`); ctx.frame(fr.id, { flag: 'rejected', autoReason: 'Different image size' }); ctx.count({ rejected: 1 }); ctx.tick(); continue; }
    if (st.align && prevProxy) {
      const r = alignSimilarity(prevProxy.data, proxy.data, proxy.w, proxy.h);
      if (!r.ok) { failedAlign++; dropped.push({ name: fr.name, reason: 'Could not be aligned with the previous slice' }); ctx.warn(`${fr.name}: alignment did not converge — frame left out`); ctx.frame(fr.id, { flag: 'rejected', autoReason: 'Could not be aligned' }); ctx.count({ rejected: 1 }); ctx.tick(); continue; }
      chain = composeMat(scaleMat(r.m, proxy.f), chain);
    }
    prevProxy = proxy;
    const gain = st.matchExposure && refMean > 1e-4 && d.res.lumMedian ? Math.min(1.5, Math.max(0.67, refMean / d.res.lumMedian)) : 1;
    await pool.bands('warp', { src: img.data, sw: w, sh: h, c, w, h, m: chain, interp: 'bicubic', dst: aligned, gain }, h); free.push(img.data);
    // Track the area every frame covers so the result can be cropped to it.
    for (const [px, py] of [[0, 0], [w - 1, 0], [0, h - 1], [w - 1, h - 1]] as const) { const inv = invertMat(chain); const [rx, ry] = applyMat(inv, px, py);
      if (px === 0) x0 = Math.max(x0, rx); else x1 = Math.min(x1, rx); if (py === 0) y0 = Math.max(y0, ry); else y1 = Math.min(y1, ry); }
    check(ctx);
    if (mxB && mnB) await pool.bands('accum', { src: aligned, acc: mxB, mn: mnB, w, h, c, mode: 'minmax' }, h); // per-pixel range of the sources, before the pyramid overwrites `aligned`
    if (st.method === 'pyramid') {
      for (let l = 0; l < nLev; l++) {
        await pool.bands('convH', { src: G[l], dst: tmp, k: K5, w: gw[l], c, step: 2 }, gh[l]);
        await pool.bands('convV', { src: tmp, dst: G[l + 1], k: K5, w: gw[l + 1], h: gh[l], c, step: 2 }, gh[l + 1]);
      }
      for (let l = 0; l < nLev; l++) {
        await pool.bands('up2', { coarse: G[l + 1], cw: gw[l + 1], ch: gh[l + 1], fine: G[l], out: G[l], w: gw[l], c, op: 'sub' }, gh[l]);
        await pool.bands('fuse', { lap: G[l], bestE: bestE[l], bestL: bestL[l], w: gw[l], h: gh[l], c }, gh[l]);
      }
      await pool.bands('accum', { src: G[nLev], acc: base, w: gw[nLev], h: gh[nLev], c, mode: 'sum' }, gh[nLev]);
    } else {
      await pool.bands('lum', { src: aligned, dst: lumB, w, c }, h); await pool.bands('sml', { src: lumB, dst: foc, w, h }, h);
      const k = gaussKernel(Math.max(0.8, st.radius));
      await pool.bands('convH', { src: foc, dst: foc2, k, w, c: 1, step: 1 }, h); await pool.bands('convV', { src: foc2, dst: foc, k, w, h, c: 1, step: 1 }, h);
      if (!focusScale) { let s = 0, n = 0; for (let i = 0; i < foc.length; i += 97) { s += foc[i]; n++; } focusScale = 1 / Math.max(1e-6, s / n); }
      await pool.bands('weightAccum', { img: aligned, focus: foc, accC, accW, w, c, power: st.sharpPower, scale: focusScale }, h);
    }
    used++; ctx.count({ accepted: 1 }); ctx.tick();
    if (st.method === 'weighted') ctx.preview({ w, h, c, data: accC }, accW);
  }
  if (used < 2) throw new Error('Focus stacking needs at least two usable frames');
  let out: Float32Array;
  if (st.method === 'pyramid') {
    ctx.stage('Rebuilding the image from the fused pyramid', 1);
    await pool.bands('finalize', { op: 'scale', acc: base, s: 1 / used, w: gw[nLev], c }, gh[nLev]);
    let cur = base;
    for (let l = nLev - 1; l >= 0; l--) { await pool.bands('up2', { coarse: cur, cw: gw[l + 1], ch: gh[l + 1], fine: bestL[l], out: bestL[l], w: gw[l], c, op: 'add' }, gh[l]); cur = bestL[l]; }
    out = cur;
    // Halo suppression: a fused value can never be brighter or darker than every source slice at that pixel.
    if (mxB && mnB) clamped = (await pool.bands('finalize', { op: 'clamp', acc: out, mx: mxB, mn: mnB, w, c }, h)).reduce((p: number, q: number) => p + (q ?? 0), 0);
    else for (let i = 0; i < out.length; i++) if (out[i] < 0) out[i] = 0;
    ctx.tick();
  } else { await pool.bands('finalize', { op: 'weighted', accC, accW, w, c }, h); out = accC; }
  const crop: Rect = { x: Math.ceil(x0), y: Math.ceil(y0), w: Math.floor(x1) - Math.ceil(x0) + 1, h: Math.floor(y1) - Math.ceil(y0) + 1 };
  const needsCrop = crop.x > 0 || crop.y > 0 || crop.w < w || crop.h < h;
  void clamped;
  return { img: { w, h, c, data: out }, frames: used, dropped, summary: `${used} frames fused (${st.method === 'pyramid' ? 'pyramid' : 'weighted average'}${st.method === 'pyramid' && st.haloClamp ? ', halo suppression' : ''})` + (failedAlign ? `, ${failedAlign} not aligned` : ''),
    suggestedCrop: needsCrop && crop.w > w * 0.5 && crop.h > h * 0.5 ? crop : undefined };
}

export function invertMat(m: Mat): Mat {
  const det = m[0] * m[4] - m[1] * m[3]; const a = m[4] / det, b = -m[1] / det, c = -m[3] / det, d = m[0] / det;
  return [a, b, -(a * m[2] + b * m[5]), c, d, -(c * m[2] + d * m[5])];
}
