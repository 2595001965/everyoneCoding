import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync, readFileSync, readdirSync, renameSync, lstatSync, realpathSync, openSync, closeSync, unlinkSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { stableIdSchema } from '@everyonecode/contracts';
import { buildStatusSchema, snapshotSchema, type BuildParams, type BuildSnapshot, type BuildState, type BuildStatus } from '@everyonecode/remote-build/protocol';
export interface BuildSnapshotLike { files: BuildSnapshot['files'] }
export interface RunnerRecord { status: BuildStatus; log: string; digest: string }
export function atomicJson(path: string, value: unknown) {
  const temp = path + '.tmp'; writeFileSync(temp, JSON.stringify(value) + '\n', { mode: 0o600 }); renameSync(temp, path);
}
export function inside(root: string, path: string) { const base = resolve(root); const target = resolve(path); if (target !== base && !target.startsWith(base + sep)) throw new Error('PATH_OUTSIDE_WORKSPACE'); return target; }
export function noLinks(root: string, path: string) {
  const target = inside(root, path); let current = target;
  for (;;) { const info = lstatSync(current); if (info.isSymbolicLink()) throw new Error('UNSAFE_LINK'); if (current === resolve(root)) break; current = dirname(current); }
  inside(realpathSync(root), realpathSync(target)); return target;
}
export class BuildStore {
  readonly #root: string; readonly #jobs = new Map<string, RunnerRecord>(); readonly #lock: string;
  constructor(root: string) {
    this.#root = resolve(root); mkdirSync(this.#root, { recursive: true }); noLinks(this.#root, this.#root); this.#lock = join(this.#root, '.runner-lock');
    try { const fd = openSync(this.#lock, 'wx', 0o600); writeFileSync(fd, String(process.pid)); closeSync(fd); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      const pid = Number(readFileSync(this.#lock, 'utf8')); if (!Number.isSafeInteger(pid) || pid < 1) throw new Error('RUNNER_LOCK_REQUIRES_INSPECTION');
      try { process.kill(pid, 0); throw new Error('RUNNER_ALREADY_ACTIVE'); } catch (probe) { if ((probe as NodeJS.ErrnoException).code !== 'ESRCH') throw probe; }
      unlinkSync(this.#lock); const fd = openSync(this.#lock, 'wx', 0o600); writeFileSync(fd, String(process.pid)); closeSync(fd);
    }
    try { this.#restore(); } catch (error) { this.close(); throw error; }
  }
  close() { try { if (readFileSync(this.#lock, 'utf8') === String(process.pid)) unlinkSync(this.#lock); } catch { /* already released */ } }
  #restore() {
    for (const file of readdirSync(this.#root).filter(n => /^[0-9a-f-]{36}\.json$/i.test(n))) {
      // Corrupt dedupe rows stop startup instead of silently permitting a second build.
      const raw = JSON.parse(readFileSync(noLinks(this.#root, join(this.#root, file)), 'utf8'));
      const status = buildStatusSchema.parse(raw.status ?? raw); stableIdSchema.parse(file.slice(0, -5));
      if (status.clientJobId !== file.slice(0, -5)) throw new Error('CORRUPT_BUILD_RECORD');
      const record: RunnerRecord = { status, log: typeof raw.log === 'string' ? raw.log : '', digest: typeof raw.digest === 'string' ? raw.digest : 'legacy-unknown' };
      try { const log = JSON.parse(readFileSync(join(this.#root, status.clientJobId + '.log.json'), 'utf8')); if (typeof log === 'string') record.log = log; } catch { /* legacy log may be absent */ }
      if (['queued', 'running'].includes(status.state)) record.status = { ...status, state: 'unknown', updatedAt: new Date().toISOString(), error: { code: 'RESULT_UNKNOWN', message: 'Runner restarted during execution; inspect retained workspace and processes. This job will never be submitted again automatically.', retryable: false } };
      this.#jobs.set(status.clientJobId, record); this.#persist(status.clientJobId);
    }
  }
  #persist(id: string) {
    const record = this.#jobs.get(id); if (!record) return;
    try { atomicJson(join(this.#root, id + '.json'), record); }
    catch {
      record.status = { ...record.status, state: 'unknown', error: { code: 'PERSISTENCE_FAILED', message: 'Runner could not durably save state. Stop submitting builds, preserve existing records and repair storage before recovery.', retryable: false } };
      throw new Error('PERSISTENCE_FAILED: inspect Runner storage before any retry');
    }
  }
  get(id: string) { stableIdSchema.parse(id); return this.#jobs.get(id); }
  list() { return [...this.#jobs.values()]; }
  create(params: BuildParams, digest: string, runnerJobId: string): RunnerRecord {
    const now = new Date().toISOString(); const status: BuildStatus = { schemaVersion: 1, clientJobId: params.clientJobId, runnerJobId, state: 'queued', attempt: 1, createdAt: now, updatedAt: now, artifacts: [], logBytes: 0, logTruncated: false };
    const record = { status, log: '', digest }; this.#jobs.set(params.clientJobId, record); this.#persist(params.clientJobId); return record;
  }
  transition(id: string, state: BuildState, patch?: Partial<BuildStatus>) {
    const record = this.#jobs.get(id); if (!record) return undefined;
    record.status = buildStatusSchema.parse({ ...record.status, ...patch, state, updatedAt: new Date().toISOString() }); this.#persist(id); return record;
  }
  appendLog(id: string, text: string) {
    const record = this.#jobs.get(id); if (!record) return;
    const room = Math.max(0, 1048576 - record.log.length); record.log += text.slice(0, room);
    record.status = { ...record.status, logBytes: record.log.length, logTruncated: record.status.logTruncated || text.length > room }; this.#persist(id);
  }
  finishLog(id: string) { this.#persist(id); }
  snapshotDir(id: string) { stableIdSchema.parse(id); return join(this.#root, 'snapshots', id); }
  artifactsDir(id: string) { stableIdSchema.parse(id); return join(this.#root, 'artifacts', id); }
  static writeSnapshot(dir: string, input: BuildSnapshot) {
    const snapshot = snapshotSchema.parse(input); mkdirSync(dirname(dir), { recursive: true }); noLinks(dirname(dir), dirname(dir)); mkdirSync(dir, { recursive: false });
    for (const file of snapshot.files) {
      const target = inside(dir, resolve(dir, file.path)); mkdirSync(dirname(target), { recursive: true }); noLinks(dir, dirname(target));
      writeFileSync(target, file.encoding === 'base64' ? Buffer.from(file.content, 'base64') : file.content, { flag: 'wx', mode: 0o600 });
    }
  }
  static sha256(path: string) { return createHash('sha256').update(readFileSync(path)).digest('hex'); }
}
