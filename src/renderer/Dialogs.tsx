// Settings, export and keyboard-shortcut dialogs.
import { usageLimits, type Usage } from '../shared/types';
import { useEffect, useState } from 'react';
import type { ExportOptions } from '../shared/types';
import { sf } from './api';
import { AnimatedSegmentedControl, GlassDropdown, GlassModal, GlassSlider, GlassToggle, LiquidGlassButton } from './glass';
import { assess, hms, MODES, useApp } from './store';
import { MaterialControls } from './liquid/Lab';
import { QUALITIES } from '../shared/liquid';

export const SHORTCUTS: [string, string][] = [
  ['Import photographs', 'Ctrl+I'], ['Open project', 'Ctrl+O'], ['Save project / Save as', 'Ctrl+S / Ctrl+Shift+S'], ['Export image', 'Ctrl+E'], ['Stack', 'Ctrl+Enter'], ['Cancel stacking, close dialog, leave tool', 'Esc'],
  ['Undo / Redo', 'Ctrl+Z / Ctrl+Y'], ['Previous / next frame', '← / →'], ['Accept / reject selected frame', 'P / X'], ['Show frame or result', 'R'], ['Compare frame with result', 'B'], ['Pixel inspector', 'I'],
  ['Pan, Crop, Mask, Heal, Clone', 'H, C, M, J, S'], ['Brush smaller / larger', '[ / ]'], ['Zoom in / out', '+ / −'], ['Fit to window / actual pixels', 'F / 1'], ['Pan while another tool is active', 'Hold Space'], ['Hide or show all panels', 'Tab'], ['Settings', 'Ctrl+,'],
];

