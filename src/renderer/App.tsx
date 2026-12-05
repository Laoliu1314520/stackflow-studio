// Application shell: theme, motion and transparency preferences, global shortcuts, toasts.
import { AnimatePresence, LayoutGroup, motion, MotionConfig } from 'motion/react';
import { useEffect, useState } from 'react';
import { sf } from './api';
import { ExportDialog, ReportDialog, SettingsDialog, ShortcutsDialog, PresetDialog } from './Dialogs';
import { Editor, TopBar } from './Editor';
import { GlassCard, GlassContextMenu, GlassTooltipLayer, LiquidGlassButton, SPRING } from './glass';
import { Home } from './Home';
import { drawsSlowly } from '../shared/types';
import { useApp, type Tool } from './store';
import { ToolsView } from './Tools';
import { viewerRef } from './Viewer';

function useMedia(q: string): boolean { const [m, setM] = useState(() => matchMedia(q).matches); useEffect(() => { const mq = matchMedia(q); const f = () => setM(mq.matches); mq.addEventListener('change', f); return () => mq.removeEventListener('change', f); }, [q]); return m; }

function useShortcuts(): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const s = useApp.getState(); const t = e.target as HTMLElement; const typing = t.tagName === 'INPUT' || t.tagName === 'TEXTAREA'; const ctrl = e.ctrlKey || e.metaKey; const k = e.key.toLowerCase(); const ed = s.view === 'editor' && !!s.project; const v = viewerRef.current;
      const done = () => { e.preventDefault(); };
      if (ctrl) {
        if (k === ',') { s.set({ modal: 'settings' }); return done(); } if (k === 'o') { void s.open(); return done(); }
        if (!ed) return;
        if (k === 'a') { if (!typing && !s.modal) { s.pickAll(); done(); } return; }
        if (k === 's') { void s.save(e.shiftKey); return done(); } if (k === 'i') { void s.importDialog('light'); return done(); } if (k === 'e') { s.set({ modal: 'export' }); return done(); }
        if (k === 'enter') { void s.startStack(); return done(); } if (k === 'z' && !e.shiftKey) { if (!typing) { void s.undo(); done(); } return; } if (k === 'y' || (k === 'z' && e.shiftKey)) { if (!typing) { void s.redo(); done(); } return; }
        return;
      }
      if (e.key === 'Escape') { if (s.modal) return; if (s.job?.state === 'running') { s.cancelStack(); return done(); } if (s.tool !== 'pan') { s.set({ tool: 'pan' }); return done(); } if (s.compare || s.compareAlt) { s.set({ compare: false, compareAlt: false }); return done(); } return; }
      if (typing || s.modal || !ed || e.altKey) return;
      if (e.key === '?') { s.set({ modal: 'shortcuts' }); return done(); }
      if (e.key === 'Tab') { const any = s.panels.left || s.panels.right || s.panels.film; s.set({ panels: { left: !any, right: !any, film: !any } }); return done(); }
      if (e.key === 'ArrowLeft') { s.step(-1); return done(); } if (e.key === 'ArrowRight') { s.step(1); return done(); }
      const sel = s.selectedId; if (k === 'p' && sel) { s.setFlag([sel], 'accepted'); return done(); } if (k === 'x' && sel) { s.setFlag([sel], 'rejected'); return done(); }
      const tools: Record<string, Tool> = { h: 'pan', c: 'crop', m: 'mask', j: 'heal', s: 'clone' }; const hasResult = !!s.project!.result;
      if (tools[k]) { const tool = tools[k]; const ok = tool === 'pan' || (tool === 'crop' ? hasResult && s.showResult : tool === 'mask' ? s.project!.mode === 'trails' : hasResult); if (ok) s.set({ tool }); return done(); }
      if (k === 'r' && hasResult) { s.set({ showResult: !s.showResult, compare: false }); return done(); } if (k === 'b' && hasResult) { s.set({ compare: !s.compare, compareAlt: false, showResult: true }); return done(); } if (k === 'i') { s.set({ inspector: !s.inspector }); return done(); }
      if (k === 'f') { v?.fit(); return done(); } if (k === '1') { v?.zoomTo(1); return done(); } if (k === '+' || k === '=') { v?.zoomBy(1.5); return done(); } if (k === '-') { v?.zoomBy(1 / 1.5); return done(); }
      if (k === '[') { s.set({ brush: Math.max(6, Math.round(s.brush / 1.2)) }); return done(); } if (k === ']') { s.set({ brush: Math.min(240, Math.round(s.brush * 1.2)) }); return done(); }
    };
    window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey);
  }, []);
}

