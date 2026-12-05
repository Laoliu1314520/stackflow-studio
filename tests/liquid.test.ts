// The optical model of Liquid Glass (src/shared/liquid.ts): where the backdrop is taken from under a glass surface, how that is written
// into a displacement picture, and what each material property changes.
import { describe, it, expect } from 'vitest';
import { buildMap, DEFAULT_MATERIAL as M, displacement, filterMarkup, FOLD, mapSize, materialVars, optics, presetOf, PRESETS, QUALITIES, QUALITY_ORDER, sanitize, springOf, weighted, type Material } from '../src/shared/liquid';

const W = 400, H = 240, R = 40; const O = optics(M, 'medium', W, H, R);
describe('the refraction of a glass surface', () => {
  it('the backdrop is pulled inward at the bezel: most at the outer edge, less and less towards the body, not at all in the body', () => {
    const at = (t: number) => displacement(O, W, H, t, H / 2); // along the middle row, t pixels in from the left edge
    expect(O.bezel).toBeGreaterThan(20); expect(O.maxDisp).toBeGreaterThan(5); expect(O.maxDisp).toBeLessThan(O.bezel);
    let last = Infinity; for (let t = 0.5; t < O.bezel; t += 1) { const [dx, dy] = at(t); expect(dx, `at ${t}`).toBeGreaterThan(0); expect(Math.abs(dy)).toBeLessThan(1e-6); expect(dx).toBeLessThanOrEqual(last + 1e-6); last = dx; } // to the right = towards the inside, never growing
    expect(at(0.5)[0]).toBeGreaterThan(0.9 * O.maxDisp); expect(at(O.bezel * 0.5)[0]).toBeLessThan(0.75 * at(0.5)[0]);
    const body = displacement(O, W, H, W / 2, H / 2); expect(Math.hypot(body[0], body[1])).toBeLessThan(1e-6); // the very middle: nothing
    const inBody = displacement(O, W, H, O.bezel + 30, H / 2); expect(Math.hypot(inBody[0], inBody[1])).toBeLessThan(O.magnify + 1e-6); // the body: only the slight enlargement
  });
  it('the shift follows the shape: straight in from a straight edge, towards the centre of the corner at a corner, mirrored on the opposite side', () => {
    const top = displacement(O, W, H, W / 2, 1), left = displacement(O, W, H, 1, H / 2), right = displacement(O, W, H, W - 1, H / 2), bottom = displacement(O, W, H, W / 2, H - 1);
    expect(top[1]).toBeGreaterThan(5); expect(Math.abs(top[0])).toBeLessThan(1e-6); expect(bottom[1]).toBeCloseTo(-top[1], 5); expect(left[0]).toBeGreaterThan(5); expect(right[0]).toBeCloseTo(-left[0], 5);
    const c = displacement(O, W, H, 14, 14); expect(c[2]).toBeGreaterThan(0); const toCentre = [O.radius - 14, O.radius - 14]; const cos = (c[0] * toCentre[0] + c[1] * toCentre[1]) / (Math.hypot(c[0], c[1]) * Math.hypot(toCentre[0], toCentre[1])); expect(cos).toBeGreaterThan(0.995);
    expect(displacement(O, W, H, 2, 2)[2]).toBeLessThan(0); expect(displacement(O, W, H, 2, 2).slice(0, 2)).toEqual([0, 0]); // outside the rounded corner: not part of the glass
  });
  it('the picture is never folded over itself: across the bezel the shift falls by less than one pixel per pixel', () => {
    for (const m of [M, PRESETS.crystal.material, PRESETS.clear.material, { ...M, refraction: 1, depth: 1, splay: 0 }, { ...M, refraction: 1, depth: 0.1, splay: 1 }]) for (const [w, h] of [[400, 240], [120, 34], [36, 36], [900, 46]]) { const o = optics(m, 'medium', w, h, 12); const step = o.bezel / (o.lut.length - 1); for (let i = 0; i + 1 < o.lut.length; i++) expect(o.lut[i] - o.lut[i + 1]).toBeLessThanOrEqual(FOLD * step + 1e-5); expect(o.lut[o.lut.length - 1]).toBe(0); }
  });
});

