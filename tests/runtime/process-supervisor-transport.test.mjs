import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { Worker, MessageChannel } from 'node:worker_threads';
import { supervisorTransport } from '../../packages/runtime/dist/process.js';

function fixture() {
  const { port1, port2 } = new MessageChannel();
  // A real worker exits independently of the result channel. The fixture owns
  // the channel producer so it can deterministically delay already-produced
  // telemetry until after the worker exit notification, as separate event
  // queues are allowed to do. This is protocol ordering, not native acceptance.
  const worker = new Worker('void 0;', { eval: true });
  const exit = once(worker, 'exit');
  const observed = [];
  const transport = supervisorTransport(worker, port1, { log: (stream, text) => observed.push({ stream, text }), resource: () => {} });
  return { worker, port2, exit, transport, observed };
}

test('worker exit before final MessagePort packets preserves the complete verified result and final UTF-8 log', async () => {
  const f = fixture();
  try {
    await f.exit;
    // Let the old worker-exit setImmediate fallback run first. No done packet
    // has arrived, so neither a verified target result nor failure is known.
    await new Promise(resolve => setImmediate(resolve));
    await new Promise(resolve => setImmediate(resolve));
    f.port2.postMessage({ type: 'event', sequence: 1, event: { kind: 'log', stream: 'stdout', text: '最后中文🙂' } });
    f.port2.postMessage({ type: 'event', sequence: 2, event: { kind: 'target', exitCode: 0 } });
    f.port2.postMessage({ type: 'done', result: { exitCode: 0, hostDiagnostic: { helperPid: 1, helperExitCode: 0, helperSignal: null, targetResultObserved: true, targetExitCode: 0, heartbeatMaxGapMs: 500, heartbeatLastWriteAgeMs: 0, callbackMaxMs: 0, elapsedMs: 100 } } });
    f.port2.close();
    const result = await f.transport.done;
    assert.equal(result.exitCode, 0, JSON.stringify(result));
    assert.equal(result.reason, undefined);
    assert.equal(result.hostDiagnostic.targetResultObserved, true);
    assert.deepEqual(f.observed, [{ stream: 'stdout', text: '最后中文🙂' }]);
  } finally { f.port2.close(); await f.worker.terminate(); }
});

test('closed MessagePort with only a target exit still fails without the independent verified done packet', async () => {
  const f = fixture();
  try {
    await f.exit;
    f.port2.postMessage({ type: 'event', sequence: 1, event: { kind: 'target', exitCode: 0 } });
    f.port2.close();
    const result = await f.transport.done;
    assert.equal(result.exitCode, undefined);
    assert.match(result.reason, /without a verified target result/);
    assert.equal(f.transport.hasTargetResult(), true);
  } finally { f.port2.close(); await f.worker.terminate(); }
});

test('closed MessagePort with no result remains a failure, including cancellation before launch', async () => {
  const f = fixture();
  try {
    f.transport.stop();
    await f.exit;
    f.port2.close();
    const result = await f.transport.done;
    assert.equal(result.exitCode, undefined);
    assert.match(result.reason, /without a verified target result/);
  } finally { f.port2.close(); await f.worker.terminate(); }
});
