import { useEffect, useRef, useState } from 'react';
import { commandResultSchema, type Command, type EntityRef } from '@everyonecode/contracts';
import { createStableId } from '@everyonecode/domain';
import { storageViewSchema, type StorageScope } from '@everyonecode/storage/protocol';
import { type ContextSnapshot } from '@everyonecode/context/protocol';
import { providerCommand, responseSchema, type ProviderView } from '@everyonecode/providers/protocol';
import { debugCommand, labels, viewSchema, type DebugView } from '@everyonecode/debugger/protocol';
import { ErrorNotice } from '@everyonecode/ui';
import { ContextPanel, ContextReceipt } from '../context/context-panel.js';
import { ProblemMemoryPanel } from '../memory/problem-memory-panel.js';
export function DebugPanel({ storage, execute, context, providers, locked, onDirty, selectedObject, intent }: { storage: () => Promise<unknown>; execute: (c: Command) => Promise<unknown>; context: (c: Command) => Promise<unknown>; providers: (c: Command) => Promise<unknown>; locked: boolean; onDirty: (v: boolean) => void; selectedObject?: EntityRef; intent?: { id: string; nonce: number } }) {
  const [scope, setScope] = useState<StorageScope>(), [objects, setObjects] = useState<{ ref: EntityRef; name: string }[]>([]), [targetId, setTarget] = useState(''), [models, setModels] = useState<ProviderView>(), [model, setModel] = useState('');
  const [view, setView] = useState<DebugView>(), [id, setId] = useState(''), [name, setName] = useState(''), [instruction, setInstruction] = useState(''), [platform, setPlatform] = useState<'web' | 'android' | 'ios'>('web');
  const [files, setFiles] = useState(''), [scripts, setScripts] = useState(''), [steps, setSteps] = useState(''), [environment, setEnvironment] = useState(''), [logs, setLogs] = useState(''), [requestText, setRequest] = useState(''), [screen, setScreen] = useState(''), [screenshots, setScreenshots] = useState('[]');
  const [repro, setRepro] = useState('null'), [regressions, setRegressions] = useState('[]'), [checks, setChecks] = useState('[]'), [raw, setRaw] = useState(''), [editing, setEditing] = useState(false), [recoverId, setRecover] = useState('');
  const [fixed, setFixed] = useState<ContextSnapshot>(), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [problemDirty, setProblemDirty] = useState(false), [description, setDescription] = useState(''), [signature, setSignature] = useState(''), [retryReason, setRetryReason] = useState('');
  const mounted = useRef(true), polling = useRef(false), current = view?.current;
  const target = objects.find(o => o.ref.stableId === targetId)?.ref, active = Boolean(current && ['running', 'reproducing', 'verifying'].includes(current.state)), disabled = locked || busy || active;
  const dirty = Boolean(problemDirty || description || signature || retryReason || instruction || name || files || scripts || steps || environment || logs || requestText || screen || screenshots !== '[]' || repro !== 'null' || regressions !== '[]' || checks !== '[]' || editing || busy || active);
  useEffect(() => { onDirty(dirty); }, [dirty]);
  useEffect(() => () => { mounted.current = false; onDirty(false); }, []);
  useEffect(() => { if (selectedObject && ['page', 'feature', 'element'].includes(selectedObject.kind) && !dirty) setTarget(selectedObject.stableId); }, [selectedObject?.stableId]);
  useEffect(() => { if (intent && !dirty) { setId(intent.id); void act(() => read(intent.id, true)); } }, [intent?.nonce]);
  async function call(payload: unknown) {
    if (!scope) throw new Error('先读取排查目录'); const c = debugCommand(scope, payload), r = commandResultSchema.parse(await execute(c));
    if (r.commandId !== c.commandId || r.correlation.requestId !== c.correlation.requestId) throw new Error('排查响应关联不匹配；读取原记录');
    if (!r.ok) throw new Error(r.error.issues?.map(i => i.message).join('；') || r.error.message);
    const next = viewSchema.parse(r.value); if (JSON.stringify(next.scope) !== JSON.stringify(scope)) throw new Error('排查项目变化，保留草稿');
    if (mounted.current) { setView(next); if (next.current) setId(next.current.id); } return next;
  }
  async function act(work: () => Promise<unknown>) { setBusy(true); setError(''); try { await work(); } catch (e) { setError(String(e)); } finally { if (mounted.current) setBusy(false); } }
  async function read(selectedId = id, focusTarget = false) {
    const state = storageViewSchema.parse(await storage()); setScope(state.scope); setObjects(state.records.filter(r => !r.archived && ['page', 'feature', 'element'].includes(r.entity.ref.kind)).map(r => ({ ref: r.entity.ref, name: r.entity.name })));
    const c = providerCommand(state.scope, { action: 'read' }), result = commandResultSchema.parse(await providers(c));
    if (!result.ok || result.commandId !== c.commandId || result.correlation.requestId !== c.correlation.requestId) throw new Error('无法读取模型'); setModels(responseSchema.parse(result.value).view);
    const cmd = debugCommand(state.scope, { action: 'read', ...(selectedId ? { id: selectedId } : {}) }), r = commandResultSchema.parse(await execute(cmd));
    if (!r.ok || r.commandId !== cmd.commandId || r.correlation.requestId !== cmd.correlation.requestId) throw new Error(r.ok ? '响应关联不匹配' : r.error.message); const next = viewSchema.parse(r.value); if (JSON.stringify(next.scope) !== JSON.stringify(state.scope)) throw new Error('响应项目不匹配'); setView(next); if (focusTarget && next.current) { setTarget(next.current.target.stableId); setPlatform(next.current.platform); setFixed(undefined); }
  }
  useEffect(() => { if (!active || busy) return; const timer = setInterval(() => { if (polling.current) return; polling.current = true; void call({ action: 'read', id: current!.id }).catch(e => setError(String(e))).finally(() => { polling.current = false; }); }, 1000); return () => clearInterval(timer); }, [active, busy, current?.id, scope]);
  const control = (action: string, extra: object = {}) => call({ action, id: current!.id, expectedVersion: current!.version, ...extra });
  function discard() { setDescription(''); setSignature(''); setRetryReason(''); setName(''); setInstruction(''); setFiles(''); setScripts(''); setSteps(''); setEnvironment(''); setLogs(''); setRequest(''); setScreen(''); setScreenshots('[]'); setRepro('null'); setRegressions('[]'); setChecks('[]'); setFixed(undefined); setEditing(false); }
  const paths = (s: string) => s.split(/\r?\n/).map(p => p.trim()).filter(Boolean);
  return <section className="panel" aria-label="局部问题排查"><h2>页面、功能与元素排查</h2><p>选择对象，记录复现、环境和请求；明确允许修改的文件。假设始终标为推断，原复现与独立回归通过后才显示通过。</p>
    <button disabled={busy || locked} onClick={() => void act(() => read())}>读取排查记录与模型</button>
    {error && <ErrorNotice next="草稿保留。读取原排查、模型请求和任务终端；应用中断先在变更集中心核对或恢复。不要重放未知请求。">{error}</ErrorNotice>}
    <p role="status">{busy ? '正在核对来源与持久状态…' : view?.message}</p>
    <label>历史排查<select aria-label="历史排查" value={id} disabled={busy || dirty} onChange={e => { setId(e.target.value); void act(() => call({ action: 'read', id: e.target.value })); }}><option value="">选择排查</option>{view?.catalog.map(r => <option key={r.id} value={r.id}>{r.name} · {labels[r.state]} · v{r.version}</option>)}</select></label>
    <details open={!current}><summary>新建局部排查</summary>
      <label>排查对象<select aria-label="排查对象" value={targetId} disabled={disabled} onChange={e => { setTarget(e.target.value); setFixed(undefined); }}><option value="">选择页面 / 功能 / 元素</option>{objects.map(o => <option key={o.ref.stableId} value={o.ref.stableId}>{o.ref.kind} · {o.name}</option>)}</select></label>
      <label>目标端<select aria-label="排查目标端" value={platform} disabled={disabled} onChange={e => setPlatform(e.target.value as typeof platform)}><option value="web">Web</option><option value="android">Android</option><option value="ios" disabled>iOS（本次暂停）</option></select></label>
      <label>排查模型<select aria-label="排查模型" value={model} disabled={disabled} onChange={e => setModel(e.target.value)}><option value="">选择渠道 / 模型</option>{models?.models.map(m => <option key={m.ref.stableId} value={m.ref.stableId}>{models.providers.find(p => p.ref.stableId === m.model.providerId)?.name} / {m.name}</option>)}</select></label>
      <label>问题名称<input aria-label="问题名称" value={name} disabled={disabled} onChange={e => setName(e.target.value)} /></label>
      <label>稳定问题描述<input aria-label="稳定问题描述" value={description} disabled={disabled} onChange={e => setDescription(e.target.value)} /></label><label>错误特征（保持同一问题的一致描述）<input aria-label="问题错误特征" value={signature} disabled={disabled} onChange={e => setSignature(e.target.value)} /></label><label>主动重试失败方案的新条件<input aria-label="主动重试新条件" value={retryReason} disabled={disabled} onChange={e => setRetryReason(e.target.value)} /></label>
      <label>排查指令<textarea aria-label="排查指令" value={instruction} disabled={disabled} onChange={e => setInstruction(e.target.value)} /></label>
      <label>复现步骤<textarea aria-label="复现步骤" value={steps} disabled={disabled} onChange={e => setSteps(e.target.value)} /></label>
      <label>运行环境<textarea aria-label="运行环境" value={environment} disabled={disabled} onChange={e => setEnvironment(e.target.value)} /></label>
      <label>所选对象日志<textarea aria-label="所选对象日志" value={logs} disabled={disabled} onChange={e => setLogs(e.target.value)} /></label>
      <label>请求与响应<textarea aria-label="请求与响应" value={requestText} disabled={disabled} onChange={e => setRequest(e.target.value)} /></label>
      <label>必要画面描述<textarea aria-label="必要画面描述" value={screen} disabled={disabled} onChange={e => setScreen(e.target.value)} /></label><p>上述内容是用户报告；请只提交当前对象的脱敏资料。实际命令日志由后台按本次Job采集；画面描述不会被标成实拍截图。</p>
      <label>已脱敏画面 JSON<textarea aria-label="排查脱敏画面JSON" value={screenshots} disabled={disabled} onChange={e => setScreenshots(e.target.value)} /></label><p>可选数组，每项为 path / description。PNG必须在当前项目中且已脱敏，每张最多280KB；用户可查看冻结画面，文本模型接收明确标注的画面转述与哈希。</p>
      <label>允许修改的文件（每行一个项目相对路径）<textarea aria-label="排查修复文件" value={files} disabled={disabled} onChange={e => setFiles(e.target.value)} /></label>
      <label>复现与回归脚本（冻结且禁止补丁修改）<textarea aria-label="排查验证文件" value={scripts} disabled={disabled} onChange={e => setScripts(e.target.value)} /></label>
      <label>原复现命令 JSON<textarea aria-label="排查复现命令" value={repro} disabled={disabled} onChange={e => setRepro(e.target.value)} /></label>
      <label>独立回归命令 JSON<textarea aria-label="排查回归命令" value={regressions} disabled={disabled} onChange={e => setRegressions(e.target.value)} /></label><p>命令为 name / tool / argv / timeoutMs；原复现为单项或 null，回归为数组。点击执行会运行所列精确命令；原复现应在缺陷存在时非零、修复后为零。无法自动复现时保持待人工验证。</p>
      <ContextPanel storage={storage} execute={context} instruction={instruction.trim()} selectedObject={target} onReady={setFixed} locked={disabled} />
      <button disabled={disabled || !fixed || !target || !model || !name.trim() || !description.trim() || !signature.trim() || fixed.options.instruction !== instruction.trim() || fixed.options.target?.stableId !== target.stableId} onClick={() => void act(async () => { const reproduction = JSON.parse(repro); await call({ action: 'prepare', id: createStableId(), contextId: fixed!.id, target, model: models!.models.find(m => m.ref.stableId === model)!.model, platform, name, issue: { description, errorSignature: signature }, ...(retryReason.trim() ? { retryReason } : {}), steps, environment, logs, request: requestText, screenDescription: screen, screenshots: JSON.parse(screenshots), files: paths(files), verificationFiles: paths(scripts), ...(reproduction ? { reproduction } : {}), regressions: JSON.parse(regressions) }); discard(); })}>冻结局部排查与证据</button>
      <button disabled={busy || active} onClick={discard}>放弃未提交排查编辑</button>
    </details>
    {current && <div aria-label="局部排查结果"><h3>{labels[view!.status] ?? view!.status} · v{current.version}</h3><p>{view?.message}</p><p>{current.target.kind} {current.target.stableId} · {current.platform} · 模型请求 {current.id}；用量与未知费用在模型与渠道核对。</p>
      <button disabled={disabled || current.state !== 'prepared'} onClick={() => void act(() => control('reproduce'))}>执行已审阅原复现</button>
      <button disabled={disabled || !['reproduced', 'manual_required'].includes(current.state) || Boolean(current.changeId || current.originalRaw !== undefined)} onClick={() => void act(() => control('generate'))}>使用真实模型分析与修复</button>
      <button disabled={busy || locked || ['drafting', 'applying', 'applied', 'unknown', 'resolved', 'regression_failed'].includes(current.state)} onClick={() => void act(() => control('cancel'))}>取消本次排查</button>
      <details><summary>冻结上下文、文件和脱敏证据</summary>{view?.context && <ContextReceipt snapshot={view.context} />}<pre>{JSON.stringify({ files: current.files, verificationFiles: current.verificationFiles, evidence: current.evidence, reproduction: current.reproduction, regressions: current.regressions }, null, 2)}</pre></details>
      <p>已记录关联范围：{view?.context?.items.filter(i => ['page', 'feature', 'element'].includes(i.ref.kind) && i.state === 'included').map(i => i.name + ' (' + i.ref.kind + ')').join('、') || '未发现已记录关系'}。共享组件及跨页面影响须在输出中说明；本次不会自动增加修复文件。</p>
      {current.screenshots?.map(screen => <figure key={screen.path}><img style={{ maxWidth: '100%' }} src={screen.dataUrl} alt={screen.description} /><figcaption>{screen.path} · {screen.hash} · {screen.description}</figcaption></figure>)}
      {current.output?.verification && <p>建议验证（尚未执行）：{current.output.verification.join('；')}</p>}
      {current.output?.hypotheses.map((h, i) => <p key={i}>推断 · {h.confidence}：{h.description}（证据 {h.evidence.join('、')}）</p>)}
      <details open={editing}><summary>分析输出与人工修订</summary><pre>{current.raw || '尚无模型输出'}</pre><button disabled={disabled || !['review', 'invalid'].includes(current.state)} onClick={() => { setRaw(current.raw); setEditing(true); }}>修订排查输出</button>{editing && <><textarea aria-label="排查输出JSON" rows={18} value={raw} onChange={e => setRaw(e.target.value)} /><button disabled={disabled} onClick={() => void act(async () => { await control('correct', { raw }); setEditing(false); })}>校验排查修订</button><button disabled={busy} onClick={() => setEditing(false)}>放弃排查输出修订</button></>}</details>
      <label>应用时验证命令 JSON<textarea aria-label="排查应用检查" value={checks} disabled={disabled || current.state !== 'review'} onChange={e => setChecks(e.target.value)} /></label>
      <button disabled={disabled || editing || current.state !== 'review'} onClick={() => void act(async () => { await control('draft', { checks: JSON.parse(checks) }); setChecks('[]'); })}>保存修复变更集</button>
      {view?.changes && <><p>变更集 {current.changeId} · {view.changes.phase}</p>{view.changes.items.map(item => <details key={item.id}><summary>{item.label} · 修复前后差异</summary><div className="workflow-diff"><pre>{item.before || '新增'}</pre><pre>{item.after || '删除'}</pre></div></details>)}<button disabled={disabled || current.state !== 'drafted'} onClick={() => void act(() => control('apply'))}>应用已审阅修复</button><p>取消检查、逐项核对、撤销及中断恢复使用「变更集」入口的同一ID。</p></>}
      <button disabled={disabled || !current.changeId || !['applied', 'regression_failed', 'manual_required'].includes(current.state) || view?.status === 'review_required'} onClick={() => void act(() => control('verify'))}>重跑原复现与独立回归</button>
      {current.runs.map(run => <details key={run.jobId} open><summary>{run.phase === 'before' ? '修复前原复现' : '修复后原复现与回归'} · {run.state} · {run.jobId}</summary><pre>{JSON.stringify(run.steps, null, 2)}</pre><pre>{run.logs || '运行中，读取任务终端查看实时日志'}</pre>{run.truncated && <p>日志截断，不能作为完整通过证据。</p>}</details>)}
      <details><summary>中断后的原变更集核对</summary><label>原修复变更集ID<input aria-label="排查恢复变更集ID" value={recoverId} onChange={e => setRecover(e.target.value)} /></label><button disabled={disabled || !recoverId || !current.output} onClick={() => void act(() => control('reconcile', { changeId: recoverId }))}>核对原修复变更集</button></details>
    </div>}
    {view?.problemsError && <ErrorNotice next="原排查与Job仍可查看；保留问题状态文件及历史，核对容量、锁或备份后重新读取。">{view.problemsError}</ErrorNotice>}
    <ProblemMemoryPanel storage={storage} execute={execute} signal={view} locked={disabled} onDirty={setProblemDirty} onContinue={(ref, debugId) => { setTarget(ref.stableId); setFixed(undefined); void act(() => call({ action: 'read', id: debugId })); }} />
  </section>;
}
