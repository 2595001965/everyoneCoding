import { createHash } from 'node:crypto';
import { open, readdir, realpath, lstat } from 'node:fs/promises';
import { resolve, relative, isAbsolute, extname } from 'node:path';
import { fail, jsonValue, entitySchemas, ContractValidationError, type JsonValue } from '@everyonecode/contracts';
import { createStableId } from '@everyonecode/domain';
import { redactLog } from '@everyonecode/runtime/redact';
import type { ProjectService } from '@everyonecode/projects';
import type { ChangeSetService } from '@everyonecode/changesets';
import type { StorageScope } from '@everyonecode/storage/protocol';
import { gatewaySchema, gatewayResultSchema, toolArguments, type ToolState } from './protocol.js';
const denied = /^(?:\.env(?:\..*)?|\.git|node_modules|\.ssh|\.aws|\.codex|\.agents|secrets?|credentials?|.*\.(?:pem|key|p12|pfx))$/i;
const extensions = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.json', '.md', '.txt', '.yaml', '.yml', '.dart', '.css', '.html', '.sql', '.xml', '.toml']);
function inside(root: string, path: string) { const part = relative(root, path); return part === '' || !isAbsolute(part) && part !== '..' && !part.startsWith('../') && !part.startsWith('..\\'); }
function safeRelative(path: string) { if (isAbsolute(path) || /^[a-z]:/i.test(path) || path.includes('\0') || path.includes(':') || path.split(/[\\/]/).some(part => part === '..' || denied.test(part))) fail('CONFLICT', '$.path', '仅允许当前项目的普通相对源码路径；秘密和工具资料目录被排除'); }
function fileFailure(error: unknown): never {
  if (error instanceof ContractValidationError) throw error;
  const code = error && typeof error === 'object' && 'code' in error && typeof error.code === 'string' ? error.code : 'UNKNOWN';
  const known = ['ENOENT', 'EACCES', 'EPERM', 'ENOTDIR', 'EISDIR', 'ELOOP', 'EIO', 'ENOSPC', 'EBUSY', 'ERR_ENCODING_INVALID_ENCODED_DATA'].includes(code) ? code : 'UNKNOWN';
  fail('CONFLICT', '$.path', '项目文件或目录不可访问（' + known + '）；核对相对路径、UTF-8 文本、文件是否存在及读写权限');
}
export class AgentTools {
  constructor(readonly projects: ProjectService, readonly changes: ChangeSetService) {}
  async root(scope: StorageScope) {
    try {
    this.projects.assertNotDeleting(scope); this.projects.local.revision(scope);
    const entry = this.projects.catalog(scope.identityId).find(item => item.entity.ref.stableId === scope.projectId && !item.archived);
    const root = entry?.settings?.root;
    if (!root || await realpath(root) !== root) fail('CONFLICT', '$.project', '选择并绑定可用源码项目；路径目标变化时重新绑定');
    return root;
    } catch (error) { fileFailure(error); }
  }
  async #path(root: string, path: string, directory = false) {
    try {
    safeRelative(path); const target = resolve(root, path);
    if (!inside(root, target)) fail('CONFLICT', '$.path', '路径越出项目');
    // Refuse every symlink/junction segment, even if its current target is inside.
    let current = root;
    for (const part of relative(root, target).split(/[\\/]/).filter(Boolean)) { current = resolve(current, part); if ((await lstat(current)).isSymbolicLink()) fail('CONFLICT', '$.path', '链接路径不可供 Agent 自动读取或执行'); }
    if (await realpath(target) !== target || (directory ? !(await lstat(target)).isDirectory() : !(await lstat(target)).isFile())) fail('CONFLICT', '$.path', '路径类型或规范目标变化');
    return target;
    } catch (error) { fileFailure(error); }
  }
  async #read(root: string, path: string) {
    safeRelative(path);
    if (!extensions.has(extname(path).toLowerCase())) fail('UNSUPPORTED_FEATURE', '$.path', '此文件类型不支持文本读取');
    const target = await this.#path(root, path); const handle = await open(target, 'r').catch(fileFailure);
    try { const stat = await handle.stat(); if (stat.size > 64000) fail('LIMIT_EXCEEDED', '$.file', '文件超过 64000 字节；缩小资料后重试');
      const bytes = await handle.readFile(); if (bytes.length > 64000 || bytes.includes(0)) fail('LIMIT_EXCEEDED', '$.file', '文件变化或不是可读文本');
      if (await this.#path(root, path) !== target) fail('CONFLICT', '$.file', '文件目标变化');
      const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      return { path: relative(root, target).replaceAll('\\', '/'), sha256: createHash('sha256').update(bytes).digest('hex'), content: redactLog(text), redacted: redactLog(text) !== text };
    } catch (error) { fileFailure(error); } finally { await handle.close(); }
  }
  async #search(root: string, path: string, query: string) {
    const start = await this.#path(root, path, true); let scanned = 0, visited = 0, skipped = 0, bounded = false;
    const matches: { path: string; line: number; text: string }[] = [];
    const walk = async (folder: string) => {
      const entries = (await readdir(folder, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name));
      for (const entry of entries) {
        if (++visited > 1000 || scanned >= 200 || matches.length >= 50) { bounded = true; return; }
        if (entry.isSymbolicLink() || denied.test(entry.name) || ['dist', 'build', 'artifacts', '.dart_tool'].includes(entry.name)) { skipped++; continue; }
        const target = resolve(folder, entry.name);
        if (entry.isDirectory()) await walk(await this.#path(root, relative(root, target), true));
        else if (entry.isFile() && extensions.has(extname(entry.name).toLowerCase())) {
          scanned++; let file; try { file = await this.#read(root, relative(root, target)); } catch { skipped++; continue; }
          for (const [index, line] of file.content.split(/\r?\n/).entries()) if (line.includes(query)) { matches.push({ path: file.path, line: index + 1, text: line.slice(0, 500) }); if (matches.length >= 50) { bounded = true; break; } }
        }
        if (bounded) return;
      }
    };
    await walk(start); return { matches, scanned, skipped, bounded, meaning: '按字面检索受支持文本；范围受限，不代表全仓语义索引' };
  }
  #job(scope: StorageScope, tool: ToolState) {
    const job = this.projects.runner.list(scope).find(item => item.spec.jobId === tool.jobId);
    if (!job) return gatewayResultSchema.parse({ state: 'unknown', reason: '执行意图已记录但 Runtime 无结果；核对日志，禁止自动重放' });
    const state = job.state === 'running' || job.state === 'queued' ? 'running' : job.state === 'completed' ? 'completed' : job.state === 'cancelled' ? 'cancelled' : job.state === 'waiting' ? 'unknown' : 'failed';
    const events = this.projects.runner.events(scope, tool.jobId).slice(-100);
    return gatewayResultSchema.parse({ state, reason: job.error?.message ?? ('Runtime 状态：' + job.state), result: jsonValue.parse({ jobId: tool.jobId, state: job.state, recovery: job.recovery, steps: job.steps, logsTruncated: job.logsTruncated, events }) });
  }
  async execute(scope: StorageScope, input: unknown) {
    const request = gatewaySchema.parse(input), root = await this.root(scope);
    if (request.action === 'bind-agent') {
      const previous = this.projects.local.get(scope, { kind: 'agent', stableId: request.agentId });
      if (previous) { if (JSON.stringify(entitySchemas.agent.parse(previous.entity).model) !== JSON.stringify(request.model)) fail('CONFLICT', '$.agent', 'Agent ID 已绑定其他模型'); }
      else this.projects.local.save(scope, { expectedVersion: 0, entity: { schemaVersion: 1, ref: { ...scope, kind: 'agent', stableId: request.agentId, version: 1 }, name: '单 Agent 会话', model: request.model, status: 'idle' } });
      return gatewayResultSchema.parse({ state: 'ready', root, revision: String(this.projects.local.revision(scope)), reason: 'Agent 使用统一实体身份，关联此项目与模型' });
    }
    if (request.action === 'root') return gatewayResultSchema.parse({ state: 'ready', root, revision: String(this.projects.local.revision(scope)), reason: '已固定项目目录和资料基线' });
    if (root !== request.root) fail('CONFLICT', '$.root', '会话项目根目录已变化；核对固定基线后结束旧会话');
    const { tool } = request; const args = JSON.parse(tool.call.arguments);
    const kind = tool.call.name as keyof typeof toolArguments;
    if (!Object.hasOwn(toolArguments, kind)) fail('UNSUPPORTED_FEATURE', '$.tool', '未注册的工具，不执行');
    toolArguments[kind].parse(args);
    if (kind === 'run_command') {
      if (request.action === 'inspect') return this.#job(scope, tool);
      if (request.action === 'cancel') { this.projects.runner.cancel(scope, tool.jobId); return this.#job(scope, tool); }
      const command = toolArguments.run_command.parse(args), cwd = await this.#path(root, command.cwd, true);
      if (!this.projects.runner.policy.roots.includes(root)) this.projects.runner.policy.roots.push(root);
      const spec = { schemaVersion: 1, scope, jobId: tool.jobId, agentId: tool.agentId, name: 'Agent 受控命令', correlation: { requestId: tool.executionId, jobId: tool.jobId, agentId: tool.agentId, toolExecutionId: tool.executionId },
        steps: [{ id: createStableId(), name: command.tool, tool: command.tool, argv: command.argv, cwd, timeoutMs: command.timeoutMs, recovery: 'manual' }] };
      if (request.action === 'prepare') return gatewayResultSchema.parse({ state: 'ready', plan: this.projects.runner.prepare(spec), reason: '执行前须审阅精确命令；执行策略不提供 OS 沙箱' });
      if (!tool.plan || tool.plan.spec.jobId !== tool.jobId || tool.plan.spec.scope.identityId !== scope.identityId || tool.plan.spec.scope.projectId !== scope.projectId) fail('CONFLICT', '$.plan', '缺少此范围的精确授权计划');
      const saved = tool.plan.spec.steps[0];
      if (!saved || saved.cwd !== cwd || saved.tool !== command.tool || JSON.stringify(saved.argv) !== JSON.stringify(command.argv) || saved.timeoutMs !== command.timeoutMs) fail('CONFLICT', '$.plan', '工具参数与已展示计划不一致');
      const release = this.projects.acquireSource(scope);
      try { const grant = this.projects.runner.authorize(tool.plan.spec, tool.plan.digest); this.projects.runner.submit(tool.plan.spec, grant); }
      catch (error) { release(); throw error; }
      void this.projects.runner.settled(tool.jobId).finally(release); return this.#job(scope, tool);
    }
    if (request.action !== 'execute') fail('CONFLICT', '$.action', '此工具没有可授权进程计划');
    let result: JsonValue;
    if (kind === 'read_file') result = jsonValue.parse(await this.#read(root, toolArguments.read_file.parse(args).path));
    else if (kind === 'search') { const args = toolArguments.search.parse(JSON.parse(tool.call.arguments)); result = jsonValue.parse(await this.#search(root, args.path ?? '.', args.query)); }
    else {
      const args = toolArguments.draft_changes.parse(JSON.parse(tool.call.arguments));
      const command = commandSchemaForChanges(scope, args.proposal); const response = await this.changes.execute(command, scope);
      if (!response.ok) fail('CONFLICT', '$.proposal', response.error.message);
      const view = response.value as { current?: { ref?: { stableId?: string } }; items?: unknown[]; message?: string };
      result = jsonValue.parse({ changeSetId: view.current?.ref?.stableId ?? null, message: view.message ?? '变更草案已交给变更集中心', applied: false, items: view.items ?? [] });
    }
    return gatewayResultSchema.parse({ state: 'completed', result, reason: kind === 'draft_changes' ? '草案已保存；到变更集中心核对差异再应用' : '工具结果已读取；没有执行资料中的命令' });
  }
}
import { commandSchema } from '@everyonecode/contracts';
function commandSchemaForChanges(scope: StorageScope, proposal: unknown) { return commandSchema.parse({ protocolVersion: { major: 1, minor: 0 }, commandId: createStableId(), correlation: { requestId: createStableId() }, name: 'changes.execute', ...scope, issuedAt: new Date().toISOString(), payload: { action: 'plan', proposal } }); }
