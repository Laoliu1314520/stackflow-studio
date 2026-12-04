// The tools beside the three stacking workspaces: picking the best shots, sorting a shoot into its series, and making a time-lapse.
// This file holds the decisions (pure functions, covered by unit tests); the measurements come from the engine (engine/photo.ts).
import type { FrameMeta } from './types';

export interface PhotoMetrics {
  /** Sharpness of the sharpest parts: about 1 when nothing is in focus, about 2 for crisp detail (see engine/photo.ts). */
  sharp: number;
  /** The same at full preview size: finer, used to compare shots of one scene. */
  fine: number;
  /** Share of the picture that is pure white. */
  blown: number;
  /** Share of the picture that is black. */
  black: number;
  /** Typical brightness, 0..1 as on screen. */
  level: number;
  noise: number;
  /** How much of the fine detail that `sharp` was measured on is sensor noise (0..1). Above about a fifth (see NOISY), sharpness cannot be judged. */
  noiseShare?: number;
  /** 64-bit fingerprint of the scene, as 16 hex digits. */
  hash: string;
}
export interface Photo { id: string; path: string; name: string; meta?: FrameMeta; m?: PhotoMetrics; thumb?: string; error?: string }

export function hamming(a: string, b: string): number {
  if (a.length !== b.length) return 64; let d = 0;
  for (let i = 0; i < a.length; i++) { let x = parseInt(a[i], 16) ^ parseInt(b[i], 16); while (x) { d += x & 1; x >>= 1; } }
  return d;
}
const byTime = (a: Photo, b: Photo) => (a.meta?.time ?? Infinity) - (b.meta?.time ?? Infinity) || a.name.localeCompare(b.name, undefined, { numeric: true });

// ---------------------------------------------------------------------------------------------------------------- picking the best

export type Verdict = 'keep' | 'maybe' | 'reject';
export interface Pick { id: string; verdict: Verdict; reason: string; /** shots of the same scene share a group number */ group: number; groupSize: number; best: boolean }
export interface CullOptions { /** 0 keeps anything usable, 1 keeps only the crisp ones */ strictness: number }

/** Above this share of noise in the fine detail the sharpness figure is no longer trusted (measured: correct up to 0.16, wrong from 0.2). */
export const NOISY = 0.18;
/** Limits used for the decisions, so that the interface can show them. */
export function cullLimits(o: CullOptions) {
  const s = Math.max(0, Math.min(1, o.strictness));
  return { blurred: 1.18 + 0.14 * s, soft: 1.42 + 0.2 * s, nearBest: 0.94 + 0.04 * s, blownReject: 0.4 - 0.15 * s, blownNote: 0.15 };
}

/**
 * Shots of the same scene: neighbours in time whose fingerprints differ in at most 10 of 64 bits and that were taken within half a minute
 * of each other (or, when a file has no capture time, differ in at most 6 bits). Returns a group number per photo, in the given order.
 */
export function groupSimilar(sorted: Photo[]): number[] {
  const g: number[] = []; let cur = -1;
  for (let i = 0; i < sorted.length; i++) {
    const a = sorted[i - 1], b = sorted[i]; let same = false;
    if (a?.m && b.m) { const d = hamming(a.m.hash, b.m.hash); const ta = a.meta?.time, tb = b.meta?.time; same = ta !== undefined && tb !== undefined ? d <= 10 && Math.abs(tb - ta) <= 30000 : d <= 6; }
    if (!same) cur++; g.push(cur);
  }
  return g;
}

/**
 * Keep, maybe or reject for every photo, with the reason in words.
 *
 * What is judged: whether anything in the picture is sharp, how much of it is burnt out, and, among shots of the same scene, which is the
 * sharpest. What is not judged: faces, closed eyes, expression, composition, or whether the sharp part is the part you meant.
 */
