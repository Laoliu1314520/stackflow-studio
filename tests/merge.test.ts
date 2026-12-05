// Tools that merge several frames into one picture: super-resolution, HDR, long exposure and clean scene, and the full-size last frame
// of a time-lapse. Every test writes real image files, runs the engine on them, reads the result back and measures it.
import { describe, it, expect } from 'vitest';
import { copyFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { basename, join } from 'node:path';
import sharp from 'sharp';
import { estimateShift, prepLuma } from '../src/engine/shift';
import { fuseExposures } from '../src/engine/fuse';
import { tasks, toDisplay8 } from '../src/engine/tasks';
import { decodePreview, decodeRgb8 } from '../src/engine/decode';
import { makeEngine, tmp } from './helpers';

function rng(seed: number) { let s = seed >>> 0; return () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const save = async (file: string, rgb: Uint8Array, w: number, h: number) => { await sharp(Buffer.from(rgb), { raw: { width: w, height: h, channels: 3 } }).png({ compressionLevel: 1 }).toFile(file); return file; };
const load = async (file: string) => { const { data, info } = await sharp(file).raw().toBuffer({ resolveWithObject: true }); return { d: new Uint8Array(data), w: info.width, h: info.height }; };
/** A detailed scene: blocks, a fine grating (period 3 pixels) in the middle, and thin diagonal lines. Values 0..255, one channel. */
function detailed(W: number, H: number, seed: number): Float32Array {
  const r = rng(seed); const g = new Float32Array(W * H).fill(90);
  for (let k = 0; k < 220; k++) { const x0 = Math.floor(r() * W), y0 = Math.floor(r() * H), bw = 3 + Math.floor(r() * 60), bh = 3 + Math.floor(r() * 50), v = 30 + r() * 200; for (let y = y0; y < Math.min(H, y0 + bh); y++) for (let x = x0; x < Math.min(W, x0 + bw); x++) g[y * W + x] = v; }
  for (let y = H * 0.4; y < H * 0.6; y++) for (let x = W * 0.35; x < W * 0.65; x++) g[Math.floor(y) * W + Math.floor(x)] = Math.floor(x) % 3 === 0 ? 215 : 45; // 3-pixel grating: finer than a half-size frame can hold
  for (let t = 0; t < W; t++) { const y = Math.floor(H * 0.1 + t * 0.31); if (y < H) g[y * W + t] = 240; }
  return g;
}
const psnr = (a: Uint8Array, b: Float32Array, W: number, H: number, m = 16) => { let s = 0, n = 0; for (let y = m; y < H - m; y++) for (let x = m; x < W - m; x++) { const d = a[(y * W + x) * 3] - b[y * W + x]; s += d * d; n++; } return 10 * Math.log10((255 * 255) / (s / n)); };

describe('lining frames up', () => {
  it('finds a shift to a few hundredths of a pixel, also between a dark and a bright exposure', () => {
    const W = 400, H = 300; const base = detailed(W + 40, H + 40, 3); const sample = (dx: number, dy: number, gain: number) => { const o = new Uint8Array(W * H * 3); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const fx = x + 20 + dx, fy = y + 20 + dy, x0 = Math.floor(fx), y0 = Math.floor(fy), tx = fx - x0, ty = fy - y0; const i = y0 * (W + 40) + x0; const v = (base[i] * (1 - tx) + base[i + 1] * tx) * (1 - ty) + (base[i + W + 40] * (1 - tx) + base[i + W + 41] * tx) * ty; o.fill(Math.min(255, v * gain), (y * W + x) * 3, (y * W + x) * 3 + 3); } return o; };
    const ref = prepLuma(sample(0, 0, 1), W, H);
    for (const [dx, dy, gain] of [[0.37, -1.62, 1], [5.25, 3.5, 1], [-0.5, 0.5, 1], [2.2, -0.8, 0.35]]) { const s = estimateShift(ref, prepLuma(sample(dx, dy, gain), W, H), W, H); expect(Math.abs(s.dx + dx)).toBeLessThan(0.08); expect(Math.abs(s.dy + dy)).toBeLessThan(0.08); expect(s.err).toBeLessThan(0.5); }
    const other = prepLuma(Uint8Array.from(detailed(W, H, 99), (v) => v).reduce((o, v, i) => { o.fill(v, i * 3, i * 3 + 3); return o; }, new Uint8Array(W * H * 3)), W, H); expect(estimateShift(ref, other, W, H).err).toBeGreaterThan(0.9); // a different picture does not "line up"
  });
});

describe('super-resolution', () => {
  it('twelve half-size frames, each shifted by a fraction of a pixel, give back detail that no single frame holds', async () => {
    const W = 960, H = 720, w = W / 2, h = H / 2; const truth = detailed(W + 8, H + 8, 7); const dir = tmp('sr'); mkdirSync(dir, { recursive: true }); const r = rng(5); const g = () => Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r());
    const offs = [[0, 0], [1, 0], [0, 1], [1, 1], [2, 1], [1, 2], [3, 0], [0, 3], [2, 2], [3, 3], [2, 3], [3, 1]]; const files: string[] = [];
    for (let k = 0; k < offs.length; k++) { const [ox, oy] = offs[k]; const f = new Uint8Array(w * h * 3); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let s = 0; for (let yy = 0; yy < 2; yy++) for (let xx = 0; xx < 2; xx++) s += truth[(2 * y + yy + oy) * (W + 8) + 2 * x + xx + ox]; f.fill(Math.max(0, Math.min(255, s / 4 + g() * 2)), (y * w + x) * 3, (y * w + x) * 3 + 3); } files.push(await save(join(dir, `f${k}.png`), f, w, h)); }
    const { engine } = makeEngine(); const out = join(dir, 'big.png'); const res = await engine.superRes({ paths: files, out }); expect(res).toMatchObject({ state: 'done', width: W, height: H, used: 12, of: 12, skipped: 0 }); expect(res.ghost, 'nothing moved in this scene').toBe(0); for (let k = 0; k < offs.length; k++) { expect(Math.abs(res.shifts[k][0] + offs[k][0] / 2)).toBeLessThan(0.05); expect(Math.abs(res.shifts[k][1] + offs[k][1] / 2)).toBeLessThan(0.05); } // every frame's shift found to a twentieth of a pixel
    expect(res.filled).toBeGreaterThan(0.95);
    const sr = await load(out); const up = await sharp(files[0]).resize(W, H, { kernel: 'cubic' }).raw().toBuffer(); const ref = new Float32Array(W * H); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) ref[y * W + x] = truth[y * (W + 8) + x];
    // The 3-pixel grating. In the merge it is there, as in the scene: every third column differs from the two between. In one frame
    // enlarged, the grating has turned into a false, coarser pattern (aliasing) that has nothing to do with every third column.
    const mod = (d: Uint8Array) => { const m = [0, 0, 0], n = [0, 0, 0]; for (let y = Math.floor(H * 0.45); y < H * 0.55; y++) for (let x = Math.floor(W * 0.4); x < W * 0.6; x++) { m[x % 3] += d[(y * W + x) * 3]; n[x % 3]++; } const v = m.map((t, k) => t / n[k]); return Math.max(...[0, 1, 2].map((p) => Math.abs(v[p] - (v[(p + 1) % 3] + v[(p + 2) % 3]) / 2))); };
    process.stderr.write(`\nSR grating: merge ${mod(sr.d).toFixed(0)}, one frame enlarged ${mod(new Uint8Array(up)).toFixed(0)}, scene 170\n`);
    expect(mod(sr.d)).toBeGreaterThan(60); expect(mod(new Uint8Array(up))).toBeLessThan(15);
    // and a flat area is cleaner than in any one frame: twelve frames share the noise
    const flat = (d: Uint8Array) => { let best = 99; for (let by = 40; by < H - 60; by += 24) for (let bx = 40; bx < W - 60; bx += 24) { let s = 0, s2 = 0; for (let y = by; y < by + 12; y++) for (let x = bx; x < bx + 12; x++) { const v = d[(y * W + x) * 3]; s += v; s2 += v * v; } const sd = Math.sqrt(Math.max(0, s2 / 144 - (s / 144) ** 2)); if (sd < best) best = sd; } return best; };
    expect(flat(sr.d)).toBeLessThan(1.6); void ref; void psnr;
    // a frame of a different scene is left out rather than mixed in
    const alien = new Uint8Array(w * h * 3); const a2 = detailed(w, h, 55); for (let i = 0; i < w * h; i++) alien.fill(a2[i], i * 3, i * 3 + 3); const res2 = await engine.superRes({ paths: [...files.slice(0, 5), await save(join(dir, 'alien.png'), alien, w, h)], out }); expect(res2).toMatchObject({ used: 5, skipped: 1 });
    await engine.destroy();
  }, 180000);
});

