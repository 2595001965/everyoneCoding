import { randomUUID } from 'node:crypto';
import type { StableId } from '@everyonecode/contracts';
import type { Pool, PoolClient } from 'pg';
import { catalogStateSchema, entitySchemas, ledgerCurrencySchema, literal, modelRefSchema, object, optional, stableIdSchema, text, union, type UsageRecord } from '@everyonecode/contracts';
import { normalizeUsage } from '@everyonecode/usage';
import { streamOpenAI } from '@everyonecode/providers/openai';
import { inputSchema as openAIInputSchema, outcomeSchema as openAIOutcomeSchema } from '@everyonecode/providers/openai/protocol';
import { streamAnthropic } from '@everyonecode/providers/anthropic';
import { inputSchema as anthropicInputSchema, outcomeSchema as anthropicOutcomeSchema } from '@everyonecode/providers/anthropic/protocol';
import { AccountError, AccountService, type Principal } from '../../accounts/service.js';
import { catalogReady } from '../catalog/migration.js';
import { LedgerService } from '../ledger/service.js';
import { gatewayReady } from './migration.js';
import { GatewayService, GatewayConflict } from './service.js';
export const gatewayInputSchema = union(openAIInputSchema, anthropicInputSchema);
export const gatewayInvokeSchema = object({ schemaVersion: literal(1), model: modelRefSchema, currency: ledgerCurrencySchema,
  budgetId: stableIdSchema, budgetLimit: text(1, 39, /^(?:0|[1-9]\d{0,23})(?:\.\d{1,12})?$/), maximum: text(1, 39, /^(?:0|[1-9]\d{0,23})(?:\.\d{1,12})?$/),
  logicalRequestId: optional(stableIdSchema), input: gatewayInputSchema, fallback: optional(union(literal(true), literal(false))) });
