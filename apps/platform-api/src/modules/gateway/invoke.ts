import {BudgetService} from '../budget/service.js';
import { createHash, randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { catalogStateSchema, entitySchemas, stableIdSchema, type UsageRecord, type JsonValue } from '@everyonecode/contracts';
import { normalizeUsage, estimateTokens } from '@everyonecode/usage';
import { streamOpenAI, buildRequest } from '@everyonecode/providers/openai';
import { inputSchema as openAIInput, type OpenAIAttempt } from '@everyonecode/providers/openai/protocol';
import { streamAnthropic, validateAnthropicRequest } from '@everyonecode/providers/anthropic';
import type { AnthropicAttempt } from '@everyonecode/providers/anthropic/protocol';
import { resolvedSchema } from '@everyonecode/providers/protocol';
import { gatewayInvokeSchema, gatewayReconcileSchema, type GatewayInvoke, type GatewayEvent } from '@everyonecode/providers/gateway/protocol';
import { AccountError, AccountService, type Principal } from '../../accounts/service.js';
import { catalogReady } from '../catalog/migration.js';
import { LedgerService } from '../ledger/service.js';
import { gatewayReady } from './migration.js';
import { GatewayService, GatewayConflict } from './service.js';
import { fetchHejuConsumption } from './heju-usage.js';
export { gatewayInvokeSchema, gatewayReconcileSchema } from '@everyonecode/providers/gateway/protocol';
type Directory = ReturnType<typeof catalogStateSchema.parse>;
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,v])=>[k,canonical(v)]));
  return value;
}
const canonicalUsage = (value: unknown) => entitySchemas.usage.parse(canonical(value));
export class GatewayRunner {
  constructor(readonly pool: Pool, readonly gateway: GatewayService, readonly ledger: LedgerService) {}
  private pick(directory: Directory, body: GatewayInvoke) {
    const match = (ref: GatewayInvoke['model']) => directory.models.find(m => m.enabled && JSON.stringify(m.model) === JSON.stringify(ref) && directory.providers.some(p => p.id === m.model.providerId && p.enabled && p.settings && p.configVersion === ref.configVersion && p.endpointTypes.includes(ref.endpointType)));
    const primary = match(body.model);
    // A version mismatch is not an outage. Never use fallback to bypass stale configuration.
    if (!primary && directory.models.some(m => m.enabled && m.model.providerId === body.model.providerId && m.model.modelId === body.model.modelId && m.model.endpointType === body.model.endpointType && m.model.configVersion !== body.model.configVersion && directory.providers.some(p=>p.id===m.model.providerId&&p.enabled))) throw new GatewayConflict('模型配置已变化；重新读取目录并明确选择。');
    const model = primary ?? (body.fallbackModel ? match(body.fallbackModel) : undefined);
    if (!model) throw new GatewayConflict('所选渠道不可用；明确选择可用备用渠道后再提交。');
    const provider = directory.providers.find(p => p.id === model.model.providerId)!;
    return { model, provider, fallback: !primary };
  }
  private snapshot(resolved: ReturnType<GatewayRunner['pick']>, userId: string) {
    const { model, provider } = resolved;
    const maxOutputTokens = Math.min(provider.settings!.parameters.maxOutputTokens ?? 1024, model.settings.outputLimit.status === 'declared' ? model.settings.outputLimit.value : 16384, 16384);
    return resolvedSchema.parse({ schemaVersion: 1, layer: 'session', remoteStale: false, pinnedAt: new Date().toISOString(),
      provider: entitySchemas.provider.parse({ schemaVersion: 1, ref: { identityId: userId, projectId: null, kind: 'provider', stableId: provider.id, version: 1 }, name: provider.name, source: 'official', endpointTypes: provider.endpointTypes, configVersion: provider.configVersion, settings: { ...provider.settings, parameters: { ...provider.settings!.parameters, maxOutputTokens } } }),
      model: entitySchemas.model.parse({ schemaVersion: 1, ref: { identityId: userId, projectId: null, kind: 'model', stableId: model.id, version: 1 }, name: model.name, model: model.model, contextLimit: model.contextLimit, settings: model.settings }) });
  }
  private usage(model: GatewayInvoke['model'], logicalId: string, attemptId: string, upstreamReference: UsageRecord['upstreamReference'], startedAt: string, raw: unknown, userId: string): UsageRecord | null {
    const n = normalizeUsage(model.endpointType, raw as Record<string, unknown>);
    if (n.totalInput.status !== 'actual' || n.totalOutput.status !== 'actual') return null;
    return canonicalUsage({ schemaVersion: 1, ref: { identityId: userId, projectId: null, kind: 'usage', stableId: attemptId, version: 1 }, name: '网关实际用量', model, logicalRequestId: logicalId, attemptId,
      ...(upstreamReference ? { upstreamRequestId: upstreamReference.id, upstreamReference } : {}),
      correlation: { requestId: logicalId, logicalRequestId: logicalId, attemptId }, rawUsage: raw, normalized: n.normalized, timestamp: startedAt,
      usageInfo: { schemaVersion: 1, origin: 'live', accounting: { sessionId: logicalId }, state: 'completed', totalInput: n.totalInput, totalOutput: n.totalOutput, reasoning: n.reasoning,
        outputEstimate: { status: 'unknown', reason: '使用上游实际用量' }, context: { accounting: { sessionId: logicalId }, inputEstimate: n.totalInput, contextLimit: { status: 'unknown', reason: '用量凭证不估计上下文容量' }, reservedOutput: { status: 'unknown', reason: '用量凭证不估计输出' } },
        startedAt, observedAt: new Date().toISOString(), sourceSequence: 1, issues: n.issues } });
  }
  private async supplierUsage(record: UsageRecord, baseUrl: string, secret?: string): Promise<UsageRecord> {
    const saved = (await this.pool.query('SELECT usage,usage_hash FROM platform_gateway_supplier_usage WHERE call_id=$1', [record.attemptId])).rows[0];
    if (saved) {
      const frozen = canonicalUsage(saved.usage);
      if (createHash('sha256').update(JSON.stringify(frozen)).digest('hex') !== saved.usage_hash) throw new GatewayConflict('供应商计量凭证校验失败；保留数据库并调查。');
      return frozen;
    }
    if (!secret || record.model.endpointType !== 'openai-chat' || record.upstreamReference?.kind !== 'http-request' || !/^https:\/\/www\.hejuapi\.com\/v1\/?$/.test(baseUrl)) return record;
    const n = normalizeUsage(record.model.endpointType, record.rawUsage);
    if (n.issues.length || n.normalized.cacheRead.status !== 'unknown' && n.normalized.cacheWrite.status !== 'unknown') return record;
    let supplierUsage: UsageRecord['supplierUsage'], normalized: ReturnType<typeof normalizeUsage>;
    try { supplierUsage = await fetchHejuConsumption(secret, record); normalized = normalizeUsage(record.model.endpointType, record.rawUsage, supplierUsage); } catch { return record; }
    if (normalized.issues.length) return record;
    const enriched = canonicalUsage({ ...record, supplierUsage, normalized: normalized.normalized });
    const encoded = JSON.stringify(enriched);
    // First validated observation wins across processes. Original stream usage
    // remains immutable; concurrent reconciliation reads the same frozen payload.
    await this.pool.query('INSERT INTO platform_gateway_supplier_usage VALUES($1,$2,$3) ON CONFLICT DO NOTHING', [record.attemptId, enriched, createHash('sha256').update(encoded).digest('hex')]);
    const winner = (await this.pool.query('SELECT usage,usage_hash FROM platform_gateway_supplier_usage WHERE call_id=$1', [record.attemptId])).rows[0];
    const frozen = canonicalUsage(winner.usage);
    if (createHash('sha256').update(JSON.stringify(frozen)).digest('hex') !== winner.usage_hash) throw new GatewayConflict('供应商计量凭证校验失败；保留数据库并调查。');
    return frozen;
  }
  private async policy(client: PoolClient, body: GatewayInvoke, resolved: ReturnType<GatewayRunner['pick']>, userId: string, tokenBound: number) {
    const s = resolved.model.settings, modelKey = JSON.stringify([resolved.model.model.providerId, resolved.model.model.modelId]);
    await this.gateway.checkQuota(client, userId, modelKey, s.requestsPerMinute.status === 'declared' ? Math.min(s.requestsPerMinute.value,60) : 60, tokenBound, s.tokensPerMinute.status === 'declared' ? s.tokensPerMinute.value : 400000);
    const active = await client.query("SELECT 1 FROM platform_gateway_calls WHERE user_id=$1 AND state IN ('reserved','streaming') AND deadline>clock_timestamp()", [userId]);
    if ((active.rowCount ?? 0) >= 4) throw new AccountError('RATE_LIMITED');
    if (s.budget.status === 'declared') {
      if (s.budget.currency !== body.currency) throw new GatewayConflict('模型运营预算与请求币种不一致。');
      const budget = s.budget;
      const used = (await client.query("SELECT coalesce(sum(CASE WHEN state='settled' THEN charged WHEN state='released' THEN 0 ELSE maximum END),0)::text AS total FROM platform_ledger_attempts WHERE user_id=$1 AND currency=$2 AND input->'model'->>'providerId'=$3 AND input->'model'->>'modelId'=$4 AND ($5='request' AND false OR $5='day' AND (input->>'startedAt')::timestamptz>=date_trunc('day',clock_timestamp() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' OR $5='month' AND (input->>'startedAt')::timestamptz>=date_trunc('month',clock_timestamp() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')", [userId,body.currency,resolved.provider.id,resolved.model.model.modelId,budget.period])).rows[0].total;
      if (!(await client.query('SELECT $1::numeric+$2::numeric <= $3::numeric AS allowed', [used,body.maximum,budget.amount])).rows[0].allowed) throw new GatewayConflict('超过模型运营预算；请求未发出。');
    }
  }
  async invoke(input: unknown, principal: Principal, requestId: string, signal: AbortSignal, onEvent?: (event: GatewayEvent) => Promise<void>) {
    const body = gatewayInvokeSchema.parse(input); stableIdSchema.parse(requestId);
    if (signal.aborted) throw new GatewayConflict('发送前已取消；请求未发出。');
    const logicalId = body.logicalRequestId, attemptId = stableIdSchema.parse(randomUUID()), startedAt = new Date().toISOString();
    const client = await this.pool.connect();
    let resolved: ReturnType<GatewayRunner['pick']>, snapshot: ReturnType<GatewayRunner['snapshot']>, secret: string | undefined, price: {id:string;version:number;source:string};
    try {
      await client.query('BEGIN');
      if (!await catalogReady(client) || !await gatewayReady(client)) throw new AccountError('UNAVAILABLE');
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1),731055)', [principal.account.userId]);
      const actor = (await client.query('SELECT status FROM platform_users WHERE id=$1 FOR SHARE', [principal.account.userId])).rows[0];
      if (actor?.status !== 'active') throw new AccountError('FORBIDDEN');
      const previous = (await client.query('SELECT attempt_id FROM platform_gateway_calls WHERE user_id=$1 AND logical_id=$2', [principal.account.userId,logicalId])).rows[0];
      if (previous) throw new GatewayConflict('该逻辑请求已存在；按原逻辑请求标识查询 ' + previous.attempt_id + '，禁止重放。');
      resolved = this.pick(catalogStateSchema.parse((await client.query('SELECT directory FROM platform_catalog_state WHERE singleton=true FOR SHARE')).rows[0].directory), body);
      snapshot = this.snapshot(resolved, principal.account.userId);
      secret = await this.gateway.readSecret(client, resolved.provider.id);
      if (snapshot.provider.settings!.authentication !== 'none' && !secret) throw new GatewayConflict('上游凭据未配置；请求未发出。');
      if (secret && JSON.stringify({ input: body.input, model: snapshot.model.model, url: snapshot.provider.settings!.baseUrl }).includes(secret)) throw new GatewayConflict('请求或渠道配置含凭据；拒绝发送。');
      if (snapshot.model.model.endpointType === 'anthropic-messages') validateAnthropicRequest(snapshot,body.input,secret);
      else {
        const request = openAIInput.parse(body.input), c = snapshot.model.settings!.capabilities;
        if (c.streaming !== 'supported' || (request.tools.length || request.messages.some(m => m.role === 'tool' || m.role === 'assistant' && m.toolCalls?.length)) && c.tools !== 'supported') throw new GatewayConflict('模型未声明所需流式或工具能力。');
        buildRequest(snapshot.model.model.endpointType as 'openai-chat' | 'openai-responses',snapshot.model.model.modelId,request,snapshot.provider.settings!.parameters,c.usage==='supported');
      }
      const tokenBound = (Buffer.byteLength(JSON.stringify(body.input),'utf8') + snapshot.provider.settings!.parameters.maxOutputTokens!) * (snapshot.provider.settings!.retries+1);
      await this.policy(client,body,resolved,principal.account.userId,tokenBound);
      const deadline = new Date(Date.now() + (snapshot.provider.settings!.timeoutMs+30000)*(snapshot.provider.settings!.retries+1)+30000).toISOString();
      await new BudgetService(this.pool).gate(client,principal.account.userId,body.currency,body.maximum,body.accounting);
      await this.ledger.reserve({ schemaVersion: 1, userId: principal.account.userId, currency: body.currency, attemptId, logicalRequestId: logicalId, budgetId: body.budgetId, budgetLimit: body.budgetLimit, maximum: body.maximum, model: snapshot.model.model, startedAt, ...(body.accounting?{accounting:body.accounting}:{}) },requestId,client);
      price=(await client.query('SELECT price FROM platform_ledger_attempts WHERE id=$1',[attemptId])).rows[0].price;
      await client.query("INSERT INTO platform_gateway_calls(logical_id,attempt_id,user_id,provider_id,model_id,endpoint,state,fallback,request_id,input_hash,model,deadline) VALUES($1,$2,$3,$4,$5,$6,'reserved',$7,$8,$9,$10,$11)", [logicalId,attemptId,principal.account.userId,resolved.provider.id,resolved.model.model.modelId,resolved.model.model.endpointType,resolved.fallback,requestId,createHash('sha256').update(JSON.stringify(body)).digest('hex'),snapshot.model.model,deadline]);
      await new AccountService(this.pool).audit('gateway.invoke','allowed','OK',requestId,principal,client);
      await client.query('COMMIT');
    } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
    let sequence = 0, upstreamId: string | undefined, upstreamReference: UsageRecord['upstreamReference'];
    const emit = async (kind: GatewayEvent['kind'], payload: JsonValue) => {
      const event: GatewayEvent = { schemaVersion: 1, sequence: ++sequence, logicalRequestId: logicalId, attemptId, kind, payload };
      // Delivery is separate from authoritative accounting. A disconnected UI cannot prevent settlement.
      if (onEvent) { try { await onEvent(event); } catch { /* Transport aborts its controller. */ } }
    };
    const persistAttempt = async (a: OpenAIAttempt | AnthropicAttempt) => {
      await this.pool.query('INSERT INTO platform_gateway_http_attempts(id,call_id,started_at,state,http_status,upstream_id,response_id) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(id) DO UPDATE SET state=EXCLUDED.state,http_status=EXCLUDED.http_status,upstream_id=EXCLUDED.upstream_id,response_id=EXCLUDED.response_id', [a.id,attemptId,a.startedAt,a.state,a.httpStatus??null,a.upstreamRequestId??null,a.responseId??null]);
      // Keep the actual HTTP header separately above. A completed response ID is
      // also a real supplier reference, and is explicitly typed instead of
      // inventing an HTTP request ID or substituting a client-generated ID.
      upstreamReference = a.upstreamRequestId ? { schemaVersion: 1, kind: 'http-request', id: a.upstreamRequestId }
        : a.state === 'completed' && a.responseId ? { schemaVersion: 1, kind: 'response', id: a.responseId } : undefined;
      upstreamId = upstreamReference?.id;
      await this.pool.query("UPDATE platform_gateway_calls SET state='streaming',upstream_id=$2,updated_at=clock_timestamp() WHERE attempt_id=$1",[attemptId,upstreamId??null]);
      await emit('attempt',{ id:a.id,state:a.state,httpStatus:a.httpStatus??null,upstreamRequestId:a.upstreamRequestId??null,responseId:a.responseId??null,upstreamReference:upstreamReference??null });
    };
    await emit('accepted',{ model:snapshot!.model.model,address:snapshot!.provider.settings!.baseUrl,fallback:resolved!.fallback,maximum:body.maximum,currency:body.currency,price:{id:price!.id,version:price!.version,source:price!.source},inputEstimate:estimateTokens(JSON.stringify(body.input)) as JsonValue,maxOutputTokens:snapshot!.provider.settings!.parameters.maxOutputTokens!,retries:snapshot!.provider.settings!.retries });
    try {
      const options = { logicalRequestId:logicalId,signal,onAttempt:persistAttempt,onEvent:async (event: {kind: GatewayEvent['kind']; payload: JsonValue}) => emit(event.kind,event.payload) };
      const outcome = snapshot!.model.model.endpointType === 'anthropic-messages' ? await streamAnthropic(snapshot!,body.input,secret,options) : await streamOpenAI(snapshot!,body.input,secret,options);
      const record = outcome.state === 'completed' && outcome.usage.status === 'actual' ? this.usage(snapshot!.model.model,logicalId,attemptId,upstreamReference,startedAt,outcome.usage.raw,principal.account.userId) : null;
      let settlement: { status: string; charged?: string; reason?: string };
      if (record) {
        const encoded = JSON.stringify(record);
        await this.pool.query('INSERT INTO platform_gateway_usage VALUES($1,$2,$3)',[attemptId,record,createHash('sha256').update(encoded).digest('hex')]);
        const measured = await this.supplierUsage(record, snapshot!.provider.settings!.baseUrl, secret);
        if (measured.supplierUsage) await emit('diagnostic', { category: 'supplier-usage', source: 'heju-newapi-consumption-log', requestId: measured.supplierUsage.requestId, omittedWriteFields: measured.supplierUsage.omittedWriteFields });
        settlement = record.upstreamRequestId ? await this.ledger.settle(measured,requestId)
          : await this.ledger.markUnknown(attemptId,requestId,'完整实际用量已保存，但上游没有可追溯请求/响应标识；保留预占待核对');
      } else settlement = await this.ledger.markUnknown(attemptId,requestId,'缺少完整终态/实际用量或上游请求标识；保留预占待核对，不按零费用结算');
      await this.mark(attemptId,settlement.status,upstreamId);
      await emit('settlement',settlement as JsonValue);
      const result = { schemaVersion:1,logicalRequestId:logicalId,attemptId,model:snapshot!.model.model,fallback:resolved!.fallback,upstreamReference:upstreamReference??null,outcome,settlement };
      await emit('result',result as unknown as JsonValue); return result;
    } catch {
      await this.ledger.markUnknown(attemptId,requestId,'网关持久化或结算中断；核对原调用与已保存可信用量，不重发模型').catch(()=>{});
      await this.mark(attemptId,'reconciling',upstreamId).catch(()=>{});
      await emit('error',{category:'persistence-or-settlement',automaticRetry:false,reason:'调用结果待核对；按原逻辑请求标识读取，再恢复结算'});
      throw new GatewayConflict('调用已记录，执行或结算中断；先查询原逻辑请求，不重发模型。');
    }
  }
  private async mark(attemptId: string, state: string, upstreamId?: string) {
    await this.pool.query('UPDATE platform_gateway_calls SET state=$2,upstream_id=COALESCE($3,upstream_id),updated_at=clock_timestamp() WHERE attempt_id=$1',[attemptId,state,upstreamId??null]);
  }
  async reconcile(input: unknown, principal: Principal, requestId: string) {
    const body = gatewayReconcileSchema.parse(input); stableIdSchema.parse(requestId);
    // Public reconciliation can only replay already validated server-side usage.
    const call = await this.gateway.calls(principal,body.attemptId);
    const saved = (await this.pool.query('SELECT usage,usage_hash FROM platform_gateway_usage WHERE call_id=$1',[body.attemptId])).rows[0];
    if (saved) {
      let usage = canonicalUsage(saved.usage);
      if (createHash('sha256').update(JSON.stringify(usage)).digest('hex') !== saved.usage_hash) throw new GatewayConflict('可信用量校验失败；保存数据库并调查。');
      usage = await this.supplierUsage(usage, '');
      if (!usage.supplierUsage && call.settlement.status !== 'settled' && usage.model.endpointType === 'openai-chat' && (usage.normalized.cacheRead?.status === 'unknown' || usage.normalized.cacheWrite?.status === 'unknown')) {
        const c = await this.pool.connect();
        let baseUrl = '', secret: string | undefined;
        try {
          const directory = catalogStateSchema.parse((await c.query('SELECT directory FROM platform_catalog_state WHERE singleton=true')).rows[0].directory);
          const provider = directory.providers.find(p => p.id === usage.model.providerId && p.enabled && p.configVersion === usage.model.configVersion);
          if (provider && /^https:\/\/www\.hejuapi\.com\/v1\/?$/.test(provider.settings.baseUrl)) { baseUrl = provider.settings.baseUrl; secret = await this.gateway.readSecret(c, provider.id); }
        } finally { c.release(); }
        usage = await this.supplierUsage(usage, baseUrl, secret);
      }
      const settled = await this.ledger.settle(usage,requestId); await this.mark(body.attemptId,settled.status); return this.gateway.calls(principal,body.attemptId);
    }
    if (call.deadline && Date.parse(call.deadline) < Date.now() && ['reserved','streaming'].includes(call.state)) {
      await this.ledger.markUnknown(body.attemptId,requestId,'网关期限已过，无可信用量；进程可能中断，禁止重放'); await this.mark(body.attemptId,'reconciling');
    }
    return this.gateway.calls(principal,body.attemptId);
  }
}
