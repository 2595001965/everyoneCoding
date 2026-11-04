import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from '../../apps/platform-api/dist/server.js';
import { contractExamples } from '../../packages/contracts/dist/index.js';
import { createInspectionCommand, readInspectionResult } from '../../packages/domain/dist/index.js';
test('real HTTP contract boundary returns correlated validation, explicit 400 and no persistence', async () => {
  const server = createServer();
  try {
    const address = await server.listen({ host: '127.0.0.1', port: 0 });
    async function send(body) { return fetch(address + '/contracts/inspect', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); }
    const command = createInspectionCommand(contractExamples[2].json);
    const response = await send(command); assert.equal(response.status, 200);
    const result = readInspectionResult(await response.json(), command); assert.equal(result.ok, true);
    const json = JSON.parse(result.value.normalizedJson); assert.equal(json.payload.normalized.input.value, 0); assert.ok(!Object.hasOwn(json.payload.normalized, 'cacheRead'));
    const malformed = await send({ ...command, requiredFeatures: ['unsupported'] }); assert.equal(malformed.status, 400); assert.equal((await malformed.json()).code, 'UNSUPPORTED_FEATURE');
    const invalidCommand = createInspectionCommand('{'); const invalid = await send(invalidCommand); assert.equal(invalid.status, 200); assert.equal(readInspectionResult(await invalid.json(), invalidCommand).error.code, 'INVALID_JSON');
    const unknown = await send({ ...command, token: 'never-echo-this' }); assert.equal(unknown.status, 400); assert.ok(!(await unknown.text()).includes('never-echo-this'));
    assert.equal((await fetch(address + '/projects')).status, 404); assert.equal((await fetch(address + '/health/ready')).status, 503);
  } finally { await server.close(); }
});
