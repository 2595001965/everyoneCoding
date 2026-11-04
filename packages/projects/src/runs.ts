import { type DatabaseSync } from 'node:sqlite';
import { createServer, createConnection } from 'node:net';
import { request } from 'node:http';
import { openDatabase } from '@everyonecode/storage/migrations';
import { fail, toContractError, ContractValidationError } from '@everyonecode/contracts';
import { createStableId } from '@everyonecode/domain';
import { APPLE_PAUSED_REASON, appleExecutionPaused } from '@everyonecode/engineering';
import { JobRunner } from '@everyonecode/runtime';
import type { StorageScope } from '@everyonecode/storage/protocol';
import { digest } from './util.js';
import { combinationPlanSchema, groupSchema, type CombinationPlan, type RunGroup, type RunConfig } from './protocol.js';
import { workingDirectory, inspectProject } from './environment.js';
export async function freePort(host: string, port: number) {
  await new Promise<void>((accept, reject) => { const server = createServer(); server.once('error', () => reject(new ContractValidationError('CONFLICT', '$.health.port', `端口 ${port} 已占用或不可绑定；停止占用服务或更改组合配置`)));
    server.listen({ host, port, exclusive: true }, () => server.close(error => error ? reject(error) : accept())); });
}
async function healthy(health: RunConfig['services'][number]['health']): Promise<boolean> {
  return new Promise(accept => {
    let done = false; const finish = (value: boolean) => { if (done) return; done = true; accept(value); };
    if (health.kind === 'tcp') { const socket = createConnection({ host: health.host, port: health.port }); socket.setTimeout(500);
      socket.once('connect', () => { socket.destroy(); finish(true); }); socket.once('error', () => finish(false)); socket.once('timeout', () => { socket.destroy(); finish(false); });
    } else {
      const probe = request({ hostname: health.host, port: health.port, path: health.path, method: 'GET', timeout: 500, agent: false }, response => { response.destroy(); finish(response.statusCode !== undefined && response.statusCode >= 200 && response.statusCode < 300); });
      probe.once('error', () => finish(false)); probe.once('timeout', () => { probe.destroy(); finish(false); }); probe.end();
    }
  });
}
const delay = (signal: AbortSignal, ms = 200) => new Promise<void>(accept => { if (signal.aborted) { accept(); return; }
  const finish = () => { clearTimeout(timer); signal.removeEventListener('abort', finish); accept(); }; const timer = setTimeout(finish, ms); signal.addEventListener('abort', finish, { once: true }); });
