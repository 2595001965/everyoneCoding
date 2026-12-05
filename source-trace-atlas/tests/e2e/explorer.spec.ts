import { expect, test } from '@playwright/test';
import type { Page, Response } from '@playwright/test';
import { lineAndColumn, routeKey } from '@atlas/contracts';
import type { BuildSnapshot, RunDetail, SourceEdge } from '@atlas/contracts';
import { createPaymentAdapter } from '@atlas/orders';
import { startTestAtlas } from './support.js';

function callEdge(snapshot: BuildSnapshot, callSiteId: string) {
  const edge = snapshot.edges.find(edge => edge.kind === 'call' && edge.callSiteId === callSiteId);
  if (!edge) throw new Error(`快照缺少调用点 ${callSiteId}`);
  return edge;
}

function graphEdge(page: Page, edgeId: string) {
  return page.getByTestId('graph-edge').and(page.locator(`[data-edge-id="${edgeId}"]`));
}

async function expectSource(page: Page, snapshot: BuildSnapshot, edge: SourceEdge) {
  const file = snapshot.files.find(file => file.fileId === edge.location.fileId);
  if (!file) throw new Error(`快照缺少源码文件 ${edge.location.fileId}`);
  const line = lineAndColumn(file.text, edge.location.start).line;
  const source = page.getByTestId('source-panel');
  const selection = source.getByTestId('source-selection');
  await expect(source).toHaveAttribute('data-build-id', snapshot.buildId);
  await expect(selection).toHaveAttribute('data-edge-id', edge.edgeId);
  await expect(selection.getByText(file.path, { exact: true })).toBeVisible();
  const selected = source.locator(`[data-source-line="${line}"][data-selected="true"]`);
  await expect(selected).toBeVisible();
  await expect(selected.locator('mark')).toHaveText(file.text.slice(edge.location.start, edge.location.end));
  return line;
}

async function expectRun(page: Page, apiOrigin: string, response: Response, buildId: string) {
  const traceId = await response.headerValue('x-trace-id');
  if (!traceId) throw new Error('示例响应没有返回轨迹标识');
  expect(traceId).toMatch(/^[a-f0-9]{32}$/);
  expect(await response.headerValue('x-build-id')).toBe(buildId);
  const displayed = page.getByTestId('demo-result');
  await expect(displayed).toHaveAttribute('data-http-status', String(response.status()));
  await expect(displayed).toHaveAttribute('data-build-id', buildId);
  await expect(displayed).toHaveAttribute('data-trace-id', traceId);
  const choice = page.getByTestId('run-choice').and(page.locator(`[data-trace-id="${traceId}"]`));
  const mapping = page.getByTestId('mapping-status');
  await expect(mapping).toHaveAttribute('data-mapping-status', 'mapped');
  await expect(mapping.locator('code')).toHaveAttribute('title', traceId);
  const detail = await page.request.get(`${apiOrigin}/api/runs/${buildId}/${traceId}`, { timeout: 25_000 });
  expect(detail.status()).toBe(200);
  const run = await detail.json() as RunDetail;
  expect(run).toMatchObject({ buildId, traceId, mappingStatus: 'mapped', unmappedEvents: [] });
  return { choice, run };
}

function waitForRequest(page: Page, method: string, path: string) {
  return page.waitForResponse(response => response.request().method() === method && new URL(response.url()).pathname === path,
    { timeout: 25_000 });
}

async function edgeHitPoint(page: Page, edgeId: string) {
  return page.getByTestId(`rf__edge-${edgeId}`).locator('.react-flow__edge-interaction').evaluate(element => {
    const path = element as SVGPathElement;
    const length = path.getTotalLength();
    const transform = path.getScreenCTM()!;
    for (let index = 1; index < 20; index++) {
      const { x, y } = path.getPointAtLength(length * index / 20).matrixTransform(transform);
      if (document.elementFromPoint(x, y) === path) return { x, y };
    }
    throw new Error('调用连线上没有可点击的位置');
  });
}

for (const target of ['标签', '连线']) {
  test(`从调用边${target}拖动画布后仍可点击${target}定位源码`, async ({ page }) => {
    const atlas = await startTestAtlas();
    try {
      await page.goto(atlas.webOrigin);
      await page.getByLabel('图中入口').selectOption('GET /inventory/:sku');
      const edge = callEdge(atlas.snapshot, 'inventory.lookup');
      const label = graphEdge(page, edge.edgeId);
      await label.hover();
      const start = await label.boundingBox();
      if (!start) throw new Error('调用边标签没有显示');
      const { x, y } = target === '标签' ? { x: start.x + start.width / 2, y: start.y + start.height / 2 } :
        await edgeHitPoint(page, edge.edgeId);
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x - 60, y + 40, { steps: 8 });
      await page.mouse.up();

      await expect.poll(async () => Math.round((await label.boundingBox())!.x - start.x)).toBe(-60);
      await expect.poll(async () => Math.round((await label.boundingBox())!.y - start.y)).toBe(40);
      await expect(page.getByTestId('source-selection')).toHaveCount(0);
      await page.mouse.click(x - 60, y + 40);
      await expectSource(page, atlas.snapshot, edge);
    } finally {
      await atlas.close();
    }
  });
}