describe('reading a photograph for the picture tools', () => {
  it('straight to 8 bits gives the same picture as the long way through floating-point values, for JPEG, 16-bit TIFF and grey PNG, full size and reduced', async () => {
    const dir = tmp('rgb8'); const W = 320, H = 200; const r = rng(12); const px = new Uint8Array(W * H * 3); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) for (let c = 0; c < 3; c++) px[(y * W + x) * 3 + c] = Math.max(0, Math.min(255, Math.round((x * 255) / W + (c - 1) * 30 + (r() - 0.5) * 20 + (y > H / 2 ? -60 : 0))));
    const base = sharp(Buffer.from(px), { raw: { width: W, height: H, channels: 3 } }); const files = [join(dir, 'a.jpg'), join(dir, 'b.tif'), join(dir, 'c.png')];
    await base.clone().jpeg({ quality: 92 }).toFile(files[0]); const wide = new Uint16Array(W * H * 3); for (let i = 0; i < wide.length; i++) wide[i] = px[i] * 257; await sharp(Buffer.from(wide.buffer), { raw: { width: W, height: H, channels: 3, depth: 'ushort' } as any }).toColourspace('rgb16').tiff({ compression: 'lzw' }).toFile(files[1]); expect((await sharp(files[1]).metadata()).depth).toBe('ushort'); await base.clone().greyscale().png().toFile(files[2]);
    for (const f of files) for (const size of [100000, 120]) { const direct = await decodeRgb8(f, size); const long = await decodePreview(f, size); const back = toDisplay8(long.img, long.linearSource); expect(direct, f).not.toBeNull(); expect([direct!.w, direct!.h], f).toEqual([long.img.w, long.img.h]); let worst = 0; for (let i = 0; i < back.length; i++) worst = Math.max(worst, Math.abs(back[i] - direct!.data[i])); expect(worst, `${basename(f)} at ${size}`).toBeLessThanOrEqual(1); }
    expect(await decodeRgb8(join(dir, 'none.fits'), 100000)).toBeNull(); // a FITS file has no such picture: the caller takes the long way
  });
  it('a real camera RAW file gives the picture stored inside it, the same as the long way gives (Nikon NEF; Sony ARW where the sample is present)', async () => {
    const raws = [join(process.cwd(), 'tests/fixtures/iss030e122639.NEF'), '/home/claude/samples/example-sony.ARW'].filter((f) => existsSync(f)); expect(raws.length).toBeGreaterThan(0);
    for (const f of raws) for (const size of [100000, 1600]) { const direct = await decodeRgb8(f, size); const long = await decodePreview(f, size); expect(direct, f).not.toBeNull(); expect(long.linearSource, f).toBe(false); expect([direct!.w, direct!.h], f).toEqual([long.img.w, long.img.h]); expect(Math.max(direct!.w, direct!.h)).toBeGreaterThanOrEqual(Math.min(size, 1600));
      const back = toDisplay8(long.img, false); let worst = 0; for (let i = 0; i < back.length; i += 7) worst = Math.max(worst, Math.abs(back[i] - direct!.data[i])); expect(worst, `${basename(f)} at ${size}`).toBeLessThanOrEqual(1); }
  }, 120000);
});

