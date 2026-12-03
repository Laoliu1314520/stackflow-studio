import { describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { decodeImage, decodePreview } from '../src/engine/decode';
import { makeIcc, writeExport, writeTiff } from '../src/engine/exporter';
import { readFits, writeFits } from '../src/engine/fits';
import { linearToSrgb, toHalf, type Img } from '../src/engine/image';
import { blank, rng } from './synth';
import { tmp } from './helpers';

const gradient = (w = 64, h = 48): Img => { const im = blank(w, h); const r = rng(3); for (let i = 0; i < w * h; i++) { im.data[i * 3] = (i % w) / (w - 1); im.data[i * 3 + 1] = Math.floor(i / w) / (h - 1); im.data[i * 3 + 2] = r.f(); } return im; };
const maxErr = (a: Float32Array, b: Float32Array) => { let m = 0; for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i] - b[i])); return m; };

describe('file formats', () => {
  const dir = tmp('io'); const src = gradient();

  it('writes a 16-bit TIFF that libvips reads back at 16-bit precision', async () => {
    const p = join(dir, 'a16.tif'); const enc: Img = { ...src, data: Float32Array.from(src.data, linearToSrgb) }; await writeTiff(p, enc, 16, makeIcc('srgb'));
    const md = await sharp(p).metadata(); expect(md.width).toBe(64); expect(md.depth).toBe('ushort'); expect(md.icc?.length).toBeGreaterThan(300);
    const back = await decodeImage(p); expect(back.meta.bitDepth).toBe(16);
    expect(maxErr(back.img.data, src.data)).toBeLessThan(2e-4); // far finer than 8-bit steps (4e-3)
  });

  it('writes a 32-bit float TIFF whose pixel values are preserved exactly', async () => {
    const p = join(dir, 'a32.tif'); await writeTiff(p, src, 32, makeIcc('linear'));
    const md = await sharp(p).metadata(); expect(md.depth).toBe('float');
    const back = await decodeImage(p); expect(back.meta.bitDepth).toBe(32); expect(maxErr(back.img.data, src.data)).toBeLessThan(1e-6);
  });

  it('generates ICC profiles that the colour engine accepts', async () => {
    // A linear-profile file converted to sRGB through the embedded profile must match the sRGB transfer curve.
    const p = join(dir, 'lin.tif'); const enc: Img = { ...src, data: src.data.slice() }; await writeTiff(p, enc, 16, makeIcc('linear'));
    const out = await sharp(p).pipelineColourspace('rgb16').toColourspace('srgb').raw().toBuffer({ resolveWithObject: true });
    const conv = await sharp(p).withIccProfile('srgb').raw().toBuffer();
    let worst = 0; for (let i = 0; i < conv.length; i += 7) worst = Math.max(worst, Math.abs(conv[i] / 255 - linearToSrgb(src.data[i])));
    expect(out.info.channels).toBe(3); expect(worst).toBeLessThan(0.02);
  });

  it('round-trips FITS (32-bit float RGB cube)', async () => {
    const p = join(dir, 'a.fits'); await writeFits(p, src, { EXPTIME: 30 }); const back = await readFits(p);
    expect(back.header.BITPIX).toBe(-32); expect(back.header.EXPTIME).toBe(30); expect(back.img.w).toBe(64); expect(maxErr(back.img.data, src.data)).toBeLessThan(1e-7);
  });

  it('exports 16-bit PNG and JPEG that decode to the same picture', async () => {
    const enc: Img = { ...src, data: Float32Array.from(src.data, linearToSrgb) };
    const png = join(dir, 'a.png'); await writeExport(png, 'png16', enc, 90); const md = await sharp(png).metadata(); expect(md.depth).toBe('ushort'); expect((await import('node:fs')).readFileSync(png).subarray(37, 41).toString()).toBe('sRGB');
    expect(maxErr((await decodeImage(png)).img.data, src.data)).toBeLessThan(2e-4);
    const jpg = join(dir, 'a.jpg'); await writeExport(jpg, 'jpeg', enc, 95); const j = await decodeImage(jpg); expect(j.meta.format).toBe('JPEG'); expect(j.img.w).toBe(64);
  });

  it('rejects files that are not what their extension says', async () => {
    const { writeFileSync } = await import('node:fs'); const bad = join(dir, 'broken.fits'); writeFileSync(bad, 'not a fits file'); await expect(decodeImage(bad)).rejects.toThrow(/FITS/);
    const bad2 = join(dir, 'broken.jpg'); writeFileSync(bad2, Buffer.alloc(100)); await expect(decodeImage(bad2)).rejects.toThrow();
    const bad3 = join(dir, 'broken.nef'); writeFileSync(bad3, Buffer.alloc(5000, 7)); await expect(decodeImage(bad3)).rejects.toThrow(/RAW/);
  });

  it('half-float conversion is accurate', () => { for (const v of [0, 1e-4, 0.001, 0.25, 0.5, 1, 3.5]) { const hbits = toHalf(v); const e = (hbits >> 10) & 31, m = hbits & 1023; const back = e === 0 ? (m / 1024) * 2 ** -14 : (1 + m / 1024) * 2 ** (e - 15); expect(Math.abs(back - v)).toBeLessThanOrEqual(Math.max(1e-7, v * 1e-3)); } });

  const nef = join(process.cwd(), 'tests/fixtures/iss030e122639.NEF');
const arw = '/home/claude/samples/example-sony.ARW';
  it.skipIf(!existsSync(nef))('decodes a real Nikon NEF to linear RGB and reads its metadata and preview', async () => {
    const r = await decodeImage(nef, { demosaic: 'fast' }); expect(r.meta.camera).toContain('Nikon'); expect(r.img.w).toBe(4284); expect(r.img.h).toBe(2844); expect(r.meta.iso).toBe(3200);
    let mx = 0, sum = 0; for (let i = 0; i < r.img.data.length; i += 101) { mx = Math.max(mx, r.img.data[i]); sum += r.img.data[i]; } expect(mx).toBeGreaterThan(0.5); expect(sum).toBeGreaterThan(0);
    const pv = await decodePreview(nef, 1200); expect(Math.max(pv.img.w, pv.img.h)).toBeLessThanOrEqual(1200); expect(pv.meta.width).toBe(4284);
  }, 60000);
  it.skipIf(!existsSync(arw))('decodes a real Sony ARW to linear RGB with plausible values and metadata', async () => {
    const r = await decodeImage(arw, { demosaic: 'fast' }); expect(r.meta.camera ?? '').toMatch(/sony/i); expect(r.img.c).toBe(3); expect(r.img.w * r.img.h).toBeGreaterThan(10e6); expect(r.meta.width).toBe(r.img.w);
    let mx = 0, sum = 0, n = 0, bad = 0; for (let i = 0; i < r.img.data.length; i += 101) { const v = r.img.data[i]; if (!Number.isFinite(v) || v < 0) bad++; mx = Math.max(mx, v); sum += v; n++; }
    expect(bad).toBe(0); expect(mx).toBeGreaterThan(0.2); expect(sum / n).toBeGreaterThan(0.001); expect(sum / n).toBeLessThan(0.9);
    const pv = await decodePreview(arw, 1200); expect(Math.max(pv.img.w, pv.img.h)).toBeLessThanOrEqual(1200);
  }, 120000);
});
