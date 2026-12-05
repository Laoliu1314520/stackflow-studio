// Exposure fusion (Mertens, Kautz and Van Reeth, 2007): several exposures of one scene become one picture in which every part comes
// mostly from the exposure that shows it best. No radiance map and no tone-mapping operator: the exposures are blended directly, band
// by band (a Laplacian pyramid), so that the joins between "taken from the dark frame" and "taken from the bright frame" do not show.
type Plane = { d: Float32Array; w: number; h: number };
const K = [1 / 16, 4 / 16, 6 / 16, 4 / 16, 1 / 16];
function down(p: Plane): Plane {
  const { d, w, h } = p; const W = Math.max(1, (w + 1) >> 1), H = Math.max(1, (h + 1) >> 1); const t = new Float32Array(W * h), out = new Float32Array(W * H);
  for (let y = 0; y < h; y++) for (let x = 0; x < W; x++) { let s = 0; for (let k = -2; k <= 2; k++) { const xx = Math.min(w - 1, Math.max(0, 2 * x + k)); s += d[y * w + xx] * K[k + 2]; } t[y * W + x] = s; }
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { let s = 0; for (let k = -2; k <= 2; k++) { const yy = Math.min(h - 1, Math.max(0, 2 * y + k)); s += t[yy * W + x] * K[k + 2]; } out[y * W + x] = s; }
  return { d: out, w: W, h: H };
}
/** Enlarges to w×h (bilinear between the samples of the smaller plane, whose sample (i, j) sits at (2i, 2j)). */
function up(p: Plane, w: number, h: number): Plane {
  const out = new Float32Array(w * h); for (let y = 0; y < h; y++) { const fy = Math.min(p.h - 1, y / 2), y0 = Math.floor(fy), y1 = Math.min(p.h - 1, y0 + 1), ty = fy - y0; for (let x = 0; x < w; x++) { const fx = Math.min(p.w - 1, x / 2), x0 = Math.floor(fx), x1 = Math.min(p.w - 1, x0 + 1), tx = fx - x0; out[y * w + x] = (p.d[y0 * p.w + x0] * (1 - tx) + p.d[y0 * p.w + x1] * tx) * (1 - ty) + (p.d[y1 * p.w + x0] * (1 - tx) + p.d[y1 * p.w + x1] * tx) * ty; } }
  return { d: out, w, h };
}

/**
 * Fuses 8-bit RGB exposures of equal size. Returns the fused picture (three planes, values about 0..1) and, per exposure, how much of
 * each pixel was taken from it (weights that sum to 1), for carrying fine detail over at full size afterwards.
 *
 * The weight of a pixel in an exposure is the product of: how well exposed it is (near the middle of the range, in every channel), how
 * much local contrast it has, and how colourful it is.
 */
export function fuseExposures(frames: Uint8Array[], w: number, h: number): { fused: Float32Array[]; weights: Float32Array[] } {
  const n = frames.length, px = w * h; const weights: Float32Array[] = []; const total = new Float32Array(px);
  for (const f of frames) {
    const wt = new Float32Array(px), g = new Float32Array(px); for (let i = 0; i < px; i++) g[i] = (f[i * 3] + f[i * 3 + 1] + f[i * 3 + 2]) / 765;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; const r = f[i * 3] / 255, gg = f[i * 3 + 1] / 255, b = f[i * 3 + 2] / 255;
      const lap = Math.abs(4 * g[i] - g[y * w + Math.max(0, x - 1)] - g[y * w + Math.min(w - 1, x + 1)] - g[Math.max(0, y - 1) * w + x] - g[Math.min(h - 1, y + 1) * w + x]); const mu = (r + gg + b) / 3; const sat = Math.sqrt(((r - mu) ** 2 + (gg - mu) ** 2 + (b - mu) ** 2) / 3);
      const ex = Math.exp(-((r - 0.5) ** 2 + (gg - 0.5) ** 2 + (b - 0.5) ** 2) / (2 * 0.2 * 0.2)); wt[i] = (lap + 0.02) * (sat + 0.04) * ex + 1e-6; total[i] += wt[i]; }
    weights.push(wt);
  }
  for (const wt of weights) for (let i = 0; i < px; i++) wt[i] /= total[i];
  const levels = Math.max(1, Math.floor(Math.log2(Math.min(w, h))) - 2); const acc: Plane[][] = [[], [], []]; // per channel, per level
  for (let k = 0; k < n; k++) {
    const gw: Plane[] = [{ d: weights[k], w, h }]; for (let l = 1; l < levels; l++) gw.push(down(gw[l - 1]));
    for (let c = 0; c < 3; c++) {
      const g0 = new Float32Array(px); for (let i = 0; i < px; i++) g0[i] = frames[k][i * 3 + c] / 255; const gp: Plane[] = [{ d: g0, w, h }]; for (let l = 1; l < levels; l++) gp.push(down(gp[l - 1]));
      for (let l = 0; l < levels; l++) { const cur = gp[l]; let lap = cur.d; if (l < levels - 1) { const u = up(gp[l + 1], cur.w, cur.h); lap = new Float32Array(cur.d.length); for (let i = 0; i < lap.length; i++) lap[i] = cur.d[i] - u.d[i]; }
        if (!acc[c][l]) acc[c][l] = { d: new Float32Array(cur.d.length), w: cur.w, h: cur.h }; const a = acc[c][l].d, wv = gw[l].d; for (let i = 0; i < a.length; i++) a[i] += wv[i] * lap[i]; }
    }
  }
  const fused: Float32Array[] = []; for (let c = 0; c < 3; c++) { let cur = acc[c][levels - 1]; for (let l = levels - 2; l >= 0; l--) { const u = up(cur, acc[c][l].w, acc[c][l].h); const d = acc[c][l].d; for (let i = 0; i < d.length; i++) u.d[i] += d[i]; cur = u; } fused.push(cur.d); }
  // For carrying detail over, the weights are smoothed once (a detail should not flip between exposures from pixel to pixel).
  const smooth = weights.map((wt) => up(down({ d: wt, w, h }), w, h).d); for (let i = 0; i < px; i++) { let s = 0; for (const m of smooth) s += m[i]; for (const m of smooth) m[i] /= s || 1; }
  return { fused, weights: smooth };
}
