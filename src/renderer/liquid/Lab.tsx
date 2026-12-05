// The material laboratory: a page for looking at the glass itself. A grid, a photograph, a moving pattern and plain dark and bright
// backdrops; surfaces of every weight and size over them; one slab that can be dragged; and every property of the material on a slider.
// It is where the optics were tuned, and where the acceptance tests of the rendering look (tests/e2e/glass.mjs).
import { motion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import { DEFAULT_MATERIAL, presetOf, PRESETS, QUALITIES, QUALITY_ORDER, sanitize, type Material, type PresetName, type Quality } from '../../shared/liquid';
import { AnimatedSegmentedControl, GlassCard, GlassDropdown, GlassSlider, GlassToggle, LiquidGlassButton } from '../glass';
import { useApp } from '../store';
import deepArt from '../assets/deepsky.jpg';
import { liquid } from './engine';

type GlassChoice = { material: Material; quality: Quality | 'auto' };
export const glassOf = (s: { glass?: Partial<GlassChoice> }): GlassChoice => ({ material: sanitize(s.glass?.material), quality: s.glass?.quality && (s.glass.quality === 'auto' || s.glass.quality in QUALITIES) ? s.glass.quality : 'auto' });
const pct = (v: number) => `${Math.round(v * 100)}`;
const MAIN: [keyof Material, string, string][] = [['light', 'Light', 'Rim lighting and surface highlights'], ['refraction', 'Refraction', 'How strongly the edge bends what is behind it'], ['depth', 'Depth', 'How thick the glass looks'], ['dispersion', 'Dispersion', 'Colour separation at the edge'],
  ['frost', 'Frost', 'Blur of the backdrop in the body'], ['splay', 'Splay', 'How far in from the edge the bending reaches'], ['transparency', 'Transparency', 'How much of the backdrop shows'], ['roundness', 'Roundness', 'Curvature of the corners']];
const MORE: [keyof Material, string, string][] = [['bezel', 'Bezel width', 'Width of the curved edge'], ['magnify', 'Magnification', 'Slight enlargement of the backdrop in the body'], ['shadow', 'Ambient shadow', 'The soft shadow under a surface'], ['specular', 'Specular', 'Brightness of the highlight'], ['spring', 'Spring stiffness', 'How quickly the glass answers a touch'], ['motion', 'Animation', 'How much the glass moves when touched']];

/** Preset, quality and the sliders of the material. `full` adds the secondary properties. Changes are saved to the settings as they are made. */
export function MaterialControls({ full }: { full?: boolean }) {
  const s = useApp(); const g = glassOf(s.settings); const m = g.material; const preset = presetOf(m);
  const set = (p: Partial<Material>) => void s.setSettings({ glass: { ...g, material: { ...m, ...p } } });
  return (<>
    <div className="field"><div className="field-head"><span className="name">Material</span><span className="val">{preset === 'custom' ? 'Custom' : PRESETS[preset].note}</span></div>
      <AnimatedSegmentedControl label="Material" value={preset} onChange={(v) => { if (v !== 'custom') void s.setSettings({ glass: { ...g, material: PRESETS[v as PresetName].material } }); }} options={[...(Object.keys(PRESETS) as PresetName[]).map((k) => ({ value: k as PresetName | 'custom', label: PRESETS[k].label, tip: PRESETS[k].note })), ...(preset === 'custom' ? [{ value: 'custom' as const, label: 'Custom', tip: 'Your own settings' }] : [])]} /></div>
    <div className="field"><div data-testid="glass-quality"><GlassDropdown label="Rendering quality" value={g.quality} onChange={(quality) => void s.setSettings({ glass: { ...g, quality } })} options={[{ value: 'auto' as const, label: 'Automatic' }, ...QUALITY_ORDER.map((q) => ({ value: q as Quality | 'auto', label: QUALITIES[q].label, hint: QUALITIES[q].note }))]} /></div>
      <div className="hint" data-testid="glass-quality-note">{g.quality === 'auto' ? `${QUALITIES[s.glassLevel].label} at the moment, chosen from how fast this computer draws the window. ${QUALITIES[s.glassLevel].note}` : QUALITIES[g.quality].note}</div></div>
    {(full ? [...MAIN, ...MORE] : MAIN).map(([k, label, tip]) => <div key={k} title={tip}><GlassSlider label={label} value={m[k] as number} min={0} max={1} step={0.01} defaultValue={DEFAULT_MATERIAL[k] as number} format={pct} onChange={(v) => set({ [k]: v } as Partial<Material>)} /></div>)}
    {full && <>
      <div title="How strongly the glass bends light: 1.0 is air (no bending), ordinary glass is about 1.5"><GlassSlider label="Refractive index" value={m.ior} min={1} max={2} step={0.01} defaultValue={1.5} format={(v) => v.toFixed(2)} onChange={(ior) => set({ ior })} /></div>
      <div title="Where the light comes from, clockwise from straight above"><GlassSlider label="Light direction" value={m.angle} min={-180} max={180} step={1} defaultValue={DEFAULT_MATERIAL.angle} format={(v) => `${Math.round(v)}°`} onChange={(angle) => set({ angle })} /></div>
      <div className="row"><div><div className="name">Surface tint</div><div className="hint">A colour for the body of the glass. Off is the neutral tint of the theme.</div></div><div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <input type="color" aria-label="Surface tint" value={m.tint || '#ffffff'} onChange={(e) => set({ tint: e.target.value })} style={{ width: 34, height: 28, border: 0, background: 'none', padding: 0 }} />{m.tint && <LiquidGlassButton size="sm" variant="ghost" onClick={() => set({ tint: '' })}>Off</LiquidGlassButton>}</div></div>
    </>}
  </>);
}

const BACKS = [{ value: 'grid', label: 'Grid' }, { value: 'photo', label: 'Photograph' }, { value: 'moving', label: 'Moving' }, { value: 'dark', label: 'Dark' }, { value: 'bright', label: 'Bright' }] as const;
type Back = (typeof BACKS)[number]['value'];
export function MaterialLab() {
  const s = useApp(); const [back, setBack] = useState<Back>('grid'); const [run, setRun] = useState(true); const [on, setOn] = useState(true); const [pos, setPos] = useState({ x: 0, y: 0 }); const [facts, setFacts] = useState(''); const drag = useRef<{ x: number; y: number; px: number; py: number } | null>(null); const slab = useRef<HTMLDivElement>(null); const [seg, setSeg] = useState('one'); const [tog, setTog] = useState(true); const [val, setVal] = useState(0.4);
  const g = glassOf(s.settings);
  // "Refraction off" takes the bending away and leaves everything else, to show that it changes the geometry of the backdrop and not its sharpness.
  useEffect(() => { liquid.configure({ material: on ? g.material : { ...g.material, refraction: 0 } }); return () => liquid.configure({ material: glassOf(useApp.getState().settings).material }); }, [on, JSON.stringify(g.material)]);
  useEffect(() => { const t = setInterval(() => { const st = liquid.stats(); const o = slab.current ? liquid.opticsOf(slab.current) : null; setFacts(`${QUALITIES[st.quality].label} · ${st.refracting} of ${st.surfaces} surfaces refract · ${st.filters} filters` + (o ? ` · the slab: bezel ${o.bezel.toFixed(0)} px, largest shift ${o.maxDisp.toFixed(1)} px, red to blue ${(2 * o.k * o.maxDisp).toFixed(1)} px, frost ${o.frostPx.toFixed(1)} px` : '')); }, 500); return () => clearInterval(t); }, []);
  return (
    <motion.div className="lab" data-testid="lab" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }}>
      <div className="lab-stage" data-testid="lab-stage" data-lg-over={back === 'dark' || back === 'photo' ? 'dark' : 'light'}>
        <div className={`lab-back ${back} ${back === 'moving' && run ? 'run' : ''}`} data-testid="lab-back" style={back === 'photo' ? { backgroundImage: `url(${deepArt})` } : undefined} />
        <div className="lab-samples">
          <GlassCard className="lab-panel side" data-lg="thick" data-testid="lab-thick"><div><b>Thick glass</b><div className="hint">Dialogs, side panels. Text on it must stay readable over anything.</div></div><div className="hint">The quick brown fox jumps over the lazy dog. 0123456789</div></GlassCard>
          <GlassCard flat className="lab-bar" data-testid="lab-medium"><b>Medium glass</b><span style={{ flex: 1 }} /><LiquidGlassButton size="sm">Button</LiquidGlassButton><LiquidGlassButton size="sm" variant="primary">Primary</LiquidGlassButton></GlassCard>
          <div className="lab-row">
            <GlassCard className="lab-lens" data-testid="lab-lens">Lens</GlassCard>
            <LiquidGlassButton data-testid="lab-thin">Thin glass</LiquidGlassButton><LiquidGlassButton size="lg">Large</LiquidGlassButton><LiquidGlassButton variant="primary">Primary</LiquidGlassButton>
            <AnimatedSegmentedControl label="Sample" value={seg} onChange={setSeg} options={[{ value: 'one', label: 'One' }, { value: 'two', label: 'Two' }, { value: 'three', label: 'Three' }]} />
            <div style={{ width: 180 }}><GlassSlider label="Slider" bare value={val} min={0} max={1} onChange={setVal} /></div>
            <button type="button" role="switch" aria-checked={tog} aria-label="Sample switch" className="toggle" onClick={() => setTog(!tog)}><motion.span className="knob" animate={{ x: tog ? 16 : 0 }} /></button>
          </div>
        </div>
        <GlassCard ref={slab} className="lab-drag" data-lg-first="" data-testid="lab-slab" style={{ transform: `translate(${pos.x}px, ${pos.y}px)` }}
          onPointerDown={(e) => { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); drag.current = { x: e.clientX, y: e.clientY, px: pos.x, py: pos.y }; }} onPointerMove={(e) => { const d = drag.current; if (d) setPos({ x: d.px + e.clientX - d.x, y: d.py + e.clientY - d.y }); }} onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }}>
          Drag me over the backdrop
        </GlassCard>
      </div>
      <GlassCard className="lab-side side scroll" data-testid="lab-controls">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}><h2>Material laboratory</h2><LiquidGlassButton size="sm" data-testid="lab-close" onClick={() => s.set({ view: 'home' })}>Close</LiquidGlassButton></div>
        <div className="lab-facts" data-testid="lab-facts">{facts}</div>
        <div className="field"><div className="field-head"><span className="name">Backdrop</span></div><AnimatedSegmentedControl label="Backdrop" value={back} onChange={setBack} options={BACKS.map((b) => ({ ...b }))} /></div>
        {back === 'moving' && <GlassToggle label="Keep it moving" checked={run} onChange={setRun} />}
        <GlassToggle label="Refraction" hint="Off leaves the frost, the tint and the light, and takes only the bending away." checked={on} onChange={setOn} />
        <MaterialControls full />
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 8 }}><LiquidGlassButton size="sm" data-testid="lab-reset" onClick={() => void s.setSettings({ glass: { material: DEFAULT_MATERIAL, quality: 'auto' } })}>Back to Cinematic</LiquidGlassButton></div>
      </GlassCard>
    </motion.div>
  );
}
