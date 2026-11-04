import assert from 'node:assert/strict';
import test from 'node:test';
import { assertContinuationInputs, validateImplementationContinuation } from '../../tooling/implementation-product-continuation.mjs';
test('a failed later build may continue only with exactly unchanged original product inputs', () => {
  const files = [{ path: 'packages/implementation-engine/src/index.ts', sha256: '1'.repeat(64) }, { path: 'apps/desktop/src/node/main.ts', sha256: '2'.repeat(64) }];
  const original = { result: 'failed', exitCode: 1, sourceFiles: [...files, { path: 'tooling/verify-implementation-external.mjs', sha256: '3'.repeat(64) }] };
  assert.doesNotThrow(() => assertContinuationInputs(original, { files }));
  assert.throws(() => assertContinuationInputs(original, { files: files.slice(0, 1) }));
  assert.throws(() => assertContinuationInputs(original, { files: [...files, { path: 'packages/implementation-engine/src/new.ts', sha256: '4'.repeat(64) }] }));
  assert.throws(() => assertContinuationInputs(original, { files: [{ ...files[0], sha256: '5'.repeat(64) }, files[1]] }));
});
test('continuation refuses a replay or a generic success label without actual completed provenance', async () => {
  await assert.rejects(validateImplementationContinuation({ result: 'passed' }));
  await assert.rejects(validateImplementationContinuation({ continuation: { modelInvocations: 1, method: 'continue-completed-applied-product' } }));
});
