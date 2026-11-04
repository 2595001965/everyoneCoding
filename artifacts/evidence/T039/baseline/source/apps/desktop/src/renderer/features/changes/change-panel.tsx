import { useEffect, useRef, useState } from 'react';
import { commandSchema, commandResultSchema, entitySchema, type Command } from '@everyonecode/contracts';
import { createStableId } from '@everyonecode/domain';
import { storageViewSchema } from '@everyonecode/storage/protocol';
import { proposalSchema, viewSchema, type Proposal, type ChangeView } from '@everyonecode/changesets/protocol';
import { ErrorNotice } from '@everyonecode/ui';
export function ChangePanel({ storage, execute, changed, locked, onDirty }: { storage: () => Promise<unknown>; execute: (command: Command) => Promise<unknown>; changed: () => Promise<void>; locked: boolean; onDirty: (dirty: boolean) => void }) {
  const [view, setView] = useState<ChangeView>(); const [name, setName] = useState('局部修改'); const [path, setPath] = useState(''); const [fileBody, setFileBody] = useState('');
  const [files, setFiles] = useState<Proposal['files']>([]); const [updates, setUpdates] = useState<Proposal['updates']>([]); const [target, setTarget] = useState(''); const [objectName, setObjectName] = useState(''); const [body, setBody] = useState('');
  const [selected, setSelected] = useState<string[]>([]); const [automatic, setAutomatic] = useState(false); const [busy, setBusy] = useState(false); const [uncertain, setUncertain] = useState(false);
  const [checkTool, setCheckTool] = useState('node'); const [checkArgs, setCheckArgs] = useState(''); const [checks, setChecks] = useState<NonNullable<Proposal['checks']>>([]);
  const [error, setError] = useState(''); const [status, setStatus] = useState('选择源码项目后读取变更集。'); const [editing, setEditing] = useState(false); const generation = useRef(0); const mounted = useRef(true);
  const draft = files.length > 0 || updates.length > 0 || checks.length > 0 || editing; const disabled = locked || busy || uncertain;
  useEffect(() => { onDirty(draft || busy || uncertain); }, [draft, busy, uncertain]);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; generation.current++; }; }, []);
  async function run(payload: unknown, clear = false) {
    const token = ++generation.current; setBusy(true); setError(''); setStatus('正在读取或保存持久变更集…'); let definite = false;
    try {
      const scope = storageViewSchema.parse(await storage()).scope;
      const command = commandSchema.parse({ protocolVersion: { major: 1, minor: 0 }, name: 'changes.execute', commandId: createStableId(), correlation: { requestId: createStableId() }, ...scope, issuedAt: new Date().toISOString(), payload });
      const result = commandResultSchema.parse(await execute(command));
      if (result.commandId !== command.commandId || result.correlation.requestId !== command.correlation.requestId) throw new Error('响应不匹配；先核对持久日志');
      if (!mounted.current || token !== generation.current) return;
      definite = true; if (!result.ok) throw new Error(result.error.code + '：' + result.error.message + (result.error.issues?.map(issue => ' · ' + issue.path + '：' + issue.message).join('') ?? ''));
      const next = viewSchema.parse(result.value); if (JSON.stringify(scope) !== JSON.stringify(next.scope)) { definite = false; throw new Error('响应范围不匹配；保留草稿'); }
      setView(next); setSelected(next.selected); setAutomatic(next.automatic); setStatus(next.message); setUncertain(false);
      if (next.file) { setPath(next.file.path); setFileBody(next.file.content); setEditing(false); }
      if (clear) { setFiles([]); setUpdates([]); setChecks([]); setEditing(false); }
      await changed();
    } catch (error) { if (mounted.current && token === generation.current) { setError(String(error)); setStatus('操作失败；草稿、快照与已保存历史保留'); if (!definite) setUncertain(true); } }
    finally { if (mounted.current && token === generation.current) setBusy(false); }
  }
  const objectKey = (e: { ref: { kind: string; stableId: string } }) => e.ref.kind + ':' + e.ref.stableId;
  const current = view?.current; const entity = view?.objects.find(e => objectKey(e) === target);
  function selectObject(id: string) { const e = view?.objects.find(e => objectKey(e) === id); setTarget(id); setObjectName(e?.name ?? ''); setBody(e && 'body' in e ? e.body : e && 'description' in e ? e.description : e && 'route' in e ? e.route : e && 'displayText' in e ? e.displayText ?? '' : ''); setEditing(false); }
  function addObject() {
    if (!entity) return;
    const content = 'body' in entity ? { body } : 'description' in entity ? { description: body } : 'route' in entity ? { route: body } : entity.ref.kind === 'element' ? { displayText: body } : {};
    const next = entitySchema.parse({ ...entity, ...content, name: objectName, ref: { ...entity.ref, version: entity.ref.version + 1 } });
    setUpdates(previous => [...previous.filter(u => objectKey(u.entity) !== objectKey(entity)), { entity: next, expectedVersion: entity.ref.version }]); setEditing(false);
  }
  const canApply = !disabled && current && view?.phase === 'draft';
  return <section className="panel change-panel" aria-label="变更集中心"><h2>变更集中心</h2><p>审核源码与资料差异，逐项应用并保留一次撤销。外部服务操作只记录影响及恢复说明。</p>
    <div className="storage-actions"><button disabled={locked || busy} onClick={() => void run({ action: 'list' })}>读取变更集</button><button disabled={locked || busy || !current} onClick={() => void run({ action: 'read', id: current!.ref.stableId })}>核对持久结果</button></div>
    <p role="status">{status}</p>{error && <ErrorNotice next="先核对持久结果；文件或资料变化时保留用户修改，重新生成草案。中断操作使用恢复，不能盲重试。">{error}</ErrorNotice>}
    {locked && <p>其他资料有未保存编辑，请先保存再操作变更集。</p>}
    {busy && current && <button onClick={() => { void storage().then(storageViewSchema.parse).then(scopeView => execute({ protocolVersion: { major: 1, minor: 0 }, name: 'changes.execute', commandId: createStableId(), correlation: { requestId: createStableId() }, ...scopeView.scope, issuedAt: new Date().toISOString(), payload: { action: 'cancel', id: current.ref.stableId } })).catch(e => setError(String(e))); }}>取消应用</button>}
    <ul>{view?.catalog.map(c => <li key={c.ref.stableId}><button className="secondary" disabled={locked || busy} onClick={() => void run({ action: 'read', id: c.ref.stableId })}>{c.name} · {c.status} · v{c.ref.version}</button></li>)}</ul>
    <details open={!current}><summary>准备局部修改</summary><label>变更名称<input aria-label="变更名称" value={name} disabled={disabled} onChange={e => setName(e.target.value)} /></label>
      <div className="storage-actions"><label>源码相对路径<input aria-label="源码相对路径" value={path} disabled={disabled} onChange={e => { setPath(e.target.value); setEditing(true); }} /></label><button disabled={disabled || !path} onClick={() => void run({ action: 'read-file', path })}>读取文件基线</button></div>
      {view?.file && view.file.path === path && <><p>文件基线：{view.file.baseHash ?? '新建文件'}</p><label>文件修改内容<textarea aria-label="文件修改内容" value={fileBody} disabled={disabled} onChange={e => { setFileBody(e.target.value); setEditing(true); }} /></label>
        <button disabled={disabled} onClick={() => { const f = view.file!; setFiles(previous => [...previous.filter(p => p.path !== f.path), { path: f.path, operation: f.baseHash ? 'update' : 'create', content: fileBody, ...(f.baseHash ? { baseHash: f.baseHash } : {}) }]); setEditing(false); }}>加入文件修改</button>
        <button className="secondary" disabled={disabled || !view.file.baseHash} onClick={() => { const f = view.file!; setFiles(previous => [...previous.filter(p => p.path !== f.path), { path: f.path, operation: 'delete', baseHash: f.baseHash! }]); setEditing(false); }}>加入文件删除</button></>}
      <label>修改资料<select aria-label="修改资料" value={target} disabled={disabled} onChange={e => selectObject(e.target.value)}><option value="">选择当前项目对象</option>{view?.objects.map(e => <option key={objectKey(e)} value={objectKey(e)}>{e.name} · {e.ref.kind} · v{e.ref.version}</option>)}</select></label>
      {entity && <><label>资料名称<input aria-label="资料名称" value={objectName} disabled={disabled} onChange={e => { setObjectName(e.target.value); setEditing(true); }} /></label><label>资料修改内容<textarea aria-label="资料修改内容" value={body} disabled={disabled} onChange={e => { setBody(e.target.value); setEditing(true); }} /></label><button disabled={disabled || !objectName.trim()} onClick={addObject}>加入资料修改</button></>}
      <ul aria-label="待审核修改">{files.map(f => <li key={f.path}>{f.operation} · {f.path}<button disabled={disabled} onClick={() => setFiles(files.filter(p => p !== f))}>移除文件修改</button></li>)}{updates.map(u => <li key={objectKey(u.entity)}>{u.entity.name}<button disabled={disabled} onClick={() => setUpdates(updates.filter(p => p !== u))}>移除资料修改</button></li>)}</ul>
      <details><summary>应用前的项目验证命令</summary><p>在已绑定目录执行。应用按钮同时授权这里显示的精确参数；进程权限沿用项目执行策略，构建产物与外部副作用需另行核对。</p><label>验证工具<input aria-label="验证工具" value={checkTool} disabled={disabled} onChange={e => setCheckTool(e.target.value)} /></label><label>验证参数（每行一个）<textarea aria-label="验证参数" value={checkArgs} disabled={disabled} onChange={e => setCheckArgs(e.target.value)} /></label><button disabled={disabled || !checkTool.trim() || !checkArgs.trim() || checks.length >= 10} onClick={() => setChecks([...checks, { name: '项目检查 ' + (checks.length + 1), tool: checkTool.trim(), argv: checkArgs.split('\n'), timeoutMs: 120000 }])}>加入验证命令</button><ul>{checks.map((c, i) => <li key={i}>{c.tool} {JSON.stringify(c.argv)}<button disabled={disabled} onClick={() => setChecks(checks.filter((_, index) => index !== i))}>移除验证命令</button></li>)}</ul></details>
      <button disabled={disabled || !name.trim() || !files.length && !updates.length} onClick={() => void run({ action: 'plan', proposal: proposalSchema.parse({ schemaVersion: 1, name, files, updates, checks, dependencies: [], validations: [], externalEffects: [] }) }, true)}>生成差异预览</button><button className="secondary" disabled={busy} onClick={() => { setFiles([]); setUpdates([]); setChecks([]); setEditing(false); setUncertain(false); setTarget(''); }}>放弃未保存草稿</button>
    </details>
    {current && <><h3>审核 {current.name}</h3><p>状态：{current.status} · {view.phase} · 基线 {current.baseRevision} · 快照 {view.snapshot ?? '应用时保存'}</p>
      <p>选择范围变化或未执行测试会保留待验证状态；项目控制台可运行实际测试与构建。</p>
      <ul aria-label="验证记录">{current.validations.map((v, i) => <li key={i}>{v.name} · {v.result} · {v.reason ?? v.evidence}</li>)}</ul>
      {view.checks.length > 0 && <div aria-label="审核验证命令"><p>本次应用将运行（每个命令超时按毫秒记录）：</p>{view.checks.map((c, i) => <pre key={i}>{c.tool} {JSON.stringify(c.argv)} · {c.timeoutMs} ms</pre>)}</div>}
      {view.items.map(item => <details key={item.id} open><summary><label><input aria-label={'接受 ' + item.label} type="checkbox" disabled={!canApply} checked={selected.includes(item.id)} onChange={e => setSelected(e.target.checked ? [...selected, item.id] : selected.filter(id => id !== item.id))} />{item.label}</label></summary><div className="change-diff"><div><strong>修改前</strong><pre>{item.before || '（不存在）'}</pre></div><div><strong>修改后</strong><pre>{item.after || '（删除）'}</pre></div></div></details>)}
      <details><summary>条目依赖与外部影响</summary>{view.dependencies.map((d, i) => <p key={i}>{d.item} → {d.requires.join(', ')}</p>)}{current.externalEffects.map(e => <p key={e.id}>{e.description} · {e.state} · {e.recovery}</p>)}{!current.externalEffects.length && <p>没有声明外部副作用。</p>}</details>
      <label><input type="checkbox" disabled={!canApply} checked={automatic} onChange={e => setAutomatic(e.target.checked)} />使用自动应用策略（须完整选择、验证通过，无删除/外部影响）</label>
      <div className="storage-actions"><button disabled={!canApply || !selected.length || draft} onClick={() => void run({ action: 'apply', id: current.ref.stableId, selected, automatic })}>应用所选修改</button><button disabled={disabled || view.phase !== 'applied' || draft} onClick={() => void run({ action: 'undo', id: current.ref.stableId })}>撤销本次变更</button><button disabled={locked || busy || !['applying', 'undoing', 'blocked'].includes(view.phase)} onClick={() => void run({ action: 'recover', id: current.ref.stableId })}>恢复中断变更</button></div>
      <ol aria-label="恢复日志">{current.recoveryLog.map(l => <li key={l.sequence}>{l.sequence} · {l.action} · {l.result} · {l.timestamp}</li>)}</ol>
    </>}
  </section>;
}
