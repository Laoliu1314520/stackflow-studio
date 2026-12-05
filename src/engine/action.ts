// Where the moving subject is in each frame of a burst taken from one spot (for the action-sequence composite).
import { quickselect } from './image';

/**
 * `frames` are reduced-size 8-bit RGB pictures of equal size. Returns, per frame, a soft mask (0..1) of what differs from the scene
 * without the subject; the frames chosen for the composite (the first frame, then every frame whose subject overlaps the ones already
 * chosen by no more than `overlap` of its own area); and how many frames show a moving subject at all.
 *
 * The scene without the subject is the per-pixel median of the frames, which works when the subject is in a different place in most of
 * them. "Differs" means: by more than six times the typical frame-to-frame difference (noise), and by at least 10% of full brightness.
 * Small specks are dropped, the rest is grown by two pixels and given a soft edge.
 */
export function subjectMasks(frames: Uint8Array[], w: number, h: number, overlap = 0.15, /** how much more a pixel must differ where the scene itself has an edge, as a share of that edge's height (0 = no allowance). A frame that lies a fraction of a pixel off differs from the others along every sharp edge without anything having moved. */ edge = 0): { masks: Float32Array[]; chosen: number[]; moved: number; /** the scene without what moved (reduced size) */ background: Uint8Array; /** per frame: the share of the picture in which something moved */ areas: number[] } {
  const n = frames.length, px = w * h; const bg = new Uint8Array(px * 3); const buf = new Float32Array(n);
  for (let i = 0; i < px * 3; i++) { for (let k = 0; k < n; k++) buf[k] = frames[k][i]; bg[i] = quickselect(buf, n >> 1, n); }
  // noise: the median absolute difference from the background, over a sample of pixels of all frames
  const sample = new Float32Array(Math.min(200000, px * n)); let c = 0; const step = Math.max(1, Math.floor((px * n) / sample.length));
  for (let q = 0; q < px * n && c < sample.length; q += step) { const k = q % n, i = Math.floor(q / n) * 3; sample[c++] = Math.max(Math.abs(frames[k][i] - bg[i]), Math.abs(frames[k][i + 1] - bg[i + 1]), Math.abs(frames[k][i + 2] - bg[i + 2])); }
  const noise = c ? quickselect(sample, c >> 1, c) / 0.6745 : 1; const thr = Math.max(26, 6 * noise);
  // the height of the edge at every pixel of the scene: brightest minus darkest of the 3 × 3 pixels around it (green channel)
  let rise: Uint8Array | null = null; if (edge > 0) { rise = new Uint8Array(px); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let lo = 255, hi = 0; for (let dy = -1; dy <= 1; dy++) { const yy = y + dy; if (yy < 0 || yy >= h) continue; for (let dx = -1; dx <= 1; dx++) { const xx = x + dx; if (xx < 0 || xx >= w) continue; const v = bg[(yy * w + xx) * 3 + 1]; if (v < lo) lo = v; if (v > hi) hi = v; } } rise[y * w + x] = hi - lo; } }
  const masks: Float32Array[] = [], hard: Uint8Array[] = [], area: number[] = [];
  for (let k = 0; k < n; k++) {
    const f = frames[k]; let m = new Uint8Array(px); for (let i = 0; i < px; i++) { const d = Math.max(Math.abs(f[i * 3] - bg[i * 3]), Math.abs(f[i * 3 + 1] - bg[i * 3 + 1]), Math.abs(f[i * 3 + 2] - bg[i * 3 + 2])); if (d > thr + (rise ? edge * rise[i] : 0)) m[i] = 1; }
    // drop specks: connected pieces smaller than 0.02% of the picture (and at least 12 pixels)
    const minPix = Math.max(12, Math.round(px * 0.0002)); const seen = new Uint8Array(px); const stack: number[] = [];
    for (let s = 0; s < px; s++) { if (!m[s] || seen[s]) continue; const piece: number[] = []; stack.push(s); seen[s] = 1; while (stack.length) { const i = stack.pop()!; piece.push(i); const x = i % w, y = (i - x) / w; if (x > 0 && m[i - 1] && !seen[i - 1]) { seen[i - 1] = 1; stack.push(i - 1); } if (x < w - 1 && m[i + 1] && !seen[i + 1]) { seen[i + 1] = 1; stack.push(i + 1); } if (y > 0 && m[i - w] && !seen[i - w]) { seen[i - w] = 1; stack.push(i - w); } if (y < h - 1 && m[i + w] && !seen[i + w]) { seen[i + w] = 1; stack.push(i + w); } } if (piece.length < minPix) for (const i of piece) m[i] = 0; }
    // grow by two pixels, then soften the edge (two passes of a 3×3 average)
    for (let pass = 0; pass < 2; pass++) { const g = new Uint8Array(px); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; if (m[i] || (x > 0 && m[i - 1]) || (x < w - 1 && m[i + 1]) || (y > 0 && m[i - w]) || (y < h - 1 && m[i + w])) g[i] = 1; } m = g; }
    let a = 0; for (let i = 0; i < px; i++) a += m[i]; hard.push(m); area.push(a);
    let soft = Float32Array.from(m); for (let pass = 0; pass < 2; pass++) { const g = new Float32Array(px); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let s = 0, cnt = 0; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue; s += soft[yy * w + xx]; cnt++; } g[y * w + x] = s / cnt; } soft = g; }
    masks.push(soft);
  }
  const moved = area.filter((a) => a > 0).length; const chosen = [0]; const taken = Uint8Array.from(hard[0]);
  for (let k = 1; k < n; k++) { if (!area[k]) continue; let both = 0; for (let i = 0; i < px; i++) if (hard[k][i] && taken[i]) both++; if (both > overlap * area[k]) continue; chosen.push(k); for (let i = 0; i < px; i++) if (hard[k][i]) taken[i] = 1; }
  return { masks, chosen, moved, background: bg, areas: area.map((a) => a / px) };
}
