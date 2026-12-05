// Electron main process: window, native dialogs, settings, and the engine utility process.
import { app, BrowserWindow, dialog, ipcMain, MessageChannelMain, nativeTheme, net, Notification, protocol, shell, utilityProcess, type UtilityProcess } from 'electron';
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync, writeSync, renameSync } from 'node:fs';
import { basename, dirname, extname, join, resolve, sep } from 'node:path';
import { applyPicks, type ApplyRequest } from './picks';
import { pathToFileURL } from 'node:url';
import { IMAGE_EXT, type Settings } from '../shared/types';

const isDev = !!process.env.SF_DEV_URL;
if (process.env.SF_USER_DATA) app.setPath('userData', process.env.SF_USER_DATA);
if (process.env.SF_TEST_GL === 'software') { app.commandLine.appendSwitch('use-gl', 'angle'); app.commandLine.appendSwitch('use-angle', 'swiftshader'); app.commandLine.appendSwitch('enable-unsafe-swiftshader'); }
protocol.registerSchemesAsPrivileged([{ scheme: 'sfmedia', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);

const userData = () => app.getPath('userData');
const cacheDir = () => join(userData(), 'cache');
const settingsPath = () => join(userData(), 'settings.json');
const defaults: Settings = { theme: 'system', reducedMotion: 'system', reducedTransparency: false, experience: 'beginner', threads: 0, memoryGb: 0, exportFormat: 'tiff16', recent: [] };
let settings: Settings = { ...defaults };
function loadSettings(): void { try { settings = { ...defaults, ...JSON.parse(readFileSync(settingsPath(), 'utf8')) }; } catch { settings = { ...defaults }; } }
function saveSettings(): void { try { mkdirSync(userData(), { recursive: true }); writeFileSync(settingsPath() + '.tmp', JSON.stringify(settings, null, 1)); renameSync(settingsPath() + '.tmp', settingsPath()); } catch { /* keeps running with in-memory settings */ } }

let win: BrowserWindow | null = null; let engine: UtilityProcess | null = null; let engineReady = false; let quitting = false; let pendingOpen: string | null = null; let engineEpoch = 0; let uiWantsEngine = false; let dirty = false; let closing = false;

function startEngine(): void {
  engineReady = false; engineEpoch++; const dir = join(__dirname, '..', 'engine');
  const child = utilityProcess.fork(join(dir, 'host.js'), [], { serviceName: 'StackFlow Engine', env: { ...process.env, SF_ENGINE_DIR: dir } }); engine = child;
  child.on('message', (m: any) => { if (m?.type === 'ready') { engineReady = true; if (uiWantsEngine) connectEngine(); } });
  child.once('spawn', () => child.postMessage({ type: 'init', cacheDir: cacheDir(), threads: settings.threads, memoryGb: settings.memoryGb, usage: settings.usage }));
  child.once('exit', (code) => { if (engine !== child) return; engine = null; engineReady = false; if (quitting) return; win?.webContents.send('engine:down', { code }); setTimeout(startEngine, 300); });
}
function connectEngine(): void {
  if (!engine || !engineReady || !win || win.isDestroyed()) return;
  const { port1, port2 } = new MessageChannelMain(); engine.postMessage({ type: 'port' }, [port2]); win.webContents.postMessage('engine:port', { epoch: engineEpoch }, [port1]);
}

function expandPaths(paths: string[]): string[] {
  const out: string[] = []; const isImg = (p: string) => IMAGE_EXT.includes(extname(p).slice(1).toLowerCase());
  for (const p of paths) { try { const st = statSync(p);
    if (st.isDirectory()) { for (const n of readdirSync(p).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))) { const f = join(p, n); try { if (statSync(f).isFile() && isImg(f)) out.push(f); } catch { /* unreadable entry */ } } }
    else if (isImg(p)) out.push(p); } catch { /* vanished */ } }
  return out;
}

