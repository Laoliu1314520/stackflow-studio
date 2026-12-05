// Liquid Glass, the rendering engine. It turns the optical model (shared/liquid.ts) into what the window shows.
//
// How a surface is drawn. The browser engine inside this program (Chromium) can run an SVG filter on whatever lies behind an element:
// `backdrop-filter: url(#filter)`. The filter here is a displacement: for every point of the surface, a picture says how far and in
// which direction the backdrop is to be taken from. That picture is computed from the shape of the surface (size, corner radius, bezel)
// by the optical model, so the bending follows the geometry of the glass. Because the filter runs on the live backdrop, whatever moves,
// scrolls or changes colour behind the glass is refracted as it happens; nothing is captured or pre-rendered.
//
// What this file does: finds the glass surfaces in the document, measures them, makes one filter per size and weight (shared by all
// surfaces of that size), hands each surface its filter through the CSS variable --lg-filter, and keeps that up to date as surfaces
// appear, resize, leave the screen or are touched. The light on the glass (rim, sheen, shadow) is CSS, in liquid.css.
//
// What it cannot do: look at the backdrop. A page has no access to the pixels behind an element, so the material cannot measure how
// busy or how bright its backdrop is. It adapts to the theme and to where a surface is declared to sit, not to what it sees.
import { create } from 'zustand';
import { buildMap, DEFAULT_MATERIAL, displacement, filterMarkup, mapSize, materialVars, optics, QUALITIES, springOf, type Material, type Optics, type Quality, type Weight } from '../../shared/liquid';

const THICK = '.glass.modal, .glass.side, .glass.inspector, .glass.hud';
const THIN = '.btn:not(.primary):not(.ghost):not(.on), .seg, .select, .text-input, .peek';
const ALL = `.glass, ${THIN}`;
/** Lists of many like things are content, not chrome: nothing in them refracts. */
const NEVER = '.ph-grid, .strip, .series-strip, .coach-strip';
/** Surfaces that float over other content get their filters first when there are more surfaces than the quality level allows. */
const FLOATING = '.menu, .tooltip, .toast, .modal, .topbar, .hud, .inspector, .alt-bar, .busy, .toolbar, .mode-plate, [data-lg-first]';
const PRESSABLE = 'button, [role=button], .select';

interface Item { el: HTMLElement; weight: Weight; w: number; h: number; r: number; visible: boolean; nested: boolean; floating: boolean; key: string; /** a filter of its own while it is resized or touched */ own: string; settle: number; anim: number }
interface Filter { id: string; node: SVGFilterElement; refs: number; o: Optics; href: string; w: number; h: number; used: number; /** the material and quality it was made for: an older one is removed when the last surface has let go of it */ gen: number }

/** How the glass moves at the moment, for the components that animate with it: how far a pressed control is squeezed, how far a hovered one lifts, and the spring both ride on. Components that use it are drawn again when the material changes. */
export const useGlassMotion = create<{ press: number; lift: number; spring: { type: 'spring'; stiffness: number; damping: number; mass: number } }>(() => ({ press: 1 - (0.02 + 0.02 * DEFAULT_MATERIAL.motion), lift: -1.5 * DEFAULT_MATERIAL.motion, spring: springOf(DEFAULT_MATERIAL) }));

class LiquidEngine {
  material: Material = DEFAULT_MATERIAL; quality: Quality = 'high'; dark = false;
  private items = new Map<HTMLElement, Item>(); private filters = new Map<string, Filter>(); private maps = new Map<string, string>(); private defs: SVGDefsElement | null = null; private canvas: HTMLCanvasElement | null = null;
  private ro: ResizeObserver | null = null; private io: IntersectionObserver | null = null; private mo: MutationObserver | null = null; private seq = 0; private gen = 0; private scanning = false; private skipped = new WeakSet<Element>(); private dirty = false; private frames = 0; private hot: HTMLElement | null = null; private started = false;

