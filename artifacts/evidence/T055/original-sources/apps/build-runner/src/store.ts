import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import type { BuildParams, BuildSnapshot, BuildState, BuildStatus } from '@everyonecode/remote-build/protocol';

export interface BuildSnapshotLike { files: { path: string; encoding: 'utf8' | 'base64'; content: string }[] }
export interface RunnerRecord { status: BuildStatus; log: string; token?: string }
export class BuildStore {
  readonly #root: string; readonly #jobs = new Map<string, RunnerRecord>();
  constructor(root: string) { this.#root = resolve(root); mkdirSync(this.#root, { recursive: true }); this.#restore(); }
  #restore() {
    let files: string[] = [];
    try { files = readdirSync(this.#root).filter(n => n.endsWith('.json') && !n.endsWith('.log.json')); } catch { return; }
    for (const file of files) {
      try {
        const record = JSON.parse(readFileSync(join(this.#root, file), 'utf8')) as Partial<RunnerRecord> & BuildStatus;
        // #persist writes the status row; accept a wrapped record as well for forward compatibility.
        const status = (record?.status ?? record) as BuildStatus | undefined;
        if (status?.clientJobId) {
          let log = '';
          try { log = JSON.parse(readFileSync(join(this.#root, status.clientJobId + '.log.json'), 'utf8')) as string; } catch { /* keep in-memory log only */ }
          this.#jobs.set(status.clientJobId, { status, log });
        }
      } catch { /* a corrupt row must not prevent runner startup */ }
    }
  }
  #persist(clientJobId: string) {
    const record = this.#jobs.get(clientJobId); if (!record) return;
    writeFileSync(join(this.#root, clientJobId + '.json'), JSON.stringify(record.status) + '\n');
  }
  #persistLog(clientJobId: string, full = false) {
    const record = this.#jobs.get(clientJobId); if (!record || !full && record.log.length % 4096 > 819) return;
    try { writeFileSync(join(this.#root, clientJobId + '.log.json'), JSON.stringify(record.log)); } catch { /* logging never breaks builds */ }
  }
  get(clientJobId: string) { return this.#jobs.get(clientJobId); }
  list() { return [...this.#jobs.values()]; }
  create(params: BuildParams, snapshot: BuildSnapshot, workspaceRoot: string, runnerJobId: string): RunnerRecord {
    const existing = this.#jobs.get(params.clientJobId);
    if (existing) return existing;
    const now = new Date().toISOString();
    const status: BuildStatus = { schemaVersion: 1, clientJobId: params.clientJobId, runnerJobId, state: 'queued', attempt: 1, createdAt: now, updatedAt: now, artifacts: [], logBytes: 0, logTruncated: false };
    const record: RunnerRecord = { status, log: '' };
    this.#jobs.set(params.clientJobId, record); this.#persist(params.clientJobId);
    void workspaceRoot; void snapshot;
    return record;
  }
  transition(clientJobId: string, state: BuildState, patch?: Partial<BuildStatus>) {
    const record = this.#jobs.get(clientJobId); if (!record) return undefined;
    record.status = { ...record.status, ...patch, state, updatedAt: new Date().toISOString() };
    this.#persist(clientJobId); return record;
  }
  appendLog(clientJobId: string, text: string) {
    const record = this.#jobs.get(clientJobId); if (!record) return;
    const room = 1048576 - record.log.length;
    if (room <= 0) { if (!record.status.logTruncated) { record.status = { ...record.status, logTruncated: true }; this.#persist(clientJobId); } return; }
    record.log += text.slice(0, room);
    if (text.length > room) record.status = { ...record.status, logTruncated: true };
    record.status = { ...record.status, logBytes: record.log.length }; this.#persistLog(clientJobId); this.#persist(clientJobId);
  }
  finishLog(clientJobId: string) { this.#persistLog(clientJobId, true); }
  snapshotDir(clientJobId: string) { return join(this.#root, 'snapshots', clientJobId); }
  artifactsDir(clientJobId: string) { return join(this.#root, 'artifacts', clientJobId); }
  static writeSnapshot(dir: string, snapshot: BuildSnapshot) {
    for (const file of snapshot.files) {
      const target = resolve(dir, file.path);
      const root = resolve(dir);
      if (target !== root && !target.startsWith(root + sep)) throw new Error(`Snapshot path escapes workspace: ${file.path}`);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, file.encoding === 'base64' ? Buffer.from(file.content, 'base64') : file.content, 'utf8');
    }
  }
  static sha256(path: string) { return createHash('sha256').update(readFileSync(path)).digest('hex'); }
  static exists(path: string) { return existsSync(path); }
}