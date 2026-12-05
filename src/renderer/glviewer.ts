// Tile-based WebGL2 image viewer. Tiles are 16-bit float, linear light; tone adjustments run in the shader,
// so sliders update at display rate without touching the pixel data. Coarse levels show first and are
// replaced by sharper tiles as they arrive (progressive full-resolution loading).
import { ADJUST_GLSL, type AdjustParams } from '../shared/adjust';
import type { ViewInfo } from '../shared/types';

export interface Source { key: string; path?: string; info: ViewInfo }
export interface ViewState { scale: number; x: number; y: number; fit: boolean }
type TileData = { width: number; height: number; data: ArrayBuffer };
interface Tile { tex: WebGLTexture; w: number; h: number; used: number }

const VS = `#version 300 es
in vec2 aPos; uniform vec4 uRect; uniform vec3 uView; uniform vec2 uSize; out vec2 vUv;
void main(){ vec2 img = mix(uRect.xy, uRect.zw, aPos); vUv = aPos; vec2 css = img * uView.x + uView.yz; vec2 c = css / uSize * 2.0 - 1.0; gl_Position = vec4(c.x, -c.y, 0.0, 1.0); }`;
const FS = `#version 300 es
precision highp float; in vec2 vUv; uniform sampler2D uTex; out vec4 o;
${ADJUST_GLSL}
void main(){ o = vec4(sfAdjust(texture(uTex, vUv).rgb), 1.0); }`;

export class GLViewer {
  private gl!: WebGL2RenderingContext; private prog!: WebGLProgram; private loc: Record<string, WebGLUniformLocation | null> = {}; private vao!: WebGLVertexArrayObject;
  private tiles = new Map<string, Tile>(); private loading = new Set<string>(); private failed = new Set<string>(); private queue: { key: string; run: () => Promise<void>; prio: number }[] = []; private active = 0;
  private after: Source | null = null; private before: Source | null = null; private split: number | null = null; private adjust: AdjustParams | null = null;
  private cur: ViewState = { scale: 1, x: 0, y: 0, fit: true }; private tgt: ViewState = { scale: 1, x: 0, y: 0, fit: true };
  private raf = 0; private last = 0; private frame = 0; private cssW = 1; private cssH = 1; private dpr = 1; private dead = false; private surround: [number, number, number] = [0.85, 0.86, 0.89];
  onView: (v: ViewState) => void = () => {}; onDraw: () => void = () => {}; onError: (m: string) => void = () => {};
  gpuName = '';

