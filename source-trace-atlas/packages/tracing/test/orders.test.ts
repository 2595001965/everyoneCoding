import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import { routeKey, validateEventBatch } from '@atlas/contracts';
import type { ErrorCode, EventBatch, PaymentScenario } from '@atlas/contracts';
import { buildIndex } from '@atlas/indexer';
import {
  createAuditLog, createInventory, createOrdersApp, createOrdersTracing, createPaymentAdapter, PaymentError,
} from '@atlas/orders';
import type { OrderResponse, OrdersOptions } from '@atlas/orders';
import { createHttpEventSender } from '../src/index.js';
import { deferred, eventsOf, getBatch, listen, within } from './fixtures.js';

const { manifest } = buildIndex(fileURLToPath(new URL('../../../examples/orders/tsconfig.json', import.meta.url)));

async function withOrders<T>(
  tracingEnabled: boolean,
  run: (options: { url: string; batches: EventBatch[]; flush: () => Promise<void> }) => Promise<T>,
  options: OrdersOptions = {},
) {
  const batches: EventBatch[] = [];
  const tracing = tracingEnabled ? createOrdersTracing({
    manifest,
    send: batch => { batches.push(validateEventBatch(batch)); },
  }) : undefined;
  const service = createOrdersApp({ ...options, configure: tracing && (app => tracing.configure(app)) });
  try {
    const url = await listen(service.app);
    return await run({ url, batches, flush: async () => { await tracing?.flush(); } });
  } finally {
    try {
      await service.close();
    } finally {
      await tracing?.close();
    }
  }
}

function postOrder(
  url: string,
  paymentScenario: PaymentScenario,
  qty = 1,
  sku = 'SKU-A',
  extras?: { header: string; body: string },
) {
  const headers = new Headers({ 'content-type': 'application/json' });
  if (extras) headers.set('authorization', extras.header);
  return fetch(`${url}/orders`, {
    method: 'POST', headers, signal: AbortSignal.timeout(8000),
    body: JSON.stringify({ sku, qty, paymentScenario, payloadNote: extras?.body }),
  });
}

const scenarios: readonly {
  name: string;
  paymentScenario: PaymentScenario;
  qty: number;
  httpStatus: number;
  status: OrderResponse['status'];
  available: number;
  held: number;
  calls: string[];
  branches: Record<string, boolean>;
  chargeErrors: (ErrorCode | undefined)[];
}[] = [
  {
    name: 'S01 采集成功请求以及同一审计函数的两个调用点',
    paymentScenario: 'success', qty: 1, httpStatus: 201, status: 'confirmed', available: 1, held: 0,
    calls: ['orders.auditReserved', 'orders.auditConfirmed', 'orders.charge'],
    branches: { 'orders.stockAvailable': true }, chargeErrors: [undefined],
  },
  {
    name: 'S02 采集库存不足分支且没有支付和审计调用',
    paymentScenario: 'success', qty: 3, httpStatus: 409, status: 'rejected', available: 2, held: 0,
    calls: [], branches: { 'orders.stockAvailable': false }, chargeErrors: [],
  },
  {
    name: 'S03 采集支付明确拒绝和释放库存且没有确认审计',
    paymentScenario: 'declined', qty: 1, httpStatus: 402, status: 'payment_failed', available: 2, held: 0,
    calls: ['orders.auditReserved', 'orders.charge', 'orders.releaseStock'], chargeErrors: ['payment_declined'],
    branches: { 'orders.stockAvailable': true, 'orders.retryPayment': false, 'orders.paymentDeclined': true },
  },
  {
    name: 'S04 采集超时待确认分支且没有释放库存',
    paymentScenario: 'timeout', qty: 1, httpStatus: 202, status: 'payment_pending', available: 1, held: 1,
    calls: ['orders.auditReserved', 'orders.charge'], chargeErrors: ['payment_timeout'],
    branches: { 'orders.stockAvailable': true, 'orders.retryPayment': false, 'orders.paymentDeclined': false, 'orders.paymentPending': true },
  },
  {
    name: 'S05 在同一支付调用点采集失败和重试成功两个实例',
    paymentScenario: 'retry-success', qty: 1, httpStatus: 201, status: 'confirmed', available: 1, held: 0,
    calls: ['orders.auditReserved', 'orders.auditConfirmed', 'orders.charge', 'orders.charge'],
    branches: { 'orders.stockAvailable': true, 'orders.retryPayment': true }, chargeErrors: ['payment_not_sent', undefined],
  },
];

