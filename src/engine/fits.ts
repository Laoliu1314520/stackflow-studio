// Minimal FITS reader / writer for astrophotography frames (primary HDU image, 2D mono/CFA or 3-plane RGB).
import { readFile, writeFile } from 'node:fs/promises';
import type { Img } from './image';
import { sharedF32 } from './image';

export interface FitsHeader { [key: string]: string | number | boolean }

export function parseFitsHeader(buf: Buffer): { header: FitsHeader; dataOffset: number } {
  const header: FitsHeader = {}; let off = 0, ended = false;
  if (buf.length < 2880 || buf.toString('latin1', 0, 6) !== 'SIMPLE') throw new Error('Not a FITS file (missing SIMPLE keyword)');
  while (!ended) {
    if (off + 2880 > buf.length) throw new Error('FITS header is truncated');
    for (let i = 0; i < 36; i++) {
      const card = buf.toString('latin1', off + i * 80, off + i * 80 + 80); const key = card.slice(0, 8).trim();
      if (key === 'END') { ended = true; break; }
      if (card[8] !== '=' || !key) continue;
      let v = card.slice(10); let val: string | number | boolean;
      if (v.trimStart().startsWith("'")) { const s = v.indexOf("'"); let e = s + 1; while (e < v.length) { if (v[e] === "'") { if (v[e + 1] === "'") e += 2; else break; } else e++; } val = v.slice(s + 1, e).replace(/''/g, "'").trimEnd(); }
      else { const slash = v.indexOf('/'); if (slash >= 0) v = v.slice(0, slash); v = v.trim(); val = v === 'T' ? true : v === 'F' ? false : Number(v.replace(/D/i, 'E')); if (typeof val === 'number' && Number.isNaN(val)) val = v; }
      header[key] = val;
    }
    off += 2880;
  }
  return { header, dataOffset: off };
}

const BAYER: Record<string, [number, number, number, number]> = { RGGB: [0, 1, 1, 2], BGGR: [2, 1, 1, 0], GRBG: [1, 0, 2, 1], GBRG: [1, 2, 0, 1] };

/** Bilinear demosaic of a CFA plane. pattern holds the colour index (0=R,1=G,2=B) of the 2x2 cell. */
export function demosaicBilinear(cfa: Float32Array, w: number, h: number, pattern: [number, number, number, number]): Float32Array {
  const out = sharedF32(w * h * 3); const colorAt = (x: number, y: number) => pattern[(y & 1) * 2 + (x & 1)];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const sum = [0, 0, 0], n = [0, 0, 0];
    for (let dy = -1; dy <= 1; dy++) { const yy = y + dy; if (yy < 0 || yy >= h) continue;
      for (let dx = -1; dx <= 1; dx++) { const xx = x + dx; if (xx < 0 || xx >= w) continue; const c = colorAt(xx, yy); sum[c] += cfa[yy * w + xx]; n[c]++; } }
    const own = colorAt(x, y), o = (y * w + x) * 3;
    for (let c = 0; c < 3; c++) out[o + c] = c === own ? cfa[y * w + x] : n[c] ? sum[c] / n[c] : 0;
  }
  return out;
}

