import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { setImmediate } from 'node:timers/promises';
import { resolve } from 'node:path';
import { array, boolean, commandSchema, commandResultSchema, entitySchema, entitySchemas, fail, integer, literal, object, optional, stableIdSchema, text, union, type ChangeSet, type Entity, type Document } from '@everyonecode/contracts';
import { advanceSavedEntity, createStableId, entityReferences } from '@everyonecode/domain';
import { scopeSchema, recordSchema, StorageError, type StorageScope, type StoredRecord } from '@everyonecode/storage';
import { storageError } from '@everyonecode/storage/service';
import { ProjectService } from '@everyonecode/projects';
import { DocumentCenter, hash as bodyHash, reconcileAnchors } from '@everyonecode/documents';
import { DesignEngine } from '@everyonecode/design-engine';
import { checkMemoryContent } from '@everyonecode/memory';
import { scan, hash as sourceHash } from '@everyonecode/project-adapters/react';
import { stateSchema } from '@everyonecode/design-engine/protocol';
import { proposalSchema, requestSchema, updateSchema, viewSchema, type Proposal, type ChangeView } from './protocol.js';
import { digest, hash, persist, read, replace } from './files.js';
export { hash } from './files.js';
export * from './protocol.js';
const encoded = union(text(0, 1000000), literal(null));
const fileStateSchema = object({ path: text(1, 2000), before: encoded, after: encoded });
const transactionSchema = object({ mode: union(literal('apply'), literal('undo')), files: array(fileStateSchema, 50), updates: array(updateSchema, 100),
  startVersion: integer(1), finishVersion: integer(1), revision: integer(), committed: boolean, validationJob: optional(stableIdSchema) });
const journalSchema = object({ schemaVersion: literal(1), scope: scopeSchema, root: text(1, 3000), settingsVersion: integer(1), id: stableIdSchema, proposal: proposalSchema,
  change: entitySchemas.changeset, revision: integer(), files: array(fileStateSchema, 50), beforeRecords: array(union(recordSchema, literal(null)), 100),
  phase: union(literal('draft'), literal('applying'), literal('applied'), literal('undoing'), literal('recovered'), literal('blocked')), selected: array(text(1, 2100), 150),
  automatic: optional(boolean),
  message: text(1, 1000), snapshot: optional(stableIdSchema), transaction: optional(transactionSchema) });
