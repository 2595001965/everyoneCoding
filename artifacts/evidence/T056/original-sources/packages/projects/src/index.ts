import { mkdir, lstat, realpath } from 'node:fs/promises';
import { resolve, basename, parse } from 'node:path';
import { commandSchema, commandResultSchema, fail, toContractError, ContractValidationError, type CommandResult } from '@everyonecode/contracts';
import { storageError } from '@everyonecode/storage/service';
import { LocalStore } from '@everyonecode/storage';
import type { StorageScope } from '@everyonecode/storage/protocol';
import { JobRunner } from '@everyonecode/runtime';
import { configSchema, settingsSchema, projectRequestSchema, projectViewSchema, type ProjectSettings, type ProjectView } from './protocol.js';
import { directory, inside, inspectProject } from './environment.js';
import { ProjectRuns } from './runs.js';
import { createStableId } from '@everyonecode/domain';
export { findTools } from './environment.js';
export * from './protocol.js';
const emptyConfig = () => configSchema.parse({ schemaVersion: 1, services: [] });
export class ProjectService {
  readonly local: LocalStore; readonly runs: ProjectRuns;
  #mutating = new Set<string>();
  #trash = new Map<string, string>();
  #sourceLeases = new Map<string, string>();
  #sourceBusy(scope: StorageScope, recovering = false) {
    const root = scope.projectId ? this.settings(scope).value?.root.toLowerCase() : undefined;
    if (this.#sourceLeases.has(JSON.stringify(scope)) || Boolean(root && [...this.#sourceLeases.values()].some(value => value.toLowerCase() === root))) return true;
    if (root) for (const identity of this.local.identities()) for (const project of this.local.projects(identity.id, true)) {
      const other = { identityId: identity.id as StorageScope['identityId'], projectId: project.ref.stableId };
      if (recovering && other.identityId === scope.identityId && other.projectId === scope.projectId) continue;
      if (this.settings(other).value?.root.toLowerCase() === root && this.local.scan(other).some(r => r.entity.ref.kind === 'changeset' && 'status' in r.entity && ['applying', 'recovering', 'failed'].includes(r.entity.status))) return true;
    }
    return false;
  }
  acquireSource(scope: StorageScope, recovering = false) {
    const key = JSON.stringify(scope); this.assertNotDeleting(scope);
    if (this.#sourceBusy(scope, recovering) || this.#mutating.has(key)) fail('CONFLICT', '$.root', '源码或项目操作进行中，或存在未完成变更集；先等当前操作结束或进入变更集中心恢复');
    this.#sourceLeases.set(key, this.settings(scope).value?.root ?? ''); return () => this.#sourceLeases.delete(key);
  }
  constructor(path: string, readonly runner: JobRunner) { this.local = new LocalStore(path); this.runs = new ProjectRuns(path, runner); }
  settings(scope: StorageScope) { const record = this.local.projectManagement(scope); return { version: record.version, ...(record.value === undefined ? {} : { value: settingsSchema.parse(record.value) }) }; }
  #require(scope: StorageScope) { this.local.revision(scope); if (!scope.projectId) fail('CONFLICT', '$.scope', '先选择或绑定源码项目'); const settings = this.settings(scope); if (!settings.value?.root) fail('CONFLICT', '$.root', '该资料范围尚未绑定源码；选择绑定目录'); return settings as { version: number; value: ProjectSettings }; }
  #active(scope: StorageScope) { const record = this.local.get(scope, { kind: 'project', stableId: scope.projectId! }); if (!record || record.archived || this.settings(scope).value?.removed) fail('CONFLICT', '$.project', '项目已归档或移除；从目录恢复后再运行'); }
  #allowRoot(root: string) { if (!this.runner.policy.roots.includes(root)) this.runner.policy.roots.push(root); }
  assertNotDeleting(scope: StorageScope) { if (this.#trash.has(JSON.stringify(scope))) fail('CONFLICT', '$', '正在核对或删除磁盘目录；关闭确认后再启动任务'); }
  async #sourceRoot(settings: ProjectSettings) { const root = await directory(settings.root); if (root !== settings.root) fail('CONFLICT', '$.root', '源码根目录的链接目标已变化；重新选择并绑定目录再运行'); return root; }
  catalog(identityId: StorageScope['identityId']) {
    return this.local.projects(identityId, true).map(entity => {
      const scope = { identityId, projectId: entity.ref.stableId }; const record = this.settings(scope); const archived = this.local.get(scope, { kind: 'project', stableId: entity.ref.stableId })!.archived;
      return { entity, archived, settingsVersion: record.version, ...(record.value ? { settings: record.value } : {}) };
    }).filter(p => !p.settings?.removed).sort((a, b) => (b.settings?.lastOpenedAt ?? '').localeCompare(a.settings?.lastOpenedAt ?? ''));
  }
  view(scope: StorageScope, extras: Partial<Pick<ProjectView, 'inspection' | 'plan' | 'events'>> = {}) {
    this.local.revision(scope); return projectViewSchema.parse({ schemaVersion: 1, scope, catalog: this.catalog(scope.identityId), groups: scope.projectId ? this.runs.list(scope) : [], tools: Object.keys(this.runner.policy.tools), events: [], ...extras });
  }
  async #picked(scope: StorageScope, request: Extract<ReturnType<typeof projectRequestSchema.parse>, { action: 'create' | 'open-directory' | 'bind-directory' }>, selected: string) {
    let root = await directory(selected);
    if (request.action === 'create') {
      if (!/^[^<>:"/\\|?*\x00-\x1f]+$/.test(request.folder) || /[. ]$/.test(request.folder) || ['.', '..'].includes(request.folder) || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(request.folder)) fail('INVALID_VALUE', '$.folder', '新目录名称无效；使用单个合法 Windows 目录名');
      const target = resolve(root, request.folder); if (!inside(root, target) || target === root) fail('CONFLICT', '$.folder', '新建目录必须位于所选父目录内');
      // Exclusive create: never overwrite or clear an existing directory. A failed DB write leaves the folder for recovery.
      try { await mkdir(target); } catch { fail('CONFLICT', '$.folder', '目录已存在或无法创建；打开已有目录，或更换名称并检查权限'); } root = await directory(target);
    }
    if (request.action === 'bind-directory') {
      this.runs.assertIdle(scope); const current = this.settings(scope);
      if (this.local.projects(scope.identityId, true).some(p => p.ref.stableId !== scope.projectId && this.settings({ identityId: scope.identityId, projectId: p.ref.stableId }).value?.root.toLowerCase() === root.toLowerCase())) fail('CONFLICT', '$.root', '当前身份下该目录已绑定其他项目；从最近项目打开');
      const settings = settingsSchema.parse({ schemaVersion: 1, root, config: current.value?.config ?? emptyConfig(), removed: false, lastOpenedAt: new Date().toISOString() });
      this.local.saveProjectManagement(scope, settings, request.expectedVersion); this.#allowRoot(root); return scope;
    }
    const existing = this.local.projects(scope.identityId, true).find(p => this.settings({ identityId: scope.identityId, projectId: p.ref.stableId }).value?.root.toLowerCase() === root.toLowerCase());
    if (existing) {
      const nextScope = { identityId: scope.identityId, projectId: existing.ref.stableId }; const settings = this.#require(nextScope);
      this.local.saveProjectManagement(nextScope, { ...settings.value, removed: false, lastOpenedAt: new Date().toISOString() }, settings.version, { expectedVersion: existing.ref.version, name: existing.name, archived: false }); this.#allowRoot(root); return nextScope;
    }
    let metadata = false; try { metadata = (await lstat(resolve(root, '.everyonecode/manifest.json'))).isFile(); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
    if (metadata) fail('CONFLICT', '$.root', '发现完整资料清单；使用“源码与完整资料导出恢复”预览校验及身份/ID 映射后恢复，不能仅创建空资料项目');
    const entity = this.local.createProject(scope.identityId, request.action === 'create' ? request.name : basename(root), settingsSchema.parse({ schemaVersion: 1, root, config: emptyConfig(), removed: false, lastOpenedAt: new Date().toISOString() }));
    this.#allowRoot(root); return { identityId: scope.identityId, projectId: entity.ref.stableId };
  }
  // Trusted main supplies a native picker result separately; renderer request has no arbitrary path field.
  async execute(input: unknown, activeScope: StorageScope, pickedDirectory?: string): Promise<CommandResult> {
    const command = commandSchema.parse(input); const key = JSON.stringify(activeScope); let locked = false;
    try {
      if (command.name !== 'projects.execute' || command.identityId !== activeScope.identityId || command.projectId !== activeScope.projectId) fail('CONFLICT', '$.scope', '窗口身份或项目已变化；重新读取控制台');
      const request = projectRequestSchema.parse(command.payload); this.local.revision(activeScope); let scope = activeScope; const extras: { inspection?: NonNullable<ProjectView['inspection']>; plan?: NonNullable<ProjectView['plan']>; events?: ProjectView['events'] } = {};
      if (!['list', 'inspect', 'logs'].includes(request.action)) { if (this.#mutating.has(key) || this.#sourceBusy(scope)) fail('CONFLICT', '$', '项目或 Git 操作正在进行；等结果保存后重试'); this.#mutating.add(key); locked = true; }
      switch (request.action) {
        case 'list': break;
        case 'create': case 'open-directory': case 'bind-directory': if (!pickedDirectory) fail('CONFLICT', '$.root', '通过客户端目录选择器选择项目'); scope = await this.#picked(scope, request, pickedDirectory); break;
        case 'select': {
          const entry = this.catalog(scope.identityId).find(p => p.entity.ref.stableId === request.projectId); if (!entry) fail('CONFLICT', '$.projectId', '项目不属于当前身份的管理目录');
          scope = { identityId: scope.identityId, projectId: request.projectId }; if (entry.settings) this.local.saveProjectManagement(scope, { ...entry.settings, lastOpenedAt: new Date().toISOString() }, entry.settingsVersion); break;
        }
        case 'inspect': { const settings = this.#require(scope); extras.inspection = await inspectProject(settings.value.root, settings.value.config, this.runner.policy.tools); break; }
        case 'save-config': { this.#active(scope); this.runs.assertIdle(scope); const settings = this.#require(scope); this.local.saveProjectManagement(scope, { ...settings.value, config: request.config }, request.expectedVersion); break; }
        case 'rename': case 'archive': case 'remove': {
          this.runs.assertIdle(scope); const record = this.local.get(scope, { kind: 'project', stableId: scope.projectId! }); if (!record) fail('CONFLICT', '$.project', '项目不存在');
          const settings = this.settings(scope); const value = { ...(settings.value ?? settingsSchema.parse({ schemaVersion: 1, root: '', config: emptyConfig(), removed: false, lastOpenedAt: new Date().toISOString() })), ...(request.action === 'remove' ? { removed: true } : {}) };
          this.local.saveProjectManagement(scope, value, settings.version, { expectedVersion: request.expectedVersion, name: request.action === 'rename' ? request.name : record.entity.name, archived: request.action === 'remove' || request.action === 'archive' ? request.action === 'remove' || request.archived : record.archived });
          if (request.action === 'remove' || request.action === 'archive' && request.archived) scope = { identityId: scope.identityId, projectId: null }; break;
        }
        case 'prepare': { this.#active(scope); const settings = this.#require(scope); const root = await this.#sourceRoot(settings.value); this.#allowRoot(root); extras.plan = await this.runs.prepare(scope, root, settings.value.config, settings.version); break; }
        case 'start': { this.#active(scope); const settings = this.#require(scope); const root = await this.#sourceRoot(settings.value); this.#allowRoot(root); await this.runs.start(request.plan, scope, root, settings.value.config, settings.version); break; }
        case 'stop': await this.runs.stop(scope, request.groupId); break;
        case 'logs': { const group = this.runs.get(scope, request.groupId); const service = group.services.find(s => s.id === request.serviceId); if (!service) fail('CONFLICT', '$.service', '服务不属于这个运行组合');
          const job = this.runner.list(scope).find(j => j.spec.jobId === service.jobId); if (job) extras.events = this.runner.events(scope, service.jobId, request.after); break; }
      }
      return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: true, value: this.view(scope, extras) });
    } catch (error) { const result = error instanceof ContractValidationError ? { ...toContractError(error), message: error.issues[0]!.message } : storageError(error);
      return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: result }); }
    finally { if (locked) this.#mutating.delete(key); }
  }
  async prepareTrash(scope: StorageScope, protectedRoots: string[]) {
    this.runs.assertIdle(scope); const settings = this.#require(scope); const root = await directory(settings.value.root);
    if ((await lstat(settings.value.root)).isSymbolicLink() || root === parse(root).root || protectedRoots.some(p => inside(root, resolve(p)))) fail('CONFLICT', '$.root', '禁止删除系统/用户/产品目录或包含产品数据的上级目录');
    for (const identity of this.local.identities()) for (const project of this.local.projects(identity.id, true)) {
      if (identity.id === scope.identityId && project.ref.stableId === scope.projectId) continue;
      const other = this.settings({ identityId: identity.id as StorageScope['identityId'], projectId: project.ref.stableId }).value?.root;
      if (other && inside(root, other)) fail('CONFLICT', '$.root', '目录包含其他受管理项目；先分别处理，禁止递归删除父目录');
    }
    const exact = await realpath(settings.value.root); if (exact !== root) fail('CONFLICT', '$.root', '目录已变化；重新检查');
    return { root, settingsVersion: settings.version };
  }
  async beginTrash(scope: StorageScope, protectedRoots: string[]) {
    const key = JSON.stringify(scope); if (this.#mutating.has(key) || this.#sourceBusy(scope)) fail('CONFLICT', '$', '项目或 Git 正在操作；完成后再删除');
    this.#mutating.add(key);
    try { const checked = await this.prepareTrash(scope, protectedRoots); const token = createStableId(); this.#trash.set(key, token); return { ...checked, token }; }
    catch (error) { this.#mutating.delete(key); throw error; }
  }
  async checkTrash(scope: StorageScope, token: string, protectedRoots: string[]) { if (this.#trash.get(JSON.stringify(scope)) !== token) fail('CONFLICT', '$', '目录删除授权已失效；重新检查'); return { ...await this.prepareTrash(scope, protectedRoots), token }; }
  endTrash(scope: StorageScope, token: string) { const key = JSON.stringify(scope); if (this.#trash.get(key) === token) { this.#trash.delete(key); this.#mutating.delete(key); } }
  async close() { await this.runs.close(); this.local.close(); }
}
