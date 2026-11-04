import { commandSchema, commandResultSchema, fail, type CommandResult } from '@everyonecode/contracts';
import { createStableId } from '@everyonecode/domain';
import { storageError } from '@everyonecode/storage/service';
import type { StorageScope } from '@everyonecode/storage';
import { MemoryCenter } from './index.js';
import { memoryRequestSchema } from './protocol.js';
export function memoryCommand(scope: StorageScope, payload: unknown) {
  return commandSchema.parse({ protocolVersion: { major: 1, minor: 0 }, name: 'memory.execute', commandId: createStableId(), correlation: { requestId: createStableId() }, ...scope, issuedAt: new Date().toISOString(), payload: memoryRequestSchema.parse(payload) });
}
export function executeMemory(center: MemoryCenter, scope: StorageScope, input: unknown): CommandResult {
  const command = commandSchema.parse(input);
  try {
    if (command.name !== 'memory.execute' || command.identityId !== scope.identityId || command.projectId !== scope.projectId) fail('CONFLICT', '$.scope', 'Memory command must match the active identity/project');
    return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: true, value: center.execute(scope, command.payload) });
  } catch (error) { return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: storageError(error) }); }
}
