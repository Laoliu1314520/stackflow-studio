// Assembles the Windows application folder from the Electron runtime and the built app, brands the executable,
// then builds the NSIS installer and a portable zip. Runs on Linux or Windows (needs makensis and 7z on PATH).
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import * as ResEdit from 'resedit';
import sharp from 'sharp';

const root = process.cwd(); const pkg = JSON.parse(readFileSync('package.json', 'utf8')); const version = pkg.version; const fast = process.argv.includes('--fast');
const electronVersion = JSON.parse(readFileSync('node_modules/electron/package.json', 'utf8')).version;
const runtime = resolve(process.env.SF_ELECTRON_WIN ?? join(root, '..', 'cache', 'electron', 'win'));
if (!existsSync(join(runtime, 'electron.exe'))) {
  console.log(`Electron ${electronVersion} for Windows not found at ${runtime}; downloading…`); mkdirSync(runtime, { recursive: true }); const zip = join(runtime, 'electron.zip');
  execFileSync('curl', ['-fsSL', '--retry', '3', '-o', zip, `https://github.com/electron/electron/releases/download/v${electronVersion}/electron-v${electronVersion}-win32-x64.zip`], { stdio: 'inherit' }); execFileSync('7z', ['x', '-y', `-o${runtime}`, zip], { stdio: 'ignore' }); rmSync(zip);
}
const rel = join(root, 'release'); const out = join(rel, 'win-unpacked'); rmSync(out, { recursive: true, force: true }); mkdirSync(out, { recursive: true });
cpSync(runtime, out, { recursive: true }); rmSync(join(out, 'resources', 'default_app.asar'), { force: true }); renameSync(join(out, 'electron.exe'), join(out, 'StackFlow Studio.exe'));

// --- application files -------------------------------------------------------------------------------
const app = join(out, 'resources', 'app'); mkdirSync(app, { recursive: true });
writeFileSync(join(app, 'package.json'), JSON.stringify({ name: pkg.name, productName: pkg.productName, version, description: pkg.description, main: pkg.main, author: pkg.author, license: pkg.license }, null, 1));
cpSync('dist/main', join(app, 'dist/main'), { recursive: true, filter: (f) => !f.endsWith('.map') }); cpSync('dist/guide.html', join(app, 'dist/guide.html')); cpSync('dist/engine', join(app, 'dist/engine'), { recursive: true, filter: (f) => !f.endsWith('.map') && !f.endsWith('index.js') }); cpSync('dist/renderer', join(app, 'dist/renderer'), { recursive: true });
// runtime dependencies: sharp, its pure-JS dependencies, and the Windows x64 binary package only
const wanted = new Set(); const walk = (name) => { if (wanted.has(name)) return; const pj = join('node_modules', name, 'package.json'); if (!existsSync(pj)) throw new Error(`Missing dependency ${name}`); wanted.add(name); for (const d of Object.keys(JSON.parse(readFileSync(pj, 'utf8')).dependencies ?? {})) walk(d); };
walk('sharp'); wanted.add('@img/sharp-win32-x64'); if (!existsSync('node_modules/@img/sharp-win32-x64/lib')) throw new Error('Windows image library missing: run "npm install --os=win32 --cpu=x64 sharp"');
for (const name of wanted) cpSync(join('node_modules', name), join(app, 'node_modules', name), { recursive: true, filter: (f) => !/\.(md|map|ts)$/i.test(f) || f.endsWith('.d.ts') === false && !/\.(md|map)$/i.test(f) });
mkdirSync(join(app, 'build'), { recursive: true });

// --- icon ---------------------------------------------------------------------------------------------
const svg = readFileSync('build/icon.svg'); const sizes = [16, 24, 32, 48, 64, 128, 256]; const pngs = await Promise.all(sizes.map((s) => sharp(svg, { density: 300 }).resize(s, s).png().toBuffer()));
await sharp(svg, { density: 300 }).resize(512, 512).png().toFile('build/icon.png'); cpSync('build/icon.png', join(app, 'build/icon.png'));
const head = Buffer.alloc(6 + 16 * sizes.length); head.writeUInt16LE(1, 2); head.writeUInt16LE(sizes.length, 4); let off = head.length;
sizes.forEach((s, i) => { const e = 6 + i * 16; head[e] = s === 256 ? 0 : s; head[e + 1] = s === 256 ? 0 : s; head.writeUInt16LE(1, e + 4); head.writeUInt16LE(32, e + 6); head.writeUInt32LE(pngs[i].length, e + 8); head.writeUInt32LE(off, e + 12); off += pngs[i].length; });
writeFileSync('build/icon.ico', Buffer.concat([head, ...pngs]));

// --- brand the executable (icon + version information) ---------------------------------------------------
const exePath = join(out, 'StackFlow Studio.exe'); const exe = ResEdit.NtExecutable.from(readFileSync(exePath), { ignoreCert: true }); const res = ResEdit.NtExecutableResource.from(exe);
const ico = ResEdit.Data.IconFile.from(readFileSync('build/icon.ico')); const groups = ResEdit.Resource.IconGroupEntry.fromEntries(res.entries); const gid = groups[0]?.id ?? 1; const lang = groups[0]?.lang ?? 1033;
ResEdit.Resource.IconGroupEntry.replaceIconsForResource(res.entries, gid, lang, ico.icons.map((i) => i.data));
const vi = ResEdit.Resource.VersionInfo.fromEntries(res.entries)[0]; const [maj, min, pat] = version.split('.').map(Number); vi.setFileVersion(maj, min, pat, 0, 1033); vi.setProductVersion(maj, min, pat, 0, 1033);
vi.setStringValues({ lang: 1033, codepage: 1200 }, { ProductName: 'StackFlow Studio', FileDescription: 'StackFlow Studio', CompanyName: 'StackFlow Studio', LegalCopyright: 'StackFlow Studio', OriginalFilename: 'StackFlow Studio.exe', InternalName: 'StackFlow Studio' });
vi.outputToResourceEntries(res.entries); res.outputResource(exe); writeFileSync(exePath, Buffer.from(exe.generate()));

// --- installer and portable zip ---------------------------------------------------------------------------
const size = (d) => readdirSync(d, { withFileTypes: true }).reduce((a, e) => a + (e.isDirectory() ? size(join(d, e.name)) : statSync(join(d, e.name)).size), 0);
console.log(`Application folder: ${out} (${(size(out) / 2 ** 20).toFixed(0)} MB, Electron ${electronVersion})`);
const setup = join(rel, `StackFlow-Studio-Setup-${version}.exe`); rmSync(setup, { force: true });
const r = spawnSync('makensis', ['-V2', `-DVERSION=${version}`, `-DSRC=${out}`, `-DOUT=${setup}`, `-DICON=${join(root, 'build/icon.ico')}`, ...(fast ? ['-DFAST'] : []), 'installer/installer.nsi'], { stdio: 'inherit' });
if (r.status !== 0) throw new Error('makensis failed'); console.log(`Installer: ${setup} (${(statSync(setup).size / 2 ** 20).toFixed(1)} MB)`);
if (!process.argv.includes('--no-zip')) { const zip = join(rel, `StackFlow-Studio-${version}-portable-win-x64.zip`); rmSync(zip, { force: true }); execFileSync('7z', ['a', '-tzip', fast ? '-mx1' : '-mx7', zip, '.'], { cwd: out, stdio: 'ignore' }); console.log(`Portable zip: ${zip} (${(statSync(zip).size / 2 ** 20).toFixed(1)} MB)`); }
