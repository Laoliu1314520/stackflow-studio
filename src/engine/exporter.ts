// Export writers: TIFF (16-bit integer, 32-bit float) written directly; PNG/JPEG through libvips; FITS through fits.ts.
import { createWriteStream } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { crc32 } from 'node:zlib';
import sharp from 'sharp';
import { linearToSrgb, type Img } from './image';
import { writeFits } from './fits';

const s15 = (v: number): number => Math.round(v * 65536);

/** Builds a small ICC v4 display profile with sRGB primaries and either the sRGB or a linear tone curve. */
export function makeIcc(curve: 'srgb' | 'linear'): Buffer {
  const mluc = (text: string): Buffer => { const b = Buffer.alloc(28 + text.length * 2); b.write('mluc', 0, 'latin1'); b.writeUInt32BE(1, 8); b.writeUInt32BE(12, 12); b.write('enUS', 16, 'latin1'); b.writeUInt32BE(text.length * 2, 20); b.writeUInt32BE(28, 24);
    for (let i = 0; i < text.length; i++) b.writeUInt16BE(text.charCodeAt(i), 28 + i * 2); return b; };
  const xyz = (x: number, y: number, z: number): Buffer => { const b = Buffer.alloc(20); b.write('XYZ ', 0, 'latin1'); b.writeInt32BE(s15(x), 8); b.writeInt32BE(s15(y), 12); b.writeInt32BE(s15(z), 16); return b; };
  const para = (type: number, params: number[]): Buffer => { const b = Buffer.alloc(12 + params.length * 4); b.write('para', 0, 'latin1'); b.writeUInt16BE(type, 8); params.forEach((p, i) => b.writeInt32BE(s15(p), 12 + i * 4)); return b; };
  const sf32 = (vals: number[]): Buffer => { const b = Buffer.alloc(8 + vals.length * 4); b.write('sf32', 0, 'latin1'); vals.forEach((p, i) => b.writeInt32BE(s15(p), 8 + i * 4)); return b; };
  const trc = curve === 'srgb' ? para(3, [2.4, 1 / 1.055, 0.055 / 1.055, 1 / 12.92, 0.04045]) : para(0, [1]);
  const tags: [string, Buffer][] = [
    ['desc', mluc(curve === 'srgb' ? 'sRGB (StackFlow Studio)' : 'Linear sRGB (StackFlow Studio)')], ['cprt', mluc('Public domain')], ['wtpt', xyz(0.9642, 1, 0.8249)],
    ['chad', sf32([1.04788208, 0.0229187, -0.05021667, 0.02958679, 0.99047852, -0.01707458, -0.00924683, 0.01507568, 0.75167847])],
    ['rXYZ', xyz(0.43607, 0.22249, 0.01392)], ['gXYZ', xyz(0.38515, 0.71687, 0.09708)], ['bXYZ', xyz(0.14307, 0.06061, 0.7141)], ['rTRC', trc], ['gTRC', trc], ['bTRC', trc],
  ];
  const pad4 = (n: number) => (n + 3) & ~3; const tableLen = 4 + tags.length * 12; let off = 128 + tableLen; const offsets: number[] = []; let trcOff = 0;
  for (const [sig, data] of tags) { if (sig.endsWith('TRC') && trcOff) { offsets.push(trcOff); continue; } offsets.push(off); if (sig === 'rTRC') trcOff = off; off += pad4(data.length); }
  const out = Buffer.alloc(off); out.writeUInt32BE(off, 0); out.writeUInt32BE(0x04300000, 8); out.write('mntrRGB XYZ ', 12, 'latin1');
  const d = new Date(Date.UTC(2026, 0, 1)); [d.getUTCFullYear(), 1, 1, 0, 0, 0].forEach((v, i) => out.writeUInt16BE(v, 24 + i * 2));
  out.write('acsp', 36, 'latin1'); out.writeInt32BE(s15(0.9642), 68); out.writeInt32BE(s15(1), 72); out.writeInt32BE(s15(0.8249), 76);
  out.writeUInt32BE(tags.length, 128);
  tags.forEach(([sig, data], i) => { const e = 132 + i * 12; out.write(sig, e, 'latin1'); out.writeUInt32BE(offsets[i], e + 4); out.writeUInt32BE(data.length, e + 8); if (!(sig.endsWith('TRC') && sig !== 'rTRC')) data.copy(out, offsets[i]); });
  return out;
}

