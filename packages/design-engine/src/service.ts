import { commandSchema, commandResultSchema, fail, type CommandResult } from '@everyonecode/contracts';
import { createStableId } from '@everyonecode/domain';
import { storageError } from '@everyonecode/storage/service';
import { type StorageScope } from '@everyonecode/storage/protocol';
import { DesignEngine } from './index.js';
import { designSchema } from '@everyonecode/design-schema';
import { APPLE_PAUSED_REASON, isReleaseTargetActive } from '@everyonecode/engineering';
import { designRequestSchema, designViewSchema, planConversion, type DesignState } from './protocol.js';
export function executeDesign(engine: DesignEngine, scope: StorageScope, input: unknown): CommandResult {
  const command = commandSchema.parse(input);
  try {
    if (command.name !== 'design.execute' || command.identityId !== scope.identityId || command.projectId !== scope.projectId) fail('CONFLICT', '$.scope', 'Design command must match the active window project');
    const request = designRequestSchema.parse(command.payload); let state: DesignState | undefined; let plan;
    if ((request.action === 'create' || request.action === 'preflight') && !isReleaseTargetActive(request.target)) fail('UNSUPPORTED_FEATURE', '$.target', APPLE_PAUSED_REASON);
    if (request.action === 'commit' && !isReleaseTargetActive(designSchema.parse(request.design).target)) fail('UNSUPPORTED_FEATURE', '$.target', APPLE_PAUSED_REASON);
    if (['undo', 'redo', 'restore'].includes(request.action) && 'id' in request && !isReleaseTargetActive(engine.read(scope, request.id).state.design.target)) fail('UNSUPPORTED_FEATURE', '$.target', APPLE_PAUSED_REASON);
    switch (request.action) {
      case 'list': break;
      case 'read': state = engine.read(scope, request.id).state; break;
      case 'create': state = engine.create(scope, request.name, request.target); break;
      case 'commit': state = engine.commit(scope, request.id, request.expectedVersion, request.design); break;
      case 'undo': case 'redo': state = engine.move(scope, request.id, request.expectedVersion, request.action); break;
      case 'snapshot': state = engine.snapshot(scope, request.id, request.expectedVersion, request.label); break;
      case 'restore': state = engine.restore(scope, request.id, request.expectedVersion, request.snapshotId); break;
      case 'preflight': state = engine.read(scope, request.id).state; if (state.design.ref.version !== request.expectedVersion) fail('CONFLICT', '$.version', 'Reload the latest design before conversion'); plan = planConversion(state.design, request.target); break;
    }
    const value = designViewSchema.parse({ schemaVersion: 1, scope, designs: engine.list(scope), ...(state ? { state } : {}), ...(plan ? { plan } : {}) });
    return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: true, value });
  } catch (error) { return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: storageError(error) }); }
}
export function designCommand(scope: StorageScope, payload: unknown) {
  return commandSchema.parse({ protocolVersion: { major: 1, minor: 0 }, name: 'design.execute', commandId: createStableId(), correlation: { requestId: createStableId() }, ...scope, issuedAt: new Date().toISOString(), payload: designRequestSchema.parse(payload) });
}