export function cull(photos: Photo[], o: CullOptions): Pick[] {
  const L = cullLimits(o); const sorted = photos.slice().sort(byTime); const groups = groupSimilar(sorted); const out = new Map<string, Pick>();
  const pct = (v: number) => `${Math.round(v * 100)}%`;
  for (let i = 0; i < sorted.length; ) {
    let j = i; while (j < sorted.length && groups[j] === groups[i]) j++;
    const members = sorted.slice(i, j); const n = members.length; const measured = members.filter((p) => p.m);
    const rank = (p: Photo) => (p.m!.fine > 0 ? p.m!.fine : p.m!.sharp); const best = measured.length ? measured.reduce((a, b) => (rank(b) > rank(a) ? b : a)) : null;
    for (const p of members) {
      let verdict: Verdict = 'keep', reason = n > 1 ? `Sharpest of ${n} similar shots` : 'Sharp';
      if (!p.m) { verdict = 'maybe'; reason = p.error ? `Could not be read: ${p.error}` : 'Not measured yet'; }
      else if (p.m.black >= 0.985 && p.m.level < 0.03) { verdict = 'reject'; reason = 'Almost entirely black'; }
      else if (p.m.blown >= L.blownReject) { verdict = 'reject'; reason = `Overexposed: ${pct(p.m.blown)} of the picture is pure white`; }
      else if ((p.m.noiseShare ?? 0) > NOISY) { verdict = 'maybe'; reason = 'Too noisy to judge its sharpness'; }
      else if (p.m.sharp < L.blurred) { verdict = 'reject'; reason = 'Blurred: nothing in the picture is sharp'; }
      else if (best && p !== best && rank(p) < L.nearBest * rank(best)) { verdict = 'reject'; reason = `Softer than the best of ${n} similar shots`; }
      else if (best && p !== best) { verdict = 'maybe'; reason = `As sharp as the best of ${n} similar shots, or nearly`; }
      else if (p.m.sharp < L.soft) { verdict = 'maybe'; reason = n > 1 ? `Best of ${n} similar shots, but slightly soft` : 'Slightly soft'; }
      else if (p.m.blown >= L.blownNote) { verdict = 'maybe'; reason = `Large burnt-out area (${pct(p.m.blown)} pure white)`; }
      out.set(p.id, { id: p.id, verdict, reason, group: groups[i], groupSize: n, best: p === best && n > 1 });
    }
    i = j;
  }
  return photos.map((p) => out.get(p.id)!);
}

/** A sidecar that gives a raw file a colour label (Lightroom and Bridge read `xmp:Label` from the .xmp file beside a raw file). */
export function xmpSidecar(label: 'Green' | 'Yellow' | 'Red'): string {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<x:xmpmeta xmlns:x="adobe:ns:meta/" x:xmptk="StackFlow Studio">\n <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">\n  <rdf:Description rdf:about="" xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmp:Label="${label}"/>\n </rdf:RDF>\n</x:xmpmeta>\n`;
}
export const LABEL: Record<Verdict, 'Green' | 'Yellow' | 'Red'> = { keep: 'Green', maybe: 'Yellow', reject: 'Red' };
export const isRawPath = (p: string) => /\.(nef|nrw|cr2|cr3|crw|arw|srf|sr2|raf|orf|rw2|dng|pef|srw|x3f|3fr|iiq|erf|kdc|mos|raw)$/i.test(p);

// ---------------------------------------------------------------------------------------------------------------- sorting a shoot

export type SeriesKind = 'night' | 'interval' | 'rapid' | 'bracket' | 'single';
export interface Series { kind: SeriesKind; ids: string[]; title: string; detail: string; start?: number; end?: number }

const shutter = (s: number) => (s >= 0.4 ? `${+s.toFixed(s < 10 ? 1 : 0)} s` : `1/${Math.round(1 / s)} s`);
// Capture times are the camera's own clock reading (stored as if it were UTC), so they are shown without converting to this computer's time zone.
const clock = (t: number) => new Date(t).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' });
const sameSetup = (a: FrameMeta, b: FrameMeta) => (a.camera ?? '') === (b.camera ?? '') && a.width === b.width && a.height === b.height && Math.abs((a.focal ?? 0) - (b.focal ?? 0)) <= 0.02 * Math.max(a.focal ?? 0, b.focal ?? 0, 1) && (a.iso ?? 0) === (b.iso ?? 0) && Math.abs((a.aperture ?? 0) - (b.aperture ?? 0)) < 0.06;
const sameShutter = (a: FrameMeta, b: FrameMeta) => a.exposure !== undefined && b.exposure !== undefined && Math.abs(a.exposure - b.exposure) <= 0.04 * Math.max(a.exposure, b.exposure);

/**
 * Finds the series in a shoot from the capture data alone (time, shutter, aperture, ISO, focal length, camera):
 *
 * - night-sky sequence: six or more exposures of 4 s or longer with identical settings at a steady rhythm (star trails, deep sky);
 * - time-lapse sequence: eight or more shorter exposures with identical settings at a steady rhythm;
 * - rapid series: three or more with identical settings no more than 1.5 s apart (a burst or a focus bracket: the capture data cannot
 *   tell which);
 * - exposure bracket: three to nine in quick succession where only the shutter time changes, by half a stop or more each time;
 * - everything else: single photographs.
 */
