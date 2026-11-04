import { useEffect, useMemo, useRef, useState } from 'react';
import { commandSchema, commandResultSchema, parseJson, type Command, type EntityRef } from '@everyonecode/contracts';
import { createStableId } from '@everyonecode/domain';
import { storageViewSchema } from '@everyonecode/storage/protocol';
import { designSchema, serializeDesign } from '@everyonecode/design-schema';
import { componentInstances, componentReferences, designRequestSchema, designViewSchema, type DesignView } from '@everyonecode/design-engine/protocol';
import { Designer } from '../designer/designer.js';
import { FlutterPanel } from '../flutter/flutter-panel.js';
import { WebPanel } from '../web/web-panel.js';

export function DesignPanel({ onInspect, onRename, storage, execute, generate, generateFlutter, changed, locked, onDirty }: { onRename?: (ref: EntityRef, name: string) => void; onInspect?: (ref: EntityRef) => void; storage: () => Promise<unknown>; execute: (command: Command) => Promise<unknown>; generate: (command: Command) => Promise<unknown>; generateFlutter: (command: Command) => Promise<unknown>;
  changed: () => Promise<void>; locked: boolean; onDirty: (dirty: boolean) => void }) {
  const [view, setView] = useState<DesignView>(); const [draft, setDraft] = useState(''); const [dirty, setDirty] = useState(false);
  const [name, setName] = useState('新设计'); const [target, setTarget] = useState<'web' | 'android' | 'ios'>('web'); const [label, setLabel] = useState('设计快照');
  const [status, setStatus] = useState('先选择项目，再读取设计目录。'); const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const [canvasEpoch, setCanvasEpoch] = useState(0);
  const [webDirty, setWebDirty] = useState(false);
  const canvasDesign = useMemo(() => { try { return draft ? designSchema.parse(parseJson(draft)) : undefined; } catch { return undefined; } }, [draft]);
  const generation = useRef(0); const mounted = useRef(true);
  const errorAnchor = useRef<HTMLDivElement>(null);
  useEffect(() => { if (error) errorAnchor.current?.scrollIntoView({ block: 'nearest' }); }, [error]);
  useEffect(() => { onDirty(dirty || webDirty); }, [dirty, webDirty]);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; generation.current++; }; }, []);
  function mark(value: boolean) { setDirty(value); onDirty(value || webDirty); }
  async function run(payload: unknown, message: string, replace = true) {
    const token = ++generation.current; setBusy(true); setError(''); setStatus('正在读取或提交设计事务…');
    try {
      const scope = storageViewSchema.parse(await storage()).scope;
      if (!scope.projectId) throw new Error('请先在资料或项目控制台创建/选择项目');
      const command = commandSchema.parse({ protocolVersion: { major: 1, minor: 0 }, name: 'design.execute', commandId: createStableId(), correlation: { requestId: createStableId() }, ...scope, issuedAt: new Date().toISOString(), payload: designRequestSchema.parse(payload) });
      const raw = await execute(command);
      if (raw && typeof raw === 'object' && 'storageError' in raw) throw new Error('本地后台不可用；操作可能已提交，请重新读取保存状态');
      const result = commandResultSchema.parse(raw);
      if (result.commandId !== command.commandId || result.correlation.requestId !== command.correlation.requestId) throw new Error('设计响应不匹配；重新读取保存状态');
      if (!result.ok) throw new Error(result.error.code + '：' + result.error.message + (result.error.issues?.length ? ' · ' + result.error.issues.map(issue => issue.path + '：' + issue.message).join('；') : ''));
      const next = designViewSchema.parse(result.value);
      if (!mounted.current || token !== generation.current) return;
      setView(next); if (replace) { setDraft(next.state ? serializeDesign(next.state.design) : ''); mark(false); setCanvasEpoch(value => value + 1); }
      setStatus(message);
      if (['create', 'commit', 'undo', 'redo', 'snapshot', 'restore'].includes(command.payload && typeof command.payload === 'object' && !Array.isArray(command.payload) ? String(command.payload.action) : '')) await changed();
    } catch (error) { if (mounted.current && token === generation.current) { setError(String(error) + '；草稿保留。核对已保存版本后再提交。'); setStatus('操作失败'); } }
    finally { if (mounted.current && token === generation.current) setBusy(false); }
  }
  const state = view?.state; const design = state?.design; const base = design ? { id: design.ref.stableId, expectedVersion: design.ref.version } : undefined;
  const appleReadOnly = design?.target === 'ios';
  const disabled = busy || locked || webDirty; const clean = disabled || dirty || !base || appleReadOnly;
  return <section className="panel design-panel" aria-label="跨端设计模型与历史"><h2>跨端设计模型与历史</h2>
    <p>拖拽画布和语义 JSON 编辑同一设计树，保存真实设计事务。Web 工程生成先核对文件差异，再应用受控源码；原生运行按对应端验收。</p>
    <div className="storage-actions"><button disabled={disabled || dirty} onClick={() => void run({ action: 'list' }, '设计目录已读取')}>读取设计目录</button>
      <label>设计名称<input aria-label="设计名称" value={name} disabled={disabled || dirty} onChange={e => setName(e.target.value)} /></label>
      <label>设计目标<select aria-label="设计目标" value={target} disabled={disabled || dirty} onChange={e => setTarget(e.target.value as typeof target)}><option value="web">Web</option><option value="android">Android</option><option value="ios" disabled>iOS（本次暂停）</option></select></label>
      <button disabled={disabled || dirty || !name.trim()} onClick={() => void run({ action: 'create', name: name.trim(), target }, '设计已创建并持久保存')}>新建设计</button>
      {busy && <button className="secondary" onClick={() => { generation.current++; setBusy(false); setStatus('已取消等待；操作可能已提交，请重新读取已保存版本'); }}>取消等待</button>}</div>
    <p role="status" aria-label="设计事务状态">{status}{dirty ? ' · 草稿未保存，范围切换已锁定' : ''}</p>{error && <div role="alert" ref={errorAnchor}>{error}</div>}
    {locked && <p>资料或项目配置尚未保存，先处理编辑再操作设计。</p>}
    <ul className="storage-records">{view?.designs.map(item => <li key={item.id}><button className="secondary" disabled={disabled || dirty} onClick={() => void run({ action: 'read', id: item.id }, '已读取设计保存版本')}>{item.name} · {item.target} · v{item.version}</button></li>)}</ul>
    {view && !view.designs.length && <p>当前项目没有设计；选择 Web 或 Android 新建对应设计；iOS／Apple 本次暂停，历史资料可读取和导出。</p>}
    {design && <>{appleReadOnly && <p role="status">iOS／Apple 本次暂停；此历史设计仅供读取及导出。</p>}<p className="storage-id">稳定设计 ID：{design.ref.stableId} · v{design.ref.version} · {design.target}</p>
      {canvasDesign ? <Designer onRename={(id,name)=>onRename?.({...design.ref,kind:'element',stableId:id},name)} onInspect={id => onInspect?.({ ...design.ref, kind: 'element', stableId: id })} key={design.ref.stableId + ':' + canvasEpoch} design={canvasDesign} disabled={disabled || appleReadOnly} dirty={dirty} canUndo={state.undo.length > 0} canRedo={state.redo.length > 0}
        persistedUndo={() => void run({ action: 'undo', ...base }, '已撤销并保存为新版本')} persistedRedo={() => void run({ action: 'redo', ...base }, '已重做并保存为新版本')}
        change={next => { const value = serializeDesign(next); setDraft(value); mark(value !== serializeDesign(design)); setError(''); setStatus('画布草稿已编辑；保存设计事务后持久化'); }} />
        : <p>设计 JSON 未通过结构校验，画布暂不可编辑；修正 JSON 或读取已保存版本，草稿保留。</p>}
      <div className="design-summary"><div><h3>页面与组件模板</h3>{design.pages.map(page => <p key={page.id}>{page.name} · {page.route} · {page.id}</p>)}
        {design.components.map(component => <details key={component.nodeId}><summary>{component.name} · 共 {componentInstances(design, component.nodeId).length} 个页面实例受此模板影响</summary><p>模板 ID：{component.nodeId}</p><ul>{componentInstances(design, component.nodeId).map((instance, index) => <li key={index}>页面 {instance.pageId} · 实例路径 {instance.instancePath.join(' → ')}</li>)}</ul><p>定义中的受影响引用：{componentReferences(design, component.nodeId).map(reference => reference.instanceId).join('、') || '无'}</p></details>)}
        {!design.components.length && <p>尚无共享组件；添加模板和 instance 引用后可查看全部影响路径。</p>}</div><div><h3>源码映射描述</h3>{design.sources.map(source => <p key={source.nodeId + source.target}>{source.nodeId} · {source.target} · {source.location.path} · {source.location.confidence}<br />{source.location.reason}</p>)}{!design.sources.length && <p>尚无生成器或分析器映射；节点名称和行号不会被当作可靠源码身份。</p>}</div></div>
      <label>设计 JSON<textarea aria-label="设计 JSON" spellCheck={false} disabled={disabled || appleReadOnly} value={draft} onChange={e => { setDraft(e.target.value); mark(true); setError(''); setStatus('设计草稿已编辑'); }} /></label>
      <div className="storage-actions"><button disabled={disabled || !dirty || appleReadOnly} onClick={() => { try { const value = parseJson(draft); void run({ action: 'commit', ...base, design: value }, '设计事务已保存；历史与稳定 ID 保留'); } catch (error) { setError(String(error) + '；修正 JSON 后重新保存，草稿保留'); } }}>保存设计事务</button>
        <button className="secondary" disabled={disabled} onClick={() => void run({ action: 'read', id: design.ref.stableId }, '已读取设计保存版本；未保存草稿已放弃')}>读取设计保存版本</button>
        <button className="secondary" disabled={clean || !state.undo.length} onClick={() => void run({ action: 'undo', ...base }, '已撤销并保存为新版本')}>撤销设计</button>
        <button className="secondary" disabled={clean || !state.redo.length} onClick={() => void run({ action: 'redo', ...base }, '已重做并保存为新版本')}>重做设计</button>
        <button disabled={clean} onClick={() => void run({ action: 'preflight', ...base, target: design.target }, '转换预检完成；请查看契约诊断', false)}>转换前预检</button></div>
      <div className="storage-actions"><label>快照名称<input aria-label="快照名称" value={label} disabled={disabled} onChange={e => setLabel(e.target.value)} /></label><button disabled={clean || !label.trim()} onClick={() => void run({ action: 'snapshot', ...base, label: label.trim() }, '设计快照已保存')}>保存设计快照</button></div>
      <ul>{state.snapshots.map(snapshot => <li key={snapshot.id}>{snapshot.label} · v{snapshot.version} <button className="secondary" disabled={clean} onClick={() => void run({ action: 'restore', ...base, snapshotId: snapshot.id }, '设计快照已恢复为新版本')}>恢复设计快照</button></li>)}</ul>
      {view?.plan && <div aria-label="转换契约诊断"><h3>{view.plan.ready ? '契约预检通过；尚未生成或构建源码' : '转换被阻止'}</h3><p>{view.plan.adapter} · {view.plan.target} · 可转换语义节点 {view.plan.occurrences.length}</p><ul>{view.plan.diagnostics.map((issue, index) => <li key={index}>{issue.code} · {issue.path}<br />{issue.message}</li>)}</ul></div>}
      {design.target === 'android' && <FlutterPanel key={design.ref.stableId} design={design} storage={storage} execute={generateFlutter} disabled={busy || locked || dirty} onDirty={value => { setWebDirty(value); onDirty(value || dirty); }} reload={() => run({ action: 'read', id: design.ref.stableId }, '已读取生成后的设计保存版本')} />}
      {design.target === 'web' && <WebPanel key={design.ref.stableId} design={design} storage={storage} execute={generate} disabled={busy || locked || dirty} onDirty={value => { setWebDirty(value); onDirty(value || dirty); }} reload={() => run({ action: 'read', id: design.ref.stableId }, '已读取生成后的设计保存版本')} />}
    </>}
  </section>;
}
