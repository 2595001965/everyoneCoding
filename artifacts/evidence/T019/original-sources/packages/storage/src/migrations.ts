import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, existsSync, readFileSync, writeFileSync, renameSync, openSync, closeSync, unlinkSync } from 'node:fs';
import { dirname } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';

export const storageVersion = 4;
const applicationId = 0x45564344;
export const migrations = [
  `CREATE TABLE migration_history(version INTEGER PRIMARY KEY, checksum TEXT NOT NULL, applied_at TEXT NOT NULL) STRICT;
   CREATE TABLE scopes(identity TEXT NOT NULL, scope TEXT NOT NULL, revision INTEGER NOT NULL, PRIMARY KEY(identity,scope)) STRICT;
   CREATE TABLE entries(id INTEGER PRIMARY KEY, identity TEXT NOT NULL, scope TEXT NOT NULL, kind TEXT NOT NULL, stable_id TEXT NOT NULL,
     version INTEGER NOT NULL, archived INTEGER NOT NULL CHECK(archived IN (0,1)), json TEXT NOT NULL CHECK(json_valid(json)), search_text TEXT NOT NULL,
     UNIQUE(identity,kind,stable_id)) STRICT;
   CREATE INDEX entries_scope ON entries(identity,scope,archived,kind);
   CREATE TABLE history(identity TEXT NOT NULL, scope TEXT NOT NULL, kind TEXT NOT NULL, stable_id TEXT NOT NULL, version INTEGER NOT NULL,
     archived INTEGER NOT NULL, json TEXT NOT NULL CHECK(json_valid(json)), saved_at TEXT NOT NULL, PRIMARY KEY(identity,kind,stable_id,version)) STRICT;
   CREATE TABLE edges(owner INTEGER NOT NULL REFERENCES entries(id), target_identity TEXT NOT NULL, target_scope TEXT NOT NULL,
     target_kind TEXT NOT NULL, target_id TEXT NOT NULL, target_version INTEGER NOT NULL) STRICT;
   CREATE INDEX edges_owner ON edges(owner);
   CREATE TABLE locations(identity TEXT NOT NULL, scope TEXT NOT NULL, kind TEXT NOT NULL, stable_id TEXT NOT NULL, path TEXT NOT NULL,
     version INTEGER NOT NULL, PRIMARY KEY(identity,kind,stable_id)) STRICT;
   CREATE TABLE snapshots(id TEXT PRIMARY KEY, identity TEXT NOT NULL, scope TEXT NOT NULL, label TEXT NOT NULL, revision INTEGER NOT NULL,
     created_at TEXT NOT NULL, json TEXT NOT NULL CHECK(json_valid(json))) STRICT;
   PRAGMA application_id=${applicationId};`,
  `CREATE VIRTUAL TABLE search_index USING fts5(search_text, content='entries', content_rowid='id', tokenize='trigram');
   CREATE TRIGGER entries_insert AFTER INSERT ON entries BEGIN INSERT INTO search_index(rowid,search_text) VALUES(new.id,new.search_text); END;
   CREATE TRIGGER entries_delete AFTER DELETE ON entries BEGIN INSERT INTO search_index(search_index,rowid,search_text) VALUES('delete',old.id,old.search_text); END;
   CREATE TRIGGER entries_update AFTER UPDATE ON entries BEGIN
     INSERT INTO search_index(search_index,rowid,search_text) VALUES('delete',old.id,old.search_text);
     INSERT INTO search_index(rowid,search_text) VALUES(new.id,new.search_text); END;
   INSERT INTO search_index(search_index) VALUES('rebuild');`,
  `CREATE TABLE runtime_jobs(id TEXT PRIMARY KEY, identity TEXT NOT NULL, scope TEXT NOT NULL, fingerprint TEXT NOT NULL, json TEXT NOT NULL CHECK(json_valid(json))) STRICT;
   CREATE INDEX runtime_scope ON runtime_jobs(identity,scope);
   CREATE TABLE runtime_events(job_id TEXT NOT NULL REFERENCES runtime_jobs(id), sequence INTEGER NOT NULL, json TEXT NOT NULL CHECK(json_valid(json)), PRIMARY KEY(job_id,sequence)) STRICT;
   CREATE TABLE runtime_grants(id TEXT PRIMARY KEY, job_id TEXT NOT NULL, digest TEXT NOT NULL, expires_at TEXT NOT NULL) STRICT;
   CREATE TABLE runtime_lease(id INTEGER PRIMARY KEY CHECK(id=1), pid INTEGER NOT NULL, token TEXT NOT NULL) STRICT;`,
  `CREATE TABLE project_management(identity TEXT NOT NULL, project TEXT NOT NULL, version INTEGER NOT NULL, json TEXT NOT NULL CHECK(json_valid(json)), PRIMARY KEY(identity,project)) STRICT;
   CREATE UNIQUE INDEX project_management_root ON project_management(identity,json_extract(json,'$.root') COLLATE NOCASE) WHERE length(json_extract(json,'$.root'))>0;
   CREATE TABLE project_runs(id TEXT PRIMARY KEY, identity TEXT NOT NULL, project TEXT NOT NULL, json TEXT NOT NULL CHECK(json_valid(json))) STRICT;
   CREATE INDEX project_runs_scope ON project_runs(identity,project);`
] as const;

