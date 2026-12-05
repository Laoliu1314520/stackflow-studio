// Right sidebar: stacking controls (beginner and professional), tone adjustments with histogram, artifact review.
import { FileText, GitCompareArrows, Plane, RotateCcw, Satellite, SlidersHorizontal, Sparkles, Wand2 } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { adjustParams, applyAdjust } from '../shared/adjust';
import { defaultAdjustments, type Adjustments, type FrameKind, type Mode, type StackSettings } from '../shared/types';
import { GlassDropdown, GlassMenuButton, GlassSlider, GlassToggle, LiquidGlassButton, type MenuItem, AnimatedSegmentedControl } from './glass';
import { BUILTIN_PRESETS, presetMatches, type Preset } from '../shared/presets';
import { hms, MODES, needsScan, trailPolicy, useApp } from './store';
import { useProxy } from './Viewer';

const pct = (v: number) => `${Math.round(v * 100)}%`;

function Histogram({ adj }: { adj: Adjustments }) {
  const ref = useRef<HTMLCanvasElement>(null); const px = useProxy();
  useEffect(() => {
    const c = ref.current!; const dpr = window.devicePixelRatio || 1; const W = Math.round(c.clientWidth * dpr), H = Math.round(c.clientHeight * dpr); if (c.width !== W) c.width = W; if (c.height !== H) c.height = H;
    const g = c.getContext('2d')!; g.clearRect(0, 0, W, H); if (!px.data) return;
    const bins = [new Float32Array(256), new Float32Array(256), new Float32Array(256)]; const p = adjustParams(adj); const out = [0, 0, 0]; const d = px.data;
    for (let i = 0; i < d.length; i += 3) { applyAdjust(d[i], d[i + 1], d[i + 2], p, out); bins[0][Math.min(255, (out[0] * 255) | 0)]++; bins[1][Math.min(255, (out[1] * 255) | 0)]++; bins[2][Math.min(255, (out[2] * 255) | 0)]++; }
    let peak = 1; for (const b of bins) for (let i = 1; i < 255; i++) peak = Math.max(peak, b[i]); const scale = (v: number) => Math.min(1, Math.sqrt(v / peak));
    const dark = document.documentElement.dataset.theme === 'dark'; g.globalCompositeOperation = dark ? 'lighter' : 'multiply';
    const cols = dark ? ['rgba(232,110,100,.75)', 'rgba(110,200,140,.75)', 'rgba(110,150,235,.8)'] : ['rgba(214,84,72,.6)', 'rgba(60,160,100,.6)', 'rgba(70,110,210,.6)'];
    bins.forEach((b, k) => { g.fillStyle = cols[k]; g.beginPath(); g.moveTo(0, H); for (let i = 0; i < 256; i++) g.lineTo((i / 255) * W, H - scale(b[i]) * (H - 4)); g.lineTo(W, H); g.closePath(); g.fill(); });
  }, [px.data, px.key, adj]);
  return <canvas ref={ref} className="histogram" aria-label="Histogram of the image as displayed" />;
}