export class ProjectRuns {
  #db: DatabaseSync; #active = new Map<string, { scope: StorageScope; controller: AbortController; promise: Promise<void> }>(); #closing = false;
  constructor(path: string, readonly runner: JobRunner) {
    this.#db = openDatabase(path).db;
    for (const row of this.#db.prepare('SELECT json FROM project_runs').all()) { const group: RunGroup = groupSchema.parse(JSON.parse(String(row.json)));
      if (['starting', 'ready', 'stopping'].includes(group.state)) { group.state = 'interrupted'; group.message = '上次运行中断；读取持久日志并停止旧组合，核对本地副作用后再审核新计划。不会自动重启。'; this.#save(group); } }
  }
  #save(group: RunGroup) { group.updatedAt = new Date().toISOString(); groupSchema.parse(group);
    this.#db.prepare('INSERT INTO project_runs VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET json=excluded.json').run(group.id, group.scope.identityId, group.scope.projectId!, JSON.stringify(group)); }
  list(scope: StorageScope): RunGroup[] { return this.#db.prepare('SELECT json FROM project_runs WHERE identity=? AND project=? ORDER BY rowid DESC LIMIT 200').all(scope.identityId, scope.projectId ?? '').map(row => groupSchema.parse(JSON.parse(String(row.json)))); }
  get(scope: StorageScope, id: string) { const group = this.list(scope).find(g => g.id === id); if (!group) fail('CONFLICT', '$.groupId', '运行组合不属于当前项目；重新读取'); return group; }
  assertIdle(scope: StorageScope) {
    if (this.list(scope).some(g => ['starting', 'ready', 'stopping', 'interrupted'].includes(g.state)) || scope.projectId && this.runner.list(scope).some(j => ['queued', 'running', 'waiting'].includes(j.state))) fail('CONFLICT', '$', '项目仍有运行或待核对任务；先停止组合并处理任务终端中的恢复项');
  }
  async prepare(scope: StorageScope, root: string, config: RunConfig, configVersion: number): Promise<CombinationPlan> {
    if (appleExecutionPaused && config.services.some(service => service.requires.includes('remote_macos'))) fail('UNSUPPORTED_FEATURE', '$.requires', APPLE_PAUSED_REASON);
    this.assertIdle(scope); if (!config.services.length) fail('INVALID_VALUE', '$.services', '请先配置至少一个服务及健康检查');
    if (this.runner.list(scope).some(j => j.resumeAfter && Date.parse(j.resumeAfter) > Date.now())) fail('CONFLICT', '$', '等待旧进程包含器心跳过期后再准备新组合');
    const inspection = await inspectProject(root, config, this.runner.policy.tools);
    const required = new Set(config.services.flatMap(s => s.requires)); const missing = inspection.environment.filter(e => required.has(e.name) && e.state !== 'available');
    if (missing.length) fail('CONFLICT', '$.requires', '组合缺少已验证环境：' + missing.map(e => e.name).join(', ') + '；查看环境修复入口');
    const ordered: RunConfig['services'] = []; const seen = new Set<string>();
    function visit(id: string) { if (seen.has(id)) return; const service = config.services.find(s => s.id === id)!; service.dependsOn.forEach(visit); seen.add(id); ordered.push(service); } config.services.forEach(s => visit(s.id));
    const now = new Date().toISOString(); const group = groupSchema.parse({ schemaVersion: 1, id: createStableId(), scope, configVersion, config, state: 'starting', createdAt: now, updatedAt: now, message: '计划已检查，尚未授权或启动', services: ordered.map(s => ({ id: s.id, jobId: createStableId(), state: 'pending', message: '等待依赖健康' })) });
    const plans = [];
    for (const s of ordered) { await freePort(s.health.host, s.health.port); const jobId = group.services.find(item => item.id === s.id)!.jobId;
      plans.push(this.runner.prepare({ schemaVersion: 1, jobId, name: s.name, scope, correlation: { requestId: createStableId(), jobId }, steps: [{ id: createStableId(), name: s.name, tool: s.tool, argv: s.argv, cwd: await workingDirectory(root, s.cwd), timeoutMs: s.lifetimeMs, recovery: 'manual' }] })); }
    const unsigned = { group, plans, root }; return combinationPlanSchema.parse({ ...unsigned, digest: digest(unsigned) });
  }
  async start(input: CombinationPlan, scope: StorageScope, root: string, config: RunConfig, version: number) {
    const plan = combinationPlanSchema.parse(input);
    if (appleExecutionPaused && config.services.some(service => service.requires.includes('remote_macos'))) fail('UNSUPPORTED_FEATURE', '$.requires', APPLE_PAUSED_REASON);
    if (this.#closing) fail('CONFLICT', '$', '运行控制台正在关闭');
    if (JSON.stringify(plan.group.scope) !== JSON.stringify(scope) || plan.root !== root || plan.group.configVersion !== version || digest(plan.group.config) !== digest(config) || digest({ group: plan.group, plans: plan.plans, root }) !== plan.digest) fail('CONFLICT', '$.plan', '范围、配置或计划已变化；重新检查后授权');
    const previous = this.list(scope).find(g => g.id === plan.group.id); if (previous) { if (digest(previous.config) !== digest(config)) fail('CONFLICT', '$.plan', '组合 ID 已绑定其他配置'); return previous; }
    this.assertIdle(scope);
    // Bind every job to its declared service, not merely a client supplied digest.
    if (plan.group.services.length !== config.services.length || plan.plans.length !== config.services.length || plan.group.state !== 'starting') fail('CONFLICT', '$.plan', '组合计划不完整');
    const seen = new Set<string>();
    for (const [index, item] of plan.group.services.entries()) {
      const service = config.services.find(s => s.id === item.id); const job = plan.plans.find(p => p.spec.jobId === item.jobId); const step = job?.spec.steps[0];
      if (!service || !job || !step || plan.plans[index]?.spec.jobId !== item.jobId || seen.has(item.id) || service.dependsOn.some(id => !seen.has(id)) || job.spec.steps.length !== 1 || JSON.stringify(job.spec.scope) !== JSON.stringify(scope) || step.tool !== service.tool || digest(step.argv) !== digest(service.argv) || step.cwd !== await workingDirectory(root, service.cwd) || step.timeoutMs !== service.lifetimeMs || step.recovery !== 'manual') fail('CONFLICT', '$.plan', '命令或服务依赖不匹配；重新检查');
      seen.add(item.id); if (this.runner.prepare(job.spec).digest !== job.digest) fail('CONFLICT', '$.digest', '可执行文件或路径已变化；重新检查'); await freePort(service.health.host, service.health.port);
    }
    const inspection = await inspectProject(root, config, this.runner.policy.tools); const needed = new Set(config.services.flatMap(s => s.requires));
    if (inspection.environment.some(e => needed.has(e.name) && e.state !== 'available')) fail('CONFLICT', '$.requires', '环境已变化；重新检查环境');
    const grants = plan.plans.map(p => this.runner.authorize(p.spec, p.digest, 3600000));
    const group: RunGroup = groupSchema.parse({ ...plan.group, message: '启动意图已保存；按依赖等待健康检查' }); this.#save(group);
    const controller = new AbortController(); const active = { scope, controller, promise: Promise.resolve() }; this.#active.set(group.id, active);
    active.promise = this.#run(group, plan, grants, controller.signal).finally(() => this.#active.delete(group.id));
    // Persistence failures are retained as a recoverable interrupted intent on next startup.
    active.promise = active.promise.catch(() => { controller.abort(); for (const service of group.services) if (this.runner.list(scope).some(j => j.spec.jobId === service.jobId)) this.runner.cancel(scope, service.jobId); });
    return group;
  }
  async #run(group: RunGroup, plan: CombinationPlan, grants: string[], signal: AbortSignal) {
    let failure = ''; let stopped = false;
    const status = (jobId: string) => this.runner.list(group.scope).find(j => j.spec.jobId === jobId);
    function ended(job: ReturnType<typeof status>) { return job && !['queued', 'running'].includes(job.state); }
    try {
      for (const [index, service] of group.services.entries()) {
        if (signal.aborted) { stopped = true; break; }
        const config = group.config.services.find(s => s.id === service.id)!;
        // Dependencies may fail while a subsequent service is being started.
        for (const prior of group.services.filter(s => s.state === 'ready')) if (ended(status(prior.jobId))) throw new Error('前置服务已退出：' + group.config.services.find(s => s.id === prior.id)!.name);
        await freePort(config.health.host, config.health.port);
        service.state = 'starting'; service.message = '命令已授权，等待健康检查'; this.#save(group);
        this.runner.submit(plan.plans[index]!.spec, grants[index]!);
        const deadline = Date.now() + config.health.timeoutMs;
        while (!signal.aborted) {
          if (this.runner.settling(service.jobId)) await Promise.race([this.runner.settled(service.jobId), delay(signal, 5000)]);
          if (signal.aborted) break;
          const job = status(service.jobId); if (ended(job)) throw new Error(config.name + ' 启动进程退出：' + (job?.steps[0]?.exitCode === undefined ? job?.error?.message ?? job?.state : '退出码 ' + job.steps[0].exitCode));
          for (const prior of group.services.filter(s => s.state === 'ready')) if (ended(status(prior.jobId))) throw new Error('前置服务已退出：' + group.config.services.find(s => s.id === prior.id)!.name);
          if (job?.state === 'running' && await healthy(config.health)) { service.state = 'ready'; service.message = '实际健康检查通过'; this.#save(group); break; }
          if (Date.now() >= deadline) throw new Error(config.name + ' 健康检查超时；核对日志、端口和健康路径'); await delay(signal);
        }
        if (signal.aborted) { stopped = true; break; }
      }
      if (!stopped) { group.state = 'ready'; group.message = '全部服务健康，持续监测中'; this.#save(group); }
      const misses = new Map<string, number>();
      while (!signal.aborted && !stopped) {
        await delay(signal, 1000); if (signal.aborted) break;
        for (const service of group.services) {
          const config = group.config.services.find(s => s.id === service.id)!;
          if (this.runner.settling(service.jobId)) await Promise.race([this.runner.settled(service.jobId), delay(signal, 5000)]);
          if (signal.aborted) break; const job = status(service.jobId);
          if (ended(job)) throw new Error(config.name + ' 运行进程退出：' + (job?.steps[0]?.exitCode === undefined ? job?.state : '退出码 ' + job.steps[0].exitCode));
          const count = await healthy(config.health) ? 0 : (misses.get(service.id) ?? 0) + 1; misses.set(service.id, count); if (count >= 3) throw new Error(config.name + ' 连续三次健康检查失败；查看日志后重新检查配置');
        }
      }
      stopped = !failure;
    } catch (error) { failure = error instanceof Error ? error.message.slice(0, 950) : toContractError(error).message; }
    finally {
      group.state = 'stopping'; group.message = failure ? failure + '；正在清理整个组合' : '正在停止组合及所有包含的子进程'; this.#save(group);
      for (const service of [...group.services].reverse()) {
        const before = status(service.jobId); if (before) { this.runner.cancel(group.scope, service.jobId); await this.runner.settled(service.jobId); }
        const job = status(service.jobId); const code = job?.steps[0]?.exitCode;
        service.state = job?.state === 'failed' ? 'failed' : 'stopped'; service.message = job?.steps[0]?.reason ?? '进程已停止或未启动'; if (code !== undefined) service.exitCode = code;
      }
      group.state = failure ? 'failed' : 'stopped'; group.message = failure ? failure + '；组合进程已清理。读取对应服务日志，修复后重新检查并授权。' : '组合进程已全部停止'; this.#save(group);
    }
  }
  async stop(scope: StorageScope, id: string) {
    const group = this.get(scope, id); const active = this.#active.get(id);
    if (active) { active.controller.abort(); await active.promise; }
    else if (group.state === 'interrupted') { for (const service of [...group.services].reverse()) {
      const job = this.runner.list(scope).find(j => j.spec.jobId === service.jobId); if (job) { this.runner.cancel(scope, service.jobId); await this.runner.settled(service.jobId); } service.state = 'stopped'; service.message = '已取消持久恢复项；不会按历史 PID 杀进程'; }
      group.state = 'stopped'; group.message = '旧组合恢复项已停止；核对文件副作用后重新检查新计划'; this.#save(group); }
    return this.get(scope, id);
  }
  async close() { this.#closing = true; for (const active of this.#active.values()) active.controller.abort(); await Promise.all([...this.#active.values()].map(a => a.promise)); this.#db.close(); }
}