export function SettingsDialog() {
  const s = useApp(); const st = s.settings; const open = s.modal === 'settings'; const [threads, setThreads] = useState(st.threads); const [mem, setMem] = useState(st.memoryGb); const [usage, setUsage] = useState<Usage>(st.usage ?? 'balanced');
  const [cache, setCache] = useState<{ bytes: number; files: number; path: string } | null>(null);
  useEffect(() => { if (open) { setThreads(st.threads); setMem(st.memoryGb); setUsage(st.usage ?? 'balanced'); setCache(null); void sf.cacheInfo().then(setCache); } }, [open]);
  const cores = navigator.hardwareConcurrency || 8; const ramGb = s.sys ? Math.round(s.sys.ramTotal / 2 ** 30) : 16; const perfChanged = threads !== st.threads || mem !== st.memoryGb || usage !== (st.usage ?? 'balanced'); const auto = usageLimits(usage, cores, ramGb); const running = s.job?.state === 'running';
  const applyPerf = async () => { await s.setSettings({ threads, memoryGb: mem, usage }); await sf.restartEngine(); };
  return (
    <GlassModal open={open} title="Settings" onClose={() => s.set({ modal: null })}>
      <div className="section-title">Appearance</div>
      <div className="row"><div className="name">Theme</div><AnimatedSegmentedControl label="Theme" value={st.theme} onChange={(theme) => s.setSettings({ theme })} options={[{ value: 'system', label: 'System' }, { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }]} /></div>
      <div className="row"><div><div className="name">Motion</div><div className="hint">Reduced motion replaces springs and transitions with instant changes.</div></div><AnimatedSegmentedControl label="Motion" value={st.reducedMotion} onChange={(reducedMotion) => s.setSettings({ reducedMotion })} options={[{ value: 'system', label: 'System' }, { value: 'off', label: 'Full' }, { value: 'on', label: 'Reduced' }]} /></div>
      <GlassToggle label="Reduce transparency" hint="Plain solid panels instead of glass. The lightest look, for any computer." checked={st.reducedTransparency} onChange={(reducedTransparency) => s.setSettings({ reducedTransparency })} />
      <GlassToggle label="Lighten the look when drawing is slow" hint={s.lite ? 'In effect now: this computer drew the window at fewer than about 30 pictures a second even with the simplest glass, so plain panels are shown until the program is closed.' : s.glassLevel !== 'high' && (st.glass?.quality ?? 'auto') === 'auto' ? `In effect now: drawing was slow, so the glass is rendered at the ${QUALITIES[s.glassLevel].label} level until the program is closed.` : 'The program measures how fast the window is drawn, above all while something scrolls. Below about 30 pictures a second the glass is rendered more simply, one level at a time, and at the last step replaced by plain panels for the session.'} checked={st.autoLite !== false} onChange={(autoLite) => { s.setSettings({ autoLite }); if (!autoLite) s.set({ lite: false, glassLevel: 'high' }); }} disabled={st.reducedTransparency} />
      <div className="section-title">Glass</div>
      <MaterialControls />
      <div className="row"><div><div className="name">Material laboratory</div><div className="hint">Every property of the glass on a slider, over a grid, a photograph and a moving backdrop.</div></div><LiquidGlassButton data-testid="open-lab" onClick={() => s.set({ modal: null, view: 'lab' })}>Open</LiquidGlassButton></div>
      <div className="section-title">New projects</div>
      <div className="row"><div><div className="name">Start in</div><div className="hint">Beginner chooses every parameter for you. You can switch at any time.</div></div><AnimatedSegmentedControl label="Default experience" value={st.experience} onChange={(experience) => s.setSettings({ experience })} options={[{ value: 'beginner', label: 'Beginner' }, { value: 'pro', label: 'Professional' }]} /></div>
      <div className="section-title">Processing</div>
      <div className="row"><div><div className="name">Use of this computer</div><div className="hint" data-testid="usage-hint">{usage === 'light' ? 'A quarter of the processor. Slowest, and the computer stays free for other work.' : usage === 'full' ? 'All processor threads but one. Fastest; other programs will feel slower while a stack runs.' : 'Half of the processor. The usual choice.'} Automatic now means {auto.threads} thread{auto.threads === 1 ? '' : 's'} and {auto.memoryGb.toFixed(0)} GB. Processing always runs at low priority, and its workers are shut down when idle.</div></div><AnimatedSegmentedControl label="Use of this computer" value={usage} onChange={(v: Usage) => setUsage(v)} options={[{ value: 'light', label: 'Low' }, { value: 'balanced', label: 'Medium' }, { value: 'full', label: 'High' }]} /></div>
      <GlassSlider label="Worker threads" value={threads} min={0} max={cores} step={1} format={(v) => (v === 0 ? `Automatic (${auto.threads})` : String(v))} onChange={(v) => setThreads(Math.round(v))} />
      <GlassSlider label="Memory for stacking" value={mem} min={0} max={Math.max(4, ramGb - 4)} step={1} format={(v) => (v === 0 ? `Automatic (${auto.memoryGb.toFixed(0)} GB)` : `${v} GB`)} onChange={(v) => setMem(Math.round(v))} />
      {perfChanged && <div className="row"><div className="hint">{running ? 'Finish or cancel the running stack before applying.' : 'Applying restarts the processing engine. The stacked image must then be recreated.'}</div><LiquidGlassButton size="sm" variant="primary" disabled={running} onClick={applyPerf}>Apply</LiquidGlassButton></div>}
      <div className="note num" style={{ marginTop: 8 }}>
        {s.sys && <div>Processor: {s.sys.cpuModel}. Memory: {ramGb} GB.</div>}
        <div>Display GPU: {s.displayGpu || 'unknown'}.</div>
        <div style={{ marginTop: 6 }}>GPU selection is not available: {s.sys?.compute.gpuNote ?? 'stacking runs on the CPU in this version.'}</div>
      </div>
      <div className="section-title">Disk cache</div>
      <div className="row"><div><div className="name num">{cache ? `${(cache.bytes / 2 ** 20).toFixed(1)} MB in ${cache.files} files` : 'Measuring'}</div><div className="hint">Thumbnails and measurements of imported frames. They are recreated when needed; your photographs and projects are not touched.</div></div><LiquidGlassButton size="sm" disabled={!cache || running} onClick={async () => { const r = await sf.cacheClear(); setCache({ ...cache!, ...r }); s.toast('success', 'Thumbnail cache cleared.'); }}>Clear</LiquidGlassButton></div>
      <div className="section-title">When a stack finishes</div>
      <GlassToggle label="Notify me" hint="If StackFlow Studio is in the background, its taskbar button flashes and a system notification appears. Nothing else happens: the computer is never shut down or put to sleep." checked={st.notifyDone !== false} onChange={(notifyDone) => s.setSettings({ notifyDone })} />
      <div className="section-title">Help</div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <LiquidGlassButton size="sm" data-testid="open-guide" onClick={async () => { if (!(await sf.openGuide())) s.toast('error', 'The user guide is missing from this installation.'); }}>User guide</LiquidGlassButton>
        <LiquidGlassButton size="sm" onClick={() => s.set({ modal: 'shortcuts' })}>Show keyboard shortcuts</LiquidGlassButton>
        <LiquidGlassButton size="sm" onClick={s.saveDiagnostics} data-testid="save-diagnostics" tip="Version, hardware, settings and a colour check. No file names or photographs.">Save diagnostics report…</LiquidGlassButton>
      </div>
    </GlassModal>
  );
}

