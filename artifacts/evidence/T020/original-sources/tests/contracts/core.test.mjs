import test from 'node:test';
import assert from 'node:assert/strict';
import { Worker } from 'node:worker_threads';
import { once } from 'node:events';
import { entityKinds, entitySchema, entityUpdateSchema, ContractValidationError, contractExamples, contractEnvelopeSchema, parseContractJson, serializeContract, protocolVersion, commandSchema, jobEventSchema, capabilitySchema, sourceLocationSchema, elementSelectionSchema, modelRefSchema, filePatchSchema, parseJson, toContractError } from '../../packages/contracts/dist/index.js';
import { readFileSync } from 'node:fs';
import { createStableId, renameEntity, linkFeaturePage, modelKey, createInspectionCommand, readInspectionResult } from '../../packages/domain/dist/index.js';
import { entities, ids, ref, model, location, timestamp } from '../fixtures/entities.mjs';

function rejects(callback, code, path) {
  assert.throws(callback, error => error instanceof ContractValidationError && error.issues[0].code === code && (!path || error.issues[0].path.includes(path)));
}
const envelope = payload => ({ protocolVersion, type: 'entity', payload });
test('all stable entities and examples survive JSON roundtrip without filling absent fields', () => {
  assert.deepEqual(entities.map(entity => entity.ref.kind), entityKinds);
  for (const entity of entities) {
    assert.deepEqual(entitySchema.parse(entity), entity);
    const result = parseContractJson(serializeContract(envelope(entity)));
    assert.deepEqual(result.payload, entity);
    const missing = structuredClone(entity); delete missing.ref.stableId;
    rejects(() => entitySchema.parse(missing), 'MISSING_FIELD', 'stableId');
    const unknown = structuredClone(entity); unknown.requiredFutureField = true;
    rejects(() => entitySchema.parse(unknown), 'UNKNOWN_FIELD', 'requiredFutureField');
  }
  for (const sample of contractExamples) assert.equal(parseContractJson(sample.json).type, 'entity');
  for (const sample of JSON.parse(readFileSync(new URL('../../docs/architecture/contracts-v1.examples.json', import.meta.url), 'utf8'))) assert.deepEqual(contractEnvelopeSchema.parse(sample), sample);
  const usage = entities.find(entity => entity.ref.kind === 'usage');
  assert.equal(usage.normalized.input.value, 0);
  assert.equal(usage.normalized.output.status, 'unknown');
  assert.ok(!Object.hasOwn(parseContractJson(serializeContract(envelope(usage))).payload.normalized, 'cacheRead'));
  const invalid = structuredClone(usage); invalid.normalized.output.value = 0;
  rejects(() => entitySchema.parse(invalid), 'INVALID_VALUE');
  invalid.normalized.output = { status: 'actual', source: 'sample' };
  rejects(() => entitySchema.parse(invalid), 'INVALID_VALUE');
});
test('bad payloads, impossible dates, undefined and unsafe non-JSON data have bounded explicit errors', () => {
  const page = entities.find(entity => entity.ref.kind === 'page');
  for (const input of [null, [], {}, { ...page, ref: { ...page.ref, version: 0 } }, { ...page, ref: { ...page.ref, stableId: 'PageName' } }]) assert.throws(() => entitySchema.parse(input), ContractValidationError);
  for (const value of [undefined, NaN, Infinity, 1n, new Date(), { value: undefined }, [, 1], Object.assign([], { extra: true }), JSON.parse('{"__proto__":{}}')]) rejects(() => contractEnvelopeSchema.parse(value), 'INVALID_JSON');
  const cyclic = {}; cyclic.self = cyclic; rejects(() => contractEnvelopeSchema.parse(cyclic), 'INVALID_JSON');
  let accessed = false; const accessor = { get secret() { accessed = true; return 1; } };
  rejects(() => contractEnvelopeSchema.parse(accessor), 'INVALID_JSON'); assert.equal(accessed, false);
  rejects(() => parseJson('{'), 'INVALID_JSON');
  rejects(() => parseJson(' '.repeat(1000001)), 'LIMIT_EXCEEDED');
  const command = createInspectionCommand('{}'); command.issuedAt = '2026-02-30T00:00:00Z';
  rejects(() => commandSchema.parse(command), 'INVALID_VALUE', 'issuedAt');
  rejects(() => contractEnvelopeSchema.parse({ key: 'a'.repeat(1000001) }), 'LIMIT_EXCEEDED');
  const error = toContractError(new Error('credential-value'));
  assert.ok(!JSON.stringify(error).includes('credential-value'));
});
test('renaming changes version while identity and all annotation references remain stable', () => {
  const element = entities.find(entity => entity.ref.kind === 'element');
  const annotation = structuredClone(entities.find(entity => entity.ref.kind === 'annotation'));
  const changed = renameEntity(element, '新的业务名称', 1);
  assert.equal(changed.ref.stableId, element.ref.stableId); assert.equal(changed.ref.version, 2);
  assert.equal(changed.displayText, element.displayText); assert.equal(annotation.objects[0].stableId, changed.ref.stableId);
  assert.equal(element.ref.version, 1); assert.equal(element.name, '协议对象');
  rejects(() => renameEntity(changed, 'stale', 1), 'CONFLICT');
  rejects(() => renameEntity(element, '', 1), 'INVALID_VALUE');
  assert.notEqual(createStableId(), createStableId());
});
test('feature-page links are many-to-many and enforce typed identity/project boundaries', () => {
  const feature = entities.find(entity => entity.ref.kind === 'feature'); const page = entities.find(entity => entity.ref.kind === 'page');
  const f2 = { ...feature, ref: { ...feature.ref, stableId: ids[4] } }; const p2 = { ...page, ref: { ...page.ref, stableId: ids[5] } };
  const links = [linkFeaturePage(feature, page), linkFeaturePage(feature, p2), linkFeaturePage(f2, page)];
  assert.equal(links.length, 3); assert.equal(new Set(links.map(link => link.ref.stableId)).size, 3);
  rejects(() => linkFeaturePage(feature, { ...page, ref: { ...page.ref, identityId: ids[6] } }), 'CONFLICT');
  rejects(() => linkFeaturePage(feature, { ...page, ref: { ...page.ref, projectId: ids[6] } }), 'CONFLICT');
  rejects(() => entitySchema.parse({ ...links[0], from: ref('element') }), 'CONFLICT');
  const memory = structuredClone(entities.find(entity => entity.ref.kind === 'memory'));
  memory.category = 'long_term'; memory.ref.projectId = null; assert.equal(entitySchema.parse(memory).ref.projectId, null);
  memory.source = ref('document'); assert.equal(entitySchema.parse(memory).source.projectId, page.ref.projectId);
  memory.source.identityId = ids[7]; rejects(() => entitySchema.parse(memory), 'CONFLICT');
});
test('Provider/Model composite identity distinguishes same names and retains configuration snapshots', () => {
  const other = { ...model, providerId: ids[5] };
  assert.notEqual(modelKey(model), modelKey(other));
  assert.equal(modelKey(model), modelKey({ ...model, configVersion: 2, endpointType: 'openai-responses' }));
  assert.equal(modelRefSchema.parse(model).configVersion, 1);
  rejects(() => modelRefSchema.parse({ modelId: 'same-name', endpointType: 'openai-chat', configVersion: 1 }), 'MISSING_FIELD', 'providerId');
});
test('compatibility rejects major versions, new required features and unknown fields; minor extensions stay data', () => {
  const sample = envelope(entities[3]);
  const future = { ...sample, protocolVersion: { major: 1, minor: 9 }, extensions: { optionalLabel: 'data only' } };
  assert.deepEqual(contractEnvelopeSchema.parse(future), future);
  rejects(() => contractEnvelopeSchema.parse({ ...sample, protocolVersion: { major: 2, minor: 0 } }), 'UNSUPPORTED_VERSION');
  rejects(() => contractEnvelopeSchema.parse({ ...sample, requiredFeatures: ['execute-future-behavior'] }), 'UNSUPPORTED_FEATURE');
  rejects(() => contractEnvelopeSchema.parse({ ...sample, secretOptional: true }), 'UNKNOWN_FIELD');
  const accepted = { ...sample, requiredFeatures: ['stable-refs'] }; assert.deepEqual(contractEnvelopeSchema.parse(accepted), accepted);
});
test('source, capabilities and runtime instances cannot imply reliable editing from line numbers or rendering', () => {
  rejects(() => sourceLocationSchema.parse({ ...location, anchor: undefined }), 'INVALID_JSON');
  const lineOnly = { ...location, displayLine: 10 }; delete lineOnly.anchor;
  rejects(() => sourceLocationSchema.parse(lineOnly), 'MISSING_FIELD');
  rejects(() => sourceLocationSchema.parse({ ...location, path: '../other.ts' }), 'INVALID_VALUE');
  rejects(() => capabilitySchema.parse({ name: 'edit', target: 'ios', adapter: 'flutter', adapterVersion: '1', status: 'unknown' }), 'MISSING_FIELD');
  assert.equal(capabilitySchema.parse({ name: 'render', target: 'android', adapter: 'flutter', adapterVersion: '1', status: 'supported' }).name, 'render');
  const selection = { identityId: ids[0], projectId: ids[1], page: ref('page'), runtimeId: 'list:item:42', instanceId: '42', target: 'web', confidence: 'unavailable', sources: [], reason: 'No source mapping' };
  assert.ok(!Object.hasOwn(elementSelectionSchema.parse(selection), 'stableId'));
  rejects(() => elementSelectionSchema.parse({ ...selection, confidence: 'exact' }), 'CONFLICT');
  rejects(() => filePatchSchema.parse({ path: '../outside', operation: 'create', content: '' }), 'INVALID_VALUE');
  rejects(() => filePatchSchema.parse({ path: 'a', operation: 'update', content: '' }), 'MISSING_FIELD');
  rejects(() => entityUpdateSchema.parse({ operation: 'create' }), 'CONFLICT');
  rejects(() => entityUpdateSchema.parse({ operation: 'update', before: ref('page'), after: ref('page', ids[7]) }), 'CONFLICT');
});
test('job events preserve sequence and correlation and reject conflicting identities', () => {
  const event = { protocolVersion, eventId: ids[3], identityId: ids[0], projectId: ids[1], jobId: ids[4], correlation: { requestId: ids[5], jobId: ids[4] }, sequence: 1, timestamp, phase: 'running', kind: 'progress', payload: { completed: 0 } };
  assert.deepEqual(jobEventSchema.parse(JSON.parse(JSON.stringify(event))), event);
  rejects(() => jobEventSchema.parse({ ...event, sequence: 0 }), 'INVALID_VALUE');
  rejects(() => jobEventSchema.parse({ ...event, correlation: { requestId: ids[5], jobId: ids[6] } }), 'CONFLICT');
  rejects(() => jobEventSchema.parse({ ...event, phase: 'failed', kind: 'error' }), 'MISSING_FIELD', 'error');
});
test('real worker consumes canonical contracts and rejects a response for another request', async () => {
  const worker = new Worker(new URL('../fixtures/contract-worker.mjs', import.meta.url));
  try {
    const command = createInspectionCommand(contractExamples[0].json);
    // Property order has no protocol semantics, including at a typed consumer boundary.
    command.correlation = { jobId: ids[7], requestId: command.correlation.requestId };
    const received = once(worker, 'message'); worker.postMessage(command);
    const [response] = await received; assert.equal(readInspectionResult(response, command).ok, true);
    rejects(() => readInspectionResult({ ...response, commandId: ids[7] }, command), 'CONFLICT');
    const invalid = once(worker, 'message'); worker.postMessage({ ...command, protocolVersion: { major: 2, minor: 0 } });
    assert.equal((await invalid)[0].code, 'UNSUPPORTED_VERSION');
  } finally { await worker.terminate(); }
});
