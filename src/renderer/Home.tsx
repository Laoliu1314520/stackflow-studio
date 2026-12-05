// Home workspace: three stacking modes as large photographic cards, plus recent projects.
import { motion } from 'motion/react';
import { useState } from 'react';
import type { Mode } from '../shared/types';
import { mediaUrl, sf } from './api';
import { GlassCard, LiquidGlassButton, SPRING } from './glass';
import { MODES, useApp } from './store';
import { ToolCards } from './Tools';
import trailsArt from './assets/trails.jpg';
import deepArt from './assets/deepsky.jpg';
import macroArt from './assets/macro.jpg';

const ART: Record<Mode, string> = { trails: trailsArt, deepsky: deepArt, macro: macroArt };
const ago = (t: number) => { const d = (Date.now() - t) / 86400000; return d < 1 ? 'Today' : d < 2 ? 'Yesterday' : new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }); };

function ModeCard({ mode }: { mode: Mode }) {
  const s = useApp(); const [drop, setDrop] = useState(false); const mine = s.settings.recent.find((r) => r.mode === mode && r.thumb);
  const start = (paths?: string[]) => s.startProject(mode, paths);
  return (
    <motion.div layoutId={`ws-${mode}`} transition={SPRING.space} className={`mode-card${drop ? ' dropping' : ''}`} data-testid={`mode-${mode}`}
      onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDrop(true); } }} onDragLeave={() => setDrop(false)}
      onDrop={async (e) => { e.preventDefault(); e.stopPropagation(); setDrop(false); const paths = [...e.dataTransfer.files].map((f) => sf.pathOf(f)).filter(Boolean); if (paths.length) await start(await sf.expandPaths(paths)); }}>
      <img src={mine?.thumb ? mediaUrl(mine.thumb) : ART[mode]} alt="" draggable={false} onError={(e) => { e.currentTarget.src = ART[mode]; }} />
      {mine && <span className="pill yours" style={{ background: 'rgba(16,18,22,.55)', color: '#fff' }}>From your project {mine.name}</span>}
      <GlassCard className="mode-plate" data-lg-over="dark">
        <h2>{MODES[mode].title}</h2><p>{MODES[mode].blurb}</p>
        <LiquidGlassButton variant="primary" onClick={() => start()}>Start {MODES[mode].title}</LiquidGlassButton>
      </GlassCard>
    </motion.div>
  );
}

export function Home() {
  const s = useApp(); const recent = s.settings.recent; const [drop, setDrop] = useState(false);
  const onDrop = async (e: React.DragEvent) => { e.preventDefault(); setDrop(false); const paths = [...e.dataTransfer.files].map((f) => sf.pathOf(f)).filter(Boolean); if (paths.length) await s.smartImport(await sf.expandPaths(paths)); };
  return (
    <motion.div className={`home scroll${drop ? ' dropping' : ''}`} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.22 }}
      onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDrop(true); } }} onDragLeave={(e) => { if (e.currentTarget === e.target) setDrop(false); }} onDrop={onDrop}>
      <div className="home-inner">
        <header><h1>What are you stacking?</h1><p className="home-lead">Choose a mode, import your photographs and press Auto Stack. Or drop a whole folder anywhere on this page and let StackFlow sort it.</p></header>
        {s.autosaves.length > 0 && <section style={{ display: 'grid', gap: 10 }}>{s.autosaves.map((a) => (
          <GlassCard flat className="recover" key={a.id} data-testid="recover">
            <div><div style={{ fontWeight: 550 }}>Unsaved work found: {a.name}</div><div className="hint num">{MODES[a.mode].title}, {a.frames} frames, last autosaved {new Date(a.savedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}. The stacked image itself is not autosaved.</div></div>
            <div style={{ display: 'flex', gap: 8 }}><LiquidGlassButton size="sm" variant="ghost" onClick={() => s.discardAutosave(a.id)}>Discard</LiquidGlassButton><LiquidGlassButton size="sm" variant="primary" onClick={() => s.recover(a.id)}>Recover</LiquidGlassButton></div>
          </GlassCard>))}</section>}
        <div className="cards">{(['trails', 'deepsky', 'macro'] as Mode[]).map((m) => <ModeCard key={m} mode={m} />)}</div>
        <GlassCard flat className="dropzone" data-testid="dropzone">
          <div><div style={{ fontWeight: 550 }}>Smart import</div><div className="hint">Drop a folder here, or choose one. Light, dark, flat and bias frames are sorted, the type of photography is recognised, and every frame gets a quality score with reasons. Then press Auto Stack.</div></div>
          <LiquidGlassButton onClick={() => s.smartImport()}>Choose a folder</LiquidGlassButton>
        </GlassCard>
        <ToolCards />
        <section>
          <div className="recent-head"><h2>Recent projects</h2>{s.project && <LiquidGlassButton size="sm" onClick={() => s.set({ view: 'editor' })}>Return to {s.project.name}</LiquidGlassButton>}</div>
          {recent.length === 0 ? <GlassCard flat className="empty-note" style={{ marginTop: 14 }}>Projects you save appear here with a preview of the stacked image.</GlassCard> : (
            <div className="recents">{recent.map((r) => (
              <motion.button key={r.path} className="recent glass flat" whileHover={{ y: -3 }} whileTap={{ scale: 0.98 }} transition={SPRING.hover} onClick={() => s.open(r.path)} title={r.path}>
                <div className="thumb">{r.thumb ? <img src={mediaUrl(r.thumb)} alt="" draggable={false} onError={(e) => { e.currentTarget.src = ART[r.mode]; }} /> : <img src={ART[r.mode]} alt="" draggable={false} />}</div>
                <div className="t">{r.name}</div><div className="s">{MODES[r.mode].title}, {ago(r.updatedAt)}</div>
              </motion.button>))}</div>)}
        </section>
        <footer className="home-foot"><span>Version {s.version}</span>{s.sys && <span>{s.sys.cpuModel}, {s.sys.threads} worker thread{s.sys.threads === 1 ? '' : 's'}, {(s.sys.ramTotal / 2 ** 30).toFixed(0)} GB memory</span>}<span>Card pictures are simulated stacks rendered by the engine; each is replaced by your own latest result.</span></footer>
      </div>
    </motion.div>
  );
}