describe('the picture tools on camera RAW files', () => {
  it('three copies of a real Nikon NEF go through long exposure, HDR merge, super-resolution and the last frame of a time-lapse, at the size of the picture stored inside the file', async () => {
    // (identical frames: nothing may be shifted, every frame is used, and super-resolution fills only the quarter of the fine grid that one frame reaches)
    const dir = tmp('rawtools'); mkdirSync(dir, { recursive: true }); const src = join(process.cwd(), 'tests/fixtures/iss030e122639.NEF'); const files = [0, 1, 2].map((k) => { const f = join(dir, `r${k}.NEF`); copyFileSync(src, f); return f; }); const { engine } = makeEngine();
    expect(await engine.smoothStack({ paths: files, out: join(dir, 'avg.jpg'), clean: false })).toMatchObject({ state: 'done', width: 4256, height: 2832, used: 3, shift: 0 });
    expect(await engine.hdrMerge({ paths: files, out: join(dir, 'hdr.jpg') })).toMatchObject({ state: 'done', width: 4256, height: 2832, used: 3, moved: 0 });
    const sr = await engine.superRes({ paths: files, out: join(dir, 'sr.jpg') }); expect(sr).toMatchObject({ state: 'done', width: 8512, height: 5664, used: 3, skipped: 0 }); expect(sr.filled).toBeCloseTo(0.25, 2); const m = await sharp(join(dir, 'sr.jpg')).metadata(); expect([m.width, m.height]).toEqual([8512, 5664]);
    expect(await engine.finalStill({ paths: files, gains: [1, 1, 1], effect: 'grow', out: join(dir, 'still.jpg') })).toMatchObject({ state: 'done', width: 4256, height: 2832 });
    await engine.destroy();
  }, 300000);
});

