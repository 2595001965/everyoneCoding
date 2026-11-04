import { DesktopBuildService } from '@everyonecode/remote-build';
import { commandResultSchema, toContractError, type Command } from '@everyonecode/contracts';
import type { StorageScope } from '@everyonecode/storage/protocol';
import type { ProjectService } from '@everyonecode/projects';

// Thin IPC adapter: the runner protocol, idempotency and recovery rules live in
// @everyonecode/remote-build so they stay in one reviewed place.
let service: DesktopBuildService | undefined;
export function buildsExecute(scope: StorageScope, command: Command, projects: ProjectService) {
  service ??= new DesktopBuildService(target => projects.settings(target).value?.root);
  return service.execute(scope, command.payload).then(
    value => commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: true, value }),
    error => commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: toContractError(error) }),
  );
}