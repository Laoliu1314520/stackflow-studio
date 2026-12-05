// Tone and colour adjustments. One definition, used three ways: the viewer shader (GLSL below),
// the histogram (TypeScript in the UI) and export (TypeScript in the engine).
import type { Adjustments } from './types';

export interface AdjustParams { gain: [number, number, number]; black: number; range: number; mtf: number; contrast: number; saturation: number; shadows: number; highlights: number; vibrance: number; /** exponent for the middle tones (1 = none) */ gamma: number; fade: number; /** cosine and sine of the hue turn */ hue: [number, number]; /** colour offsets for the dark and the bright tones (each sums to zero) */ gradeS: [number, number, number]; gradeH: [number, number, number] }

/** Midtone transfer function: m = 0.5 is the identity, smaller m lifts the midtones. */
export const mtf = (x: number, m: number): number => (x <= 0 ? 0 : x >= 1 ? 1 : ((m - 1) * x) / ((2 * m - 1) * x - m));
export const stretchToMtf = (s: number): number => 0.5 * Math.pow(0.004, Math.max(0, Math.min(1, s)));
export const mtfToStretch = (m: number): number => Math.max(0, Math.min(1, Math.log(m / 0.5) / Math.log(0.004)));

export function adjustParams(a: Adjustments): AdjustParams {
  const ev = Math.pow(2, a.exposure);
  const gain: [number, number, number] = [ev * (1 + a.temperature * 0.35), ev * (1 - a.tint * 0.25), ev * (1 - a.temperature * 0.35)];
  const black = a.blacks, range = Math.max(1e-4, a.whites - a.blacks);
  // Shadows and highlights are stored as the largest shift (in display units) of the tone they act on most. The amplitude is smaller in the
  // direction that pushes tones towards the nearest end of the range, and small enough that lifting the shadows and pulling down the
  // highlights together still leaves an increasing curve (slope 0.15 at the middle): nothing is clipped and no tones swap order.
  const sh = clamp1(a.shadows ?? 0), hl = clamp1(a.highlights ?? 0);
  const rad = (deg: number) => (deg * Math.PI) / 180; const tintOf = (hueDeg: number | undefined, amount: number | undefined): [number, number, number] => { const k = 0.14 * Math.max(0, Math.min(1, amount ?? 0)), h = rad(hueDeg ?? 0); return [k * Math.cos(h), k * Math.cos(h - rad(120)), k * Math.cos(h + rad(120))]; };
  const hr = rad(Math.max(-180, Math.min(180, a.hue ?? 0)));
  return { gain, black, range, mtf: stretchToMtf(a.stretch), contrast: a.contrast, saturation: a.saturation, shadows: sh * (sh > 0 ? 0.18 : 0.095), highlights: hl * (hl < 0 ? 0.18 : 0.095), vibrance: clamp1(a.vibrance ?? 0),
    gamma: Math.pow(2, -clamp1(a.midtones ?? 0)), fade: 0.22 * Math.max(0, Math.min(1, a.fade ?? 0)), hue: [Math.cos(hr), Math.sin(hr)], gradeS: tintOf(a.gradeShadowHue, a.gradeShadowAmount), gradeH: tintOf(a.gradeHighlightHue, a.gradeHighlightAmount) };
}

const clamp1 = (v: number): number => (Number.isFinite(v) ? Math.max(-1, Math.min(1, v)) : 0);
/** Bump that is 0 at both ends and 1 at a quarter of the range: where the dark tones live. Mirrored, it selects the bright tones. */
export const toneBump = (v: number): number => (v <= 0 || v >= 1 ? 0 : (v * (1 - v) * (1 - v) * (1 - v)) / 0.10546875);
/** Display-referred lightness after the shadows and highlights shifts. Increasing in v, with 0 and 1 fixed. */
export const toneShift = (v: number, shadows: number, highlights: number): number => v + shadows * toneBump(v) + highlights * toneBump(1 - v);
const oetf = (v: number): number => (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);
const curve = (v: number, c: number): number => {
  if (c === 0) return v;
  const p = c > 0 ? 1 + c * 1.5 : 1 / (1 - c * 1.5);
  return v < 0.5 ? 0.5 * Math.pow(2 * v, p) : 1 - 0.5 * Math.pow(2 * (1 - v), p);
};

