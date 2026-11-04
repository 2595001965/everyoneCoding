import { existsSync, readFileSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { entitySchema, fail, type Entity, type EntityOf, type SourceLocation } from '@everyonecode/contracts';
import { createStableId } from '@everyonecode/domain';
import type { StorageScope } from '@everyonecode/storage/protocol';
import { ChangeSetService } from '@everyonecode/changesets';
import { reconcileAnchors } from '@everyonecode/documents';
import { digest, persist, read, target as checkedTarget } from '@everyonecode/changesets/files';
import { analyze, scan, reportSchema } from '@everyonecode/project-adapters/react';
import { gitFailure } from '../failure.js';
import { suggestMerge, type GitAI } from '../ai.js';
import { checksSchema, conflictSchema, draftSchema, conflictViewSchema, isolationSchema, baselineSchema, type Conflict, type ConflictDraft } from './protocol.js';
type Exec = (argv: string[], allowed?: number[], probe?: boolean) => Promise<{ stdout: string; code: number | undefined }>;
const hash = (v: string) => createHash('sha256').update(v).digest('hex');
const format = 'everyonecode.git-conflict';
const utf8 = (bytes: Buffer) => { try { return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); } catch { fail('INVALID_VALUE', '$.content', '冲突必须为 UTF-8；原文件与索引保留'); } };
export class ConflictService {
  constructor(readonly changes: ChangeSetService, readonly directory: string) {}
  get store() { return this.changes.store; }
  #path(scope: StorageScope, id: string) { return resolve(this.directory, scope.identityId, scope.projectId!, id + '.json'); }
  #documents(scope: StorageScope, type: string) { return this.store.scan(scope).filter(r => r.entity.ref.kind === 'document' && !r.archived && (() => { try { return JSON.parse((r.entity as EntityOf<'document'>).body).format === type; } catch { return false; } })()).sort((a,b) => (JSON.parse((a.entity as EntityOf<'document'>).body).createdAt ?? '').localeCompare(JSON.parse((b.entity as EntityOf<'document'>).body).createdAt ?? '')); }
  #save(scope: StorageScope, id: string, name: string, value: object) { const old = this.store.get(scope, { kind: 'document', stableId: id }); const createdAt = old?.entity.ref.kind === 'document' ? JSON.parse((old.entity as EntityOf<'document'>).body).createdAt : undefined; this.store.save(scope, { entity: entitySchema.parse({ schemaVersion: 1, ref: { ...scope, kind: 'document', stableId: id, version: (old?.entity.ref.version ?? 0) + 1 }, name, documentType: 'other', body: JSON.stringify({ ...value, createdAt: createdAt ?? new Date().toISOString() }), status: 'draft' }), expectedVersion: old?.entity.ref.version ?? 0 }); }
  load(scope: StorageScope, id: string) {
    const record = this.store.historyVersion(scope, { kind: 'document', stableId: id }, 1);
    if (!record || record.entity.ref.kind !== 'document') fail('CONFLICT', '$.id', '冲突草案不属于当前项目');
    const initial = JSON.parse((record.entity as EntityOf<'document'>).body); if (initial.format !== format) fail('CONFLICT', '$.id', '所选记录不是冲突草案');
    const path = this.#path(scope, id); if (!existsSync(path)) gitFailure('UNAVAILABLE', '$.journal', '冲突日志缺失；保留源码和数据库，从备份恢复');
    const draft = draftSchema.parse(JSON.parse(readFileSync(path, 'utf8')));
    if (draft.id !== id || hash(JSON.stringify({ conflict: draft.conflict, content: draft.content, origin: draft.origin })) !== initial.hash) fail('CONFLICT', '$.journal', '冲突快照校验失败；保留文件，不应用损坏草案');
    return draft;
  }
  save(scope: StorageScope, draft: ConflictDraft) { persist(this.#path(scope, draft.id), JSON.stringify(draftSchema.parse(draft))); }
  async #snapshot(path: string, exec: Exec, mode: 'capture' | 'state') {
    const file=resolve(this.directory,'snapshots',createStableId());await mkdir(dirname(file),{recursive:true});await exec([fileURLToPath(new URL('./snapshot.js',import.meta.url)),this.changes.projects.runner.policy.tools.git!,path,file,mode],[0],true);
    return JSON.parse(await readFile(file,'utf8')) as Pick<Conflict,'head'|'mergeHead'|'stages'|'base'|'ours'|'theirs'>;
  }
  async capture(scope: StorageScope, root: string, path: string, exec: Exec): Promise<Conflict> {
    this.store.revision(scope); const {head,mergeHead,stages,base,ours,theirs}=await this.#snapshot(path,exec,'capture');
    const raw = read(root, path); const bytes = raw === null ? null : Buffer.from(raw, 'base64'); if (bytes && (bytes.length > 60000 || bytes.includes(0))) fail('LIMIT_EXCEEDED', '$.content', '冲突文件最多 60000 字节 UTF-8 文本；原内容保留');
    const working = bytes ? utf8(bytes) : null;
    return conflictSchema.parse({ path, head, mergeHead, stages, base, ours, theirs, working, fingerprint: hash(JSON.stringify({ head, mergeHead, stages, working })) });
  }
  async draft(scope: StorageScope, conflict: Conflict, content: string | null, origin: 'manual' | 'ai') {
    if (content !== null && (/^(?:<<<<<<<|=======|>>>>>>>|\|\|\|\|\|\|\|)/m.test(content) || Buffer.byteLength(content) > 60000)) fail('INVALID_VALUE', '$.content', '合并结果仍有冲突标记或超过 60000 字节；修改草案后再保存');
    if (this.#documents(scope, format).length >= 100) fail('LIMIT_EXCEEDED', '$.drafts', '冲突历史超过 100；保留记录，使用新的项目范围');
    const id = createStableId(); const draft = draftSchema.parse({ id, conflict, content, origin, state: 'draft', message: '草案已保存，源码和索引尚未修改；检查 ChangeSet 与验证命令后应用' });
    this.#save(scope, id, 'Git 冲突草案 · ' + conflict.path.slice(0, 150), { format, hash: hash(JSON.stringify({ conflict, content, origin })) }); this.save(scope, draft); return draft;
  }
  async suggest(scope: StorageScope, conflict: Conflict, ai: GitAI | undefined, signal: AbortSignal) {
    if (!ai?.apiKey || !ai.model) gitFailure('UNAVAILABLE', '$.ai', '没有配置真实 AI 端点；人工草案可用，真实模型验收仍 not_run');
    const id = createStableId(); this.#save(scope, id, 'Git AI 合并请求', { format: 'everyonecode.git-ai-merge', fingerprint: conflict.fingerprint, remoteResult: 'unknown' });
    try { const content = await suggestMerge(ai, conflict, signal); const draft = await this.draft(scope, conflict, content, 'ai'); this.#save(scope, id, 'Git AI 合并请求', { format: 'everyonecode.git-ai-merge', fingerprint: conflict.fingerprint, remoteResult: 'completed', draftId: draft.id }); return draft; }
    catch (error) { this.#save(scope, id, 'Git AI 合并请求', { format: 'everyonecode.git-ai-merge', fingerprint: conflict.fingerprint, remoteResult: 'unknown', recovery: '核对远端结果，不自动重试；原冲突保持' }); throw error; }
  }
  async plan(scope: StorageScope, root: string, draft: ConflictDraft, checks: unknown, exec: Exec, unlocked: <T>(action: () => Promise<T>) => Promise<T>) {
    if (!checksSchema.parse(checks).length) fail('CONFLICT', '$.checks', '先填写该项目真实构建/测试命令；不把未验证的草案标记为解决');
    if (draft.state !== 'draft') fail('CONFLICT', '$.state', '草案已有计划或结果；读取并恢复，不能重复计划');
    const current = await this.capture(scope, root, draft.conflict.path, exec); if (current.fingerprint !== draft.conflict.fingerprint) fail('CONFLICT', '$.fingerprint', '冲突源码/索引/HEAD 已变化；原内容保留，重新生成草案');
    const before = read(root, current.path); const patch = draft.content === null ? { path: current.path, operation: 'delete', baseHash: digest(before) } : { path: current.path, operation: before === null ? 'create' : 'update', ...(before === null ? {} : { baseHash: digest(before) }), content: draft.content };
    if (draft.content === null && before === null) fail('CONFLICT', '$.content', '文件已经缺失；通过原生 Git 核对删除，不能伪造文件修改');
    const view = await unlocked(() => this.changes.plan(scope, { schemaVersion: 1, name: 'Git 冲突 · ' + current.path.slice(0, 150), files: [patch], updates: [], checks, dependencies: [], validations: [], externalEffects: [] }));
    draft.changeSetId = view.current!.ref.stableId; draft.checks = view.checks; draft.state = 'planned'; draft.message = 'ChangeSet 已保存；核对验证命令后应用，失败时保留冲突'; this.save(scope, draft);
  }
  async apply(scope: StorageScope, root: string, draft: ConflictDraft, exec: Exec, unlocked: <T>(action: () => Promise<T>) => Promise<T>, recover = false) {
    if (!draft.changeSetId || !['planned', 'applying', 'resolved'].includes(draft.state)) fail('CONFLICT', '$.state', '先计划 ChangeSet；未知 AI 请求不会自动应用');
    const change = this.changes.view(scope, draft.changeSetId); const patch = change.current!.filePatches;
    if (patch.length !== 1 || patch[0]!.path !== draft.conflict.path || (patch[0]!.operation === 'delete' ? null : patch[0]!.content) !== draft.content) fail('CONFLICT', '$.changeset', 'ChangeSet 与已锚定草案不匹配；保留日志，不恢复');
    const initial=await this.#snapshot(draft.conflict.path,exec,'state'); const {head,mergeHead}=initial;
    if (head !== draft.conflict.head || mergeHead !== draft.conflict.mergeHead) fail('CONFLICT', '$.head', '合并基线已变化；保留已有结果，不能按旧草案恢复');
    let stages = initial.stages;
    if (stages && stages !== draft.conflict.stages) fail('CONFLICT', '$.index', '冲突索引已变化；保留用户操作');
    if (!recover && change.phase === 'draft') {
      const current = await this.capture(scope, root, draft.conflict.path, exec); if (current.fingerprint !== draft.conflict.fingerprint) fail('CONFLICT', '$.fingerprint', '冲突内容已变化；没有覆盖');
      if (!change.checks.length) fail('CONFLICT', '$.checks', '冲突解决必须配置真实验证命令；先取消计划并重建草案');
      draft.state = 'applying'; draft.message = '正在应用与验证；中断后读取日志并恢复'; this.save(scope, draft);
      await unlocked(() => this.changes.apply(scope, draft.changeSetId!, change.selected));
    } else if (recover && !['draft', 'applied', 'recovered'].includes(change.phase)) await unlocked(() => this.changes.recover(scope, draft.changeSetId!));
    const next = this.changes.view(scope, draft.changeSetId);
    if (next.phase !== 'applied') { draft.state = 'cancelled'; draft.message = '未提交应用已恢复；原始冲突保留，请重新读取并建立草案'; this.save(scope, draft); return; }
    if (!next.current!.validations.some(v => v.result === 'passed' && v.name !== 'schema-and-baseline') || next.current!.validations.some(v => v.result === 'failed')) fail('CONFLICT', '$.checks', '实际验证未通过；保留 ChangeSet 和索引，不能标记解决');
    const expected = draft.content === null ? null : Buffer.from(draft.content).toString('base64'); if (read(root, draft.conflict.path) !== expected) fail('CONFLICT', '$.content', '应用后源码被修改；保留用户内容，不自动暂存');
    const after=await this.#snapshot(draft.conflict.path,exec,'state');if(after.head!==head||after.mergeHead!==mergeHead) fail('CONFLICT', '$.head', '验证期间合并基线变化；保留结果，停止暂存');
    stages = after.stages;
    if (stages && stages !== draft.conflict.stages) fail('CONFLICT', '$.index', '应用期间冲突索引改变；停止暂存');
    if (stages) await exec(['add', '--', draft.conflict.path]);
    if ((await exec(['ls-files', '--unmerged', '-z', '--', draft.conflict.path])).stdout) fail('CONFLICT', '$.index', '暂存后仍有冲突；读取实际结果');
    // Validate stage zero against actual source bytes, including interrupted add.
    const staged = (await exec(['diff', '--no-ext-diff', '--no-textconv', '--', draft.conflict.path])).stdout;
    if (staged) fail('CONFLICT', '$.index', '索引与工作区结果不一致；保留结果，重新核对');
    draft.state = 'resolved'; draft.message = '实际验证通过，合并结果已暂存；全部冲突解决后检查提交，原 ChangeSet 快照保留'; this.save(scope, draft);
  }
  async cancel(scope: StorageScope, draft: ConflictDraft, unlocked: <T>(action: () => Promise<T>) => Promise<T>) {
    if (['applying', 'resolved'].includes(draft.state)) fail('CONFLICT', '$.state', '已有应用结果；先读取恢复，取消不会丢弃已修改源码或重置索引');
    if (draft.changeSetId && this.changes.view(scope, draft.changeSetId).phase !== 'draft') fail('CONFLICT', '$.state', 'ChangeSet 已有结果；先进入恢复核对');
    // A draft cancellation never performs merge --abort or reset.
    await unlocked(async () => { draft.state = 'cancelled'; draft.message = '草案已取消；原始源码、冲突索引和未提交改动全部保留'; this.save(scope, draft); });
  }
  async refresh(scope: StorageScope, root: string, head: string, branch: string, workspace: string) {
    const old = this.#documents(scope, 'everyonecode.git-baseline')[0]; const oldValue = old ? JSON.parse((old.entity as EntityOf<'document'>).body) : undefined;
    if (oldValue?.head === head && oldValue?.branch === branch && oldValue?.workspace === workspace) return baselineSchema.parse(oldValue.view);
    const revision = this.store.revision(scope); const records = this.store.scan(scope); const updates: { entity: Entity; expectedVersion: number }[] = []; const reason = 'Git 基线变化；历史引用保留，当前映射须重新核对';
    for (const record of records.filter(r => !r.archived)) {
      const e = record.entity; let next: Entity = e;
      if (['element','interface','symbol'].includes(e.ref.kind) && 'source' in e && e.source && typeof e.source === 'object') next = entitySchema.parse({ ...e, source: { ...e.source, confidence: 'stale', reason } });
      if (e.ref.kind === 'document') {
        const doc = e as EntityOf<'document'>; let parsed; try { parsed = JSON.parse(doc.body); } catch { /* ordinary document */ }
        if (parsed?.format === 'everyonecode.design') { parsed.design.sources = parsed.design.sources.map((s: { location: SourceLocation }) => ({ ...s, location: { ...s.location, confidence: 'stale', reason } })); parsed.design.ref.version = e.ref.version + 1; next = entitySchema.parse({ ...e, body: JSON.stringify(parsed), status: 'review_required' }); }
        else if (doc.status === 'confirmed') next = entitySchema.parse({ ...doc, status: 'review_required' });
      }
      if (next !== e) updates.push({ entity: entitySchema.parse({ ...next, ref: { ...e.ref, version: e.ref.version + 1 } }), expectedVersion: e.ref.version });
    }
    let report; let state: 'current' | 'needs-review' = 'current'; let message = '当前源码重新分析完成；旧对象/接口映射及确认资料待核对';
    const source = records.find(r => r.entity.ref.kind === 'document' && (() => { try { return JSON.parse((r.entity as EntityOf<'document'>).body).format === 'everyonecode.source-import'; } catch { return false; } })());
    try { const previous = source ? reportSchema.parse(JSON.parse((source.entity as EntityOf<'document'>).body).report) : undefined; report = await analyze(root, { ...(previous ? { previous } : {}) }); const second = await analyze(root, { previous: report }); if (second.revision !== report.revision) throw new Error('源码在分析期间变化'); }
    catch { state = 'needs-review'; message = '源码重新分析未通过；旧对象/接口索引已失效，先修复源码或缩小范围再重新分析'; }
    if (source) {
      if (!report) { const previous = reportSchema.parse(JSON.parse((source.entity as EntityOf<'document'>).body).report); report = reportSchema.parse({ ...previous, subset: previous.subset.map(s => ({ ...s, editable: [], location: { ...s.location, confidence: 'stale', reason } })), interfaces: previous.interfaces.map(i => ({ ...i, source: { ...i.source, confidence: 'stale', reason } })), apps: previous.apps.map(a => ({ ...a, capabilities: a.capabilities.map(c => ({ ...c, status: 'unavailable', reason })) })), diagnostics: [...previous.diagnostics.slice(-998), { code: 'GIT_BASELINE_STALE', path: '.', message }] }); }
      const doc=source.entity as EntityOf<'document'>; const body=JSON.stringify({ format: 'everyonecode.source-import', report }); const meta=doc.documentInfo;
      if(meta&&meta.contentHash!==hash(doc.body))fail('CONFLICT','$.documentInfo','源码分析报告元数据损坏；保留旧资料，恢复兼容历史后重新分析');
      const previousUpdate=updates.findIndex(u=>u.entity.ref.stableId===doc.ref.stableId);if(previousUpdate>=0)updates.splice(previousUpdate,1);
      updates.push({ entity: entitySchema.parse({ ...doc, ref: { ...doc.ref, version: doc.ref.version + 1 }, body, status: doc.status==='confirmed'||meta?.confirmation?'review_required':'draft', ...(meta?{documentInfo:{...meta,contentHash:hash(body),anchors:reconcileAnchors(body,meta.anchors)}}:{}) }), expectedVersion: doc.ref.version });
    }
    const view = baselineSchema.parse({ head, branch, revision: state === 'current' ? report?.revision ?? '' : '', state, message }); const id = old?.entity.ref.stableId ?? createStableId();
    const entity = entitySchema.parse({ schemaVersion: 1, ref: { ...scope, kind: 'document', stableId: id, version: (old?.entity.ref.version ?? 0) + 1 }, name: 'Git 当前资料基线', documentType: 'other', status: 'draft', body: JSON.stringify({ format: 'everyonecode.git-baseline', head, branch, workspace, view, previous: oldValue ? { head: oldValue.head, branch: oldValue.branch, workspace: oldValue.workspace } : null }) });
    updates.push({ entity, expectedVersion: old?.entity.ref.version ?? 0 }); this.store.saveBatchAtRevision(scope, updates, revision); return view;
  }
  async isolate(scope: StorageScope, root: string, mode: 'worktree' | 'copy', head: string, exec: Exec, signal: AbortSignal, exclude: (path: string) => boolean = () => false) {
    const existing = this.#documents(scope, 'everyonecode.git-isolation'); if (existing.some(r => JSON.parse((r.entity as EntityOf<'document'>).body).value.state === 'creating')) fail('CONFLICT', '$.isolation', '已有中断隔离创建；保留目标目录，先核对记录');
    if (existing.length >= 100) fail('LIMIT_EXCEEDED', '$.isolation', '隔离历史超过 100；保留记录');
    const id = createStableId(); const parent = resolve(this.directory, 'isolations', scope.identityId, scope.projectId!); await mkdir(parent, { recursive: true }); const target = resolve(parent, id);
    const value = { ...isolationSchema.parse({ id, root: target, original: root, mode, baseline: head, state: 'creating', message: '隔离创建意图已保存；失败/取消后保留实际目录，不自动删除或重试' }) }; this.#save(scope, id, 'Git 单任务隔离', { format: 'everyonecode.git-isolation', value });
    try {
      if (mode === 'worktree') {
        if (!head) fail('CONFLICT', '$.head', 'worktree 需要 Git 提交；普通项目选择副本');
        const entries = (await exec(['ls-tree', '-r', '-z', head])).stdout.split('\0').filter(Boolean).map(line => { const m = /^(100644|100755) blob ([a-f0-9]{40,64})\t(.+)$/.exec(line); if (!m) fail('UNSUPPORTED_FEATURE', '$.tree', '隔离 worktree 不自动展开链接/子模块；原仓库保留'); return { oid: m[2]!, path: m[3]! }; });
        if (entries.length > 5000) fail('LIMIT_EXCEEDED', '$.tree', 'worktree 超过 5000 文件；选择较小仓库');
        await exec(['worktree', 'add', '--no-checkout', '--detach', '--', target, head]);
        // Materialize raw Git blobs without running checkout filters, hooks or project scripts.
        for (const file of entries) { signal.throwIfAborted(); if (exclude(file.path)) continue; const path = checkedTarget(target, file.path); await mkdir(dirname(path), { recursive: true }); await exec([fileURLToPath(new URL('./blob.js', import.meta.url)), this.changes.projects.runner.policy.tools.git!, file.oid, path], [0], true); }
        await exec(['-C', target, 'read-tree', head]);
      }
      else { const files = await scan(root, signal, () => {}, exclude); const again = await scan(root, signal, () => {}, exclude); if (hash(JSON.stringify(files)) !== hash(JSON.stringify(again))) fail('CONFLICT', '$.source', '复制前源码改变；原文件保留'); await mkdir(target); for (const file of files) { signal.throwIfAborted(); const path = resolve(target, file.path); await mkdir(dirname(path), { recursive: true }); await writeFile(path, file.bytes, { flag: 'wx' }); } }
      signal.throwIfAborted(); value.state = 'ready'; value.message = '单任务隔离目录已创建；worktree 固定提交，副本保存当前源码；依赖/构建缓存不复制';
    } catch (error) { value.state = 'interrupted'; this.#save(scope, id, 'Git 单任务隔离', { format: 'everyonecode.git-isolation', value }); throw error; }
    this.#save(scope, id, 'Git 单任务隔离', { format: 'everyonecode.git-isolation', value });
    return isolationSchema.parse(value);
  }
  async view(scope: StorageScope, _root: string, exec: Exec, ai: boolean, selected?: Conflict, repository = true, probed?: { unmerged: string; mergeHead: string }) {
    const unmerged = probed?.unmerged ?? (repository ? (await exec(['ls-files', '--unmerged', '-z'])).stdout : ''); const paths = [...new Set(unmerged.split('\0').filter(Boolean).map(s => s.slice(s.indexOf('\t') + 1)))];
    const mergeHead = probed?.mergeHead ?? (repository ? (await exec(['rev-parse', '--verify', 'MERGE_HEAD'], [0, 128])).stdout.trim() : '');
    const drafts = this.#documents(scope, format).map(r => this.load(scope, r.entity.ref.stableId));
    const isolations = this.#documents(scope, 'everyonecode.git-isolation').map(r => { const v = { ...isolationSchema.parse(JSON.parse((r.entity as EntityOf<'document'>).body).value) }; if (v.state === 'creating') { v.state = 'interrupted'; v.message = '创建中断；核对实际目标和 Git worktree list，不自动重试或删除'; } return v; });
    const b = this.#documents(scope, 'everyonecode.git-baseline')[0]; const baseline = b ? baselineSchema.parse(JSON.parse((b.entity as EntityOf<'document'>).body).view) : undefined;
    return conflictViewSchema.parse({ paths, mergeHead, drafts, isolations, configuredAI: ai, ...(selected ? { selected } : {}), ...(baseline ? { baseline } : {}) });
  }
}