for (const scenario of scenarios) {
  test(scenario.name, async () => {
    async function run(tracingEnabled: boolean) {
      const payment = createPaymentAdapter();
      const audit = createAuditLog();
      return withOrders(tracingEnabled, async ({ url, batches, flush }) => {
        const response = await postOrder(url, scenario.paymentScenario, scenario.qty);
        const { orderId, status } = await response.json() as OrderResponse;
        assert.equal(response.status, scenario.httpStatus);
        assert.equal(status, scenario.status);

        if (tracingEnabled) {
          await flush();
          const batch = getBatch(response, batches, manifest.buildId);
          const requests = eventsOf(batch, 'request');
          assert.equal(requests.length, 1);
          const request = requests[0]!;
          assert.equal(request.method, 'POST');
          assert.equal(request.route, '/orders');
          assert.equal(request.entryEdgeId, manifest.entries[routeKey('POST', '/orders')]);
          assert.equal(request.httpStatus, scenario.httpStatus);
          assert.equal(request.result, scenario.status);

          const calls = eventsOf(batch, 'call');
          assert.deepEqual(calls.map(call => call.callSiteId).sort(), [...scenario.calls].sort());
          assert.ok(calls.every(call => call.parentSpanId === request.spanId && call.endMs >= call.startMs));
          assert.equal(new Set(calls.map(call => call.spanId)).size, calls.length);
          const charges = calls.filter(call => call.callSiteId === 'orders.charge').sort((a, b) => a.startMs - b.startMs);
          assert.deepEqual(charges.map(call => call.errorCode), scenario.chargeErrors);
          assert.deepEqual(charges.map(call => call.status), scenario.chargeErrors.map(code => code ? 'error' : 'ok'));

          const branches = eventsOf(batch, 'branch');
          assert.equal(branches.length, Object.keys(scenario.branches).length);
          assert.deepEqual(Object.fromEntries(branches.map(branch => [branch.branchId, branch.outcome])), scenario.branches);
          assert.ok(branches.every(branch => branch.parentSpanId === request.spanId));
        } else {
          assert.equal(response.headers.get('x-trace-id'), null);
          assert.equal(response.headers.get('x-build-id'), null);
          assert.deepEqual(batches, []);
        }

        const inventory = await fetch(`${url}/inventory/SKU-A`, { signal: AbortSignal.timeout(5000) });
        assert.equal(inventory.status, 200);
        const stock = await inventory.json();
        assert.deepEqual(stock, { sku: 'SKU-A', available: scenario.available, held: scenario.held });
        if (scenario.paymentScenario === 'retry-success') assert.equal(payment.charges.length, 1);
        return {
          status,
          stock,
          actions: audit.events.map(event => ({ ...event, orderId: event.orderId === orderId })),
          attempts: payment.attempts.map(attempt => ({ ...attempt, orderId: attempt.orderId === orderId })),
          charges: payment.charges.map(charge => ({ ...charge, orderId: charge.orderId === orderId })),
        };
      }, { audit, payment });
    }
    assert.deepEqual(await run(true), await run(false));
  });
}

test('S06 库存查询只采集自己的入口和一个查询调用', async () => {
  await withOrders(true, async ({ url, batches, flush }) => {
    const response = await fetch(`${url}/inventory/SKU-A`, { signal: AbortSignal.timeout(5000) });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { sku: 'SKU-A', available: 2, held: 0 });
    await flush();
    const batch = getBatch(response, batches, manifest.buildId);
    assert.equal(batch.events.length, 2);
    const [request] = eventsOf(batch, 'request');
    const [call] = eventsOf(batch, 'call');
    assert.ok(request && call);
    assert.equal(request.route, '/inventory/:sku');
    assert.equal(request.method, 'GET');
    assert.equal(request.entryEdgeId, manifest.entries[routeKey('GET', '/inventory/:sku')]);
    assert.equal(request.result, 'inventory');
    assert.equal(call.callSiteId, 'inventory.lookup');
    assert.equal(call.parentSpanId, request.spanId);
  });
});

