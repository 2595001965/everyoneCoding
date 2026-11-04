import { entitySchemas, integer, usageContextSchema, supplierLogUsageSchema, type EntityOf, type JsonValue, type Measurement, type ModelRef } from '@everyonecode/contracts';
import { recordSchema as openAIRecordSchema, type OpenAIRecord } from '@everyonecode/providers/openai/protocol';
import { recordSchema as anthropicRecordSchema, type AnthropicRecord } from '@everyonecode/providers/anthropic/protocol';
import type { StorageScope } from '@everyonecode/storage/protocol';
import { viewSchema, type Metric } from './protocol.js';
export type Usage = EntityOf<'usage'>;
export type CallRecord = OpenAIRecord | AnthropicRecord;
export type UsageContext = ReturnType<typeof usageContextSchema.parse>;
export const unknown = (reason: string): Measurement => ({ status: 'unknown', reason });
export const actual = (value: number, source = 'provider-usage'): Measurement => ({ status: 'actual', value: integer().parse(value), source });
export function estimateTokens(value: string): Measurement { return { status: 'estimated', value: Math.ceil(new TextEncoder().encode(value).length / 4), source: 'UTF-8字节数/4向上取整；非模型分词器' }; }
function rawObject(value: unknown): Record<string, JsonValue> { return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, JsonValue> : {}; }
function field(raw: Record<string, JsonValue>, name: string): Measurement { return raw[name] == null ? unknown('上游未返回 ' + name) : actual(integer().parse(raw[name])); }
function sum(values: Measurement[]): Measurement { if (values.some(v => v.status === 'unknown')) return unknown('缺少分项；已知小计另列'); const known = values.filter((v): v is Exclude<Measurement, { status: 'unknown' }> => v.status !== 'unknown'); const value = integer().parse(known.reduce((n, v) => n + v.value, 0)); return { status: known.some(v => v.status === 'estimated') ? 'estimated' : 'actual', value, source: '不重复的分项合计' }; }
function subtract(total: Measurement, parts: Measurement[], issues: string[]): Measurement {
  const combined = sum(parts); if (total.status === 'unknown' || combined.status === 'unknown') return unknown('缺少总量或子类，无法拆分普通 Token');
  if (combined.value > total.value) { issues.push('Token 子类超出总量，分类不可核对'); return unknown('子类超出总量'); }
  return { status: total.status === 'estimated' || combined.status === 'estimated' ? 'estimated' : 'actual', value: total.value - combined.value, source: '总量减已知互斥子类' };
}
export function normalizeUsage(endpoint: ModelRef['endpointType'], value: unknown, supplierUsage?: Usage['supplierUsage']) {
  if (supplierUsage && endpoint !== 'openai-chat') throw new Error('逐笔消费日志适配仅适用于已声明的 Chat 路由');
  const raw = rawObject(value); const issues: string[] = []; let input: Measurement, output: Measurement, cacheRead: Measurement, cacheWrite: Measurement, reasoning: Measurement, totalInput: Measurement, totalOutput: Measurement;
  if (endpoint === 'anthropic-messages') {
    input = field(raw, 'input_tokens'); cacheRead = field(raw, 'cache_read_input_tokens'); cacheWrite = field(raw, 'cache_creation_input_tokens');
    totalInput = sum([input, cacheRead, cacheWrite]); totalOutput = field(raw, 'output_tokens'); output = totalOutput; reasoning = unknown('此适配器未声明 thinking 子类；输出按原生 output_tokens');
    const ttl = rawObject(raw.cache_creation); const five = field(ttl, 'ephemeral_5m_input_tokens'), hour = field(ttl, 'ephemeral_1h_input_tokens');
    if (five.status !== 'unknown' && hour.status !== 'unknown' && cacheWrite.status !== 'unknown' && five.value + hour.value !== cacheWrite.value) issues.push('缓存 TTL 子项与缓存创建总量不一致；TTL 不重复相加');
  } else {
    const chat = endpoint === 'openai-chat'; totalInput = field(raw, chat ? 'prompt_tokens' : 'input_tokens'); totalOutput = field(raw, chat ? 'completion_tokens' : 'output_tokens');
    const details = rawObject(raw[chat ? 'prompt_tokens_details' : 'input_tokens_details']); cacheRead = field(details, 'cached_tokens'); cacheWrite = field(details, 'cache_write_tokens');
    reasoning = field(rawObject(raw[chat ? 'completion_tokens_details' : 'output_tokens_details']), 'reasoning_tokens');
    if (supplierUsage) {
      const log = supplierLogUsageSchema.parse(supplierUsage);
      if (!chat || totalInput.status !== 'actual' || totalOutput.status !== 'actual' || log.inputTokens !== totalInput.value || log.outputTokens !== totalOutput.value) throw new Error('逐笔日志与原流用量不匹配');
      if (cacheRead.status === 'actual' && cacheRead.value !== log.cacheReadTokens || cacheWrite.status === 'actual' && cacheWrite.value !== log.cacheWriteTokens) throw new Error('逐笔日志与已返回缓存用量冲突');
      cacheRead = actual(log.cacheReadTokens, '供应商同请求消费日志 cache_tokens');
      cacheWrite = actual(log.cacheWriteTokens, '供应商同请求消费日志；正数条件写出约定见 supplierUsage');
    }
    input = subtract(totalInput, [cacheRead, cacheWrite], issues); output = subtract(totalOutput, [reasoning], issues);
    const reportedTotal = field(raw, 'total_tokens'), calculated = sum([totalInput, totalOutput]);
    if (reportedTotal.status !== 'unknown' && calculated.status !== 'unknown' && reportedTotal.value !== calculated.value) issues.push('上游 total_tokens 与输入/输出合计不一致');
  }
  if (issues.length) { input = unknown('原始用量存在矛盾'); output = unknown('原始用量存在矛盾'); }
  return { normalized: { input, output, cacheRead, cacheWrite, total: sum([totalInput, totalOutput]) }, totalInput, totalOutput, reasoning, issues };
}
function delta(event: CallRecord['events'][number]): string { const payload = rawObject(event.payload); return ['text', 'refusal', 'tool-delta'].includes(event.kind) && typeof payload.delta === 'string' ? payload.delta : ''; }
export function projectCall(value: unknown, endpoint: ModelRef['endpointType'], origin: 'live' | 'historical' = 'live'): Usage[] {
  const record = endpoint === 'anthropic-messages' ? anthropicRecordSchema.parse(value) : openAIRecordSchema.parse(value);
  if (record.model.endpointType !== endpoint) throw new Error('Call endpoint mismatch');
  const context = record.usageContext ?? usageContextSchema.parse({ accounting: { sessionId: record.logicalRequestId }, inputEstimate: unknown('旧请求没有保存上下文估算'), contextLimit: unknown('旧请求没有固定模型上限'), reservedOutput: unknown('旧请求没有保存输出预算') });
  return record.attempts.map(attempt => {
    const events = record.events.filter(event => event.attemptId === attempt.id); const outputs = events.filter(event => delta(event).length); const estimate = outputs.length ? estimateTokens(outputs.map(delta).join('')) : unknown('尚无可计数的可见输出');
    const usage = normalizeUsage(endpoint, attempt.usage.raw);
    // Actual totals win over estimates; subset fields never get added twice.
    const totalOutput = usage.totalOutput.status === 'unknown' ? estimate : usage.totalOutput;
    const totalInput = usage.totalInput.status === 'unknown' && attempt.state !== 'rejected' ? context.inputEstimate : usage.totalInput;
    return entitySchemas.usage.parse({ schemaVersion: 1, ref: { ...record.scope, kind: 'usage', stableId: attempt.id, version: 1 }, name: '模型请求用量', model: record.model,
      logicalRequestId: record.logicalRequestId, attemptId: attempt.id, ...(attempt.upstreamRequestId ? { upstreamRequestId: attempt.upstreamRequestId } : {}),
      correlation: { requestId: record.logicalRequestId, logicalRequestId: record.logicalRequestId, attemptId: attempt.id, ...(context.accounting.agentId ? { agentId: context.accounting.agentId } : {}) },
      ...(attempt.usage.raw !== undefined ? { rawUsage: attempt.usage.raw } : {}), normalized: { ...usage.normalized, total: sum([totalInput, totalOutput]) }, timestamp: attempt.startedAt,
      usageInfo: { schemaVersion: 1, origin, accounting: context.accounting, state: attempt.state, totalInput, totalOutput, reasoning: usage.reasoning, outputEstimate: estimate, context,
        startedAt: attempt.startedAt, ...(outputs[0] ? { firstOutputAt: outputs[0].timestamp, lastOutputAt: outputs.at(-1)!.timestamp } : {}), observedAt: record.updatedAt, sourceSequence: events.at(-1)?.sequence ?? 0, issues: usage.issues } });
  });
}
export function contextMetric(context: UsageContext, measured?: Measurement) {
  const input = measured?.status === 'actual' ? measured : context.inputEstimate; const limit = context.contextLimit, reserved = context.reservedOutput;
  if (input.status === 'unknown' || limit.status === 'unknown' || reserved.status === 'unknown') return { input, budget: unknown('模型上限/输出预留/输入估算不完整'), proportion: { status: 'unknown', reason: '预算口径不完整' } as Metric };
  const budget = limit.value - reserved.value;
  if (budget <= 0) return { input, budget: unknown('输出预留已达到上下文上限'), proportion: { status: 'unknown', reason: '没有可用输入预算' } as Metric };
  return { input, budget: { status: limit.status === 'actual' && reserved.status === 'actual' ? 'actual' : 'estimated', value: budget, source: '固定上下文上限减预留输出' } as Measurement,
    proportion: { status: input.status === 'actual' && limit.status === 'actual' && reserved.status === 'actual' ? 'actual' : 'estimated', value: input.value / budget, source: '当前请求输入 / 可用输入预算' } as Metric };
}
export function timingMetrics(usage: Usage, now: string = new Date().toISOString()) {
  const info = usage.usageInfo; const unavailable: Metric = { status: 'unknown', reason: '无输出事件时间；不可计算' };
  if (!info?.firstOutputAt || !info.lastOutputAt) return { firstLatency: unavailable, averageRate: unavailable };
  const first = Date.parse(info.firstOutputAt), last = Date.parse(info.lastOutputAt), start = Date.parse(info.startedAt);
  const firstLatency: Metric = first >= start ? { status: 'actual', value: first - start, source: '后台首个输出事件到达 - attempt 开始（ms）' } : { status: 'unknown', reason: '观测时钟倒退' };
  // Timings observe visible text/tool output, not hidden reasoning tokens.
  // Calibrate with the disjoint visible output category when supplied; otherwise
  // keep the visible byte estimate instead of claiming exact upstream speed.
  const count = usage.normalized.output.status !== 'unknown' ? usage.normalized.output : info.outputEstimate;
  const single = info.totalOutput.status !== 'unknown' && info.totalOutput.value <= 1;
  const averageRate: Metric = !single && count.status !== 'unknown' && count.value > 1 && last > first && Date.parse(now) >= last ? { status: count.status, value: count.value / ((last - first) / 1000), source: '可见输出量 / 首至末可见输出事件间隔；隐藏推理不参与该速率' } : { status: 'unknown', reason: '单 Token、时间或数据不足；不可计算' };
  return { firstLatency, averageRate };
}
export function currentRate(record: CallRecord, now = new Date().toISOString()): Metric {
  if (record.state !== 'running') return { status: 'unknown', reason: '当前流已结束' };
  const attempt = record.attempts.at(-1); if (!attempt) return { status: 'unknown', reason: '请求尚未发送' };
  const time = Date.parse(now); const events = record.events.filter(event => event.attemptId === attempt.id && delta(event));
  if (!events.length || time < Date.parse(events.at(-1)!.timestamp)) return { status: 'unknown', reason: '尚无输出或时钟倒退' };
  const interval = Math.min(1000, time - Date.parse(attempt.startedAt)); if (interval <= 0) return { status: 'unknown', reason: '观测时间不足' };
  const recent = events.filter(event => Date.parse(event.timestamp) > time - 1000).map(delta).join(''); const estimate = estimateTokens(recent);
  return { status: 'estimated', value: (estimate.status === 'unknown' ? 0 : estimate.value) * 1000 / interval, source: '最近1秒可见输出 UTF-8字节/4；非模型分词器' };
}
export function aggregateUsage(values: readonly Usage[], sessionId?: string) {
  const parsed = values.map(value => entitySchemas.usage.parse(value)); const issues: string[] = [];
  if (new Set(parsed.map(value => value.ref.identityId)).size > 1) throw new Error('不允许合并不同本地身份的用量');
  const parents = new Map<string, string>(); const declared = new Map<string, string | null>();
  for (const item of parsed) { const a = item.usageInfo?.accounting; if (a) { const parent = a.parentSessionId ?? null; if (declared.has(a.sessionId) && declared.get(a.sessionId) !== parent) throw new Error('会话父关系冲突'); declared.set(a.sessionId, parent); if (a.parentSessionId) parents.set(a.sessionId, a.parentSessionId); } }
  for (const start of parents.keys()) { const seen = new Set<string>(); let next: string | undefined = start; while (next) { if (seen.has(next)) throw new Error('会话父关系存在循环'); seen.add(next); next = parents.get(next); } }
  const belongs = (id?: string) => { if (!sessionId) return true; let next = id; while (next) { if (next === sessionId) return true; next = parents.get(next); } return false; };
  const seen = new Map<string, Usage>(); let duplicates = 0, excludedHistorical = 0;
  for (const item of parsed) {
    if (item.usageInfo?.origin === 'historical') { excludedHistorical++; continue; }
    if (!belongs(item.usageInfo?.accounting.sessionId)) continue;
    const key = JSON.stringify([item.ref.identityId, item.model.providerId, item.model.endpointType, item.upstreamRequestId ?? item.attemptId]);
    const prior = seen.get(key);
    if (prior) { duplicates++; if (JSON.stringify(prior.normalized) !== JSON.stringify(item.normalized) || JSON.stringify(prior.rawUsage) !== JSON.stringify(item.rawUsage)) throw new Error('同一真实请求的用量存在冲突；先核对原始记录'); continue; }
    seen.set(key, item); issues.push(...(item.usageInfo?.issues ?? []));
  }
  const rows = [...seen.values()];
  const summarized = (get: (row: Usage) => Measurement | undefined) => { const values = rows.map(row => get(row) ?? unknown('旧记录没有归一化字段')); return { measurement: rows.length ? sum(values) : unknown('尚无本次请求'), knownSubtotal: values.reduce((n, v) => n + (v.status === 'unknown' ? 0 : v.value), 0), unknownCount: values.filter(v => v.status === 'unknown').length, estimatedCount: values.filter(v => v.status === 'estimated').length }; };
  const totalInput = summarized(row => row.usageInfo?.totalInput), cacheRead = summarized(row => row.normalized.cacheRead); let cacheRate: Metric = { status: 'unknown', reason: '缓存读取/全部输入不完整或零输入' };
  if (!issues.length && totalInput.measurement.status === 'actual' && cacheRead.measurement.status === 'actual' && totalInput.measurement.value > 0 && cacheRead.measurement.value <= totalInput.measurement.value) cacheRate = { status: 'actual', value: cacheRead.measurement.value / totalInput.measurement.value, source: 'Σ缓存读取 / Σ全部输入；不平均百分比' };
  return { requests: rows.length, duplicates, excludedHistorical, totalInput, totalOutput: summarized(row => row.usageInfo?.totalOutput), ordinaryInput: summarized(row => row.normalized.input), ordinaryOutput: summarized(row => row.normalized.output),
    cacheRead, cacheWrite: summarized(row => row.normalized.cacheWrite), reasoning: summarized(row => row.usageInfo?.reasoning), total: summarized(row => row.normalized.total), cacheRate, issues: [...new Set(issues)].slice(0, 100) };
}
export function usageView(scope: StorageScope, records: Usage[], sessionId?: string) { return viewSchema.parse({ schemaVersion: 1, scope, recordedAt: new Date().toISOString(), records, summary: aggregateUsage(records, sessionId) }); }
