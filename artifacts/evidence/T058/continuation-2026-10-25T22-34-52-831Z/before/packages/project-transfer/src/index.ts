import { mkdir, readdir, writeFile, rename, unlink, lstat, link, realpath } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { execFile } from 'node:child_process';
import { commandSchema, commandResultSchema, fail, toContractError, ContractValidationError, type CommandResult } from '@everyonecode/contracts';
import { createStableId } from '@everyonecode/domain';
import type { ProjectService } from '@everyonecode/projects';
import { settingsSchema } from '@everyonecode/projects/protocol';
import { type StorageArchive, type StorageScope } from '@everyonecode/storage/protocol';
import { boundedRead, checkedRoot, inside } from '@everyonecode/project-adapters/react';
import { requestSchema, viewSchema, previewSchema, jobSchema, folderSchema, optionsSchema, type TransferOptions, type TransferJob, type TransferPreview } from './protocol.js';
import { appendMetadata, archiveDigest, digest, makeMapping, portable, remapArchive, safeInput, validateFiles, verifyArchive } from './archive.js';
import { collect, encodeZip, loadSource, secretContent, sensitivePath, writeEntry, type FileEntry } from './files.js';
export * from './protocol.js';
type Mutable<T> = { -readonly [K in keyof T]: T[K] };
type Plan = { scope: StorageScope; preview: TransferPreview; files: FileEntry[]; archive?: StorageArchive; root: string; kind: 'directory' | 'zip'; options?: TransferOptions; expires: number; globalRevision: number };
type Active = { job: Mutable<TransferJob>; controller: AbortController; done?: Promise<void> };
export class ProjectTransfer {
  #plans = new Map<string, Plan>(); #active = new Map<string, Active>(); #starting = new Set<string>();
  constructor(readonly projects: ProjectService, readonly directory: string, readonly sessionsDirectory?: string,
    readonly checkpoint: (point: string) => Promise<void> = async () => {}) {}
  async #save(job: TransferJob) { const folder = resolve(this.directory, job.scope.identityId); await mkdir(folder, { recursive: true }); const file = resolve(folder, job.id + '.json'), temporary = file + '.pending';
    await writeFile(temporary, JSON.stringify(jobSchema.parse(job), null, 2)); await rename(temporary, file); }
  #same(a: StorageScope, b: StorageScope) { return a.identityId === b.identityId && a.projectId === b.projectId; }
  async view(scope: StorageScope, preview?: TransferPreview) {
    this.projects.local.revision(scope); const jobs: TransferJob[] = []; const folder = resolve(this.directory, scope.identityId);
    let entries: string[] = []; try { entries = await readdir(folder); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
    for (const file of entries.filter(f => /^[a-f0-9-]{36}\.json$/.test(f))) {
      const active = this.#active.get(file.slice(0, -5));
      if (active) { if (this.#same(active.job.scope, scope)) jobs.push(active.job); continue; }
      const job = jobSchema.parse(JSON.parse((await boundedRead(resolve(folder, file), 20000)).toString('utf8')));
      if (!this.#same(job.scope, scope)) continue;
      if (job.state === 'running') { const interrupted = { ...job, state: 'interrupted' as const, updatedAt: new Date().toISOString(), message: '后台中断；保留目标目录与已提交资料。先核对目标项目/校验清单，不自动重试或执行历史命令' }; await this.#save(interrupted); jobs.push(interrupted); }
      else jobs.push(job);
    }
    if (jobs.length > 200) fail('LIMIT_EXCEEDED', '$.jobs', '导出恢复历史超过 200；保留日志后选择新范围');
    const global = { ...scope, projectId: null }, snapshot = scope.projectId ? this.projects.local.exportArchive(scope) : undefined;
    const latest = new Map<string, StorageArchive['history'][number]>(); for (const record of snapshot?.history ?? this.projects.local.list(global, { kind: 'memory' })) if (record.entity.ref.projectId === null) latest.set(record.entity.ref.stableId, record);
    return viewSchema.parse({ schemaVersion: 1, scope, longTerm: [...latest.values()].map(r => ({ id: r.entity.ref.stableId, name: r.entity.name, version: r.entity.ref.version, archived: r.archived })), jobs: jobs.sort((a, b) => b.createdAt.localeCompare(a.createdAt)), ...(preview ? { preview } : {}) });
  }
  async #optional(scope: StorageScope, root: string, options: TransferOptions, signal: AbortSignal) {
    const files: FileEntry[] = [];
    if (options.sessions) {
      if (!this.sessionsDirectory) fail('UNSUPPORTED_FEATURE', '$.sessions', '会话资料目录未配置');
      const folder = resolve(this.sessionsDirectory, scope.identityId, scope.projectId!);
      try { for (const entry of (await collect(folder, signal, { archive: true })).files) {
        if (!/^[a-f0-9-]{36}\.json$/.test(entry.path)) fail('CONFLICT', '$.sessions', '会话目录存在未知文件：' + entry.path);
        const data = JSON.parse(entry.bytes.toString('utf8')); if (!this.#same(data.scope, scope)) fail('CONFLICT', '$.sessions', '会话不属于当前范围');
        // Export inert source evidence. Never import into the live execution journal.
        const sanitized = JSON.parse(JSON.stringify(data, (key, value) => /^(?:credentialRef|accountId)$/i.test(key) ? undefined : value));
        files.push({ path: '.everyonecode/optional/sessions/' + entry.path, bytes: Buffer.from(JSON.stringify(sanitized, null, 2)) });
      } } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
    }
    if (options.tasks) { const jobs = this.projects.runner.list(scope); const data = jobs.map(j => ({ ...j, events: this.projects.runner.events(scope, j.spec.jobId, 0) })); files.push({ path: '.everyonecode/optional/runtime.json', bytes: Buffer.from(JSON.stringify(data, null, 2)) }); }
    if (options.git) {
      const tool = this.projects.runner.policy.tools.git; if (!tool) fail('UNSUPPORTED_FEATURE', '$.git', 'Git 未注册；安装 Git 后重试');
      const run = async (args: string[], input = '') => {
        signal.throwIfAborted(); return new Promise<Buffer>((accept, reject) => {
          const child = execFile(tool, ['--no-optional-locks', '-c', 'core.hooksPath=NUL', '-c', 'core.fsmonitor=false', '-C', root, ...args], { encoding: 'buffer', maxBuffer: 32 * 1048576, timeout: 60000, windowsHide: true, signal,
            env: { SystemRoot: process.env.SystemRoot, PATH: process.env.PATH, HOME: process.env.USERPROFILE, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: 'NUL', GIT_TERMINAL_PROMPT: '0', GIT_NO_REPLACE_OBJECTS: '1', GIT_NO_LAZY_FETCH: '1' } }, (error, stdout) => { if (error) reject(new Error('Git 历史核验失败；检查仓库、权限和完整对象后重试')); else accept(stdout); });
          child.stdin?.on('error', () => {}); child.stdin?.end(input);
        });
      };
      const repository = await realpath(resolve((await run(['rev-parse', '--show-toplevel'])).toString('utf8').trim()));
      if (repository !== root) fail('CONFLICT', '$.git', '当前项目是仓库子目录；不能导出父级仓库或无关项目历史。绑定仓库根目录，或取消 Git 历史选项');
      const refs = await run(['show-ref']); const objects = (await run(['rev-list', '--objects', '--all'])).toString('utf8').trim().split('\n'); if (objects.length > 2000) fail('LIMIT_EXCEEDED', '$.git', 'Git 历史超过 2000 对象，无法完整核验凭据；取消 Git 历史选项或选择较小仓库');
      const ids: string[] = [];
      for (const item of objects) { const [oid, ...name] = item.split(' '); if (!/^[a-f0-9]{40,64}$/.test(oid!)) fail('CONFLICT', '$.git', 'Git 对象无效'); ids.push(oid!);
        if (/["\\\x00-\x1f]/.test(name.join(' ')) || sensitivePath(name.join(' '))) fail('CONFLICT', '$.git', 'Git 历史包含敏感路径或无法规范核对的路径：' + name.join(' ') + '；不导出历史，先清理历史凭据');
      }
      const contents = await run(['cat-file', '--batch'], ids.join('\n') + '\n'); let offset = 0;
      for (const id of ids) { const end = contents.indexOf(10, offset); if (end < 0) fail('CONFLICT', '$.git', 'Git 对象批量响应截断'); const header = contents.subarray(offset, end).toString('ascii').split(' '), size = Number(header[2]);
        if (header[0] !== id || !['blob', 'tree', 'commit', 'tag'].includes(header[1]!) || !Number.isSafeInteger(size) || size < 0 || end + size + 2 > contents.length || contents[end + size + 1] !== 10) fail('CONFLICT', '$.git', 'Git 对象批量响应身份/长度不一致');
        if (secretContent(contents.subarray(end + 1, end + size + 1))) fail('CONFLICT', '$.git', 'Git 历史对象含凭据：' + id + '；不导出历史，先清理凭据'); offset = end + size + 2;
      }
      if (offset !== contents.length) fail('CONFLICT', '$.git', 'Git 对象批量响应存在未知尾部');
      await mkdir(this.directory, { recursive: true }); const target = resolve(this.directory, createStableId() + '.bundle');
      try { await run(['bundle', 'create', target, '--all']); if (!(await run(['show-ref'])).equals(refs)) fail('CONFLICT', '$.git', '导出期间 Git 引用变化；重新预览'); files.push({ path: '.everyonecode/optional/history.bundle', bytes: await boundedRead(target, 4 * 1048576) }); }
      finally { await unlink(target).catch(() => {}); }
    }
    return files;
  }
  async #capture(scope: StorageScope, options: TransferOptions, signal: AbortSignal) {
    const settings = this.projects.settings(scope); if (!settings.value?.root) fail('CONFLICT', '$.root', '先绑定普通源码项目'); const root = await checkedRoot(settings.value.root);
    const before = this.projects.local.exportArchive(scope); const result = await collect(root, signal, { skills: options.skills });
    const optional = await this.#optional(scope, root, options, signal); await this.checkpoint('export:captured');
    const second = await collect(root, signal, { skills: options.skills }), after = this.projects.local.exportArchive(scope);
    if (digest(result.files) !== digest(second.files) || JSON.stringify(result.excluded) !== JSON.stringify(second.excluded) || archiveDigest(before) !== archiveDigest(after) || this.projects.settings(scope).version !== settings.version) fail('CONFLICT', '$.snapshot', '导出期间源码/资料版本变化；未产生有效归档，停止写入后重新预览');
    if (options.sessions || options.git || options.tasks) { const again = await this.#optional(scope, root, options, signal); if (digest(optional) !== digest(again)) fail('CONFLICT', '$.optional', '可选会话/Git/任务在导出期间变化；暂停写入后重试'); }
    const archive = options.mode === 'full' ? portable(before, options) : before, files = options.mode === 'full' ? appendMetadata([...result.files, ...optional], archive) : [...result.files, ...optional]; validateFiles(files);
    return { root, files, archive, excluded: result.excluded };
  }
  async previewExport(scope: StorageScope, options: TransferOptions, signal = new AbortController().signal) {
    options = optionsSchema.parse(options);
    if (options.mode === 'source' && (options.longTermIds.length || options.sessions || options.tasks || options.git)) fail('CONFLICT', '$.options', '源码模式仅导出源码/选定 skill；附加资料请选完整模式');
    this.projects.runs.assertIdle(scope); const release = this.projects.acquireSource(scope);
    try { const captured = await this.#capture(scope, options, signal), id = createStableId();
      const preview = previewSchema.parse({ id, direction: 'export', mode: options.mode, files: captured.files.map(f => f.path), bytes: captured.files.reduce((n, f) => n + f.bytes.length, 0), versions: options.mode === 'full' ? captured.archive.history.length : 0,
        mappings: [], excluded: captured.excluded, sourceHash: digest(captured.files), warnings: ['长期记忆正文可能包含跨项目信息；本次仅包含勾选项及当前项目来源链接。', '会话/任务/skill/Git 历史仅作为只读资料，恢复不会执行或重复计费。', '依赖缓存、构建产物、凭据不导出；被过滤的源码文件需在新环境重新配置。'] });
      this.#remember({ scope, preview, ...captured, kind: 'directory', options, expires: Date.now() + 600000, globalRevision: captured.archive.globalRevision }); return preview;
    } finally { release(); }
  }
  #remember(plan: Plan) { for (const [id, old] of this.#plans) if (old.expires < Date.now() || this.#same(old.scope, plan.scope)) this.#plans.delete(id); if (this.#plans.size >= 8) fail('LIMIT_EXCEEDED', '$.preview', '预览过多；关闭其他窗口后重试'); this.#plans.set(plan.preview.id, plan); }
  async #restoreSource(source: string, kind: 'directory' | 'zip', signal: AbortSignal) {
    if (kind === 'directory') {
      await checkedRoot(source);
      let metadata = false; try { await lstat(resolve(source, '.everyonecode')); metadata = true; } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
      try { await lstat(resolve(source, '.everyonecode-transfer-incomplete')); fail('CONFLICT', '$.source', '来源含未完成标记；先核对原任务，不恢复部分导出'); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
      if (!metadata) return collect(source, signal);
    }
    return { files: await loadSource(source, kind, signal), excluded: [] };
  }
  async previewRestore(scope: StorageScope, source: string, kind: 'directory' | 'zip', mode: 'preserve' | 'copy') {
    const { files, excluded } = await this.#restoreSource(source, kind, new AbortController().signal); safeInput(files); const archive = verifyArchive(files);
    const preview = previewSchema.parse({ id: createStableId(), direction: 'restore', mode: archive ? 'full' : 'source', files: files.map(f => f.path), bytes: files.reduce((n, f) => n + f.bytes.length, 0), versions: archive?.history.length ?? 0, sourceHash: digest(files),
      mappings: archive ? makeMapping(this.projects.local, archive, scope, mode) : [], excluded, warnings: ['恢复只创建新的普通源码目录和独立项目，当前资料保留。', archive ? '自动合并采用复制映射；原对象 ID 与目标 ID 逐项展示，已有版本不会覆盖。' : '没有附加元数据；按普通源码处理，过滤凭据、缓存与 .git，使用项目控制台/源码识别重新分析。', '附带会话、任务、skill/Git 历史只读保存；未启用、未启动、未计费。'] });
    this.#remember({ scope, preview, files, ...(archive ? { archive } : {}), root: source, kind, expires: Date.now() + 600000, globalRevision: this.projects.local.revision({ ...scope, projectId: null }) }); return preview;
  }
  async start(scope: StorageScope, previewId: string, parent: string, folder: string, format: 'directory' | 'zip') {
    folderSchema.parse(folder);
    const plan = this.#plans.get(previewId); if (!plan || !this.#same(plan.scope, scope) || plan.expires < Date.now()) fail('CONFLICT', '$.preview', '预览过期或范围变化；重新预览后执行');
    if (plan.preview.direction === 'restore' && format !== 'directory') fail('CONFLICT', '$.format', '恢复目标必须是新普通目录');
    const base = await checkedRoot(parent), destination = resolve(base, folder + (format === 'zip' ? '.zip' : ''));
    if (!inside(base, destination) || destination === base || inside(plan.root, destination) || inside(destination, plan.root)) fail('CONFLICT', '$.destination', '目标不能位于来源内或包含来源；选择独立新目录');
    try { await lstat(destination); fail('CONFLICT', '$.destination', '目标已存在；选择新的名称，绝不覆盖用户目录/ZIP'); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
    const id = createStableId(), now = new Date().toISOString(); const job: Mutable<TransferJob> = { schemaVersion: 1, id, scope, direction: plan.preview.direction, state: 'running', createdAt: now, updatedAt: now, destination, message: '正在核对预览基线', completedFiles: 0, totalFiles: plan.files.length, digest: plan.preview.sourceHash };
    if (plan.archive && plan.preview.direction === 'restore') job.targetScope = { identityId: scope.identityId, projectId: plan.preview.mappings.find(m => m.kind === 'project')!.to };
    const active: Active = { job, controller: new AbortController() }; await this.#save(job); this.#plans.delete(previewId); this.#active.set(id, active); active.done = this.#run(plan, active, format); return job;
  }
  async #run(plan: Plan, active: Active, format: 'directory' | 'zip') {
    const { job, controller } = active, signal = controller.signal; let release: (() => void) | undefined;
    const marker = '.everyonecode-transfer-incomplete';
    try {
      let files = plan.files; let restored: StorageArchive | undefined;
      if (job.direction === 'export') { this.projects.runs.assertIdle(plan.scope); release = this.projects.acquireSource(plan.scope); const latest = await this.#capture(plan.scope, plan.options!, signal); if (digest(latest.files) !== plan.preview.sourceHash) fail('CONFLICT', '$.snapshot', '预览后源码/资料变化；重新预览'); files = latest.files; }
      else { const latest = (await this.#restoreSource(plan.root, plan.kind, signal)).files; if (digest(latest) !== plan.preview.sourceHash) fail('CONFLICT', '$.snapshot', '预览后来源变化；重新校验'); safeInput(latest); verifyArchive(latest); }
      if (job.direction === 'restore' && plan.archive) {
        restored = remapArchive(plan.archive, plan.scope, plan.preview.mappings, job.destination);
        const source = files.filter(f => !f.path.startsWith('.everyonecode/') || f.path.startsWith('.everyonecode/optional/'));
        source.push({ path: '.everyonecode/restore-map.json', bytes: Buffer.from(JSON.stringify({ schemaVersion: 1, jobId: job.id, sourceHash: plan.preview.sourceHash, targetScope: restored.scope, mappings: plan.preview.mappings, inertOptionalData: true }, null, 2)) });
        files = appendMetadata(source, restored); job.totalFiles = files.length;
      }
      job.digest = digest(files); await this.#save(job); signal.throwIfAborted(); await checkedRoot(dirname(job.destination));
      if (format === 'zip') { const temporary = job.destination + '.' + job.id + '.partial'; await writeFile(temporary, encodeZip(files), { flag: 'wx' }); signal.throwIfAborted();
        // Exclusive hard link publishes an immutable complete ZIP without rename-overwrite races.
        await link(temporary, job.destination); await unlink(temporary); job.completedFiles = files.length;
      } else {
        await mkdir(job.destination); await writeEntry(job.destination, { path: marker, bytes: Buffer.from('未完成；检查导出恢复任务日志，不自动执行或重复导入。') });
        const ordered = [...files].sort((a, b) => Number(a.path === '.everyonecode/manifest.json') - Number(b.path === '.everyonecode/manifest.json'));
        for (const file of ordered) { signal.throwIfAborted(); await writeEntry(job.destination, file); job.completedFiles++; job.message = '已写入并同步：' + file.path; job.updatedAt = new Date().toISOString(); if (job.completedFiles % 20 === 0) await this.#save(job); await this.checkpoint('write:' + job.completedFiles); }
        signal.throwIfAborted();
        // Verify actual destination bytes, never just the in-memory manifest.
        const copied = (await collect(job.destination, signal, { archive: true })).files.filter(f => f.path !== marker);
        if (digest(copied) !== digest(files)) fail('CONFLICT', '$.destination', '目标文件校验失败；保留目录并检查日志');
        if (job.direction === 'restore') {
          const archive = restored;
          await this.checkpoint('restore:before-commit'); signal.throwIfAborted();
          if (archive) {
            this.projects.local.importArchive(archive, settingsSchema.parse({ schemaVersion: 1, root: job.destination, config: { schemaVersion: 1, services: [] }, removed: false, lastOpenedAt: new Date().toISOString() }), plan.globalRevision);
            job.targetScope = archive.scope;
          } else {
            const command = commandSchema.parse({ protocolVersion: { major: 1, minor: 0 }, name: 'projects.execute', commandId: createStableId(), correlation: { requestId: createStableId() }, issuedAt: new Date().toISOString(), ...plan.scope, payload: { action: 'open-directory' } });
            const result = await this.projects.execute(command, plan.scope, job.destination); if (!result.ok) fail('CONFLICT', '$.project', result.error.message); job.targetScope = (result.value as { scope: StorageScope }).scope;
          }
          // After DB commit, cancellation cannot turn a committed restore into a retryable cancel.
          await this.checkpoint('restore:committed');
        }
        await unlink(resolve(job.destination, marker));
      }
      job.digest = digest(files); job.state = 'completed'; job.message = job.direction === 'restore' ? '源码及完整历史恢复并校验；已创建独立项目，可打开核对。附加执行资料保持只读。' : '一致快照导出并校验完成；普通目录/标准 ZIP 已保存';
    } catch (e) { job.state = signal.aborted ? 'cancelled' : 'failed'; const detail = e instanceof Error ? e.message : String(e); job.message = (job.targetScope?.projectId && this.projects.local.hasStableId(job.targetScope.identityId, 'project', job.targetScope.projectId) ? '项目资料已提交；请在最近项目打开核对，勿重复恢复。' : '失败/取消后目标部分文件保留；重新预览并使用新名称。') + detail.slice(0, 1400); }
    finally { release?.(); job.updatedAt = new Date().toISOString(); try { await this.#save(job); this.#active.delete(job.id); } catch { job.state = 'interrupted'; job.message = '任务日志无法保存；目标或资料可能已写入。保留目录，检查磁盘空间/权限后核对实际状态，勿重复执行'; } }
  }
  async verifyRecovery(scope: StorageScope, id: string) {
    const job = (await this.view(scope)).jobs.find(j => j.id === id);
    if (!job || !['failed', 'cancelled', 'interrupted'].includes(job.state) || !job.digest) fail('CONFLICT', '$.job', '没有可核对的中断任务；先读取记录');
    const directory = (await lstat(job.destination)).isDirectory();
    const files = directory ? (await collect(job.destination, new AbortController().signal, { archive: true })).files.filter(f => f.path !== '.everyonecode-transfer-incomplete') : await loadSource(job.destination, 'zip', new AbortController().signal);
    if (digest(files) !== job.digest) fail('CONFLICT', '$.destination', '目标文件不完整或已变化；保留部分文件，用新名称重新预览，不能补写或重放');
    const archive = verifyArchive(files);
    let targetScope = job.targetScope;
    if (job.direction === 'restore') {
      const existing = this.projects.catalog(scope.identityId).filter(p => p.settings?.root === job.destination);
      if (existing.length !== 1) fail('CONFLICT', '$.project', '未找到唯一已提交项目；不会重放恢复事务，保留目标并用新名称重新预览');
      targetScope = { identityId: scope.identityId, projectId: existing[0]!.entity.ref.stableId };
      if (archive) {
        if (!this.#same(archive.scope, targetScope)) fail('CONFLICT', '$.scope', '清单身份与已提交项目不一致；保留目录并核对');
        for (const record of archive.history) { const ref = record.entity.ref; const actual = this.projects.local.historyVersion({ identityId: ref.identityId, projectId: ref.projectId }, { kind: ref.kind, stableId: ref.stableId }, ref.version);
          if (JSON.stringify(actual) !== JSON.stringify(record)) fail('CONFLICT', '$.history.' + ref.stableId, '恢复版本与数据库不一致；保留目录，不覆盖现有资料'); }
      }
    }
    if (directory) { await checkedRoot(job.destination); await unlink(resolve(job.destination, '.everyonecode-transfer-incomplete')).catch(e => { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }); }
    await this.#save({ ...job, ...(targetScope ? { targetScope } : {}), completedFiles: files.length, totalFiles: files.length, updatedAt: new Date().toISOString(), state: 'completed', message: '已只读核对全部文件及已提交历史，完成中断恢复；未重放写入、工具或计费' });
  }
  async execute(input: unknown, scope: StorageScope, picked?: string): Promise<CommandResult> {
    const command = commandSchema.parse(input); const key = JSON.stringify(scope); let held = false;
    try {
      if (command.name !== 'transfer.execute' || command.identityId !== scope.identityId || command.projectId !== scope.projectId) fail('CONFLICT', '$.scope', '窗口身份/项目变化；返回原范围重新读取');
      const request = requestSchema.parse(command.payload); let preview: TransferPreview | undefined;
      if (!['read', 'cancel', 'adopt'].includes(request.action)) { if (this.#starting.has(key) || [...this.#active.values()].some(a => this.#same(a.job.scope, scope))) fail('CONFLICT', '$.job', '本范围已有导出恢复任务；先读取结果或取消'); this.#starting.add(key); held = true; }
      if (request.action === 'preview-export') preview = await this.previewExport(scope, request.options);
      if (request.action === 'preview-restore') { if (!picked) fail('CONFLICT', '$.source', '未选择来源；重新选择普通源码目录/ZIP'); preview = await this.previewRestore(scope, picked, request.kind, request.remap); }
      if (request.action === 'start') { if (!picked) fail('CONFLICT', '$.destination', '未选择目标父目录'); await this.start(scope, request.previewId, picked, request.folder, request.format); }
      if (request.action === 'cancel') { const active = this.#active.get(request.id); if (!active || !this.#same(active.job.scope, scope)) fail('CONFLICT', '$.id', '任务未运行或不属于当前范围；读取结果'); active.controller.abort(); }
      if (request.action === 'verify-recovery') await this.verifyRecovery(scope, request.id);
      let target = scope;
      if (request.action === 'adopt') { const view = await this.view(scope); const job = view.jobs.find(j => j.id === request.id); if (!job || job.state !== 'completed' || !job.targetScope) fail('CONFLICT', '$.job', '恢复尚未完成；核对目标与日志'); target = job.targetScope; this.projects.local.revision(target); }
      return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: true, value: await this.view(target, preview) });
    } catch (e) { const error = toContractError(e); return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: e instanceof ContractValidationError ? { ...error, message: e.issues[0]!.message } : error }); }
    finally { if (held) this.#starting.delete(key); }
  }
  async close() { for (const active of this.#active.values()) active.controller.abort(); await Promise.all([...this.#active.values()].map(a => a.done)); }
}