describe('finishing a large merged picture', () => {
  it('sharpening in bands gives the same picture as sharpening it in one piece', async () => {
    // (a picture of 180 megapixels is sharpened band by band to save memory; the joins between bands must not show)
    const W = 96, H = 2300; const r = rng(4); const sum = new Uint16Array(W * H * 3), cnt = new Uint8Array(W * H).fill(1); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const v = 128 + 70 * Math.sin(x / 3 + y / 7) + (r() - 0.5) * 60 + ((x >> 3) + (y >> 3)) % 2 * 30; for (let c = 0; c < 3; c++) sum[(y * W + x) * 3 + c] = Math.max(0, Math.min(255, Math.round(v + c * 5))); }
    const plain = Buffer.from(Uint8Array.from(sum)); const whole = await sharp(plain, { raw: { width: W, height: H, channels: 3 } }).sharpen({ sigma: 0.9, m1: 0.7, m2: 1.2 }).raw().toBuffer();
    const out = join(tmp('bands'), 'bands.png'); await tasks.srFinish({ sum, cnt, W, H, out }); const got = await load(out); expect(got.w).toBe(W); expect(got.h).toBe(H);
    let worst = 0, at = -1; for (let i = 0; i < whole.length; i++) { const d = Math.abs(whole[i] - got.d[i]); if (d > worst) { worst = d; at = Math.floor(i / 3 / W); } } expect(worst, `largest difference, in row ${at}`).toBeLessThanOrEqual(1);
  });
});

describe('super-resolution of a landscape', () => {
  it('a plain sky over half of the picture does not get the frames thrown out: only the parts with detail decide how the frames lie', async () => {
    // Frames larger than the patches used for lining up, so that two of the five patches see nothing but sky. Sky holds only noise, and a
    // shift measured there is a random number; if it counted, every frame would seem not to line up.
    const W = 2880, H = 2400, w = W / 2, h = H / 2; const land = detailed(W + 8, Math.round(H * 0.4) + 8, 21); const top = H + 8 - (Math.round(H * 0.4) + 8); const dir = tmp('sr-sky'); mkdirSync(dir, { recursive: true }); const r = rng(9);
    const at = (x: number, y: number) => (y < top ? 150 : land[(y - top) * (W + 8) + x]); const offs = [[0, 0], [1, 0], [0, 1], [1, 1], [3, 2], [2, 3]]; const files: string[] = [];
    for (let k = 0; k < offs.length; k++) { const [ox, oy] = offs[k]; const f = new Uint8Array(w * h * 3); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const v = (at(2 * x + ox, 2 * y + oy) + at(2 * x + 1 + ox, 2 * y + oy) + at(2 * x + ox, 2 * y + 1 + oy) + at(2 * x + 1 + ox, 2 * y + 1 + oy)) / 4 + (r() + r() + r() + r() - 2) * 3.5; f.fill(Math.max(0, Math.min(255, v)), (y * w + x) * 3, (y * w + x) * 3 + 3); } files.push(await save(join(dir, `l${k}.png`), f, w, h)); }
    const { engine } = makeEngine(); const res = await engine.superRes({ paths: files, out: join(dir, 'big.jpg') }); expect(res).toMatchObject({ state: 'done', width: W, height: H, used: 6, skipped: 0 }); expect(res.ghost, 'nothing moved in this scene').toBe(0);
    for (let k = 0; k < offs.length; k++) { expect(Math.abs(res.shifts[k][0] + offs[k][0] / 2), `frame ${k} x`).toBeLessThan(0.06); expect(Math.abs(res.shifts[k][1] + offs[k][1] / 2), `frame ${k} y`).toBeLessThan(0.06); }
    await engine.destroy();
  }, 240000);
});

