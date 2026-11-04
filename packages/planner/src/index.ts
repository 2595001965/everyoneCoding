import { createHash } from 'node:crypto';
import { commandSchema, commandResultSchema, entitySchema, fail, type Document, type Entity, type EntityRef, type Task, type ChangeSet } from '@everyonecode/contracts';
import { createStableId } from '@everyonecode/domain';
import { ACTIVE_PROJECT_TARGETS, APPLE_PAUSED_REASON, isReleaseTargetActive } from '@everyonecode/engineering';
import { LocalStore, type StorageScope } from '@everyonecode/storage';
import { storageError } from '@everyonecode/storage/service';
import { WorkflowCenter } from '@everyonecode/workflows';
import { DocumentCenter } from '@everyonecode/documents';
import { paragraphs } from '@everyonecode/documents/text';
import { DesignEngine } from '@everyonecode/design-engine';
import { AnnotationCenter } from '@everyonecode/annotations';
import { ApiIndex } from '@everyonecode/api-index';
import { checkedFile, boundedRead } from '@everyonecode/project-adapters/react';
import { checkMemoryContent } from '@everyonecode/memory';
import { stateSchema, draftSchema, requestSchema, viewSchema, type PlanState, type PlanDraft, type PlanView } from './protocol.js';
export * from './protocol.js';
const hash = (v: unknown) => createHash('sha256').update(typeof v === 'string' || Buffer.isBuffer(v) ? v : JSON.stringify(v)).digest('hex');
const key = (r: EntityRef) => r.kind + ':' + r.stableId;
type Source = PlanState['baseline'][number];
type Record = PlanState['tasks'][number];
type Update = { entity: Entity; expectedVersion: number; archived?: boolean };
export class Planner {
  constructor(readonly store: LocalStore, readonly workflows: WorkflowCenter, readonly apis: ApiIndex, readonly job: (scope: StorageScope, id: string) => Promise<import('@everyonecode/runtime').Job | undefined> = async () => undefined) {}
  #scope(s: StorageScope) { this.store.revision(s); if (!s.projectId || this.store.get(s, { kind: 'project', stableId: s.projectId })?.archived) fail('CONFLICT', '$.scope', '先选择活动项目，再打开实施计划'); }
  #root(s: StorageScope) { const v = this.store.projectManagement(s).value as { root?: string; removed?: boolean } | undefined; if (!v?.root || v.removed) fail('CONFLICT', '$.root', '源码未绑定；先在项目控制台绑定目录'); return v.root; }
  #refs(s: StorageScope, refs: EntityRef[]) { for (const r of refs) if (r.identityId !== s.identityId || r.projectId !== s.projectId) fail('CONFLICT', '$.scope', '计划引用必须属于当前身份/项目'); }
  #objects(s: StorageScope) { return new AnnotationCenter(this.store).catalog(s).map(c => c.entity); }
  #source(s: StorageScope, ref: EntityRef, part = 'entity'): Source {
    this.#refs(s, [ref]); const stored = this.store.get(s, { kind: ref.kind, stableId: ref.stableId });
    if (!stored || stored.archived) fail('CONFLICT', '$.source', '资料或对象已删除/归档；不按名称重新绑定');
    const entity = stored.entity; let value: unknown = entity, excerpt = '';
    if (part.startsWith('anchor:')) {
      const d = new DocumentCenter(this.store).read(s, ref.stableId), a = d.documentInfo!.anchors.find(a => a.id === part.slice(7));
      if (!a || a.state !== 'exact' || a.index === undefined) fail('CONFLICT', '$.anchor', '段落已变化/歧义；显式选择新需求来源或新建计划');
      value = paragraphs(d.body)[a.index]!; excerpt = String(value).slice(0, 8000);
    } else if (part.startsWith('page:')) {
      const d = new DesignEngine(this.store).read(s, ref.stableId).state.design, p = d.pages.find(p => p.id === part.slice(5));
      if (!p) fail('CONFLICT', '$.page', '设计页面已删除；重新确认后复核范围');
      const ids = new Set<string>(); const visit = (id: string) => { if (ids.has(id)) return; ids.add(id); const n = d.nodes.find(n => n.id === id)!; n.children.forEach(visit); if (n.instance) visit(n.instance.componentId); }; visit(p.rootNodeId);
      const nodes = d.nodes.filter(n => ids.has(n.id)), stateIds = new Set(nodes.flatMap(n => [...n.bindings.map(b => b.stateId), ...n.events.flatMap(e => e.action === 'set-state' && e.targetId ? [e.targetId] : [])]));
      value = { target: d.target, page: p, nodes, states: d.states.filter(x => stateIds.has(x.id)), extensions: d.platformExtensions }; excerpt = JSON.stringify(value).slice(0, 8000);
    } else if (part === 'content') { const doc = new DocumentCenter(this.store).read(s, ref.stableId); value = { name: doc.name, body: doc.body }; excerpt = doc.body.slice(0, 8000); }
    else if (part !== 'entity') fail('CONFLICT', '$.part', '不支持的来源锚点');
    return { ref: entity.ref, part, hash: hash(value), label: entity.name, excerpt };
  }
  #changed(s: StorageScope, src: Source) { try { return this.#source(s, src.ref, src.part).hash !== src.hash; } catch { return true; } }
  #confirmed(s: StorageScope, workflowId: string) {
    const v = this.workflows.view(s, workflowId); if (!v.current || v.current.stages.some(x => x.status !== 'confirmed')) fail('CONFLICT', '$.workflow', '需求、Web/Android 界面和技术方案必须分别确认当前版本；局部空阶段不能假装已确认');
    return v.current;
  }
  #requirements(s: StorageScope, workflowId: string, previous: PlanState['requirements'] = []) {
    const current = this.#confirmed(s, workflowId), ref = current.state.stages.find(x => x.stage === 'requirements')!.artifacts[0]!.ref;
    const doc = new DocumentCenter(this.store).read(s, ref.stableId), blocks = paragraphs(doc.body);
    const entries = doc.documentInfo!.anchors.filter(a => a.state === 'exact' && a.index !== undefined && !/^\s*#/.test(blocks[a.index]!) && blocks[a.index]!.trim()).map(a => {
      const source = this.#source(s, ref, 'anchor:' + a.id), old = previous.find(r => r.source.ref.stableId === ref.stableId && r.source.part === source.part);
      if (blocks[a.index!]!.length > 4000) fail('LIMIT_EXCEEDED', '$.requirements', '需求段落超过4000字符；请细分后重新确认，不静默截断验收条件');
      return { id: old?.id ?? createStableId(), text: source.excerpt, source };
    });
    if (!entries.length || entries.length > 100) fail('LIMIT_EXCEEDED', '$.requirements', '需要1～100个可唯一定位的非标题需求段落；在文档中心细分并确认'); return entries;
  }
  #read(s: StorageScope, id: string) {
    this.#scope(s); const d = this.store.get(s, { kind: 'document', stableId: id }); if (!d || d.archived || d.entity.ref.kind !== 'document') fail('CONFLICT', '$.id', '计划不存在；重新读取目录');
    const document = d.entity as Document, state: PlanState = stateSchema.parse(JSON.parse(document.body));
    draftSchema.parse(state.draft); if (state.tasks.length !== state.draft.tasks.length || new Set(state.tasks.map(t => t.spec.id)).size !== state.tasks.length || new Set(state.requirements.map(r => r.id)).size !== state.requirements.length || state.tasks.some(r => JSON.stringify(r.spec) !== JSON.stringify(state.draft.tasks.find(t => t.id === r.spec.id)) || r.spec.requirements.some(id => !state.requirements.some(q => q.id === id)))) fail('CONFLICT', '$.tasks', '计划任务记录与草案或需求目录不一致；保留历史并恢复');
    this.#refs(s, [...state.baseline.map(x => x.ref), ...state.requirements.map(x => x.source.ref), ...state.tasks.flatMap(t => [...t.sources.map(x => x.ref), ...t.spec.objects, ...t.changes, ...t.proofs.map(p => p.change)])]); return { document, state };
  }
  async #files(s: StorageScope, paths: string[]) { const root = this.#root(s); const files = []; for (const path of paths) { let digest; try { digest = hash(await boundedRead(await checkedFile(root, path), 700000)); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; } files.push({ path, ...(digest ? { hash: digest } : {}) }); } return files; }
  #sources(s: StorageScope, state: PlanState, spec: PlanDraft['tasks'][number]) {
    const current = this.#confirmed(s, state.workflowId), objects = this.#objects(s), sources: Source[] = [];
    const add = (src: Source) => { if (!sources.some(x => key(x.ref) === key(src.ref) && x.part === src.part)) sources.push(src); };
    for (const id of spec.requirements) { const r = state.requirements.find(r => r.id === id); if (!r || this.#changed(s, r.source)) fail('CONFLICT', '$.requirements', '需求来源已变化或不存在；重新读取需求目录并显式选择'); add(this.#source(s, r.source.ref, r.source.part)); }
    for (const ref of spec.objects) {
      const e = objects.find(e => key(e.ref) === key(ref)); if (!e || JSON.stringify(e.ref) !== JSON.stringify(ref)) fail('CONFLICT', '$.objects', '对象版本已变化或不存在；使用当前目录的稳定 ID');
      if ('target' in e && typeof e.target === 'string' && !spec.targets.includes(e.target as 'web')) fail('CONFLICT', '$.targets', '任务必须覆盖所关联页面的实际目标端，不能将Web对象冒充移动端');
      if ('designOrigin' in e && e.designOrigin) add(this.#source(s, e.designOrigin, 'page:' + (e.ref.kind === 'element' && 'page' in e ? e.page.stableId : e.ref.stableId)));
      else add(this.#source(s, ref));
    }
    for (const src of current.state.stages.find(x => x.stage === 'technical')!.artifacts) add(this.#source(s, src.ref, 'content'));
    return sources;
  }
  async #statuses(s: StorageScope, state: PlanState): Promise<NonNullable<PlanView['current']>['statuses']> {
    let workflowReady = true; try { this.#confirmed(s, state.workflowId); } catch { workflowReady = false; }
    const statuses: NonNullable<PlanView['current']>['statuses'][number][] = [], changed = new Map<string, string[]>();
    for (const r of state.tasks) {
      const reasons = r.sources.filter(src => this.#changed(s, src)).map(src => '来源需复核：' + src.label + ' / ' + src.part);
      for (const proof of r.proofs.filter(p => p.result === 'passed')) {
        const job = await this.job(s, proof.jobId), change = this.store.get(s, { kind: 'changeset', stableId: proof.change.stableId });
        if (!job || job.spec.taskId !== r.spec.id || job.spec.scope.identityId !== s.identityId || job.spec.scope.projectId !== s.projectId || job.spec.correlation.changeSetId !== proof.change.stableId || job.spec.correlation.causationId !== proof.criterionId || job.state !== 'completed' || job.steps.some(step => step.state !== 'completed' || step.exitCode !== 0) || !change || change.archived || (change.entity as ChangeSet).status !== 'applied' || JSON.stringify(change.entity.ref) !== JSON.stringify(proof.change)) reasons.push('验收原始 Runtime/变更集证据无法核对；不得采用导入自报成功');
      }
      if (r.changes.length) for (const ref of r.changes) {
        const actual = this.store.get(s, { kind: 'changeset', stableId: ref.stableId }); if (!actual || actual.archived || actual.entity.ref.version !== ref.version) { reasons.push('关联变更集已变化/撤销；重新关联并验证'); continue; }
        const change = actual.entity as ChangeSet;
        if (change.status === 'applied') for (const patch of change.filePatches) {
          try { const file = (await this.#files(s, [patch.path]))[0]!; if (patch.operation === 'delete' ? file.hash !== undefined : file.hash !== hash(Buffer.from(patch.content!, patch.encoding ?? 'utf8'))) reasons.push('应用后源码变化或未完整应用：' + patch.path); } catch { reasons.push('产物源码不可读取：' + patch.path); }
        }
        for (const file of r.files.filter(f => !change.filePatches.some(p => p.path === f.path))) try { if ((await this.#files(s, [file.path]))[0]!.hash !== file.hash) reasons.push('关联产物之外的任务源码基线变化：' + file.path); } catch { reasons.push('任务源码不可读取：' + file.path); }
      }
      else { try { if (JSON.stringify(await this.#files(s, r.spec.files)) !== JSON.stringify(r.files)) reasons.push('源码基线已变化；重新核对后复核'); } catch { reasons.push('源码基线不可读取；恢复原目录后核对'); } }
      changed.set(r.spec.id, reasons);
    }
    const seen = new Set<string>();
    const visit = (id: string) => { if (seen.has(id)) return; const rec = state.tasks.find(r => r.spec.id === id)!; rec.spec.dependencies.forEach(visit); const reasons = [...changed.get(id)!];
      if (rec.spec.targets.some(target => !isReleaseTargetActive(target))) reasons.push(APPLE_PAUSED_REASON);
      for (const dep of rec.spec.dependencies) if (statuses.find(s => s.id === dep)!.state === 'review_required' || ['generated', 'running'].includes(rec.state) && statuses.find(s => s.id === dep)!.state !== 'accepted') reasons.push('前置任务需复核或尚未验收：' + dep);
      const accepted = rec.state === 'generated' && rec.spec.acceptance.every(a => rec.proofs.some(p => p.criterionId === a.id && p.result === 'passed' && rec.changes.some(c => JSON.stringify(c) === JSON.stringify(p.change))));
      const status = reasons.length ? 'review_required' as const : accepted ? 'accepted' as const : rec.state;
      statuses.push({ id: rec.spec.id, state: status, executable: workflowReady && state.approved && !reasons.length && rec.state === 'pending' && rec.spec.dependencies.every(dep => statuses.find(s => s.id === dep)!.state === 'accepted'), reasons }); seen.add(id);
    }; state.draft.order.forEach(visit); return state.draft.order.map(id => statuses.find(s => s.id === id)!);
  }
  async #save(s: StorageScope, document: Document, state: PlanState, updates: Update[] = []) {
    const revision = this.store.revision(s);
    const body = JSON.stringify(stateSchema.parse(state)); checkMemoryContent(state); if (body.length > 750000) fail('LIMIT_EXCEEDED', '$.plan', '计划超过容量；拆分项目，旧计划保留');
    const next = entitySchema.parse({ ...document, body, ref: { ...document.ref, version: document.ref.version + 1 } });
    // Check the wire payload before committing, so a successful save is always readable.
    viewSchema.parse({ ...await this.view(s), current: { ref: next.ref, state, statuses: await this.#statuses(s, state), gaps: [], progress: { total: state.tasks.length, generated: 0, accepted: 0, failed: 0, review: 0 } }, message: '计划已校验' });
    this.store.saveBatchAtRevision(s, [...updates, { entity: next, expectedVersion: document.ref.version }], revision);
  }
  #taskEntity(s: StorageScope, r: Record, updates: Update[]): Task {
    const old = this.store.get(s, { kind: 'task', stableId: r.spec.id }), version = (old?.entity.ref.version ?? 0) + 1;
    const ref = (id: string) => updates.find(x => x.entity.ref.stableId === id)?.entity.ref ?? this.store.get(s, { kind: 'task', stableId: id })?.entity.ref ?? { ...s, kind: 'task', stableId: id, version: 1 };
    return entitySchema.parse({ schemaVersion: 1, ref: { ...s, kind: 'task', stableId: r.spec.id, version }, name: r.spec.name, objects: r.spec.objects.filter(o => this.store.get(s, { kind: o.kind, stableId: o.stableId })), dependencies: r.spec.dependencies.map(ref), status: r.state === 'running' ? 'running' : r.state === 'failed' ? 'failed' : r.state === 'generated' ? r.spec.acceptance.every(a => r.proofs.some(p => p.criterionId === a.id && p.result === 'passed')) ? 'completed' : 'validating' : r.state === 'paused' ? 'waiting' : 'pending' }) as Task;
  }
  async create(s: StorageScope, workflowId: string, expectedWorkflowVersion: number) {
    const current = this.#confirmed(s, workflowId); if (current.ref.version !== expectedWorkflowVersion) fail('CONFLICT', '$.workflow', '流程版本已变化；重新读取');
    if (this.store.scan(s).filter(r => r.entity.ref.kind === 'document' && 'body' in r.entity && r.entity.body.includes('"format":"everyonecode.plan"')).length >= 100) fail('LIMIT_EXCEEDED', '$.catalog', '计划目录已满；旧记录保留');
    const requirements = this.#requirements(s, workflowId), objects = this.#objects(s), pages = objects.filter(e => e.ref.kind === 'page' && 'target' in e && isReleaseTargetActive(String(e.target)));
    if (!pages.length) fail('CONFLICT', '$.pages', '确认界面中没有可定位页面'); const api = await this.apis.view(s);
    if (api.stale || api.busy || !api.generation) fail('CONFLICT', '$.api', '先完成实际接口索引扫描；过期索引不能作为实施基线');
    const tasks = pages.map(page => {
      const refs = [page.ref, ...objects.filter(e => e.ref.kind === 'feature' && this.store.scan(s).some(r => r.entity.ref.kind === 'relation' && 'from' in r.entity && key(r.entity.from) === key(e.ref) && key(r.entity.to) === key(page.ref))).map(e => e.ref)];
      const matched = api.calls.filter(c => c.state === 'matched' && c.objects.some(o => key(o) === key(page.ref))); for (const id of new Set(matched.flatMap(c => c.candidates))) { const e = api.entries.find(e => e.ref.stableId === id); if (e) refs.push(e.ref); }
      return { id: createStableId(), name: page.name + ' · ' + ('target' in page ? page.target : ''), goal: '按当前确认资料实施此页面及已关联跨页面功能；请人工细分业务规则、产物和验收条件', dependencies: [], requirements: requirements.map(r => r.id), objects: refs, targets: ['target' in page ? page.target as 'web' : 'web'], files: [...new Set(matched.map(c => c.call.source.path))], outputs: ['当前页面界面与逻辑源码、已明确需要的后端接口及绑定', '构建、行为和受影响回归的实际验证记录'], acceptance: [ { id: createStableId(), description: '当前目标端实际构建成功并保存命令、退出码与制品证据', kind: 'build' as const }, { id: createStableId(), description: '逐项验证所选需求的正常、失败及权限场景，保存实际结果', kind: 'behavior' as const }, { id: createStableId(), description: '关联跨页面功能及无关功能回归通过；移动端使用原生环境', kind: 'regression' as const } ] };
    });
    const draft = draftSchema.parse({ schemaVersion: 1, name: current.state.name + ' · 实施计划', tasks, order: tasks.map(t => t.id) });
    const state: PlanState = stateSchema.parse({ format: 'everyonecode.plan', schemaVersion: 1, workflowId, baseline: current.state.stages.flatMap(x => x.artifacts).map(x => this.#source(s, x.ref)), requirements, draft, tasks: [], approved: false, createdAt: new Date().toISOString() });
    state.tasks = []; for (const spec of draft.tasks) state.tasks.push({ spec, sources: this.#sources(s, state, spec), files: await this.#files(s, spec.files), state: 'pending', reason: '确定性页面拆分草案，尚未人工审核；不是AI业务依赖判断', changes: [], proofs: [] });
    const id = createStableId(), document = entitySchema.parse({ schemaVersion: 1, ref: { ...s, kind: 'document', stableId: id, version: 1 }, name: draft.name, documentType: 'other', status: 'draft', body: JSON.stringify(state) });
    const updates: Update[] = [];
    for (const page of pages) if (!this.store.get(s, { kind: 'page', stableId: page.ref.stableId })) updates.push({ entity: page, expectedVersion: 0 });
    for (const r of state.tasks) { const entity = this.#taskEntity(s, r, updates); updates.push({ entity: { ...entity, objects: r.spec.objects }, expectedVersion: 0 }); }
    const latest = this.#confirmed(s, workflowId); if (latest.ref.version !== expectedWorkflowVersion || state.tasks.some(r => r.sources.some(src => this.#changed(s, src)))) fail('CONFLICT', '$.baseline', '拆分期间确认资料变化；重新读取再生成');
    checkMemoryContent(state); stateSchema.parse(state); if (JSON.stringify(state).length > 750000) fail('LIMIT_EXCEEDED', '$.plan', '计划超过容量；选择较小项目');
    viewSchema.parse({ ...await this.view(s), current: { ref: document.ref, state, statuses: await this.#statuses(s, state), gaps: [], progress: { total: state.tasks.length, generated: 0, accepted: 0, failed: 0, review: 0 } } });
    this.store.saveBatch(s, [...updates, { entity: document, expectedVersion: 0 }]); return id;
  }
  async view(s: StorageScope, id?: string, message = '已读取实施计划；草案须人工审核，代码完成不等于验收完成'): Promise<PlanView> {
    this.#scope(s); const workflows = this.workflows.view(s).catalog.map(w => { const v = this.workflows.view(s, w.id); return { id: w.id, name: w.name, version: w.version, ready: v.current!.stages.every(s => s.status === 'confirmed') }; });
    const catalog = this.store.scan(s).flatMap(r => { if (r.entity.ref.kind !== 'document' || !('body' in r.entity)) return []; let raw; try { raw = JSON.parse(r.entity.body); } catch { return []; } if (raw?.format !== 'everyonecode.plan') return []; const p = this.#read(s, r.entity.ref.stableId); return [{ id: r.entity.ref.stableId, name: p.state.draft.name, version: r.entity.ref.version }]; });
    const saved = id ? this.#read(s, id) : undefined, statuses = saved ? await this.#statuses(s, saved.state) : [], gaps: string[] = [];
    if (saved) {
      try {
        const workflow = this.workflows.read(s, saved.state.workflowId), sourceRef = workflow.state.stages.find(x => x.stage === 'requirements')!.artifacts[0]!.ref;
        const doc = new DocumentCenter(this.store).read(s, sourceRef.stableId), blocks = paragraphs(doc.body);
        for (const a of doc.documentInfo!.anchors.filter(a => a.state !== 'stale' && a.index !== undefined && !/^\s*#/.test(blocks[a.index]!))) if (!saved.state.requirements.some(r => r.source.ref.stableId === sourceRef.stableId && r.source.part === 'anchor:' + a.id)) gaps.push('新增/修改需求尚未分配：' + blocks[a.index!]!.slice(0, 180) + '；在确认流程复核后保存计划，读取新需求 ID');
        this.#confirmed(s, saved.state.workflowId);
      } catch { gaps.push('当前三阶段确认资料未就绪；到开发流程复核，原无关任务状态保留'); }
      for (const r of saved.state.requirements) if (!this.#changed(s, r.source) && !saved.state.tasks.some(t => t.spec.requirements.includes(r.id))) gaps.push('未覆盖需求：' + r.text.slice(0, 180));
      for (const target of ACTIVE_PROJECT_TARGETS) if (!saved.state.tasks.some(t => t.spec.targets.includes(target))) gaps.push('未覆盖首发目标端：' + target);
      for (const e of this.#objects(s).filter(e => ['feature', 'page'].includes(e.ref.kind) && (!('target' in e) || isReleaseTargetActive(String(e.target))))) if (!saved.state.tasks.some(t => t.spec.objects.some(o => key(o) === key(e.ref)))) gaps.push('未覆盖对象：' + e.name + ' / ' + e.ref.stableId);
      if (!saved.state.approved) gaps.push('计划草案尚未人工审核');
    }
    return viewSchema.parse({ schemaVersion: 1, scope: s, workflows, catalog, objects: this.#objects(s), changes: this.store.scan(s).filter(r => r.entity.ref.kind === 'changeset').map(r => r.entity.ref), ...(saved ? { current: { ref: saved.document.ref, state: saved.state, statuses, gaps, progress: { total: statuses.length, generated: statuses.filter(x => ['generated', 'accepted'].includes(x.state)).length, accepted: statuses.filter(x => x.state === 'accepted').length, failed: statuses.filter(x => x.state === 'failed').length, review: statuses.filter(x => x.state === 'review_required').length } } } : {}), message });
  }
  async execute(input: unknown, s: StorageScope) {
    const c = commandSchema.parse(input);
    try {
      this.#scope(s); if (c.name !== 'planner.execute' || c.identityId !== s.identityId || c.projectId !== s.projectId) fail('CONFLICT', '$.scope', '计划命令必须匹配当前窗口项目');
      const req = requestSchema.parse(c.payload); let id = 'id' in req ? req.id : undefined;
      if (req.action === 'create') id = await this.create(s, req.workflowId, req.expectedWorkflowVersion);
      else if (req.action !== 'read') {
        const { document, state } = this.#read(s, id!); if (document.ref.version !== req.expectedVersion) fail('CONFLICT', '$.version', '计划被另一写入者修改；保留草稿并读取最新版本');
        if (req.action === 'save') {
          this.#confirmed(s, state.workflowId); const updates: Update[] = [], records: Record[] = [];
          const newReqs = this.#requirements(s, state.workflowId, state.requirements); state.requirements = [...newReqs, ...state.requirements.filter(r => !newReqs.some(n => n.id === r.id))];
          if (state.requirements.length > 100) fail('LIMIT_EXCEEDED', '$.requirements', '需求身份历史已达容量；旧计划保留，创建新计划');
          const plans = this.store.scan(s).flatMap(r => { if (r.entity.ref.kind !== 'document' || !('body' in r.entity) || r.entity.ref.stableId === id) return []; let raw; try { raw = JSON.parse(r.entity.body); } catch { return []; } return raw?.format === 'everyonecode.plan' ? [this.#read(s, r.entity.ref.stableId).state] : []; });
          for (const spec of req.draft.tasks) {
            const old = state.tasks.find(r => r.spec.id === spec.id); if (!old && this.store.get(s, { kind: 'task', stableId: spec.id })) fail('CONFLICT', '$.id', '任务 ID 已属于其他计划；不能接管');
            if (!old && plans.some(p => p.tasks.some(t => t.spec.id === spec.id))) fail('CONFLICT', '$.id', '任务 ID 已属于其他计划；不能接管');
            const rec = old && JSON.stringify(old.spec) === JSON.stringify(spec) ? old : { spec, sources: this.#sources(s, state, spec), files: await this.#files(s, spec.files), state: 'pending' as const, reason: '范围/依赖/验收已修改；旧验证仍保留在历史，本版须重验', changes: [], proofs: [] };
            records.push(rec); const entity = this.#taskEntity(s, rec, updates); updates.push({ entity, expectedVersion: entity.ref.version - 1 });
          }
          for (const old of state.tasks.filter(t => !records.some(r => r.spec.id === t.spec.id))) { const actual = this.store.get(s, { kind: 'task', stableId: old.spec.id }); if (actual) updates.push({ entity: entitySchema.parse({ ...actual.entity, ref: { ...actual.entity.ref, version: actual.entity.ref.version + 1 } }), expectedVersion: actual.entity.ref.version, archived: true }); }
          state.tasks = records; state.draft = req.draft; state.approved = false; await this.#save(s, document, state, updates);
        } else if (req.action === 'approve') {
          this.#confirmed(s, state.workflowId); const v = await this.view(s, id); if (v.current!.gaps.some(g => g !== '计划草案尚未人工审核') || v.current!.statuses.some(s => s.state === 'review_required')) fail('CONFLICT', '$.coverage', '覆盖有缺口或来源待复核；修正范围/验收后才能审核'); state.approved = true; await this.#save(s, document, state);
        } else {
          const r = state.tasks.find(t => t.spec.id === req.taskId); if (!r) fail('CONFLICT', '$.task', '任务不存在'); const statuses = await this.#statuses(s, state), status = statuses.find(t => t.id === r.spec.id)!;
          if (req.action === 'refresh-sources') { this.#confirmed(s, state.workflowId); r.sources = this.#sources(s, state, r.spec); r.files = await this.#files(s, r.spec.files); r.state = 'pending'; r.changes = []; r.proofs = []; r.reason = '用户显式核对当前来源；须重新实施/验证'; }
          if (req.action === 'task') {
            if (req.operation !== 'pause' && r.spec.targets.some(target => !isReleaseTargetActive(target))) fail('UNSUPPORTED_FEATURE', '$.targets', APPLE_PAUSED_REASON);
            if (req.operation === 'pause') { if (!['pending', 'running'].includes(r.state)) fail('CONFLICT', '$.state', '只可暂停未实施或实施中任务'); r.state = 'paused'; r.reason = '计划调度暂停；外部已启动的Agent/进程需在原入口暂停或取消'; }
            else { this.#confirmed(s, state.workflowId); if (req.operation === 'resume' ? r.state !== 'paused' : r.state !== 'pending') fail('CONFLICT', '$.state', '当前状态不能开始/继续'); if (!state.approved || status.state === 'review_required' || r.spec.dependencies.some(id => statuses.find(t => t.id === id)!.state !== 'accepted')) fail('CONFLICT', '$.dependencies', '计划未审核、来源变化或前置未验收；不能开始'); r.state = 'running'; r.reason = '已启动计划项；源码生成使用后续实施引擎，不自动执行资料中的命令'; }
          }
          if (req.action === 'link-change') {
            this.#refs(s, [req.change]); const e = this.store.get(s, { kind: 'changeset', stableId: req.change.stableId }); if (req.change.kind !== 'changeset' || !e || e.archived || JSON.stringify(e.entity.ref) !== JSON.stringify(req.change)) fail('CONFLICT', '$.changeset', '请选择真实当前变更集'); const change = e.entity as ChangeSet;
            if (!['running', 'generated', 'failed'].includes(r.state) || r.sources.some(src => this.#changed(s, src))) fail('CONFLICT', '$.state', '先开始任务，不能用变更集绕过来源复核');
            if (!r.changes.some(c => c.stableId === change.ref.stableId) && change.filePatches.some(p => p.operation === 'create' ? r.files.find(f => f.path === p.path)?.hash !== undefined : r.files.find(f => f.path === p.path)?.hash !== p.baseHash)) fail('CONFLICT', '$.baseline', '变更集不是从任务冻结源码基线生成；保留用户改动并重新核对');
            if (change.filePatches.some(f => !r.spec.files.includes(f.path)) || change.entityUpdates.some(u => !r.spec.objects.some(o => key(o) === key((u.after ?? u.before)!)))) fail('CONFLICT', '$.scope', '变更集扩大了文件/对象范围；先修改计划并重新审核');
            r.changes = [req.change]; r.proofs = []; r.state = change.status === 'failed' || change.status === 'recovered' ? 'failed' : 'generated'; r.reason = '已关联实际变更集；生成/应用完成仍待每项验收；旧关联保留在计划历史';
          }
          if (req.action === 'verify') {
            if (status.state === 'review_required' || r.state !== 'generated') fail('CONFLICT', '$.state', '来源待复核或没有产物，不能验收'); if (!r.spec.acceptance.some(a => a.id === req.criterionId)) fail('CONFLICT', '$.criterion', '验收条件不存在');
            const job = await this.job(s, req.jobId), changeRef = r.changes.at(-1)!, change = this.store.get(s, { kind: 'changeset', stableId: changeRef.stableId })?.entity as ChangeSet | undefined;
            if (!job || job.spec.scope.identityId !== s.identityId || job.spec.scope.projectId !== s.projectId || job.spec.taskId !== r.spec.id || job.spec.correlation.changeSetId !== changeRef.stableId || job.spec.correlation.causationId !== req.criterionId || !['completed', 'failed', 'cancelled'].includes(job.state)) fail('CONFLICT', '$.evidence', '必须选择当前任务/变更集/验收 ID 关联的实际终态 Runtime job；AI文本不能代替验证');
            const passed = job.state === 'completed' && job.steps.every(x => x.state === 'completed' && x.exitCode === 0) && change?.status === 'applied';
            r.proofs = [...r.proofs.filter(p => p.criterionId !== req.criterionId), { criterionId: req.criterionId, jobId: req.jobId, change: changeRef, result: passed ? 'passed' : 'failed', observedAt: new Date().toISOString() }]; r.state = passed ? 'generated' : 'failed'; r.reason = passed ? '实际验证记录已关联；其余条件与 Web / Android 真实运行证据仍逐项核对' : '实际运行/变更集未通过；查看原Runtime与变更集日志，修复后重新关联';
          }
          let entity = this.#taskEntity(s, r, []);
          if (req.action === 'verify' && (await this.#statuses(s, state)).find(t => t.id === r.spec.id)!.state === 'accepted') entity = { ...entity, status: 'completed' };
          await this.#save(s, document, state, [{ entity, expectedVersion: entity.ref.version - 1 }]);
        }
      }
      return commandResultSchema.parse({ commandId: c.commandId, correlation: c.correlation, ok: true, value: await this.view(s, id) });
    } catch (error) { return commandResultSchema.parse({ commandId: c.commandId, correlation: c.correlation, ok: false, error: storageError(error) }); }
  }
}
