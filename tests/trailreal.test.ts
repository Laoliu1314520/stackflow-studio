// The trail detector on sequences built like real ones: a dense star field that drifts a little between exposures, sensor noise,
// and trails that are short and faint in each frame but carry on from one frame to the next. (The numbers measured on hand-labelled
// photographs are in docs/TEST-REPORT.md; those photographs are not part of this repository.)
import { describe, it, expect } from 'vitest';
import { confirmTrails, trailCandidates, type Candidate } from '../src/engine/streaks';

const W = 640, H = 420;
function rng(seed: number) { let s = seed >>> 0; const f = () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; return { f, g: () => Math.sqrt(-2 * Math.log(f() + 1e-12)) * Math.cos(2 * Math.PI * f()) }; }
type Draw = (img: Float32Array, frame: number) => void;
/** A soft line of light: `amp` at its centre, Gaussian across with `sigma`. */
function line(img: Float32Array, x0: number, y0: number, x1: number, y1: number, amp: number, sigma: number): void {
  const dx = x1 - x0, dy = y1 - y0, len2 = dx * dx + dy * dy, pad = Math.ceil(sigma * 4);
  for (let y = Math.max(0, Math.floor(Math.min(y0, y1) - pad)); y <= Math.min(H - 1, Math.ceil(Math.max(y0, y1) + pad)); y++) for (let x = Math.max(0, Math.floor(Math.min(x0, x1) - pad)); x <= Math.min(W - 1, Math.ceil(Math.max(x0, x1) + pad)); x++) {
    let t = ((x - x0) * dx + (y - y0) * dy) / len2; t = t < 0 ? 0 : t > 1 ? 1 : t; const d2 = (x - x0 - t * dx) ** 2 + (y - y0 - t * dy) ** 2; const v = amp * Math.exp(-d2 / (2 * sigma * sigma)); const i = y * W + x; if (v > 1e-5) img[i] = Math.max(img[i], img[i] + v * (1 - 0)); }
}
/** `n` frames of a dense star field (2500 stars, drifting 1.3 px per frame) with noise; `extra` draws whatever each test adds. */
function sequence(n: number, extra: Draw, seed = 11): Float32Array[] {
  const r = rng(seed); const stars = Array.from({ length: 2500 }, () => ({ x: r.f() * (W + 40) - 20, y: r.f() * H, a: 0.02 + r.f() ** 4 * 0.6 })); const out: Float32Array[] = [];
  for (let f = 0; f < n; f++) {
    const img = new Float32Array(W * H).fill(0.03);
    for (const s of stars) { const sx = s.x + f * 1.3, sy = s.y + f * 0.2; for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) { const x = Math.round(sx) + dx, y = Math.round(sy) + dy; if (x < 0 || y < 0 || x >= W || y >= H) continue; img[y * W + x] += s.a * Math.exp(-((x - sx) ** 2 + (y - sy) ** 2) / (2 * 0.8 * 0.8)); } }
    extra(img, f); for (let i = 0; i < W * H; i++) img[i] += r.g() * 0.004; out.push(img);
  }
  return out;
}
/** What the scan does: candidates per frame, then each frame decided with its neighbours' candidates. */
function scan(frames: Float32Array[]) {
  const c: Candidate[][] = frames.map((cur, i) => trailCandidates(cur, frames[i - 1] ?? null, frames[i + 1] ?? null, W, H, { sigma: 6, minLength: 0.03 * W }));
  return frames.map((_f, i) => confirmTrails(c[i], i > 0 ? c[i - 1] : null, i + 1 < frames.length ? c[i + 1] : null, 0.03 * W));
}
const len = (s: { x0: number; y0: number; x1: number; y1: number }) => Math.hypot(s.x1 - s.x0, s.y1 - s.y0);

describe('trail detection on realistic sequences', () => {
  it('a plain dense star field raises no alarm in any frame, including the first and the last', () => {
    const found = scan(sequence(6, () => {})); expect(found.map((f) => f.length)).toEqual([0, 0, 0, 0, 0, 0]);
  });

  it('a faint aircraft that moves 58 px per frame is found in every frame it crosses, and nowhere else', () => {
    // As bright as a typical star in this field (where every star leaves a
    // residue between frames), 45 px long in each frame. Together the pieces are one flight path.
    const plane: Draw = (img, f) => { if (f >= 2 && f <= 5) { const t = f - 2; line(img, 80 + t * 52, 300 - t * 26, 80 + t * 52 + 40, 300 - t * 26 - 20, 0.06, 0.9); } };
    const found = scan(sequence(8, plane)); expect(found.map((f) => (f.length ? 1 : 0))).toEqual([0, 0, 1, 1, 1, 1, 0, 0]);
    for (let f = 2; f <= 5; f++) { const s = found[f][0]; expect(found[f].length).toBe(1); expect(len(s)).toBeGreaterThan(15); expect(len(s)).toBeLessThan(60); /* a star on the path can hide part of a piece */ const mx = (s.x0 + s.x1) / 2, my = (s.y0 + s.y1) / 2; expect(Math.abs(mx - (100 + (f - 2) * 52))).toBeLessThan(8); expect(Math.abs(my - (290 - (f - 2) * 26))).toBeLessThan(8); }
  });

  it('a bright aircraft crossing the frame in one exposure is found in that frame only: no pale ghost in the frames before and after', () => {
    const plane: Draw = (img, f) => { if (f === 3) line(img, 30, 60, 600, 380, 0.5, 1.2); };
    const found = scan(sequence(7, plane)); expect(found.map((f) => f.length)).toEqual([0, 0, 0, 1, 0, 0, 0]); expect(len(found[3][0])).toBeGreaterThan(560);
  });

  it('a satellite in the first frame and one in the last frame are found although those frames have one neighbour only', () => {
    const sats: Draw = (img, f) => { if (f === 0) line(img, 100, 80, 320, 140, 0.08, 0.8); if (f === 4) line(img, 500, 100, 380, 330, 0.08, 0.8); };
    const found = scan(sequence(5, sats)); expect(found.map((f) => f.length)).toEqual([1, 0, 0, 0, 1]); expect(found[0][0].kind).toBe('satellite');
  });

  it('wisps of cloud that drift between exposures are not taken for trails, and a real trail beside them still is', () => {
    // Long, straight, soft bands 5 px wide (sigma), brighter than the trail, sliding 9 px per frame.
    const sky: Draw = (img, f) => { for (let k = 0; k < 4; k++) line(img, 40 + k * 30, 60 + k * 85 + f * 9, 520 + k * 30, 90 + k * 85 + f * 9, 0.05, 5); if (f === 2) line(img, 420, 30, 600, 200, 0.06, 0.9); };
    const found = scan(sequence(6, sky)); expect(found.map((f) => f.length)).toEqual([0, 0, 1, 0, 0, 0]); expect(len(found[2][0])).toBeGreaterThan(150); // 248 px drawn; the part that crosses a wisp may be left out
  });

  it('a roofline against a sky that brightens for one exposure is not a trail', () => {
    const scene: Draw = (img, f) => { for (let y = 330; y < H; y++) for (let x = 0; x < W; x++) img[y * W + x] = 0.004; if (f === 2) for (let y = 0; y < 330; y++) for (let x = 0; x < W; x++) img[y * W + x] += 0.04; };
    const found = scan(sequence(5, scene)); expect(found.map((f) => f.length)).toEqual([0, 0, 0, 0, 0]);
  });
});