describe('what each property of the material changes', () => {
  const shift = (m: Material, t = 0.5) => { const o = optics(m, 'medium', W, H, R); return displacement(o, W, H, t, H / 2)[0]; };
  it('refraction scales the distortion and switches it off at zero; a refractive index of 1 (air) bends nothing; glass at 1.5 bends, 1.9 no less', () => {
    expect(shift({ ...M, refraction: 0 })).toBe(0); expect(shift({ ...M, refraction: 0.2 })).toBeLessThan(shift(M)); expect(shift({ ...M, refraction: 0.9, depth: 0.3 })).toBeGreaterThan(shift({ ...M, depth: 0.3 }));
    expect(shift({ ...M, ior: 1 })).toBe(0); expect(shift({ ...M, ior: 1.5 })).toBeGreaterThan(5); expect(optics({ ...M, refraction: 0 }, 'medium', W, H, R).magnify).toBe(0);
  });
  it('depth makes the glass thicker (a wider bezel, a larger shift); the bezel setting widens the bezel alone', () => {
    const thin = optics({ ...M, depth: 0.15 }, 'medium', W, H, R), thick = optics({ ...M, depth: 0.9 }, 'medium', W, H, R); expect(thick.bezel).toBeGreaterThan(thin.bezel * 1.5); expect(thick.maxDisp).toBeGreaterThan(thin.maxDisp * 1.5);
    expect(optics({ ...M, bezel: 0.9 }, 'medium', W, H, R).bezel).toBeGreaterThan(optics({ ...M, bezel: 0.2 }, 'medium', W, H, R).bezel * 1.5); expect(optics(M, 'medium', 120, 30, 15).bezel).toBeLessThanOrEqual(15); // never more than half the surface
  });
  it('splay decides how far in the distortion reaches: low keeps it at the very edge, high carries it across the bezel', () => {
    const half = (splay: number) => { const o = optics({ ...M, splay, refraction: 0.3, depth: 0.3 }, 'medium', W, H, R); let i = 0; while (o.lut[i] > 0.5 * o.lut[0]) i++; return i / (o.lut.length - 1); }; // where the shift has halved, as a share of the bezel
    expect(half(0.05)).toBeLessThan(half(0.5)); expect(half(0.5)).toBeLessThan(half(0.95));
  });
  it('dispersion separates the colours: red is shifted least and blue most, by a few pixels at the edge and not at all in the body; frost sets the blur', () => {
    const lo = optics({ ...M, dispersion: 0 }, 'medium', W, H, R), mid = optics(M, 'medium', W, H, R), hi = optics({ ...M, dispersion: 1 }, 'medium', W, H, R); expect(lo.k).toBeLessThan(mid.k); expect(mid.k).toBeLessThan(hi.k);
    const fringe = 2 * mid.k * mid.maxDisp; expect(fringe).toBeGreaterThan(0.2); expect(fringe).toBeLessThan(1.5); expect(2 * hi.k * hi.maxDisp).toBeLessThan(2.5); // red to blue at the outer edge, in pixels, before the stretch of the bezel: visible close up, never a rainbow
    const scales = [...filterMarkup('f', mid, W, H, 'x', 'ultra').matchAll(/feDisplacementMap[^>]*scale="([\d.]+)"/g)].map((x) => Number(x[1])); expect(scales.length).toBe(3); expect(scales[0]).toBeLessThan(scales[1]); expect(scales[1]).toBeLessThan(scales[2]); expect(scales[1]).toBeCloseTo(mid.scale, 2);
    expect(optics({ ...M, frost: 0.6 }, 'medium', W, H, R).frostPx).toBeGreaterThan(optics(M, 'medium', W, H, R).frostPx * 3); expect(optics({ ...M, frost: 0 }, 'medium', W, H, R).frostPx).toBeLessThan(0.6);
  });
  it('light, transparency, tint, roundness, shadow, direction, spring and motion reach the lighting as variables', () => {
    const v = materialVars(M, false); expect(Number(v['--lg-veil'])).toBeLessThan(Number(materialVars({ ...M, transparency: 0.4 }, false)['--lg-veil'])); expect(v['--lg-angle']).toBe('-35deg'); expect(v['--lg-tint']).toBe('255 255 255'); expect(materialVars(M, true)['--lg-tint']).toBe('44 48 58');
    expect(materialVars({ ...M, tint: '#3366ff' }, false)['--lg-tint']).not.toBe('255 255 255'); expect(Number(materialVars({ ...M, roundness: 1 }, false)['--lg-round'])).toBeGreaterThan(Number(v['--lg-round'])); expect(Number(materialVars({ ...M, light: 0.9 }, false)['--lg-light'])).toBe(0.9); expect(Number(materialVars({ ...M, shadow: 0.1 }, false)['--lg-shadow'])).toBe(0.1);
    const press = Number(v['--lg-press']); expect(press).toBeGreaterThanOrEqual(0.96); expect(press).toBeLessThanOrEqual(0.98); // pressed, the glass is 2 to 4% smaller
    const ms = (m: Material) => parseInt(materialVars(m, false)['--lg-t'], 10); expect(ms({ ...M, spring: 0 })).toBeLessThanOrEqual(450); expect(ms({ ...M, spring: 1 })).toBeGreaterThanOrEqual(200); expect(ms({ ...M, spring: 1 })).toBeLessThan(ms({ ...M, spring: 0 })); expect(springOf({ ...M, spring: 1 }).stiffness).toBeGreaterThan(springOf({ ...M, spring: 0 }).stiffness);
  });
});

