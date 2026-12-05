// Finds faces in a photograph, so that "is it sharp" can be asked of the faces rather than of whatever happens to be sharpest.
//
// The detector is pico (N. Markus, "Object Detection with Pixel Intensity Comparisons Organized in Decision Trees", MIT licence): a cascade
// of small decision trees, each comparing the brightness of pixel pairs inside a square window. It finds faces that look toward the camera,
// more or less upright, from about 5% of the picture's long side upward. It does not find profiles, faces turned far away, or faces behind
// masks and helmets, and it says nothing about eyes or expression.
import { FACEFINDER_B64 } from './facefinder';

export interface Face { /** centre and size in pixels of the picture given to findFaces */ x: number; y: number; size: number; /** how sure: the summed detection score of the windows that agree */ score: number }

let cascade: { depth: number; trees: number; codes: Int8Array; lut: Float32Array; thr: Float32Array } | null = null;
function load() {
  if (cascade) return cascade;
  const bytes = Buffer.from(FACEFINDER_B64, 'base64'); const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength); const depth = dv.getInt32(8, true), trees = dv.getInt32(12, true); const nodes = 1 << depth;
  const codes = new Int8Array(trees * nodes * 4), lut = new Float32Array(trees * nodes), thr = new Float32Array(trees); let p = 16;
  for (let t = 0; t < trees; t++) { for (let k = 0; k < (nodes - 1) * 4; k++) codes[t * nodes * 4 + 4 + k] = dv.getInt8(p + k); p += (nodes - 1) * 4; for (let k = 0; k < nodes; k++) { lut[t * nodes + k] = dv.getFloat32(p, true); p += 4; } thr[t] = dv.getFloat32(p, true); p += 4; }
  return (cascade = { depth, trees, codes, lut, thr });
}

/** Score of the window centred at row r, column c with side s; −1 when the cascade rejects it. */
function classify(px: Uint8Array, w: number, h: number, r: number, c: number, s: number): number {
  const C = load(); const nodes = 1 << C.depth; const R = r * 256, Cc = c * 256; if ((R + 128 * s) / 256 >= h || (R - 128 * s) / 256 < 0 || (Cc + 128 * s) / 256 >= w || (Cc - 128 * s) / 256 < 0) return -1;
  let o = 0;
  for (let t = 0; t < C.trees; t++) {
    const base = t * nodes * 4; let idx = 1;
    for (let j = 0; j < C.depth; j++) { const k = base + 4 * idx; idx = 2 * idx + (px[((R + C.codes[k] * s) >> 8) * w + ((Cc + C.codes[k + 1] * s) >> 8)] <= px[((R + C.codes[k + 2] * s) >> 8) * w + ((Cc + C.codes[k + 3] * s) >> 8)] ? 1 : 0); }
    o += C.lut[t * nodes + idx - nodes]; if (o <= C.thr[t]) return -1;
  }
  return o - C.thr[C.trees - 1];
}

/**
 * Faces in an 8-bit grey picture. Windows of growing size are slid over the picture; windows that the cascade accepts and that overlap are
 * merged, and their scores added. A real face is accepted in many neighbouring windows; a chance pattern in one or two. `minScore` is the
 * summed score a merged group needs.
 */
export function findFaces(px: Uint8Array, w: number, h: number, opts: { minSize?: number; maxSize?: number; minScore?: number } = {}): Face[] {
  const minSize = Math.max(20, Math.round(opts.minSize ?? Math.max(w, h) * 0.04)), maxSize = Math.round(opts.maxSize ?? Math.min(w, h) * 0.9), minScore = opts.minScore ?? FACE_SCORE; const raw: Face[] = [];
  for (let s = minSize; s <= maxSize; s = Math.max(s + 1, Math.round(s * 1.1))) { const step = Math.max(1, Math.round(0.1 * s)); for (let r = (s >> 1) + 1; r <= h - (s >> 1) - 1; r += step) for (let c = (s >> 1) + 1; c <= w - (s >> 1) - 1; c += step) { const q = classify(px, w, h, r, c, s); if (q > 0) raw.push({ x: c, y: r, size: s, score: q }); } }
  // merge overlapping windows (intersection over union above 0.2), strongest first
  raw.sort((a, b) => b.score - a.score); const used = new Uint8Array(raw.length); const out: Face[] = [];
  const iou = (a: Face, b: Face) => { const ox = Math.max(0, Math.min(a.x + a.size / 2, b.x + b.size / 2) - Math.max(a.x - a.size / 2, b.x - b.size / 2)), oy = Math.max(0, Math.min(a.y + a.size / 2, b.y + b.size / 2) - Math.max(a.y - a.size / 2, b.y - b.size / 2)); return (ox * oy) / (a.size * a.size + b.size * b.size - ox * oy); };
  for (let i = 0; i < raw.length; i++) { if (used[i]) continue; let x = 0, y = 0, sz = 0, q = 0, n = 0; for (let j = i; j < raw.length; j++) { if (used[j] || iou(raw[i], raw[j]) <= 0.2) continue; used[j] = 1; x += raw[j].x; y += raw[j].y; sz += raw[j].size; q += raw[j].score; n++; } if (q >= minScore) out.push({ x: x / n, y: y / n, size: sz / n, score: q }); }
  return out.sort((a, b) => b.size - a.size);
}
/** Summed score a group of windows needs to count as a face (set on real photographs: see the unit tests). */
export const FACE_SCORE = 20;
