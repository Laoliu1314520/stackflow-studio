// Preload: the only bridge between the sandboxed UI and the system.
import { contextBridge, ipcRenderer, webUtils } from 'electron';

const inv = (ch: string, ...a: any[]) => ipcRenderer.invoke(ch, ...a);
ipcRenderer.on('engine:port', (e, info) => window.postMessage({ type: 'sf-engine-port', epoch: info?.epoch ?? 0 }, '*', e.ports));

contextBridge.exposeInMainWorld('sf', {
  forceGlass: process.argv.includes('--sf-force-glass'), autosaveMs: Number(process.argv.find((a) => a.startsWith('--sf-autosave='))?.split('=')[1] ?? 45000),
  connectEngine: () => inv('engine:connect'), restartEngine: () => inv('engine:restart'),
  openImages: (title: string) => inv('dialog:openImages', title), openFolder: () => inv('dialog:openFolder'), openProject: () => inv('dialog:openProject'),
  save: (o: { title: string; defaultName: string; ext: string; label: string }) => inv('dialog:save', o),
  expandPaths: (p: string[]) => inv('paths:expand', p), pathOf: (f: File) => webUtils.getPathForFile(f),
  getSettings: () => inv('settings:get'), setSettings: (p: object) => inv('settings:set', p),
  setChrome: (dark: boolean) => inv('window:chrome', dark), showInFolder: (p: string) => inv('shell:show', p), info: () => inv('app:info'),
  ask: (o: object) => inv('dialog:ask', o), setDirty: (d: boolean) => inv('app:dirty', d), closeNow: () => inv('app:close'), onRequestClose: (cb: () => void) => ipcRenderer.on('app:requestClose', () => cb()),
  autosaveWrite: (id: string, json: string) => inv('autosave:write', id, json), autosaveList: () => inv('autosave:list'), autosaveRead: (id: string) => inv('autosave:read', id), autosaveClear: (id: string) => inv('autosave:clear', id),
  cacheInfo: () => inv('cache:info'), cacheClear: () => inv('cache:clear'), writeText: (path: string, text: string) => inv('file:writeText', path, text), notify: (title: string, body: string) => inv('app:notify', title, body), versions: () => inv('app:versions'), openGuide: () => inv('app:guide'),
  toolsApply: (req: object) => inv('tools:apply', req), videoOpen: (path: string) => inv('video:open', path), videoWrite: (id: number, position: number, data: Uint8Array) => inv('video:write', id, position, data), videoClose: (id: number, keep: boolean) => inv('video:close', id, keep),
  onEngineDown: (cb: () => void) => ipcRenderer.on('engine:down', () => cb()),
  onOpenProject: (cb: (p: string) => void) => ipcRenderer.on('app:openProject', (_e, p) => cb(p)),
});
