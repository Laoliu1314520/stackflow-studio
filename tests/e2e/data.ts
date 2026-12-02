// Creates the synthetic datasets used by the end-to-end tests and prints their file lists as JSON.
import { makeDeepSky, makeMacro, makeTrails } from '../synth';
const root = process.argv[2];
const t = await makeTrails(root + '/trails', 14, 1200, 800), d = await makeDeepSky(root + '/deepsky', 8, 1000, 750), m = await makeMacro(root + '/macro', 7, 900, 675);
console.log(JSON.stringify({ trails: t.files, deepsky: d.files, darks: d.darks, flats: d.flats, macro: m.files }));
