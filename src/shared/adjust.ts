// Tone and colour adjustments. One definition, used three ways: the viewer shader (GLSL below),
// the histogram (TypeScript in the UI) and export (TypeScript in the engine).
import type { Adjustments } from './types';

export interface AdjustParams { gain: [number, number, number]; black: number; range: number; mtf: number; contrast: number; saturation: number }

/** Midtone transfer function: m = 0.5 is the identity, smaller m lifts the midtones. */
export const mtf = (x: number, m: number): number => (x <= 0 ? 0 : x >= 1 ? 1 : ((m - 1) * x) / ((2 * m - 1) * x - m));
export const stretchToMtf = (s: number): number => 0.5 * Math.pow(0.004, Math.max(0, Math.min(1, s)));
export const mtfToStretch = (m: number): number => Math.max(0, Math.min(1, Math.log(m / 0.5) / Math.log(0.004)));

export function adjustParams(a: Adjustments): AdjustParams {
  const ev = Math.pow(2, a.exposure);
  const gain: [number, number, number] = [ev * (1 + a.temperature * 0.35), ev * (1 - a.tint * 0.25), ev * (1 - a.temperature * 0.35)];
  const black = a.blacks, range = Math.max(1e-4, a.whites - a.blacks);
  return { gain, black, range, mtf: stretchToMtf(a.stretch), contrast: a.contrast, saturation: a.saturation };
}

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
  if (p.saturation !== 1) {
    const l = 0.2126 * v0 + 0.7152 * v1 + 0.0722 * v2;
    v0 = l + (v0 - l) * p.saturation; v1 = l + (v1 - l) * p.saturation; v2 = l + (v2 - l) * p.saturation;
  }
  out[o] = v0 < 0 ? 0 : v0 > 1 ? 1 : v0; out[o + 1] = v1 < 0 ? 0 : v1 > 1 ? 1 : v1; out[o + 2] = v2 < 0 ? 0 : v2 > 1 ? 1 : v2;
}

/** The same maths as applyAdjust for the WebGL viewer. */
export const ADJUST_GLSL = `
uniform vec3 uGain; uniform float uBlack; uniform float uRange; uniform float uMtf; uniform float uContrast; uniform float uSaturation;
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
  float l = dot(v, vec3(0.2126, 0.7152, 0.0722));
  return clamp(vec3(l) + (v - vec3(l)) * uSaturation, 0.0, 1.0);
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
