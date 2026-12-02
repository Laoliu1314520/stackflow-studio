// Renders the three Home-card pictures: simulated exposures are written to disk and stacked by the real engine.
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, basename } from 'node:path';
import sharp from 'sharp';
import { Engine } from '../src/engine/engine';
import type { Img } from '../src/engine/image';
import { adjustParams, applyAdjust, autoStretch } from '../src/shared/adjust';
import { defaultAdjustments, defaultSettings, type Adjustments, type Frame, type Mode } from '../src/shared/types';
import { addLine, addNoise, addStar, blank, rng, saveTiff16 } from '../tests/synth';

const W = 1000, H = 1150; const out = join(process.cwd(), 'src/renderer/assets'); mkdirSync(out, { recursive: true });
const hash = (x: number, y: number) => { let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
const vnoise = (x: number, y: number) => { const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi; const s = (t: number) => t * t * (3 - 2 * t); const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1); return a + (b - a) * s(fx) + (c - a) * s(fy) + (a - b - c + d) * s(fx) * s(fy); };
const fbm = (x: number, y: number, oct = 5) => { let v = 0, a = 0.5; for (let i = 0; i < oct; i++) { v += a * vnoise(x, y); x *= 2.03; y *= 2.03; a *= 0.5; } return v; };

async function stack(mode: Mode, files: string[], patch: (s: ReturnType<typeof defaultSettings>) => void = () => {}): Promise<{ img: Img; median: number[]; mad: number[] }> {
  let info: any = null; const engine = new Engine({ cacheDir: mkdtempSync(join(tmpdir(), 'sf-art-cache-')), threads: 2, workerFile: join(process.cwd(), 'dist/engine/worker.js'), memoryGb: 3, emit: (e, d) => { if (e === 'job' && d.state !== 'running') info = d; } });
  const frames: Frame[] = files.map((p, i) => ({ id: 'f' + i, path: p, name: basename(p), kind: 'light', status: 'ready', flag: 'accepted' })); const settings = defaultSettings(); patch(settings);
  await engine.stack({ jobId: 'art', mode, frames, settings }); if (info?.state !== 'done') throw new Error(`${mode}: ${info?.error}`); const img = engine.resultImage()!; const copy: Img = { ...img, data: Float32Array.from(img.data) }; await engine.destroy();
  console.log(mode, info.result.summary); return { img: copy, median: info.result.median, mad: info.result.mad };
}
async function save(name: string, img: Img, adj: Adjustments): Promise<void> { const p = adjustParams(adj); const buf = Buffer.alloc(img.w * img.h * 3); const t = [0, 0, 0];
  for (let i = 0; i < img.w * img.h; i++) { applyAdjust(img.data[i * 3], img.data[i * 3 + 1], img.data[i * 3 + 2], p, t); buf[i * 3] = Math.round(t[0] * 255); buf[i * 3 + 1] = Math.round(t[1] * 255); buf[i * 3 + 2] = Math.round(t[2] * 255); }
  await sharp(buf, { raw: { width: img.w, height: img.h, channels: 3 } }).jpeg({ quality: 88, mozjpeg: true }).toFile(join(out, name + '.jpg')); }

