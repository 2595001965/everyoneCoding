import { LocalStore } from '@everyonecode/storage';
import { toContractError, fail, type JobEvent } from '@everyonecode/contracts';
import type { StorageScope } from '@everyonecode/storage/protocol';
import { prepare, type ExecutionPolicy } from './policy.js';
import { controlledProcess } from './process.js';
import { redactLog } from './redact.js';
import { JobStore } from './store.js';
import { jobSpecSchema, type Job, type JobPlan } from './protocol.js';
export * from './protocol.js';
export type { ExecutionPolicy } from './policy.js';
type Active = { job: Job; promise: Promise<void>; control?: ReturnType<typeof controlledProcess>; cause?: 'cancel' | 'timeout' | 'shutdown' };
export class JobRunner {
  readonly store: JobStore;
  #local: LocalStore;
  #active = new Map<string, Active>();
  #listeners = new Map<string, { scope: StorageScope; callback: (event: JobEvent) => void }>();
  #closing = false;
  constructor(readonly databasePath: string, readonly policy: ExecutionPolicy) {
    // Reuse storage migration, identity/project validation and its actual durable database.
    this.#local = new LocalStore(databasePath);
    let store: JobStore | undefined;
    try {
      store = new JobStore(databasePath); store.acquireLease(); this.store = store;
      for (const job of this.store.list()) if (job.state === 'running' || job.state === 'queued') {
        const step = job.steps.find(s => s.state === 'running'); const spec = job.spec.steps.find(s => s.id === step?.id);
        job.state = 'waiting'; job.recovery = !step || spec?.recovery === 'safe_retry' ? 'retryable' : spec?.recovery === 'remote_unknown' ? 'remote_unknown' : 'local_recovery';
        job.resumeAfter = new Date(Date.now() + 5000).toISOString();
        if (step) { step.state = 'waiting'; step.reason = 'Previous runtime stopped before recording a verified result'; }
        this.#emit(job, 'state', { recovery: job.recovery, message: 'Recovery requires explicit review and fresh execution authorization; completed steps will not repeat' });
      }
    } catch (error) { store?.releaseLease(); store?.close(); this.#local.close(); throw error; }
  }
  #scope(scope: StorageScope) { this.#local.revision(scope); if (!scope.projectId) fail('CONFLICT', '$.scope', 'Select a project before executing jobs'); }
  #spec(input: unknown) {
    const spec = jobSpecSchema.parse(input); this.#scope(spec.scope);
    for (const [kind, id] of [['task', spec.taskId], ['agent', spec.agentId]] as const) if (id && !this.#local.get(spec.scope, { kind, stableId: id })) fail('CONFLICT', '$.' + kind + 'Id', 'Referenced task/agent is unavailable in this project');
    return spec;
  }
  prepare(input: unknown): JobPlan { const spec = this.#spec(input); return prepare(spec, this.policy); }
  // Only a trusted host action, after showing the exact plan to the user, may mint a grant.
  authorize(input: unknown, expectedDigest: string, lifetimeMs = 600000): string {
    const plan = this.prepare(input); if (plan.digest !== expectedDigest) fail('CONFLICT', '$.digest', 'Command or canonical path changed; review the new plan before authorizing');
    if (!Number.isInteger(lifetimeMs) || lifetimeMs < 1 || lifetimeMs > 3600000) fail('INVALID_VALUE', '$.lifetime', 'Invalid authorization lifetime');
    return this.store.grant(plan.spec.jobId, plan.digest, new Date(Date.now() + lifetimeMs).toISOString());
  }
  submit(input: unknown, grant: string, resume = false): Job {
    if (this.#closing) fail('CONFLICT', '$', 'Runtime is shutting down; reopen it before submitting');
    const spec = this.#spec(input); const plan = this.prepare(spec);
    if (!this.store.authorized(grant, spec.jobId, plan.digest)) fail('CONFLICT', '$.authorization', 'Execution is not authorized for this exact plan or authorization expired');
    const current = this.store.get(spec.scope, spec.jobId);
    if (this.#active.has(spec.jobId) || current && !resume) {
      // Immutable ID binding is checked even for repeated submissions/listeners.
      return this.store.create(spec);
    }
    if (resume && (!current || current.state !== 'waiting' || current.recovery !== 'retryable')) fail('CONFLICT', '$.recovery', 'Local recovery and unknown remote results require inspection; automatic retry is forbidden');
    if (current?.resumeAfter && Date.parse(current.resumeAfter) > Date.now()) fail('CONFLICT', '$.recovery', 'Wait for the previous process containment heartbeat to expire before resuming');
    if (this.#active.size >= 4) fail('LIMIT_EXCEEDED', '$', 'Four jobs are already active; wait or cancel a job');
    const job = this.store.create(spec); const active: Active = { job, promise: Promise.resolve() };
    this.#active.set(spec.jobId, active);
    active.promise = Promise.resolve().then(() => this.#execute(active, grant));
    // Background failure is persisted; consumers obtain status/events rather than an unhandled rejection.
    active.promise = active.promise.catch(error => {
      active.control?.stop(); job.state = 'waiting'; job.recovery = 'local_recovery'; job.error = toContractError(error);
      try { this.#emit(job, 'error', { message: 'Runtime failed; preserve logs and inspect saved state before recovery' }); } catch { /* durable storage unavailable; never retry a process */ }
    }).finally(() => this.#active.delete(spec.jobId));
    return job;
  }
  #emit(job: Job, kind: JobEvent['kind'], payload: JobEvent['payload']) {
    const event = this.store.append(job, kind, payload);
    for (const listener of this.#listeners.values()) if (listener.scope.identityId === event.identityId && listener.scope.projectId === event.projectId) {
      try { listener.callback(event); } catch { /* a broken subscriber cannot change execution */ }
    }
  }
  async #execute(active: Active, grant: string) {
    const job = active.job;
    if (active.cause) { job.state = 'cancelled'; this.#emit(job, 'state', { reason: active.cause }); return; }
    job.attempt++; job.state = 'running'; job.recovery = 'none'; delete job.resumeAfter; delete job.error;
    this.#emit(job, 'state', { attempt: job.attempt });
    for (const [index, spec] of job.spec.steps.entries()) {
      const step = job.steps[index]!; if (step.state === 'completed') continue;
      if (active.cause) break;
      const plan = this.prepare(job.spec);
      if (!this.store.authorized(grant, job.spec.jobId, plan.digest)) fail('CONFLICT', '$.authorization', 'Execution authorization expired or plan changed; review before resuming');
      step.state = 'running'; step.attempt++; step.startedAt = new Date().toISOString(); delete step.finishedAt; delete step.exitCode; delete step.reason;
      this.#emit(job, 'state', { stepId: step.id, message: 'Execution intent durably recorded before process launch' });
      let logChars = 0; const carry = { stdout: '', stderr: '' }; const dropping = { stdout: false, stderr: false };
      const flush = (stream: 'stdout' | 'stderr', final = false) => {
        while (carry[stream].includes('\n') || carry[stream].length > 262144 || final && carry[stream]) {
          const newline = carry[stream].indexOf('\n');
          // Redact a complete logical line before splitting transport records. Otherwise a URL/token
          // crossing the 8192-character record boundary can leak its unrecognized suffix.
          if (carry[stream].length > 262144 && (newline < 0 || newline > 262144)) {
            if (newline < 0) dropping[stream] = true;
            carry[stream] = newline < 0 ? '' : carry[stream].slice(newline + 1);
            if (!job.logsTruncated) { job.logsTruncated = true; this.#emit(job, 'progress', { stepId: step.id, message: 'Oversized log line drained without storing it; output is incomplete' }); }
            continue;
          }
          const count = newline >= 0 ? newline + 1 : carry[stream].length;
          const text = redactLog(carry[stream].slice(0, count)); carry[stream] = carry[stream].slice(count);
          for (let offset = 0; offset < text.length; offset += 8192) {
            if (logChars < 262144) { const bounded = text.slice(offset, offset + Math.min(8192, 262144 - logChars)); logChars += bounded.length; this.#emit(job, 'log', { stepId: step.id, stream, text: bounded }); }
            else if (!job.logsTruncated) { job.logsTruncated = true; this.#emit(job, 'progress', { stepId: step.id, message: 'Log limit reached; remaining output drained without storing it' }); }
          }
        }
      };
      const started = performance.now();
      active.control = controlledProcess(plan.commands[index]!, { log: (stream, text) => {
        if (dropping[stream]) { const newline = text.indexOf('\n'); if (newline < 0) return; dropping[stream] = false; text = text.slice(newline + 1); }
        carry[stream] += text; flush(stream);
      }, resultPending: observedExitCode => {
        this.#emit(job, 'progress', { stepId: step.id, observedExitCode, verification: 'awaiting_helper_exit', message: 'Target reported exit; containment result is not verified yet' });
      }, resource: (pid, cpuMs, rssBytes) => {
        const resources = { sampledAt: new Date().toISOString(), pid, cpuMs, rssBytes, scope: 'root_process' as const }; step.resources = resources; this.#emit(job, 'progress', { stepId: step.id, resources });
      } });
      let result; try { result = await active.control.done; } finally { delete active.control; }
      if (result.timedOut) Object.assign(active, { cause: 'timeout' });
      if (result.transportTruncated) { job.logsTruncated = true; this.#emit(job, 'progress', { stepId: step.id, message: 'Supervisor log transport limit reached; excess output drained without persisting it' }); }
      if (result.hostDiagnostic) this.#emit(job, 'progress', { verification: 'host_exit_diagnostic', ...result.hostDiagnostic, meaning: 'Helper OS exit is diagnostic only; target success still requires matching target-result and helper exit codes' });
      flush('stdout', true); flush('stderr', true);
      step.finishedAt = new Date().toISOString(); step.elapsedMs = Math.round(performance.now() - started);
      if (result.exitCode !== undefined) step.exitCode = result.exitCode;
      if (active.cause || result.reason || result.exitCode !== 0) {
        step.state = active.cause === 'cancel' ? 'cancelled' : 'failed';
        step.reason = active.cause === 'timeout' ? 'Process exceeded the step timeout; contained process tree terminated' : active.cause ? 'Process cancelled; contained process tree terminated' : result.reason ?? 'Process exited with a nonzero exit code';
        job.state = active.cause === 'cancel' ? 'cancelled' : 'failed';
        // A verified nonzero exit may still have external side effects. Never infer "nothing happened".
        job.recovery = spec.recovery === 'remote_unknown' ? 'remote_unknown' : spec.recovery === 'manual' ? 'local_recovery' : 'retryable';
        if (active.cause === 'shutdown') { job.state = 'waiting'; step.state = 'waiting'; }
        job.error = { code: active.cause === 'cancel' ? 'CANCELLED' : 'UNAVAILABLE', message: step.reason, retryable: job.recovery === 'retryable' };
        this.#emit(job, 'error', { stepId: step.id, ...(step.exitCode !== undefined ? { exitCode: step.exitCode } : {}), elapsedMs: step.elapsedMs, recovery: job.recovery }); return;
      }
      step.state = 'completed'; this.#emit(job, 'result', { stepId: step.id, exitCode: 0, elapsedMs: step.elapsedMs });
    }
    job.state = active.cause ? 'cancelled' : 'completed'; this.#emit(job, 'state', { message: active.cause ? 'Remaining steps cancelled' : 'All steps completed with verified exit codes' });
  }
  list(scope: StorageScope) { this.#scope(scope); return this.store.list(scope); }
  events(scope: StorageScope, jobId: string, after = 0) { this.#scope(scope); return this.store.events(scope, jobId, after); }
  subscribe(key: string, scope: StorageScope, callback: (event: JobEvent) => void): () => void {
    this.#scope(scope); if (!this.#listeners.has(key)) this.#listeners.set(key, { scope, callback });
    const listener = this.#listeners.get(key); return () => { if (this.#listeners.get(key) === listener) this.#listeners.delete(key); };
  }
  cancel(scope: StorageScope, id: string) {
    this.#scope(scope); const job = this.store.get(scope, id); if (!job) fail('CONFLICT', '$.jobId', 'Job is unavailable in this scope');
    const active = this.#active.get(id); if (active) { active.cause = 'cancel'; active.control?.stop(); }
    else if (job.state === 'queued' || job.state === 'waiting') { job.state = 'cancelled'; this.#emit(job, 'state', { reason: 'User cancelled pending recovery; no process launched' }); }
    return this.store.get(scope, id)!;
  }
  async settled(id: string) { await this.#active.get(id)?.promise; }
  settling(id: string) { return this.#active.get(id)?.control?.hasTargetResult() ?? false; }
  async close() {
    if (this.#closing) return; this.#closing = true;
    for (const active of this.#active.values()) { active.cause = 'shutdown'; active.control?.stop(); }
    await Promise.all([...this.#active.values()].map(active => active.promise));
    this.#listeners.clear(); this.store.releaseLease(); this.store.close(); this.#local.close();
  }
}
