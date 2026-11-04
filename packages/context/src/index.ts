import { importFormat, importedSchema, historicalReference, canonicalImportData } from '@everyonecode/importers-core/protocol';
import { createHash } from 'node:crypto';
import { mkdir, open, readFile, readdir, link, unlink, lstat, realpath } from 'node:fs/promises';
import { resolve, relative, isAbsolute } from 'node:path';
import { commandSchema, commandResultSchema, entityRefSchema, stableIdSchema, fail, type Entity, type EntityRef, type Memory } from '@everyonecode/contracts';
import { LocalStore, scopeSchema, type StorageScope } from '@everyonecode/storage';
import { storageError } from '@everyonecode/storage/service';
import { DocumentCenter } from '@everyonecode/documents';
import { paragraphs } from '@everyonecode/documents/text';
import { MemoryCenter, checkMemoryContent } from '@everyonecode/memory';
import { AnnotationCenter } from '@everyonecode/annotations';
import { contextText, optionsSchema, requestSchema, snapshotSchema, sourceKey, viewSchema, type ContextSnapshot } from './protocol.js';
export * from './protocol.js';
const canonical = (value: unknown): unknown => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, canonical(v)])) : value;
export const snapshotDigest = (v: unknown) => createHash('sha256').update(typeof v === 'string' ? v : JSON.stringify(canonical(v))).digest('hex');
const hash = snapshotDigest;
const bytes = (s: string) => Buffer.byteLength(s, 'utf8');
const globalScope = (s: StorageScope) => ({ identityId: s.identityId, projectId: null });
const allowed = new Set(['project', 'feature', 'page', 'element', 'document', 'memory', 'annotation', 'interface', 'symbol', 'task']);
const summary = (e: Entity) => e.ref.kind === 'element' && 'page' in e ? JSON.stringify({ name: e.name, page: e.page, displayText: e.displayText ?? '', source: e.source ?? null }) : JSON.stringify(e);
const internalSourceReason = (format: string) => {
  if (format === 'everyonecode.design') return '设计模型通过页面、元素对象或开发流程的已确认设计基线加入；原模型仍可在设计模型工作区读取和导出。';
  if (format === 'everyonecode.workflow') return '开发流程记录通过各阶段已确认文档与设计基线使用；原记录保留在开发流程工作区。';
  if (format === 'everyonecode.plan') return '实施计划通过任务对象关联上下文；原计划保留在实施计划工作区。';
  if (format === 'everyonecode.agent-merge') return '合并审计记录不作为普通文档指令；原记录保留在多 Agent 工作区。';
  if (format === 'everyonecode.imported-item' || format === 'everyonecode.import-skill-state') return '导入 skill 通过兼容检查及显式启用后的 skill 入口使用；原记录保留在工具资料与 skill 工作区。';
  return '导入批次、状态与审计记录不作为普通文档指令；原资料保留在工具资料工作区，历史会话可显式增加为参考。';
};
export class ContextCenter {
  constructor(readonly store: LocalStore, readonly directory: string) {}
  #scope(input: unknown) { const scope = scopeSchema.parse(input); this.store.revision(scope); if (!scope.projectId) fail('CONFLICT', '$.scope', '选择源码项目后装配上下文'); return scope; }
  #path(scope: StorageScope, id?: string) { return resolve(this.directory, scope.identityId, scope.projectId!, ...(id ? [id + '.json'] : [])); }
  #ref(scope: StorageScope, ref: EntityRef, current = true) {
    entityRefSchema.parse(ref);
    if (ref.identityId !== scope.identityId || ref.projectId !== scope.projectId && !(ref.projectId === null && ref.kind === 'memory')) fail('CONFLICT', '$.ref', '来源不在当前身份/项目');
    const record = this.store.get({ identityId: ref.identityId, projectId: ref.projectId }, { kind: ref.kind, stableId: ref.stableId });
    if (!record || record.archived || !allowed.has(ref.kind) || current && record.entity.ref.version !== ref.version) fail('CONFLICT', '$.ref', '来源已变化、归档或不可用；重新读取目录');
    return ref.kind === 'memory' ? new MemoryCenter(this.store).read(scope, ref.stableId).memory as Memory : record.entity;
  }
  async #code(scope: StorageScope, entity: Entity) {
    const source = 'source' in entity && entity.source && typeof entity.source === 'object' && 'path' in entity.source ? entity.source : undefined;
    if (!source) return {};
    const path = source.path.replaceAll('\\', '/');
    try {
      if (source.confidence !== 'exact') return { sourcePath: path, mappingState: source.confidence, reason: source.reason ?? '源码映射不可靠' };
      if (path.split('/').some(p => /^(?:\.env(?:\..*)?|\.git|node_modules|\.ssh|\.aws|\.codex|\.agents|secrets?|credentials?|.*\.(?:pem|key|p12|pfx))$/i.test(p)) || path.includes(':') || isAbsolute(path)) fail('CONFLICT', '$.source', '源码引用位于秘密、工具或未授权范围');
      const management = this.store.projectManagement(scope).value as { root?: string; removed?: boolean } | undefined;
      const root = management?.root; if (!root || management?.removed || await realpath(root) !== root || (await lstat(root)).isSymbolicLink()) throw new Error('unavailable');
      let cursor = root; for (const part of path.split('/')) { cursor = resolve(cursor, part); const rel = relative(root, cursor); if (isAbsolute(rel) || rel.startsWith('..') || (await lstat(cursor)).isSymbolicLink() || await realpath(cursor) !== cursor) throw new Error('unavailable'); }
      const file = await open(cursor, 'r'); let data: Buffer;
      try { const st = await file.stat(); if (!st.isFile() || st.size > 262144) throw new Error('unavailable'); data = Buffer.alloc(262145); let size = 0; while (size < data.length) { const r = await file.read(data, size, data.length - size, null); if (!r.bytesRead) break; size += r.bytesRead; } if (size > 262144) throw new Error('unavailable'); data = data.subarray(0, size); } finally { await file.close(); }
      const fileHash = createHash('sha256').update(data).digest('hex');
      const mappingState = source.revision === fileHash ? 'exact' as const : /^[a-f0-9]{64}$/.test(source.revision) ? 'stale' as const : 'ambiguous' as const;
      return { sourcePath: path, fileHash, mappingState, reason: mappingState === 'exact' ? '实际源码哈希与映射版本一致；仅发送代码引用，不装入整个文件' : '源码哈希变化或映射版本不能核对；需在预览/适配器重新关联' };
    } catch { return { sourcePath: path, mappingState: 'unavailable' as const, reason: '源码引用不可访问、过大、位于秘密/链接范围或项目根未绑定；不读取整个仓库代替映射' }; }
  }
  async list(scope: StorageScope) {
    let files: string[]; try { files = (await readdir(this.#path(scope))).filter(n => /^[a-f0-9-]{36}\.json$/.test(n)); } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []; throw error; }
    if (files.length > 100) fail('LIMIT_EXCEEDED', '$.snapshots', '项目已有超过100个快照；保留快照并整理项目');
    const list = []; for (const name of files) { const s = await this.read(scope, name.slice(0, -5)); list.push({ id: s.id, createdAt: s.createdAt, status: s.status, hash: s.hash }); } return list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
  async read(input: unknown, id: string) {
    const scope = this.#scope(input); requestSchema.parse({ action: 'read', id });
    const raw = await readFile(this.#path(scope, id), 'utf8'); if (raw.length > 1000000) fail('LIMIT_EXCEEDED', '$.snapshot', '快照容量异常；保留原文件');
    const snapshot = snapshotSchema.parse(JSON.parse(raw)); const { hash: digest, ...payload } = snapshot;
    if (snapshot.id !== id || JSON.stringify(snapshot.scope) !== JSON.stringify(scope) || hash(payload) !== digest) fail('CONFLICT', '$.snapshot', '快照身份或内容校验失败；保留文件并核对备份');
    return snapshot;
  }
  async validate(input: unknown, snapshot: ContextSnapshot) {
    const scope = this.#scope(input);
    const activeAnnotations = await new AnnotationCenter(this.store).activeIds(scope);
    if (snapshot.status !== 'ready') fail('CONFLICT', '$.snapshot', '上下文被阻止；核对预算和显式决策');
    // Read-only synchronous version/hash checks happen before any HTTP intent.
    for (const item of snapshot.items.filter(i => i.state === 'included')) {
      const entity = this.#ref(scope, item.ref); if (hash(entity) !== item.sourceHash) fail('CONFLICT', '$.source', '来源内容已变化；生成新快照，旧快照仍可核对');
      if (item.fileHash) { const current = await this.#code(scope, entity); if (current.fileHash !== item.fileHash || current.mappingState !== item.mappingState) fail('CONFLICT', '$.source', '源码版本已变化；重新关联并生成快照'); }
      for (const dependency of item.dependencies) this.#ref(scope, dependency);
    }
    for (const item of snapshot.items.filter(i => i.state === 'included' && i.ref.kind === 'annotation')) if (!activeAnnotations.has(item.ref.stableId)) fail('CONFLICT', '$.annotation', '备注关联已失效或不再待处理；重新装配上下文');
    if (this.store.revision(scope) !== snapshot.projectRevision || this.store.revision(globalScope(scope)) !== snapshot.identityRevision) fail('CONFLICT', '$.revision', '资料或记忆策略已变化；重新装配当前请求');
    return snapshot;
  }
  async prepare(input: unknown, id: string, inputOptions: unknown) {
    const scope = this.#scope(input), options = optionsSchema.parse(inputOptions); checkMemoryContent(options.instruction);
    const snapshotId = stableIdSchema.parse(id); requestSchema.parse({ action: 'prepare', id, options });
    try { const old = await this.read(scope, id); if (JSON.stringify(old.options) !== JSON.stringify(options)) fail('CONFLICT', '$.id', '快照ID已绑定其他选项；读取原快照'); return old; } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    if ((await this.list(scope)).length >= 100) fail('LIMIT_EXCEEDED', '$.snapshots', '项目达到100个快照上限；保留历史并整理项目');
    const records = this.store.scan(scope).map(r => r.entity), memories = new MemoryCenter(this.store), docs = new DocumentCenter(this.store);
    const excluded = new Set(options.exclude.map(sourceKey)), pinned = new Set(options.pin.map(sourceKey));
    for (const ref of [...options.add, ...options.pin, ...options.exclude, ...options.decisions.map(d => d.source)]) this.#ref(scope, ref);
    if (options.target) this.#ref(scope, options.target);
    if ([...pinned].some(k => excluded.has(k))) fail('CONFLICT', '$.pin', '同一来源不能同时固定与排除');
    const seeds: Entity[] = [], related = new Map<string, Entity>(), notices: string[] = [];
    const add = (e: Entity) => { if (!excluded.has(sourceKey(e.ref))) related.set(sourceKey(e.ref), e); };
    if (options.target && !excluded.has(sourceKey(options.target))) seeds.push(this.#ref(scope, options.target));
    for (const seed of [...seeds]) if (seed.ref.kind === 'task' && 'objects' in seed) for (const ref of seed.objects) { const object = records.find(e => sourceKey(e.ref) === sourceKey(ref)); if (object && ['feature', 'page', 'element', 'interface', 'symbol'].includes(object.ref.kind) && !excluded.has(sourceKey(object.ref))) seeds.push(object); }
    if (!options.target && options.query.trim()) { const matched = records.filter(e => ['feature', 'page', 'element', 'interface', 'symbol'].includes(e.ref.kind) && summary(e).toLocaleLowerCase().includes(options.query.toLocaleLowerCase())); if (matched.length > 50) fail('LIMIT_EXCEEDED', '$.query', '相关性查询命中超过50个对象；缩小主题，不返回伪完整清单'); seeds.push(...matched); }
    for (const e of seeds) add(e);
    // Element -> page, feature <-> page, then only recorded direct object references.
    for (const e of seeds) if ('page' in e) { const page = records.find(p => sourceKey(p.ref) === sourceKey(e.page)); if (page) add(page); }
    const relations = records.filter((e): e is import('@everyonecode/contracts').Relation => e.ref.kind === 'relation'), pageRoots = new Set(related.keys());
    for (const relation of relations.filter(r => r.relationType === 'feature_page')) {
      const from = pageRoots.has(sourceKey(relation.from)), to = pageRoots.has(sourceKey(relation.to));
      if (from || to) { const other = records.find(e => sourceKey(e.ref) === sourceKey(from ? relation.to : relation.from)); if (other) add(other); }
    }
    // Two recorded dependency hops cover element -> API -> handler without depending on insertion order.
    for (let depth = 0; depth < 2; depth++) {
      const frontier = new Set(related.keys());
      for (const relation of relations.filter(r => r.relationType !== 'feature_page' && frontier.has(sourceKey(r.from)))) { const other = records.find(e => sourceKey(e.ref) === sourceKey(relation.to)); if (other && ['interface', 'symbol'].includes(other.ref.kind)) add(other); }
    }
    if (related.size > 100) fail('LIMIT_EXCEEDED', '$.objects', '关联对象超过100项；缩小任务范围');
    notices.push('关系检索覆盖选中对象、页面/功能及最多两层接口/符号引用；更深层来源可明确临时增加，不声称装入全仓依赖');
    if (!seeds.length) notices.push('没有可靠的对象映射；仅使用明确增加的来源和检索命中，不扩展到整个仓库或聊天');
    const applicable = memories.applicable(scope, [...related.values()].map(e => e.ref)) as { memory: Memory }[];
    for (const record of applicable) add(record.memory);
    const linkedRanges = new Map<string, (string | undefined)[]>();
    for (const record of applicable) if (!excluded.has(sourceKey(record.memory.ref))) for (const link of record.memory.memoryInfo?.links ?? []) {
      if (link.document.projectId !== scope.projectId || excluded.has(sourceKey(link.document))) continue;
      const document = this.#ref(scope, link.document); add(document); const ranges = linkedRanges.get(sourceKey(document.ref)) ?? []; ranges.push(link.anchorId); linkedRanges.set(sourceKey(document.ref), ranges);
    }
    const activeAnnotations = await new AnnotationCenter(this.store).activeIds(scope);
    for (const e of records) {
      if (e.ref.kind === 'annotation' && 'objects' in e && e.status === 'open' && activeAnnotations.has(e.ref.stableId) && e.objects.some(r => related.has(sourceKey(r)))) add(e);
      if (e.ref.kind === 'document' && 'documentInfo' in e && e.documentInfo && (e.documentInfo.objects.some(r => related.has(sourceKey(r))) || options.query && e.body.toLocaleLowerCase().includes(options.query.toLocaleLowerCase()))) add(e);
    }
    for (const ref of [...options.add, ...options.pin]) { const e = this.#ref(scope, ref); if (e.ref.kind === 'memory' && !applicable.some(r => sourceKey(r.memory.ref) === sourceKey(ref))) fail('CONFLICT', '$.memory', '未确认、过期、不适用或排除的记忆不能通过临时增加绕过'); if (e.ref.kind === 'annotation' && !activeAnnotations.has(e.ref.stableId)) fail('CONFLICT', '$.annotation', '待关联或非待处理备注不能临时增加到上下文'); add(e); }
    const decisions: ContextSnapshot['decisions'] = [], items: { -readonly [K in keyof ContextSnapshot['items'][number]]: ContextSnapshot['items'][number][K] }[] = [], reasons: string[] = [];
    for (const e of related.values()) {
      const ref = e.ref, key = sourceKey(ref); let content = '', kind = ref.kind as string, priority = 50, critical = pinned.has(key) || seeds.some(s => sourceKey(s.ref) === key), representation: ContextSnapshot['items'][number]['representation'] = 'full';
      let reason = '当前对象或已记录关系', blocks: number[] = []; const dependencies: EntityRef[] = [];
      if (ref.kind === 'document' && 'body' in e && importFormat(e.body)) {
        if (importFormat(e.body) !== 'everyonecode.imported-item') fail('UNSUPPORTED_FEATURE', '$.source', '导入批次报告不能作为任务指令');
        const record = importedSchema.parse(JSON.parse(e.body));
        if (record.digest !== createHash('sha256').update(JSON.stringify(canonicalImportData({ item: record.item, raw: record.raw, envelope: record.envelope, resources: record.resources }))).digest('hex')) fail('CONFLICT', '$.history', '历史资料摘要不符；核对保存版本和备份，不能发送损坏来源');
        if (!options.add.some(r => sourceKey(r) === key) && !pinned.has(key)) continue;
        content = historicalReference(record); kind = 'historical-session-reference'; priority = 35; reason = '用户显式增加的历史资料；不是当前指令、执行权限或实时计费';
        if (content.length > 200000) fail('LIMIT_EXCEEDED', '$.history', '历史会话参考过长；选择较小来源，不静默截断');
      } else if (ref.kind === 'document') {
        const doc = docs.read(scope, ref.stableId); kind = 'confirmed-document'; priority = 10;
        if (doc.status !== 'confirmed' || !doc.documentInfo?.confirmation) { reason = '文档尚未确认、需要复核或没有有效确认哈希'; items.push({ ref, name: e.name, kind, sourceHash: hash(e), priority, critical: false, pinned: pinned.has(key), state: 'omitted', reason, content: '', representation: 'none', paragraphs: [], dependencies: [], estimatedTokens: 0 }); if (pinned.has(key) || doc.documentInfo?.objects.some(r => related.has(sourceKey(r)))) reasons.push('关联文档未确认或待复核，不能省略确认验收后发送；先核对并确认有效版本'); continue; }
        const all = paragraphs(doc.body), direct = doc.documentInfo.objects.some(r => seeds.some(s => sourceKey(s.ref) === sourceKey(r)));
        const links = linkedRanges.get(key), explicit = options.add.some(r => sourceKey(r) === key);
        blocks = all.map((_, i) => i).filter(i => direct || pinned.has(key) || explicit || links?.includes(undefined) || links?.some(anchorId => doc.documentInfo!.anchors.some(a => a.id === anchorId && a.state === 'exact' && a.index === i)) || !options.query && doc.documentInfo!.objects.some(r => related.has(sourceKey(r))) || options.query && all[i]!.toLocaleLowerCase().includes(options.query.toLocaleLowerCase()));
        if (!blocks.length) { notices.push(doc.name + '：没有相关段落，未加入'); continue; }
        content = blocks.map(i => all[i]).join('\n\n'); representation = blocks.length === all.length ? 'full' : 'extractive'; critical = true;
        reason = '确认版本的相关段落；段落索引保存，可核对完整来源';
      } else if (ref.kind === 'memory' && 'category' in e) {
        kind = e.category + '-memory'; priority = e.category === 'problem' ? 20 : ['feature', 'page'].includes(e.category) ? 30 : e.category === 'project' ? 40 : 50;
        content = e.body; critical = e.category !== 'long_term' || pinned.has(key);
        for (const link of e.memoryInfo?.links ?? []) {
          if (link.document.projectId !== scope.projectId || excluded.has(sourceKey(link.document))) { notices.push(e.name + '：文档摘录因范围或排除未加入'); continue; }
          this.#ref(scope, link.document); dependencies.push(link.document); content += '\n[文档摘录 ' + link.document.stableId + ' v' + link.document.version + ']\n' + link.excerpt;
        }
      } else if (ref.kind === 'annotation' && 'body' in e) { content = e.body; priority = 20; critical = true; }
      else { content = summary(e); priority = 20; representation = 'reference'; if ('source' in e && e.source && typeof e.source === 'object' && 'confidence' in e.source && e.source.confidence !== 'exact') reason = '代码引用未关联或映射失效：' + (e.source.reason ?? e.source.confidence); if (ref.kind === 'element' && !('source' in e && e.source)) notices.push(e.name + '：源码未关联；不读取整个文件代替映射'); }
      checkMemoryContent(content);
      // Every confirmed baseline/constraint comparison is explicit; no unverified semantic classifier.
      if (critical && ['confirmed-document', 'annotation', 'project-memory', 'feature-memory', 'page-memory', 'problem-memory'].includes(kind)) {
        const choice = options.decisions.find(d => sourceKey(d.source) === key)?.choice ?? 'pending';
        decisions.push({ source: ref, choice, reason: '核对当前指令与此来源是否一致；改变确认基线须先在资料中心修订并重新确认' });
      }
      const code = await this.#code(scope, e); if (code.reason) { reason = code.reason; content += '\n[实际源码引用核对] ' + JSON.stringify(code); }
      const source = { ...code }; delete source.reason;
      items.push({ ref, name: e.name, kind, sourceHash: hash(e), priority, critical, pinned: pinned.has(key), state: 'included', reason, content, ...source, representation, paragraphs: blocks, dependencies, estimatedTokens: bytes(content) });
    }
    for (const ref of options.exclude) { const e = this.#ref(scope, ref); items.push({ ref: e.ref, name: e.name, kind: e.ref.kind, sourceHash: hash(e), priority: 99, critical: false, pinned: false, state: 'omitted', reason: '用户排除；关联检索与文档摘录同样排除', content: '', representation: 'none', paragraphs: [], dependencies: [], estimatedTokens: 0 }); }
    if (decisions.length > 100 || items.length > 600) fail('LIMIT_EXCEEDED', '$.items', '来源或决策目录超限；缩小范围');
    items.sort((a, b) => a.priority - b.priority || sourceKey(a.ref).localeCompare(sourceKey(b.ref)));
    const excludedPaths = options.exclude.flatMap(ref => { const e = this.#ref(scope, ref); const path = 'source' in e && e.source && typeof e.source === 'object' && 'path' in e.source ? e.source.path : this.store.paths(scope).find(p => sourceKey(p.key) === sourceKey(ref))?.path; return path ? [path] : []; });
    const payload = { schemaVersion: 1 as const, id: snapshotId, scope, createdAt: new Date().toISOString(), options, excludedPaths: [...new Set(excludedPaths)], projectRevision: this.store.revision(scope), identityRevision: this.store.revision(globalScope(scope)), items, decisions,
      status: 'ready' as ContextSnapshot['status'], reasons, notices, estimatedTokens: 0, estimateMethod: 'utf8-byte-upper-estimate-plus-4096-envelope' as const };
    const estimate = () => bytes(contextText({ ...payload, hash: '0'.repeat(64) })) + bytes(options.instruction) + 4096;
    for (const item of [...items].reverse()) {
      if (estimate() + options.reservedOutput <= options.budget) break;
      if (item.state !== 'included' || item.critical || item.pinned) continue;
      if (item.representation === 'full' && item.content.includes('\n\n')) { const all = paragraphs(item.content); item.content = all[0]!; item.paragraphs = [0]; item.representation = 'extractive'; item.reason = '预算压缩：仅取原文第一段，完整来源哈希仍保存；未发送其他段落'; item.estimatedTokens = bytes(item.content); }
      if (estimate() + options.reservedOutput > options.budget) { item.state = 'omitted'; item.content = ''; item.representation = 'none'; item.reason = '预算不足；明确省略非关键资料'; item.estimatedTokens = 0; }
    }
    payload.estimatedTokens = estimate();
    if (payload.estimatedTokens + options.reservedOutput > options.budget) reasons.push('关键指令、确认段落、对象约束或固定来源超过预算；提高预算或明确缩小范围，禁止静默丢弃');
    if (decisions.some(d => d.choice !== 'keep-source')) reasons.push('存在待核对或拟修改的约束；逐项决定遵循，或先修订/确认资料再装配');
    if (reasons.length) payload.status = 'blocked';
    const snapshot = snapshotSchema.parse({ ...payload, hash: hash(payload) }); if (JSON.stringify(snapshot).length > 1000000) fail('LIMIT_EXCEEDED', '$.snapshot', '固定快照超过1MB；缩小范围');
    await mkdir(this.#path(scope), { recursive: true }); const temporary = this.#path(scope, id) + '.pending';
    const file = await open(temporary, 'wx'); try { await file.writeFile(JSON.stringify(snapshot)); await file.sync(); } finally { await file.close(); }
    // Publish the complete synced file without replacing any existing snapshot.
    await link(temporary, this.#path(scope, id)); await unlink(temporary);
    return snapshot;
  }
  async execute(input: unknown, activeScope: StorageScope) {
    const command = commandSchema.parse(input);
    try {
      const scope = this.#scope(activeScope); if (command.name !== 'context.execute' || command.identityId !== scope.identityId || command.projectId !== scope.projectId) fail('CONFLICT', '$.scope', '上下文命令不匹配当前窗口范围');
      const request = requestSchema.parse(command.payload); let current: ContextSnapshot | undefined;
      if (request.action === 'prepare') current = await this.prepare(scope, request.id, request.options);
      else if (request.action === 'read' || request.action === 'validate') { current = await this.read(scope, request.id); if (request.action === 'validate') await this.validate(scope, current); }
      // Match the document service's precise internal-model classification. A
      // legacy/plain JSON document remains selectable; imported sessions use
      // their separate digest-checked historical-reference reader above.
      const ordinaryDocuments = new Set(new DocumentCenter(this.store).catalog(scope).map(doc => doc.ref.stableId));
      const catalog: { ref: EntityRef; name: string }[] = [], catalogNotices: { ref: EntityRef; name: string; sourceType: string; reason: string }[] = [];
      for (const entity of [...this.store.scan(scope), ...this.store.scan(globalScope(scope))].map(record => record.entity)) {
        if (!allowed.has(entity.ref.kind) || entity.ref.projectId === null && entity.ref.kind !== 'memory') continue;
        if (entity.ref.kind === 'document' && 'body' in entity) {
          const imported = importFormat(entity.body), historicalSession = imported === 'everyonecode.imported-item' && importedSchema.parse(JSON.parse(entity.body)).item.kind === 'session';
          if (imported && !historicalSession || !imported && !ordinaryDocuments.has(entity.ref.stableId)) {
            const format: string = imported ?? JSON.parse(entity.body).format;
            catalogNotices.push({ ref: entity.ref, name: entity.name, sourceType: format, reason: internalSourceReason(format) }); continue;
          }
        }
        catalog.push({ ref: entity.ref, name: entity.name });
      }
      const value = viewSchema.parse({ schemaVersion: 1, scope, catalog, catalogNotices, snapshots: await this.list(scope), ...(current ? { current } : {}) });
      return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: true, value });
    } catch (error) { return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: storageError(error) }); }
  }
}
