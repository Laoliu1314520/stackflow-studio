// Electron main process: window, native dialogs, settings, and the engine utility process.
import { app, BrowserWindow, dialog, ipcMain, MessageChannelMain, nativeTheme, net, protocol, shell, utilityProcess, type UtilityProcess } from 'electron';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync, renameSync } from 'node:fs';
import { basename, extname, join, resolve, sep } from 'node:path';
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
  child.once('spawn', () => child.postMessage({ type: 'init', cacheDir: cacheDir(), threads: settings.threads, memoryGb: settings.memoryGb }));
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
    webPreferences: { preload: join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false, additionalArguments: process.env.SF_FORCE_GLASS ? ['--sf-force-glass'] : [] } });
  win.setMenuBarVisibility(false);
  win.once('ready-to-show', () => win?.show());
  win.webContents.on('did-start-loading', () => { uiWantsEngine = false; });
  win.webContents.on('did-finish-load', () => { if (pendingOpen) { win?.webContents.send('app:openProject', pendingOpen); pendingOpen = null; } });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith(process.env.SF_DEV_URL ?? 'file://')) e.preventDefault(); });
  // Unsaved work: let the interface offer to save before the window goes away.
  win.on('close', (e) => { if (dirty && !closing) { e.preventDefault(); win?.webContents.send('app:requestClose'); } });
  win.on('closed', () => { win = null; });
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
ipcMain.handle('dialog:openFolder', async () => { const r = await dialog.showOpenDialog(win!, { title: 'Import a folder of photographs', defaultPath: settings.lastDir, properties: ['openDirectory'] }); if (r.canceled) return []; settings.lastDir = r.filePaths[0]; saveSettings(); return expandPaths(r.filePaths); });
ipcMain.handle('dialog:openProject', async () => { const r = await dialog.showOpenDialog(win!, { title: 'Open project', defaultPath: settings.lastDir, properties: ['openFile'], filters: [{ name: 'StackFlow Studio project', extensions: ['sfproj'] }] }); return r.canceled ? null : r.filePaths[0]; });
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
