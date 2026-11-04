import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { LocalStore } from '../../packages/storage/dist/index.js';
import { JobRunner } from '../../packages/runtime/dist/index.js';
import { redactLog } from '../../packages/runtime/dist/redact.js';
import { randomUUID } from 'node:crypto';

test('Flutter VM, app.dtd and Unicode log contexts mask loopback path capabilities without requiring a trailing slash', () => {
  const secret = 'synthetic-dtd-capability=';
  for (const address of [`ws://127.0.0.1:56780/${secret}`, `wss://LOCALHOST:56780/${secret}`, `ws://[::1]:56780/${secret}`, `http://127.0.0.1:56780/${secret}/`, `http://127.0.0.1:56780/${secret}/ws`, `ws://127.0.0.1:56780/${secret}?token=also-synthetic`]) {
    for (const event of ['app.dtd', 'app.debugPort', 'app.devTools']) {
      const text = `原生日志🙂「${JSON.stringify({ event, params: { uri: address } })}」结束`;
      const redacted = redactLog(text); assert.ok(!redacted.includes(secret), event); assert.ok(redacted.includes('[REDACTED]')); assert.ok(redacted.startsWith('原生日志🙂「')); assert.ok(redacted.endsWith('」结束')); assert.ok(!redacted.includes('also-synthetic'));
    }
  }
  assert.equal(redactLog('状态：ws://127.0.0.1:56780/synthetic-token=，设备在线。'), '状态：ws://127.0.0.1:56780/[REDACTED]/，设备在线。');
  assert.equal(redactLog('GET http://127.0.0.1:43128/items · HTTP 201'), 'GET http://127.0.0.1:43128/items · HTTP 201');
  assert.equal(redactLog('GET http://127.0.0.1:43128/products · HTTP 201'), 'GET http://127.0.0.1:43128/products · HTTP 201');
  assert.equal(redactLog('ws://example.invalid:56780/public-socket'), 'ws://example.invalid:56780/public-socket');
});

test('actual Windows contained process persists only redacted UTF-8 stderr/stdout even when DTD capability is split across writes', async () => {
  const directory = await mkdtemp(resolve(tmpdir(), 'EveryoneCode-redaction-')); const source = resolve(directory, 'source'); await mkdir(source);
  const database = resolve(directory, 'local.sqlite'), local = new LocalStore(database), identity = local.createIdentity('Isolated diagnostic redaction');
  const project = local.createProject(identity.ref.stableId, 'Native diagnostic log', { schemaVersion: 1, root: source, removed: false, lastOpenedAt: new Date().toISOString(), config: { schemaVersion: 1, services: [] } });
  const scope = { identityId: identity.ref.stableId, projectId: project.ref.stableId }, runner = new JobRunner(database, { roots: [source], tools: { node: process.execPath } });
  const token = 'synthetic-split-dtd-capability=';
  const script = `process.stdout.write('开始🙂 {"event":"app.dtd","params":{"uri":"ws://127.0.0.1:56780/synthetic-split-');setTimeout(()=>{process.stdout.write('dtd-capability="}}\\n');process.stderr.write('诊断 wss://[::1]:56781/${token}，已结束。\\n');},60);`;
  try {
    const jobId = randomUUID(); const spec = { schemaVersion: 1, jobId, name: 'Actual diagnostic redaction', scope, correlation: { requestId: randomUUID(), jobId }, steps: [{ id: randomUUID(), name: 'Split UTF-8 diagnostic stream', tool: 'node', argv: ['-e', script], cwd: source, timeoutMs: 30000, recovery: 'manual' }] };
    const plan = runner.prepare(spec); runner.submit(plan.spec, runner.authorize(plan.spec, plan.digest)); await runner.settled(spec.jobId);
    const job = runner.list(scope).find(j => j.spec.jobId === spec.jobId); assert.equal(job.state, 'completed'); assert.equal(job.steps[0].exitCode, 0);
    const events = runner.events(scope, spec.jobId), text = events.filter(e => e.kind === 'log').map(e => e.payload.text).join('');
    assert.ok(!JSON.stringify(events).includes(token)); assert.ok(!text.includes('synthetic-split-')); assert.ok(text.includes('开始🙂')); assert.ok(text.includes('诊断')); assert.ok(text.includes('[REDACTED]'));
  } finally { await runner.close(); local.close(); }
});
