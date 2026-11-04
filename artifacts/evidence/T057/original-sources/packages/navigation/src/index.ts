import { createHash } from 'node:crypto';
import { commandSchema, commandResultSchema, entitySchema, fail, type EntityOf } from '@everyonecode/contracts';
import { createStableId } from '@everyonecode/domain';
import { LocalStore, scopeSchema, type StorageScope } from '@everyonecode/storage';
import { storageError } from '@everyonecode/storage/service';
import { AnnotationCenter, objectKey, type AnnotationTarget } from '@everyonecode/annotations';
import { ApiIndex, apiCommand, type ApiView, type Entry } from '@everyonecode/api-index';
import { checkedFile, boundedRead } from '@everyonecode/project-adapters/react';
import { checkMemoryContent } from '@everyonecode/memory';
import { recordSchema, requestSchema, viewSchema, type NavigationView, type Resolution } from './protocol.js';
export * from './protocol.js';
type RecordData = ReturnType<typeof recordSchema.parse>;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const key = objectKey;
export class BackendNavigation {
  constructor(readonly store: LocalStore, readonly api = new ApiIndex(store)) {}
  #scope(input: unknown) { const s = scopeSchema.parse(input); this.store.revision(s); const p = s.projectId && this.store.get(s, { kind: 'project', stableId: s.projectId }); if (!p || p.archived) fail('CONFLICT', '$.scope', '先选择活动项目'); return s; }
  #root(s: StorageScope) { const m = this.store.projectManagement(s).value as { root?: string; removed?: boolean } | undefined; if (!m?.root || m.removed) fail('CONFLICT', '$.root', '源码根不可用，先恢复原绑定'); return m.root; }
  #read(s: StorageScope) {
    const documents = this.store.scan(s).flatMap(r => { if (r.entity.ref.kind !== 'document') return []; const document = r.entity as EntityOf<'document'>; let data; try { data = JSON.parse(document.body); } catch { return []; } return data?.format === 'everyonecode.backend-navigation' ? [{ document, data: recordSchema.parse(data) }] : []; });
    if (documents.length > 1) fail('CONFLICT', '$.navigation', '重复后端导航资料，保留历史并核对');
    const saved = documents[0]; if (saved && (saved.data.root !== this.#root(s) || saved.data.categories.some(c => c.features.some(f => f.identityId !== s.identityId || f.projectId !== s.projectId || f.kind !== 'feature')) || saved.data.links.some(l => l.target.ref.identityId !== s.identityId || l.target.ref.projectId !== s.projectId))) fail('CONFLICT', '$.navigation', '导航资料范围或原目录不一致；恢复原绑定，不接管同名对象');
    if (saved) { checkMemoryContent(saved.data); const data = saved.data;
      if (new Set(data.categories.map(c => c.interfaceId)).size !== data.categories.length || new Set(data.links.map(l => l.id)).size !== data.links.length || data.links.some(l => !['page','element'].includes(l.target.ref.kind) || l.target.design && (l.target.design.identityId !== s.identityId || l.target.design.projectId !== s.projectId))) fail('CONFLICT', '$.navigation', '重复记录或对象设计越界；保留原资料并核对历史');
    } return saved;
  }
  #write(s: StorageScope, expected: number, edit: (data: RecordData) => RecordData) {
    const saved = this.#read(s), generation = saved?.data.generation ?? 0;
    if (generation !== expected) fail('CONFLICT', '$.generation', '导航版本变化；保留草稿，读取后显式采用最新版本');
    const revision = this.store.revision(s), data = recordSchema.parse({ ...edit(saved?.data ?? { format: 'everyonecode.backend-navigation', schemaVersion: 1, root: this.#root(s), generation: 1, categories: [], links: [] }), generation: generation + 1 });
    checkMemoryContent(data); const body = JSON.stringify(data); if (body.length > 800000) fail('LIMIT_EXCEEDED', '$.navigation', '导航资料超过800000字符；保留旧版，拆分项目');
    const version = saved?.document.ref.version ?? 0;
    this.store.saveBatchAtRevision(s, [{ entity: entitySchema.parse({ schemaVersion: 1, ref: { ...s, kind: 'document', stableId: saved?.document.ref.stableId ?? createStableId(), version: version + 1 }, name: '接口业务分类与后端关联', documentType: 'other', status: 'draft', body }), expectedVersion: version }], revision);
  }
  #catalog(s: StorageScope) { return new AnnotationCenter(this.store).catalog(s); }
  #target(s: StorageScope, target: AnnotationTarget) { const c = this.#catalog(s).find(c => key(c.target.ref) === key(target.ref)); if (!['page', 'element'].includes(target.ref.kind) || target.ref.identityId !== s.identityId || target.ref.projectId !== s.projectId || !c || !same(c.target, target)) fail('CONFLICT', '$.target', '页面/元素或设计版本已变化；读取目录后选择原稳定对象'); return c!; }
  async #freshTarget(s: StorageScope, target: AnnotationTarget) {
    const c = this.#target(s, target);
    const source = c.entity.ref.kind === 'element' ? (c.entity as EntityOf<'element'>).source : undefined;
    if (source && (source.confidence !== 'exact' || createHash('sha256').update(await boundedRead(await checkedFile(this.#root(s), source.path), 4 * 1048576)).digest('hex') !== source.revision)) fail('CONFLICT', '$.target.source', '对象源码映射过期；重新分析并更新映射后再跳转/关联');
    return c;
  }
  #entry(view: ApiView, id: string, version?: number): Entry { const e = view.entries.find(e => e.ref.stableId === id && e.state === 'current'), actual = e && this.store.get(view.scope, {kind:'interface',stableId:e.ref.stableId}); if (!e || !actual || actual.archived || actual.entity.ref.version !== e.ref.version || version !== undefined && version !== e.ref.version) fail('CONFLICT', '$.interface', '接口已移除或版本变化；重新扫描后选择，旧行号不能定位'); return e!; }
  async view(input: unknown): Promise<NavigationView> {
    const scope = this.#scope(input), api = await this.api.view(scope), saved = this.#read(scope), catalog = this.#catalog(scope), data = saved?.data;
    const categories = api.entries.map(e => {
      const override = data?.categories.find(c => c.interfaceId === e.ref.stableId), refs = override?.features ?? api.calls.filter(c => c.state === 'matched' && c.candidates.includes(e.ref.stableId)).flatMap(c => c.objects.filter(o => o.kind === 'feature'));
      const unique = [...new Map(refs.map(r => [key(r), r])).values()], features = unique.flatMap(ref => { const c = catalog.find(c => key(c.target.ref) === key(ref)); return c && c.target.ref.kind === 'feature' ? [{ ref: c.target.ref, name: c.entity.name }] : []; });
      return { interfaceId: e.ref.stableId, features, mode: override ? 'manual' : 'automatic', unavailable: unique.length - features.length };
    });
    const links = (data?.links ?? []).map(link => { const c = catalog.find(c => key(c.target.ref) === key(link.target.ref)), e = api.entries.find(e => e.ref.stableId === link.interfaceId && e.state === 'current'); const current = c && e && c.target.design?.stableId === link.target.design?.stableId; return { link, state: current ? 'current' : 'pending', reason: current ? '用户显式关联；不证明已运行处理函数' : '原对象/设计成员或接口已移除，保留历史；同名对象不会接管' }; });
    return viewSchema.parse({ schemaVersion: 1, scope, generation: data?.generation ?? 0, api, catalog: catalog.map(c => ({ target: c.target, name: c.entity.name, ...(c.targetPlatform ? { platform: c.targetPlatform } : {}) })), categories, links, traces: api.observations.map(o => ({ observation: o.observation, interfaceIds: o.candidates })), message: '分类与映射已读取；Ctrl 点击页面/元素名称查看后端。运行请求、时间候选和静态处理函数分别标示' });
  }
  async resolve(scope: StorageScope, target: AnnotationTarget, view: NavigationView): Promise<Resolution> {
    await this.#freshTarget(scope, target); const candidates = new Map<string, Resolution['candidates'][number]>(), diagnostics: string[] = [];
    const add = (id: Entry['ref']['stableId'], reliable: boolean, reason: string, event: string) => { const c = candidates.get(id); candidates.set(id, { interfaceId: id, reliable: reliable || !!c?.reliable, reasons: [...new Set([...(c?.reasons ?? []), reason])], events: [...new Set([...(c?.events ?? []), ...(event ? [event] : [])])] }); };
    for (const c of view.api.calls.filter(c => c.objects.some(o => key(o) === key(target.ref)))) for (const id of c.candidates) add(id, c.state === 'matched' && !view.api.stale, '源码调用 ' + c.call.source.path + ' · ' + c.state, c.call.event || c.call.owner);
    for (const l of view.links.filter(l => key(l.link.target.ref) === key(target.ref))) { if (l.state === 'current' && !view.api.stale) add(l.link.interfaceId, true, '用户显式关联：' + l.link.reason, l.link.event); else diagnostics.push(l.reason + '；若源码变化先刷新索引'); }
    if (view.api.stale) diagnostics.push('源码已变化，禁止按旧位置直达；先扫描接口与逻辑结构');
    const list = [...candidates.values()]; return { target, branch: list.length === 1 && list[0]!.reliable ? 'direct' : list.length ? 'candidates' : 'unmapped', candidates: list, diagnostics };
  }
  async #open(scope: StorageScope, api: ApiView, id: string, version: number) {
    if (api.stale) fail('CONFLICT', '$.source', '接口索引过期，先扫描后重新选择；禁止按旧行号跳转'); const entry = this.#entry(api, id, version);
    const result = commandResultSchema.parse(await this.api.execute(apiCommand(scope, { action: 'locate', source: entry.definition.handler ?? entry.definition.source }), scope)); if (!result.ok) fail('CONFLICT', '$.source', result.error.message);
    const located = result.value && typeof result.value === 'object' && 'located' in result.value ? result.value.located as { source: Entry['definition']['source']; excerpt: string } : undefined;
    if (!located) fail('CONFLICT', '$.source', '处理函数定位未返回，重新扫描后重试');
    return { interfaceId: id, ...located! };
  }
  async execute(input: unknown, activeScope: StorageScope) {
    const command = commandSchema.parse(input);
    try {
      const scope = this.#scope(activeScope); if (command.name !== 'navigation.execute' || command.identityId !== scope.identityId || command.projectId !== scope.projectId) fail('CONFLICT', '$.scope', '后端导航须匹配当前窗口身份与项目'); const request = requestSchema.parse(command.payload);
      let view = await this.view(scope), resolution: Resolution | undefined, opened;
      if (request.action === 'classify') {
        this.#entry(view.api, request.id, request.expectedVersion);
        if (new Set(request.features.map(key)).size !== request.features.length) fail('INVALID_VALUE', '$.features', '业务分类不能重复');
        for (const f of request.features) if (f.identityId !== scope.identityId || f.projectId !== scope.projectId || f.kind !== 'feature' || !view.catalog.some(c => same(c.target.ref, f))) fail('CONFLICT', '$.features', '功能版本或范围变化，读取后重选');
        this.#write(scope, request.expectedGeneration, d => ({ ...d, categories: [...d.categories.filter(c => c.interfaceId !== request.id), ...(request.automatic ? [] : [{ interfaceId: request.id, features: request.features }])] }));
      }
      if (request.action === 'link') {
        if (!request.event.trim() || !request.reason.trim()) fail('INVALID_VALUE', '$.reason', '建立关联须填写真实事件和核对依据');
        await this.#freshTarget(scope, request.target); const latest = await this.api.view(scope); this.#entry(latest, request.interfaceId, request.expectedVersion); if (latest.stale) fail('CONFLICT', '$.source', '源码变化，重新扫描后建立关联');
        this.#write(scope, request.expectedGeneration, d => { if (d.links.some(l => l.id === request.id)) fail('CONFLICT', '$.id', '关联ID已存在，读取原记录核对，不重放未知结果'); return { ...d, links: [...d.links, { id: request.id, target: request.target, interfaceId: request.interfaceId, event: request.event, reason: request.reason, createdAt: new Date().toISOString() }] }; });
      }
      if (request.action === 'unlink') this.#write(scope, request.expectedGeneration, d => { if (!d.links.some(l => l.id === request.id)) fail('CONFLICT', '$.id', '关联已变化，读取最新资料'); return { ...d, links: d.links.filter(l => l.id !== request.id) }; });
      if (request.action === 'resolve') { resolution = await this.resolve(scope, request.target, view); if (resolution.branch === 'direct') { const id = resolution.candidates[0]!.interfaceId; opened = await this.#open(scope, view.api, id, this.#entry(view.api, id).ref.version); } }
      if (request.action === 'open') opened = await this.#open(scope, view.api, request.id, request.expectedVersion);
      view = await this.view(scope); return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: true, value: viewSchema.parse({ ...view, ...(resolution ? { resolution } : {}), ...(opened ? { opened } : {}) }) });
    } catch (error) { return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: storageError(error) }); }
  }
}