  /** Starts watching the document. Safe to call more than once. */
  start(): void {
    if (this.started || typeof document === 'undefined') return; this.started = true;
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.setAttribute('aria-hidden', 'true'); svg.setAttribute('width', '0'); svg.setAttribute('height', '0'); svg.style.cssText = 'position:absolute;width:0;height:0;pointer-events:none'; svg.id = 'lg-filters';
    this.defs = document.createElementNS('http://www.w3.org/2000/svg', 'defs'); svg.appendChild(this.defs); document.body.appendChild(svg); this.canvas = document.createElement('canvas');
    this.ro = new ResizeObserver((entries) => { for (const e of entries) { const it = this.items.get(e.target as HTMLElement); if (it) this.measure(it, e.borderBoxSize?.[0]); } });
    this.io = new IntersectionObserver((entries) => { for (const e of entries) { const it = this.items.get(e.target as HTMLElement); if (it && it.visible !== e.isIntersecting) { it.visible = e.isIntersecting; this.invalidate(); } } }, { rootMargin: '120px' });
    this.mo = new MutationObserver((list) => { let seen = false; for (const m of list) { if (m.type === 'attributes') { const el = m.target as HTMLElement; if (el.matches?.(ALL) !== this.items.has(el)) seen = true; } else { m.addedNodes.forEach((n) => { if (n.nodeType === 1) seen = true; }); m.removedNodes.forEach((n) => { if (n.nodeType === 1) seen = true; }); } } if (seen && !this.scanning) { this.scanning = true; requestAnimationFrame(() => { this.scanning = false; this.rescan(); }); } });
    this.mo.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });
    document.addEventListener('pointermove', this.onMove, { passive: true }); document.addEventListener('pointerover', this.onOver, { passive: true }); document.addEventListener('pointerdown', this.onDown, { passive: true }); document.addEventListener('pointerup', this.onUp, { passive: true }); document.addEventListener('pointercancel', this.onUp, { passive: true });
    this.applyVars(); this.rescan();
  }
  /** Sets the material, the quality level and the theme. Everything that depends on them is made again. */
  configure(p: { material?: Material; quality?: Quality; dark?: boolean }): void {
    const before = JSON.stringify([this.material, this.quality]); if (p.material) this.material = p.material; if (p.quality) this.quality = p.quality; if (p.dark !== undefined) this.dark = p.dark;
    const press = 1 - (0.02 + 0.02 * this.material.motion), lift = -1.5 * this.material.motion, spring = springOf(this.material), was = useGlassMotion.getState(); if (was.press !== press || was.lift !== lift || was.spring.stiffness !== spring.stiffness) useGlassMotion.setState({ press, lift, spring }); this.applyVars();
    // A new material means new filters for every surface. The old ones stay in place until each surface has been given its new one (a few
    // are made per frame), so nothing flickers while a slider is dragged.
    if (before !== JSON.stringify([this.material, this.quality])) { this.gen++; this.maps.clear(); for (const it of this.items.values()) { this.dropOwn(it); if (it.w) it.r = this.radiusOf(it); } this.invalidate(); }
  }
  /** Figures for the laboratory and the tests. */
  stats(): { quality: Quality; surfaces: number; refracting: number; filters: number; frames: number; pending: boolean; /** nothing left to make, nothing being driven */ settled: boolean } {
    let n = 0, busy = 0; const now = `${this.gen}:`; for (const it of this.items.values()) { if (it.key || it.own) n++; if (it.own || (it.key && !it.key.startsWith(now))) busy++; }
    return { quality: this.quality, surfaces: this.items.size, refracting: n, filters: this.filters.size, frames: this.frames, pending: this.dirty, settled: !this.dirty && !this.scanning && !busy };
  }
  /** The optics of a tracked surface (laboratory, tests). */
  opticsOf(el: HTMLElement): (Optics & { w: number; h: number; r: number; weight: Weight }) | null { const it = this.items.get(el); return it && it.w ? { ...optics(this.material, it.weight, it.w, it.h, it.r), w: it.w, h: it.h, r: it.r, weight: it.weight } : null; }
  /** Where a refracting surface takes the backdrop from at the point (x, y) of its box, as a shift in pixels; null if it does not refract (laboratory, tests). It is the same function the displacement picture is made from. */
  shiftAt(el: HTMLElement, x: number, y: number): [number, number] | null { const it = this.items.get(el); if (!it || !it.w || !(it.key || it.own)) return null; const [dx, dy] = displacement(optics(this.material, it.weight, it.w, it.h, it.r), it.w, it.h, x, y); return [dx, dy]; }
  private radiusOf(it: Item): number { return Math.min(it.w, it.h) / 2 < 1 ? 0 : Math.min(Math.min(it.w, it.h) / 2, parseFloat(getComputedStyle(it.el).borderTopLeftRadius) || 0); }

  private applyVars(): void { const root = document.documentElement; for (const [k, v] of Object.entries(materialVars(this.material, this.dark))) root.style.setProperty(k, v); root.dataset.lgQuality = this.quality; }
  private rescan(): void {
    for (const el of document.querySelectorAll<HTMLElement>(ALL)) if (!this.items.has(el) && !this.skipped.has(el)) {
      if (el.closest(NEVER) || el.hasAttribute('data-lg-off')) { this.skipped.add(el); continue; }
      const weight: Weight = (el.dataset.lg as Weight) || (el.matches(THICK) ? 'thick' : el.matches('.glass') ? 'medium' : 'thin');
      const it: Item = { el, weight, w: 0, h: 0, r: 0, visible: false, nested: !!el.parentElement?.closest('.glass'), floating: el.matches(FLOATING), key: '', own: '', settle: 0, anim: 0 }; this.items.set(el, it); this.ro!.observe(el, { box: 'border-box' }); this.io!.observe(el);
    }
    for (const [el, it] of this.items) if (!el.isConnected || !el.matches(ALL)) { this.ro!.unobserve(el); this.io!.unobserve(el); this.release(it); this.dropOwn(it); el.style.removeProperty('--lg-filter'); this.items.delete(el); }
    this.invalidate();
  }
  private measure(it: Item, box?: ResizeObserverSize): void {
    const w = Math.round(box ? box.inlineSize : it.el.offsetWidth), h = Math.round(box ? box.blockSize : it.el.offsetHeight); if (w === it.w && h === it.h) return;
    const had = it.w > 0 && (it.key || it.own); it.w = w; it.h = h; it.r = this.radiusOf(it);
    // A surface that is changing size (a panel opening, a control growing) keeps its optics while it moves: the picture it already has is
    // stretched over the new shape at once, which costs nothing, and the exact one is made when the size has come to rest.
    if (had && QUALITIES[this.quality].budget > 0) { const f = this.filters.get(it.key); const src = f ?? (it.own ? this.ownSource.get(it) : undefined); if (src) { this.setOwn(it, src.o, src.href, 1); this.ownSource.set(it, { o: src.o, href: src.href }); this.release(it); clearTimeout(it.settle); it.settle = window.setTimeout(() => this.handBack(it), 140); return; } }
    this.invalidate();
  }
  private ownSource = new WeakMap<Item, { o: Optics; href: string }>();
  private invalidate(): void { if (this.dirty) return; this.dirty = true; requestAnimationFrame(() => { this.dirty = false; this.assign(); }); }
  /** Decides which surfaces refract (as many as the quality level allows, floating ones and large ones first) and gives each its filter. A few are made per frame, so that a page full of glass does not hold the window up. */
  private assign(): void {
    const Q = QUALITIES[this.quality]; const want: Item[] = [];
    for (const it of this.items.values()) { if (it.own) continue; const ok = Q.budget > 0 && it.visible && !it.nested && it.w >= 22 && it.h >= 22 && it.w * it.h >= 900 && (it.weight !== 'thin' || Q.thin); if (ok) want.push(it); else this.clear(it); }
    want.sort((a, b) => Number(b.floating) - Number(a.floating) || b.w * b.h - a.w * a.h); const t0 = performance.now(); let more = false;
    want.forEach((it, i) => {
      if (i >= Q.budget) { this.clear(it); return; }
      const key = `${this.gen}:${it.w}x${it.h}r${Math.round(it.r)}${it.weight[0]}`; if (it.key === key) return; if (!this.filters.has(key) && performance.now() - t0 > 7) { more = true; return; }
      this.release(it); const f = this.filter(key, it); f.refs++; it.key = key; it.el.style.setProperty('--lg-filter', `url(#${f.id})`);
    });
    if (more) this.invalidate();
    if (this.filters.size > 90) for (const [k, f] of [...this.filters].sort((a, b) => a[1].used - b[1].used)) { if (this.filters.size <= 60) break; if (!f.refs) { f.node.remove(); this.filters.delete(k); this.maps.delete(k); } }
  }
  /** A surface that does not refract (any more): nothing of a filter is left on it. */
  private clear(it: Item): void { if (it.key) this.release(it); if (!it.own && it.el.style.getPropertyValue('--lg-filter')) it.el.style.removeProperty('--lg-filter'); }
  private release(it: Item): void { const f = this.filters.get(it.key); if (f) { f.refs = Math.max(0, f.refs - 1); if (!f.refs && f.gen !== this.gen) { f.node.remove(); this.filters.delete(it.key); } } it.key = ''; }
  private href(o: Optics, w: number, h: number, key: string): string {
    let url = this.maps.get(key); if (url) return url; const [mw, mh] = mapSize(w, h, this.quality), c = this.canvas!; c.width = mw; c.height = mh; const g = c.getContext('2d')!; const im = g.createImageData(mw, mh); im.data.set(buildMap(o, w, h, mw, mh)); g.putImageData(im, 0, 0); url = c.toDataURL('image/png'); this.maps.set(key, url); return url;
  }
  private filter(key: string, it: Item): Filter {
    let f = this.filters.get(key); if (f) { f.used = ++this.seq; return f; }
    const o = optics(this.material, it.weight, it.w, it.h, it.r), href = this.href(o, it.w, it.h, key), id = `lg-${++this.seq}`; this.defs!.insertAdjacentHTML('beforeend', filterMarkup(id, o, it.w, it.h, href, this.quality));
    f = { id, node: this.defs!.lastElementChild as SVGFilterElement, refs: 0, o, href, w: it.w, h: it.h, used: this.seq, gen: this.gen }; this.filters.set(key, f); return f;
  }
  /** A filter that belongs to one surface, with the optics driven by `gain` (1 = as designed): while it is resized, pressed or rippling. */
  private setOwn(it: Item, o: Optics, href: string, gain: number): void {
    const id = it.own || `lg-own-${++this.seq}`, markup = filterMarkup(id, o, it.w, it.h, href, this.quality, gain), old = it.own ? document.getElementById(it.own) : null;
    if (old) old.outerHTML = markup; else this.defs!.insertAdjacentHTML('beforeend', markup); if (!it.own) { it.own = id; it.el.style.setProperty('--lg-filter', `url(#${id})`); }
  }
  /** From a filter of its own back to the shared one of its size. The shared one is assigned first and the private one removed after, so that the surface is never without its optics for a frame. */
  private handBack(it: Item): void {
    if (!it.own) return; const id = it.own; cancelAnimationFrame(it.anim); it.anim = 0; clearTimeout(it.settle); it.own = ''; this.assign();
    if (it.key || !this.items.has(it.el) || !it.visible || QUALITIES[this.quality].budget === 0) { document.getElementById(id)?.remove(); this.ownSource.delete(it); if (!it.key) it.el.style.removeProperty('--lg-filter'); }
    else { it.own = id; it.settle = window.setTimeout(() => this.handBack(it), 80); } // (not its turn yet: the filters are made a few per frame)
  }
  private dropOwn(it: Item): void { if (!it.own) return; document.getElementById(it.own)?.remove(); it.own = ''; cancelAnimationFrame(it.anim); it.anim = 0; clearTimeout(it.settle); this.ownSource.delete(it); if (!it.key) it.el.style.removeProperty('--lg-filter'); }

  // ---- light and touch ----
  /** The highlight on a surface leans towards the pointer. Nothing runs unless the pointer moves. */
  private onMove = (e: PointerEvent): void => {
    const el = (e.target as HTMLElement | null)?.closest?.<HTMLElement>(ALL) ?? null; if (el !== this.hot) { this.hot?.style.removeProperty('--lg-mx'); this.hot?.style.removeProperty('--lg-my'); this.hot = el; }
    if (!el) return; const b = el.getBoundingClientRect(); el.style.setProperty('--lg-mx', `${(((e.clientX - b.left) / Math.max(1, b.width)) * 100).toFixed(1)}%`); el.style.setProperty('--lg-my', `${(((e.clientY - b.top) / Math.max(1, b.height)) * 100).toFixed(1)}%`);
  };
  /** Driving the optics of one surface for a moment: `gain(t)` for t from 0 to 1 over `ms`, then back to the shared filter. */
  private drive(it: Item, ms: number, gain: (t: number) => number, hold = false): void {
    const f = this.filters.get(it.key) ?? null; const src = f ? { o: f.o, href: f.href } : this.ownSource.get(it); if (!src || !QUALITIES[this.quality].dynamics || this.material.motion <= 0) return;
    this.ownSource.set(it, src); cancelAnimationFrame(it.anim); const t0 = performance.now();
    const tick = (now: number) => { const t = Math.min(1, (now - t0) / ms); this.frames++; this.setOwn(it, src.o, src.href, gain(t)); if (t < 1) it.anim = requestAnimationFrame(tick); else { it.anim = 0; if (!hold) this.handBack(it); } };
    if (f) { this.release(it); } it.anim = requestAnimationFrame(tick);
  }
  private touchable(target: EventTarget | null): Item | null { const el = (target as HTMLElement | null)?.closest?.<HTMLElement>(ALL); const it = el ? this.items.get(el) : undefined; return it && (it.key || it.own) && el!.matches(PRESSABLE) ? it : null; }
  /** Hover: one short, small ripple through the refraction, then still. */
  private onOver = (e: PointerEvent): void => { const it = this.touchable(e.target); if (!it || it.own || (e.relatedTarget && it.el.contains(e.relatedTarget as Node))) return; const a = 0.1 * this.material.motion; this.drive(it, 320, (t) => 1 + a * Math.sin(Math.PI * 2 * t) * (1 - t)); };
  /** Press: the glass is squeezed, and bends the backdrop more while it is held. */
  private pressed: Item | null = null;
  private onDown = (e: PointerEvent): void => { const it = this.touchable(e.target); if (!it) return; this.pressed = it; const a = 0.22 * this.material.motion; this.drive(it, 140, (t) => 1 + a * (1 - (1 - t) * (1 - t)), true); };
  /** Release: back past the resting shape by a little, then to rest. */
  private onUp = (): void => { const it = this.pressed; this.pressed = null; if (!it || !it.own) return; const a = 0.22 * this.material.motion; this.drive(it, 300, (t) => 1 + a * Math.exp(-5 * t) * Math.cos(9 * t) * (1 - t)); };
}
export const liquid = new LiquidEngine();
if (typeof window !== 'undefined') (window as unknown as { __lg: LiquidEngine }).__lg = liquid;
