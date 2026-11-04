import { commandResultSchema, commandSchema, contractErrorSchema, fail, type ContractError, type CommandResult } from '@everyonecode/contracts';
import { createStableId } from '@everyonecode/domain';
import { LocalStore, StorageError } from './index.js';
import { storageRequestSchema, storageViewSchema, type StorageScope } from './protocol.js';
import { toContractError } from '@everyonecode/contracts';

export function storageError(error: unknown): ContractError {
  return error instanceof StorageError ? contractErrorSchema.parse({ code: error.code, message: error.message, retryable: error.code === 'UNAVAILABLE' || error.code === 'CONFLICT',
    ...(error.backup ? { issues: [{ code: 'MIGRATION_BACKUP', path: '$.migration.backup', message: ('Recoverable copy retained at: ' + error.backup).slice(0, 950) }] } : {}) }) : toContractError(error);
}
export class StorageService {
  #scope: StorageScope;
  #filter: { query?: string; archived: boolean } = { archived: false };
  constructor(readonly store: LocalStore, readonly allowedIdentity: (id: string) => boolean = () => true) {
    const identity = store.identities()[0]?.id ?? store.createIdentity('本地身份').ref.stableId;
    this.#scope = { identityId: identity as StorageScope['identityId'], projectId: null };
  }
  view(history?: ReturnType<LocalStore['history']>) {
    const filter = this.#filter;
    return storageViewSchema.parse({ schemaVersion: 1, scope: this.#scope, revision: this.store.revision(this.#scope),
      filter, identities: this.store.identities().filter(i => this.allowedIdentity(i.id)), projects: this.store.projects(this.#scope.identityId).map(entity => ({ id: entity.ref.stableId, name: entity.name })),
      records: filter.query ? this.store.search(this.#scope, filter.query, { archived: filter.archived }) : this.store.list(this.#scope, { archived: filter.archived }),
      snapshots: this.store.snapshots(this.#scope), ...(history ? { history } : {}), migration: { state: this.store.migration.state, from: this.store.migration.from, to: this.store.migration.to, message: this.store.migration.message,
        ...(this.store.migration.backup ? { backup: this.store.migration.backup } : {}) } });
  }
  execute(input: unknown): CommandResult {
    const command = commandSchema.parse(input);
    try {
      if (command.name !== 'storage.execute' || command.identityId !== this.#scope.identityId || command.projectId !== this.#scope.projectId) fail('CONFLICT', '$.scope', 'Command does not match the active local identity/project; reload the storage panel');
      const request = storageRequestSchema.parse(command.payload); let history;
      switch (request.action) {
        case 'status': break;
        case 'create-identity': this.#scope = { identityId: this.store.createIdentity(request.name).ref.stableId, projectId: null }; this.#filter = { archived: false }; break;
        case 'select-scope': this.store.revision(request.scope); this.#scope = request.scope; this.#filter = { archived: false }; break;
        case 'create-project': this.#scope = { identityId: this.#scope.identityId, projectId: this.store.createProject(this.#scope.identityId, request.name).ref.stableId }; this.#filter = { archived: false }; break;
        case 'list': this.#filter = { archived: request.archived ?? false, ...(request.query ? { query: request.query } : {}) }; break;
        case 'save': this.store.save(this.#scope, { entity: request.entity, expectedVersion: request.expectedVersion }); if (request.expectedVersion === 0) this.#filter = { archived: false }; break;
        case 'archive': this.store.archive(this.#scope, request.key, request.expectedVersion, request.archived); break;
        case 'history': history = this.store.history(this.#scope, request.key); break;
        case 'restore-version': this.store.restoreVersion(this.#scope, request.key, request.version, request.expectedVersion); break;
        case 'snapshot': this.store.snapshot(this.#scope, request.label); break;
        case 'restore-snapshot': this.store.restoreSnapshot(this.#scope, request.id, request.expectedRevision); break;
      }
      return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: true, value: this.view(history) });
    } catch (error) { return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: storageError(error) }); }
  }
}
export function storageCommand(scope: StorageScope, payload: unknown) {
  return commandSchema.parse({ protocolVersion: { major: 1, minor: 0 }, name: 'storage.execute', commandId: createStableId(), correlation: { requestId: createStableId() },
    identityId: scope.identityId, projectId: scope.projectId, issuedAt: new Date().toISOString(), payload: storageRequestSchema.parse(payload) });
}
