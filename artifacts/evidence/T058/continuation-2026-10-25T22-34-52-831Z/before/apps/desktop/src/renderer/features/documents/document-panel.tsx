import { useEffect, useRef, useState } from 'react';
import { commandResultSchema, type Command, type Document } from '@everyonecode/contracts';
import { storageViewSchema } from '@everyonecode/storage/protocol';
import { documentRequestSchema, documentViewSchema, type DocumentView } from '@everyonecode/documents/protocol';
import { compareText, paragraphs } from '@everyonecode/documents/text';
import { createStableId } from '@everyonecode/domain';
import { ErrorNotice } from '@everyonecode/ui';

const states = { draft: '草稿', pending: '待确认', confirmed: '已确认', review_required: '待复核（needs-review）' };
export function DocumentPanel({ storage, execute, changed, locked, onDirty }: { storage: () => Promise<unknown>; execute: (command: Command) => Promise<unknown>; changed: () => Promise<void>; locked: boolean; onDirty: (dirty: boolean) => void }) {
  const [view, setView] = useState<DocumentView>(); const [body, setBody] = useState(''); const [name, setName] = useState(''); const [dirty, setDirty] = useState(false);
  const [newName, setNewName] = useState('新需求文档'); const [type, setType] = useState<Document['documentType']>('requirements'); const [format, setFormat] = useState<'markdown' | 'text'>('markdown');
  const [query, setQuery] = useState(''); const [reason, setReason] = useState('手工编辑'); const [note, setNote] = useState(''); const [anchor, setAnchor] = useState(''); const [objectId, setObjectId] = useState(''); const [historyVersion, setHistoryVersion] = useState('');
  const [status, setStatus] = useState('选择项目后读取文档目录。'); const [error, setError] = useState(''); const [busy, setBusy] = useState(false); const [uncertain, setUncertain] = useState(false); const [auto, setAuto] = useState(true); const [autoFailed, setAutoFailed] = useState(false);
  const generation = useRef(0); const mounted = useRef(true); const alert = useRef<HTMLDivElement>(null); const composing = useRef(false);
  const [compositionRevision, setCompositionRevision] = useState(0);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; generation.current++; }; }, []);
  useEffect(() => { onDirty(dirty || busy || uncertain); }, [dirty, busy, uncertain]);
  useEffect(() => { if (error) alert.current?.scrollIntoView({ block: 'nearest' }); }, [error]);
  const doc = view?.current as Document | undefined; const meta = doc?.documentInfo; const base = doc ? { id: doc.ref.stableId, expectedVersion: doc.ref.version } : undefined;
  const disabled = busy || locked; const clean = disabled || dirty || uncertain || !doc; const editable = !disabled && !uncertain && meta?.format !== 'attachment';
  async function run(payload: unknown, message: string, replace = true) {
    const token = ++generation.current; setBusy(true); setError(''); setStatus('正在读取或保存文档…');
    let definite = false;
    try {
      const scope = storageViewSchema.parse(await storage()).scope;
      if (!scope.projectId) throw new Error('请先在资料或项目控制台选择项目');
      const command: Command = { protocolVersion: { major: 1, minor: 0 }, commandId: createStableId(), name: 'documents.execute', correlation: { requestId: createStableId() }, ...scope, issuedAt: new Date().toISOString(), payload: documentRequestSchema.parse(payload) };
      const raw = await execute(command);
      if (raw && typeof raw === 'object' && 'storageError' in raw) throw new Error('后台未返回确定结果；操作可能已提交，先读取保存版本');
      const result = commandResultSchema.parse(raw);
      if (result.commandId !== command.commandId || result.correlation.requestId !== command.correlation.requestId) throw new Error('文档响应不匹配；先读取保存版本');
      definite = !result.ok;
      if (!mounted.current || token !== generation.current) return;
      if (!result.ok) {
        if (result.error.code === 'CANCELLED') { setStatus('文件选择已取消，未导入资料'); return; }
        throw new Error(result.error.code + '：' + result.error.message + (result.error.issues?.map(issue => ' · ' + issue.path + '：' + issue.message).join('') ?? ''));
      }
      const next = documentViewSchema.parse(result.value);
      if (JSON.stringify(next.scope) !== JSON.stringify(scope)) throw new Error('响应范围不匹配；保留草稿');
      definite = true;
      setView(previous => !replace && previous?.current && !next.current ? { ...next, current: previous.current, ...(previous.history ? { history: previous.history } : {}) } : next);
      if (replace) { const current = next.current as Document | undefined; setBody(current?.body ?? ''); setName(current?.name ?? ''); setDirty(false); setUncertain(false); setAutoFailed(false); setHistoryVersion(''); }
      setStatus(message);
      if (!['list', 'read', 'history', 'resolve', 'open-object'].includes(String((command.payload as { action: string }).action))) await changed();
    } catch (error) { if (mounted.current && token === generation.current) { setError(String(error)); setStatus('操作失败，草稿保留'); setAutoFailed(true); if (!definite) setUncertain(true); } }
    finally { if (mounted.current && token === generation.current) setBusy(false); }
  }
  useEffect(() => {
    if (!auto || !dirty || disabled || uncertain || autoFailed || !base || composing.current) return;
    const timer = setTimeout(() => { if (!composing.current) void run({ action: 'edit', ...base, name, body, reason: reason.trim() || '手工编辑（自动保存）' }, '文档已自动保存，新版本可追溯'); }, 850);
    return () => clearTimeout(timer);
  }, [body, name, dirty, auto, disabled, uncertain, autoFailed, doc?.ref.version, compositionRevision]);
  function edit(value: string, field: 'body' | 'name') { if (field === 'body') setBody(value); else setName(value); setDirty(true); setAutoFailed(false); setStatus('编辑待保存；范围切换已锁定'); }
  const blocks = paragraphs(body); const history = view?.historical as Document | undefined; const diff = history ? compareText(history.body, body) : undefined;
  return <section className="panel document-panel" aria-label="文档中心"><h2>文档中心</h2>
    <p>需求、技术和其他资料的手工编辑与确认。原文件只读；Markdown 的 HTML、脚本和链接作为文本展示。</p>
    <div className="storage-actions"><button disabled={disabled || dirty || uncertain} onClick={() => void run({ action: 'list', query }, '文档目录已读取')}>读取文档目录</button>
      <label>文档搜索<input aria-label="文档搜索" value={query} disabled={disabled || dirty || uncertain} onChange={e => setQuery(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') void run({ action: 'list', query }, '全文搜索完成'); }} /></label>
      <button disabled={disabled || dirty || uncertain} onClick={() => void run({ action: 'list', query }, '全文搜索完成')}>全文搜索</button></div>
    <div className="storage-actions"><label>新文档名称<input aria-label="新文档名称" value={newName} onChange={e => setNewName(e.target.value)} disabled={disabled || dirty || uncertain} /></label>
      <label>资料类别<select aria-label="资料类别" value={type} onChange={e => setType(e.target.value as typeof type)} disabled={disabled || dirty || uncertain}><option value="requirements">需求</option><option value="technical">技术</option><option value="other">其他</option></select></label>
      <label>文本格式<select aria-label="文本格式" value={format} onChange={e => setFormat(e.target.value as typeof format)} disabled={disabled || dirty || uncertain}><option value="markdown">Markdown</option><option value="text">纯文本</option></select></label>
      <button disabled={disabled || dirty || uncertain || !newName.trim()} onClick={() => void run({ action: 'create', name: newName.trim(), documentType: type, format, body: '' }, '文档已创建')}>新建文档</button>
      <button disabled={disabled || dirty || uncertain} onClick={() => void run({ action: 'pick-import', documentType: type }, '文件已导入；请核对解析或附件保留结果')}>导入本地资料</button></div>
    <p role="status">{status}{dirty ? ' · 草稿未保存' : ''}</p>
    {busy && <button className="secondary" onClick={() => { generation.current++; setBusy(false); setUncertain(true); setStatus('已取消等待；操作可能已提交，先读取保存版本或目录核对'); }}>取消等待</button>}
    {error && <div ref={alert}><ErrorNotice next="草稿已保留。修正内容后手动保存；冲突、断连或取消等待后先读取保存版本，核对是否已提交。">{error}</ErrorNotice></div>}
    {locked && <p>其他资料或项目/设计草稿尚未保存，先处理编辑再操作文档。</p>}
    {uncertain && !doc && <button disabled={disabled} onClick={() => void run({ action: 'list' }, '已读取确定的保存目录，请核对导入结果')}>核对保存目录</button>}
    <ul className="storage-records">{view?.documents.map(item => { const document = item as Document; return <li key={item.ref.stableId}><button className="secondary" disabled={disabled || dirty || uncertain} onClick={() => void run({ action: 'read', id: item.ref.stableId }, '已读取文档保存版本')}>{item.name} · {document.documentType} · {states[document.status]} · v{item.ref.version}</button></li>; })}</ul>
    {view && !view.documents.length && <p>没有匹配文档；清除搜索或新建、导入资料。设计模型在独立标签中管理。</p>}
    {doc && <><p className="storage-id">文档 ID：{doc.ref.stableId} · v{doc.ref.version} · {states[doc.status]} · {meta?.format}</p>
      <p>正文 SHA256：<code>{meta?.contentHash}</code>{meta?.confirmation && <> · 确认 v{meta.confirmation.version} / {meta.confirmation.contentHash}</>}</p>
      {meta?.attachment ? <div aria-label="保留的原附件"><h3>附件已保留，未解析</h3><p>{meta.attachment.name} · {meta.attachment.byteLength} 字节</p><p>{meta.attachment.reason}</p><p>原附件 SHA256：{meta.attachment.hash}</p><p>原始字节保存在本地历史中；不执行脚本，也不会显示为已确认的正文。</p></div> : <>
        <div className="storage-actions"><label>文档标题<input aria-label="文档标题" disabled={!editable} value={name} onChange={e => edit(e.target.value, 'name')} /></label>
          <label><input type="checkbox" checked={auto} onChange={e => setAuto(e.target.checked)} />自动保存文档</label><label>修改原因<input aria-label="修改原因" value={reason} disabled={disabled} onChange={e => setReason(e.target.value)} /></label></div>
        <label>文档正文<textarea aria-label="文档正文" spellCheck={false} value={body} disabled={!editable} onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; setAutoFailed(false); setCompositionRevision(r => r + 1); }} onChange={e => edit(e.target.value, 'body')} onKeyDown={e => { if (e.ctrlKey && e.key.toLowerCase() === 's') { e.preventDefault(); if (dirty && !disabled && !uncertain) void run({ action: 'edit', ...base, name, body, reason: reason.trim() || '手工编辑' }, '文档已保存'); } }} /></label>
        <article className="document-reading" aria-label="文档阅读与段落锚点">{blocks.map((block, index) => { const a = meta?.anchors.find(a => a.index === index && a.state !== 'stale'); const heading = meta?.format === 'markdown' && block.match(/^(#{1,6}) (.+)$/); return <div key={index} className={view?.resolution?.index === index ? 'document-anchor-selected' : ''}>{heading ? <h3>{heading[2]}</h3> : block.startsWith('```') || block.startsWith('~~~') ? <pre>{block}</pre> : <p>{block}</p>}<small>{dirty ? '草稿尚无保存锚点' : a ? `${a.id} · ${a.state}` : '尚无段落锚点'}</small></div>; })}</article>
        <div className="storage-actions"><button disabled={disabled || uncertain || !dirty || !name.trim()} onClick={() => void run({ action: 'edit', ...base, name, body, reason: reason.trim() || '手工编辑' }, '文档已保存，新版本可追溯')}>保存文档</button>
          <button disabled={clean || !body.trim()} onClick={() => void run({ action: 'confirm', ...base }, '当前正文版本和哈希已明确确认')}>确认当前文档</button></div>
      </>}
      <button className="secondary" disabled={disabled} onClick={() => void run({ action: 'read', id: doc.ref.stableId }, '已读取文档保存版本；未保存草稿已放弃')}>读取文档保存版本</button>
      <div className="document-section"><h3>段落备注与定位</h3><label>备注段落<select aria-label="备注段落" value={anchor} disabled={clean} onChange={e => setAnchor(e.target.value)}><option value="">整篇文档</option>{meta?.anchors.filter(a => a.state === 'exact').map(a => <option key={a.id} value={a.id}>{a.index! + 1} · {paragraphs(doc.body)[a.index!]?.slice(0, 55)}</option>)}</select></label>
        <label>文档备注<textarea aria-label="文档备注" value={note} disabled={clean} onChange={e => setNote(e.target.value)} /></label>
        <button disabled={clean || !note.trim()} onClick={() => void run({ action: 'comment', ...base, body: note, ...(anchor ? { anchorId: anchor } : {}) }, '备注已保存')}>添加文档备注</button>
        <ul>{meta?.notes.map(n => <li key={n.id}>{n.body} {n.anchorId && <button className="secondary" disabled={clean} onClick={() => void run({ action: 'resolve', id: doc.ref.stableId, anchorId: n.anchorId }, '段落定位完成', false)}>定位备注段落</button>}</li>)}</ul>
        {view?.resolution && <p aria-label="段落定位结果">{view.resolution.state} · {view.resolution.message}</p>}
        <details><summary>失效或歧义锚点</summary>{meta?.anchors.filter(a => a.state !== 'exact').map(a => <p key={a.id}>{a.id} · {a.state} · {a.reason}</p>)}</details></div>
      <div className="document-section"><h3>关联对象与待复核</h3><p>显示 {view?.objects.length} / {view?.objectCount} 个对象；影响扫描核对完整范围（最多2000个）。</p><label>关联对象<select aria-label="关联对象" value={objectId} disabled={clean} onChange={e => setObjectId(e.target.value)}><option value="">选择当前项目对象</option>{view?.objects.filter(o => o.ref.stableId !== doc.ref.stableId || o.ref.kind !== doc.ref.kind).map(o => <option key={o.ref.kind + ':' + o.ref.stableId} value={o.ref.kind + ':' + o.ref.stableId}>{o.name} · {o.ref.kind} · v{o.ref.version}</option>)}</select></label>
        <button disabled={clean || !objectId} onClick={() => { const object = view?.objects.find(o => o.ref.kind + ':' + o.ref.stableId === objectId); if (object) void run({ action: 'associate', ...base, object: object.ref }, '对象与来源版本已关联'); }}>关联选定对象</button>
        <ul>{meta?.objects.map(ref => <li key={ref.kind + ':' + ref.stableId}>{view?.objects.find(o => o.ref.stableId === ref.stableId && o.ref.kind === ref.kind)?.name ?? ref.stableId} · 引用 v{ref.version} <button className="secondary" disabled={clean} onClick={() => void run({ action: 'open-object', object: ref }, '关联对象已打开；显示其当前版本', false)}>打开关联对象</button></li>)}</ul>
        <ul>{meta?.reviews.map(review => <li key={review.object.kind + ':' + review.object.stableId}>{review.object.kind} · {review.object.stableId} · {review.state} · 来源 v{review.sourceVersion} · {review.reason}<button disabled={clean || review.state === 'reviewed'} onClick={() => void run({ action: 'review', ...base, object: review.object }, '复核记录已保存；代码与构建仍需相应验证')}>标记已复核</button></li>)}</ul>
        {view?.openedObject && <pre aria-label="关联对象详情">{JSON.stringify(view.openedObject, null, 2)}</pre>}</div>
      <div className="document-section"><h3>版本比较与恢复</h3><label>历史版本<select aria-label="文档历史版本" value={historyVersion} disabled={clean} onChange={e => setHistoryVersion(e.target.value)}><option value="">选择历史版本（最近200个）</option>{view?.history?.map(h => <option key={h.version} value={h.version}>v{h.version} · {h.status}</option>)}</select></label>
        <button disabled={clean || !historyVersion} onClick={() => void run({ action: 'history', id: doc.ref.stableId, version: Number(historyVersion) }, '历史版本已读取，旧内容不会被改写', false)}>比较历史版本</button>
        {history && <><p>历史 v{history.ref.version} → 当前 v{doc.ref.version}{diff?.coarse ? ' · 长文按全文比较' : ''}</p><pre aria-label="文档版本差异">{diff?.lines.map((line, i) => <span key={i} className={'document-diff-' + line.kind}>{line.kind === 'removed' ? '− ' : line.kind === 'added' ? '+ ' : '  '}{line.text}{'\n'}</span>)}</pre><button disabled={clean} onClick={() => void run({ action: 'restore', ...base, version: history.ref.version, reason: reason.trim() || '用户恢复历史版本' }, '历史内容已恢复为新版本，需重新复核确认')}>恢复此历史版本</button></>}
        <details><summary>修改来源与原因</summary>{meta?.provenance.map((p, i) => <p key={i}>{p.operation} · {p.reason} · {p.timestamp} {p.sourceName} {p.sourceHash} {p.restoredVersion ? `恢复 v${p.restoredVersion}` : ''}</p>)}</details></div>
    </>}
  </section>;
}
