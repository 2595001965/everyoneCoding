import test from 'node:test';
import assert from 'node:assert/strict';
import { createHealth, parseHealth, parsePort } from '../../packages/engineering/dist/index.js';
import { createServer } from '../../apps/platform-api/dist/server.js';
import { createBusinessServer } from '../../templates/backend/dist/server.js';

test('diagnostic contract rejects future versions, missing checks and false readiness', () => {
  const report = createHealth('platform-api', [{ name: 'database', status: 'unavailable', detail: 'not configured' }]);
  assert.equal(parseHealth(report).readiness, 'unavailable');
  for (const value of [null, {}, { ...report, schemaVersion: 2 }, { ...report, checks: [] }, { ...report, readiness: 'ready' }, { ...report, service: ['platform-api'] }, { ...report, readiness: ['unavailable'] }, { ...report, checks: [{ name: 'db', status: ['unavailable'], detail: '' }] }, { ...report, checkedAt: 'never' }]) assert.throws(() => parseHealth(value));
  assert.equal(parsePort(undefined, 4310), 4310);
  for (const value of ['', '0', '65536', '31abc', '2.5']) assert.throws(() => parsePort(value, 4310));
});

test('real HTTP liveness runs, missing database stays 503 and business domain stays separate', async () => {
  const api = createServer(); const business = createBusinessServer();
  try {
    const address = await api.listen({ host: '127.0.0.1', port: 0 });
    const live = await fetch(address + '/health/live');
    assert.equal(live.status, 200); assert.equal(parseHealth(await live.json()).service, 'platform-api');
    const ready = await fetch(address + '/health/ready');
    assert.equal(ready.status, 503); assert.equal(parseHealth(await ready.json()).readiness, 'unavailable');
    assert.equal((await fetch(address + '/accounts')).status, 404);
    const businessAddress = await business.listen({ host: '127.0.0.1', port: 0 });
    assert.equal((await (await fetch(businessAddress + '/health/live')).json()).service, 'business-api');
    assert.equal((await fetch(businessAddress + '/health/ready')).status, 404);
  } finally { await api.close(); await business.close(); }
});

test('unreachable PostgreSQL is failed and credentials are not echoed', async () => {
  const api = createServer('postgresql://test-user:not-a-real-secret@127.0.0.1:1/unavailable');
  try {
    const response = await api.inject('/health/ready');
    assert.equal(response.statusCode, 503); assert.equal(parseHealth(response.json()).readiness, 'failed');
    assert.ok(!response.body.includes('not-a-real-secret')); assert.ok(!response.body.includes('postgresql://'));
  } finally { await api.close(); }
});
