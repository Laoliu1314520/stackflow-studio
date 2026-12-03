// Frame assessment: turns the per-frame measurements into a score with plain-language reasons by comparing
// every frame with the rest of its project. Established statistics only — no machine learning.
import type { Frame, FrameAssessment, FrameIssue, Mode } from './types';

const med = (v: number[]): number => { const s = v.filter((x) => Number.isFinite(x)).sort((a, b) => a - b); return s.length ? s[s.length >> 1] : 0; };
const pct = (v: number): string => `${Math.round(v * 100)}%`;

/** What a trail found in a frame means for it: the frame is left out, only the trail is erased, the stacking method removes it, or trails are not looked at. */
export type TrailPolicy = 'reject' | 'erase' | 'flag' | 'off';
export function trailText(f: Frame): string | null {
  const on = (f.detections ?? []).filter((d) => d.enabled); if (!on.length) return null; const planes = on.filter((d) => d.kind === 'airplane').length, sats = on.length - planes;
  const part = (n: number, what: string) => (n === 0 ? '' : n === 1 ? `${what} trail` : `${n} ${what} trails`); const t = [part(planes, 'airplane'), part(sats, 'satellite')].filter(Boolean).join(' and ');
  return t.charAt(0).toUpperCase() + t.slice(1);
}

export function assessFrames(frames: Frame[], mode: Mode, opts: { trails?: TrailPolicy } = {}): Map<string, FrameAssessment> {
  const out = new Map<string, FrameAssessment>(); const lights = frames.filter((f) => f.kind === 'light' && f.status === 'ready' && f.quality); if (!lights.length) return out;
  const q = (f: Frame) => f.quality!; const enough = lights.length >= 4;
  const mStars = med(lights.map((f) => q(f).stars ?? 0)), mFwhm = med(lights.map((f) => q(f).fwhm ?? NaN)), mBg = med(lights.map((f) => q(f).background ?? NaN)), mNoise = med(lights.map((f) => q(f).noise ?? NaN)),
    mEcc = med(lights.map((f) => q(f).eccentricity ?? NaN)), mClip = med(lights.map((f) => q(f).clipped ?? 0)), maxSharp = Math.max(1e-12, ...lights.map((f) => q(f).sharpness ?? 0)), minFwhm = Math.min(...lights.map((f) => q(f).fwhm ?? Infinity));
  // Lens fogging shows as a trend: stars fade and widen from the start of the sequence to its end.
  const third = Math.floor(lights.length / 3); let fog = false;
  if (mode !== 'macro' && third >= 3) { const a = lights.slice(0, third), b = lights.slice(-third); const s0 = med(a.map((f) => q(f).stars ?? 0)), s1 = med(b.map((f) => q(f).stars ?? 0)), w0 = med(a.map((f) => q(f).fwhm ?? NaN)), w1 = med(b.map((f) => q(f).fwhm ?? NaN)); fog = s0 > 20 && s1 < s0 * 0.7 && w0 > 0 && w1 > w0 * 1.15; }
  const seen = new Map<string, Frame>();
  lights.forEach((f, i) => {
    const m = q(f); const issues: FrameIssue[] = []; const add = (code: FrameIssue['code'], severity: FrameIssue['severity'], text: string) => issues.push({ code, severity, text });
    // the same file imported twice under different names (identical contents)
    if (f.meta?.digest) { const first = seen.get(f.meta.digest); if (first) add('duplicate', 'reject', `Duplicate of ${first.name}`); else seen.set(f.meta.digest, f); }
    const clip = m.clipped ?? 0, bg = m.background ?? 0, stars = m.stars ?? 0;
    if (mode === 'macro') {
      if (clip > 0.05) add('overexposed', 'warn', `Overexposed: ${pct(clip)} of the frame is clipped`);
      // each slice should be about as sharp as its neighbours; a sudden dip is movement, not focus position
      // In a focus sweep the sharp area changes smoothly, so a slice far below BOTH its neighbours moved during the exposure.
      // The first and last slices have only one neighbour and often little in focus; they are never judged this way.
      const prev = lights[i - 1], next = lights[i + 1]; const ref = prev && next ? Math.min(q(prev).sharpness ?? 0, q(next).sharpness ?? 0) : 0;
      if (enough && ref > 0 && (m.sharpness ?? 0) < ref * 0.4) add('shake', 'reject', 'Much less sharp than the slices around it (camera shake or subject movement)');
    } else {
      if (enough && mBg > 0 && bg > Math.max(mBg * 4, mBg + 0.08)) add('straylight', 'reject', 'Far brighter than the other frames (stray light)');
      else if (clip > Math.max(0.03, mClip * 4)) add('overexposed', 'warn', `Overexposed: ${pct(clip)} of the frame is clipped`);
      if (enough && mBg > 0.002 && bg < mBg * 0.25) add('underexposed', bg < mBg * 0.1 ? 'reject' : 'warn', 'Much darker than the other frames');
      if (enough && mNoise > 0 && (m.noise ?? 0) > mNoise * 2) add('noisy', 'warn', `Noise is ${((m.noise ?? 0) / mNoise).toFixed(1)}× the typical level`);
      if (enough && mStars >= 12) { const r = stars / mStars; const sev = mode === 'deepsky' ? (r < 0.4 ? 'reject' : r < 0.6 ? 'warn' : null) : r < 0.3 && bg > mBg * 1.2 ? 'reject' : r < 0.5 ? 'warn' : null; if (sev) add('clouds', sev, `${pct(1 - r)} fewer stars than typical (cloud, haze or dew)`); }
      if (mode === 'deepsky' && enough) {
        if (mFwhm > 0 && m.fwhm && m.fwhm > mFwhm * 1.35) add('blurred', m.fwhm > mFwhm * 1.6 ? 'reject' : 'warn', `Stars are ${(m.fwhm / mFwhm).toFixed(1)}× wider than typical (focus drift, dew or wind)`);
        if (m.eccentricity !== undefined && m.eccentricity > 0.6 && m.eccentricity > mEcc + 0.15 && (m.elongCoherence ?? 0) > 0.55) add('tracking', 'reject', 'Stars are stretched in one direction (tracking error or shake)');
      }
      // fewer stars together with wider stars is one problem (blur hides the faint stars), and a serious one
      const bl = issues.find((x) => x.code === 'blurred'), cl = issues.find((x) => x.code === 'clouds'); if (bl && cl) { bl.severity = 'reject'; issues.splice(issues.indexOf(cl), 1); }
      if (fog && i >= lights.length - third && !issues.some((x) => x.code === 'clouds' || x.code === 'blurred')) add('fog', 'warn', 'Stars fade and widen towards the end of the sequence — the lens may be fogging');
    }
    let base: number;
    if (mode === 'macro') base = Math.min(1, (m.sharpness ?? 0) / maxSharp);
    else { const sN = mStars ? Math.min(1, stars / mStars) : 1; const w = m.fwhm && Number.isFinite(minFwhm) ? Math.min(1, minFwhm / m.fwhm) : 1; base = mode === 'deepsky' ? 0.5 * sN + 0.5 * w : sN; }
    let score = 100 * base; for (const is of issues) score = is.severity === 'reject' ? Math.min(score, 25) : score - 12;
    const tr = opts.trails && opts.trails !== 'off' ? trailText(f) : null;
    if (tr) { if (opts.trails === 'reject') issues.unshift({ code: 'trail', severity: 'reject', text: tr }); else issues.push({ code: 'trail', severity: 'warn', text: opts.trails === 'erase' ? `${tr}: erased from this frame when stacking` : `${tr}: removed by outlier rejection when stacking` }); }
    out.set(f.id, { score: Math.max(0, Math.min(100, Math.round(score))), issues });
  });
  return out;
}

