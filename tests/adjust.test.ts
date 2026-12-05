import { describe, it, expect } from 'vitest';
import { adjustParams, applyAdjust, toneShift } from '../src/shared/adjust';
import { BUILTIN_PRESETS, applyPreset, presetMatches } from '../src/shared/presets';
import { defaultAdjustments, defaultSettings, withCurrentDefaults, type Adjustments, type StackSettings } from '../src/shared/types';

const run = (a: Adjustments, rgb: [number, number, number]) => { const out = [0, 0, 0]; applyAdjust(rgb[0], rgb[1], rgb[2], adjustParams(a), out); return out; };
const lin = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); // display value → linear input that produces it with neutral settings

describe('tone and colour adjustments', () => {
  it('a project saved before 1.1 (no highlights, shadows or vibrance) renders exactly as before', () => {
    const old = { exposure: 0.4, contrast: 0.2, blacks: 0.01, whites: 0.9, stretch: 0.3, saturation: 1.2, temperature: 0.1, tint: -0.1 } as Adjustments;
    const now = { ...old, highlights: 0, shadows: 0, vibrance: 0 };
    for (const c of [[0.02, 0.03, 0.05], [0.2, 0.18, 0.1], [0.7, 0.75, 0.9], [1.2, 1.0, 0.8]] as [number, number, number][]) expect(run(old, c)).toEqual(run(now, c));
    expect(Number.isFinite(adjustParams(old).shadows)).toBe(true);
  });
  it('shadows and highlights keep black and white fixed and never reverse the order of tones', () => {
    for (const sh of [-1, -0.5, 0, 0.5, 1]) for (const hl of [-1, -0.5, 0, 0.5, 1]) { const p = adjustParams({ ...defaultAdjustments(), shadows: sh, highlights: hl });
      expect(toneShift(0, p.shadows, p.highlights)).toBe(0); expect(toneShift(1, p.shadows, p.highlights)).toBe(1);
      let prev = 0; for (let i = 1; i <= 1000; i++) { const v = toneShift(i / 1000, p.shadows, p.highlights); expect(v).toBeGreaterThan(prev); expect(v).toBeLessThanOrEqual(1); prev = v; } }
  });
  it('shadows act on the dark tones and leave the bright ones nearly alone; highlights the reverse', () => {
    const d = defaultAdjustments(); const grey = (v: number): [number, number, number] => [lin(v), lin(v), lin(v)];
    expect(run({ ...d, shadows: 1 }, grey(0.25))[0]).toBeCloseTo(0.43, 2); expect(run({ ...d, shadows: 1 }, grey(0.9))[0] - 0.9).toBeLessThan(0.01);
    expect(run({ ...d, shadows: -1 }, grey(0.25))[0]).toBeCloseTo(0.155, 2);
    expect(run({ ...d, highlights: -1 }, grey(0.75))[0]).toBeCloseTo(0.57, 2); expect(0.1 - run({ ...d, highlights: -1 }, grey(0.1))[0]).toBeLessThan(0.01);
    expect(run({ ...d, highlights: 1 }, grey(0.75))[0]).toBeCloseTo(0.845, 2);
  });
  it('no slider extreme clips a tone that was inside the range', () => {
    const d = defaultAdjustments();
    for (const a of [{ ...d, shadows: 1 }, { ...d, shadows: -1 }, { ...d, highlights: 1 }, { ...d, highlights: -1 }, { ...d, shadows: 1, highlights: 1 }, { ...d, shadows: -1, highlights: -1 }])
      for (let i = 1; i < 100; i++) { const v = run(a, [lin(i / 100), lin(i / 100), lin(i / 100)])[0]; expect(v).toBeGreaterThan(0); expect(v).toBeLessThan(1); }
  });
  it('vibrance changes muted colours more than strong ones, leaves greys grey and keeps the lightness', () => {
    const d = defaultAdjustments(); const sat = (o: number[]) => Math.max(...o) - Math.min(...o); const luma = (o: number[]) => 0.2126 * o[0] + 0.7152 * o[1] + 0.0722 * o[2];
    const muted: [number, number, number] = [lin(0.5), lin(0.45), lin(0.4)], strong: [number, number, number] = [lin(0.8), lin(0.3), lin(0.1)];
    const gm = sat(run({ ...d, vibrance: 1 }, muted)) / sat(run(d, muted)), gs = sat(run({ ...d, vibrance: 1 }, strong)) / sat(run(d, strong));
    expect(gm).toBeGreaterThan(1.8); expect(gs).toBeLessThan(1.4); expect(gm).toBeGreaterThan(gs);
    const g = run({ ...d, vibrance: 1 }, [lin(0.4), lin(0.4), lin(0.4)]); expect(sat(g)).toBeLessThan(1e-9);
    expect(luma(run({ ...d, vibrance: 1 }, muted))).toBeCloseTo(luma(run(d, muted)), 6);
    expect(sat(run({ ...d, vibrance: -1 }, muted))).toBeLessThan(sat(run(d, muted)));
  });
});

