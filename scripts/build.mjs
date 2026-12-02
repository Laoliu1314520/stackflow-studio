// Bundles the main process, preload script and engine with esbuild. The UI is built by Vite.
import { build } from 'esbuild';
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { renderGuide } from './guide.mjs';

const common = { bundle: true, platform: 'node', target: 'node22', format: 'cjs', sourcemap: true, external: ['electron', 'sharp'], logLevel: 'warning' };
await build({ ...common, entryPoints: { host: 'src/engine/host.ts', worker: 'src/engine/worker.ts', index: 'src/engine/index.ts' }, outdir: 'dist/engine' });
mkdirSync('dist/engine/libraw', { recursive: true });
for (const f of ['libraw.js', 'libraw.wasm']) cpSync(`node_modules/libraw-wasm/dist/${f}`, `dist/engine/libraw/${f}`);
if (!process.argv.includes('--engine-only')) await build({ ...common, entryPoints: { main: 'src/main/main.ts', preload: 'src/main/preload.ts' }, outdir: 'dist/main' });
writeFileSync('dist/guide.html', renderGuide(readFileSync('docs/USER-GUIDE.md', 'utf8'), JSON.parse(readFileSync('package.json', 'utf8')).version)); // the offline user guide
console.log('build ok');
