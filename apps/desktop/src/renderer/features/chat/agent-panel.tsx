import { useEffect, useRef, useState } from 'react';
import { commandResultSchema, type Command, type EntityRef } from '@everyonecode/contracts';
import type { ContextSnapshot } from '@everyonecode/context/protocol';
import { ContextPanel, ContextReceipt } from '../context/context-panel.js';
import { createStableId } from '@everyonecode/domain';
import { storageViewSchema } from '@everyonecode/storage/protocol';
import { agentCommand, viewSchema, type AgentView, type Session } from '@everyonecode/agent-runtime/protocol';
import { providerCommand, responseSchema, type ProviderView } from '@everyonecode/providers/protocol';
import { aggregateUsage, projectCall } from '@everyonecode/usage';
import { ErrorNotice } from '@everyonecode/ui';
import { countLabel, LiveUsage } from '../usage/usage-panel.js';
import './agent.css';
import { SkillsPanel } from '../skills/skills-panel.js';
const extractionStates = { running: '正在提取', written: '已写入或已有记录', empty: '没有持久规则', skipped: '已关闭或排除', failed: '提取被拒绝', unknown: '结果未知', cancelled: '已取消' };
export function AgentPanel({ storage, execute, providers, context, selectedObject, locked, onDirty }: { storage: () => Promise<unknown>; execute: (command: Command) => Promise<unknown>; providers: (command: Command) => Promise<unknown>; context: (command: Command) => Promise<unknown>; selectedObject?: EntityRef; locked: boolean; onDirty: (dirty: boolean) => void }) {
  const [view, setView] = useState<AgentView>(); const [models, setModels] = useState<ProviderView>(); const [selected, setSelected] = useState(''); const [modelId, setModelId] = useState('');
  const [message, setMessage] = useState(''); const [append, setAppend] = useState(''); const [error, setError] = useState(''); const [busy, setBusy] = useState(false); const [status, setStatus] = useState('选择源码项目，再读取会话');
  const [fixedContext, setFixedContext] = useState<ContextSnapshot>();
  const [skills, setSkills] = useState<{ ref: EntityRef; resources: string[] }[]>([]);
  const [skillsDirty, setSkillsDirty] = useState(false);
  const mounted = useRef(true), polling = useRef(false), startId = useRef<string | undefined>(undefined);
  const session = view?.sessions.find(item => item.sessionId === selected) ?? view?.sessions[0];
  async function request(payload: unknown) {
    const scope = storageViewSchema.parse(await storage()).scope; if (!scope.projectId) throw new Error('先到项目控制台打开源码目录或绑定当前项目');
    const command = agentCommand(scope, payload), result = commandResultSchema.parse(await execute(command));
    if (result.commandId !== command.commandId || result.correlation.requestId !== command.correlation.requestId) throw new Error('会话应答不匹配；读取原 ID 核对');
    if (!result.ok) throw new Error(result.error.issues?.map(issue => issue.message).join('；') || result.error.message);
    const next = viewSchema.parse(result.value); if (JSON.stringify(next.scope) !== JSON.stringify(scope)) throw new Error('会话范围变化'); return next;
  }
  async function read(showError = true) {
    if (polling.current) return; polling.current = true;
    try { const next = await request({ action: 'read' }); if (mounted.current) { setView(next); setStatus('会话记录已读取；选择记录查看实际步骤'); if (showError) setError(''); } }
    catch (error) { if (mounted.current) { if (showError) setError(String(error)); setStatus('读取失败；旧结果尚未核对'); } }
    finally { polling.current = false; }
  }
  async function readModels() {
    const scope = storageViewSchema.parse(await storage()).scope, command = providerCommand(scope, { action: 'read' }); const result = commandResultSchema.parse(await providers(command));
    if (!result.ok) throw new Error(result.error.message); const next = responseSchema.parse(result.value).view;
    if (JSON.stringify(next.scope) !== JSON.stringify(scope)) throw new Error('模型范围变化'); if (mounted.current) setModels(next);
  }
  async function act(work: () => Promise<void>) { setBusy(true); setError(''); try { await work(); } catch (error) { setError(String(error)); } finally { if (mounted.current) setBusy(false); } }
  async function control(action: string, extras: object = {}) {
    if (!session) return; const fresh = await request({ action: 'read', sessionId: session.sessionId }); const latest = fresh.sessions[0]; if (!latest) throw new Error('会话不存在');
    const next = await request({ action, sessionId: latest.sessionId, expectedVersion: latest.version, ...extras }); if (mounted.current) setView(next);
  }
  useEffect(() => { mounted.current = true; void read(false); const timer = setInterval(() => void read(false), 1200); return () => { mounted.current = false; clearInterval(timer); }; }, []);
  useEffect(() => { onDirty(Boolean(message || append || skillsDirty || view?.sessions.some(item => ['running', 'paused', 'waiting', 'unknown'].includes(item.state)))); }, [message, append, skillsDirty, view]);
  const disabled = locked || busy, unresolved = view?.sessions.some(item => ['running', 'paused', 'waiting', 'unknown'].includes(item.state));
  const summary = session && aggregateUsage(session.calls.flatMap(call => projectCall(call, call.model.endpointType)));
  const memoryCallIds = new Set(session?.memoryExtractions?.map(item => item.logicalRequestId));
  const latestCall = session?.calls.filter(call => !memoryCallIds.has(call.logicalRequestId)).at(-1); const liveText = latestCall?.outcome?.text ?? latestCall?.events.filter(event => event.kind === 'text').map(event => event.payload && typeof event.payload === 'object' && !Array.isArray(event.payload) && typeof event.payload.delta === 'string' ? event.payload.delta : '').join('') ?? '';
  return <section className="panel agent-panel" aria-label="Agent 会话"><h2>Agent 会话</h2><p>当前项目单 Agent；用户消息和实际工具结果会发送到所选 Provider。配置在会话开始时固定。受控命令执行策略不提供 OS 沙箱。</p>
    <p>自动记忆开启时，回合完成后会向同一渠道额外发送用户消息、可用记忆正文和对象名称作语义分类；用量计入会话。可在记忆中心关闭或排除项目。</p>
    <div className="storage-actions"><button className="secondary" disabled={busy} onClick={() => void act(async () => { await read(); await readModels(); })}>读取 Agent 会话与模型</button></div>
    <p role="status">{status}</p>{error && <ErrorNotice next="保留草稿与会话 ID，读取已保存记录；未知模型/工具结果先核对上游和 Runtime 日志。">{error}</ErrorNotice>}
    <label>Agent 模型<select aria-label="Agent 模型" disabled={disabled || unresolved} value={modelId} onChange={e => setModelId(e.target.value)}><option value="">按项目 / 用户 / 远程默认</option>{models?.models.map(model => <option key={model.ref.stableId} value={model.ref.stableId}>{models.providers.find(provider => provider.ref.stableId === model.model.providerId)?.name} / {model.name} · {model.model.endpointType} · v{model.model.configVersion}</option>)}</select></label>
    <label>Agent 任务描述<textarea aria-label="Agent 任务描述" value={message} disabled={disabled || unresolved} onChange={e => { setMessage(e.target.value); startId.current = undefined; }} /></label>
    <SkillsPanel storage={storage} execute={c => { if (!window.everyonecode) throw new Error('Desktop bridge unavailable'); return window.everyonecode.skills(c); }} locked={disabled || !!unresolved} onSelection={setSkills} onDirty={setSkillsDirty} />
    <ContextPanel instruction={(append || message).trim()} selectedObject={selectedObject} storage={storage} execute={context} onReady={setFixedContext} locked={locked || busy} />
    <button disabled={disabled || unresolved || !message.trim() || fixedContext?.options.instruction !== message.trim()} onClick={() => void act(async () => {
      startId.current ??= createStableId(); const model = models?.models.find(item => item.ref.stableId === modelId)?.model;
      if (modelId && !model) throw new Error('重新读取模型目录后选择');
      const next = await request({ action: 'start', sessionId: startId.current, message: message.trim(), contextId: fixedContext!.id, ...(skills.length ? { skills } : {}), ...(model ? { model } : {}) }); setSelected(startId.current); setView(next); setMessage(''); startId.current = undefined;
    })}>开始 Agent 任务</button>
    <button disabled={disabled || unresolved || !message.trim()} onClick={() => void act(async () => {
      startId.current ??= createStableId(); const model = models?.models.find(item => item.ref.stableId === modelId)?.model; if (modelId && !model) throw new Error('重新读取模型目录后选择');
      const next = await request({ action: 'start-memory', sessionId: startId.current, message: message.trim(), ...(model ? { model } : {}) }); setSelected(startId.current); setView(next); setMessage(''); startId.current = undefined;
    })}>只提取需求记忆</button>
    <label>持久 Agent 会话<select aria-label="持久 Agent 会话" value={session?.sessionId ?? ''} disabled={busy} onChange={e => setSelected(e.target.value)}><option value="">选择会话</option>{view?.sessions.map(item => <option key={item.sessionId} value={item.sessionId}>{item.messages[0]?.content.slice(0, 35)} · {item.state} · {item.sessionId}</option>)}</select></label>
    {session && <><div aria-label="Agent 状态"><h3>状态：{session.state}</h3><p>{session.reason}</p><p>会话 {session.sessionId} · Agent {session.agentId} · 日志 v{session.version}</p><p>固定渠道：{session.snapshot.provider.name} / {session.snapshot.model.name} · {session.snapshot.model.model.endpointType} · 配置 v{session.snapshot.model.model.configVersion}</p><p>目录：{session.root} · 起始资料版本：{session.baseRevision}</p></div>
      <div className="storage-actions"><button disabled={disabled || !['running', 'waiting'].includes(session.state)} onClick={() => void act(() => control('pause'))}>暂停 Agent</button><button disabled={disabled || !['paused', 'waiting'].includes(session.state)} onClick={() => void act(() => control('resume'))}>继续 Agent</button><button disabled={busy || !['running', 'waiting', 'paused', 'unknown'].includes(session.state)} onClick={() => void act(() => control('cancel'))}>取消 Agent</button>{session.state === 'unknown' && <button disabled={busy} onClick={() => void act(() => control('abandon-unknown'))}>结束未知回合，保留记录</button>}</div>
      <label>追加任务描述<textarea aria-label="追加任务描述" value={append} disabled={disabled || ['unknown', 'failed', 'cancelled'].includes(session.state)} onChange={e => setAppend(e.target.value)} /></label><button disabled={disabled || !append.trim() || session.mode !== 'memory' && fixedContext?.options.instruction !== append.trim() || ['unknown', 'failed', 'cancelled'].includes(session.state)} onClick={() => void act(async () => { await control('append', { message: append.trim(), ...(session.mode !== 'memory' ? { contextId: fixedContext!.id } : {}) }); setAppend(''); })}>追加描述到 Agent</button>
      <h3>模型流与对话</h3><pre aria-label="Agent 模型输出">{liveText || '尚无可见文本'}</pre><details><summary>已发送消息与来源</summary><p>实际调用固定来源快照；请求事件记录快照ID、哈希与输入预算。旧会话没有上下文快照时保持原记录。</p><pre>{JSON.stringify(session.messages, null, 2)}</pre><p>排队追加：{session.queuedMessages.length}</p></details>
      {!!session.skills?.length && <details open><summary>实际 Skill 调用与来源</summary><pre aria-label="Agent Skill 记录">{JSON.stringify(session.skills, null, 2)}</pre></details>}
      {session.context && <details open aria-label="Agent 已使用上下文"><summary>请求前后可核对的来源版本</summary><ContextReceipt snapshot={session.context} /><details><summary>本会话历次上下文</summary><pre>{JSON.stringify(session.contextHistory, null, 2)}</pre></details></details>}
      <div aria-label="Agent 自动记忆"><h3>自动记忆写入与核对</h3>{session.memoryExtractions?.map(item => <article key={item.messageIndex}><strong>用户消息 {item.messageIndex + 1} · {extractionStates[item.state]}</strong><p>{item.reason}</p><p>来源：会话 {session.sessionId} / 消息 {item.messageIndex + 1}；分类请求 {item.logicalRequestId ?? '未发送'}</p>{item.memoryIds.map(id => <p key={id}>记忆 {id}：打开记忆中心 → 读取目录 → 查看原文与分类来源，撤销自动记忆或处理冲突。</p>)}</article>)}{!session.memoryExtractions?.length && <p>尚无提取记录；只会提取真实用户消息。</p>}<button disabled={disabled || !['completed', 'failed', 'cancelled'].includes(session.state)} onClick={() => void act(() => control('extract-memory'))}>核对尚未提取的用户消息</button><p>失败/未知记录不会自动重试；关闭、排除或撤销后不会因消息重放复活。</p></div>
      <h3>实际工具步骤</h3><ol aria-label="Agent 工具步骤">{session.tools.map(tool => <li key={tool.executionId}><strong>{tool.call.name} · {tool.state}</strong><p>{tool.reason}</p><p>call {tool.call.id} · execution {tool.executionId} · job {tool.jobId}</p><details><summary>工具请求参数</summary><pre>{tool.call.arguments}</pre></details>{tool.plan && <div className="agent-command-plan" aria-label="Agent 命令计划"><h4>审阅将要运行的命令</h4>{tool.plan.commands.map(command => <div key={command.stepId}><p>程序：<code>{command.executable}</code></p><p>参数：<code>{JSON.stringify(command.argv)}</code></p><p>工作目录：<code>{command.cwd}</code></p><p>超时：{command.timeoutMs / 1000} 秒</p></div>)}<p>只有批准下方计划后才会启动进程。脚本可产生文件或网络副作用，请核对实际参数。</p><details><summary>计划身份与校验摘要</summary><pre>{JSON.stringify(tool.plan, null, 2)}</pre></details></div>}{tool.state === 'waiting' && <div className="storage-actions"><button disabled={disabled} onClick={() => void act(() => control('approve-tool', { executionId: tool.executionId }))}>批准此命令计划</button><button disabled={busy} onClick={() => void act(() => control('reject-tool', { executionId: tool.executionId }))}>拒绝此命令</button></div>}{tool.state === 'unknown' && tool.call.name === 'run_command' && <button disabled={busy} onClick={() => void act(() => control('inspect-tool', { executionId: tool.executionId }))}>核对原 Runtime 作业</button>}{tool.result && <details><summary>工具结果</summary><pre aria-label="Agent 工具结果">{tool.result}</pre></details>}</li>)}</ol>
      <h3>用量与费用</h3><p aria-label="Agent 累计用量">会话累计 {countLabel(summary?.total.measurement)} · 请求尝试 {summary?.requests ?? 0} · 价格未知，费用待核对；取消/失败消耗保留。</p>{latestCall && <LiveUsage record={latestCall as Session['calls'][number]} />}
      <details><summary>模型请求与持久事件</summary><pre aria-label="Agent 持久事件">{JSON.stringify(session.events, null, 2)}</pre><pre>{JSON.stringify(session.calls, null, 2)}</pre></details>
    </>}
  </section>;
}
