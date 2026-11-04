import { createHash } from 'node:crypto';
import { readdir, lstat } from 'node:fs/promises';
import { basename, dirname, resolve, posix } from 'node:path';
import { commandSchema, commandResultSchema, entitySchema, fail, type Document, type Entity } from '@everyonecode/contracts';
import { createStableId, advanceSavedEntity } from '@everyonecode/domain';
import { LocalStore, scopeSchema, type StorageScope } from '@everyonecode/storage';
import { storageError } from '@everyonecode/storage/service';
import { checkedFile, checkedRoot, boundedRead } from '@everyonecode/project-adapters/react';
import { checkMemoryContent } from '@everyonecode/memory';
import { exchangeAdapter, type ImportAdapter, type SourceFile, type SourceDirectoryReader } from './adapter.js';
export { exchangeAdapter } from './adapter.js';
import { importedSchema, importFormat, canonicalImportData, previewSchema, batchSchema, requestSchema, resourcePathSchema, viewSchema, type ImportedItem, type ImportPreview, type ImportView, type Diagnostic } from './protocol.js';
export * from './protocol.js';
export type { ImportAdapter, SourceFile, Candidate, SourceDirectoryReader } from './adapter.js';
const hash = (v: unknown) => createHash('sha256').update(Buffer.isBuffer(v) ? v : JSON.stringify(canonicalImportData(v))).digest('hex');
function contentGate(v: unknown): void {
  checkMemoryContent(v);
  if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { if (/^(?:password|passwd|api_?key|access_?token|refresh_?token|client_?secret|secret_?key|auth_?token|session_?token|login_?token|id_?token|cookies?|authorization)$/i.test(k)) fail('INVALID_VALUE', '$.source', '来源含凭据字段，拒绝保存；请先脱敏副本'); contentGate(x); }
}
const scopeKey = (s: StorageScope) => JSON.stringify(s);
function explain(error: unknown) { const e = storageError(error), native = (error as NodeJS.ErrnoException)?.code;
  const message = native === 'ENOENT' ? '文件不存在；请补齐来源/资源副本后重新预览' : native === 'EACCES' || native === 'EPERM' ? '来源没有读取权限；选择可读副本，不修改原文件权限' : native === 'ERR_ENCODING_INVALID_ENCODED_DATA' ? '来源不是有效 UTF-8；请使用明确编码的导出副本' : error instanceof SyntaxError ? '来源 JSON 损坏或截断；请重新导出完整副本' : [e.message, ...(e.issues ?? []).map(i => i.path + ': ' + i.message)].join(' ');
  return { code: e.code, message: message.slice(0, 1900) };
}
type Update = { entity: Entity; expectedVersion: number; archived?: boolean };
type PreviewState = { view: ImportPreview; items: Map<string, ImportedItem> };
export class ImportCenter {
  readonly adapters: Map<string, ImportAdapter>;
  #previews = new Map<string, PreviewState>();
  #scans = new Map<string, AbortController>();
  #progress = new Map<string, string>();
  constructor(readonly store: LocalStore, adapters: ImportAdapter[] = [exchangeAdapter]) {
    this.adapters = new Map(adapters.map(a => [a.id, a])); if (this.adapters.size !== adapters.length) fail('CONFLICT', '$.adapters', '适配器 ID 重复');
  }
  #scope(input: unknown) { const s = scopeSchema.parse(input); this.store.revision(s); if (!s.projectId || this.store.get(s, { kind: 'project', stableId: s.projectId })?.archived) fail('CONFLICT', '$.scope', '选择活动项目后导入；导入不会继承原工具身份或执行权限'); return s; }
  #docs(s: StorageScope, staged: Update[] = []) { const docs = new Map(this.store.scan(s).filter(r => r.entity.ref.kind === 'document').map(r => [r.entity.ref.stableId, r.entity as Document])); for (const u of staged) if (u.entity.ref.kind === 'document') { if (u.archived) docs.delete(u.entity.ref.stableId); else docs.set(u.entity.ref.stableId, u.entity as Document); } return [...docs.values()]; }
  #records(s: StorageScope, staged: Update[] = []) { return this.#docs(s, staged).filter(d => importFormat(d.body) === 'everyonecode.imported-item').map(d => {
    const record = importedSchema.parse(JSON.parse(d.body));
    if (record.originalId !== record.item.originalId || record.digest !== hash({ item: record.item, raw: record.raw, envelope: record.envelope, resources: record.resources })) fail('CONFLICT', '$.digest', '导入归档内容与摘要不符；保留当前数据库及历史并核对备份');
    return { doc: d, record };
  }); }
  #batches(s: StorageScope, staged: Update[] = []) { return this.#docs(s, staged).filter(d => importFormat(d.body) === 'everyonecode.import-batch').map(d => {
    const state = batchSchema.parse(JSON.parse(d.body));
    for (const ref of [...state.changes.map(c => c.ref), ...state.results.flatMap(r => r.ref ? [r.ref] : [])]) if (ref.kind !== 'document' || ref.identityId !== s.identityId || ref.projectId !== s.projectId) fail('CONFLICT', '$.batch', '批次中的对象引用越过当前身份/项目；保留历史并核对恢复映射');
    return { ref: d.ref, state };
  }); }
  #doc(s: StorageScope, name: string, body: unknown, current?: Document): Document {
    const result = entitySchema.parse({ schemaVersion: 1, ref: { ...s, kind: 'document', stableId: current?.ref.stableId ?? createStableId(), version: (current?.ref.version ?? 0) + 1 }, name, documentType: 'other', status: 'draft', body: JSON.stringify(body) }) as Document;
    if (result.body.length > 800000) fail('LIMIT_EXCEEDED', '$.item', '单项归档超过800000字符；缩小会话或资源范围，不静默截断'); return result;
  }
  view(input: unknown, query = '', detailId?: string, staged: Update[] = []): ImportView {
    const s = this.#scope(input), records = this.#records(s, staged), batches = this.#batches(s, staged);
    if (records.length > 500 || batches.length > 500) fail('LIMIT_EXCEEDED', '$.records', '当前项目导入资料或批次超过500，拒绝展示不完整清单');
    const detail = detailId ? records.find(r => r.doc.ref.stableId === detailId) : undefined;
    if (detailId && !detail) fail('CONFLICT', '$.id', '资料不存在、已撤销或不属于当前范围');
    return viewSchema.parse({ schemaVersion: 1, scope: s, adapters: [...this.adapters.values()].map(a => ({ id: a.id, name: a.name, sessions: a.sessions, skills: a.skills, reason: a.description ?? '仅支持该适配器明确声明的版本；交换格式的原工具字段为用户提供，未经原工具版本验证' })).concat(['opencode', 'codex', 'claude-code', 'workbuddy', 'deepseek-harness'].filter(id => !this.adapters.has(id)).map(id => ({ id, name: id, sessions: false, skills: false, reason: '专用适配器尚未实现/验证；不能直接读取该工具原始资料。可手工整理为交换格式 v1' }))),
      busy: this.#scans.has(scopeKey(s)), progress: this.#progress.get(scopeKey(s)) ?? '未开始；选择文件/目录并预览',
      records: records.filter(r => !query || (r.doc.name + '\n' + JSON.stringify(r.record.item)).toLocaleLowerCase().includes(query.toLocaleLowerCase())).map(({ doc, record }) => ({ ref: doc.ref, name: doc.name, kind: record.item.kind, adapterId: record.adapterId, originalId: record.originalId, namespace: record.namespace, importedAt: record.importedAt, compatibility: record.compatibility, ...(record.item.kind === 'session' && record.item.usage !== undefined ? { historicalUsage: record.item.usage } : {}) })),
      batches, ...(this.#previews.get(scopeKey(s)) ? { preview: this.#previews.get(scopeKey(s))!.view } : {}), ...(detail ? { detail: { ref: detail.doc.ref, record: detail.record } } : {}) });
  }
  async scan(input: unknown, adapterId: string, selected: string, selection: 'file' | 'directory', skillScope: 'personal' | 'project' = 'project') {
    const s = this.#scope(input), k = scopeKey(s), adapter = this.adapters.get(adapterId);
    if (!adapter) fail('UNSUPPORTED_FEATURE', '$.adapter', '来源适配器尚未实现；请使用受支持版本的专用导出或手工交换格式');
    if (this.#scans.has(k)) fail('CONFLICT', '$.scan', '当前项目正在扫描；等待读取或取消');
    const controller = new AbortController(); this.#scans.set(k, controller); this.#previews.delete(k); this.#progress.set(k, '读取选定来源（只读）');
    const revision = this.store.revision(s), diagnostics: Diagnostic[] = [], entries: ImportPreview['entries'] = [], items = new Map<string, ImportedItem>();
    let count = 0, bytes = 0;
    try {
      const root = selection === 'directory' ? await checkedRoot(selected) : await checkedRoot(dirname(selected));
      let discovered = 0;
      const reader: SourceDirectoryReader = { read: async path => {
        controller.signal.throwIfAborted(); resourcePathSchema.parse(path);
        const source = await checkedFile(root, path), stat = await lstat(source);
        if (!stat.isFile() || stat.nlink !== 1) fail('CONFLICT', '$.metadata', '拒绝链接/硬链接或非普通元数据文件');
        const data = await boundedRead(source, 64 * 1024); bytes += data.length;
        if (bytes > 2 * 1048576) fail('LIMIT_EXCEEDED', '$.files', '元数据与来源总量超过2 MiB；缩小选择');
        return { path, bytes: data, root, skillScope };
      }, list: async path => {
        controller.signal.throwIfAborted(); if (path !== '.') resourcePathSchema.parse(path);
        if (path.split('/').length > 8) fail('LIMIT_EXCEEDED', '$.source', '发现目录深度超过8层；选择较小来源');
        const folder = path === '.' ? root : await checkedFile(root, path), rows = await readdir(folder, { withFileTypes: true }); discovered += rows.length;
        if (discovered > 2000) fail('LIMIT_EXCEEDED', '$.source', '适配器发现超过2000个目录项；缩小来源');
        return rows.map(e => ({ path: (path === '.' ? '' : path + '/') + e.name, file: e.isFile(), directory: e.isDirectory() }));
      } };
      const paths = selection === 'file' ? [basename(selected)] : await adapter.discover(reader);
      if (paths.length > 50) fail('LIMIT_EXCEEDED', '$.files', '最多选择50个来源文件；缩小适配器扫描范围');
      if (!paths.length) diagnostics.push({ path: selected, code: 'NO_SUPPORTED_FILES', severity: 'error', message: '适配器在选定目录未发现支持的文件；交换格式仅读顶层 *.ecimport.json，其他来源需对应版本适配器' });
      const existing = this.#records(s), sourceFiles: SourceFile[] = [];
      for (const path of paths) {
        controller.signal.throwIfAborted();
        try { resourcePathSchema.parse(path); const source = await checkedFile(root, path), stat = await lstat(source); if (!stat.isFile() || stat.nlink !== 1) fail('CONFLICT', '$.file', '拒绝链接/硬链接或非普通来源文件'); const data = await boundedRead(source, 512 * 1024); bytes += data.length;
          if (bytes > 2 * 1048576) fail('LIMIT_EXCEEDED', '$.files', '总来源超过2 MiB，缩小选择'); sourceFiles.push({ path, bytes: data, root, skillScope });
        } catch (error) { diagnostics.push({ path, ...explain(error), severity: 'error' }); }
      }
      for (const file of sourceFiles) {
        controller.signal.throwIfAborted(); count++; this.#progress.set(k, '正在解析 ' + file.path + '（' + count + '/' + sourceFiles.length + '）');
        try {
          const probe = adapter.probeVersion(file); if (!probe.supported) fail('UNSUPPORTED_VERSION', '$.version', probe.reason);
          for (const [candidateIndex, candidate] of (await adapter.list(file, reader)).entries()) {
            controller.signal.throwIfAborted();
            try {
              if (entries.length >= 50) fail('LIMIT_EXCEEDED', '$.items', '预览超过50项；未截断导入，请缩小来源');
              contentGate(candidate.raw); contentGate(candidate.envelope); const item = adapter.convert(candidate), resources: ImportedItem['resources'] = [], itemDiagnostics = adapter.diagnostics(item);
              const selectedDuplicates = entries.filter(e => e.namespace === candidate.namespace && e.originalId === item.originalId && e.kind === item.kind);
              if (selectedDuplicates.length) itemDiagnostics.push({ path: file.path, code: 'DUPLICATE_IN_SELECTION', severity: 'warning', message: '当前选择中已包含相同来源 ID；相同摘要跳过，不同内容需明确选择，不能在一个批次内连续覆盖同一对象' });
              if (item.kind === 'session' && !adapter.sessions || item.kind === 'skill' && !adapter.skills) fail('UNSUPPORTED_FEATURE', '$.kind', '该适配器未声明支持这类资料');
              let resourceBytes = 0;
              for (const path of adapter.resourceResolve(item)) {
                try { resourcePathSchema.parse(path); const located = candidate.resourceBase ? posix.join(resourcePathSchema.parse(candidate.resourceBase), path) : path; resourcePathSchema.parse(located); const resource = await checkedFile(root, located), stat = await lstat(resource); if (stat.nlink !== 1) fail('CONFLICT', '$.resource', '拒绝硬链接资源'); const data = await boundedRead(resource, 64 * 1024); resourceBytes += data.length; if (resourceBytes > 64 * 1024) fail('LIMIT_EXCEEDED', '$.resources', '每项资源合计超过64 KiB');
                  // Resources are data, including scripts. Credential-like text is never copied.
                  checkMemoryContent(data.toString('utf8')); if (path.endsWith('.json')) { let json; try { json = JSON.parse(data.toString('utf8')); } catch { /* A malformed resource stays opaque data; never execute it. */ } if (json !== undefined) contentGate(json); }
                  resources.push({ path, state: 'available', hash: hash(data), base64: data.toString('base64') });
                } catch (error) { const reason = explain(error).message.slice(0, 900); resources.push({ path, state: (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'missing' : 'refused', reason }); itemDiagnostics.push({ path, code: 'RESOURCE_UNAVAILABLE', severity: 'warning', message: reason }); }
              }
              const digest = hash({ item, raw: candidate.raw, envelope: candidate.envelope, resources }), id = createStableId(), matches = existing.filter(r => r.record.adapterId === adapterId && r.record.namespace === candidate.namespace && r.record.originalId === item.originalId && r.record.item.kind === item.kind);
              const record = importedSchema.parse({ format: 'everyonecode.imported-item', schemaVersion: 1, adapterId, adapterVersion: adapter.version, sourceVersion: probe.version, namespace: candidate.namespace, originalId: item.originalId, digest, importedAt: new Date().toISOString(), sourcePath: resolve(root, file.path), sourceHash: hash(file.bytes), raw: candidate.raw, envelope: candidate.envelope, item, resources, billingOrigin: 'historical', enabled: false, compatibility: 'pending-check' });
              this.#doc(s, item.name, record); items.set(id, record);
              const firstAt = item.createdAt ?? (item.kind === 'session' ? item.messages[0]?.timestamp : undefined), lastAt = item.kind === 'session' ? item.messages.at(-1)?.timestamp : undefined;
              entries.push({ id, path: file.path, name: item.name, kind: item.kind, originalId: item.originalId, namespace: candidate.namespace, digest, count: item.kind === 'session' ? item.messages.length : resources.length, ...(firstAt ? { createdAt: firstAt } : {}), ...(lastAt ? { lastAt } : {}), ...(item.project ? { project: item.project } : {}), duplicates: matches.map(r => r.doc.ref), conflict: matches.some(r => r.record.digest !== digest) || selectedDuplicates.some(e => e.digest !== digest), diagnostics: itemDiagnostics });
            } catch (error) { diagnostics.push({ path: file.path + '#items[' + candidateIndex + ']', ...explain(error), severity: 'error' }); }
          }
        } catch (error) { diagnostics.push({ path: file.path, ...explain(error), severity: 'error' }); }
      }
      controller.signal.throwIfAborted();
      const view = previewSchema.parse({ id: createStableId(), adapterId, revision, source: selected, entries, diagnostics, files: count, bytes }); this.#previews.set(k, { view, items }); this.#progress.set(k, '预览完成；尚未导入，使用本次冻结副本'); this.#scans.delete(k); return this.view(s);
    } catch (error) { this.#progress.set(k, controller.signal.aborted ? '扫描已取消，未导入；可重新选择来源' : '扫描失败，未导入；核对错误并重新选择来源'); throw error; }
    finally { this.#scans.delete(k); }
  }
  commit(input: unknown, previewId: string, selected: string[], policy: 'skip' | 'replace' | 'coexist') {
    const s = this.#scope(input), old = this.#batches(s).find(b => b.state.previewId === previewId);
    if (old) return this.view(s); // Lost IPC response cannot repeat an already committed batch.
    const preview = this.#previews.get(scopeKey(s));
    if (!preview || preview.view.id !== previewId) fail('CONFLICT', '$.preview', '预览已失效/重启；重新选择来源，已提交记录请在批次中核对');
    if (!selected.length && !preview.view.diagnostics.length || new Set(selected).size !== selected.length || selected.some(id => !preview.items.has(id))) fail('INVALID_VALUE', '$.selected', '选择当前预览中的唯一资料 ID；没有有效项时仅可保存失败报告');
    const existing = this.#records(s), updates: Update[] = [], changes: InferBatch['changes'] = [], results: InferBatch['results'] = [];
    for (const id of selected) {
      const record = preview.items.get(id)!, same = existing.filter(r => r.record.adapterId === record.adapterId && r.record.namespace === record.namespace && r.record.originalId === record.originalId && r.record.item.kind === record.item.kind);
      const exact = same.find(r => r.record.digest === record.digest);
      if (exact || same.length && policy === 'skip') { results.push({ entryId: id as ImportPreview['id'], name: record.item.name, state: 'skipped', reason: exact ? '相同来源标识及摘要已存在，不创建记忆/用量/账单' : '来源标识已存在但内容变化；按选择跳过', ...(exact ? { ref: exact.doc.ref } : {}) }); continue; }
      if (same.length > 1 && policy === 'replace') { results.push({ entryId: id as ImportPreview['id'], name: record.item.name, state: 'failed', reason: '存在多个并存版本，不能猜测覆盖目标；请选择并存或跳过' }); continue; }
      const current = policy === 'replace' ? same[0]?.doc : undefined;
      if (current && updates.some(u => u.entity.ref.stableId === current.ref.stableId)) { results.push({ entryId: id as ImportPreview['id'], name: record.item.name, state: 'failed', reason: '本批次已为该来源 ID 安排写入；请选择一个版本或在另一次预览中明确并存，未重复覆盖' }); continue; }
      const doc = this.#doc(s, record.item.name, record, current); updates.push({ entity: doc, expectedVersion: current?.ref.version ?? 0 }); changes.push({ ref: doc.ref, beforeVersion: current?.ref.version ?? 0, beforeArchived: false });
      existing.push({ doc, record }); results.push({ entryId: id as ImportPreview['id'], name: doc.name, state: 'success', reason: '已保存只读历史资料；skill禁用/历史用量不计费', ref: doc.ref });
    }
    const batch: InferBatch = { format: 'everyonecode.import-batch', schemaVersion: 1, previewId: previewId as ImportPreview['id'], createdAt: new Date().toISOString(), state: 'committed', results, diagnostics: preview.view.diagnostics, changes };
    const journal = this.#doc(s, '导入批次 ' + batch.createdAt, batch); updates.push({ entity: journal, expectedVersion: 0 });
    this.view(s, '', undefined, updates); // Validate response/JSON capacity before any database write.
    this.store.saveBatchAtRevision(s, updates, preview.view.revision); this.#previews.delete(scopeKey(s)); this.#progress.set(scopeKey(s), '导入已提交；可核对逐项报告或撤销本批次'); return this.view(s);
  }
  undo(input: unknown, id: string, expectedVersion: number) {
    const s = this.#scope(input), doc = this.#docs(s).find(d => d.ref.stableId === id && importFormat(d.body) === 'everyonecode.import-batch');
    if (!doc || doc.ref.version !== expectedVersion) fail('CONFLICT', '$.batch', '批次版本变化；重新读取，不能盲目撤销');
    const batch = this.#batches(s).find(b => b.ref.stableId === id)!.state; if (batch.state === 'undone') return this.view(s);
    const revision = this.store.revision(s), updates: Update[] = [];
    for (const change of batch.changes) {
      const current = this.store.get(s, { kind: 'document', stableId: change.ref.stableId });
      if (!current || current.archived || current.entity.ref.version !== change.ref.version) fail('CONFLICT', '$.item', '导入后资料被修改、覆盖或归档；保留当前数据，整批撤销已拒绝');
      const before = change.beforeVersion ? this.store.historyVersion(s, { kind: 'document', stableId: change.ref.stableId }, change.beforeVersion) : undefined;
      if (change.beforeVersion && !before) fail('CONFLICT', '$.history', '历史版本缺失；保留数据库并核对备份');
      updates.push({ entity: advanceSavedEntity(before?.entity ?? current.entity, current.entity.ref.version + 1), expectedVersion: current.entity.ref.version, archived: before ? change.beforeArchived : true });
    }
    updates.push({ entity: this.#doc(s, doc.name, { ...batch, state: 'undone' }, doc), expectedVersion }); this.store.saveBatchAtRevision(s, updates, revision); this.#previews.delete(scopeKey(s)); this.#progress.set(scopeKey(s), '已撤销：新增项归档、覆盖项恢复旧版；原始资料与审计历史保留'); return this.view(s);
  }
  cancel(scope: StorageScope) { this.#scans.get(scopeKey(scope))?.abort(); }
  async execute(input: unknown, scope: StorageScope, pickedPath?: string) {
    const c = commandSchema.parse(input);
    try {
      if (c.name !== 'importers.execute' || c.identityId !== scope.identityId || c.projectId !== scope.projectId) fail('CONFLICT', '$.scope', '导入范围与当前窗口不一致；返回原项目核对');
      const r = requestSchema.parse(c.payload); let value;
      if (r.action === 'scan') { if (!pickedPath) fail('MISSING_FIELD', '$.source', '先使用来源选择器授权具体文件/目录'); value = await this.scan(scope, r.adapterId, pickedPath, r.selection, r.skillScope); }
      else if (r.action === 'commit') value = this.commit(scope, r.previewId, r.selected, r.policy);
      else if (r.action === 'undo') value = this.undo(scope, r.id, r.expectedVersion);
      else { if (r.action === 'cancel') this.cancel(scope); if (r.action === 'discard') this.#previews.delete(scopeKey(scope)); value = this.view(scope, r.action === 'read' ? r.query : '', r.action === 'detail' ? r.id : undefined); }
      return commandResultSchema.parse({ commandId: c.commandId, correlation: c.correlation, ok: true, value });
    } catch (error) { return commandResultSchema.parse({ commandId: c.commandId, correlation: c.correlation, ok: false, error: (error as Error)?.name === 'AbortError' ? { code: 'CANCELLED', message: '来源扫描已取消，没有写入导入资料；可重新选择来源', retryable: true } : { ...storageError(error), message: explain(error).message.slice(0, 1000) } }); }
  }
}
type InferBatch = ReturnType<typeof batchSchema.parse>;
