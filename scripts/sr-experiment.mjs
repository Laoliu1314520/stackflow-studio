// An experiment, not part of the app: how should the frames of a burst be merged into a picture of twice the size?
// A real photograph is taken as the scene; frames of an eighth of its size are made from it at random positions, with noise;
// several ways of placing the samples and of sharpening the result are compared with the scene at the merged size (PSNR in dB).
// Usage: node scripts/sr-experiment.mjs photo1.jpg photo2.jpg ...   The choice made in src/engine/tasks.ts (srSplat, srFinish) rests on this.
import sharp from 'sharp';
const files = process.argv.slice(2); const F = 8, G = F / 2;
const cr = (t) => [((-t + 2) * t - 1) * t / 2, ((3 * t - 5) * t * t + 2) / 2, ((-3 * t + 4) * t + 1) * t / 2, (t - 1) * t * t / 2];
for (const file of files) {
  const src = await sharp(file).removeAlpha().raw().toBuffer({ resolveWithObject: true }); const SW = src.info.width, SH = src.info.height, T = src.data;
  const w = Math.floor((SW - 2 * F) / F), h = Math.floor((SH - 2 * F) / F), W = 2 * w, H = 2 * h;
  let seed = 11; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  for (const nf of [4, 8, 16]) {
    const offs = [[0, 0]]; while (offs.length < nf) offs.push([Math.floor(rnd() * F), Math.floor(rnd() * F)]);
    // a frame pixel gathers F × F scene pixels; the frames differ in position by eighths of a frame pixel
    const frames = offs.map(([ox, oy]) => { const f = new Float32Array(w * h * 3); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) { let s = 0; for (let yy = 0; yy < F; yy++) for (let xx = 0; xx < F; xx++) s += T[((F * y + oy + yy) * SW + F * x + ox + xx) * 3 + c]; f[(y * w + x) * 3 + c] = Math.round(Math.max(0, Math.min(255, s / (F * F) + (rnd() + rnd() + rnd() + rnd() - 2) * 2.5))); } return f; });
    // the scene at the merged size: point X lies at the middle of a frame pixel's left half, and gathers G × G scene pixels
    const ideal = (X, Y, c) => { let s = 0; for (let yy = 0; yy < G; yy++) for (let xx = 0; xx < G; xx++) s += T[((G * Y + G / 2 + yy) * SW + G * X + G / 2 + xx) * 3 + c]; return s / (G * G); };
    const psnr = (img) => { let e = 0, n = 0; for (let Y = 8; Y < H - 8; Y++) for (let X = 8; X < W - 8; X++) for (let c = 0; c < 3; c++) { const d = img[(Y * W + X) * 3 + c] - ideal(X, Y, c); e += d * d; n++; } return 10 * Math.log10(65025 / (e / n)); };
    const first = frames[0]; const cubic = new Float32Array(W * H * 3), bil = new Float32Array(W * H * 3);
    for (let Y = 0; Y < H; Y++) for (let X = 0; X < W; X++) { const fx = X / 2, fy = Y / 2, x0 = Math.floor(fx), y0 = Math.floor(fy), wx = cr(fx - x0), wy = cr(fy - y0), tx = fx - x0, ty = fy - y0; for (let c = 0; c < 3; c++) { let v = 0; for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) v += wy[j] * wx[i] * first[(Math.max(0, Math.min(h - 1, y0 + j - 1)) * w + Math.max(0, Math.min(w - 1, x0 + i - 1))) * 3 + c]; cubic[(Y * W + X) * 3 + c] = Math.max(0, Math.min(255, v)); const x1 = Math.min(w - 1, x0 + 1), y1 = Math.min(h - 1, y0 + 1); bil[(Y * W + X) * 3 + c] = (first[(y0 * w + x0) * 3 + c] * (1 - tx) + first[(y0 * w + x1) * 3 + c] * tx) * (1 - ty) + (first[(y1 * w + x0) * 3 + c] * (1 - tx) + first[(y1 * w + x1) * 3 + c] * tx) * ty; } }
    // mode: 'nearest' = every pixel to its nearest point; 'tent' = shared among the four points around it; 'tent4' = the same in quarters.
    // bw: weight of the enlarged first frame at every point (a pixel has weight 4), or -1 = only where nothing landed.
    const merge = (mode, bw) => { const sum = new Float32Array(W * H * 3), cnt = new Float32Array(W * H);
      frames.forEach((f, k) => { const dx = -offs[k][0] / F, dy = -offs[k][1] / F; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const FX = 2 * (x - dx), FY = 2 * (y - dy);
        const put = (X, Y, wt) => { if (X < 0 || Y < 0 || X >= W || Y >= H || wt <= 0) return; const p = Y * W + X; cnt[p] += wt; for (let c = 0; c < 3; c++) sum[p * 3 + c] += wt * f[(y * w + x) * 3 + c]; };
        if (mode === 'nearest') put(Math.round(FX), Math.round(FY), 4); else { const X0 = Math.floor(FX), Y0 = Math.floor(FY), tx = FX - X0, ty = FY - Y0; const q = mode === 'tent4' ? (v) => Math.round(v * 4) : (v) => v * 4; put(X0, Y0, q((1 - tx) * (1 - ty))); put(X0 + 1, Y0, q(tx * (1 - ty))); put(X0, Y0 + 1, q((1 - tx) * ty)); put(X0 + 1, Y0 + 1, q(tx * ty)); } } });
      const out = new Float32Array(W * H * 3); let filled = 0; for (let p = 0; p < W * H; p++) { const b = bw < 0 ? (cnt[p] > 0.5 ? 0 : 1) : bw; if (cnt[p] > 0.5) filled++; for (let c = 0; c < 3; c++) out[p * 3 + c] = (sum[p * 3 + c] + b * bil[p * 3 + c]) / (cnt[p] + b); } return { out, filled: filled / (W * H) }; };
    const sharpen = async (img, o) => { if (!o) return img; const b = Buffer.from(Uint8Array.from(img, (v) => Math.max(0, Math.min(255, Math.round(v))))); return Float32Array.from(await sharp(b, { raw: { width: W, height: H, channels: 3 } }).sharpen(o).raw().toBuffer()); };
    const rows = [`${file.split('/').pop()}: ${nf} frames of ${w}x${h}, random shifts -> ${W}x${H}; one frame enlarged (cubic) ${psnr(cubic).toFixed(2)} dB`];
    for (const [mode, bw] of [['nearest', 1.33], ['tent', -1], ['tent4', -1], ['tent4', 1], ['tent4', 2], ['tent4', 4]]) { const m = merge(mode, bw); const parts = []; for (const o of [null, { sigma: 0.8, m1: 0.5, m2: 1.0 }, { sigma: 1.1, m1: 0.7, m2: 1.4 }, { sigma: 0.9, m1: 0.7, m2: 1.2 }]) parts.push(`${o ? `s${o.sigma}/${o.m1}/${o.m2}` : 'plain'} ${psnr(await sharpen(m.out, o)).toFixed(2)}`); rows.push(`   ${mode} base ${bw < 0 ? 'fill' : bw} (filled ${(m.filled * 100).toFixed(0)}%): ${parts.join(' | ')}`); }
    console.log(rows.join('\n'));
  }
}
