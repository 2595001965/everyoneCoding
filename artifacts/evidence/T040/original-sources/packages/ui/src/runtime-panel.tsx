import { useEffect, useRef, useState } from 'react';
import { commandResultSchema, commandSchema, jobEventSchema, type Command, type JobEvent } from '@everyonecode/contracts';
import { createStableId } from '@everyonecode/domain';
import { runtimeViewSchema, jobSpecSchema, type JobPlan, type RuntimeView, type Job } from '@everyonecode/runtime/protocol';
import { storageViewSchema } from '@everyonecode/storage/protocol';
import { ErrorNotice } from './error-notice.js';
const labels = { queued: '等待执行', running: '执行中', waiting: '等待恢复核对', completed: '已完成', failed: '失败', cancelled: '已取消' };
const recovery = { none: '无需恢复', retryable: '可安全重试：需重新确认执行', local_recovery: '本地待恢复：先检查输出和工作目录', remote_unknown: '远程结果未知：先核对远程记录，禁止盲目重试' };
export function RuntimePanel({ load, storage, pickDirectory, subscribe }: {
  load: (command: Command) => Promise<unknown>; storage: () => Promise<unknown>; pickDirectory: () => Promise<unknown>;
  subscribe: (callback: (event: unknown) => void) => Promise<() => void>;
}) {
  const [view, setView] = useState<RuntimeView>(); const [plan, setPlan] = useState<JobPlan>(); const [resume, setResume] = useState(false);
  const [cwd, setCwd] = useState(''); const [argv, setArgv] = useState('["--version"]'); const [tool, setTool] = useState('node'); const [timeout, setTimeoutValue] = useState('30000');
  const [strategy, setStrategy] = useState<'safe_retry' | 'manual' | 'remote_unknown'>('manual');
  const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const [status, setStatus] = useState('');
  const [selected, setSelected] = useState(''); const [events, setEvents] = useState<JobEvent[]>([]);
  const generation = useRef(0); const mounted = useRef(true); const pending = useRef(false);
  const current = view?.jobs.find(job => job.spec.jobId === selected);
  function invalidate() { setPlan(undefined); setResume(false); setStatus('执行草稿已修改，请重新检查命令'); }
  async function request(payload: unknown, apply = true) {
    const scope = storageViewSchema.parse(await storage()).scope;
    const command = commandSchema.parse({ protocolVersion: { major: 1, minor: 0 }, commandId: createStableId(), name: 'runtime.execute', identityId: scope.identityId, projectId: scope.projectId,
      correlation: { requestId: createStableId() }, issuedAt: new Date().toISOString(), payload });
    const raw = await load(command);
    if (raw && typeof raw === 'object' && 'runtimeError' in raw) throw new Error('后台运行服务不可用，请重启客户端并读取已保存任务');
    const result = commandResultSchema.parse(raw);
    if (result.commandId !== command.commandId || result.correlation.requestId !== command.correlation.requestId) throw new Error('任务响应不匹配，请重新读取持久状态');
    if (!result.ok) throw new Error(result.error.code + '：' + result.error.message + (result.error.issues?.map(issue => ' · ' + issue.message).join('') ?? ''));
    const next = runtimeViewSchema.parse(result.value);
    if (apply && mounted.current) setView(next); return next;
  }
  async function act(work: () => Promise<void>) {
    setBusy(true); setError('');
    try { await work(); } catch (error) { if (mounted.current) setError(error instanceof Error ? error.message : '任务操作失败，请重新读取已保存状态'); }
    finally { if (mounted.current) setBusy(false); }
  }
  async function read() { const next = await request({ action: 'list' }); if (!next.scope.projectId) throw new Error('请先在本地资料中选择项目'); setStatus('已读取持久任务'); }
  async function review(job?: Job) {
    const scope = storageViewSchema.parse(await storage()).scope; const jobId = createStableId();
    const spec = job?.spec ?? jobSpecSchema.parse({ schemaVersion: 1, jobId, name: '本地进程任务', scope, correlation: { requestId: createStableId(), jobId },
      steps: [{ id: createStableId(), name: '执行命令', tool, argv: JSON.parse(argv), cwd, timeoutMs: Number(timeout), recovery: strategy }] });
    const next = await request({ action: 'prepare', spec }); setPlan(next.plan); setResume(Boolean(job)); setStatus(job ? '已检查剩余步骤，请重新授权恢复' : '命令已检查，等待执行授权');
  }
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; generation.current++; }; }, []);
  useEffect(() => {
    if (!view?.scope.projectId) return;
    const id = ++generation.current; let dispose: (() => void) | undefined;
    void subscribe(raw => {
      if (generation.current !== id || !mounted.current) return;
      try { const event = jobEventSchema.parse(raw); if (event.identityId !== view.scope.identityId || event.projectId !== view.scope.projectId || event.jobId !== selected) return;
        setEvents(previous => [...previous.filter(e => e.sequence !== event.sequence), event].sort((a, b) => a.sequence - b.sequence).slice(-500));
      } catch { setError('收到非法任务事件，请重新读取已保存状态'); }
    }).then(unsubscribe => { if (generation.current !== id) unsubscribe(); else dispose = unsubscribe; }).catch(() => setError('任务事件连接失败，请重读或重启客户端'));
    const timer = setInterval(() => {
      if (pending.current || busy) return; pending.current = true;
      void request({ action: 'list' }, false).then(next => {
        if (generation.current !== id || !mounted.current) return;
        if (next.scope.identityId !== view.scope.identityId || next.scope.projectId !== view.scope.projectId) { setPlan(undefined); setSelected(''); setEvents([]); }
        setView(next);
      }).catch(() => { if (generation.current === id) setError('后台状态连接失败，请读取已保存任务，避免重复执行'); }).finally(() => { pending.current = false; });
    }, 1000);
    return () => { clearInterval(timer); dispose?.(); generation.current++; };
    // Reconnect on scope/selection, not on every persisted state update.

  }, [view?.scope.identityId, view?.scope.projectId, selected, busy]);
  async function select(job: Job) {
    setSelected(job.spec.jobId); setEvents([]); const next = await request({ action: 'events', jobId: job.spec.jobId, after: Math.max(0, job.sequence - 500) }); setEvents(next.events); setStatus('已读取所选任务的持久日志');
  }
  return <section className="panel runtime-panel" aria-label="后台任务与进程">
    <div className="panel-top"><div><p className="eyebrow">运行与恢复</p><h2>后台任务与进程</h2></div><button disabled={busy} onClick={() => void act(read)}>读取已保存任务</button></div>
    <p className="muted">先在本地资料中选择项目，再选择工作目录。命令、参数和目录经过明确授权后运行。</p>
    {status && <p role="status">{status}</p>}{error && <ErrorNotice next="草稿仍保留。先读取已保存任务，核对最后日志和恢复类别，再检查目录、工具或重新授权。">{error}</ErrorNotice>}
    {view && !view.jobs.length && <p>当前项目还没有任务。选择允许目录，填写工具参数，检查计划并授权执行。</p>}
    {view && view.jobs.length > 0 && !current && <p>从持久任务列表选择一个任务，查看状态、最后日志及可用的取消或恢复操作。</p>}
    {view && !view.tools.length && <ErrorNotice next="在 Windows 中安装工程基线要求的 Node，将 node.exe 加入 PATH，重启客户端再读取任务。">没有可用的执行工具，无法创建真实任务。</ErrorNotice>}
    {view && <><p className="storage-id">当前身份 {view.scope.identityId} · 项目 {view.scope.projectId}</p>
      <div className="storage-actions"><button disabled={busy} className="secondary" onClick={() => void act(async () => {
        const result = await pickDirectory(); if (result && typeof result === 'object' && 'cancelled' in result) { setStatus('目录选择已取消'); return; }
        const next = runtimeViewSchema.parse(result); setView(next); setCwd(next.roots.at(-1) ?? ''); invalidate();
      })}>选择允许执行的目录</button></div>
      <p className="muted">允许目录：{view.roots.join('、') || '尚未选择'}</p>
      <div className="runtime-form">
        <label>执行工具<select aria-label="执行工具" value={tool} onChange={e => { setTool(e.target.value); invalidate(); }}>{view.tools.map(t => <option key={t}>{t}</option>)}</select></label>
        <label>工作目录<input aria-label="工作目录" value={cwd} onChange={e => { setCwd(e.target.value); invalidate(); }} /></label>
        <label>参数数组 JSON<textarea aria-label="参数数组 JSON" value={argv} onChange={e => { setArgv(e.target.value); invalidate(); }} /></label>
        <label>超时毫秒<input aria-label="超时毫秒" type="number" min="100" max="3600000" value={timeout} onChange={e => { setTimeoutValue(e.target.value); invalidate(); }} /></label>
        <label>中断后的处理<select aria-label="中断后的处理" value={strategy} onChange={e => { setStrategy(e.target.value as typeof strategy); invalidate(); }}><option value="manual">本地待恢复，需要检查文件</option><option value="safe_retry">已确认可安全重试</option><option value="remote_unknown">涉及远程副作用，结果待核对</option></select></label>
      </div>
      <button disabled={busy || !view.tools.length} onClick={() => void act(() => review())}>检查执行命令</button>
      {plan && <div className="runtime-review"><h3>待授权的执行计划</h3>{plan.commands.map((command, index) => <div key={command.stepId}><p>{index + 1}. {plan.spec.steps[index]!.name} · {plan.spec.steps[index]!.recovery}</p><pre>{JSON.stringify([command.executable, ...command.argv], null, 2)}</pre><p>目录：{command.cwd} · 超时：{command.timeoutMs}ms</p></div>)}
        <p>进程以当前 Windows 用户权限运行，可访问该用户的文件和网络。目录及命令授权属于执行策略，并不提供操作系统沙箱。</p>
        <button disabled={busy} onClick={() => void act(async () => { const next = await request({ action: 'authorize-submit', spec: plan.spec, digest: plan.digest, resume }); setPlan(undefined); setSelected(plan.spec.jobId); setEvents([]); setView(next); setStatus('执行授权已保存；可查看实时日志或取消任务'); })}>{resume ? '授权恢复剩余步骤' : '授权并执行'}</button>
      </div>}
      <div className="runtime-grid"><ul className="storage-records" aria-label="持久任务列表">{view.jobs.map(job => <li key={job.spec.jobId}><button className="secondary" onClick={() => void act(() => select(job))}>{job.spec.name} · {labels[job.state]} · {job.spec.jobId.slice(0, 8)}</button></li>)}</ul>
        {current && <div aria-label="选中任务详情"><h3>{current.spec.name} · {labels[current.state]}</h3><p>{recovery[current.recovery]}</p><p>执行轮次 {current.attempt} · 事件序号 {current.sequence}</p>
          {current.error && <p className="error">{current.error.message}</p>}{current.resumeAfter && <p>旧进程清理等待截止：{new Date(current.resumeAfter).toLocaleTimeString('zh-CN')}</p>}
          {current.steps.map(step => <div key={step.id}><p>{current.spec.steps.find(s => s.id === step.id)!.name}：{labels[step.state]} · 尝试 {step.attempt} · 耗时 {step.elapsedMs === undefined ? '尚未结束' : step.elapsedMs + 'ms'} · 退出码 {step.exitCode ?? '未知'}</p>
            {step.resources ? <p>根进程 PID {step.resources.pid} · CPU {step.resources.cpuMs}ms · 内存 {(step.resources.rssBytes / 1048576).toFixed(1)} MiB（{new Date(step.resources.sampledAt).toLocaleTimeString('zh-CN')} 采样）</p> : <p className="muted">资源尚无可用采样</p>}{step.reason && <p className="error">{step.reason}</p>}</div>)}
          {['queued', 'running', 'waiting'].includes(current.state) && <button className="secondary" disabled={busy} onClick={() => void act(async () => { await request({ action: 'cancel', jobId: current.spec.jobId }); setStatus('取消请求已提交，等待进程树退出'); })}>取消任务</button>}
          {current.state === 'waiting' && current.recovery === 'retryable' && <button disabled={busy} onClick={() => void act(() => review(current))}>检查恢复计划</button>}
          <button className="secondary" disabled={busy} onClick={() => void act(() => select(current))}>读取最后日志</button>
          {current.logsTruncated && <p>日志达到保存上限，超出内容已丢弃；状态和步骤结果仍保存。</p>}
          <pre className="runtime-logs" aria-label="任务事件与日志">{events.map(event => { const p = event.payload as Record<string, unknown>; return `${event.sequence} ${event.kind} ${p.stream ?? ''} ${p.text ?? p.message ?? JSON.stringify(p)}`; }).join('\n') || '等待任务事件，可读取已保存日志。'}</pre>
        </div>}</div>
    </>}
  </section>;
}