/**
 * Baseline uncompressed RGB TIFF. depth 16: values are expected display-encoded (0..1) and stored as 16-bit integers;
 * depth 32: values are stored unchanged as IEEE floats (linear).
 */
export async function writeTiff(path: string, img: Img, depth: 16 | 32, icc: Buffer | null): Promise<void> {
  const { w, h, c, data } = img; if (c !== 3) throw new Error('TIFF export expects RGB data');
  const bps = depth / 8, rowBytes = w * 3 * bps; const rowsPerStrip = Math.max(1, Math.min(h, Math.floor((1 << 20) / rowBytes) || 1)); const nStrips = Math.ceil(h / rowsPerStrip);
  const dataBytes = rowBytes * h; if (8 + dataBytes > 0xfff00000) throw new Error('Image is too large for a classic TIFF file (4 GB limit)');
  const software = Buffer.from('StackFlow Studio\0', 'latin1');
  let off = 8 + dataBytes + (dataBytes & 1); const at = (len: number) => { const o = off; off += len + (len & 1); return o; };
  const oBits = at(6), oFmt = at(6), oXres = at(8), oYres = at(8), oSoft = at(software.length), oStripOff = nStrips > 1 ? at(nStrips * 4) : 0, oStripCnt = nStrips > 1 ? at(nStrips * 4) : 0, oIcc = icc ? at(icc.length) : 0, ifd = off;
  type Entry = [tag: number, type: number, count: number, value: number];
  const entries: Entry[] = [[256, 4, 1, w], [257, 4, 1, h], [258, 3, 3, oBits], [259, 3, 1, 1], [262, 3, 1, 2], [273, 4, nStrips, nStrips > 1 ? oStripOff : 8], [277, 3, 1, 3], [278, 4, 1, rowsPerStrip],
    [279, 4, nStrips, nStrips > 1 ? oStripCnt : dataBytes], [282, 5, 1, oXres], [283, 5, 1, oYres], [284, 3, 1, 1], [296, 3, 1, 2], [305, 2, software.length, oSoft], [339, 3, 3, oFmt]];
  if (icc) entries.push([34675, 7, icc.length, oIcc]);
  const tail = Buffer.alloc(ifd - (8 + dataBytes) + 2 + entries.length * 12 + 4); const base = 8 + dataBytes; const T = (o: number) => o - base;
  for (let i = 0; i < 3; i++) { tail.writeUInt16LE(depth, T(oBits) + i * 2); tail.writeUInt16LE(depth === 32 ? 3 : 1, T(oFmt) + i * 2); }
  tail.writeUInt32LE(300, T(oXres)); tail.writeUInt32LE(1, T(oXres) + 4); tail.writeUInt32LE(300, T(oYres)); tail.writeUInt32LE(1, T(oYres) + 4); software.copy(tail, T(oSoft));
  if (nStrips > 1) for (let s = 0; s < nStrips; s++) { const rows = Math.min(rowsPerStrip, h - s * rowsPerStrip); tail.writeUInt32LE(8 + s * rowsPerStrip * rowBytes, T(oStripOff) + s * 4); tail.writeUInt32LE(rows * rowBytes, T(oStripCnt) + s * 4); }
  if (icc) icc.copy(tail, T(oIcc));
  let p = T(ifd); tail.writeUInt16LE(entries.length, p); p += 2;
  for (const [tag, type, count, value] of entries) { tail.writeUInt16LE(tag, p); tail.writeUInt16LE(type, p + 2); tail.writeUInt32LE(count, p + 4); if (type === 3 && count === 1) tail.writeUInt16LE(value, p + 8); else tail.writeUInt32LE(value, p + 8); p += 12; }
  const ws = createWriteStream(path); const { done, failed } = watchStream(ws);
  const head = Buffer.alloc(8); head.write('II', 0, 'latin1'); head.writeUInt16LE(42, 2); head.writeUInt32LE(ifd, 4); ws.write(head);
  const chunkRows = Math.max(1, Math.floor((4 << 20) / rowBytes));
  for (let y = 0; y < h; y += chunkRows) {
    const rows = Math.min(chunkRows, h - y); const n = rows * w * 3; const src = data.subarray(y * w * 3, y * w * 3 + n); let buf: Buffer;
    if (depth === 32) { const f = new Float32Array(n); f.set(src); buf = Buffer.from(f.buffer); }
    else { const u = new Uint16Array(n); for (let i = 0; i < n; i++) { const v = src[i]; u[i] = v <= 0 ? 0 : v >= 1 ? 65535 : Math.round(v * 65535); } buf = Buffer.from(u.buffer); }
    if (!ws.write(buf)) await Promise.race([new Promise((r) => ws.once('drain', r)), failed]);
  }
  ws.end(tail); await done;
}