describe('super-resolution of real photographs', () => {
  // Real photographs (not in the repository; the test is skipped without them). Each is taken as the scene. Eight frames of a quarter
  // of its width and height are made from it the way a sensor would see it from eight slightly different positions (every frame pixel
  // gathers 4 × 4 scene pixels; the positions differ by quarters of a frame pixel), with noise, saved as JPEG, and merged to twice the
  // frame size. The merge is compared with the scene at that size (2 × 2 scene pixels per point), and so is one frame enlarged the
  // usual way (cubic).
  const photos = ['/tmp/pico/fa/examples/images/bbt1.jpg', '/tmp/ext/gd_max.jpg', '/tmp/hdrreal/memorial06.png'].filter((f) => existsSync(f));
  it.skipIf(photos.length === 0)('the merge of eight frames is closer to the real scene than one frame enlarged', async () => {
    const { engine } = makeEngine(); const r = rng(31);
    for (const file of photos) {
      const src = await sharp(file).removeAlpha().raw().toBuffer({ resolveWithObject: true }); const SW = src.info.width, SH = src.info.height, T = src.data; const w = Math.floor((SW - 8) / 4), h = Math.floor((SH - 8) / 4), W = 2 * w, H = 2 * h; const dir = tmp('sr-real-' + basename(file).replace(/\W/g, '')); mkdirSync(dir, { recursive: true });
      const offs = [[0, 0], [2, 0], [0, 2], [2, 2], [1, 3], [3, 1], [1, 1], [3, 3]]; const files: string[] = []; let first!: Uint8Array;
      for (let k = 0; k < offs.length; k++) { const [ox, oy] = offs[k]; const f = new Uint8Array(w * h * 3); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) { let t = 0; for (let yy = 0; yy < 4; yy++) for (let xx = 0; xx < 4; xx++) t += T[((4 * y + oy + yy) * SW + 4 * x + ox + xx) * 3 + c]; f[(y * w + x) * 3 + c] = Math.max(0, Math.min(255, Math.round(t / 16 + (r() + r() + r() + r() - 2) * 2.5))); } if (k === 0) first = f; const out = join(dir, `r${k}.jpg`); await sharp(Buffer.from(f), { raw: { width: w, height: h, channels: 3 } }).jpeg({ quality: 93, chromaSubsampling: '4:4:4' }).toFile(out); files.push(out); }
      const out = join(dir, 'merged.png'); const res = await engine.superRes({ paths: files, out }); expect(res, file).toMatchObject({ state: 'done', width: W, height: H, used: 8, skipped: 0 }); expect(res.ghost, `${file}: nothing moved in this scene`).toBe(0);
      for (let k = 0; k < offs.length; k++) { expect(Math.abs(res.shifts[k][0] + offs[k][0] / 4), `${file} frame ${k}: ${res.shifts[k]}`).toBeLessThan(0.1); expect(Math.abs(res.shifts[k][1] + offs[k][1] / 4), `${file} frame ${k}: ${res.shifts[k]}`).toBeLessThan(0.1); }
      // point (X, Y) of the merged picture lies at the middle of scene pixels 2X+1, 2X+2 (a frame pixel's middle is at 4x + 1.5)
      const scene = (X: number, Y: number, c: number) => (T[((2 * Y + 1) * SW + 2 * X + 1) * 3 + c] + T[((2 * Y + 1) * SW + 2 * X + 2) * 3 + c] + T[((2 * Y + 2) * SW + 2 * X + 1) * 3 + c] + T[((2 * Y + 2) * SW + 2 * X + 2) * 3 + c]) / 4;
      const sr = await load(out); const cr = (t: number) => [((-t + 2) * t - 1) * t / 2, ((3 * t - 5) * t * t + 2) / 2, ((-3 * t + 4) * t + 1) * t / 2, (t - 1) * t * t / 2];
      const big = (X: number, Y: number, c: number) => { const fx = X / 2, fy = Y / 2, x0 = Math.floor(fx), y0 = Math.floor(fy), wx = cr(fx - x0), wy = cr(fy - y0); let v = 0; for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) v += wy[j] * wx[i] * first[(Math.max(0, Math.min(h - 1, y0 + j - 1)) * w + Math.max(0, Math.min(w - 1, x0 + i - 1))) * 3 + c]; return Math.max(0, Math.min(255, v)); };
      let eM = 0, eB = 0, n = 0; for (let Y = 12; Y < H - 12; Y++) for (let X = 12; X < W - 12; X++) for (let c = 0; c < 3; c++) { const t = scene(X, Y, c); eM += (sr.d[(Y * W + X) * 3 + c] - t) ** 2; eB += (big(X, Y, c) - t) ** 2; n++; }
      const pM = 10 * Math.log10(65025 / (eM / n)), pB = 10 * Math.log10(65025 / (eB / n)); process.stderr.write(`\nSR real photograph ${basename(file)} (8 frames of ${w} × ${h} to ${W} × ${H}): merge ${pM.toFixed(1)} dB, one frame enlarged ${pB.toFixed(1)} dB\n`);
      expect(pM, file).toBeGreaterThan(pB + 1);
    }
    await engine.destroy();
  }, 300000);
});

