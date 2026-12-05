// File decoding: camera RAW (LibRaw compiled to WebAssembly), FITS (own reader), JPEG/PNG/TIFF/WebP (libvips via sharp).
// Everything is returned as linear-light RGB float, 0..1.
import { existsSync, readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, extname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import sharp from 'sharp';
import exifReader from 'exif-reader';
import type { FrameMeta } from '../shared/types';
import { RAW_EXT, FITS_EXT, BITMAP_EXT } from '../shared/types';
import { readFits } from './fits';
import { allocImg, binImg, srgb16Lut, srgb8Lut, type Img } from './image';

sharp.cache(false);

export const extOf = (p: string): string => extname(p).slice(1).toLowerCase();
export const kindOf = (p: string): 'raw' | 'fits' | 'bitmap' | null => { const e = extOf(p); return RAW_EXT.includes(e) ? 'raw' : FITS_EXT.includes(e) ? 'fits' : BITMAP_EXT.includes(e) ? 'bitmap' : null; };

function librawDir(): string {
  const cands = [process.env.SF_ENGINE_DIR && join(process.env.SF_ENGINE_DIR, 'libraw'), typeof __dirname === 'string' ? join(__dirname, 'libraw') : undefined,
    process.argv[1] && join(dirname(process.argv[1]), 'libraw'), join(process.cwd(), 'node_modules/libraw-wasm/dist')].filter(Boolean) as string[];
  const dir = cands.find((d) => existsSync(join(d, 'libraw.wasm')));
  if (!dir) throw new Error('RAW decoder files (libraw.wasm) were not found');
  return dir;
}

let factory: Promise<{ create: (o: object) => Promise<any>; wasm: Buffer }> | null = null;
let librawInstance: any = null;
// One decoder per thread, kept for the life of the thread. Its WebAssembly heap grows to what the largest frame needs (about 17 bytes per
// pixel) and is then reused for every following frame. Creating a new decoder per frame does NOT give the memory back: discarded instances
// are never collected, and each one keeps its whole heap (measured: +430 MB per 26-megapixel frame). The pool limits how many threads
// hold a decoder.
async function libraw(): Promise<any> {
  if (!factory) factory = (async () => { const dir = librawDir(); const m = await import(pathToFileURL(join(dir, 'libraw.js')).href); return { create: m.default, wasm: readFileSync(join(dir, 'libraw.wasm')) }; })();
  if (!librawInstance) { const f = await factory; const mod = await f.create({ wasmBinary: f.wasm, print: () => {}, printErr: () => {} }); librawInstance = new mod.LibRaw(); }
  return librawInstance;
}

const rawSettings = (half: boolean, quality: 'fast' | 'quality') => ({
  outputBps: 16, gamm: [1, 1], noAutoBright: true, useCameraWb: true, outputColor: 1, userQual: quality === 'fast' ? 0 : 3,
  halfSize: half, highlight: 0, adjustMaximumThr: 0,
});

function rawMeta(m: any, w: number, h: number, ext: string): FrameMeta {
  return { width: w, height: h, format: ext.toUpperCase(), bitDepth: 16, camera: [m.camera_make, m.camera_model].filter(Boolean).join(' ') || undefined,
    iso: m.iso_speed || undefined, exposure: m.shutter || undefined, aperture: m.aperture || undefined, focal: m.focal_len || undefined,
    time: m.timestamp ? Number(m.timestamp) * 1000 : undefined };
}

/** A frame buffer of the right size handed back by the pipeline is filled again instead of allocating a new one. */
const take = (w: number, h: number, target?: Float32Array): Img => (target && target.length === w * h * 3 ? { w, h, c: 3, data: target } : allocImg(w, h, 3));

async function decodeRaw(path: string, half: boolean, quality: 'fast' | 'quality', target?: Float32Array): Promise<{ img: Img; meta: FrameMeta }> {
  const file = new Uint8Array(await readFile(path));
  const lr = await libraw();
  try { lr.open(file, rawSettings(half, quality)); } catch (e: any) { throw new Error(`RAW file could not be opened (${e?.message ?? e})`); }
  const m = lr.metadata(false); let out: any;
  try { out = lr.imageData(); } catch (e: any) { throw new Error(`RAW data could not be decoded — this compression format may not be supported (${e?.message ?? e})`); }
  if (!out?.data || out.colors !== 3) throw new Error('RAW decoder returned no RGB image');
  const img = take(out.width, out.height, target); const src: Uint16Array | Uint8Array = out.data; const d = img.data; const inv = out.bits === 16 ? 1 / 65535 : 1 / 255;
  for (let i = 0, n = d.length; i < n; i++) d[i] = src[i] * inv;
  return { img, meta: rawMeta(m, out.width, out.height, extOf(path)) };
}

function exifMeta(buf: Buffer | undefined): Partial<FrameMeta> {
  if (!buf) return {};
  try {
    const e: any = exifReader(buf); const p = e.Photo ?? e.exif ?? {}; const im = e.Image ?? e.image ?? {};
    const t = p.DateTimeOriginal ?? im.DateTime;
    return { camera: [im.Make, im.Model].filter(Boolean).join(' ').trim() || undefined, iso: Array.isArray(p.ISOSpeedRatings) ? p.ISOSpeedRatings[0] : p.ISOSpeedRatings ?? p.ISO,
      exposure: p.ExposureTime, aperture: p.FNumber, focal: p.FocalLength, time: t instanceof Date ? t.getTime() : undefined };
  } catch { return {}; }
}

async function bitmapMeta(path: string): Promise<{ meta: FrameMeta }> {
  const md = await sharp(path, { limitInputPixels: false }).metadata();
  const swap = (md.orientation ?? 1) >= 5; const width = (swap ? md.height : md.width) ?? 0, height = (swap ? md.width : md.height) ?? 0;
  const depth = md.depth === 'ushort' || md.depth === 'short' ? 16 : md.depth === 'float' || md.depth === 'double' ? 32 : 8;
  return { meta: { width, height, format: (md.format ?? extOf(path)).toUpperCase(), bitDepth: depth, ...exifMeta(md.exif) } };
}

async function decodeBitmap(path: string, maxSize = 0, target?: Float32Array): Promise<{ img: Img; meta: FrameMeta }> {
  const { meta } = await bitmapMeta(path); const full = maxSize === 0; const isFloat = meta.bitDepth === 32 && full; const deep = meta.bitDepth === 16 && full;
  // High-bit-depth data is read without libvips' ICC conversion: that path does not preserve 16-bit values.
  // Such files are interpreted as sRGB (integer) or linear sRGB (float).
  let s = sharp(path, { limitInputPixels: false, ignoreIcc: deep || isFloat }).rotate();
  if (!full) s = s.resize({ width: maxSize, height: maxSize, fit: 'inside', withoutEnlargement: true, fastShrinkOnLoad: true });
  s = s.removeAlpha();
  const pipe = isFloat ? s.pipelineColourspace('scrgb').toColourspace('scrgb').raw({ depth: 'float' }) : deep ? s.toColourspace('rgb16').raw({ depth: 'ushort' }) : s.toColourspace('srgb').raw({ depth: 'uchar' });
  const { data, info } = await pipe.toBuffer({ resolveWithObject: true });
  const ch = info.channels; const img = take(info.width, info.height, target); const d = img.data; const n = info.width * info.height;
  if (isFloat) { const src = new Float32Array(data.buffer, data.byteOffset, data.length / 4); for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) d[i * 3 + k] = src[i * ch + Math.min(k, ch - 1)]; }
  else if (deep) { const src = new Uint16Array(data.buffer, data.byteOffset, data.length / 2); const lut = srgb16Lut(); for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) d[i * 3 + k] = lut[src[i * ch + Math.min(k, ch - 1)]]; }
  else { const lut = srgb8Lut(); for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) d[i * 3 + k] = lut[data[i * ch + Math.min(k, ch - 1)]]; }
  return { img, meta };
}

