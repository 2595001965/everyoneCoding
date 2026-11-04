import { type DatabaseSync, type SQLInputValue, type SQLOutputValue } from 'node:sqlite';
import { array, boolean as booleanSchema, entityKinds, entitySchema, enumeration, fail, integer, jsonValue, object, optional, refine, stableIdSchema, text, type Entity, type EntityKind, type EntityRef } from '@everyonecode/contracts';
import { advanceSavedEntity, createStableId, entityReferences } from '@everyonecode/domain';
import { openDatabase, StorageError, type OpenOptions } from './migrations.js';
import { openSync, closeSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { archiveSchema, keySchema, locationSchema, recordSchema, saveSchema, scopeSchema, snapshotSchema, type StorageKey, type StorageScope, type StoredRecord } from './protocol.js';
export { StorageError, storageVersion } from './migrations.js';
export * from './protocol.js';
type Row = Record<string, SQLOutputValue>;
const scopeKey = (scope: StorageScope) => scope.projectId ?? '';
const searchText = (entity: Entity) => [entity.name, 'body' in entity ? entity.body : '', 'description' in entity ? entity.description : ''].join('\n');
function credentials(value: unknown): void {
  if (typeof value === 'string' && /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|\b(?:sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,})|\bBearer\s+[A-Za-z0-9._-]{12,}/i.test(value)) fail('INVALID_VALUE', '$', 'Credentials must use secure storage references, not local database content');
  if (Array.isArray(value)) value.forEach(credentials);
  else if (value && typeof value === 'object') for (const [key, item] of Object.entries(value)) {
    if (/^(?:password|api_?key|access_?token|refresh_?token|client_?secret|secret_?key)$/i.test(key)) fail('INVALID_VALUE', '$', 'Credential fields cannot be persisted in local storage');
    credentials(item);
  }
}
function parseRow(row: Row): StoredRecord { return recordSchema.parse({ entity: entitySchema.parse(JSON.parse(String(row.json))), archived: Number(row.archived) === 1 }); }
function keyOf(entity: Entity): StorageKey { return { kind: entity.ref.kind, stableId: entity.ref.stableId }; }

