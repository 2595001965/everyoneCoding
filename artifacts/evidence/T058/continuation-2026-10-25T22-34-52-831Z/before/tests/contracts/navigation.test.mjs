import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, rename, writeFile, readFile, symlink } from 'node:fs/promises';
import { resolve } from 'node:path';
import { navigationFixture } from '../fixtures/navigation.mjs';
import { backendSource } from '../fixtures/api/project.mjs';
import { BackendNavigation, navigationCommand, recordSchema } from '../../packages/navigation/dist/index.js';
import { apiCommand } from '../../packages/api-index/dist/protocol.js';
import { LocalStore } from '../../packages/storage/dist/index.js';
import { createStableId } from '../../packages/domain/dist/index.js';
const post = v => v.api.entries.find(e => e.state === 'current' && e.definition.method === 'POST');
test('actual T031/T032/T033 contract: object-source-call-feature-handler single direct mapping and inferred classification', async () => {
  const f = await navigationFixture(); try {
    let v = await f.navCall({ action: 'read' }), p = post(v);
    assert.equal(v.categories.find(c => c.interfaceId === p.ref.stableId).mode, 'automatic');
    assert.equal(v.categories.find(c => c.interfaceId === p.ref.stableId).features[0].ref.stableId, f.feature.ref.stableId);
    v = await f.navCall({ action: 'resolve', target: f.navTarget(f.nodeId) }); assert.equal(v.resolution.branch, 'direct'); assert.equal(v.opened.interfaceId, p.ref.stableId); assert.match(v.opened.excerpt, /function create/);
    v = await f.navCall({ action: 'resolve', target: f.navTarget(f.page.ref.stableId) }); assert.equal(v.resolution.branch, 'direct');
    assert.equal(v.api.calls.find(c => c.call.source.path === 'Page.tsx').call.event, 'onClick');
  } finally { f.store.close(); }
});
test('three branches and three platform object identities; explicit user links never silently bind a same-name replacement', async () => {
  const f = await navigationFixture(); try {
    let v = await f.navCall({ action: 'read' }), p = post(v); const get = v.api.entries.find(e => e.definition.method === 'GET');
    const android = f.designs.find(d => d.target === 'android'), ios = f.designs.find(d => d.target === 'ios');
    for (const d of [android, ios]) { const target = f.navTarget(d.design.pages[0].id); v = await f.navCall({ action: 'resolve', target }); assert.equal(v.resolution.branch, 'unmapped'); assert.equal(v.opened, undefined); await f.link(target, p.ref.stableId); v = await f.navCall({ action: 'resolve', target }); assert.equal(v.resolution.branch, 'direct'); }
    await f.link(f.navTarget(f.page.ref.stableId), get.ref.stableId); v = await f.navCall({ action: 'resolve', target: f.navTarget(f.page.ref.stableId) }); assert.equal(v.resolution.branch, 'candidates'); assert.equal(v.resolution.candidates.length, 2); assert.equal(v.opened, undefined);
    const old = f.store.get(f.scope, { kind: 'page', stableId: f.page.ref.stableId }).entity; f.store.archive(f.scope, {kind:'page',stableId:old.ref.stableId}, old.ref.version, true);
    const replacement = f.create('page', old.name, { target: 'web', route: old.route }); v = await f.navCall({ action: 'resolve', target: f.navTarget(replacement.ref.stableId) }); assert.equal(v.resolution.branch, 'unmapped'); assert.ok(v.links.some(l => l.link.target.ref.stableId === old.ref.stableId && l.state === 'pending'));
  } finally { f.store.close(); }
});
test('manual multi-feature classification overrides inference, survives source refresh and store reopen; CAS, scope and future schema reject', async () => {
  const f = await navigationFixture(); try {
    let v = await f.navCall({ action: 'read' }), p = post(v), payload = { action: 'classify', id: p.ref.stableId, expectedGeneration: v.generation, expectedVersion: p.ref.version, features: [f.second.ref], automatic: false };
    v = await f.navCall(payload); const before = f.store.revision(f.scope); assert.equal(v.categories.find(c => c.interfaceId === p.ref.stableId).features[0].ref.stableId, f.second.ref.stableId);
    assert.equal((await f.navigation.execute(navigationCommand(f.scope, payload), f.scope)).ok, false); assert.equal(f.store.revision(f.scope), before);
    assert.equal((await f.navigation.execute(navigationCommand({ ...f.scope, identityId: createStableId() }, { action: 'read' }), f.scope)).ok, false);
    payload = { ...payload, expectedGeneration: v.generation, features: [{ ...f.second.ref, identityId: createStableId() }] }; assert.equal((await f.navigation.execute(navigationCommand(f.scope, payload), f.scope)).ok, false);
    assert.throws(() => recordSchema.parse({ format: 'everyonecode.backend-navigation', schemaVersion: 2, root: f.source, generation: 1, categories: [], links: [] }));
    await writeFile(resolve(f.source, 'server.mjs'), '\n\n' + backendSource); await f.api.refresh(f.scope); f.store.close();
    const reopened = new LocalStore(f.database); try { const n = new BackendNavigation(reopened); v = await n.view(f.scope); assert.equal(v.categories.find(c => c.interfaceId === p.ref.stableId).mode, 'manual'); assert.equal(v.categories.find(c => c.interfaceId === p.ref.stableId).features[0].ref.stableId, f.second.ref.stableId); const doc = reopened.scan(f.scope).find(r => r.entity.ref.kind === 'document' && r.entity.body.includes('everyonecode.backend-navigation')); assert.ok(reopened.history(f.scope, {kind:'document',stableId:doc.entity.ref.stableId}).length >= 1); } finally { reopened.close(); }
  } finally { try { f.store.close(); } catch { /* already closed */ } }
});
test('current hash-checked handler follows line changes, byte-identical file moves preserve UUID/manual associations; ambiguous or edited moves do not guess', async () => {
  const f = await navigationFixture(); try {
    let v = await f.navCall({ action: 'read' }), p = post(v), old = p.definition.source; const target = f.navTarget(f.designs[0].design.pages[0].id); await f.link(target, p.ref.stableId);
    await writeFile(resolve(f.source, 'server.mjs'), '\n\n\n' + backendSource); assert.equal((await f.navigation.execute(navigationCommand(f.scope, { action: 'open', id: p.ref.stableId, expectedVersion: p.ref.version }), f.scope)).ok, false);
    await f.api.refresh(f.scope); v = await f.navCall({ action: 'resolve', target }); p = post(v); assert.equal(p.ref.stableId, v.opened.interfaceId); assert.ok(p.definition.source.displayLine > old.displayLine); assert.notEqual(v.opened.source.revision, old.revision);
    await mkdir(resolve(f.source, 'backend')); await rename(resolve(f.source, 'server.mjs'), resolve(f.source, 'backend/server.mjs')); await f.api.refresh(f.scope); v = await f.navCall({ action: 'resolve', target }); assert.equal(post(v).ref.stableId, p.ref.stableId); assert.equal(v.opened.source.path, 'backend/server.mjs'); assert.equal(v.api.settings.backendFile,'backend/server.mjs'); assert.equal((await f.navCall({action:'resolve',target:f.navTarget(f.page.ref.stableId)})).resolution.branch,'direct');
    // Edited moves have no exact content evidence, so retain the old record as pending.
    await writeFile(resolve(f.source, 'backend/server.mjs'), backendSource + '\n// changed during move'); await rename(resolve(f.source, 'backend/server.mjs'), resolve(f.source, 'edited.mjs')); await f.api.refresh(f.scope); v = await f.navCall({ action: 'resolve', target }); assert.equal(v.resolution.branch, 'unmapped'); assert.ok(v.links.some(l => l.state === 'pending')); assert.notEqual(post(v).ref.stableId, p.ref.stableId);
  } finally { f.store.close(); }
});
test('handler moved into another source file resolves freshly; old hash, links, unknown results and removed interfaces are never silently reused', async () => {
  const f = await navigationFixture(); try {
    let v = await f.navCall({ action: 'read' }), p = post(v); const target = f.navTarget(f.designs[0].design.pages[0].id);
    await writeFile(resolve(f.source, 'handler.ts'), 'export function handle(){ return {items:[]}; }'); await writeFile(resolve(f.source, 'server.mjs'), "import Fastify from 'fastify'; import {handle} from './handler.js'; const app=Fastify(); app.post('/api/items',handle);"); await f.api.refresh(f.scope);
    v = await f.navCall({ action: 'read' }); p = post(v); const request = { action: 'link', id: createStableId(), expectedGeneration: v.generation, expectedVersion: p.ref.version, target, interfaceId: p.ref.stableId, event: 'submit', reason: '已核对当前处理函数' }; await f.navCall(request);
    assert.equal((await f.navigation.execute(navigationCommand(f.scope, request), f.scope)).ok, false);
    v = await f.navCall({ action: 'resolve', target }); assert.equal(v.opened.source.path, 'handler.ts'); assert.match(v.opened.excerpt, /function handle/);
    const bytes = await readFile(resolve(f.source, 'handler.ts')); await mkdir(resolve(f.source, 'unsafe')); await rename(resolve(f.source, 'handler.ts'), resolve(f.source, 'unsafe/handler.ts')); await symlink(resolve(f.source, 'unsafe'), resolve(f.source, 'linked'), 'junction');
    assert.equal((await f.navigation.execute(navigationCommand(f.scope, { action: 'open', id: p.ref.stableId, expectedVersion: p.ref.version }), f.scope)).ok, false); assert.equal((await readFile(resolve(f.source, 'unsafe/handler.ts'))).equals(bytes), true);
  } finally { f.store.close(); }
});
test('request trace persistence is separate from static event inference; manual UI observation cannot be mistaken for an executed handler', async () => {
  const f = await navigationFixture(); try {
    const id = createStableId(); f.api.observe(f.scope, { id, method: 'POST', url: 'http://127.0.0.1:31337/api/items?secret=never-persist', timestamp: new Date().toISOString(), status: 403, authorization: 'unknown', source: 'manual' });
    const v = await f.navCall({ action: 'read' }); assert.equal(v.traces[0].observation.source, 'manual'); assert.equal(v.traces[0].observation.trace, undefined); assert.ok(!JSON.stringify(v.traces).includes('never-persist'));
    const before = f.store.revision(f.scope); const bad = await f.navigation.execute({ ...navigationCommand(f.scope, { action: 'read' }), payload: { action: 'read', extra: 'unsupported' } }, f.scope); assert.equal(bad.ok, false); assert.equal(f.store.revision(f.scope), before);
    const p = post(v); await f.api.execute(apiCommand(f.scope, { action: 'manual', id: p.ref.stableId, expectedVersion: p.ref.version, request: '', response: '', auth: '', note: '', time: '2018-01-02T00:00:00.000Z', evidence: '项目登记册' }), f.scope);
    const latest = post(await f.navCall({ action: 'read' })); assert.equal(latest.timeSource, 'project_record'); assert.equal(latest.time, '2018-01-02T00:00:00.000Z'); assert.notEqual(latest.discoveredAt, latest.time);
  } finally { f.store.close(); }
});
