import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { Worker } from 'node:worker_threads';
import { LocalStore } from '../../packages/storage/dist/index.js';
import { DocumentCenter, hash } from '../../packages/documents/dist/index.js';
import { documentCommand, executeDocuments } from '../../packages/documents/dist/service.js';
import { entitySchema } from '../../packages/contracts/dist/index.js';
import { createStableId, entityReferences } from '../../packages/domain/dist/index.js';
import { compareText, paragraphs } from '../../packages/documents/dist/text.js';
const evidence = process.env.EVERYONECODE_TEST_EVIDENCE_DIR ?? resolve('artifacts/evidence/current/documents'); const results = [];
await mkdir(evidence, { recursive: true });
async function fixture() {
  const path = resolve(await mkdtemp(resolve(tmpdir(), 'everyonecode-documents-')), 'local.sqlite'); const store = new LocalStore(path);
  const identity = store.createIdentity('文档验收'); const project = store.createProject(identity.ref.stableId, '三端资料');
  return { path, store, center: new DocumentCenter(store), scope: { identityId: identity.ref.stableId, projectId: project.ref.stableId } };
}
async function verify(name, work) { await test(name, async () => { const f = await fixture(); try { await work(f); results.push({ name, result: 'passed' }); } finally { f.store.close(); } }); }
await verify('confirmation pins hash/version, edits invalidate only associated objects atomically and preserve history', ({ store, center, scope }) => {
  let req = center.create(scope, '需求', 'requirements', '必须登录', 'markdown');
  let tech = center.create(scope, '技术', 'technical', '认证接口', 'text');
  tech = center.associate(scope, tech.ref.stableId, tech.ref.version, req.ref); tech = center.confirm(scope, tech.ref.stableId, tech.ref.version);
  let other = center.create(scope, '无关文档', 'technical', '颜色', 'text'); other = center.confirm(scope, other.ref.stableId, other.ref.version);
  req = center.confirm(scope, req.ref.stableId, req.ref.version); const pinned = structuredClone(req);
  req = center.edit(scope, req.ref.stableId, req.ref.version, req.name, '必须邮箱登录', '补充真实业务规则');
  assert.equal(req.status, 'review_required'); assert.equal(req.documentInfo.confirmation.contentHash, hash('必须登录'));
  assert.equal(req.documentInfo.confirmation.version, pinned.ref.version); assert.equal(req.documentInfo.reviews.length, 1);
  assert.equal(req.documentInfo.reviews[0].object.stableId, tech.ref.stableId); assert.equal(center.read(scope, tech.ref.stableId).status, 'review_required');
  assert.equal(center.read(scope, other.ref.stableId).status, 'confirmed'); assert.deepEqual(center.historical(scope, req.ref.stableId, pinned.ref.version), pinned);
  assert.throws(() => center.confirm(scope, req.ref.stableId, req.ref.version), /Review affected/);
  req = center.review(scope, req.ref.stableId, req.ref.version, tech.ref); req = center.confirm(scope, req.ref.stableId, req.ref.version);
  assert.equal(req.documentInfo.confirmation.version, req.ref.version); assert.equal(req.documentInfo.confirmation.contentHash, hash(req.body));
  assert.ok(entityReferences(req).some(ref => ref.stableId === tech.ref.stableId)); assert.equal(store.references(scope, { kind: 'document', stableId: req.ref.stableId }).length, 1);
});
await verify('paragraph moves relocate by unique evidence, changed/deleted/duplicate paragraphs never reuse a wrong anchor', ({ center, scope }) => {
  let doc = center.create(scope, '段落', 'other', '第一段\n\n第二段\n\n第三段', 'text'); const first = doc.documentInfo.anchors[0].id;
  doc = center.comment(scope, doc.ref.stableId, doc.ref.version, '第一段说明', first);
  doc = center.edit(scope, doc.ref.stableId, doc.ref.version, doc.name, '第三段\n\n第二段\n\n第一段', '移动段落');
  assert.equal(center.resolve(scope, doc.ref.stableId, first).index, 2);
  doc = center.edit(scope, doc.ref.stableId, doc.ref.version, doc.name, '第三段\n\n第一段\n\n第一段', '重复段落');
  assert.equal(center.resolve(scope, doc.ref.stableId, first).state, 'stale');
  assert.equal(doc.documentInfo.anchors.filter(a => a.state === 'ambiguous').length, 2);
  assert.throws(() => center.comment(scope, doc.ref.stableId, doc.ref.version, '不能错误绑定', first), /unique current paragraph/);
  assert.equal(new Set(doc.documentInfo.anchors.map(a => a.id)).size, doc.documentInfo.anchors.length);
  assert.equal(paragraphs('```js\na\n\nb\n```\n\n正文').length, 2);
});
await verify('read-only imports retain unknown/binary attachments byte-for-byte and executable content stays data', ({ center, scope }) => {
  const script = '# 要求\n\n<script>globalThis.__importExecuted=true</script>\n\n```powershell\nRemove-Item *\n```';
  const imported = center.import(scope, '资料.md', 'requirements', Buffer.from(script).toString('base64'));
  assert.equal(imported.body, script); assert.equal(imported.documentInfo.provenance[0].sourceHash, hash(script)); assert.equal(globalThis.__importExecuted, undefined);
  for (const [name, bytes] of [['payload.html', Buffer.from('<script>evil</script>')], ['binary.md', Buffer.from([0xff, 0xfe, 0])], ['unknown.pdf', Buffer.from('%PDF\n\u0000')]]) {
    const doc = center.import(scope, name, 'other', bytes.toString('base64')); assert.equal(doc.documentInfo.format, 'attachment');
    assert.deepEqual(center.attachmentBytes(doc), bytes); assert.ok(doc.documentInfo.attachment.reason); assert.equal(doc.status, 'draft');
    assert.throws(() => center.confirm(scope, doc.ref.stableId, doc.ref.version), /Only nonempty/);
  }
  assert.throws(() => center.import(scope, 'huge.txt', 'other', Buffer.alloc(262145).toString('base64')), /256 KiB/);
  assert.throws(() => center.import(scope, 'bad.txt', 'other', 'YQ'), /canonical base64/);
});
await verify('two actual SQLite connections reject stale drafts and failed validation leaves the whole graph unchanged', ({ path, store, center, scope }) => {
  let doc = center.create(scope, '并发', 'technical', '原内容', 'text'); const other = new LocalStore(path);
  try { const second = new DocumentCenter(other); doc = second.edit(scope, doc.ref.stableId, doc.ref.version, doc.name, '另一个窗口', '外部编辑'); } finally { other.close(); }
  assert.throws(() => center.edit(scope, doc.ref.stableId, doc.ref.version - 1, doc.name, '过期草稿', '不覆盖'), /changed in another window/);
  const revision = store.revision(scope); assert.throws(() => center.edit(scope, doc.ref.stableId, doc.ref.version, '', '无效', '名称必填'));
  assert.equal(store.revision(scope), revision); assert.equal(center.read(scope, doc.ref.stableId).body, '另一个窗口');
  const absent = { ...doc.ref, stableId: createStableId() }; assert.throws(() => center.associate(scope, doc.ref.stableId, doc.ref.version, absent), /unavailable/);
  assert.equal(store.revision(scope), revision);
});
await verify('identity/project isolation, strict protocol fields and tampered content/confirmation metadata are refused', ({ store, center, scope }) => {
  const doc = center.create(scope, '范围', 'requirements', '中文全文检索登录约束', 'text');
  const otherProject = store.createProject(scope.identityId, '另一个项目'); const foreign = { ...scope, projectId: otherProject.ref.stableId };
  assert.throws(() => center.read(foreign, doc.ref.stableId), /unavailable/);
  assert.throws(() => center.openObject(foreign, doc.ref), /outside this project/);
  const wrong = documentCommand(foreign, { action: 'read', id: doc.ref.stableId }); assert.equal(executeDocuments(center, scope, wrong).ok, false);
  const unknown = documentCommand(scope, { action: 'list' }); unknown.payload.extra = true; assert.equal(executeDocuments(center, scope, unknown).ok, false);
  assert.throws(() => entitySchema.parse({ ...doc, documentInfo: { ...doc.documentInfo, schemaVersion: 2 } }));
  assert.equal(center.list(scope, '登录')[0].ref.stableId, doc.ref.stableId); assert.equal(center.list(scope, '全文检索')[0].ref.stableId, doc.ref.stableId); assert.equal(center.list(foreign, '登录').length, 0);
  store.save(scope, { entity: { ...doc, ref: { ...doc.ref, version: 2 }, body: '后台绕过编辑' }, expectedVersion: 1 });
  assert.throws(() => center.read(scope, doc.ref.stableId), /changed outside/);
});
await verify('restore writes a new review version; deep historical reads and restart preserve all old versions', ({ path, center, scope }) => {
  let doc = center.create(scope, '深历史', 'requirements', '最早版本', 'markdown'); const original = structuredClone(doc);
  for (let i = 0; i < 205; i++) doc = center.edit(scope, doc.ref.stableId, doc.ref.version, doc.name, '版本内容' + i, '迭代');
  const reopened = new LocalStore(path); try {
    const service = new DocumentCenter(reopened); doc = service.restore(scope, doc.ref.stableId, doc.ref.version, 1, '恢复最早内容');
    assert.equal(doc.body, original.body); assert.equal(doc.status, 'review_required'); assert.equal(doc.ref.version, 207);
    assert.deepEqual(service.historical(scope, doc.ref.stableId, 1), original); assert.equal(doc.documentInfo.provenance.at(-1).restoredVersion, 1);
  } finally { reopened.close(); }
  const diff = compareText('a\nb\nc', 'a\nnew\nc'); assert.deepEqual(diff.lines.filter(line => line.kind !== 'same'), [{ kind: 'removed', text: 'b' }, { kind: 'added', text: 'new' }]);
  assert.equal(compareText('x\n'.repeat(400), 'y\n'.repeat(400)).coarse, true);
});
await verify('impact limit never silently truncates and rolls back confirmation invalidation', ({ store, center, scope }) => {
  let doc = center.create(scope, '多对象', 'requirements', '旧规则', 'text'); doc = center.confirm(scope, doc.ref.stableId, doc.ref.version);
  for (let i = 0; i < 101; i++) store.save(scope, { entity: { schemaVersion: 1, ref: { ...scope, kind: 'task', stableId: createStableId(), version: 1 }, name: '任务' + i, objects: [doc.ref], dependencies: [], status: 'pending' }, expectedVersion: 0 });
  const rev = store.revision(scope); assert.throws(() => center.edit(scope, doc.ref.stableId, doc.ref.version, doc.name, '新规则', '范围太大'), /100 affected/);
  assert.deepEqual(center.read(scope, doc.ref.stableId), doc); assert.equal(store.revision(scope), rev);
});
await verify('real storage worker consumes the same document contract with per-window scope', async ({ path, scope }) => {
  const worker = new Worker(new URL('../../apps/desktop/dist/node/storage-worker.js', import.meta.url), { workerData: { databasePath: path } }); let sequence = 0;
  const send = data => new Promise((accept, reject) => { const id = ++sequence; const timer = setTimeout(() => { cleanup(); reject(new Error('worker timeout')); }, 5000);
    const receive = value => { if (value.id === id) { cleanup(); accept(value); } }; function cleanup() { clearTimeout(timer); worker.off('message', receive); } worker.on('message', receive); worker.postMessage({ id, sessionId: 1, initialScope: scope, ...data }); });
  try {
    const command = documentCommand(scope, { action: 'create', name: '真实 worker 文档', documentType: 'technical', body: '持久内容', format: 'text' });
    const result = await send({ command }); assert.equal(result.value.ok, true); const doc = result.value.value.current;
    const wrong = documentCommand({ ...scope, projectId: scope.identityId }, { action: 'read', id: doc.ref.stableId }); assert.equal((await send({ command: wrong })).value.ok, false);
  } finally { await worker.terminate(); }
});
await verify('kind plus stable ID keeps same-ID objects separate and follows links beyond directly associated objects', ({ store, center, scope }) => {
  let doc = center.create(scope, '复合身份', 'requirements', '旧要求', 'text'); const sharedId = createStableId();
  const feature = { schemaVersion: 1, ref: { ...scope, kind: 'feature', stableId: sharedId, version: 1 }, name: '功能', description: '关联对象' };
  const page = { schemaVersion: 1, ref: { ...scope, kind: 'page', stableId: sharedId, version: 1 }, name: '页面', target: 'web', route: '/' };
  store.save(scope, { entity: feature, expectedVersion: 0 }); store.save(scope, { entity: page, expectedVersion: 0 });
  doc = center.associate(scope, doc.ref.stableId, doc.ref.version, feature.ref); doc = center.associate(scope, doc.ref.stableId, doc.ref.version, page.ref);
  let dependent = center.create(scope, '关联页面的技术文档', 'technical', '实现页面', 'text'); dependent = center.associate(scope, dependent.ref.stableId, dependent.ref.version, page.ref); dependent = center.confirm(scope, dependent.ref.stableId, dependent.ref.version);
  doc = center.confirm(scope, doc.ref.stableId, doc.ref.version); doc = center.edit(scope, doc.ref.stableId, doc.ref.version, doc.name, '新要求', '完整关联扫描');
  assert.equal(doc.documentInfo.reviews.length, 3); assert.equal(center.read(scope, dependent.ref.stableId).status, 'review_required');
  doc = center.review(scope, doc.ref.stableId, doc.ref.version, feature.ref);
  assert.equal(doc.documentInfo.reviews.find(r => r.object.kind === 'feature').state, 'reviewed');
  assert.equal(doc.documentInfo.reviews.find(r => r.object.kind === 'page').state, 'needs-review');
});
await writeFile(resolve(evidence, 'documents-tests.json'), JSON.stringify({ recordedAt: new Date().toISOString(), results }, null, 2) + '\n');