test('S07 两条并发订单的轨迹、分支和库存分别归属各自请求', async () => {
  const a = { start: deferred(), release: deferred() };
  const b = { start: deferred(), release: deferred() };
  const simulated = createPaymentAdapter();
  const inventory = createInventory([
    { sku: 'SKU-A', available: 2, held: 0 }, { sku: 'SKU-B', available: 2, held: 0 },
  ]);
  const payment = {
    async charge(input: Parameters<typeof simulated.charge>[0]) {
      const gate = input.sku === 'SKU-A' ? a : b;
      gate.start.resolve();
      await gate.release.promise;
      return simulated.charge(input);
    },
  };
  await withOrders(true, async ({ url, batches, flush }) => {
    const first = postOrder(url, 'declined');
    const second = postOrder(url, 'success', 1, 'SKU-B');
    const responses = Promise.all([first, second]);
    try {
      await within(Promise.all([a.start.promise, b.start.promise]), '两个支付调用同时进入闸门');
      b.release.resolve();
      assert.equal((await second).status, 201);
      a.release.resolve();
      const [declined, confirmed] = await responses;
      assert.equal(declined.status, 402);
      assert.equal((await declined.json() as OrderResponse).status, 'payment_failed');
      assert.equal((await confirmed.json() as OrderResponse).status, 'confirmed');
      await flush();
      const failedBatch = getBatch(declined, batches, manifest.buildId);
      const successfulBatch = getBatch(confirmed, batches, manifest.buildId);
      assert.notEqual(failedBatch.traceId, successfulBatch.traceId);
      assert.deepEqual(batches.map(batch => eventsOf(batch, 'request')[0]?.result).sort(), ['confirmed', 'payment_failed']);
      assert.ok(eventsOf(failedBatch, 'branch').some(branch => branch.branchId === 'orders.paymentDeclined' && branch.outcome));
      assert.ok(eventsOf(successfulBatch, 'call').some(call => call.callSiteId === 'orders.auditConfirmed'));
      const [failedCharge] = eventsOf(failedBatch, 'call').filter(call => call.callSiteId === 'orders.charge');
      const [successfulCharge] = eventsOf(successfulBatch, 'call').filter(call => call.callSiteId === 'orders.charge');
      assert.ok(failedCharge && successfulCharge);
      assert.equal(failedCharge.parentSpanId, eventsOf(failedBatch, 'request')[0]?.spanId);
      assert.equal(successfulCharge.parentSpanId, eventsOf(successfulBatch, 'request')[0]?.spanId);
      assert.notEqual(failedCharge.parentSpanId, successfulCharge.parentSpanId);
      assert.ok(failedCharge.startMs < successfulCharge.endMs && successfulCharge.endMs < failedCharge.endMs);
      assert.deepEqual(inventory.lookup('SKU-A'), { sku: 'SKU-A', available: 2, held: 0 });
      assert.deepEqual(inventory.lookup('SKU-B'), { sku: 'SKU-B', available: 1, held: 0 });
    } finally {
      a.release.resolve();
      b.release.resolve();
      await Promise.allSettled([responses]);
    }
  }, { inventory, payment });
});

test('S10 真实 HTTP 导出排除请求头、正文及异常原文，重发保留事件身份', async () => {
  const markers = { header: 'only-in-header-29f7', body: 'only-in-body-90bd', error: 'only-in-error-ad8e' };
  const exported: EventBatch[] = [];
  const receivedPayloads: string[] = [];
  const receiver = Fastify();
  receiver.post('/api/events', async (request, reply) => {
    receivedPayloads.push(JSON.stringify(request.body));
    exported.push(validateEventBatch(request.body));
    return reply.code(exported.length === 1 ? 503 : 200).send({});
  });
  const tracing = createOrdersTracing({ manifest, send: createHttpEventSender(await listen(receiver)) });
  const service = createOrdersApp({
    configure: app => tracing.configure(app),
    payment: { charge() { throw new PaymentError('payment_declined', markers.error); } },
  });
  try {
    const url = await listen(service.app);
    const result = await postOrder(url, 'declined', 1, 'SKU-A', markers);
    assert.equal(result.status, 402);
    assert.equal((await result.json() as OrderResponse).status, 'payment_failed');
    await tracing.flush();
    assert.equal(exported.length, 2);
    assert.deepEqual(exported[0], exported[1]);
    assert.equal(exported[0]?.traceId, result.headers.get('x-trace-id'));
    for (const payload of receivedPayloads) {
      for (const marker of Object.values(markers)) assert.ok(!payload.includes(marker));
    }
    const charge = eventsOf(exported[0]!, 'call').find(call => call.callSiteId === 'orders.charge');
    assert.equal(charge?.errorCode, 'payment_declined');
  } finally {
    try {
      await service.close();
      await tracing.close();
    } finally {
      await receiver.close();
    }
  }
});

test('启用订单采集时拒绝缺少调用点的运行清单', () => {
  const incomplete = { ...manifest, callSiteIds: manifest.callSiteIds.filter(key => key !== 'orders.auditConfirmed') };
  assert.throws(() => createOrdersTracing({ manifest: incomplete, send() {} }), /orders\.auditConfirmed/);
});
