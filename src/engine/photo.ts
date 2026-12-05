// Measurements of one ordinary photograph for the tools outside the three stacking workspaces (picking the best shots, sorting a shoot,
// making a time-lapse): how sharp its sharpest part is, how much of it is burnt out or black, how bright it is, and a small fingerprint
// of what it shows (for finding shots of the same scene). Everything is measured on a reduced-size decode; nothing is written to the
// photograph or beside it.
import type { PhotoMetrics } from '../shared/tools';
import { quickselect, type Img } from './image';
import { findFaces } from './faces';

/** Display-like brightness (gamma 2.2) of a linear image, one value per pixel. */
function gammaLuma(img: Img): Float32Array {
  const { w, h, c, data } = img; const out = new Float32Array(w * h);
  for (let i = 0, n = w * h; i < n; i++) { const l = c >= 3 ? 0.2126 * data[i * c] + 0.7152 * data[i * c + 1] + 0.0722 * data[i * c + 2] : data[i * c]; out[i] = l <= 0 ? 0 : l >= 1 ? 1 : Math.pow(l, 1 / 2.2); }
  return out;
}
/** 2×2 averaging. */
function half(src: Float32Array, w: number, h: number): { data: Float32Array; w: number; h: number } {
  const W = w >> 1, H = h >> 1, out = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = 2 * y * w + 2 * x; out[y * W + x] = (src[i] + src[i + 1] + src[i + w] + src[i + w + 1]) / 4; }
  return { data: out, w: W, h: H };
}
/** Sum of squared differences between neighbouring pixels, collected per tile of `tile` pixels (of this plane). */
function edgeEnergy(src: Float32Array, w: number, h: number, tile: number, tw: number, th: number): Float32Array {
  const out = new Float32Array(tw * th);
  for (let y = 0; y < h - 1; y++) { const ty = Math.min(th - 1, Math.floor(y / tile)); for (let x = 0; x < w - 1; x++) { const i = y * w + x; const dx = src[i + 1] - src[i], dy = src[i + w] - src[i]; out[ty * tw + Math.min(tw - 1, Math.floor(x / tile))] += dx * dx + dy * dy; } }
  return out;
}

/**
 * Sharpness without knowing the subject: how much of an edge's contrast survives when the picture is halved in size.
 *
 * A crisp edge is one pixel wide. Halving the picture leaves it one (larger) pixel wide, so the summed squared differences between
 * neighbours drop to about half. A blurred edge is a ramp several pixels wide; halving the picture changes the sum hardly at all.
 * The ratio "before halving / after halving" is therefore about 2 or more for crisp detail and about 1 for blur, whatever the subject and
 * however contrasty it is. It is measured per tile, with the part that sensor noise contributes taken off, and the value reported is that
 * of the sharpest tiles: a portrait with a soft background is sharp if the face is.
 *
 * `fine` compares full size with half size (it tells small differences between two shots of the same scene); `sharp` compares half with
 * quarter size (steadier in noisy pictures, used for the plain "is anything in focus" decision).
 */