export function ShortcutsDialog() {
  const s = useApp();
  return <GlassModal open={s.modal === 'shortcuts'} title="Keyboard shortcuts" onClose={() => s.set({ modal: null })}><div className="kbd-list">{SHORTCUTS.map(([a, k]) => [<span key={a}>{a}</span>, <kbd key={a + 'k'}>{k}</kbd>])}</div></GlassModal>;
}

export function ExportDialog() {
  const s = useApp(); const p = s.project; const open = s.modal === 'export'; const [format, setFormat] = useState<ExportOptions['format']>(s.settings.exportFormat); const [quality, setQuality] = useState(92); const [adj, setAdj] = useState(true); const [crop, setCrop] = useState(true);
  useEffect(() => { if (open) setFormat(s.settings.exportFormat); }, [open]);
  if (!p?.result) return <GlassModal open={open} title="Export image" onClose={() => s.set({ modal: null })}><p className="hint">Stack your frames first. The stacked image can then be exported.</p></GlassModal>;
  const linear = format === 'tiff32' || format === 'fits'; const w = crop && p.crop ? p.crop.w : p.result.width, h = crop && p.crop ? p.crop.h : p.result.height;
  const about: Record<ExportOptions['format'], string> = { tiff16: '16 bits per channel, sRGB, with an embedded colour profile. The usual choice for further editing.', tiff32: '32-bit floating point, linear light. The untouched stack data for processing in other software.', png16: '16 bits per channel, sRGB, lossless.', jpeg: '8 bits per channel, sRGB. For sharing.', fits: '32-bit floating point, linear light, RGB planes. For astronomy software.' };
  return (
    <GlassModal open={open} title="Export image" onClose={() => s.set({ modal: null })} width={520}
      footer={<><LiquidGlassButton onClick={() => s.set({ modal: null })}>Cancel</LiquidGlassButton><LiquidGlassButton variant="primary" data-testid="export-go" onClick={() => s.exportImage({ format, quality, applyAdjustments: adj, applyCrop: crop })}>Export…</LiquidGlassButton></>}>
      <GlassDropdown label="Format" value={format} onChange={setFormat} options={[{ value: 'tiff16', label: 'TIFF, 16-bit' }, { value: 'tiff32', label: 'TIFF, 32-bit float (linear)' }, { value: 'png16', label: 'PNG, 16-bit' }, { value: 'jpeg', label: 'JPEG' }, { value: 'fits', label: 'FITS, 32-bit float (linear)' }]} />
      <p className="hint">{about[format]}</p>
      {format === 'jpeg' && <GlassSlider label="Quality" value={quality} min={50} max={100} step={1} format={(v) => String(Math.round(v))} onChange={setQuality} />}
      <GlassToggle label="Apply tone adjustments" hint={linear ? 'Linear formats always contain the unadjusted stack data.' : 'Exposure, stretch, contrast and colour as shown on screen.'} checked={adj && !linear} disabled={linear} onChange={setAdj} />
      <GlassToggle label="Apply crop" hint={p.crop ? undefined : 'No crop is set.'} checked={crop && !!p.crop} disabled={!p.crop} onChange={setCrop} />
      <div className="note num" style={{ marginTop: 8 }}>Output size: {Math.round(w)} × {Math.round(h)} pixels.</div>
    </GlassModal>
  );
}

/** Processing report: what was stacked, how, what was left out and why. Can be saved as a Markdown file. */
export function PresetDialog() {
  const s = useApp(); const p = s.project; const open = s.modal === 'preset'; const [name, setName] = useState(''); useEffect(() => { if (open) setName(''); }, [open]);
  const mine = (s.settings.presets ?? []).filter((x) => x.mode === p?.mode); const clash = mine.some((x) => x.name.toLowerCase() === name.trim().toLowerCase());
  return (
    <GlassModal open={open} title="Save settings as a preset" onClose={() => s.set({ modal: null })} width={480}
      footer={<><LiquidGlassButton onClick={() => s.set({ modal: null })}>Cancel</LiquidGlassButton><LiquidGlassButton variant="primary" disabled={!name.trim()} onClick={() => s.savePreset(name)} data-testid="preset-save">{clash ? 'Replace preset' : 'Save preset'}</LiquidGlassButton></>}>
      <p className="hint" style={{ marginTop: 0 }}>Saves the current {p ? MODES[p.mode].title : ''} stacking settings under a name. Presets are kept with the application settings and are offered in every {p ? MODES[p.mode].title : ''} project.</p>
      <input className="text-input nodrag" data-testid="preset-name" aria-label="Preset name" placeholder="Preset name" value={name} maxLength={60} autoFocus spellCheck={false} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter' && name.trim()) void s.savePreset(name); if (e.key === 'Escape') s.set({ modal: null }); }} />
      {mine.length > 0 && (<>
        <div className="section-title">Your presets</div>
        {mine.map((x) => <div className="row" key={x.id}><div className="name">{x.name}</div><LiquidGlassButton size="sm" onClick={() => s.deletePreset(x.id)} aria-label={`Delete preset ${x.name}`}>Delete</LiquidGlassButton></div>)}
      </>)}
    </GlassModal>
  );
}

