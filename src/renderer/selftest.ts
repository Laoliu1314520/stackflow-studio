// Checks on this computer's graphics driver that the viewer shows what export writes: test colours go through the viewer's shader
// and through the export maths, and the two results are compared.
import { ADJUST_GLSL, adjustParams, applyAdjust } from '../shared/adjust';
import { defaultAdjustments, type Adjustments } from '../shared/types';

export interface ColourCheck { ok: boolean; maxDiff: number; cases: number; renderer: string }

export function adjustSelfTest(): ColourCheck {
  const N = 256; const cv = document.createElement('canvas'); cv.width = N; cv.height = 1; const gl = cv.getContext('webgl2', { premultipliedAlpha: false, antialias: false }); if (!gl) throw new Error('WebGL 2 is not available');
  const sh = (type: number, src: string) => { const s = gl.createShader(type)!; gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader failed'); return s; };
  const prog = gl.createProgram()!; gl.attachShader(prog, sh(gl.VERTEX_SHADER, '#version 300 es\nin vec2 aPos; out vec2 vUv; void main(){ vUv = aPos * 0.5 + 0.5; gl_Position = vec4(aPos, 0.0, 1.0); }'));
  gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, `#version 300 es\nprecision highp float; in vec2 vUv; uniform sampler2D uTex; out vec4 o;\n${ADJUST_GLSL}\nvoid main(){ o = vec4(sfAdjust(texture(uTex, vUv).rgb), 1.0); }`));
  gl.linkProgram(prog); if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) ?? 'link failed'); gl.useProgram(prog);
  const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW); const loc = gl.getAttribLocation(prog, 'aPos'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  // Test colours: a grey ramp that runs past white, then colours of every hue at several strengths. Values that a half-float texture holds exactly enough.
  const src = new Float32Array(N * 4); let seed = 12345; const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  for (let i = 0; i < N; i++) { let r: number, g: number, b: number; if (i < 96) { r = g = b = (i / 95) ** 2.2 * 1.15; } else { const base = rnd() ** 2 * 0.9, spread = rnd(); r = base * (1 - spread * rnd()); g = base * (1 - spread * rnd()); b = base * (1 - spread * rnd()); }
    src[i * 4] = Math.fround(r); src[i * 4 + 1] = Math.fround(g); src[i * 4 + 2] = Math.fround(b); src[i * 4 + 3] = 1; }
  const half = new Uint16Array(N * 4); const f32 = new Float32Array(1), u32 = new Uint32Array(f32.buffer);
  const toHalf = (v: number) => { f32[0] = v; const x = u32[0]; const e = (x >>> 23) & 0xff; if (e < 103) return 0; if (e > 142) return 0x7c00; if (e < 113) { const m = (x & 0x7fffff) | 0x800000; const sft = 126 - e; return (m >> sft) + ((m >> (sft - 1)) & 1); } return ((e - 112) << 10) + ((x & 0x7fffff) >> 13) + ((x >> 12) & 1); };
  const fromHalf = (h: number) => { const e = (h >> 10) & 0x1f, m = h & 0x3ff; return e === 0 ? m * 2 ** -24 : (1 + m / 1024) * 2 ** (e - 15); };
  for (let i = 0; i < N * 4; i++) { half[i] = toHalf(src[i]); src[i] = fromHalf(half[i]); } // compare against exactly what the texture holds
  const tex = gl.createTexture(); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, N, 1, 0, gl.RGBA, gl.HALF_FLOAT, half);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.uniform1i(gl.getUniformLocation(prog, 'uTex'), 0); gl.viewport(0, 0, N, 1);
  const d = defaultAdjustments(); const sets: Adjustments[] = [d, { ...d, midtones: 0.6 }, { ...d, midtones: -0.8, fade: 0.7 }, { ...d, hue: 75 }, { ...d, hue: -140, gradeShadowHue: 220, gradeShadowAmount: 0.8, gradeHighlightHue: 40, gradeHighlightAmount: 0.6 }, { ...d, shadows: 1 }, { ...d, shadows: -1 }, { ...d, highlights: 1 }, { ...d, highlights: -1 }, { ...d, vibrance: 1 }, { ...d, vibrance: -1 }, { ...d, saturation: 1.6, vibrance: 0.5 },
    { ...d, exposure: 0.7, contrast: 0.35, blacks: 0.01, whites: 0.9, stretch: 0.3, saturation: 1.2, temperature: 0.25, tint: -0.15, highlights: -0.6, shadows: 0.5, vibrance: 0.4 }, { ...d, exposure: -1, contrast: -0.4, stretch: 0.6, highlights: 0.8, shadows: -0.7, vibrance: -0.5 }];
  const px = new Uint8Array(N * 4), out = [0, 0, 0]; let maxDiff = 0;
  for (const a of sets) { const p = adjustParams(a); const u = (n: string) => gl.getUniformLocation(prog, n);
    gl.uniform3f(u('uGain'), p.gain[0], p.gain[1], p.gain[2]); gl.uniform1f(u('uBlack'), p.black); gl.uniform1f(u('uRange'), p.range); gl.uniform1f(u('uMtf'), p.mtf); gl.uniform1f(u('uContrast'), p.contrast); gl.uniform1f(u('uSaturation'), p.saturation); gl.uniform1f(u('uShadows'), p.shadows); gl.uniform1f(u('uHighlights'), p.highlights); gl.uniform1f(u('uVibrance'), p.vibrance); gl.uniform1f(u('uGamma'), p.gamma); gl.uniform1f(u('uFade'), p.fade); gl.uniform2f(u('uHue'), p.hue[0], p.hue[1]); gl.uniform3f(u('uGradeS'), p.gradeS[0], p.gradeS[1], p.gradeS[2]); gl.uniform3f(u('uGradeH'), p.gradeH[0], p.gradeH[1], p.gradeH[2]);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); gl.readPixels(0, 0, N, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    for (let i = 0; i < N; i++) { applyAdjust(src[i * 4], src[i * 4 + 1], src[i * 4 + 2], p, out); for (let c = 0; c < 3; c++) maxDiff = Math.max(maxDiff, Math.abs(px[i * 4 + c] - out[c] * 255)); } }
  const info = gl.getExtension('WEBGL_debug_renderer_info'); const renderer = String(info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return { ok: maxDiff <= 1.5, maxDiff: Math.round(maxDiff * 100) / 100, cases: N * sets.length, renderer };
}
