// Builds a copy of the packaged application tree with the Linux image-library binary swapped in, so the
// end-to-end tests can run against exactly what the installer ships (file layout, bundles, dependencies).
import { cpSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
const src = 'release/win-unpacked/resources/app', dst = 'release/linux-check/app'; if (!existsSync(src)) throw new Error('Run "node scripts/package-win.mjs" first');
rmSync('release/linux-check', { recursive: true, force: true }); cpSync(src, dst, { recursive: true }); rmSync(join(dst, 'node_modules/@img/sharp-win32-x64'), { recursive: true });
for (const p of ['sharp-linux-x64', 'sharp-libvips-linux-x64']) cpSync(join('node_modules/@img', p), join(dst, 'node_modules/@img', p), { recursive: true });
console.log('Packaged tree for testing:', dst);