describe('HDR merge', () => {
  /** A scene no single exposure can hold: a dim room with texture on the left, a bright window with texture on the right. */
  const scene = (W: number, H: number) => { const r = rng(21); const rad = new Float32Array(W * H); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) rad[y * W + x] = x < W / 2 ? 0.004 : 1.2; for (let k = 0; k < 500; k++) { const x0 = Math.floor(r() * W), y0 = Math.floor(r() * H), s = 4 + Math.floor(r() * 26), f = 0.5 + r() * 1.4; for (let y = y0; y < Math.min(H, y0 + s); y++) for (let x = x0; x < Math.min(W, x0 + s); x++) if ((x0 < W / 2) === (x < W / 2)) rad[y * W + x] = (x < W / 2 ? 0.004 : 1.2) * f; } return rad; };
  const expose = (rad: Float32Array, W: number, H: number, t: number, sx = 0) => { const o = new Uint8Array(W * H * 3); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const v = Math.round(255 * Math.pow(Math.min(1, rad[y * W + Math.min(W - 1, Math.max(0, x + sx))] * t), 1 / 2.2)); o[(y * W + x) * 3] = v; o[(y * W + x) * 3 + 1] = Math.round(v * 0.96); o[(y * W + x) * 3 + 2] = Math.round(v * 0.9); } return o; };
  const contrast = (d: Uint8Array, W: number, H: number, x0: number, x1: number) => { let s = 0, s2 = 0, n = 0; for (let y = 20; y < H - 20; y++) for (let x = x0; x < x1; x++) { const v = d[(y * W + x) * 3]; s += v; s2 += v * v; n++; } return Math.sqrt(s2 / n - (s / n) ** 2); };
  it('the fusion takes the room from the long exposure and the window from the short one', () => {
    const W = 320, H = 200; const rad = scene(W, H); const ex = [0.5, 8, 120].map((t) => expose(rad, W, H, t)); const { fused, weights } = fuseExposures(ex, W, H);
    const at = (m: Float32Array, x: number) => { let s = 0; for (let y = 40; y < H - 40; y++) s += m[y * W + x]; return s / (H - 80); }; expect(at(weights[2], 60)).toBeGreaterThan(0.6); expect(at(weights[0], 260)).toBeGreaterThan(0.6); expect(fused[0].length).toBe(W * H);
  });
  it('three exposures on disk, one of them shifted by 6 pixels: the merged file shows the texture of both the dark and the bright half', async () => {
    const W = 900, H = 600; const rad = scene(W, H); const dir = tmp('hdr'); mkdirSync(dir, { recursive: true }); const files = [await save(join(dir, 'under.png'), expose(rad, W, H, 0.5), W, H), await save(join(dir, 'mid.png'), expose(rad, W, H, 8, 6), W, H), await save(join(dir, 'over.png'), expose(rad, W, H, 120), W, H)];
    const single = await Promise.all(files.map(load)); const { engine } = makeEngine(); const out = join(dir, 'hdr.png'); const res = await engine.hdrMerge({ paths: files, out }); expect(res).toMatchObject({ state: 'done', width: W, height: H, used: 3 }); const m = await load(out);
    const dark = (d: Uint8Array) => contrast(d, W, H, 30, W / 2 - 30), bright = (d: Uint8Array) => contrast(d, W, H, W / 2 + 30, W - 30);
    expect(dark(single[0].d)).toBeLessThan(6); expect(bright(single[2].d)).toBeLessThan(1); // under: the room is black; over: the window is white
    expect(dark(m.d)).toBeGreaterThan(0.6 * dark(single[2].d)); expect(bright(m.d)).toBeGreaterThan(0.6 * bright(single[0].d)); expect(dark(m.d)).toBeGreaterThan(12); expect(bright(m.d)).toBeGreaterThan(12);
    let clipped = 0; for (let i = 0; i < m.d.length; i += 3) if (m.d[i] <= 1 || m.d[i] >= 254) clipped++; expect(clipped / (W * H)).toBeLessThan(0.02);
    await engine.destroy();
  }, 120000);
  const real = '/tmp/hdrreal';
  it.skipIf(!existsSync(real))('real photographs (not in the repository): a 16-exposure bracket of a church interior merges into a picture with far less of it black or white than the middle exposure', async () => {
    const files = readdirSync(real).filter((f) => /\.(png|jpg)$/i.test(f)).sort().map((f) => join(real, f)); expect(files.length).toBeGreaterThan(4); const pick = files.filter((_f, i) => i % 2 === 0).slice(0, 8);
    const { engine } = makeEngine(); const out = join(tmp('hdrreal'), 'memorial.jpg'); const res = await engine.hdrMerge({ paths: pick, out }); expect(res.state).toBe('done'); const m = await load(out), mid = await load(pick[pick.length >> 1]);
    const lost = (d: Uint8Array) => { let c = 0; for (let i = 0; i < d.length; i += 3) { const v = Math.max(d[i], d[i + 1], d[i + 2]), u = Math.min(d[i], d[i + 1], d[i + 2]); if (v <= 6 || u >= 250) c++; } return c / (d.length / 3); };
    expect(lost(m.d)).toBeLessThan(0.5 * lost(mid.d)); expect(m.w).toBe(mid.w); await engine.destroy();
  }, 120000);
});