describe('the displacement picture', () => {
  it('red is the sideways shift, green the vertical one, mid-grey none; blue marks the body; outside the rounded shape nothing is shifted', () => {
    const mw = 200, mh = 120, map = buildMap(O, W, H, mw, mh); const px = (i: number, j: number) => [...map.slice((j * mw + i) * 4, (j * mw + i) * 4 + 4)];
    expect(px(100, 60)).toEqual([128, 128, 255, 255]); const left = px(1, 60), right = px(198, 60), top = px(100, 1), bottom = px(100, 118);
    expect(left[0]).toBeGreaterThan(200); expect(left[1]).toBe(128); expect(right[0]).toBeLessThan(56); expect(top[1]).toBeGreaterThan(200); expect(top[0]).toBe(128); expect(bottom[1]).toBeLessThan(56); expect(left[2]).toBe(0); expect(px(0, 0)).toEqual([128, 128, 0, 255]);
    // read back, every pixel says what the model says, to within one step of its 8 bits
    for (const [i, j] of [[3, 60], [20, 20], [8, 8], [150, 100], [190, 110], [100, 5]]) { const [dx, dy] = displacement(O, W, H, (i + 0.5) * (W / mw), (j + 0.5) * (H / mh)); const p = px(i, j); expect(((p[0] - 128) / 127) * O.total).toBeCloseTo(dx, 0); expect(((p[1] - 128) / 127) * O.total).toBeCloseTo(dy, 0); expect(Math.abs(((p[0] - 128) / 127) * O.total - dx)).toBeLessThan(O.total / 127 + 1e-6); }
  });
  it('its size follows the quality, and it is never larger than the surface', () => {
    expect(mapSize(300, 100, 'ultra')).toEqual([300, 100]); expect(mapSize(1400, 46, 'ultra')[0]).toBe(640); expect(mapSize(1400, 46, 'performance')[0]).toBe(224); expect(mapSize(20, 20, 'high')).toEqual([20, 20]);
  });
});

