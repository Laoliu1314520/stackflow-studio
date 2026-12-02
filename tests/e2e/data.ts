// Creates the synthetic datasets used by the end-to-end tests and prints their file lists as JSON.
// The star-trail set lives in a folder with spaces and non-ASCII characters on purpose.
import { copyFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeDeepSky, makeMacro, makeTrails } from '../synth';
const root = process.argv[2];
const t = await makeTrails(join(root, '星空 séance 01'), 14, 1200, 800), d = await makeDeepSky(root + '/deepsky', 8, 1000, 750), m = await makeMacro(root + '/macro', 7, 900, 675);
const f = await makeDeepSky(root + '/flawed', 9, 800, 600, 'fits', { blurFrame: 2, trailFrame: 6 }); const dup = join(root, 'flawed', 'light_000 (copy).fits'); copyFileSync(f.files[0], dup);
console.log(JSON.stringify({ trails: t.files, deepsky: d.files, darks: d.darks, flats: d.flats, macro: m.files, flawed: [...f.files, dup] }));