/** Promises for a write stream: `done` resolves on finish, `failed` rejects on error (both pre-handled so neither is ever unhandled). */
export function watchStream(ws: NodeJS.WritableStream): { done: Promise<void>; failed: Promise<never> } {
  const failed = new Promise<never>((_, rej) => ws.once('error', rej)); failed.catch(() => {});
  const done = new Promise<void>((res, rej) => { ws.once('finish', () => res()); ws.once('error', rej); }); done.catch(() => {});
  return { done, failed };
}

/** In-place sRGB encoding of linear data (used when exporting integer formats without tone adjustments). */
export function encodeSrgbInPlace(img: Img): void { const d = img.data; for (let i = 0; i < d.length; i++) d[i] = linearToSrgb(d[i]); }

export type ExportFormat = 'tiff16' | 'tiff32' | 'png16' | 'jpeg' | 'fits';

/** `display` is display-encoded RGB (for tiff16/png16/jpeg); `linear` is the linear stack (for tiff32/fits). */
export async function writeExport(path: string, format: ExportFormat, img: Img, quality: number): Promise<void> {
  if (format === 'tiff16') return writeTiff(path, img, 16, makeIcc('srgb'));
  if (format === 'tiff32') return writeTiff(path, img, 32, makeIcc('linear'));
  if (format === 'fits') return writeFits(path, img);
  const { w, h, data } = img; const n = w * h * 3;
  if (format === 'png16') {
    const u = new Uint16Array(n); for (let i = 0; i < n; i++) { const v = data[i]; u[i] = v <= 0 ? 0 : v >= 1 ? 65535 : Math.round(v * 65535); }
    // libvips keeps 16-bit values only when no ICC transform is involved, so the sRGB tag is added afterwards as a PNG sRGB chunk.
    const png = await sharp(u, { raw: { width: w, height: h, channels: 3 }, limitInputPixels: false }).toColourspace('rgb16').png({ compressionLevel: 6 }).toBuffer();
    const chunk = Buffer.alloc(13); chunk.writeUInt32BE(1, 0); chunk.write('sRGB', 4, 'latin1'); chunk[8] = 0; chunk.writeUInt32BE(crc32(chunk.subarray(4, 9)), 9);
    await writeFile(path, Buffer.concat([png.subarray(0, 33), chunk, png.subarray(33)])); return;
  }
  const u8 = Buffer.alloc(n); for (let i = 0; i < n; i++) { const v = data[i]; u8[i] = v <= 0 ? 0 : v >= 1 ? 255 : Math.round(v * 255); }
  await sharp(u8, { raw: { width: w, height: h, channels: 3 }, limitInputPixels: false }).withIccProfile('srgb').jpeg({ quality: Math.max(1, Math.min(100, Math.round(quality))), chromaSubsampling: '4:4:4' }).toFile(path);
}
