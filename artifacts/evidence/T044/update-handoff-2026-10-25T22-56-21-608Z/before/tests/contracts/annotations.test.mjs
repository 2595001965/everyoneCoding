import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { annotationFixture } from '../fixtures/annotations.mjs';
import { AnnotationCenter, annotationCommand, objectKey, requestSchema } from '../../packages/annotations/dist/index.js';
import { LocalStore } from '../../packages/storage/dist/index.js';
import { MemoryCenter } from '../../packages/memory/dist/index.js';
import { ContextCenter } from '../../packages/context/dist/index.js';
import { DocumentCenter } from '../../packages/documents/dist/index.js';
import { entitySchema } from '../../packages/contracts/dist/index.js';
import { createStableId } from '../../packages/domain/dist/index.js';
test('three target designs: real persisted selection, rename/reopen retains ID, deletion never binds same-name replacement, explicit rebind retains immutable source', async () => {
  const f = await annotationFixture();
  try {
    for (const info of f.designs) {
      const target = await f.targetFor('element', info.buttonId), id = createStableId(); let v = await f.call({ action: 'create', id, target, body: info.target + '必须展示失败原因', source: 'actual-design-selection' });
      assert.equal(v.current.objects[0].stableId, info.buttonId); assert.equal(v.notes.find(n => n.annotation.ref.stableId === id).state, 'associated');
      let d = structuredClone(f.engine.read(f.scope, info.design.ref.stableId).state.design); d.nodes.find(n => n.id === info.buttonId).name = '重命名提交'; f.engine.commit(f.scope, d.ref.stableId, d.ref.version, d);
      v = await f.center.view(f.scope, undefined, id); assert.equal(v.notes.find(n => n.annotation.ref.stableId === id).state, 'associated');
      d = structuredClone(f.engine.read(f.scope, info.design.ref.stableId).state.design); const old = d.nodes.find(n => n.id === info.buttonId), replacementId = createStableId(); d.nodes = d.nodes.filter(n => n.id !== info.buttonId); d.nodes.push({ ...old, id: replacementId }); d.nodes[0].children = d.nodes[0].children.map(x => x === info.buttonId ? replacementId : x); f.engine.commit(f.scope, d.ref.stableId, d.ref.version, d);
      v = await f.center.view(f.scope, undefined, id); assert.equal(v.notes.find(n => n.annotation.ref.stableId === id).state, 'pending'); assert.equal(v.current.objects[0].stableId, info.buttonId);
      const original = structuredClone(v.current), replacement = await f.targetFor('element', replacementId);
      v = await f.call({ action: 'rebind', id, expectedVersion: 1, target: replacement, reason: '人工核对新定义' }); assert.equal(v.current.authorId, original.authorId); assert.equal(v.current.createdAt, original.createdAt); assert.equal(v.current.source, original.source); assert.equal(v.current.objects[0].stableId, replacementId); assert.equal(v.current.annotationInfo.provenance.at(-1).previous[0].stableId, info.buttonId); assert.deepEqual(v.history.find(n => n.ref.version === 1), original);
      assert.equal(v.notes.find(n => n.annotation.ref.stableId === id).state, 'associated');
    }
    f.store.close(); const reopened = new LocalStore(f.database); try { const v = await new AnnotationCenter(reopened).view(f.scope); assert.equal(v.notes.length, 3); assert.equal(v.notes.filter(n => n.state === 'associated').length, 3); } finally { reopened.close(); }
  } finally { try { f.store.close(); } catch { /* already closed for real reopen */ } }
});
test('many-to-many page/features, shared instance paths, actual memories/documents/problems and T020 active-only context', async () => {
  const f = await annotationFixture(); try {
    const first = f.designs[0], android = f.designs[1], a = await f.targetFor('page', first.design.pages[0].id), b = await f.targetFor('page', android.design.pages[0].id), feature = await f.targetFor('feature', f.feature.ref.stableId), second = await f.targetFor('feature', f.second.ref.stableId);
    for (const [ft, pg] of [[feature, a], [second, a], [feature, b]]) await f.call({ action: 'feature-page', feature: ft, page: pg, linked: true });
    await f.call({ action: 'feature-page', feature, page: a, linked: true });
    for (const target of [a, b, feature]) { const v = await f.center.view(f.scope, target); assert.equal(v.edges.filter(e => e.label === 'feature_page').length, 3); }
    const shared = await f.targetFor('element', first.componentId), instances = (await f.center.view(f.scope, shared)).instances; assert.equal(instances.length, 1); assert.equal(instances[0].instanceId, first.instanceId);
    const target = await f.targetFor('element', f.element.ref.stableId), id = createStableId(), memories = new MemoryCenter(f.store), docs = new DocumentCenter(f.store);
    const memory = category => { const m = memories.execute(f.scope, { action: 'create', category, name: category + '约束', body: '实际' + category + '约束', objects: ['feature','page','problem'].includes(category) ? [category === 'feature' ? f.feature.ref : category === 'page' ? f.page.ref : f.element.ref] : [] }).current.memory; return memories.execute(f.scope, { action: 'confirm', id: m.ref.stableId, expectedVersion: m.ref.version }).current.memory; };
    const ms = ['long_term','project','page','problem'].map(memory); let doc = docs.create(f.scope, '备注相关文档', 'other', '真实说明', 'text'); doc = docs.associate(f.scope, doc.ref.stableId, doc.ref.version, f.element.ref);
    await f.call({ action: 'create', id, target, body: 'ANNOTATION_UNIQUE_REQUIREMENT', source: '用户' }); let v = await f.center.view(f.scope, target, id);
    for (const m of ms) assert.ok(v.related.some(e => e.ref.stableId === m.ref.stableId)); assert.ok(v.related.some(e => e.ref.stableId === doc.ref.stableId));
    v = await f.call({ action: 'problems', id, expectedVersion: 1, problems: [ms.at(-1).ref] }); assert.equal(v.current.annotationInfo.problems[0].stableId, ms.at(-1).ref.stableId);
    const graph = await f.center.view(f.scope, target);
    assert.ok(graph.edges.some(e => e.label === 'project_member' && e.from.stableId === f.scope.projectId && e.to.stableId === target.ref.stableId));
    for (const m of ms) assert.ok(graph.edges.some(e => e.label === 'applicable_memory' && e.from.stableId === m.ref.stableId && e.to.stableId === target.ref.stableId));
    const virtual = await f.targetFor('element', first.componentId), virtualGraph = await f.center.view(f.scope, virtual);
    assert.ok(virtualGraph.edges.some(e => e.from.stableId === first.componentId && e.to.stableId === first.design.pages[0].id), 'design element-to-page edges exist before materialization');
    const options = { instruction: '核对所选按钮', target: f.element.ref, query: '', budget: 32768, reservedOutput: 1024, add: [], pin: [], exclude: [], decisions: [] }, context = new ContextCenter(f.store, resolve(f.directory, 'contexts'));
    let snapshot = await context.prepare(f.scope, createStableId(), options); assert.ok(snapshot.items.some(e => e.ref.stableId === id));
    await writeFile(resolve(f.source, 'submit.ts'), 'export const submit = () => 2;\n'); v = await f.center.view(f.scope, target); assert.equal(v.notes[0].state, 'pending'); snapshot = await context.prepare(f.scope, createStableId(), options); assert.ok(!snapshot.items.some(e => e.ref.stableId === id)); await assert.rejects(context.prepare(f.scope, createStableId(), { ...options, add: [f.store.get(f.scope, { kind: 'annotation', stableId: id }).entity.ref] }), /待关联/);
    await f.call({ action: 'feature-page', feature, page: a, linked: false }); assert.equal(f.store.scan(f.scope).filter(r => r.entity.ref.kind === 'relation' && r.entity.relationType === 'feature_page').length, 2); assert.equal((await f.center.view(f.scope, b)).edges.filter(e => e.label === 'feature_page').length, 1);
  } finally { f.store.close(); }
});
test('CAS/history, exact runtime selection validation, cross-scope/unknown contracts, duplicate create and credential filtering', async () => {
  const f = await annotationFixture(); try {
    const target = await f.targetFor('element', f.element.ref.stableId), id = createStableId(), selection = { ...f.scope, page: f.page.ref, target: 'web', stableId: f.element.ref.stableId, runtimeId: 'actual-contract-instance', instanceId: 'session:instance', sources: [{ ...f.mapping, symbolId: f.element.ref.stableId, adapter: 'react-preview', anchor: 'different-inspector-anchor-same-file-and-hash' }], confidence: 'exact' };
    let v = await f.call({ action: 'create', id, target, selection, body: '保留请求结果', source: 'runtime-contract-NOT-native-acceptance' }); assert.deepEqual(v.current.annotationInfo.selection, selection);
    v = await f.call({ action: 'edit', id, expectedVersion: 1, body: '新草稿', status: 'applied' }); assert.equal(v.current.ref.version, 2); assert.equal(v.history.length, 2);
    const result = async payload => f.center.execute(annotationCommand(f.scope, payload), f.scope);
    assert.equal((await result({ action: 'edit', id, expectedVersion: 1, body: '不能覆盖', status: 'open' })).ok, false);
    assert.equal((await result({ action: 'create', id, target, body: '重复创建', source: '用户' })).ok, false);
    assert.equal((await result({ action: 'create', id: createStableId(), target, selection: { ...selection, target: 'ios' }, body: '错误平台', source: '用户' })).ok, false);
    assert.equal((await result({ action: 'create', id: createStableId(), target: { ref: { ...target.ref, projectId: createStableId() } }, body: '跨项目', source: '用户' })).ok, false);
    assert.equal((await result({ action: 'edit', id, expectedVersion: 2, body: 'api_key=sk-secret-example-123456789012345678901234567890', status: 'open' })).ok, false);
    assert.throws(() => requestSchema.parse({ action: 'read', surprise: true }));
    assert.throws(() => entitySchema.parse({ ...v.current, annotationInfo: { ...v.current.annotationInfo, schemaVersion: 2 } }));
    assert.equal((await f.center.view(f.scope, target, id)).current.body, '新草稿'); assert.equal((await f.center.view(f.scope, target, id)).current.status, 'applied');
    assert.equal(objectKey(target.ref), 'element:' + f.element.ref.stableId);
    const beforeRemap = f.store.get(f.scope, { kind: 'element', stableId: f.element.ref.stableId }).entity, code = 'export const renamedSubmit = () => 3;\n'; await writeFile(resolve(f.source, 'submit.ts'), code);
    f.store.save(f.scope, { entity: { ...beforeRemap, ref: { ...beforeRemap.ref, version: beforeRemap.ref.version + 1 }, source: { ...f.mapping, symbolId: f.element.ref.stableId, revision: createHash('sha256').update(code).digest('hex') } }, expectedVersion: beforeRemap.ref.version });
    assert.equal((await f.center.view(f.scope, target, id)).notes.find(n => n.annotation.ref.stableId === id).state, 'associated');
    const saved = f.store.get(f.scope, { kind: 'element', stableId: f.element.ref.stableId }).entity;
    const { source: removedSource, ...withoutSource } = saved; assert.ok(removedSource);
    f.store.save(f.scope, { entity: { ...withoutSource, ref: { ...saved.ref, version: saved.ref.version + 1 } }, expectedVersion: saved.ref.version });
    const missing = (await f.center.view(f.scope, target, id)).notes.find(n => n.annotation.ref.stableId === id); assert.equal(missing.state, 'pending'); assert.ok(missing.reasons.some(r => r.includes('映射已移除')));
  } finally { f.store.close(); }
});