test('S12 运行支付拒绝与重试，从图和时间轴定位源码并切换到库存请求（S03、S05、S06）', async ({ page }) => {
  const payment = createPaymentAdapter();
  const atlas = await startTestAtlas({ orders: { payment } });
  try {
    const { snapshot, manifest, apiOrigin, ordersOrigin } = atlas;
    const reserved = callEdge(snapshot, 'orders.auditReserved');
    const confirmed = callEdge(snapshot, 'orders.auditConfirmed');
    const charge = callEdge(snapshot, 'orders.charge');
    const release = callEdge(snapshot, 'orders.releaseStock');
    const lookup = callEdge(snapshot, 'inventory.lookup');
    expect(reserved.to).toBe(confirmed.to);
    const orderEntry = manifest.entries[routeKey('POST', '/orders')]!;
    const inventoryEntry = manifest.entries[routeKey('GET', '/inventory/:sku')]!;

    await page.goto(atlas.webOrigin, { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: '源码调用图' })).toBeVisible();
    await expect(page.getByText('暂无请求记录。')).toBeVisible({ timeout: 25_000 });
    const runExample = page.getByRole('button', { name: '运行示例', exact: true });
    const queryInventory = page.getByRole('button', { name: '查询库存', exact: true });
    const paymentScenario = page.getByLabel('支付场景');
    const reservedGraph = graphEdge(page, reserved.edgeId);
    const confirmedGraph = graphEdge(page, confirmed.edgeId);
    const chargeGraph = graphEdge(page, charge.edgeId);
    await expect(reservedGraph).toHaveAttribute('data-hit-count', '0');

    await paymentScenario.selectOption('declined');
    await expect(runExample).toBeEnabled();
    const [declined] = await Promise.all([waitForRequest(page, 'POST', '/orders'), runExample.click()]);
    expect(declined.status()).toBe(402);
    expect(declined.request().postDataJSON()).toEqual({ sku: 'SKU-A', qty: 1, paymentScenario: 'declined' });
    expect(await declined.json()).toMatchObject({ orderId: expect.any(String), status: 'payment_failed' });
    const failure = await expectRun(page, apiOrigin, declined, manifest.buildId);
    expect(failure.run.edgeHits[orderEntry]?.count).toBe(1);
    expect(failure.run.edgeHits[reserved.edgeId]?.count).toBe(1);
    expect(failure.run.edgeHits[confirmed.edgeId]).toBeUndefined();
    expect(failure.run.edgeHits[release.edgeId]?.count).toBe(1);
    await expect(reservedGraph).toHaveAttribute('data-observation', 'observed');
    await expect(reservedGraph).toHaveAttribute('data-hit-count', '1');
    await expect(confirmedGraph).toHaveAttribute('data-observation', 'idle');
    await expect(confirmedGraph).toHaveAttribute('data-hit-count', '0');
    await expect(chargeGraph).toHaveAttribute('data-observation', 'failed');
    await expect(graphEdge(page, release.edgeId)).toHaveAttribute('data-hit-count', '1');

    await reservedGraph.click();
    const reservedLine = await expectSource(page, snapshot, reserved);
    await expect(page.getByTestId('source-instances').getByRole('button')).toHaveCount(1);
    await confirmedGraph.click();
    const confirmedLine = await expectSource(page, snapshot, confirmed);
    expect(confirmedLine).not.toBe(reservedLine);
    await expect(page.getByTestId('source-instances').getByRole('button')).toHaveCount(0);

    const restoredInventory = await page.request.get(`${ordersOrigin}/inventory/SKU-A`, { timeout: 25_000 });
    expect(restoredInventory.status()).toBe(200);
    expect(await restoredInventory.json()).toEqual({ sku: 'SKU-A', available: 2, held: 0 });
    expect(payment.charges).toHaveLength(0);

    await paymentScenario.selectOption('retry-success');
    await expect(runExample).toBeEnabled();
    const [retried] = await Promise.all([waitForRequest(page, 'POST', '/orders'), runExample.click()]);
    expect(retried.status()).toBe(201);
    expect(retried.request().postDataJSON()).toEqual({ sku: 'SKU-A', qty: 1, paymentScenario: 'retry-success' });
    const retriedOrder = await retried.json();
    expect(retriedOrder).toMatchObject({ orderId: expect.any(String), status: 'confirmed' });
    const success = await expectRun(page, apiOrigin, retried, manifest.buildId);
    const charges = success.run.timeline.flatMap(event => event.kind === 'call' && event.callSiteId === 'orders.charge' ? [event] : []);
    expect(charges.map(event => [event.status, event.errorCode])).toEqual([['error', 'payment_not_sent'], ['ok', undefined]]);
    expect(new Set(charges.map(event => event.spanId)).size).toBe(2);
    expect(new Set(charges.map(event => event.eventId)).size).toBe(2);
    expect(charges.every(event => event.edgeId === charge.edgeId && event.endMs >= event.startMs)).toBe(true);
    expect(success.run.edgeHits[charge.edgeId]).toEqual({ count: 2, eventIds: charges.map(event => event.eventId) });
    expect(payment.attempts.filter(attempt => attempt.orderId === retriedOrder.orderId).map(attempt => attempt.attempt)).toEqual([1, 2]);
    expect(payment.charges.map(attempt => [attempt.orderId, attempt.attempt])).toEqual([[retriedOrder.orderId, 2]]);
    await expect(chargeGraph).toHaveAttribute('data-hit-count', '2');
    await expect(reservedGraph).toHaveAttribute('data-hit-count', '1');
    await expect(confirmedGraph).toHaveAttribute('data-hit-count', '1');
    await expect(graphEdge(page, release.edgeId)).toHaveAttribute('data-hit-count', '0');

    const chargeEvents = page.getByTestId('timeline-event').and(page.locator(`[data-edge-id="${charge.edgeId}"]`));
    await expect(chargeEvents).toHaveCount(2);
    for (const event of charges) {
      const timeline = chargeEvents.and(page.locator(`[data-event-id="${event.eventId}"]`));
      await expect(timeline).toHaveAttribute('data-span-id', event.spanId);
      await expect(timeline).toContainText(/\d+(?:\.\d{1,2})? 毫秒/);
      await expect(timeline).toContainText(event.status === 'error' ? '首次未发送' : '成功');
      await timeline.click();
      await expect(timeline).toHaveAttribute('aria-pressed', 'true');
      await expect(chargeGraph).toHaveAttribute('aria-pressed', 'true');
      await expectSource(page, snapshot, charge);
      const instances = page.getByTestId('source-instances').getByRole('button');
      await expect(instances).toHaveCount(2);
      await expect(instances.and(page.locator(`[data-instance-id="${event.eventId}"]`))).toHaveAttribute('aria-pressed', 'true');
    }

    await expect(queryInventory).toBeEnabled();
    const [inventory] = await Promise.all([waitForRequest(page, 'GET', '/inventory/SKU-A'), queryInventory.click()]);
    expect(inventory.status()).toBe(200);
    expect(await inventory.json()).toEqual({ sku: 'SKU-A', available: 1, held: 0 });
    const stockRun = await expectRun(page, apiOrigin, inventory, manifest.buildId);
    expect(Object.keys(stockRun.run.edgeHits).sort()).toEqual([inventoryEntry, lookup.edgeId].sort());
    expect(stockRun.run.timeline).toHaveLength(2);
    await expect(page.getByLabel('图中入口')).toHaveValue('GET /inventory/:sku');
    await expect(graphEdge(page, inventoryEntry)).toHaveAttribute('data-hit-count', '1');
    await expect(graphEdge(page, lookup.edgeId)).toHaveAttribute('data-hit-count', '1');
    await expect(chargeGraph).toHaveCount(0);
    await expect(page.getByTestId('source-selection')).toHaveCount(0);

    await page.getByLabel('请求路由').selectOption('/orders');
    await page.getByLabel('业务结果').selectOption('payment_failed');
    await expect(page.getByTestId('run-choice')).toHaveCount(1, { timeout: 25_000 });
    await failure.choice.click();
    await expect(failure.choice).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByLabel('图中入口')).toHaveValue('POST /orders');
    await expect(chargeGraph).toHaveAttribute('data-hit-count', '1');
    await expect(chargeGraph).toHaveAttribute('aria-pressed', 'false');
    await expect(confirmedGraph).toHaveAttribute('data-hit-count', '0');
    await expect(graphEdge(page, lookup.edgeId)).toHaveCount(0);
    await reservedGraph.click();
    expect(await expectSource(page, snapshot, reserved)).toBe(reservedLine);
  } finally {
    await atlas.close();
  }
});
