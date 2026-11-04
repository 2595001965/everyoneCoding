import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { serverFixture, sample, send, hasResult } from '../fixtures/agent.mjs';
import { rules } from '../fixtures/catalog.mjs';

test('Agent persists one fixed catalog/price version across actual tool roundtrip and later resolver changes', async () => {
  const server = await serverFixture(({ response, endpoint, body }) => send(response, endpoint, { calls: hasResult(body, endpoint) ? [] : [{ id: 'catalog-file', name: 'read_file', args: { path: 'main.ts' } }] }));
  const s = await sample(server.address); const previous = s.dependencies.resolve; let version = 1;
  const now = new Date().toISOString(), id = randomUUID();
  s.dependencies.resolve = async (...args) => {
    const snapshot = await previous(...args);
    return { ...snapshot, catalog: { source: server.address, catalogId: id, catalogVersion: version, expiresAt: new Date(Date.now() + 300000).toISOString(), price: { schemaVersion: 1, id, model: snapshot.model.model, version, effectiveFrom: now, publishedAt: now, source: '明确的固定版本契约样本', rules: rules() } } };
  };
  try {
    const sessionId = await s.start('使用固定价格版本读取文件'); version = 2; await s.runtime.settled(s.scope, sessionId);
    const session = await s.runtime.read(s.scope, sessionId); assert.equal(session.state, 'completed', session.reason); assert.equal(session.calls.length, 2); assert.equal(session.snapshot.catalog.catalogVersion, 1);
    for (const call of session.calls) assert.deepEqual(call.catalog, session.snapshot.catalog);
    const persisted = JSON.parse(await readFile(resolve(s.journal, s.scope.identityId, s.scope.projectId, sessionId + '.json'), 'utf8'));
    assert.equal(persisted.calls[1].catalog.price.version, 1); assert.equal(server.seen.length, 2);
  } finally { await s.close(); await server.close(); }
});
