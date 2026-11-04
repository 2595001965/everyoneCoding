import { mkdir, writeFile, rename } from 'node:fs/promises';
import { resolve } from 'node:path';
import { commandResultSchema, commandSchema, toContractError, fail, jsonValue, type Command } from '@everyonecode/contracts';
import { requestSchema, responseSchema, viewSchema, diagnosticSchema } from '@everyonecode/providers/protocol';
import { diagnoseProvider } from '@everyonecode/providers/diagnostics';
import { SecretVault, SecretFailure } from '@everyonecode/secrets';
export class ProviderHost {
  #diagnostics = new Map<number, AbortController>();
  #writes = new Set<string>();
  constructor(readonly vault: SecretVault, readonly evidenceRoot: string) {}
  close(windowId: number) { this.#diagnostics.get(windowId)?.abort(); }
  async execute(windowId: number, input: unknown, exchange: (command: Command) => Promise<unknown>) {
    const command = commandSchema.parse(input);
    let diagnosticController: AbortController | undefined;
    const call = async (payload: unknown) => {
      const result = commandResultSchema.parse(await exchange({ ...command, payload: jsonValue.parse(payload) }));
      if (!result.ok) throw Object.assign(new Error(result.error.message), { contractError: result.error });
      return viewSchema.parse(result.value);
    };
    try {
      const request = requestSchema.parse(command.payload); let diagnostic;
      if (request.action === 'cancel-diagnostic') this.close(windowId);
      if (request.action === 'diagnose') {
        if (this.#diagnostics.has(windowId)) fail('CONFLICT', '$.diagnostic', '诊断正在运行；先取消或等待完成');
        diagnosticController = new AbortController(); this.#diagnostics.set(windowId, diagnosticController);
      }
      const view = await call({ action: 'read' });
      if (request.action === 'write-credential' || request.action === 'clear-credential' || request.action === 'diagnose') {
        const provider = view.providers.find(p => p.ref.stableId === request.providerId);
        if (!provider) fail('CONFLICT', '$.providerId', 'Provider 不属于当前身份或已停用');
        if (request.action !== 'diagnose' && view.catalog?.snapshot?.directory.providers.some(p => p.id === request.providerId)) fail('CONFLICT', '$.catalog', '远程渠道只读；平台登录/网关凭据由账户功能接入，不能写入上游密钥');
        const owner = { identityId: command.identityId, providerId: request.providerId };
        if (request.action === 'diagnose') {
          const controller = diagnosticController!;
          try { const secret = provider.credentialRef ? await this.vault.read(owner, provider.credentialRef) : undefined;
            diagnostic = await diagnoseProvider(provider, secret, controller.signal);
            const directory = resolve(this.evidenceRoot, command.identityId); await mkdir(directory, { recursive: true });
            const target = resolve(directory, provider.ref.stableId + '.json'); const temp = target + '.' + command.commandId + '.pending';
            await writeFile(temp, JSON.stringify(diagnosticSchema.parse(diagnostic), null, 2)); await rename(temp, target);
          } finally { if (this.#diagnostics.get(windowId) === controller) this.#diagnostics.delete(windowId); }
        } else {
          if (provider.ref.version !== request.expectedVersion) fail('CONFLICT', '$.expectedVersion', 'Provider 配置已变化；先重新读取，未写入凭据');
          const lock = command.identityId + ':' + request.providerId;
          if (this.#writes.has(lock)) fail('CONFLICT', '$.credential', '凭据正在保存；稍后读取');
          this.#writes.add(lock); let ref: string | undefined;
          try { if (request.action === 'write-credential') ref = await this.vault.put(owner, request.secret);
            await call({ action: 'attach-credential', providerId: request.providerId, expectedVersion: request.expectedVersion, credentialRef: ref ?? null });
          }
            // An IPC timeout/disconnect may occur after SQLite commits. Retain the
            // immutable ciphertext; deleting it would break a committed reference.
            // Re-read configuration before replacing anything. Orphans are encrypted.
          finally { this.#writes.delete(lock); }
        }
      } else if (request.action !== 'cancel-diagnostic') await call(request);
      const final = await call(request.action === 'resolve' ? request : { action: 'read' });
      return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: true, value: responseSchema.parse({ schemaVersion: 1, view: final, vaultAvailable: this.vault.available(), ...(diagnostic ? { diagnostic } : {}) }) });
    } catch (error) {
      const contract = error instanceof SecretFailure ? { code: 'UNAVAILABLE', message: error.message, retryable: false } : error && typeof error === 'object' && 'contractError' in error ? error.contractError : toContractError(error);
      return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: contract });
    } finally { if (diagnosticController && this.#diagnostics.get(windowId) === diagnosticController) this.#diagnostics.delete(windowId); }
  }
}
