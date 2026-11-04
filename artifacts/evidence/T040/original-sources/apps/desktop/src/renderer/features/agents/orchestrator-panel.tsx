import { useEffect, useRef, useState } from 'react';
import { commandResultSchema, type Command } from '@everyonecode/contracts';
import { createStableId } from '@everyonecode/domain';
import { storageViewSchema, type StorageScope } from '@everyonecode/storage/protocol';
import { plannerCommand, viewSchema as planViewSchema, type PlanView } from '@everyonecode/planner/protocol';
import { responseSchema as providerResponseSchema, type ProviderView } from '@everyonecode/providers/protocol';
import { orchestratorCommand, viewSchema, defaultPolicy, type OrchestratorView } from '@everyonecode/agent-orchestrator/protocol';
import { ErrorNotice } from '@everyonecode/ui';
import './orchestrator.css';
import { AgentMergePanel } from './merge-panel.js';
export function OrchestratorPanel({ storage, execute, merge, planner, providers, locked, onDirty }: { storage: () => Promise<unknown>; execute: (c: Command) => Promise<unknown>; merge: (c: Command) => Promise<unknown>; planner: (c: Command) => Promise<unknown>; providers: (c: Command) => Promise<unknown>; locked: boolean; onDirty: (dirty: boolean) => void }) {
  const [scope, setScope] = useState<StorageScope>(), [view, setView] = useState<OrchestratorView>(), [plan, setPlan] = useState<PlanView>(), [models, setModels] = useState<ProviderView>();
  const [planId, setPlanId] = useState(''), [taskId, setTaskId] = useState(''), [modelId, setModelId] = useState(''), [message, setMessage] = useState(''), [append, setAppend] = useState(''), [id, setId] = useState(''), [mode, setMode] = useState<'copy' | 'worktree'>('copy');
  const [policy, setPolicy] = useState(defaultPolicy), [closePolicy, setClosePolicy] = useState<'continue' | 'stop'>('continue'), [busy, setBusy] = useState(false), [error, setError] = useState(''), [status, setStatus] = useState('先读取已审核计划及本地Provider，再分配任务');
  const [tokenBudget, setTokenBudget] = useState(100000);
  const [mergeDirty, setMergeDirty] = useState(false);
  const [executionPolicy, setExecutionPolicy] = useState<'read-only' | 'isolated-changesets'>('isolated-changesets');
  const mounted = useRef(true), reading = useRef(false);
  useEffect(() => { onDirty(Boolean(message || append || busy || mergeDirty)); }, [message, append, busy, mergeDirty]);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  async function result(c: Command, fn: (c: Command) => Promise<unknown>) { const r = commandResultSchema.parse(await fn(c)); if (r.commandId !== c.commandId || JSON.stringify(r.correlation) !== JSON.stringify(c.correlation)) throw new Error('响应关联不匹配，读取原ID，不重试发送'); if (!r.ok) throw new Error(r.error.issues?.map(i => i.message).join('；') || r.error.message); return r.value; }
  async function call(payload: unknown) { const s = scope ?? storageViewSchema.parse(await storage()).scope; const next = viewSchema.parse(await result(orchestratorCommand(s, payload), execute)); if (mounted.current) { setView(next); if (next.focusId) setId(old => old || next.focusId!); } return next; }
  async function act(work: () => Promise<void>) { setBusy(true); setError(''); try { await work(); } catch (e) { setError(String(e)); setStatus('失败；草稿与原任务记录保留'); } finally { setBusy(false); } }
  async function load() { const s = storageViewSchema.parse(await storage()).scope; setScope(s); const p = planViewSchema.parse(await result(plannerCommand(s, { action: 'read', ...(planId ? { id: planId } : {}) }), planner)); setPlan(p); const m = providerResponseSchema.parse(await result({ ...plannerCommand(s, { action: 'read' }), name: 'providers.execute' }, providers)); setModels(m.view); const v = viewSchema.parse(await result(orchestratorCommand(s, { action: 'read' }), execute)); setView(v); setPolicy({ ...v.policy }); setStatus('已读取共享队列、实际会话与预算'); }
  useEffect(() => { if (!scope) return; const timer = setInterval(() => { if (reading.current) return; reading.current = true; void call({ action: 'read' }).catch(e => { if (mounted.current) setError(String(e)); }).finally(() => { reading.current = false; }); }, 700); return () => clearInterval(timer); }, [scope]);
  const current = view?.entries.find(e => e.assignment.id === id), task = plan?.current?.state.tasks.find(t => t.spec.id === taskId), model = models?.models.find(m => m.ref.stableId === modelId);
  const unavailable = locked || busy;
  return <section className="panel orchestrator-panel" aria-label="多窗口Agent调度与隔离"><h2>多窗口 Agent 调度与写入隔离</h2><p>Web · Android · iOS 计划使用同一调度入口。每项冻结源码/资料和模型；只允许隔离区内 ChangeSet 写入，不开放任意命令。无 OS 沙箱；合并/原生验收仍分别进行。</p>
    <details><summary>Agent 合并与联合验证</summary><AgentMergePanel storage={storage} execute={merge} providers={providers} locked={locked} onDirty={setMergeDirty} /></details>
    <button disabled={busy} onClick={() => void act(load)}>读取并发计划与队列</button><p role="status">{status}</p>{error && <ErrorNotice next="先读取原任务ID、会话及隔离目录；应答未知不重新分配。计划变化先复核，未知用量保持停止，保留所有产物。">{error}</ErrorNotice>}
    <fieldset disabled={unavailable}><legend>共享并发与总预算</legend>{(['maxConcurrent', 'providerConcurrent', 'tokenBudget'] as const).map(k => <label key={k}>{k === 'maxConcurrent' ? '全局最大并发' : k === 'providerConcurrent' ? 'Provider最大并发' : '身份共享Token预算'}<input aria-label={k} type="number" value={policy[k]} onChange={e => setPolicy({ ...policy, [k]: Number(e.target.value) })} /></label>)}<button onClick={() => void act(async () => { await call({ action: 'configure', policy }); })}>保存共享调度策略</button></fieldset>
    <fieldset disabled={unavailable || !scope}><legend>独立任务分配</legend>
      <label>已审核实施计划<select aria-label="并发实施计划" value={planId} onChange={e => { setPlanId(e.target.value); setTaskId(''); if (scope) void act(async () => setPlan(planViewSchema.parse(await result(plannerCommand(scope, { action: 'read', id: e.target.value }), planner)))); }}><option value="">选择计划</option>{plan?.catalog.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
      <label>计划任务<select aria-label="并发计划任务" value={taskId} onChange={e => setTaskId(e.target.value)}><option value="">选择已具备依赖任务</option>{plan?.current?.state.tasks.map(t => <option key={t.spec.id} value={t.spec.id}>{t.spec.name} · {plan.current!.statuses.find(s => s.id === t.spec.id)?.executable ? '可执行' : '不可执行'}</option>)}</select></label>
      {task && <><p>可写文件：{task.spec.files.join('、') || '未分配（不能启动）'}；目标端 {task.spec.targets.join(' / ')}</p><details><summary>范围、依赖与验收条件</summary><pre>{JSON.stringify(task, null, 2)}</pre></details></>}
      <label>独立Provider / Model<select aria-label="并发模型" value={modelId} onChange={e => setModelId(e.target.value)}><option value="">选择已配置直连模型</option>{models?.models.map(m => <option key={m.ref.stableId} value={m.ref.stableId}>{models.providers.find(p => p.ref.stableId === m.model.providerId)?.name} / {m.model.modelId}</option>)}</select></label>
      <label>隔离方式<select aria-label="Agent隔离方式" value={mode} onChange={e => setMode(e.target.value as typeof mode)}><option value="copy">当前源码副本（保留未提交内容）</option><option value="worktree">固定HEAD worktree（源码必须一致）</option></select></label>
      <label>关闭任务窗口<select aria-label="Agent关闭策略" value={closePolicy} onChange={e => setClosePolicy(e.target.value as typeof closePolicy)}><option value="continue">继续后台执行</option><option value="stop">停止此任务</option></select></label>
      <label>此Agent总Token预算<input aria-label="独立AgentToken预算" type="number" value={tokenBudget} onChange={e => setTokenBudget(Number(e.target.value))} /></label>
      <label>此Agent执行策略<select aria-label="独立Agent执行策略" value={executionPolicy} onChange={e => setExecutionPolicy(e.target.value as typeof executionPolicy)}><option value="read-only">只读文件/检索</option><option value="isolated-changesets">只读 + 隔离ChangeSet草案</option></select></label>
      <label>任务描述<textarea aria-label="并发任务描述" value={message} onChange={e => setMessage(e.target.value)} /></label>
      <button disabled={!task || !model || !message.trim()} onClick={() => void act(async () => { const assignment = { id: createStableId(), scope: scope!, planId, taskId, name: task!.spec.name, message, model: model!.model, tokenBudget, mode, closePolicy, executionPolicy }; setId(assignment.id); await call({ action: 'enqueue', assignment }); setMessage(''); setStatus('任务已持久分配；读取原ID核对进度，不因应答超时重发'); })}>创建隔离Agent并排队</button>
      <button className="secondary" onClick={() => { setMessage(''); setAppend(''); }}>放弃未提交描述</button>
    </fieldset>
    <h3>所有窗口共享状态</h3><p>已知实际Token：{view?.budget.knownTokens ?? '未知'} · 在途预留：{view?.budget.reservedTokens ?? '未知'} · 未知请求：{view?.budget.unknownRequests ?? '未知'} · {view?.budget.stopped ? '预算停止' : '按预算调度'}</p><p>费用/余额：本入口不提供权威金额。使用原用量/费用明细核对；未知不是免费。</p>
    <details><summary>共享对象与文件占用（重复占用需联合核对）</summary><pre>{JSON.stringify(view?.claims, null, 2)}</pre></details>
    <ul aria-label="并发Agent列表">{view?.entries.map(e => <li key={e.assignment.id}><button className="secondary" onClick={() => setId(e.assignment.id)}>{e.assignment.name} · {e.state}</button><small>Agent {e.session?.agentId ?? '尚未启动'} · task {e.assignment.taskId}</small></li>)}</ul>
    {current && <><h3>{current.assignment.name} · {current.state}</h3><p>最近调度记录（{current.updatedAt}）：{current.reason}</p><p className="storage-id">任务 {current.assignment.id}<br />Agent {current.session?.agentId ?? '未启动'}<br />隔离目录 {current.workspace?.root ?? '准备中'}<br />资料摘要 {current.workspace?.dataHash ?? '未冻结'}</p>
      {current.products?.map(p => <p key={p.changeSetId}>隔离产物 {p.changeSetId} · {p.phase} · 当时记录（{p.observedAt}）：{p.message}。主项目当前联合结果见上方合并面板。</p>)}
      <div>{(['pause', 'resume', 'cancel', 'abandon-unknown', 'open-window'] as const).map(action => <button disabled={busy} key={action} onClick={() => void act(async () => { await call({ action, id }); })}>{{ pause: '暂停Agent', resume: '继续Agent', cancel: '取消Agent', 'abandon-unknown': '结束未知回合', 'open-window': '打开独立Agent窗口' }[action]}</button>)}</div>
      <label>此任务关闭窗口策略<select value={current.closePolicy} aria-label="当前Agent关闭策略" onChange={e => void act(async () => { await call({ action: 'close-policy', id, policy: e.target.value }); })}><option value="continue">继续后台执行</option><option value="stop">停止任务</option></select></label>
      <label>追加当前范围描述<textarea aria-label="追加并发描述" value={append} onChange={e => setAppend(e.target.value)} /></label><button disabled={!append.trim() || busy} onClick={() => void act(async () => { await call({ action: 'append', id, message: append }); setAppend(''); })}>追加任务描述</button>
      <details><summary>冻结上下文与实际请求/步骤/用量</summary><pre>{JSON.stringify({ context: current.workspace?.context, session: current.session }, null, 2)}</pre></details>
      {current.session?.tools.filter(t => t.call.name === 'draft_changes' && t.state === 'completed').map(t => { const result = JSON.parse(t.result!); return <article key={t.executionId}><h4>隔离变更集 {result.changeSetId}</h4><pre>{JSON.stringify(result.items, null, 2)}</pre><button disabled={busy} onClick={() => void act(async () => { await call({ action: 'apply-draft', id, changeSetId: result.changeSetId }); setStatus('隔离产物应用完成；请在联合合并入口核对主项目结果'); })}>应用此隔离草案</button><button disabled={busy} onClick={() => void act(async () => { await call({ action: 'recover-draft', id, changeSetId: result.changeSetId }); })}>核对恢复此隔离草案</button></article>; })}
    </>}
  </section>;
}