export function photoMetrics(img: Img): PhotoMetrics {
  const g = gammaLuma(img); const { w, h } = img; const g2 = half(g, w, h), g4 = half(g2.data, g2.w, g2.h);
  const T = 32, tw = Math.max(1, Math.floor(w / T)), th = Math.max(1, Math.floor(h / T));
  const e1 = edgeEnergy(g, w, h, T, tw, th), e2 = edgeEnergy(g2.data, g2.w, g2.h, T / 2, tw, th), e4 = edgeEnergy(g4.data, g4.w, g4.h, T / 4, tw, th);
  // Noise: the typical difference between horizontal neighbours (the median ignores edges, which are few).
  const n = Math.min(200000, (w - 1) * h), stepN = Math.max(1, Math.floor(((w - 1) * h) / n)); const buf = new Float32Array(Math.ceil(((w - 1) * h) / stepN) + 1); let m = 0;
  for (let i = 0; i < w * h - 1; i += stepN) { if (i % w === w - 1) continue; buf[m++] = Math.abs(g[i + 1] - g[i]); }
  const sigma = m ? quickselect(buf, m >> 1, m) / 0.6745 / Math.SQRT2 : 0; const s2 = sigma * sigma; const N = T * T;
  const n1 = 4 * N * s2, n2 = (N * s2) / 4, n4 = (N * s2) / 64; // what pure noise adds to a tile at each size
  // The tiles with the most fine detail are where the picture is sharpest (the noise is the same everywhere, so it does not decide the
  // ranking). Over the best tenth of the tiles, the energies are summed before the ratio is taken: strong edges count for more than faint ones.
  let noiseShare = 0; let topTiles: number[] = [];
  const ratio = (num: Float32Array, nn: number, den: Float32Array, nd: number): number => {
    const idx: number[] = []; for (let t = 0; t < tw * th; t++) if (den[t] - nd > Math.max(6 * nd, 1e-6 * N)) idx.push(t); if (!idx.length) return 0;
    idx.sort((a, b) => num[b] - num[a]); const k = Math.max(Math.min(4, idx.length), Math.round(idx.length * 0.1)); let a = 0, b = 0; let raw = 0; for (let q = 0; q < k; q++) { a += Math.max(0, num[idx[q]] - nn); b += den[idx[q]] - nd; raw += num[idx[q]]; }
    noiseShare = raw > 0 ? Math.min(1, (k * nn) / raw) : 1; topTiles = idx.slice(0, k); return b > 0 ? a / b : 0;
  };
  const fine = ratio(e1, n1, e2, n2), sharp = ratio(e2, n2, e4, n4); // (noiseShare and topTiles are left at the values for `sharp`)
  // Where the picture is sharpest (centre of the sharpest tiles), as a place to look at when two shots are compared.
  let fx = 0, fy = 0; for (const t of topTiles) { fx += ((t % tw) + 0.5) * T; fy += (Math.floor(t / tw) + 0.5) * T; } let focus: [number, number] = topTiles.length ? [fx / topTiles.length / w, fy / topTiles.length / h] : [0.5, 0.5];
  // The same measure over everything that has detail, not just the sharpest tenth: for a landscape, front to back.
  let ea = 0, eb = 0; for (let t = 0; t < tw * th; t++) { const d = e4[t] - n4; if (d <= Math.max(6 * n4, 1e-6 * N)) continue; ea += Math.max(0, e2[t] - n2); eb += d; } const even = eb > 0 ? ea / eb : 0;
  // Faces, found on a copy at most 1024 pixels wide, and the same sharpness measure inside the larger ones.
  const f = Math.max(1, Math.ceil(Math.max(w, h) / 1024)), sw = Math.floor(w / f), sh = Math.floor(h / f); const small = new Uint8Array(sw * sh);
  for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) { let s = 0; for (let yy = 0; yy < f; yy++) for (let xx = 0; xx < f; xx++) s += g[(y * f + yy) * w + x * f + xx]; small[y * sw + x] = Math.min(255, Math.round((255 * s) / (f * f))); }
  const found = findFaces(small, sw, sh).map((q) => ({ x: q.x * f, y: q.y * f, size: q.size * f })); const main = found.filter((q) => q.size >= 0.6 * found[0].size);
  let a1 = 0, a2 = 0, a4 = 0;
  for (const q of main) { const x0 = Math.max(0, Math.floor((q.x - q.size / 2) / T)), x1 = Math.min(tw - 1, Math.floor((q.x + q.size / 2) / T)), y0 = Math.max(0, Math.floor((q.y - q.size / 2) / T)), y1 = Math.min(th - 1, Math.floor((q.y + q.size / 2) / T)); for (let ty = y0; ty <= y1; ty++) for (let tx = x0; tx <= x1; tx++) { const t = ty * tw + tx; a1 += Math.max(0, e1[t] - n1); a2 += Math.max(0, e2[t] - n2); a4 += Math.max(0, e4[t] - n4); } }
  const faces = found.length ? { faces: found.length, faceSharp: a4 > 0 ? a2 / a4 : 0, faceFine: a2 > 0 ? a1 / a2 : 0, faceSize: found[0].size / Math.max(w, h), faceBoxes: found.slice(0, 8).map((q) => [q.x / w, q.y / h, q.size / w] as [number, number, number]) } : { faces: 0 };
  if (found.length) focus = [found[0].x / w, found[0].y / h];
  // Exposure. "Burnt out" is pure white in the picture itself; "black" is below what a screen shows as detail.
  const { c, data } = img; let blown = 0, black = 0; const lv = new Float32Array(Math.ceil((w * h) / 7) + 1); let k = 0;
  for (let i = 0, px = w * h; i < px; i++) { const r = data[i * c], gg = c >= 3 ? data[i * c + 1] : r, b = c >= 3 ? data[i * c + 2] : r; if (r >= 0.985 && gg >= 0.985 && b >= 0.985) blown++; if (g[i] <= 0.035) black++; if (i % 7 === 0) lv[k++] = g[i]; }
  // Fingerprint: 9×8 block averages; each bit says whether a block is brighter than its right-hand neighbour (unchanged by exposure).
  const cell = (cx: number, cy: number) => { const x0 = Math.floor((cx * w) / 9), x1 = Math.max(x0 + 1, Math.floor(((cx + 1) * w) / 9)), y0 = Math.floor((cy * h) / 8), y1 = Math.max(y0 + 1, Math.floor(((cy + 1) * h) / 8)); let s = 0; for (let y = y0; y < y1; y += 2) for (let x = x0; x < x1; x += 2) s += g[y * w + x]; return s / (Math.ceil((y1 - y0) / 2) * Math.ceil((x1 - x0) / 2)); };
  let hash = '';
  for (let cy = 0; cy < 8; cy++) { let byte = 0; let prev = cell(0, cy); for (let cx = 1; cx < 9; cx++) { const v = cell(cx, cy); byte = (byte << 1) | (prev > v ? 1 : 0); prev = v; } hash += byte.toString(16).padStart(2, '0'); }
  return { sharp, fine, blown: blown / (w * h), black: black / (w * h), level: k ? quickselect(lv, k >> 1, k) : 0, noise: sigma, noiseShare, hash, even, focus, ...faces };
}