describe('weights, presets and quality levels', () => {
  it('thin, medium and thick are one material: the depth rises, the transparency falls, thick glass is the most frosted and holds the colour at the edge back; thin glass is the least frosted but never without frost, because it carries a label', () => {
    const t = weighted(M, 'thin'), m = weighted(M, 'medium'), k = weighted(M, 'thick'); expect(t.frost).toBeLessThan(k.frost); expect(m.frost).toBeLessThan(k.frost); const frosty = { ...M, frost: 0.5 }; expect(weighted(frosty, 'thin').frost).toBeLessThan(frosty.frost); expect(weighted({ ...M, frost: 0 }, 'thin').frost).toBeGreaterThan(0.1); expect(t.depth).toBeLessThan(m.depth); expect(m.depth).toBeLessThan(k.depth); expect(t.transparency).toBeGreaterThan(m.transparency); expect(m.transparency).toBeGreaterThan(k.transparency); expect(k.dispersion).toBeLessThan(m.dispersion); expect(m).toBe(M);
    expect(optics(M, 'thick', W, H, R).frostPx).toBeGreaterThan(optics(M, 'thin', W, H, R).frostPx * 2);
  });
  it('the cinematic preset is the default and has the values asked for; each preset is recognised; anything else is custom; a broken stored material is repaired', () => {
    expect(M).toMatchObject({ light: 0.62, refraction: 0.5, depth: 0.48, dispersion: 0.36, frost: 0.14, splay: 0.42, transparency: 0.86, roundness: 0.6, ior: 1.5 }); for (const k of ['clear', 'crystal', 'frosted', 'cinematic'] as const) expect(presetOf(PRESETS[k].material)).toBe(k); expect(presetOf({ ...M, frost: 0.2 })).toBe('custom');
    expect(PRESETS.clear.material.transparency).toBeGreaterThan(M.transparency); expect(PRESETS.clear.material.frost).toBeLessThan(M.frost); expect(PRESETS.crystal.material.depth).toBeGreaterThan(M.depth); expect(PRESETS.crystal.material.dispersion).toBeGreaterThan(M.dispersion); expect(PRESETS.frosted.material.frost).toBeGreaterThan(0.4); expect(PRESETS.frosted.material.refraction).toBeLessThan(M.refraction);
    expect(sanitize(undefined)).toEqual(M); expect(sanitize({ light: 7, frost: -1, ior: 9, angle: 400, tint: 'red', refraction: NaN } as any)).toMatchObject({ light: 1, frost: 0, ior: 2, angle: 40, tint: '', refraction: 0.5 });
  });
  it('each quality level does less than the one above: colours apart and a sharper rim only at the top, small controls and touch response in the upper two, nothing refracted at the bottom', () => {
    expect(QUALITY_ORDER).toEqual(['ultra', 'high', 'balanced', 'performance', 'compatibility']); for (let i = 0; i + 1 < QUALITY_ORDER.length; i++) { expect(QUALITIES[QUALITY_ORDER[i]].budget).toBeGreaterThan(QUALITIES[QUALITY_ORDER[i + 1]].budget); expect(QUALITIES[QUALITY_ORDER[i]].mapMax).toBeGreaterThan(QUALITIES[QUALITY_ORDER[i + 1]].mapMax); }
    const count = (q: 'ultra' | 'high' | 'balanced' | 'performance') => (filterMarkup('f', O, W, H, 'x', q).match(/<feDisplacementMap/g) ?? []).length; expect([count('ultra'), count('high'), count('balanced'), count('performance')]).toEqual([3, 3, 1, 1]);
    expect(filterMarkup('f', O, W, H, 'x', 'ultra')).toContain('operator="in"'); expect(filterMarkup('f', O, W, H, 'x', 'high')).not.toContain('operator="in"'); expect(QUALITIES.compatibility.budget).toBe(0); expect(QUALITIES.balanced.thin).toBe(false); expect(QUALITIES.high.thin).toBe(true);
    expect(filterMarkup('f', O, W, H, 'x', 'high', 1.2)).toContain(`scale="${+(O.scale * 1.2).toFixed(3)}"`); // (the optics can be driven harder for a moment: a press, a ripple)
  });
});