export function ReportDialog() {
  const s = useApp(); const p = s.project; const open = s.modal === 'report'; const r = p?.result;
  if (!p || !r) return <GlassModal open={open} title="Processing report" onClose={() => s.set({ modal: null })}><p className="hint">There is no stack to report on yet.</p></GlassModal>;
  const a = assess(p); const lights = p.frames.filter((f) => f.kind === 'light'); const rejected = lights.filter((f) => f.flag === 'rejected'); const flagged = lights.filter((f) => f.flag === 'accepted' && (a.get(f.id)?.issues.length || f.detections?.length || f.masks?.length));
  const cal = (['dark', 'flat', 'bias'] as const).map((k) => `${p.frames.filter((f) => f.kind === k).length} ${k}`).filter((x) => !x.startsWith('0'));
  return (
    <GlassModal open={open} title="Processing report" onClose={() => s.set({ modal: null })} width={720} footer={<><LiquidGlassButton onClick={() => s.set({ modal: null })}>Close</LiquidGlassButton><LiquidGlassButton variant="primary" onClick={s.saveReport} data-testid="save-report">Save report…</LiquidGlassButton></>}>
      <div className="report" data-testid="report">
        <section><h3>{p.name}</h3><ul className="num">
          <li>{r.summary}.</li><li>{MODES[p.mode].title}, {p.experience === 'beginner' ? 'automatic settings' : 'professional settings'}. {r.width} × {r.height} pixels.</li>
          {r.seconds !== undefined && <li>Processing time {hms(r.seconds)}.</li>}{r.integration ? <li>Total exposure of the frames used: {hms(r.integration)}.</li> : null}
          {r.noiseGain ? <li>Measured background noise is {r.noiseGain.toFixed(1)} times lower than in a typical single frame{p.mode === 'deepsky' ? ` (ideal for ${r.frames} equal frames: ${Math.sqrt(r.frames).toFixed(1)})` : ''}.</li> : null}
          {cal.length > 0 && <li>Calibration frames: {cal.join(', ')}.</li>}{p.background?.enabled && <li>Sky gradient removed.</li>}
        </ul></section>
        <section><h3>Frames</h3><p className="hint num">{lights.length - rejected.length} used and {rejected.length} rejected, of {lights.length}.</p>
          {rejected.length + flagged.length > 0 && <table><thead><tr><th>Frame</th><th>Score</th><th>Status</th><th>Why</th></tr></thead><tbody>
            {[...rejected, ...flagged].slice(0, 200).map((f) => <tr key={f.id}><td>{f.name}</td><td className="num">{a.get(f.id)?.score ?? ''}</td><td>{f.flag === 'rejected' ? (f.autoReason ? 'Rejected automatically' : 'Rejected by you') : 'Used'}</td>
              <td>{[f.autoReason, ...(a.get(f.id)?.issues.map((i) => i.text) ?? []), ...(f.detections ?? []).map((d) => `${d.kind === 'airplane' ? 'Airplane' : 'Satellite'} trail ${d.enabled ? 'removed' : 'kept'}`), f.masks?.length ? 'Painted mask' : ''].filter((x, i, arr) => x && arr.indexOf(x) === i).join('; ')}</td></tr>)}
          </tbody></table>}</section>
        {r.dropped?.length ? <section><h3>Left out during stacking</h3><ul>{r.dropped.map((d) => <li key={d.name}>{d.name}: {d.reason}</li>)}</ul></section> : null}
        {s.job?.state === 'done' && s.job.warnings.length > 0 && <section><h3>Warnings</h3><ul>{s.job.warnings.slice(0, 50).map((w, i) => <li key={i}>{w}</li>)}</ul></section>}
        <p className="hint">Source photographs were only read. Adjustments, crop and retouching are stored in the project and do not alter the stacked data.</p>
      </div>
    </GlassModal>
  );
}
