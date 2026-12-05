// How far one picture is shifted against another (translation only), to a fraction of a pixel. Used to line up the frames of a burst
// for the super-resolution merge, an exposure bracket for the HDR merge, and hand-held bursts for the composites.

/** Brightness prepared for comparing frames of different exposure: logarithm, then zero mean and unit spread. */
export function prepLuma(rgb: Uint8Array, w: number, h: number): Float32Array {
  const n = w * h, out = new Float32Array(n); let s = 0, s2 = 0;
  for (let i = 0; i < n; i++) { const v = Math.log(4 + 0.2126 * rgb[i * 3] + 0.7152 * rgb[i * 3 + 1] + 0.0722 * rgb[i * 3 + 2]); out[i] = v; s += v; s2 += v * v; }
  const mean = s / n, sd = Math.sqrt(Math.max(1e-9, s2 / n - mean * mean)); for (let i = 0; i < n; i++) out[i] = (out[i] - mean) / sd; return out;
}
function halve(src: Float32Array, w: number, h: number): { data: Float32Array; w: number; h: number } {
  const W = w >> 1, H = h >> 1, out = new Float32Array(W * H); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = 2 * y * w + 2 * x; out[y * W + x] = (src[i] + src[i + 1] + src[i + w] + src[i + w + 1]) / 4; } return { data: out, w: W, h: H };
}

/** Two passes of a 1-4-6-4-1 blur in each direction (about 1.4 pixels). */
function soften(src: Float32Array, w: number, h: number): Float32Array {
  let cur = src; for (let pass = 0; pass < 2; pass++) { const t = new Float32Array(w * h), o = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; const l2 = cur[y * w + Math.max(0, x - 2)], l1 = cur[y * w + Math.max(0, x - 1)], r1 = cur[y * w + Math.min(w - 1, x + 1)], r2 = cur[y * w + Math.min(w - 1, x + 2)]; t[i] = (l2 + 4 * l1 + 6 * cur[i] + 4 * r1 + r2) / 16; }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; const u2 = t[Math.max(0, y - 2) * w + x], u1 = t[Math.max(0, y - 1) * w + x], d1 = t[Math.min(h - 1, y + 1) * w + x], d2 = t[Math.min(h - 1, y + 2) * w + x]; o[i] = (u2 + 4 * u1 + 6 * t[i] + 4 * d1 + d2) / 16; }
    cur = o; }
  return cur;
}

/**
 * The shift (dx, dy) for which b(x + dx, y + dy) matches a(x, y) best, found from coarse to fine: at each size the remaining shift is
 * solved from the picture's gradients (Lucas-Kanade) a few times over. `err` is the root-mean-square difference that is left, relative
 * to the pictures' own contrast: about 0.1 to 0.4 for two frames of one scene, near 1.4 for unrelated pictures. `err0` is the same
 * difference with no shift at all. `shared` says how much the two pictures have in common once lined up (their correlation): near 1 for
 * two frames of a detailed scene, near 0 for plain sky, where each frame holds only its own noise and any answer is as good as another.
 * `se` is the standard error of the shift in pixels, from the strength of the gradients against what is left unexplained.
 */
export function estimateShift(a: Float32Array, b: Float32Array, w: number, h: number, start: { dx: number; dy: number } = { dx: 0, dy: 0 }): { dx: number; dy: number; err: number; err0: number; shared: number; se: number } {
  // Detail finer than two pixels is not trustworthy for this: a sensor folds it back as a false pattern (aliasing) that moves the wrong way
  // when the camera shifts. The pictures are therefore smoothed slightly first; the shift is carried by the coarser structure just as well.
  const pa = [{ data: soften(a, w, h), w, h }], pb = [{ data: soften(b, w, h), w, h }]; while (Math.min(pa[pa.length - 1].w, pa[pa.length - 1].h) > 96 && pa.length < 7) { const la = pa[pa.length - 1], lb = pb[pb.length - 1]; pa.push(halve(la.data, la.w, la.h)); pb.push(halve(lb.data, lb.w, lb.h)); }
  let dx = start.dx / 2 ** (pa.length - 1), dy = start.dy / 2 ** (pa.length - 1), err = 0, se = 99, shared = 0;
  for (let lv = pa.length - 1; lv >= 0; lv--) {
    const A = pa[lv], B = pb[lv]; const W = A.w, H = A.h; const m = Math.max(2, Math.min(Math.round(Math.min(W, H) * 0.12), 24)); const step = W * H > 400000 ? 2 : 1;
    for (let it = 0; it < (lv === 0 ? 10 : 5); it++) {
      let gxx = 0, gxy = 0, gyy = 0, bx = 0, by = 0, e2 = 0, cnt = 0, sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0;
      for (let y = m; y < H - m; y += step) for (let x = m; x < W - m; x += step) {
        const fx = x + dx, fy = y + dy; const x0 = Math.floor(fx), y0 = Math.floor(fy); if (x0 < 0 || y0 < 0 || x0 >= W - 1 || y0 >= H - 1) continue; const tx = fx - x0, ty = fy - y0; const j = y0 * W + x0;
        const vb = (B.data[j] * (1 - tx) + B.data[j + 1] * tx) * (1 - ty) + (B.data[j + W] * (1 - tx) + B.data[j + W + 1] * tx) * ty; const i = y * W + x; const e = vb - A.data[i]; const gx = (A.data[i + 1] - A.data[i - 1]) / 2, gy = (A.data[i + W] - A.data[i - W]) / 2;
        gxx += gx * gx; gxy += gx * gy; gyy += gy * gy; bx += gx * e; by += gy * e; e2 += e * e; cnt++; if (lv === 0) { const va = A.data[i]; sa += va; sb += vb; saa += va * va; sbb += vb * vb; sab += va * vb; }
      }
      const det = gxx * gyy - gxy * gxy; err = cnt ? Math.sqrt(e2 / cnt) : 9; if (!(det > 1e-9) || !cnt) { if (lv === 0) se = 99; break; }
      if (lv === 0) { const va = saa / cnt - (sa / cnt) ** 2, vb = sbb / cnt - (sb / cnt) ** 2, cov = sab / cnt - (sa / cnt) * (sb / cnt); shared = va > 1e-12 && vb > 1e-12 ? Math.max(0, Math.min(1, cov / Math.sqrt(va * vb))) : 0;
        se = err * Math.sqrt((gxx + gyy) / det / Math.max(shared, 0.01)) * (3.5 / step); } // neighbouring pixels of a smoothed picture are not independent (about twelve share one piece of information), and only the gradients of what the two pictures share count
      const ux = (gyy * bx - gxy * by) / det, uy = (gxx * by - gxy * bx) / det; dx -= ux; dy -= uy; if (Math.abs(ux) < 0.003 && Math.abs(uy) < 0.003) break;
    }
    if (lv > 0) { dx *= 2; dy *= 2; }
  }
  const A = pa[0].data, B = pb[0].data; let z2 = 0, zc = 0; const m0 = Math.max(2, Math.min(Math.round(Math.min(w, h) * 0.12), 24)), st = w * h > 400000 ? 2 : 1; for (let y = m0; y < h - m0; y += st) for (let x = m0; x < w - m0; x += st) { const e = B[y * w + x] - A[y * w + x]; z2 += e * e; zc++; }
  return { dx, dy, err, err0: zc ? Math.sqrt(z2 / zc) : 9, shared, se };
}

