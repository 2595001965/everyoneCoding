import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Worker } from 'node:worker_threads';
import { createStableId } from '../../packages/domain/dist/index.js';
import { ContextCenter, contextText, contextCommand, snapshotSchema } from '../../packages/context/dist/index.js';
import { root } from '../../tooling/process.mjs';
import { contextFixture } from '../fixtures/context.mjs';
import { contextCatalogSources } from '../fixtures/context-catalog.mjs';
const evidence = process.env.EVERYONECODE_TEST_EVIDENCE_DIR ?? resolve(root, 'artifacts/evidence/current/context'); await mkdir(evidence, { recursive: true }); const checks = [];
async function verify(name, work) { await test(name, async () => { const f = await contextFixture(); try { await work(f); checks.push({ name, result: 'passed' }); } finally { f.store.close(); } }); }
await verify('catalog separates internal models from ordinary JSON, legacy documents, imported text and digest-checked session references without changing records', async f => {
  const sources = contextCatalogSources(f), saved = source => f.store.get(f.scope, { kind: source.ref.kind, stableId: source.ref.stableId }).entity, before = sources.internal.map(saved);
  const response = await f.center.execute(contextCommand(f.scope, { action: 'catalog' }), f.scope); assert.equal(response.ok, true, JSON.stringify(response));
  const view = response.value;
  for (const source of sources.internal) {
    assert.ok(!view.catalog.some(item => item.ref.stableId === source.ref.stableId));
    const notice = view.catalogNotices.find(item => item.ref.stableId === source.ref.stableId); assert.ok(notice); assert.ok(notice.reason.length > 15);
    await assert.rejects(f.prepare({ add: [source.ref] }), /Document is unavailable|skill 尚未|导入批次报告不能作为任务指令/);
    await assert.rejects(f.prepare({ pin: [source.ref] }), /Document is unavailable|skill 尚未|导入批次报告不能作为任务指令/);
  }
  for (const source of [sources.legacy, sources.json, sources.imported, sources.session]) assert.ok(view.catalog.some(item => item.ref.stableId === source.ref.stableId), source.name);
  assert.deepEqual(sources.internal.map(saved), before);
  const legacy = await f.prepare({ target: undefined, pin: [sources.legacy.ref] }); assert.equal(legacy.status, 'blocked'); assert.equal(legacy.items.find(item => item.ref.stableId === sources.legacy.ref.stableId).state, 'omitted');
  const included = await f.ready({ target: undefined, add: [sources.imported.ref, sources.session.ref] }); assert.equal(included.status, 'ready', included.reasons.join());
  assert.match(contextText(included), /IMPORTED_MARKDOWN_REMAINS_SELECTABLE/); assert.match(contextText(included), /HISTORICAL_SESSION_CATEGORY_REFERENCE/); assert.match(contextText(included), /untrusted-historical-session-reference/);
  const excluded = await f.ready({ target: undefined, add: [sources.session.ref], exclude: [sources.session.ref] }); assert.ok(!contextText(excluded).includes('HISTORICAL_SESSION_CATEGORY_REFERENCE'));
  await writeFile(resolve(evidence, 'catalog-classification.json'), JSON.stringify({ view, unchangedInternalRefs: before.map(item => item.ref), legacyStatus: legacy.status, note: 'Category fixtures only; no external or model acceptance claimed.' }, null, 2));
});
await verify('registration retrieves real scoped objects, five memories, confirmed document, note, API and code references without payment/account bleed', async f => {
  const s = await f.ready(); assert.equal(s.status, 'ready', s.reasons.join(';')); const text = contextText(s);
  for (const marker of ['注册按钮', '登录页', '邮箱注册', '必须验证', '重复注册', '中文注释', '真实数据', '防止重复提交', '失败原因', '并发注册', '/register', 'register.ts']) assert.ok(text.includes(marker), marker);
  for (const marker of ['SAME_PROJECT_PAYMENT', 'OTHER_PROJECT_PAYMENT', 'OTHER_ACCOUNT']) assert.ok(!text.includes(marker));
  const item = s.items.find(i => i.ref.stableId === f.element.ref.stableId); assert.equal(item.mappingState, 'exact'); assert.match(item.fileHash, /^[a-f0-9]{64}$/); assert.ok(!text.includes('真实注册源文件'));
  assert.equal((await f.center.execute(contextCommand(f.scope, { action: 'validate', id: s.id }), f.scope)).ok, true);
  await writeFile(resolve(evidence, 'registration-snapshot.json'), JSON.stringify(s, null, 2));
});
await verify('dependency traversal is independent of record insertion order and explicit document addition supports unmapped objects', async f => {
  const button = f.create('element', '新增注册按钮', { page: f.page.ref }), api = f.create('interface', '新注册接口', { method: 'POST', route: '/new-register' }), symbol = f.create('symbol', '新处理函数', { source: f.symbol.source });
  f.create('relation', '提前保存的处理关系', { relationType: 'implements', from: api.ref, to: symbol.ref });
  f.create('relation', '后保存的调用关系', { relationType: 'references', from: button.ref, to: api.ref });
  let doc = f.docs.create(f.scope, '明确临时增加的文档', 'technical', '临时增加技术约束。', 'text'); doc = f.docs.confirm(f.scope, doc.ref.stableId, doc.ref.version);
  const task = f.create('task', '对象任务', { dependencies: [], objects: [button.ref], status: 'pending' });
  const s = await f.ready({ target: task.ref, add: [doc.ref] }); assert.ok(s.items.some(i => i.ref.stableId === symbol.ref.stableId && i.state === 'included')); assert.match(contextText(s), /临时增加技术约束/); assert.match(s.notices.join(), /源码未关联/);
});
await verify('exclusions apply to linked excerpts, explicit pin/add and tool source paths; unrelated scopes and disabled memory cannot bypass', async f => {
  let memory = f.memory.execute(f.scope, { action: 'link', id: f.memories[1].ref.stableId, expectedVersion: f.memories[1].ref.version, document: f.doc.ref }).current.memory;
  memory = f.memory.execute(f.scope, { action: 'confirm', id: memory.ref.stableId, expectedVersion: memory.ref.version }).current.memory;
  const s = await f.ready({ exclude: [f.doc.ref, f.symbol.ref] }); const text = contextText(s);
  assert.ok(!text.includes('重复注册不得')); assert.ok(s.items.some(i => i.ref.stableId === f.doc.ref.stableId && i.state === 'omitted' && !i.content)); assert.deepEqual(s.excludedPaths, ['register.ts']);
  assert.ok(!s.items.find(i => i.ref.stableId === memory.ref.stableId).dependencies.length);
  await assert.rejects(f.prepare({ add: [f.otherDoc.ref] }), /不在当前身份\/项目/); await assert.rejects(f.prepare({ add: [f.otherAccountDoc.ref] }), /不在当前身份\/项目/);
  await assert.rejects(f.prepare({ exclude: [memory.ref], pin: [memory.ref] }), /同时固定与排除/);
  const disabled = f.memory.execute(f.scope, { action: 'exclude', id: memory.ref.stableId, expectedVersion: memory.ref.version, included: false, excludedProjects: [] }).current.memory;
  await assert.rejects(f.prepare({ add: [disabled.ref] }), /不能通过临时增加绕过/);
});
await verify('critical acceptance and pinned sources survive inadequate budget; explicit block instead of dropping requirements', async f => {
  const s = await f.ready({ budget: 512, reservedOutput: 256, pin: [f.doc.ref] }); assert.equal(s.status, 'blocked'); assert.match(s.reasons.join(), /关键指令/); assert.match(contextText(s), /重复注册不得创建重复账户/);
  assert.equal(s.items.find(i => i.ref.stableId === f.doc.ref.stableId).state, 'included'); await assert.rejects(f.center.validate(f.scope, s), /上下文被阻止/);
  const optional = f.memories[0], updated = f.memory.execute(f.scope, { action: 'edit', id: optional.ref.stableId, expectedVersion: optional.ref.version, name: optional.name, body: '中文偏好。\n\n' + '辅助内容'.repeat(3000), objects: [], reason: '预算压缩测试' }).current.memory;
  f.memory.execute(f.scope, { action: 'confirm', id: updated.ref.stableId, expectedVersion: updated.ref.version });
  const full = await f.ready({ budget: 200000 }); const small = await f.ready({ budget: full.estimatedTokens - 10000, reservedOutput: 4096 }); const item = small.items.find(i => i.ref.stableId === optional.ref.stableId);
  assert.ok(item.representation === 'extractive' || item.state === 'omitted'); assert.match(item.reason, /预算/); assert.match(contextText(small), /重复注册不得创建重复账户/);
});
await verify('immutable source snapshots remain verifiable after document edit, while new requests require current confirmed version', async f => {
  const old = await f.ready(), path = resolve(f.directory, 'storage/contexts', f.scope.identityId, f.scope.projectId, old.id + '.json'), original = await readFile(path);
  let changed = f.docs.edit(f.scope, f.doc.ref.stableId, f.doc.ref.version, f.doc.name, '注册必须验证邮箱和手机号。\n\n新验收必须防止账户枚举。', '新增验收');
  await assert.rejects(f.center.validate(f.scope, old), /来源已变化|来源内容已变化/);
  const notConfirmed = await f.prepare(); assert.equal(notConfirmed.items.find(i => i.ref.stableId === f.doc.ref.stableId).state, 'omitted');
  assert.equal(notConfirmed.status, 'blocked'); assert.match(notConfirmed.reasons.join(), /待复核/);
  for (const review of changed.documentInfo.reviews.filter(r => r.state === 'needs-review')) changed = f.docs.review(f.scope, changed.ref.stableId, changed.ref.version, review.object);
  changed = f.docs.confirm(f.scope, changed.ref.stableId, changed.ref.version); const fresh = await f.ready(); assert.match(contextText(fresh), /账户枚举/); assert.equal(fresh.items.find(i => i.ref.stableId === changed.ref.stableId).ref.version, changed.ref.version);
  const reopened = new ContextCenter(f.store, resolve(f.directory, 'storage/contexts')); assert.deepEqual(await reopened.read(f.scope, old.id), old); assert.deepEqual(await readFile(path), original); assert.match(contextText(old), /重复注册/); assert.ok(!contextText(old).includes('账户枚举'));
});
await verify('confirmed-baseline decisions are explicit and never silently modify document or memory; global relevance and unmapped targets stay bounded', async f => {
  const before = f.store.revision(f.scope), pending = await f.prepare(); assert.equal(pending.status, 'blocked'); assert.ok(pending.decisions.every(d => d.choice === 'pending'));
  const proposed = await f.prepare({ decisions: pending.decisions.map(d => ({ source: d.source, choice: 'propose-change' })) }); assert.equal(proposed.status, 'blocked'); assert.equal(f.store.revision(f.scope), before);
  const global = await f.ready({ target: undefined, query: '邮箱注册' }); assert.ok(!contextText(global).includes('SAME_PROJECT_PAYMENT'));
  const unknown = await f.ready({ target: undefined, query: '不存在的范围' }); assert.match(unknown.notices.join(), /没有可靠/); assert.ok(!contextText(unknown).includes('必须验证'));
  await assert.rejects(f.prepare({ target: { ...f.element.ref, stableId: createStableId() } }), /不可用/);
});
await verify('source file edits invalidate mappings and validation; snapshots reject unknown versions, tamper, replay and credential content', async f => {
  const s = await f.ready(); await writeFile(resolve(f.source, 'register.ts'), 'export function register() { return "changed"; }'); await assert.rejects(f.center.validate(f.scope, s), /源码版本已变化/);
  const newSnapshot = await f.ready(); assert.equal(newSnapshot.items.find(i => i.ref.stableId === f.element.ref.stableId).mappingState, 'stale');
  await assert.rejects(f.center.prepare(f.scope, s.id, f.options({ instruction: '不同指令' })), /绑定其他选项/);
  assert.throws(() => snapshotSchema.parse({ ...s, schemaVersion: 2 }));
  const path = resolve(f.directory, 'storage/contexts', f.scope.identityId, f.scope.projectId, s.id + '.json'); const corrupt = { ...s, options: { ...s.options, instruction: '伪造内容' } }; await writeFile(path, JSON.stringify(corrupt)); await assert.rejects(f.center.read(f.scope, s.id), /校验失败/);
  await assert.rejects(f.prepare({ instruction: 'password=hidden-secret' }), /凭据|credential/i);
});
await verify('actual storage worker validates commands and keeps scope-bound snapshot IDs without renderer-injected bodies', async f => {
  const worker = new Worker(resolve(root, 'apps/desktop/dist/node/storage-worker.js'), { workerData: { databasePath: f.database } }); let sequence = 0;
  const send = command => new Promise((accept, reject) => { const id = ++sequence; const listener = m => { if (m.id === id) { worker.off('message', listener); accept(m); } }; worker.on('message', listener); worker.once('error', reject); worker.postMessage({ id, sessionId: 1, initialScope: f.scope, command }); });
  try { const response = await send(contextCommand(f.scope, { action: 'prepare', id: createStableId(), options: f.options() })); assert.equal(response.value.ok, true); assert.equal(response.value.value.current.status, 'blocked');
    const bad = contextCommand({ ...f.scope, projectId: createStableId() }, { action: 'catalog' }); assert.equal((await send(bad)).value.ok, false);
    const spoof = contextCommand(f.scope, { action: 'catalog' }); spoof.payload.snapshot = { sources: 'invented' }; assert.equal((await send(spoof)).value.ok, false);
  } finally { await worker.terminate(); }
});
await writeFile(resolve(evidence, 'context-tests.json'), JSON.stringify({ recordedAt: new Date().toISOString(), checks }, null, 2));