/**
 * One frame of a video: the photograph scaled to fill `width`×`height` (centred, cropped to the video's shape), with `gain` applied to
 * its brightness (flicker correction), as 8-bit RGBA ready for the encoder.
 */
export function videoFrame(img: Img, width: number, height: number, gain: number, lut: Uint8Array): Uint8ClampedArray {
  const { w, h, c, data } = img; const scale = Math.max(width / w, height / h); const sw = width / scale, sh = height / scale; const ox = (w - sw) / 2, oy = (h - sh) / 2; const out = new Uint8ClampedArray(width * height * 4);
  const step = 1 / scale; const box = Math.max(1, Math.round(step)); // shrinking: average `box`×`box` source pixels per output pixel
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const fx = ox + (x + 0.5) * step - 0.5, fy = oy + (y + 0.5) * step - 0.5; let r = 0, g = 0, b = 0;
    if (box > 1) { const x0 = Math.max(0, Math.min(w - box, Math.round(fx - (box - 1) / 2))), y0 = Math.max(0, Math.min(h - box, Math.round(fy - (box - 1) / 2))); for (let yy = y0; yy < y0 + box; yy++) for (let xx = x0; xx < x0 + box; xx++) { const i = (yy * w + xx) * c; r += data[i]; g += data[i + Math.min(1, c - 1)]; b += data[i + Math.min(2, c - 1)]; } const q = 1 / (box * box); r *= q; g *= q; b *= q; }
    else { const x0 = Math.max(0, Math.min(w - 2, Math.floor(fx))), y0 = Math.max(0, Math.min(h - 2, Math.floor(fy))); const tx = Math.max(0, Math.min(1, fx - x0)), ty = Math.max(0, Math.min(1, fy - y0)); const at = (xx: number, yy: number, ch: number) => data[(yy * w + xx) * c + Math.min(ch, c - 1)];
      const mix = (ch: number) => (at(x0, y0, ch) * (1 - tx) + at(x0 + 1, y0, ch) * tx) * (1 - ty) + (at(x0, y0 + 1, ch) * (1 - tx) + at(x0 + 1, y0 + 1, ch) * tx) * ty; r = mix(0); g = mix(1); b = mix(2); }
    const o = (y * width + x) * 4; const e = (v: number) => { v *= gain; return lut[v <= 0 ? 0 : v >= 1 ? 4096 : (v * 4096) | 0]; };
    out[o] = e(r); out[o + 1] = e(g); out[o + 2] = e(b); out[o + 3] = 255;
  }
  return out;
}