/** Full-resolution linear decode. */
export async function decodeImage(path: string, opts: { demosaic?: 'fast' | 'quality'; half?: boolean; target?: Float32Array } = {}): Promise<{ img: Img; meta: FrameMeta }> {
  const kind = kindOf(path);
  if (kind === 'raw') return decodeRaw(path, !!opts.half, opts.demosaic ?? 'quality', opts.target);
  if (kind === 'fits') { const { img, header } = await readFits(path);
    return { img, meta: { width: img.w, height: img.h, format: 'FITS', bitDepth: Math.abs(Number(header.BITPIX)), camera: header.INSTRUME ? String(header.INSTRUME) : undefined,
      exposure: Number(header.EXPTIME ?? header.EXPOSURE) || undefined, iso: Number(header.ISOSPEED) || undefined, time: header['DATE-OBS'] ? Date.parse(String(header['DATE-OBS'])) || undefined : undefined } }; }
  if (kind === 'bitmap') return decodeBitmap(path, 0, opts.target);
  throw new Error(`Unsupported file type ".${extOf(path)}"`);
}

/**
 * Reduced-size linear image for thumbnails and quality analysis. Uses the embedded JPEG of RAW files and
 * shrink-on-load for JPEGs, so it is much cheaper than a full decode. `tone` tells whether the data is
 * already display-referred (camera JPEG) or scene-linear (FITS / RAW without preview).
 */
/**
 * A photograph as 8-bit sRGB, at most `maxSize` on its long side: an ordinary picture (JPEG, PNG, TIFF) as it is, a raw file by the
 * picture the camera stored inside it. This is what the tools that work on finished photographs need (time slice, action sequence,
 * the merges). It skips the detour through linear floating-point values that stacking needs: for a 45-megapixel frame that detour
 * costs 540 MB of memory per frame being read. Returns null when the file has no such picture (FITS, a raw file without a usable
 * embedded picture); the caller then takes the long way.
 */