function createWindow(): void {
  const dark = nativeTheme.shouldUseDarkColors;
  win = new BrowserWindow({ width: 1480, height: 940, minWidth: 1080, minHeight: 680, show: false, backgroundColor: dark ? '#15171B' : '#F5F6F8', title: 'StackFlow Studio',
    icon: join(__dirname, '..', '..', 'build', 'icon.png'), titleBarStyle: 'hidden', titleBarOverlay: process.platform === 'win32' ? { color: '#00000000', symbolColor: dark ? '#ECEEF2' : '#16181D', height: 44 } : false,
    webPreferences: { preload: join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false, additionalArguments: [...(process.env.SF_FORCE_GLASS ? ['--sf-force-glass'] : []), ...(process.env.SF_AUTOSAVE_MS ? [`--sf-autosave=${Number(process.env.SF_AUTOSAVE_MS)}`] : [])] } });
  win.setMenuBarVisibility(false);
  win.once('ready-to-show', () => win?.show());
  win.webContents.on('did-start-loading', () => { uiWantsEngine = false; });
  win.webContents.on('did-finish-load', () => { if (pendingOpen) { win?.webContents.send('app:openProject', pendingOpen); pendingOpen = null; } });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith(process.env.SF_DEV_URL ?? 'file://')) e.preventDefault(); });
  // Unsaved work: let the interface offer to save before the window goes away.
  win.on('close', (e) => { if (dirty && !closing) { e.preventDefault(); win?.webContents.send('app:requestClose'); } });
  win.on('closed', () => { win = null; if (guideWin && !guideWin.isDestroyed()) guideWin.close(); });
  if (isDev) void win.loadURL(process.env.SF_DEV_URL!); else void win.loadFile(join(__dirname, '..', 'renderer', 'index.html'));
}

