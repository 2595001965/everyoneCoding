import { useEffect, useState } from 'react';
import { commandResultSchema, type Command } from '@everyonecode/contracts';
import { storageViewSchema } from '@everyonecode/storage/protocol';
import { createStableId } from '@everyonecode/domain';
import { plannerCommand, viewSchema, draftSchema, statusLabels, type PlanView, type PlanDraft } from '@everyonecode/planner/protocol';
import { ErrorNotice } from '@everyonecode/ui';
import { ImplementationPanel } from './implementation-panel.js';
export function PlannerPanel({ storage, execute, implementation, context, providers, locked, onDirty }: { storage: () => Promise<unknown>; execute: (c: Command) => Promise<unknown>; implementation?: (c: Command) => Promise<unknown>; context?: (c: Command) => Promise<unknown>; providers?: (c: Command) => Promise<unknown>; locked: boolean; onDirty: (dirty: boolean) => void }) {
  const [implementationDirty, setImplementationDirty] = useState(false);
  const [view, setView] = useState<PlanView>(), [id, setId] = useState(''), [workflowId, setWorkflow] = useState(''), [taskId, setTask] = useState('');
  const [raw, setRaw] = useState(''), [dirty, setDirty] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState(''), [jobId, setJob] = useState(''), [criterionId, setCriterion] = useState(''), [changeId, setChange] = useState('');
  const current = view?.current, task = current?.state.draft.tasks.find(t => t.id === taskId), status = current?.statuses.find(t => t.id === taskId);
  useEffect(() => { onDirty(dirty || busy || implementationDirty); }, [dirty, busy, implementationDirty]);
  useEffect(() => { return () => onDirty(false); }, []);
  function edit(value: string) { setRaw(value); setDirty(true); }
  async function call(payload: unknown) {
    const scope = view?.scope ?? storageViewSchema.parse(await storage()).scope, command = plannerCommand(scope, payload), result = commandResultSchema.parse(await execute(command));
    if (result.commandId !== command.commandId || result.correlation.requestId !== command.correlation.requestId) throw new Error('计划响应关联不匹配；先读取保存结果');
    if (!result.ok) throw new Error((result.error.issues?.map(i => i.message).join('；') ?? result.error.message));
    const next = viewSchema.parse(result.value); setView(next); if (next.current) { setId(next.current.ref.stableId); setTask(t => next.current!.state.tasks.some(r => r.spec.id === t) ? t : next.current!.state.tasks[0]!.spec.id); if (!dirty || payload && typeof payload === 'object' && 'action' in payload && ['create', 'save', 'refresh-sources'].includes(String(payload.action))) { setRaw(JSON.stringify(next.current.state.draft, null, 2)); setDirty(false); } } return next;
  }
  async function act(work: () => Promise<unknown>) { setBusy(true); setError(''); try { await work(); } catch (e) { setError(String(e)); } finally { setBusy(false); } }
  const base = { id, expectedVersion: current?.ref.version ?? 1 }, disabled = locked || busy || implementationDirty;
  function patchTask(patch: Partial<PlanDraft['tasks'][number]>) { try { const draft = JSON.parse(raw) as PlanDraft; edit(JSON.stringify({ ...draft, tasks: draft.tasks.map(t => t.id === taskId ? { ...t, ...patch } : t) }, null, 2)); } catch { setError('JSON 尚未修正；先在结构化编辑器修复后再使用表单'); } }
  return <section className="panel planner-panel" aria-label="实施计划与进度"><h2>实施计划 · 依赖 · 验收</h2>
    <p>本次交付 Web / Android，iOS／Apple 暂停。自动拆分只按已确认页面和明确关系形成草案，不猜测业务依赖；人工审阅后才能开始。所选任务可在下方冻结上下文并生成前后端代码。</p>
    <button disabled={disabled} onClick={() => void act(() => call({ action: 'read', ...(id ? { id } : {}) }))}>读取计划与来源</button>
    <label>确认流程<select aria-label="计划确认流程" disabled={disabled || dirty} value={workflowId} onChange={e => setWorkflow(e.target.value)}><option value="">选择三阶段当前已确认流程</option>{view?.workflows.map(w => <option key={w.id} value={w.id} disabled={!w.ready}>{w.name} · v{w.version} · {w.ready ? '三阶段已确认' : '待确认/复核'}</option>)}</select></label>
    <button disabled={disabled || dirty || !workflowId} onClick={() => void act(() => call({ action: 'create', workflowId, expectedWorkflowVersion: view!.workflows.find(w => w.id === workflowId)!.version }))}>拆分已确认方案</button>
    <label>已保存实施计划<select aria-label="已保存实施计划" disabled={disabled || dirty} value={id} onChange={e => { setId(e.target.value); void act(() => call({ action: 'read', id: e.target.value })); }}><option value="">选择计划</option>{view?.catalog.map(p => <option key={p.id} value={p.id}>{p.name} · v{p.version}</option>)}</select></label>
    {!view && <p>先读取当前项目，再选择已确认流程。未绑定源码、接口未扫描或有待确认阶段时将显示具体原因。</p>}
    {view && !view.catalog.length && <p>尚无计划。到开发流程确认需求、Web / Android 界面、技术方案，并在接口索引扫描实际源码，再拆分方案。</p>}
    {error && <ErrorNotice next="草案保留。先读取已保存计划与来源，核对另一写入者、原源码目录或缺失前置；修正后再保存。超时可能已提交，不能盲目重复创建。">{error}</ErrorNotice>}
    <p role="status">{busy ? '正在校验来源、依赖与持久记录…' : view?.message}</p>
    {current && <><h3>项目进度</h3><p aria-label="计划进度">总任务 {current.progress.total} · 已生成 {current.progress.generated} · 已验收 {current.progress.accepted} · 失败 {current.progress.failed} · 需复核 {current.progress.review}</p>
      <div aria-label="计划覆盖缺口"><h3>覆盖与待办</h3>{current.gaps.length ? <ul>{current.gaps.map((g, i) => <li key={i}>{g}</li>)}</ul> : <p>已覆盖所记录需求、页面/功能及当前目标端；不代表功能已验收。</p>}</div>
      <button disabled={disabled || dirty || current.state.approved} onClick={() => void act(() => call({ action: 'approve', ...base }))}>审核计划并允许调度</button>
      <h3>任务 DAG 与顺序</h3><ul aria-label="计划任务列表">{current.state.draft.order.map(tid => { const spec = current.state.draft.tasks.find(t => t.id === tid)!, s = current.statuses.find(t => t.id === tid)!; return <li key={tid}><button className="secondary" disabled={disabled || dirty} onClick={() => { setTask(tid); setCriterion(''); }}>{spec.name}</button> · {statusLabels[s.state]} · 依赖 {spec.dependencies.length} <small>{tid}</small></li>; })}</ul>
      {task && <section aria-label="计划任务详情"><h3>{task.name} · {status && statusLabels[status.state]}</h3><p>{task.goal}</p><p>范围：{task.targets.join(' / ')} · {task.objects.map(o => view.objects.find(e => e.ref.stableId === o.stableId)?.name ?? o.stableId).join('、')}</p>
        <p>产物：{task.outputs.join('；')}</p><p>验收：{task.acceptance.map(a => a.description).join('；')}</p>
        <ul>{status?.reasons.map((r, i) => <li key={i}>{r}</li>)}</ul>
        <button disabled={disabled || dirty || !status?.executable} onClick={() => void act(() => call({ action: 'task', ...base, taskId, operation: 'start' }))}>开始计划项</button>
        <button disabled={disabled || dirty || !['pending', 'running'].includes(status?.state ?? '')} onClick={() => void act(() => call({ action: 'task', ...base, taskId, operation: 'pause' }))}>暂停计划项</button>
        <button disabled={disabled || dirty || status?.state !== 'paused'} onClick={() => void act(() => call({ action: 'task', ...base, taskId, operation: 'resume' }))}>继续计划项</button>
        <button disabled={disabled || dirty} onClick={() => void act(() => call({ action: 'refresh-sources', ...base, taskId }))}>已核对来源，重新实施</button>
        <p>暂停的是计划调度；已启动的 Agent/进程在各自入口停止。重开客户端只读取状态，不重发模型或自动启动进程。</p>
        <details><summary>人工调整范围、顺序和依赖</summary><label>任务名称<input aria-label="计划任务名称" disabled={disabled} value={(() => { try { return JSON.parse(raw).tasks.find((t: PlanDraft['tasks'][number]) => t.id === taskId)?.name ?? task.name; } catch { return task.name; } })()} onChange={e => patchTask({ name: e.target.value })} /></label>
          <label>前置任务<select aria-label="计划前置任务" multiple disabled={disabled} value={(() => { try { return JSON.parse(raw).tasks.find((t: PlanDraft['tasks'][number]) => t.id === taskId)?.dependencies ?? task.dependencies; } catch { return task.dependencies; } })()} onChange={e => patchTask({ dependencies: [...e.target.selectedOptions].map(o => o.value as typeof task.id) })}>{current.state.draft.tasks.filter(t => t.id !== taskId).map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
          <button disabled={disabled} onClick={() => { try { const d = JSON.parse(raw) as PlanDraft, i = d.order.indexOf(task.id); if (i > 0) [d.order[i - 1], d.order[i]] = [d.order[i]!, d.order[i - 1]!]; edit(JSON.stringify(d, null, 2)); } catch { setError('先修正 JSON'); } }}>任务向前显示</button>
          <p>显示顺序与依赖执行顺序分开。精确对象/需求/目标端/文件/产物/验收可在下方 JSON 调整；目录列出当前稳定 ID。</p>
        </details>
        <label>关联变更集<select aria-label="计划关联变更集" value={changeId} disabled={disabled} onChange={e => setChange(e.target.value)}><option value="">选择本项目真实变更集</option>{view.changes.map(c => <option key={c.stableId} value={c.stableId}>{c.stableId} · v{c.version}</option>)}</select></label>
        <button disabled={disabled || dirty || !changeId} onClick={() => void act(() => call({ action: 'link-change', ...base, taskId, change: view.changes.find(c => c.stableId === changeId)! }))}>关联产物，保持待验证</button>
        <label>验收条件<select aria-label="计划验收条件" value={criterionId} disabled={disabled} onChange={e => setCriterion(e.target.value)}><option value="">选择一项</option>{task.acceptance.map(a => <option key={a.id} value={a.id}>{a.kind} · {a.description}</option>)}</select></label>
        <label>实际验证任务 ID<input aria-label="计划验证任务ID" value={jobId} onChange={e => setJob(e.target.value)} placeholder="Runtime job UUID" /></label>
        <button disabled={disabled || dirty || !criterionId || !jobId} onClick={() => void act(() => call({ action: 'verify', ...base, taskId, criterionId, jobId }))}>核对实际验证结果</button>
        <details><summary>验证记录关联规则及当前证据</summary><p>使用底部任务终端审阅并授权实际构建/行为/回归命令。任务必须含当前 taskId，correlation.taskId，correlation.changeSetId 与验收条件 correlation.causationId；不接受模型自报成功。</p><pre>{JSON.stringify({ taskId: task.id, correlation: { requestId: createStableId(), jobId: '实际 Runtime job UUID', taskId: task.id, changeSetId: changeId, causationId: criterionId } }, null, 2)}</pre><pre>{JSON.stringify(current.state.tasks.find(r => r.spec.id === taskId), null, 2)}</pre></details>
      </section>}
      <details open={dirty}><summary>计划结构化草案与范围目录</summary><label>实施计划 JSON<textarea aria-label="实施计划JSON" rows={20} value={raw} disabled={disabled} onChange={e => edit(e.target.value)} /></label>
        <button disabled={disabled || !dirty} onClick={() => void act(() => call({ action: 'save', ...base, draft: draftSchema.parse(JSON.parse(raw)) }))}>校验并保存实施计划</button>
        <button className="secondary" disabled={disabled} onClick={() => { setDirty(false); setRaw(JSON.stringify(current.state.draft, null, 2)); }}>放弃未保存计划编辑</button>
        <details><summary>需求到任务索引</summary>{current.state.requirements.map(r => <p key={r.id}>{r.id} · {r.text} · 任务：{current.state.tasks.filter(t => t.spec.requirements.includes(r.id)).map(t => t.spec.name).join('、') || '未覆盖'}</p>)}</details>
        <details><summary>对象及资料基线</summary><pre>{JSON.stringify({ baseline: current.state.baseline, objects: view.objects.map(e => ({ name: e.name, ref: e.ref })) }, null, 2)}</pre></details>
      </details>
      {task && implementation && context && providers && <ImplementationPanel key={taskId} plan={view} taskId={taskId} storage={storage} execute={implementation} context={context} providers={providers} locked={locked || dirty || busy} onDirty={setImplementationDirty} />}
    </>}
  </section>;
}
