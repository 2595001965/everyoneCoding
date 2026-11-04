import { parentPort, workerData } from 'node:worker_threads';
import { controlledProcess } from '../../packages/runtime/dist/process.js';
const execution = controlledProcess(workerData.command, { log: (stream, text) => parentPort.postMessage({ stream, text }), resource: () => {} });
parentPort.on('message', action => { if (action === 'stop') execution.stop(); });
void execution.done.then(result => { parentPort.postMessage({ result }); parentPort.close(); });
