import assert from 'node:assert/strict';
import test from 'node:test';
import { lineAndColumn, snapshotRoutes, validateEventBatch, validateManifest, validateSnapshot, ValidationError } from '../src/index.js';
import { sampleEventBatch, sampleManifest, sampleSnapshot } from '../src/sample.js';

function expectPath(path: string) {
  return (error: unknown) => error instanceof ValidationError && error.path === path;
}

test('共享快照、清单和事件批次的合法样本可进行 JSON 往返', () => {
  assert.deepEqual(validateSnapshot(JSON.parse(JSON.stringify(sampleSnapshot))), sampleSnapshot);
  assert.deepEqual(validateEventBatch(JSON.parse(JSON.stringify(sampleEventBatch))), sampleEventBatch);
  assert.deepEqual(validateManifest(JSON.parse(JSON.stringify(sampleManifest))), sampleManifest);
  assert.deepEqual(snapshotRoutes(sampleSnapshot), [{ method: 'POST', route: '/orders', entryEdgeId: 'entry-orders' }]);
  const callEdges = sampleSnapshot.edges.filter(edge => edge.kind === 'call');
  assert.deepEqual(callEdges.map(edge => edge.to), ['audit', 'audit']);
  const source = sampleSnapshot.files[0]!.text;
  assert.deepEqual(callEdges.map(edge => lineAndColumn(source, edge.location.start)), [
    { line: 4, column: 5 }, { line: 5, column: 5 },
  ]);
});

test('快照校验指出悬空边、无效范围和路径越界字段', () => {
  const dangling = structuredClone(sampleSnapshot);
  dangling.edges[0]!.to = 'missing';
  assert.throws(() => validateSnapshot(dangling), expectPath('edges[0].to'));

  const range = structuredClone(sampleSnapshot);
  range.edges[1]!.location.end = range.files[0]!.text.length + 1;
  assert.throws(() => validateSnapshot(range), expectPath('edges[1].location.end'));

  const filePath = structuredClone(sampleSnapshot);
  filePath.files[0]!.path = '../orders.ts';
  assert.throws(() => validateSnapshot(filePath), expectPath('files[0].path'));
});

test('分支需要布尔值和独立的真假出口', () => {
  const value = structuredClone(sampleSnapshot);
  Object.assign(value.edges[3]!, { outcome: 'true' });
  assert.throws(() => validateSnapshot(value), expectPath('edges[3].outcome'));

  const duplicate = structuredClone(sampleSnapshot);
  Object.assign(duplicate.edges[4]!, { outcome: true });
  assert.throws(() => validateSnapshot(duplicate), expectPath('edges[4].outcome'));

  const incomplete = structuredClone(sampleSnapshot);
  incomplete.edges.pop();
  assert.throws(() => validateSnapshot(incomplete), expectPath('nodes[3].branchId'));
});

test('事件校验拒绝请求正文、原始错误、无效标识和反向时间', () => {
  const body = structuredClone(sampleEventBatch);
  Object.assign(body.events[0]!, { body: { secret: 'raw-request-marker' } });
  assert.throws(() => validateEventBatch(body), expectPath('events[0].body'));

  const rawError = structuredClone(sampleEventBatch);
  Object.assign(rawError.events[2]!, { status: 'error', errorCode: 'raw-exception-marker' });
  assert.throws(() => validateEventBatch(rawError), expectPath('events[2].errorCode'));

  const trace = { ...sampleEventBatch, traceId: '0'.repeat(32) };
  assert.throws(() => validateEventBatch(trace), expectPath('traceId'));

  const invalidSpan = structuredClone(sampleEventBatch);
  Object.assign(invalidSpan.events[2]!, { parentSpanId: 'invalid' });
  assert.throws(() => validateEventBatch(invalidSpan), expectPath('events[2].parentSpanId'));

  const time = structuredClone(sampleEventBatch);
  Object.assign(time.events[2]!, { endMs: 0 });
  assert.throws(() => validateEventBatch(time), expectPath('events[2].endMs'));
});

test('事件块可以乱序交付且无需同时包含父级', () => {
  const callOnly = { ...sampleEventBatch, events: [sampleEventBatch.events[2]!] };
  assert.deepEqual(validateEventBatch(callOnly), callOnly);
});

test('业务结果接受项目自有的短标识，拒绝空值、正文和超长结果', () => {
  const request = sampleEventBatch.events.find(event => event.kind === 'request')!;
  const batchWith = (result: unknown) => ({ ...sampleEventBatch, events: [{ ...request, result }] });
  for (const result of ['report.published', '已发布', 'x'.repeat(64)]) {
    assert.deepEqual(validateEventBatch(batchWith(result)), batchWith(result));
  }
  for (const result of [null, '', 'x'.repeat(65), 'unexpected error details', 'ok\n', { body: 'raw' }]) {
    assert.throws(() => validateEventBatch(batchWith(result)), expectPath('events[0].result'));
  }
});

test('以 UTF-16 偏移定位多行源码', () => {
  const source = '中🙂\r\n甲\u2028尾';
  assert.deepEqual(lineAndColumn(source, 3), { line: 1, column: 4 });
  assert.deepEqual(lineAndColumn(source, 5), { line: 2, column: 1 });
  assert.deepEqual(lineAndColumn(source, 7), { line: 3, column: 1 });
  assert.throws(() => lineAndColumn(source, 9), RangeError);
});