type Mutable<T> = T extends string | number | boolean | null | undefined ? T : T extends Array<infer U> ? Mutable<U>[] : T extends object ? { -readonly [K in keyof T]: Mutable<T[K]> } : T;
type Journal = Mutable<ReturnType<typeof journalSchema.parse>>;
const key = (entity: Entity) => ({ kind: entity.ref.kind, stableId: entity.ref.stableId });
const objectId = (entity: Entity) => `entity:${entity.ref.kind}:${entity.ref.stableId}`;
const fileId = (path: string) => 'file:' + path;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const pending = (change: ChangeSet) => ['applying', 'recovering', 'failed'].includes(change.status);
const snapshotDigest = (j: Pick<Journal, 'scope' | 'root' | 'settingsVersion' | 'id' | 'proposal' | 'files' | 'beforeRecords'>) => hash(JSON.stringify({ scope: scopeSchema.parse(j.scope), root: j.root, settingsVersion: j.settingsVersion, id: j.id, proposal: proposalSchema.parse(j.proposal), files: array(fileStateSchema, 50).parse(j.files), beforeRecords: array(union(recordSchema, literal(null)), 100).parse(j.beforeRecords) }));
const transactionDigest = (tx: NonNullable<Journal['transaction']>) => hash(JSON.stringify({ mode: tx.mode, files: tx.files, updates: tx.updates, startVersion: tx.startVersion, finishVersion: tx.finishVersion, revision: tx.revision }));
export class ChangeSetService {
  #busy = new Set<string>(); #cancelled = new Set<string>();
  // Hooks are trusted host/test fault points, never loaded from a proposal.
  constructor(readonly projects: ProjectService, readonly journalRoot: string, readonly checkpoint: (point: string) => void | Promise<void> = () => setImmediate()) {}
  get store() { return this.projects.local; }
  async #semanticBaseline(root: string, proposal: Proposal) {
    if (!proposal.semanticBaseline && !proposal.sourceBaseline) return;
    const files = (await scan(root, new AbortController().signal, () => {}, p => p.split('/').some(x => /^(?:\.env(?:\..*)?|\.ssh|\.aws|\.codex|\.agents|secrets?|credentials?|.*\.(?:pem|key|p12|pfx))$/i.test(x)))).map(f => ({ path: f.path, hash: sourceHash(f.bytes) }));
    if (proposal.semanticBaseline && !same(files.filter(f => /\.[cm]?tsx?$|\.dart$/.test(f.path)), proposal.semanticBaseline)) fail('CONFLICT', '$.semanticBaseline', '语义引用基线变化（含新增/删除文件）；重新扫描和生成计划，不应用旧改名');
    if (proposal.sourceBaseline && !same(files, proposal.sourceBaseline)) fail('CONFLICT', '$.sourceBaseline', '联合合并的完整源码基线变化；保留用户修改，重新核对');
  }
  // Trusted consumers receive the actual selected, applied snapshot, never renderer-supplied patches.
  product(scope: StorageScope, id: string) {
    const j = this.#load(scope, id); this.#bound(j);
    if (j.phase !== 'applied' || this.#current(j).status !== 'applied') fail('CONFLICT', '$.product', '仅接受已应用且完整提交的隔离产物');
    const files = j.files.filter(f => j.selected.includes(fileId(f.path)));
    for (const f of files) if (read(j.root, f.path) !== f.after) fail('CONFLICT', '$.product', '隔离文件在产物应用后变化；保留成果，重新产生变更集');
    const updates = j.proposal.updates.flatMap((u, i) => {
      if (!j.selected.includes(objectId(u.entity))) return [];
      const actual = this.store.get(scope, key(u.entity));
      if (!actual || !same(actual.entity, u.entity) || actual.archived !== (u.archived ?? j.beforeRecords[i]?.archived ?? false)) fail('CONFLICT', '$.product', '隔离资料在应用后变化；不接受旧快照');
      return [{ update: u, before: j.beforeRecords[i] }];
    });
    return { files, updates, checks: j.proposal.checks ?? [], externalEffects: j.proposal.externalEffects, change: this.#current(j) };
  }
  #path(scope: StorageScope, id: string) { stableIdSchema.parse(id); scopeSchema.parse(scope); return resolve(this.journalRoot, scope.identityId, scope.projectId!, id + '.json'); }
  #load(scope: StorageScope, id: string): Journal {
    this.#project(scope); const path = this.#path(scope, id);
    if (!existsSync(path)) throw new StorageError('UNAVAILABLE', '变更集快照或日志缺失；保留数据库和原文件，从备份恢复日志后再操作');
    let raw;
    try { raw = JSON.parse(readFileSync(path, 'utf8')); } catch { throw new StorageError('INVALID_VALUE', '变更集日志无法读取或 JSON 损坏；保留文件与数据库，从完整备份恢复日志'); }
    const j = journalSchema.parse(raw);
    if (!same(j.scope, scope) || j.id !== id) fail('CONFLICT', '$.scope', '变更集日志与项目身份不匹配');
    const original = this.store.historyVersion(scope, { kind: 'changeset', stableId: id }, 1)?.entity;
    if (!original || original.ref.kind !== 'changeset' || (original as ChangeSet).recoveryLog[0]?.action !== 'snapshot:' + snapshotDigest(j)) fail('CONFLICT', '$.snapshot', '快照校验与不可变数据库记录不一致；保留原日志，从完整备份恢复，不应用损坏内容');
    if (j.transaction) {
      const current = this.#current(j); const intent = [...current.recoveryLog].reverse().find(l => l.action.startsWith(j.transaction!.mode + ':intent:'));
      if (intent && intent.action !== j.transaction.mode + ':intent:' + transactionDigest(j.transaction)) fail('CONFLICT', '$.transaction', '事务日志校验失败；停止自动恢复，保留快照与数据库');
    }
    return j;
  }
  #save(j: Journal) { persist(this.#path(j.scope, j.id), JSON.stringify(journalSchema.parse(j))); }
  #project(scope: StorageScope) {
    this.store.revision(scope); if (!scope.projectId) fail('CONFLICT', '$.scope', '请先选择绑定源码的项目');
    const settings = this.projects.settings(scope); const project = this.store.get(scope, { kind: 'project', stableId: scope.projectId });
    if (!project || project.archived || !settings.value || settings.value.removed) fail('CONFLICT', '$.project', '项目未绑定源码、已归档或移除；先在项目控制台处理');
    let actual;
    try { actual = realpathSync(settings.value.root); } catch { throw new StorageError('UNAVAILABLE', '源码目录不可访问；检查磁盘和权限，或在项目控制台重新绑定，保留已有快照'); }
    if (actual !== settings.value.root) fail('CONFLICT', '$.root', '源码根目录已变化；重新绑定'); return settings as { version: number; value: NonNullable<typeof settings.value> };
  }
  #bound(j: Journal) { const settings = this.#project(j.scope); if (settings.value.root !== j.root) fail('CONFLICT', '$.root', '项目源码绑定已变化；保留快照，恢复原绑定后核对'); }
  #current(j: Journal): ChangeSet {
    const record = this.store.get(j.scope, { kind: 'changeset', stableId: j.id });
    if (!record || record.archived || record.entity.ref.kind !== 'changeset') fail('CONFLICT', '$.id', '变更集记录不可用；保留日志并恢复对应数据库'); return record.entity as ChangeSet;
  }
  #advance(change: ChangeSet, status: ChangeSet['status'], action: string, result: 'completed' | 'failed' | 'unknown' = 'completed'): ChangeSet {
    return entitySchemas.changeset.parse({ ...change, ref: { ...change.ref, version: change.ref.version + 1 }, status,
      recoveryLog: [...change.recoveryLog, { sequence: (change.recoveryLog.at(-1)?.sequence ?? 0) + 1, timestamp: new Date().toISOString(), action, result }] });
  }
  #normalize(entity: Entity, before: StoredRecord | null): Entity {
    if (['identity', 'project', 'provider', 'model', 'usage', 'agent', 'changeset'].includes(entity.ref.kind)) fail('UNSUPPORTED_FEATURE', '$.updates', '账户、凭据、运行对象和变更集状态由各自服务管理');
    if (entity.ref.kind === 'memory') {
      checkMemoryContent(entity); const memory = entitySchemas.memory.parse(entity);
      if (memory.category === 'long_term') fail('CONFLICT', '$.category', '长期记忆属于身份范围，项目变更集不能跨范围写入');
      if (memory.objects.some(ref => ref.projectId !== memory.ref.projectId || ref.identityId !== memory.ref.identityId || memory.category === 'page' && ref.kind !== 'page' || memory.category === 'feature' && ref.kind !== 'feature')) fail('CONFLICT', '$.objects', '记忆对象必须匹配当前项目与类别');
      const previous = before?.entity.ref.kind === 'memory' ? entitySchemas.memory.parse(before.entity) : undefined;
      if (previous && previous.category !== memory.category) fail('CONFLICT', '$.category', '记忆类别变更须由记忆中心处理，不能改变既有作用域');
      const meta = previous?.memoryInfo ?? memory.memoryInfo;
      return entitySchema.parse({ ...memory, status: 'candidate', ...(meta ? { memoryInfo: { ...meta, provenance: [...meta.provenance, { operation: 'edit', reason: 'ChangeSet 记忆更新', timestamp: new Date().toISOString() }].slice(-100) } } : {}) });
    }
    if (entity.ref.kind !== 'document') return entity;
    let doc = entity as Document; let parsed;
    try { parsed = JSON.parse(doc.body); } catch { /* A normal text document need not be JSON. */ }
    let oldState; if (before?.entity.ref.kind === 'document') { try { oldState = JSON.parse((before.entity as Document).body); } catch { /* plain document */ } }
    if (parsed?.format === 'everyonecode.design' || oldState?.format === 'everyonecode.design') {
      if (before && !before.archived) new DesignEngine(this.store).read({ identityId: before.entity.ref.identityId, projectId: before.entity.ref.projectId }, before.entity.ref.stableId);
      const state = stateSchema.parse(parsed);
      if (!same({ ...state.design.ref, version: doc.ref.version }, doc.ref) || oldState && state.design.target !== oldState.design.target) fail('CONFLICT', '$.design', '设计身份或平台目标不匹配');
      state.design.ref = doc.ref;
      state.design.sources = state.design.sources.map(s => ({ ...s, location: { ...s.location, confidence: 'stale', reason: 'ChangeSet 更新设计；重新生成或分析映射' } }));
      return entitySchema.parse({ ...doc, status: 'draft', body: JSON.stringify(state) });
    }
    const old = before?.entity.ref.kind === 'document' ? before.entity as Document : undefined;
    if (old && !before!.archived) new DocumentCenter(this.store).read({ identityId: old.ref.identityId, projectId: old.ref.projectId }, old.ref.stableId);
    if (old?.documentInfo && old.documentInfo.contentHash !== bodyHash(old.body)) fail('CONFLICT', '$.documentInfo', '原文档内容与元数据不一致；先恢复兼容历史，不能用变更集静默修复损坏资料');
    if (doc.body.length > 200000) fail('LIMIT_EXCEEDED', '$.body', '普通文档正文超过文档中心的 200000 字符上限');
    // Input cannot manufacture confirmation metadata. Preserve established notes/links.
    const meta = old?.documentInfo ?? doc.documentInfo;
    if (meta) {
      if (meta.format === 'attachment' && old?.body !== doc.body) fail('UNSUPPORTED_FEATURE', '$.body', '不能把未解析附件改为文本；请用文档导入入口');
      doc = entitySchema.parse({ ...doc, status: old?.status === 'confirmed' || meta.confirmation ? 'review_required' : 'draft',
        documentInfo: { ...meta, contentHash: bodyHash(doc.body), anchors: meta.format === 'attachment' ? meta.anchors : reconcileAnchors(doc.body, meta.anchors),
          reviews: old && (old.body !== doc.body || old.name !== doc.name) ? [...new Map([...meta.objects, ...meta.reviews.map(r => r.object)].map(ref => [ref.kind + ':' + ref.stableId, ref])).values()].map(object => ({ object, sourceVersion: old.ref.version, reason: 'ChangeSet 更新上游资料；重新核对关联对象', state: 'needs-review' })) : meta.reviews,
          provenance: [...meta.provenance, { operation: 'edit', reason: 'ChangeSet 资料更新', timestamp: new Date().toISOString() }].slice(-100) } }) as Document;
    } else if (doc.status === 'confirmed') doc = entitySchema.parse({ ...doc, status: 'review_required' }) as Document;
    return doc;
  }
  async plan(scope: StorageScope, input: unknown): Promise<ChangeView> {
    const release = this.projects.acquireSource(scope);
    try {
      const settings = this.#project(scope); this.#assertNoPending(scope);
      const proposal: Mutable<Proposal> = proposalSchema.parse(input); if (!proposal.files.length && !proposal.updates.length) fail('INVALID_VALUE', '$', '变更集至少包含一个文件或资料修改');
      await this.#semanticBaseline(settings.value.root, proposal);
      const initialRevision = this.store.revision(scope); const beforeRecords: (StoredRecord | null)[] = [];
      for (const update of proposal.updates) {
        const entity = update.entity;
        if (entity.ref.identityId !== scope.identityId || entity.ref.projectId !== scope.projectId || entity.ref.version !== update.expectedVersion + 1) fail('CONFLICT', '$.updates', '资料必须属于当前项目并推进一个版本');
        const before = this.store.get(scope, key(entity));
        if ((before?.entity.ref.version ?? 0) !== update.expectedVersion) fail('CONFLICT', '$.updates', '资料版本已变化；重新读取当前版本');
        if (!before && update.archived) fail('CONFLICT', '$.updates', '不能创建已归档资料');
        beforeRecords.push(before); update.entity = this.#normalize(entity, before);
      }
      // Source changes invalidate downstream confirmed documents, including transitive references.
      const changed = new Set(proposal.updates.map(u => objectId(u.entity)));
      for (const update of proposal.updates) if (update.entity.ref.kind === 'document') for (const ref of (update.entity as Document).documentInfo?.objects ?? []) changed.add(`entity:${ref.kind}:${ref.stableId}`);
      let grew = true; const records = this.store.scan(scope);
      while (grew) { grew = false; for (const record of records) if (!changed.has(objectId(record.entity)) && entityReferences(record.entity).some(ref => changed.has(`entity:${ref.kind}:${ref.stableId}`))) {
        changed.add(objectId(record.entity)); grew = true;
        if (record.entity.ref.kind === 'document' && (record.entity as Document).status === 'confirmed') {
          beforeRecords.push(record); proposal.updates.push({ entity: advanceSavedEntity(record.entity, record.entity.ref.version + 1), expectedVersion: record.entity.ref.version });
        }
      } }
      const ids = [...proposal.files.map(f => fileId(f.path)), ...proposal.updates.map(u => objectId(u.entity))];
      if (new Set(ids.map(i => i.toLowerCase())).size !== ids.length) fail('CONFLICT', '$', '变更集包含重复文件或资料');
      for (const dependency of proposal.dependencies) if (!ids.includes(dependency.item) || dependency.requires.some(r => !ids.includes(r) || r === dependency.item)) fail('INVALID_VALUE', '$.dependencies', '依赖必须指向同一变更集中的其他条目');
      // Automatically bind references to future states; historical references remain historical.
      for (const update of proposal.updates) for (const ref of entityReferences(update.entity)) {
        const future = proposal.updates.find(u => same(u.entity.ref, ref));
        if (future && future !== update) proposal.dependencies.push({ item: objectId(update.entity), requires: [objectId(future.entity)] });
      }
      // Invalidated confirmations must travel with the triggering material edit.
      if (proposal.updates.length > inputUpdateCount(input)) for (const id of ids) proposal.dependencies.push({ item: id, requires: ids.filter(other => other !== id) });
      const files = proposal.files.map(f => {
        const before = read(settings.value.root, f.path);
        if (f.operation === 'create' ? before !== null : digest(before) !== f.baseHash) fail('CONFLICT', '$.files.' + f.path, '文件基线哈希已变化或创建目标已存在；保留用户代码');
        const after = f.operation === 'delete' ? null : Buffer.from(f.content!, f.encoding ?? 'utf8').toString('base64');
        if (after && Buffer.from(after, 'base64').length > 700000) fail('LIMIT_EXCEEDED', '$.files', '文件超过 700000 字节');
        return { path: f.path, before, after };
      });
      if (JSON.stringify({ files, beforeRecords, proposal }).length > 12000000) fail('LIMIT_EXCEEDED', '$', '单个快照超过 12 MB；拆分可独立验证的变更集');
      const id = createStableId(); const change = entitySchemas.changeset.parse({ schemaVersion: 1, ref: { ...scope, kind: 'changeset', stableId: id, version: 1 }, name: proposal.name, baseRevision: String(initialRevision), filePatches: proposal.files,
        entityUpdates: proposal.updates.map((u, i) => beforeRecords[i] ? { operation: u.archived ? 'delete' : 'update', before: beforeRecords[i]!.entity.ref, ...(u.archived ? {} : { after: u.entity.ref }) } : { operation: 'create', after: u.entity.ref }),
        impacts: beforeRecords.flatMap(r => r ? [r.entity.ref] : []), validations: [...proposal.validations.map(v => ({ ...v, result: 'not_run', reason: '调用方证据待独立验证：' + v.name })), ...(files.length ? [{ name: 'project-runtime-validation', result: 'not_run', reason: '代码修改后需通过项目控制台运行相应测试/构建；差异审核不代表业务验收' }] : []), { name: 'schema-and-baseline', result: 'passed', evidence: '实际契约校验、文件哈希与资料 CAS 检查' }], externalEffects: proposal.externalEffects, recoveryLog: [], status: 'draft' });
      const j: Journal = { schemaVersion: 1, scope, root: settings.value.root, settingsVersion: settings.version, id, proposal, change, revision: initialRevision + 1, files, beforeRecords, phase: 'draft', selected: ids, message: '差异已保存；选择条目并核对验证与外部影响后应用' };
      j.change.recoveryLog = [{ sequence: 1, timestamp: new Date().toISOString(), action: 'snapshot:' + snapshotDigest(j), result: 'completed' }];
      this.#save(j); this.store.saveBatchAtRevision(scope, [{ entity: j.change, expectedVersion: 0 }], initialRevision);
      return this.view(scope, id);
    } finally { release(); }
  }
  #assertNoPending(scope: StorageScope, except?: string) {
    if (this.store.scan(scope).some(r => r.entity.ref.kind === 'changeset' && r.entity.ref.stableId !== except && pending(r.entity as ChangeSet))) fail('CONFLICT', '$', '当前项目存在未恢复变更集；先读取并恢复，不能继续写源码');
  }
  view(scope: StorageScope, id?: string): ChangeView {
    this.#project(scope); const records = this.store.scan(scope); const catalog = records.filter(r => r.entity.ref.kind === 'changeset').map(r => r.entity as ChangeSet); const objects = records.filter(r => ['document', 'memory', 'feature', 'page', 'element'].includes(r.entity.ref.kind)).map(r => r.entity);
    if (objects.length > 200) fail('LIMIT_EXCEEDED', '$.objects', '资料目录超过 200；请使用服务接口按稳定 ID 提交草案');
    if (catalog.length > 200) fail('LIMIT_EXCEEDED', '$', '变更集目录超过 200；归档已恢复的历史条目');
    if (!id) return viewSchema.parse({ schemaVersion: 1, scope, catalog, objects, automatic: false, checks: [], items: [], dependencies: [], selected: [], phase: 'none', message: catalog.some(pending) ? '存在未完成或阻塞变更集；读取后恢复' : '已读取变更集目录' });
    const j = this.#load(scope, id); const current = this.#current(j);
    return viewSchema.parse({ schemaVersion: 1, scope, catalog, objects, current, automatic: j.automatic ?? false, checks: j.proposal.checks ?? [], phase: j.phase, selected: j.selected, message: j.message, ...(j.snapshot ? { snapshot: j.snapshot } : {}), dependencies: j.proposal.dependencies,
      items: [...j.files.map(f => { const binary = j.proposal.files.find(p => p.path === f.path)?.encoding === 'base64'; const display = (bytes: string | null) => bytes === null ? '' : binary ? `二进制 ${Buffer.from(bytes, 'base64').length} 字节 · SHA256 ${digest(bytes)}` : Buffer.from(bytes, 'base64').toString('utf8'); return { id: fileId(f.path), label: f.path, before: display(f.before), after: display(f.after) }; }), ...j.proposal.updates.map((u, i) => ({ id: objectId(u.entity), label: u.entity.name + ' · ' + u.entity.ref.kind + (u.archived ? ' · 归档' : ''), before: JSON.stringify(j.beforeRecords[i], null, 2), after: JSON.stringify(u, null, 2) }))] });
  }
  async apply(scope: StorageScope, id: string, selected: string[], automatic = false) {
    const j = this.#load(scope, id); this.#bound(j); const change = this.#current(j);
    if (j.phase === 'applied' && change.status === 'applied') return this.view(scope, id); // Idempotent retry after a lost response.
    if (j.phase !== 'draft' || change.ref.version !== 1 || this.store.revision(scope) !== j.revision) fail('CONFLICT', '$.revision', '基线或变更状态已变化；拒绝覆盖，重新生成差异');
    const all = [...j.files.map(f => fileId(f.path)), ...j.proposal.updates.map(u => objectId(u.entity))];
    if (!selected.length || new Set(selected).size !== selected.length || selected.some(id => !all.includes(id))) fail('INVALID_VALUE', '$.selected', '选择至少一个有效且不重复的变更条目');
    for (const dep of j.proposal.dependencies) if (selected.includes(dep.item) && dep.requires.some(id => !selected.includes(id))) fail('CONFLICT', '$.selected', '选择性接受破坏条目依赖；请同时选择前置条目或重新生成并验证');
    if (automatic && (selected.length !== all.length || change.validations.some(v => v.result !== 'passed' && !(v.name === 'project-runtime-validation' && j.proposal.checks?.length)) || change.externalEffects.length || j.proposal.updates.some(u => u.archived) || j.proposal.files.some(f => f.operation === 'delete'))) fail('CONFLICT', '$.automatic', '自动应用只支持完整选择、无删除或外部副作用且验证通过的修改；代码验证命令须先展示并经本次应用授权');
    j.selected = selected;
    j.automatic = automatic;
    if (selected.length !== all.length) { j.change.validations = j.change.validations.map(v => ({ name: v.name, result: 'not_run', reason: '选择范围变化；应用后需重新验证' })); }
    const files = j.files.filter(f => selected.includes(fileId(f.path))); const updates = j.proposal.updates.filter(u => selected.includes(objectId(u.entity)));
    return this.#run(j, 'apply', files, updates);
  }
  async undo(scope: StorageScope, id: string) {
    const j = this.#load(scope, id); this.#bound(j); const current = this.#current(j);
    if (j.phase === 'recovered' && current.status === 'recovered') return this.view(scope, id);
    if (j.phase !== 'applied' || current.status !== 'applied') fail('CONFLICT', '$', '只有已完整应用的变更集可以撤销；中断先恢复');
    const updates: Journal['proposal']['updates'] = [];
    for (const [i, u] of j.proposal.updates.entries()) if (j.selected.includes(objectId(u.entity))) {
      const actual = this.store.get(scope, key(u.entity)); const before = j.beforeRecords[i];
      if (!actual || actual.entity.ref.version !== u.entity.ref.version || !same(actual.entity, u.entity) || actual.archived !== (u.archived ?? before?.archived ?? false)) fail('CONFLICT', '$.updates', '应用后资料已被修改；保留新版本，先核对差异，不能撤销覆盖');
      updates.push({ entity: advanceSavedEntity(before?.entity ?? u.entity, actual.entity.ref.version + 1), expectedVersion: actual.entity.ref.version, archived: before?.archived ?? true });
    }
    return this.#run(j, 'undo', j.files.filter(f => j.selected.includes(fileId(f.path))).map(f => ({ path: f.path, before: f.after, after: f.before })), updates);
  }
  async #run(j: Journal, mode: 'apply' | 'undo', files: Journal['files'], updates: Journal['proposal']['updates']) {
    const release = this.projects.acquireSource(j.scope, true); this.#busy.add(j.id); this.#cancelled.delete(j.id); let started = false;
    try {
      this.#assertNoPending(j.scope, j.id); this.projects.runs.assertIdle(j.scope); this.#bound(j);
      if (mode === 'apply') await this.#semanticBaseline(j.root, j.proposal);
      for (const f of files) if (read(j.root, f.path) !== f.before) fail('CONFLICT', '$.files.' + f.path, '文件基线已变化；拒绝覆盖');
      const current = this.#current(j); const revision = this.store.revision(j.scope);
      if (mode === 'apply' && revision !== j.revision) fail('CONFLICT', '$.revision', '资料基线已变化；重新生成变更集');
      // The database snapshot is useful for manual diagnostics. Undo restores only affected records.
      if (mode === 'apply') j.snapshot = this.store.snapshot(j.scope, 'ChangeSet ' + j.id).id;
      j.transaction = { mode, files, updates, startVersion: current.ref.version + 1, finishVersion: current.ref.version + 2, revision: revision + 1, committed: false };
      const applying = this.#advance(current, mode === 'apply' ? 'applying' : 'recovering', mode + ':intent:' + transactionDigest(j.transaction), 'unknown');
      j.phase = mode === 'apply' ? 'applying' : 'undoing'; j.message = '正在' + (mode === 'apply' ? '应用' : '撤销') + '；文件与数据库由持久日志协调';
      this.#save(j); started = true; // durable intent before any source changes
      this.store.saveBatchAtRevision(j.scope, [{ entity: applying, expectedVersion: current.ref.version }], revision);
      await this.checkpoint('intent');
      for (const [index, f] of files.entries()) {
        if (this.#cancelled.has(j.id)) throw new Cancelled();
        replace(j.root, f.path, f.before, f.after); j.message = `已处理文件 ${index + 1}/${files.length}；数据库尚未提交`; this.#save(j); await this.checkpoint('file:' + index);
      }
      if (mode === 'apply' && j.proposal.checks?.length) {
        const jobId = createStableId(); j.transaction.validationJob = jobId; j.message = '正在执行已审核的项目验证命令；失败会恢复本次变更'; this.#save(j);
        const spec = { schemaVersion: 1, jobId, name: 'ChangeSet 验证 ' + j.id, scope: j.scope, correlation: { requestId: createStableId(), jobId, changeSetId: j.id },
          steps: j.proposal.checks.map(check => ({ ...check, id: createStableId(), cwd: j.root, recovery: 'manual' })) };
        if (!this.projects.runner.policy.roots.includes(j.root)) this.projects.runner.policy.roots.push(j.root);
        const plan = this.projects.runner.prepare(spec); const grant = this.projects.runner.authorize(spec, plan.digest); this.projects.runner.submit(spec, grant);
        await this.projects.runner.settled(jobId); const job = this.projects.runner.store.get(j.scope, jobId)!;
        const passed = job.state === 'completed' && job.steps.every(s => s.state === 'completed' && s.exitCode === 0);
        j.change.validations = j.change.validations.filter(v => v.name !== 'project-runtime-validation');
        j.change.validations.push({ name: 'project-runtime-validation', result: passed ? 'passed' : 'failed', evidence: 'Runtime job ' + jobId + '；读取持久步骤、退出码和事件', ...(passed ? {} : { reason: '真实验证失败、取消或结果未知；查看项目后台任务日志' }) }); this.#save(j);
        if (!passed) { if (this.#cancelled.has(j.id)) throw new Cancelled(); throw new StorageError('CONFLICT', '项目验证未通过；已保存实际任务日志，恢复本次源码与资料后处理失败原因'); }
        // Validation commands may alter files. Those results are never silently accepted.
        for (const f of files) if (read(j.root, f.path) !== f.after) fail('CONFLICT', '$.files.' + f.path, '验证命令改变了已审核源码；保留实际内容并核对，不自动提交');
      }
      if (this.#cancelled.has(j.id)) throw new Cancelled();
      await this.checkpoint('before-commit');
      if (mode === 'apply' && j.proposal.sourceBaseline) {
        const expected = new Map(j.proposal.sourceBaseline.map(f => [f.path, f.hash]));
        for (const f of files) { if (f.after === null) expected.delete(f.path); else expected.set(f.path, digest(f.after)!); }
        const actual = (await scan(j.root, new AbortController().signal, () => {}, p => p.split('/').some(x => /^(?:\.env(?:\..*)?|\.ssh|\.aws|\.codex|\.agents|secrets?|credentials?|.*\.(?:pem|key|p12|pfx))$/i.test(x)))).map(f => ({ path: f.path, hash: sourceHash(f.bytes) }));
        if (actual.length !== expected.size || actual.some(f => expected.get(f.path) !== f.hash)) {
          j.change.validations.push({ name: 'joint-source-integrity', result: 'failed', reason: '联合验证期间源码发生额外变化；保留未审核内容并恢复本次补丁' }); this.#save(j);
          fail('CONFLICT', '$.sourceBaseline', '联合验证期间源码发生额外变化；不将未审核内容记为验收通过');
        }
      }
      if (this.#cancelled.has(j.id)) throw new Cancelled();
      const finished = this.#advance({ ...applying, validations: j.change.validations }, mode === 'apply' ? 'applied' : 'recovered', mode + ':commit');
      this.store.saveBatchAtRevision(j.scope, [...updates, { entity: finished, expectedVersion: applying.ref.version }], j.transaction.revision);
      await this.checkpoint('after-commit');
      j.transaction.committed = true; j.phase = mode === 'apply' ? 'applied' : 'recovered'; j.message = mode === 'apply' ? '已应用，资料与源码一致；验证记录及外部影响仍需核对' : '已撤销；资料内容恢复为新版本，历史与旧确认事实保留'; this.#save(j);
      return this.view(j.scope, j.id);
    } catch (error) {
      if (started && j.transaction) { try { await this.#recover(j); } catch { j.phase = 'blocked'; j.message = '应用/恢复受阻；保留日志、快照及用户修改，核对文件和资料后再恢复'; this.#save(j); } }
      throw error;
    } finally { this.#busy.delete(j.id); this.#cancelled.delete(j.id); release(); }
  }
  async #recover(j: Journal) {
    this.#bound(j); const tx = j.transaction; if (!tx) fail('CONFLICT', '$', '没有未完成的文件事务'); const change = this.#current(j);
    const finalStatus = tx.mode === 'apply' ? 'applied' : 'recovered';
    if (tx.validationJob) { const job = this.projects.runner.store.get(j.scope, tx.validationJob); if (job?.state === 'running' || job?.state === 'queued' || job?.resumeAfter && Date.parse(job.resumeAfter) > Date.now()) throw new StorageError('UNAVAILABLE', '验证进程尚在运行或等待旧进程退出；先取消任务并等进程结束，再恢复文件'); }
    if (change.ref.version === tx.finishVersion && change.recoveryLog.at(-1)?.action === tx.mode + ':rollback') {
      for (const f of tx.files) if (read(j.root, f.path) !== f.before) fail('CONFLICT', '$.files.' + f.path, '回滚已提交但文件又改变；保留用户修改');
      j.phase = tx.mode === 'apply' ? 'recovered' : 'applied'; j.message = '已核对持久回滚标记；没有重复恢复资料'; delete j.transaction; this.#save(j); return;
    }
    const committed = change.ref.version === tx.finishVersion && change.status === finalStatus && change.recoveryLog.at(-1)?.action === tx.mode + ':commit';
    if (committed) {
      for (const f of tx.files) if (read(j.root, f.path) !== f.after) fail('CONFLICT', '$.files.' + f.path, '数据库已提交但文件已改变；不覆盖用户新内容，需人工核对');
      j.phase = tx.mode === 'apply' ? 'applied' : 'recovered'; tx.committed = true; j.message = '已核对 SQLite 原子提交标记；没有重复执行文件或资料写入'; this.#save(j); return;
    }
    if (change.ref.version !== tx.startVersion && !(change.ref.version === tx.startVersion - 1 && change.status === (tx.mode === 'apply' ? 'draft' : 'applied'))) fail('CONFLICT', '$', '变更集状态被其他写入改变；保留原日志，人工核对');
    // Preflight ALL touched files before reverting any of them. A third state blocks recovery.
    for (const f of tx.files) { const actual = read(j.root, f.path); if (actual !== f.before && actual !== f.after) fail('CONFLICT', '$.files.' + f.path, '中断后文件有第三方修改；保留新内容，先核对后恢复'); }
    for (const f of [...tx.files].reverse()) { const actual = read(j.root, f.path); if (actual !== f.before) replace(j.root, f.path, actual, f.before); }
    const restored = this.#advance({ ...change, validations: j.change.validations }, tx.mode === 'apply' ? 'recovered' : 'applied', tx.mode + ':rollback');
    this.store.save(j.scope, { entity: restored, expectedVersion: change.ref.version });
    j.phase = tx.mode === 'apply' ? 'recovered' : 'applied'; j.message = '未提交操作已恢复到开始前的源码与资料；没有覆盖其他资料修改'; delete j.transaction; this.#save(j);
  }
  async recover(scope: StorageScope, id: string) {
    if (this.#busy.has(id)) fail('CONFLICT', '$', '操作进行中；先取消或等待持久结果');
    const j = this.#load(scope, id); if (!j.transaction) return this.view(scope, id); const release = this.projects.acquireSource(scope, true);
    try { await this.#recover(j); return this.view(scope, id); }
    catch (error) { j.phase = 'blocked'; j.message = '恢复冲突；文件、数据库和日志完整保留。核对第三方修改后再恢复'; this.#save(j); throw error; }
    finally { release(); }
  }
  async execute(input: unknown, scope: StorageScope) {
    const command = commandSchema.parse(input);
    try {
      if (command.name !== 'changes.execute' || command.identityId !== scope.identityId || command.projectId !== scope.projectId) fail('CONFLICT', '$.scope', '变更集必须匹配当前窗口身份与项目');
      const request = requestSchema.parse(command.payload); let value;
      switch (request.action) {
        case 'list': value = this.view(scope); break;
        case 'read': value = this.view(scope, request.id); break;
        case 'read-file': { const settings = this.#project(scope); const bytes = read(settings.value.root, request.path); let content = ''; if (bytes !== null) { try { content = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.from(bytes, 'base64')); if (content.includes('\0')) throw new Error(); } catch { fail('UNSUPPORTED_FEATURE', '$.path', '桌面编辑器仅支持 UTF-8 文本；二进制字节仍由恢复快照保留'); } } value = viewSchema.parse({ ...this.view(scope), file: { path: request.path, content, ...(bytes === null ? {} : { baseHash: digest(bytes) }) } }); break; }
        case 'plan': value = await this.plan(scope, request.proposal); break;
        case 'apply': value = await this.apply(scope, request.id, request.selected, request.automatic); break;
        case 'undo': value = await this.undo(scope, request.id); break;
        case 'recover': value = await this.recover(scope, request.id); break;
        case 'cancel': { const j = this.#load(scope, request.id); this.#cancelled.add(request.id); if (this.#busy.has(request.id) && j.transaction?.validationJob) this.projects.runner.cancel(scope, j.transaction.validationJob); value = this.view(scope, request.id); break; }
      }
      return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: true, value });
    } catch (error) { return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: error instanceof Cancelled ? { code: 'CANCELLED', message: '已取消变更集；读取日志核对恢复结果', retryable: false } : storageError(error) }); }
  }
}
function inputUpdateCount(input: unknown) { return proposalSchema.parse(input).updates.length; }
class Cancelled extends Error {}