describe('stacking presets', () => {
  it('every built-in preset has a unique id, belongs to a mode and holds valid settings', () => {
    expect(new Set(BUILTIN_PRESETS.map((p) => p.id)).size).toBe(BUILTIN_PRESETS.length); expect(BUILTIN_PRESETS.length).toBe(10);
    for (const p of BUILTIN_PRESETS) { expect(['trails', 'deepsky', 'macro']).toContain(p.mode); expect(p.description.length).toBeGreaterThan(20);
      const s = p.settings; expect(s.trails.streakSigma).toBeGreaterThanOrEqual(3); expect(s.trails.streakMinLength).toBeGreaterThanOrEqual(0.01); expect(s.deepsky.maxStars).toBeLessThanOrEqual(400); expect(s.deepsky.kappa).toBeGreaterThanOrEqual(1.5); expect(s.macro.levels).toBeLessThanOrEqual(8); expect(s.macro.radius).toBeGreaterThanOrEqual(1); expect(s.macro.sharpPower).toBeLessThanOrEqual(10); }
  });
  it('applying a preset changes only its own mode and the shared options, keeps the chosen reference frame and the auto-reject choice', () => {
    const cur = defaultSettings(); cur.deepsky.referenceId = 'f7'; cur.common.autoReject = false; cur.trails.blend = 'comet'; cur.macro.radius = 9;
    const galaxy = BUILTIN_PRESETS.find((p) => p.id === 'deep-galaxy')!; applyPreset(cur, galaxy);
    expect(cur.deepsky.method).toBe('sigma'); expect(cur.deepsky.interpolation).toBe('lanczos'); expect(cur.deepsky.referenceId).toBe('f7'); expect(cur.common.autoReject).toBe(false);
    expect(cur.trails.blend).toBe('comet'); expect(cur.macro.radius).toBe(9); expect(presetMatches(cur, galaxy)).toBe(true);
    cur.deepsky.kappa = 3.1; expect(presetMatches(cur, galaxy)).toBe(false);
  });
  it('settings from a 0.1.0 project keep every stored value and gain the 1.1 options at their defaults', () => {
    const old = { common: { demosaic: 'quality', autoReject: false }, trails: { blend: 'comet', cometDecay: 0.9, removeStreaks: false, streakSigma: 8, streakMinLength: 0.05 }, deepsky: { method: 'sigma', kappa: 3, transform: 'affine', interpolation: 'lanczos', normalize: false, maxStars: 120, detectSigma: 6, referenceId: 'f3' }, macro: { method: 'weighted', align: false, levels: 5, radius: 6, sharpPower: 3, matchExposure: false } } as unknown as StackSettings;
    const s = withCurrentDefaults(old); const d = defaultSettings();
    expect(s.trails.blend).toBe('comet'); expect(s.trails.streakSigma).toBe(8); expect(s.trails.removeStreaks).toBe(false); expect(s.deepsky.kappa).toBe(3); expect(s.deepsky.referenceId).toBe('f3'); expect(s.macro.radius).toBe(6); expect(s.common.autoReject).toBe(false);
    expect(s.trails.cleanBackground).toBe(d.trails.cleanBackground); expect(s.trails.equalize).toBe(d.trails.equalize); expect(s.deepsky.weighting).toBe(d.deepsky.weighting); expect(s.macro.haloClamp).toBe(d.macro.haloClamp);
    expect(withCurrentDefaults(undefined)).toEqual(d);
  });
  it('the beginner preset equals the defaults, and presets of one mode differ from each other', () => {
    expect(presetMatches(defaultSettings(), BUILTIN_PRESETS.find((p) => p.id === 'trails-beginner')!)).toBe(true);
    for (const mode of ['trails', 'deepsky', 'macro'] as const) { const list = BUILTIN_PRESETS.filter((p) => p.mode === mode); const keys = list.map((p) => JSON.stringify([p.settings.common, p.settings[mode]])); expect(new Set(keys).size).toBe(list.length); }
  });
});

