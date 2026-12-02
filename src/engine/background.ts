// Background extraction: models the smooth sky gradient (light pollution, moonlight) with a low-order
// polynomial fitted to robust background samples, and subtracts it. Objects are excluded by iterative rejection.
import { quickselect, type Img } from './image';

function terms(x: number, y: number, deg: number, out: Float64Array): number { let n = 0; for (let i = 0; i <= deg; i++) for (let j = 0; j <= deg - i; j++) out[n++] = Math.pow(x, i) * Math.pow(y, j); return n; }
function solve(A: Float64Array, b: Float64Array, n: number): Float64Array | null {
  const M = new Float64Array(n * (n + 1)); for (let r = 0; r < n; r++) { for (let c = 0; c < n; c++) M[r * (n + 1) + c] = A[r * n + c]; M[r * (n + 1) + n] = b[r]; }
  for (let c = 0; c < n; c++) { let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r * (n + 1) + c]) > Math.abs(M[p * (n + 1) + c])) p = r; if (Math.abs(M[p * (n + 1) + c]) < 1e-14) return null;
    if (p !== c) for (let k = 0; k <= n; k++) { const t = M[c * (n + 1) + k]; M[c * (n + 1) + k] = M[p * (n + 1) + k]; M[p * (n + 1) + k] = t; }
    for (let r = 0; r < n; r++) { if (r === c) continue; const f = M[r * (n + 1) + c] / M[c * (n + 1) + c]; if (f !== 0) for (let k = c; k <= n; k++) M[r * (n + 1) + k] -= f * M[c * (n + 1) + k]; } }
  const x = new Float64Array(n); for (let i = 0; i < n; i++) x[i] = M[i * (n + 1) + n] / M[i * (n + 1) + i]; return x;
}

export interface BackgroundModel { degree: number; coeffs: Float64Array[]; pedestal: number[]; cellsUsed: number; cellsTotal: number }

export function fitBackground(img: Img, degree: 1 | 2 | 3): BackgroundModel | null {
  const { w, h, c, data } = img; const gx = 28, gy = Math.max(8, Math.round((28 * h) / w)); const cw = w / gx, ch = h / gy; const nT = ((degree + 1) * (degree + 2)) / 2;
  const cells: { x: number; y: number; v: number[] }[] = []; const samp = new Float32Array(400);
  for (let j = 0; j < gy; j++) for (let i = 0; i < gx; i++) {
    const x0 = Math.floor(i * cw), y0 = Math.floor(j * ch), x1 = Math.floor((i + 1) * cw), y1 = Math.floor((j + 1) * ch); const sx = Math.max(1, Math.floor((x1 - x0) / 20)), sy = Math.max(1, Math.floor((y1 - y0) / 20)); const v: number[] = [];
    for (let k = 0; k < c; k++) { let n = 0; for (let y = y0; y < y1 && n < 400; y += sy) for (let x = x0; x < x1 && n < 400; x += sx) samp[n++] = data[(y * w + x) * c + k]; if (n < 8) { v.push(NaN); continue; }
      // median of the samples that are not stars: clip everything well above the first median, then take the median again
      let med = quickselect(samp, n >> 1, n); const dev = new Float32Array(n); for (let q = 0; q < n; q++) dev[q] = Math.abs(samp[q] - med); const mad = quickselect(dev, n >> 1, n) * 1.4826 + 1e-9; let m = 0; for (let q = 0; q < n; q++) if (samp[q] < med + 2 * mad) samp[m++] = samp[q]; med = m > 4 ? quickselect(samp, m >> 1, m) : med; v.push(med); }
    if (v.every(Number.isFinite)) cells.push({ x: ((i + 0.5) / gx) * 2 - 1, y: ((j + 0.5) / gy) * 2 - 1, v });
  }
  if (cells.length < nT * 3) return null;
  const coeffs: Float64Array[] = [], pedestal: number[] = []; const T = new Float64Array(nT); let usedMin = cells.length;
  for (let k = 0; k < c; k++) {
    let keep = cells.map(() => true); let co: Float64Array | null = null;
    for (let it = 0; it < 5; it++) {
      const A = new Float64Array(nT * nT), b = new Float64Array(nT);
      cells.forEach((cl, q) => { if (!keep[q]) return; terms(cl.x, cl.y, degree, T); for (let r = 0; r < nT; r++) { b[r] += T[r] * cl.v[k]; for (let s = 0; s < nT; s++) A[r * nT + s] += T[r] * T[s]; } });
      co = solve(A, b, nT); if (!co) return null;
      const res = cells.map((cl) => { terms(cl.x, cl.y, degree, T); let m = 0; for (let r = 0; r < nT; r++) m += co![r] * T[r]; return cl.v[k] - m; });
      const kept = Float32Array.from(res.filter((_, q) => keep[q]).map(Math.abs)); const sig = quickselect(kept, kept.length >> 1) * 1.4826 + 1e-9;
      // anything clearly brighter than the fitted sky is an object (nebula, galaxy, foreground) and must not shape the model
      const next = res.map((r) => r < 2 * sig && r > -3.5 * sig); if (next.filter(Boolean).length < nT * 3) break; if (next.every((v, q) => v === keep[q])) break; keep = next;
    }
    coeffs.push(co!); usedMin = Math.min(usedMin, keep.filter(Boolean).length);
    const vals = Float32Array.from(cells.filter((_, q) => keep[q]).map((cl) => { terms(cl.x, cl.y, degree, T); let m = 0; for (let r = 0; r < nT; r++) m += co![r] * T[r]; return m; })); pedestal.push(quickselect(vals, vals.length >> 1));
  }
  return { degree, coeffs, pedestal, cellsUsed: usedMin, cellsTotal: cells.length };
}

/** Returns a copy of the image with the modelled gradient removed; the typical background level is kept. */
export function removeBackground(img: Img, model: BackgroundModel, alloc: (n: number) => Float32Array): Img {
  const { w, h, c, data } = img; const out = alloc(w * h * c); const d = model.degree; const nT = ((d + 1) * (d + 2)) / 2; const xp = new Float64Array(w * (d + 1));
  for (let x = 0; x < w; x++) { const nx = ((x + 0.5) / w) * 2 - 1; for (let i = 0; i <= d; i++) xp[x * (d + 1) + i] = Math.pow(nx, i); }
  const row = new Float64Array((d + 1) * c); // per channel: polynomial in x for this row
  for (let y = 0; y < h; y++) {
    const ny = ((y + 0.5) / h) * 2 - 1; row.fill(0);
    for (let k = 0; k < c; k++) { let n = 0; for (let i = 0; i <= d; i++) for (let j = 0; j <= d - i; j++) row[k * (d + 1) + i] += model.coeffs[k][n++] * Math.pow(ny, j); }
    for (let x = 0; x < w; x++) { const o = (y * w + x) * c; for (let k = 0; k < c; k++) { let m = 0; for (let i = 0; i <= d; i++) m += row[k * (d + 1) + i] * xp[x * (d + 1) + i]; out[o + k] = data[o + k] - (m - model.pedestal[k]); } }
  }
  void nT; return { w, h, c, data: out };
}
