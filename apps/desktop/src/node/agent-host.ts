import { commandResultSchema, commandSchema, contractErrorSchema, fail, toContractError, type Command } from '@everyonecode/contracts';
import { AgentRuntime, requestSchema } from '@everyonecode/agent-runtime';
import { resolvedSchema, viewSchema } from '@everyonecode/providers/protocol';
import type { StorageScope } from '@everyonecode/storage/protocol';
import type { SecretVault } from '@everyonecode/secrets';
import { createStableId } from '@everyonecode/domain';
import { extractionCommand } from '@everyonecode/memory/extraction';
import { contextCommand, viewSchema as contextViewSchema } from '@everyonecode/context/protocol';
import { skillCommand, viewSchema as skillViewSchema } from '@everyonecode/skills/protocol';
export class AgentHost {
  readonly runtime: AgentRuntime;
  #owners = new Map<string, number>();
  #exchange = new Map<string, { storage: (command: Command) => Promise<unknown>; gateway: (payload: unknown) => Promise<unknown> }>();
  constructor(vault: SecretVault, directory: string) {
    this.runtime = new AgentRuntime(directory, {
      skills: async (scope, payload) => {
        const exchange = this.#exchange.get(JSON.stringify(scope)); if (!exchange) fail('CONFLICT', '$.skills', 'skill 宿主不可用；保留原会话');
        const command = skillCommand(scope, payload), result = commandResultSchema.parse(await exchange.storage(command));
        if (result.commandId !== command.commandId || result.correlation.requestId !== command.correlation.requestId) fail('CONFLICT', '$.correlation', 'skill 响应关联不匹配');
        if (!result.ok) fail('CONFLICT', '$.skills', result.error.issues?.map(i => i.message).join('；') || result.error.message);
        const view = skillViewSchema.parse(result.value); if (JSON.stringify(view.scope) !== JSON.stringify(scope)) fail('CONFLICT', '$.scope', 'skill 响应范围变化'); return view;
      },
      context: async (scope, id) => {
        const exchange = this.#exchange.get(JSON.stringify(scope)); if (!exchange) fail('CONFLICT', '$.context', '上下文宿主不可用；读取固定快照');
        const command = contextCommand(scope, { action: 'validate', id }), result = commandResultSchema.parse(await exchange.storage(command));
        if (result.commandId !== command.commandId || result.correlation.requestId !== command.correlation.requestId) fail('CONFLICT', '$.correlation', '上下文应答不匹配');
        if (!result.ok) fail('CONFLICT', '$.context', result.error.issues?.map(i => i.message).join('；') || result.error.message);
        return contextViewSchema.parse(result.value).current;
      },
      resolve: async (scope, explicit) => {
        const exchange = this.#exchange.get(JSON.stringify(scope)); if (!exchange) fail('CONFLICT', '$.window', '窗口未绑定会话宿主');
        const command = commandSchema.parse({ protocolVersion: { major: 1, minor: 0 }, commandId: createStableId(), correlation: { requestId: createStableId() }, name: 'providers.execute', ...scope, issuedAt: new Date().toISOString(), payload: { action: 'resolve', ...(explicit ? { explicit } : {}) } });
        const response = commandResultSchema.parse(await exchange.storage(command)); if (!response.ok) fail('CONFLICT', '$.model', response.error.message);
        const view = viewSchema.parse(response.value); if (JSON.stringify(view.scope) !== JSON.stringify(scope)) fail('CONFLICT', '$.scope', '配置范围已变化'); return resolvedSchema.parse(view.resolved);
      },
      credential: snapshot => snapshot.provider.credentialRef ? vault.read({ identityId: snapshot.provider.ref.identityId, providerId: snapshot.provider.ref.stableId }, snapshot.provider.credentialRef) : Promise.resolve(undefined),
      memory: async (scope, payload) => {
        const exchange = this.#exchange.get(JSON.stringify(scope)); if (!exchange) fail('CONFLICT', '$.window', '记忆宿主不可用；先读取原结果');
        const command = extractionCommand(scope, payload), result = commandResultSchema.parse(await exchange.storage(command));
        if (result.commandId !== command.commandId || result.correlation.requestId !== command.correlation.requestId) fail('CONFLICT', '$.correlation', '记忆提取应答不匹配');
        if (!result.ok) fail('CONFLICT', '$.memory', '记忆提取后台检查失败；核对来源、设置与原请求'); return result.value;
      },
      gateway: async (scope, payload) => {
        const exchange = this.#exchange.get(JSON.stringify(scope)); if (!exchange) fail('CONFLICT', '$.window', '工具宿主不可用；保留已记录意图');
        const result = await exchange.gateway(payload);
        if (result && typeof result === 'object' && 'runtimeError' in result) {
          const error = contractErrorSchema.parse(result.runtimeError); const detail = error.issues?.map(issue => issue.path + ': ' + issue.message).join('；') || error.message;
          fail('CONFLICT', '$.runtime', detail.slice(0, 900));
        }
        return result;
      }
    });
  }
  async execute(windowId: number, command: Command, scope: StorageScope, storage: (command: Command) => Promise<unknown>, gateway: (payload: unknown) => Promise<unknown>) {
    try {
      const request = requestSchema.parse(command.payload), id = JSON.stringify(scope);
      if (request.action !== 'read') { const owner = this.#owners.get(id); if (owner !== undefined && owner !== windowId) fail('CONFLICT', '$.window', '会话由另一窗口管理；请在原窗口操作'); this.#owners.set(id, windowId); }
      if (!this.#owners.has(id) || this.#owners.get(id) === windowId) this.#exchange.set(id, { storage, gateway });
      return await this.runtime.execute(command, scope);
    } catch (error) { return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: toContractError(error) }); }
  }
  close(windowId: number) {
    const owned = [...this.#owners].filter(([, owner]) => owner === windowId); if (!owned.length) return;
    // Abort while gateway routes still exist, so a running Runtime command can be stopped.
    void Promise.all(owned.map(([id]) => this.runtime.close(JSON.parse(id)))).finally(() => { for (const [id] of owned) { this.#owners.delete(id); this.#exchange.delete(id); } });
  }
}
