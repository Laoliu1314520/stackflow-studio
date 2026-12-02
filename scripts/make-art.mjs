import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
await build({ entryPoints: ['scripts/art.ts'], bundle: true, platform: 'node', format: 'esm', target: 'node22', outfile: 'dist/art.mjs', external: ['sharp'], logLevel: 'warning', banner: { js: "import { createRequire as __cr } from 'node:module'; import { fileURLToPath as __fu } from 'node:url'; const require = __cr(import.meta.url); const __dirname = __fu(new URL('.', import.meta.url));" } });
const r = spawnSync(process.execPath, ['dist/art.mjs', ...process.argv.slice(2)], { stdio: 'inherit' }); process.exit(r.status ?? 1);