const projectArg = (argv: string[]) => argv.find((a) => a.toLowerCase().endsWith('.sfproj') && existsSync(a)) ?? null;

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', (_e, argv) => { const p = projectArg(argv); if (win) { if (win.isMinimized()) win.restore(); win.focus(); if (p) win.webContents.send('app:openProject', p); } });
  app.whenReady().then(() => {
    loadSettings(); nativeTheme.themeSource = settings.theme; mkdirSync(cacheDir(), { recursive: true }); pendingOpen = projectArg(process.argv);
    // Thumbnails and project previews are served from the cache folder only.
    protocol.handle('sfmedia', (req) => { const p = resolve(decodeURIComponent(new URL(req.url).pathname.replace(/^\//, ''))); const ok = p.startsWith(resolve(cacheDir()) + sep) && /\.(jpg|png)$/i.test(p);
      return ok ? net.fetch(pathToFileURL(p).toString()) : new Response('forbidden', { status: 403 }); });
    startEngine(); createWindow();
  });
  app.on('window-all-closed', () => { quitting = true; engine?.kill(); app.quit(); });
  app.on('before-quit', () => { quitting = true; });
}

const filters = [{ name: 'Images', extensions: IMAGE_EXT }, { name: 'All files', extensions: ['*'] }];
ipcMain.handle('engine:connect', () => { uiWantsEngine = true; connectEngine(); return engineReady; });
ipcMain.handle('engine:restart', () => { const old = engine; engine = null; engineReady = false; old?.kill(); startEngine(); return true; });
ipcMain.handle('dialog:openImages', async (_e, title: string) => { if (process.env.SF_TEST_OPEN) return JSON.parse(readFileSync(process.env.SF_TEST_OPEN, 'utf8')); const r = await dialog.showOpenDialog(win!, { title, defaultPath: settings.lastDir, properties: ['openFile', 'multiSelections'], filters }); if (r.canceled) return [];
  settings.lastDir = join(r.filePaths[0], '..'); saveSettings(); return expandPaths(r.filePaths); });
ipcMain.handle('dialog:openFolder', async () => { if (process.env.SF_TEST_OPEN) return JSON.parse(readFileSync(process.env.SF_TEST_OPEN, 'utf8')); const r = await dialog.showOpenDialog(win!, { title: 'Import a folder of photographs', defaultPath: settings.lastDir, properties: ['openDirectory'] }); if (r.canceled) return []; settings.lastDir = r.filePaths[0]; saveSettings(); return expandPaths(r.filePaths); });
ipcMain.handle('dialog:openProject', async () => { if (process.env.SF_TEST_OPEN) return (JSON.parse(readFileSync(process.env.SF_TEST_OPEN, 'utf8')) as string[]).find((x) => x.endsWith('.sfproj')) ?? null; const r = await dialog.showOpenDialog(win!, { title: 'Open project', defaultPath: settings.lastDir, properties: ['openFile'], filters: [{ name: 'StackFlow Studio project', extensions: ['sfproj'] }] }); return r.canceled ? null : r.filePaths[0]; });
ipcMain.handle('dialog:save', async (_e, o: { title: string; defaultName: string; ext: string; label: string }) => { if (process.env.SF_TEST_SAVE) return join(process.env.SF_TEST_SAVE, o.defaultName);
  const r = await dialog.showSaveDialog(win!, { title: o.title, defaultPath: join(settings.lastDir ?? app.getPath('pictures'), o.defaultName), filters: [{ name: o.label, extensions: [o.ext] }] }); return r.canceled || !r.filePath ? null : r.filePath; });
ipcMain.handle('paths:expand', (_e, paths: string[]) => expandPaths(paths));
ipcMain.handle('settings:get', () => settings);
ipcMain.handle('settings:set', (_e, patch: Partial<Settings>) => { settings = { ...settings, ...patch }; if (patch.theme) nativeTheme.themeSource = patch.theme; saveSettings(); return settings; });
ipcMain.handle('window:chrome', (_e, dark: boolean) => { if (process.platform === 'win32') win?.setTitleBarOverlay({ color: '#00000000', symbolColor: dark ? '#ECEEF2' : '#16181D', height: 44 }); win?.setBackgroundColor(dark ? '#15171B' : '#F5F6F8'); });
ipcMain.handle('shell:show', (_e, p: string) => { if (existsSync(p)) shell.showItemInFolder(p); });
ipcMain.handle('app:info', () => ({ version: app.getVersion(), platform: process.platform, cacheDir: cacheDir(), name: basename(app.getPath('exe')) }));
ipcMain.handle('app:dirty', (_e, d: boolean) => { dirty = d; });
ipcMain.handle('app:close', () => { closing = true; win?.close(); });
ipcMain.handle('dialog:ask', async (_e, o: { message: string; detail?: string; buttons: string[]; cancelId: number }) => {
  if (process.env.SF_TEST_ASK) return Number(process.env.SF_TEST_ASK);
  const r = await dialog.showMessageBox(win!, { type: 'question', message: o.message, detail: o.detail, buttons: o.buttons, defaultId: 0, cancelId: o.cancelId, noLink: true }); return r.response; });

// ---- autosave (crash recovery), cache management, report files ----------------------------------------
const autosaveDir = () => join(userData(), 'autosave');
const safeId = (id: string) => id.replace(/[^a-z0-9-]/gi, '').slice(0, 64);
ipcMain.handle('autosave:write', (_e, id: string, json: string) => { try { mkdirSync(autosaveDir(), { recursive: true }); const f = join(autosaveDir(), safeId(id) + '.json'); writeFileSync(f + '.tmp', json); renameSync(f + '.tmp', f); return true; } catch { return false; } });
ipcMain.handle('autosave:list', () => { try { return readdirSync(autosaveDir()).filter((n) => n.endsWith('.json')).map((n) => { try { const j = JSON.parse(readFileSync(join(autosaveDir(), n), 'utf8')); return { id: j.project.id, name: j.project.name, mode: j.project.mode, frames: j.project.frames.length, path: j.path ?? null, savedAt: j.savedAt }; } catch { return null; } }).filter(Boolean); } catch { return []; } });
ipcMain.handle('autosave:read', (_e, id: string) => { try { return JSON.parse(readFileSync(join(autosaveDir(), safeId(id) + '.json'), 'utf8')); } catch { return null; } });
ipcMain.handle('autosave:clear', (_e, id: string) => { rmSync(join(autosaveDir(), safeId(id) + '.json'), { force: true }); });
const dirSize = (d: string): { bytes: number; files: number } => { let bytes = 0, files = 0; try { for (const e of readdirSync(d, { withFileTypes: true })) { const f = join(d, e.name); if (e.isDirectory()) { const r = dirSize(f); bytes += r.bytes; files += r.files; } else { bytes += statSync(f).size; files++; } } } catch { /* unreadable */ } return { bytes, files }; };
ipcMain.handle('cache:info', () => ({ ...dirSize(cacheDir()), path: cacheDir() }));
// Thumbnails are recreated on demand; previews of saved projects (shown on Home) are kept.
ipcMain.handle('cache:clear', () => { rmSync(join(cacheDir(), 'thumbs'), { recursive: true, force: true }); return dirSize(cacheDir()); });
// A finished stack: flash the taskbar button and show a system notification, but only when the window is not the one in use.
ipcMain.handle('app:notify', (_e, title: string, body: string) => {
  if (process.env.SF_TEST_NOTIFY) { appendFileSync(process.env.SF_TEST_NOTIFY, JSON.stringify({ title, body }) + '\n'); return true; }
  if (!win || win.isDestroyed() || win.isFocused()) return false;
  win.flashFrame(true); win.once('focus', () => { if (win && !win.isDestroyed()) win.flashFrame(false); });
  try { if (Notification.isSupported()) { const n = new Notification({ title, body }); n.on('click', () => { if (win && !win.isDestroyed()) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); } }); n.show(); } } catch { /* the taskbar flash is enough */ }
  return true;
});
// The user guide ships with the application and opens in its own window. It is a static page: no scripts, no network.
let guideWin: BrowserWindow | null = null;
ipcMain.handle('app:guide', async () => {
  if (guideWin && !guideWin.isDestroyed()) { guideWin.focus(); return true; }
  const file = join(__dirname, '..', 'guide.html'); if (!existsSync(file)) return false;
  guideWin = new BrowserWindow({ width: 1100, height: 860, minWidth: 520, minHeight: 400, title: 'StackFlow Studio — User guide', autoHideMenuBar: true, backgroundColor: nativeTheme.shouldUseDarkColors ? '#15171B' : '#F5F6F8', webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false } });
  guideWin.setMenuBarVisibility(false); guideWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' })); guideWin.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('file:')) e.preventDefault(); });
  guideWin.on('closed', () => { guideWin = null; }); await guideWin.loadFile(file); return true;
});
ipcMain.handle('app:versions', () => ({ app: app.getVersion(), electron: process.versions.electron, chrome: process.versions.chrome, node: process.versions.node, os: `${process.platform} ${process.getSystemVersion?.() ?? ''}`.trim(), arch: process.arch }));
ipcMain.handle('file:writeText', (_e, path: string, text: string) => { writeFileSync(path, text, 'utf8'); return true; });
// Tools: copying picks, moving rejects into a subfolder, colour-label sidecars. Photographs are never deleted or overwritten.
ipcMain.handle('tools:apply', (_e, req: ApplyRequest) => applyPicks(req));
// A video is written piece by piece as it is encoded (the pieces arrive with their position in the file), under a temporary name beside
// its final one. Only a finished video takes the final name, so cancelling never destroys a file that was there before.
const videos = new Map<number, { fd: number; path: string }>(); let videoSeq = 1;
ipcMain.handle('video:open', (_e, path: string) => { mkdirSync(dirname(path), { recursive: true }); const fd = openSync(path + '.part', 'w'); const id = videoSeq++; videos.set(id, { fd, path }); return id; });
ipcMain.handle('video:write', (_e, id: number, position: number, data: Uint8Array) => { const v = videos.get(id); if (!v) throw new Error('The video file is not open'); writeSync(v.fd, data, 0, data.byteLength, position); return true; });
ipcMain.handle('video:close', (_e, id: number, keep: boolean) => { const v = videos.get(id); if (!v) return 0; videos.delete(id); closeSync(v.fd); if (!keep) { rmSync(v.path + '.part', { force: true }); return 0; } renameSync(v.path + '.part', v.path); return statSync(v.path).size; });
