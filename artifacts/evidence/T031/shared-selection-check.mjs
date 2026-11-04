import assert from 'node:assert/strict';
import { writeFile, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { annotationFixture } from '../../../tests/fixtures/annotations.mjs';
import { createStableId } from '../../../packages/domain/dist/index.js';
const f = await annotationFixture();
try {
  const info = f.designs[0], d = structuredClone(f.engine.read(f.scope, info.design.ref.stableId).state.design), rootId = createStableId(), instanceId = createStableId(), pageId = createStableId();
  d.nodes.push({ ...d.nodes[0], id: rootId, name: '第二页面根', children: [instanceId] }, { ...d.nodes.find(n => n.id === info.instanceId), id: instanceId }); d.pages.push({ id: pageId, name: '第二页面', route: '/second', rootNodeId: rootId });
  let state = f.engine.commit(f.scope, d.ref.stableId, d.ref.version, d);
  const source = { ...f.mapping, symbolId: info.componentId }; state = f.engine.recordSources(f.scope, state.design.ref.stableId, state.design.ref.version, [{ nodeId: info.componentId, target: 'web', location: source }]);
  const target = await f.targetFor('element', info.componentId), selectedPage = (await f.center.view(f.scope)).catalog.find(c => c.target.ref.stableId === pageId).target.ref;
  const selection = { ...f.scope, page: selectedPage, target: 'web', stableId: info.componentId, componentId: info.componentId, instanceId, runtimeId: 'explicit-shared-selection-contract-fixture', confidence: 'exact', sources: [source] };
  const id = createStableId(), result = await f.call({ action: 'create', id, target, selection, body: '共享模板备注，保留第二页面实例', source: 'explicit-contract-fixture-NOT-native-runtime' });
  assert.equal(result.current.objects[0].stableId, info.componentId); assert.ok(result.current.objects.some(o => o.stableId === pageId)); assert.equal(result.current.annotationInfo.selection.instanceId, instanceId);
  const view = await f.center.view(f.scope, target, id); assert.equal(view.instances.length, 2); assert.equal(view.notes.find(n => n.annotation.ref.stableId === id).state, 'associated');
  const code = await readFile('packages/annotations/src/index.ts');
  await writeFile(resolve('artifacts/evidence/T031/shared-selection-check.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result: 'passed', sourceSha256: createHash('sha256').update(code).digest('hex'), templateId: info.componentId, selectedPage: pageId, instanceId, affectedInstances: view.instances, noteId: id, nativeRuntime: false, description: 'Explicit contract selection with actual design expansion, source hash, SQLite and page/instance references. This does not claim a running Web/Android/iOS instance.' }, null, 2));
  console.log('shared second-page stable selection and two-instance influence: passed');
} finally { f.store.close(); }
