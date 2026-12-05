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
  /** Sharpness over everything that has detail (not only the sharpest tenth), on the same scale as `sharp`. */
  even?: number;
  /** Where to look: the middle of the largest face, or of the sharpest part. Fractions of width and height. */
  focus?: [number, number];
  /** Faces found looking toward the camera (0 when none; absent in measurements made before 1.3). */
  faces?: number;
  /** `sharp` and `fine` measured inside the larger faces. */
  faceSharp?: number; faceFine?: number;
  /** Side of the largest face as a share of the picture's long side. */
  faceSize?: number;
  /** Up to eight faces: centre x, centre y and side, as fractions of the width (x, side) and height (y). */
  faceBoxes?: [number, number, number][];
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
export interface Pick {
  id: string; verdict: Verdict; reason: string; /** shots of the same scene share a group number */ group: number; groupSize: number; best: boolean;
  /** What the sharpness judgement looked at, and the figure it used (same scale as `sharp`; 0 when not measured). */
  basis: 'faces' | 'picture' | 'whole picture'; value: number;
  /** set when the photo belongs to a series that was taken as a set and is kept as one */ set?: SeriesKind | 'focus';
}
/** The kind of shoot decides what "the same scene" means, where sharpness is looked for, and how strict exposure is. */
export type ShootKind = 'general' | 'action' | 'people' | 'landscape' | 'night';
export const SHOOT_KINDS: Record<ShootKind, { label: string; note: string }> = {
  general: { label: 'General', note: 'Sharpness of the sharpest part of the picture; shots of one scene taken within half a minute are compared.' },
  action: { label: 'Sports and action', note: 'Bursts are compared frame against frame (within 4 s, even when the subject has moved). Where a face is visible, the face must be sharp. Stricter about blur.' },
  people: { label: 'Events and people', note: 'Where faces look toward the camera, sharpness is judged on the faces, not on the background. Closed eyes and expressions are not judged.' },
  landscape: { label: 'Landscape', note: 'Sharpness is judged over the whole picture, front to back. Burnt-out skies count against a shot. Re-takes within three minutes are compared.' },
  night: { label: 'Night sky', note: 'Dark and noisy pictures are expected. Frames of a sequence are never compared with each other, so a star-trail run is not thinned out.' },
};
export interface CullOptions { /** 0 keeps anything usable, 1 keeps only the crisp ones */ strictness: number; kind?: ShootKind }

/** Above this share of noise in the fine detail the sharpness figure is no longer trusted (measured: correct up to 0.16, wrong from 0.2). */
export const NOISY = 0.18;
/** A face smaller than this share of the picture's long side is too small to judge sharpness on. */
export const FACE_MIN = 0.035;
/** Limits used for the decisions, so that the interface can show them. */
export function cullLimits(o: CullOptions) {
  const s = Math.max(0, Math.min(1, o.strictness)); const k = o.kind ?? 'general'; const tight = k === 'action' ? 0.06 : 0;
  return { blurred: 1.18 + 0.14 * s + tight, soft: 1.42 + 0.2 * s + tight, nearBest: Math.min(0.995, 0.94 + 0.04 * s + (k === 'action' ? 0.02 : 0)), blownReject: 0.4 - 0.15 * s, blownNote: k === 'landscape' ? 0.04 : k === 'general' ? 0.15 : 0.25,
    /** shots are "the same scene" up to this many differing fingerprint bits and this many seconds apart */ bits: k === 'action' ? 18 : k === 'people' ? 12 : k === 'landscape' ? 8 : 10, seconds: k === 'action' ? 4 : k === 'people' ? 20 : k === 'landscape' ? 180 : 30 };
}

/**
 * Shots of the same scene: neighbours in time whose fingerprints differ in few of their 64 bits and that were taken close together (how
 * few and how close depends on the kind of shoot; without a capture time, at most 6 bits). Night-sky shoots are never grouped. Returns a
 * group number per photo, in the given order.
 */
export function groupSimilar(sorted: Photo[], o: CullOptions = { strictness: 0.5 }): number[] {
  const L = cullLimits(o); const g: number[] = []; let cur = -1;
  for (let i = 0; i < sorted.length; i++) {
    const a = sorted[i - 1], b = sorted[i]; let same = false;
    if (a?.m && b.m && o.kind !== 'night') { const d = hamming(a.m.hash, b.m.hash); const ta = a.meta?.time, tb = b.meta?.time; same = ta !== undefined && tb !== undefined ? d <= L.bits && Math.abs(tb - ta) <= L.seconds * 1000 : d <= 6; }
    if (!same) cur++; g.push(cur);
  }
  return g;
}

