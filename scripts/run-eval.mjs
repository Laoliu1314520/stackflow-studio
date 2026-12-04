import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
await build({ entryPoints: ['scripts/eval-trails.ts'], bundle: true, platform: 'node', format: 'esm', target: 'node22', outfile: 'dist/eval-trails.mjs', external: ['sharp'], logLevel: 'warning', banner: { js: "import { createRequire as __cr } from 'node:module'; import { fileURLToPath as __fu } from 'node:url'; const require = __cr(import.meta.url); const __dirname = __fu(new URL('.', import.meta.url));" } });
const r = spawnSync(process.execPath, ['dist/eval-trails.mjs', ...process.argv.slice(2)], { stdio: 'inherit', env: { ...process.env, SF_ENGINE_DIR: 'dist/engine' } }); process.exit(r.status ?? 1);
