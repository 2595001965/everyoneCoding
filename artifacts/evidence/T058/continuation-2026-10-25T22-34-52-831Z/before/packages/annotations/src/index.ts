import { createHash } from 'node:crypto';
import { lstat, readFile, realpath } from 'node:fs/promises';
import { resolve, relative, isAbsolute } from 'node:path';
import { commandSchema, commandResultSchema, entitySchema, fail, type Annotation, type Entity, type EntityOf, type EntityRef, type ElementSelection, type SourceLocation } from '@everyonecode/contracts';
import { createStableId, entityReferences } from '@everyonecode/domain';
import { LocalStore, scopeSchema, type StorageScope } from '@everyonecode/storage';
import { storageError } from '@everyonecode/storage/service';
import { DesignEngine, componentInstances, planConversion } from '@everyonecode/design-engine';
import { MemoryCenter, checkMemoryContent } from '@everyonecode/memory';
import { objectKey, requestSchema, targetSchema, viewSchema, type AnnotationTarget } from './protocol.js';
export * from './protocol.js';
type Update = { entity: Entity; expectedVersion: number; archived?: boolean };
const keyOf = (ref: EntityRef) => ({ kind: ref.kind, stableId: ref.stableId });
const supported = new Set(['project', 'feature', 'page', 'element', 'interface', 'symbol', 'document', 'memory']);
function is<K extends EntityRef['kind']>(e: Entity, kind: K): e is EntityOf<K> { return e.ref.kind === kind; }
const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
// Generator and running inspector have different adapter/anchor descriptions of
// the same verified file. Their shared evidence is the relative path and hash.
const sameSource = (a: SourceLocation, b?: SourceLocation) => b?.confidence === 'exact' && a.confidence === 'exact' && a.path === b.path && a.revision === b.revision;
const retainedSourceIdentity = (a: SourceLocation, b: SourceLocation | undefined, stableId: string, designed: boolean) => sameSource(a, b) || b?.confidence === 'exact' && a.confidence === 'exact' && (designed || a.symbolId === stableId && b.symbolId === stableId || a.adapter === b.adapter && Boolean(a.anchor) && a.anchor === b.anchor);
export class AnnotationCenter {
  constructor(readonly store: LocalStore) {}
  // Read-only canonical design projections for dependent indexing services.
  // Membership comes from current designs, not old persisted projections.
  catalog(input: unknown) { return this.#catalog(this.#scope(input)); }
  #scope(input: unknown) { const scope = scopeSchema.parse(input); this.store.revision(scope); if (!scope.projectId) fail('CONFLICT', '$.scope', '请先选择项目，再编辑对象备注'); return scope; }
  #designs(scope: StorageScope) { const engine = new DesignEngine(this.store); return engine.list(scope).map(d => engine.read(scope, d.id).state.design); }
  #catalog(scope: StorageScope) {
    const records = this.store.scan(scope), designs = this.#designs(scope);
    const entries = new Map<string, { target: AnnotationTarget; entity: Entity; targetPlatform?: 'web' | 'android' | 'ios' }>();
    const oldDesignKeys = new Set(records.flatMap(r => is(r.entity, 'annotation') && r.entity.annotationInfo?.design ? r.entity.objects.map(objectKey) : []));
    for (const { entity } of records) if (supported.has(entity.ref.kind) && !('designOrigin' in entity && entity.designOrigin) && !oldDesignKeys.has(objectKey(entity.ref))) entries.set(objectKey(entity.ref), { target: { ref: entity.ref }, entity, ...('target' in entity && typeof entity.target === 'string' ? { targetPlatform: entity.target } : {}) });
    const add = (entity: Entity, design: EntityRef & { kind: 'document' }, platform: 'web' | 'android' | 'ios') => {
      const existing = this.store.get(scope, keyOf(entity.ref)); if (existing?.archived) return;
      const ref = existing?.entity.ref ?? entity.ref;
      const previous = entries.get(objectKey(ref)); if (previous?.target.design && previous.target.design.stableId !== design.stableId) fail('CONFLICT', '$.design', '多个设计声明同一稳定对象；保留资料并修复身份冲突');
      const runtimeSource = existing && is(existing.entity, 'element') && existing.entity.designOrigin?.version === design.version && existing.entity.source?.confidence === 'exact' && existing.entity.source.symbolId === ref.stableId ? existing.entity.source : undefined;
      entries.set(objectKey(ref), { target: { ref, design }, entity: entitySchema.parse({ ...entity, ref, designOrigin: design, ...(runtimeSource ? { source: runtimeSource } : {}) }), targetPlatform: platform });
    };
    for (const design of designs) {
      for (const page of design.pages) {
        const pageRef = { ...design.ref, kind: 'page' as const, stableId: page.id, version: 1 };
        add(entitySchema.parse({ schemaVersion: 1, ref: pageRef, name: page.name, target: design.target, route: page.route }), design.ref, design.target);
        // Occurrences include shared template descendants. A template gets one stable identity,
        // while insertion paths stay in the influence list, never renamed into new identities.
        const occurrences = planConversion(design, design.target).occurrences.filter(o => o.pageId === page.id);
        const nodeIds = new Set(occurrences.map(o => o.templateNodeId));
        function collect(id: string) { const n = design.nodes.find(n => n.id === id); if (!n || nodeIds.has(n.id)) return; nodeIds.add(n.id); n.children.forEach(collect); if (n.instance) collect(n.instance.componentId); }
        if (!occurrences.length) collect(page.rootNodeId);
        for (const id of nodeIds) {
          const node = design.nodes.find(n => n.id === id)!;
          if (entries.get('element:' + id)?.target.design) continue;
          const source = design.sources.find(s => s.nodeId === id)?.location;
          add(entitySchema.parse({ schemaVersion: 1, ref: { ...pageRef, kind: 'element', stableId: id }, name: node.name, page: pageRef,
            ...(typeof node.props.text === 'string' ? { displayText: node.props.text } : {}), ...(source ? { source } : {}) }), design.ref, design.target);
        }
      }
    }
    if (entries.size > 1000) fail('LIMIT_EXCEEDED', '$.catalog', '对象目录超过1000项；请拆分项目，不返回不完整目录');
    return [...entries.values()];
  }
  #resolve(scope: StorageScope, input: unknown, writes: Update[]) {
    const target = targetSchema.parse(input);
    if (target.ref.identityId !== scope.identityId || target.ref.projectId !== scope.projectId) fail('CONFLICT', '$.target', '对象不在当前身份/项目');
    const entry = this.#catalog(scope).find(e => objectKey(e.target.ref) === objectKey(target.ref));
    if (!entry || !equal(entry.target, target)) fail('CONFLICT', '$.target', '对象或设计版本已变化；保留草稿，刷新目录后重新选择');
    const add = (entity: Entity) => {
      const duplicate = writes.find(w => objectKey(w.entity.ref) === objectKey(entity.ref)); if (duplicate) return duplicate.entity;
      const saved = this.store.get(scope, keyOf(entity.ref)); if (saved?.archived) fail('CONFLICT', '$.target', '对象已归档；先核对原对象');
      if (saved && equal({ ...saved.entity, ref: entity.ref }, entity)) return saved.entity;
      const expected = saved?.entity.ref.version ?? 0, next = entitySchema.parse({ ...entity, ref: { ...entity.ref, version: expected + 1 } }); writes.push({ entity: next, expectedVersion: expected }); return next;
    };
    let entity = entry.entity;
    if (is(entity, 'element')) {
      const p = this.#catalog(scope).find(e => objectKey(e.target.ref) === objectKey((entity as EntityOf<'element'>).page)); if (!p) fail('CONFLICT', '$.page', '元素所属页面已不可用');
      const page = add(p.entity); entity = entitySchema.parse({ ...entity, page: page.ref });
    }
    return { entity: add(entity), ...(entry.target.design ? { design: entry.target.design } : {}) };
  }
  #selection(scope: StorageScope, entity: Entity, selection?: ElementSelection) {
    if (!selection) return;
    if (selection.identityId !== scope.identityId || selection.projectId !== scope.projectId || selection.confidence !== 'exact' || !is(entity, 'element') || selection.stableId !== entity.ref.stableId) fail('CONFLICT', '$.selection', '运行实例没有可靠的当前稳定对象关联；保留为待关联，不按名称猜测');
    const design = entity.designOrigin && this.#designs(scope).find(d => d.ref.stableId === entity.designOrigin?.stableId);
    const sharedPage = design && planConversion(design, design.target).occurrences.some(o => o.pageId === selection.page.stableId && o.templateNodeId === entity.ref.stableId);
    if (objectKey(selection.page) !== objectKey(entity.page) && !sharedPage) fail('CONFLICT', '$.page', '运行实例不属于所选页面/共享组件；重新定位');
    const page = this.#catalog(scope).find(e => objectKey(e.target.ref) === objectKey(selection.page));
    if (page?.targetPlatform !== selection.target || !entity.source || !selection.sources.some(s => sameSource(s, entity.source))) fail('CONFLICT', '$.selection', '运行平台/源码与当前对象不一致；重新定位后关联');
  }
  #objects(scope: StorageScope, entity: Entity, writes: Update[], selection?: ElementSelection) {
    const objects = [entity.ref];
    if (selection) { const target = this.#catalog(scope).find(c => objectKey(c.target.ref) === objectKey(selection.page))?.target; if (!target) fail('CONFLICT', '$.page', '运行页面已不可用'); const page = this.#resolve(scope, target, writes).entity; objects.push(page.ref); }
    return objects;
  }
  async #sourceCurrent(scope: StorageScope, source: EntityOf<'element'>['source']) {
    if (!source || source.confidence !== 'exact') return false;
    try {
      const metadata = this.store.projectManagement(scope).value as { root?: string; removed?: boolean } | undefined;
      if (!metadata?.root || metadata.removed) return false;
      const root = await realpath(metadata.root); if (root !== metadata.root || (await lstat(metadata.root)).isSymbolicLink()) return false; let path = root;
      if (source.path.split(/[\\/]/).some(p => /^(?:\.env(?:\..*)?|node_modules|\.git|secrets?|credentials?|.*\.(?:pem|key|p12|pfx))$/i.test(p))) return false;
      for (const part of source.path.split(/[\\/]/)) { path = resolve(path, part); const rel = relative(root, path); if (isAbsolute(rel) || rel.startsWith('..') || (await lstat(path)).isSymbolicLink() || await realpath(path) !== path) return false; }
      const st = await lstat(path); if (!st.isFile() || st.size > 262144) return false;
      const bytes = await readFile(path); if (bytes.length > 262144) return false;
      return createHash('sha256').update(bytes).digest('hex') === source.revision;
    } catch { return false; }
  }
  async state(scope: StorageScope, note: Annotation) {
    const reasons: string[] = [], catalog = this.#catalog(scope), info = note.annotationInfo;
    if (info?.selection && info.selection.confidence !== 'exact') reasons.push('临时运行实例没有可靠稳定对象；重新定位并显式绑定');
    if (!info && note.source === 'react-preview-v1' && !note.objects.some(o => o.kind === 'element')) reasons.push('旧预览备注只有临时实例；重新定位并显式绑定');
    if (!note.objects.length) reasons.push('没有稳定对象引用；请选择真实对象重新绑定');
    for (const ref of note.objects) {
      const entry = catalog.find(e => objectKey(e.target.ref) === objectKey(ref));
      if (!entry || info?.design && entry.target.design?.stableId !== info.design.stableId) { reasons.push('原对象已删除、归档或设计不再包含它；同名对象不会接管备注'); continue; }
      if (info?.selection && ref.kind === 'element' && (!is(entry.entity, 'element') || !entry.entity.source)) reasons.push('原运行对象的源码映射已移除；重新定位并显式绑定');
      if (ref.kind === 'element' && 'source' in entry.entity && (!info?.design || info.selection) && !await this.#sourceCurrent(scope, entry.entity.source as EntityOf<'element'>['source'])) reasons.push('外部源码已变化或映射无法核对；重新定位并显式绑定');
      if (info?.selection && ref.kind === 'element' && is(entry.entity, 'element') && !info.selection.sources.some(s => retainedSourceIdentity(s, (entry.entity as EntityOf<'element'>).source, ref.stableId, Boolean(info.design)))) reasons.push('原运行映射已经过期；保留原实例来源');
    }
    return { annotation: note, state: reasons.length ? 'pending' as const : 'associated' as const, reasons };
  }
  async activeIds(scope: StorageScope) { const notes = this.store.scan(scope).map(r => r.entity).filter((e): e is Annotation => is(e, 'annotation') && e.status === 'open'); const ids: string[] = []; for (const n of notes) if ((await this.state(scope, n)).state === 'associated') ids.push(n.ref.stableId); return new Set(ids); }
  #note(scope: StorageScope, id: string, expected?: number) { const r = this.store.get(scope, { kind: 'annotation', stableId: id }); if (!r || r.archived || r.entity.ref.kind !== 'annotation' || expected !== undefined && r.entity.ref.version !== expected) fail('CONFLICT', '$.version', '备注版本已变化或不可用；草稿保留，读取当前版本和历史'); return r.entity as Annotation; }
  async view(input: unknown, selected?: AnnotationTarget, id?: string) {
    const scope = this.#scope(input); if (selected && (selected.ref.identityId !== scope.identityId || selected.ref.projectId !== scope.projectId)) fail('CONFLICT', '$.target', '查看目标不在当前身份/项目'); const records = this.store.scan(scope), catalog = this.#catalog(scope);
    const notes = []; for (const { entity } of records) if (is(entity, 'annotation')) notes.push(await this.state(scope, entity));
    if (notes.length > 400) fail('LIMIT_EXCEEDED', '$.notes', '备注超过400条；请整理项目，历史仍保留');
    const related = new Map<string, Entity>(), edges: { from: EntityRef; to: EntityRef; label: string; available: boolean }[] = [];
    const entities = new Map(catalog.map(e => [objectKey(e.target.ref), e.entity])); records.forEach(r => { if (!entities.has(objectKey(r.entity.ref))) entities.set(objectKey(r.entity.ref), r.entity); });
    for (const entity of entities.values()) {
      if (is(entity, 'relation')) { edges.push({ from: entity.from, to: entity.to, label: entity.relationType, available: catalog.some(c => objectKey(c.target.ref) === objectKey(entity.to)) }); continue; }
      for (const ref of entityReferences(entity)) edges.push({ from: entity.ref, to: ref, label: entity.ref.kind, available: catalog.some(c => objectKey(c.target.ref) === objectKey(ref)) || entities.has(objectKey(ref)) && !['element', 'page'].includes(ref.kind) });
    }
    const project = entities.get('project:' + scope.projectId);
    if (project) for (const item of catalog) if (['feature', 'page', 'element', 'interface', 'symbol'].includes(item.target.ref.kind)) edges.push({ from: project.ref, to: item.target.ref, label: 'project_member', available: true });
    const roots = new Set(selected ? [objectKey(selected.ref)] : []);
    const selectedEntity = selected && catalog.find(e => objectKey(e.target.ref) === objectKey(selected.ref))?.entity;
    if (selectedEntity && is(selectedEntity, 'element')) roots.add(objectKey(selectedEntity.page));
    // Feature/page association expands once in each direction. It is many-to-many.
    for (const edge of edges.filter(e => e.label === 'feature_page')) if (roots.has(objectKey(edge.from)) || roots.has(objectKey(edge.to))) { roots.add(objectKey(edge.from)); roots.add(objectKey(edge.to)); }
    const neighbors = new Set(roots);
    for (let depth = 0; depth < 2; depth++) {
      const old = new Set(neighbors);
      for (const edge of edges) {
        if (edge.label === 'project_member' && selected?.ref.kind !== 'project') { if (old.has(objectKey(edge.to))) neighbors.add(objectKey(edge.from)); continue; }
        if (old.has(objectKey(edge.from)) || old.has(objectKey(edge.to))) { neighbors.add(objectKey(edge.from)); neighbors.add(objectKey(edge.to)); }
      }
    }
    for (const key of neighbors) { const e = entities.get(key); if (e) related.set(key, e); }
    if (selected) {
      const memories = new MemoryCenter(this.store); for (const { memory } of memories.applicable(scope, [...roots].flatMap(k => { const e = entities.get(k); return e && this.store.get(scope, keyOf(e.ref)) ? [this.store.get(scope, keyOf(e.ref))!.entity.ref] : []; }))) {
        related.set(objectKey(memory.ref), memory); neighbors.add(objectKey(memory.ref));
        edges.push({ from: memory.ref, to: selected.ref, label: 'applicable_memory', available: true });
      }
      for (const r of records) if (is(r.entity, 'document') && r.entity.documentInfo?.objects.some(o => roots.has(objectKey(o)))) related.set(objectKey(r.entity.ref), r.entity);
    }
    const instances = [];
    for (const design of this.#designs(scope)) if (selected?.design?.stableId === design.ref.stableId) {
      const node = design.nodes.find(n => n.id === selected.ref.stableId);
      const component = node?.instance?.componentId ?? design.components.find(c => c.nodeId === node?.id)?.nodeId;
      const contains = (root: string): boolean => root === node?.id || Boolean(design.nodes.find(n => n.id === root)?.children.some(contains));
      const owner = component ?? design.components.find(c => contains(c.nodeId))?.nodeId;
      if (owner) instances.push(...componentInstances(design, owner).map(i => ({ design: design.ref, ...i })));
    }
    return viewSchema.parse({ schemaVersion: 1, scope, catalog: catalog.map(c => ({ target: c.target, name: c.entity.name, ...(c.targetPlatform ? { targetPlatform: c.targetPlatform } : {}) })), notes,
      ...(id ? { current: this.#note(scope, id) } : {}), history: id ? this.store.history(scope, { kind: 'annotation', stableId: id }).map(r => r.entity) : [], related: [...related.values()],
      problems: records.map(r => r.entity).filter(e => is(e, 'memory') && e.category === 'problem' && !e.memoryInfo?.deleted),
      edges: selected ? edges.filter(e => neighbors.has(objectKey(e.from)) && neighbors.has(objectKey(e.to))) : [], instances,
      message: '已读取真实资料。备注只按稳定 ID 关联；待关联记录不会装入 AI 上下文。历史保留原作者、来源和重新绑定记录。' });
  }
  async execute(input: unknown, activeScope: StorageScope) {
    const command = commandSchema.parse(input);
    try {
      const scope = this.#scope(activeScope);
      if (command.name !== 'annotations.execute' || command.identityId !== scope.identityId || command.projectId !== scope.projectId) fail('CONFLICT', '$.scope', '备注命令必须匹配当前窗口范围');
      const request = requestSchema.parse(command.payload); checkMemoryContent(request); const writes: Update[] = [], baseline = this.store.revision(scope);
      let selected: AnnotationTarget | undefined = 'target' in request && typeof request.target === 'object' ? request.target : undefined; const id: string | undefined = 'id' in request && request.action !== 'create-page' ? request.id : undefined;
      if (request.action === 'create-page') {
        if (this.#catalog(scope).length >= 1000) fail('LIMIT_EXCEEDED', '$.catalog', '对象目录已达1000项；整理项目后再登记页面');
        if (!request.name.trim() || !request.route.trim()) fail('INVALID_VALUE', '$.page', '填写页面范围名称和路径；这是手工检查范围，不代表识别出的路由');
        if (this.store.get(scope, { kind: 'page', stableId: request.id }) || this.#catalog(scope).some(c => c.target.ref.kind === 'page' && c.target.ref.stableId === request.id)) fail('CONFLICT', '$.id', '页面登记 ID 已存在；读取目录核对，不重复创建');
        const entity = entitySchema.parse({ schemaVersion: 1, ref: { ...scope, kind: 'page', stableId: request.id, version: 1 }, name: request.name, route: request.route, target: request.target });
        writes.push({ entity, expectedVersion: 0 }); selected = { ref: entity.ref };
      } else if (request.action === 'create' || request.action === 'create-runtime') {
        if (this.store.scan(scope).filter(r => is(r.entity, 'annotation')).length >= 400) fail('LIMIT_EXCEEDED', '$.notes', '当前项目已达400条备注；请整理归档后再创建，历史保留');
        checkMemoryContent(request.body); if (!request.body.trim()) fail('INVALID_VALUE', '$.body', '备注正文不能为空');
        const existing = this.store.get(scope, { kind: 'annotation', stableId: request.id });
        if (existing) fail('CONFLICT', '$.id', '创建请求 ID 已存在；读取备注核对，不重复提交');
        const temporary = request.action === 'create-runtime';
        const resolved = this.#resolve(scope, request.action === 'create-runtime' ? request.page : request.target, writes);
        if (request.action === 'create-runtime') {
          const s = request.selection;
          if (s.identityId !== scope.identityId || s.projectId !== scope.projectId || !s.runtimeId || s.confidence === 'exact' || !is(resolved.entity, 'page') || objectKey(s.page) !== objectKey(resolved.entity.ref) || resolved.entity.target !== s.target) fail('CONFLICT', '$.selection', '临时运行备注需要同项目、同端、同页面检查范围及未确认的实际实例；可靠映射请使用对象备注');
          selected = request.page;
        } else this.#selection(scope, resolved.entity, request.selection);
        const now = new Date().toISOString();
        const note = entitySchema.parse({ schemaVersion: 1, ref: { ...scope, kind: 'annotation', stableId: id, version: 1 }, name: temporary ? '运行元素待关联备注' : '对象备注', body: request.body, objects: temporary ? [resolved.entity.ref] : this.#objects(scope, resolved.entity, writes, request.selection), authorId: scope.identityId, source: request.source, createdAt: now, status: request.status ?? 'open', annotationInfo: { schemaVersion: 1, problems: [], ...(resolved.design ? { design: resolved.design } : {}), ...(request.selection ? { selection: request.selection } : {}), provenance: [{ operation: 'create', timestamp: now, reason: request.source, previous: [], ...(resolved.design ? { design: resolved.design } : {}), ...(request.selection ? { selection: request.selection } : {}) }] } });
        writes.push({ entity: note, expectedVersion: 0 });
      } else if (request.action === 'feature-page') {
        const feature = this.#resolve(scope, request.feature, writes).entity, page = this.#resolve(scope, request.page, writes).entity;
        if (feature.ref.kind !== 'feature' || page.ref.kind !== 'page') fail('INVALID_VALUE', '$.relation', '请选择功能与页面');
        const existing = this.store.scan(scope).map(r => r.entity).filter((e): e is EntityOf<'relation'> => is(e, 'relation') && e.relationType === 'feature_page' && objectKey(e.from) === objectKey(feature.ref) && objectKey(e.to) === objectKey(page.ref));
        if (existing.length > 1) fail('CONFLICT', '$.relation', '存在重复功能关系；先在资料中心核对');
        if (request.linked && !existing.length) writes.push({ expectedVersion: 0, entity: entitySchema.parse({ schemaVersion: 1, name: '功能与页面关联', ref: { ...scope, kind: 'relation', stableId: createStableId(), version: 1 }, relationType: 'feature_page', from: feature.ref, to: page.ref }) });
        if (!request.linked && existing[0]) writes.push({ entity: { ...existing[0], ref: { ...existing[0].ref, version: existing[0].ref.version + 1 } }, expectedVersion: existing[0].ref.version, archived: true });
        selected = request.page;
      } else if (request.action !== 'read') {
        const note = this.#note(scope, request.id, request.expectedVersion), info = note.annotationInfo ?? { schemaVersion: 1 as const, problems: [], provenance: [] };
        let next: Annotation = { ...note, ref: { ...note.ref, version: note.ref.version + 1 } };
        const operation: 'edit' | 'rebind' | 'problems' = request.action; let reason = '用户编辑备注';
        if (request.action === 'edit') { checkMemoryContent(request.body); if (!request.body.trim()) fail('INVALID_VALUE', '$.body', '备注正文不能为空'); next = { ...next, body: request.body, status: request.status }; }
        else if (request.action === 'problems') {
          for (const ref of request.problems) { const memory = new MemoryCenter(this.store).read(scope, ref.stableId).memory as EntityOf<'memory'>; if (memory.category !== 'problem' || memory.ref.version !== ref.version || ref.identityId !== scope.identityId || ref.projectId !== scope.projectId) fail('CONFLICT', '$.problems', '问题记忆已变化或不属于当前项目'); }
          next = { ...next, annotationInfo: { ...info, problems: request.problems } }; reason = '用户更新问题记忆关联';
        } else {
          const resolved = this.#resolve(scope, request.target, writes); this.#selection(scope, resolved.entity, request.selection);
          const kept = { schemaVersion: info.schemaVersion, problems: info.problems, provenance: info.provenance };
          next = { ...next, objects: this.#objects(scope, resolved.entity, writes, request.selection), annotationInfo: { ...kept, ...(resolved.design ? { design: resolved.design } : {}), ...(request.selection ? { selection: request.selection } : {}) } }; reason = request.reason;
        }
        const provenance = [...info.provenance, { operation, timestamp: new Date().toISOString(), reason, previous: note.objects, ...(info.design ? { design: info.design } : {}), ...(info.selection ? { selection: info.selection } : {}) }].slice(-100);
        next = { ...next, annotationInfo: { ...(next.annotationInfo ?? info), provenance } }; writes.push({ entity: entitySchema.parse(next), expectedVersion: request.expectedVersion });
      }
      if (writes.length) { if (this.store.scan(scope).length + writes.filter(w => w.expectedVersion === 0).length > 2000) fail('LIMIT_EXCEEDED', '$.scope', '项目对象已达范围扫描上限；整理后再写入，当前事务未提交'); this.store.saveBatchAtRevision(scope, writes, baseline); }
      const value = await this.view(scope, selected, id);
      return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: true, value });
    } catch (error) { return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: storageError(error) }); }
  }
}