export async function readFits(path: string): Promise<{ img: Img; header: FitsHeader }> {
  const buf = await readFile(path); const { header, dataOffset } = parseFitsHeader(buf);
  const bitpix = Number(header.BITPIX), naxis = Number(header.NAXIS); const w = Number(header.NAXIS1), h = Number(header.NAXIS2);
  const planes = naxis >= 3 ? Number(header.NAXIS3) : 1;
  if (!(naxis === 2 || naxis === 3) || !w || !h) throw new Error(`Unsupported FITS layout (NAXIS=${header.NAXIS})`);
  if (planes !== 1 && planes !== 3) throw new Error(`Unsupported FITS cube with ${planes} planes`);
  const bytes = Math.abs(bitpix) / 8, count = w * h * planes;
  if (dataOffset + count * bytes > buf.length) throw new Error('FITS data is truncated');
  const bzero = Number(header.BZERO ?? 0), bscale = Number(header.BSCALE ?? 1);
  const raw = new Float32Array(count); const dv = new DataView(buf.buffer, buf.byteOffset + dataOffset, count * bytes);
  let max = -Infinity;
  for (let i = 0; i < count; i++) {
    let v: number;
    switch (bitpix) {
      case 8: v = dv.getUint8(i); break;
      case 16: v = dv.getInt16(i * 2, false); break;
      case 32: v = dv.getInt32(i * 4, false); break;
      case -32: v = dv.getFloat32(i * 4, false); break;
      case -64: v = dv.getFloat64(i * 8, false); break;
      default: throw new Error(`Unsupported FITS BITPIX ${bitpix}`);
    }
    v = v * bscale + bzero; if (v !== v) v = 0; raw[i] = v; if (v > max) max = v;
  }
  // Normalise to 0..1. Integer data uses its nominal range; float data is either already 0..1 or on a 16-bit scale.
  const range = bitpix === 8 ? 255 : bitpix === 16 ? 65535 : bitpix === 32 ? Math.max(65535, max) : max <= 1.0001 ? 1 : max <= 65535.5 ? 65535 : max;
  const inv = 1 / range; for (let i = 0; i < count; i++) raw[i] *= inv;
  const bottomUp = String(header.ROWORDER ?? 'BOTTOM-UP').toUpperCase() !== 'TOP-DOWN';
  const flipRows = (plane: Float32Array) => { if (!bottomUp) return; const t = new Float32Array(w); for (let y = 0; y < h >> 1; y++) { const a = y * w, b = (h - 1 - y) * w; t.set(plane.subarray(a, a + w)); plane.copyWithin(a, b, b + w); plane.set(t, b); } };
  let img: Img;
  if (planes === 3) {
    const data = sharedF32(w * h * 3);
    for (let p = 0; p < 3; p++) { const plane = raw.subarray(p * w * h, (p + 1) * w * h); flipRows(plane); for (let i = 0; i < w * h; i++) data[i * 3 + p] = plane[i]; }
    img = { w, h, c: 3, data };
  } else {
    const pat = BAYER[String(header.BAYERPAT ?? header.COLORTYP ?? '').toUpperCase().trim()];
    if (pat) { const data = demosaicBilinear(raw, w, h, pat); const rgb: Img = { w, h, c: 3, data };
      if (bottomUp) { const row = new Float32Array(w * 3); for (let y = 0; y < h >> 1; y++) { const a = y * w * 3, b = (h - 1 - y) * w * 3; row.set(data.subarray(a, a + w * 3)); data.copyWithin(a, b, b + w * 3); data.set(row, b); } }
      img = rgb;
    } else { flipRows(raw); const data = sharedF32(w * h * 3); for (let i = 0; i < w * h; i++) { const v = raw[i]; data[i * 3] = v; data[i * 3 + 1] = v; data[i * 3 + 2] = v; } img = { w, h, c: 3, data }; }
  }
  return { img, header };
}

const card = (key: string, value: string | number | boolean, comment = ''): string => {
  let v: string;
  if (typeof value === 'string') v = `'${value.replace(/'/g, "''").padEnd(8)}'`.padEnd(20);
  else if (typeof value === 'boolean') v = (value ? 'T' : 'F').padStart(20);
  else v = (Number.isInteger(value) ? String(value) : value.toExponential(10).toUpperCase()).padStart(20);
  return `${key.padEnd(8)}= ${v}${comment ? ' / ' + comment : ''}`.padEnd(80).slice(0, 80);
};

/** Writes 32-bit float FITS: RGB as a 3-plane cube, stored bottom-up as the FITS convention expects. */
export async function writeFits(path: string, img: Img, extra: Record<string, string | number> = {}): Promise<void> {
  const { w, h, c, data } = img; const planes = c >= 3 ? 3 : 1;
  const cards = [card('SIMPLE', true, 'file conforms to FITS standard'), card('BITPIX', -32, '32-bit IEEE floating point'), card('NAXIS', planes === 3 ? 3 : 2),
    card('NAXIS1', w), card('NAXIS2', h), ...(planes === 3 ? [card('NAXIS3', 3, 'RGB planes')] : []), card('ROWORDER', 'BOTTOM-UP'), card('PROGRAM', 'StackFlow Studio'),
    ...Object.entries(extra).map(([k, v]) => card(k.toUpperCase().slice(0, 8), v)), 'END'.padEnd(80)];
  const headerLen = Math.ceil((cards.length * 80) / 2880) * 2880; const dataLen = w * h * planes * 4; const total = headerLen + Math.ceil(dataLen / 2880) * 2880;
  const out = Buffer.alloc(total); out.fill(0x20, 0, headerLen); out.write(cards.join(''), 0, 'latin1');
  const dv = new DataView(out.buffer, out.byteOffset + headerLen, dataLen); let o = 0;
  for (let p = 0; p < planes; p++) for (let y = h - 1; y >= 0; y--) for (let x = 0; x < w; x++) { dv.setFloat32(o, data[(y * w + x) * c + (planes === 3 ? p : 0)], false); o += 4; }
  await writeFile(path, out);
}
