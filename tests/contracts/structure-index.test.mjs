import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFile, readFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { annotationFixture } from '../fixtures/annotations.mjs';
import { StructureCenter, structureCommand } from '../../packages/structure-index/dist/index.js';
import { dartLogic, reactLogic } from '../../packages/structure-index/dist/source.js';
import { createStableId } from '../../packages/domain/dist/index.js';
import { root } from '../../tooling/process.mjs';
import { verifiedNativeBridge } from '../../packages/codegen-flutter/dist/bridge.js';
process.env.EVERYONECODE_FLUTTER_SDK ??= resolve(root, 'artifacts/tools/flutter-3.47.7/flutter');
const rec = (view, id) => view.records.find(r => r.record.generated.owner.stableId === id);
test('three-target real design extraction incrementally updates only changed page/feature, retaining independent manual memory and history', async () => {
  const f = await annotationFixture(), center = new StructureCenter(f.store);
  try {
    await center.refresh(f.scope); const first = await center.view(f.scope); assert.equal(first.records.length, 7); assert.ok(first.records.every(r => r.state === 'current'));
    const p = rec(first, f.designs[0].design.pages[0].id); const note = await center.execute(structureCommand(f.scope, { action: 'manual', id: p.memory.ref.stableId, expectedVersion: 1, body: '人工验收规则不可丢失', reason: '实际人工说明' }), f.scope); assert.equal(note.ok, true, JSON.stringify(note));
    const d = f.engine.read(f.scope, f.designs[0].design.ref.stableId).state.design, next = structuredClone(d); next.nodes.find(n => n.id === f.designs[0].buttonId).events.push({ trigger: 'custom', action: 'custom' }); f.engine.commit(f.scope, d.ref.stableId, d.ref.version, next);
    assert.equal(rec(await center.view(f.scope), next.pages[0].id).state, 'stale');
    const changed = await center.refresh(f.scope); assert.deepEqual(changed.updated, ['page:' + next.pages[0].id]); const view = await center.view(f.scope); assert.equal(rec(view, next.pages[0].id).record.generatedVersion, 2); assert.equal(rec(view, next.pages[0].id).memory.body, '人工验收规则不可丢失'); assert.equal(rec(view, next.pages[0].id).memory.ref.version, 2);
    for (const info of f.designs.slice(1)) assert.equal(rec(view, info.design.pages[0].id).document.version, 1);
    assert.ok(rec(view, next.pages[0].id).record.generated.facts.some(f => f.kind === 'event' && f.confidence === 'pending'));
    assert.equal(f.store.history(f.scope, { kind: 'document', stableId: p.document.stableId }).length, 2);
    assert.deepEqual((await center.refresh(f.scope)).updated, []);
    const beforeAdd = f.engine.read(f.scope, next.ref.stableId).state.design, added = structuredClone(beforeAdd), pageId = createStableId(), nodeId = createStableId(); added.pages.push({ id: pageId, rootNodeId: nodeId, name: '第二页', route: '/second' }); added.nodes.push({ ...added.nodes[0], id: nodeId, children: [] }); f.engine.commit(f.scope, added.ref.stableId, added.ref.version, added);
    const addedResult = await center.refresh(f.scope); assert.ok(addedResult.updated.includes('page:' + pageId)); assert.ok(addedResult.updated.includes('project:' + f.scope.projectId)); assert.ok(addedResult.unchanged.includes('page:' + next.pages[0].id)); assert.equal(rec(await center.view(f.scope), next.pages[0].id).memory.body, '人工验收规则不可丢失');
  } finally { f.store.close(); }
});
test('actual explicit element/page/feature/API edges expand without name guessing, source location validates current hash', async () => {
  const f = await annotationFixture(), center = new StructureCenter(f.store);
  try {
    const target = await f.targetFor('page', f.page.ref.stableId); await f.call({ action: 'feature-page', feature: await f.targetFor('feature', f.feature.ref.stableId), page: target, linked: true });
    const api = f.create('interface', '创建事项接口', { method: 'POST', route: '/items', source: f.mapping }); f.create('relation', '显式接口关联', { relationType: 'depends_on', from: f.element.ref, to: api.ref });
    await center.refresh(f.scope); const v = await center.view(f.scope, f.element.ref); assert.ok(v.edges.some(e => e.label === 'project_page')); assert.ok(v.edges.some(e => e.label === 'feature_page')); assert.ok(v.edges.some(e => e.to.stableId === api.ref.stableId));
    assert.match((await center.locate(f.scope, f.mapping)).excerpt, /submit/); await writeFile(resolve(f.source, 'submit.ts'), 'export const changed = 1;\n'); await assert.rejects(center.locate(f.scope, f.mapping), /源码已变化/);
    assert.equal(rec(await center.view(f.scope), f.page.ref.stableId).state, 'stale'); await center.refresh(f.scope); assert.ok(rec(await center.view(f.scope), f.page.ref.stableId).record.generated.facts.some(f => f.kind === 'unknown'));
  } finally { f.store.close(); }
});
test('real TS parser records imported React state, events, constraints and dynamic URLs as pending, never executes code', async () => {
  const code = "import {useState as use} from 'react'; export function Page(){ const [value,setValue]=use(''); return <button onClick={()=>fetch('/'+value)} disabled={value===''}>{[1].map(x=><span>{x}</span>)}</button>; }";
  const facts = reactLogic('Page.tsx', code, 'a'.repeat(64)); assert.ok(facts.some(f => f.fact.kind === 'state')); assert.ok(facts.some(f => f.fact.kind === 'event')); assert.ok(facts.some(f => f.fact.kind === 'unknown' && f.fact.confidence === 'pending')); assert.ok(facts.every(f => f.fact.source.anchor.startsWith('ast:')));
  const bad = reactLogic('bad.tsx', 'export function {', 'b'.repeat(64)); assert.equal(bad[0].fact.confidence, 'pending');
  const shadowed = reactLogic('shadow.tsx', "import {useState} from 'react'; function Other(useState){const [a,b]=useState();}", 'd'.repeat(64)); assert.ok(!shadowed.some(f => f.fact.kind === 'state'), 'local parameter must not be confused with React imported hook');
});
test('SDK-free Dart structure uses verified native AOT when available; an unavailable analyzer cannot commit partial structures', async () => {
  const f = await annotationFixture(), center = new StructureCenter(f.store);
  const beforeSdk = process.env.EVERYONECODE_FLUTTER_SDK, beforePath = process.env.PATH;
  try {
    const source = 'class RealPage { final String value = ""; }'; await writeFile(resolve(f.source, 'page.dart'), source); const native = await verifiedNativeBridge(); delete process.env.EVERYONECODE_FLUTTER_SDK; process.env.PATH = '';
    const result = await center.execute(structureCommand(f.scope, { action: 'refresh', source: true, force: false }), f.scope);
    if (native) { assert.equal(result.ok, true, JSON.stringify(result)); const index = f.store.scan(f.scope).filter(r => r.entity.ref.kind === 'document').map(r => { try { return JSON.parse(r.entity.body); } catch { return {}; } }).find(d => d.format === 'everyonecode.structure-sources'); assert.ok(index.logic.some(l => l.path === 'page.dart' && l.facts.some(f => f.fact.kind === 'state' && f.fact.label === 'value'))); }
    else { assert.equal(result.ok, false); assert.equal(result.error.code, 'UNAVAILABLE'); assert.equal(f.store.scan(f.scope).filter(r => r.entity.name.startsWith('逻辑结构')).length, 0); }
    assert.equal(await readFile(resolve(f.source, 'page.dart'), 'utf8'), source);
  } finally { if (beforeSdk === undefined) delete process.env.EVERYONECODE_FLUTTER_SDK; else process.env.EVERYONECODE_FLUTTER_SDK = beforeSdk; if (beforePath === undefined) delete process.env.PATH; else process.env.PATH = beforePath; f.store.close(); }
});
test('actual pinned Dart analyzer extracts state and callbacks, dynamic builder and unknown HTTP ownership remain pending', async () => {
  const facts = await dartLogic('lib/page.dart', "import 'package:flutter/material.dart'; class Page extends StatelessWidget { final String state = ''; Widget build(BuildContext context) => ListView.builder(itemBuilder:(context,index)=> ElevatedButton(onPressed:()=> client.post('/items'), child: const Text('add')), itemCount:1); }", 'c'.repeat(64));
  assert.ok(facts.some(f => f.fact.kind === 'state')); assert.ok(facts.some(f => f.fact.kind === 'event')); assert.ok(facts.some(f => f.fact.kind === 'unknown' && f.fact.confidence === 'pending')); assert.ok(facts.some(f => f.fact.kind === 'interface' && f.fact.confidence === 'pending'));
});
test('failed CAS, future fields, cross-scope commands, deleted same-name objects and full rebuild preserve manual data', async () => {
  const f = await annotationFixture(), center = new StructureCenter(f.store);
  try { await center.refresh(f.scope); const v = await center.view(f.scope), p = rec(v, f.designs[0].design.pages[0].id); const request = { action: 'manual', id: p.memory.ref.stableId, expectedVersion: 1, body: '人工保留', reason: '测试实际版本竞争' };
    assert.equal((await center.execute(structureCommand(f.scope, request), f.scope)).ok, true); assert.equal((await center.execute(structureCommand(f.scope, request), f.scope)).ok, false);
    const foreign = structureCommand({ ...f.scope, projectId: createStableId() }, { action: 'read' }); assert.equal((await center.execute(foreign, f.scope)).ok, false);
    const invalid = { ...structureCommand(f.scope, { action: 'read' }), payload: { action: 'read', unexpected: true } }; assert.equal((await center.execute(invalid, f.scope)).ok, false);
    f.store.archive(f.scope, { kind: 'page', stableId: f.designs[0].design.pages[0].id }, 1, true); const replacement = f.create('page', p.record.generated.name, { route: '/replacement', target: 'web' });
    await center.refresh(f.scope); const after = await center.view(f.scope); assert.equal(rec(after, p.record.generated.owner.stableId).state, 'unavailable'); assert.equal(rec(after, p.record.generated.owner.stableId).memory.body, '人工保留'); assert.notEqual(rec(after, replacement.ref.stableId).record.memoryId, p.record.memoryId);
    await center.refresh(f.scope, true, true); assert.equal(rec(await center.view(f.scope), p.record.generated.owner.stableId).memory.body, '人工保留');
  } finally { f.store.close(); }
});
test('source analysis and automatic refresh do not write source files or read excluded credential paths', async () => {
  const f = await annotationFixture(), center = new StructureCenter(f.store);
  try { await writeFile(resolve(f.source, '.env'), 'password=never-record-this-value'); await mkdir(resolve(f.source, 'credentials')); await writeFile(resolve(f.source, 'credentials', 'sensitive.ts'), "throw new Error('must not read');");
    const before = await readFile(resolve(f.source, 'submit.ts')); await center.refresh(f.scope); assert.deepEqual(await readFile(resolve(f.source, 'submit.ts')), before);
    const text = JSON.stringify(f.store.scan(f.scope)); assert.ok(!text.includes('never-record-this-value')); assert.ok(!text.includes('sensitive.ts'));
    await center.autoRefresh(f.scope); assert.deepEqual(await readFile(resolve(f.source, 'submit.ts')), before);
  } finally { f.store.close(); }
});
test('ordinary React and Flutter AST nodes explicitly bind to page scope; source files remain unchanged and unverified dynamic logic stays pending', async () => {
  const f = await annotationFixture(), center = new StructureCenter(f.store);
  try {
    const id = createStableId(); await writeFile(resolve(f.source, 'package.json'), JSON.stringify({ name: 'ordinary', dependencies: { react: '19.3.0', vite: '8.3.4' } }));
    const web = `import { useState } from 'react'; export function Page(){ const [name,setName]=useState(''); return <button data-ec-node="${id}" onClick={()=>fetch('/items')} required>create</button>; }`;
    await writeFile(resolve(f.source, 'Page.tsx'), web); await writeFile(resolve(f.source, 'pubspec.yaml'), 'name: ordinary\ndependencies:\n  flutter:\n    sdk: flutter\n'); await mkdir(resolve(f.source, 'lib'));
    const dart = "import 'package:flutter/material.dart'; class MobilePage extends StatelessWidget { final String state=''; Widget build(BuildContext context)=> ElevatedButton(onPressed:()=>service.post('/items'),child:const Text('create')); }"; await writeFile(resolve(f.source, 'lib/mobile.dart'), dart);
    const mobilePage = f.create('page', '普通移动页面检查范围', { route: '/mobile', target: 'android' }); await center.refresh(f.scope); let v = await center.view(f.scope); const mobile = v.sourceNodes.find(n => n.name === 'MobilePage'); assert.ok(mobile);
    assert.equal((await center.execute(structureCommand(f.scope, { action: 'bind-source', page: f.page.ref, nodeId: id }), f.scope)).ok, true);
    assert.equal((await center.execute(structureCommand(f.scope, { action: 'bind-source', page: mobilePage.ref, nodeId: mobile.id }), f.scope)).ok, true);
    v = await center.view(f.scope); assert.ok(rec(v, f.page.ref.stableId).record.generated.facts.some(f => f.kind === 'state')); assert.ok(rec(v, mobilePage.ref.stableId).record.generated.facts.some(f => f.kind === 'event')); assert.ok(rec(v, mobilePage.ref.stableId).record.generated.facts.some(f => f.kind === 'interface' && f.confidence === 'pending'));
    assert.equal(await readFile(resolve(f.source, 'Page.tsx'), 'utf8'), web); assert.equal(await readFile(resolve(f.source, 'lib/mobile.dart'), 'utf8'), dart);
    const api = f.create('interface', '用户已登记接口', { method: 'POST', route: '/items' }); f.create('relation', '显式关联', { relationType: 'depends_on', from: f.store.get(f.scope, { kind: 'element', stableId: id }).entity.ref, to: api.ref }); await center.refresh(f.scope);
    f.store.save(f.scope, { expectedVersion: 1, entity: { ...api, route: '/items-v2', ref: { ...api.ref, version: 2 } } }); const result = await center.refresh(f.scope); assert.ok(result.updated.includes('page:' + f.page.ref.stableId)); assert.ok(result.unchanged.includes('page:' + mobilePage.ref.stableId));
  } finally { f.store.close(); }
});
