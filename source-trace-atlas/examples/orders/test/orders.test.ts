import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PaymentScenario } from '@atlas/contracts';
import { createAuditLog, createInventory, createOrdersApp, createPaymentAdapter } from '@atlas/orders';
import type { AuditEvent, InventoryItem, OrderInput, OrderResponse } from '@atlas/orders';

const initialInventory: InventoryItem = { sku: 'SKU-A', available: 2, held: 0 };

async function withService(
  run: (fixture: {
    url: string;
    audit: ReturnType<typeof createAuditLog>;
    payment: ReturnType<typeof createPaymentAdapter>;
  }) => Promise<void>,
  seed: readonly InventoryItem[] = [initialInventory],
) {
  const inventory = createInventory(seed);
  const payment = createPaymentAdapter();
  const audit = createAuditLog();
  const service = createOrdersApp({ inventory, payment, audit });
  try {
    const url = await service.app.listen({ host: '127.0.0.1', port: 0 });
    await run({ url, audit, payment });
  } finally {
    await service.close();
  }
}

function postOrder(url: string, input: OrderInput) {
  return fetch(`${url}/orders`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  });
}

const scenarios: readonly {
  name: string;
  qty: number;
  paymentScenario: PaymentScenario;
  httpStatus: number;
  status: OrderResponse['status'];
  available: number;
  held: number;
  actions: AuditEvent['action'][];
  attempts: number[];
  charges: number[];
}[] = [
  {
    name: 'S01 订单成功后扣减库存并写入两条审计', qty: 1, paymentScenario: 'success',
    httpStatus: 201, status: 'confirmed', available: 1, held: 0,
    actions: ['reserved', 'confirmed'], attempts: [1], charges: [1],
  },
  {
    name: 'S02 库存不足时拒绝订单且不调用支付', qty: 3, paymentScenario: 'success',
    httpStatus: 409, status: 'rejected', available: 2, held: 0, actions: [], attempts: [], charges: [],
  },
  {
    name: 'S03 支付明确拒绝后释放库存并保留预留审计', qty: 1, paymentScenario: 'declined',
    httpStatus: 402, status: 'payment_failed', available: 2, held: 0,
    actions: ['reserved'], attempts: [1], charges: [],
  },
  {
    name: 'S04 支付超时进入待确认并保留库存预留', qty: 1, paymentScenario: 'timeout',
    httpStatus: 202, status: 'payment_pending', available: 1, held: 1,
    actions: ['reserved'], attempts: [1], charges: [],
  },
  {
    name: 'S05 首次未发送可重试一次并且只成功扣款一次', qty: 1, paymentScenario: 'retry-success',
    httpStatus: 201, status: 'confirmed', available: 1, held: 0,
    actions: ['reserved', 'confirmed'], attempts: [1, 2], charges: [2],
  },
];

for (const scenario of scenarios) {
  test(scenario.name, async () => {
    await withService(async ({ url, audit, payment }) => {
      const { qty, paymentScenario } = scenario;
      const input = { sku: 'SKU-A', qty, paymentScenario };
      const response = await postOrder(url, input);
      assert.equal(response.status, scenario.httpStatus);
      const order = await response.json() as OrderResponse;
      assert.match(order.orderId, /^[0-9a-f-]{36}$/);
      assert.equal(order.status, scenario.status);

      const inventory = await fetch(`${url}/inventory/SKU-A`);
      assert.equal(inventory.status, 200);
      assert.deepEqual(await inventory.json(), { sku: input.sku, available: scenario.available, held: scenario.held });

      const orderId = order.orderId;
      assert.deepEqual(audit.events, scenario.actions.map(action => ({ orderId, sku: input.sku, qty, action })));
      assert.deepEqual(payment.attempts, scenario.attempts.map(attempt => ({ orderId, ...input, attempt })));
      assert.deepEqual(payment.charges, scenario.charges.map(attempt => ({ orderId, ...input, attempt })));
    });
  });
}

test('S06 库存查询返回注入的种子并且无支付和审计', async () => {
  const seed = [{ sku: 'SKU-B', available: 5, held: 1 }];
  await withService(async ({ url, audit, payment }) => {
    const response = await fetch(`${url}/inventory/SKU-B`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), seed[0]);
    assert.deepEqual(audit.events, []);
    assert.deepEqual(payment.attempts, []);
  }, seed);
});

test('复位后重复下单得出相同业务结果和库存终态', async () => {
  for (const run of [1, 2]) {
    await withService(async ({ url }) => {
      const response = await postOrder(url, { sku: 'SKU-A', qty: 2, paymentScenario: 'success' });
      assert.equal(response.status, 201, `第 ${run} 次执行`);
      assert.equal((await response.json() as OrderResponse).status, 'confirmed');
      const inventory = await fetch(`${url}/inventory/SKU-A`);
      assert.deepEqual(await inventory.json(), { sku: 'SKU-A', available: 0, held: 0 });
    });
  }
});

test('非法数量和支付模式经 HTTP 拒绝且不改变库存', async () => {
  await withService(async ({ url, audit, payment }) => {
    const base = { sku: 'SKU-A', qty: 1, paymentScenario: 'success' };
    const invalidBodies = [
      { ...base, qty: 0 },
      { ...base, qty: 1.5 },
      { ...base, qty: '1' },
      { ...base, paymentScenario: 'unsupported' },
    ];
    for (const body of invalidBodies) {
      const response = await fetch(`${url}/orders`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
      });
      assert.equal(response.status, 400);
      await response.json();
    }
    const inventory = await fetch(`${url}/inventory/SKU-A`);
    assert.deepEqual(await inventory.json(), initialInventory);
    assert.deepEqual(audit.events, []);
    assert.deepEqual(payment.attempts, []);
  });
});
