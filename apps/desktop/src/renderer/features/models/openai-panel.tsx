import { useEffect, useRef, useState } from 'react';
import { commandResultSchema, type Command, type EntityOf } from '@everyonecode/contracts';
import { createStableId } from '@everyonecode/domain';
import { openAICommand, openAIViewSchema, inputSchema, type OpenAIRecord } from '@everyonecode/providers/openai/protocol';
import { storageViewSchema } from '@everyonecode/storage/protocol';
import { ErrorNotice } from '@everyonecode/ui';
import { LiveUsage } from '../usage/usage-panel.js';
export function OpenAIPanel({ model, storage, execute, locked, onBusy }: { model?: EntityOf<'model'>; storage: () => Promise<unknown>; execute: (command: Command) => Promise<unknown>; locked: boolean; onBusy: (value: boolean) => void }) {
  const [prompt, setPrompt] = useState(''); const [advanced, setAdvanced] = useState(''); const [record, setRecord] = useState<OpenAIRecord>(); const [records, setRecords] = useState<OpenAIRecord[]>([]);
  const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const [status, setStatus] = useState('选择明确声明流式能力的 OpenAI 模型'); const mounted = useRef(true); const reading = useRef(false);
  const active = record?.state === 'running';
  useEffect(() => { onBusy(busy || Boolean(active) || Boolean(prompt) || Boolean(advanced)); }, [busy, active, prompt, advanced]);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  async function call(payload: unknown) {
    const scope = storageViewSchema.parse(await storage()).scope; const command = openAICommand(scope, payload); const result = commandResultSchema.parse(await execute(command));
    if (result.commandId !== command.commandId || result.correlation.requestId !== command.correlation.requestId) throw new Error('响应不匹配；读取原请求 ID，禁止盲目重复发送');
    if (!result.ok) throw new Error(result.error.message + ' ' + (result.error.issues?.map(issue => issue.message).join('；') ?? '')); return openAIViewSchema.parse(result.value);
  }
  async function read(id?: string) { if (reading.current) return; reading.current = true; try { const view = await call({ action: 'openai-read', ...(id ? { logicalRequestId: id } : {}) }); if (mounted.current) { if (id) { const next = view.records[0]; setRecord(next); if (next && next.state !== 'running') setStatus('模型调用结束：' + next.state); } else { setRecords(view.records); setStatus('最近 20 份持久请求已读取'); } } } catch (error) { if (mounted.current) { setError(String(error)); setStatus('读取失联；保留输入与请求 ID，恢复连接后核对'); } } finally { reading.current = false; } }
  useEffect(() => { if (!active || !record) return; const timer = setInterval(() => { void read(record.logicalRequestId); }, 500); return () => clearInterval(timer); }, [active, record?.logicalRequestId]);
  async function start() {
    if (!model) return; const logicalRequestId = createStableId(); setBusy(true); setError(''); setStatus('持久记录准备中…');
    try {
      const input = inputSchema.parse(advanced ? JSON.parse(advanced) : { schemaVersion: 1, messages: [{ role: 'user', content: prompt }], tools: [], toolChoice: 'none' });
      setStatus('请求 ID：' + logicalRequestId + '；等待持久应答');
      const view = await call({ action: 'openai-start', logicalRequestId, model: model.model, input }); if (mounted.current) { setRecord(view.records[0]); setPrompt(''); setAdvanced(''); setStatus('模型调用进行中；只发送此处输入'); }
    } catch (error) { if (mounted.current) { setError(String(error)); setStatus('启动结果待核对；请求 ID：' + logicalRequestId); await read(logicalRequestId); } } finally { if (mounted.current) setBusy(false); }
  }
  const canRun = model?.model.endpointType.startsWith('openai-') && model.settings?.capabilities.streaming === 'supported';
  const text = record?.outcome?.text ?? record?.events.filter(event => event.kind === 'text').map(event => event.payload && typeof event.payload === 'object' && !Array.isArray(event.payload) && typeof event.payload.delta === 'string' ? event.payload.delta : '').join('') ?? '';
  const failureEvent = record?.events.slice().reverse().find(event => event.kind === 'error')?.payload;
  const failure = failureEvent && typeof failureEvent === 'object' && !Array.isArray(failureEvent) ? failureEvent : undefined;
  return <section aria-label="OpenAI 实际调用"><h3>OpenAI 实际调用</h3><p>仅发送下方输入到所选 Provider。工具调用返回可核对数据；工具执行由后续 Agent 功能处理。缺失用量显示 unknown，余额/费用尚不可用。</p>
    <p>目标：{model ? model.model.providerId + ' / ' + model.model.modelId + ' · ' + model.model.endpointType + ' · 配置 v' + model.model.configVersion : '未选择'}；{canRun ? '已声明支持流式' : '流式 unknown/unavailable 或端点未实现，请先保存能力声明'}</p>
    <label>模型调用输入<textarea aria-label="模型调用输入" value={prompt} disabled={busy || active || locked || Boolean(advanced)} onChange={event => setPrompt(event.target.value)} /></label>
    <details><summary>工具往返与高级消息</summary><p>JSON：schemaVersion=1、messages、tools、toolChoice。assistant.toolCalls 与 tool.callId 配对；可携带 Responses reasoning 的 responseContext。修改/执行工具不在此入口发生。</p><textarea aria-label="模型高级消息 JSON" value={advanced} disabled={busy || active || locked} onChange={event => setAdvanced(event.target.value)} /></details>
    <div className="storage-actions"><button disabled={busy || active || locked || !canRun || (!prompt && !advanced)} onClick={() => void start()}>发送实际模型请求</button><button className="secondary" disabled={busy || locked || active} onClick={() => void read()}>读取模型请求记录</button>{active && <button onClick={() => void call({ action: 'openai-cancel', logicalRequestId: record.logicalRequestId }).then(() => read(record.logicalRequestId)).catch(error => setError(String(error)))}>取消实际模型请求</button>}{record && <button className="secondary" disabled={busy} onClick={() => void read(record.logicalRequestId)}>核对当前请求状态</button>}<span role="status">{status}</span></div>
    {error && <ErrorNotice next="保留输入和原请求 ID；读取持久记录与上游请求 ID，核对远程结果，再明确发起新请求。">{error}</ErrorNotice>}
    {records.length > 0 && <label>持久模型请求<select aria-label="持久模型请求" value={record?.logicalRequestId ?? ''} disabled={active || busy || locked} onChange={event => void read(event.target.value)}><option value="">选择原请求</option>{records.map(item => <option key={item.logicalRequestId} value={item.logicalRequestId}>{item.createdAt} · {item.model.endpointType} · {item.state} · {item.logicalRequestId}</option>)}</select></label>}
    {record && <div aria-label="模型调用结果"><p>逻辑请求：{record.logicalRequestId} · {record.state} · {record.address}</p><p>{record.message}</p>
      {failure && <p role="alert" aria-label="模型失败原因">{record.outcome?.reason}；分类 {typeof failure.category === 'string' ? failure.category : 'unknown'}；代码 {typeof failure.failureCode === 'string' ? failure.failureCode : 'unknown'}。保留原请求 ID，先核对上游结果；未完成工具不会执行。</p>}
      <pre aria-label="模型文本输出">{text || '尚无文本'}</pre>{record.outcome?.refusal && <p>拒绝内容：{record.outcome.refusal}</p>}<LiveUsage record={record} />
      <p>最终用量：{record.outcome?.usage.status ?? 'unknown'}；输入 {record.outcome?.usage.input ?? 'unknown'} / 输出 {record.outcome?.usage.output ?? 'unknown'} / 缓存读取 {record.outcome?.usage.cacheRead ?? 'unknown'} / 推理 {record.outcome?.usage.reasoning ?? 'unknown'}。缓存/推理为原始子集，未相加计费。</p>
      {record.attempts.map(attempt => <p key={attempt.id}>attempt：{attempt.id} · {attempt.state} · HTTP {attempt.httpStatus ?? 'unknown'} · 上游请求 {attempt.upstreamRequestId ?? 'unknown'} · 响应 {attempt.responseId ?? 'unknown'} · 原始用量 {JSON.stringify(attempt.usage.raw ?? 'unknown')}</p>)}
      <details><summary>工具、上下文与事件记录</summary><pre aria-label="模型工具结果">{JSON.stringify(record.outcome?.tools ?? [], null, 2)}</pre><pre>{JSON.stringify(record.outcome?.responseContext ?? [], null, 2)}</pre><pre>{JSON.stringify(record.events, null, 2)}</pre></details>
      <p>失败/取消/中断保留已接收内容；只有 completed 的完整工具参数可交给调用方。重新读取不会重发请求。</p></div>}
  </section>;
}
