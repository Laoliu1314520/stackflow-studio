// Worker thread entry: runs whole-frame tasks and row-band kernels on request.
import { parentPort } from 'node:worker_threads';
import { kernels } from './kernels';
import { tasks } from './tasks';

parentPort!.on('message', async (msg: any) => {
  try {
    if (msg.band) { const r = kernels[msg.name](msg.args, msg.y0, msg.y1); parentPort!.postMessage({ id: msg.id, result: r }); }
    else { const r = await tasks[msg.name](msg.args); parentPort!.postMessage({ id: msg.id, result: r.value }, r.transfer ?? []); }
  } catch (e: any) {
    parentPort!.postMessage({ id: msg.id, error: e?.message ?? String(e) });
  }
});
