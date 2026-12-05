import assert from 'node:assert/strict';
import { test } from 'node:test';
import Fastify from 'fastify';
import { validateEventBatch } from '@atlas/contracts';
import type { EventBatch } from '@atlas/contracts';
import { at, decision } from '@atlas/probes';
import { createTracing } from '../src/index.js';
import { deferred, eventsOf, getBatch, listen, within } from './fixtures.js';

const manifest = {
  schemaVersion: 1 as const,
  buildId: 'probe-test',
  entries: { 'GET /probe': 'probe-entry' },
  callSiteIds: ['probe.parent', 'probe.first', 'probe.second', 'probe.sync', 'probe.promise', 'probe.unused'],
  branchIds: ['probe.condition'],
};

test('普通项目按业务逻辑分类结果，未分类、非法值和分类异常回退到实际 HTTP 状态', async t => {
  const batches: EventBatch[] = [];
  const diagnostics: string[] = [];
  const outcomes = new WeakMap<object, string>();
  const tracing = createTracing({
    manifest,
    send: batch => { batches.push(validateEventBatch(batch)); },
    classifyResult({ method, route, httpStatus }, request) {
      assert.equal(method, 'GET');
      assert.equal(route, '/probe');
      assert.equal(httpStatus, 200);
      const code = outcomes.get(request);
      if (code === 'uncategorized') throw new Error('业务分类失败');
      return code;
    },
    onFailure: message => diagnostics.push(message),
  });
  const app = Fastify();
  t.after(() => app.close());
  tracing.configure(app);
  const resultCodes = ['report.published', 'report.archived', undefined, '非法 原始文本', 'uncategorized'];
  app.get('/probe', async request => {
    const result = resultCodes.shift();
    if (result) outcomes.set(request, result);
    return {};
  });
  for (let i = 0; i < 5; i++) assert.equal((await app.inject('/probe')).statusCode, 200);
  await tracing.flush();
  assert.deepEqual(batches.map(batch => eventsOf(batch, 'request')[0]?.result),
    ['report.published', 'report.archived', 'http_200', 'http_200', 'http_200']);
  assert.equal(diagnostics.length, 2);
  assert.ok(diagnostics.every(message => !message.includes('非法 原始文本')));
});

test('S07 同一父级的异步调用可以同时进行并逆序结束', async () => {
  const a = { start: deferred(), release: deferred() };
  const b = { start: deferred(), release: deferred() };
  const bFinished = deferred();
  const batches: EventBatch[] = [];
  const tracing = createTracing({ manifest, send: batch => { batches.push(validateEventBatch(batch)); } });
  const app = Fastify();
  tracing.configure(app);
  app.get('/probe', async () => {
    await at('probe.parent', async () => {
      const first = at('probe.first', async () => {
        a.start.resolve();
        await a.release.promise;
      });
      const second = at('probe.second', async () => {
        b.start.resolve();
        await b.release.promise;
        if (decision('probe.condition', true)) return;
      });
      await second;
      bFinished.resolve();
      await first;
    });
    return { status: 'ok' };
  });

  const url = await listen(app);
  const request = fetch(`${url}/probe`, { signal: AbortSignal.timeout(8000) });
  try {
    await within(Promise.all([a.start.promise, b.start.promise]), '两个子调用进入闸门');
    b.release.resolve();
    await within(bFinished.promise, '第二个子调用先结束');
    a.release.resolve();
    const response = await request;
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { status: 'ok' });
    await tracing.flush();
    const batch = getBatch(response, batches, manifest.buildId);
    const [root] = eventsOf(batch, 'request');
    const calls = eventsOf(batch, 'call');
    const parent = calls.find(call => call.callSiteId === 'probe.parent');
    const first = calls.find(call => call.callSiteId === 'probe.first');
    const second = calls.find(call => call.callSiteId === 'probe.second');
    assert.ok(root && parent && first && second);
    assert.equal(root.result, 'http_200');
    assert.equal(calls.length, 3);
    assert.equal(parent.parentSpanId, root.spanId);
    assert.equal(first.parentSpanId, parent.spanId);
    assert.equal(second.parentSpanId, parent.spanId);
    assert.notEqual(first.spanId, second.spanId);
    assert.ok(parent.startMs <= first.startMs && first.startMs <= second.startMs);
    assert.ok(second.startMs < second.endMs && second.endMs < first.endMs && first.endMs <= parent.endMs);
    const [branch] = eventsOf(batch, 'branch');
    assert.ok(branch);
    assert.equal(branch.parentSpanId, second.spanId);
    assert.equal(branch.outcome, true);
    assert.ok(second.startMs <= branch.atMs && branch.atMs <= second.endMs);
  } finally {
    a.release.resolve();
    b.release.resolve();
    await Promise.allSettled([request]);
    await app.close();
  }
});

