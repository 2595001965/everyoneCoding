import { mkdir, readFile, open, rename, lstat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { commandSchema, commandResultSchema, fail, toContractError, ContractValidationError, entitySchemas, sameCatalogModel, type ModelRef, type UsageRecord, type PriceVersion } from '@everyonecode/contracts';
import { createStableId } from '@everyonecode/domain';
import { scopeSchema, type StorageScope } from '@everyonecode/storage/protocol';
import type { LocalStore } from '@everyonecode/storage';
import { pricingRequestSchema, pricingViewSchema, persistedSchema, sourceSchema, type PricingView } from './protocol.js';
import { calculateQuote, chooseSource } from './index.js';
import { fetchOfficialPrice } from './official.js';
type Input = { usage: UsageRecord; price?: PriceVersion; source?: string; expiresAt?: string };
export class PricingRepository {
  #queues = new Map<string, Promise<unknown>>(); #controllers = new Map<string, AbortController>(); #messages = new Map<string, string>();
  constructor(readonly directory: string) {}
  key(input: StorageScope) { const scope = scopeSchema.parse(input); return scope.identityId + '/' + (scope.projectId ?? 'identity'); }
  file(scope: StorageScope) { return resolve(this.directory, this.key(scope), 'pricing-v1.json'); }
  async read(scope: StorageScope) {
    const file = this.file(scope); let bytes: Buffer;
    try { const stat = await lstat(file); if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 4000000) throw new Error('费用文件类型或容量不受支持'); bytes = await readFile(file); }
    catch (error) { if ((error as { code?: string }).code === 'ENOENT') return persistedSchema.parse({ schemaVersion: 1, scope, version: 0, sources: [], origins: [], quotes: [] }); throw error; }
    if (bytes.length > 4000000) throw new Error('费用文件超过容量'); const state = persistedSchema.parse(JSON.parse(bytes.toString('utf8')));
    if (JSON.stringify(state.scope) !== JSON.stringify(scope)) throw new Error('费用文件身份/项目不匹配');
    if (new Set(state.quotes.map(q => q.attemptId)).size !== state.quotes.length || state.quotes.some(q => JSON.stringify(q.scope) !== JSON.stringify(scope)) || new Set(state.sources.map(s => s.price.id)).size !== state.sources.length) throw new Error('重复或越界费用快照');
    return state;
  }
  async write(scope: StorageScope, state: ReturnType<typeof persistedSchema.parse>) {
    const bytes = JSON.stringify(persistedSchema.parse(state), null, 2); if (Buffer.byteLength(bytes) > 4000000) throw new Error('费用快照容量已满；保留历史，未截断');
    const file = this.file(scope); await mkdir(resolve(file, '..'), { recursive: true }); const temp = file + '.' + createStableId() + '.pending'; const handle = await open(temp, 'wx'); try { await handle.writeFile(bytes); await handle.sync(); } finally { await handle.close(); } await rename(temp, file);
  }
  serial<T>(scope: StorageScope, work: () => Promise<T>): Promise<T> { const key = this.key(scope), previous = this.#queues.get(key) ?? Promise.resolve(); const current = previous.catch(() => {}).then(work); this.#queues.set(key, current); void current.finally(() => { if (this.#queues.get(key) === current) this.#queues.delete(key); }).catch(() => {}); return current; }
  cancel(scope: StorageScope) { this.#controllers.get(this.key(scope))?.abort(); }
  async execute(store: LocalStore, active: StorageScope, input: unknown, records: Input[] = [], models: ModelRef[] = []) {
    const command = commandSchema.parse(input);
    try {
      if (command.name !== 'providers.execute' || command.identityId !== active.identityId || command.projectId !== active.projectId) fail('CONFLICT', '$.scope', '费用请求范围已变化'); store.revision(active);
      const request = pricingRequestSchema.parse(command.payload), key = this.key(active);
      if (request.action === 'pricing-cancel') this.cancel(active);
      if (request.action === 'pricing-sync-official') {
        if (!models.some(model => JSON.stringify(model) === JSON.stringify(request.model))) fail('CONFLICT', '$.model', '模型配置已变化；重新读取后核验');
        if (this.#controllers.has(key)) fail('CONFLICT', '$.pricing', '同步正在进行；等待或取消');
        const controller = new AbortController(); this.#controllers.set(key, controller);
        try {
          const before = await this.serial(active, () => this.read(active)); if (before.version !== request.expectedVersion) fail('CONFLICT', '$.version', '价格资料已变化；重新读取，保留草稿');
          const origin = before.origins.filter(o => JSON.stringify(o.model) === JSON.stringify(request.model)).at(-1); if (!origin) throw new Error('先明确确认原厂模型身份，不能按同名套价');
          const result = await fetchOfficialPrice(origin, request.model, before.sources.filter(s => sameCatalogModel(s.price.model, request.model)).length + 1, controller.signal);
          await this.serial(active, async () => { const latest = { ...await this.read(active) }; if (latest.version !== before.version) throw new Error('同步期间配置变化；结果未保存，请重新核对'); if (controller.signal.aborted) throw new Error('同步已取消，原价格保留');
            latest.sources.push(result.source); latest.version++; await this.write(active, latest); }); this.#messages.set(key, '官网同步已保存，原文摘要与抓取时间可核对；仅后续请求使用');
        } catch (error) { this.#messages.set(key, '同步失败：' + (controller.signal.aborted ? '已取消或超时' : String(error)) + '；原价格保留，人工核验后重试'); throw error; }
        finally { this.#controllers.delete(key); }
      }
      const view = await this.serial(active, async () => {
        const state = { ...await this.read(active) }, problems: string[] = []; let changed = false;
        if (request.action === 'pricing-save-local' || request.action === 'pricing-confirm-origin') {
          if (this.#controllers.has(key)) throw new Error('同步进行中；先取消再保存');
          if (state.version !== request.expectedVersion) fail('CONFLICT', '$.version', '价格资料已变化；重新读取，保留草稿');
          if (!models.some(model => JSON.stringify(model) === JSON.stringify(request.model))) fail('CONFLICT', '$.model', '模型配置不属于当前身份/目录或已变化');
          const now = new Date().toISOString();
          if (request.action === 'pricing-confirm-origin') state.origins.push({ model: request.model, vendor: request.vendor, upstreamModelId: request.upstreamModelId, confirmedAt: now, evidence: request.evidence });
          else state.sources.push(sourceSchema.parse({ kind: 'local', price: { schemaVersion: 1, id: createStableId(), model: request.model, version: state.sources.filter(s => sameCatalogModel(s.price.model, request.model)).length + 1, effectiveFrom: now, publishedAt: now, source: request.evidence, rules: request.rules }, capturedAt: now, evidence: request.evidence }));
          changed = true; this.#messages.set(key, '价格资料已保存；从现在生效，历史费用快照保持');
        }
        if (request.action === 'pricing-read') {
          const seen = new Map<string, string>();
          for (const item of records) {
            const usage = entitySchemas.usage.parse(item.usage); if (usage.ref.identityId !== active.identityId || usage.ref.projectId !== active.projectId) throw new Error('用量范围不匹配');
            if (usage.usageInfo?.origin !== 'live' || usage.usageInfo.state === 'sending') continue;
            const hash = createHash('sha256').update(JSON.stringify({ model: usage.model, raw: usage.rawUsage ?? null, normalized: usage.normalized })).digest('hex');
            const upstream = JSON.stringify([usage.model.providerId, usage.model.endpointType, usage.upstreamRequestId ?? usage.attemptId]); const duplicate = seen.get(upstream);
            if (duplicate) { if (duplicate !== hash) throw new Error('重复上游请求的用量不一致'); continue; } seen.set(upstream, hash);
            const old = state.quotes.find(q => q.attemptId === usage.attemptId || q.upstreamRequestId && q.upstreamRequestId === usage.upstreamRequestId && sameCatalogModel(q.model, usage.model) && q.model.endpointType === usage.model.endpointType); if (old) { if (old.usageHash !== hash || old.attemptId === usage.attemptId && old.requestAt !== usage.timestamp) problems.push('历史用量已变化：' + usage.attemptId + '；旧费用保持，需核对原日志'); continue; }
            const fixed = item.price ? sourceSchema.parse({ kind: 'server', price: item.price, capturedAt: usage.timestamp, evidence: item.source ?? item.price.source, ...(item.expiresAt ? { expiresAt: item.expiresAt } : {}) }) : undefined;
            const origin = state.origins.filter(o => JSON.stringify(o.model) === JSON.stringify(usage.model) && Date.parse(o.confirmedAt) <= Date.parse(usage.timestamp)).at(-1);
            const eligibleSources = state.sources.filter(s => s.kind !== 'official' || origin && s.origin?.upstreamModelId === origin.upstreamModelId && s.origin?.confirmedAt === origin.confirmedAt);
            state.quotes.push(calculateQuote(usage, chooseSource(usage, eligibleSources, fixed), hash)); changed = true;
          }
        }
        if (changed) { state.version++; await this.write(active, state); }
        return pricingViewSchema.parse({ ...state, busy: this.#controllers.has(key), message: (request.action === 'pricing-read' ? '当前范围费用已读取；全部为未结算计价快照。' + (this.#messages.get(key) ?? '') : this.#messages.get(key) ?? '当前范围费用已读取；全部为未结算计价快照').slice(0, 1000), problems });
      });
      return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: true, value: view });
    } catch (error) { return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: error instanceof ContractValidationError ? toContractError(error) : { code: 'UNAVAILABLE', message: ('费用操作未完成：' + (error instanceof Error ? error.message : '未知失败') + '；保留原文件，重新读取核对后重试').slice(0, 1000), retryable: true } }); }
  }
}
export type { PricingView };
