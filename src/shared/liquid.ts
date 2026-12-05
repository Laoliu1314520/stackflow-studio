// Liquid Glass, the optical model. Pure arithmetic, no DOM: what a slab of glass with a rounded bezel does to the picture behind it.
//
// A surface is a rounded rectangle. Its body is flat; a bezel of some width runs round it, curved like the edge of a lens. Looking
// straight down, a ray that enters the flat body goes straight through. A ray that enters the bezel meets a tilted surface, bends
// towards the inside (Snell's law), leaves through the flat underside, bends again, and crosses the small gap between the glass and
// what lies behind it. It lands closer to the middle of the surface than where it entered. So at the bezel you see the backdrop from
// further inside: pulled inward, most at the outer edge, not at all where the bezel meets the body.
//
// That shift, for every point of the surface, is the displacement field. It is written into a picture (red = sideways, green = up and
// down, mid-grey = none) that an SVG feDisplacementMap applies to the live backdrop. Red, green and blue light are shifted by slightly
// different amounts (glass bends blue more than red), which gives the thin colour fringe of a real edge.

export const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** Every property is 0..1 unless it says otherwise. All of them reach the rendering: the optics below or the lighting in liquid.css. */
export interface Material {
  /** rim lighting and surface highlights */ light: number;
  /** strength of the optical distortion */ refraction: number;
  /** apparent thickness of the glass */ depth: number;
  /** separation of red, green and blue at the edges */ dispersion: number;
  /** blur of the backdrop in the body */ frost: number;
  /** how far in from the edge the distortion reaches before it has died away */ splay: number;
  /** how much of the backdrop shows through */ transparency: number;
  /** corner curvature relative to the size of the control */ roundness: number;
  /** width of the curved bezel */ bezel: number;
  /** slight enlargement of the backdrop in the body */ magnify: number;
  /** refractive index, a real figure: 1.0 (air, no bending) to 2.0; window glass is about 1.5 */ ior: number;
  /** ambient shadow under the surface */ shadow: number;
  /** brightness of the specular highlight */ specular: number;
  /** direction the light comes from, degrees clockwise from straight above */ angle: number;
  /** tint of the body, '#rrggbb', or '' for the neutral tint of the theme */ tint: string;
  /** stiffness of the springs that move the glass */ spring: number;
  /** how much the glass moves when touched */ motion: number;
}
export type PresetName = 'clear' | 'crystal' | 'frosted' | 'cinematic';
const CINEMATIC: Material = { light: 0.62, refraction: 0.5, depth: 0.48, dispersion: 0.36, frost: 0.14, splay: 0.42, transparency: 0.86, roundness: 0.6, bezel: 0.5, magnify: 0.3, ior: 1.5, shadow: 0.5, specular: 0.55, angle: -35, tint: '', spring: 0.5, motion: 0.6 };
export const PRESETS: Record<PresetName, { label: string; note: string; material: Material }> = {
  clear: { label: 'Clear', note: 'As transparent as it gets: crisp refraction, hardly any frost.', material: { ...CINEMATIC, transparency: 0.96, frost: 0.04, refraction: 0.58, dispersion: 0.3, depth: 0.42, light: 0.55, specular: 0.5, shadow: 0.4 } },
  crystal: { label: 'Crystal', note: 'Thicker glass: detailed edges and a little more colour at them.', material: { ...CINEMATIC, depth: 0.7, bezel: 0.62, refraction: 0.62, dispersion: 0.52, frost: 0.08, light: 0.72, specular: 0.7, transparency: 0.9, splay: 0.5 } },
  frosted: { label: 'Frosted', note: 'A soft backdrop, the easiest to read on, with restrained refraction.', material: { ...CINEMATIC, frost: 0.55, refraction: 0.3, dispersion: 0.16, transparency: 0.72, light: 0.5, specular: 0.4, depth: 0.4 } },
  cinematic: { label: 'Cinematic', note: 'The look this program is designed around: depth, directional light, balanced transparency.', material: CINEMATIC },
};
export const DEFAULT_MATERIAL: Material = CINEMATIC;
/** A stored material brought back into range (settings files are edited, versions change). */
export function sanitize(m: Partial<Material> | undefined): Material {
  const d = DEFAULT_MATERIAL, s = m ?? {}; const n = (k: keyof Material) => (typeof s[k] === 'number' && Number.isFinite(s[k] as number) ? clamp01(s[k] as number) : (d[k] as number));
  return { light: n('light'), refraction: n('refraction'), depth: n('depth'), dispersion: n('dispersion'), frost: n('frost'), splay: n('splay'), transparency: n('transparency'), roundness: n('roundness'), bezel: n('bezel'), magnify: n('magnify'), shadow: n('shadow'), specular: n('specular'), spring: n('spring'), motion: n('motion'),
    ior: typeof s.ior === 'number' && Number.isFinite(s.ior) ? Math.max(1, Math.min(2, s.ior)) : d.ior, angle: typeof s.angle === 'number' && Number.isFinite(s.angle) ? ((((s.angle + 180) % 360) + 360) % 360) - 180 : d.angle, tint: typeof s.tint === 'string' && /^#[0-9a-f]{6}$/i.test(s.tint) ? s.tint : '' };
}
/** Which preset a material is, or 'custom' when it matches none. */
export function presetOf(m: Material): PresetName | 'custom' { for (const k of Object.keys(PRESETS) as PresetName[]) { const p = PRESETS[k].material; if ((Object.keys(p) as (keyof Material)[]).every((f) => (typeof p[f] === 'number' ? Math.abs((p[f] as number) - (m[f] as number)) < 1e-6 : p[f] === m[f]))) return k; } return 'custom'; }

/** Three weights of the one material. Thin: buttons and small controls. Medium: bars, cards, menus. Thick: dialogs, side panels. */
export type Weight = 'thin' | 'medium' | 'thick';
export function weighted(m: Material, w: Weight): Material {
  // (a small control carries a label right over whatever is behind it: less frost than a panel, but never none)
  if (w === 'thin') return { ...m, frost: Math.min(1, m.frost * 0.55 + 0.12), transparency: Math.min(1, m.transparency + 0.05), depth: m.depth * 0.85, dispersion: m.dispersion * 0.9 };
  if (w === 'thick') return { ...m, frost: Math.min(1, m.frost * 2.2 + 0.2), depth: Math.min(1, m.depth * 1.25), dispersion: m.dispersion * 0.6, transparency: Math.max(0, m.transparency - 0.12), refraction: m.refraction * 0.9 };
  return m;
}

/** How much of the full rendering is done. The program picks one from how fast the window is really drawn; it can be set by hand. */
export type Quality = 'ultra' | 'high' | 'balanced' | 'performance' | 'compatibility';
export const QUALITIES: Record<Quality, { label: string; note: string; /** red, green and blue displaced separately */ dispersion: boolean; /** the rim kept sharper than the body */ variableFrost: boolean; /** small controls refract too */ thin: boolean; /** longest side of a displacement picture */ mapMax: number; /** surfaces that refract at one time */ budget: number; /** the optics answer to hover and press */ dynamics: boolean }> = {
  ultra: { label: 'Ultra', note: 'Everything: separate colours, a rim sharper than the body, every control.', dispersion: true, variableFrost: true, thin: true, mapMax: 640, budget: 72, dynamics: true },
  high: { label: 'High', note: 'Full refraction and colour separation on every surface.', dispersion: true, variableFrost: false, thin: true, mapMax: 448, budget: 48, dynamics: true },
  balanced: { label: 'Balanced', note: 'Refraction without colour separation; small controls are lit but do not refract.', dispersion: false, variableFrost: false, thin: false, mapMax: 320, budget: 20, dynamics: false },
  performance: { label: 'Performance', note: 'Refraction on bars, menus and dialogs only.', dispersion: false, variableFrost: false, thin: false, mapMax: 224, budget: 8, dynamics: false },
  compatibility: { label: 'Compatibility', note: 'Ordinary translucent panels. No refraction. For computers that cannot draw the glass smoothly.', dispersion: false, variableFrost: false, thin: false, mapMax: 0, budget: 0, dynamics: false },
};
export const QUALITY_ORDER: Quality[] = ['ultra', 'high', 'balanced', 'performance', 'compatibility'];

/** What the model works out for one surface of a given size: all lengths in CSS pixels. */
export interface Optics {
  /** width of the bezel */ bezel: number; /** corner radius the field is built on */ radius: number;
  /** shift at the outer edge, the largest */ maxDisp: number; /** enlargement of the body, as a shift at its border */ magnify: number; /** largest shift of all, which the picture's 8 bits are spread over */ total: number;
  /** the shift at 0, 1/N, 2/N … of the way across the bezel, from the edge inward */ lut: Float32Array;
  /** `scale` of the displacement filter for green; red is (1 - k) and blue (1 + k) times it */ scale: number; k: number;
  /** blur of the body */ frostPx: number; saturate: number;
}
const N = 48, DEG = Math.PI / 180;
/** How fast the shift may fall across the bezel, in pixels per pixel. At 1 the backdrop would stand still under the edge and beyond it run backwards; the nearer to 1, the more the backdrop is stretched at the very edge, and with it the colour fringe. */
export const FOLD = 0.66;
/**
 * The bezel as a lens. Its height above the edge follows a rounded profile, h(u) = (1 - (1 - u)^p)^(1/p), u running from the edge (0) to
 * the body (1): a quarter circle for p = 2, squarer and steeper at the edge for larger p. For each u: the slope of the surface gives
 * the angle the ray meets it at, Snell's law the angle inside the glass, the same law again the angle below it, and the thickness of
 * glass and of the gap the sideways distance covered. That gives the shape of the falloff; the sliders set its size.
 */
export function optics(material: Material, weight: Weight, w: number, h: number, r: number): Optics {
  const m = weighted(material, weight), minD = Math.max(1, Math.min(w, h));
  const bezel = Math.max(2, Math.min(minD / 2, (8 + 46 * m.depth) * (0.35 + 1.3 * m.bezel)));
  const p = 2 + 3 * (1 - m.splay), T = bezel * (0.45 + 1.3 * m.depth), gap = bezel * (0.25 + 0.9 * m.depth), n = Math.max(1, m.ior);
  const raw = new Float32Array(N + 1); let top = 0;
  for (let i = 0; i <= N; i++) { const u = Math.max(1e-4, i / N), a = 1 - u, hgt = Math.pow(1 - Math.pow(a, p), 1 / p), slope = (T / bezel) * Math.pow(a, p - 1) * Math.pow(Math.max(1e-9, 1 - Math.pow(a, p)), 1 / p - 1);
    const t1 = Math.min(Math.atan(slope), 78 * DEG), t2 = Math.asin(Math.sin(t1) / n), dev = t1 - t2, t3 = Math.asin(Math.min(0.985, n * Math.sin(dev))); raw[i] = T * hgt * Math.tan(dev) + gap * Math.tan(t3); if (raw[i] > top) top = raw[i]; }
  const maxDisp = n <= 1.0001 || top <= 0 || m.refraction <= 0 ? 0 : bezel * 0.66 * (0.08 + 0.92 * m.refraction) * (0.72 + 0.28 * m.depth); // (the whole range of the slider stays below what the bezel can carry without folding)
  const lut = new Float32Array(N + 1); for (let i = 0; i <= N; i++) lut[i] = top > 0 ? (raw[i] / top) * maxDisp : 0; lut[N] = 0;
  // A lens must not fold the picture over itself: the shift may fall by less than one pixel per pixel, or the backdrop would run backwards.
  const step = bezel / N; for (let i = N - 1; i >= 0; i--) lut[i] = Math.min(lut[i], lut[i + 1] + FOLD * step);
  const magnify = m.refraction <= 0 || n <= 1.0001 ? 0 : m.magnify * Math.min(6, 0.035 * minD), total = Math.max(0.01, lut[0] + magnify);
  return { bezel, radius: Math.max(0, Math.min(minD / 2, Math.max(r, bezel * 0.85))), maxDisp: lut[0], magnify, total, lut, scale: 2 * total, k: 0.004 + 0.05 * m.dispersion, frostPx: 0.3 + 14 * Math.pow(m.frost, 1.3), saturate: 1 + 0.2 * (1 - m.frost) };
}
/** The shift of the backdrop at the point (x, y) of a surface w × h: where the picture shown there is taken from, relative to (x, y). Also how far inside the edge the point lies (negative outside). */
export function displacement(o: Optics, w: number, h: number, x: number, y: number): [number, number, number] {
  const hw = w / 2, hh = h / 2, px = x - hw, py = y - hh, rf = o.radius, qx = Math.abs(px) - (hw - rf), qy = Math.abs(py) - (hh - rf), ox = Math.max(qx, 0), oy = Math.max(qy, 0), len = Math.hypot(ox, oy);
  const d = rf - len - Math.min(Math.max(qx, qy), 0); if (d < 0) return [0, 0, d];
  let nx = 0, ny = 0; if (qx > 0 && qy > 0) { nx = (ox / len) * Math.sign(px); ny = (oy / len) * Math.sign(py); } else if (qx > qy) nx = Math.sign(px) || 1; else ny = Math.sign(py) || 1; // outward
  let mag = 0; if (d < o.bezel) { const f = (d / o.bezel) * N, i = Math.min(N - 1, Math.floor(f)), t = f - i; mag = o.lut[i] * (1 - t) + o.lut[i + 1] * t; }
  return [-nx * mag - (px / hw) * o.magnify, -ny * mag - (py / hh) * o.magnify, d];
}
/**
 * The displacement picture, mw × mh pixels for a surface w × h (it is stretched over the surface, so it may be smaller). Red: sideways
 * shift, green: vertical shift, 128 = none, the full range standing for ±total pixels. Blue: where the body is (0 at the rim, 255 in
 * the body), which the filter uses to keep the rim sharper than the body. Outside the rounded shape: no shift.
 */
export function buildMap(o: Optics, w: number, h: number, mw: number, mh: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(mw * mh * 4), sx = w / mw, sy = h / mh;
  for (let j = 0; j < mh; j++) for (let i = 0; i < mw; i++) { const [dx, dy, d] = displacement(o, w, h, (i + 0.5) * sx, (j + 0.5) * sy); const q = (j * mw + i) * 4; const t = clamp01((d - 0.3 * o.bezel) / (0.7 * o.bezel));
    out[q] = 128 + (127 * dx) / o.total; out[q + 1] = 128 + (127 * dy) / o.total; out[q + 2] = d < 0 ? 0 : 255 * t * t * (3 - 2 * t); out[q + 3] = 255; }
  return out;
}
/** The size of the displacement picture for a surface: one pixel per pixel up to the quality's limit, never more than the surface. */
export function mapSize(w: number, h: number, q: Quality): [number, number] { const lim = QUALITIES[q].mapMax, f = Math.min(1, lim / Math.max(w, h)); return [Math.max(4, Math.round(w * f)), Math.max(4, Math.round(h * f))]; }

/**
 * The SVG filter that renders one surface, as markup. In order: the displacement picture; the backdrop shifted by it, three times with
 * slightly different strength, each time keeping one of red, green and blue; the three added back together; half a pixel of blur
 * against stair-steps; the frost, in the body only where the quality allows; a touch more colour.
 */
export function filterMarkup(id: string, o: Optics, w: number, h: number, href: string, q: Quality, gain = 1): string {
  const Q = QUALITIES[q], f = (v: number) => +v.toFixed(3), s = o.scale * gain, disp = (scale: number, res: string) => `<feDisplacementMap in="SourceGraphic" in2="map" scale="${f(scale)}" xChannelSelector="R" yChannelSelector="G" result="${res}"/>`;
  const only = (src: string, ch: number, res: string) => `<feColorMatrix in="${src}" type="matrix" values="${ch === 0 ? 1 : 0} 0 0 0 0  0 ${ch === 1 ? 1 : 0} 0 0 0  0 0 ${ch === 2 ? 1 : 0} 0 0  0 0 0 1 0" result="${res}"/>`;
  const bent = Q.dispersion ? disp(s * (1 - o.k), 'dr') + only('dr', 0, 'r') + disp(s, 'dg') + only('dg', 1, 'g') + disp(s * (1 + o.k), 'db') + only('db', 2, 'b') + '<feComposite in="r" in2="g" operator="arithmetic" k2="1" k3="1" result="rg"/><feComposite in="rg" in2="b" operator="arithmetic" k2="1" k3="1" result="bent"/>' : disp(s, 'bent');
  const frost = Q.variableFrost ? `<feGaussianBlur in="bent" stdDeviation="0.5" result="rim"/><feGaussianBlur in="bent" stdDeviation="${f(o.frostPx)}" result="soft"/><feColorMatrix in="map" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 1 0 0" result="body"/><feComposite in="soft" in2="body" operator="in" result="softBody"/><feMerge result="frosted"><feMergeNode in="rim"/><feMergeNode in="softBody"/></feMerge>` : `<feGaussianBlur in="bent" stdDeviation="${f(Math.max(0.5, o.frostPx * 0.85))}" result="frosted"/>`;
  return `<filter id="${id}" x="0" y="0" width="${f(w)}" height="${f(h)}" filterUnits="userSpaceOnUse" primitiveUnits="userSpaceOnUse" color-interpolation-filters="sRGB"><feImage href="${href}" x="0" y="0" width="${f(w)}" height="${f(h)}" preserveAspectRatio="none" result="map"/>${bent}${frost}<feColorMatrix in="frosted" type="saturate" values="${f(o.saturate)}"/></filter>`;
}

/** The part of the material that is light rather than optics, as CSS variables for liquid.css. */
export function materialVars(m: Material, dark: boolean): Record<string, string> {
  const f = (v: number) => String(+v.toFixed(4)); const hex = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(m.tint); const mix = (base: number[]) => (hex ? [1, 2, 3].map((i, k) => Math.round(base[k] * 0.35 + parseInt(hex[i], 16) * 0.65)) : base).join(' '); const lightBase = [255, 255, 255], darkBase = [44, 48, 58], overDark = [30, 34, 44];
  return { '--lg-light': f(m.light), '--lg-spec': f(m.specular), '--lg-disp': f(m.dispersion), '--lg-depth': f(m.depth), '--lg-shadow': f(m.shadow), '--lg-angle': `${f(m.angle)}deg`, '--lg-veil': f(0.03 + 0.85 * (1 - m.transparency)), '--lg-tint': mix(dark ? darkBase : lightBase), /* (the same tint for surfaces that declare a bright or a dark backdrop of their own) */ '--lg-tint-l': mix(lightBase), '--lg-tint-d': mix(overDark), '--lg-frost': `${f(0.3 + 14 * Math.pow(m.frost, 1.3))}px`,
    '--lg-round': f(0.55 + 0.75 * m.roundness), '--lg-press': f(1 - (0.02 + 0.02 * m.motion)), '--lg-lift': `${f(-1.5 * m.motion)}px`, '--lg-t': `${Math.round(430 - 230 * m.spring)}ms`, '--lg-motion': f(m.motion) };
}
/** The spring the glass moves on, for the animation library: stiffer and quicker as `spring` rises, a slight overshoot on release. */
export function springOf(m: Material): { type: 'spring'; stiffness: number; damping: number; mass: number } { const stiffness = 260 + 520 * m.spring; return { type: 'spring', stiffness, damping: 2 * Math.sqrt(stiffness * 0.7) * 0.86, mass: 0.7 }; }