describe('tone and colour grading (1.4)', () => {
  const d = defaultAdjustments(); const run = (a: Adjustments, c: number[]) => { const o = [0, 0, 0]; applyAdjust(c[0], c[1], c[2], adjustParams(a), o); return o; };
  const lin = (v: number) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)); const grey = (v: number) => [lin(v), lin(v), lin(v)]; const base: Adjustments = { ...d, stretch: 0, blacks: 0, whites: 1 };
  it('a project without the new settings renders exactly as before, and all of them at their neutral values change nothing', () => {
    for (const c of [[0.2, 0.1, 0.05], [0.9, 0.5, 0.7], [0, 0, 0], [1, 1, 1]]) expect(run({ ...base, midtones: 0, fade: 0, hue: 0, gradeShadowHue: 200, gradeShadowAmount: 0, gradeHighlightHue: 30, gradeHighlightAmount: 0 }, c)).toEqual(run(base, c));
  });
  it('midtones move the middle and leave black and white; fade lifts black and keeps white', () => {
    const up = run({ ...base, midtones: 0.5 }, grey(0.5))[0], down = run({ ...base, midtones: -0.5 }, grey(0.5))[0]; expect(up).toBeGreaterThan(0.58); expect(down).toBeLessThan(0.42);
    expect(run({ ...base, midtones: 1 }, [0, 0, 0])).toEqual([0, 0, 0]); expect(run({ ...base, midtones: -1 }, [1, 1, 1])[0]).toBeCloseTo(1, 6);
    const f = run({ ...base, fade: 1 }, [0, 0, 0]); expect(f[0]).toBeCloseTo(0.22, 6); expect(run({ ...base, fade: 1 }, [1, 1, 1])[0]).toBeCloseTo(1, 6);
  });
  it('hue turns colours around the wheel (red becomes green at +120 degrees) and leaves greys alone', () => {
    const g = run({ ...base, hue: 120 }, [lin(0.8), lin(0.2), lin(0.2)]); expect(g[1]).toBeGreaterThan(g[0] + 0.4); expect(g[1]).toBeGreaterThan(g[2] + 0.4); const k = run({ ...base, hue: 120 }, grey(0.5)); expect(Math.abs(k[0] - k[1]) + Math.abs(k[1] - k[2])).toBeLessThan(1e-6);
    const b = run({ ...base, hue: -120 }, [lin(0.8), lin(0.2), lin(0.2)]); expect(b[2]).toBeGreaterThan(b[0] + 0.4); // and blue at -120
  });
  it('colour grading puts blue into the dark tones and orange into the bright ones, each fading out toward the other end', () => {
    const a: Adjustments = { ...base, gradeShadowHue: 240, gradeShadowAmount: 1, gradeHighlightHue: 30, gradeHighlightAmount: 1 }; const dark = run(a, grey(0.15)), bright = run(a, grey(0.85));
    expect(dark[2]).toBeGreaterThan(dark[0] + 0.05); expect(bright[0]).toBeGreaterThan(bright[2] + 0.05); const onlyS = run({ ...base, gradeShadowHue: 240, gradeShadowAmount: 1 }, grey(0.95)); expect(Math.abs(onlyS[2] - onlyS[0])).toBeLessThan(0.002);
  });
});