export function App() {
  const s = useApp(); const sysDark = useMedia('(prefers-color-scheme: dark)'), sysReduce = useMedia('(prefers-reduced-motion: reduce)');
  const dark = s.settings.theme === 'system' ? sysDark : s.settings.theme === 'dark'; const reduce = s.settings.reducedMotion === 'system' ? sysReduce : s.settings.reducedMotion === 'on';
  useEffect(() => { void useApp.getState().init(); }, []); useShortcuts();
  useEffect(() => {
    const el = document.documentElement; const apply = () => { el.dataset.theme = dark ? 'dark' : 'light'; }; const first = !el.dataset.theme;
    if (first || reduce || !document.startViewTransition) apply(); else document.startViewTransition(apply); // cross-fades the whole window between light and dark
    void sf.setChrome(dark);
  }, [dark]);
  useEffect(() => { document.documentElement.dataset.motion = reduce ? 'reduced' : 'full'; }, [reduce]);
  useEffect(() => { const soft = !sf.forceGlass && /swiftshader|llvmpipe|software|basic render/i.test(s.displayGpu); document.documentElement.dataset.transparency = s.settings.reducedTransparency || soft || s.lite ? 'reduced' : 'full'; }, [s.settings.reducedTransparency, s.displayGpu, s.lite]);
  // How fast this computer really draws the window is measured, not guessed from the name of its graphics chip: the times between drawn
  // pictures are taken for about ninety pictures, while the window is visible and in front. Two slow rounds in a row turn the blur behind
  // the glass off for the session (the costly part of the look), and a note says so. A fast computer is looked at a few more times, because
  // a long list of photographs can be what makes it slow.
  useEffect(() => {
    if (s.settings.autoLite === false || s.settings.reducedTransparency || s.lite || !s.ready) return; if (!sf.forceGlass && /swiftshader|llvmpipe|software|basic render/i.test(s.displayGpu)) return; /* no graphics chip at all: the blur is off already */ let raf = 0, timer: ReturnType<typeof setTimeout> | undefined, rounds = 0, slow = 0, dead = false;
    const judge = (gaps: number[]) => { const v = drawsSlowly(gaps); if (v === null) return schedule(4000); rounds++; slow = v ? slow + 1 : 0;
      if (slow >= 2) { useApp.getState().set({ lite: true }); useApp.getState().toast('info', 'This computer draws the window slowly, so the blur behind the glass was turned off for now. It looks plainer and moves smoothly.', { label: 'Settings', run: () => useApp.getState().set({ modal: 'settings' }) }); return; }
      if (rounds < 8) schedule(v ? 1200 : 20000); };
    const round = () => { const gaps: number[] = []; let last = 0; const t0 = performance.now(); const tick = (t: number) => { if (dead) return; if (document.visibilityState !== 'visible' || !document.hasFocus()) last = 0; else { if (last) gaps.push(t - last); last = t; } if (gaps.length < 90 && performance.now() - t0 < 5000) raf = requestAnimationFrame(tick); else judge(gaps); }; raf = requestAnimationFrame(tick); };
    const schedule = (ms: number) => { if (!dead) timer = setTimeout(round, ms); };
    (window as any).__sfPacing = judge; // (the tests hand in drawing times of their own)
    if (!sf.forceGlass) schedule(2500);
    return () => { dead = true; cancelAnimationFrame(raf); clearTimeout(timer); delete (window as any).__sfPacing; };
  }, [s.settings.autoLite, s.settings.reducedTransparency, s.lite, s.ready, s.displayGpu]);
  useEffect(() => { const f = (e: BeforeUnloadEvent) => { if (useApp.getState().job?.state === 'running') e.preventDefault(); }; window.addEventListener('beforeunload', f); return () => window.removeEventListener('beforeunload', f); }, []);
  useEffect(() => { document.title = s.project && s.view === 'editor' ? `${s.project.name}${s.dirty ? ' (edited)' : ''} — StackFlow Studio` : 'StackFlow Studio'; }, [s.project?.name, s.dirty, s.view]);
  const editor = s.view === 'editor' && !!s.project;
  return (
    <MotionConfig reducedMotion={reduce ? 'always' : 'never'}>
      <GlassContextMenu>
        <div className={`app ${navigator.userAgent.includes('Windows') ? 'win32' : ''}`} onDragOver={(e) => e.preventDefault()} onDrop={(e) => e.preventDefault()}>
          <LayoutGroup><AnimatePresence mode="popLayout" initial={false}>{editor ? <Editor key="editor" /> : s.view === 'tools' ? <ToolsView key="tools" /> : <Home key="home" />}</AnimatePresence></LayoutGroup>
          <TopBar />
          <SettingsDialog /><ExportDialog /><ShortcutsDialog /><ReportDialog /><PresetDialog />
          <AnimatePresence>{s.busy && <motion.div className="busy-dock" key="busy" initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={SPRING.hover}><GlassCard raised className="busy"><span className="spin" />{s.busy}</GlassCard></motion.div>}</AnimatePresence>
          <div className="toasts" role="status" aria-live="polite"><AnimatePresence>{s.toasts.map((t) => (
            <motion.div key={t.id} layout className={`toast glass raised ${t.kind}`} initial={{ opacity: 0, y: 16, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, scale: 0.96 }} transition={SPRING.panel}>
              <span className="dot" /><span style={{ userSelect: 'text' }}>{t.text}</span>{t.action && <LiquidGlassButton size="sm" onClick={() => { t.action!.run(); s.dismiss(t.id); }}>{t.action.label}</LiquidGlassButton>}
              <LiquidGlassButton size="sm" variant="ghost" onClick={() => s.dismiss(t.id)}>Dismiss</LiquidGlassButton>
            </motion.div>))}</AnimatePresence></div>
          <GlassTooltipLayer />
        </div>
      </GlassContextMenu>
    </MotionConfig>
  );
}