test('S11 开关采集都保留原始返回值、同步异常和异步拒绝且条件只求值一次', async () => {
  async function run(tracingEnabled: boolean) {
    const events: EventBatch[] = [];
    const tracing = tracingEnabled ? createTracing({ manifest, send: batch => { events.push(validateEventBatch(batch)); } }) : undefined;
    const app = Fastify();
    tracing?.configure(app);
    app.get('/probe', async () => {
      const result = { count: 1 };
      const syncError = new Error('原同步错误');
      const asyncError = new Error('原异步错误');
      let calls = 0;
      const returned = at('probe.first', () => { calls += 1; return result; });
      assert.equal(returned, result);
      assert.throws(() => at('probe.sync', () => { calls += 1; throw syncError; }), error => error === syncError);
      const promise = Promise.resolve().then(() => { throw asyncError; });
      const rejected = at('probe.promise', () => { calls += 1; return promise; });
      assert.equal(rejected, promise);
      await assert.rejects(rejected, error => error === asyncError);
      let evaluations = 0;
      const evaluate = () => { evaluations += 1; return false; };
      const outcome = decision('probe.condition', evaluate());
      return { calls, evaluations, outcome };
    });
    try {
      const url = await listen(app);
      const response = await fetch(`${url}/probe`, { signal: AbortSignal.timeout(5000) });
      assert.equal(response.status, 200);
      const result = await response.json();
      if (tracing) {
        await tracing.flush();
        const batch = getBatch(response, events, manifest.buildId);
        const calls = eventsOf(batch, 'call');
        assert.deepEqual(calls.map(call => [call.callSiteId, call.status, call.errorCode]), [
          ['probe.first', 'ok', undefined], ['probe.sync', 'error', 'internal_error'], ['probe.promise', 'error', 'internal_error'],
        ]);
        assert.deepEqual(eventsOf(batch, 'branch').map(branch => [branch.branchId, branch.outcome]), [['probe.condition', false]]);
      }
      return result;
    } finally {
      await app.close();
    }
  }

  const enabled = await run(true);
  assert.deepEqual(enabled, { calls: 3, evaluations: 1, outcome: false });
  assert.deepEqual(await run(false), enabled);
});

test('导出失败仅报告诊断，未登记的路由继续处理且不产生记录', async () => {
  const diagnostics: string[] = [];
  let sendAttempts = 0;
  const tracing = createTracing({
    manifest,
    send() {
      sendAttempts += 1;
      throw new Error('内部传输细节');
    },
    onFailure(message) { diagnostics.push(message); },
  });
  const app = Fastify();
  tracing.configure(app);
  app.get('/probe', () => ({ status: at('probe.first', () => 'ok') }));
  app.get('/other', () => ({ status: at('probe.unused', () => 'ok') }));
  try {
    const url = await listen(app);
    const registered = await fetch(`${url}/probe`, { signal: AbortSignal.timeout(5000) });
    const unregistered = await fetch(`${url}/other`, { signal: AbortSignal.timeout(5000) });
    for (const response of [registered, unregistered]) {
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { status: 'ok' });
    }
    assert.equal(unregistered.headers.get('x-build-id'), null);
    assert.equal(unregistered.headers.get('x-trace-id'), null);
    await tracing.flush();
    assert.equal(sendAttempts, 1);
    assert.equal(diagnostics.length, 1);
    assert.ok(diagnostics[0]?.includes(manifest.buildId));
    assert.ok(diagnostics[0]?.includes(registered.headers.get('x-trace-id') || '缺少标识'));
    assert.ok(!diagnostics[0]?.includes('内部传输细节'));
  } finally {
    await app.close();
  }
});
