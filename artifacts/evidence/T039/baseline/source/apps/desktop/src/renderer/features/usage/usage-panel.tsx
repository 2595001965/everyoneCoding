import { useEffect, useRef, useState } from 'react';
import { commandResultSchema, type Command, type Measurement } from '@everyonecode/contracts';
import { storageViewSchema } from '@everyonecode/storage/protocol';
import { ErrorNotice } from '@everyonecode/ui';
import { aggregateUsage, contextMetric, currentRate, projectCall, timingMetrics, type CallRecord, type Usage } from '@everyonecode/usage';
import { usageCommand, viewSchema, type Metric, type UsageView } from '@everyonecode/usage/protocol';
export function countLabel(value: Measurement | undefined) { return !value || value.status === 'unknown' ? '未知' : value.value + (value.status === 'estimated' ? '（估算）' : '（实际）'); }
function metricLabel(value: Metric, scale = 1) { return value.status === 'unknown' ? '不可计算：' + value.reason : (value.value * scale).toFixed(2) + (value.status === 'estimated' ? '（估算）' : '（实际）'); }
function RequestUsage({ usage }: { usage: Usage }) {
  const info = usage.usageInfo; const timing = timingMetrics(usage); const context = info && contextMetric(info.context, info.totalInput);
  return <div aria-label="请求用量明细"><p>attempt {usage.attemptId} · {info?.state ?? '旧记录'} · {info?.origin ?? '来源未标识'} · 上游 {usage.upstreamRequestId ?? '未提供'}</p>
    <p>全部输入 {countLabel(info?.totalInput)} / 全部输出 {countLabel(info?.totalOutput)} / 总消耗 {countLabel(usage.normalized.total)}</p>
    <p>互斥分类：普通输入 {countLabel(usage.normalized.input)} / 缓存读取 {countLabel(usage.normalized.cacheRead)} / 缓存写入 {countLabel(usage.normalized.cacheWrite)} / 普通输出 {countLabel(usage.normalized.output)} / 推理 {countLabel(info?.reasoning)}</p>
    <p>首可见输出延迟 {metricLabel(timing.firstLatency)} ms · 平均可见输出速率 {metricLabel(timing.averageRate)} tokens/s</p>
    {context && <p>当前请求上下文 {countLabel(context.input)} / 可用输入预算 {countLabel(context.budget)} · 占用 {metricLabel(context.proportion, 100)} % · 输出预留 {countLabel(info!.context.reservedOutput)}</p>}
    {info?.issues.map(issue => <p key={issue} role="alert">{issue}</p>)}
    <details><summary>原始用量与估算来源</summary><pre aria-label="原始请求用量">{JSON.stringify(usage.rawUsage ?? '未返回 usage', null, 2)}</pre><pre>{JSON.stringify(info?.context ?? '旧记录无上下文快照', null, 2)}</pre></details>
  </div>;
}
export function LiveUsage({ record }: { record: CallRecord }) {
  try {
    const rows = projectCall(record, record.model.endpointType); const summary = aggregateUsage(rows); const rate = currentRate(record);
    return <section aria-label="实时用量指标"><h4>实时用量指标</h4><p>当前输出速率 {metricLabel(rate)} tokens/s · 首输出时间按后台分片到达观测；实时字节估算不是模型分词结果。</p><p>本逻辑请求累计（含重试）{countLabel(summary.total.measurement)} · 缓存读取率 {metricLabel(summary.cacheRate, 100)} %</p>{rows.map(row => <RequestUsage key={row.attemptId} usage={row} />)}</section>;
  } catch (error) { return <ErrorNotice next="保留原始请求记录，重新读取并核对用量字段。">用量无法核对：{String(error)}</ErrorNotice>; }
}
export function UsagePanel({ storage, execute }: { storage: () => Promise<unknown>; execute: (command: Command) => Promise<unknown> }) {
  const [view, setView] = useState<UsageView>(); const [error, setError] = useState(''); const [reading, setReading] = useState(false); const [session, setSession] = useState(''); const [status, setStatus] = useState('尚未读取实际用量'); const mounted = useRef(true); const pending = useRef(false);
  async function read() {
    if (pending.current) return; pending.current = true; setReading(true);
    try {
      const scope = storageViewSchema.parse(await storage()).scope; const command = usageCommand(scope, { action: 'usage-read', ...(session ? { sessionId: session } : {}) }); const result = commandResultSchema.parse(await execute(command));
      if (result.commandId !== command.commandId || result.correlation.requestId !== command.correlation.requestId) throw new Error('用量应答不属于当前请求');
      if (!result.ok) throw new Error(result.error.message + ' ' + (result.error.issues?.map(issue => issue.message).join('；') ?? ''));
      const next = viewSchema.parse(result.value); if (JSON.stringify(next.scope) !== JSON.stringify(scope)) throw new Error('范围已变化；重新读取');
      if (mounted.current) { setView(next); setError(''); setStatus('实际调用日志已核对并保存；' + next.recordedAt); }
    } catch (error) { if (mounted.current) { setError(String(error)); setStatus('用量读取失败；显示的旧值尚未重新核对'); } }
    finally { pending.current = false; if (mounted.current) setReading(false); }
  }
  useEffect(() => { mounted.current = true; void read(); const timer = setInterval(() => void read(), 1000); return () => { mounted.current = false; clearInterval(timer); }; }, [session]);
  const summary = view?.summary; const sessions = [...new Set(view?.records.map(row => row.usageInfo?.accounting.sessionId).filter(Boolean) ?? [])];
  const subtotal = (value: NonNullable<typeof summary>['total']) => countLabel(value.measurement) + (value.unknownCount ? '；已知小计 ' + value.knownSubtotal + '，未知请求 ' + value.unknownCount : '');
  return <section aria-label="用量汇总"><h3>用量汇总</h3><p>统计当前身份/项目的底层实际请求，每秒核对一次。诊断入口默认每个逻辑请求是独立会话；父会话包含子会话，全局仅加底层请求。历史导入默认排除。</p>
    <div className="storage-actions"><button className="secondary" disabled={reading} onClick={() => void read()}>重新核对用量</button><span role="status">{status}</span></div>
    {error && <ErrorNotice next="保留模型调用日志和 SQLite；检查失败字段或恢复连接后重新核对。读取不会重发模型请求。">{error}</ErrorNotice>}
    <label>会话统计范围<select aria-label="会话统计范围" value={session} disabled={reading} onChange={event => setSession(event.target.value)}><option value="">当前范围全部实际请求</option>{sessions.map(id => <option key={id} value={id}>{id}（含子会话）</option>)}</select></label>
    {summary && <div aria-label="累计用量结果"><p>去重后请求 {summary.requests} · 重复 {summary.duplicates} · 排除历史 {summary.excludedHistorical}</p><p>会话/范围累计消耗 {subtotal(summary.total)} · 全部输入 {subtotal(summary.totalInput)} · 全部输出 {subtotal(summary.totalOutput)}</p>
      <p>缓存读取率 {metricLabel(summary.cacheRate, 100)} % · 按总量相除，记忆存在不代表命中缓存。</p><p>普通输入 {subtotal(summary.ordinaryInput)} · 缓存读取 {subtotal(summary.cacheRead)} · 缓存写入 {subtotal(summary.cacheWrite)} · 普通输出 {subtotal(summary.ordinaryOutput)} · 推理 {subtotal(summary.reasoning)}</p>
      <p>累计消耗与单次上下文占用分别计算。费用来源与明细见价格与费用核对；服务端已结算金额尚未提供，不提供余额。</p>{summary.issues.map(issue => <p key={issue} role="alert">{issue}</p>)}
      <details><summary>底层请求明细（按原始请求去重统计）</summary>{view.records.map(row => <div key={row.attemptId}><p>{row.model.providerId} / {row.model.modelId} · {row.model.endpointType} · 会话 {row.usageInfo?.accounting.sessionId ?? '旧记录'}</p><RequestUsage usage={row} /></div>)}</details>
    </div>}
  </section>;
}