/**
 * Keep, maybe or reject for every photo, with the reason in words.
 *
 * What is judged: whether the picture (or, for people and action, the faces in it) is sharp, how much of it is burnt out, and, among
 * shots of the same scene, which is the sharpest. What is not judged: closed eyes, expression, composition, or, where no face is found,
 * whether the sharp part is the part you meant.
 *
 * Frames that were taken as a set are kept as a set and not judged one against the other: an exposure bracket is meant to have a frame
 * that is too dark and one that is too bright, a focus bracket has its sharp zone somewhere else in every frame, and the frames of a
 * time-lapse or of a night-sky sequence look alike on purpose. (With the kind of shoot set to night sky every frame is judged on its
 * stars, as before.)
 */
export function cull(photos: Photo[], o: CullOptions): Pick[] {
  const L = cullLimits(o); const kind = o.kind ?? 'general'; const out = new Map<string, Pick>(); const inSet = new Set<string>(); const sets: { ids: string[]; set: NonNullable<Pick['set']>; reason: string }[] = [];
  if (kind !== 'night') for (const s of findSeries(photos)) { const n = s.ids.length;
    const reason = s.kind === 'bracket' ? `One of ${n} frames of an exposure bracket: the dark and the bright frame belong to it` : s.kind === 'interval' ? `One of ${n} frames of a time-lapse sequence` : s.kind === 'night' ? `One of ${n} exposures of a night-sky sequence` : s.kind === 'rapid' && s.sub === 'focus' ? `One of ${n} frames of a focus bracket: each is sharp somewhere else` : '';
    if (reason) { sets.push({ ids: s.ids, set: s.kind === 'rapid' ? 'focus' : s.kind, reason }); for (const id of s.ids) inSet.add(id); } }
  const sorted = photos.filter((p) => !inSet.has(p.id)).sort(byTime); const groups = groupSimilar(sorted, o);
  const pct = (v: number) => `${Math.round(v * 100)}%`; const faceKind = kind === 'people' || kind === 'action';
  const hasFace = (p: Photo) => faceKind && !!p.m && (p.m.faces ?? 0) > 0 && (p.m.faceSize ?? 0) >= FACE_MIN && (p.m.faceSharp ?? 0) > 0;
  for (let i = 0; i < sorted.length; ) {
    let j = i; while (j < sorted.length && groups[j] === groups[i]) j++;
    const members = sorted.slice(i, j); const n = members.length; const measured = members.filter((p) => p.m);
    // Faces decide only when every measured shot of the group has one; otherwise the shots are compared as whole pictures.
    const byFace = measured.length > 0 && measured.every(hasFace); const basis: Pick['basis'] = byFace ? 'faces' : kind === 'landscape' ? 'whole picture' : 'picture';
    const abs = (p: Photo) => (byFace ? p.m!.faceSharp! : p.m!.sharp); const rank = (p: Photo) => (byFace ? (p.m!.faceFine! > 0 ? p.m!.faceFine! : p.m!.faceSharp!) : p.m!.fine > 0 ? p.m!.fine : p.m!.sharp);
    const best = measured.length ? measured.reduce((a, b) => (rank(b) > rank(a) ? b : a)) : null;
    for (const p of members) {
      let verdict: Verdict = 'keep', reason = byFace ? (n > 1 ? `Sharpest faces of ${n} similar shots` : 'The faces are sharp') : n > 1 ? `Sharpest of ${n} similar shots` : 'Sharp';
      const m = p.m; const noisy = !!m && (m.noiseShare ?? 0) > NOISY;
      if (!m) { verdict = 'maybe'; reason = p.error ? `Could not be read: ${p.error}` : 'Not measured yet'; }
      else if (kind !== 'night' && m.black >= 0.985 && m.level < 0.03) { verdict = 'reject'; reason = 'Almost entirely black'; }
      else if (m.blown >= L.blownReject) { verdict = 'reject'; reason = `Overexposed: ${pct(m.blown)} of the picture is pure white`; }
      else if (noisy && kind !== 'night') { verdict = 'maybe'; reason = 'Too noisy to judge its sharpness'; }
      else if (kind === 'night' && (noisy || abs(p) < L.blurred)) { if (!noisy) { verdict = 'maybe'; reason = 'The stars are not sharp: out of focus, or the camera moved'; } else reason = 'Kept: too noisy to judge, as night pictures often are'; }
      else if (abs(p) < L.blurred) { verdict = 'reject'; reason = byFace ? (m.sharp >= L.soft ? 'The faces are blurred; the focus is somewhere else' : 'Blurred: the faces are not sharp') : 'Blurred: nothing in the picture is sharp'; }
      else if (best && p !== best && rank(p) < L.nearBest * rank(best)) { verdict = 'reject'; reason = byFace ? `Faces softer than in the best of ${n} similar shots` : `Softer than the best of ${n} similar shots`; }
      else if (best && p !== best) { verdict = 'maybe'; reason = `As sharp as the best of ${n} similar shots, or nearly`; }
      else if (abs(p) < L.soft) { verdict = 'maybe'; reason = byFace ? (n > 1 ? `Best of ${n} similar shots, but the faces are slightly soft` : 'The faces are slightly soft') : n > 1 ? `Best of ${n} similar shots, but slightly soft` : 'Slightly soft'; }
      else if (kind === 'landscape' && (m.even ?? m.sharp) < L.blurred + 0.04) { verdict = 'maybe'; reason = 'Sharp in places, soft over much of the picture'; }
      else if (m.blown >= L.blownNote) { verdict = 'maybe'; reason = kind === 'landscape' ? `Burnt-out sky or highlights (${pct(m.blown)} pure white)` : `Large burnt-out area (${pct(m.blown)} pure white)`; }
      else if (faceKind && !byFace && n === 1 && kind === 'people' && (m.faces ?? 0) === 0) reason = 'Sharp (no face found looking at the camera)';
      out.set(p.id, { id: p.id, verdict, reason, group: groups[i], groupSize: n, best: p === best && n > 1, basis, value: m ? (kind === 'landscape' ? m.even ?? m.sharp : abs(p)) : 0 });
    }
    i = j;
  }
  const byId = new Map(photos.map((p) => [p.id, p])); let g = groups.length ? groups[groups.length - 1] + 1 : 0;
  for (const s of sets) { for (const id of s.ids) { const p = byId.get(id)!; out.set(id, p.m ? { id, verdict: 'keep', reason: s.reason, group: g, groupSize: s.ids.length, best: false, basis: 'picture', value: p.m.sharp, set: s.set } : { id, verdict: 'maybe', reason: p.error ? `Could not be read: ${p.error}` : 'Not measured yet', group: g, groupSize: s.ids.length, best: false, basis: 'picture', value: 0, set: s.set }); } g++; }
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
export interface Series { kind: SeriesKind; ids: string[]; title: string; detail: string; start?: number; end?: number; /** what a rapid series is, when the pictures themselves tell: the sharp zone travels (focus bracket), nothing changes (still scene), or the scene changes (action) */ sub?: 'focus' | 'still' | 'action' }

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
    if (n >= 3 && med <= 1.5 + exp) {
      // The capture data cannot tell a burst from a focus bracket; the pictures can, once they have been measured. Same scene throughout and
      // the sharpest part wandering across it: a focus bracket. Same scene and the sharp part staying put: a burst of a still scene. Otherwise
      // something in the scene moved: an action burst.
      const ms = sorted.slice(i, j + 1).map((p) => p.m); let sub: Series['sub']; let what = 'a burst or a focus bracket';
      if (ms.every((m) => m && m.focus)) { const same = ms.every((m) => hamming(m!.hash, ms[0]!.hash) <= 6); const travel = Math.max(...ms.map((m) => Math.hypot(m!.focus![0] - ms[0]!.focus![0], m!.focus![1] - ms[0]!.focus![1])));
        sub = !same ? 'action' : travel >= 0.12 ? 'focus' : 'still'; what = sub === 'action' ? 'the scene changes from frame to frame: an action burst' : sub === 'focus' ? 'the scene stays and the sharp zone travels through it: a focus bracket' : 'nothing changes between frames: a burst of a still scene'; }
      out.push({ kind: 'rapid', ids, title: sub === 'focus' ? 'Focus bracket' : sub === 'action' ? 'Action burst' : sub === 'still' ? 'Burst of a still scene' : 'Rapid series', detail: `${n} frames within ${Math.max(1, Math.round((t(j) - t(i)) / 1000 + exp))} s at ${shutter(exp)} (${what})`, start: t(i), end: t(j), sub }); i = j + 1; continue;
    }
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
export interface TimelapseSettings { size: VideoSize; fps: number; deflicker: boolean; effect: TrailEffect; /** also save the last frame at full size (absent = yes) */ still?: boolean }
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

// ---------------------------------------------------------------------------------------------------------------- shoot coach

export interface Advice { /** what went wrong, in a few words */ title: string; /** the numbers behind it and what to do next time */ detail: string; /** photographs that show it (up to 8 are displayed) */ ids: string[] }
export interface CoachReport { facts: { label: string; value: string }[]; advice: Advice[]; /** what went well, when nothing stands out */ good: string[] }

/**
 * Looks at a finished shoot the way a patient teacher would: which settings went with the shots that failed, and what to change next
 * time. Everything it says is a count over this shoot's own photographs (their capture data and the measurements of engine/photo.ts);
 * where there are too few photographs to tell, it says nothing.
 *
 * - Camera shake: shots taken hand-held slower than 1/focal-length (and faster than 1 s; longer ones are taken to be on a tripod) are
 *   blurred much more often than the faster ones.
 * - Missed focus: blurred although the shutter was fast enough; or, where faces were found, the faces are soft while something else is sharp.
 * - Burnt-out highlights, and very dark pictures taken with short exposures.
 * - Noise: pictures too noisy to judge, and the ISO from which that happens.
 */
export function coach(photos: Photo[]): CoachReport {
  const P = photos.filter((p) => p.m && p.meta); const facts: CoachReport['facts'] = []; const advice: Advice[] = []; const good: string[] = []; const n = P.length;
  const blurred = (p: Photo) => (p.m!.noiseShare ?? 0) <= NOISY && p.m!.sharp < 1.3; const judged = P.filter((p) => (p.m!.noiseShare ?? 0) <= NOISY);
  const frac = (s: number) => (s >= 0.4 ? `${+s.toFixed(1)} s` : `1/${Math.round(1 / s)} s`); const share = (a: number, b: number) => `${a} of ${b}`;
  facts.push({ label: 'Photographs', value: String(photos.length) });
  const times = P.map((p) => p.meta!.time).filter((t): t is number => t !== undefined); if (times.length > 1) { const span = (Math.max(...times) - Math.min(...times)) / 60000; facts.push({ label: 'Time span', value: span >= 90 ? `${(span / 60).toFixed(1)} hours` : `${Math.max(1, Math.round(span))} minutes` }); }
  const focals = P.map((p) => p.meta!.focal).filter((f): f is number => !!f); if (focals.length) { const lo = Math.min(...focals), hi = Math.max(...focals); facts.push({ label: 'Focal length', value: lo === hi ? `${Math.round(lo)} mm` : `${Math.round(lo)} to ${Math.round(hi)} mm` }); }
  const exps = P.map((p) => p.meta!.exposure).filter((e): e is number => !!e); if (exps.length) facts.push({ label: 'Shutter', value: Math.min(...exps) === Math.max(...exps) ? frac(exps[0]) : `${frac(Math.min(...exps))} to ${frac(Math.max(...exps))}` });
  const isos = P.map((p) => p.meta!.iso).filter((v): v is number => !!v); if (isos.length) facts.push({ label: 'ISO', value: Math.min(...isos) === Math.max(...isos) ? String(isos[0]) : `${Math.min(...isos)} to ${Math.max(...isos)}` });
  if (judged.length) facts.push({ label: 'Sharp', value: `${share(judged.filter((p) => !blurred(p)).length, judged.length)} that could be judged` });

  // Camera shake: hand-held speeds only (shorter than 1 s), with a known focal length.
  const hand = judged.filter((p) => p.meta!.exposure && p.meta!.focal && p.meta!.exposure < 1); const slow = hand.filter((p) => p.meta!.exposure! > 1 / p.meta!.focal!), fast = hand.filter((p) => p.meta!.exposure! <= 1 / p.meta!.focal!);
  const sb = slow.filter(blurred), fb = fast.filter(blurred);
  if (slow.length >= 3 && sb.length >= 2 && sb.length / slow.length >= (fast.length ? fb.length / fast.length : 0) + 0.25) {
    const f = Math.round(sb.reduce((a, p) => a + p.meta!.focal!, 0) / sb.length);
    advice.push({ title: 'Camera shake at slow shutter speeds', ids: sb.map((p) => p.id), detail: `${share(sb.length, slow.length)} shots taken slower than 1/focal-length are blurred${fast.length ? `, against ${share(fb.length, fast.length)} of the faster ones` : ''}. Around ${f} mm, use 1/${Math.max(30, Math.round(f / 10) * 10 || f)} s or faster, raise the ISO to get there, or use a tripod. (With a stabilised lens you can go slower; for moving subjects go faster.)` });
  }
  // Missed focus: blurred at a safe shutter speed.
  if (fast.length >= 8 && fb.length >= 3 && fb.length / fast.length >= 0.12) advice.push({ title: 'Missed focus', ids: fb.map((p) => p.id), detail: `${share(fb.length, fast.length)} shots are blurred although the shutter was fast enough to hold the camera still. That points to focus: check which focus point was active, use continuous autofocus for moving subjects, and take a second frame when it matters.` });
  const behind = P.filter((p) => (p.m!.faces ?? 0) > 0 && (p.m!.faceSize ?? 0) >= FACE_MIN && (p.m!.faceSharp ?? 9) < 1.3 && p.m!.sharp >= 1.6 && (p.m!.noiseShare ?? 0) <= NOISY), withFace = P.filter((p) => (p.m!.faces ?? 0) > 0 && (p.m!.faceSize ?? 0) >= FACE_MIN);
  if (behind.length >= 2 && behind.length / Math.max(1, withFace.length) >= 0.1) advice.push({ title: 'Focus landed beside the faces', ids: behind.map((p) => p.id), detail: `In ${share(behind.length, withFace.length)} pictures with a face, the face is soft while another part of the picture is sharp. Put the focus point on the nearer eye, or turn on face or eye detection if the camera has it.` });
  // Exposure.
  const blown = P.filter((p) => p.m!.blown >= 0.08); if (blown.length >= 3 && blown.length / n >= 0.15) advice.push({ title: 'Highlights burnt out', ids: blown.map((p) => p.id), detail: `${share(blown.length, n)} pictures have more than 8% pure white. Dial in about −0.7 exposure compensation in bright scenes, or check the histogram and the blinking highlight warning after the first frame. Burnt-out areas cannot be recovered afterwards.` });
  const dark = P.filter((p) => p.m!.level < 0.08 && p.m!.black > 0.5 && (p.meta!.exposure ?? 1) < 0.5); if (dark.length >= 3 && dark.length / n >= 0.15) advice.push({ title: 'Very dark pictures', ids: dark.map((p) => p.id), detail: `${share(dark.length, n)} pictures taken with a short exposure are mostly black. If that was not intended, the flash did not fire, the exposure compensation was left at a negative value, or manual settings were kept from a brighter scene.` });
  // Noise.
  const noisy = P.filter((p) => (p.m!.noiseShare ?? 0) > NOISY); const ni = noisy.map((p) => p.meta!.iso).filter((v): v is number => !!v);
  if (noisy.length >= 3 && noisy.length / n >= 0.1) advice.push({ title: 'Heavy noise', ids: noisy.map((p) => p.id), detail: `${share(noisy.length, n)} pictures are so noisy that their sharpness cannot be judged${ni.length ? `; they were taken at ISO ${Math.min(...ni)} or higher` : ''}. A wider aperture or a slower shutter (on a support) lets the ISO come down; for night-sky pictures this much noise is normal and stacking removes it.` });
  if (!advice.length && judged.length >= 5) { const ok = judged.filter((p) => !blurred(p)).length; if (ok / judged.length >= 0.8) good.push(`${share(ok, judged.length)} pictures are sharp.`); if (!blown.length) good.push('No picture has large burnt-out areas.'); if (slow.length >= 3 && sb.length <= 1) good.push(`You held ${share(slow.length - sb.length, slow.length)} slow-shutter shots steady.`); }
  return { facts, advice, good };
}
