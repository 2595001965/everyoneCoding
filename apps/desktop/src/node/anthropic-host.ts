import {ContractValidationError} from '@everyonecode/contracts';
import { createHash } from 'node:crypto';
import { mkdir, open, readFile, readdir, rename } from 'node:fs/promises';
import { resolve } from 'node:path';
import { commandResultSchema, fail, jsonValue, toContractError, type Command, type JsonValue } from '@everyonecode/contracts';
import { resolvedSchema, viewSchema } from '@everyonecode/providers/protocol';
import { streamAnthropic, validateAnthropicRequest } from '@everyonecode/providers/anthropic';
import { anthropicRequestSchema, anthropicViewSchema, recordSchema, type AnthropicRecord } from '@everyonecode/providers/anthropic/protocol';
import { SecretVault, SecretFailure } from '@everyonecode/secrets';
import type { StorageScope } from '@everyonecode/storage/protocol';
import { actual, estimateTokens } from '@everyonecode/usage';
function key(scope: StorageScope) { return scope.identityId + '/' + (scope.projectId ?? 'identity'); }
// Exact credentials are removed before disk/UI. Delta fragments are masked by
// the adapter; IDs and hashes must not be altered by partial-prefix masking.
function redact(value: JsonValue, secret?: string): JsonValue {
  if (typeof value === 'string' && secret) return value.split(secret).join('[REDACTED]');
  if (Array.isArray(value)) return value.map(item => redact(item, secret));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, redact(item, secret)])); return value;
}
function safeRecord(record: AnthropicRecord, secret?: string): AnthropicRecord {
  // Never redact trusted local UUIDs/configuration hashes as if they were output.
  const copy = structuredClone(record);
  copy.events = copy.events.map(event => ({ ...event, payload: redact(event.payload, secret) }));
  if (copy.outcome) copy.outcome = jsonValue.parse(redact(jsonValue.parse(copy.outcome), secret)) as typeof copy.outcome;
  for (const attempt of copy.attempts) attempt.usage = jsonValue.parse(redact(jsonValue.parse(attempt.usage), secret)) as typeof attempt.usage;
  return recordSchema.parse(copy);
}
export class AnthropicHost {
  #active = new Map<string, { windowId: number; id: string; controller: AbortController }>();
  #starting = new Set<string>();
  #writes = new Map<string, Promise<unknown>>();
  constructor(readonly vault: SecretVault, readonly directory: string) {}
  get busy() { return this.#active.size > 0 || this.#starting.size > 0 || this.#writes.size > 0; }
  close(windowId: number) { for (const active of this.#active.values()) if (active.windowId === windowId) active.controller.abort(); }
  async readRecords(scope: StorageScope) {
    const folder = resolve(this.directory, key(scope)); let files: string[];
    try { files = await readdir(folder); } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []; throw error; }
    const records: AnthropicRecord[] = [];
    for (const file of files.filter(file => /^[0-9a-f-]{36}\.json$/.test(file))) { const record = await this.#read(scope, file.slice(0, -5)); if (record) records.push(record); }
    if (records.length > 100) throw new Error('调用记录超过容量；不返回截断的用量'); return records;
  }
  async #write(record: AnthropicRecord, secret?: string) {
    const target = resolve(this.directory, key(record.scope), record.logicalRequestId + '.json'); await mkdir(resolve(this.directory, key(record.scope)), { recursive: true });
    const safe = safeRecord(record, secret); const data = JSON.stringify(safe); if (data.length > 1000000) throw new Error('请求记录超出容量；停止调用并保留最后持久状态');
    const previous = this.#writes.get(target) ?? Promise.resolve();
    const pending = previous.catch(() => {}).then(async () => { const temporary = target + '.pending'; const handle = await open(temporary, 'w'); try { await handle.writeFile(data); await handle.sync(); } finally { await handle.close(); } await rename(temporary, target); });
    this.#writes.set(target, pending); try { await pending; return safe; } finally { if (this.#writes.get(target) === pending) this.#writes.delete(target); }
  }
  async #read(scope: StorageScope, id: string) {
    const target = resolve(this.directory, key(scope), id + '.json');
    // Windows cannot always replace an open file. Queue reads with writes so
    // telemetry polling cannot interrupt the persisted pre-send intention.
    const previous = this.#writes.get(target) ?? Promise.resolve(); const pending = previous.catch(() => {}).then(() => readFile(target, 'utf8')); this.#writes.set(target, pending);
    let source; try { source = await pending; } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined; throw error; }
    finally { if (this.#writes.get(target) === pending) this.#writes.delete(target); }
    if (source.length > 1000000) throw new Error('请求记录容量异常；保留原文件'); const record: AnthropicRecord = recordSchema.parse(JSON.parse(source));
    if (key(record.scope) !== key(scope) || record.logicalRequestId !== id) throw new Error('请求记录范围不匹配');
    if (record.state === 'running' && this.#active.get(key(scope))?.id !== id) { record.state = 'unknown'; record.recovered = true; record.updatedAt = new Date().toISOString(); record.message = '上次调用中断；先核对上游请求和工具结果，不自动重试'; for (const attempt of record.attempts) if (attempt.state === 'sending') attempt.state = 'unknown'; return this.#write(record); }
    return record;
  }
  async execute(windowId: number, command: Command, exchange: (command: Command) => Promise<unknown>) {
    try {
      const request = anthropicRequestSchema.parse(command.payload); const scope: StorageScope = { identityId: command.identityId, projectId: command.projectId }; const scopeKey = key(scope);
      let result: AnthropicRecord | undefined;
      if (request.action === 'anthropic-start') {
        if (this.#starting.has(scopeKey)) fail('CONFLICT', '$.scope', '此范围正在准备调用；读取已有请求'); this.#starting.add(scopeKey);
        try {
          const inputHash = createHash('sha256').update(JSON.stringify({ model: request.model, input: request.input, ...(request.accounting ? { accounting: request.accounting } : {}) })).digest('hex');
          result = await this.#read(scope, request.logicalRequestId);
          if (result) { if (result.inputHash !== inputHash) fail('CONFLICT', '$.logicalRequestId', '同一逻辑请求已绑定其他输入；禁止覆盖或重放'); }
          else {
            if (this.#active.has(scopeKey)) fail('CONFLICT', '$.scope', '此范围已有模型调用；先取消或等待');
            const response = commandResultSchema.parse(await exchange({ ...command, payload: { action: 'resolve', explicit: request.model } })); if (!response.ok) throw new Error('模型配置不可用；读取已保存配置');
            const view = viewSchema.parse(response.value); if (key(view.scope) !== scopeKey) fail('CONFLICT', '$.scope', '模型应答范围已变化；重新读取原范围'); const snapshot = resolvedSchema.parse(view.resolved);
            if (snapshot.provider.ref.identityId !== command.identityId || snapshot.model.ref.identityId !== command.identityId) fail('CONFLICT', '$.scope', '模型固定配置不属于当前身份');
            if (snapshot.model.model.endpointType !== 'anthropic-messages' || snapshot.model.model.configVersion !== request.model.configVersion) fail('CONFLICT', '$.model', '模型端点/配置已变化；重新选择并固定版本');
            const owner = { identityId: command.identityId, providerId: snapshot.provider.ref.stableId };
            const secret = snapshot.provider.credentialRef ? await this.vault.read(owner, snapshot.provider.credentialRef) : undefined;
            const address = snapshot.provider.settings!.baseUrl.replace(/\/$/, '') + '/messages';
            if (secret && (address.includes(secret) || request.model.modelId.includes(secret))) throw new Error('配置包含凭据；先修正地址和模型标识');
            // Reject unsupported/invalid input before acknowledging a running call:
            // the renderer retains its draft and no remote intention is necessary.
            validateAnthropicRequest(snapshot, request.input, secret);
            const folder = resolve(this.directory, scopeKey); await mkdir(folder, { recursive: true }); if ((await readdir(folder)).filter(name => name.endsWith('.json')).length >= 100) fail('LIMIT_EXCEEDED', '$.records', '此范围已有 100 份调用记录；保留记录并使用其他范围');
            const now = new Date().toISOString(); const record: AnthropicRecord = { schemaVersion: 1, scope, logicalRequestId: request.logicalRequestId, inputHash, model: snapshot.model.model, address, createdAt: now, updatedAt: now, state: 'running', events: [], attempts: [], message: '请求准备中；未知用量不会填 0', recovered: false, ...(snapshot.catalog ? { catalog: snapshot.catalog } : {}),
              usageContext: { accounting: request.accounting ?? { sessionId: request.logicalRequestId }, inputEstimate: estimateTokens(JSON.stringify(request.input)), contextLimit: snapshot.model.contextLimit, reservedOutput: actual(snapshot.provider.settings!.parameters.maxOutputTokens ?? 1024, '实际 max_tokens 预留') } };
            const controller = new AbortController(); this.#active.set(scopeKey, { windowId, id: request.logicalRequestId, controller });
            try { result = await this.#write(record); } catch (error) { this.#active.delete(scopeKey); throw error; }
            // Return immediately; UI polls the persisted record. Never replay on IPC loss.
            void (async () => {
              try {
                const outcome = await streamAnthropic(snapshot, request.input, secret, { policyContext: {scope,sessionId:record.usageContext!.accounting.sessionId,...(record.usageContext!.accounting.agentId?{agentId:record.usageContext!.accounting.agentId}:{})}, logicalRequestId: record.logicalRequestId, signal: controller.signal,
                  onAttempt: async attempt => { const index = record.attempts.findIndex(item => item.id === attempt.id); if (index < 0) record.attempts.push(attempt); else record.attempts[index] = attempt; record.updatedAt = new Date().toISOString(); await this.#write(record, secret); },
                  onEvent: async event => { record.events.push(event); const attempt = record.attempts.find(attempt => attempt.id === event.attemptId); if (attempt && event.payload && typeof event.payload === 'object' && !Array.isArray(event.payload)) { if (event.kind === 'response' && typeof event.payload.responseId === 'string') attempt.responseId = event.payload.responseId; if (event.kind === 'usage') attempt.usage = event.payload as typeof attempt.usage; } record.updatedAt = new Date().toISOString(); record.message = '正在接收模型事件；工具尚未交付'; await this.#write(record, secret); } });
                record.outcome = outcome; record.state = outcome.state; record.message = outcome.reason; record.updatedAt = new Date().toISOString(); await this.#write(record, secret);
              } catch (error) { record.state = record.attempts.length ? 'unknown' : 'failed'; record.message = !record.attempts.length&&error instanceof ContractValidationError&&error.issues.some(i=>i.path==='$.budget')?'预算保护阻止发送；共享预算不足、旧费用未知或未声明输出上限，先读取统计与预算核对':'配置、系统凭据、容量或记录写入失败；保留最后持久状态，读取并核对，不自动重试'; record.updatedAt = new Date().toISOString(); await this.#write(record, secret).catch(() => {}); }
              finally { if (this.#active.get(scopeKey)?.id === record.logicalRequestId) this.#active.delete(scopeKey); }
            })();
          }
        } finally { this.#starting.delete(scopeKey); }
      } else if (request.action === 'anthropic-cancel') { const active = this.#active.get(scopeKey); if (active?.id === request.logicalRequestId) { if (active.windowId !== windowId) fail('CONFLICT', '$.window', '仅发起窗口可取消调用'); active.controller.abort(); } result = await this.#read(scope, request.logicalRequestId); }
      else if (request.logicalRequestId) result = await this.#read(scope, request.logicalRequestId);
      let records = result ? [result] : [];
      if (request.action === 'anthropic-read' && !request.logicalRequestId) {
        const folder = resolve(this.directory, scopeKey); let files: string[] = []; try { files = await readdir(folder); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
        for (const file of files.filter(file => /^[0-9a-f-]{36}\.json$/.test(file))) { const record = await this.#read(scope, file.slice(0, -5)); if (record) records.push(record); }
        records = records.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 20);
      }
      return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: true, value: anthropicViewSchema.parse({ schemaVersion: 1, scope, records }) });
    } catch (error) { return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: error instanceof SecretFailure ? { code: 'UNAVAILABLE', message: error.message, retryable: false } : toContractError(error) }); }
  }
}
