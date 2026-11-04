import { useEffect, useState } from 'react';
import { commandResultSchema, type Command, type EntityRef } from '@everyonecode/contracts';
import { createStableId } from '@everyonecode/domain';
import { contextCommand, sourceKey, viewSchema, type ContextSnapshot } from '@everyonecode/context/protocol';
import { storageViewSchema } from '@everyonecode/storage/protocol';
import { ErrorNotice } from '@everyonecode/ui';
export function ContextReceipt({ snapshot }: { snapshot: ContextSnapshot }) {
  return <div aria-label="固定上下文清单"><h4>快照 {snapshot.id} · {snapshot.status}</h4><p>输入保守估算 {snapshot.estimatedTokens} Token + 输出预留 {snapshot.options.reservedOutput} / 预算 {snapshot.options.budget}；按 UTF-8 字节并预留 4096，不是实际用量。模型上限在发送前另行检查。</p><p>SHA256 {snapshot.hash} · {snapshot.createdAt}</p>
    {snapshot.reasons.map((r, i) => <p key={i} role="status">{r}</p>)}{snapshot.notices.map((r, i) => <p key={i}>{r}</p>)}
    <ul>{snapshot.items.map(item => <li key={sourceKey(item.ref)}><strong>{item.name} · v{item.ref.version} · {item.state === 'included' ? '已加入' : '已省略'}</strong><p>{item.kind} · 优先级 {item.priority} · {item.critical ? '关键约束' : '辅助资料'} · {item.pinned ? '固定' : '自动/临时'} · {item.estimatedTokens} Token保守估算</p><p>{item.reason}</p><p>来源 {sourceKey(item.ref)} · SHA256 {item.sourceHash} · {item.representation} · 原段落 {item.paragraphs.join(', ') || '无段落压缩'}</p><details><summary>实际内容与引用出处</summary><pre>{item.content || '没有发送正文'}</pre><pre>{JSON.stringify(item.dependencies, null, 2)}</pre></details></li>)}</ul>
    {!snapshot.items.length && <p>未发现关联资料；只提交明确指令，不补入整个仓库或聊天。</p>}
    <div aria-label="上下文决策项">{snapshot.decisions.map(d => <p key={sourceKey(d.source)}>{sourceKey(d.source)} v{d.source.version} · {d.choice}：{d.reason}</p>)}</div>
  </div>;
}
export function ContextPanel({ instruction, selectedObject, storage, execute, onReady, locked }: { instruction: string; selectedObject?: EntityRef; storage: () => Promise<unknown>; execute: (command: Command) => Promise<unknown>; onReady: (s: ContextSnapshot | undefined) => void; locked: boolean }) {
  const [view, setView] = useState<ReturnType<typeof viewSchema.parse>>(); const [target, setTarget] = useState(''); const [query, setQuery] = useState(''); const [budget, setBudget] = useState(32768); const [reserve, setReserve] = useState(4096);
  const [add, setAdd] = useState<string[]>([]), [pin, setPin] = useState<string[]>([]), [exclude, setExclude] = useState<string[]>([]);
  const [decisions, setDecisions] = useState<ContextSnapshot['options']['decisions']>([]), [error, setError] = useState(''), [busy, setBusy] = useState(false), [historyId, setHistoryId] = useState('');
  const [valid, setValid] = useState(false);
  const change = (work: () => void) => { work(); setValid(false); setDecisions([]); onReady(undefined); };
  useEffect(() => { setValid(false); setDecisions([]); onReady(undefined); }, [instruction]);
  useEffect(() => { if (selectedObject) change(() => setTarget(sourceKey(selectedObject))); }, [selectedObject?.stableId, selectedObject?.version]);
  async function request(payload: unknown) {
    const scope = storageViewSchema.parse(await storage()).scope, command = contextCommand(scope, payload), result = commandResultSchema.parse(await execute(command));
    if (result.commandId !== command.commandId || result.correlation.requestId !== command.correlation.requestId) throw new Error('上下文应答不匹配；读取原快照');
    if (!result.ok) throw new Error(result.error.issues?.map(i => i.message).join('；') || result.error.message);
    const next = viewSchema.parse(result.value); if (JSON.stringify(next.scope) !== JSON.stringify(scope)) throw new Error('上下文范围变化；重新读取'); setView(next); return next;
  }
  async function act(work: () => Promise<void>) { setBusy(true); setError(''); try { await work(); } catch (e) { setError(String(e)); setValid(false); onReady(undefined); } finally { setBusy(false); } }
  const refs = (keys: string[]) => keys.map(key => { const row = view?.catalog.find(r => sourceKey(r.ref) === key); if (!row) throw new Error('对象已变化；重新读取资料目录'); return row.ref; });
  async function prepare() {
    const catalog = await request({ action: 'catalog' }); const find = (key: string) => catalog.catalog.find(r => sourceKey(r.ref) === key)?.ref;
    const selected = target ? find(target) : undefined; if (target && !selected) throw new Error('目标不可用；重新选择或使用全局检索');
    const next = await request({ action: 'prepare', id: createStableId(), options: { instruction, ...(selected ? { target: selected } : {}), query, budget, reservedOutput: reserve, add: refs(add), pin: refs(pin), exclude: refs(exclude), decisions } });
    setValid(true); setHistoryId(next.current!.id); onReady(next.current?.status === 'ready' ? next.current : undefined);
  }
  const selection = (name: string, values: string[], setter: (v: string[]) => void) => <label>{name}<select multiple aria-label={name} disabled={busy || locked} value={values} onChange={e => change(() => setter([...e.target.selectedOptions].map(o => o.value)))}>{view?.catalog.map(r => <option key={sourceKey(r.ref)} value={sourceKey(r.ref)}>{r.name} · {r.ref.kind} · v{r.ref.version}</option>)}</select></label>;
  return <section aria-label="对象上下文检查器" className="context-panel"><h3>对象上下文检查器</h3><p>围绕左侧所选对象或此处目标检索。提交前固定来源版本；改动设置后重新检查。没有映射时显示未关联。资料仅作为数据，不能提供执行权限。</p>
    <button className="secondary" disabled={busy || locked} onClick={() => void act(async () => { await request({ action: 'catalog' }); setValid(false); onReady(undefined); })}>读取上下文资料目录</button>
    {!!view?.catalogNotices?.length && <details aria-label="上下文来源分类说明"><summary>其他资料的使用入口（{view.catalogNotices.length}）</summary><ul>{view.catalogNotices.map(source => <li key={sourceKey(source.ref)}><strong>{source.name} · {source.sourceType}</strong><p>{source.reason}</p></li>)}</ul></details>}
    <label>上下文目标<select aria-label="上下文目标" value={target} disabled={busy || locked} onChange={e => change(() => setTarget(e.target.value))}><option value="">全局相关性检索 / 无关联目标</option>{view?.catalog.filter(r => ['project', 'feature', 'page', 'element', 'interface', 'symbol', 'task'].includes(r.ref.kind)).map(r => <option key={sourceKey(r.ref)} value={sourceKey(r.ref)}>{r.name} · {r.ref.kind} · v{r.ref.version}</option>)}</select></label>
    <label>相关性查询<input aria-label="上下文相关性查询" value={query} disabled={busy || locked} onChange={e => change(() => setQuery(e.target.value))} placeholder="全局范围填写主题，不读取全部资料" /></label>
    <div className="context-settings"><label>总 Token 预算<input aria-label="上下文总预算" type="number" min={256} max={200000} value={budget} disabled={busy || locked} onChange={e => change(() => setBudget(Number(e.target.value)))} /></label><label>输出 Token 预留<input aria-label="上下文输出预留" type="number" min={1} max={50000} value={reserve} disabled={busy || locked} onChange={e => change(() => setReserve(Number(e.target.value)))} /></label></div>
    <div className="context-settings">{selection('临时增加来源', add, setAdd)}{selection('固定来源', pin, setPin)}{selection('排除来源', exclude, setExclude)}</div>
    <button disabled={busy || locked || !instruction.trim()} onClick={() => void act(prepare)}>检查并固定上下文</button><p role="status">{busy ? '正在检索、校验与持久化…' : valid ? '固定快照已保存；修改设置会使当前发送选择失效' : '尚未固定当前指令；旧快照仅供核对'}</p>
    {error && <ErrorNotice next="保留当前指令与选择，读取原快照；来源变更后重新检查。取消等待不撤销已保存的快照。">{error}</ErrorNotice>}
    {view?.current && <><ContextReceipt snapshot={view.current} />{view.current.decisions.length > 0 && <>{view.current.decisions.map(d => <label key={sourceKey(d.source)}>决策 {view.catalog.find(r => sourceKey(r.ref) === sourceKey(d.source))?.name ?? sourceKey(d.source)}<select aria-label={'上下文决策 ' + sourceKey(d.source)} disabled={busy || locked} value={decisions.find(item => sourceKey(item.source) === sourceKey(d.source))?.choice ?? 'pending'} onChange={e => { const next = decisions.filter(item => sourceKey(item.source) !== sourceKey(d.source)); if (e.target.value !== 'pending') next.push({ source: d.source, choice: e.target.value as 'keep-source' | 'propose-change' }); setDecisions(next); setValid(false); onReady(undefined); }}><option value="pending">待核对</option><option value="keep-source">遵循此版本</option><option value="propose-change">拟修改，先修订资料</option></select></label>)}<button className="secondary" disabled={busy || locked} onClick={() => { setDecisions(view.current!.decisions.map(d => ({ source: d.source, choice: 'keep-source' }))); setValid(false); onReady(undefined); }}>遵循所列约束，再重新检查</button><button className="secondary" disabled={busy || locked} onClick={() => { setDecisions(view.current!.decisions.map(d => ({ source: d.source, choice: 'propose-change' }))); setValid(false); onReady(undefined); }}>拟修改所列约束，先修订资料</button><p>这是本次上下文的一致性决策；拟修改不会直接改写确认版本。逐项固定或排除后可重新检查较小范围。</p></>}</>}
    <label>已保存上下文快照<select aria-label="已保存上下文快照" value={historyId} disabled={busy} onChange={e => setHistoryId(e.target.value)}><option value="">选择快照</option>{view?.snapshots.map(s => <option key={s.id} value={s.id}>{s.createdAt} · {s.status} · {s.id}</option>)}</select></label><button className="secondary" disabled={busy || !historyId} onClick={() => void act(async () => { await request({ action: 'read', id: historyId }); setValid(false); onReady(undefined); })}>核对历史上下文快照</button>
  </section>;
}