const HUES = ['Red', 'Orange', 'Yellow', 'Lime', 'Green', 'Teal', 'Cyan', 'Azure', 'Blue', 'Violet', 'Magenta', 'Rose'];
const hueName = (v: number) => `${HUES[Math.round((((v % 360) + 360) % 360) / 30) % 12]} ${Math.round(v)}°`;
export function AdjustPanel() {
  const s = useApp(); const p = s.project!; const a = p.adjustments; const d = defaultAdjustments(); const set = (k: keyof Adjustments) => (v: number) => s.setAdjust({ [k]: v }); const start = () => s.commit('Adjust image');
  const signed = (v: number) => `${v > 0 ? '+' : ''}${v.toFixed(2)}`;
  return (
    <div className="side-body scroll">
      <Histogram adj={a} />
      <div style={{ display: 'flex', gap: 8, margin: '12px 0 4px' }}>
        <LiquidGlassButton size="sm" disabled={!p.result} tip="Set black point and stretch from the image statistics" onClick={s.autoAdjust}><Wand2 />Auto tone</LiquidGlassButton>
        <LiquidGlassButton size="sm" variant="ghost" onClick={s.resetAdjust}><RotateCcw />Reset</LiquidGlassButton>
      </div>
      <GlassSlider label="Exposure" value={a.exposure} min={-4} max={4} step={0.05} defaultValue={d.exposure} format={(v) => `${signed(v)} EV`} onChange={set('exposure')} onStart={start} />
      <GlassSlider label="Stretch" value={a.stretch} min={0} max={1} step={0.005} defaultValue={d.stretch} format={pct} onChange={set('stretch')} onStart={start} />
      <GlassSlider label="Black point" value={a.blacks} min={0} max={0.5} step={0.0005} defaultValue={d.blacks} format={(v) => (v * 100).toFixed(2) + '%'} onChange={(v) => s.setAdjust({ blacks: Math.min(v, a.whites - 0.01) })} onStart={start} />
      <GlassSlider label="White point" value={a.whites} min={0.05} max={1} step={0.005} defaultValue={d.whites} format={pct} onChange={(v) => s.setAdjust({ whites: Math.max(v, a.blacks + 0.01) })} onStart={start} />
      <GlassSlider label="Contrast" value={a.contrast} min={-1} max={1} step={0.01} defaultValue={d.contrast} format={signed} onChange={set('contrast')} onStart={start} />
      <GlassSlider label="Highlights" value={a.highlights ?? 0} min={-1} max={1} step={0.01} defaultValue={0} format={signed} onChange={set('highlights')} onStart={start} />
      <GlassSlider label="Shadows" value={a.shadows ?? 0} min={-1} max={1} step={0.01} defaultValue={0} format={signed} onChange={set('shadows')} onStart={start} />
      <GlassSlider label="Saturation" value={a.saturation} min={0} max={2} step={0.01} defaultValue={d.saturation} format={pct} onChange={set('saturation')} onStart={start} />
      <GlassSlider label="Vibrance" value={a.vibrance ?? 0} min={-1} max={1} step={0.01} defaultValue={0} format={signed} onChange={set('vibrance')} onStart={start} />
      <GlassSlider label="Temperature" value={a.temperature} min={-1} max={1} step={0.01} defaultValue={d.temperature} format={signed} onChange={set('temperature')} onStart={start} />
      <GlassSlider label="Tint" value={a.tint} min={-1} max={1} step={0.01} defaultValue={d.tint} format={signed} onChange={set('tint')} onStart={start} />
      <div className="section-title">Tone and colour grading</div>
      <GlassSlider label="Midtones" value={a.midtones ?? 0} min={-1} max={1} step={0.01} defaultValue={0} format={signed} onChange={set('midtones')} onStart={start} />
      <GlassSlider label="Fade" value={a.fade ?? 0} min={0} max={1} step={0.01} defaultValue={0} format={pct} onChange={set('fade')} onStart={start} />
      <GlassSlider label="Hue" value={a.hue ?? 0} min={-180} max={180} step={1} defaultValue={0} format={(v) => `${v > 0 ? '+' : ''}${Math.round(v)}°`} onChange={set('hue')} onStart={start} />
      <GlassSlider label="Shadows colour" value={a.gradeShadowHue ?? 220} min={0} max={360} step={1} defaultValue={220} format={hueName} onChange={set('gradeShadowHue')} onStart={start} />
      <GlassSlider label="Shadows colour amount" value={a.gradeShadowAmount ?? 0} min={0} max={1} step={0.01} defaultValue={0} format={pct} onChange={set('gradeShadowAmount')} onStart={start} />
      <GlassSlider label="Highlights colour" value={a.gradeHighlightHue ?? 40} min={0} max={360} step={1} defaultValue={40} format={hueName} onChange={set('gradeHighlightHue')} onStart={start} />
      <GlassSlider label="Highlights colour amount" value={a.gradeHighlightAmount ?? 0} min={0} max={1} step={0.01} defaultValue={0} format={pct} onChange={set('gradeHighlightAmount')} onStart={start} />
      {p.mode !== 'macro' && (<>
        <div className="section-title">Sky background</div>
        <GlassToggle label="Remove sky gradient" hint="Fits a smooth model to the sky background (light pollution, moonlight) and subtracts it. Objects are excluded from the fit." checked={!!p.background?.enabled} disabled={!p.result} onChange={(v) => s.setBackground({ enabled: v, degree: p.background?.degree ?? 2 })} />
        {p.background?.enabled && <GlassDropdown label="Model" value={String(p.background.degree) as '1' | '2' | '3'} onChange={(v) => s.setBackground({ enabled: true, degree: Number(v) as 1 | 2 | 3 })} options={[{ value: '1', label: 'Plane (simple gradient)' }, { value: '2', label: 'Quadratic' }, { value: '3', label: 'Cubic (complex gradients)' }]} />}
      </>)}
      <p className="hint" style={{ marginTop: 10 }}>Adjustments never change the stacked data. They are applied on screen and when exporting TIFF 16-bit, PNG or JPEG. Double-click a slider to reset it.</p>
    </div>
  );
}

