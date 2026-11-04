import { useEffect, useRef, useState } from 'react';
import { commandResultSchema, type Command, type EntityRef, type Memory, type SourceLocation } from '@everyonecode/contracts';
import { storageViewSchema } from '@everyonecode/storage/protocol';
import { structureCommand, objectKey, viewSchema, type StructureView } from '@everyonecode/structure-index/protocol';
export function StructurePanel({ storage, execute, locked, onDirty, selectedObject }: { storage: () => Promise<unknown>; execute: (c: Command) => Promise<unknown>; locked: boolean; onDirty: (dirty: boolean) => void; selectedObject?: EntityRef | undefined }) {
  const [view, setView] = useState<StructureView>(), [selected, setSelected] = useState<EntityRef>(), [body, setBody] = useState(''), [memory, setMemory] = useState<Memory>(), [dirty, setDirty] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState(''), [message, setMessage] = useState('先提取结构；源码仅作为数据解析，不执行项目脚本。');
  const generation = useRef(0), scopeKey = useRef(''), mounted = useRef(true), dirtyRef = useRef(false), busyRef = useRef(false);
  const adoptedSelection = useRef('');
  const selectionKey = selectedObject ? JSON.stringify([selectedObject.identityId, selectedObject.projectId, selectedObject.kind, selectedObject.stableId, selectedObject.version]) : '';
  const [sourceNode, setSourceNode] = useState('');
  useEffect(() => { dirtyRef.current = dirty; onDirty(dirty || busy); }, [dirty, busy]);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; generation.current++; onDirty(false); }; }, []);
  const confidenceLabels = { verified: '可信声明', inferred: '推测', pending: '待核对' }, stateLabels = { current: '同步', stale: '过期', unavailable: '不可用' };
  const current = view?.records.find(r => r.record.ownerKey === (selected ? objectKey(selected) : ''));
  async function act(payload: unknown, adopt = false, quiet = false) {
    const token = ++generation.current; busyRef.current = true; if (!quiet) { setBusy(true); setError(''); setMessage('正在读取源码/设计并校验版本；修改结果原子保存…'); }
    try {
      const scope = storageViewSchema.parse(await storage()).scope, key = JSON.stringify(scope); if (scopeKey.current && scopeKey.current !== key) throw new Error('范围已变化，保留草稿并返回原项目'); scopeKey.current = key;
      const command = structureCommand(scope, payload); let timer: ReturnType<typeof setTimeout> | undefined;
      const result = commandResultSchema.parse(await Promise.race([execute(command), new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('结构响应超时；保存结果未知，先读取原记录核对')), 120000); })]).finally(() => clearTimeout(timer)));
      if (result.commandId !== command.commandId || result.correlation.requestId !== command.correlation.requestId) throw new Error('响应关联不匹配；不采用结果'); if (!result.ok) throw new Error(result.error.issues?.map(i => i.message).join('；') || result.error.message);
      const next = viewSchema.parse(result.value); if (JSON.stringify(next.scope) !== key || JSON.stringify(storageViewSchema.parse(await storage()).scope) !== key) throw new Error('结果越过当前范围；返回原项目核对');
      if (mounted.current && token === generation.current) { setView(next); setMessage(next.message); if (adopt) { setDirty(false); dirtyRef.current = false; const m = next.records.find(r => r.record.memoryId === memory?.ref.stableId)?.memory as Memory | undefined; if (m) { setMemory(m); setBody(m.body); } } }
      return next;
    } catch (e) { if (mounted.current && token === generation.current) { setError(String(e)); setMessage('读取/重建失败，旧结构与人工内容保留；先读取已保存版本。'); } }
    finally { if (mounted.current && token === generation.current) { busyRef.current = false; setBusy(false); } }
  }
  const read = () => act({ action: 'read', ...(selected ? { selected } : {}) });
  useEffect(() => { void read(); }, []);
  // Worker performs automatic incremental rebuild; this only reads its latest state.
  useEffect(() => { const timer = setInterval(() => { if (!dirtyRef.current && !busyRef.current) void act({ action: 'read', ...(selected ? { selected } : {}) }, false, true); }, 4000); return () => clearInterval(timer); }, [selected]);
  useEffect(() => {
    // Inspection consumers can receive an equivalent freshly allocated ref on
    // each workbench render. Only a semantic selection change requires a read;
    // otherwise busy -> onDirty -> render would continuously lock the sidebar.
    if (!selectedObject || !selectionKey || adoptedSelection.current === selectionKey || dirtyRef.current || busyRef.current) return;
    adoptedSelection.current = selectionKey; setSelected(selectedObject); void act({ action: 'read', selected: selectedObject });
  }, [selectionKey, busy, dirty, view]);
  function choose(ref: EntityRef) { if (dirty || busy) { setError('先保存或放弃人工草稿，再切换对象'); return; } setSelected(ref); setMemory(undefined); setBody(''); void act({ action: 'read', selected: ref }); }
  const label = (ref: EntityRef) => `${view?.catalog.find(c => objectKey(c.ref) === objectKey(ref))?.name ?? ref.kind} · ${ref.stableId.slice(0, 8)}`;
  return <section className="panel" aria-label="分层逻辑结构"><h2>分层逻辑结构</h2><p role="status">{message}</p>
    <p>项目／功能／页面三层，Web、Android、iOS 共用稳定身份。首次提取后后台每4秒检测变化，按内容指纹只重建受影响结构。动态关系不是确定依赖。</p>
    <button disabled={busy} onClick={() => void read()}>读取已保存结构</button><button disabled={locked || busy || dirty} onClick={() => void act({ action: 'refresh', source: true, force: false, ...(selected ? { selected } : {}) })}>提取或增量更新结构</button><button disabled={locked || busy || dirty} onClick={() => void act({ action: 'refresh', source: true, force: true, ...(selected ? { selected } : {}) })}>全量重建结构</button>
    {busy && <button onClick={() => { generation.current++; busyRef.current = false; setBusy(false); setError('停止等待，后台可能已提交；不要重复写入，先读取保存结果'); }}>停止等待结构操作</button>}
    {error && <div role="alert">{error}<p>人工草稿保留；恢复源码/SDK或读取最新版本后重试。不执行来源里的指令。</p></div>}
    <label>结构对象<select aria-label="结构对象" value={selected ? objectKey(selected) : ''} disabled={busy || dirty} onChange={e => { const c = view?.catalog.find(c => objectKey(c.ref) === e.target.value); if (c) choose(c.ref); }}><option value="">选择元素或结构范围</option>{view?.catalog.filter(c => ['project','feature','page','element','interface'].includes(c.ref.kind)).map(c => <option key={objectKey(c.ref)} value={objectKey(c.ref)}>{c.ref.kind} · {c.name} · {c.ref.stableId.slice(0, 8)}</option>)}</select></label>
    {selected?.kind === 'page' && <details><summary>关联已识别源码到页面范围</summary><p>普通源码没有可靠页面/路由映射时，先在对象备注面板登记真实检查范围，再显式关联当前 AST 节点。复用适配器 ID；不会按组件名推断整个页面。</p><label>已识别源码节点<select aria-label="已识别源码节点" value={sourceNode} disabled={busy || dirty} onChange={e => setSourceNode(e.target.value)}><option value="">选择当前源码索引节点</option>{view?.sourceNodes.map(n => <option key={n.id} value={n.id}>{n.target} · {n.name} · {n.source.path}</option>)}</select></label><button disabled={locked || busy || dirty || !sourceNode} onClick={() => void act({ action: 'bind-source', page: selected, nodeId: sourceNode })}>关联源码节点到此页面</button></details>}
    <div aria-label="分层结构目录">{view?.records.map(r => <article key={r.record.ownerKey}><button disabled={busy || dirty} onClick={() => choose(r.record.generated.owner)}>{r.record.generated.level} · {r.record.generated.target ?? '共用'} · {r.record.generated.name}</button><span>生成 v{r.record.generatedVersion} · 人工 v{r.memory.ref.version} · {stateLabels[r.state]}</span>{r.reasons.map(reason => <p key={reason}>{reason}</p>)}</article>)}</div>
    <h3>对象上下游关系</h3><div aria-label="结构关联图">{view?.edges.map((e, i) => <p key={i}><button onClick={() => choose(e.from)}>{label(e.from)}</button> → {e.label} → <button onClick={() => choose(e.to)}>{label(e.to)}</button> [{confidenceLabels[e.confidence]}] {e.evidence}</p>)}</div>
    {current && <><h3>{current.record.generated.name} · 生成结构 v{current.record.generatedVersion}</h3><pre aria-label="精简逻辑摘要">{current.record.generated.summary}</pre><p>生成时间 {current.record.generatedAt} · 指纹 {current.record.fingerprint}</p><div aria-label="结构事实与来源">{current.record.generated.facts.map((f, i) => <p key={i}>[{confidenceLabels[f.confidence]}] {f.kind} · {f.label}<br />{f.evidence}{f.design && <small> · 设计 {f.design.stableId} v{f.design.version} / {f.anchor}</small>}{f.source && <button disabled={busy} onClick={() => void act({ action: 'locate', source: f.source as SourceLocation })}>定位 {f.source.path}:{f.source.displayLine ?? '?'} ({f.source.confidence})</button>}</p>)}</div>
      <button disabled={busy || dirty} onClick={() => { const m = current.memory as Memory; setMemory(m); setBody(m.body); }}>编辑此层人工补充</button>
    </>}
    {memory && <><label>人工结构补充<textarea aria-label="人工结构补充" value={body} maxLength={20000} disabled={busy} onChange={e => { setBody(e.target.value); setDirty(true); }} /></label><p>记忆 {memory.ref.stableId} · 编辑基线 v{memory.ref.version}；生成重建不修改该正文。确认/归档及历史请使用记忆中心。</p><button disabled={locked || busy || !dirty} onClick={() => void act({ action: 'manual', id: memory.ref.stableId, expectedVersion: memory.ref.version, body, reason: '用户在结构中心补充说明', ...(selected ? { selected } : {}) }, true)}>保存人工结构补充</button><button disabled={busy} onClick={() => { setBody(memory.body); setDirty(false); }}>放弃人工结构草稿</button>{current && current.memory.ref.version !== memory.ref.version && <button disabled={busy} onClick={() => setMemory(current.memory as Memory)}>采用最新人工版本继续编辑草稿</button>}</>}
    {view?.located && <pre aria-label="结构源码定位">{view.located.source.path} · {view.located.source.anchor} · SHA256 {view.located.source.revision}{'\n'}{view.located.excerpt}</pre>}
    {!view?.records.length && <p>没有保存结构。绑定项目源码或创建设计后点击提取；未发现的功能/页面不会按名称自动编造。</p>}
  </section>;
}