export const gatewayReconcileSchema = object({ schemaVersion: literal(1), attemptId: stableIdSchema, evidence: text(3, 500) });
export type GatewayInvoke = ReturnType<typeof gatewayInvokeSchema.parse>;
type CatalogModel = { id: StableId; name: string; enabled: boolean; model: { providerId: StableId; modelId: string; endpointType: 'openai-chat' | 'openai-responses' | 'anthropic-messages'; configVersion: number }; contextLimit: unknown; settings: { schemaVersion: number; capabilities: Record<string, unknown>; outputLimit: unknown; requestsPerMinute: unknown; tokensPerMinute: unknown; budget: unknown } };
type CatalogProvider = { id: StableId; name: string; enabled: boolean; configVersion: number; endpointTypes: string[]; settings?: { schemaVersion: number; baseUrl: string; authentication: string; timeoutMs: number; retries: number; parameters: Record<string, unknown> } };
export type GatewayEvent = { sequence: number; kind: string; payload: unknown };
export class GatewayRunner {
  constructor(readonly pool: Pool, readonly gateway: GatewayService, readonly ledger: LedgerService) {}
  private async directory(client: PoolClient) {
    if (!await catalogReady(client) || !await gatewayReady(client)) throw new AccountError('UNAVAILABLE');
    return catalogStateSchema.parse((await client.query('SELECT directory FROM platform_catalog_state WHERE singleton=true FOR SHARE')).rows[0].directory);
  }
  // Resolve the pinned channel; fallback only to the single unambiguous same-model channel when explicitly allowed.
  private pick(directory: ReturnType<typeof catalogStateSchema.parse>, model: GatewayInvoke['model'], allowFallback: boolean) {
    const live = (m: CatalogModel) => m.enabled && (directory.providers as CatalogProvider[]).some(p => p.id === m.model.providerId && p.enabled && p.settings);
    const primary = (directory.models as unknown as CatalogModel[]).find(m => m.model.providerId === model.providerId && m.model.modelId === model.modelId && m.model.endpointType === model.endpointType);
    if (primary && live(primary)) {
      const provider = (directory.providers as CatalogProvider[]).find(p => p.id === primary.model.providerId)!;
      if (primary.model.configVersion !== provider.configVersion || !provider.endpointTypes.includes(primary.model.endpointType)) throw new GatewayConflict('模型配置已失效；重新解析当前模型，禁止静默切换渠道。');
      return { model: primary, provider, fallback: false };
    }
    if (!allowFallback) throw new GatewayConflict('模型配置已失效；重新解析当前模型，禁止静默切换渠道。');
    const same = (directory.models as unknown as CatalogModel[]).filter(m => live(m) && m.model.modelId === model.modelId && m.model.endpointType === model.endpointType && m.model.providerId !== model.providerId
      && m.model.configVersion === (directory.providers as CatalogProvider[]).find(p => p.id === m.model.providerId)!.configVersion);
    if (same.length !== 1) throw new GatewayConflict('备用路由不唯一或不可用；需用户明确选择渠道，不能静默切换。');
    return { model: same[0]!, provider: (directory.providers as CatalogProvider[]).find(p => p.id === same[0]!.model.providerId)!, fallback: true };
  }
  private snapshot(model: CatalogModel, provider: CatalogProvider, identityId: string) {
    const providerEntity = entitySchemas.provider.parse({ schemaVersion: 1, ref: { identityId, projectId: null, kind: 'provider', stableId: provider.id, version: 1 },
      name: provider.name, source: 'official', endpointTypes: provider.endpointTypes, configVersion: provider.configVersion, settings: provider.settings });
    const modelEntity = entitySchemas.model.parse({ schemaVersion: 1, ref: { identityId, projectId: null, kind: 'model', stableId: model.id, version: 1 },
      name: model.name, model: { ...model.model }, contextLimit: model.contextLimit, settings: model.settings });
    return { schemaVersion: 1 as const, layer: 'session' as const, model: modelEntity, provider: providerEntity, remoteStale: false, pinnedAt: new Date().toISOString() };
  }
  private toUsageRecord(endpoint: 'openai-chat' | 'openai-responses' | 'anthropic-messages', model: GatewayInvoke['model'], logicalId: string, attemptId: string, upstreamId: string | undefined, startedAt: string, raw: unknown, ownerId: string): UsageRecord | null {
    const normalized = normalizeUsage(endpoint, raw as Record<string, unknown>);
    if (!upstreamId || normalized.totalInput.status !== 'actual' || normalized.totalOutput.status !== 'actual') return null;
    const url = undefined;
    void url;
    return entitySchemas.usage.parse({ schemaVersion: 1, ref: { identityId: ownerId, projectId: null, kind: 'usage', stableId: attemptId, version: 1 }, name: '网关上游用量', model,
      logicalRequestId: logicalId, attemptId, upstreamRequestId: upstreamId, correlation: { requestId: logicalId, logicalRequestId: logicalId, attemptId },
      rawUsage: raw as UsageRecord['rawUsage'], normalized: { input: normalized.normalized.input, output: normalized.normalized.output, ...(normalized.normalized.cacheRead ? { cacheRead: normalized.normalized.cacheRead } : {}), ...(normalized.normalized.cacheWrite ? { cacheWrite: normalized.normalized.cacheWrite } : {}), total: normalized.normalized.total },
      timestamp: startedAt, usageInfo: { schemaVersion: 1, origin: 'live', accounting: { sessionId: logicalId }, state: 'completed', totalInput: normalized.totalInput, totalOutput: normalized.totalOutput, reasoning: normalized.reasoning,
        outputEstimate: { status: 'unknown', reason: '网关使用上游实际用量' }, context: { accounting: { sessionId: logicalId }, inputEstimate: normalized.totalInput, contextLimit: { status: 'unknown', reason: '网关未固定上下文上限' }, reservedOutput: { status: 'unknown', reason: '网关未固定输出预留' } },
        startedAt, observedAt: new Date().toISOString(), sourceSequence: 1, issues: normalized.issues } });
  }
  // Full trusted invoke: reserve -> upstream stream -> settle. Returns scrubbed outcome + settlement.
  async invoke(input: unknown, principal: Principal, requestId: string, signal: AbortSignal, onEvent?: (event: GatewayEvent) => Promise<void>) {
    const body = gatewayInvokeSchema.parse(input);
    stableIdSchema.parse(requestId);
    const logicalId = body.logicalRequestId ?? randomUUID();
    const attemptId = randomUUID();
    const startedAt = new Date().toISOString();
    const client = await this.pool.connect();
    let resolved: { model: CatalogModel; provider: CatalogProvider; fallback: boolean };
    let secret: string | undefined;
    let snapshot: ReturnType<GatewayRunner['snapshot']>;
    try {
      await client.query('BEGIN');
      resolved = this.pick(await this.directory(client), body.model, body.fallback === true);
      await this.gateway.checkQuota(client, principal.account.userId, JSON.stringify([resolved.model.model.providerId, resolved.model.model.modelId]), 60);
      const existing = (await client.query('SELECT attempt_id,state FROM platform_gateway_calls WHERE logical_id=$1 AND user_id=$2', [logicalId, principal.account.userId])).rows[0];
      if (existing) throw new GatewayConflict('该逻辑请求已有网关调用 ' + existing.attempt_id + '（' + existing.state + '）；用原调用标识查询，不要盲目重放。');
      secret = (await client.query('SELECT secret FROM platform_gateway_secrets WHERE provider_id=$1', [resolved.provider.id])).rows[0]?.secret as string | undefined;
      if (resolved.provider.settings!.authentication !== 'none' && !secret) throw new GatewayConflict('上游凭据尚未由运营配置；调用未发出。');
      await this.ledger.reserve({ schemaVersion: 1, userId: principal.account.userId, currency: body.currency, attemptId, logicalRequestId: logicalId,
        budgetId: body.budgetId, budgetLimit: body.budgetLimit, maximum: body.maximum, model: { ...resolved.model.model }, startedAt }, requestId);
      await this.gateway.recordCall(client, { logicalId, attemptId, userId: principal.account.userId, providerId: resolved.provider.id, modelId: resolved.model.model.modelId, endpoint: resolved.model.model.endpointType, state: 'reserved', fallback: resolved.fallback, requestId });
      await new AccountService(this.pool).audit('gateway.invoke', 'allowed', 'OK', requestId, principal, client);
      await client.query('COMMIT');
      snapshot = this.snapshot(resolved.model, resolved.provider, principal.account.userId);
    } catch (error) { try { await client.query('ROLLBACK'); } catch { /* Already closed. */ } client.release(); throw error; }
    client.release();
    const events: GatewayEvent[] = [];
    let sequence = 0;
    const emit = async (kind: string, payload: unknown) => {
      const event = { sequence: ++sequence, kind, payload };
      events.push(event);
      if (onEvent) await onEvent(event);
    };
    const endpoint = resolved!.model.model.endpointType as 'openai-chat' | 'openai-responses' | 'anthropic-messages';
    const usedModel = { ...resolved!.model.model };
    const client2 = await this.pool.connect();
    try { await client2.query('BEGIN'); await this.gateway.recordCall(client2, { logicalId, attemptId, userId: principal.account.userId, providerId: resolved!.provider.id, modelId: usedModel.modelId, endpoint, state: 'streaming', fallback: resolved!.fallback, requestId }); await client2.query('COMMIT'); }
    catch { try { await client2.query('ROLLBACK'); } catch { /* ignore */ } } finally { client2.release(); }
    let outcome: { state: string; text?: unknown; tools?: unknown[]; usage?: { status: string; raw?: unknown }; reason?: unknown };
    let upstreamId: string | undefined;
    try {
      const seenUpstream = (attempt: { upstreamRequestId?: string }) => { if (attempt.upstreamRequestId) upstreamId = attempt.upstreamRequestId; };
      if (endpoint === 'anthropic-messages') {
        outcome = anthropicOutcomeSchema.parse(await streamAnthropic(snapshot!, body.input, secret, { logicalRequestId: logicalId, signal, onEvent: async e => { await emit(e.kind, e.payload); }, onAttempt: async a => { seenUpstream(a); await emit('attempt', { id: a.id, state: a.state }); } }));
      } else {
        outcome = openAIOutcomeSchema.parse(await streamOpenAI(snapshot!, body.input, secret, { logicalRequestId: logicalId, signal, onEvent: async e => { await emit(e.kind, e.payload); }, onAttempt: async a => { seenUpstream(a); await emit('attempt', { id: a.id, state: a.state }); } }));
      }
    } catch (error) {
      await this.fail(attemptId, requestId, principal, '网关执行异常：' + (error instanceof Error ? error.message : '未知错误'));
      throw error;
    }
    const record = outcome.state === 'completed' && outcome.usage?.status === 'actual'
      ? this.toUsageRecord(endpoint, usedModel, logicalId, attemptId, upstreamId, startedAt, outcome.usage.raw, principal.account.userId) : null;
    if (record) {
      const settled = await this.ledger.settle(record, requestId);
      await this.mark(attemptId, requestId, principal, settled.status === 'settled' ? 'settled' : 'reconciling', upstreamId);
      await emit('settlement', { status: settled.status, ...(settled.status === 'settled' ? { charged: (settled as { charged: string }).charged } : { reason: (settled as { reason: string }).reason }), fallback: resolved!.fallback });
      return { schemaVersion: 1 as const, logicalRequestId: logicalId, attemptId, fallback: resolved!.fallback, outcome: { state: outcome.state, text: outcome.text, tools: outcome.tools }, settlement: settled, events: events.map(e => ({ sequence: e.sequence, kind: e.kind })) };
    }
    const cancelled = outcome.state === 'cancelled' || signal.aborted;
    if (cancelled) {
      await this.mark(attemptId, requestId, principal, 'cancelled', upstreamId);
      await emit('settlement', { status: 'cancelled', reason: '客户端取消；预占保留待核对，上游实际结果未知', fallback: resolved!.fallback });
      return { schemaVersion: 1 as const, logicalRequestId: logicalId, attemptId, fallback: resolved!.fallback, outcome: { state: outcome.state, text: outcome.text, tools: [] }, settlement: { status: 'cancelled' }, events: events.map(e => ({ sequence: e.sequence, kind: e.kind })) };
    }
    await this.ledger.markUnknown(attemptId, requestId, '上游' + outcome.state + '：' + String(outcome.reason ?? '结果未知') + '；保留预占待核对');
    await this.mark(attemptId, requestId, principal, outcome.state === 'failed' ? 'failed' : 'reconciling', upstreamId);
    await emit('settlement', { status: outcome.state === 'failed' ? 'failed' : 'reconciling', reason: '用量缺失或结果未知，未结算为精确费用', fallback: resolved!.fallback });
    return { schemaVersion: 1 as const, logicalRequestId: logicalId, attemptId, fallback: resolved!.fallback, outcome: { state: outcome.state, text: outcome.text, tools: [] }, settlement: { status: outcome.state === 'failed' ? 'failed' : 'reconciling' }, events: events.map(e => ({ sequence: e.sequence, kind: e.kind })) };
  }
  private async mark(attemptId: string, requestId: string, principal: Principal, state: string, upstreamId?: string) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN'); if (!await gatewayReady(client)) throw new AccountError('UNAVAILABLE');
      await client.query('UPDATE platform_gateway_calls SET state=$2,upstream_id=COALESCE($3,upstream_id) WHERE attempt_id=$1', [attemptId, state, upstreamId ?? null]);
      await new AccountService(this.pool).audit('gateway.' + state, 'allowed', 'OK', requestId, principal, client);
      await client.query('COMMIT');
    } catch (error) { try { await client.query('ROLLBACK'); } catch { /* ignore */ } throw error; } finally { client.release(); }
  }
  private async fail(attemptId: string, requestId: string, principal: Principal, reason: string) {
    await this.ledger.markUnknown(attemptId, requestId, reason.slice(0, 500));
    await this.mark(attemptId, requestId, principal, 'reconciling');
  }
  async reconcile(input: unknown, principal: Principal, requestId: string) {
    const body = gatewayReconcileSchema.parse(input);
    stableIdSchema.parse(requestId);
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN'); if (!await gatewayReady(client)) throw new AccountError('UNAVAILABLE');
      const row = (await client.query('SELECT * FROM platform_gateway_calls WHERE attempt_id=$1', [body.attemptId])).rows[0];
      if (!row) throw new GatewayConflict('网关调用不存在；核对调用标识。');
      const role = (await client.query('SELECT role,status FROM platform_users WHERE id=$1', [principal.account.userId])).rows[0];
      if (role?.status !== 'active' || row.user_id !== principal.account.userId && role.role !== 'operator') throw new AccountError('FORBIDDEN');
      const receipt = await this.ledger.receipt(body.attemptId, principal);
      await client.query('COMMIT');
      return { schemaVersion: 1 as const, attemptId: body.attemptId, gatewayState: row.state as string, ledger: receipt };
    } catch (error) { try { await client.query('ROLLBACK'); } catch { /* ignore */ } throw error; } finally { client.release(); }
  }
}
