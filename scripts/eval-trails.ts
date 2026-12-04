// Measures the trail check against a hand-labelled real sequence.
//   node scripts/run-eval.mjs <folder with frames> <labels.json> [--sigma 6] [--min 0.03] [--out report.json]
// Labels: { frames: { "<file name>": [ { class, points: [[x0,y0],[x1,y1]], width } ] } } in full-resolution pixels
// (the format of the test data of github.com/brianm998/nighttime_timelapse_airplane_remover).
// A labelled streak counts as found when at least half of its length lies within reach of a detection; a detection counts as a false alarm
// when less than 30% of its length lies near any labelled streak.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Engine } from '../src/engine/engine';
import type { Detection } from '../src/shared/types';

const args = process.argv.slice(2); const dir = args[0], labelFile = args[1]; const opt = (k: string, d: number) => { const i = args.indexOf('--' + k); return i >= 0 ? Number(args[i + 1]) : d; };
const sigma = opt('sigma', 6), min = opt('min', 0.03); const outFile = args.includes('--out') ? args[args.indexOf('--out') + 1] : null;
const labels = JSON.parse(readFileSync(labelFile, 'utf8')).frames as Record<string, { id: string; class: string; points: number[][]; width: number }[]>;
const files = readdirSync(dir).filter((f) => /\.(jpe?g|tiff?|png|nef|arw)$/i.test(f)).sort();
const dets = new Map<string, Detection[]>();
const engine = new Engine({ cacheDir: '/tmp/sf-eval-cache', threads: Number(process.env.SF_THREADS ?? 1), workerFile: join(process.cwd(), 'dist/engine/worker.js'), emit: (e, d: any) => { if (e === 'frame' && d.patch?.detections) dets.set(d.id, d.patch.detections); } });
const t0 = Date.now(); const r = await engine.scanTrails({ frames: files.map((f) => ({ id: f, path: join(dir, f) })), sigma, minLength: min, key: 'eval' }); const secs = (Date.now() - t0) / 1000;

const distToSeg = (px: number, py: number, a: number[], b: number[]) => { const dx = b[0] - a[0], dy = b[1] - a[1]; const L2 = dx * dx + dy * dy; let t = L2 ? ((px - a[0]) * dx + (py - a[1]) * dy) / L2 : 0; t = Math.max(0, Math.min(1, t)); return Math.hypot(px - (a[0] + t * dx), py - (a[1] + t * dy)); };
/** Fraction of segment a-b that lies within `reach` of any of the segments. */
const covered = (a: number[], b: number[], segs: { p: number[]; q: number[]; reach: number }[]) => { const n = Math.max(2, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 4)); let hit = 0; for (let i = 0; i <= n; i++) { const x = a[0] + ((b[0] - a[0]) * i) / n, y = a[1] + ((b[1] - a[1]) * i) / n; if (segs.some((s) => distToSeg(x, y, s.p, s.q) <= s.reach)) hit++; } return hit / (n + 1); };
let total = 0, found = 0, lenTotal = 0, lenFound = 0, nDet = 0, falseAlarms = 0, framesWith = 0, framesFlagged = 0, framesMissed = 0; const perFrame: any[] = []; const missed: any[] = []; const byLen: Record<string, [number, number]> = {};
for (const f of files) {
  const lab = (labels[f] ?? []).filter((l) => l.points.length >= 2); const d = dets.get(f) ?? []; const dsegs = d.map((x) => ({ p: [x.x0, x.y0], q: [x.x1, x.y1], reach: 14 + x.width / 2 })); const lsegs = lab.map((l) => ({ p: l.points[0], q: l.points[l.points.length - 1], reach: 14 + (l.width ?? 8) / 2 }));
  let ff = 0; for (const l of lab) { const a = l.points[0], b = l.points[l.points.length - 1]; const L = Math.hypot(b[0] - a[0], b[1] - a[1]); const c = covered(a, b, dsegs); const ok = c >= 0.5; total++; lenTotal += L; const bucket = L < 40 ? '<40' : L < 100 ? '40-100' : L < 250 ? '100-250' : L < 600 ? '250-600' : '600+'; byLen[bucket] ??= [0, 0]; byLen[bucket][1]++; if (ok) { found++; ff++; lenFound += L; byLen[bucket][0]++; } else missed.push({ frame: f, id: l.id, class: l.class, length: Math.round(L), covered: +c.toFixed(2), a, b }); }
  let fa = 0; for (const x of d) { nDet++; if (covered([x.x0, x.y0], [x.x1, x.y1], lsegs) < 0.3) { fa++; falseAlarms++; } }
  if (lab.length) { framesWith++; if (d.length) framesFlagged++; else framesMissed++; }
  perFrame.push({ frame: f, labelled: lab.length, found: ff, detections: d.length, falseAlarms: fa });
}
const pct = (a: number, b: number) => (b ? ((100 * a) / b).toFixed(1) + '%' : 'n/a');
console.log(`frames ${files.length}, scan ${r.state} in ${secs.toFixed(1)} s (${(secs / files.length).toFixed(2)} s per frame), sigma ${sigma}, min length ${min}`);
console.log(`streaks found: ${found} of ${total} (${pct(found, total)}); by length ${pct(lenFound, lenTotal)}`);
console.log('by length (px): ' + ['<40', '40-100', '100-250', '250-600', '600+'].filter((k) => byLen[k]).map((k) => `${k}: ${byLen[k][0]}/${byLen[k][1]}`).join(', '));
console.log(`detections: ${nDet}, of which not on any labelled streak: ${falseAlarms} (${pct(falseAlarms, nDet)})`);
console.log(`frames with a labelled streak: ${framesWith}; flagged: ${framesFlagged}; missed entirely: ${framesMissed}`);
console.log(perFrame.map((p) => `${p.frame.replace(/\D+/g, '')}:${p.found}/${p.labelled}${p.falseAlarms ? '+' + p.falseAlarms + 'fa' : ''}`).join(' '));
if (outFile) writeFileSync(outFile, JSON.stringify({ sigma, min, total, found, nDet, falseAlarms, perFrame, missed, detections: Object.fromEntries(dets) }));
await engine.destroy();
