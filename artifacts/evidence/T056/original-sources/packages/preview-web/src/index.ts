import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { RuntimeService } from '@everyonecode/runtime/service';
import type { JobPlan } from '@everyonecode/runtime/protocol';
import { createStableId } from '@everyonecode/domain';
import { elementSelectionSchema, entitySchema, fail, sourceLocationSchema, type EntityOf } from '@everyonecode/contracts';
import { analyze, checkedRoot, checkedFile, boundedRead, hash, previewNodes, instrumentModule, reportSchema, type SourceReport } from '@everyonecode/project-adapters/react';
import { redactLog } from '@everyonecode/runtime/redact';
import type { ProjectService } from '@everyonecode/projects';
import type { StorageScope } from '@everyonecode/storage/protocol';
import { registrySchema, mappingSchema, snapshotSchema, viewSchema, limits, type Registry, type Snapshot, type PreviewMapping } from './protocol.js';
export * from './protocol.js';
const format = 'everyonecode.preview';
export class PreviewSourceService {
  #queues = new Map<string, Promise<unknown>>();
  #plans = new Map<string, { root: string; appPath: string; revision: string; cliHash: string; plan: JobPlan }>();
  constructor(readonly projects: ProjectService) {}
  async serial<T>(scope: StorageScope, work: () => Promise<T>) { const key = JSON.stringify(scope); const previous = this.#queues.get(key) ?? Promise.resolve(); const promise = previous.catch(() => {}).then(work); this.#queues.set(key, promise); try { return await promise; } finally { if (this.#queues.get(key) === promise) this.#queues.delete(key); } }
  async root(scope: StorageScope) { this.projects.local.revision(scope); const settings = this.projects.settings(scope); const project = scope.projectId && this.projects.local.get(scope, { kind: 'project', stableId: scope.projectId }); if (!settings.value?.root || settings.value.removed || !project || project.archived) fail('CONFLICT', '$.scope', '选择当前身份下已绑定且活动的源码项目'); const root = await checkedRoot(settings.value.root); if (root !== settings.value.root) fail('CONFLICT', '$.root', '目录链接已变化；重新绑定项目'); return root; }
  read(scope: StorageScope, root: string) {
    const documents = this.projects.local.scan(scope).filter(record => record.entity.ref.kind === 'document');
    const record = documents.find(record => { try { return JSON.parse((record.entity as EntityOf<'document'>).body)?.format === format; } catch { return false; } });
    if (record) { const document = record.entity as EntityOf<'document'>; const registry = registrySchema.parse(JSON.parse(document.body)) as { -readonly [K in keyof Registry]: Registry[K] }; registry.notes = registry.notes.map(note => { const saved = this.projects.local.get(scope, { kind: 'annotation', stableId: note.id }); if (!saved || saved.entity.ref.kind !== 'annotation') return note; const a = saved.entity as EntityOf<'annotation'>, element = a.objects.find(o => o.kind === 'element'); const { targetId: _targetId, ...rest } = note; void _targetId; return { ...rest, body: a.body, version: a.ref.version, ...(element ? { targetId: element.stableId } : {}) }; }); if (registry.root !== root) fail('CONFLICT', '$.root', '预览资料属于原绑定目录；恢复原绑定后读取，不自动覆盖'); return { document, registry }; }
    const document: EntityOf<'document'> = { schemaVersion: 1, ref: { ...scope, kind: 'document', stableId: createStableId(), version: 0 }, name: 'Web 预览关联记录', documentType: 'other', body: '', status: 'draft' };
    return { document, registry: registrySchema.parse({ format, schemaVersion: 1, root, nodes: [], notes: [], pages: [] }) as { -readonly [K in keyof Registry]: Registry[K] } };
  }
  save(scope: StorageScope, document: EntityOf<'document'>, registry: Registry, extra: { entity: unknown; expectedVersion: number }[] = []) {
    const body = JSON.stringify(registrySchema.parse(registry)); if (body.length > 900000) fail('LIMIT_EXCEEDED', '$.registry', '关联记录超过 900000 字符；保留资料并拆分项目');
    this.projects.local.saveBatch(scope, [...extra, { entity: { ...document, ref: { ...document.ref, version: document.ref.version + 1 }, body }, expectedVersion: document.ref.version }]);
  }
  previousReport(scope: StorageScope): SourceReport | undefined { const record = this.projects.local.scan(scope).find(record => { try { return record.entity.ref.kind === 'document' && JSON.parse((record.entity as EntityOf<'document'>).body)?.format === 'everyonecode.source-import'; } catch { return false; } }); return record ? reportSchema.parse(JSON.parse((record.entity as EntityOf<'document'>).body).report) : undefined; }
  async prepare(scope: StorageScope, appPath: string) { const root = await this.root(scope); const report = await analyze(root, { ...(this.previousReport(scope) ? { previous: this.previousReport(scope)! } : {}) }); if (!report.apps.some(app => app.path === appPath && app.framework === 'react-vite')) fail('CONFLICT', '$.app', '先导入并选择实际 React/Vite 子应用；未知框架可用普通隔离预览'); return { appPath, root, message: 'React/Vite 开发映射已准备；通过项目控制台审核启动命令，连接实际服务' }; }
  async transform(scope: StorageScope, appPath: string, urlPath: string, compiled: string) { return this.serial(scope, async () => {
    {
      const root = await this.root(scope); const path = (appPath === '.' ? '' : appPath + '/') + decodeURIComponent(urlPath).replace(/^\//, '');
      if (!/\.[jt]sx$/.test(path) || path.includes('node_modules')) return { code: compiled, mapped: 0 };
      const raw = await boundedRead(await checkedFile(root, path)); const original = raw.toString('utf8');
      const report = await analyze(root, { ...(this.previousReport(scope) ? { previous: this.previousReport(scope)! } : {}) });
      const { document, registry } = this.read(scope, root); let nodes = previewNodes(path, original, report);
      const previous = registry.nodes.filter(item => item.path === path);
      nodes = nodes.map(node => { if (node.explicit) return node; const candidates = previous.filter(item => item.signature === node.signature); const unique = nodes.filter(item => item.signature === node.signature).length === 1; return candidates.length === 1 && unique ? { ...node, id: candidates[0]!.id } : node; });
      const result = instrumentModule(compiled, original, nodes);
      if (await this.root(scope) !== root || hash(await boundedRead(await checkedFile(root, path))) !== hash(raw)) fail('CONFLICT', '$.revision', '映射期间源码/绑定目录变化；保留运行时元素并重新加载');
      if (result.mapped) {
        registry.nodes = [...registry.nodes.filter(item => item.path !== path), ...nodes.map(node => mappingSchema.parse({ ...node, events: node.events.map(event => redactLog(event)) }))];
        // HMR can clear the selected runtime instance. Refresh already registered
        // definitions from the verified AST/module mapping, rather than leaving
        // their annotations tied to an old file hash until another click.
        const updates = nodes.flatMap(node => {
          const record = this.projects.local.get(scope, { kind: 'element', stableId: node.id });
          if (!record || record.archived || record.entity.ref.kind !== 'element') return [];
          const current = record.entity as EntityOf<'element'>;
          const source = sourceLocationSchema.parse({ adapter: 'react-preview', adapterVersion: '1', path: node.path, symbolId: node.id, anchor: node.signature, revision: node.revision, confidence: 'exact', displayLine: node.line });
          if (JSON.stringify(source) === JSON.stringify(current.source)) return [];
          return [{ entity: { ...current, ref: { ...current.ref, version: current.ref.version + 1 }, source }, expectedVersion: current.ref.version }];
        });
        if (updates.length > 199) fail('LIMIT_EXCEEDED', '$.mapping', '单模块需要更新超过199个已登记对象；保留原资料，拆分模块后重新映射');
        if (updates.length || JSON.stringify(registry.nodes) !== JSON.stringify(this.read(scope, root).registry.nodes)) this.save(scope, document, registry, updates);
      }
      else if (previous.length) { registry.nodes = registry.nodes.filter(item => item.path !== path); this.save(scope, document, registry); }
      return result;
    }
  }); }
  async mapping(_scope: StorageScope, registry: Registry, marker?: string): Promise<PreviewMapping | undefined> {
    const [id, revision] = marker?.split(':') ?? []; const node = registry.nodes.find(item => item.id === id && item.revision === revision); if (!node) return;
    try { const raw = await boundedRead(await checkedFile(registry.root, node.path)); if (hash(raw) === node.revision) return node; } catch { /* unavailable/removed source gives runtime-only mapping */ }
  }
  async inspect(scope: StorageScope, input: unknown) { return this.serial(scope, async () => {
    const snapshot = snapshotSchema.parse(input); const root = await this.root(scope); const { document, registry } = this.read(scope, root); const selected = snapshot.nodes.find(node => node.runtimeId === snapshot.selected); const node = await this.mapping(scope, registry, selected?.marker);
    let page = registry.pages.find(page => page.route === snapshot.route);
    if (!page) { page = { route: snapshot.route, id: createStableId() }; registry.pages.push(page); this.save(scope, document, registry, [{ entity: { schemaVersion: 1, ref: { ...scope, kind: 'page', stableId: page.id, version: 1 }, name: 'Web ' + snapshot.route.slice(0, 180), target: 'web', route: snapshot.route }, expectedVersion: 0 }]); }
    const source = node ? sourceLocationSchema.parse({ adapter: 'react-preview', adapterVersion: '1', path: node.path, symbolId: node.id, anchor: node.signature, revision: node.revision, confidence: 'exact', displayLine: node.line }) : undefined;
    const notes = await Promise.all(registry.notes.map(async note => { const occurrences = snapshot.nodes.filter(item => item.marker?.split(':')[0] === note.targetId); const mapped = occurrences.length ? await this.mapping(scope, registry, occurrences[0]!.marker) : undefined; const matched = note.targetId ? Boolean(mapped && note.route === snapshot.route) : note.generation === snapshot.generation && snapshot.nodes.some(item => item.runtimeId === note.runtimeId); return { ...note, state: matched ? 'associated' as const : 'pending' as const, reason: matched ? note.targetId ? '关联源码模板；运行实例单独显示' : '本次文档中的运行时元素' : snapshot.truncated ? 'DOM 清单截断，尚不能确定目标存在状态；缩小页面后核对' : '元素/源码已移除、路由/版本变化或无法可靠匹配；手动选择目标重新关联' }; }));
    let excerpt = ''; if (source) { const bytes = await boundedRead(await checkedFile(root, source.path)); if (hash(bytes) !== source.revision) fail('CONFLICT', '$.revision', '读取定位片段时源码变化；重新读取映射'); excerpt = bytes.toString('utf8').split(/\r?\n/).slice(Math.max(0, node!.line - 4), node!.line + 7).map((line, i) => `${Math.max(1, node!.line - 3) + i}: ${line}`).join('\n').slice(0, 6000); excerpt = redactLog(excerpt); }
    // Transient selection still uses the shared EntityRef/ElementSelection contract. Persist the page when first saving a note.
    const pageRef = this.projects.local.get(scope, { kind: 'page', stableId: page.id })!.entity.ref;
    if (node && source) { const old = this.projects.local.get(scope, { kind: 'element', stableId: node.id }); if (old?.archived) fail('CONFLICT', '$.element', '原元素已归档；核对原对象，不能自动复用'); const entity = entitySchema.parse({ ...(old?.entity ?? {}), schemaVersion: 1, name: old?.entity.name ?? (node.tag + ' · ' + node.component).slice(0, 200), ref: { ...scope, kind: 'element', stableId: node.id, version: (old?.entity.ref.version ?? 0) + 1 }, page: pageRef, source, ...(old && 'designOrigin' in old.entity && old.entity.designOrigin ? { designOrigin: old.entity.designOrigin } : {}) }); if (!old || JSON.stringify({ ...old.entity, ref: entity.ref }) !== JSON.stringify(entity)) this.projects.local.save(scope, { entity, expectedVersion: old?.entity.ref.version ?? 0 }); }
    return viewSchema.parse({ schemaVersion: 1, scope, message: '实际 DOM 与源码哈希已核对；不可靠映射仅允许运行时备注', mode: snapshot.mode, snapshot,
      ...(selected ? { selection: elementSelectionSchema.parse({ ...scope, projectId: scope.projectId!, page: pageRef, target: 'web', runtimeId: selected.runtimeId, instanceId: selected.runtimeId, ...(node ? { stableId: node.id } : {}), confidence: source ? 'exact' : 'unavailable', sources: source ? [source] : [], ...(source ? {} : { reason: selected.boundary ?? '没有当前源码/开发标记证据；不能按文字或 DOM 序号推断源码' }) }) } : {}), ...(source ? { source, component: node!.component } : {}), events: node?.events ?? [], excerpt, notes, logs: [], limits, editable: false });
  }); }
  async note(scope: StorageScope, input: Snapshot, body: string, replace?: { id: string; version: number }) { return this.serial(scope, async () => {
    const snapshot = snapshotSchema.parse(input); const root = await this.root(scope); const { document, registry } = this.read(scope, root); const selected = snapshot.nodes.find(item => item.runtimeId === snapshot.selected); if (!selected) fail('CONFLICT', '$.selection', '先在真实预览中选择一个仍存在的目标'); const node = await this.mapping(scope, registry, selected.marker);
    let page = registry.pages.find(page => page.route === snapshot.route); const extras: { entity: unknown; expectedVersion: number }[] = [];
    if (!page) { page = { route: snapshot.route, id: createStableId() }; registry.pages.push(page); extras.push({ entity: { schemaVersion: 1, ref: { ...scope, kind: 'page', stableId: page.id, version: 1 }, name: 'Web ' + snapshot.route.slice(0, 180), target: 'web', route: snapshot.route }, expectedVersion: 0 }); }
    const pageEntity = this.projects.local.get(scope, { kind: 'page', stableId: page.id })?.entity; const pageRef = pageEntity?.ref ?? { ...scope, kind: 'page', stableId: page.id, version: 1 };
    let elementRef;
    if (node) { const existing = this.projects.local.get(scope, { kind: 'element', stableId: node.id }); elementRef = existing?.entity.ref ?? { ...scope, kind: 'element', stableId: node.id, version: 1 }; if (!existing) extras.push({ entity: { schemaVersion: 1, ref: elementRef, name: (node.tag + ' · ' + node.component).slice(0, 200), page: pageRef, source: { adapter: 'react-preview', adapterVersion: '1', path: node.path, revision: node.revision, symbolId: node.id, anchor: node.signature, confidence: 'exact', displayLine: node.line } }, expectedVersion: 0 }); }
    const old = replace && registry.notes.find(note => note.id === replace.id); if (replace && (!old || old.version !== replace.version)) fail('CONFLICT', '$.version', '备注已由另一窗口修改；保留正文并重新读取');
    const id = old?.id ?? createStableId(); const record = old ? this.projects.local.get(scope, { kind: 'annotation', stableId: old.id }) : undefined; if (old && record?.entity.ref.version !== replace!.version) fail('CONFLICT', '$.annotation', '备注实体版本变化；读取历史后再关联');
    const safeBody = old?.body ?? redactLog(body); const version = (old?.version ?? 0) + 1;
    extras.push({ entity: entitySchema.parse({ schemaVersion: 1, ref: { ...scope, kind: 'annotation', stableId: id, version }, name: 'Web 元素备注', objects: [pageRef, ...(elementRef ? [elementRef] : [])], body: safeBody, authorId: scope.identityId, source: 'react-preview-v1', createdAt: record ? (record.entity as EntityOf<'annotation'>).createdAt : new Date().toISOString(), status: record ? (record.entity as EntityOf<'annotation'>).status : 'open', annotationInfo: { ...((record?.entity as EntityOf<'annotation'> | undefined)?.annotationInfo ?? { schemaVersion: 1, problems: [] }), selection: elementSelectionSchema.parse({ ...scope, page: pageRef, target: 'web', runtimeId: selected.runtimeId, ...(node ? { stableId: node.id } : {}), sources: node ? [{ adapter: 'react-preview', adapterVersion: '1', path: node.path, revision: node.revision, symbolId: node.id, anchor: node.signature, confidence: 'exact', displayLine: node.line }] : [], confidence: node ? 'exact' : 'unavailable', ...(node ? {} : { reason: '运行实例尚无可靠稳定映射' }) }), provenance: [...((record?.entity as EntityOf<'annotation'> | undefined)?.annotationInfo?.provenance ?? []), { operation: old ? 'rebind' : 'create', timestamp: new Date().toISOString(), reason: 'Web 预览显式备注操作', previous: record ? (record.entity as EntityOf<'annotation'>).objects : [] }].slice(-100) } }), expectedVersion: old?.version ?? 0 });
    registry.notes = registry.notes.filter(note => note.id !== id); registry.notes.push({ id, body: safeBody, runtimeId: selected.runtimeId, generation: snapshot.generation, route: snapshot.route, ...(node ? { targetId: node.id } : {}), state: 'associated', reason: node ? '关联源码模板；运行实例单独显示' : '仅本次文档中的运行时元素，刷新后待关联', version }); this.save(scope, document, registry, extras); return { saved: true };
  }); }
  async run(scope: StorageScope, action: string, appPath?: string, port?: number, jobId?: string) {
    const root = await this.root(scope); let plan: JobPlan | undefined;
    if (action === 'prepare-run') {
      if (!port || port > 65535 || !appPath) fail('INVALID_VALUE', '$.port', '端口范围 1024～65535；选择实际子应用'); await this.prepare(scope, appPath);
      const cwd = await checkedRoot(resolve(root, appPath)); const cli = resolve(cwd, 'node_modules/vite/bin/vite.js'); let cliBytes;
      try { cliBytes = await readFile(cli); } catch { fail('CONFLICT', '$.dependencies', 'Vite 依赖缺失；在项目控制台检查依赖并审核安装命令后再运行'); }
      this.projects.assertNotDeleting(scope); if (!this.projects.runner.policy.roots.includes(root)) this.projects.runner.policy.roots.push(root);
      jobId = createStableId(); const revision = (await analyze(root)).revision;
      plan = this.projects.runner.prepare({ schemaVersion: 1, jobId, name: 'Preview Web Vite', scope, correlation: { requestId: createStableId(), jobId }, steps: [{ id: createStableId(), name: '启动实际 Vite 开发服务（将加载项目配置）', tool: 'node', argv: [cli, '--host', '127.0.0.1', '--port', String(port), '--strictPort'], cwd, timeoutMs: 3600000, recovery: 'manual' }] });
      this.#plans.set(jobId, { root, appPath, revision, cliHash: hash(cliBytes), plan }); if (this.#plans.size > 20) this.#plans.delete(this.#plans.keys().next().value!);
    } else if (action === 'authorize-run') {
      const planned = jobId && this.#plans.get(jobId); if (!planned || planned.root !== root || JSON.stringify(planned.plan.spec.scope) !== JSON.stringify(scope)) fail('CONFLICT', '$.plan', '启动计划已过期；重新检查命令');
      if ((await analyze(root)).revision !== planned.revision || hash(await readFile(resolve(root, planned.appPath, 'node_modules/vite/bin/vite.js'))) !== planned.cliHash) fail('CONFLICT', '$.revision', '源码/开发工具已变化；重新审核启动命令');
      this.projects.assertNotDeleting(scope); const grant = this.projects.runner.authorize(planned.plan.spec, planned.plan.digest); this.projects.runner.submit(planned.plan.spec, grant); this.#plans.delete(jobId!);
    } else { const job = this.projects.runner.list(scope).find(job => job.spec.jobId === jobId && job.spec.name === 'Preview Web Vite'); if (!job) fail('CONFLICT', '$.job', '启动任务不属于当前项目预览'); if (action === 'stop-run') this.projects.runner.cancel(scope, jobId!); }
    const notes = this.read(scope, root).registry.notes.map(note => ({ ...note, state: 'pending' as const, reason: '启动操作不代表元素关联；连接预览后读取' }));
    return viewSchema.parse({ schemaVersion: 1, scope, mode: 'run', message: action === 'prepare-run' ? '审核完整命令与目录；授权后执行真实 Vite 配置及项目代码' : '已读取实际启动任务；非零/缺依赖/端口冲突查看日志，停止后可重新检查', notes, logs: [], events: [], excerpt: '', limits, editable: false, jobId, runtime: new RuntimeService(this.projects.runner).view(scope, { ...(plan ? { plan } : {}), ...(!plan && jobId ? { events: this.projects.runner.events(scope, jobId, 0) } : {}) }) });
  }
}