async function trails(): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'sf-art-t-')); const r = rng(11); const cx = W * 0.6, cy = H * 0.3, n = 64, dth = 0.0095;
  const tint = [[0.75, 0.85, 1], [1, 1, 1], [1, 0.93, 0.75], [1, 0.78, 0.55]];
  const stars = Array.from({ length: 620 }, () => ({ rad: 12 + Math.sqrt(r.f()) * 1150, ang: r.f() * Math.PI * 2, amp: 0.05 + r.f() ** 3.2 * 0.95, col: tint[Math.floor(r.f() * 4)], sig: 0.7 + r.f() * 0.5 }));
  const ridge = (x: number) => H * 0.8 - 70 * fbm(x / 260, 3.3, 4) - 34 * Math.max(0, 1 - Math.abs(x - W * 0.3) / 240) ** 1.5 * 3; const files: string[] = [];
  for (let f = 0; f < n; f++) { const im = blank(W, H);
    for (let y = 0; y < H; y++) { const t = y / H; const glow = Math.exp(-((t - 0.8) ** 2) / 0.03); for (let x = 0; x < W; x++) { const i = (y * W + x) * 3; im.data[i] = 0.006 + 0.03 * glow; im.data[i + 1] = 0.01 + 0.022 * glow + 0.006 * t; im.data[i + 2] = 0.022 + 0.014 * glow + 0.012 * (1 - t); } }
    for (const s of stars) { const a0 = s.ang + f * dth, a1 = a0 + dth * 0.86; addLine(im, cx + s.rad * Math.cos(a0), cy + s.rad * Math.sin(a0), cx + s.rad * Math.cos(a1), cy + s.rad * Math.sin(a1), s.amp, s.sig, s.col); }
    for (let x = 0; x < W; x++) { const y0 = Math.floor(ridge(x)); for (let y = Math.max(0, y0); y < H; y++) { const i = (y * W + x) * 3; const d = (y - y0) / (H - y0 + 1); im.data[i] = 0.004 + 0.004 * d; im.data[i + 1] = 0.005 + 0.005 * d; im.data[i + 2] = 0.008 + 0.006 * d; } }
    if (f === 20) addLine(im, 0, 420, W, 250, 0.6, 1.3, [1, 0.4, 0.3], 16); if (f === 41) addLine(im, 300, 0, 520, 700, 0.3, 0.8); // an airplane and a satellite, for the engine to remove
    addNoise(im, 0.0025, r); const p = join(dir, `t${String(f).padStart(3, '0')}.tif`); await saveTiff16(p, im); files.push(p); }
  const res = await stack('trails', files); await save('trails', res.img, { ...defaultAdjustments(), exposure: 0.9, contrast: 0.18, saturation: 1.35 }); rmSync(dir, { recursive: true, force: true });
}

async function deepsky(): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'sf-art-d-')); const r = rng(5); const scene = blank(W, H, 0.012);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const u = x / W, v = y / H; const d = Math.hypot((u - 0.5) * 1.25, v - 0.47); const cloud = fbm(u * 3.2 + 4, v * 3.6 + 1, 6), lanes = fbm(u * 6.5 + 20, v * 6.5 + 9, 5);
    const body = Math.max(0, cloud - 0.34) * Math.exp(-d * d * 7) * 2.4; const core = Math.exp(-d * d * 55) * (0.5 + cloud); const dust = Math.max(0, 1 - Math.max(0, lanes - 0.5) * 3.2); const i = (y * W + x) * 3;
    scene.data[i] += (0.09 * body + 0.05 * core) * dust; scene.data[i + 1] += (0.022 * body + 0.06 * core) * dust; scene.data[i + 2] += (0.03 * body + 0.075 * core) * dust; }
  for (let k = 0; k < 1500; k++) { const a = 0.006 + r.f() ** 7 * 0.9; const warm = r.f(); addStar(scene, r.f() * W, r.f() * H, a, 0.75 + a * 1.6, [0.85 + 0.15 * warm, 0.9, 1.05 - 0.25 * warm]); }
  const files: string[] = [];
  for (let f = 0; f < 14; f++) { const im: Img = { ...scene, data: Float32Array.from(scene.data) }; if (f === 6) addLine(im, 0, 900, W, 520, 0.08, 0.8, [1, 1, 1], 0, 'add'); addNoise(im, 0.01, r); const p = join(dir, `d${f}.tif`); await saveTiff16(p, im); files.push(p); }
  const res = await stack('deepsky', files, (s) => { s.deepsky.method = 'sigma'; });
  await save('deepsky', res.img, { ...defaultAdjustments(), ...autoStretch(res.median, res.mad), contrast: 0.22, saturation: 1.5 }); rmSync(dir, { recursive: true, force: true });
}