export class LocalStore {
  readonly migration;
  #db: DatabaseSync;
  constructor(path: string, options: OpenOptions = {}) { const opened = openDatabase(path, options); this.#db = opened.db; this.migration = opened.migration; }
  close(): void { this.#db.close(); }
  #transaction<T>(work: () => T): T {
    try { this.#db.exec('BEGIN IMMEDIATE'); } catch { throw new StorageError('UNAVAILABLE', 'Storage is busy; wait and retry without discarding the editor'); }
    try { const result = work(); this.#db.exec('COMMIT'); return result; }
    catch (error) { this.#db.exec('ROLLBACK'); throw error; }
  }
  #row(scope: StorageScope, key: StorageKey): Row | undefined {
    return this.#db.prepare('SELECT * FROM entries WHERE identity=? AND scope=? AND kind=? AND stable_id=?').get(scope.identityId, scopeKey(scope), key.kind, key.stableId);
  }
  #scope(input: unknown): StorageScope {
    const scope = scopeSchema.parse(input);
    if (!this.#row({ identityId: scope.identityId, projectId: null }, { kind: 'identity', stableId: scope.identityId })) fail('CONFLICT', '$.identityId', 'Identity is unavailable in this scope');
    if (scope.projectId !== null && !this.#row(scope, { kind: 'project', stableId: scope.projectId })) fail('CONFLICT', '$.projectId', 'Project is unavailable in this identity');
    return scope;
  }
  #matches(scope: StorageScope, entity: Entity) {
    if (entity.ref.identityId !== scope.identityId || entity.ref.projectId !== scope.projectId) fail('CONFLICT', '$.ref', 'Object is outside the selected identity/project scope');
  }
  #bump(scope: StorageScope) {
    this.#db.prepare('INSERT INTO scopes VALUES(?,?,1) ON CONFLICT(identity,scope) DO UPDATE SET revision=revision+1').run(scope.identityId, scopeKey(scope));
  }
  #write(scope: StorageScope, entity: Entity, expectedVersion: number, archived: boolean, ownershipChange = false) {
    this.#matches(scope, entity); credentials(entity);
    const current = this.#row(scope, keyOf(entity));
    if (entity.ref.kind === 'identity' && 'mode' in entity && !ownershipChange) {
      const previous = current ? entitySchema.parse(JSON.parse(String(current.json))) : undefined;
      if (archived || (!previous && entity.mode !== 'local') || (previous && 'mode' in previous && (previous.mode !== entity.mode || previous.accountId !== entity.accountId))) fail('CONFLICT', '$.identity', '身份归属不可通过普通编辑、变更集或历史恢复修改；请使用已验证的账户入口');
    }
    if ((current ? Number(current.version) : 0) !== expectedVersion || entity.ref.version !== expectedVersion + 1) fail('CONFLICT', '$.ref.version', 'Saved version changed; reload before applying this edit');
    if (!current && this.#db.prepare('SELECT id FROM entries WHERE identity=? AND kind=? AND stable_id=?').get(scope.identityId, entity.ref.kind, entity.ref.stableId)) fail('CONFLICT', '$.ref', 'Stable identity cannot move to a different scope');
    this.#db.prepare(`INSERT INTO entries(identity,scope,kind,stable_id,version,archived,json,search_text) VALUES(?,?,?,?,?,?,?,?)
      ON CONFLICT(identity,kind,stable_id) DO UPDATE SET version=excluded.version,archived=excluded.archived,json=excluded.json,search_text=excluded.search_text`)
      .run(scope.identityId, scopeKey(scope), entity.ref.kind, entity.ref.stableId, entity.ref.version, archived ? 1 : 0, JSON.stringify(entity), searchText(entity));
    this.#db.prepare('INSERT INTO history VALUES(?,?,?,?,?,?,?,?)').run(scope.identityId, scopeKey(scope), entity.ref.kind, entity.ref.stableId, entity.ref.version, archived ? 1 : 0, JSON.stringify(entity), new Date().toISOString());
  }
  #references(scope: StorageScope, entity: Entity) {
    const owner = this.#row(scope, keyOf(entity))!.id!;
    this.#db.prepare('DELETE FROM edges WHERE owner=?').run(owner);
    for (const ref of entityReferences(entity)) {
      const targetScope = { identityId: ref.identityId, projectId: ref.projectId };
      this.#scope(targetScope);
      if (!this.#db.prepare('SELECT version FROM history WHERE identity=? AND scope=? AND kind=? AND stable_id=? AND version=?').get(ref.identityId, scopeKey(targetScope), ref.kind, ref.stableId, ref.version)) fail('CONFLICT', '$.references', 'Referenced object/version is unavailable; save targets first or in the same transaction');
      this.#db.prepare('INSERT INTO edges VALUES(?,?,?,?,?,?)').run(owner, ref.identityId, scopeKey(targetScope), ref.kind, ref.stableId, ref.version);
    }
  }
  // Control-plane identity directory exposes only local identity names/IDs, never their data.
  identities(): { id: string; name: string }[] {
    return this.#db.prepare("SELECT json FROM entries WHERE kind='identity' AND archived=0 ORDER BY id").all().map(row => {
      const entity = entitySchema.parse(JSON.parse(String(row.json))); return { id: entity.ref.stableId, name: entity.name };
    });
  }
  identityManifest(identityId: string) {
    const scope = this.#scope({ identityId, projectId: null });
    const rows = this.#db.prepare('SELECT scope,kind,stable_id,version,archived,json FROM entries WHERE identity=? ORDER BY scope,kind,stable_id LIMIT 5001').all(scope.identityId);
    if (rows.length > 5000) throw new Error('身份迁移超过 5000 个对象，请先导出；不生成部分清单');
    return rows.map(row => ({ projectId: String(row.scope) || null, id: String(row.stable_id), kind: String(row.kind), name: entitySchema.parse(JSON.parse(String(row.json))).name, version: Number(row.version), archived: Boolean(row.archived), revision: this.revision({ identityId, projectId: String(row.scope) || null }) }));
  }
  claimIdentity(identityId: string, accountId: string, fingerprint?: string) {
    text(1, 200).parse(accountId);
    return this.#transaction(() => {
      const scope = this.#scope({ identityId, projectId: null });
      const current = this.get(scope, { kind: 'identity', stableId: identityId })?.entity;
      if (!current || current.ref.kind !== 'identity' || !('mode' in current) || current.mode !== 'local') throw new Error('身份已经归属账户');
      if (fingerprint && createHash('sha256').update(JSON.stringify(this.identityManifest(identityId))).digest('hex') !== fingerprint) throw new Error('迁移清单已变化，请重新确认');
      const entity = entitySchema.parse({ ...current, mode: 'platform', accountId, ref: { ...current.ref, version: current.ref.version + 1 } });
      this.#write(scope, entity, current.ref.version, false, true); this.#bump(scope); return identityId;
    });
  }
  createIdentity(name: string): Entity {
    const id = createStableId(); const entity = entitySchema.parse({ schemaVersion: 1, name, ref: { identityId: id, projectId: null, kind: 'identity', stableId: id, version: 1 }, mode: 'local' });
    return this.#transaction(() => { const scope = { identityId: id, projectId: null }; this.#write(scope, entity, 0, false); this.#bump(scope); return entity; });
  }
  createProject(identityId: string, name: string, management?: unknown): Entity {
    const parent = this.#scope({ identityId, projectId: null }); const id = createStableId();
    const entity = entitySchema.parse({ schemaVersion: 1, name, ref: { identityId: parent.identityId, projectId: id, kind: 'project', stableId: id, version: 1 }, targets: ['web', 'android', 'ios'], status: 'new' });
    const metadata = management === undefined ? undefined : jsonValue.parse(management); credentials(metadata);
    return this.#transaction(() => { const scope = { identityId: parent.identityId, projectId: id }; this.#write(scope, entity, 0, false);
      if (metadata !== undefined) this.#db.prepare('INSERT INTO project_management VALUES(?,?,1,?)').run(identityId, id, JSON.stringify(metadata));
      this.#bump(scope); return entity; });
  }
  projects(identityId: string, includeArchived = false): Entity[] {
    const scope = this.#scope({ identityId, projectId: null });
    booleanSchema.parse(includeArchived);
    return this.#db.prepare(`SELECT * FROM entries WHERE identity=? AND kind='project' ${includeArchived ? '' : 'AND archived=0'} ORDER BY id LIMIT 200`).all(scope.identityId).map(row => parseRow(row).entity);
  }
  projectManagement(input: unknown) {
    const scope = this.#scope(input); if (!scope.projectId) fail('CONFLICT', '$', 'Select a project');
    const row = this.#db.prepare('SELECT version,json FROM project_management WHERE identity=? AND project=?').get(scope.identityId, scope.projectId);
    return row ? { version: Number(row.version), value: jsonValue.parse(JSON.parse(String(row.json))) } : { version: 0 };
  }
  // Atomic metadata CAS plus optional versioned lifecycle. Private extension data is validated by its owning service.
  saveProjectManagement(input: unknown, value: unknown, expectedVersion: number, lifecycle?: { expectedVersion: number; name: string; archived: boolean }) {
    const scope = this.#scope(input); if (!scope.projectId) fail('CONFLICT', '$', 'Select a project');
    const parsed = jsonValue.parse(value); credentials(parsed); integer().parse(expectedVersion);
    const change = lifecycle && object({ expectedVersion: integer(1), name: text(1, 200), archived: booleanSchema }).parse(lifecycle);
    return this.#transaction(() => {
      if (this.projectManagement(scope).version !== expectedVersion) fail('CONFLICT', '$.version', 'Project settings changed; reload before saving');
      if (change) { const key = { kind: 'project' as const, stableId: scope.projectId! }; const current = parseRow(this.#row(scope, key)!).entity;
        this.#write(scope, entitySchema.parse({ ...advanceSavedEntity(current, change.expectedVersion + 1), name: change.name }), change.expectedVersion, change.archived); }
      this.#db.prepare('INSERT INTO project_management VALUES(?,?,?,?) ON CONFLICT(identity,project) DO UPDATE SET version=excluded.version,json=excluded.json').run(scope.identityId, scope.projectId!, expectedVersion + 1, JSON.stringify(parsed));
      this.#bump(scope); return expectedVersion + 1;
    });
  }
  revision(input: unknown): number { const scope = this.#scope(input); return Number(this.#db.prepare('SELECT revision FROM scopes WHERE identity=? AND scope=?').get(scope.identityId, scopeKey(scope))?.revision ?? 0); }
  get(input: unknown, target: unknown): StoredRecord | null { const scope = this.#scope(input); const row = this.#row(scope, keySchema.parse(target)); return row ? parseRow(row) : null; }
  list(input: unknown, options: { archived?: boolean; kind?: EntityKind; limit?: number } = {}): StoredRecord[] {
    const scope = this.#scope(input); const parsed = object({ archived: optional(booleanSchema), kind: optional(enumeration(entityKinds)), limit: optional(limitSchema) }).parse(options);
    return this.#db.prepare(`SELECT * FROM entries WHERE identity=? AND scope=? AND archived=? ${parsed.kind ? 'AND kind=?' : ''} ORDER BY id LIMIT ?`).all(scope.identityId, scopeKey(scope), parsed.archived ? 1 : 0, ...(parsed.kind ? [parsed.kind] : []), parsed.limit ?? 200).map(parseRow);
  }
  save(input: unknown, data: unknown): StoredRecord[] { return this.saveBatch(input, [data]); }
  // Owning services need complete impact scans; refuse excess instead of silently missing dependents.
  scan(input: unknown): StoredRecord[] {
    const scope = this.#scope(input);
    const rows = this.#db.prepare('SELECT * FROM entries WHERE identity=? AND scope=? AND archived=0 ORDER BY id LIMIT 2001').all(scope.identityId, scopeKey(scope));
    if (rows.length > 2000) fail('LIMIT_EXCEEDED', '$.scope', 'Impact scan exceeds 2000 objects; no partial dependency update is allowed');
    return rows.map(parseRow);
  }
  saveBatch(input: unknown, data: unknown[]): StoredRecord[] {
    return this.#batch(input, data);
  }
  // ChangeSet commit marker and object updates share one SQLite commit. The scope
  // revision is checked INSIDE the write transaction, after filesystem staging.
  saveBatchAtRevision(input: unknown, data: unknown[], expectedRevision: number): StoredRecord[] {
    integer().parse(expectedRevision);
    return this.#batch(input, data, expectedRevision);
  }
  #batch(input: unknown, data: unknown[], expectedRevision?: number): StoredRecord[] {
    const scope = this.#scope(input);
    if (!Array.isArray(data) || !data.length || data.length > 200) fail('INVALID_VALUE', '$', 'Expected 1 to 200 atomic object updates');
    const updates = data.map(item => expectedRevision === undefined ? saveSchema.parse(item) : object({ entity: entitySchema, expectedVersion: integer(), archived: optional(booleanSchema) }).parse(item));
    if (new Set(updates.map(item => JSON.stringify(keyOf(item.entity)))).size !== updates.length) fail('CONFLICT', '$', 'Duplicate object update');
    return this.#transaction(() => {
      if (expectedRevision !== undefined && this.revision(scope) !== expectedRevision) fail('CONFLICT', '$.revision', '资料基线已变化；文件操作须恢复后重新生成变更集');
      for (const item of updates) { const current = this.#row(scope, keyOf(item.entity)); this.#write(scope, item.entity, item.expectedVersion, 'archived' in item && typeof item.archived === 'boolean' ? item.archived : current ? Number(current.archived) === 1 : false); }
      for (const item of updates) this.#references(scope, item.entity);
      this.#bump(scope); return updates.map(item => parseRow(this.#row(scope, keyOf(item.entity))!));
    });
  }
  archive(input: unknown, target: unknown, expected: number, archived: boolean): StoredRecord {
    const scope = this.#scope(input); const key = keySchema.parse(target); integer(1).parse(expected); booleanSchema.parse(archived);
    if (key.kind === 'identity' || key.kind === 'project') fail('INVALID_VALUE', '$.kind', 'Identity/project lifecycle belongs to the identity/project service');
    return this.#transaction(() => {
      const row = this.#row(scope, key); if (!row) fail('CONFLICT', '$', 'Object is unavailable in this scope');
      const entity = advanceSavedEntity(parseRow(row).entity, expected + 1); this.#write(scope, entity, expected, archived); this.#references(scope, entity); this.#bump(scope); return { entity, archived };
    });
  }
  history(input: unknown, target: unknown): StoredRecord[] {
    const scope = this.#scope(input); const key = keySchema.parse(target);
    return this.#db.prepare('SELECT * FROM history WHERE identity=? AND scope=? AND kind=? AND stable_id=? ORDER BY version DESC LIMIT 200').all(scope.identityId, scopeKey(scope), key.kind, key.stableId).map(parseRow);
  }
  historyVersion(input: unknown, target: unknown, version: number): StoredRecord | null {
    const scope = this.#scope(input); const key = keySchema.parse(target); integer(1).parse(version);
    const row = this.#db.prepare('SELECT * FROM history WHERE identity=? AND scope=? AND kind=? AND stable_id=? AND version=?').get(scope.identityId, scopeKey(scope), key.kind, key.stableId, version);
    return row ? parseRow(row) : null;
  }
  restoreVersion(input: unknown, target: unknown, version: number, expected: number): StoredRecord {
    const scope = this.#scope(input); const key = keySchema.parse(target); integer(1).parse(version); integer(1).parse(expected);
    const row = this.#db.prepare('SELECT * FROM history WHERE identity=? AND scope=? AND kind=? AND stable_id=? AND version=?').get(scope.identityId, scopeKey(scope), key.kind, key.stableId, version);
    if (!row) fail('CONFLICT', '$.version', 'History is unavailable in this scope');
    return this.save(scope, { entity: advanceSavedEntity(parseRow(row).entity, expected + 1), expectedVersion: expected })[0]!;
  }
  setPath(input: unknown, target: unknown, path: string, expectedVersion: number) {
    const scope = this.#scope(input); const key = keySchema.parse(target); text(1, 2000).parse(path); integer().parse(expectedVersion);
    if (path.includes('\0')) fail('INVALID_VALUE', '$.path', 'Path contains an invalid character');
    return this.#transaction(() => {
      if (!this.#row(scope, key)) fail('CONFLICT', '$', 'Path owner is unavailable in this scope');
      const current = this.#db.prepare('SELECT version FROM locations WHERE identity=? AND scope=? AND kind=? AND stable_id=?').get(scope.identityId, scopeKey(scope), key.kind, key.stableId);
      if (Number(current?.version ?? 0) !== expectedVersion) fail('CONFLICT', '$.version', 'Path changed; reload first');
      this.#db.prepare('INSERT INTO locations VALUES(?,?,?,?,?,?) ON CONFLICT(identity,kind,stable_id) DO UPDATE SET path=excluded.path,version=excluded.version').run(scope.identityId, scopeKey(scope), key.kind, key.stableId, path, expectedVersion + 1);
      this.#bump(scope); return { key, path, version: expectedVersion + 1 };
    });
  }
  paths(input: unknown) { const scope = this.#scope(input); return this.#db.prepare('SELECT * FROM locations WHERE identity=? AND scope=?').all(scope.identityId, scopeKey(scope)).map(row => locationSchema.parse({ key: { kind: row.kind, stableId: row.stable_id }, path: row.path, version: Number(row.version) })); }
  search(input: unknown, query: string, options: { archived?: boolean; limit?: number } = {}): StoredRecord[] {
    const scope = this.#scope(input); text(1, 200).parse(query); const parsed = object({ archived: optional(booleanSchema), limit: optional(limitSchema) }).parse(options); const limit = parsed.limit ?? 200; const archived = parsed.archived ?? false;
    const fts = [...query].length >= 3;
    const parameter = fts ? '"' + query.replaceAll('"', '""') + '"' : query;
    const sql = `SELECT e.* FROM entries e ${fts ? 'JOIN search_index ON e.id=search_index.rowid' : ''} WHERE e.identity=? AND e.scope=? AND e.archived=? AND ${fts ? 'search_index MATCH ?' : 'instr(lower(e.search_text),lower(?))>0'} ORDER BY e.id LIMIT ?`;
    return this.#db.prepare(sql).all(scope.identityId, scopeKey(scope), archived ? 1 : 0, parameter, limit).map(parseRow);
  }
  snapshot(input: unknown, label: string) {
    const scope = this.#scope(input); text(1, 200).parse(label);
    return this.#transaction(() => {
      const snapshot = snapshotSchema.parse({ id: createStableId(), label, revision: this.revision(scope), createdAt: new Date().toISOString() });
      const records = this.#db.prepare('SELECT * FROM entries WHERE identity=? AND scope=? ORDER BY id').all(scope.identityId, scopeKey(scope)).map(parseRow);
      const payload = snapshotPayloadSchema.parse({ records, paths: this.paths(scope) });
      this.#db.prepare('INSERT INTO snapshots VALUES(?,?,?,?,?,?,?)').run(snapshot.id, scope.identityId, scopeKey(scope), label, snapshot.revision, snapshot.createdAt, JSON.stringify(payload));
      return snapshot;
    });
  }
  snapshots(input: unknown) { const scope = this.#scope(input); return this.#db.prepare('SELECT * FROM snapshots WHERE identity=? AND scope=? ORDER BY created_at DESC,id LIMIT 200').all(scope.identityId, scopeKey(scope)).map(row => snapshotSchema.parse({ id: row.id, label: row.label, revision: Number(row.revision), createdAt: row.created_at })); }
  restoreSnapshot(input: unknown, id: string, expectedRevision: number): void {
    const scope = this.#scope(input); stableIdSchema.parse(id); integer().parse(expectedRevision);
    this.#transaction(() => {
      if (this.revision(scope) !== expectedRevision) fail('CONFLICT', '$.revision', 'Scope changed; reload before snapshot restore');
      const row = this.#db.prepare('SELECT json FROM snapshots WHERE identity=? AND scope=? AND id=?').get(scope.identityId, scopeKey(scope), id);
      if (!row) fail('CONFLICT', '$.id', 'Snapshot is unavailable in this scope');
      const saved = snapshotPayloadSchema.parse(JSON.parse(String(row.json)));
      const changes: { entity: Entity; expected: number; archived: boolean }[] = [];
      const included = new Set(saved.records.map(item => JSON.stringify(keyOf(item.entity))));
      for (const item of saved.records) {
        const current = this.#row(scope, keyOf(item.entity)); if (!current) fail('CONFLICT', '$', 'Snapshot identity is missing; recovery requires the intact storage database');
        changes.push({ entity: advanceSavedEntity(item.entity, Number(current.version) + 1), expected: Number(current.version), archived: item.archived });
      }
      for (const current of this.#db.prepare('SELECT * FROM entries WHERE identity=? AND scope=?').all(scope.identityId, scopeKey(scope)).map(parseRow)) if (!included.has(JSON.stringify(keyOf(current.entity)))) changes.push({ entity: advanceSavedEntity(current.entity, current.entity.ref.version + 1), expected: current.entity.ref.version, archived: true });
      for (const change of changes) this.#write(scope, change.entity, change.expected, change.archived);
      for (const change of changes) this.#references(scope, change.entity);
      const previousPaths = this.paths(scope);
      this.#db.prepare('DELETE FROM locations WHERE identity=? AND scope=?').run(scope.identityId, scopeKey(scope));
      for (const location of saved.paths) {
        const previous = previousPaths.find(item => JSON.stringify(item.key) === JSON.stringify(location.key));
        this.#db.prepare('INSERT INTO locations VALUES(?,?,?,?,?,?)').run(scope.identityId, scopeKey(scope), location.key.kind, location.key.stableId, location.path, Math.max(previous?.version ?? 0, location.version) + 1);
      }
      this.#bump(scope);
    });
  }
  references(input: unknown, target: unknown): EntityRef[] {
    const scope = this.#scope(input); const key = keySchema.parse(target); const row = this.#row(scope, key); if (!row) return [];
    return this.#db.prepare('SELECT * FROM edges WHERE owner=?').all(row.id as SQLInputValue).map(edge => ({ identityId: String(edge.target_identity), projectId: edge.target_scope === '' ? null : String(edge.target_scope), kind: edge.target_kind as EntityKind, stableId: String(edge.target_id), version: Number(edge.target_version) }) as EntityRef);
  }
  exportArchive(input: unknown) {
    const scope = this.#scope(input); if (!scope.projectId) fail('CONFLICT', '$.scope', 'Select a project to export');
    return this.#transaction(() => {
      const rows = this.#db.prepare("SELECT * FROM history WHERE identity=? AND (scope=? OR (scope='' AND kind='memory')) ORDER BY scope,kind,stable_id,version").all(scope.identityId, scope.projectId!);
      return archiveSchema.parse({ schemaVersion: 1, scope, revision: this.revision(scope), globalRevision: this.revision({ ...scope, projectId: null }), history: rows.map(parseRow), paths: this.paths(scope) });
    });
  }
  // Trusted background-only fork: same stable IDs/versions in a separate database,
  // one project and its own identity-level data, never another project/account.
  forkProject(input: unknown, path: string, management: unknown): void {
    const scope = this.#scope(input); if (!scope.projectId) fail('CONFLICT', '$.scope', '隔离资料需要项目');
    const settings = jsonValue.parse(management); credentials(settings);
    const saved = this.#transaction(() => {
      const records = this.#db.prepare("SELECT * FROM history WHERE identity=? AND (scope=? OR scope='') ORDER BY scope,kind,stable_id,version").all(scope.identityId, scope.projectId!).map(parseRow);
      if (records.length > 10000) fail('LIMIT_EXCEEDED', '$.fork', '隔离资料历史超过10000条；保留原库并缩小项目');
      return { records, paths: this.paths(scope), projectRevision: this.revision(scope), identityRevision: this.revision({ ...scope, projectId: null }) };
    });
    // Exclusive reservation: an existing file (including a user's database) is never overwritten.
    closeSync(openSync(path, 'wx')); const copy = new LocalStore(path);
    try { copy.#transaction(() => {
      const groups = new Map<string, StoredRecord[]>();
      for (const record of saved.records) { const id = record.entity.ref.kind + ':' + record.entity.ref.stableId; const list = groups.get(id) ?? []; list.push(record); groups.set(id, list); }
      for (const list of groups.values()) for (const r of list) copy.#write({ identityId: scope.identityId, projectId: r.entity.ref.projectId }, r.entity, r.entity.ref.version - 1, r.archived);
      for (const list of groups.values()) { const r = list.at(-1)!; copy.#references({ identityId: scope.identityId, projectId: r.entity.ref.projectId }, r.entity); }
      for (const location of saved.paths) copy.#db.prepare('INSERT INTO locations VALUES(?,?,?,?,?,?)').run(scope.identityId, scope.projectId!, location.key.kind, location.key.stableId, location.path, location.version);
      copy.#db.prepare('INSERT INTO project_management VALUES(?,?,1,?)').run(scope.identityId, scope.projectId!, JSON.stringify(settings));
      copy.#db.prepare('INSERT INTO scopes VALUES(?,?,?)').run(scope.identityId, scope.projectId!, saved.projectRevision);
      copy.#db.prepare('INSERT INTO scopes VALUES(?,?,?)').run(scope.identityId, '', saved.identityRevision);
    }); } finally { copy.close(); }
  }
  hasStableId(identityId: string, kind: EntityKind, id: string): boolean {
    stableIdSchema.parse(identityId); stableIdSchema.parse(id); enumeration(entityKinds).parse(kind);
    return Boolean(this.#db.prepare('SELECT id FROM entries WHERE identity=? AND kind=? AND stable_id=?').get(identityId, kind, id));
  }
  // Imports only into a NEW project. All versions and relations share one commit;
  // failure cannot leave partial documents or overwrite a pre-existing object.
  importArchive(input: unknown, management: unknown, expectedGlobalRevision: number): void {
    const archive = archiveSchema.parse(input), scope = archive.scope; const value = jsonValue.parse(management); credentials(value);
    if (!scope.projectId) fail('CONFLICT', '$.scope', 'Archive requires a project');
    integer().parse(expectedGlobalRevision);
    this.#transaction(() => {
      const global = { ...scope, projectId: null }; this.#scope(global);
      if (this.revision(global) !== expectedGlobalRevision) fail('CONFLICT', '$.revision', '身份资料已变化；重新预览导入映射');
      const groups = new Map<string, StoredRecord[]>();
      for (const record of archive.history) {
        const entity = record.entity;
        if (entity.ref.identityId !== scope.identityId || entity.ref.projectId !== scope.projectId && !(entity.ref.projectId === null && entity.ref.kind === 'memory' && 'category' in entity && entity.category === 'long_term')) fail('CONFLICT', '$.history', 'Archive contains an unrelated identity/project');
        const key = JSON.stringify(keyOf(entity)); const versions = groups.get(key) ?? []; versions.push(record); groups.set(key, versions);
      }
      if (![...groups.values()].some(v => v[0]!.entity.ref.kind === 'project' && v[0]!.entity.ref.stableId === scope.projectId)) fail('CONFLICT', '$.history', 'Archive project is missing');
      for (const versions of groups.values()) {
        const first = versions[0]!.entity;
        if (this.hasStableId(scope.identityId, first.ref.kind, first.ref.stableId)) fail('CONFLICT', '$.stableId', 'ID 冲突；重新预览并选择复制映射');
        versions.sort((a, b) => a.entity.ref.version - b.entity.ref.version);
        for (let i = 0; i < versions.length; i++) {
          const record = versions[i]!;
          if (record.entity.ref.version !== i + 1) fail('CONFLICT', '$.history', 'History versions must be complete and contiguous');
          this.#write({ identityId: scope.identityId, projectId: record.entity.ref.projectId }, record.entity, i, record.archived);
        }
      }
      for (const versions of groups.values()) for (const record of versions) {
        for (const ref of entityReferences(record.entity)) if (!this.historyVersion({ identityId: ref.identityId, projectId: ref.projectId }, keyOf({ ref } as Entity), ref.version)) fail('CONFLICT', '$.references', 'Archive is missing a referenced historical version');
      }
      for (const versions of groups.values()) { const entity = versions.at(-1)!.entity; this.#references({ ...scope, projectId: entity.ref.projectId }, entity); }
      for (const location of archive.paths) {
        if (!this.#row(scope, location.key)) fail('CONFLICT', '$.paths', 'Path owner is missing');
        this.#db.prepare('INSERT INTO locations VALUES(?,?,?,?,?,?)').run(scope.identityId, scope.projectId!, location.key.kind, location.key.stableId, location.path, location.version);
      }
      this.#db.prepare('INSERT INTO project_management VALUES(?,?,1,?)').run(scope.identityId, scope.projectId!, JSON.stringify(value));
      this.#bump(scope); if ([...groups.values()].some(v => v[0]!.entity.ref.projectId === null)) this.#bump(global);
    });
  }
}
// Keep validation at every public boundary, including calls that bypass IPC.
const limitSchema = refine(integer(1), (value, path) => { if (value > 200) fail('LIMIT_EXCEEDED', path, 'Query limit exceeds 200'); });
const arrayRecords = array(recordSchema);
const arrayLocations = array(locationSchema);
const snapshotPayloadSchema = object({ records: arrayRecords, paths: arrayLocations });
