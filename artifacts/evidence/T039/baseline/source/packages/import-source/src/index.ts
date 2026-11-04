import { mkdir, readdir, writeFile, rename, lstat } from 'node:fs/promises';
import { resolve, dirname, basename } from 'node:path';
import { pathToFileURL } from 'node:url';
import { commandSchema, commandResultSchema, entitySchema, fail, stableIdSchema, toContractError, type CommandResult } from '@everyonecode/contracts';
import { createStableId } from '@everyonecode/domain';
import { ProjectService } from '@everyonecode/projects';
import type { StorageScope } from '@everyonecode/storage/protocol';
import { redactLog } from '@everyonecode/runtime/redact';
import { GitService } from '@everyonecode/git';
import { analyze, boundedRead, checkedRoot, inside, scan, type SourceReport } from '@everyonecode/project-adapters/react';
import { requestSchema, jobSchema, viewSchema, type ImportJob } from './protocol.js';
import { decodeZip, extractZip } from './zip.js';
export * from './protocol.js';
export { decodeZip } from './zip.js';
type Picked = { source?: string; parent?: string };
type Active = { controller: AbortController; job: ImportJob; done?: Promise<void> };
export class SourceImportService {
  #active = new Map<string, Active>(); #writes = new Map<string, Promise<void>>(); #starting = new Set<string>();
  constructor(readonly projects: ProjectService, readonly directory: string, readonly git = new GitService(projects, projects.runner)) {}
  #file(identityId: string, id: string) { return resolve(this.directory, identityId, id + '.json'); }
  async #save(job: ImportJob) { const file = this.#file(job.scope.identityId, job.id); const content = JSON.stringify(jobSchema.parse(job)); if (content.length > 2000000) fail('LIMIT_EXCEEDED', '$.report', '导入记录超限；选择子应用');
    const previous = this.#writes.get(job.id) ?? Promise.resolve(); const next = previous.catch(() => {}).then(async () => { await mkdir(dirname(file), { recursive: true }); const temporary = file + '.' + createStableId() + '.tmp'; await writeFile(temporary, content, { flag: 'wx' }); await rename(temporary, file); }); this.#writes.set(job.id, next); await next;
  }
  async #load(identityId: string, id: string) { const previous = this.#writes.get(id) ?? Promise.resolve(); const read = previous.catch(() => {}).then(async () => JSON.parse((await boundedRead(this.#file(identityId, id), 2000000)).toString('utf8'))); this.#writes.set(id, read.then(() => {})); return read; }
  #allow(job: ImportJob, scope: StorageScope) { if (job.scope.identityId !== scope.identityId || scope.projectId !== job.scope.projectId && scope.projectId !== job.targetScope?.projectId) fail('CONFLICT', '$.scope', '导入记录不属于当前身份/项目；返回原范围读取'); }
  async #read(scope: StorageScope, id: string) {
    const active = this.#active.get(id); if (active && active.job.state !== 'running' && active.done) await active.done;
    const live = this.#active.get(id)?.job; const job: ImportJob = jobSchema.parse(live ?? await this.#load(scope.identityId, id)); this.#allow(job, scope);
    if (job.state === 'running' && !this.#active.has(id)) { job.state = 'interrupted'; job.message = '客户端/后台中断；已写入源码保留，核对目标目录及 Git 任务，不自动重试'; job.updatedAt = new Date().toISOString(); await this.#save(job); } return job;
  }
  async view(scope: StorageScope, id?: string, adopted?: StorageScope) {
    this.projects.local.revision(scope); const imports: ImportJob[] = []; let files: string[] = []; try { files = (await readdir(resolve(this.directory, scope.identityId))).filter(f => /^[0-9a-f-]{36}\.json$/.test(f)); } catch { /* new identity has no import history */ }
    if (files.length > 100) fail('LIMIT_EXCEEDED', '$.imports', '导入历史超过 100 条；保留日志并使用新范围');
    for (const file of files) { const id = file.slice(0, -5); const raw = jobSchema.parse(this.#active.get(id)?.job ?? await this.#load(scope.identityId, id)); if (raw.scope.projectId !== scope.projectId && raw.targetScope?.projectId !== scope.projectId) continue; const job = await this.#read(scope, raw.id); const summary = { ...job }; delete summary.report; imports.push(summary); }
    return viewSchema.parse({ schemaVersion: 1, scope: adopted ?? scope, imports: imports.sort((a, b) => b.createdAt.localeCompare(a.createdAt)), ...(id ? { selected: await this.#read(scope, id) } : {}) });
  }
  #message(job: ImportJob, message: string) { job.message = redactLog(message).slice(0, 1000) || '正在处理'; job.updatedAt = new Date().toISOString(); const last = job.logs.at(-1)?.sequence ?? 0; job.logs.push({ sequence: last + 1, at: job.updatedAt, message: job.message }); job.logs = job.logs.slice(-200); }
  async #run(job: ImportJob, picked: Picked, request: ReturnType<typeof requestSchema.parse>, active: Active) {
    let release: (() => void) | undefined;
    try {
      const signal = active.controller.signal; let root: string; let copied: Awaited<ReturnType<typeof scan>> | undefined;
      if (request.action === 'reanalyze') { if (!job.root || !job.targetScope || !job.reportId) fail('CONFLICT', '$.report', '导入未完成；从目标目录重新分析'); root = await checkedRoot(job.root); }
      else if (request.action === 'start') {
        if (['directory', 'directory-copy'].includes(request.kind) && picked.source) {
          let metadata = false; try { metadata = (await lstat(resolve(picked.source, '.everyonecode/manifest.json'))).isFile(); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
          if (metadata) fail('CONFLICT', '$.source', '发现完整项目资料清单；请在“源码与完整资料导出恢复”选择目录并预览恢复，核对校验和身份/ID 映射，不能按普通源码静默丢弃资料');
        }
        if (request.kind === 'directory') { if (!picked.source) fail('CONFLICT', '$.source', '通过原生选择器选择源码目录'); root = await checkedRoot(picked.source); }
        else {
          if (!picked.parent) fail('CONFLICT', '$.parent', '通过原生选择器选择导入父目录'); const parent = await checkedRoot(picked.parent); root = resolve(parent, request.folder);
          if (request.kind === 'directory-copy') { if (!picked.source) fail('CONFLICT', '$.source', '选择普通源码目录'); const origin = await checkedRoot(picked.source); if (inside(origin, root)) fail('CONFLICT', '$.destination', '独立副本不能创建在原源码内部；选择其他父目录'); copied = await scan(origin, signal, message => this.#message(job, message)); }
          // Validate the entire ZIP before creating a directory or a project record.
          if (request.kind === 'zip') { if (!picked.source) fail('CONFLICT', '$.source', '选择 ZIP 文件'); const entries = decodeZip(await boundedRead(picked.source, 64 * 1048576)); if (entries.some(e => e.path === '.everyonecode/manifest.json')) fail('CONFLICT', '$.source', 'ZIP 含完整资料；请在“源码与完整资料导出恢复”选择 ZIP 并预览恢复，不能静默丢弃资料'); }
          await mkdir(root); await checkedRoot(root); job.root = root; this.#message(job, '独占创建目标目录；失败/取消后保留目录便于核对'); await this.#save(job);
        }
        const openCommand = commandSchema.parse({ protocolVersion: { major: 1, minor: 0 }, name: 'projects.execute', commandId: createStableId(), correlation: { requestId: createStableId() }, issuedAt: new Date().toISOString(), ...job.scope, payload: { action: 'open-directory' } });
        const opened = await this.projects.execute(openCommand, job.scope, root); if (!opened.ok) fail('CONFLICT', '$.project', opened.error.message); job.targetScope = (opened.value as { scope: StorageScope }).scope; job.root = root;
      } else fail('INVALID_VALUE', '$.action', '无效导入动作');
      const scope = job.targetScope!; this.projects.runs.assertIdle(scope); release = this.projects.acquireSource(scope); await this.#save(job);
      const progress = (message: string) => { this.#message(job, message); };
      if (copied) { for (const file of copied) { signal.throwIfAborted(); await checkedRoot(root); const target = resolve(root, file.path); await mkdir(dirname(target), { recursive: true }); await checkedRoot(dirname(target)); await writeFile(target, file.bytes, { flag: 'wx' }); progress('已复制普通源码：' + file.path.slice(-500)); } this.#message(job, '独立源码副本已创建；未复制依赖/构建缓存、.git 和产品元数据；原项目保持原字节'); }
      if (request.action === 'start' && request.kind === 'zip') await extractZip(await boundedRead(picked.source!, 64 * 1048576), root, signal, progress);
      if (request.action === 'start' && ['git', 'git-local'].includes(request.kind)) {
        const source = request.kind === 'git' ? request.url : pathToFileURL(await checkedRoot(picked.source!)).href;
        release(); release = undefined;
        await this.git.sourceArchive(scope, { expectedRoot: root, source, local: request.kind === 'git-local', template: resolve(this.directory, 'empty-git-template'), signal,
          consume: async archive => { await extractZip(await boundedRead(archive, 64 * 1048576), root, signal, progress); },
          onJob: async (id, plan) => { job.jobs.push(stableIdSchema.parse(id)); this.#message(job, 'Git 受控执行计划：' + JSON.stringify(plan.commands)); await this.#save(job); }
        });
        release = this.projects.acquireSource(scope);
        this.#message(job, 'Git HEAD 通过标准 archive 读取，无 checkout filters；禁用 export-ignore/export-subst 保留原对象内容，.git 保留；子模块不递归导入');
      }
      const stored = this.projects.local.list(scope, { kind: 'document', limit: 200 }).find(record => { try { return JSON.parse((record.entity as { body: string }).body).format === 'everyonecode.source-import'; } catch { return false; } });
      const previous = stored ? JSON.parse((stored.entity as { body: string }).body).report as SourceReport : undefined;
      if (request.action === 'reanalyze' && (stored?.entity.ref.stableId !== job.reportId || stored?.entity.ref.version !== request.expectedVersion)) fail('CONFLICT', '$.version', '分析报告已被其他窗口更新；保留修正并读取最新版本');
      const report = await analyze(root, { ...(previous ? { previous } : {}), ...(request.action === 'reanalyze' ? { corrections: [...request.corrections] } : {}), signal, progress }); signal.throwIfAborted();
      // Recheck a second independent filesystem baseline before committing the report.
      const second = await analyze(root, { previous: report, signal }); if (second.revision !== report.revision) fail('CONFLICT', '$.revision', '分析期间源码发生变化；原文件保留，重新分析');
      const body = JSON.stringify({ format: 'everyonecode.source-import', report }); if (body.length > 900000) fail('LIMIT_EXCEEDED', '$.report', '分析报告超过 900000 字符；选择子应用范围');
      const id = stored?.entity.ref.stableId ?? createStableId(); const expectedVersion = stored?.entity.ref.version ?? 0;
      const entity = entitySchema.parse({ schemaVersion: 1, ref: { ...scope, kind: 'document', stableId: id, version: expectedVersion + 1 }, name: '源码导入分析 · ' + basename(root).slice(0, 160), documentType: 'other', body, status: 'draft' });
      this.projects.local.save(scope, { entity, expectedVersion }); job.report = report; job.reportId = id; job.reportVersion = expectedVersion + 1; job.state = 'completed'; this.#message(job, '源码识别与基线已保存；' + report.apps.length + ' 个应用，' + report.subset.length + ' 个 AST 节点；未执行安装/启动脚本');
    } catch (error) { job.state = active.controller.signal.aborted ? 'cancelled' : 'failed'; this.#message(job, (active.controller.signal.aborted ? '操作已取消；已写入部分保留，不自动清理或重试。' : '导入失败；源码与原文件保留。') + (error instanceof Error ? error.message : String(error))); }
    finally { release?.(); try { await this.#save(job); } finally { this.#active.delete(job.id); } }
  }
  async execute(input: unknown, scope: StorageScope, picked: Picked = {}): Promise<CommandResult> {
    const command = commandSchema.parse(input);
    try {
      if (command.name !== 'imports.execute' || command.identityId !== scope.identityId || command.projectId !== scope.projectId) fail('CONFLICT', '$.scope', '窗口身份/项目已变化；先读取导入记录'); this.projects.local.revision(scope); const request = requestSchema.parse(command.payload); let id: string | undefined; let adopted: StorageScope | undefined;
      switch (request.action) {
        case 'list': break;
        case 'start': {
          const key = JSON.stringify(scope); if (this.#starting.has(key) || [...this.#active.keys()].length >= 4) fail('CONFLICT', '$.import', '导入正在进行；等待或取消当前操作'); this.#starting.add(key);
          try { const history = await this.view(scope); if (history.imports.length >= 100) fail('LIMIT_EXCEEDED', '$.history', '导入历史已满；保留记录后使用新范围');
            id = createStableId(); const timestamp = new Date().toISOString(); const job: ImportJob = jobSchema.parse({ schemaVersion: 1, id, scope, kind: request.kind, state: 'running', createdAt: timestamp, updatedAt: timestamp, message: '等待只读导入检查', source: request.kind === 'git' ? request.url : picked.source ?? '未选择源文件', logs: [], jobs: [] }); await this.#save(job);
            const active: Active = { controller: new AbortController(), job }; this.#active.set(id, active); active.done = this.#run(job, picked, request, active).catch(() => {});
          } finally { this.#starting.delete(key); } break;
        }
        case 'read': id = request.id; break;
        case 'cancel': { id = request.id; await this.#read(scope, id); const active = this.#active.get(id); if (active) { active.controller.abort(new Error('用户取消')); await active.done; } break; }
        case 'adopt': { id = request.id; const job = await this.#read(scope, id); if (job.state !== 'completed' || !job.targetScope) fail('CONFLICT', '$.state', '导入未完成；先核对错误/目标目录'); await checkedRoot(job.root!); adopted = job.targetScope; break; }
        case 'reanalyze': { id = request.id; const job = await this.#read(scope, id); if (this.#active.has(id) || !job.targetScope || !job.root) fail('CONFLICT', '$.state', '导入仍在运行或缺少目标；先读取记录'); const active: Active = { controller: new AbortController(), job }; this.#active.set(id, active); job.state = 'running'; this.#message(job, '正在重新分析并验证人工修正'); await this.#save(job); active.done = this.#run(job, {}, request, active).catch(() => {}); break; }
      }
      return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: true, value: await this.view(scope, id, adopted) });
    } catch (error) { const result = toContractError(error); return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: { ...result, message: redactLog(error instanceof Error ? error.message : result.message).slice(0, 1000) } }); }
  }
  async close() { for (const active of this.#active.values()) active.controller.abort(new Error('客户端关闭')); await Promise.all([...this.#active.values()].map(a => a.done)); await Promise.all(this.#writes.values()); }
}