function blur(src: Float32Array, w: number, h: number, sigma: number): Float32Array {
  if (sigma < 0.05) return src; const rad = Math.ceil(sigma * 2.6), k: number[] = []; let s = 0; for (let i = -rad; i <= rad; i++) { const v = Math.exp(-(i * i) / (2 * sigma * sigma)); k.push(v); s += v; } const tmp = new Float32Array(src.length), o = new Float32Array(src.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) { let a = 0; for (let i = -rad; i <= rad; i++) a += src[(y * w + Math.min(w - 1, Math.max(0, x + i))) * 3 + c] * k[i + rad]; tmp[(y * w + x) * 3 + c] = a / s; }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) { let a = 0; for (let i = -rad; i <= rad; i++) a += tmp[(Math.min(h - 1, Math.max(0, y + i)) * w + x) * 3 + c] * k[i + rad]; o[(y * w + x) * 3 + c] = a / s; }
  return o;
}
async function macro(): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'sf-art-m-')); const r = rng(42); const leaf = blank(W, H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const n = fbm(x / 170, y / 170, 5), fine = fbm(x / 9, y / 9, 3); const i = (y * W + x) * 3; const g = 0.1 + 0.16 * n + 0.035 * fine; leaf.data[i] = g * 0.32; leaf.data[i + 1] = g; leaf.data[i + 2] = g * 0.3; }
  const vein = (x0: number, y0: number, x1: number, y1: number, a: number, s: number) => addLine(leaf, x0, y0, x1, y1, a, s, [0.5, 0.95, 0.42], 0, 'add');
  vein(-40, H * 0.93, W + 40, H * 0.1, 0.16, 5); for (let k = 0; k < 13; k++) { const t = 0.04 + k * 0.074, bx = -40 + (W + 80) * t, by = H * 0.93 - H * 0.83 * t; const len = 300 + r.f() * 300; vein(bx, by, bx + len * 0.55, by - len, 0.07, 2.2); vein(bx, by, bx + len, by + len * 0.42, 0.07, 2.2); }
  const base = Float32Array.from(leaf.data);
  for (let k = 0; k < 85; k++) { const cx = r.f() * W, cy = r.f() * H, rad = 9 + r.f() ** 2.2 * 62;
    for (let y = Math.max(0, Math.floor(cy - rad)); y <= Math.min(H - 1, cy + rad); y++) for (let x = Math.max(0, Math.floor(cx - rad)); x <= Math.min(W - 1, cx + rad); x++) { const dx = (x - cx) / rad, dy = (y - cy) / rad, d = Math.hypot(dx, dy); if (d > 1) continue;
      const sx = Math.min(W - 1, Math.max(0, Math.round(cx - dx * rad * 0.8))), sy = Math.min(H - 1, Math.max(0, Math.round(cy - dy * rad * 0.8))); const edge = d ** 5, lit = Math.max(0, dx * 0.7 + dy * 0.7) ** 2 * 0.3; const i = (y * W + x) * 3, j = (sy * W + sx) * 3;
      for (let c = 0; c < 3; c++) leaf.data[i + c] = base[j + c] * (1.2 - 0.75 * edge) + lit * [0.6, 1, 0.55][c]; }
    addStar(leaf, cx - rad * 0.36, cy - rad * 0.38, 0.85, Math.max(1, rad * 0.1)); addStar(leaf, cx + rad * 0.3, cy + rad * 0.34, 0.12, rad * 0.22, [0.7, 1, 0.6]); }
  for (let i = 0; i < leaf.data.length; i++) leaf.data[i] = Math.min(1, Math.max(0.004, leaf.data[i]));
  const sig = [0, 1.4, 3, 5.5, 9, 14]; const stackB = sig.map((s) => blur(leaf.data, W, H, s)); const depth = (x: number, y: number) => Math.min(1, Math.max(0, 0.06 + 0.86 * (1 - y / H) + 0.07 * Math.sin(x / 120))); const n = 11; const files: string[] = [];
  for (let f = 0; f < n; f++) { const focus = f / (n - 1); const im = blank(W, H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const need = Math.abs(depth(x, y) - focus) * 30; let li = 0; while (li < sig.length - 2 && sig[li + 1] < need) li++; const t = Math.min(1, Math.max(0, (need - sig[li]) / (sig[li + 1] - sig[li]))); const i = (y * W + x) * 3; for (let c = 0; c < 3; c++) im.data[i + c] = stackB[li][i + c] * (1 - t) + stackB[li + 1][i + c] * t; }
    addNoise(im, 0.002, r); const p = join(dir, `m${String(f).padStart(2, '0')}.tif`); await saveTiff16(p, im); files.push(p); }
  const res = await stack('macro', files); await save('macro', res.img, { ...defaultAdjustments(), exposure: 0.35, contrast: 0.16, saturation: 1.15 }); rmSync(dir, { recursive: true, force: true });
}

const which = process.argv.slice(2); for (const [name, fn] of [['trails', trails], ['deepsky', deepsky], ['macro', macro]] as const) if (!which.length || which.includes(name)) await fn();