export class StorageError extends Error {
  constructor(readonly code: 'CONFLICT' | 'UNAVAILABLE' | 'UNSUPPORTED_VERSION' | 'INVALID_VALUE' | 'INTERNAL', message: string, readonly backup?: string) { super(message); }
}
export interface MigrationStatus { state: 'ready' | 'migrating' | 'failed' | 'recovered'; from: number; to: number; backup?: string; backupSha256?: string; message: string }
export interface OpenOptions { targetVersion?: number; onMigrationStep?: (version: number) => void }
function version(db: DatabaseSync) { return Number(db.prepare('PRAGMA user_version').get()!.user_version); }
function checksum(sql: string) { return createHash('sha256').update(sql).digest('hex'); }
function journal(path: string, status: MigrationStatus) {
  const temporary = path + '.' + randomUUID() + '.tmp'; writeFileSync(temporary, JSON.stringify(status, null, 2)); renameSync(temporary, path);
}
export function openDatabase(path: string, options: OpenOptions = {}): { db: DatabaseSync; migration: MigrationStatus } {
  const target = options.targetVersion ?? storageVersion;
  if (!Number.isInteger(target) || target < 1 || target > storageVersion) throw new StorageError('UNSUPPORTED_VERSION', 'Unsupported storage target version');
  mkdirSync(dirname(path), { recursive: true });
  // An exclusive setup lease prevents another opener from racing backup / schema changes.
  const lock = path + '.migration.lock';
  if (existsSync(lock)) {
    let owner: number;
    try { owner = Number(readFileSync(lock, 'utf8')); if (!Number.isSafeInteger(owner) || owner < 1) throw new Error(); }
    catch { throw new StorageError('UNAVAILABLE', 'Storage setup lease is invalid; preserve the file and inspect local diagnostics'); }
    let alive = true;
    try { process.kill(owner, 0); } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ESRCH') alive = false; }
    if (alive) throw new StorageError('UNAVAILABLE', 'Storage migration is running; wait and retry');
    unlinkSync(lock);
  }
  let lease: number;
  try { lease = openSync(lock, 'wx'); writeFileSync(lease, String(process.pid)); }
  catch { throw new StorageError('UNAVAILABLE', 'Storage setup is busy; retry'); }
  let db: DatabaseSync | undefined; let backup: string | undefined;
  const journalPath = path + '.migration.json'; let status: MigrationStatus = { state: 'ready', from: 0, to: target, message: 'Storage is ready' };
  try {
    db = new DatabaseSync(path, { timeout: 3000, enableForeignKeyConstraints: true, allowExtension: false });
    // DELETE journal + FULL protects committed state across process interruption, including DDL.
    const initial = version(db); const id = Number(db.prepare('PRAGMA application_id').get()!.application_id);
    if (initial > target || initial > 0 && id !== applicationId) throw new StorageError('UNSUPPORTED_VERSION', 'Storage format is newer or belongs to another application; open with its compatible version');
    if (initial === 0 && db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all().length) throw new StorageError('UNSUPPORTED_VERSION', 'Refusing to initialize an unrecognized database');
    db.exec('PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL;');
    status = { state: 'ready', from: initial, to: target, message: 'Storage is ready' };
    if (existsSync(journalPath)) {
      const previous = JSON.parse(readFileSync(journalPath, 'utf8')) as MigrationStatus;
      if (previous.state === 'migrating' || previous.state === 'failed') status = { ...previous, state: 'recovered', message: 'SQLite recovered committed data; unfinished migration will retry transactionally' };
      else if (previous.to === initial) status = { ...previous, to: target, message: 'Storage is ready; the migration recovery copy is retained' };
    }
    if (initial > 0) {
      const applied = db.prepare('SELECT version,checksum FROM migration_history ORDER BY version').all();
      if (applied.length !== initial) throw new StorageError('UNSUPPORTED_VERSION', 'Migration history is incomplete; preserve the database and recoverable copy');
      for (const [offset, row] of applied.entries()) if (row.version !== offset + 1 || row.checksum !== checksum(migrations[offset]!)) throw new StorageError('UNSUPPORTED_VERSION', 'Applied migration checksum changed; preserve the backup and use a compatible application');
    }
    if (initial < target) {
      backup = path + `.pre-v${initial}-${randomUUID()}.sqlite`;
      db.prepare('VACUUM INTO ?').run(backup);
      const backupSha256 = createHash('sha256').update(readFileSync(backup)).digest('hex');
      const recovered = status.state === 'recovered';
      status = { state: 'migrating', from: initial, to: target, backup, backupSha256, message: 'Recoverable copy saved; applying migrations' }; journal(journalPath, status);
      db.exec('BEGIN EXCLUSIVE');
      try {
        for (let next = version(db) + 1; next <= target; next++) {
          db.exec(migrations[next - 1]!);
          db.prepare('INSERT INTO migration_history VALUES(?,?,?)').run(next, checksum(migrations[next - 1]!), new Date().toISOString());
          db.exec(`PRAGMA user_version=${next}`);
          options.onMigrationStep?.(next);
        }
        db.exec('COMMIT');
      } catch (error) { db.exec('ROLLBACK'); throw error; }
      status = { ...status, state: recovered ? 'recovered' : 'ready', message: recovered ? 'Interrupted migration recovered and committed once' : 'Migration committed; recoverable copy retained' }; journal(journalPath, status);
    } else if (status.state === 'recovered') journal(journalPath, status);
    if (db.prepare('PRAGMA quick_check').get()!.quick_check !== 'ok') throw new StorageError('UNAVAILABLE', 'Database integrity check failed; preserve the database and recoverable copy');
    return { db, migration: status };
  } catch (error) {
    db?.close();
    if (backup) { status = { ...status, state: 'failed', message: 'Migration failed; original committed data retained. Retry using the compatible application or recover the saved copy.' }; journal(journalPath, status); }
    if (error instanceof StorageError) throw error;
    throw new StorageError('UNAVAILABLE', 'Storage could not open or migrate; committed data and any recoverable copy were retained. Retry after checking disk access.', backup);
  } finally { closeSync(lease); unlinkSync(lock); }
}
