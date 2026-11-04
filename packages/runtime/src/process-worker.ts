import { parentPort, workerData, type MessagePort } from 'node:worker_threads';
import type { JobPlan } from './protocol.js';
import type { ProcessResult, SupervisorEvent, SupervisorMessage } from './process.js';
import { superviseProcess } from './process-host.js';

const { command, deadlineAt, owner } = workerData as { command: JobPlan['commands'][number]; deadlineAt: number; owner: MessagePort };
const logBudget = 1048576;
const queue: { event: SupervisorEvent; bytes: number }[] = [];
let control: ReturnType<typeof superviseProcess> | undefined, started = false, ownerClosed = false, stopped = false, timedOut = false;
let waiting = 0, sequence = 0, queuedBytes = 0, maxQueuedBytes = 0, emittedBytes = 0, droppedBytes = 0, coalesced = 0;
let result: ProcessResult | undefined, deadline: ReturnType<typeof setTimeout> | undefined;
function post(message: SupervisorMessage) { if (!ownerClosed) owner.postMessage(message); }
function pump() {
  if (ownerClosed || waiting) return;
  const next = queue.shift();
  if (next) { waiting = ++sequence; post({ type: 'event', sequence: waiting, event: next.event }); queuedBytes -= next.bytes; return; }
  if (!result) return;
  const diagnostic = result.hostDiagnostic;
  post({ type: 'done', result: { ...result, timedOut, transportTruncated: droppedBytes > 0, ...(diagnostic ? { hostDiagnostic: { ...diagnostic, telemetryMaxQueuedBytes: maxQueuedBytes, droppedLogBytes: droppedBytes, coalescedResourceSamples: coalesced } } : {}) } });
  owner.close(); parentPort?.close();
}
function enqueue(event: SupervisorEvent) {
  if (ownerClosed) return;
  let bytes = 0;
  if (event.kind === 'log') {
    bytes = Buffer.byteLength(event.text, 'utf8');
    if (emittedBytes + bytes > logBudget) { droppedBytes += bytes; return; }
    emittedBytes += bytes;
  } else if (event.kind === 'resource') {
    const old = queue.find(item => item.event.kind === 'resource');
    if (old) { old.event = event; coalesced++; return; }
  }
  queuedBytes += bytes; maxQueuedBytes = Math.max(maxQueuedBytes, queuedBytes);
  queue.push({ event, bytes }); pump();
}
function ownerGone() {
  if (ownerClosed) return; ownerClosed = true; stopped = true; clearTimeout(deadline); queue.length = 0;
  control?.stop();
  // Closing the owner's port (including owner-worker termination) ends this
  // supervisor. Closing its helper pipes invokes the unchanged native guardian.
  if (control) void control.done.finally(() => { owner.close(); parentPort?.close(); });
  else { owner.close(); parentPort?.close(); }
}
owner.once('close', ownerGone); parentPort?.once('close', ownerGone);
owner.on('message', (message: { type: string; sequence?: number }) => {
  if (message.type === 'ack') { if (message.sequence === waiting) { waiting = 0; pump(); } return; }
  if (message.type === 'stop') { stopped = true; control?.stop(); if (!started) { result = { reason: 'Process supervision cancelled before launch' }; pump(); } return; }
  if (message.type !== 'start' || started || stopped || ownerClosed) return;
  started = true;
  control = superviseProcess(command, { log: (stream, text) => enqueue({ kind: 'log', stream, text }), resource: (pid, cpuMs, rssBytes) => enqueue({ kind: 'resource', pid, cpuMs, rssBytes }), resultPending: exitCode => enqueue({ kind: 'target', exitCode }) });
  deadline = setTimeout(() => { timedOut = true; control?.stop(); }, Math.max(0, deadlineAt - Date.now()));
  void control.done.then(value => { clearTimeout(deadline); result = value; pump(); });
});
post({ type: 'ready' });
