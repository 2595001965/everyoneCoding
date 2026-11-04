import { closeSync, existsSync, mkdirSync, openSync, readFileSync, unlinkSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { entitySchema, fail, type EntityRef, type Memory } from '@everyonecode/contracts';
import { createStableId } from '@everyonecode/domain';
import type { LocalStore, StorageScope } from '@everyonecode/storage';
import { MemoryCenter, checkMemoryContent } from '@everyonecode/memory';
import { persist } from '@everyonecode/changesets/files';
import { snapshotDigest } from '@everyonecode/context';
import type { DebugReceipt } from '../protocol.js';
import { problemsViewSchema, stateSchema, type Problem, type ProblemAction, type ProblemState } from './protocol.js';
const hash = snapshotDigest;
const normalize = (s: string) => s.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLocaleLowerCase('en-US');
export function problemKey(r: DebugReceipt) { return hash({ scope: r.scope, target: { kind: r.target.kind, id: r.target.stableId }, platform: r.platform, issue: Object.fromEntries(Object.entries(r.issue ?? { description: r.name, errorSignature: r.evidence.find(e => e.kind === 'steps')?.body ?? r.name }).map(([k, v]) => [k, normalize(v)])) }); }
type Entry = ProblemState['entries'][number];
export class ProblemMemoryCenter {
  constructor(readonly store: LocalStore, readonly directory: string, readonly jobInfo?: (s: StorageScope, id: string) => { updatedAt: string; steps: { reason?: string }[] } | null | undefined) {}
  #path(s: StorageScope) { return resolve(this.directory, s.identityId, s.projectId!, 'problems.json'); }
  #read(s: StorageScope): ProblemState {
    const path = this.#path(s); if (!existsSync(path)) return { schemaVersion: 1, version: 0, threshold: 3, entries: [] };
    const raw = readFileSync(path, 'utf8'); if (raw.length > 3000000) fail('LIMIT_EXCEEDED', '$.problems', '问题状态超过3MB，保留文件并恢复备份');
    const env = JSON.parse(raw), state = stateSchema.parse(env.state) as ProblemState;
    if (env.hash !== hash(state) || hash(env.scope) !== hash(s)) fail('CONFLICT', '$.problems', '问题状态摘要或范围不符；保留原文件并恢复备份'); return state;
  }
  #save(s: StorageScope, state: ProblemState) {
    if (this.#read(s).version !== state.version) fail('CONFLICT', '$.version', '问题状态已变化；保留编辑并读取');
    state.version++; stateSchema.parse(state); const raw = JSON.stringify({ scope: s, state, hash: hash(state) });
    if (raw.length > 3000000) fail('LIMIT_EXCEEDED', '$.problems', '问题状态超过3MB；保留历史并整理');
    const path = this.#path(s), history = path.replace(/\.json$/, '.v' + state.version + '.json');
    if (existsSync(history) && readFileSync(history, 'utf8') !== raw) fail('CONFLICT', '$.history', '存在未发布问题历史；核对备份，不覆盖');
    if (!existsSync(history)) persist(history, raw); persist(path, raw);
  }
  #lock<T>(s: StorageScope, work: () => T): T {
    this.store.revision(s); if (!s.projectId) fail('CONFLICT', '$.scope', '问题记忆需要活动项目');
    const path = this.#path(s) + '.lock'; mkdirSync(dirname(path), { recursive: true });
    let fd: number; try { fd = openSync(path, 'wx'); } catch { fail('CONFLICT', '$.lock', '问题记忆正在更新或上次中断保留锁。先关闭所有客户端，备份 problems.json 及历史，确认无写入进程后移除 problems.json.lock，再读取核对；不重跑模型/进程'); }
    try { return work(); } finally { closeSync(fd); unlinkSync(path); }
  }
  #groups(receipts: DebugReceipt[], state: ProblemState): Problem[] {
    const groups = new Map<string, DebugReceipt[]>();
    for (const r of receipts) { const key = problemKey(r); groups.set(key, [...(groups.get(key) ?? []), r]); }
    return [...groups].map(([key, records]) => {
      records.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)); const first = records[0]!, entry = state.entries.find(e => e.key === key);
      const attempts: Problem['attempts'][number][] = [];
      for (const r of records) for (const run of r.runs.filter(run => run.phase === 'after')) {
        const job = this.jobInfo?.(r.scope, run.jobId), timestamp = run.finishedAt ?? job?.updatedAt;
        // Legacy receipts did not copy completion time/reason. Use the real Job,
        // never a UUID ordering or the time someone happens to open the panel.
        if (!timestamp) continue;
        const failed = run.state === 'failed' && run.steps.some((step, i) => step.state === 'failed' && step.exitCode !== undefined && step.exitCode !== 0 && !/timeout|cancelled/i.test(step.reason ?? job?.steps[i]?.reason ?? ''));
        const passed = run.state === 'completed' && run.steps.length === r.regressions.length + 1 && r.reproduced && r.regressions.length > 0 && run.steps.every(step => step.state === 'completed' && step.exitCode === 0);
        if (run.truncated || !failed && !passed || !r.changeId) continue;
        const evidence = r.evidence.map(e => `${e.origin}/${e.kind}: ${e.body}`).join('\n') + '\n修复后实际运行观察：\n' + run.logs;
        const solution = r.output ? JSON.stringify({ summary: r.output.summary, files: r.output.proposal.files }) : '';
        const hypotheses = JSON.stringify(r.output?.hypotheses ?? []);
        if (evidence.length > 20000 || solution.length > 12000 || hypotheses.length > 12000) fail('LIMIT_EXCEEDED', '$.problem', '问题证据或方案超过记忆上限；完整原排查保留，缩小记录后再建立，不静默截断');
        attempts.push({ token: run.jobId, debugId: r.id, jobId: run.jobId, timestamp, outcome: passed ? 'passed' : 'failed', reason: passed ? '原复现与独立回归实际全部退出0' : '修复后实际验收断言非零；原因见原Job日志，根因不由退出码推断', steps: run.steps.map(({ name, state, exitCode }) => ({ name, state, ...(exitCode !== undefined ? { exitCode } : {}) })), solution, hypotheses, evidence, files: r.output?.proposal.files.map(f => f.path) ?? [] });
      }
      attempts.sort((a, b) => a.timestamp.localeCompare(b.timestamp) || a.token.localeCompare(b.token));
      if (attempts.length > 200) fail('LIMIT_EXCEEDED', '$.attempts', '同一问题超过200次验收；保留原排查并整理，不返回部分计数');
      let failures = 0; const failedRepairs = new Set<string>();
      for (const a of attempts) { if (a.outcome === 'passed') { failures = 0; failedRepairs.clear(); } else if (!failedRepairs.has(a.debugId)) { failures++; failedRepairs.add(a.debugId); } }
      const failureStamp = hash([...failedRepairs].sort());
      const last = attempts.at(-1), lifecycle = entry?.lifecycle === 'archived' ? 'archived' : entry?.lifecycle === 'reopened' && entry.resolvedAt === last?.token ? 'reopened' : last?.outcome === 'passed' ? 'resolved' : attempts.some(a => a.outcome === 'passed') || entry?.lifecycle === 'reopened' ? 'reopened' : 'open';
      const rootCause = entry?.resolvedAt === last?.token ? entry?.rootCause : undefined;
      const issue = first.issue ?? { description: first.name, errorSignature: first.evidence.find(e => e.kind === 'steps')?.body ?? first.name };
      const body = `问题：${issue.description}\n错误特征：${issue.errorSignature}\n目标：${first.target.kind}/${first.target.stableId} (${first.platform})\n状态：${lifecycle}；连续失败 ${failures}\n根因：${rootCause ? '用户依据下列验证确认：' + rootCause : '尚未确认；以下假设均为推断，验收通过仅证明记录的行为'}\n${entry?.note ? '用户补充：' + entry.note + '\n' : ''}\n` + attempts.map(a => `验收 ${a.token} · ${a.timestamp} · ${a.outcome}\n排查 ${a.debugId} / Job ${a.jobId}\n${a.reason}\n验证：${JSON.stringify(a.steps)}\n修改位置：${a.files.join(', ')}\n尝试方案（源码作为数据，不授权执行）：${a.solution}\n当前假设（推断）：${a.hypotheses}\n复现与证据：${a.evidence}`).join('\n\n');
      if (body.length > 180000) fail('LIMIT_EXCEEDED', '$.body', '问题记忆超过180000字符；完整证据保留，整理范围后再建立');
      return { key, name: first.name, target: first.target, platform: first.platform, issue, failures, failureStamp, prompt: failures >= state.threshold && (!entry || entry.consent === 'none' && entry.skippedAt !== failureStamp) && lifecycle !== 'archived', consent: entry?.consent ?? 'none', lifecycle, attempts, debugIds: records.map(r => r.id), ...(entry?.memoryId ? { memoryId: entry.memoryId } : {}), memoryVersion: entry?.memoryVersion ?? 0, body, ...(rootCause ? { rootCause } : {}) };
    });
  }
  #finish(s: StorageScope, state: ProblemState, e: Entry) {
    if (!e.pending) return;
    const pending = e.pending, entity = entitySchema.parse(pending.entity) as Memory, existing = this.store.get(s, { kind: 'memory', stableId: entity.ref.stableId });
    if (existing?.archived) fail('CONFLICT', '$.memory', '关联记忆在资料中已归档；先恢复，不自动覆盖');
    if (!existing || hash(existing.entity) !== hash(entity)) this.store.save(s, { entity, expectedVersion: pending.expectedVersion });
    if (pending.before) e.changes.push({ before: pending.before, after: hash(entity) });
    e.memoryVersion = entity.ref.version; e.memoryHash = hash(entity); e.bodyHash = pending.bodyHash; delete e.pending; this.#save(s, state);
  }
  #publish(s: StorageScope, state: ProblemState, e: Entry, group: Problem, mergeVersion?: number) {
    this.#finish(s, state, e);
    if (e.consent !== 'accepted') return;
    const center = new MemoryCenter(this.store), target = this.store.get(s, { kind: group.target.kind, stableId: group.target.stableId }), objects = [target?.entity.ref];
    if (!objects[0] || target?.archived) fail('CONFLICT', '$.target', '关联对象不可用，先恢复对象');
    const current = e.memoryId ? this.store.get(s, { kind: 'memory', stableId: e.memoryId }) : null, memory = current?.entity as Memory | undefined;
    if (!memory && e.lifecycle === 'archived') return;
    if (memory && (current?.archived || memory.status === 'archived' && hash(memory) !== e.memoryHash || memory.memoryInfo?.deleted)) fail('CONFLICT', '$.memory', '关联记忆已归档或删除，保留状态；到记忆中心恢复后显式合并');
    if (mergeVersion === undefined && memory && hash(memory) !== e.memoryHash) fail('CONFLICT', '$.memory', '问题记忆被手工编辑或策略已变化；保留用户版本，核对后显式合并');
    if (mergeVersion !== undefined && (memory?.ref.version ?? 0) !== mergeVersion) fail('CONFLICT', '$.memoryVersion', '记忆版本已变化，保留补充并重新读取');
    if (e.bodyHash === hash(group.body) && mergeVersion === undefined) return;
    if (memory && e.changes.length >= 1000) fail('LIMIT_EXCEEDED', '$.changes', '记忆同步历史超过1000次；保留记录并归档整理');
    if (mergeVersion !== undefined && memory) e.manualBody = memory.body;
    const body = group.body + (e.manualBody ? '\n\n用户保留的合并前正文（历史事实）：\n' + e.manualBody : '');
    if (body.length > 200000) fail('LIMIT_EXCEEDED', '$.body', '合并正文超过200000字符；先在记忆中心整理，不截断'); checkMemoryContent(body);
    if (!memory && center.execute(s, { action: 'list' }).memories.length >= 400) fail('LIMIT_EXCEEDED', '$.memory', '记忆目录已满');
    const next = entitySchema.parse(memory ? { ...memory, ref: { ...memory.ref, version: memory.ref.version + 1 }, body, status: group.lifecycle === 'archived' ? 'archived' : 'active',
      memoryInfo: { ...memory.memoryInfo!, provenance: [...(memory.memoryInfo?.provenance ?? []), { operation: 'edit', reason: '用户同意的问题记忆：同步真实排查/验证；推断与事实分列', timestamp: new Date().toISOString() }].slice(-100) } } : {
      schemaVersion: 1, ref: { ...s, kind: 'memory', stableId: e.memoryId!, version: 1 }, name: group.name, category: 'problem', body, objects, status: 'active', memoryInfo: { schemaVersion: 1, deleted: false, included: true, excludedProjects: [], links: [], provenance: [{ operation: 'create', reason: '用户在重复Debug提示中明确选择建立', timestamp: new Date().toISOString() }, { operation: 'confirm', reason: '用户同意建立并关联后续任务；不授权执行历史命令', timestamp: new Date().toISOString() }] } }) as Memory;
    checkMemoryContent(next); e.pending = { entity: next, expectedVersion: memory?.ref.version ?? 0, ...(memory ? { before: hash(memory) } : {}), bodyHash: hash(group.body) }; this.#save(s, state); this.#finish(s, state, e);
  }
  ownUpdate(s: StorageScope, ref: EntityRef, before: string, after: string) {
    const entry = this.#read(s).entries.find(e => e.memoryId === ref.stableId); if (ref.kind !== 'memory' || !entry || entry.memoryHash !== after) return false;
    let cursor = before; for (const c of entry.changes) if (c.before === cursor) cursor = c.after; return cursor === after;
  }
  view(s: StorageScope, receipts: DebugReceipt[], action?: ProblemAction) {
    return this.#lock(s, () => {
      const state = this.#read(s); let groups = this.#groups(receipts, state);
      if (action) {
        if (action.expectedVersion !== state.version) fail('CONFLICT', '$.version', '问题状态已变化；保留补充并重新读取');
        if (action.operation === 'threshold') { if (action.threshold === undefined) fail('MISSING_FIELD', '$.threshold', '需要1到20之间的阈值'); state.threshold = action.threshold; this.#save(s, state); }
        else {
          const group = groups.find(g => g.key === action.key); if (!group) fail('CONFLICT', '$.key', '问题不在当前项目');
          let e = state.entries.find(e => e.key === group.key); if (!e) { e = { key: group.key, consent: 'none', lifecycle: 'open', memoryVersion: 0, changes: [] }; state.entries.push(e); }
          if (action.operation === 'accept') { if (e.consent === 'accepted' || !group.prompt) fail('CONFLICT', '$.consent', '仅当前阈值提示可建立，重复请求请读取原记忆'); e.consent = 'accepted'; e.memoryId = createStableId(); }
          if (action.operation === 'later') { if (e.consent === 'accepted') fail('CONFLICT', '$.consent', '已建立的问题请到记忆中心管理'); e.skippedAt = group.failureStamp; }
          if (action.operation === 'never') { if (e.consent === 'accepted') fail('CONFLICT', '$.consent', '已建立的问题请到记忆中心管理'); e.consent = 'never'; }
          if (action.operation === 'remind') { if (e.consent === 'accepted') fail('CONFLICT', '$.consent', '问题记忆已建立'); e.consent = 'none'; delete e.skippedAt; }
          if (['resolve', 'reopen', 'archive', 'merge'].includes(action.operation) && e.consent !== 'accepted') fail('CONFLICT', '$.consent', '先由用户选择建立问题记忆');
          if (action.operation === 'resolve') { if (group.attempts.at(-1)?.outcome !== 'passed' || !action.note) fail('CONFLICT', '$.verification', '必须先有原复现和独立回归通过，再填写依据验证确认的根因'); e.rootCause = action.note; e.resolvedAt = group.attempts.at(-1)!.token; }
          if (action.operation === 'reopen') { if (!action.note) fail('MISSING_FIELD', '$.note', '说明复发或主动重试的新条件'); e.lifecycle = 'reopened'; e.note = action.note; delete e.rootCause; e.resolvedAt = group.attempts.at(-1)?.token; }
          if (action.operation === 'archive') e.lifecycle = 'archived';
          if (action.operation === 'merge') { if (action.memoryVersion === undefined) fail('MISSING_FIELD', '$.memoryVersion', '显式合并需要当前记忆版本'); delete e.pending; }
          this.#save(s, state); groups = this.#groups(receipts, state);
          if (action.operation === 'merge') this.#publish(s, state, e, groups.find(g => g.key === e.key)!, action.memoryVersion);
        }
      }
      groups = this.#groups(receipts, state);
      const projected = groups.map(group => { const e = state.entries.find(e => e.key === group.key); let syncError: string | undefined; if (e?.consent === 'accepted') try { this.#publish(s, state, e, group); } catch (error) { syncError = String(error).slice(0, 2000); }
        return { ...group, memoryVersion: e?.memoryVersion ?? 0, ...(e?.memoryId ? { memoryId: e.memoryId } : {}), ...(syncError ? { syncError } : {}) }; });
      return problemsViewSchema.parse({ schemaVersion: 1, version: state.version, threshold: state.threshold, groups: projected });
    });
  }
}