/**
 * In how many of twelve parts of the picture (4 × 3) b matches a clearly better when moved by the whole-pixel shift (dx, dy) than when
 * left where it is. A camera that moved makes most of the picture match better; a subject that crossed a plain background makes only
 * the part with the subject match better.
 */
export function partsBetter(a: Float32Array, b: Float32Array, w: number, h: number, dx: number, dy: number): number {
  const ix = Math.round(dx), iy = Math.round(dy); let better = 0;
  for (let ty = 0; ty < 3; ty++) for (let tx = 0; tx < 4; tx++) {
    const x0 = Math.max(Math.floor((tx * w) / 4), -ix, 0), x1 = Math.min(Math.floor(((tx + 1) * w) / 4), w - ix, w), y0 = Math.max(Math.floor((ty * h) / 3), -iy, 0), y1 = Math.min(Math.floor(((ty + 1) * h) / 3), h - iy, h); let e0 = 0, e1 = 0, n = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const va = a[y * w + x]; const d0 = b[y * w + x] - va, d1 = b[(y + iy) * w + x + ix] - va; e0 += d0 * d0; e1 += d1 * d1; n++; }
    if (n > 200 && e1 < 0.49 * e0) better++;
  }
  return better;
}

/** An 8-bit RGB picture moved by a fraction of a pixel (bilinear), so that it lines up with a reference: out(x, y) = src(x + dx, y + dy). */
export function shiftRgb8(src: Uint8Array, w: number, h: number, dx: number, dy: number): Uint8Array {
  if (Math.abs(dx) < 0.01 && Math.abs(dy) < 0.01) return src; const out = new Uint8Array(src.length);
  for (let y = 0; y < h; y++) { const fy = Math.min(h - 1.001, Math.max(0, y + dy)), y0 = Math.floor(fy), ty = fy - y0; for (let x = 0; x < w; x++) { const fx = Math.min(w - 1.001, Math.max(0, x + dx)), x0 = Math.floor(fx), tx = fx - x0; const i = (y0 * w + x0) * 3, o = (y * w + x) * 3;
    for (let c = 0; c < 3; c++) out[o + c] = (src[i + c] * (1 - tx) + src[i + 3 + c] * tx) * (1 - ty) + (src[i + w * 3 + c] * (1 - tx) + src[i + w * 3 + 3 + c] * tx) * ty + 0.5; } }
  return out;
}

/** An 8-bit RGB picture blurred with a 1-4-6-4-1 kernel in both directions. Used before looking for what moved between the frames of a burst: the false patterns a sensor makes of very fine detail differ from frame to frame but do not survive the blur, something that really moved does. */
export function soften8(src: Uint8Array, w: number, h: number): Uint8Array {
  const t = new Float32Array(src.length), out = new Uint8Array(src.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const l2 = Math.max(0, x - 2), l1 = Math.max(0, x - 1), r1 = Math.min(w - 1, x + 1), r2 = Math.min(w - 1, x + 2), row = y * w; for (let c = 0; c < 3; c++) t[(row + x) * 3 + c] = (src[(row + l2) * 3 + c] + 4 * src[(row + l1) * 3 + c] + 6 * src[(row + x) * 3 + c] + 4 * src[(row + r1) * 3 + c] + src[(row + r2) * 3 + c]) / 16; }
  for (let y = 0; y < h; y++) { const u2 = Math.max(0, y - 2) * w, u1 = Math.max(0, y - 1) * w, d1 = Math.min(h - 1, y + 1) * w, d2 = Math.min(h - 1, y + 2) * w, row = y * w; for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) out[(row + x) * 3 + c] = (t[(u2 + x) * 3 + c] + 4 * t[(u1 + x) * 3 + c] + 6 * t[(row + x) * 3 + c] + 4 * t[(d1 + x) * 3 + c] + t[(d2 + x) * 3 + c]) / 16 + 0.5; }
  return out;
}
