import { MessageChannel, Worker, type MessagePort } from 'node:worker_threads';
import type { JobPlan } from './protocol.js';

export interface ProcessCallbacks { log(stream: 'stdout' | 'stderr', text: string): void; resource(pid: number, cpuMs: number, rssBytes: number): void; resultPending?: (observedExitCode: number) => void }
export interface HostDiagnostic {
  helperPid: number; helperExitCode: number | null; helperSignal: string | null; targetResultObserved: boolean; targetExitCode: number | null;
  heartbeatMaxGapMs: number; heartbeatLastWriteAgeMs: number; callbackMaxMs: number; elapsedMs: number;
  supervisorWorker?: boolean; consumerCallbackMaxMs?: number; telemetryMaxQueuedBytes?: number; droppedLogBytes?: number; coalescedResourceSamples?: number;
}
export interface ProcessResult { exitCode?: number; reason?: string; hostDiagnostic?: HostDiagnostic; timedOut?: boolean; transportTruncated?: boolean }
export type SupervisorEvent = { kind: 'log'; stream: 'stdout' | 'stderr'; text: string } | { kind: 'resource'; pid: number; cpuMs: number; rssBytes: number } | { kind: 'target'; exitCode: number };
export type SupervisorMessage = { type: 'ready' } | { type: 'event'; sequence: number; event: SupervisorEvent } | { type: 'done'; result: ProcessResult };

// SQLite persistence runs in the owning runtime worker. Process supervision must
// remain responsive independently of a synchronous disk/lock wait in that owner.
export function controlledProcess(command: JobPlan['commands'][number], callbacks: ProcessCallbacks): { done: Promise<ProcessResult>; stop: () => void; hasTargetResult: () => boolean } {
  if (process.platform !== 'win32') throw new Error('Windows Job Object executor requires Windows; no unverified platform fallback');
  const { port1, port2 } = new MessageChannel();
  const worker = new Worker(new URL('./process-worker.js', import.meta.url), { workerData: { command, deadlineAt: Date.now() + command.timeoutMs, owner: port2 }, transferList: [port2], execArgv: [] });
  return supervisorTransport(worker, port1, callbacks);
}

// Internal transport boundary, exported from this module for lifecycle tests.
// Real execution still creates its own trusted worker and transferred port.
export function supervisorTransport(worker: Worker, port1: MessagePort, callbacks: ProcessCallbacks): { done: Promise<ProcessResult>; stop: () => void; hasTargetResult: () => boolean } {
  let finished = false, stopping = false, targetResult: number | undefined, failure: string | undefined, consumerCallbackMaxMs = 0;
  let complete!: (result: ProcessResult) => void;
  const done = new Promise<ProcessResult>(resolveResult => { complete = resolveResult; });
  const finish = (result: ProcessResult) => {
    if (finished) return; finished = true;
    if (failure) { result = { ...result, reason: failure }; delete result.exitCode; }
    if (result.hostDiagnostic) result = { ...result, hostDiagnostic: { ...result.hostDiagnostic, consumerCallbackMaxMs, supervisorWorker: true } };
    port1.close(); complete(result);
  };
  port1.on('message', (message: SupervisorMessage) => {
    if (finished) return;
    if (message.type === 'ready') { port1.postMessage({ type: stopping ? 'stop' : 'start' }); return; }
    if (message.type === 'done') { finish(message.result); return; }
    const started = performance.now();
    try {
      const event = message.event;
      if (event.kind === 'log') callbacks.log(event.stream, event.text);
      else if (event.kind === 'resource') callbacks.resource(event.pid, event.cpuMs, event.rssBytes);
      else { targetResult = event.exitCode; callbacks.resultPending?.(event.exitCode); }
    } catch { failure = 'Process event persistence failed; inspect the saved state before retrying'; stopping = true; port1.postMessage({ type: 'stop' }); }
    finally { consumerCallbackMaxMs = Math.max(consumerCallbackMaxMs, Math.round(performance.now() - started)); port1.postMessage({ type: 'ack', sequence: message.sequence }); }
  });
  worker.once('error', () => { finish({ reason: 'Process supervisor failed; preserve the original job and inspect containment before recovery' }); });
  // Worker exit and this transferred MessagePort have independent event
  // queues. An exit notification can precede the final done/log packets;
  // setImmediate is not evidence that those packets have drained. Port close
  // is the terminal transport event after its queued messages are delivered.
  // A target exit alone still cannot establish the verified helper result.
  port1.once('close', () => { if (!finished) finish({ reason: 'Process supervisor stopped without a verified target result; inspect the original job before recovery' }); });
  return { done, stop: () => { stopping = true; if (!finished) port1.postMessage({ type: 'stop' }); }, hasTargetResult: () => Number.isSafeInteger(targetResult) };
}