export function findSeries(photos: Photo[]): Series[] {
  const sorted = photos.filter((p) => p.meta?.time !== undefined).sort(byTime); const out: Series[] = []; const singles: string[] = photos.filter((p) => p.meta?.time === undefined).map((p) => p.id);
  const t = (i: number) => sorted[i].meta!.time!, m = (i: number) => sorted[i].meta!; const span = (i: number, j: number) => `${clock(t(i))} to ${clock(t(j))}`;
  let i = 0;
  while (i < sorted.length) {
    // 1. the same settings at a steady rhythm
    let j = i; const gaps: number[] = [];
    while (j + 1 < sorted.length && sameSetup(m(j), m(j + 1)) && sameShutter(m(j), m(j + 1))) {
      const gap = (t(j + 1) - t(j)) / 1000; if (gap > 600) break;
      if (gaps.length) { const med = gaps.slice().sort((a, b) => a - b)[gaps.length >> 1]; if (Math.abs(gap - med) > Math.max(2, 0.35 * med)) break; }
      gaps.push(gap); j++;
    }
    const n = j - i + 1; const exp = m(i).exposure ?? 0; const med = gaps.length ? gaps.slice().sort((a, b) => a - b)[gaps.length >> 1] : 0; const ids = sorted.slice(i, j + 1).map((p) => p.id);
    if (exp >= 4 && n >= 6) { out.push({ kind: 'night', ids, title: 'Night-sky sequence', detail: `${n} exposures of ${shutter(exp)}, ${span(i, j)}`, start: t(i), end: t(j) }); i = j + 1; continue; }
    if (n >= 3 && med <= 1.5 + exp) { out.push({ kind: 'rapid', ids, title: 'Rapid series', detail: `${n} frames within ${Math.max(1, Math.round((t(j) - t(i)) / 1000 + exp))} s at ${shutter(exp)} (a burst or a focus bracket)`, start: t(i), end: t(j) }); i = j + 1; continue; }
    if (n >= 8) { out.push({ kind: 'interval', ids, title: 'Time-lapse sequence', detail: `${n} frames, one every ${+med.toFixed(med < 10 ? 1 : 0)} s, ${span(i, j)}`, start: t(i), end: t(j) }); i = j + 1; continue; }
    // 2. only the shutter time changes, quickly
    let k = i; while (k + 1 < sorted.length && k - i < 8 && sameSetup(m(k), m(k + 1)) && m(k).exposure !== undefined && m(k + 1).exposure !== undefined && Math.abs(Math.log2(m(k + 1).exposure! / m(k).exposure!)) >= 0.45 && (t(k + 1) - t(k)) / 1000 <= 2.5 + Math.max(m(k).exposure!, m(k + 1).exposure!) * 1.5) k++;
    if (k - i + 1 >= 3) { const ex = sorted.slice(i, k + 1).map((p) => p.meta!.exposure!); out.push({ kind: 'bracket', ids: sorted.slice(i, k + 1).map((p) => p.id), title: 'Exposure bracket', detail: `${k - i + 1} frames from ${shutter(Math.min(...ex))} to ${shutter(Math.max(...ex))}`, start: t(i), end: t(k) }); i = k + 1; continue; }
    singles.push(sorted[i].id); i++;
  }
  if (singles.length) out.push({ kind: 'single', ids: singles, title: 'Single photographs', detail: `${singles.length} photograph${singles.length === 1 ? '' : 's'} that belong to no series` });
  return out;
}

// ---------------------------------------------------------------------------------------------------------------- time-lapse

export const VIDEO_SIZES = { '1080p': { w: 1920, h: 1080, label: 'Full HD, 1920 × 1080' }, '4k': { w: 3840, h: 2160, label: '4K, 3840 × 2160' }, square: { w: 1080, h: 1080, label: 'Square, 1080 × 1080' }, vertical: { w: 1080, h: 1920, label: 'Vertical, 1080 × 1920' } } as const;
export type VideoSize = keyof typeof VIDEO_SIZES;
export type TrailEffect = 'none' | 'grow' | 'comet';
export interface TimelapseSettings { size: VideoSize; fps: number; deflicker: boolean; effect: TrailEffect }
export const TIMELAPSE_DEFAULTS: TimelapseSettings = { size: '1080p', fps: 24, deflicker: true, effect: 'none' };

/**
 * Brightness corrections that take the flicker out of a sequence: each frame is brought to the average brightness of the frames around it
 * (`window` frames in all), so a sunset still darkens but single frames no longer jump. `levels` are on-screen brightnesses (0..1); the
 * result is a factor for the linear picture, limited to between 0.6 and 1.7 (a frame further off than that is a different scene, not flicker).
 */
export function deflickerGains(levels: number[], window = 15): number[] {
  const n = levels.length, h = Math.max(1, Math.floor(window / 2));
  return levels.map((v, i) => { let s = 0, c = 0; for (let k = Math.max(0, i - h); k <= Math.min(n - 1, i + h); k++) { s += levels[k]; c++; } const target = s / c; if (!(v > 0.002) || !(target > 0.002)) return 1; return Math.max(0.6, Math.min(1.7, Math.pow(target / v, 2.2))); });
}
