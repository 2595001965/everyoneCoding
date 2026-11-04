import { createHash } from 'node:crypto';
import { array, boolean, commandSchema, commandResultSchema, entityRefSchema, entitySchema, enumeration, fail, integer, literal, object, optional, sourceLocationSchema, stableIdSchema, text, type Entity, type EntityOf, type EntityRef, type SourceLocation } from '@everyonecode/contracts';
import { createStableId } from '@everyonecode/domain';
import { LocalStore, scopeSchema, type StorageScope } from '@everyonecode/storage';
import { storageError } from '@everyonecode/storage/service';
import { DesignEngine } from '@everyonecode/design-engine';
import { CodegenUnavailable } from '@everyonecode/codegen-core';
import { AnnotationCenter } from '@everyonecode/annotations';
import { checkMemoryContent } from '@everyonecode/memory';
import { analyze as reactAnalyze, scan, checkedFile, boundedRead } from '@everyonecode/project-adapters/react';
import { reportSchema, type SourceReport } from '@everyonecode/project-adapters/protocol';
import { analyze as flutterAnalyze, flutterReportSchema, type FlutterReport } from '@everyonecode/project-adapters/flutter';
import { reactLogic, dartLogic, type SourceFact } from './source.js';
import { factSchema, generatedSchema, recordSchema, requestSchema, viewSchema, objectKey, type Generated, type Edge, type StructureView } from './protocol.js';
export * from './protocol.js';
type Write = { entity: Entity; expectedVersion: number };
type SourceIndex = { format: 'everyonecode.structure-sources'; schemaVersion: 1; root: string; react?: SourceReport; flutter?: FlutterReport; files: { path: string; hash: string; bytes: number }[]; logic: { path: string; hash: string; facts: SourceFact[] }[] };
const sourceIndexSchema = object({ format: literal('everyonecode.structure-sources'), schemaVersion: literal(1), root: text(1, 2000), react: optional(reportSchema), flutter: optional(flutterReportSchema), files: array(object({ path: text(1, 2000), hash: text(64, 64, /^[a-f0-9]+$/), bytes: integer() }), 5000), logic: array(object({ path: text(1, 2000), hash: text(64, 64, /^[a-f0-9]+$/), facts: array(object({ owner: text(1, 200), fact: factSchema }), 1000) }), 5000) });
const designApiSchema = object({ baseUrl: text(1, 2000), endpoints: array(object({ id: stableIdSchema, name: text(1, 200), method: enumeration(['GET','POST','PUT','PATCH','DELETE']), path: text(1, 1000), resultStateId: optional(stableIdSchema), bodyStateId: optional(stableIdSchema), onLoad: optional(boolean) }), 200) });
const canonical = (v: unknown): unknown => Array.isArray(v) ? v.map(canonical) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)).map(([k, value]) => [k, canonical(value)])) : v;
const hash = (v: unknown) => createHash('sha256').update(typeof v === 'string' || Buffer.isBuffer(v) ? v : JSON.stringify(canonical(v))).digest('hex');
const keyOf = (r: EntityRef) => ({ kind: r.kind, stableId: r.stableId });
const is = <K extends EntityRef['kind']>(e: Entity, k: K): e is EntityOf<K> => e.ref.kind === k;
const unique = <T>(items: T[]) => [...new Map(items.map(i => [JSON.stringify(i), i])).values()];
// Container versions are evidence, not reasons to rewrite unrelated page semantics.
const digest = (g: Generated) => hash({ ...g, owner: { ...g.owner, version: 1 }, dependencies: g.dependencies.map(r => ({ ...r, version: 1 })), edges: g.edges.map(e => ({ ...e, from: { ...e.from, version: 1 }, to: { ...e.to, version: 1 } })), facts: g.facts.map(f => ({ ...f, ...(f.object ? { object: { ...f.object, version: 1 } } : {}), ...(f.design ? { design: { ...f.design, version: 1 } } : {}) })) });
export { digest as structureFingerprint };
const secretPath = (p: string) => p.split('/').some(x => /^(?:\.env(?:\..*)?|\.ssh|\.aws|\.codex|\.agents|secrets?|credentials?|.*\.(?:pem|key|p12|pfx))$/i.test(x));
export class StructureCenter {
  #automaticErrors = new Map<string, string>();
  #active = new Set<string>();
  constructor(readonly store: LocalStore) {}
  async autoRefresh(scope: StorageScope) {
    const key = JSON.stringify(scope);
    if (this.#active.has(key) || this.store.scan(scope).some(r=>r.entity.ref.kind==='changeset'&&'status'in r.entity&&['applying','recovering','failed'].includes(r.entity.status))) return;
    try { if (!this.#records(scope).length || await this.deferAutoRefresh(scope)) return; this.#active.add(key); await this.refresh(scope, true, false); this.#automaticErrors.delete(key); }
    catch { this.#automaticErrors.set(key, '自动索引失败：源码/SDK/版本或容量无法核对；旧结构保留。点击增量更新查看具体失败，修复后重建。'); }
    finally { this.#active.delete(key); }
  }
  #scope(input: unknown) { const s = scopeSchema.parse(input); this.store.revision(s); if (!s.projectId) fail('CONFLICT', '$.scope', '选择项目后提取分层逻辑结构'); return s; }
  // A completed rename already updated its owned references atomically. Do not
  // invalidate one-step undo with a gratuitous background rewrite of derived data.
  // Explicit refresh is always available; real external source/object edits lift this guard.
  async deferAutoRefresh(scope:StorageScope){
    const records=this.store.scan(scope),guards=records.flatMap(r=>{if(r.entity.ref.kind!=='document'||!('body'in r.entity))return[];let v;try{v=JSON.parse(r.entity.body);}catch{return[];}if(v?.format!=='everyonecode.rename'||v.schemaVersion!==1||!records.some(c=>c.entity.ref.kind==='changeset'&&c.entity.name==='全局改名 · '+v.id&&'status'in c.entity&&c.entity.status==='applied'))return[];return[v];});
    if(!guards.length)return false;const snapshot=await this.#scan(scope);if(!snapshot)return false;
    const files=snapshot.raw.filter(f=>/\.[cm]?tsx?$|\.dart$/.test(f.path)).map(f=>({path:f.path,hash:hash(f.bytes)}));
    return guards.some(g=>{const expected=array(object({path:text(1,2000),hash:text(64,64)}),5000).parse(g.sourceBaseline),objects=array(entityRefSchema,2000).parse(g.guardObjects);const current=records.filter(r=>['page','element','feature','relation','interface'].includes(r.entity.ref.kind)||r.entity.ref.kind==='document'&&'body'in r.entity&&(()=>{try{return JSON.parse(r.entity.body)?.format==='everyonecode.design';}catch{return false;}})()).map(r=>r.entity.ref);return JSON.stringify(expected)===JSON.stringify(files)&&JSON.stringify(objects)===JSON.stringify(current);});
  }
  #documents(scope: StorageScope) { return this.store.scan(scope).map(r => r.entity).filter((e): e is EntityOf<'document'> => is(e, 'document')); }
  #records(scope: StorageScope) { return this.#documents(scope).flatMap(document => { let raw; try { raw = JSON.parse(document.body); } catch { return []; } if (raw?.format !== 'everyonecode.structure') return []; const record = recordSchema.parse(raw), g = record.generated;
    const refs = [g.owner, ...g.dependencies, ...g.edges.flatMap(e => [e.from, e.to]), ...g.facts.flatMap(f => [...(f.object ? [f.object] : []), ...(f.design ? [f.design] : [])])];
    if (record.ownerKey !== objectKey(g.owner) || refs.some(r => r.identityId !== scope.identityId || r.projectId !== scope.projectId) || digest(g) !== record.fingerprint) fail('CONFLICT', '$.record', '结构身份、范围或指纹不一致；保留历史，核对兼容版本'); return [{ document, record }]; }); }
  #sourceIndex(scope: StorageScope) { const docs = this.#documents(scope).filter(d => { try { return JSON.parse(d.body)?.format === 'everyonecode.structure-sources'; } catch { return false; } }); if (docs.length > 1) fail('CONFLICT', '$.source', '重复源码索引，先在资料中心核对'); const document = docs[0]; if (!document) return {}; const index: SourceIndex = sourceIndexSchema.parse(JSON.parse(document.body)); checkMemoryContent(index); return { document, index }; }
  async #scan(scope: StorageScope) { const m = this.store.projectManagement(scope).value as { root?: string; removed?: boolean } | undefined; if (!m?.root || m.removed) return undefined; return { root: m.root, raw: await scan(m.root, new AbortController().signal, () => {}, secretPath) }; }
  async #source(scope: StorageScope, previous?: SourceIndex): Promise<SourceIndex | undefined> {
    const snapshot = await this.#scan(scope); if (!snapshot) return undefined; const { root, raw } = snapshot;
    const files = raw.map(f => ({ path: f.path, hash: hash(f.bytes), bytes: f.bytes.length }));
    if (previous?.root === root && JSON.stringify(previous.files) === JSON.stringify(files)) return previous;
    const imported = this.#documents(scope).flatMap(d => { try { const v = JSON.parse(d.body); return v?.format === 'everyonecode.source-import' ? [reportSchema.parse(v.report)] : []; } catch { return []; } });
    const previousReact = previous?.react ?? imported[0];
    const react = raw.some(f => f.path.endsWith('package.json')) ? await reactAnalyze(root, { exclude: secretPath, ...(previousReact ? { previous: previousReact } : {}) }) : undefined;
    const flutter = raw.some(f => f.path.endsWith('pubspec.yaml')) ? await flutterAnalyze(root, { exclude: secretPath, ...(previous?.flutter ? { previous: previous.flutter } : {}) }) : undefined;
    const logic: SourceIndex['logic'] = [];
    for (const f of raw.filter(f => /\.(?:tsx?|jsx?|mjs|cjs|dart)$/.test(f.path))) {
      const h = hash(f.bytes), old = previous?.root === root && previous.logic.find(l => l.path === f.path && l.hash === h); if (old) { logic.push(old); continue; }
      let facts: SourceFact[];
      try { const content = new TextDecoder('utf-8', { fatal: true }).decode(f.bytes); facts = f.path.endsWith('.dart') ? await dartLogic(f.path, content, h) : reactLogic(f.path, content, h); checkMemoryContent(facts); }
      catch (error) { if (error instanceof CodegenUnavailable) throw error; facts = [{ owner: 'module', fact: { kind: 'unknown', label: '源码逻辑无法安全解析或内容被凭据管线拒绝', confidence: 'pending', evidence: '原源码不变；修正语法/敏感数据后重建；不保存源码正文', source: { adapter: f.path.endsWith('.dart') ? 'dart-ast' : 'typescript-ast', adapterVersion: '1', path: f.path, revision: h, anchor: 'unparsed', confidence: 'unavailable', reason: '语法、依赖或内容校验失败' } } }]; }
      logic.push({ path: f.path, hash: h, facts });
    }
    const second = await this.#scan(scope); if (!second || second.root !== root || hash(second.raw.map(f => ({ path: f.path, hash: hash(f.bytes), bytes: f.bytes.length }))) !== hash(files)) fail('CONFLICT', '$.source', '源码在分析期间发生变化；旧结构保留并标记过期，重新重建');
    return { format: 'everyonecode.structure-sources', schemaVersion: 1, root, files, logic, ...(react ? { react } : {}), ...(flutter ? { flutter } : {}) };
  }
  #generate(scope: StorageScope, index?: SourceIndex) {
    const catalog = new AnnotationCenter(this.store).catalog(scope), records = this.store.scan(scope).map(r => r.entity);
    const entities = new Map(catalog.map(c => [objectKey(c.entity.ref), c.entity]));
    const project = entities.get('project:' + scope.projectId)!;
    const designs = new DesignEngine(this.store); const generated: Generated[] = [];
    const edge = (from: EntityRef, to: EntityRef, label: string, evidence: string, source?: SourceLocation): Edge => ({ from, to, label, confidence: 'verified', evidence, ...(source ? { source } : {}) });
    const storedEdges = records.filter((e): e is EntityOf<'relation'> => is(e, 'relation')).filter(e => !['memory', 'document'].includes(e.from.kind)).map(e => {
      const from = entities.get(objectKey(e.from)), to = entities.get(objectKey(e.to));
      return { ...edge(from?.ref ?? e.from, to?.ref ?? e.to, e.relationType, '已持久化的显式对象关系；不代表运行联调已通过'), ...(!from || !to ? { confidence: 'pending' as const, evidence: '关联目标不可用；保留原引用，不按同名替代' } : {}) };
    });
    const basic = (owner: Entity, level: Generated['level']): Generated => ({ owner: owner.ref, name: owner.name, level, facts: [], edges: [], sources: [], dependencies: [owner.ref], summary: '逻辑结构' });
    for (const item of catalog.filter(c => c.entity.ref.kind === 'page')) {
      const page = item.entity as EntityOf<'page'>, g = { ...basic(page, 'page'), target: page.target };
      g.edges.push(edge(project.ref, page.ref, 'project_page', '当前项目/页面目录成员'));
      g.edges.push(...storedEdges.filter(e => objectKey(e.from) === objectKey(page.ref) || objectKey(e.to) === objectKey(page.ref)));
      if (item.target.design) {
        const d = designs.read(scope, item.target.design.stableId).state.design, p = d.pages.find(p => p.id === page.ref.stableId)!;
        let api: ReturnType<typeof designApiSchema.parse> | undefined;
        try { const raw = d.platformExtensions[d.target]?.api; if (raw) api = designApiSchema.parse(raw); } catch { g.facts.push({ kind: 'unknown', label: '设计接口扩展无法解析', confidence: 'pending', evidence: '接口扩展不满足当前生成契约，保留来源并修正', design: d.ref }); }
        const seen = new Set<string>();
        function visit(id: string) { if (seen.has(id)) return; seen.add(id); const n = d.nodes.find(n => n.id === id)!;
          const ref = entities.get('element:' + id)?.ref; if (ref) { g.edges.push(edge(page.ref, ref, 'page_element', '当前设计页面/共享模板成员')); g.facts.push({ kind: 'element', label: `${n.name} (${n.kind})`, confidence: 'verified', evidence: '设计语义节点；不是运行实例', object: ref, design: d.ref, anchor: 'node:' + id }); }
          for (const ev of n.events) { g.facts.push({ kind: 'event', label: `${n.name}: ${ev.trigger} → ${ev.action}`, confidence: ev.action === 'custom' ? 'pending' : 'verified', evidence: ev.action === 'custom' ? '自定义事件行为待核对' : '显式设计事件契约', ...(ref ? { object: ref } : {}), design: d.ref, anchor: `node:${id}:events:${hash(ev)}` }); if (ev.action === 'navigate' && ev.targetId) { const to = entities.get('page:' + ev.targetId)?.ref; if (to && ref) g.edges.push(edge(ref, to, 'navigation', '显式设计导航目标 ID')); } if (ev.action === 'submit') g.facts.push({ kind: 'interface', label: '提交事件的接口绑定需核对', confidence: 'pending', evidence: 'submit 不足以推断业务后端；待 T033 可靠依赖或显式关系', ...(ref ? { object: ref } : {}), design: d.ref }); }
          const stateIds = new Set(n.bindings.map(b => b.stateId)); n.events.filter(e => e.action === 'set-state' && e.targetId).forEach(e => stateIds.add(e.targetId!));
          for (const ev of n.events.filter(e => e.action === 'submit')) { const endpoint = api?.endpoints.find(e => e.id === ev.targetId); for (const state of [endpoint?.bodyStateId, endpoint?.resultStateId]) if (state && d.states.some(s => s.id === state)) stateIds.add(state); }
          for (const ev of n.events.filter(e => e.action === 'submit')) { const endpoint = api?.endpoints.find(e => e.id === ev.targetId); if (endpoint) { g.facts.push({ kind: 'interface', label: `${endpoint.method} ${endpoint.path}`, confidence: 'verified', evidence: '显式设计提交绑定，尚不代表真实请求/后端匹配', design: d.ref, anchor: `api:${endpoint.id}:${hash(endpoint)}`, ...(ref ? { object: ref } : {}) }); const actual = entities.get('interface:' + endpoint.id); if (actual && ref) g.edges.push(edge(ref, actual.ref, 'design_submit', '设计接口 ID 与已登记接口相同')); } }
          for (const stateId of stateIds) { const s = d.states.find(s => s.id === stateId)!; g.facts.push({ kind: 'state', label: s.name, confidence: 'verified', evidence: '设计状态与绑定的稳定 ID；初始值按哈希追踪', design: d.ref, anchor: 'state:' + stateId + ':' + hash(s.initial) }); }
          for (const b of n.bindings) g.facts.push({ kind: 'data', label: `${n.name}: ${b.property} ← ${b.stateId.slice(0, 8)} / ${b.path.join('.')}`, confidence: 'verified', evidence: '显式设计数据绑定；运行值未推断', design: d.ref, anchor: 'binding:' + hash(b) });
          for (const name of ['required','minLength','maxLength','pattern','validator','visible','enabled','dataMode']) if (name in n.props) g.facts.push({ kind: name === 'dataMode' ? 'data' : 'constraint', label: `${n.name}: ${name}`, confidence: 'verified', evidence: '显式设计属性；值按设计来源查阅，不推断运行效果', design: d.ref, anchor: 'node:' + id + ':props:' + name + ':' + hash(n.props[name]) });
          if (n.kind === 'custom' || n.layout.mode === 'custom') g.facts.push({ kind: 'unknown', label: n.name + ' 自定义结构待核对', confidence: 'pending', evidence: '自定义布局/组件无法完整确定逻辑', design: d.ref, anchor: 'node:' + id });
          for (const override of n.instance?.overrides ?? []) if (Object.keys(override.props).length || Object.keys(override.platformExtensions).length) g.facts.push({ kind: 'constraint', label: n.name + ' 实例覆盖', confidence: 'pending', evidence: '共享模板实例覆盖显式保留；平台扩展/属性行为须核对，不冒充模板全局属性', design: d.ref, anchor: 'override:' + hash(override) });
          const src = d.sources.find(s => s.nodeId === id)?.location; if (src) g.sources.push(src);
          n.children.forEach(visit); if (n.instance) visit(n.instance.componentId);
        }
        visit(p.rootNodeId); g.facts.push({ kind: 'navigation', label: page.route, confidence: 'verified', evidence: '当前设计页面的显式路由', design: d.ref, anchor: 'page:' + page.ref.stableId });
      } else g.facts.push({ kind: 'navigation', label: page.route, confidence: 'pending', evidence: '手工登记页面范围，未证明对应真实路由' });
      const elements = catalog.filter(c => is(c.entity, 'element') && c.entity.page.stableId === page.ref.stableId);
      for (const element of elements) {
        const e = element.entity as EntityOf<'element'>; g.edges.push(...storedEdges.filter(x => objectKey(x.from) === objectKey(e.ref) || objectKey(x.to) === objectKey(e.ref)));
        if (!item.target.design) g.edges.push(edge(page.ref, e.ref, 'page_element', '已登记的元素所属页面'));
        if (e.source) { g.sources.push(e.source); const logic = index?.logic.find(l => l.path === e.source?.path && l.hash === e.source.revision);
          const matches = [...(index?.react?.subset ?? []), ...(index?.flutter?.subset ?? [])].filter(n => n.node.id === e.ref.stableId || n.location.path === e.source?.path && n.location.anchor === e.source.anchor);
          const sourceNode = matches.length === 1 ? matches[0] : undefined;
          const owner = sourceNode?.key.split(':')[1]; if (logic && owner) g.facts.push(...logic.facts.filter(f => f.owner === owner).map(f => ({ ...f.fact, object: e.ref }))); else if (!item.target.design) g.facts.push({ kind: 'unknown', label: e.name + ' 源码映射或逻辑索引待核对', confidence: 'pending', evidence: '当前源码哈希/组件范围无法可靠核对；不会按同名重绑或携带整个文件', object: e.ref });
        }
      }
      for (const relation of g.edges.filter(e => e.to.kind === 'interface')) { const api = entities.get(objectKey(relation.to)); if (api && is(api, 'interface')) g.facts.push({ kind: 'interface', label: `${api.method} ${api.route}`, confidence: relation.confidence, evidence: relation.evidence, object: api.ref, ...(api.source ? { source: api.source } : {}) }); }
      g.dependencies.push(...g.edges.flatMap(e => [e.from, e.to])); generated.push(g);
    }
    for (const item of catalog.filter(c => c.entity.ref.kind === 'feature')) {
      const g = basic(item.entity, 'feature'), pages = storedEdges.filter(e => e.label === 'feature_page' && e.from.stableId === item.entity.ref.stableId).map(e => e.to.stableId);
      g.edges.push(edge(project.ref, g.owner, 'project_feature', '当前项目功能目录'), ...storedEdges.filter(e => e.from.stableId === g.owner.stableId || e.to.stableId === g.owner.stableId));
      for (const p of generated.filter(g => g.level === 'page' && pages.includes(g.owner.stableId))) { g.facts.push(...p.facts.filter(f => f.kind !== 'element')); g.edges.push(...p.edges.filter(e => e.from.kind !== 'project')); g.sources.push(...p.sources); g.dependencies.push(p.owner); }
      g.facts.push({ kind: 'constraint', label: item.entity.name + ' 业务说明', confidence: 'pending', evidence: '功能说明为人工资料，不能冒充已验证规则', object: g.owner, anchor: 'description:' + hash((item.entity as EntityOf<'feature'>).description) }); generated.push(g);
    }
    const global = basic(project, 'project');
    for (const g of generated) { global.facts.push({ kind: 'module', label: `${g.level}: ${g.name}`, confidence: 'verified', evidence: '当前对象目录', object: g.owner }); global.edges.push(...g.edges.filter(e => e.from.kind === 'project' || e.label === 'feature_page')); }
    for (const g of generated.filter(g => g.level === 'page')) global.facts.push(...g.facts.filter(f => ['state','navigation','data'].includes(f.kind)));
    if (index) { for (const app of [...(index.react?.apps ?? []), ...(index.flutter?.apps ?? [])]) global.facts.push({ kind: 'module', label: `${app.path} · ${app.framework}`, confidence: 'verified', evidence: '已实现源码适配器的清单识别；不是运行证明' }); for (const l of index.logic) global.facts.push(...l.facts.map(f => f.fact)); }
    for (const api of catalog.filter(c => c.entity.ref.kind === 'interface')) { const e = api.entity as EntityOf<'interface'>; global.facts.push({ kind: 'interface', label: `${e.method} ${e.route}`, confidence: 'verified', evidence: '已登记接口定义；调用关系只使用显式持久化关联', object: e.ref, ...(e.source ? { source: e.source } : {}) }); }
    generated.push(global);
    for (const g of generated) { g.facts = unique(g.facts); g.edges = unique(g.edges); g.sources = unique([...g.sources, ...g.facts.flatMap(f => f.source ? [f.source] : [])]); g.dependencies = unique(g.dependencies); g.summary = `${g.name} · ${g.level}\n` + g.facts.map(f => `[${f.confidence}] ${f.kind}: ${f.label}`).join('\n'); generatedSchema.parse(g); checkMemoryContent(g); }
    if (generated.length > 150) fail('LIMIT_EXCEEDED', '$.structures', '结构超过150项；拆分项目后重建，不返回不完整结果'); return { generated, catalog };
  }
  async refresh(input: unknown, source = true, force = false) {
    const scope = this.#scope(input);
    if(this.store.scan(scope).some(r=>r.entity.ref.kind==='changeset'&&'status'in r.entity&&['applying','recovering','failed'].includes(r.entity.status)))fail('CONFLICT','$.changeset','变更集正在应用或恢复；保留旧结构，完成事务后再刷新');
    const baseline = this.store.revision(scope), previous = this.#sourceIndex(scope), index = source ? await this.#source(scope, previous.index) : previous.index;
    const { generated, catalog } = this.#generate(scope, index), existing = this.#records(scope), writes: Write[] = [], updated: string[] = [], unchanged: string[] = [];
    const materialize = (ref: EntityRef) => { if (this.store.get(scope, keyOf(ref))) return; const e = catalog.find(c => objectKey(c.entity.ref) === objectKey(ref))?.entity; if (e && !writes.some(w => objectKey(w.entity.ref) === objectKey(ref))) writes.push({ entity: e, expectedVersion: 0 }); };
    for (const g of generated) {
      const ownerKey = objectKey(g.owner), olds = existing.filter(e => e.record.ownerKey === ownerKey); if (olds.length > 1) fail('CONFLICT', '$.structures', '重复结构身份，保留记录并核对'); const old = olds[0], fingerprint = digest(g);
      if (!force && old?.record.fingerprint === fingerprint) { unchanged.push(ownerKey); continue; }
      materialize(g.owner); const memoryId = old?.record.memoryId ?? createStableId(); let memory = this.store.get(scope, { kind: 'memory', stableId: memoryId });
      if (memory && (!is(memory.entity, 'memory') || memory.archived)) fail('CONFLICT', '$.memory', '关联记忆已归档或不可用；先恢复记忆，人工内容不覆盖');
      if (!memory) { const entity = entitySchema.parse({ schemaVersion: 1, ref: { ...scope, kind: 'memory', stableId: memoryId, version: 1 }, name: ('结构补充 · ' + g.name).slice(0, 200), category: g.level, body: '', objects: [g.owner], status: 'candidate', memoryInfo: { schemaVersion: 1, deleted: false, included: true, excludedProjects: [], links: [], provenance: [{ operation: 'create', timestamp: new Date().toISOString(), reason: '结构中心创建独立人工补充；自动生成只写关联结构文档' }] } }); writes.push({ entity, expectedVersion: 0 }); memory = { entity, archived: false }; }
      const record = recordSchema.parse({ format: 'everyonecode.structure', schemaVersion: 1, ownerKey, fingerprint, generatedVersion: (old?.record.generatedVersion ?? 0) + 1, generatedAt: new Date().toISOString(), memoryId, generated: g });
      const expectedVersion = old?.document.ref.version ?? 0, document = entitySchema.parse({ schemaVersion: 1, ref: { ...scope, kind: 'document', stableId: old?.document.ref.stableId ?? createStableId(), version: expectedVersion + 1 }, name: ('逻辑结构 · ' + g.name).slice(0, 200), documentType: 'other', status: 'draft', body: JSON.stringify(record) }); writes.push({ entity: document, expectedVersion }); updated.push(ownerKey);
      if (!old) writes.push({ expectedVersion: 0, entity: entitySchema.parse({ schemaVersion: 1, ref: { ...scope, kind: 'relation', stableId: createStableId(), version: 1 }, name: '记忆关联逻辑结构（生成与人工分离）', relationType: 'references', from: memory.entity.ref, to: document.ref }) });
    }
    if (index && JSON.stringify(index) !== JSON.stringify(previous.index)) { const expectedVersion = previous.document?.ref.version ?? 0, body = JSON.stringify(index); if (body.length > 900000) fail('LIMIT_EXCEEDED', '$.source', '源码逻辑索引超过900000字符；缩小项目'); writes.push({ expectedVersion, entity: entitySchema.parse({ schemaVersion: 1, name: '源码逻辑索引（只读 AST）', ref: { ...scope, kind: 'document', stableId: previous.document?.ref.stableId ?? createStableId(), version: expectedVersion + 1 }, body, documentType: 'other', status: 'draft' }) }); }
    if (writes.length > 200 || this.store.scan(scope).length + writes.filter(w => w.expectedVersion === 0).length > 2000) fail('LIMIT_EXCEEDED', '$.batch', '单次原子更新超过存储容量；原资料未覆盖，缩小项目');
    if (writes.length) this.store.saveBatchAtRevision(scope, writes, baseline); this.#automaticErrors.delete(JSON.stringify(scope)); return { updated, unchanged };
  }
  async locate(input: unknown, source: SourceLocation) {
    const scope = this.#scope(input); sourceLocationSchema.parse(source); if (secretPath(source.path) || !/\.(?:tsx?|jsx?|mjs|cjs|dart)$/.test(source.path)) fail('CONFLICT', '$.source', '只能定位受控源码，不读取凭据或其他资料');
    const known = this.#records(scope).some(r => r.record.generated.sources.some(s => JSON.stringify(s) === JSON.stringify(source))); if (!known || source.confidence !== 'exact') fail('CONFLICT', '$.source', '源码不是已登记的可靠结构来源；先重建再定位');
    const m = this.store.projectManagement(scope).value as { root?: string; removed?: boolean } | undefined; if (!m?.root || m.removed) fail('CONFLICT', '$.root', '先绑定当前源码根目录'); const bytes = await boundedRead(await checkedFile(m.root, source.path)); if (hash(bytes) !== source.revision) fail('CONFLICT', '$.source', '源码已变化；旧索引失效，重建后再定位');
    const lines = new TextDecoder('utf-8', { fatal: true }).decode(bytes).split('\n'), line = source.displayLine ?? 1, excerpt = lines.slice(Math.max(0, line - 3), line + 5).join('\n').slice(0, 12000); checkMemoryContent(excerpt); return { source, excerpt };
  }
  async view(input: unknown, selected?: EntityRef, updated: string[] = [], unchanged: string[] = []): Promise<StructureView> {
    const scope = this.#scope(input); if (selected) { entityRefSchema.parse(selected); if (selected.identityId !== scope.identityId || selected.projectId !== scope.projectId) fail('CONFLICT', '$.selected', '结构查看不能越过身份/项目'); }
    const index = this.#sourceIndex(scope).index, { generated, catalog } = this.#generate(scope, index); let sourceStale = false; let currentFiles: Map<string, string> | undefined;
    if (index) { try { const s = await this.#scan(scope); currentFiles = s?.root === index.root ? new Map(s.raw.map(f => [f.path, hash(f.bytes)])) : undefined; sourceStale = !s || s.root !== index.root || hash(s.raw.map(f => ({ path: f.path, hash: hash(f.bytes), bytes: f.bytes.length }))) !== hash(index.files); } catch { sourceStale = true; } }
    const records = this.#records(scope).map(({ document, record }) => { const current = generated.find(g => objectKey(g.owner) === record.ownerKey), memory = this.store.get(scope, { kind: 'memory', stableId: record.memoryId }); if (!memory || !is(memory.entity, 'memory')) fail('CONFLICT', '$.memory', '结构关联记忆不可用；原结构保留'); const reasons: string[] = []; if (!current) reasons.push('原对象已删除或归档；不按同名重绑，人工记忆与历史保留'); else if (digest(current) !== record.fingerprint) reasons.push('设计、接口或对象关系已变化；重建相关结构'); if (record.generated.sources.some(s => s.confidence !== 'exact' || currentFiles?.get(s.path) !== s.revision) || sourceStale && record.generated.level === 'project') reasons.push('相关源码文件或映射已变化；旧索引失效，请重新分析源码'); return { document: document.ref, record, memory: memory.entity, state: !current ? 'unavailable' as const : reasons.length ? 'stale' as const : 'current' as const, reasons }; });
    let edges = unique(records.filter(r => r.state === 'current').flatMap(r => r.record.generated.edges));
    if (selected) { const roots = new Set([objectKey(selected)]); for (const e of edges) if (e.label === 'page_element' && e.to.stableId === selected.stableId) roots.add(objectKey(e.from)); for (const e of edges) if (e.label === 'feature_page' && roots.has(objectKey(e.to))) roots.add(objectKey(e.from)); edges = edges.filter(e => roots.has(objectKey(e.from)) || roots.has(objectKey(e.to))); }
    const sourceNodes = [...(index?.react?.subset ?? []).map(n => ({ id: n.node.id, name: n.node.name, source: n.location, target: 'web' as const })), ...(index?.flutter?.subset ?? []).map(n => ({ id: n.node.id, name: n.node.name, source: n.location, target: 'mobile' as const }))];
    return viewSchema.parse({ schemaVersion: 1, scope, records, catalog: catalog.map(c => ({ ref: c.entity.ref, name: c.entity.name })), sourceNodes, edges, updated, unchanged, message: this.#automaticErrors.get(JSON.stringify(scope)) ?? `已读取真实结构：更新${updated.length}项，保持${unchanged.length}项。生成与人工版本独立；可信表示来源声明，不是运行验收。` });
  }
  async execute(input: unknown, activeScope: StorageScope) {
    const command = commandSchema.parse(input);
    try { const scope = this.#scope(activeScope); if (command.name !== 'structures.execute' || command.identityId !== scope.identityId || command.projectId !== scope.projectId) fail('CONFLICT', '$.scope', '结构命令必须匹配当前窗口身份/项目'); const request = requestSchema.parse(command.payload); let updated: string[] = [], unchanged: string[] = []; let located;
      if (request.action === 'refresh') { const result = await this.refresh(scope, request.source, request.force); updated = result.updated; unchanged = result.unchanged; }
      if (request.action === 'bind-source') {
        const baseline = this.store.revision(scope), index = this.#sourceIndex(scope).index, page = new AnnotationCenter(this.store).catalog(scope).find(c => objectKey(c.entity.ref) === objectKey(request.page));
        if (!page || page.target.design || !is(page.entity, 'page') || JSON.stringify(page.entity.ref) !== JSON.stringify(request.page)) fail('CONFLICT', '$.page', '选择当前已登记的普通源码页面范围；设计页面由设计契约拥有');
        const nodes = page.entity.target === 'web' ? index?.react?.subset : index?.flutter?.subset, node = nodes?.find(n => n.node.id === request.nodeId);
        if (!index || !node || node.location.confidence !== 'exact') fail('CONFLICT', '$.node', '选择本端当前源码索引的已识别节点；不能使用任意路径或猜测身份');
        const management = this.store.projectManagement(scope).value as { root?: string; removed?: boolean } | undefined; if (!management?.root || management.removed || management.root !== index.root || secretPath(node.location.path)) fail('CONFLICT', '$.root', '源码根已变化或来源位于敏感范围；重新分析当前项目，不读取旧根');
        const bytes = await boundedRead(await checkedFile(index.root, node.location.path)); if (hash(bytes) !== node.location.revision) fail('CONFLICT', '$.source', '源码已变化；重新分析再关联');
        const logic = index.logic.find(l => l.path === node.location.path && l.hash === node.location.revision); if (!logic || node.location.adapter === 'flutter-source' && logic.facts.filter(f => f.fact.kind === 'module' && f.owner === node.node.name).length !== 1) fail('CONFLICT', '$.source', 'Dart AST 未核验唯一组件声明；不能把文本识别当语义证据');
        const old = this.store.get(scope, { kind: 'element', stableId: request.nodeId }); if (old && (!is(old.entity, 'element') || old.archived || old.entity.page.stableId !== request.page.stableId)) fail('CONFLICT', '$.node', '该稳定节点已属于其他页面或已归档，不能自动迁移备注');
        const expectedVersion = old?.entity.ref.version ?? 0;
        const entity = entitySchema.parse({ schemaVersion: 1, ref: { ...scope, kind: 'element', stableId: node.node.id, version: expectedVersion + 1 }, name: old?.entity.name ?? node.node.name, page: request.page, source: node.location });
        this.store.saveBatchAtRevision(scope, [{ entity, expectedVersion }], baseline); const result = await this.refresh(scope, false); updated = result.updated; unchanged = result.unchanged;
      }
      if (request.action === 'manual') { checkMemoryContent(request.body); checkMemoryContent(request.reason); const match = this.#records(scope).find(r => r.record.memoryId === request.id); if (!match) fail('CONFLICT', '$.id', '只能编辑当前结构关联的人工记忆'); const memory = this.store.get(scope, { kind: 'memory', stableId: request.id }); if (!memory || memory.archived || !is(memory.entity, 'memory') || memory.entity.ref.version !== request.expectedVersion || memory.entity.status === 'archived') fail('CONFLICT', '$.version', '人工记忆版本变化或不可用；保留草稿，读回版本后继续'); this.store.save(scope, { entity: entitySchema.parse({ ...memory.entity, ref: { ...memory.entity.ref, version: request.expectedVersion + 1 }, body: request.body, status: 'candidate', ...(memory.entity.memoryInfo ? { memoryInfo: { ...memory.entity.memoryInfo, provenance: [...memory.entity.memoryInfo.provenance, { operation: 'edit', timestamp: new Date().toISOString(), reason: request.reason }].slice(-100) } } : {}) }), expectedVersion: request.expectedVersion }); }
      if (request.action === 'locate') located = await this.locate(scope, request.source);
      const value = viewSchema.parse({ ...await this.view(scope, 'selected' in request ? request.selected : undefined, updated, unchanged), ...(located ? { located } : {}) }); return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: true, value });
    } catch (error) { return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: error instanceof CodegenUnavailable ? { code: 'UNAVAILABLE', message: error.message, retryable: true } : storageError(error) }); }
  }
}