function Calibration({ kinds }: { kinds: FrameKind[] }) {
  const s = useApp(); const p = s.project!; const names: Record<string, string> = { dark: 'Dark frames', flat: 'Flat frames', bias: 'Bias frames' };
  return (<>
    <div className="section-title">Calibration frames (optional)</div>
    {kinds.map((k) => { const fr = p.frames.filter((f) => f.kind === k); return (
      <div className="row" key={k}><div><div className="name">{names[k]}</div><div className="hint">{fr.length ? `${fr.length} added` : 'None'}</div></div>
        <div style={{ display: 'flex', gap: 6 }}>{fr.length > 0 && <LiquidGlassButton size="sm" variant="ghost" onClick={() => s.removeFrames(fr.map((f) => f.id))}>Remove</LiquidGlassButton>}<LiquidGlassButton size="sm" onClick={() => s.importDialog(k)}>Add</LiquidGlassButton></div></div>); })}
  </>);
}

/** Other ways to stack the same frames, offered for side-by-side comparison with the current result. */
function alternatives(mode: Mode, st: StackSettings): { label: string; mut: (s: StackSettings) => void }[] {
  if (mode === 'trails') return [
    { label: 'Plain lighten', mut: (x) => { x.trails.blend = 'lighten'; x.trails.cleanBackground = false; } }, { label: 'Lighten, clean background', mut: (x) => { x.trails.blend = 'lighten'; x.trails.cleanBackground = true; } },
    { label: 'Gap filling', mut: (x) => { x.trails.blend = 'gapfill'; } }, { label: 'Comet', mut: (x) => { x.trails.blend = 'comet'; } }, { label: 'Reverse comet', mut: (x) => { x.trails.blend = 'comet-reverse'; } },
    { label: st.trails.removeStreaks ? 'Without trail removal' : 'With trail removal', mut: (x) => { x.trails.removeStreaks = !st.trails.removeStreaks; } }];
  if (mode === 'deepsky') return [{ label: 'Trimmed average', mut: (x) => { x.deepsky.method = 'trimmed'; } }, { label: 'Kappa-sigma clipping', mut: (x) => { x.deepsky.method = 'sigma'; } }, { label: 'Plain average', mut: (x) => { x.deepsky.method = 'average'; x.deepsky.weighting = false; } }, { label: 'Weighted average', mut: (x) => { x.deepsky.method = 'average'; x.deepsky.weighting = true; } }];
  return [{ label: 'Pyramid', mut: (x) => { x.macro.method = 'pyramid'; } }, { label: 'Weighted average', mut: (x) => { x.macro.method = 'weighted'; } }, { label: 'Pyramid without halo suppression', mut: (x) => { x.macro.method = 'pyramid'; x.macro.haloClamp = false; } }];
}

