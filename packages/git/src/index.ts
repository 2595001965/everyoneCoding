import { readdir, readFile, lstat, readlink, realpath, mkdir, writeFile, unlink } from 'node:fs/promises';
import { resolve, relative, isAbsolute } from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { commandSchema, commandResultSchema, entitySchema, fail, toContractError, type CommandResult, type EntityOf } from '@everyonecode/contracts';
import { createStableId } from '@everyonecode/domain';
import type { StorageScope } from '@everyonecode/storage/protocol';
import { JobRunner } from '@everyonecode/runtime';
import type { JobPlan } from '@everyonecode/runtime/protocol';
import { redactLog } from '@everyonecode/runtime/redact';
import { ProjectService } from '@everyonecode/projects';
import { requestSchema, mutationSchema, preparedSchema, viewSchema, type GitMutation, type GitPrepared, type GitView } from './protocol.js';
import { suggestCommit, type GitAI } from './ai.js';
import { GitFailure, gitFailure } from './failure.js';
import { ConflictService } from './conflicts/index.js';
import type { ChangeSetService } from '@everyonecode/changesets';
export * from './protocol.js';
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const fixed = ['--no-pager', '-c', 'color.ui=false', '-c', 'core.quotePath=false', '-c', 'credential.interactive=never', '-c', 'core.askPass=', '-c', 'core.hooksPath=NUL', '-c', 'commit.gpgSign=false', '-c', 'protocol.ext.allow=never'];
const gitArgs = (argv: string[]) => [...fixed, ...(['add', 'restore', 'rm', 'diff', 'log', 'show'].includes(argv[0]!) ? ['--literal-pathspecs'] : []), ...argv];
type Active = { scope: StorageScope; job?: string; changeSetId?: string; cancelled: boolean; abort: AbortController; onJob?: (id: string, plan: JobPlan) => Promise<void> };
export class GitService {
  readonly conflicts?: ConflictService;
  #plans = new Map<string, { scope: StorageScope; plan: GitPrepared; expires: number }>();
  #active = new Map<string, Active>();
  #jobs = new Map<string, string[]>();
  constructor(readonly projects: ProjectService, readonly runner: JobRunner, readonly ai?: GitAI, changes?: ChangeSetService) { if (changes) this.conflicts = new ConflictService(changes, resolve(changes.journalRoot, '../git-conflicts')); }
  // Background consumer of the same isolation executor; no renderer path/argv access.
  async isolateTask(scope: StorageScope, mode: 'worktree' | 'copy', exclude: (path: string) => boolean = () => false) {
    const root = await this.#root(scope); if (!this.conflicts || this.#active.has(root)) fail('CONFLICT', '$.isolation', '隔离服务不可用或仓库正在操作');
    const release = this.projects.acquireSource(scope); this.#active.set(root, { scope, cancelled: false, abort: new AbortController() });
    try {
      this.projects.runs.assertIdle(scope);
      const head = mode === 'worktree' ? (await this.#git(scope, root, ['rev-parse', '--verify', 'HEAD'])).stdout.trim() : '';
      return await this.conflicts.isolate(scope, root, mode, head, (argv, allowed = [0], probe = false) => this.#git(scope, root, argv, allowed, false, probe), this.#active.get(root)!.abort.signal, exclude);
    } finally { this.#active.delete(root); release(); }
  }
  async #root(scope: StorageScope) {
    this.projects.local.revision(scope); this.projects.assertNotDeleting(scope);
    if (!scope.projectId) fail('CONFLICT', '$.scope', '先从项目控制台打开或绑定源码目录');
    const record = this.projects.local.get(scope, { kind: 'project', stableId: scope.projectId }); const settings = this.projects.settings(scope).value;
    if (!settings?.root || settings.removed || record?.archived) fail('CONFLICT', '$.root', '项目未绑定源码、已移除或归档；从项目控制台恢复');
    const root = await realpath(settings.root); if (root !== settings.root) fail('CONFLICT', '$.root', '目录链接目标已变化；重新绑定项目');
    if (!this.runner.policy.roots.includes(root)) this.runner.policy.roots.push(root);
    return root;
  }
  async #git(scope: StorageScope, root: string, argv: string[], allowed = [0], remote = false, probe = false) {
    const active = this.#active.get(root); if (active?.cancelled) gitFailure('CANCELLED', '$', '操作已取消；先读取实际状态与持久日志，不要盲目重试');
    const jobId = createStableId(); const spec = { schemaVersion: 1, jobId, name: 'Git · ' + (probe ? '读取状态' : argv[0]), scope, correlation: { requestId: createStableId(), jobId }, steps: [{ id: createStableId(), name: 'Git ' + (probe ? '读取状态' : argv[0]), tool: probe ? 'node' : 'git', argv: probe ? argv : gitArgs(argv), cwd: root, timeoutMs: remote ? 120000 : 30000, recovery: remote ? 'remote_unknown' : 'manual' }] };
    const plan = this.runner.prepare(spec); const grant = this.runner.authorize(spec, plan.digest); await active?.onJob?.(jobId, plan);
    if (active?.cancelled) gitFailure('CANCELLED', '$', '操作在执行前取消；未启动新进程'); this.runner.submit(spec, grant);
    if (active) active.job = jobId;
    const key = JSON.stringify(scope); const jobs = this.#jobs.get(key) ?? []; jobs.push(jobId); this.#jobs.set(key, jobs.slice(-200));
    await this.runner.settled(jobId);
    if (active) delete active.job;
    const job = this.runner.store.get(scope, jobId)!;
    const events = this.runner.events(scope, jobId);
    const output = (stream: string) => events.flatMap(e => e.kind === 'log' && e.payload && typeof e.payload === 'object' && !Array.isArray(e.payload) && e.payload.stream === stream && typeof e.payload.text === 'string' ? [e.payload.text] : []).join('');
    const stdout = output('stdout'); const stderr = output('stderr');
    if (job.logsTruncated) fail('LIMIT_EXCEEDED', '$.output', 'Git 输出超过 256 KiB；结果不完整，请按单文件查看或缩小仓库范围，不能据此写入');
    const code = job.steps[0]?.exitCode;
    if (active?.cancelled || job.state === 'cancelled') gitFailure('CANCELLED', '$', 'Git 已取消；结果可能已生效，读取状态和持久日志后核对');
    if (code === undefined || !allowed.includes(code)) gitFailure('UNAVAILABLE', '$.git', ('Git ' + argv[0] + ' 失败；' + (stderr || job.error?.message || '结果未知') + '。保留源码/索引/贮藏；读取状态与任务日志后处理，不自动重试').slice(0, 1000));
    return { stdout, code };
  }
  // Trusted T025 integration: one Git executor, source lease, durable jobs and cancellation path.
  // No renderer-provided argv or checkout filters. Caller consumes the validated archive under this lease.
  async sourceArchive(scope: StorageScope, options: { expectedRoot: string; source: string; local: boolean; template: string; signal: AbortSignal; consume: (archive: string) => Promise<void>; onJob: (id: string, plan: JobPlan) => Promise<void> }) {
    const root = await this.#root(scope); if (root !== options.expectedRoot) fail('CONFLICT', '$.root', '导入目标绑定已变化；没有克隆或覆盖源码');
    const release = this.projects.acquireSource(scope); const active: Active = { scope, cancelled: false, abort: new AbortController(), onJob: options.onJob };
    const cancel = () => { active.cancelled = true; active.abort.abort(); if (active.job) this.runner.cancel(scope, active.job); };
    try {
      this.projects.runs.assertIdle(scope); options.signal.throwIfAborted(); if (this.#active.has(root) || (await readdir(root)).length) fail('CONFLICT', '$.root', 'Git 源码导入只允许新建空目录；已有文件全部保留');
      if (options.local) { const source = fileURLToPath(options.source); if ((await lstat(source)).isSymbolicLink() || await realpath(source) !== source || !(await lstat(source)).isDirectory()) fail('CONFLICT', '$.source', '选择真实本地 Git 目录'); }
      else { const url = new URL(options.source); if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) fail('INVALID_VALUE', '$.url', 'Git 导入使用无凭据的 HTTPS 地址'); }
      await mkdir(options.template, { recursive: true }); if ((await lstat(options.template)).isSymbolicLink() || (await readdir(options.template)).length) fail('CONFLICT', '$.template', '产品 Git 空模板目录已变化；检查本地资料');
      this.#active.set(root, active); options.signal.addEventListener('abort', cancel, { once: true });
      if (options.signal.aborted) cancel();
      await this.#git(scope, root, ['clone', '--no-checkout', '--no-local', '--template=' + options.template, '--', options.source, '.'], [0], true);
      const attributes = resolve(root, '.git/info/attributes'); await mkdir(resolve(root, '.git/info'), { recursive: true }); await writeFile(attributes, '* -text -eol -filter -working-tree-encoding -ident -export-ignore -export-subst\n', { flag: 'wx' });
      const archive = resolve(root, '.ec-source-import.zip'); await this.#git(scope, root, ['archive', '--format=zip', '--output=' + archive, 'HEAD']);
      options.signal.throwIfAborted(); await options.consume(archive); await unlink(archive); await unlink(attributes); await this.#git(scope, root, ['read-tree', 'HEAD']);
    } finally { options.signal.removeEventListener('abort', cancel); if (this.#active.get(root) === active) this.#active.delete(root); release(); }
  }
  async #read(scope: StorageScope, root: string): Promise<GitView> {
    if (!this.runner.policy.tools.git || !this.runner.policy.tools.node) gitFailure('UNAVAILABLE', '$.tools', 'Git 或 Node 工具未注册；安装 Git 后重启客户端，在项目控制台重新探测');
    const probe = JSON.parse((await this.#git(scope, root, [fileURLToPath(new URL('./probe.js', import.meta.url)), this.runner.policy.tools.git!, process.env.USERPROFILE ?? ''], [0], false, true)).stdout) as Record<string, { stdout: string; stderr: string; code: number }>;
    const top = probe.top!;
    if (top.code !== 0 && !(top.code === 128 && top.stderr.includes('not a git repository'))) gitFailure('UNAVAILABLE', '$.root', 'Git 仓库探测失败；检查工具、目录权限和 safe.directory，不能当作无仓库重新初始化');
    const output = (key: string, allowed = [0]) => { const value = probe[key]; if (!value || !allowed.includes(value.code)) gitFailure('UNAVAILABLE', '$.probe', 'Git 读取 ' + key + ' 失败；保留文件并检查权限/仓库完整性'); return value; };
    const repository = top.code === 0;
    if (repository && (await realpath(top.stdout.trim())) !== root) fail('CONFLICT', '$.root', '绑定目录是仓库子目录；先绑定仓库根目录，避免操作父项目');
    const persistedJobs = this.runner.list(scope).filter(j => j.spec.name.startsWith('Git ·')).map(j => j.spec.jobId).reverse();
    this.#jobs.set(JSON.stringify(scope), persistedJobs);
    const empty = { schemaVersion: 1, scope, root, repository, branch: '', head: '', files: [], branches: [], remotes: [], identity: { name: '', email: '', helperConfigured: false, credentials: 'unverified' }, stashes: [], ai: { configured: Boolean(this.ai?.apiKey && this.ai.model), validated: false }, jobs: persistedJobs, message: repository ? 'Git 已读取；凭据未进行远程认证验证' : '此目录没有 Git 仓库；可初始化或克隆到空目录' };
    if (!repository) return viewSchema.parse({ ...empty, fingerprint: digest({ root, entries: await readdir(root) }), ...(this.conflicts ? { conflicts: await this.conflicts.view(scope, root, async () => ({ stdout: '', code: 0 }), Boolean(this.ai), undefined, false) } : {}) });
    const status = output('status').stdout.split('\0');
    const files: { path: string; status: string; original?: string }[] = [];
    for (let i = 0; i < status.length; i++) { const item = status[i]!; if (!item) continue; const original = /[RC]/.test(item.slice(0, 2)) ? status[++i] : undefined; files.push({ status: item.slice(0, 2), path: item.slice(3), ...(original ? { original } : {}) }); }
    if (files.length > 2000) fail('LIMIT_EXCEEDED', '$.files', '变更文件超过 2000；未截断或执行写入，请缩小项目');
    const head = output('head', [0, 128]).stdout.trim(); const branch = output('branch', [0, 1]).stdout.trim();
    const branches = output('branches').stdout.trim().split('\n').filter(Boolean).map(line => { const [name, revision, upstream] = line.trim().split('\0'); return { name, revision, upstream }; });
    const remotes = output('remotes').stdout.trim().split('\n').filter(Boolean).map(line => { const match = /^(\S+)\s+(.+)\s+\((fetch|push)\)$/.exec(line.trim()); if (!match) fail('INVALID_VALUE', '$.remote', '远端配置格式无法安全识别'); return { name: match[1], url: match[2], direction: match[3] }; });
    const name = output('name', [0, 1]).stdout.trim(); const email = output('email', [0, 1]).stdout.trim(); const helper = output('helper', [0, 1]);
    const stashes = output('stashes').stdout.trim().split('\n').filter(Boolean).map(line => { const [revision, label] = line.trim().split('\0'); return { revision, label }; });
    const working = [];
    // Include actual bytes: status alone cannot detect a second edit of an already modified file.
    for (const file of files) {
      const path = resolve(root, file.path); const rel = relative(root, path); if (isAbsolute(rel) || rel === '..' || rel.startsWith('..' + (process.platform === 'win32' ? '\\' : '/'))) fail('CONFLICT', '$.path', 'Git 路径越界');
      let value = 'deleted';
      try { const stat = await lstat(path); if (stat.isSymbolicLink()) value = digest(await readlink(path)); else if (stat.isFile()) {
        if (stat.size > 16777216) fail('LIMIT_EXCEEDED', '$.path', '单个变更文件超过 16 MiB；请通过原生 Git 处理，当前界面不签发写入计划');
        // Validate parent links before reading source bytes.
        const actual = await realpath(path); const relation = relative(root, actual); if (isAbsolute(relation) || relation === '..' || relation.startsWith('..\\') || relation.startsWith('../')) fail('CONFLICT', '$.path', '文件链接指向仓库外；拒绝读取');
        value = digest((await readFile(path)).toString('base64'));
      } else value = 'directory'; } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
      working.push([file.path, value]);
    }
    const index = output('index').stdout;
    const fingerprint = digest({ root, head, branch, files, working, index, branches, remotes, name, email, helper: helper.stdout, stashes });
    const execute = (argv: string[], allowed = [0], probe = false) => this.#git(scope, root, argv, allowed, false, probe);
    if (this.conflicts) await this.conflicts.refresh(scope, root, head, branch, digest({ head, branch, files, working, index }));
    return viewSchema.parse({ ...empty, branch, head: head || '', files, branches, remotes, identity: { name, email, helperConfigured: helper.code === 0, credentials: 'unverified' }, stashes, fingerprint, jobs: this.#jobs.get(JSON.stringify(scope)) ?? [], ...(this.conflicts ? { conflicts: await this.conflicts.view(scope, root, execute, Boolean(this.ai), undefined, true, { unmerged: output('unmerged').stdout, mergeHead: output('mergeHead',[0,128]).stdout.trim() }) } : {}) });
  }
  #url(url: string) {
    if (redactLog(url) !== url || /[?#]/.test(url)) fail('INVALID_VALUE', '$.url', '远端 URL 不接受密码、Token、查询或片段；使用系统凭据管理器');
    if (isAbsolute(url)) return url;
    if (/^[\w.-]+@[\w.-]+:[\w./-]+$/.test(url)) return url;
    let parsed: URL; try { parsed = new URL(url); } catch { fail('INVALID_VALUE', '$.url', '使用 HTTPS、SSH、file URL 或本地绝对仓库路径'); }
    if (!['https:', 'ssh:', 'file:'].includes(parsed.protocol) || parsed.password || parsed.protocol !== 'ssh:' && parsed.username) fail('INVALID_VALUE', '$.url', '远端协议或内嵌凭据不支持；使用系统凭据管理器');
    return url;
  }
  async #commands(view: GitView, mutation: GitMutation): Promise<string[][]> {
    const selectedPaths = 'paths' in mutation ? mutation.paths : [];
    // Restoring only the destination of an indexed rename leaves its source deletion staged.
    // Copy sources stay independent: cancelling a copy must not unstage edits to the source.
    const paths = mutation.action === 'unstage' ? [...new Set(selectedPaths.flatMap(path => {
      const renamed = view.files.find(f => f.original && f.status.includes('R') && (f.path === path || f.original === path));
      return renamed ? [renamed.path, renamed.original!] : [path];
    }))] : selectedPaths;
    if ('paths' in mutation && (!paths.length || paths.some(p => !view.files.some(f => f.path === p || f.original === p)))) fail('CONFLICT', '$.paths', '只选择当前状态中的变更文件');
    if (mutation.action !== 'init' && mutation.action !== 'clone' && !view.repository) fail('CONFLICT', '$.repository', '先初始化或克隆仓库');
    if (mutation.action === 'init' || mutation.action === 'clone') {
      if (view.repository) fail('CONFLICT', '$.repository', '已有仓库，不能重新初始化或覆盖');
      if (mutation.action === 'clone' && (await readdir(view.root)).length) fail('CONFLICT', '$.root', '克隆只允许空项目目录；已有文件全部保留');
    }
    const commands: string[][] = [];
    if (['switch', 'merge', 'pull'].includes(mutation.action)) {
      this.projects.runs.assertIdle(view.scope);
      if (view.files.some(f => f.status.includes('U') || ['AA', 'DD'].includes(f.status))) fail('CONFLICT', '$.files', '存在未解决合并冲突；保留索引，通过原生 Git 或后续冲突中心处理');
      if ('dirty' in mutation && view.files.length) {
        if (mutation.dirty === 'cancel') fail('CONFLICT', '$.dirty', '本地有未提交变更；选择提交保存或贮藏，或取消操作');
        if (!view.head) fail('CONFLICT', '$.head', '首次提交前不能贮藏或切换；先创建初始提交');
        if (mutation.dirty === 'stash') commands.push(['stash', 'push', '--include-untracked', '-m', 'EveryoneCode 分支操作前保存']);
        else { if (!mutation.message?.trim()) fail('INVALID_VALUE', '$.message', '提交保存需要说明'); commands.push(['add', '--', ...view.files.flatMap(f => f.original ? [f.path, f.original] : [f.path])], ['commit', '-m', mutation.message!]); }
      }
    }
    switch (mutation.action) {
      case 'init': commands.push(['init', '--initial-branch=' + mutation.branch]); break;
      case 'clone': commands.push(['clone', '--', this.#url(mutation.url), '.']); break;
      case 'stage': if (view.files.some(f => paths.includes(f.path) && (f.status.includes('U') || ['AA','DD'].includes(f.status)))) fail('CONFLICT', '$.paths', '冲突文件必须先从三方视图生成并验证 ChangeSet'); commands.push(['add', '--', ...paths]); break;
      case 'unstage': commands.push(view.head ? ['restore', '--staged', '--', ...paths] : ['rm', '--cached', '--', ...paths]); break;
      case 'commit': if (!view.files.some(f => f.status[0] !== ' ' && f.status !== '??')) fail('CONFLICT', '$.files', '没有暂存内容；先暂存再提交'); commands.push(['commit', '-m', mutation.message]); break;
      case 'identity': commands.push(['config', '--local', 'user.name', mutation.name], ['config', '--local', 'user.email', mutation.email]); if (mutation.helper === 'inherit') commands.push(['config', '--local', '--unset-all', 'credential.helper']); else commands.push(['config', '--local', '--replace-all', 'credential.helper', mutation.helper === 'manager' ? 'manager' : '']); break;
      case 'remote': commands.push(['remote', view.remotes.some(r => r.name === mutation.name) ? 'set-url' : 'add', mutation.name, this.#url(mutation.url)]); break;
      case 'create-branch': commands.push(['branch', '--', mutation.branch]); break;
      case 'delete-branch': if (mutation.branch === view.branch) fail('CONFLICT', '$.branch', '不能删除当前分支'); commands.push(['branch', '-d', '--', mutation.branch]); break;
      case 'switch': if (!view.branches.some(b => b.name === mutation.branch)) fail('CONFLICT', '$.branch', '目标分支不存在；先创建或读取远端分支'); commands.push(['switch', '--', mutation.branch]); break;
      case 'merge': if (!view.branches.some(b => b.name === mutation.branch)) fail('CONFLICT', '$.branch', '合并目标分支不存在'); commands.push(['merge', '--no-edit', '--', mutation.branch]); break;
      case 'pull': case 'push': {
        if (!view.branch) fail('CONFLICT', '$.branch', '游离 HEAD；先切换本地分支');
        if (!view.remotes.some(r => r.name === mutation.remote)) fail('CONFLICT', '$.remote', '选择当前仓库中的远端');
        if (mutation.action === 'push' && mutation.branch !== view.branch) fail('CONFLICT', '$.branch', '推送目标须为当前本地分支；切换后重新检查');
        commands.push(mutation.action === 'pull' ? ['pull', '--ff-only', '--', mutation.remote, mutation.branch] : ['push', '--set-upstream', '--', mutation.remote, 'refs/heads/' + mutation.branch + ':refs/heads/' + mutation.branch]); break;
      }
      case 'stash': if (!view.head || !view.files.length) fail('CONFLICT', '$.files', '需要已有提交和本地变更才能贮藏'); commands.push(['stash', 'push', '--include-untracked', '-m', 'EveryoneCode 手工贮藏']); break;
      case 'apply-stash': if (view.files.length || !view.stashes.some(s => s.revision === mutation.revision)) fail('CONFLICT', '$.stash', '仅在干净工作区应用已列出的贮藏；原贮藏保留'); commands.push(['stash', 'apply', '--index', mutation.revision]); break;
    }
    return commands;
  }
  async execute(input: unknown, scope: StorageScope): Promise<CommandResult> {
    const command = commandSchema.parse(input); let root: string | undefined; let owns = false; let release: (() => void) | undefined;
    try {
      if (command.name !== 'git.execute' || command.identityId !== scope.identityId || command.projectId !== scope.projectId) fail('CONFLICT', '$.scope', '窗口身份/项目变化；重新读取 Git');
      const request = requestSchema.parse(command.payload); root = await this.#root(scope);
      if (request.action === 'cancel') { const active = this.#active.get(root); if (active && JSON.stringify(active.scope) === JSON.stringify(scope)) { active.cancelled = true; active.abort.abort(); if (active.job) this.runner.cancel(scope, active.job); if (active.changeSetId) await this.conflicts!.changes.execute({ ...command, name: 'changes.execute', payload: { action: 'cancel', id: active.changeSetId } }, scope); } return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: true, value: { cancelled: true } }); }
      if (this.#active.has(root)) fail('CONFLICT', '$.root', '这个仓库已有 Git 操作；等结果后读取，或取消当前操作');
      release = this.projects.acquireSource(scope, ['read','conflict-recover'].includes(request.action));
      if (this.projects.settings(scope).value?.root !== root) fail('CONFLICT', '$.root', '获取操作范围期间目录绑定变化；重新读取');
      this.#active.set(root, { scope, cancelled: false, abort: new AbortController() }); owns = true;
      const view = await this.#read(scope, root); const extra: { prepared?: GitPrepared; diff?: string; history?: string; suggestion?: string } = {};
      if (request.action.startsWith('conflict-') || request.action === 'isolate') {
        if (!this.conflicts) gitFailure('UNAVAILABLE', '$.conflicts', '冲突服务未接通；重启客户端，不通过原始写入绕过 ChangeSet');
        this.projects.runs.assertIdle(scope);
        const execute = (argv: string[], allowed = [0], probe = false) => this.#git(scope, root!, argv, allowed, false, probe);
        const unlocked = async <T>(action: () => Promise<T>) => { release?.(); release = undefined; try { return await action(); } finally { release = this.projects.acquireSource(scope, true); } };
        let selected;
        if (request.action === 'isolate') {
          if (view.files.some(f => f.status.includes('U') || ['AA','DD'].includes(f.status))) fail('CONFLICT', '$.files', '先解决冲突，再创建单任务隔离');
          await this.conflicts.isolate(scope, root, request.mode, view.head, execute, this.#active.get(root)!.abort.signal);
        } else if ('path' in request && ['conflict-read','conflict-draft','conflict-suggest'].includes(request.action)) {
          if (!view.repository) fail('CONFLICT', '$.repository', '当前目录没有 Git 冲突索引');
          selected = await this.conflicts.capture(scope, root, request.path, execute);
          if ('fingerprint' in request && selected.fingerprint !== request.fingerprint) fail('CONFLICT', '$.fingerprint', '冲突基线改变；重新读取，不覆盖当前内容');
          if (request.action === 'conflict-draft') await this.conflicts.draft(scope, selected, request.content, 'manual');
          if (request.action === 'conflict-suggest') await this.conflicts.suggest(scope, selected, this.ai, this.#active.get(root)!.abort.signal);
        } else if ('id' in request) {
          const draft = this.conflicts.load(scope, request.id);
          if (request.action === 'conflict-plan') await this.conflicts.plan(scope, root, draft, request.checks, execute, unlocked);
          if (request.action === 'conflict-apply' || request.action === 'conflict-recover') { if (draft.changeSetId) this.#active.get(root)!.changeSetId = draft.changeSetId; await this.conflicts.apply(scope, root, draft, execute, unlocked, request.action === 'conflict-recover'); }
          if (request.action === 'conflict-cancel') await this.conflicts.cancel(scope, draft, unlocked);
        }
        const current = await this.#read(scope, root);
        return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: true, value: { ...current, ...(current.conflicts && selected ? { conflicts: { ...current.conflicts, selected } } : {}), message: 'Git 冲突/隔离操作已保存；读取实际状态与 ChangeSet 验证记录' } });
      }
      if (request.action === 'prepare') {
        const mutation = mutationSchema.parse(request.mutation);
        if (redactLog(JSON.stringify(mutation)) !== JSON.stringify(mutation)) fail('INVALID_VALUE', '$.mutation', '请求包含疑似凭据；说明、路径或仓库配置不得携带密码/密钥');
        const commands = await this.#commands(view, mutation);
        const plan = preparedSchema.parse({ token: createStableId(), root, fingerprint: view.fingerprint, mutation, commands: commands.map(gitArgs), consequence: `作用范围：${root}；操作：${mutation.action}。${'branch' in mutation ? '目标分支：' + mutation.branch + '。' : ''}将修改对应索引、源码或仓库配置。贮藏不自动恢复；拉取仅快进，推送不强制；托管操作不执行 Git hooks 或提交签名。` });
        for (const [token, entry] of this.#plans) if (entry.expires < Date.now()) this.#plans.delete(token);
        if (this.#plans.size >= 200) fail('LIMIT_EXCEEDED', '$.plan', '待检查计划过多；稍后重试');
        this.#plans.set(plan.token, { scope, plan, expires: Date.now() + 300000 }); extra.prepared = plan;
      } else if (request.action === 'apply') {
        const saved = this.#plans.get(request.token); if (!saved || saved.expires < Date.now() || JSON.stringify(saved.scope) !== JSON.stringify(scope) || saved.plan.root !== root || saved.plan.fingerprint !== view.fingerprint) fail('CONFLICT', '$.plan', '计划过期、范围或文件/索引/分支已变化；没有执行写入，请重新检查');
        this.#plans.delete(request.token);
        const argv = await this.#commands(view, saved.plan.mutation); if (digest(argv.map(gitArgs)) !== digest(saved.plan.commands)) fail('CONFLICT', '$.plan', '执行计划变化；重新检查');
        for (const args of argv) {
          await this.#git(scope, root, args, args.includes('--unset-all') ? [0, 5] : [0], ['clone', 'pull', 'push'].includes(args[0]!));
          if (args[0] === 'stash' && args[1] === 'push' && (await this.#git(scope, root, ['status', '--porcelain=v1', '-z', '--untracked-files=all'])).stdout) fail('CONFLICT', '$.stash', '贮藏后工作区仍有变更；停止后续分支操作，保留原文件和贮藏，重新读取核对');
        }
        return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: true, value: { ...await this.#read(scope, root), message: 'Git 操作完成；请核对状态，贮藏仍保留，远程认证成功仅对应本次命令' } });
      } else if (request.action === 'diff') {
        const file = view.files.find(f => f.path === request.path);
        if (!file) fail('CONFLICT', '$.path', '文件不在当前变更中');
        const untracked = file.status === '??';
        const paths = file.original && file.status.includes('R') ? [file.original, file.path] : [file.path];
        extra.diff = untracked && request.staged ? '' : (await this.#git(scope, root, untracked ? ['diff', '--no-ext-diff', '--no-textconv', '--no-index', '--', process.platform === 'win32' ? 'NUL' : '/dev/null', request.path] : ['diff', '--no-ext-diff', '--no-textconv', '--find-renames', ...(request.staged ? ['--cached'] : []), '--', ...paths], untracked ? [0, 1] : [0])).stdout;
      } else if (request.action === 'history') {
        extra.history = view.head ? (await this.#git(scope, root, ['log', '--format=%H %ad %s', '--date=iso-strict', '--max-count=100', '--skip=' + request.skip, ...(request.path ? ['--follow', '--', request.path] : [])])).stdout : '尚无提交';
      } else if (request.action === 'detail') {
        extra.history = (await this.#git(scope, root, ['show', '--no-ext-diff', '--no-textconv', '--format=fuller', '--stat', '--patch', request.revision, '--', ...(request.path ? [request.path] : [])])).stdout;
      } else if (request.action === 'suggest') {
        if (view.fingerprint !== request.fingerprint) fail('CONFLICT', '$.fingerprint', '变更已更新；重新读取后再发送');
        const diff = (await this.#git(scope, root, ['diff', '--no-ext-diff', '--no-textconv', '--cached'])).stdout;
        if (!this.ai?.apiKey || !this.ai.model) gitFailure('UNAVAILABLE', '$.ai', '尚未配置真实 AI 端点；可手工编辑说明，真实模型验收仍未执行');
        const journal = { schemaVersion: 1, operation: 'git.commit-message', requestId: command.correlation.requestId, logicalRequestId: createStableId(), attemptId: createStableId(), fingerprint: view.fingerprint, inputHash: digest(diff), remoteResult: 'unknown' };
        const document = entitySchema.parse({ schemaVersion: 1, ref: { ...scope, kind: 'document', stableId: command.commandId, version: 1 }, name: 'Git 提交建议请求记录', documentType: 'other', body: JSON.stringify(journal), status: 'draft' }) as EntityOf<'document'>;
        const task = entitySchema.parse({ schemaVersion: 1, ref: { ...scope, kind: 'task', stableId: command.commandId, version: 1 }, name: 'Git 提交说明建议', dependencies: [], objects: [document.ref], status: 'running' }) as EntityOf<'task'>;
        this.projects.local.saveBatch(scope, [{ entity: document, expectedVersion: 0 }, { entity: task, expectedVersion: 0 }]);
        const saveResult = (status: 'completed' | 'waiting', body: string) => {
          const ref = { ...document.ref, version: 2 };
          this.projects.local.saveBatch(scope, [{ entity: { ...document, ref, body }, expectedVersion: 1 }, { entity: { ...task, ref: { ...task.ref, version: 2 }, objects: [ref], status }, expectedVersion: 1 }]);
        };
        try {
          extra.suggestion = redactLog(await suggestCommit(this.ai, diff, this.#active.get(root)!.abort.signal));
          saveResult('completed', JSON.stringify({ ...journal, remoteResult: 'completed', suggestion: extra.suggestion }));
          // The suggestion is editable; receiving text never applies a commit.
        } catch (error) {
          // Interrupted/failed HTTP can have reached the remote model. Preserve intent and unknown outcome.
          saveResult('waiting', JSON.stringify({ ...journal, recovery: '核对远程结果；不可自动重试' }));
          throw error;
        }
      }
      return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: true, value: viewSchema.parse({ ...view, ...extra, jobs: this.#jobs.get(JSON.stringify(scope)) ?? [] }) });
    } catch (error) { return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: root && this.#active.get(root)?.cancelled ? { code: 'CANCELLED', message: '操作已取消；原始改动和持久日志保留，先读取 ChangeSet 与冲突恢复结果', retryable: false } : error instanceof GitFailure ? { code: error.code, message: error.message, retryable: false } : toContractError(error) }); }
    finally { if (owns && root) this.#active.delete(root); release?.(); }
  }
}
