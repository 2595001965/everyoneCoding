import { dirname, resolve } from 'node:path';
import { commandSchema, commandResultSchema, entitySchema, entitySchemas, fail, type Entity, type EntityOf } from '@everyonecode/contracts';
import { createStableId, entityReferences } from '@everyonecode/domain';
import { type StorageScope } from '@everyonecode/storage/protocol';
import { storageError } from '@everyonecode/storage/service';
import { ProjectService } from '@everyonecode/projects';
import { ChangeSetService, proposalSchema, type Proposal } from '@everyonecode/changesets';
import { digest, hash, read } from '@everyonecode/changesets/files';
import { scan } from '@everyonecode/project-adapters/react';
import { analyzeTypescript, analyzeDartApi, typescriptImports, safeUrl, type Analysis } from '@everyonecode/api-index';
import { stateSchema as planSchema } from '@everyonecode/planner/protocol';
import { concurrentConflicts, memoryIdentity, componentClaims, type ResourceClaim } from '@everyonecode/consistency/merge';
import { projectCall, usageView } from '@everyonecode/usage';
import { WorkspaceService, allowedMaterial } from '../workspace.js';
import { entrySchema, type Entry } from '../protocol.js';
import { recordSchema, requestSchema, viewSchema, type MergeRecord, type MergeView } from './protocol.js';
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const key = (e: Entity) => 'entity:' + e.ref.kind + ':' + e.ref.stableId;
const checksum = (v: unknown) => hash(JSON.stringify(v));
const secret = (p: string) => p.split('/').some(p => /^(?:\.env(?:\..*)?|\.ssh|\.aws|\.codex|\.agents|secrets?|credentials?|.*\.(?:pem|key|p12|pfx))$/i.test(p));
const textBytes = (v: string | null) => v === null ? '' : new TextDecoder('utf-8', { fatal: true }).decode(Buffer.from(v, 'base64'));
const rawBody = (e: Entity) => { if (!('body' in e)) return; try { return JSON.parse(e.body) as { format?: string }; } catch { return; } };
type Product = Awaited<ReturnType<ChangeSetService['product']>>;
type Collected = { entry: Entry; product: Product };
export class AgentMergeService {
  #busy = new Set<string>();
  constructor(readonly workspaces: WorkspaceService, readonly changes: ChangeSetService) {}
  get projects() { return this.changes.projects; }
  get store() { return this.changes.store; }
  #read(scope: StorageScope, id: string) {
    const r = this.store.get(scope, { kind: 'document', stableId: id });
    if (!r || r.archived || r.entity.ref.kind !== 'document') fail('CONFLICT', '$.id', '合并记录不可用；保留隔离成果并读取原项目');
    const document = entitySchemas.document.parse(r.entity), record = recordSchema.parse(JSON.parse(document.body));
    if (record.id !== id || this.projects.settings(scope).value?.root !== record.root) fail('CONFLICT', '$.root', '合并记录的项目目录绑定变化；不覆盖源码');
    return { document, record };
  }
  #save(scope: StorageScope, record: MergeRecord, version = 0) {
    const body = JSON.stringify(recordSchema.parse(record)); if (body.length > 190000) fail('LIMIT_EXCEEDED', '$.record', '合并审核超过190000字符；拆分可独立验证的产物');
    this.store.save(scope, { entity: entitySchema.parse({ schemaVersion: 1, ref: { ...scope, kind: 'document', stableId: record.id, version: version + 1 }, name: ('Agent 联合合并 · ' + record.name).slice(0, 200), documentType: 'other', body, status: 'draft' }), expectedVersion: version });
  }
  #guards(scope: StorageScope) {
    return this.store.scan(scope).filter(r => !['identity', 'project', 'provider', 'model', 'usage', 'agent', 'changeset', 'task'].includes(r.entity.ref.kind) && !['everyonecode.agent-merge', 'everyonecode.git-isolation'].includes(rawBody(r.entity)?.format ?? ''))
      .map(r => ({ ref: r.entity.ref, hash: checksum(r.entity), archived: r.archived }));
  }
  async #files(root: string) { return scan(root, new AbortController().signal, () => {}, secret); }
  async #guard(scope: StorageScope, record: MergeRecord) {
    const files = await this.#files(record.root);
    if (!same(files.map(f => ({ path: f.path, hash: hash(f.bytes) })), record.manifest) || !same(this.#guards(scope), record.guards)) fail('CONFLICT', '$.baseline', '主项目源码或资料已有后续修改；保留用户更改和所有Agent产物，重新分析');
    return files;
  }
  async #collect(scope: StorageScope, selections: { assignmentId: string; changeSetId: string }[], entries: Entry[], validate = false): Promise<Collected[]> {
    if (!selections.length || new Set(selections.map(p => p.assignmentId)).size !== selections.length) fail('CONFLICT', '$.products', '选择1至10个不同Agent的已应用产物；同一Agent的连续变更先在隔离区合成');
    const out: Collected[] = [];
    for (const s of selections) {
      const e = entries.find(e => e.assignment.id === s.assignmentId && same(e.assignment.scope, scope));
      if (!e || !e.workspace || !e.session || !['completed', 'failed', 'cancelled'].includes(e.state) || !e.products?.some(p => p.changeSetId === s.changeSetId && p.phase === 'applied') || !e.session.tools.some(t => t.call.name === 'draft_changes' && t.state === 'completed' && JSON.parse(t.result!).changeSetId === s.changeSetId)) fail('CONFLICT', '$.product', '产物必须来自当前项目已停止Agent的实际工具/已应用变更集；未知或仍运行的任务先核对');
      const w = validate ? await this.workspaces.validate(e.workspace) : await this.workspaces.checked(e.workspace);
      const fork = new ProjectService(w.database, this.projects.runner);
      try {
        if (fork.settings(scope).value?.root !== w.root) fail('CONFLICT', '$.fork', '隔离库目录绑定变化');
        const service = new ChangeSetService(fork, resolve(dirname(w.database), 'changesets')), product = service.product(scope, s.changeSetId);
        if (product.checks.length || product.externalEffects.length || product.files.some(f => !w.files.includes(f.path)) || product.updates.some(u => !allowedMaterial(w, u.update))) fail('CONFLICT', '$.scope', '隔离产物超出计划/含命令或副作用；不扩大合并授权');
        out.push({ entry: e, product });
      } finally { fork.local.close(); }
    }
    return out;
  }
  #ordered(scope: StorageScope, products: Collected[]) {
    const visited = new Set<string>(), visiting = new Set<string>(), order: string[] = [];
    const visit = (p: Collected) => {
      const id = p.entry.assignment.id; if (visited.has(id)) return; if (visiting.has(id)) fail('CONFLICT', '$.dependencies', '计划依赖存在循环'); visiting.add(id);
      const plan = this.store.get(scope, { kind: 'document', stableId: p.entry.assignment.planId });
      if (!plan || plan.entity.ref.kind !== 'document' || !('body' in plan.entity)) fail('CONFLICT', '$.plan', '原计划记录缺失');
      const state = planSchema.parse(JSON.parse(plan.entity.body)), task = state.tasks.find(t => t.spec.id === p.entry.assignment.taskId);
      if (!task || !state.approved || plan.entity.ref.version !== p.entry.workspace!.planVersion) fail('CONFLICT', '$.plan', '原计划已修改或未审核；保留产物，重新分配');
      for (const dep of task.spec.dependencies) { const parent = products.find(q => q.entry.assignment.planId === p.entry.assignment.planId && q.entry.assignment.taskId === dep); if (parent) visit(parent); else { const r = state.tasks.find(t => t.spec.id === dep); if (!r || !r.spec.acceptance.every(a => r.proofs.some(proof => proof.criterionId === a.id && proof.result === 'passed'))) fail('CONFLICT', '$.dependencies', '缺少前置合并产物或实际验收证据'); } }
      visiting.delete(id); visited.add(id); order.push(id);
    }; products.forEach(visit); return order;
  }
  async analyze(scope: StorageScope, name: string, selections: { assignmentId: string; changeSetId: string }[], entries: Entry[]) {
    if (this.store.scan(scope).filter(r => { const body = rawBody(r.entity) as { format?: string; id?: string } | undefined; return body?.format === 'everyonecode.agent-merge' && body.id === r.entity.ref.stableId; }).length >= 100) fail('LIMIT_EXCEEDED', '$.catalog', '合并审核已达100项；保留历史，整理项目后继续');
    const revision = this.store.revision(scope), products = await this.#collect(scope, selections, entries, true), root = products[0]!.entry.workspace!.original;
    const raw = await this.#files(root), manifest = raw.map(f => ({ path: f.path, hash: hash(f.bytes) })), claims: ResourceClaim[] = [];
    const contents = new Map(raw.filter(f => /\.(?:[cm]?[jt]sx?|dart)$/.test(f.path)).map(f => [f.path, textBytes(f.bytes.toString('base64'))]));
    const analyze = async (files: Map<string, string>, touched: Set<string>) => {
      const result = analyzeTypescript([...files].filter(([path]) => !path.endsWith('.dart')).map(([path, content]) => ({ path, content })));
      for (const [path, content] of files) if (path.endsWith('.dart') && touched.has(path)) result.set(path, await analyzeDartApi(path, content)); return result;
    };
    for (const { entry: e, product: p } of products) {
      if (!same(e.workspace!.manifest.map(f => ({ path: f.path, hash: f.sha256 })), manifest)) fail('CONFLICT', '$.baseline', '各Agent的冻结源码不是当前同一基线；不覆盖已有主项目修改');
      const owner = e.assignment.id, touched = new Set(p.files.map(f => f.path)), variant = new Map(contents);
      for (const f of p.files) {
        if (read(root, f.path) !== f.before) fail('CONFLICT', '$.files', '产物原文件与主项目字节不一致');
        if (/\.(?:[cm]?[jt]sx?|dart)$/.test(f.path)) { if (f.after === null) variant.delete(f.path); else variant.set(f.path, textBytes(f.after)); }
        claims.push({ key: 'file:' + f.path.toLowerCase(), kind: 'file', owner, evidence: f.path + ' · 实际文件补丁' });
      }
      for (const u of p.updates) {
        const main = this.store.get(scope, { kind: u.update.entity.ref.kind, stableId: u.update.entity.ref.stableId });
        if (!same(main?.entity ?? null, u.before?.entity ?? null) || (main?.archived ?? false) !== (u.before?.archived ?? false)) fail('CONFLICT', '$.materials', '产物的原资料版本与主项目不一致；不后写覆盖');
        claims.push({ key: key(u.update.entity), kind: 'entity', owner, evidence: u.update.entity.name + ' · CAS ' + u.update.expectedVersion });
        const identity = memoryIdentity(u.update.entity); if (identity && !u.before) claims.push({ key: 'duplicate-memory:' + identity, kind: 'duplicate-memory', owner, evidence: u.update.entity.ref.stableId + ' · 相同作用域/对象/规范正文' });
      }
      for (const ref of e.workspace!.objects.filter(o => ['element', 'interface'].includes(o.kind))) claims.push({ key: 'shared:' + ref.kind + ':' + ref.stableId, kind: 'shared', owner, evidence: '计划冻结的共同对象 ' + ref.kind + ':' + ref.stableId });
      claims.push(...componentClaims(this.store.scan(scope).map(r => r.entity), e.workspace!.objects.map(o => o.stableId), touched, new Map(manifest.map(f => [f.path, f.hash])), owner));
      for (const sources of [contents, variant]) {
        const tsFiles = [...sources].filter(([path]) => !path.endsWith('.dart')).map(([path, content]) => ({ path, content })), imports = typescriptImports(tsFiles), impacted = new Set(touched);
        let changed = true; while (changed) { changed = false; for (const [path, deps] of imports) if (!impacted.has(path) && deps.some(d => impacted.has(d))) { impacted.add(path); changed = true; } }
        const shared = new Set<string>(); const visit = (path: string) => { if (shared.has(path)) return; shared.add(path); for (const d of imports.get(path) ?? []) visit(d); }; touched.forEach(visit);
        for (const path of shared) claims.push({ key: 'shared:module:' + path, kind: 'shared', owner, evidence: '实际TS import/export AST依赖（保守影响范围） ' + path });
        for (const [path, analysis] of await analyze(sources, touched)) this.#apiClaims(claims, owner, path, analysis, touched, impacted);
      }
    }
    // New memories can collide with current material even when their UUIDs differ.
    const createdKeys = new Set(claims.filter(c => c.kind === 'duplicate-memory').map(c => c.key));
    for (const r of this.store.scan(scope)) { const identity = !r.archived && memoryIdentity(r.entity); if (identity && createdKeys.has('duplicate-memory:' + identity)) claims.push({ key: 'duplicate-memory:' + identity, kind: 'duplicate-memory', owner: 'main', evidence: '当前记忆 ' + r.entity.ref.stableId }); }
    const id = createStableId(), record = recordSchema.parse({ format: 'everyonecode.agent-merge', schemaVersion: 1, id, attempt: createStableId(), resultId: createStableId(), name, root,
      products: products.map(({ entry: e, product }, i) => ({ selection: selections[i]!, hash: checksum(product), taskId: e.assignment.taskId, agentId: e.session!.agentId, planId: e.assignment.planId })), order: this.#ordered(scope, products), manifest, guards: this.#guards(scope), conflicts: concurrentConflicts(claims), resolutions: [], checks: [], state: 'reviewing' });
    if (this.store.revision(scope) !== revision || !same((await this.#files(root)).map(f => ({ path: f.path, hash: hash(f.bytes) })), manifest)) fail('CONFLICT', '$.baseline', '分析期间资料或源码变化；保留成果，重读基线');
    this.#save(scope, record); return this.view(scope, entries, id);
  }
  #apiClaims(claims: ResourceClaim[], owner: string, path: string, a: Analysis, touched: Set<string>, impacted: Set<string>) {
    for (const r of a.routes) if (impacted.has(path) || r.dependencies.some(d => touched.has(d.source.path))) claims.push({ key: 'interface:' + r.method + ':' + r.route.replace(/:[^/]+/g, ':param'), kind: 'interface', owner, evidence: r.source.path + ' · 路由/TS符号或保守模块依赖 ' + r.method + ' ' + r.route });
    if (!touched.has(path)) return;
    for (const c of a.calls) { const url = safeUrl(c.url); if (c.kind === 'static' && c.method !== 'UNKNOWN' && url) { let route = url; try { route = new URL(url, 'http://relative.invalid').pathname; } catch { /* unknown remains explicit */ } claims.push({ key: 'interface:' + c.method + ':' + route.replace(/:[^/]+/g, ':param'), kind: 'interface', owner, evidence: path + ' · AST调用 ' + c.method + ' ' + url }); }
      else claims.push({ key: 'unknown:' + owner + ':' + path, kind: 'unknown', owner, evidence: path + ' · 动态/不支持的接口，不能证明互不影响' }); }
    if (a.diagnostics.length) claims.push({ key: 'unknown:' + owner + ':' + path, kind: 'unknown', owner, evidence: a.diagnostics.join('\n').slice(0, 8000) });
  }
  #change(scope: StorageScope, record: MergeRecord) {
    const catalog = this.changes.view(scope).catalog;
    const matches = catalog.filter(c => c.name === 'Agent 联合合并 · ' + record.id).flatMap(c => {
      const view = this.changes.view(scope, c.ref.stableId), item = view.items.find(i => i.id === 'entity:document:' + record.resultId);
      if (!item) return []; const update = JSON.parse(item.after) as { entity: EntityOf<'document'> };
      return recordSchema.parse(JSON.parse(update.entity.body)).attempt === record.attempt ? [view] : [];
    });
    if (matches.length > 1) fail('CONFLICT', '$.changeSet', '同一审核轮次有重复变更集；保留全部快照，不能猜测应用'); return matches[0];
  }
  async #products(scope: StorageScope, record: MergeRecord, entries: Entry[]) { const products = await this.#collect(scope, record.products.map(p => p.selection), entries); if (products.some((p, i) => checksum(p.product) !== record.products[i]!.hash)) fail('CONFLICT', '$.products', '隔离产物在审核后改变；重新分析，不使用新内容替代已审核快照'); return products; }
  async plan(scope: StorageScope, id: string, expectedVersion: number, entries: Entry[]) {
    const { record, document } = this.#read(scope, id); if (document.ref.version !== expectedVersion || record.state !== 'reviewing') fail('CONFLICT', '$.version', '审核版本变化；重新读取');
    if (this.#change(scope, record)) fail('CONFLICT', '$.changeSet', '该轮已计划；读取原变更集，修订时保存新审核轮次');
    if (!record.checks.length || record.conflicts.some(c => !record.resolutions.some(r => r.key === c.key))) fail('CONFLICT', '$.review', '冲突必须逐项解决，且至少提供一个真实联合行为/回归命令；单任务通过不能替代');
    await this.#guard(scope, record); const products = await this.#products(scope, record, entries);
    const files = new Map<string, Product['files']>(), updates = new Map<string, { owner: string; value: Product['updates'][number] }[]>();
    for (const owner of record.order) { const p = products.find(p => p.entry.assignment.id === owner)!; for (const f of p.product.files) { const k = 'file:' + f.path.toLowerCase(), list = files.get(k) ?? []; list.push(f); files.set(k, list); } for (const u of p.product.updates) { const k = key(u.update.entity), list = updates.get(k) ?? []; list.push({ owner, value: u }); updates.set(k, list); } }
    const chosenFiles: Proposal['files'][number][] = [], chosenUpdates: Proposal['updates'][number][] = [], dropped = new Set<string>();
    for (const [k, options] of files) {
      const resolution = record.resolutions.find(r => r.key === k); if (resolution?.choice === 'keep-main') continue;
      const path = options[0]!.path, chosen = resolution?.choice === 'agent' ? products.find(p => p.entry.assignment.id === resolution.assignmentId)?.product.files.find(f => f.path.toLowerCase() === path.toLowerCase()) : options[0];
      if (!chosen) fail('CONFLICT', '$.resolution', '文件选用方不属于此冲突');
      const after = resolution?.choice === 'manual' ? resolution.content === undefined ? fail('MISSING_FIELD', '$.content', '人工合并须提供完整UTF-8正文或null删除') : resolution.content === null ? null : Buffer.from(resolution.content).toString('base64') : chosen.after;
      if (after === chosen.before) continue;
      chosenFiles.push({ path, operation: chosen.before === null ? 'create' : after === null ? 'delete' : 'update', ...(chosen.before !== null ? { baseHash: digest(chosen.before)! } : {}), ...(after !== null ? { content: textBytes(after) } : {}) });
    }
    for (const [k, options] of updates) {
      const resolution = record.resolutions.find(r => r.key === k), sample = options[0]!.value.update;
      if (resolution?.choice === 'keep-main') { if (!sample.expectedVersion) dropped.add(k); continue; }
      const chosen = resolution?.choice === 'agent' ? options.find(o => o.owner === resolution.assignmentId)?.value.update : sample;
      if (!chosen) fail('CONFLICT', '$.resolution', '资料选用方不属于此冲突');
      const value = resolution?.choice === 'manual' ? { ...chosen, entity: entitySchema.parse(resolution.entity), archived: resolution.archived ?? false } : chosen;
      if (key(value.entity) !== k || value.entity.ref.version !== value.expectedVersion + 1 || value.entity.ref.identityId !== scope.identityId || value.entity.ref.projectId !== scope.projectId) fail('CONFLICT', '$.entity', '人工结果必须保持同一对象身份/范围并推进一版');
      const duplicate = record.conflicts.find(c => c.kind === 'duplicate-memory' && c.key === 'duplicate-memory:' + memoryIdentity(value.entity)), dedup = duplicate && record.resolutions.find(r => r.key === duplicate.key);
      if (dedup && (dedup.choice === 'keep-main' || dedup.choice === 'agent' && !options.some(o => o.owner === dedup.assignmentId))) { dropped.add(k); continue; }
      chosenUpdates.push(value);
    }
    if (chosenUpdates.some(u => entityReferences(u.entity).some(r => dropped.has('entity:' + r.kind + ':' + r.stableId)))) fail('CONFLICT', '$.references', '去重/舍弃资料仍有产物引用；先人工修订相关引用，不能生成悬空对象');
    if (!chosenFiles.length && !chosenUpdates.length) fail('CONFLICT', '$.selection', '所有产物均保留主版本；没有可合并内容');
    const finalRecord = recordSchema.parse({ ...record, state: 'verified' });
    chosenUpdates.push({ expectedVersion: 0, entity: entitySchema.parse({ ...document, ref: { ...document.ref, stableId: record.resultId, version: 1 }, name: ('Agent 联合验证结果 · ' + record.name).slice(0, 200), body: JSON.stringify(finalRecord) }) });
    const ids = [...chosenFiles.map(f => 'file:' + f.path), ...chosenUpdates.map(u => key(u.entity))];
    await this.#guard(scope, record);
    const proposal = proposalSchema.parse({ schemaVersion: 1, name: 'Agent 联合合并 · ' + id, files: chosenFiles, updates: chosenUpdates, sourceBaseline: record.manifest, checks: record.checks, dependencies: ids.map(item => ({ item, requires: ids.filter(i => i !== item) })), validations: [], externalEffects: [] });
    await this.changes.plan(scope, proposal); return this.view(scope, entries, id);
  }
  async view(scope: StorageScope, entries: Entry[], id?: string): Promise<MergeView> {
    const catalog = this.store.scan(scope).flatMap(r => { const raw = rawBody(r.entity) as { format?: string; id?: string } | undefined; return !r.archived && raw?.format === 'everyonecode.agent-merge' && raw.id === r.entity.ref.stableId ? [{ id: r.entity.ref.stableId, name: r.entity.name, version: r.entity.ref.version }] : []; });
    const local = entries.filter(e => same(e.assignment.scope, scope)), candidates = local.flatMap(e => e.products?.filter(p => p.phase === 'applied').map(p => ({ selection: { assignmentId: e.assignment.id, changeSetId: p.changeSetId }, name: e.assignment.name, agentId: e.session!.agentId, taskId: e.assignment.taskId })) ?? []);
    const current = id ? this.#read(scope, id) : undefined, change = current && this.#change(scope, current.record);
    let state: MergeView['state'] = current ? 'reviewing' : 'none', message = '选择当前项目已应用的隔离产物；逐项审核冲突并运行联合验证';
    if (change) { state = change.phase === 'applied' ? 'verified' : change.phase === 'applying' ? 'applying' : change.phase === 'blocked' ? 'blocked' : change.phase === 'recovered' ? change.current!.validations.some(v => v.result === 'failed') ? 'needs-repair' : 'recovered' : 'ready'; message = change.message; }
    if (state === 'verified') message = '已合并并通过所列联合命令；核对命令覆盖范围，三端原生及完整项目验收仍分别执行';
    if (state === 'verified' && current && change) {
      try {
        this.changes.product(scope, change.current!.ref.stableId);
        const expected = new Map(current.record.manifest.map(f => [f.path, f.hash]));
        for (const f of change.current!.filePatches) { if (f.operation === 'delete') expected.delete(f.path); else expected.set(f.path, hash(Buffer.from(f.content!, f.encoding ?? 'utf8'))); }
        const files = await this.#files(current.record.root);
        if (files.length !== expected.size || files.some(f => expected.get(f.path) !== hash(f.bytes))) throw new Error('源码已变化');
      } catch { state = 'needs-repair'; message = '合并后源码或资料已有后续更改，联合验证已过期；保留当前内容，重新分析/验证，不能自动覆盖'; }
    }
    if (state === 'needs-repair' && change?.phase === 'recovered') message = '联合验证失败，项目待修复；本次主项目变更已回滚，所有隔离成果保留。修订审核轮次后重新计划';
    const items: MergeView['items'][number][] = [];
    if (current && !change) { try { for (const { entry, product } of await this.#products(scope, current.record, entries)) { for (const f of product.files) items.push({ key: 'file:' + f.path.toLowerCase(), owner: entry.assignment.id, before: textBytes(f.before), after: textBytes(f.after) }); for (const u of product.updates) items.push({ key: key(u.update.entity), owner: entry.assignment.id, before: JSON.stringify(u.before?.entity ?? null, null, 2), after: JSON.stringify(u.update.entity, null, 2) }); } } catch (error) { state = 'blocked'; message = String(error).slice(0, 2000); } }
    const records = (current ? local.filter(e => current.record.products.some(p => p.selection.assignmentId === e.assignment.id)) : local).flatMap(e => e.session?.calls.flatMap(c => projectCall(c, c.model.endpointType)) ?? []);
    return viewSchema.parse({ schemaVersion: 1, scope, catalog, candidates, items, ...(current ? { current: { version: current.document.ref.version, record: current.record } } : {}), ...(change ? { change } : {}), usage: usageView(scope, records), state, message });
  }
  async execute(input: unknown, scope: StorageScope, inputEntries: unknown[]) {
    const command = commandSchema.parse(input); let operation: string | undefined;
    try {
      if (command.name !== 'agentmerge.execute' || command.identityId !== scope.identityId || command.projectId !== scope.projectId || !scope.projectId) fail('CONFLICT', '$.scope', '合并命令必须属于当前窗口身份/项目');
      const r = requestSchema.parse(command.payload), entries = inputEntries.map(e => entrySchema.parse(e) as Entry);
      if (r.action !== 'read' && r.action !== 'cancel') { const key = JSON.stringify(scope); if (this.#busy.has(key)) fail('CONFLICT', '$.busy', '已有合并操作；读取持久结果，不重复应用'); operation = key; this.#busy.add(operation); }
      let value;
      if (r.action === 'read') value = await this.view(scope, entries, r.id);
      else if (r.action === 'analyze') value = await this.analyze(scope, r.name, r.products, entries);
      else if (r.action === 'resolve') {
        const { document, record } = this.#read(scope, r.id); if (document.ref.version !== r.expectedVersion || record.state !== 'reviewing') fail('CONFLICT', '$.version', '审核版本变化；重读后再提交');
        const previous = this.#change(scope, record); if (previous && ['applying', 'applied', 'undoing', 'blocked'].includes(previous.phase)) fail('CONFLICT', '$.state', '先完成或恢复当前事务，不能并行修订');
        if (new Set(r.resolutions.map(x => x.key)).size !== r.resolutions.length || r.resolutions.some(x => !record.conflicts.some(c => c.key === x.key) || !x.reason.trim())) fail('CONFLICT', '$.resolutions', '冲突决策必须唯一并有说明，不能添加不存在的冲突');
        for (const resolution of r.resolutions) { const conflict = record.conflicts.find(c => c.key === resolution.key)!;
          if (['interface', 'shared', 'unknown'].includes(conflict.kind) ? resolution.choice !== 'reviewed' : conflict.kind === 'duplicate-memory' ? !['agent', 'keep-main'].includes(resolution.choice) : resolution.choice === 'reviewed') fail('CONFLICT', '$.resolution', '语义冲突须明确复核；文件/资料须选用或人工合成；记忆去重只保留一方');
          if (resolution.choice === 'agent' && (!resolution.assignmentId || !conflict.owners.includes(resolution.assignmentId))) fail('CONFLICT', '$.resolution', '选用方不在此冲突中');
          if (conflict.kind === 'duplicate-memory' && resolution.choice === 'keep-main' && !conflict.owners.includes('main')) fail('CONFLICT', '$.resolution', '此重复记忆没有主版本；请选择唯一Agent保留');
        }
        await this.#guard(scope, record); await this.#products(scope, record, entries);
        this.#save(scope, recordSchema.parse({ ...record, attempt: createStableId(), resultId: createStableId(), resolutions: r.resolutions, checks: r.checks }), document.ref.version); value = await this.view(scope, entries, r.id);
      } else if (r.action === 'plan') value = await this.plan(scope, r.id, r.expectedVersion, entries);
      else {
        const { record } = this.#read(scope, r.id), change = this.#change(scope, record); if (!change) fail('CONFLICT', '$.changeSet', '先保存解决方案并生成联合ChangeSet');
        if (r.action === 'apply' && change.phase === 'draft') { await this.#guard(scope, record); await this.#products(scope, record, entries); }
        const payload = r.action === 'apply' ? { action: 'apply', id: change.current!.ref.stableId, selected: change.items.map(i => i.id), automatic: false } : { action: r.action, id: change.current!.ref.stableId };
        const result = await this.changes.execute({ ...command, name: 'changes.execute', payload }, scope); if (!result.ok) return result;
        value = await this.view(scope, entries, r.id);
      }
      return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: true, value });
    } catch (error) { return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: storageError(error) }); }
    finally { if (operation) this.#busy.delete(operation); }
  }
}
