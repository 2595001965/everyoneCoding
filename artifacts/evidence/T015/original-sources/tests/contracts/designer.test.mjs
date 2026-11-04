import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { LocalStore } from '../../packages/storage/dist/index.js';
import { DesignEngine, componentInstances } from '../../packages/design-engine/dist/index.js';
import { editDesign, subtreeIds } from '../../packages/design-engine/dist/editor.js';
import { designSchema } from '../../packages/design-schema/dist/index.js';
import { root } from '../../tooling/process.mjs';
const evidence = resolve(process.env.EVERYONECODE_TEST_EVIDENCE_DIR || resolve(root, 'artifacts/evidence/current/designer'));
await mkdir(evidence, { recursive: true }); await mkdir(resolve(root, 'artifacts/runtime'), { recursive: true });
const directory = await mkdtemp(resolve(root, 'artifacts/runtime/T022-tree-')); const database = resolve(directory, 'design.sqlite');
let store = new LocalStore(database); const identity = store.createIdentity('画布事务'); const project = store.createProject(identity.ref.stableId, '真实持久化');
const scope = { identityId: identity.ref.stableId, projectId: project.ref.stableId }; let engine = new DesignEngine(store); const results = [];
function fresh(target = 'web') { return engine.create(scope, '画布-' + target, target).design; }
function add(design, parentId, preset) { return editDesign(design, { action: 'insert', parentId, preset }); }
test('nested palette edits, duplicate subtrees, move and reorder retain unique identities and original inputs', () => {
  let design = fresh(); const before = JSON.stringify(design); const rootId = design.pages[0].rootNodeId;
  const original = design; let edit = add(design, rootId, 'form'); const form = edit.selectedId; design = edit.design; assert.equal(JSON.stringify(original), before);
  assert.equal(before.includes(form), false);
  for (const preset of ['input', 'input', 'button']) design = add(design, form, preset).design;
  const originalIds = subtreeIds(design, form); edit = editDesign(design, { action: 'duplicate', id: form }); design = edit.design;
  const copyIds = subtreeIds(design, edit.selectedId); assert.equal(copyIds.length, originalIds.length); assert.ok(copyIds.every(id => !originalIds.includes(id)));
  const button = design.nodes.find(n => n.id === form).children[2]; design = editDesign(design, { action: 'move', id: button, parentId: form, index: 0 }).design;
  assert.equal(design.nodes.find(n => n.id === form).children[0], button);
  const unchanged = JSON.stringify(design); assert.throws(() => editDesign(design, { action: 'move', id: form, parentId: form, index: 0 }), /ancestor/);
  assert.throws(() => editDesign(design, { action: 'move', id: form, parentId: button, index: 0 }), /container/);
  assert.equal(JSON.stringify(design), unchanged); assert.equal(new Set(design.nodes.map(n => n.id)).size, design.nodes.length);
  results.push({ name: 'nested-drag-tree-duplicate-and-keyboard-reorder-identities-and-atomic-refusal', result: 'passed' });
});
test('shared promotion keeps template ID; copies retain template and independent overrides; recursive insertion fails atomically', () => {
  let design = fresh(); const rootId = design.pages[0].rootNodeId; let edit = add(design, rootId, 'container'); design = edit.design; const template = edit.selectedId;
  edit = add(design, template, 'text'); design = edit.design; const text = edit.selectedId;
  edit = editDesign(design, { action: 'promote', id: template, name: '卡片' }); design = edit.design; const instance = edit.selectedId;
  const insertion = design.nodes.find(n => n.id === instance);
  design = editDesign(design, { action: 'update', node: { ...insertion, instance: { ...insertion.instance, overrides: [{ nodeId: text, props: { text: '仅本实例' }, platformExtensions: {} }] } } }).design;
  edit = editDesign(design, { action: 'duplicate', id: instance }); design = edit.design;
  assert.equal(componentInstances(design, template).length, 2); assert.equal(design.components[0].nodeId, template);
  assert.deepEqual(design.nodes.find(n => n.id === edit.selectedId).instance, design.nodes.find(n => n.id === instance).instance);
  const before = JSON.stringify(design); assert.throws(() => editDesign(design, { action: 'instantiate', componentId: template, parentId: template }), /Recursive/);
  assert.throws(() => editDesign(design, { action: 'remove', id: text }), /references/); assert.equal(JSON.stringify(design), before);
  results.push({ name: 'shared-template-identity-override-copy-impact-and-recursion-reference-refusal', result: 'passed' });
});
test('pages, state and semantic events/bindings reject dangling references and duplicate routes', () => {
  let design = fresh(); const rootId = design.pages[0].rootNodeId; design = editDesign(design, { action: 'add-page', name: '详情', route: '/detail' }).design; const detail = design.pages[1];
  assert.throws(() => editDesign(design, { action: 'add-page', name: '重复', route: '/detail' }), /Duplicate/);
  let edit = add(design, rootId, 'button'); design = edit.design; const button = design.nodes.find(n => n.id === edit.selectedId);
  design = editDesign(design, { action: 'update', node: { ...button, events: [{ trigger: 'activate', action: 'navigate', targetId: detail.id }] } }).design;
  assert.throws(() => editDesign(design, { action: 'remove-page', id: detail.id }), /references/);
  design = editDesign(design, { action: 'add-state', name: '显示', initial: false }).design; const state = design.states[0];
  design = editDesign(design, { action: 'set-bindings', id: button.id, bindings: [{ property: 'visible', stateId: state.id, path: [] }] }).design;
  assert.throws(() => editDesign(design, { action: 'remove-state', id: state.id }), /still used/);
  assert.throws(() => editDesign(design, { action: 'set-bindings', id: button.id, bindings: [{ property: 'text', stateId: detail.id, path: [] }] }), /Binding state/);
  assert.throws(() => editDesign(design, { action: 'insert', parentId: rootId, preset: 'button', surprise: true }), /UNKNOWN_FIELD/);
  results.push({ name: 'page-route-event-state-binding-and-strict-runtime-validation', result: 'passed' });
});
test('three target canvas documents preserve props/extensions through actual SQLite save, reopen and history undo', () => {
  const saved = [];
  for (const target of ['web', 'android', 'ios']) {
    let design = fresh(target); const rootId = design.pages[0].rootNodeId;
    for (const preset of ['form', 'list', 'dialog']) design = add(design, rootId, preset).design;
    const form = design.nodes.find(n => n.props.role === 'form'); const updated = { ...form, layout: { ...form.layout, width: 320, align: 'center' }, props: { ...form.props, note: '原备注', style: { padding: 16, background: '#f0f0f0' } },
      platformExtensions: target === 'web' ? { web: { responsive: { phone: { axis: 'vertical' }, desktop: { axis: 'horizontal' } } } } : { [target]: { semanticsLabel: '真实保存的设计属性' } } };
    design = editDesign(design, { action: 'update', node: updated }).design;
    engine.commit(scope, design.ref.stableId, 1, design); saved.push({ id: design.ref.stableId, design });
  }
  store.close(); store = new LocalStore(database); engine = new DesignEngine(store);
  for (const item of saved) {
    const state = engine.read(scope, item.id).state; assert.deepEqual({ ...state.design, ref: item.design.ref }, item.design); designSchema.parse(state.design);
    const before = state.design.nodes; const modified = editDesign(state.design, { action: 'duplicate', id: state.design.nodes.find(n => n.kind === 'list').id }).design;
    engine.commit(scope, item.id, state.design.ref.version, modified); const reverted = engine.move(scope, item.id, state.design.ref.version + 1, 'undo'); assert.deepEqual(reverted.design.nodes, before);
    assert.throws(() => engine.commit(scope, item.id, state.design.ref.version, modified), /CONFLICT/);
  }
  results.push({ name: 'three-target-real-sqlite-reopen-properties-and-persistent-undo-cas', result: 'passed', database });
});
test.after(async () => { store.close(); await writeFile(resolve(evidence, 'designer-tests.json'), JSON.stringify({ recordedAt: new Date().toISOString(), results, database }, null, 2) + '\n'); });
