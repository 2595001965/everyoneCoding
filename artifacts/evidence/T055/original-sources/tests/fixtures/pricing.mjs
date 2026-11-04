import { randomUUID } from 'node:crypto';
import { normalizeUsage } from '../../packages/usage/dist/index.js';
import { entitySchemas, priceRulesSchema } from '../../packages/contracts/dist/index.js';
export const ref = () => ({ providerId: randomUUID(), modelId: 'same-name', endpointType: 'anthropic-messages', configVersion: 1 });
export const scope = () => ({ identityId: randomUUID(), projectId: null });
export const rate = (amount, unitTokens = 1000000, tiers) => ({ status: 'priced', unitTokens, mode: 'graduated', tiers: tiers ?? [{ fromTokens: 0, amount }] });
export const rules = () => priceRulesSchema.parse({ currency: 'USD', input: rate('3'), output: rate('15'), cacheRead: rate('0.3'), cacheWrite: rate('3.75'), billing: { schemaVersion: 1, rounding: { decimalPlaces: 12, mode: 'half-up' }, cacheWriteTtl: { fiveMinutes: rate('3.75'), oneHour: rate('6') }, extras: [{ name: 'web_search_requests', unitQuantity: 1000, amount: '10' }] } });
export function usage(model = ref(), raw = { input_tokens: 1000000, output_tokens: 200000, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }, owner = scope(), at = new Date().toISOString()) {
  const attemptId = randomUUID(), requestId = randomUUID(), n = normalizeUsage(model.endpointType, raw);
  return entitySchemas.usage.parse({ schemaVersion: 1, ref: { ...owner, kind: 'usage', stableId: attemptId, version: 1 }, name: '明确账单验收样例', model, attemptId, logicalRequestId: requestId, upstreamRequestId: 'fixture-' + attemptId, correlation: { requestId }, rawUsage: raw, normalized: n.normalized, timestamp: at,
    usageInfo: { schemaVersion: 1, origin: 'live', accounting: { sessionId: requestId }, state: 'completed', totalInput: n.totalInput, totalOutput: n.totalOutput, reasoning: n.reasoning, outputEstimate: { status: 'unknown', reason: '不需要估算' }, context: { accounting: { sessionId: requestId }, inputEstimate: n.totalInput, contextLimit: { status: 'unknown', reason: '未声明' }, reservedOutput: { status: 'unknown', reason: '未声明' } }, startedAt: at, observedAt: at, sourceSequence: 1, issues: n.issues } });
}
export function source(model, prices = rules(), kind = 'server', at = '2026-10-01T00:00:00.000Z') { return { kind, price: { schemaVersion: 1, id: randomUUID(), model, version: 1, effectiveFrom: at, publishedAt: at, source: '明确测试价格；不是厂商真实账单' , rules: prices }, capturedAt: at, evidence: '隔离验收输入' }; }