describe('long exposure, clean scene and the last frame of a time-lapse', () => {
  const W = 480, H = 320; const bg = (x: number, y: number) => 70 + ((x * 5 + y * 3) % 60);
  const frame = (seed: number, ball: number | null, shift = 0, noise = 14) => { const r = rng(seed); const o = new Uint8Array(W * H * 3); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const isBall = ball !== null && (x - ball) ** 2 + (y - 160) ** 2 <= 20 * 20; const v = isBall ? 240 : bg(x + shift, y) + (r() - 0.5) * 2 * noise; o[(y * W + x) * 3] = Math.max(0, Math.min(255, v)); o[(y * W + x) * 3 + 1] = Math.max(0, Math.min(255, isBall ? 40 : v)); o[(y * W + x) * 3 + 2] = Math.max(0, Math.min(255, isBall ? 40 : v)); } return o; };
  it('the average of sixteen noisy frames has a quarter of the noise; the clean scene has no trace of what walked through', async () => {
    const dir = tmp('smooth'); mkdirSync(dir, { recursive: true }); const still = await Promise.all(Array.from({ length: 16 }, (_v, i) => save(join(dir, `s${i}.png`), frame(100 + i, null), W, H))); const { engine } = makeEngine(); const out = join(dir, 'mean.png');
    const res = await engine.smoothStack({ paths: still, out, clean: false }); expect(res).toMatchObject({ state: 'done', width: W, height: H, used: 16 }); const m = await load(out), one = await load(still[0]);
    const noise = (d: Uint8Array) => { let s = 0, n = 0; for (let y = 10; y < H - 10; y++) for (let x = 10; x < W - 10; x++) { const e = d[(y * W + x) * 3] - bg(x, y); s += e * e; n++; } return Math.sqrt(s / n); }; expect(noise(one.d)).toBeGreaterThan(7); expect(noise(m.d)).toBeLessThan(noise(one.d) / 3.3);
    const walk = await Promise.all([60, 130, 200, 270, 340, 410].map((x, i) => save(join(dir, `w${i}.png`), frame(200 + i, x, 0, 4), W, H))); const out2 = join(dir, 'clean.png'); const c = await engine.smoothStack({ paths: walk, out: out2, clean: true }); expect(c).toMatchObject({ state: 'done', moved: 6 }); const cl = await load(out2);
    for (const x of [60, 130, 200, 270, 340, 410]) { expect(Math.abs(cl.d[(160 * W + x) * 3] - bg(x, 160))).toBeLessThan(10); expect(cl.d[(160 * W + x) * 3 + 1]).toBeGreaterThan(60); } // background, not the red ball
    const avg = join(dir, 'avg.png'); await engine.smoothStack({ paths: walk, out: avg, clean: false }); const av = await load(avg); expect(av.d[(160 * W + 200) * 3] - bg(200, 160)).toBeGreaterThan(15); // (the plain average keeps a ghost of it)
    await engine.destroy();
  }, 120000);
  it('the last frame is never saved smaller than asked: small frames are enlarged to 3840 pixels on the longer side and keep their shape and content; frames that are large enough are left alone', async () => {
    const dir = tmp('wall'); mkdirSync(dir, { recursive: true }); const { engine } = makeEngine();
    const w = 480, h = 320, px = Buffer.alloc(w * h * 3); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y * w + x) * 3; px[i] = x < w / 2 ? 200 : 40; px[i + 1] = y < h / 2 ? 180 : 60; px[i + 2] = 90; }
    const f = join(dir, 'small-frame.png'); await sharp(px, { raw: { width: w, height: h, channels: 3 } }).png().toFile(f); const out = join(dir, 'wall.jpg');
    const r = await engine.finalStill({ paths: [f], gains: [1], effect: 'none', out, minLong: 3840 }); expect(r).toMatchObject({ state: 'done', width: 3840, height: 2560, from: { width: 480, height: 320 } });
    const md = await sharp(out).metadata(); expect([md.width, md.height]).toEqual([3840, 2560]); const big = await sharp(out).raw().toBuffer(); const at = (x: number, y: number) => [big[(y * 3840 + x) * 3], big[(y * 3840 + x) * 3 + 1]];
    expect(Math.abs(at(960, 640)[0] - 200)).toBeLessThan(6); expect(Math.abs(at(2880, 640)[0] - 40)).toBeLessThan(6); expect(Math.abs(at(960, 1920)[1] - 60)).toBeLessThan(6); // the four quarters are where they were
    const same = await engine.finalStill({ paths: [f], gains: [1], effect: 'none', out: join(dir, 'asis.png') }); expect(same).toMatchObject({ width: 480, height: 320 }); expect(same.from).toBeUndefined();
    const edge = await engine.finalStill({ paths: [f], gains: [1], effect: 'none', out: join(dir, 'fits.png'), minLong: 480 }); expect(edge).toMatchObject({ width: 480, height: 320 }); expect(edge.from).toBeUndefined();
  });
  it('the full-size last frame: growing trails give the brightest of all frames, no effect gives the last frame with its flicker correction', async () => {
    const dir = tmp('still'); mkdirSync(dir, { recursive: true }); const xs = [80, 200, 320]; const files = await Promise.all(xs.map((x, i) => save(join(dir, `t${i}.png`), frame(300 + i, x, 0, 0), W, H))); const { engine } = makeEngine();
    const out = join(dir, 'grow.png'); const g = await engine.finalStill({ paths: files, gains: [1, 1, 1], effect: 'grow', out }); expect(g).toMatchObject({ state: 'done', width: W, height: H }); const gd = await load(out); for (const x of xs) expect(gd.d[(160 * W + x) * 3]).toBe(240);
    const out2 = join(dir, 'last.png'); await engine.finalStill({ paths: files, gains: [1, 1, 1.5], effect: 'none', out: out2 }); const ld = await load(out2); expect(ld.d[(160 * W + 320) * 3]).toBe(255); expect(ld.d[(160 * W + 80) * 3]).toBeLessThan(200); const v = bg(20, 20); expect(Math.abs(ld.d[(20 * W + 20) * 3] - Math.round(255 * Math.pow(Math.pow(v / 255, 2.2) * 1.5, 1 / 2.2)))).toBeLessThanOrEqual(1);
    await engine.destroy();
  }, 120000);
  it('an action sequence from a hand-held burst: frames shifted by a few pixels are lined up before the subject is looked for', async () => {
    const dir = tmp('handheld'); mkdirSync(dir, { recursive: true }); const xs = [60, 150, 240, 330, 420]; const r = rng(77); const tex = new Float32Array((W + 40) * H); for (let i = 0; i < tex.length; i++) tex[i] = 60 + r() * 120;
    const make = (ball: number, s: number) => { const o = new Uint8Array(W * H * 3); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const isBall = (x + s - ball) ** 2 + (y - 160) ** 2 <= 20 * 20; const v = isBall ? 250 : tex[y * (W + 40) + x + s + 8]; o[(y * W + x) * 3] = v; o[(y * W + x) * 3 + 1] = isBall ? 30 : v; o[(y * W + x) * 3 + 2] = isBall ? 30 : v; } return o; }; // the whole scene, ball included, slides by s pixels: the camera moved
    const files = await Promise.all(xs.map((x, i) => save(join(dir, `h${i}.png`), make(x, [0, 3, -2, 5, -4][i]), W, H))); const { engine } = makeEngine(); const out = join(dir, 'act.png'); const res = await engine.actionSequence({ paths: files, out }); expect(res).toMatchObject({ state: 'done', used: 5, moved: 5 });
    const a = await load(out); for (const x of xs) { expect(a.d[(160 * W + x) * 3]).toBeGreaterThan(200); expect(a.d[(160 * W + x) * 3 + 1]).toBeLessThan(90); } await engine.destroy();
  }, 120000);
  it('a subject crossing a plain or a repeating background on a tripod does not pull the frames along with it', async () => {
    // Two cases in which lining up has nothing reliable to hold on to but the subject itself: an evenly blue sky, and a pattern that repeats
    // (any shift by one period matches just as well). The camera did not move, so no frame may be shifted, and the subject must appear five times.
    const { engine } = makeEngine(); const xs = [60, 150, 240, 330, 420];
    for (const kind of ['plain', 'repeating'] as const) {
      const dir = tmp('still-' + kind); mkdirSync(dir, { recursive: true }); const r = rng(5);
      const make = (ball: number) => { const o = new Uint8Array(W * H * 3); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const isBall = (x - ball) ** 2 + (y - 160) ** 2 <= 20 * 20; const g = kind === 'plain' ? 120 + (r() - 0.5) * 6 : 70 + ((x * 5 + y * 3) % 60) + (r() - 0.5) * 6; o[(y * W + x) * 3] = isBall ? 250 : g; o[(y * W + x) * 3 + 1] = isBall ? 30 : g + 20; o[(y * W + x) * 3 + 2] = isBall ? 30 : 160 - g / 2; } return o; };
      const files = await Promise.all(xs.map((x, i) => save(join(dir, `s${i}.png`), make(x), W, H)));
      const act = join(dir, 'act.png'); expect(await engine.actionSequence({ paths: files, out: act }), kind).toMatchObject({ state: 'done', used: 5, moved: 5 }); const a = await load(act); for (const x of xs) { expect(a.d[(160 * W + x) * 3], `${kind} ${x}`).toBeGreaterThan(200); expect(a.d[(160 * W + x) * 3 + 1], `${kind} ${x}`).toBeLessThan(90); }
      const avg = join(dir, 'avg.png'); expect((await engine.smoothStack({ paths: files, out: avg, clean: false })).shift, kind).toBe(0);
      const clean = join(dir, 'clean.png'); const c = await engine.smoothStack({ paths: files, out: clean, clean: true }); expect(c.shift, kind).toBe(0); const d = await load(clean); for (const x of xs) expect(d.d[(160 * W + x) * 3 + 1], `${kind} clean ${x}`).toBeGreaterThan(60);
    }
    await engine.destroy();
  }, 180000);
});