  constructor(private canvas: HTMLCanvasElement, private fetchTile: (src: string, level: number, tx: number, ty: number, path?: string) => Promise<TileData>) {
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); cancelAnimationFrame(this.raf); this.raf = 0; });
    canvas.addEventListener('webglcontextrestored', () => { this.tiles.clear(); this.loading.clear(); this.init(); this.invalidate(); });
    this.init();
  }

  private init(): void {
    const gl = this.canvas.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'high-performance' }); if (!gl) throw new Error('WebGL 2 is not available, so the image viewer cannot start');
    this.gl = gl; const mk = (type: number, src: string) => { const s = gl.createShader(type)!; gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error('Viewer shader: ' + gl.getShaderInfoLog(s)); return s; };
    const p = gl.createProgram()!; gl.attachShader(p, mk(gl.VERTEX_SHADER, VS)); gl.attachShader(p, mk(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('Viewer program: ' + gl.getProgramInfoLog(p));
    this.prog = p; for (const n of ['uRect', 'uView', 'uSize', 'uTex', 'uGain', 'uBlack', 'uRange', 'uMtf', 'uContrast', 'uSaturation', 'uShadows', 'uHighlights', 'uVibrance', 'uGamma', 'uFade', 'uHue', 'uGradeS', 'uGradeH']) this.loc[n] = gl.getUniformLocation(p, n);
    this.vao = gl.createVertexArray()!; gl.bindVertexArray(this.vao); const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    const a = gl.getAttribLocation(p, 'aPos'); gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
    const dbg = gl.getExtension('WEBGL_debug_renderer_info'); this.gpuName = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : String(gl.getParameter(gl.RENDERER));
  }

  destroy(): void { this.dead = true; cancelAnimationFrame(this.raf); this.queue = []; for (const t of this.tiles.values()) this.gl.deleteTexture(t.tex); this.tiles.clear(); }
  setSurround(rgb: [number, number, number]): void { this.surround = rgb; this.invalidate(); }
  setAdjust(p: AdjustParams): void { this.adjust = p; this.invalidate(); }
  setSplit(f: number | null): void { this.split = f; this.invalidate(); }
  get view(): ViewState { return this.cur; }
  get image(): ViewInfo | null { return this.after?.info ?? null; }

  setSources(after: Source | null, before: Source | null, keepView = false): void {
    const changedSize = !this.after || !after || this.after.info.width !== after.info.width || this.after.info.height !== after.info.height;
    this.after = after; this.before = before; this.failed.clear(); this.prune();
    if (after && (changedSize || !keepView)) { this.tgt.fit = true; this.applyFit(true); }
    this.invalidate();
  }

  resize(): void {
    // layout size, not the bounding rect: the workspace is scaled while it animates in from a Home card
    const dpr = window.devicePixelRatio || 1; this.cssW = Math.max(1, this.canvas.clientWidth); this.cssH = Math.max(1, this.canvas.clientHeight); this.dpr = dpr;
    const w = Math.round(this.cssW * dpr), h = Math.round(this.cssH * dpr); if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; }
    if (this.tgt.fit) this.applyFit(true); this.draw();
  }

  /** Space kept free around a fitted image; the bottom inset keeps the photograph clear of the floating toolbar. */
  insets = { top: 20, right: 20, bottom: 68, left: 20 };
  private fitScale(): number { const i = this.image, n = this.insets; return i ? Math.max(1e-4, Math.min((this.cssW - n.left - n.right) / i.width, (this.cssH - n.top - n.bottom) / i.height)) : 1; }
  private applyFit(snap: boolean): void { const i = this.image, n = this.insets; if (!i) return; const s = this.fitScale(); this.tgt = { scale: s, x: n.left + (this.cssW - n.left - n.right - i.width * s) / 2, y: n.top + (this.cssH - n.top - n.bottom - i.height * s) / 2, fit: true }; if (snap) this.cur = { ...this.tgt }; this.invalidate(); }
  fit(): void { this.applyFit(false); }
  /** Zooms to an absolute scale (CSS px per image px) keeping the given screen point fixed. */
  zoomTo(scale: number, cx = this.cssW / 2, cy = this.cssH / 2): void {
    const i = this.image; if (!i) return; const min = Math.min(this.fitScale() * 0.5, 0.05), s = Math.max(min, Math.min(32, scale)); const ix = (cx - this.tgt.x) / this.tgt.scale, iy = (cy - this.tgt.y) / this.tgt.scale;
    this.tgt = { scale: s, x: cx - ix * s, y: cy - iy * s, fit: false }; this.clamp(); this.invalidate();
  }
  zoomBy(f: number, cx?: number, cy?: number): void { this.zoomTo(this.tgt.scale * f, cx, cy); }
  panBy(dx: number, dy: number): void { this.tgt = { ...this.tgt, x: this.tgt.x + dx, y: this.tgt.y + dy, fit: false }; this.clamp(); this.cur.x = this.tgt.x; this.cur.y = this.tgt.y; this.invalidate(); }
  private clamp(): void { const i = this.image; if (!i) return; const w = i.width * this.tgt.scale, h = i.height * this.tgt.scale; const m = 80;
    this.tgt.x = w <= this.cssW ? Math.max(Math.min(this.tgt.x, this.cssW - m), m - w) : Math.max(Math.min(this.tgt.x, this.cssW - m), m - w); this.tgt.y = Math.max(Math.min(this.tgt.y, this.cssH - m), m - h); }
  toImage(sx: number, sy: number): [number, number] { return [(sx - this.cur.x) / this.cur.scale, (sy - this.cur.y) / this.cur.scale]; }
  toScreen(ix: number, iy: number): [number, number] { return [ix * this.cur.scale + this.cur.x, iy * this.cur.scale + this.cur.y]; }

  invalidate(): void { if (!this.raf && !this.dead) this.raf = requestAnimationFrame((t) => this.tick(t)); }
  private tick(t: number): void {
    this.raf = 0; const dt = Math.min(64, this.last ? t - this.last : 16); this.last = t; const k = 1 - Math.exp(-dt / 55); let moving = false;
    for (const key of ['scale', 'x', 'y'] as const) { const d = this.tgt[key] - this.cur[key]; if (Math.abs(d) > (key === 'scale' ? this.tgt.scale * 1e-4 : 0.05)) { this.cur[key] += d * k; moving = true; } else this.cur[key] = this.tgt[key]; }
    this.cur.fit = this.tgt.fit; this.draw(); this.onView(this.cur);
    if (moving) this.invalidate(); else this.last = 0;
  }

  private key(s: Source, l: number, tx: number, ty: number): string { return `${s.key}|${s.info.version}|${l}|${tx}|${ty}`; }
  private prune(): void {
    const live = new Set([this.after, this.before].filter(Boolean).map((s) => `${s!.key}|${s!.info.version}|`));
    for (const [k, t] of this.tiles) { if (![...live].some((p) => k.startsWith(p))) { this.gl.deleteTexture(t.tex); this.tiles.delete(k); } }
    this.queue = this.queue.filter((q) => [...live].some((p) => q.key.startsWith(p)));
    if (this.tiles.size > 220) { const old = [...this.tiles.entries()].sort((a, b) => a[1].used - b[1].used).slice(0, this.tiles.size - 180); for (const [k, t] of old) { this.gl.deleteTexture(t.tex); this.tiles.delete(k); } }
  }
  private request(s: Source, l: number, tx: number, ty: number, prio: number): void {
    const key = this.key(s, l, tx, ty); if (this.tiles.has(key) || this.loading.has(key) || this.failed.has(key)) return; this.loading.add(key);
    this.queue.push({ key, prio, run: async () => {
      try { const d = await this.fetchTile(s.key, l, tx, ty, s.path); if (this.dead || !this.loading.has(key)) return; const gl = this.gl; const tex = gl.createTexture()!; gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, d.width, d.height, 0, gl.RGBA, gl.HALF_FLOAT, new Uint16Array(d.data));
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        this.tiles.set(key, { tex, w: d.width, h: d.height, used: this.frame }); this.invalidate();
      } catch (e: any) { this.failed.add(key); this.onError(e?.message ?? String(e)); } finally { this.loading.delete(key); } } });
    this.pump();
  }
  private pump(): void { while (this.active < 4 && this.queue.length) { this.queue.sort((a, b) => a.prio - b.prio); const q = this.queue.shift()!; this.active++; void q.run().finally(() => { this.active--; this.pump(); }); } }

  private drawSource(s: Source, x0: number, x1: number): void {
    const gl = this.gl; const { info } = s; const v = this.cur; const T = info.tile; const px = v.scale * this.dpr; // device px per image px
    const want = Math.max(0, Math.min(info.levels - 1, Math.floor(Math.log2(1 / Math.max(px, 1e-6)) + 0.35)));
    gl.enable(gl.SCISSOR_TEST); gl.scissor(Math.round(x0 * this.dpr), 0, Math.max(0, Math.round((x1 - x0) * this.dpr)), this.canvas.height);
    const drawLevel = (l: number, load: boolean): void => {
      const f = 2 ** l; const lw = Math.max(1, Math.floor(info.width / f)), lh = Math.max(1, Math.floor(info.height / f)); // matches the engine's box-binned levels
      const vx0 = Math.max(0, (x0 - v.x) / v.scale), vx1 = Math.min(info.width, (x1 - v.x) / v.scale), vy0 = Math.max(0, -v.y / v.scale), vy1 = Math.min(info.height, (this.cssH - v.y) / v.scale); if (vx1 <= vx0 || vy1 <= vy0) return;
      const tx0 = Math.floor(vx0 / f / T), tx1 = Math.min(Math.ceil(lw / T) - 1, Math.floor(vx1 / f / T)), ty0 = Math.floor(vy0 / f / T), ty1 = Math.min(Math.ceil(lh / T) - 1, Math.floor(vy1 / f / T));
      const cxm = (vx0 + vx1) / 2 / f / T, cym = (vy0 + vy1) / 2 / f / T;
      for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++) {
        const t = this.tiles.get(this.key(s, l, tx, ty));
        if (!t) { if (load) this.request(s, l, tx, ty, l * 1000 - (l === info.levels - 1 ? 1e6 : 0) + Math.hypot(tx + 0.5 - cxm, ty + 0.5 - cym)); continue; }
        t.used = this.frame; gl.bindTexture(gl.TEXTURE_2D, t.tex); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, l === 0 && px >= 3 ? gl.NEAREST : gl.LINEAR);
        gl.uniform4f(this.loc.uRect, tx * T * f, ty * T * f, (tx * T + t.w) * f, (ty * T + t.h) * f); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      }
    };
    // coarsest level is the always-available base; then every loaded level down to the wanted one
    for (let l = info.levels - 1; l >= want; l--) drawLevel(l, l === info.levels - 1 || l === want);
    gl.disable(gl.SCISSOR_TEST);
  }

  private draw(): void {
    if (this.dead || this.gl.isContextLost()) return; const gl = this.gl; this.frame++;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height); gl.clearColor(this.surround[0], this.surround[1], this.surround[2], 1); gl.clear(gl.COLOR_BUFFER_BIT);
    if (this.after && this.adjust) {
      gl.useProgram(this.prog); gl.bindVertexArray(this.vao); gl.activeTexture(gl.TEXTURE0); gl.uniform1i(this.loc.uTex, 0);
      gl.uniform3f(this.loc.uView, this.cur.scale, this.cur.x, this.cur.y); gl.uniform2f(this.loc.uSize, this.cssW, this.cssH); const p = this.adjust;
      gl.uniform3f(this.loc.uGain, p.gain[0], p.gain[1], p.gain[2]); gl.uniform1f(this.loc.uBlack, p.black); gl.uniform1f(this.loc.uRange, p.range); gl.uniform1f(this.loc.uMtf, p.mtf); gl.uniform1f(this.loc.uContrast, p.contrast); gl.uniform1f(this.loc.uSaturation, p.saturation); gl.uniform1f(this.loc.uShadows, p.shadows); gl.uniform1f(this.loc.uHighlights, p.highlights); gl.uniform1f(this.loc.uVibrance, p.vibrance); gl.uniform1f(this.loc.uGamma, p.gamma); gl.uniform1f(this.loc.uFade, p.fade); gl.uniform2f(this.loc.uHue, p.hue[0], p.hue[1]); gl.uniform3f(this.loc.uGradeS, p.gradeS[0], p.gradeS[1], p.gradeS[2]); gl.uniform3f(this.loc.uGradeH, p.gradeH[0], p.gradeH[1], p.gradeH[2]);
      const sx = this.before && this.split !== null ? this.split * this.cssW : 0;
      if (this.before && this.split !== null) this.drawSource(this.before, 0, sx);
      this.drawSource(this.after, sx, this.cssW);
    }
    this.onDraw(); if (this.frame % 240 === 0) this.prune();
  }
}
