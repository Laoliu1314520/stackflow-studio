// Right sidebar: stacking controls (beginner and professional), tone adjustments with histogram, artifact review.
import { Plane, RotateCcw, Satellite, Sparkles, Wand2 } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { adjustParams, applyAdjust } from '../shared/adjust';
import { defaultAdjustments, type Adjustments, type FrameKind } from '../shared/types';
import { GlassDropdown, GlassSlider, GlassToggle, LiquidGlassButton } from './glass';
import { MODES, useApp } from './store';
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
      <GlassSlider label="Saturation" value={a.saturation} min={0} max={2} step={0.01} defaultValue={d.saturation} format={pct} onChange={set('saturation')} onStart={start} />
      <GlassSlider label="Temperature" value={a.temperature} min={-1} max={1} step={0.01} defaultValue={d.temperature} format={signed} onChange={set('temperature')} onStart={start} />
      <GlassSlider label="Tint" value={a.tint} min={-1} max={1} step={0.01} defaultValue={d.tint} format={signed} onChange={set('tint')} onStart={start} />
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

export function StackPanel() {
  const s = useApp(); const p = s.project!; const st = p.settings; const lights = p.frames.filter((f) => f.kind === 'light'); const accepted = lights.filter((f) => f.flag === 'accepted' && f.status !== 'error').length; const pending = lights.filter((f) => f.status === 'pending').length;
  const running = s.job?.state === 'running'; const pro = p.experience === 'pro'; const unit = MODES[p.mode].unit;
  const auto: Record<string, string[]> = {
    trails: ['Every exposure is blended with a lighten (maximum) blend.', 'Airplane and satellite trails are found by comparing each exposure with its neighbours, then masked.', 'Exposures much brighter than the rest are left out.'],
    deepsky: ['The sharpest frame becomes the alignment reference.', 'Stars are matched in every frame; frames are shifted and rotated into place.', 'The brightest and darkest value of every pixel are discarded before averaging, which removes satellite trails and hot pixels.', 'Blurred or clouded frames are left out.'],
    macro: ['Each slice is aligned to the previous one, correcting drift and focus breathing.', 'Slices are fused with a Laplacian pyramid so every detail comes from its sharpest slice.', 'The border that not every slice covers is cropped.'],
  };
  const refName = st.deepsky.referenceId ? lights.find((f) => f.id === st.deepsky.referenceId)?.name : undefined;
  return (
    <div className="side-body scroll">
      <LiquidGlassButton variant="primary" size="lg" block disabled={running || accepted < 2 || pending > 0} onClick={s.startStack} tip="Stack the accepted frames" kbd="Ctrl+Enter" data-testid="stack-button"><Sparkles />{pro ? 'Stack' : 'Auto Stack'}</LiquidGlassButton>
      <p className="hint num" style={{ margin: '10px 2px 2px' }}>{lights.length === 0 ? `Import ${unit} to begin.` : pending ? `Reading files: ${lights.length - pending} of ${lights.length} ready.` : `${accepted} of ${lights.length} ${unit} will be used.`}</p>
      {p.result && (
        <div className="note" style={{ marginTop: 12 }} data-testid="last-stack">
          <div style={{ color: 'var(--ink)', fontWeight: 550 }}>Last stack</div>
          <div className="num">{p.result.summary}. {p.result.width} × {p.result.height} px, {new Date(p.result.createdAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}.</div>
          {s.job?.state === 'done' && s.job.warnings.length > 0 && <div style={{ color: 'var(--warn)', marginTop: 6 }}>{s.job.warnings.slice(0, 6).map((w, i) => <div key={i}>{w}</div>)}{s.job.warnings.length > 6 && <div>and {s.job.warnings.length - 6} more</div>}</div>}
        </div>)}
      {!pro && (<><div className="section-title">What Auto Stack does</div><ul style={{ paddingLeft: 18, display: 'grid', gap: 6 }} className="hint">{auto[p.mode].map((t) => <li key={t}>{t}</li>)}</ul>
        <p className="hint" style={{ marginTop: 12 }}>Switch to Professional at the top to set every parameter yourself. Your project stays as it is.</p></>)}
      {pro && p.mode === 'trails' && (<>
        <div className="section-title">Blending</div>
        <GlassDropdown label="Blend mode" value={st.trails.blend} onChange={(v) => s.setStack((x) => { x.trails.blend = v; })} options={[{ value: 'lighten', label: 'Lighten (maximum)' }, { value: 'gapfill', label: 'Lighten with gap filling' }, { value: 'comet', label: 'Comet (fading trails)' }]} />
        {st.trails.blend === 'comet' && <GlassSlider label="Trail fade per exposure" value={1 - st.trails.cometDecay} min={0.002} max={0.1} step={0.002} defaultValue={0.03} format={(v) => (v * 100).toFixed(1) + '%'} onChange={(v) => s.setStack((x) => { x.trails.cometDecay = 1 - v; }, false)} onStart={() => s.commit('Change stacking settings')} />}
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
