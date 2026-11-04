import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
const dir = dirname(fileURLToPath(import.meta.url)), root = resolve(dir, '../../../../..');
const paths = ['tooling/gateway-provider-usage.mjs', 'tests/contracts/gateway-provider-usage.test.mjs', 'docs/architecture/platform-gateway-v1.md', 'docs/coding/reports/T055.md', 'docs/coding/tasks.json'];
const snapshots = [];
for (const path of paths) {
  const data = await readFile(resolve(root, path)); const target = resolve(dir, 'original', path);
  await mkdir(dirname(target), { recursive: true }); await writeFile(target, data, { flag: 'wx' });
  snapshots.push({ path, sha256: createHash('sha256').update(data).digest('hex') });
}
const path = 'artifacts/evidence/T055/provider-usage/2026-10-20T01-04-15.817Z/provider-usage.json';
const data = await readFile(resolve(root, path)), result = JSON.parse(data.toString('utf8'));
assert.equal(result.result, 'found'); assert.equal(result.httpStatus, 200);
assert.equal(result.requestId, '202610200016521575885968268d9d67URiKBit');
assert.deepEqual(result.counters, [{ path: 'prompt_tokens', value: 90 }, { path: 'completion_tokens', value: 43 }, { path: 'other.cache_tokens', value: 0 }]);
assert.equal(result.preflight.supplierLogRequests, 1); assert.equal(result.preflight.modelInvocations, 0); assert.equal(result.preflight.ledgerWrites, 0);
await writeFile(resolve(dir, 'before.json'), JSON.stringify({ recordedAt: new Date().toISOString(), sources: snapshots, realLookup: { path, sha256: createHash('sha256').update(data).digest('hex'), result },
  observation: 'Real supplier log returns an explicit cache_tokens=0. Reader v1 did not inspect other.cache_write_tokens or the current cache_creation_tokens_5m/1h paths, so their absence in this sanitized output is not proof of supplier absence.',
  action: 'Repair diagnostic field coverage; retain original log/stream/ledger evidence unchanged' }, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ snapshots: snapshots.length, realLookup: 'found', reportedCacheTokens: 0, originalEvidencePreserved: true }));
