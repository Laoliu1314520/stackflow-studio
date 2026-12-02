// Clone / heal retouching on the stacked result. Strokes are stored in the project and re-applied
// to the untouched stack output, so retouching is non-destructive and undoable.
import type { RetouchStroke } from '../shared/types';
import type { Img } from './image';

function alphaMask(st: RetouchStroke, x0: number, y0: number, bw: number, bh: number): Float32Array {
  const a = new Float32Array(bw * bh); const p = st.points, r = st.radius, hard = r * 0.55;
  const seg = (ax: number, ay: number, bx: number, by: number) => {
    const minX = Math.max(0, Math.floor(Math.min(ax, bx) - r - x0)), maxX = Math.min(bw - 1, Math.ceil(Math.max(ax, bx) + r - x0));
    const minY = Math.max(0, Math.floor(Math.min(ay, by) - r - y0)), maxY = Math.min(bh - 1, Math.ceil(Math.max(ay, by) + r - y0));
    const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy || 1e-9;
    for (let y = minY; y <= maxY; y++) for (let x = minX; x <= maxX; x++) {
      const px = x + x0, py = y + y0; let t = ((px - ax) * dx + (py - ay) * dy) / len2; t = t < 0 ? 0 : t > 1 ? 1 : t;
      const d = Math.hypot(px - (ax + t * dx), py - (ay + t * dy)); if (d >= r) continue;
      const v = d <= hard ? 1 : 0.5 + 0.5 * Math.cos((Math.PI * (d - hard)) / (r - hard)); if (v > a[y * bw + x]) a[y * bw + x] = v;
    }
  };
  if (p.length === 2) seg(p[0], p[1], p[0], p[1]); for (let i = 0; i + 3 < p.length; i += 2) seg(p[i], p[i + 1], p[i + 2], p[i + 3]);
  return a;
}

/** Applies one stroke in place. Returns the source offset actually used (heal picks it automatically). */
export function applyStroke(img: Img, st: RetouchStroke): { dx: number; dy: number } {
  const { w, h, c, data } = img; const p = st.points; if (p.length < 2) return { dx: st.dx, dy: st.dy };
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i < p.length; i += 2) { minX = Math.min(minX, p[i]); maxX = Math.max(maxX, p[i]); minY = Math.min(minY, p[i + 1]); maxY = Math.max(maxY, p[i + 1]); }
  const x0 = Math.max(0, Math.floor(minX - st.radius)), y0 = Math.max(0, Math.floor(minY - st.radius)); const x1 = Math.min(w - 1, Math.ceil(maxX + st.radius)), y1 = Math.min(h - 1, Math.ceil(maxY + st.radius));
  const bw = x1 - x0 + 1, bh = y1 - y0 + 1; if (bw <= 0 || bh <= 0) return { dx: st.dx, dy: st.dy };
  const alpha = alphaMask(st, x0, y0, bw, bh);
  const at = (x: number, y: number, k: number) => data[((y < 0 ? 0 : y >= h ? h - 1 : y) * w + (x < 0 ? 0 : x >= w ? w - 1 : x)) * c + k];
  // Mean colour of the soft edge of the stroke, for the destination or a shifted source.
  const ring = (dx: number, dy: number): number[] => { const m = new Array(c).fill(0); let n = 0;
    for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) { const a = alpha[y * bw + x]; if (a <= 0 || a > 0.6) continue; n++; for (let k = 0; k < c; k++) m[k] += at(x + x0 + dx, y + y0 + dy, k); }
    return m.map((v) => (n ? v / n : 0)); };
  let dx = Math.round(st.dx), dy = Math.round(st.dy); const shift = new Array(c).fill(0);
  if (st.tool === 'heal') {
    const dst = ring(0, 0); let best = Infinity; const dist = Math.max(bw, bh) * 0.75 + st.radius;
    for (let q = 0; q < 8; q++) { const cx = Math.round(Math.cos((q * Math.PI) / 4) * dist), cy = Math.round(Math.sin((q * Math.PI) / 4) * dist);
      if (x0 + cx < 0 || y0 + cy < 0 || x1 + cx >= w || y1 + cy >= h) continue;
      const src = ring(cx, cy); let e = 0; for (let k = 0; k < c; k++) e += Math.abs(src[k] - dst[k]);
      // prefer smooth patches: add the local contrast of the candidate source
      let v = 0, n = 0; for (let y = 0; y < bh; y += 2) for (let x = 0; x < bw; x += 2) { if (alpha[y * bw + x] <= 0) continue; v += Math.abs(at(x + x0 + cx, y + y0 + cy, 0) - src[0]); n++; }
      e += n ? v / n : 0; if (e < best) { best = e; dx = cx; dy = cy; } }
    const src = ring(dx, dy); for (let k = 0; k < c; k++) shift[k] = dst[k] - src[k];
  }
  if (dx === 0 && dy === 0) return { dx, dy };
  const tmp = new Float32Array(bw * bh * c);
  for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) for (let k = 0; k < c; k++) tmp[(y * bw + x) * c + k] = at(x + x0 + dx, y + y0 + dy, k) + shift[k];
  for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) { const a = alpha[y * bw + x]; if (a <= 0) continue; const o = ((y + y0) * w + x + x0) * c, s = (y * bw + x) * c;
    for (let k = 0; k < c; k++) data[o + k] = data[o + k] * (1 - a) + tmp[s + k] * a; }
  return { dx, dy };
}
