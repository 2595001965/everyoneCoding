import { useEffect, useRef, useState } from 'react';
import { commandResultSchema, type Command, type Document, type Memory } from '@everyonecode/contracts';
import { createStableId } from '@everyonecode/domain';
import { storageViewSchema } from '@everyonecode/storage/protocol';
import { memoryRequestSchema, memoryViewSchema, type MemoryView } from '@everyonecode/memory/protocol';
import { compareText, paragraphs } from '@everyonecode/documents/text';
import { ErrorNotice } from '@everyonecode/ui';
const categories = { long_term: '长期', project: '项目', feature: '功能', page: '页面', problem: '问题' };
const states = { candidate: '候选', confirmed: '已确认', stale: '摘要过期', archived: '已归档', deleted: '已删除（可恢复）' };
export function MemoryPanel({ storage, execute, changed, locked, onDirty }: { storage: () => Promise<unknown>; execute: (command: Command) => Promise<unknown>; changed: () => Promise<void>; locked: boolean; onDirty: (dirty: boolean) => void }) {
  const [view, setView] = useState<MemoryView>(); const [name, setName] = useState(''); const [body, setBody] = useState(''); const [objectIds, setObjectIds] = useState<string[]>([]);
  const [newName, setNewName] = useState('新记忆'); const [category, setCategory] = useState<Memory['category']>('project'); const [query, setQuery] = useState(''); const [show, setShow] = useState('current');
  const [reason, setReason] = useState('用户手工修改'); const [docId, setDocId] = useState(''); const [anchor, setAnchor] = useState(''); const [historyVersion, setHistoryVersion] = useState('');
  const [otherId, setOtherId] = useState(''); const [mergeBody, setMergeBody] = useState(''); const [selected, setSelected] = useState<string[]>([]);
  const [dirty, setDirty] = useState(false); const [busy, setBusy] = useState(false); const [uncertain, setUncertain] = useState(false); const [auto, setAuto] = useState(true); const [autoFailed, setAutoFailed] = useState(false);
  const [status, setStatus] = useState('读取当前身份及项目的五类记忆。'); const [error, setError] = useState('');
  const generation = useRef(0); const mounted = useRef(true); const composing = useRef(false); const alert = useRef<HTMLDivElement>(null); const [composition, setComposition] = useState(0);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; generation.current++; }; }, []);
  useEffect(() => { onDirty(dirty || busy || uncertain); }, [dirty, busy, uncertain]);
  useEffect(() => { if (error) alert.current?.scrollIntoView({ block: 'nearest' }); }, [error]);
  const memory = view?.current?.memory as Memory | undefined; const meta = memory?.memoryInfo; const base = memory ? { id: memory.ref.stableId, expectedVersion: memory.ref.version } : undefined;
  const disabled = busy || locked; const clean = disabled || dirty || uncertain; const inactive = view?.current && ['archived', 'deleted'].includes(view.current.state);
  const editable = !disabled && !uncertain && !inactive;
  async function run(payload: unknown, message: string, replace = true) {
    const token = ++generation.current; setBusy(true); setError(''); setStatus('正在读取或保存记忆…');
    try {
      const scope = storageViewSchema.parse(await storage()).scope;
      const command: Command = { protocolVersion: { major: 1, minor: 0 }, name: 'memory.execute', commandId: createStableId(), correlation: { requestId: createStableId() }, ...scope, issuedAt: new Date().toISOString(), payload: memoryRequestSchema.parse(payload) };
      const result = commandResultSchema.parse(await execute(command));
      if (result.commandId !== command.commandId || result.correlation.requestId !== command.correlation.requestId) throw new Error('响应不匹配；先读取保存版本');
      if (!result.ok) throw new Error(result.error.code + '：' + result.error.message + (result.error.issues?.map(i => ' · ' + i.path + '：' + i.message).join('') ?? ''));
      const next = memoryViewSchema.parse(result.value); if (JSON.stringify(next.scope) !== JSON.stringify(scope)) throw new Error('响应身份/项目不匹配');
      if (!mounted.current || token !== generation.current) return;
      setView(previous => !replace && previous?.current && !next.current ? { ...next, current: previous.current, ...(previous.history ? { history: previous.history } : {}) } : next);
      if (replace) { const m = next.current?.memory as Memory | undefined; setName(m?.name ?? ''); setBody(m?.body ?? ''); setObjectIds(m?.objects.map(o => o.kind + ':' + o.stableId) ?? []); setDirty(false); setUncertain(false); setAutoFailed(false); setHistoryVersion(''); }
      setStatus(message);
      if (!['list', 'read', 'history', 'export'].includes(String((payload as { action: string }).action))) await changed();
    } catch (error) { if (mounted.current && token === generation.current) { setError(String(error)); setStatus('操作失败；草稿保留，先读取保存版本核对结果'); setAutoFailed(true); setUncertain(true); } }
    finally { if (mounted.current && token === generation.current) setBusy(false); }
  }
  const objects = () => objectIds.map(id => view?.objects.find(o => o.ref.kind + ':' + o.ref.stableId === id)?.ref ?? memory?.objects.find(o => o.kind + ':' + o.stableId === id)).filter((ref): ref is NonNullable<typeof ref> => Boolean(ref));
  const save = () => run({ action: 'edit', ...base, name, body, objects: objects(), reason: reason.trim() || '用户手工修改' }, '记忆已保存为候选，新版本与来源可追溯');
  useEffect(() => { if (!auto || !dirty || disabled || uncertain || autoFailed || !base || composing.current) return;
    const timer = setTimeout(() => { if (!composing.current) void save(); }, 850); return () => clearTimeout(timer);
  }, [name, body, objectIds, dirty, auto, disabled, uncertain, autoFailed, memory?.ref.version, composition]);
  function edit(field: 'name' | 'body', value: string) { if (field === 'name') setName(value); else setBody(value); setDirty(true); setAutoFailed(false); setStatus('编辑待保存；范围切换已锁定'); }
  const doc = view?.documents.find(d => d.ref.stableId === docId) as Document | undefined; const other = view?.memories.find(r => r.memory.ref.stableId === otherId)?.memory as Memory | undefined;
  function policy(next: MemoryView['policy'], message: string) {
    if (!view) return;
    const expectedVersion = view.policyVersion; setView({ ...view, policy: next });
    void run({ action: 'policy', expectedVersion, policy: next }, message, false);
  }
  function inclusion(included: boolean, excludedProjects: string[], message: string) {
    if (!view?.current || !memory || !meta) return;
    setView({ ...view, current: { ...view.current, memory: { ...memory, memoryInfo: { ...meta, included, excludedProjects: excludedProjects as typeof meta.excludedProjects } } } });
    void run({ action: 'exclude', ...base, included, excludedProjects }, message);
  }
  const historical = view?.historical as Memory | undefined; const diff = historical ? compareText(historical.body, body) : other ? compareText(body, other.body) : undefined;
  function download() { if (!view?.exported) return; const url = URL.createObjectURL(new Blob([view.exported], { type: 'application/json' })); const link = document.createElement('a'); link.href = url; link.download = 'everyonecode-memories.json'; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); }
  return <section className="panel memory-panel" aria-label="记忆中心"><h2>记忆中心</h2><p>五类记忆按身份、项目及对象隔离。手工正文与文档摘录分别保存；摘录只作来源数据。</p>
    <div className="storage-actions"><button disabled={clean} onClick={() => void run({ action: 'list', show, query }, '记忆目录已读取')}>读取记忆目录</button><label>记忆搜索<input aria-label="记忆搜索" value={query} disabled={clean} onChange={e => setQuery(e.target.value)} /></label><label>记忆目录范围<select aria-label="记忆目录范围" value={show} disabled={clean} onChange={e => setShow(e.target.value)}><option value="current">当前</option><option value="archived">归档</option><option value="deleted">已删除</option><option value="all">全部</option></select></label><button disabled={clean} onClick={() => void run({ action: 'list', query, show }, '记忆全文搜索完成')}>搜索记忆</button></div>
    <div className="storage-actions"><label>新记忆名称<input aria-label="新记忆名称" disabled={clean} value={newName} onChange={e => setNewName(e.target.value)} /></label><label>记忆类别<select aria-label="记忆类别" disabled={clean} value={category} onChange={e => setCategory(e.target.value as typeof category)}>{Object.entries(categories).map(([id, label]) => <option value={id} key={id}>{label}</option>)}</select></label><button disabled={clean || !newName.trim()} onClick={() => void run({ action: 'create', name: newName.trim(), category, body: '', objects: [] }, '记忆已创建，待核对候选')}>新建记忆</button></div>
    <p role="status">{status}</p>{busy && <button onClick={() => { generation.current++; setBusy(false); setUncertain(true); setStatus('已取消等待；操作可能已提交，先读取保存版本'); }}>取消等待记忆</button>}
    {error && <div ref={alert}><ErrorNotice next="草稿保留。冲突、断连、取消或拒绝后先读取保存版本/目录；核对实际结果后再编辑。凭据内容须移除。">{error}</ErrorNotice></div>}
    {locked && <p>其他资料尚未保存，先完成保存或恢复。</p>}{uncertain && !memory && <button disabled={disabled} onClick={() => void run({ action: 'list', show: 'all' }, '已核对记忆保存目录')}>核对记忆保存目录</button>}
    {view && <div className="document-section"><h3>自动写入与范围</h3><label><input type="checkbox" aria-label="自动长期记忆" checked={view.policy.autoLongTerm} disabled={clean} onChange={e => policy({ ...view.policy, autoLongTerm: e.target.checked }, '自动长期记忆设置已保存')} />允许自动长期记忆（候选需核对）</label>
      {view.scope.projectId && <label><input type="checkbox" aria-label="排除当前项目自动写入" disabled={clean} checked={view.policy.excludedProjects.includes(view.scope.projectId)} onChange={e => policy({ ...view.policy, excludedProjects: e.target.checked ? [...view.policy.excludedProjects.filter(id => id !== view.scope.projectId), view.scope.projectId!] : view.policy.excludedProjects.filter(id => id !== view.scope.projectId) }, '项目自动写入范围已保存')} />排除当前项目自动写入</label>}
      <p>自动来源必须为实际任务/会话。自动提取由后续 Agent 接入；这里查看真实候选与写入历史。</p>
      <details><summary>自动写入历史</summary>{view.memories.filter(r => (r.memory as Memory).memoryInfo?.provenance.some(p => p.operation === 'automatic')).map(r => <p key={r.memory.ref.stableId}>{r.memory.name} · {JSON.stringify((r.memory as Memory).source)} · {states[r.state]}</p>)}</details></div>}
    <ul className="storage-records">{view?.memories.map(r => <li key={r.memory.ref.stableId}><input type="checkbox" aria-label={'导出' + r.memory.name} disabled={clean} checked={selected.includes(r.memory.ref.stableId)} onChange={e => setSelected(e.target.checked ? [...selected, r.memory.ref.stableId] : selected.filter(id => id !== r.memory.ref.stableId))} /><button className="secondary" disabled={clean} onClick={() => void run({ action: 'read', id: r.memory.ref.stableId }, '已读取记忆保存版本')}>{r.memory.name} · {categories[(r.memory as Memory).category]} · {states[r.state]} · v{r.memory.ref.version}</button></li>)}</ul>
    {view && !view.memories.length && <p>没有匹配记忆。清除筛选或新建；当前只读取同一身份的长期记忆与选定项目记忆。</p>}
    <button disabled={clean || !selected.length} onClick={() => void run({ action: 'export', ids: selected }, '所选记忆已生成公开 JSON，可下载或复制', false)}>批量导出记忆</button>{view?.exported && <><button onClick={download}>下载记忆 JSON</button><pre aria-label="记忆导出 JSON">{view.exported}</pre></>}
    {memory && <><p className="storage-id">{categories[memory.category]}记忆 · {states[view!.current!.state]} · v{memory.ref.version} · {memory.ref.stableId}</p>{view?.current?.targetReason && <p>{view.current.targetReason}</p>}
      <div className="storage-actions"><label>记忆标题<input aria-label="记忆标题" disabled={!editable} value={name} onChange={e => edit('name', e.target.value)} /></label><label><input type="checkbox" checked={auto} onChange={e => setAuto(e.target.checked)} />自动保存记忆</label><label>记忆修改原因<input aria-label="记忆修改原因" disabled={disabled} value={reason} onChange={e => setReason(e.target.value)} /></label></div>
      <label>记忆正文<textarea aria-label="记忆正文" value={body} disabled={!editable} spellCheck={false} onChange={e => edit('body', e.target.value)} onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; setComposition(n => n + 1); }} onKeyDown={e => { if (e.ctrlKey && e.key.toLowerCase() === 's') { e.preventDefault(); if (dirty && editable) void save(); } }} /></label>
      {memory.category !== 'long_term' && <label>记忆关联对象<select multiple aria-label="记忆关联对象" disabled={!editable} value={objectIds} onChange={e => { setObjectIds(Array.from(e.target.selectedOptions).map(o => o.value)); setDirty(true); setStatus('对象关联待保存'); }}>{view?.objects.filter(o => memory.category === 'page' ? o.ref.kind === 'page' : memory.category === 'feature' ? o.ref.kind === 'feature' : true).map(o => <option key={o.ref.kind + ':' + o.ref.stableId} value={o.ref.kind + ':' + o.ref.stableId}>{o.name} · {o.ref.kind} · v{o.ref.version}</option>)}</select></label>}
      {['page', 'feature'].includes(memory.category) && <p>确认需关联实际页面/功能对象；尚无对象时保留候选，避免凭名称推断范围。</p>}
      <div className="storage-actions"><button disabled={!editable || !dirty || !name.trim()} onClick={() => void save()}>保存记忆</button><button disabled={clean || inactive} onClick={() => void run({ action: 'confirm', ...base }, '记忆当前版本已明确确认')}>确认记忆</button>
        <button disabled={clean || inactive} onClick={() => void run({ action: 'archive', ...base, reason }, '记忆已归档，可追溯恢复')}>归档记忆</button><button disabled={clean || inactive} onClick={() => void run({ action: 'delete', ...base, reason }, '记忆已软删除，历史仍可恢复')}>删除记忆</button><button disabled={clean || !inactive} onClick={() => void run({ action: 'recover', ...base, reason }, '记忆已恢复为候选，旧历史保留')}>恢复记忆</button></div>
      <button disabled={disabled} onClick={() => void run({ action: 'read', id: memory.ref.stableId }, '已读取记忆保存版本；未保存草稿已放弃')}>读取记忆保存版本</button>
      <div className="document-section"><h3>使用与范围限制</h3><label><input type="checkbox" aria-label="允许上下文使用记忆" checked={meta?.included ?? true} disabled={clean || inactive} onChange={e => inclusion(e.target.checked, meta?.excludedProjects ?? [], '记忆使用设置已保存')} />允许上下文检索使用（需确认且来源有效）</label>
        {memory.category === 'long_term' && view?.scope.projectId && <label><input type="checkbox" aria-label="当前项目排除此记忆" checked={meta?.excludedProjects.includes(view.scope.projectId) ?? false} disabled={clean || inactive} onChange={e => inclusion(meta?.included ?? true, e.target.checked ? [...(meta?.excludedProjects ?? []).filter(id => id !== view.scope.projectId), view.scope.projectId!] : meta?.excludedProjects.filter(id => id !== view.scope.projectId) ?? [], '长期记忆适用项目范围已保存')} />当前项目排除此长期记忆</label>}</div>
      <div className="document-section"><h3>文档和段落关联</h3><label>关联记忆的文档<select aria-label="关联记忆的文档" value={docId} disabled={clean || inactive} onChange={e => { setDocId(e.target.value); setAnchor(''); }}><option value="">选择当前项目文档</option>{view?.documents.map(d => <option value={d.ref.stableId} key={d.ref.stableId}>{d.name} · v{d.ref.version}</option>)}</select></label>
        <label>关联记忆的段落<select aria-label="关联记忆的段落" value={anchor} disabled={clean || inactive} onChange={e => setAnchor(e.target.value)}><option value="">整篇文档</option>{doc?.documentInfo?.anchors.filter(a => a.state === 'exact').map(a => <option key={a.id} value={a.id}>{a.index! + 1} · {paragraphs(doc.body)[a.index!]?.slice(0, 55)}</option>)}</select></label><button disabled={clean || inactive || !doc} onClick={() => void run({ action: 'link', ...base, document: doc!.ref, ...(anchor ? { anchorId: anchor } : {}) }, '文档版本和引用范围已关联；手工正文保留')}>关联文档到记忆</button>
        <p>长期记忆的项目文档摘录仅在来源项目显示；摘录最多2000字符，需刷新并确认。过期摘录不会进入适用记忆。</p>
        {meta?.links.map(l => { const state = view?.current?.links.find(s => s.id === l.id); return <article className="memory-excerpt" key={l.id}><strong>{state?.documentName ?? l.document.stableId} · 引用 v{l.document.version} · {l.anchorId ? '指定段落' : '整篇'}</strong><p>{state?.state} · {state?.reason}</p><pre>{l.excerpt}</pre><button disabled={clean || inactive} onClick={() => void run({ action: 'refresh', ...base, linkId: l.id }, '摘录已按真实文档重新生成；手工正文保留')}>刷新文档摘录</button><button disabled={clean || inactive} onClick={() => void run({ action: 'unlink', ...base, linkId: l.id }, '已解除文档引用，旧版本保留')}>解除文档引用</button></article>; })}</div>
      <div className="document-section"><h3>冲突与版本</h3><label>冲突候选记忆<select aria-label="冲突候选记忆" disabled={clean || inactive} value={otherId} onChange={e => { setOtherId(e.target.value); setHistoryVersion(''); }}><option value="">选择同范围同类别的另一条记忆</option>{view?.memories.filter(r => r.memory.ref.stableId !== memory.ref.stableId && (r.memory as Memory).category === memory.category && r.memory.ref.projectId === memory.ref.projectId && !['archived', 'deleted'].includes(r.state)).map(r => <option key={r.memory.ref.stableId} value={r.memory.ref.stableId}>{r.memory.name} · v{r.memory.ref.version}</option>)}</select></label>
        {other && <><p>当前来源：{JSON.stringify(meta?.provenance.at(-1))}</p><p>候选来源：{JSON.stringify(other.memoryInfo?.provenance.at(-1))}</p><label>明确合并正文<textarea aria-label="明确合并正文" value={mergeBody} disabled={clean} onChange={e => setMergeBody(e.target.value)} /></label>{(['keep', 'overwrite', 'merge'] as const).map(choice => <button key={choice} disabled={clean || inactive || choice === 'merge' && !mergeBody.trim()} onClick={() => void run({ action: 'resolve-conflict', ...base, otherId: other.ref.stableId, otherVersion: other.ref.version, choice, body: mergeBody, reason }, '冲突已处理，候选已归档，两个历史均保留')}>{choice === 'keep' ? '保留当前正文' : choice === 'overwrite' ? '采用候选正文' : '保存明确合并正文'}</button>)}</>}
        <label>记忆历史版本<select aria-label="记忆历史版本" disabled={clean} value={historyVersion} onChange={e => setHistoryVersion(e.target.value)}><option value="">最近200个版本</option>{view?.history?.map(h => <option value={h.version} key={h.version}>v{h.version} · {h.status} · {h.operation}</option>)}</select></label><button disabled={clean || !historyVersion} onClick={() => void run({ action: 'history', id: memory.ref.stableId, version: Number(historyVersion) }, '记忆历史已读取', false)}>比较记忆历史</button>
        {diff && <pre aria-label="记忆正文差异">{diff.lines.map((line, i) => <span key={i} className={'document-diff-' + line.kind}>{line.kind === 'removed' ? '− ' : line.kind === 'added' ? '+ ' : '  '}{line.text}{'\n'}</span>)}</pre>}
        {historical && <button disabled={clean} onClick={() => void run({ action: 'restore', ...base, version: historical.ref.version, reason }, '旧内容已恢复为新候选版本')}>恢复记忆历史版本</button>}
        <details><summary>记忆来源与操作历史</summary>{meta?.provenance.map((p, i) => <p key={i}>{p.operation} · {p.reason} · {p.timestamp} · {p.source && JSON.stringify(p.source)} {p.related && `关联记忆 ${p.related.stableId} v${p.related.version}`} {p.restoredVersion && `恢复 v${p.restoredVersion}`}</p>)}</details></div>
    </>}
  </section>;
}
