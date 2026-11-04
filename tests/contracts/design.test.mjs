import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Worker } from 'node:worker_threads';
import { LocalStore } from '../../packages/storage/dist/index.js';
import { storageCommand } from '../../packages/storage/dist/service.js';
import { DesignEngine, componentInstances, componentReferences, planConversion } from '../../packages/design-engine/dist/index.js';
import { designCommand, executeDesign } from '../../packages/design-engine/dist/service.js';
import { designViewSchema } from '../../packages/design-engine/dist/protocol.js';
import { designSchema, migrateDesign, serializeDesign, runtimeOccurrenceSchema } from '../../packages/design-schema/dist/index.js';
import { authoredDesign } from '../fixtures/design.mjs';
import { root } from '../../tooling/process.mjs';

const results = [];
const evidence = process.env.EVERYONECODE_TEST_EVIDENCE_DIR ? resolve(process.env.EVERYONECODE_TEST_EVIDENCE_DIR) : resolve(root, 'artifacts/evidence/current/design');
await mkdir(evidence, { recursive: true }); await mkdir(resolve(root, 'artifacts/runtime'), { recursive: true });
const directory = await mkdtemp(resolve(root, 'artifacts/runtime/T021-design-')); const database = resolve(directory, 'design.sqlite');
const store = new LocalStore(database); const identity = store.createIdentity('设计验收身份'); const project = store.createProject(identity.ref.stableId, '三端语义项目');
const scope = { identityId: identity.ref.stableId, projectId: project.ref.stableId }; const engine = new DesignEngine(store);
const clone = value => structuredClone(value);
test('three target serialization, opaque extensions, explicit migration and invalid graph refusal', () => {
  for (const target of ['web', 'android', 'ios']) {
    const created = engine.create(scope, target + '设计', target); const { design, ids } = authoredDesign(created.design.ref, target);
    design.nodes.find(node => node.id === ids.text).platformExtensions.ios.opaque = { nested: [0, null, false, '原始扩展'] };
    assert.deepEqual(designSchema.parse(JSON.parse(serializeDesign(design))), design);
    const legacy = { ...clone(design), schemaVersion: 1, nodes: design.nodes.map(({ props, ...node }) => ({ ...node, properties: props })) };
    const before = JSON.stringify(legacy); assert.deepEqual(migrateDesign(legacy), design); assert.equal(JSON.stringify(legacy), before);
    const migratedState = engine.commit(scope, created.design.ref.stableId, 1, legacy); assert.equal(migratedState.design.schemaVersion, 2); assert.deepEqual(migratedState.design.nodes.find(node => node.id === ids.text).platformExtensions, design.nodes.find(node => node.id === ids.text).platformExtensions);
    assert.throws(() => migrateDesign({ ...design, schemaVersion: 99 }), /UNSUPPORTED_VERSION/);
    assert.throws(() => designSchema.parse({ ...design, undocumented: true }), /UNKNOWN_FIELD/);
    const wrong = clone(design); wrong.nodes[0].children.push(ids.rootA); assert.throws(() => designSchema.parse(wrong), /CONFLICT/);
    const bad = clone(design); bad.nodes.find(node => node.id === ids.unusedInstance).instance.componentId = ids.unusedTemplate; assert.throws(() => designSchema.parse(bad), /Recursive/);
    const override = clone(design); override.nodes.find(node => node.id === ids.a).instance.overrides[0].nodeId = ids.rootA; assert.throws(() => designSchema.parse(override), /Override/);
    const binding = clone(design); binding.nodes.find(node => node.id === ids.input).bindings[0].stateId = ids.text; assert.throws(() => designSchema.parse(binding), /Binding state/);
    const route = clone(design); route.pages[1].route = '/'; assert.throws(() => designSchema.parse(route), /Duplicate/);
  }
  results.push({ name: 'three-target-lossless-json-migration-graph-and-reference-validation', result: 'passed' });
});
test('shared template changes enumerate nested/unused references while instance overrides retain template identity', () => {
  const created = engine.create(scope, '实例验收', 'web'); const { design, ids } = authoredDesign(created.design.ref);
  const instances = componentInstances(design, ids.template); assert.equal(instances.length, 3);
  assert.deepEqual(new Set(instances.map(instance => instance.instancePath.join('/'))), new Set([ids.a, ids.b + '/' + ids.nestedInstance, ids.c]));
  assert.deepEqual(new Set(componentReferences(design, ids.template).map(instance => instance.instanceId)), new Set([ids.a, ids.b, ids.c, ids.nestedInstance, ids.unusedInstance]));
  const plan = planConversion(design, 'web'); assert.equal(plan.ready, true); assert.equal(new Set(plan.occurrences.map(node => node.key)).size, plan.occurrences.length);
  const wrapperDesign = clone(design); wrapperDesign.nodes.find(node => node.id === ids.a).layout.width = 320;
  const wrapperPlan = planConversion(wrapperDesign, 'web'); const wrapper = wrapperPlan.occurrences.find(node => node.templateNodeId === ids.a); assert.equal(wrapper.semantic.layout.width, 320); assert.equal(wrapper.kind, 'instance');
  assert.equal(wrapperPlan.occurrences.find(node => node.templateNodeId === ids.template && node.instancePath[0] === ids.a).parentKey, wrapper.key);
  assert.ok(plan.occurrences.filter(node => node.templateNodeId === ids.text).every(node => node.parentKey && node.semantic.layout.mode === 'flow'));
  assert.equal(plan.occurrences.find(node => node.templateNodeId === ids.text && node.instancePath[0] === ids.a).props.text, '甲实例标题');
  design.nodes.find(node => node.id === ids.text).props.text = '共享修改';
  const changed = planConversion(design, 'web'); const titles = changed.occurrences.filter(node => node.templateNodeId === ids.text);
  assert.deepEqual(titles.map(node => node.props.text), ['甲实例标题', '共享修改', '共享修改']);
  assert.ok(titles.every(node => node.templateNodeId === ids.text)); assert.equal(design.nodes.find(node => node.id === ids.text).props.text, '共享修改');
  assert.deepEqual(runtimeOccurrenceSchema.parse({ templateNodeId: ids.text, instancePath: [ids.a], runtimeId: 'observed-widget-1' }), { templateNodeId: ids.text, instancePath: [ids.a], runtimeId: 'observed-widget-1' });
  results.push({ name: 'shared-and-nested-template-impacts-independent-overrides-and-runtime-contract', result: 'passed', instances, references: componentReferences(design, ids.template) });
});
test('Web and Flutter preflight block unsupported layout/events/extensions/bindings and return no apparent conversion', () => {
  for (const target of ['web', 'android', 'ios']) {
    const created = engine.create(scope, '预检-' + target, target); const { design, ids } = authoredDesign(created.design.ref, target);
    assert.equal(planConversion(design, target).ready, true);
    const unsupported = clone(design); const text = unsupported.nodes.find(node => node.id === ids.text); const button = unsupported.nodes.find(node => node.id === ids.button);
    text.layout.mode = 'grid'; text.platformExtensions[target].opaque = { preserved: true }; button.events.push({ trigger: 'custom', action: 'custom', payload: 'never execute' });
    unsupported.nodes.find(node => node.id === ids.input).bindings[0].path = ['nested'];
    const plan = planConversion(unsupported, target); assert.equal(plan.ready, false); assert.deepEqual(plan.occurrences, []);
    for (const code of ['UNSUPPORTED_LAYOUT', 'UNSUPPORTED_EVENT', 'UNSUPPORTED_EXTENSION', 'UNSUPPORTED_BINDING']) assert.ok(plan.diagnostics.some(issue => issue.code === code));
    const unused = clone(design); unused.nodes.find(node => node.id === ids.unusedInstance).instance.overrides = [{ nodeId: ids.text, props: { unknown: 'retained' }, platformExtensions: {} }];
    assert.equal(planConversion(unused, target).ready, false);
    assert.equal(planConversion(design, target === 'web' ? 'android' : 'web').ready, false);
    const badAssignment = clone(design); badAssignment.nodes.find(node => node.id === ids.input).events[0].payload = { unsupported: true }; assert.equal(planConversion(badAssignment, target).ready, false);
    assert.equal(JSON.stringify(design).includes('never execute'), false);
  }
  results.push({ name: 'three-target-real-preflight-diagnostics-and-empty-output-on-unsupported-content', result: 'passed' });
});
test('atomic SQLite CAS, reopen, durable undo/redo, branches, historical snapshots and source confidence', async () => {
  let state = engine.create(scope, '事务验收', 'web'); const id = state.design.ref.stableId; const fixture = authoredDesign(state.design.ref); const templateId = fixture.ids.text;
  state = engine.commit(scope, id, state.design.ref.version, fixture.design); assert.equal(state.design.ref.version, 2);
  state = engine.snapshot(scope, id, 2, '长期快照'); const snapshotId = state.snapshots[0].id;
  const source = { nodeId: templateId, target: 'web', location: { adapter: 'react-web', adapterVersion: 'test-provenance', path: 'src/Card.tsx', revision: 'actual-fixture-revision', anchor: 'Card.title', confidence: 'exact', displayLine: 12 } };
  state = engine.recordSources(scope, id, 3, [source]); assert.equal(state.design.sources[0].location.confidence, 'exact');
  const modified = clone(state.design); modified.nodes.find(node => node.id === templateId).props.text = '事务修改'; state = engine.commit(scope, id, 4, modified);
  assert.equal(state.design.sources[0].location.confidence, 'stale');
  const other = new LocalStore(database); const competing = new DesignEngine(other);
  try { assert.throws(() => competing.commit(scope, id, 4, modified), /CONFLICT/); assert.equal(competing.read(scope, id).state.design.nodes.find(node => node.id === templateId).props.text, '事务修改'); } finally { other.close(); }
  const before = engine.read(scope, id).state; const broken = clone(before.design); broken.nodes[0].children.push(broken.nodes[0].id);
  assert.throws(() => engine.commit(scope, id, before.design.ref.version, broken), /CONFLICT/); assert.deepEqual(engine.read(scope, id).state, before);
  store.close(); const reopened = new LocalStore(database); const resumed = new DesignEngine(reopened);
  try {
    state = resumed.read(scope, id).state; state = resumed.move(scope, id, state.design.ref.version, 'undo'); assert.equal(state.design.nodes.find(node => node.id === templateId).props.text, '模板标题');
    state = resumed.move(scope, id, state.design.ref.version, 'redo'); assert.equal(state.design.nodes.find(node => node.id === templateId).props.text, '事务修改');
    state = resumed.move(scope, id, state.design.ref.version, 'undo'); const branch = clone(state.design); branch.name = '新分支'; state = resumed.commit(scope, id, state.design.ref.version, branch); assert.deepEqual(state.redo, []);
    // Old snapshot remains addressable beyond the 200-entry history list window.
    for (let index = 0; index < 205; index++) { const next = clone(state.design); next.name = '历史-' + index; state = resumed.commit(scope, id, state.design.ref.version, next); }
    state = resumed.restore(scope, id, state.design.ref.version, snapshotId); assert.equal(state.design.name, '事项语义设计'); assert.equal(state.design.nodes.find(node => node.id === templateId).props.text, '模板标题');
    assert.equal(reopened.history(scope, { kind: 'document', stableId: id }).length, 200); assert.ok(reopened.historyVersion(scope, { kind: 'document', stableId: id }, 2));
    const scopeSnapshot = reopened.snapshot(scope, 'T003资料快照'); const edit = clone(state.design); edit.name = '范围恢复后应消失'; state = resumed.commit(scope, id, state.design.ref.version, edit);
    reopened.restoreSnapshot(scope, scopeSnapshot.id, reopened.revision(scope)); state = resumed.read(scope, id).state; assert.equal(state.design.name, '事项语义设计');
    state = resumed.commit(scope, id, state.design.ref.version, state.design); assert.equal(state.design.ref.version, reopened.get(scope, { kind: 'document', stableId: id }).entity.ref.version);
    results.push({ name: 'atomic-cas-restart-undo-redo-branch-long-history-snapshot-and-t003-restoration', result: 'passed', database, version: state.design.ref.version, snapshotId });
  } finally { reopened.close(); }
  // Reopen the shared test fixture for subsequent tests without replacing any data.
});
test('actual storage worker consumes design commands and rejects cross-window scopes and malformed transactions', async () => {
  const workerDatabase = resolve(directory, 'worker.sqlite'); const seed = new LocalStore(workerDatabase); const identity = seed.createIdentity('Worker身份'); const a = seed.createProject(identity.ref.stableId, '甲'); const b = seed.createProject(identity.ref.stableId, '乙'); seed.close();
  const aScope = { identityId: identity.ref.stableId, projectId: a.ref.stableId }; const bScope = { identityId: identity.ref.stableId, projectId: b.ref.stableId };
  const worker = new Worker(resolve(root, 'apps/desktop/dist/node/storage-worker.js'), { workerData: { databasePath: workerDatabase } }); let sequence = 0;
  const request = (sessionId, command, initialize = false) => new Promise((accept, reject) => {
    const id = ++sequence; const timer = setTimeout(() => { worker.off('message', listener); reject(new Error('Worker response timeout')); }, 10000);
    function listener(message) { if (message.id === id) { clearTimeout(timer); worker.off('message', listener); accept(message); } }
    worker.on('message', listener); worker.postMessage({ id, sessionId, initialScope: sessionId === 1 ? aScope : bScope, command, initialize });
  });
  try {
    await request(1, undefined, true); await request(2, undefined, true);
    const created = (await request(1, designCommand(aScope, { action: 'create', name: 'Worker实际设计', target: 'android' }))).value; assert.equal(created.ok, true); const view = designViewSchema.parse(created.value); const id = view.state.design.ref.stableId;
    assert.equal((await request(2, designCommand(aScope, { action: 'read', id }))).value.error.code, 'CONFLICT');
    assert.deepEqual((await request(2, designCommand(bScope, { action: 'list' }))).value.value.designs, []);
    const bad = clone(view.state.design); bad.ref.identityId = a.ref.stableId;
    assert.equal((await request(1, designCommand(aScope, { action: 'commit', id, expectedVersion: 1, design: bad }))).value.ok, false);
    const unknown = designCommand(aScope, { action: 'read', id }); unknown.payload.secret = 'ignored'; assert.equal((await request(1, unknown)).value.ok, false);
    const updatedScope = storageCommand(aScope, { action: 'select-scope', scope: bScope }); assert.equal((await request(1, updatedScope)).value.ok, true);
    assert.equal((await request(1, designCommand(aScope, { action: 'read', id }))).value.error.code, 'CONFLICT');
    results.push({ name: 'real-worker-consumer-project-isolation-unknown-fields-and-scope-change-rejection', result: 'passed', workerDatabase });
  } finally { await worker.terminate(); }
});
test('service responses are correlated and scoped; no implicit identity or code upload is required', () => {
  const connection = new LocalStore(database); const engine = new DesignEngine(connection);
  try {
    const command = designCommand(scope, { action: 'list' }); const result = executeDesign(engine, scope, command); assert.equal(result.ok, true); assert.equal(result.commandId, command.commandId); assert.deepEqual(result.correlation, command.correlation); designViewSchema.parse(result.value);
    const foreignIdentity = connection.createIdentity('另一个身份'); const foreignProject = connection.createProject(foreignIdentity.ref.stableId, '隔离项目');
    const otherScope = { identityId: foreignIdentity.ref.stableId, projectId: foreignProject.ref.stableId };
    assert.deepEqual(engine.list(otherScope), []); assert.equal(executeDesign(engine, otherScope, command).error.code, 'CONFLICT');
    assert.throws(() => engine.read(otherScope, result.value.designs[0].id), /CONFLICT/); assert.equal(connection.historyVersion(otherScope, { kind: 'document', stableId: result.value.designs[0].id }, 1), null);
    assert.throws(() => engine.list({ identityId: identity.ref.stableId, projectId: null }), /Select or create/);
    results.push({ name: 'correlated-service-and-identity-project-isolation', result: 'passed' });
  } finally { connection.close(); }
});
test.after(async () => { await writeFile(resolve(evidence, 'design-tests.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result: results.length === 6 ? 'passed' : 'failed', results }, null, 2)); assert.equal((await readFile(database)).subarray(0, 15).toString(), 'SQLite format 3'); });
