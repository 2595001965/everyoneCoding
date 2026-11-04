import { commandSchema, commandResultSchema, fail, toContractError, type CommandResult } from '@everyonecode/contracts';
import { createStableId } from '@everyonecode/domain';
import type { StorageScope } from '@everyonecode/storage/protocol';
import { JobRunner } from './index.js';
import { runtimeRequestSchema, runtimeViewSchema, type JobPlan } from './protocol.js';
export class RuntimeService {
  constructor(readonly runner: JobRunner) {}
  view(scope: StorageScope, extras: { plan?: JobPlan; events?: ReturnType<JobRunner['events']> } = {}) {
    return runtimeViewSchema.parse({ schemaVersion: 1, scope, roots: this.runner.policy.roots, tools: Object.keys(this.runner.policy.tools), jobs: this.runner.list(scope), events: extras.events ?? [],
      ...(extras.plan ? { plan: extras.plan } : {}), boundary: 'policy_only_no_os_sandbox' });
  }
  execute(input: unknown, activeScope: StorageScope): CommandResult {
    const command = commandSchema.parse(input);
    try {
      if (command.name !== 'runtime.execute' || command.identityId !== activeScope.identityId || command.projectId !== activeScope.projectId) fail('CONFLICT', '$.scope', 'Command must match the currently selected local project');
      const request = runtimeRequestSchema.parse(command.payload); let plan; let events;
      if ('spec' in request && (request.spec.scope.identityId !== activeScope.identityId || request.spec.scope.projectId !== activeScope.projectId)) fail('CONFLICT', '$.spec.scope', 'Execution plan is outside the active scope');
      switch (request.action) {
        case 'list': break;
        case 'prepare': plan = this.runner.prepare(request.spec); break;
        case 'authorize-submit': { const grant = this.runner.authorize(request.spec, request.digest); this.runner.submit(request.spec, grant, request.resume); break; }
        case 'cancel': this.runner.cancel(activeScope, request.jobId); break;
        case 'events': events = this.runner.events(activeScope, request.jobId, request.after); break;
      }
      return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: true, value: this.view(activeScope, { ...(plan ? { plan } : {}), ...(events ? { events } : {}) }) });
    } catch (error) { return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: toContractError(error) }); }
  }
}
export function runtimeCommand(scope: StorageScope, payload: unknown) {
  return commandSchema.parse({ protocolVersion: { major: 1, minor: 0 }, name: 'runtime.execute', commandId: createStableId(), correlation: { requestId: createStableId() },
    identityId: scope.identityId, projectId: scope.projectId, issuedAt: new Date().toISOString(), payload });
}
