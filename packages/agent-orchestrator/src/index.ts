import { mkdir, readFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { commandSchema, commandResultSchema, fail, toContractError } from '@everyonecode/contracts';
import { persist } from '@everyonecode/changesets/files';
import { AgentRuntime, agentCommand } from '@everyonecode/agent-runtime';
import { snapshotDigest } from '@everyonecode/context';
import { createStableId } from '@everyonecode/domain';
import { projectCall, aggregateUsage } from '@everyonecode/usage';
import { scopeSchema, type StorageScope } from '@everyonecode/storage/protocol';
import { type ResolvedModel } from '@everyonecode/providers/protocol';
import { requestSchema, entrySchema, policySchema, defaultPolicy, viewSchema, workspaceSchema, type Entry, type Workspace } from './protocol.js';
import { viewSchema as changeViewSchema } from '@everyonecode/changesets/protocol';
export * from './protocol.js';
export interface OrchestratorDependencies {
  prepare: (assignment: Entry['assignment']) => Promise<unknown>;
  validate: (workspace: Workspace) => Promise<unknown>;
  tool: (workspace: Workspace, request: unknown) => Promise<unknown>;
  apply: (workspace: Workspace, id: string, recover: boolean) => Promise<unknown>;
  credential: (snapshot: ResolvedModel) => Promise<string | undefined>;
  externalBusy?: () => boolean;
}
const occupied = (e: Entry) => ['starting', 'running'].includes(e.state);
export class AgentOrchestrator {
  #entries = new Map<string, Entry>(); #runtimes = new Map<string, AgentRuntime>();
  #policies = new Map<string, ReturnType<typeof policySchema.parse>>();
  #reservations = new Map<string, number>(); #operations = new Set<string>(); #loads = new Map<string, Promise<void>>(); #ticking = false;
  #closed = false;
  #savedVersions = new Map<string, number>();
  constructor(readonly directory: string, readonly dependencies: OrchestratorDependencies) {}
  #file(e: Entry) { return resolve(this.directory, e.assignment.scope.identityId, e.assignment.id + '.json'); }
  #save(e: Entry) { e.version++; e.updatedAt = new Date().toISOString(); persist(this.#file(e), JSON.stringify(entrySchema.parse(e))); this.#savedVersions.set(e.assignment.id, e.session?.version ?? 0); }
  async #load(identityId: string) {
    const pending = this.#loads.get(identityId); if (pending) return pending;
    const work = (async () => {
      const dir = resolve(this.directory, identityId); await mkdir(dir, { recursive: true });
      const policyFile = resolve(dir, 'policy.json'); try { this.#policies.set(identityId, policySchema.parse(JSON.parse(await readFile(policyFile, 'utf8')))); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; this.#policies.set(identityId, defaultPolicy()); }
      const files = (await readdir(dir)).filter(n => /^[a-f0-9-]{36}\.json$/.test(n)); if (files.length > 100) fail('LIMIT_EXCEEDED', '$.entries', '调度历史超过100条；保留记录并整理项目');
      for (const file of files) {
        const raw = await readFile(resolve(dir, file), 'utf8'); if (raw.length > 15000000) fail('LIMIT_EXCEEDED', '$.entry', '调度记录过大；保留原文件');
        const entry = entrySchema.parse(JSON.parse(raw)) as Entry;
        if (entry.assignment.scope.identityId !== identityId || file !== entry.assignment.id + '.json') fail('CONFLICT', '$.entry', '调度记录身份不匹配');
        if (this.#entries.has(entry.assignment.id)) continue;
        this.#entries.set(entry.assignment.id, entry);
        if (['preparing', 'starting', 'running'].includes(entry.state)) { entry.state = 'unknown'; entry.reason = '应用执行中断；隔离创建/模型发送可能已发生，读取原会话，不自动重放'; this.#save(entry); }
        if (entry.workspace) { const runtime = this.#runtime(entry); const session = await runtime.read(entry.assignment.scope, entry.sessionId); if (session) { entry.session = session; if (session.state === 'unknown') { entry.state = 'unknown'; entry.reason = session.reason; this.#save(entry); } } }
      }
    })(); this.#loads.set(identityId, work); try { await work; } catch (e) { this.#loads.delete(identityId); throw e; }
  }
  #runtime(e: Entry) {
    let runtime = this.#runtimes.get(e.assignment.id); if (runtime) return runtime;
    entrySchema.parse(e); const w = workspaceSchema.parse(e.workspace);
    runtime = new AgentRuntime(resolve(this.directory, 'sessions', e.assignment.id), {
      resolve: async () => w.snapshot, credential: this.dependencies.credential,
      allowedTools: e.assignment.executionPolicy === 'read-only' ? ['read_file', 'search'] : ['read_file', 'search', 'draft_changes'],
      context: async (_scope, id) => { const context = id === w.context.id ? w.context : e.appendedContexts?.find(c => c.id === id); if (!context) fail('CONFLICT', '$.context', '隔离会话只能使用已冻结的任务上下文'); return context; },
      gateway: async (_scope, request) => this.dependencies.tool(w, request),
      beforeCall: async (session, input, output, signal) => {
        e.session = session;
        await this.dependencies.validate(w);
        if (signal.aborted || e.state === 'cancelled') fail('CONFLICT', '$.cancel', '任务已取消，没有发送新请求');
        const policy = this.#policies.get(e.assignment.scope.identityId)!, budget = this.budget(e.assignment.scope.identityId), own = this.#consumption([e]);
        const reserve = input + output;
        if (!output || own.unknown || budget.unknownRequests || own.known + reserve > e.assignment.tokenBudget || budget.knownTokens + budget.reservedTokens + reserve > policy.tokenBudget) fail('CONFLICT', '$.budget', '共享/Agent预算不足或旧请求用量未知；停止新请求，保留在途消耗，不将未知按0处理');
        this.#reservations.set(e.assignment.id, reserve);
        return () => this.#reservations.delete(e.assignment.id);
      }
    }); this.#runtimes.set(e.assignment.id, runtime); return runtime;
  }
  #consumption(entries: Entry[]) {
    let known = 0, unknown = 0;
    const seen = new Set<string>();
    for (const e of entries) for (const call of e.session?.calls ?? []) for (const usage of projectCall(call, call.model.endpointType)) {
      if (seen.has(usage.attemptId)) continue; seen.add(usage.attemptId);
      if (call.state === 'running' && this.#reservations.has(e.assignment.id)) continue;
      if (usage.normalized.total?.status === 'actual') known += usage.normalized.total.value;
      else if (usage.usageInfo?.state !== 'rejected') unknown++;
    }
    return { known, unknown };
  }
  budget(identityId: string) { const entries = [...this.#entries.values()].filter(e => e.assignment.scope.identityId === identityId), c = this.#consumption(entries), reservedTokens = entries.reduce((n, e) => n + (this.#reservations.get(e.assignment.id) ?? 0), 0);
    return { knownTokens: c.known, reservedTokens, unknownRequests: c.unknown, stopped: c.unknown > 0 || c.known + reservedTokens >= (this.#policies.get(identityId)?.tokenBudget ?? defaultPolicy().tokenBudget) }; }
  async #sync() {
    for (const e of this.#entries.values()) {
      const runtime = this.#runtimes.get(e.assignment.id); if (!runtime) continue;
      const session = await runtime.read(e.assignment.scope, e.sessionId); if (!session) continue;
      const changed = this.#savedVersions.get(e.assignment.id) !== session.version || !['queued', 'cancelled'].includes(e.state) && e.state !== session.state;
      e.session = session;
      if (!['cancelled', 'queued'].includes(e.state)) e.state = session.state;
      e.reason = session.reason;
      if (changed) this.#save(e);
    }
  }
  async tick() {
    if (this.#closed || this.#ticking) return; this.#ticking = true;
    try {
      await this.#sync();
      if (this.dependencies.externalBusy?.()) return;
      for (const e of this.#entries.values()) {
        if (this.#closed) return;
        if (e.state !== 'queued' || !e.workspace || this.#operations.has(e.assignment.id)) continue;
        const p = this.#policies.get(e.assignment.scope.identityId)!, running = [...this.#entries.values()].filter(occupied);
        if (running.length >= p.maxConcurrent || running.filter(r => r.assignment.model.providerId === e.assignment.model.providerId && r.assignment.scope.identityId === e.assignment.scope.identityId).length >= p.providerConcurrent) { e.reason = '等待全局并发/Provider限流槽位；没有发送请求'; continue; }
        if (this.budget(e.assignment.scope.identityId).stopped) { e.reason = '共享预算停止或历史用量未知；未发送排队请求'; continue; }
        try {
          await this.dependencies.validate(e.workspace);
          if (this.#closed || (e.state as string) !== 'queued') continue;
          e.state = 'starting'; e.reason = '隔离基线已核对；正在保存发送意图'; this.#save(e);
          const runtime = this.#runtime(e), old = await runtime.read(e.assignment.scope, e.sessionId);
          if (old) await runtime.settled(e.assignment.scope, e.sessionId);
          const payload = old ? { action: 'resume', sessionId: e.sessionId, expectedVersion: old.version } : { action: 'start', sessionId: e.sessionId, message: e.workspace.context.options.instruction, model: e.assignment.model, contextId: e.workspace.context.id };
          const result = await runtime.execute(agentCommand(e.assignment.scope, payload), e.assignment.scope); if (!result.ok) fail('CONFLICT', '$.agent', result.error.issues?.[0]?.message ?? result.error.message);
          e.session = await runtime.read(e.assignment.scope, e.sessionId);
          if ((e.state as string) === 'cancelled' || this.#closed) {
            if (e.session) { await runtime.execute(agentCommand(e.assignment.scope, { action: 'cancel', sessionId: e.sessionId, expectedVersion: e.session.version }), e.assignment.scope); e.session = await runtime.read(e.assignment.scope, e.sessionId); }
          }
          e.state = e.session?.state ?? 'unknown'; e.reason = e.session?.reason ?? '发送结果未知'; this.#save(e);
        } catch (error) { e.state = 'failed'; e.reason = String(error).slice(0, 1000); this.#save(e); }
      }
    } finally { this.#ticking = false; }
  }
  async view(scope: StorageScope) {
    await this.#load(scope.identityId); await this.tick();
    const entries = [...this.#entries.values()].filter(e => e.assignment.scope.identityId === scope.identityId), claims = new Map<string, { projectId: string; resource: string; owners: string[] }>();
    for (const e of entries.filter(e => !['cancelled', 'failed'].includes(e.state))) for (const resource of [...(e.workspace?.files.map(f => 'file:' + f) ?? []), ...(e.workspace?.objects.map(o => o.kind + ':' + o.stableId) ?? [])]) { const key = e.assignment.scope.projectId + '/' + resource, c = claims.get(key) ?? { projectId: e.assignment.scope.projectId!, resource, owners: [] }; c.owners.push(e.assignment.id); claims.set(key, c); }
    return viewSchema.parse({ schemaVersion: 1, scope, policy: this.#policies.get(scope.identityId)!, entries, claims: [...claims.values()], budget: this.budget(scope.identityId), message: '所有窗口共享调度/预算；主项目联合结果请在合并入口核对，模型完成不是项目验收', boundary: 'isolated_changesets_no_arbitrary_commands_no_os_sandbox' });
  }
  async execute(input: unknown, activeScope: StorageScope) {
    const c = commandSchema.parse(input); let operation: string | undefined;
    try {
      const s = scopeSchema.parse(activeScope); if (c.name !== 'orchestrator.execute' || c.identityId !== s.identityId || c.projectId !== s.projectId) fail('CONFLICT', '$.scope', '调度命令必须属于当前窗口身份/项目');
      await this.#load(s.identityId); const r = requestSchema.parse(c.payload);
      if (r.action === 'configure') { if ([...this.#entries.values()].some(e => e.assignment.scope.identityId === s.identityId && occupied(e))) fail('CONFLICT', '$.policy', '运行中的共享预算不能被重置；先暂停当前任务'); this.#policies.set(s.identityId, r.policy); persist(resolve(this.directory, s.identityId, 'policy.json'), JSON.stringify(r.policy)); }
      else if (r.action === 'enqueue') {
        if (JSON.stringify(r.assignment.scope) !== JSON.stringify(s)) fail('CONFLICT', '$.scope', '新分配必须属于当前源码项目；跨项目在其窗口分配');
        const old = this.#entries.get(r.assignment.id); if (old) { if (JSON.stringify(old.assignment) !== JSON.stringify(r.assignment)) fail('CONFLICT', '$.id', '原任务ID已绑定其他分配；不覆盖'); }
        else {
          if ([...this.#entries.values()].filter(e => e.assignment.scope.identityId === s.identityId).length >= 100 || [...this.#entries.values()].some(e => e.assignment.scope.projectId === s.projectId && e.assignment.taskId === r.assignment.taskId && !['failed', 'cancelled', 'completed'].includes(e.state))) fail('CONFLICT', '$.task', '同一计划项已有调度或历史达到容量；读取原ID');
          operation = r.assignment.id; this.#operations.add(operation);
          const now = new Date().toISOString(), e: Entry = { assignment: r.assignment as Entry['assignment'], state: 'preparing', reason: '隔离创建意图已保存；失败保留目录，不能重放同一ID', sessionId: r.assignment.id, version: 1, createdAt: now, updatedAt: now, closePolicy: r.assignment.closePolicy };
          this.#entries.set(e.assignment.id, e); this.#save(e);
          try { e.workspace = workspaceSchema.parse(await this.dependencies.prepare(e.assignment)) as Entry['workspace']; if ((e.state as string) !== 'cancelled') { e.state = 'queued'; e.reason = '源码与资料已冻结；等待调度'; } this.#save(e); }
          catch (error) { e.state = 'failed'; e.reason = String(error).slice(0, 1000); this.#save(e); throw error; }
        }
      } else if (r.action !== 'read') {
        const e = this.#entries.get(r.id); if (!e || e.assignment.scope.identityId !== s.identityId) fail('CONFLICT', '$.id', '任务不属于当前身份');
        if (r.action === 'cancel' && e.state === 'preparing') { e.state = 'cancelled'; e.reason = '准备中取消已保存；已开始的复制会保留，完成后不发送模型，不自动删除目录'; this.#save(e); return commandResultSchema.parse({ commandId: c.commandId, correlation: c.correlation, ok: true, value: await this.view(s) }); }
        if (this.#operations.has(r.id)) fail('CONFLICT', '$.operation', '此任务正在操作；读取持久状态'); operation = r.id; this.#operations.add(operation);
        if (r.action === 'close-policy') { e.closePolicy = r.policy; this.#save(e); }
        else if (r.action === 'apply-draft' || r.action === 'recover-draft') {
          if (!e.workspace || !e.session?.tools.some(t => t.call.name === 'draft_changes' && t.state === 'completed' && JSON.parse(t.result!).changeSetId === r.changeSetId)) fail('CONFLICT', '$.changeSet', '只能应用此Agent实际提交的隔离变更集');
          if (!['completed', 'paused', 'waiting', 'failed', 'cancelled', 'unknown'].includes(e.state)) fail('CONFLICT', '$.state', '先停止此Agent再应用隔离产物，不能与模型读取并行改写');
          const result = changeViewSchema.parse(await this.dependencies.apply(e.workspace, r.changeSetId, r.action === 'recover-draft'));
          e.products = [...(e.products ?? []).filter(p => p.changeSetId !== r.changeSetId), { changeSetId: r.changeSetId, phase: result.phase, message: result.message, observedAt: new Date().toISOString() }];
          e.reason = '隔离变更集结果已保存；主项目合并与验收由联合入口独立记录'; this.#save(e);
        } else if (r.action !== 'open-window') {
          const runtime = e.workspace && this.#runtime(e), session = runtime && await runtime.read(e.assignment.scope, e.sessionId);
          if (!session) {
            if (r.action === 'pause' && e.state === 'queued') e.state = 'paused'; else if (r.action === 'resume' && e.state === 'paused') e.state = 'queued'; else if (r.action === 'cancel') e.state = 'cancelled'; else fail('CONFLICT', '$.state', '此状态不能继续；不重放隔离创建');
            e.reason = '排队状态已保存；没有启动模型'; this.#save(e);
          } else {
            if (r.action === 'resume') { if (session.state !== 'paused') fail('CONFLICT', '$.state', '只能继续明确暂停的会话，未知请求必须先核对'); e.state = 'queued'; e.reason = '继续已排队，仍遵守共享预算/并发'; this.#save(e); }
            else {
              let payload: unknown = { action: r.action, sessionId: e.sessionId, expectedVersion: session.version };
              if (r.action === 'append') {
                if (!['paused', 'waiting', 'running'].includes(session.state)) fail('CONFLICT', '$.state', '只能追加尚未结束的任务；结束后重新冻结计划分配');
                await this.dependencies.validate(e.workspace!);
                const old = session.context!, { hash: _hash, ...base } = old; void _hash;
                const snapshot = { ...base, id: createStableId(), createdAt: new Date().toISOString(), options: { ...base.options, instruction: r.message } };
                const context = { ...snapshot, hash: snapshotDigest(snapshot) };
                if ((e.appendedContexts?.length ?? 0) >= 20) fail('LIMIT_EXCEEDED', '$.append', '已达到追加快照容量');
                (e.appendedContexts ??= []).push(context as NonNullable<Entry['appendedContexts']>[number]); this.#save(e);
                payload = { action: 'append', sessionId: e.sessionId, expectedVersion: session.version, message: r.message, contextId: context.id };
              }
              const result = await runtime!.execute(agentCommand(e.assignment.scope, payload), e.assignment.scope); if (!result.ok) fail('CONFLICT', '$.agent', result.error.issues?.[0]?.message ?? result.error.message);
              e.session = await runtime!.read(e.assignment.scope, e.sessionId); e.state = e.session!.state; e.reason = e.session!.reason; this.#save(e);
            }
          }
        }
      }
      return commandResultSchema.parse({ commandId: c.commandId, correlation: c.correlation, ok: true, value: await this.view(s) });
    } catch (error) { const err = toContractError(error); return commandResultSchema.parse({ commandId: c.commandId, correlation: c.correlation, ok: false, error: { ...err, message: (error instanceof Error ? error.message : err.message).slice(0, 1000) } }); }
    finally { if (operation) this.#operations.delete(operation); }
  }
  async records(scope: StorageScope) { await this.#load(scope.identityId); await this.#sync(); return [...this.#entries.values()].filter(e => JSON.stringify(e.assignment.scope) === JSON.stringify(scope)).flatMap(e => e.session?.calls ?? []); }
  async entriesForMerge(scope: StorageScope) { await this.#load(scope.identityId); await this.#sync(); return structuredClone([...this.#entries.values()].filter(e => JSON.stringify(e.assignment.scope) === JSON.stringify(scope))); }
  async windowClosed(scope: StorageScope, id: string) { const e = this.#entries.get(id); if (e?.assignment.scope.identityId === scope.identityId && e.closePolicy === 'stop') await this.execute({ ...agentCommand(scope, { action: 'read' }), name: 'orchestrator.execute', payload: { action: 'cancel', id } }, scope); }
  async close() { this.#closed = true; for (const e of this.#entries.values()) if (['queued', 'preparing', 'starting'].includes(e.state)) { e.state = 'cancelled'; e.reason = '应用退出已停止调度；已创建目录保留，不启动新请求'; this.#save(e); } for (const runtime of this.#runtimes.values()) await runtime.close(); await this.#sync(); }
  get busy() { return this.#ticking || [...this.#entries.values()].some(e => ['preparing', 'starting', 'running', 'queued', 'paused', 'waiting', 'unknown'].includes(e.state)); }
  usage(scope: StorageScope) { return aggregateUsage([...this.#entries.values()].filter(e => e.assignment.scope.identityId === scope.identityId).flatMap(e => e.session?.calls.flatMap(c => projectCall(c, c.model.endpointType)) ?? [])); }
}