export async function decodeRgb8(path: string, maxSize: number): Promise<{ data: Buffer; w: number; h: number } | null> {
  const kind = kindOf(path); let src: ReturnType<typeof sharp> | null = null;
  if (kind === 'bitmap') src = sharp(path, { limitInputPixels: false }).rotate();
  else if (kind === 'raw') {
    const file = new Uint8Array(await readFile(path)); const lr = await libraw(); try { lr.open(file, rawSettings(true, 'fast')); } catch { return null; }
    const m = lr.metadata(false); let th: any = null; try { th = lr.thumbnailData(); } catch { th = null; }
    // The picture stored inside a raw file is used only if it is large enough for what is asked: for a full-size result it must be (nearly)
    // as large as the sensor's picture. Many cameras store only a small preview; that one would give a soft, low-resolution result, so
    // the raw data itself is developed instead (slower, full quality).
    const sensorLong = Math.max(Number(m.width) || 0, Number(m.height) || 0); if (!(th?.data?.length > 20000 && Math.max(th.width, th.height) >= Math.min(maxSize, Math.max(1000, 0.9 * sensorLong)))) return null;
    src = sharp(Buffer.from(th.data), { limitInputPixels: false }).rotate(m.flip === 3 ? 180 : m.flip === 5 ? 270 : m.flip === 6 ? 90 : 0);
  }
  if (!src) return null;
  try {
    const { data, info } = await src.resize({ width: maxSize, height: maxSize, fit: 'inside', withoutEnlargement: true, fastShrinkOnLoad: true }).removeAlpha().toColourspace('srgb').raw({ depth: 'uchar' }).toBuffer({ resolveWithObject: true });
    if (info.channels === 3) return { data, w: info.width, h: info.height };
    const n = info.width * info.height, ch = info.channels, out = Buffer.allocUnsafe(n * 3); for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) out[i * 3 + k] = data[i * ch + Math.min(k, ch - 1)]; return { data: out, w: info.width, h: info.height };
  } catch (e) { if (kind === 'bitmap') throw e; return null; }
}

export async function decodePreview(path: string, maxSize: number): Promise<{ img: Img; meta: FrameMeta; linearSource: boolean; /** size of the picture the preview was made from, when that is not the full frame (embedded camera JPEG) */ source?: { w: number; h: number } }> {
  const kind = kindOf(path);
  if (kind === 'bitmap') { const r = await decodeBitmap(path, maxSize); return { ...r, linearSource: false }; }
  if (kind === 'fits') { const r = await decodeImage(path); const f = Math.max(1, Math.ceil(Math.max(r.img.w, r.img.h) / maxSize)); return { img: binImg(r.img, f), meta: r.meta, linearSource: true }; }
  if (kind === 'raw') {
    const file = new Uint8Array(await readFile(path)); const lr = await libraw();
    try { lr.open(file, rawSettings(true, 'fast')); } catch (e: any) { throw new Error(`RAW file could not be opened (${e?.message ?? e})`); }
    const m = lr.metadata(false); const swap = m.flip === 5 || m.flip === 6; const fullW = swap ? m.height : m.width, fullH = swap ? m.width : m.height;
    let th: any = null; try { th = lr.thumbnailData(); } catch { th = null; }
    if (th?.data?.length > 20000 && Math.max(th.width, th.height) >= Math.min(maxSize, 1000)) {
      try {
        const angle = m.flip === 3 ? 180 : m.flip === 5 ? 270 : m.flip === 6 ? 90 : 0;
        const { data, info } = await sharp(Buffer.from(th.data), { limitInputPixels: false }).rotate(angle).resize({ width: maxSize, height: maxSize, fit: 'inside', withoutEnlargement: true })
          .removeAlpha().toColourspace('srgb').raw().toBuffer({ resolveWithObject: true });
        const img = allocImg(info.width, info.height, 3); const lut = srgb8Lut(); const ch = info.channels;
        for (let i = 0, n = info.width * info.height; i < n; i++) for (let k = 0; k < 3; k++) img.data[i * 3 + k] = lut[data[i * ch + Math.min(k, ch - 1)]];
        const turned = angle === 90 || angle === 270; const tw = turned ? th.height : th.width, tH = turned ? th.width : th.height;
        return { img, meta: rawMeta(m, fullW, fullH, extOf(path)), linearSource: false, source: tw > 0 && tH > 0 && tw <= fullW && tH <= fullH ? { w: tw, h: tH } : undefined };
      } catch { /* fall through to a half-size RAW decode */ }
    }
    let out: any; try { out = lr.imageData(); } catch (e: any) { throw new Error(`RAW data could not be decoded (${e?.message ?? e})`); }
    const half = allocImg(out.width, out.height, 3); for (let i = 0; i < half.data.length; i++) half.data[i] = out.data[i] / 65535;
    const f = Math.max(1, Math.ceil(Math.max(out.width, out.height) / maxSize));
    return { img: binImg(half, f), meta: rawMeta(m, fullW, fullH, extOf(path)), linearSource: true };
  }
  throw new Error(`Unsupported file type ".${extOf(path)}"`);
}
