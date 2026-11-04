import { type DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { openDatabase } from '@everyonecode/storage/migrations';
import { jobEventSchema, protocolVersion, type JobEvent, fail } from '@everyonecode/contracts';
import { createStableId } from '@everyonecode/domain';
import type { StorageScope } from '@everyonecode/storage/protocol';
import { jobSchema, type Job, type JobSpec } from './protocol.js';
export const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export class JobStore {
  #db: DatabaseSync;
  #leaseToken: string | undefined;
  constructor(path: string) { this.#db = openDatabase(path).db; }
  close() { this.#db.close(); }
  acquireLease() {
    this.#db.exec('BEGIN IMMEDIATE');
    try {
      const lease = this.#db.prepare('SELECT pid FROM runtime_lease WHERE id=1').get();
      if (lease) {
        let alive = true; try { process.kill(Number(lease.pid), 0); } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ESRCH') alive = false; }
        if (alive) throw new Error('Another runtime owns this database; close that client before recovery');
      }
      const token = createStableId(); this.#db.prepare('INSERT INTO runtime_lease VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET pid=excluded.pid,token=excluded.token').run(process.pid, token);
      this.#db.exec('COMMIT'); this.#leaseToken = token;
    } catch (error) { this.#db.exec('ROLLBACK'); throw error; }
  }
  releaseLease() { if (this.#leaseToken) { this.#db.prepare('DELETE FROM runtime_lease WHERE id=1 AND token=?').run(this.#leaseToken); this.#leaseToken = undefined; } }
  get(scope: StorageScope, id: string): Job | undefined {
    const row = this.#db.prepare('SELECT json FROM runtime_jobs WHERE id=? AND identity=? AND scope=?').get(id, scope.identityId, scope.projectId ?? '');
    return row ? jobSchema.parse(JSON.parse(String(row.json))) : undefined;
  }
  list(scope?: StorageScope): Job[] {
    const rows = scope ? this.#db.prepare('SELECT json FROM runtime_jobs WHERE identity=? AND scope=? ORDER BY rowid DESC LIMIT 200').all(scope.identityId, scope.projectId ?? '') : this.#db.prepare('SELECT json FROM runtime_jobs').all();
    return rows.map(row => jobSchema.parse(JSON.parse(String(row.json))));
  }
  create(spec: JobSpec): Job {
    const row = this.#db.prepare('SELECT * FROM runtime_jobs WHERE id=?').get(spec.jobId);
    if (row) {
      if (row.fingerprint !== digest(spec)) fail('CONFLICT', '$.jobId', 'Job ID is already bound to another execution plan');
      return jobSchema.parse(JSON.parse(String(row.json)));
    }
    const now = new Date().toISOString();
    const job = jobSchema.parse({ spec, state: 'queued', recovery: 'none', attempt: 0, sequence: 0, createdAt: now, updatedAt: now, logsTruncated: false, steps: spec.steps.map(s => ({ id: s.id, state: 'queued', attempt: 0 })) });
    this.#db.prepare('INSERT INTO runtime_jobs VALUES(?,?,?,?,?)').run(spec.jobId, spec.scope.identityId, spec.scope.projectId!, digest(spec), JSON.stringify(job));
    return job;
  }
  append(job: Job, kind: JobEvent['kind'], payload: JobEvent['payload']): JobEvent {
    const previous = job.sequence;
    job.sequence++; job.updatedAt = new Date().toISOString();
    const event = jobEventSchema.parse({ protocolVersion, eventId: createStableId(), identityId: job.spec.scope.identityId, projectId: job.spec.scope.projectId, jobId: job.spec.jobId,
      ...(job.spec.taskId ? { taskId: job.spec.taskId } : {}), ...(job.spec.agentId ? { agentId: job.spec.agentId } : {}), correlation: job.spec.correlation, sequence: job.sequence,
      timestamp: job.updatedAt, phase: job.state, kind, payload, ...(kind === 'error' && job.error ? { error: job.error } : {}) });
    jobSchema.parse(job);
    this.#db.exec('BEGIN IMMEDIATE');
    try {
      // A stale runner must never overwrite a later state or start it twice.
      const changed = this.#db.prepare("UPDATE runtime_jobs SET json=? WHERE id=? AND json_extract(json,'$.sequence')=?").run(JSON.stringify(job), job.spec.jobId, previous);
      if (changed.changes !== 1) fail('CONFLICT', '$.sequence', 'Job state changed; reload before recovery');
      this.#db.prepare('INSERT INTO runtime_events VALUES(?,?,?)').run(job.spec.jobId, event.sequence, JSON.stringify(event)); this.#db.exec('COMMIT');
    } catch (error) { this.#db.exec('ROLLBACK'); job.sequence = previous; throw error; }
    return event;
  }
  events(scope: StorageScope, id: string, after = 0): JobEvent[] {
    if (!this.get(scope, id)) fail('CONFLICT', '$.jobId', 'Job is unavailable in the selected scope');
    return this.#db.prepare('SELECT json FROM runtime_events WHERE job_id=? AND sequence>? ORDER BY sequence LIMIT 500').all(id, after).map(row => jobEventSchema.parse(JSON.parse(String(row.json))));
  }
  grant(jobId: string, planDigest: string, expiresAt: string): string {
    const id = createStableId(); this.#db.prepare('INSERT INTO runtime_grants VALUES(?,?,?,?)').run(id, jobId, planDigest, expiresAt); return id;
  }
  authorized(id: string, jobId: string, planDigest: string): boolean {
    return Boolean(this.#db.prepare('SELECT id FROM runtime_grants WHERE id=? AND job_id=? AND digest=? AND expires_at>?').get(id, jobId, planDigest, new Date().toISOString()));
  }
}