export interface Classification { mode: Mode; kinds: Map<string, Frame['kind']>; reasons: string[]; counts: Record<Frame['kind'], number> }

/**
 * Smart import: sorts a mixed folder into light, dark, flat and bias frames and recognises the kind of photography,
 * from the measurements and the capture data of each file. Every decision is listed in `reasons` and can be overridden.
 */
export function classifyFrames(frames: Frame[]): Classification {
  const ready = frames.filter((f) => f.status === 'ready' && f.quality); const kinds = new Map<string, Frame['kind']>(); const reasons: string[] = []; const q = (f: Frame) => f.quality!;
  const starry = ready.filter((f) => (q(f).stars ?? 0) >= 12); const night = starry.length >= Math.max(2, ready.length * 0.3);
  const counts: Record<Frame['kind'], number> = { light: 0, dark: 0, flat: 0, bias: 0 };
  for (const f of ready) {
    let kind: Frame['kind'] = 'light'; const m = q(f); const bg = m.background ?? 0, stars = m.stars ?? 0, detail = (m.sharpness ?? 0) / Math.max(bg, 1e-4);
    if (night && stars < 5) { // calibration frames only make sense beside night-sky frames; without them every picture is a subject
      if (bg < 0.006) kind = f.meta?.exposure !== undefined && f.meta.exposure <= 0.002 ? 'bias' : 'dark';
      else if (bg > 0.06 && bg < 0.95 && detail < 0.12 && (m.clipped ?? 0) < 0.01) kind = 'flat';
    }
    kinds.set(f.id, kind); counts[kind]++;
  }
  const lights = ready.filter((f) => kinds.get(f.id) === 'light'); let mode: Mode;
  if (!night) { mode = 'macro'; reasons.push(`No star fields found in ${ready.length} photographs: treated as a focus stack`); }
  else {
    const fits = lights.filter((f) => f.meta?.format === 'FITS').length; const focal = lights.map((f) => f.meta?.focal).filter((v): v is number => !!v).sort((a, b) => a - b); const fl = focal.length ? focal[focal.length >> 1] : 0;
    const times = lights.map((f) => f.meta?.time).filter((v): v is number => !!v); const span = times.length > 1 ? (Math.max(...times) - Math.min(...times)) / 60000 : 0;
    if (fits > lights.length / 2) { mode = 'deepsky'; reasons.push('FITS frames from an astronomy camera: Deep Sky'); }
    else if (fl >= 70) { mode = 'deepsky'; reasons.push(`Star fields at ${Math.round(fl)} mm: Deep Sky`); }
    else if (fl > 0 && (span >= 15 || lights.length >= 40)) { mode = 'trails'; reasons.push(`Wide-angle night frames at ${Math.round(fl)} mm${span ? ` over ${Math.round(span)} minutes` : ''}: Star Trails`); }
    else if (!fl && lights.length >= 40) { mode = 'trails'; reasons.push(`${lights.length} night frames without lens data: Star Trails (change the type if these are for Deep Sky)`); }
    else { mode = 'deepsky'; reasons.push(fl ? `A short night sequence at ${Math.round(fl)} mm: Deep Sky` : 'Star fields without lens data: Deep Sky (change the type if these are for Star Trails)'); }
    if (counts.dark) reasons.push(`${counts.dark} dark frame${counts.dark === 1 ? '' : 's'} recognised (no light reached the sensor)`);
    if (counts.bias) reasons.push(`${counts.bias} bias frame${counts.bias === 1 ? '' : 's'} recognised (dark, shortest shutter time)`);
    if (counts.flat) reasons.push(`${counts.flat} flat frame${counts.flat === 1 ? '' : 's'} recognised (evenly lit, no detail)`);
  }
  return { mode, kinds, reasons, counts };
}
