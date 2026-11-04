import { useEffect, useRef, useState } from 'react';
import { commandResultSchema, type Command, type EntityRef } from '@everyonecode/contracts';
import { createStableId } from '@everyonecode/domain';
import { storageViewSchema } from '@everyonecode/storage/protocol';
import { type PlanView } from '@everyonecode/planner/protocol';
import { providerCommand, responseSchema, type ProviderView } from '@everyonecode/providers/protocol';
import { type ContextSnapshot } from '@everyonecode/context/protocol';
import { implementationCommand, viewSchema, labels, type ImplementationView } from '@everyonecode/implementation-engine/protocol';
import { ErrorNotice } from '@everyonecode/ui';
import { ContextPanel, ContextReceipt } from '../context/context-panel.js';
export function ImplementationPanel({ storage, plan, taskId, execute, context, providers, locked, onDirty }: { storage: () => Promise<unknown>; plan: PlanView; taskId: string; execute: (c: Command) => Promise<unknown>; context: (c: Command) => Promise<unknown>; providers: (c: Command) => Promise<unknown>; locked: boolean; onDirty: (v: boolean) => void }) {
  const [view, setView] = useState<ImplementationView>(), [models, setModels] = useState<ProviderView>(), [model, setModel] = useState(''), [id, setId] = useState('');
  const [instruction, setInstruction] = useState(''), [rules, setRules] = useState(''), [backend, setBackend] = useState<'unspecified' | 'none' | 'required'>('unspecified'), [backendFiles, setBackendFiles] = useState('');
  const [fixed, setFixed] = useState<ContextSnapshot>(), [selected, setSelected] = useState<EntityRef>(), [checks, setChecks] = useState('[]'), [automatic, setAutomatic] = useState(false);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [editing, setEditing] = useState(false), [raw, setRaw] = useState(''), [jobId, setJob] = useState(''), [criterionId, setCriterion] = useState(''), [recoverId, setRecoverId] = useState('');
  const polling = useRef(false), mounted = useRef(true), current = view?.current;
  const task = plan.current?.state.tasks.find(t => t.spec.id === taskId), running = current?.state === 'running', disabled = locked || busy;
  useEffect(() => { onDirty(Boolean(instruction || rules || editing || busy || running)); }, [instruction, rules, editing, busy, running]);
  useEffect(() => () => { mounted.current = false; onDirty(false); }, []);
  useEffect(() => { setFixed(undefined); setView(undefined); setId(''); setSelected(undefined); }, [taskId, plan.current?.ref.stableId]);
  async function request(payload: unknown) {
    const command = implementationCommand(plan.scope, payload), r = commandResultSchema.parse(await execute(command));
    if (r.commandId !== command.commandId || r.correlation.requestId !== command.correlation.requestId) throw new Error('实施响应关联不匹配；读取原请求');
    if (!r.ok) throw new Error(r.error.issues?.map(i => i.message).join('；') || r.error.message);
    const next = viewSchema.parse(r.value); if (JSON.stringify(next.scope) !== JSON.stringify(plan.scope)) throw new Error('实施范围已变化');
    if (mounted.current) { setView(next); if (next.current) { setId(next.current.id); if (!editing) setRaw(next.current.raw); } } return next;
  }
  async function act(work: () => Promise<unknown>) { setBusy(true); setError(''); try { await work(); } catch (e) { setError(String(e)); } finally { if (mounted.current) setBusy(false); } }
  async function read() {
    await request({ action: 'read', ...(id ? { id } : {}) }); const saved = storageViewSchema.parse(await storage());
    setSelected(saved.records.find(r => r.entity.ref.kind === 'task' && r.entity.ref.stableId === taskId)?.entity.ref);
    const c = providerCommand(plan.scope, { action: 'read' }), r = commandResultSchema.parse(await providers(c));
    if (!r.ok || r.commandId !== c.commandId || r.correlation.requestId !== c.correlation.requestId) throw new Error('无法读取模型配置'); setModels(responseSchema.parse(r.value).view);
  }
  useEffect(() => { if (!running || busy) return; const timer = setInterval(() => { if (polling.current) return; polling.current = true; void request({ action: 'read', id: current!.id }).catch(e => setError(String(e))).finally(() => { polling.current = false; }); }, 1500); return () => clearInterval(timer); }, [running, current?.id, busy]);
  const control = (action: string, extra: object = {}) => request({ action, id: current!.id, expectedVersion: current!.version, ...extra });
  return <section className="panel" aria-label="前后端实施引擎"><h3>所选对象的前后端实施</h3><p>先审核并开始计划项。代码只写入计划已审核文件；缺少业务规则保持待补充。生成、应用与验收分别显示。</p>
    <button disabled={busy} onClick={() => void act(read)}>读取实施记录与模型</button>
    {error && <ErrorNotice next="编辑保留。先读取原实施/模型请求及变更集；未知结果到变更集中心核对或恢复。修正计划范围后使用新记录重新冻结。">{error}</ErrorNotice>}
    <p role="status">{busy ? '正在核对实际来源与持久结果…' : view?.message}</p>
    <label>历史实施<select aria-label="历史实施" disabled={busy || editing || running} value={id} onChange={e => { setId(e.target.value); void act(() => request({ action: 'read', id: e.target.value })); }}><option value="">选择保存的实施</option>{view?.catalog.map(r => <option key={r.id} value={r.id}>{r.name} · {r.state} · v{r.version}</option>)}</select></label>
    <details open={!current}><summary>冻结新的实施范围</summary>
      <label>实施模型<select aria-label="实施模型" disabled={disabled || running} value={model} onChange={e => setModel(e.target.value)}><option value="">选择渠道 / 模型</option>{models?.models.map(m => <option key={m.ref.stableId} value={m.ref.stableId}>{models.providers.find(p => p.ref.stableId === m.model.providerId)?.name} / {m.name} · {m.model.endpointType}</option>)}</select></label>
      <label>实施描述<textarea aria-label="实施描述" value={instruction} disabled={disabled || running} onChange={e => setInstruction(e.target.value)} /></label>
      <label>后端需要<select aria-label="后端需要" value={backend} disabled={disabled || running} onChange={e => setBackend(e.target.value as typeof backend)}><option value="unspecified">尚未明确</option><option value="none">仅前端，不需要后端</option><option value="required">需要真实后端</option></select></label>
      <label>业务规则与数据约束<textarea aria-label="业务规则与数据约束" value={rules} disabled={disabled || running} onChange={e => setRules(e.target.value)} /></label>
      <label>已审核后端文件（每行一个）<textarea aria-label="已审核后端文件" value={backendFiles} disabled={disabled || running} onChange={e => setBackendFiles(e.target.value)} /></label>
      <p>任务文件：{task?.spec.files.join('、') || '尚未声明；先在计划中补充路径并重新审核'}</p>
      <ContextPanel key={taskId} storage={storage} execute={context} instruction={instruction.trim()} selectedObject={selected} onReady={setFixed} locked={disabled || Boolean(running)} />
      <button disabled={disabled || running || !fixed || !model || fixed.options.instruction !== instruction.trim()} onClick={() => void act(async () => { const m = models!.models.find(m => m.ref.stableId === model)!.model; await request({ action: 'prepare', id: createStableId(), planId: plan.current!.ref.stableId, expectedPlanVersion: plan.current!.ref.version, taskId, contextId: fixed!.id, model: m, backend, rules, backendFiles: backendFiles.split(/\r?\n/).map(s => s.trim()).filter(Boolean) }); setInstruction(''); setRules(''); setFixed(undefined); })}>冻结实施与业务规则</button>
      <button className="secondary" disabled={busy} onClick={() => { setInstruction(''); setRules(''); setFixed(undefined); setEditing(false); }}>放弃未提交实施编辑</button>
    </details>
    {current && <div aria-label="实施结果"><h4>{labels[current.state]} · v{current.version}</h4><p>{current.reason}</p><p>模型请求 {current.id} · {current.model.providerId} / {current.model.modelId} · {current.model.endpointType}；实际/未知用量在模型与渠道按此ID核对。</p>
      <p>计划项 {current.task.id} · {current.task.targets.join(' / ')} · 后端 {current.backend}</p><p>共享影响：{current.shared.join('；') || '未发现已记录的共享实例；仍须核对修改文件的调用方'}</p>
      <button disabled={disabled || current.state !== 'prepared'} onClick={() => void act(() => control('generate'))}>使用真实模型生成代码</button>
      <button disabled={busy || !['prepared', 'running', 'review', 'invalid', 'waiting_input'].includes(current.state)} onClick={() => void act(() => control('cancel'))}>取消本次实施生成</button>
      <details><summary>冻结上下文与源码基线</summary>{view.context && <ContextReceipt snapshot={view.context} />}<pre>{JSON.stringify(current.files, null, 2)}</pre></details>
      <details open={editing}><summary>结构化输出及修订</summary><pre>{current.raw || '尚无完整模型输出'}</pre><button disabled={disabled || !['review', 'invalid'].includes(current.state)} onClick={() => { setRaw(current.raw); setEditing(true); }}>修订本次输出</button>{editing && <><textarea aria-label="实施输出JSON" rows={20} value={raw} onChange={e => setRaw(e.target.value)} /><button disabled={disabled} onClick={() => void act(async () => { await control('correct', { raw }); setEditing(false); })}>校验实施修订</button><button disabled={busy} onClick={() => setEditing(false)}>放弃输出修订</button></>}</details>
      <label>审阅的验证命令 JSON<textarea aria-label="实施验证命令JSON" value={checks} onChange={e => setChecks(e.target.value)} disabled={disabled || current.state !== 'review'} /></label><p>命令格式为 name / tool / argv / timeoutMs 数组；会实际执行。构建、业务和无关功能回归必须测试对应行为。</p>
      <button disabled={disabled || editing || current.state !== 'review'} onClick={() => void act(() => control('draft', { checks: JSON.parse(checks) }))}>保存实施变更集</button>
      {view.changes && <><p>变更集 {current.changeId} · {view.changes.phase} · {view.changes.message}</p>{view.changes.items.map(i => <details key={i.id}><summary>{i.label} · 实际差异</summary><div className="workflow-diff"><pre>{i.before || '新增'}</pre><pre>{i.after || '删除'}</pre></div></details>)}<pre>{JSON.stringify(view.changes.checks, null, 2)}</pre><label><input type="checkbox" aria-label="实施自动应用策略" checked={automatic} onChange={e => setAutomatic(e.target.checked)} disabled={disabled} />要求已审阅检查通过后自动应用</label><button disabled={disabled || current.state !== 'drafted'} onClick={() => void act(() => control('apply', { automatic }))}>应用实施变更集并关联计划</button><p>逐项接受、一次撤销、取消验证及中断恢复可使用「变更集」标签的同一ID。</p></>}
      <label>实施验收条件<select aria-label="实施验收条件" value={criterionId} onChange={e => setCriterion(e.target.value)}><option value="">选择条件</option>{current.task.acceptance.map(a => <option key={a.id} value={a.id}>{a.kind} · {a.description}</option>)}</select></label><label>实际Runtime验证ID<input aria-label="实施验证任务ID" value={jobId} onChange={e => setJob(e.target.value)} /></label>
      <button disabled={disabled || !criterionId || !jobId || !current.changeId} onClick={() => void act(() => control('verify', { criterionId, jobId }))}>核对实施实际验收</button><p>Runtime任务须关联 taskId={current.task.id}、changeSetId={current.changeId ?? '应用后的ID'}、causationId=验收条件ID。本次 Web、Android 分别运行，iOS／Apple 暂停，Widget或浏览器不能替代原生验收。</p><pre>{JSON.stringify(view.plan?.current?.statuses.find(s => s.id === current.task.id), null, 2)}</pre>
      <details><summary>中断后的原变更集核对</summary><label>原变更集ID<input aria-label="实施恢复变更集ID" value={recoverId} onChange={e => setRecoverId(e.target.value)} /></label><button disabled={disabled || !recoverId || !current.output} onClick={() => void act(() => control('reconcile', { changeId: recoverId }))}>核对原变更集并恢复关联</button><p>先在变更集中心恢复未完成事务，再输入原ID；只接受与本次输出一致的实际补丁。{current.changeId && <>已记录原变更集 {current.changeId}，核对时须使用该ID。</>}这个操作不会重新调用模型或应用代码。</p></details>
    </div>}
  </section>;
}
