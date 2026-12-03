// Worker thread entry: runs whole-frame tasks and row-band kernels on request.
import { parentPort } from 'node:worker_threads';
import v8 from 'node:v8';
import vm from 'node:vm';
import { kernels } from './kernels';
import { tasks } from './tasks';

// A decode leaves hundreds of megabytes of temporary buffers behind (the file, the decoder's 16-bit copy). The collector does not see
// that as pressure on its own heap, so with many threads the garbage adds up to gigabytes. Collect explicitly after each whole-frame task.
let collect: (() => void) | null = null;
try { v8.setFlagsFromString('--expose-gc'); collect = vm.runInNewContext('gc') as () => void; } catch { collect = null; }

parentPort!.on('message', async (msg: any) => {
  try {
    if (msg.band) { const r = kernels[msg.name](msg.args, msg.y0, msg.y1); parentPort!.postMessage({ id: msg.id, result: r }); }
    else { const r = await tasks[msg.name](msg.args); parentPort!.postMessage({ id: msg.id, result: r.value }, r.transfer ?? []); try { collect?.(); } catch { /* optional */ } }
  } catch (e: any) {
    parentPort!.postMessage({ id: msg.id, error: e?.message ?? String(e) });
  }
});
