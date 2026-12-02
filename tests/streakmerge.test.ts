import { describe, it, expect } from 'vitest';
import { findLines } from '../src/engine/streaks';

/** Draws a thick segment into a binary plane. */
function seg(bin: Uint8Array, diff: Float32Array, w: number, h: number, x0: number, y0: number, x1: number, y1: number, half: number) {
  const n = Math.ceil(Math.hypot(x1 - x0, y1 - y0) * 2);
  for (let i = 0; i <= n; i++) { const x = x0 + ((x1 - x0) * i) / n, y = y0 + ((y1 - y0) * i) / n;
    for (let dy = -half; dy <= half; dy++) for (let dx = -half; dx <= half; dx++) { const xx = Math.round(x + dx), yy = Math.round(y + dy); if (xx >= 0 && yy >= 0 && xx < w && yy < h) { bin[yy * w + xx] = 1; diff[yy * w + xx] = 10; } } }
}

describe('trail detector: one object, one detection', () => {
  it('a blinking aircraft whose longest piece is measured at a slightly wrong angle is still reported once', () => {
    const w = 1000, h = 667; const bin = new Uint8Array(w * h), diff = new Float32Array(w * h);
    const y = (x: number) => 400 - 0.2 * x; // the true path
    for (let x = 0; x < 1000; x += 17) { if (x > 690 && x < 850) continue; seg(bin, diff, w, h, x, y(x), x + 11, y(x + 11), 1); } // dashes
    // The longest piece (dashes merged with a star trail it crosses): centred on the path but turned by about 2.7 degrees, and thicker.
    const cx = 770, cy = y(770), a = Math.atan(-0.2) - 0.047, L = 62; seg(bin, diff, w, h, cx - L * Math.cos(a), cy - L * Math.sin(a), cx + L * Math.cos(a), cy + L * Math.sin(a), 3);
    const lines = findLines(bin, diff, w, h, 30, 1);
    expect(lines.length).toBe(1);
    const l = lines[0]; const len = Math.hypot(l.x1 - l.x0, l.y1 - l.y0); expect(len).toBeGreaterThan(900);
    expect(l.kind).toBe('airplane');
  });
  it('two different trails that cross stay two detections', () => {
    const w = 1000, h = 667; const bin = new Uint8Array(w * h), diff = new Float32Array(w * h);
    seg(bin, diff, w, h, 50, 500, 950, 320, 1); seg(bin, diff, w, h, 300, 100, 620, 600, 1);
    expect(findLines(bin, diff, w, h, 30, 1).length).toBe(2);
  });
  it('a solid bright patch (cloud, glow) with a ragged outline is not reported as trails', () => {
    const w = 1000, h = 667; const bin = new Uint8Array(w * h), diff = new Float32Array(w * h);
    for (let y = 200; y < 420; y++) for (let x = 300; x < 640; x++) { const e = ((x - 470) / 170) ** 2 + ((y - 310) / (95 + 12 * Math.sin(x / 9))) ** 2; if (e < 1) { bin[y * w + x] = 1; diff[y * w + x] = 10; } }
    seg(bin, diff, w, h, 300, 300, 240, 250, 4); seg(bin, diff, w, h, 620, 330, 700, 380, 5); // lobes
    expect(findLines(bin, diff, w, h, 30, 1).length).toBe(0);
  });
  it('a gently curved trail (wide-angle lens) is still one detection', () => {
    const w = 1000, h = 667; const bin = new Uint8Array(w * h), diff = new Float32Array(w * h);
    for (let x = 60; x < 940; x += 2) { const t = (x - 500) / 440; seg(bin, diff, w, h, x, 300 + 28 * t * t, x + 2, 300 + 28 * ((x + 2 - 500) / 440) ** 2, 1); }
    const lines = findLines(bin, diff, w, h, 30, 1); expect(lines.length).toBe(1); expect(Math.hypot(lines[0].x1 - lines[0].x0, lines[0].y1 - lines[0].y0)).toBeGreaterThan(820);
  });
  it('two lights of one aircraft that run together are one detection', () => {
    const w = 1000, h = 667; const bin = new Uint8Array(w * h), diff = new Float32Array(w * h);
    seg(bin, diff, w, h, 80, 480, 900, 250, 1); seg(bin, diff, w, h, 82, 489, 902, 259, 1); for (let x = 120; x < 900; x += 60) { const y = 480 - (230 / 820) * (x - 80); seg(bin, diff, w, h, x, y, x + 1, y + 9, 2); } // strobe flashes bridge the two
    const lines = findLines(bin, diff, w, h, 30, 1); expect(lines.length).toBe(1); expect(lines[0].kind).toBe('airplane');
  });
  it('a short trail lying along a longer one at a clearly different angle is kept', () => {
    const w = 1000, h = 667; const bin = new Uint8Array(w * h), diff = new Float32Array(w * h);
    seg(bin, diff, w, h, 50, 500, 950, 320, 1); const a = Math.atan2(320 - 500, 900) + 0.35; seg(bin, diff, w, h, 500 - 90 * Math.cos(a), 410 - 90 * Math.sin(a), 500 + 90 * Math.cos(a), 410 + 90 * Math.sin(a), 1);
    expect(findLines(bin, diff, w, h, 30, 1).length).toBe(2);
  });
});
