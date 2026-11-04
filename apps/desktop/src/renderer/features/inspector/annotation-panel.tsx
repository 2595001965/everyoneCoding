import { useEffect, useRef, useState } from 'react';
import { commandResultSchema, elementSelectionSchema, type Command, type ElementSelection, type EntityRef, type Annotation } from '@everyonecode/contracts';
import { createStableId } from '@everyonecode/domain';
import { storageViewSchema } from '@everyonecode/storage/protocol';
import { annotationCommand, objectKey, viewSchema, type AnnotationView, type AnnotationTarget } from '@everyonecode/annotations/protocol';
export type RuntimeObservation = Pick<ElementSelection, 'identityId' | 'projectId' | 'target' | 'sources'> & { runtimeId: string; instanceId?: string };
export type Inspection = { ref?: EntityRef; selection?: ElementSelection; runtime?: RuntimeObservation; runtimeInstances?: { runtimeId: string; label: string }[]; truncated?: boolean };
export function AnnotationPanel({ storage, execute, locked, onDirty, selectedObject, inspection }: { storage: () => Promise<unknown>; execute: (c: Command) => Promise<unknown>; locked: boolean; onDirty: (v: boolean) => void; selectedObject?: EntityRef | undefined; inspection?: Inspection | undefined }) {
  const [view, setView] = useState<AnnotationView>(); const [target, setTarget] = useState(''); const [body, setBody] = useState(''); const [status, setStatus] = useState<Annotation['status']>('open');
  const [note, setNote] = useState<Annotation>(); const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const [message, setMessage] = useState('读取真实对象目录后添加备注。');
  const [feature, setFeature] = useState(''); const [page, setPage] = useState(''); const [problem, setProblem] = useState(''); const [reason, setReason] = useState('用户核对真实对象后重新绑定'); const [detail, setDetail] = useState('');
  const [selection, setSelection] = useState<ElementSelection>(); const generation = useRef(0), mounted = useRef(true), createId = useRef(createStableId()), scopeKey = useRef('');
  const [runtime, setRuntime] = useState<RuntimeObservation>(); const [observed, setObserved] = useState<NonNullable<Inspection['runtimeInstances']>>([]); const [truncated, setTruncated] = useState(false);
  const [pageName, setPageName] = useState('当前页面检查范围'); const [pageRoute, setPageRoute] = useState('/'); const [pageTarget, setPageTarget] = useState<'web' | 'android' | 'ios'>('web'); const [pageDirty, setPageDirty] = useState(false); const pageCreateId = useRef(createStableId());
  const dirty = Boolean(body) || busy || pageDirty;
  useEffect(() => { onDirty(dirty); }, [dirty]);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; generation.current++; onDirty(false); }; }, []);
  const chosen = view?.catalog.find(c => objectKey(c.target.ref) === target)?.target;
  const observationTarget = runtime?.target ?? (selection?.confidence !== 'exact' ? selection?.target : undefined);
  const effectiveSelection = selection ?? (runtime && chosen?.ref.kind === 'page' ? elementSelectionSchema.parse({ ...runtime, page: chosen.ref, confidence: 'unavailable', reason: '页面为用户指定的检查范围，运行元素尚无可靠稳定身份；备注保持待关联' }) : undefined);
  async function act(payload: unknown, keepDraft = true) {
    const token = ++generation.current; setBusy(true); setError(''); setMessage('正在读取或保存备注…');
    try {
      const state = storageViewSchema.parse(await storage()), key = JSON.stringify(state.scope);
      if (scopeKey.current && scopeKey.current !== key) throw new Error('身份/项目变化；保留原草稿并返回原项目读取');
      scopeKey.current = key; const command = annotationCommand(state.scope, payload);
      let timer: ReturnType<typeof setTimeout> | undefined;
      const raw = await Promise.race([execute(command), new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('备注操作超时；结果未知，先读取同一备注 ID 和历史')), 20000); })]).finally(() => clearTimeout(timer));
      const result = commandResultSchema.parse(raw);
      if (result.commandId !== command.commandId || result.correlation.requestId !== command.correlation.requestId) throw new Error('备注响应不匹配；读取原 ID 核对');
      if (!result.ok) throw new Error(result.error.issues?.map(i => i.message).join('；') || result.error.message);
      const next = viewSchema.parse(result.value), actual = storageViewSchema.parse(await storage()).scope;
      if (JSON.stringify(next.scope) !== key || JSON.stringify(actual) !== key) throw new Error('返回结果越过当前范围；返回原项目读取');
      if (mounted.current && generation.current === token) { setView(next); if (!keepDraft) { setBody(''); setNote(undefined); setStatus('open'); createId.current = createStableId(); } setMessage('已读取保存结果；历史与来源保留。'); }
      return mounted.current && generation.current === token ? next : undefined;
    } catch (e) { if (mounted.current && generation.current === token) { setError(String(e)); setMessage('操作失败或结果未知；草稿仍保留。'); } }
    finally { if (mounted.current && generation.current === token) setBusy(false); }
  }
  async function choose(ref: EntityRef, incoming?: ElementSelection, occurrence?: Inspection) {
    if (body || busy || pageDirty) { setError('备注或页面范围草稿仍属于原目标；先保存或明确放弃草稿，再选择其他对象'); return; }
    const next = await act({ action: 'read' }); if (!next) return;
    if (ref.identityId !== next.scope.identityId || ref.projectId !== next.scope.projectId) { setError('所选对象属于原身份/项目；返回原范围后再查看备注'); return; }
    const item = next.catalog.find(c => objectKey(c.target.ref) === objectKey(ref));
    if (!item) { setError('所选对象没有可靠的稳定关联；先在对应设计/预览重新定位，不能按名称创建关联'); return; }
    setTarget(objectKey(item.target.ref)); setSelection(incoming); setRuntime(undefined); setObserved(occurrence?.runtimeInstances ?? []); setTruncated(occurrence?.truncated ?? false); setNote(undefined); setDetail(''); await act({ action: 'read', target: item.target });
  }
  async function pendingObservation(incoming: Inspection) {
    if (body || busy || pageDirty) { setError('先保存或明确放弃当前草稿；新的运行观察不会接管它'); return; }
    const next = await act({ action: 'read' }); if (!next) return;
    const source = incoming.selection ?? incoming.runtime; if (!source || source.identityId !== next.scope.identityId || source.projectId !== next.scope.projectId) { setError('运行观察不属于当前身份/项目；返回原范围后重读'); return; }
    const context = incoming.selection ? next.catalog.find(c => c.target.ref.kind === 'page' && c.target.ref.stableId === incoming.selection?.page.stableId) : undefined;
    setSelection(incoming.selection); setRuntime(incoming.runtime); setObserved(incoming.runtimeInstances ?? []); setTruncated(incoming.truncated ?? false); setNote(undefined); setTarget(context ? objectKey(context.target.ref) : ''); setPageTarget(source.target); setDetail('');
    if (context) await act({ action: 'read', target: context.target });
    setMessage('已保留实际运行观察；选择或登记同端页面范围后可暂存为待关联备注，不会虚构稳定元素 ID。');
  }
  useEffect(() => { if (selectedObject) void choose(selectedObject); }, [selectedObject?.stableId]);
  useEffect(() => {
    if (inspection?.selection) { const s = inspection.selection; if (!s.stableId || s.confidence !== 'exact') { void pendingObservation(inspection); return; } void choose({ ...s.page, kind: 'element', stableId: s.stableId }, s, inspection); }
    else if (inspection?.runtime) void pendingObservation(inspection);
    else if (inspection?.ref) void choose(inspection.ref);
  }, [inspection]);
  const payloadTarget = (): AnnotationTarget => { if (!chosen) throw new Error('请选择当前目录中的真实对象'); return chosen; };
  const relatedNote = view?.notes.filter(n => n.state === 'pending' || 'objects' in n.annotation && n.annotation.objects.some(o => objectKey(o) === target));
  const read = () => act({ action: 'read', ...(chosen ? { target: chosen } : {}), ...(note ? { id: note.ref.stableId } : {}) });
  const edit = async (id: string) => { if (body) { setError('先保存或明确放弃现有草稿'); return; } const next = await act({ action: 'read', ...(chosen ? { target: chosen } : {}), id }); if (next?.current && 'authorId' in next.current) { setNote(next.current); setBody(next.current.body); setStatus(next.current.status); } };
  const linked = (f: string, p: string) => view?.edges.some(e => e.label === 'feature_page' && objectKey(e.from) === f && objectKey(e.to) === p);
  const objectLabel = (ref: EntityRef) => `${view?.catalog.find(c => objectKey(c.target.ref) === objectKey(ref))?.name ?? view?.related.find(e => objectKey(e.ref) === objectKey(ref))?.name ?? ref.kind} · ${ref.stableId.slice(0, 8)}`;
  const relationLabels: Record<string, string> = { project_member: '项目包含', applicable_memory: '适用记忆', feature_page: '功能与页面', references: '引用', depends_on: '依赖', implements: '实现', element: '元素所属', page: '页面来源', annotation: '备注关联', document: '文档关联', memory: '记忆关联' };
  const statusLabels = { open: '待处理', applied: '已应用', dismissed: '已忽略' };
  async function createPage() { const id = pageCreateId.current, next = await act({ action: 'create-page', id, name: pageName, route: pageRoute, target: pageTarget }); if (next) { const created = next.catalog.find(c => c.target.ref.kind === 'page' && c.target.ref.stableId === id); if (created) setTarget(objectKey(created.target.ref)); setPageDirty(false); pageCreateId.current = createStableId(); } }
  function saveNote() { if (note) return act({ action: 'edit', id: note.ref.stableId, expectedVersion: note.ref.version, body, status }, false); if (!chosen) return;
    return act(effectiveSelection && effectiveSelection.confidence !== 'exact' ? { action: 'create-runtime', id: createId.current, page: chosen, selection: effectiveSelection, body, status, source: effectiveSelection.target + '-temporary-runtime-inspector' } : { action: 'create', id: createId.current, target: chosen, ...(effectiveSelection ? { selection: effectiveSelection } : {}), body, status, source: effectiveSelection ? effectiveSelection.target + '-runtime-inspector' : 'object-inspector' }, false); }
  const origin = note ? note.annotationInfo?.selection : effectiveSelection ?? runtime;
  return <section className="annotation-panel preview-tools" aria-label="对象备注与关联"><h2>对象备注与关联</h2>
    <p role="status">{busy ? '正在执行备注操作…' : message}</p><button disabled={busy} onClick={() => void read()}>读取对象与备注</button>
    <label>备注目标<select aria-label="备注目标" value={target} disabled={busy || Boolean(body) || pageDirty} onChange={e => { if (!observationTarget) { setSelection(undefined); setRuntime(undefined); setObserved([]); } setNote(undefined); setTarget(e.target.value); const t = view?.catalog.find(c => objectKey(c.target.ref) === e.target.value)?.target; if (t) void act({ action: 'read', target: t }); }}><option value="">{observationTarget ? '选择同端页面检查范围' : '选择稳定对象'}</option>{view?.catalog.filter(c => !observationTarget || c.target.ref.kind === 'page' && c.targetPlatform === observationTarget).map(c => <option key={objectKey(c.target.ref)} value={objectKey(c.target.ref)}>{c.targetPlatform ?? c.target.ref.kind} · {c.name} · {c.target.ref.stableId.slice(0, 8)}</option>)}</select></label>
    <p className="storage-id">{note ? note.objects.map(o => o.stableId).join(' · ') : chosen?.ref.stableId ?? '尚未选择检查范围'}{origin && ` · ${origin.target} ${note ? '原来源' : '观察'}实例 ${origin.instanceId ?? origin.runtimeId}`}</p>
    {observationTarget && !note && <p role="note">这是尚无可靠稳定身份的实际运行观察。页面仅作为用户指定的检查范围；保存后保持待关联，不进入 AI 上下文。</p>}
    {(selection || runtime) && <button disabled={busy || Boolean(body) || pageDirty} onClick={() => { setSelection(undefined); setRuntime(undefined); setObserved([]); setTruncated(false); }}>清除运行观察，选择对象</button>}
    <details><summary>登记普通源码的页面检查范围</summary><p>手工登记本项目的逻辑范围，不代表已经识别出真实路由或创建了应用页面。可优先选择目录中已有的页面。</p><label>页面范围名称<input aria-label="页面范围名称" disabled={busy} value={pageName} maxLength={200} onChange={e => { setPageName(e.target.value); setPageDirty(true); }} /></label><label>页面范围路径<input aria-label="页面范围路径" disabled={busy} value={pageRoute} maxLength={500} onChange={e => { setPageRoute(e.target.value); setPageDirty(true); }} /></label><label>页面范围平台<select aria-label="页面范围平台" disabled={busy || Boolean(observationTarget)} value={observationTarget ?? pageTarget} onChange={e => { setPageTarget(e.target.value as typeof pageTarget); setPageDirty(true); }}><option value="web">Web</option><option value="android">Android</option><option value="ios" disabled>iOS（本次暂停）</option></select></label><p className="storage-id">登记 ID：{pageCreateId.current}</p><button disabled={locked || busy || Boolean(body) || !pageName.trim() || !pageRoute.trim()} onClick={() => void createPage()}>登记页面范围</button><button disabled={busy} onClick={() => { setPageName('当前页面检查范围'); setPageRoute('/'); setPageDirty(false); }}>放弃页面范围草稿</button></details>
    <label>对象备注<textarea aria-label="对象备注" disabled={busy || !note && !chosen} maxLength={20000} value={body} onChange={e => setBody(e.target.value)} /></label>
    <label>备注处理状态<select aria-label="备注处理状态" disabled={busy} value={status} onChange={e => setStatus(e.target.value as Annotation['status'])}><option value="open">待处理</option><option value="applied">已应用</option><option value="dismissed">已忽略</option></select></label>
    <p>编辑基线 {note ? `v${note.ref.version} · ${note.ref.stableId}` : `创建 ID ${createId.current}`}。状态由用户记录，不代表代码已自动修改。</p>
    <button disabled={locked || busy || !note && !chosen || !body.trim() || pageDirty} onClick={() => void saveNote()}>保存对象备注</button>
    <button className="secondary" disabled={busy} onClick={() => { setBody(''); setNote(undefined); setStatus('open'); createId.current = createStableId(); }}>放弃备注草稿</button>
    {busy && <button onClick={() => { generation.current++; setBusy(false); setError('已停止等待，后台可能已提交；不要重复保存，先读取同一备注 ID 核对'); }}>停止等待备注操作</button>}
    {error && <div role="alert">{error}<p>草稿保留。先读取当前记录与历史，再决定采用新版本继续编辑。创建超时请在下方目录按创建 ID 核对。</p></div>}
    {note && view?.current && 'authorId' in view.current && view.current.ref.version !== note.ref.version && <button onClick={() => { if (view.current && 'authorId' in view.current) setNote(view.current); }}>采用最新版本继续编辑草稿</button>}
    <h3>当前对象备注与待关联列表</h3><div aria-label="对象备注记录">{relatedNote?.map(n => { const a = n.annotation as Annotation; return <article key={a.ref.stableId}><strong>{n.state === 'pending' ? '待关联' : '已关联'} · {statusLabels[a.status]} · v{a.ref.version}</strong><p>{a.body}</p><small>{a.authorId} · {a.source} · {a.createdAt} · {a.ref.stableId}</small>{n.reasons.map(r => <p key={r}>{r}</p>)}<button disabled={busy || Boolean(body)} onClick={() => void edit(a.ref.stableId)}>编辑备注与历史</button><button disabled={locked || busy || Boolean(body) || !chosen} onClick={() => void act({ action: 'rebind', id: a.ref.stableId, expectedVersion: a.ref.version, target: payloadTarget(), ...(selection ? { selection } : {}), reason })}>重新绑定此备注</button></article>; })}</div>
    <label>重新绑定原因<input aria-label="重新绑定原因" maxLength={1000} value={reason} onChange={e => setReason(e.target.value)} /></label>
    <details open={Boolean(note)}><summary>备注版本与来源历史</summary>{view?.history.map(h => <article key={h.ref.version}><strong>v{h.ref.version}</strong><pre>{JSON.stringify(h, null, 2)}</pre></article>)}</details>
    {note && <div><label>关联问题记忆<select aria-label="关联问题记忆" value={problem} onChange={e => setProblem(e.target.value)}><option value="">选择当前项目问题</option>{view?.problems.map(p => <option key={p.ref.stableId} value={p.ref.stableId}>{p.name}</option>)}</select></label><button disabled={locked || busy || !problem} onClick={() => { const p = view?.problems.find(p => p.ref.stableId === problem); if (p) void act({ action: 'problems', id: note.ref.stableId, expectedVersion: note.ref.version, problems: [...(note.annotationInfo?.problems ?? []).filter(r => r.stableId !== p.ref.stableId), p.ref] }); }}>关联所选问题</button><button disabled={locked || busy} onClick={() => void act({ action: 'problems', id: note.ref.stableId, expectedVersion: note.ref.version, problems: [] })}>解除问题关联</button></div>}
    <h3>功能与页面（多对多）</h3><label>关联功能<select aria-label="关联功能" value={feature} onChange={e => setFeature(e.target.value)}><option value="">选择功能</option>{view?.catalog.filter(c => c.target.ref.kind === 'feature').map(c => <option key={objectKey(c.target.ref)} value={objectKey(c.target.ref)}>{c.name}</option>)}</select></label><label>关联页面<select aria-label="关联页面" value={page} onChange={e => setPage(e.target.value)}><option value="">选择页面</option>{view?.catalog.filter(c => c.target.ref.kind === 'page').map(c => <option key={objectKey(c.target.ref)} value={objectKey(c.target.ref)}>{c.targetPlatform} · {c.name}</option>)}</select></label>
    {[true, false].map(link => <button key={String(link)} disabled={locked || busy || Boolean(body) || !feature || !page} onClick={() => { const f = view?.catalog.find(c => objectKey(c.target.ref) === feature)?.target, p = view?.catalog.find(c => objectKey(c.target.ref) === page)?.target; if (f && p) void act({ action: 'feature-page', feature: f, page: p, linked: link }); }}>{link ? '关联功能与页面' : '解除功能与页面'}</button>)}<p>{linked(feature, page) ? '此功能与页面已关联' : '选择对象可展开上下游关系'}</p>
    <h3>对象关系与适用记忆</h3><div aria-label="对象关联图">{view?.edges.map((e, i) => <p key={i}><button onClick={() => { const c = view.catalog.find(c => objectKey(c.target.ref) === objectKey(e.from)); if (c) void choose(c.target.ref); else setDetail(JSON.stringify(view.related.find(r => objectKey(r.ref) === objectKey(e.from)) ?? e.from, null, 2)); }}>{objectLabel(e.from)}</button> → {relationLabels[e.label] ?? e.label} → <button onClick={() => { const c = view.catalog.find(c => objectKey(c.target.ref) === objectKey(e.to)); if (c) void choose(c.target.ref); else setDetail(JSON.stringify(view.related.find(r => objectKey(r.ref) === objectKey(e.to)) ?? e.to, null, 2)); }}>{objectLabel(e.to)}</button>{!e.available && '（不可用，保留原引用）'}</p>)}</div>
    <div aria-label="相关文档与记忆">{view?.related.map(e => <details key={objectKey(e.ref)}><summary>{'category' in e ? e.category : e.ref.kind} · {e.name} · v{e.ref.version}</summary><pre>{JSON.stringify(e, null, 2)}</pre></details>)}</div><pre>{detail}</pre>
    <h3>共享组件实例影响</h3><ul aria-label="共享组件实例影响">{view?.instances.map((i, n) => <li key={n}>页面 {i.pageId} · 实例 {i.instanceId} · 路径 {i.instancePath.join(' / ')}</li>)}</ul><p>备注不会自动升级为长期记忆。Agent 会话中的对象上下文检查器复用这里的有效待处理备注。</p>
    {!note && observed.length > 0 && <div aria-label="选择时同源运行实例"><h3>选择时的同源运行实例（{observed.length}）</h3><p>这是实际预览/设备的当次观察，运行 ID 不是永久身份；刷新后请重新选择。{truncated && '快照已截断，不能把这份清单当作全部影响。'}</p><ul>{observed.map(o => <li key={o.runtimeId}>{o.label} · {o.runtimeId}</li>)}</ul></div>}
  </section>;
}