test('explicit page scopes and unresolved actual-runtime contracts preserve pending source, edits, context exclusion and manual rebind', async () => {
  const f = await annotationFixture(); try {
    const result = payload => f.center.execute({ ...annotationCommand(f.scope, { action: 'read' }), payload }, f.scope);
    for (const platform of ['web', 'android', 'ios']) {
      const pageId = createStableId(), id = createStableId();
      await f.call({ action: 'create-page', id: pageId, name: '用户声明的检查范围', route: '/inspected', target: platform });
      const page = await f.targetFor('page', pageId), selection = { ...f.scope, target: platform, page: page.ref, runtimeId: 'contract-observation-NOT-native-' + platform, instanceId: 'session:unmapped', sources: [], confidence: 'unavailable', reason: '实际观察没有可靠源码身份' };
      const beforeElements = f.store.scan(f.scope).filter(r => r.entity.ref.kind === 'element').length;
      let v = await f.call({ action: 'create-runtime', id, page, selection, body: '未映射控件的用户要求', source: 'contract-runtime-observation-NOT-native-acceptance' });
      const original = structuredClone(v.current); assert.deepEqual(original.objects, [page.ref]); assert.deepEqual(original.annotationInfo.selection, selection); assert.equal(v.notes.find(n => n.annotation.ref.stableId === id).state, 'pending');
      assert.equal(f.store.scan(f.scope).filter(r => r.entity.ref.kind === 'element').length, beforeElements, 'never invent a stable element for an unmapped runtime');
      assert.ok(!(await f.center.activeIds(f.scope)).has(id));
      const context = new ContextCenter(f.store, resolve(f.directory, 'contexts')), options = { instruction: '核对待关联备注', target: page.ref, query: '', budget: 32768, reservedOutput: 1024, add: [], pin: [], exclude: [], decisions: [] };
      const snapshot = await context.prepare(f.scope, createStableId(), options); assert.ok(!snapshot.items.some(i => i.ref.stableId === id));
      await assert.rejects(context.prepare(f.scope, createStableId(), { ...options, pin: [original.ref] }), /待关联/);
      v = await f.call({ action: 'edit', id, expectedVersion: 1, body: '待关联时仍可编辑', status: 'open' }); assert.equal(v.current.body, '待关联时仍可编辑'); assert.deepEqual(v.current.annotationInfo.selection, selection); assert.equal(v.notes.find(n => n.annotation.ref.stableId === id).state, 'pending');
      const otherPage = f.designs.find(d => d.target === platform).design.pages[0].id;
      for (const bad of [{ ...selection, target: platform === 'web' ? 'ios' : 'web' }, { ...selection, page: { ...page.ref, stableId: otherPage } }, { ...selection, projectId: createStableId() }]) assert.equal((await result({ action: 'create-runtime', id: createStableId(), page, selection: bad, body: '禁止错误关联', source: 'contract' })).ok, false);
      assert.equal((await result({ action: 'create-page', id: pageId, name: '重复', route: '/', target: platform })).ok, false);
      assert.equal((await result({ action: 'create-page', id: otherPage, name: '与设计重名ID', route: '/', target: platform })).ok, false);
      assert.equal((await result({ action: 'create-runtime', id, page, selection, body: '重复提交', source: 'contract' })).ok, false);
      v = await f.call({ action: 'rebind', id, expectedVersion: 2, target: page, reason: '用户明确将控件观察要求改为整个页面的备注' });
      assert.equal(v.notes.find(n => n.annotation.ref.stableId === id).state, 'associated'); assert.equal(v.current.annotationInfo.selection, undefined); assert.deepEqual(v.current.annotationInfo.provenance.at(-1).selection, selection); assert.equal(v.current.source, original.source); assert.equal(v.current.createdAt, original.createdAt); assert.deepEqual(v.history.find(n => n.ref.version === 1), original);
    }
  } finally { f.store.close(); }
});