export function StackPanel() {
  const s = useApp(); const p = s.project!; const st = p.settings; const lights = p.frames.filter((f) => f.kind === 'light'); const accepted = lights.filter((f) => f.flag === 'accepted' && f.status !== 'error').length; const pending = lights.filter((f) => f.status === 'pending').length; const calPending = p.frames.filter((f) => f.kind !== 'light' && f.status === 'pending').length;
  const running = s.job?.state === 'running'; const pro = p.experience === 'pro'; const unit = MODES[p.mode].unit;
  const policy = trailPolicy(p); const withTrails = lights.filter((f) => f.status === 'ready' && (f.detections ?? []).some((d) => d.enabled)); const unscanned = !s.scan && needsScan(p);
  const leftOutForTrails = lights.filter((f) => f.flag === 'rejected' && /trail/i.test(f.autoReason ?? '')).length;
  const auto: Record<string, string[]> = {
    trails: ['Every exposure is compared with its neighbours to find airplane and satellite trails. This happens as soon as the files are read, and the library shows which exposures have one.', st.trails.trailFrames === 'erase' ? 'Exposures with a trail are kept; only the trail is erased from them.' : 'Exposures with a trail are rejected and left out of the stack.', 'The accepted exposures are blended with a lighten (maximum) blend; areas that do not change are averaged, which keeps the sky and foreground clean.', 'Sky brightness is equalised, and exposures spoiled by stray light are left out.'],
    deepsky: ['The best-scoring frame becomes the alignment reference.', 'Stars are matched in every frame; frames are shifted and rotated into place.', 'The brightest and darkest value of every pixel are discarded before averaging, which removes satellite trails and hot pixels.', 'Blurred, trailed, clouded and duplicate frames are left out — the library says why for each.'],
    macro: ['Each slice is aligned to the previous one, correcting drift and focus breathing.', 'Slices are fused with a Laplacian pyramid so every detail comes from its sharpest slice, with halos suppressed.', 'Slices blurred by movement are left out, and the border that not every slice covers is cropped.'],
  };
  const refName = st.deepsky.referenceId ? lights.find((f) => f.id === st.deepsky.referenceId)?.name : undefined;
  const presets: Preset[] = [...BUILTIN_PRESETS, ...(s.settings.presets ?? [])].filter((x) => x.mode === p.mode); const activePreset = presets.find((x) => presetMatches(st, x));
  const presetItems: MenuItem[] = [...presets.map((x): MenuItem => ({ label: x.name, hint: x.description, active: x === activePreset, onSelect: () => s.applyPreset(x) })), { label: '', separator: true }, { label: 'Save current settings as a preset…', onSelect: () => s.set({ modal: 'preset' }) }];
  return (
    <div className="side-body scroll">
      <LiquidGlassButton variant="primary" size="lg" block disabled={running || accepted < 2 || pending > 0 || !!s.scan} onClick={s.startStack} tip="Stack the accepted frames" kbd="Ctrl+Enter" data-testid="stack-button"><Sparkles />{pro ? 'Stack' : 'Auto Stack'}</LiquidGlassButton>
      <p className="hint num" style={{ margin: '10px 2px 2px' }} data-testid="stack-hint">{lights.length === 0 ? `Import ${unit} to begin.` : pending ? `Reading files: ${lights.length - pending} of ${lights.length} ready.` : s.scan ? `Looking for airplane and satellite trails: ${s.scan.done} of ${s.scan.total} checked, ${s.scan.withTrails} with a trail.` : calPending ? `${accepted} of ${lights.length} ${unit} will be used. Still reading ${calPending} calibration frame${calPending === 1 ? '' : 's'}; stacking waits for ${calPending === 1 ? 'it' : 'them'}.` : `${accepted} of ${lights.length} ${unit} will be used.`}</p>
      {policy !== 'off' && !pending && !s.scan && lights.length >= 2 && (
        <div className="note" style={{ marginTop: 8 }} data-testid="trail-status">
          {unscanned ? 'The frames have not been checked for trails yet.' : withTrails.length === 0 ? 'No airplane or satellite trails were found in these frames.'
            : <><strong style={{ color: 'var(--ink)', fontWeight: 550 }}>{withTrails.length} of {lights.length} {unit} {withTrails.length === 1 ? 'has' : 'have'} an airplane or satellite trail.</strong> {policy === 'reject' ? (p.settings.common.autoReject ? 'They are rejected and will not be stacked. Press P on one to use it anyway.' : 'Automatic rejection is off, so they will be stacked as they are.') : policy === 'erase' ? 'The trails are erased; the exposures are kept.' : 'Outlier rejection removes the trails while stacking.'} The Artifacts tab lists every trail.</>}
          {p.mode === 'trails' && st.trails.removeStreaks && (
            <div style={{ marginTop: 8 }}>
              <AnimatedSegmentedControl label="Exposures with a trail" value={st.trails.trailFrames ?? 'reject'} onChange={(v: 'reject' | 'erase') => s.setStack((x) => { x.trails.trailFrames = v; })} options={[{ value: 'reject', label: 'Reject the exposure', tip: 'The whole exposure is left out. The star trails get a short gap where it would have been.' }, { value: 'erase', label: 'Erase only the trail', tip: 'The exposure is kept and only the trail is removed from it. No gaps in the star trails.' }]} />
              <div className="hint" style={{ marginTop: 6 }}>{(st.trails.trailFrames ?? 'reject') === 'reject' ? 'Rejecting leaves a short gap in every star trail for each exposure left out.' : 'Erasing keeps every exposure, so the star trails stay unbroken.'}</div>
            </div>)}
        </div>)}
      {s.smart && !s.smart.pending && (
        <div className="smart" data-testid="smart">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}><strong>Recognised as {MODES[p.mode].title}</strong><LiquidGlassButton size="sm" variant="ghost" onClick={() => s.set({ smart: null })}>Dismiss</LiquidGlassButton></div>
          <ul>{s.smart.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
          {!p.result && <GlassDropdown label="Not right? Change the type" value={p.mode} onChange={(m) => s.setMode(m)} options={[{ value: 'trails', label: 'Star Trails' }, { value: 'deepsky', label: 'Deep Sky' }, { value: 'macro', label: 'Macro Focus' }]} />}
        </div>)}
      {s.smart?.pending && <div className="smart"><strong>Measuring your photographs</strong><span className="hint">The type of photography and any calibration frames are recognised once every file has been read.</span></div>}
      {p.result && (
        <div className="note" style={{ marginTop: 12 }} data-testid="last-stack">
          <div style={{ color: 'var(--ink)', fontWeight: 550 }}>Last stack</div>
          <div className="num">{p.result.summary}. {p.result.width} × {p.result.height} px, {new Date(p.result.createdAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}.</div>
          {(p.result.seconds || p.result.integration || p.result.noiseGain) && <div className="num" style={{ marginTop: 4 }}>{[p.result.seconds ? `Took ${hms(p.result.seconds)}` : '', p.result.integration ? `total exposure ${hms(p.result.integration)}` : '', p.result.noiseGain ? `background noise ${p.result.noiseGain.toFixed(1)}× lower than one frame` : ''].filter(Boolean).join(', ')}.</div>}
          <div style={{ display: 'flex', gap: 6, marginTop: 8, flexWrap: 'wrap' }}>
            <LiquidGlassButton size="sm" onClick={() => s.set({ modal: 'report' })} data-testid="open-report"><FileText />Report</LiquidGlassButton>
            <GlassMenuButton size="sm" disabled={running} tip="Stack the same frames another way and compare side by side" data-testid="compare-method" items={alternatives(p.mode, st).map((a): MenuItem => ({ label: a.label, onSelect: () => void s.stackAlt(a.label, a.mut) }))}><GitCompareArrows />Compare a method</GlassMenuButton>
          </div>
          {p.mode === 'trails' && leftOutForTrails > 0 && <div style={{ marginTop: 6 }} data-testid="trail-gaps">{leftOutForTrails} exposure{leftOutForTrails === 1 ? ' with a trail was' : 's with a trail were'} left out. If the gaps this leaves in the star trails bother you, choose “Erase only the trail” above and stack again.</div>}
          {s.job?.state === 'done' && s.job.warnings.length > 0 && <div style={{ color: 'var(--warn)', marginTop: 6 }}>{s.job.warnings.slice(0, 6).map((w, i) => <div key={i}>{w}</div>)}{s.job.warnings.length > 6 && <div>and {s.job.warnings.length - 6} more</div>}</div>}
        </div>)}
      {!pro && (<><div className="section-title">What Auto Stack does</div><ul style={{ paddingLeft: 18, display: 'grid', gap: 6 }} className="hint">{auto[p.mode].map((t) => <li key={t}>{t}</li>)}</ul>
        <p className="hint" style={{ marginTop: 12 }}>Switch to Professional at the top to set every parameter yourself. Your project stays as it is.</p></>)}
      {pro && (
        <div className="preset-row" data-testid="preset-row">
          <GlassMenuButton size="sm" disabled={running} items={presetItems} data-testid="presets" tip="Named sets of stacking settings"><SlidersHorizontal />Presets</GlassMenuButton>
          <div className="hint" data-testid="preset-note">{activePreset ? <><strong>{activePreset.name}.</strong> {activePreset.description}</> : 'Custom settings. Choose a preset to start from known values, or save these as your own.'}</div>
        </div>)}
      {pro && p.mode === 'trails' && (<>
        <div className="section-title">Blending</div>
        <GlassDropdown label="Blend mode" value={st.trails.blend} onChange={(v) => s.setStack((x) => { x.trails.blend = v; })} options={[{ value: 'lighten', label: 'Lighten (maximum)' }, { value: 'gapfill', label: 'Lighten with gap filling' }, { value: 'comet', label: 'Comet (fading trails)' }, { value: 'comet-reverse', label: 'Reverse comet' }]} />
        {st.trails.blend !== 'comet' && st.trails.blend !== 'comet-reverse' && <GlassToggle label="Clean background" hint="Averages the parts that do not change, so sky and foreground are not built from noise peaks" checked={st.trails.cleanBackground} onChange={(v) => s.setStack((x) => { x.trails.cleanBackground = v; })} />}
        <GlassToggle label="Equalise sky brightness" hint="Stops one brighter exposure from washing out the whole sky" checked={st.trails.equalize} onChange={(v) => s.setStack((x) => { x.trails.equalize = v; })} />
        {(st.trails.blend === 'comet' || st.trails.blend === 'comet-reverse') && <GlassSlider label="Trail fade per exposure" value={1 - st.trails.cometDecay} min={0.002} max={0.1} step={0.002} defaultValue={0.03} format={(v) => (v * 100).toFixed(1) + '%'} onChange={(v) => s.setStack((x) => { x.trails.cometDecay = 1 - v; }, false)} onStart={() => s.commit('Change stacking settings')} />}
        <div className="section-title">Airplane and satellite trails</div>
        <GlassToggle label="Detect and remove trails" checked={st.trails.removeStreaks} onChange={(v) => s.setStack((x) => { x.trails.removeStreaks = v; })} />
        <GlassSlider label="Detection threshold" disabled={!st.trails.removeStreaks} value={st.trails.streakSigma} min={3} max={14} step={0.5} defaultValue={6} format={(v) => `${v.toFixed(1)} σ`} onChange={(v) => s.setStack((x) => { x.trails.streakSigma = v; }, false)} onStart={() => s.commit('Change stacking settings')} />
        <GlassSlider label="Shortest trail to remove" disabled={!st.trails.removeStreaks} value={st.trails.streakMinLength} min={0.01} max={0.2} step={0.005} defaultValue={0.03} format={(v) => `${(v * 100).toFixed(1)}% of frame`} onChange={(v) => s.setStack((x) => { x.trails.streakMinLength = v; }, false)} onStart={() => s.commit('Change stacking settings')} />
        <Calibration kinds={['dark']} />
      </>)}
      {pro && p.mode === 'deepsky' && (<>
        <div className="section-title">Stacking</div>
        <GlassDropdown label="Method" value={st.deepsky.method} onChange={(v) => s.setStack((x) => { x.deepsky.method = v; })} options={[{ value: 'trimmed', label: 'Trimmed average (one pass)' }, { value: 'sigma', label: 'Kappa-sigma clipping (two passes)' }, { value: 'average', label: 'Average (no rejection)' }]} />
        {st.deepsky.method === 'sigma' && <GlassSlider label="Kappa" value={st.deepsky.kappa} min={1.5} max={5} step={0.1} defaultValue={2.5} format={(v) => `${v.toFixed(1)} σ`} onChange={(v) => s.setStack((x) => { x.deepsky.kappa = v; }, false)} onStart={() => s.commit('Change stacking settings')} />}
        {st.deepsky.method !== 'trimmed' && <GlassToggle label="Weight frames by quality" hint="Sharper, less noisy frames count for more" checked={st.deepsky.weighting} onChange={(v) => s.setStack((x) => { x.deepsky.weighting = v; })} />}
        <GlassToggle label="Match sky background" hint="Offsets each frame to the reference before rejection" checked={st.deepsky.normalize} onChange={(v) => s.setStack((x) => { x.deepsky.normalize = v; })} />
        <div className="section-title">Alignment</div>
        <GlassDropdown label="Transform" value={st.deepsky.transform} onChange={(v) => s.setStack((x) => { x.deepsky.transform = v; })} options={[{ value: 'similarity', label: 'Shift, rotation and scale' }, { value: 'affine', label: 'Affine (adds shear)' }]} />
        <GlassDropdown label="Resampling" value={st.deepsky.interpolation} onChange={(v) => s.setStack((x) => { x.deepsky.interpolation = v; })} options={[{ value: 'bilinear', label: 'Bilinear' }, { value: 'bicubic', label: 'Bicubic' }, { value: 'lanczos', label: 'Lanczos 3' }]} />
        <GlassSlider label="Star detection threshold" value={st.deepsky.detectSigma} min={3} max={12} step={0.5} defaultValue={5} format={(v) => `${v.toFixed(1)} σ`} onChange={(v) => s.setStack((x) => { x.deepsky.detectSigma = v; }, false)} onStart={() => s.commit('Change stacking settings')} />
        <GlassSlider label="Stars used per frame" value={st.deepsky.maxStars} min={40} max={400} step={10} defaultValue={200} format={(v) => String(Math.round(v))} onChange={(v) => s.setStack((x) => { x.deepsky.maxStars = Math.round(v); }, false)} onStart={() => s.commit('Change stacking settings')} />
        <div className="row"><div><div className="name">Reference frame</div><div className="hint">{refName ?? 'Best-scoring frame (automatic)'}</div></div>{refName && <LiquidGlassButton size="sm" variant="ghost" onClick={() => s.setStack((x) => { x.deepsky.referenceId = undefined; })}>Automatic</LiquidGlassButton>}</div>
        <Calibration kinds={['dark', 'flat', 'bias']} />
      </>)}
      {pro && p.mode === 'macro' && (<>
        <div className="section-title">Fusion</div>
        <GlassDropdown label="Method" value={st.macro.method} onChange={(v) => s.setStack((x) => { x.macro.method = v; })} options={[{ value: 'pyramid', label: 'Pyramid (maximum detail)' }, { value: 'weighted', label: 'Weighted average (smooth)' }]} />
        {st.macro.method === 'pyramid' && <GlassToggle label="Suppress halos" hint="Keeps every fused pixel within the range of the source slices" checked={st.macro.haloClamp} onChange={(v) => s.setStack((x) => { x.macro.haloClamp = v; })} />}
        {st.macro.method === 'pyramid' ? <GlassSlider label="Pyramid levels" value={st.macro.levels} min={0} max={8} step={1} defaultValue={0} format={(v) => (v === 0 ? 'Automatic' : String(v))} onChange={(v) => s.setStack((x) => { x.macro.levels = Math.round(v); }, false)} onStart={() => s.commit('Change stacking settings')} />
          : (<><GlassSlider label="Smoothing radius" value={st.macro.radius} min={1} max={16} step={0.5} defaultValue={4} format={(v) => `${v.toFixed(1)} px`} onChange={(v) => s.setStack((x) => { x.macro.radius = v; }, false)} onStart={() => s.commit('Change stacking settings')} />
            <GlassSlider label="Sharpness weighting" value={st.macro.sharpPower} min={1} max={10} step={0.5} defaultValue={4} format={(v) => v.toFixed(1)} onChange={(v) => s.setStack((x) => { x.macro.sharpPower = v; }, false)} onStart={() => s.commit('Change stacking settings')} /></>)}
        <div className="section-title">Alignment</div>
        <GlassToggle label="Align slices" hint="Corrects drift, rotation and focus breathing" checked={st.macro.align} onChange={(v) => s.setStack((x) => { x.macro.align = v; })} />
        <GlassToggle label="Match exposure" hint="Evens out flash or shutter variation" checked={st.macro.matchExposure} onChange={(v) => s.setStack((x) => { x.macro.matchExposure = v; })} />
      </>)}
      {pro && (<>
        <div className="section-title">Frames</div>
        <GlassToggle label="Reject outlier frames before stacking" checked={st.common.autoReject} onChange={(v) => s.setStack((x) => { x.common.autoReject = v; })} />
        <LiquidGlassButton size="sm" block disabled={!lights.length || pending > 0} onClick={() => s.autoSelect()}>Check frames now</LiquidGlassButton>
        <GlassDropdown label="RAW demosaicing" value={st.common.demosaic} onChange={(v) => s.setStack((x) => { x.common.demosaic = v; })} options={[{ value: 'quality', label: 'Quality (AHD)' }, { value: 'fast', label: 'Fast (bilinear)' }]} />
        <div className="section-title">Processing</div>
        <div className="note num">{s.sys ? `CPU, ${s.sys.threads} worker thread${s.sys.threads === 1 ? '' : 's'}. ` : ''}{s.sys?.compute.gpuNote}</div>
      </>)}
    </div>
  );
}

export function ArtifactsPanel() {
  const s = useApp(); const p = s.project!; const items = p.frames.flatMap((f) => (f.detections ?? []).map((d) => ({ f, d }))); const masked = p.frames.filter((f) => f.masks?.length);
  const viewable = p.mode === 'trails';
  return (
    <div className="side-body scroll">
      <div className="section-title" style={{ marginTop: 4 }}>Detected trails</div>
      {items.length === 0 && <p className="hint">{p.mode === 'macro' ? 'Trail detection applies to night-sky stacks.' : p.result ? (p.mode === 'deepsky' && p.settings.deepsky.method !== 'sigma' ? 'This method removes trails without listing them. Kappa-sigma clipping reports each trail it rejects.' : 'No airplane or satellite trails were found in the last stack.') : 'Trails are detected while stacking. They will be listed here.'}</p>}
      {items.map(({ f, d }) => (
        <div className="det" key={d.id}>
          {d.kind === 'airplane' ? <Plane size={16} /> : <Satellite size={16} />}
          <button className="w" style={{ textAlign: 'left' }} onClick={() => { s.select(f.id); s.set({ showResult: false, compare: false }); }}><div>{d.kind === 'airplane' ? 'Airplane' : 'Satellite'}</div><div>{f.name}</div></button>
          {viewable ? <LiquidGlassButton size="sm" active={d.enabled} tip={d.enabled ? 'Removed from the stack. Click to keep it.' : 'Kept in the stack. Click to remove it.'} onClick={() => s.toggleDetection(f.id, d.id)}>{d.enabled ? 'Removed' : 'Kept'}</LiquidGlassButton> : <span className="pill">Rejected</span>}
        </div>))}
      {viewable && items.length > 0 && <p className="hint" style={{ marginTop: 10 }}>A trail you want to keep, such as a meteor, can be switched to Kept. Changes take effect when you stack again.</p>}
      <div className="section-title">Painted masks</div>
      <p className="hint">{p.mode === 'trails' ? (masked.length ? `${masked.length} frame${masked.length === 1 ? ' has' : 's have'} painted masks. Masked areas of those frames are left out of the blend.` : 'Select a source frame, choose the Mask tool and paint over anything the detector missed, such as a headlamp.') : 'Painted masks are used by Star Trails stacking.'}</p>
      {masked.length > 0 && <LiquidGlassButton size="sm" style={{ marginTop: 8 }} onClick={() => masked.forEach((f) => s.clearMasks(f.id))}>Remove all masks</LiquidGlassButton>}
      <div className="section-title">Retouching</div>
      <p className="hint">{p.retouch.length ? `${p.retouch.length} heal or clone stroke${p.retouch.length === 1 ? '' : 's'} on the stacked image.` : 'Use Heal or Clone on the stacked image to remove what is left: dust, a hot pixel, a stray light.'}</p>
      {p.retouch.length > 0 && <LiquidGlassButton size="sm" style={{ marginTop: 8 }} onClick={s.clearRetouch}>Remove all retouching</LiquidGlassButton>}
      {(items.length > 0 || masked.length > 0) && p.result && <LiquidGlassButton block style={{ marginTop: 16 }} disabled={s.job?.state === 'running'} onClick={s.startStack}><Sparkles />Stack again</LiquidGlassButton>}
    </div>
  );
}
