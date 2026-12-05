import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { cp, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import type { APIRequestContext, APIResponse, Page } from '@playwright/test';
import { lineAndColumn, validateEventBatch } from '@atlas/contracts';
import type {
  BuildSnapshot, CallEvent, EventBatch, RunDetail, RunSummary, RuntimeEvent, SourceFile,
} from '@atlas/contracts';
import { buildIndex } from '@atlas/indexer';
import { createInventory, PaymentError } from '@atlas/orders';
import { startTestAtlas } from './support.js';

const demoDirectory = fileURLToPath(new URL('../../examples/orders/', import.meta.url));
type RunIdentity = Pick<RunDetail, 'buildId' | 'traceId'>;

function identity(response: APIResponse): RunIdentity {
  const { 'x-build-id': buildId, 'x-trace-id': traceId } = response.headers();
  assert.ok(buildId && traceId, '真实 HTTP 响应应返回构建和请求标识');
  return { buildId, traceId };
}

function runUrl(origin: string, { buildId, traceId }: RunIdentity): string {
  return `${origin}/api/runs/${buildId}/${traceId}`;
}

async function readRun(request: APIRequestContext, origin: string, run: RunIdentity): Promise<RunDetail> {
  const url = runUrl(origin, run);
  await expect.poll(async () => (await request.get(url)).status(), {
    message: `等待请求 ${run.traceId} 落库`,
  }).toBe(200);
  return (await request.get(url)).json();
}

function callEdge(snapshot: BuildSnapshot, callSiteId: string) {
  const edge = snapshot.edges.find(edge => edge.kind === 'call' && edge.callSiteId === callSiteId);
  assert.ok(edge?.kind === 'call', `找不到源码调用点 ${callSiteId}`);
  return edge;
}

function branchEdge(snapshot: BuildSnapshot, branchId: string, outcome: boolean) {
  const edge = snapshot.edges.find(edge => edge.kind === 'branch' && edge.branchId === branchId && edge.outcome === outcome);
  assert.ok(edge?.kind === 'branch', `找不到分支 ${branchId}=${outcome}`);
  return edge;
}

function requestEvent(run: { timeline: RuntimeEvent[] }) {
  const event = run.timeline.find(event => event.kind === 'request');
  assert.ok(event, '轨迹中应有入口事件');
  return event;
}

function callEvent(run: RunDetail, callSiteId: string) {
  const event = run.timeline.find(event => event.kind === 'call' && event.callSiteId === callSiteId);
  assert.ok(event?.kind === 'call', `轨迹中应有调用 ${callSiteId}`);
  return event;
}

function runChoice(page: Page, { buildId, traceId }: RunIdentity) {
  return page.getByTestId('run-choice').and(page.locator(`[data-build-id="${buildId}"][data-trace-id="${traceId}"]`));
}

function timelineEvent(page: Page, eventId: string) {
  return page.getByTestId('timeline-event').and(page.locator(`[data-event-id="${eventId}"]`));
}

test('S07 并发请求保持请求、分支、实例父级和库存隔离', async ({ request }) => {
  const declinedGate = Promise.withResolvers<void>();
  const timeoutGate = Promise.withResolvers<void>();
  const entered: string[] = [];
  const atlas = await startTestAtlas({ orders: {
    inventory: createInventory([{ sku: 'SKU-A', available: 2, held: 0 }, { sku: 'SKU-B', available: 2, held: 0 }]),
    payment: {
      async charge({ sku, paymentScenario }) {
        entered.push(sku);
        if (paymentScenario === 'declined') {
          await declinedGate.promise;
          throw new PaymentError('payment_declined');
        }
        await timeoutGate.promise;
        throw new PaymentError('payment_timeout');
      },
    },
  } });
  const orderUrl = `${atlas.ordersOrigin}/orders`;
  const pending = [
    request.post(orderUrl, { data: { sku: 'SKU-A', qty: 1, paymentScenario: 'declined' } }),
    request.post(orderUrl, { data: { sku: 'SKU-B', qty: 1, paymentScenario: 'timeout' } }),
  ] as const;
  const allResponses = Promise.all(pending);
  void allResponses.catch(() => undefined);
  try {
    await expect.poll(() => [...entered].sort()).toEqual(['SKU-A', 'SKU-B']);
    timeoutGate.resolve();
    const timeoutResponse = await pending[1];
    expect(timeoutResponse.status()).toBe(202);
    expect(await timeoutResponse.json()).toMatchObject({ status: 'payment_pending' });
    declinedGate.resolve();
    const [declinedResponse] = await allResponses;
    expect(declinedResponse.status()).toBe(402);
    expect(await declinedResponse.json()).toMatchObject({ status: 'payment_failed' });

    const declinedIdentity = identity(declinedResponse);
    const timeoutIdentity = identity(timeoutResponse);
    expect(declinedIdentity.buildId).toBe(atlas.snapshot.buildId);
    expect(timeoutIdentity.buildId).toBe(declinedIdentity.buildId);
    expect(timeoutIdentity.traceId).not.toBe(declinedIdentity.traceId);
    const [declined, timeout] = await Promise.all([
      readRun(request, atlas.apiOrigin, declinedIdentity), readRun(request, atlas.apiOrigin, timeoutIdentity),
    ]);
    const declineTrue = branchEdge(atlas.snapshot, 'orders.paymentDeclined', true).edgeId;
    const declineFalse = branchEdge(atlas.snapshot, 'orders.paymentDeclined', false).edgeId;
    const pendingTrue = branchEdge(atlas.snapshot, 'orders.paymentPending', true).edgeId;
    const release = callEdge(atlas.snapshot, 'orders.releaseStock').edgeId;
    const declinedCharge = callEvent(declined, 'orders.charge');
    const timeoutCharge = callEvent(timeout, 'orders.charge');
    expect(declined).toMatchObject({ ...declinedIdentity, mappingStatus: 'mapped', unmappedEvents: [] });
    expect(timeout).toMatchObject({ ...timeoutIdentity, mappingStatus: 'mapped', unmappedEvents: [] });
    expect(declined.edgeHits[declineTrue]?.count).toBe(1);
    expect(declined.edgeHits[release]?.count).toBe(1);
    expect(declined.edgeHits[declineFalse]).toBeUndefined();
    expect(timeout.edgeHits[declineFalse]?.count).toBe(1);
    expect(timeout.edgeHits[pendingTrue]?.count).toBe(1);
    expect(timeout.edgeHits[release]).toBeUndefined();
    expect(timeout.edgeHits[declineTrue]).toBeUndefined();
    expect(declinedCharge).toMatchObject({ errorCode: 'payment_declined', parentSpanId: requestEvent(declined).spanId });
    expect(timeoutCharge).toMatchObject({ errorCode: 'payment_timeout', parentSpanId: requestEvent(timeout).spanId });
    expect(declinedCharge.parentSpanId).not.toBe(timeoutCharge.parentSpanId);
    expect(Math.max(timeoutCharge.startMs, declinedCharge.startMs)).toBeLessThan(timeoutCharge.endMs);
    expect(timeoutCharge.endMs).toBeLessThan(declinedCharge.endMs);
    const declinedIds = new Set(declined.timeline.map(event => event.eventId));
    expect(timeout.timeline.some(event => declinedIds.has(event.eventId))).toBe(false);

    const inventory = await Promise.all(['SKU-A', 'SKU-B'].map(sku => request.get(`${atlas.ordersOrigin}/inventory/${sku}`)));
    expect(inventory.map(response => response.status())).toEqual([200, 200]);
    expect(await Promise.all(inventory.map(response => response.json()))).toEqual([
      { sku: 'SKU-A', available: 2, held: 0 }, { sku: 'SKU-B', available: 1, held: 1 },
    ]);
  } finally {
    declinedGate.resolve();
    timeoutGate.resolve();
    await allResponses.catch(() => undefined);
    await atlas.close();
  }
});

test('S08 登记插行后的构建，从旧请求仍打开原始源码行', async ({ page, request }) => {
  const atlas = await startTestAtlas();
  try {
    const response = await request.post(`${atlas.ordersOrigin}/orders`, {
      data: { sku: 'SKU-A', qty: 1, paymentScenario: 'declined' },
    });
    expect(response.status()).toBe(402);
    const run = identity(response);
    const detail = await readRun(request, atlas.apiOrigin, run);
    const reserved = callEvent(detail, 'orders.auditReserved');
    const oldEdge = callEdge(atlas.snapshot, reserved.callSiteId);
    const oldFile = atlas.snapshot.files.find(file => file.fileId === oldEdge.location.fileId);
    assert.ok(oldFile);
    const oldLine = lineAndColumn(oldFile.text, oldEdge.location.start).line;

    const copiedConfig = join(atlas.tempDir, 'tsconfig.json');
    await cp(join(demoDirectory, 'src'), join(atlas.tempDir, 'src'), { recursive: true });
    const demoConfig = JSON.parse(await readFile(join(demoDirectory, 'tsconfig.json'), 'utf8'));
    await writeFile(copiedConfig, JSON.stringify({ ...demoConfig, exclude: [] }));
    const copiedSource = join(atlas.tempDir, oldFile.path);
    const startOfLine = oldFile.text.lastIndexOf('\n', oldEdge.location.start) + 1;
    const marker = '      // 新构建在预留审计前插入一行';
    await writeFile(copiedSource, `${oldFile.text.slice(0, startOfLine)}${marker}\n${oldFile.text.slice(startOfLine)}`);
    const { snapshot: changed } = buildIndex(copiedConfig);
    expect(changed.buildId).not.toBe(run.buildId);
    const newEdge = callEdge(changed, reserved.callSiteId);
    const register = await request.put(`${atlas.apiOrigin}/api/builds/${changed.buildId}`, { data: changed });
    expect(register.status()).toBe(201);
    const fetchFile = async (buildId: string, fileId: string): Promise<SourceFile> => {
      const source = await request.get(`${atlas.apiOrigin}/api/builds/${buildId}/files/${fileId}`);
      expect(source.status()).toBe(200);
      return source.json();
    };
    const [storedOld, storedNew] = await Promise.all([
      fetchFile(run.buildId, oldEdge.location.fileId), fetchFile(changed.buildId, newEdge.location.fileId),
    ]);
    expect(storedOld).toEqual(oldFile);
    expect(storedNew.text).toContain(marker);
    expect(lineAndColumn(storedNew.text, newEdge.location.start).line).toBe(oldLine + 1);
    expect(storedNew.text.slice(newEdge.location.start, newEdge.location.end)).toBe(
      storedOld.text.slice(oldEdge.location.start, oldEdge.location.end),
    );

    await page.goto(atlas.webOrigin);
    await expect(page.getByLabel('构建版本')).toHaveValue(changed.buildId);
    await runChoice(page, run).click();
    await expect(page.getByLabel('构建版本')).toHaveValue(run.buildId);
    await expect(page.getByTestId('mapping-status')).toHaveAttribute('data-mapping-status', 'mapped');
    const savedEvent = timelineEvent(page, reserved.eventId);
    await expect(savedEvent).toHaveAttribute('data-edge-id', oldEdge.edgeId);
    await savedEvent.click();
    const sourcePanel = page.getByTestId('source-panel');
    await expect(sourcePanel).toHaveAttribute('data-build-id', run.buildId);
    await expect(sourcePanel.getByTestId('source-selection')).toContainText(`第 ${oldLine} 行`);
    const sourceLine = sourcePanel.locator(`[data-source-line="${oldLine}"][data-selected="true"]`);
    await expect(sourceLine.locator('mark')).toHaveText(storedOld.text.slice(oldEdge.location.start, oldEdge.location.end));
    await expect(sourcePanel).not.toContainText(marker);
  } finally {
    await atlas.close();
  }
});

test('S08–S09 运行记录可独立回放，缺快照及未映射事件在网页可见', async ({ page, request }) => {
  const batches = new Map<string, EventBatch>();
  const source = await startTestAtlas({ onBatch: batch => { batches.set(batch.traceId, batch); } });
  let replay: Awaited<ReturnType<typeof startTestAtlas>> | undefined;
  try {
    const response = await request.post(`${source.ordersOrigin}/orders`, {
      data: { sku: 'SKU-A', qty: 1, paymentScenario: 'declined' },
    });
    expect(response.status()).toBe(402);
    const run = identity(response);
    await expect.poll(() => batches.has(run.traceId)).toBe(true);
    const captured = batches.get(run.traceId);
    assert.ok(captured);
    const entry = requestEvent({ timeline: captured.events });
    const unknown: CallEvent = {
      kind: 'call', eventId: randomUUID(), spanId: 'be00000000000001', parentSpanId: entry.spanId,
      callSiteId: 'integration.unmapped', startMs: entry.startMs + 0.001, endMs: entry.startMs + 0.002, status: 'ok',
    };

    replay = await startTestAtlas({ registerSnapshot: false });
    const replayOrigin = replay.apiOrigin;
    const postEvents = (events: RuntimeEvent[]) => request.post(`${replayOrigin}/api/events`, { data: { ...captured, events } });
    const orderedLater = [...captured.events].reverse();
    const [first, ...rest] = orderedLater;
    assert.ok(first && first.kind !== 'request');
    const result1 = await postEvents([first, unknown]);
    expect(result1.status()).toBe(200);
    expect(await result1.json()).toEqual({ inserted: 2, duplicates: 0 });
    const result2 = await postEvents(rest);
    expect(result2.status()).toBe(200);
    expect(await result2.json()).toEqual({ inserted: rest.length, duplicates: 0 });
    const repeated = await postEvents(orderedLater);
    expect(repeated.status()).toBe(200);
    expect(await repeated.json()).toEqual({ inserted: 0, duplicates: captured.events.length });

    const missing = await readRun(request, replay.apiOrigin, run);
    expect(missing).toMatchObject({ ...run, mappingStatus: 'snapshot_missing', edgeHits: {} });
    expect(missing.timeline[0]?.eventId).toBe(entry.eventId);
    expect(missing.timeline.map(event => event.kind === 'branch' ? event.atMs : event.startMs)).toEqual(
      missing.timeline.map(event => event.kind === 'branch' ? event.atMs : event.startMs).sort((a, b) => a - b),
    );
    expect(missing.unmappedEvents).toEqual(missing.timeline);
    expect(missing.timeline).toHaveLength(captured.events.length + 1);
    await page.goto(replay.webOrigin);
    await runChoice(page, run).click();
    await expect(page.getByTestId('mapping-status')).toHaveAttribute('data-mapping-status', 'snapshot_missing');
    await expect(page.getByText('缺少此构建的源码快照。')).toBeVisible();
    await expect(timelineEvent(page, entry.eventId)).toBeVisible();

    const registration = await request.put(`${replay.apiOrigin}/api/builds/${run.buildId}`, { data: source.snapshot });
    expect(registration.status()).toBe(201);
    const partial = await readRun(request, replay.apiOrigin, run);
    expect(partial.mappingStatus).toBe('partial');
    expect(partial.unmappedEvents).toEqual([unknown]);
    const reserved = callEdge(source.snapshot, 'orders.auditReserved');
    const confirmed = callEdge(source.snapshot, 'orders.auditConfirmed');
    const reservedInstance = callEvent(partial, reserved.callSiteId);
    expect(partial.edgeHits[reserved.edgeId]).toEqual({ count: 1, eventIds: [reservedInstance.eventId] });
    expect(partial.edgeHits[confirmed.edgeId]).toBeUndefined();

    const conflict = await postEvents([{ ...unknown, eventId: randomUUID() }, { ...unknown, callSiteId: 'integration.conflict' }]);
    expect(conflict.status()).toBe(409);
    expect(await conflict.json()).toMatchObject({ code: 'event_conflict' });
    expect(await readRun(request, replay.apiOrigin, run)).toEqual(partial);

    await page.reload();
    await runChoice(page, run).click();
    await expect(page.getByTestId('mapping-status')).toHaveAttribute('data-mapping-status', 'partial');
    const unmapped = timelineEvent(page, unknown.eventId);
    await expect(unmapped).toHaveAttribute('data-mapped', 'false');
    await expect(unmapped).toContainText('未映射');
    const confirmedGraph = page.getByTestId('graph-edge').and(page.locator(`[data-edge-id="${confirmed.edgeId}"]`));
    await expect(confirmedGraph).toHaveAccessibleName(/未观测/);
  } finally {
    await Promise.all([source.close(), replay?.close()]);
  }
});

test('S10 真实请求的原始输入与支付异常只保留受控事件字段', async ({ request }) => {
  const headerMarker = `trace-header-${randomUUID()}`;
  const bodyMarker = `trace-body-${randomUUID()}`;
  const errorMarker = `trace-error-${randomUUID()}`;
  const batches = new Map<string, EventBatch>();
  let attempts = 0;
  const atlas = await startTestAtlas({
    orders: { payment: {
      charge() {
        attempts += 1;
        throw new PaymentError('payment_declined', errorMarker);
      },
    } },
    onBatch: batch => { batches.set(batch.traceId, batch); },
  });
  try {
    const response = await request.post(`${atlas.ordersOrigin}/orders`, {
      headers: { 'x-atlas-test-marker': headerMarker },
      data: { sku: 'SKU-A', qty: 1, paymentScenario: 'declined', extra: bodyMarker },
    });
    expect(response.status()).toBe(402);
    expect(await response.json()).toMatchObject({ status: 'payment_failed' });
    expect(attempts).toBe(1);
    const run = identity(response);
    await expect.poll(() => batches.has(run.traceId)).toBe(true);
    const exported = batches.get(run.traceId);
    assert.ok(exported);
    expect(validateEventBatch(exported)).toEqual(exported);
    const detail = await readRun(request, atlas.apiOrigin, run);
    expect(detail).toMatchObject({ ...run, mappingStatus: 'mapped' });
    expect(callEvent(detail, 'orders.charge')).toMatchObject({ status: 'error', errorCode: 'payment_declined' });

    const list = await request.get(`${atlas.apiOrigin}/api/runs`, {
      params: { buildId: run.buildId, route: '/orders', result: 'payment_failed' },
    });
    expect(list.status()).toBe(200);
    const summaries: RunSummary[] = await list.json();
    expect(summaries).toMatchObject([{ ...run, result: 'payment_failed', httpStatus: 402 }]);

    const db = new DatabaseSync(atlas.dbPath, { readOnly: true });
    try {
      const runtime = db.prepare('SELECT * FROM runtime_events WHERE build_id = ? AND trace_id = ?')
        .all(run.buildId, run.traceId);
      const summary = db.prepare('SELECT * FROM request_summaries WHERE build_id = ? AND trace_id = ?')
        .get(run.buildId, run.traceId);
      assert.ok(summary);
      expect(runtime.map(row => row.event_id).sort()).toEqual(exported.events.map(event => event.eventId).sort());
      expect(summary).toMatchObject({ trace_id: run.traceId, result: 'payment_failed', http_status: 402 });
      const inspected = [
        ['导出事件', exported], ['SQLite 运行表', { runtime, summary }], ['查询响应', { detail, summaries }],
      ] as const;
      for (const [label, value] of inspected) {
        for (const marker of [headerMarker, bodyMarker, errorMarker]) {
          expect(JSON.stringify(value), label).not.toContain(marker);
        }
      }
    } finally {
      db.close();
    }
  } finally {
    await atlas.close();
  }
});