/** Linear RGB in, display-referred sRGB (0..1) out. */
export function applyAdjust(r: number, g: number, b: number, p: AdjustParams, out: Float32Array | number[], o = 0): void {
  let v0 = mtf((r * p.gain[0] - p.black) / p.range, p.mtf), v1 = mtf((g * p.gain[1] - p.black) / p.range, p.mtf), v2 = mtf((b * p.gain[2] - p.black) / p.range, p.mtf);
  v0 = curve(oetf(v0), p.contrast); v1 = curve(oetf(v1), p.contrast); v2 = curve(oetf(v2), p.contrast);
  if (p.shadows !== 0 || p.highlights !== 0) { // the same lightness shift on the three channels keeps the colour differences
    const l = Math.min(1, Math.max(0, 0.2126 * v0 + 0.7152 * v1 + 0.0722 * v2)); const d = toneShift(l, p.shadows, p.highlights) - l; v0 += d; v1 += d; v2 += d;
  }
  if (p.saturation !== 1 || p.vibrance !== 0) {
    const l = 0.2126 * v0 + 0.7152 * v1 + 0.0722 * v2; const sat = Math.min(1, Math.max(0, Math.max(v0, v1, v2) - Math.min(v0, v1, v2))); const k = p.saturation * (1 + p.vibrance * (1 - sat));
    v0 = l + (v0 - l) * k; v1 = l + (v1 - l) * k; v2 = l + (v2 - l) * k;
  }
  if (p.hue[1] !== 0 || p.hue[0] !== 1) { // turn the colour part (what differs from grey) around the grey axis
    const m = (v0 + v1 + v2) / 3, d0 = v0 - m, d1 = v1 - m, d2 = v2 - m, k = p.hue[1] / Math.sqrt(3); v0 = m + d0 * p.hue[0] + (d2 - d1) * k; v1 = m + d1 * p.hue[0] + (d0 - d2) * k; v2 = m + d2 * p.hue[0] + (d1 - d0) * k;
  }
  if (p.gradeS[0] !== 0 || p.gradeS[1] !== 0 || p.gradeH[0] !== 0 || p.gradeH[1] !== 0) { // a colour into the dark tones, another into the bright ones
    const l = Math.min(1, Math.max(0, 0.2126 * v0 + 0.7152 * v1 + 0.0722 * v2)); const ws = (1 - l) * (1 - l), wh = l * l; v0 += ws * p.gradeS[0] + wh * p.gradeH[0]; v1 += ws * p.gradeS[1] + wh * p.gradeH[1]; v2 += ws * p.gradeS[2] + wh * p.gradeH[2];
  }
  v0 = v0 < 0 ? 0 : v0 > 1 ? 1 : v0; v1 = v1 < 0 ? 0 : v1 > 1 ? 1 : v1; v2 = v2 < 0 ? 0 : v2 > 1 ? 1 : v2;
  if (p.gamma !== 1) { v0 = Math.pow(v0, p.gamma); v1 = Math.pow(v1, p.gamma); v2 = Math.pow(v2, p.gamma); }
  if (p.fade !== 0) { v0 = p.fade + v0 * (1 - p.fade); v1 = p.fade + v1 * (1 - p.fade); v2 = p.fade + v2 * (1 - p.fade); }
  out[o] = v0; out[o + 1] = v1; out[o + 2] = v2;
}

/** The same maths as applyAdjust for the WebGL viewer. */
export const ADJUST_GLSL = `
uniform vec3 uGain; uniform float uBlack; uniform float uRange; uniform float uMtf; uniform float uContrast; uniform float uSaturation; uniform float uShadows; uniform float uHighlights; uniform float uVibrance; uniform float uGamma; uniform float uFade; uniform vec2 uHue; uniform vec3 uGradeS; uniform vec3 uGradeH;
float sfBump(float v){ return (v <= 0.0 || v >= 1.0) ? 0.0 : (v * (1.0 - v) * (1.0 - v) * (1.0 - v)) / 0.10546875; }
float sfMtf(float x){ x = clamp(x, 0.0, 1.0); return x <= 0.0 ? 0.0 : (x >= 1.0 ? 1.0 : ((uMtf - 1.0) * x) / ((2.0 * uMtf - 1.0) * x - uMtf)); }
float sfOetf(float v){ return v <= 0.0031308 ? v * 12.92 : 1.055 * pow(v, 1.0 / 2.4) - 0.055; }
float sfCurve(float v){
  if (uContrast == 0.0) return v;
  float p = uContrast > 0.0 ? 1.0 + uContrast * 1.5 : 1.0 / (1.0 - uContrast * 1.5);
  return v < 0.5 ? 0.5 * pow(2.0 * v, p) : 1.0 - 0.5 * pow(2.0 * (1.0 - v), p);
}
vec3 sfAdjust(vec3 c){
  vec3 v = (c * uGain - uBlack) / uRange;
  v = vec3(sfCurve(sfOetf(sfMtf(v.r))), sfCurve(sfOetf(sfMtf(v.g))), sfCurve(sfOetf(sfMtf(v.b))));
  float t = clamp(dot(v, vec3(0.2126, 0.7152, 0.0722)), 0.0, 1.0);
  v += vec3(uShadows * sfBump(t) + uHighlights * sfBump(1.0 - t));
  float l = dot(v, vec3(0.2126, 0.7152, 0.0722));
  float sat = clamp(max(v.r, max(v.g, v.b)) - min(v.r, min(v.g, v.b)), 0.0, 1.0);
  v = vec3(l) + (v - vec3(l)) * (uSaturation * (1.0 + uVibrance * (1.0 - sat)));
  float m = (v.r + v.g + v.b) / 3.0; vec3 d = v - vec3(m); v = vec3(m) + d * uHue.x + vec3(d.b - d.g, d.r - d.b, d.g - d.r) * (uHue.y / sqrt(3.0));
  float g = clamp(dot(v, vec3(0.2126, 0.7152, 0.0722)), 0.0, 1.0); v += (1.0 - g) * (1.0 - g) * uGradeS + g * g * uGradeH;
  v = pow(clamp(v, 0.0, 1.0), vec3(uGamma));
  return vec3(uFade) + v * (1.0 - uFade);
}`;

/**
 * Screen-transfer-function style automatic stretch for linear data: clip the shadows just below the
 * sky background and lift the background to a comfortable display level.
 */
export function autoStretch(median: number[], mad: number[]): Pick<Adjustments, 'blacks' | 'whites' | 'stretch'> {
  const n = median.length; let med = 0, sig = 0; for (let i = 0; i < n; i++) { med += median[i] / n; sig += (mad[i] * 1.4826) / n; }
  const blacks = Math.max(0, Math.min(0.5, med - 2.8 * sig)); const x = Math.max(1e-6, Math.min(1, med - blacks));
  const t = 0.08; // target linear background level (about 0.31 after sRGB encoding)
  if (x >= t) return { blacks, whites: 1, stretch: 0 };
  const m = (x * (t - 1)) / (2 * x * t - t - x);
  return { blacks: Math.round(blacks * 1e5) / 1e5, whites: 1, stretch: Math.round(mtfToStretch(Math.max(0.002, Math.min(0.5, m))) * 1000) / 1000 };
}
