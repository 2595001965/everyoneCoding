import { useEffect, useRef, useState } from 'react';
import { commandResultSchema, type Command, type EntityRef } from '@everyonecode/contracts';
import { workflowCommand, viewSchema, labels, stages, type Stage, type WorkflowView } from '@everyonecode/workflows/protocol';
import { storageViewSchema } from '@everyonecode/storage/protocol';
import { providerCommand, responseSchema, type ProviderView } from '@everyonecode/providers/protocol';
import type { ContextSnapshot } from '@everyonecode/context/protocol';
import { ErrorNotice } from '@everyonecode/ui';
import { ContextPanel, ContextReceipt } from '../context/context-panel.js';
import './workflow.css';
export function WorkflowPanel({ storage, execute, providers, context, locked, onDirty, selectedObject }: { storage: () => Promise<unknown>; execute: (c: Command) => Promise<unknown>; providers: (c: Command) => Promise<unknown>; context: (c: Command) => Promise<unknown>; locked: boolean; onDirty: (v: boolean) => void; selectedObject?: EntityRef }) {
  const [view, setView] = useState<WorkflowView>(), [models, setModels] = useState<ProviderView>();
  const [available, setAvailable] = useState<{ ref: EntityRef; name: string }[]>([]);
  const [name, setName] = useState(''), [mode, setMode] = useState<'new' | 'local'>('new'), [stage, setStage] = useState<Stage>('requirements'), [modelId, setModelId] = useState('');
  const [instruction, setInstruction] = useState(''), [fixed, setFixed] = useState<ContextSnapshot>(), [raw, setRaw] = useState(''), [editing, setEditing] = useState(false), [runId, setRunId] = useState(''), [attach, setAttach] = useState<string[]>([]);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [message, setMessage] = useState('读取流程与模型，或新建流程');
  const mounted = useRef(true), polling = useRef(false);
  const current = view?.current, run = current?.state.runs.find(r => r.id === runId) ?? current?.state.runs.at(-1), active = current?.state.runs.some(r => ['prepared', 'running', 'unknown'].includes(r.state));
  const disabled = busy || locked;
  async function request(payload: unknown) {
    const scope = storageViewSchema.parse(await storage()).scope, c = workflowCommand(scope, payload), r = commandResultSchema.parse(await execute(c));
    if (r.commandId !== c.commandId || r.correlation.requestId !== c.correlation.requestId) throw new Error('流程应答不匹配；读取原记录');
    if (!r.ok) throw new Error(r.error.issues?.map(i => i.message).join('；') || r.error.message);
    const next = viewSchema.parse(r.value); if (JSON.stringify(next.scope) !== JSON.stringify(scope)) throw new Error('项目范围变化');
    if (mounted.current) { setView(next); setMessage(next.message); } return next;
  }
  async function act(work: () => Promise<unknown>) { setBusy(true); setError(''); try { await work(); } catch (e) { if (mounted.current) setError(String(e)); } finally { if (mounted.current) setBusy(false); } }
  async function read() {
    await request({ action: 'read', ...(current ? { id: current.ref.stableId } : {}) });
    const saved = storageViewSchema.parse(await storage()); setAvailable(saved.records.filter(r => r.entity.ref.kind === 'document' && r.entity.ref.stableId !== current?.ref.stableId).map(r => ({ ref: r.entity.ref, name: r.entity.name })));
    const scope = saved.scope, c = providerCommand(scope, { action: 'read' }), r = commandResultSchema.parse(await providers(c));
    if (!r.ok) throw new Error(r.error.message); if (r.commandId !== c.commandId || r.correlation.requestId !== c.correlation.requestId) throw new Error('模型应答不匹配'); setModels(responseSchema.parse(r.value).view);
  }
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => { onDirty(Boolean(instruction || editing || active || busy)); }, [instruction, editing, active, busy]);
  useEffect(() => {
    if (!current || !current.state.runs.some(r => ['prepared', 'running'].includes(r.state))) return;
    const timer = setInterval(() => { if (polling.current || busy) return; polling.current = true; void request({ action: 'read', id: current.ref.stableId }).catch(e => { if (mounted.current) setError(String(e)); }).finally(() => { polling.current = false; }); }, 1200);
    return () => clearInterval(timer);
  }, [current?.ref.stableId, active, busy]);
  const control = (action: string, extras: object) => { if (!current) throw new Error('先选择流程'); return request({ action, id: current.ref.stableId, expectedVersion: current.ref.version, ...extras }); };
  return <section className="panel workflow-panel" aria-label="需求界面技术流程"><h2>需求 · 界面 · 技术方案</h2><p>从描述生成 Web／Android 方案（Apple 暂停），或基于导入资料进入局部流程。生成、采纳与确认分别保存；真实运行与构建结果在对应工具中核验。</p>
    <button className="secondary" disabled={busy} onClick={() => void act(read)}>读取流程与模型</button><p role="status">{busy ? '正在核对来源与保存…' : message}</p>
    {error && <ErrorNotice next="草稿仍保留。读取原流程与调用记录；版本冲突后核对差异，再采用最新版本继续编辑。未知请求先核对渠道，不会自动重发。">{error}</ErrorNotice>}
    <div className="storage-actions"><label>流程名称<input aria-label="流程名称" value={name} disabled={disabled || active} onChange={e => setName(e.target.value)} /></label><label>流程入口<select aria-label="流程入口" value={mode} disabled={disabled || active} onChange={e => setMode(e.target.value as 'new' | 'local')}><option value="new">从描述到 Web／Android 方案</option><option value="local">导入项目局部流程</option></select></label><button disabled={disabled || active || !name.trim()} onClick={() => void act(async () => { await request({ action: 'create', name: name.trim(), mode }); setName(''); setRunId(''); setEditing(false); })}>新建开发流程</button></div>
    <label>已保存开发流程<select aria-label="已保存开发流程" disabled={busy || active || editing || Boolean(instruction)} value={current?.ref.stableId ?? ''} onChange={e => void act(async () => { await request({ action: 'read', id: e.target.value }); setRunId(''); setFixed(undefined); })}><option value="">选择流程</option>{view?.catalog.map(c => <option key={c.id} value={c.id}>{c.name} · {c.mode} · v{c.version}</option>)}</select></label>
    {current && <><p>流程版本 v{current.ref.version} · {current.ref.stableId} · {current.state.mode === 'local' ? '根据现有项目推导，待核对；允许局部阶段' : '三个阶段依次确认'}</p>
      <div aria-label="三个独立确认节点" className="workflow-stages">{current.stages.map(s => {
        const saved = current.state.stages.find(x => x.stage === s.stage)!;
        return <section key={s.stage}><h3>{labels[s.stage]} · {s.status}</h3>{s.reasons.map((r, i) => <p key={i}>{r}</p>)}
          <button disabled={disabled || active || editing || Boolean(instruction) || !['draft', 'confirmed'].includes(s.status)} onClick={() => void act(() => control('confirm', { stage: s.stage }))}>确认{labels[s.stage]}版本</button>
          <details><summary>{labels[s.stage]}成果及来源版本</summary>{saved.artifacts.map(a => <p key={a.ref.stableId}>{a.ref.kind} {a.ref.stableId} · 已采纳 v{a.ref.version} · 当前 v{current.artifacts.find(e => e.ref.stableId === a.ref.stableId)?.ref.version ?? '不可用'} · SHA256 {a.hash}</p>)}
            {saved.sources.map(a => { const latest = current.sourceCatalog.find(e => e.ref.kind === a.ref.kind && e.ref.stableId === a.ref.stableId); return <details key={a.ref.stableId}><summary>{latest?.name ?? a.ref.stableId} · 来源 v{a.ref.version} → 当前 v{latest?.ref.version ?? '不可用'}</summary><pre>{latest && 'body' in latest ? latest.body : JSON.stringify(latest, null, 2)}</pre></details>; })}
            <p>在文档/设计中心手动修改后，先核对当前成果和来源变化；重新作为草案后仍需单独确认。</p>
            <button disabled={disabled || active || editing || Boolean(instruction) || !saved.artifacts.length} onClick={() => void act(async () => {
              const find = (ref: EntityRef, values: typeof current.artifacts) => { const e = values.find(e => e.ref.kind === ref.kind && e.ref.stableId === ref.stableId); if (!e) throw new Error('成果或来源不可用；恢复原资料后再复核'); return e.ref; };
              await control('review-current', { stage: s.stage, artifacts: saved.artifacts.map(a => find(a.ref, current.artifacts)), sources: saved.sources.map(a => find(a.ref, current.sourceCatalog)) });
            })}>已核对{labels[s.stage]}，以当前版本继续</button>
          </details>
        </section>;
      })}</div>
      <label>生成阶段<select aria-label="生成阶段" value={stage} disabled={disabled || active || editing} onChange={e => { setStage(e.target.value as Stage); setFixed(undefined); }}>{stages.map(s => <option key={s} value={s}>{labels[s]}</option>)}</select></label>
      <label>流程模型<select aria-label="流程模型" value={modelId} disabled={disabled || active} onChange={e => setModelId(e.target.value)}><option value="">选择真实渠道和模型</option>{models?.models.map(m => <option key={m.ref.stableId} value={m.ref.stableId}>{models.providers.find(p => p.ref.stableId === m.model.providerId)?.name} / {m.name} · {m.model.endpointType}</option>)}</select></label>
      <label>生成或修订描述<textarea aria-label="生成或修订描述" value={instruction} disabled={disabled || active || editing} onChange={e => setInstruction(e.target.value)} /></label>
      <ContextPanel instruction={instruction.trim()} selectedObject={selectedObject} storage={storage} execute={context} onReady={setFixed} locked={disabled || Boolean(active) || editing} />
      <button disabled={disabled || active || editing || !instruction.trim() || fixed?.options.instruction !== instruction.trim() || !modelId} onClick={() => void act(async () => { const model = models?.models.find(m => m.ref.stableId === modelId)?.model; if (!model || !fixed) throw new Error('先选择模型并检查上下文'); await control('generate', { stage, model, contextId: fixed.id }); setInstruction(''); setFixed(undefined); setRunId(''); })}>生成{labels[stage]}草案</button>
      <button className="secondary" disabled={busy || !instruction} onClick={() => { setInstruction(''); setFixed(undefined); }}>放弃未提交描述</button>
      {current.state.mode === 'local' && <details><summary>关联现有资料草案到当前阶段</summary><p>关联后仍待明确确认；不会把整个导入项目标记完成。</p><label>现有阶段资料<select multiple aria-label="现有阶段资料" disabled={disabled || active} value={attach} onChange={e => setAttach([...e.target.selectedOptions].map(x => x.value))}>{available.map(i => <option key={i.ref.stableId} value={i.ref.stableId}>{i.name} · v{i.ref.version}</option>)}</select></label><button disabled={disabled || active || !attach.length} onClick={() => void act(async () => { const state = storageViewSchema.parse(await storage()); const artifacts = attach.map(id => { const row = state.records.find(r => r.entity.ref.stableId === id); if (!row) throw new Error('资料不可用；在文档中心确认目录'); return row.entity.ref; }); await control('attach', { stage, artifacts }); })}>将所选资料作为阶段草案</button></details>}
      <label>生成记录<select aria-label="生成记录" value={run?.id ?? ''} disabled={busy || editing} onChange={e => setRunId(e.target.value)}><option value="">选择记录</option>{current.state.runs.map(r => <option key={r.id} value={r.id}>{labels[r.stage]} · {r.state} · {r.createdAt}</option>)}</select></label>
      {run && <div aria-label="流程生成结果"><h3>{labels[run.stage]} · {run.state}</h3><p>{run.reason}</p><p>请求 {run.id} · {run.model.providerId} / {run.model.modelId} · {run.model.endpointType} · 配置 v{run.model.configVersion}</p><p>上下文 {run.contextId} · SHA256 {run.contextHash}</p><p>调用与实际/未知 Token 在“模型与渠道”的请求和用量记录中，以此请求 ID 核对；价格或用量缺失不填0。</p>
        <button disabled={busy || !['prepared', 'running', 'unknown'].includes(run.state)} onClick={() => void act(() => request({ action: 'cancel', id: current.ref.stableId, runId: run.id }))}>停止本次生成并保留记录</button>
        <details open><summary>输出与版本差异</summary><div className="workflow-diff"><div><h4>当前有效成果</h4><pre>{current.artifacts.filter(a => current.state.stages.find(x => x.stage === run.stage)?.artifacts.some(s => s.ref.stableId === a.ref.stableId)).map(a => a.name + ' · v' + a.ref.version + '\n' + ('body' in a ? a.body : JSON.stringify(a))).join('\n\n') || '尚无当前成果'}</pre></div><div><h4>待采纳草案</h4><pre>{run.raw || '尚未收到完整输出'}</pre></div></div></details>
        <button className="secondary" disabled={disabled || active || !['completed', 'invalid'].includes(run.state)} onClick={() => { setRaw(run.raw); setEditing(true); }}>手动修正结构化草案</button>
        {editing && <><label>结构化草案 JSON<textarea aria-label="结构化草案 JSON" value={raw} disabled={disabled} onChange={e => setRaw(e.target.value)} /></label><button disabled={disabled} onClick={() => void act(async () => { await control('correct', { runId: run.id, raw }); setEditing(false); })}>校验并保存修正</button><button className="secondary" disabled={busy} onClick={() => setEditing(false)}>放弃未保存修正</button></>}
        <button disabled={disabled || active || editing || run.state !== 'completed'} onClick={() => void act(() => control('adopt', { runId: run.id, reason: '用户审阅差异后采纳草案' }))}>采纳{labels[run.stage]}草案</button>
        <details><summary>生成来源版本及哈希</summary><pre>{JSON.stringify(run.sources, null, 2)}</pre></details>
      </div>}
      {fixed && <details><summary>当前固定来源清单</summary><ContextReceipt snapshot={fixed} /></details>}
    </>}
  </section>;
}
