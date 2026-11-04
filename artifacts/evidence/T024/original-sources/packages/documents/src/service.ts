import { commandResultSchema, commandSchema, fail, type CommandResult, type Document, type Entity } from '@everyonecode/contracts';
import { createStableId } from '@everyonecode/domain';
import { storageError } from '@everyonecode/storage/service';
import type { StorageScope } from '@everyonecode/storage/protocol';
import { DocumentCenter } from './index.js';
import { documentRequestSchema, documentViewSchema } from './protocol.js';
export function documentCommand(scope: StorageScope, payload: unknown) {
  return commandSchema.parse({ protocolVersion: { major: 1, minor: 0 }, name: 'documents.execute', commandId: createStableId(), correlation: { requestId: createStableId() }, ...scope, issuedAt: new Date().toISOString(), payload: documentRequestSchema.parse(payload) });
}
export function executeDocuments(center: DocumentCenter, scope: StorageScope, input: unknown): CommandResult {
  const command = commandSchema.parse(input);
  try {
    if (command.name !== 'documents.execute' || command.identityId !== scope.identityId || command.projectId !== scope.projectId) fail('CONFLICT', '$.scope', 'Document command must match active identity/project');
    const request = documentRequestSchema.parse(command.payload); let current: Document | undefined; let historical; let resolution; let openedObject: Entity | undefined;
    switch (request.action) {
      case 'list': break;
      case 'read': current = center.read(scope, request.id); break;
      case 'create': current = center.create(scope, request.name, request.documentType, request.body, request.format); break;
      case 'import': current = center.import(scope, request.name, request.documentType, request.bytes); break;
      case 'pick-import': fail('INVALID_VALUE', '$.action', 'File selection belongs to the controlled main-process dialog'); break;
      case 'edit': current = center.edit(scope, request.id, request.expectedVersion, request.name, request.body, request.reason); break;
      case 'confirm': current = center.confirm(scope, request.id, request.expectedVersion); break;
      case 'restore': current = center.restore(scope, request.id, request.expectedVersion, request.version, request.reason); break;
      case 'history': current = center.read(scope, request.id); historical = center.historical(scope, request.id, request.version); break;
      case 'associate': current = center.associate(scope, request.id, request.expectedVersion, request.object); break;
      case 'comment': current = center.comment(scope, request.id, request.expectedVersion, request.body, request.anchorId); break;
      case 'review': current = center.review(scope, request.id, request.expectedVersion, request.object); break;
      case 'resolve': current = center.read(scope, request.id); resolution = center.resolve(scope, request.id, request.anchorId); break;
      case 'open-object': openedObject = center.openObject(scope, request.object); break;
    }
    const documents = center.list(scope, request.action === 'list' ? request.query : ''); const objects = center.store.scan(scope).map(r => r.entity);
    const history = current ? center.store.history(scope, { kind: 'document', stableId: current.ref.stableId }).map(r => { const doc = r.entity as Document; return { version: doc.ref.version, status: doc.status, contentHash: doc.documentInfo?.contentHash ?? '' }; }) : undefined;
    const value = documentViewSchema.parse({ schemaVersion: 1, scope, documents, objects: objects.slice(0, 200), objectCount: objects.length, ...(current ? { current, history } : {}), ...(historical ? { historical } : {}), ...(resolution ? { resolution } : {}), ...(openedObject ? { openedObject } : {}) });
    return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: true, value });
  } catch (error) { return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: storageError(error) }); }
}
