// What "apply" does for the tools: copy picked photographs, move rejected ones into a subfolder beside them, write colour-label sidecars,
// or copy a series into its own folder. Nothing is deleted and nothing is overwritten: where a file of that name already exists, the
// photograph is skipped and counted.
import { constants as FS, copyFileSync, existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, join } from 'node:path';
import { isRawPath, xmpSidecar } from '../shared/tools';

export type ApplyRequest =
  | { action: 'copy'; files: string[]; /** folder to copy into; created if needed */ dest: string }
  | { action: 'move'; files: string[]; /** name of the subfolder created beside each file */ folderName: string }
  | { action: 'label'; files: { path: string; label: 'Green' | 'Yellow' | 'Red' }[] };
export interface ApplyResult { done: number; skipped: number; failed: number; /** the files that were copied, moved or labelled */ ok: string[]; /** where the files went (the last folder used) */ dest: string | null; firstError?: string }

export function applyPicks(req: ApplyRequest): ApplyResult {
  const r: ApplyResult = { done: 0, skipped: 0, failed: 0, ok: [], dest: null };
  const attempt = (fn: () => 'done' | 'skipped') => { try { r[fn()]++; } catch (e: any) { if (e?.code === 'EEXIST') r.skipped++; else { r.failed++; r.firstError ??= e?.message ?? String(e); } } };
  if (req.action === 'copy') { mkdirSync(req.dest, { recursive: true }); r.dest = req.dest; for (const f of req.files) attempt(() => { copyFileSync(f, join(req.dest, basename(f)), FS.COPYFILE_EXCL); r.ok.push(f); return 'done'; }); }
  else if (req.action === 'move') {
    for (const f of req.files) attempt(() => { const dir = join(dirname(f), req.folderName); mkdirSync(dir, { recursive: true }); r.dest = dir; const to = join(dir, basename(f)); if (existsSync(to)) return 'skipped'; renameSync(f, to);
      const side = f.slice(0, f.length - extname(f).length) + '.xmp'; if (existsSync(side) && !existsSync(join(dir, basename(side)))) renameSync(side, join(dir, basename(side))); r.ok.push(f); return 'done'; }); // a sidecar travels with its photograph
  } else {
    for (const f of req.files) attempt(() => { if (!isRawPath(f.path)) return 'skipped'; const side = f.path.slice(0, f.path.length - extname(f.path).length) + '.xmp'; writeFileSync(side, xmpSidecar(f.label), { encoding: 'utf8', flag: 'wx' }); r.dest = dirname(side); r.ok.push(f.path); return 'done'; });
  }
  return r;
}
