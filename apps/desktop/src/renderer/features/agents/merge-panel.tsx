import { useEffect, useState } from 'react';
import { commandResultSchema, contractErrorSchema, type Command } from '@everyonecode/contracts';
import { storageViewSchema } from '@everyonecode/storage/protocol';
import { mergeCommand, viewSchema, type MergeView, type MergeRecord } from '@everyonecode/agent-orchestrator/merge/protocol';
import { pricingCommand, pricingViewSchema } from '@everyonecode/pricing/protocol';
import { sumQuotes } from '@everyonecode/pricing';
import { ErrorNotice } from '@everyonecode/ui';
type Resolution = MergeRecord['resolutions'][number];
export function AgentMergePanel({ storage, execute, providers, locked, onDirty }: { storage: () => Promise<unknown>; execute: (c: Command) => Promise<unknown>; providers: (c: Command) => Promise<unknown>; locked: boolean; onDirty: (dirty: boolean) => void }) {
  const [view, setView] = useState<MergeView>(), [selected, setSelected] = useState<string[]>([]), [id, setId] = useState(''), [name, setName] = useState('合并当前隔离成果');
  const [drafts, setDrafts] = useState<Record<string, Partial<Resolution> & { manual?: string }>>({}), [checks, setChecks] = useState('[]'), [dirty, setDirty] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState(''), [cost, setCost] = useState('费用尚未读取；未知不按0计');
  useEffect(() => { onDirty(dirty || busy); }, [dirty, busy]);
  async function result(command: Command, fn = execute) {
    const raw = await fn(command); if (raw && typeof raw === 'object' && 'runtimeError' in raw) throw new Error(contractErrorSchema.parse(raw.runtimeError).message);
    const r = commandResultSchema.parse(raw); if (r.commandId !== command.commandId || JSON.stringify(r.correlation) !== JSON.stringify(command.correlation)) throw new Error('合并响应关联不匹配；读取原ID，不重新发送'); if (!r.ok) throw new Error(r.error.issues?.map(i => i.message).join('；') || r.error.message); return r.value;
  }
  async function call(payload: unknown, hydrate = false) {
    const scope = storageViewSchema.parse(await storage()).scope, next = viewSchema.parse(await result(mergeCommand(scope, payload)));
    if (JSON.stringify(scope) !== JSON.stringify(next.scope) || JSON.stringify(scope) !== JSON.stringify(storageViewSchema.parse(await storage()).scope)) throw new Error('当前项目已变化；返回原项目读取持久结果');
    setView(next); if (next.current) { setId(next.current.record.id); if (hydrate) { setChecks(JSON.stringify(next.current.record.checks, null, 2)); setDrafts(Object.fromEntries(next.current.record.resolutions.map(r => [r.key, { ...r, manual: r.entity ? JSON.stringify(r.entity, null, 2) : r.content ?? '' }]))); setDirty(false); } } return next;
  }
  async function act(work: () => Promise<unknown>) { setBusy(true); setError(''); try { await work(); } catch (e) { setError(String(e)); } finally { setBusy(false); } }
  function edit(key: string, patch: Partial<Resolution> & { manual?: string }) { setDrafts(old => ({ ...old, [key]: { ...old[key], ...patch } })); setDirty(true); }
  const current = view?.current, unavailable = busy || locked;
  return <section className="agent-merge-panel" aria-label="Agent合并与联合验证"><h3>Agent 合并与联合验证</h3><p>先应用隔离草案，再在此选择产物。主工作区的未提交修改参与冻结基线；冲突未解决不能合并。联合命令以当前用户权限执行，须核对其行为和副作用。</p>
    <button onClick={() => void act(() => call({ action: 'read', ...(id ? { id } : {}) }))}>读取合并状态与产物</button>
    <p role="status">{view ? `${view.state} · ${view.message}` : '尚未读取合并产物'}</p>
    {error && <ErrorNotice next="先读取原合并ID及ChangeSet；应答未知不重新应用。失败保留全部隔离成果与输入；源码/资料变化须重新分析。">{error}</ErrorNotice>}
    <fieldset disabled={unavailable}><legend>新建联合审核</legend><label>合并名称<input aria-label="合并名称" value={name} onChange={e => { setName(e.target.value); setDirty(true); }} /></label>
      {view?.candidates.map(c => { const key = c.selection.assignmentId + ':' + c.selection.changeSetId; return <label key={key}><input type="checkbox" aria-label={'合并产物 ' + c.name} checked={selected.includes(key)} onChange={e => { setSelected(old => e.target.checked ? [...old, key] : old.filter(k => k !== key)); setDirty(true); }} />{c.name} · Agent {c.agentId}<small>{c.selection.changeSetId}</small></label>; })}
      <button disabled={!selected.length} onClick={() => void act(() => call({ action: 'analyze', name, products: view!.candidates.filter(c => selected.includes(c.selection.assignmentId + ':' + c.selection.changeSetId)).map(c => c.selection) }, true))}>分析所选产物与冲突</button>
      <label>已有合并审核<select aria-label="已有合并审核" value={id} onChange={e => { setId(e.target.value); if (e.target.value) void act(() => call({ action: 'read', id: e.target.value }, true)); }}><option value="">选择审核记录</option>{view?.catalog.map(c => <option key={c.id} value={c.id}>{c.name} · v{c.version}</option>)}</select></label>
    </fieldset>
    {current && <><p className="storage-id">审核 {current.record.id} · v{current.version}；依赖合并顺序 {current.record.order.join(' → ')}</p><p>冲突 {current.record.conflicts.length} 项，已保存解决 {current.record.resolutions.length} 项。所有条目作为一个ChangeSet验证、提交或恢复。</p>
      <fieldset disabled={unavailable}><legend>逐项冲突决策</legend>{current.record.conflicts.map(c => { const draft = drafts[c.key] ?? {}, semantic = ['interface', 'shared', 'unknown'].includes(c.kind); return <article key={c.key} aria-label={'合并冲突 ' + c.key}><h4>{c.kind} · {c.key}</h4><pre>{c.evidence}</pre><p>{c.suggestion}</p>
        <select aria-label={'解决方式 ' + c.key} value={draft.choice ?? ''} onChange={e => edit(c.key, { choice: e.target.value as Resolution['choice'], assignmentId: undefined })}><option value="">未解决</option>{semantic ? <option value="reviewed">已复核组合语义（须联合验证）</option> : <><option value="agent">选用一个Agent版本</option>{(c.kind !== 'duplicate-memory' || c.owners.includes('main')) && <option value="keep-main">保留主版本，舍弃此修改</option>}{c.kind !== 'duplicate-memory' && <option value="manual">人工合成完整结果</option>}</>}</select>
        {draft.choice === 'agent' && <select aria-label={'选用Agent ' + c.key} value={draft.assignmentId ?? ''} onChange={e => edit(c.key, { assignmentId: e.target.value as Resolution['assignmentId'] })}><option value="">选择唯一产物</option>{c.owners.filter(o => o !== 'main').map(o => <option key={o} value={o}>{view!.candidates.find(x => x.selection.assignmentId === o)?.name ?? o} · {o}</option>)}</select>}
        {draft.choice === 'manual' && <><label>完整{c.kind === 'entity' ? '实体JSON（保持ID/范围/版本）' : 'UTF-8文件正文'}<textarea aria-label={'人工结果 ' + c.key} value={draft.manual ?? ''} onChange={e => edit(c.key, { manual: e.target.value })} /></label>{c.kind === 'file' && <label><input type="checkbox" checked={draft.content === null} onChange={e => edit(c.key, { content: e.target.checked ? null : '' })} />明确删除文件</label>}{c.kind === 'entity' && <label><input type="checkbox" checked={draft.archived ?? false} onChange={e => edit(c.key, { archived: e.target.checked })} />归档对象</label>}</>}
        <label>决策说明<textarea aria-label={'决策说明 ' + c.key} value={draft.reason ?? ''} onChange={e => edit(c.key, { reason: e.target.value })} /></label>
        {view!.items.filter(i => i.key === c.key).map(i => <details key={i.owner}><summary>Agent {i.owner} 的基线与实际产物</summary><div className="merge-diff"><pre>{i.before}</pre><pre>{i.after}</pre></div></details>)}
      </article>; })}
      <label>联合行为/回归命令 JSON<textarea aria-label="联合验证命令JSON" value={checks} onChange={e => { setChecks(e.target.value); setDirty(true); }} placeholder='[{"name":"联合行为与回归","tool":"node","argv":["tests/joint.mjs"],"timeoutMs":60000}]' /></label><p>须覆盖组合后的接口/共享组件及回归；退出0只证明列出的命令通过，不能替代 Web / Android 真实运行和最终验收。</p>
      <button onClick={() => void act(async () => { const resolutions = current.record.conflicts.flatMap(c => { const d = drafts[c.key]; if (!d?.choice) return []; const { manual, ...rest } = d; return [{ ...rest, key: c.key, ...(d.choice === 'manual' ? c.kind === 'entity' ? { entity: JSON.parse(manual ?? '') } : { content: d.content === null ? null : manual ?? '' } : {}) }]; }); await call({ action: 'resolve', id, expectedVersion: current.version, resolutions, checks: JSON.parse(checks) }, true); })}>保存解决方案与验证命令</button>
      <button disabled={dirty} onClick={() => void act(() => call({ action: 'plan', id, expectedVersion: current.version }))}>生成联合ChangeSet</button></fieldset>
      <details><summary>全部隔离差异与合并审计</summary><pre>{JSON.stringify({ products: current.record.products, resolutions: current.record.resolutions, items: view!.items }, null, 2)}</pre></details>
      {view!.change && <><h4>联合ChangeSet · {view!.change.phase}</h4><p>{view!.change.current!.ref.stableId} · {view!.change.message}</p><details><summary>即将执行的完整差异、依赖与命令</summary><pre>{JSON.stringify(view!.change, null, 2)}</pre></details>
        <button disabled={unavailable || view!.change.phase !== 'draft'} onClick={() => void act(() => call({ action: 'apply', id }))}>应用并执行联合验证</button>
        <button onClick={() => void act(() => call({ action: 'cancel', id }))}>取消联合验证</button><button disabled={unavailable} onClick={() => void act(() => call({ action: 'recover', id }))}>核对恢复联合合并</button><button disabled={unavailable || view!.state !== 'verified'} onClick={() => void act(() => call({ action: 'undo', id }))}>撤销联合合并</button>
        <pre aria-label="联合验证实际结果">{JSON.stringify(view!.change.current!.validations, null, 2)}</pre></>}
    </>}
    {view && <><h4>底层请求与费用汇总</h4><p>真实请求 {view.usage.summary.requests} · 去重 {view.usage.summary.duplicates} · 实际/估算Token {view.usage.summary.total.measurement.status === 'unknown' ? '未知' : view.usage.summary.total.measurement.value} · 未知请求 {view.usage.summary.total.unknownCount}。父任务使用原请求引用，不新增一笔消耗。</p><p>{cost}</p>
      <button onClick={() => void act(async () => { const prices = pricingViewSchema.parse(await result(pricingCommand(view.scope, { action: 'pricing-read' }), providers)), ids = new Set(view.usage.records.map(r => r.attemptId)), quotes = prices.quotes.filter(q => ids.has(q.attemptId)); const total = sumQuotes(quotes); setCost('费用估算/计算小计：' + (total.currencies.map(c => c.currency + ' ' + c.amount).join(' / ') || '未知') + `；未知/未定价 ${total.unknownCount + view.usage.summary.requests - new Set(quotes.map(q => JSON.stringify([q.model.providerId, q.model.endpointType, q.upstreamRequestId ?? q.attemptId]))).size} 笔；未结算，余额请核对权威账本`); })}>读取原请求费用（不重复累计）</button><details><summary>真实请求/Agent身份及用量</summary><pre>{JSON.stringify(view.usage, null, 2)}</pre></details></>}
  </section>;
}
