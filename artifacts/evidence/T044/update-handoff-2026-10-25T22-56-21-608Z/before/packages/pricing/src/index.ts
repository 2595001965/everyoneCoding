import { entitySchemas, integer, priceAmountSchema, priceVersionSchema, sameCatalogModel, type Measurement, type UsageRecord, type Infer, priceRateSchema } from '@everyonecode/contracts';
import { createStableId } from '@everyonecode/domain';
import { normalizeUsage } from '@everyonecode/usage';
import { sourceSchema, quoteSchema, fxSchema, type PricingSource, type Quote } from './protocol.js';
type Fraction = { n: bigint; d: bigint };
const gcd = (a: bigint, b: bigint): bigint => b ? gcd(b, a % b) : a;
const fraction = (n: bigint, d = 1n): Fraction => { const g = gcd(n, d); return { n: n / g, d: d / g }; };
const plus = (a: Fraction, b: Fraction) => fraction(a.n * b.d + b.n * a.d, a.d * b.d);
const decimal = (s: string): Fraction => { const [a, b = ''] = s.split('.'); return fraction(BigInt(a! + b), 10n ** BigInt(b.length)); };
export function roundAmount(f: { n: bigint; d: bigint }, places = 12, mode: 'half-up' | 'ceil' | 'floor' = 'half-up') {
  integer().parse(places); if (places > 12 || f.n < 0n || f.d <= 0n) throw new Error('Invalid money fraction');
  const scale = 10n ** BigInt(places), scaled = f.n * scale; let result = scaled / f.d; const remainder = scaled % f.d;
  if (mode === 'ceil' && remainder || mode === 'half-up' && remainder * 2n >= f.d) result++;
  const whole = result / scale, tail = (result % scale).toString().padStart(places, '0').replace(/0+$/, ''); return whole + (tail ? '.' + tail : '');
}
const unknown = (reason: string): Measurement => ({ status: 'unknown', reason });
function rawObject(raw: unknown): Record<string, unknown> { return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {}; }
export function calculateQuote(input: UsageRecord, selected?: PricingSource, hash = '0'.repeat(64), now = new Date().toISOString()): Quote {
  const usage = entitySchemas.usage.parse(input), source = selected ? sourceSchema.parse(selected) : undefined;
  if (source && (!sameCatalogModel(source.price.model, usage.model) || source.kind !== 'server' && (source.price.model.endpointType !== usage.model.endpointType || source.price.model.configVersion !== usage.model.configVersion) || Date.parse(source.price.effectiveFrom) > Date.parse(usage.timestamp))) throw new Error('价格身份、端点、配置版本或生效时间不匹配');
  const rules = source?.price.rules, rounding = rules?.billing?.rounding ?? { decimalPlaces: 12, mode: 'half-up' as const };
  const lines: Quote['lines'] = [], issues: string[] = []; let total = fraction(0n), estimated = source?.kind !== 'server';
  const norm = normalizeUsage(usage.model.endpointType, usage.rawUsage, usage.supplierUsage), raw = rawObject(usage.rawUsage);
  let rates = rules, ttl = rules?.billing?.cacheWriteTtl;
  if (rules?.billing?.contextBands?.length) {
    if (norm.totalInput.status === 'unknown') issues.push('全量上下文阶梯缺少实际输入总量');
    else for (const band of rules.billing.contextBands) if (norm.totalInput.value > band.aboveInputTokens) { rates = { ...rules, ...band.rates }; ttl = band.cacheWriteTtl; }
  }
  issues.push(...norm.issues);
  if (source?.expiresAt && Date.parse(source.expiresAt) < Date.parse(usage.timestamp)) issues.push('调用时服务端价格缓存已过期；保留固定规则小计，费用待核对');
  if (source?.kind === 'official') {
    if (raw.service_tier && raw.service_tier !== 'standard' || raw.inference_geo && raw.inference_geo !== 'global' || raw.speed && raw.speed !== 'standard') issues.push('官网适配仅支持标准、全球文本 Token 价格；该请求服务档位/地域/速度需人工核验');
  }
  const charge = (category: string, measure: Measurement, rate: Infer<typeof priceRateSchema> | undefined) => {
    if (measure.status === 'unknown') { lines.push({ category, quantity: null, money: { status: 'unknown', reason: measure.reason } }); return; }
    estimated ||= measure.status === 'estimated';
    if (measure.value === 0) { lines.push({ category, quantity: 0, money: { status: estimated ? 'estimated' : 'calculated', amount: '0', currency: rules?.currency ?? 'XXX' } }); return; }
    if (!rate || rate.status === 'unknown') { lines.push({ category, quantity: measure.value, money: { status: 'unknown', reason: rate?.reason ?? '价格待核对' } }); return; }
    for (let i = 0; i < rate.tiers.length; i++) { const tier = rate.tiers[i]!, to = Math.min(measure.value, rate.tiers[i + 1]?.fromTokens ?? measure.value); if (to <= tier.fromTokens) continue;
      const q = to - tier.fromTokens, cost = decimal(tier.amount), multiplier = decimal(rules?.billing?.tokenMultiplier ?? '1'), amount = fraction(cost.n * BigInt(q) * multiplier.n, cost.d * BigInt(rate.unitTokens) * multiplier.d); total = plus(total, amount);
      lines.push({ category, quantity: q, from: tier.fromTokens, to, unitQuantity: rate.unitTokens, rate: tier.amount, exact: { numerator: String(amount.n), denominator: String(amount.d) }, money: { status: estimated ? 'estimated' : 'calculated', amount: roundAmount(amount, rounding.decimalPlaces, rounding.mode), currency: rules!.currency } });
    }
  };
  // Always bill inclusive output: reasoning is a subset, never an extra charge.
  charge('input', norm.normalized.input, rates?.input); charge('output', norm.totalOutput, rates?.output); charge('cache-read', norm.normalized.cacheRead, rates?.cacheRead);
  if (ttl) {
    const creation = rawObject(raw.cache_creation); const read = (key: string): Measurement => creation[key] === undefined ? unknown('缺少缓存期限 ' + key) : { status: 'actual', value: integer().parse(creation[key]), source: '上游缓存期限' };
    const five = read('ephemeral_5m_input_tokens'), hour = read('ephemeral_1h_input_tokens'), aggregate = norm.normalized.cacheWrite;
    if (aggregate.status === 'actual' && (five.status === 'actual' && five.value > aggregate.value || hour.status === 'actual' && hour.value > aggregate.value)) issues.push('已返回缓存 TTL 数量超过创建总量；不能精确计价');
    if (aggregate.status !== 'unknown' && aggregate.value === 0) charge('cache-write', aggregate, rates?.cacheWrite);
    // The returned total can be fully covered by one returned TTL quantity.
    // Charge exactly that observed quantity; retain the absent raw field as
    // absent. A positive unexplained remainder still cannot be priced.
    else if (aggregate.status === 'actual' && five.status === 'actual' && five.value === aggregate.value && hour.status === 'unknown') charge('cache-write-5m-all-created-tokens', five, ttl.fiveMinutes);
    else if (aggregate.status === 'actual' && hour.status === 'actual' && hour.value === aggregate.value && five.status === 'unknown') charge('cache-write-1h-all-created-tokens', hour, ttl.oneHour);
    else { if (five.status !== 'unknown' && hour.status !== 'unknown' && aggregate.status !== 'unknown' && five.value + hour.value !== aggregate.value) issues.push('缓存期限与总创建量不一致'); charge('cache-write-5m', five, ttl.fiveMinutes); charge('cache-write-1h', hour, ttl.oneHour); }
  } else charge('cache-write', norm.normalized.cacheWrite ?? unknown('缺少缓存创建量'), rates?.cacheWrite);
  if (rules?.billing?.requestFee) { const cost = decimal(rules.billing.requestFee); total = plus(total, cost); lines.push({ category: 'request-fee', quantity: 1, rate: rules.billing.requestFee, exact: { numerator: String(cost.n), denominator: String(cost.d) }, money: { status: estimated ? 'estimated' : 'calculated', amount: roundAmount(cost, rounding.decimalPlaces, rounding.mode), currency: rules.currency } }); }
  const extras = rawObject(raw.server_tool_use);
  for (const [name, count] of Object.entries(extras)) {
    const q = integer().parse(count), rule = rules?.billing?.extras.find(item => item.name === name);
    if (!rule) { if (q) lines.push({ category: name, quantity: q, money: { status: 'unknown', reason: '附加费未公布或尚未核验' } }); continue; }
    const rate = decimal(rule.amount), cost = fraction(rate.n * BigInt(q), rate.d * BigInt(rule.unitQuantity)); total = plus(total, cost);
    lines.push({ category: name, quantity: q, unitQuantity: rule.unitQuantity, rate: rule.amount, exact: { numerator: String(cost.n), denominator: String(cost.d) }, money: { status: estimated ? 'estimated' : 'calculated', amount: roundAmount(cost, rounding.decimalPlaces, rounding.mode), currency: rules!.currency } });
  }
  if (!source) issues.push('无可信价格；待核对，禁止据此扣费');
  const incomplete = !source || issues.length > 0 || lines.some(line => line.money.status === 'unknown'), knownSubtotal = roundAmount(total, rounding.decimalPlaces, rounding.mode);
  return quoteSchema.parse({ schemaVersion: 1, id: createStableId(), scope: { identityId: usage.ref.identityId, projectId: usage.ref.projectId }, attemptId: usage.attemptId, logicalRequestId: usage.logicalRequestId,
    model: usage.model, requestAt: usage.timestamp, computedAt: now, usageHash: hash, settlement: 'unsettled', ...(source ? { source } : {}),
    ...(usage.upstreamRequestId ? { upstreamRequestId: usage.upstreamRequestId } : {}),
    total: incomplete ? { status: 'unknown', reason: issues.join('；') || 'Token/价格分项不完整' } : { status: estimated ? 'estimated' : 'calculated', amount: knownSubtotal, currency: rules!.currency }, knownSubtotal, lines, issues, rounding });
}
export function chooseSource(usage: Pick<UsageRecord, 'model' | 'timestamp'>, sources: PricingSource[], fixed?: PricingSource): PricingSource | undefined {
  if (fixed) return sourceSchema.parse(fixed); const at = Date.parse(usage.timestamp);
  const eligible = sources.filter(source => sameCatalogModel(source.price.model, usage.model) && (source.kind === 'server' || source.price.model.configVersion === usage.model.configVersion && source.price.model.endpointType === usage.model.endpointType) && Date.parse(source.price.effectiveFrom) <= at && (source.kind !== 'official' || source.origin && Date.parse(source.origin.confirmedAt) <= at && at - Date.parse(source.capturedAt) <= 86400000));
  for (const kind of ['server', 'local', 'official'] as const) { const source = eligible.filter(item => item.kind === kind).sort((a, b) => Date.parse(b.price.effectiveFrom) - Date.parse(a.price.effectiveFrom))[0]; if (source) return source; }
  return undefined;
}
export function sumQuotes(values: Quote[]) {
  const seen = new Map<string, string>(), totals = new Map<string, Fraction>(); let unknownCount = 0;
  if (new Set(values.map(q => q.scope.identityId)).size > 1) throw new Error('不允许合并不同身份费用');
  for (const value of values) { const q = quoteSchema.parse(value), key = JSON.stringify([q.scope.identityId, q.model.providerId, q.model.endpointType, q.upstreamRequestId ?? q.attemptId]), content = JSON.stringify([q.model, q.usageHash, q.total, q.source]); if (seen.has(key)) { if (seen.get(key) !== content) throw new Error('同一请求费用记录冲突'); continue; } seen.set(key, content);
    if (q.total.status === 'unknown') { unknownCount++; continue; } totals.set(q.total.currency, plus(totals.get(q.total.currency) ?? fraction(0n), decimal(q.total.amount))); }
  return { currencies: [...totals].map(([currency, amount]) => ({ currency, amount: roundAmount(amount) })), unknownCount, settlement: 'unsettled' as const };
}
export function convertMoney(amount: string, input: unknown, now = Date.now()) { priceAmountSchema.parse(amount); const fx = fxSchema.parse(input); if (Date.parse(fx.asOf) > Date.parse(fx.fetchedAt) || Date.parse(fx.fetchedAt) > now || now - Date.parse(fx.asOf) > 86400000) throw new Error('汇率过期或时间不可核验'); const a = decimal(amount), r = decimal(fx.rate); return { amount: roundAmount(fraction(a.n * r.n, a.d * r.d)), currency: fx.quote, original: { amount, currency: fx.base }, exchange: fx }; }
export { priceVersionSchema };
