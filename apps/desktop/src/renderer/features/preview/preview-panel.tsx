import type { Inspection } from '../inspector/annotation-panel.js';
import { useEffect, useRef, useState } from 'react';
import { commandSchema, commandResultSchema, type Command } from '@everyonecode/contracts';
import { createStableId } from '@everyonecode/domain';
import { storageViewSchema } from '@everyonecode/storage/protocol';
import { viewSchema, type PreviewView } from '@everyonecode/preview-web/protocol';
export function PreviewPanel({ onInspect, execute, storage, address, active, locked, onDirty }: { execute: (command: Command) => Promise<unknown>; onInspect?: (inspection: Inspection) => void; storage: () => Promise<unknown>; address: string; active: boolean; locked: boolean; onDirty: (value: boolean) => void }) {
  const [view, setView] = useState<PreviewView>(); const [appPath, setAppPath] = useState('.'); const [port, setPort] = useState(5173); const [body, setBody] = useState(''); const [error, setError] = useState(''); const [busy, setBusy] = useState(false); const [poll, setPoll] = useState(false); const [runtime, setRuntime] = useState<PreviewView['runtime']>(); const [jobId, setJobId] = useState('');
  const revision = useRef(0); const target = useRef(''); const mounted = useRef(true);
  const [backendOrigins, setBackendOrigins] = useState('');
  async function request(payload: unknown) {
    const scope = storageViewSchema.parse(await storage()).scope;
    const command = commandSchema.parse({ protocolVersion: { major: 1, minor: 0 }, name: 'preview.execute', commandId: createStableId(), correlation: { requestId: createStableId() }, ...scope, issuedAt: new Date().toISOString(), payload });
    const result = commandResultSchema.parse(await execute(command)); if (result.commandId !== command.commandId || result.correlation.requestId !== command.correlation.requestId) throw new Error('预览响应不匹配；读取持久备注再操作'); if (!result.ok) throw new Error(result.error.issues?.[0]?.message ?? result.error.message);
    const next = viewSchema.parse(result.value); if (JSON.stringify(next.scope) !== JSON.stringify(scope)) throw new Error('预览范围变化；重新读取'); return next;
  }
  function accept(next: PreviewView) { if (!next.snapshot && next.runtime) setView(current => current?.snapshot ? current : next); else setView(next); if (next.runtime) setRuntime(next.runtime); if (next.jobId) setJobId(next.jobId); }
  async function act(payload: unknown, connected = false) { const current = ++revision.current; setBusy(true); setError(''); try { const next = await request(payload); if (mounted.current && current === revision.current) { accept(next); if (connected) setPoll(true); } return next; } catch (error) { if (mounted.current && current === revision.current) { setError(String(error)); setPoll(false); } } finally { if (mounted.current && current === revision.current) setBusy(false); } }
  useEffect(() => { onDirty(Boolean(body.trim()) || Boolean(runtime?.plan)); }, [body, runtime?.plan]);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; revision.current++; onDirty(false); }; }, []);
  useEffect(() => {
    if (!active || !poll || busy) return;
    let stopped = false; let timer: ReturnType<typeof setTimeout>; const current = revision.current;
    const read = async () => { try { const next = await request({ action: 'read' }); if (!stopped && current === revision.current) accept(next); if (jobId) { const running = await request({ action: 'run-status', jobId }); if (!stopped && current === revision.current && running.runtime) setRuntime(running.runtime); } } catch (error) { if (!stopped && current === revision.current) { setError(String(error)); setPoll(false); } } finally { if (!stopped) timer = setTimeout(() => void read(), 750); } };
    timer = setTimeout(() => void read(), 300); return () => { stopped = true; clearTimeout(timer); };
  }, [active, poll, busy, jobId]);
  const selected = view?.snapshot?.nodes.find(node => node.runtimeId === view.snapshot?.selected); const job = runtime?.jobs.find(job => job.spec.jobId === jobId);
  const choose = (runtimeId: string) => { if (body.trim() && target.current !== runtimeId) { setError('备注草稿仍关联原目标；先保存或清空草稿再选择'); return; } target.current = runtimeId; void act({ action: 'choose', runtimeId }, true); };
  return <section className="preview-tools panel" aria-label="Web 元素与源码检查"><h2>Web 元素与源码检查</h2>
    <p>先检查并授权启动真实项目；已有服务可直接连接。子应用目录来自导入报告，根目录填“.”。</p>
    <div className="preview-controls"><label>React 子应用目录<input aria-label="React 子应用目录" value={appPath} onChange={e => setAppPath(e.target.value)} /></label><label>开发服务端口<input aria-label="开发服务端口" type="number" min="1024" max="65535" value={port} onChange={e => setPort(Number(e.target.value))} /></label>
      <button disabled={locked || busy} onClick={() => void act({ action: 'prepare-run', appPath, port })}>检查 Web 启动命令</button>
      <label>允许的后端地址（每行一个）<textarea aria-label="允许的后端地址" value={backendOrigins} onChange={e => setBackendOrigins(e.target.value)} placeholder="http://127.0.0.1:43138" /></label>
      <p>仅对填写的来源开放 API 请求，最多四个；留空时仅连接当前前端服务。修改后重新连接生效。</p>
      <button disabled={locked || busy || !address} onClick={() => void act({ action: 'connect', appPath, url: address, backendOrigins: backendOrigins.split(/\r?\n/).map(v => v.trim()).filter(Boolean) }, true)}>连接 React 开发映射</button>
      <button disabled={busy} onClick={() => void act({ action: 'read' }, Boolean(view?.snapshot))}>读取元素与已保存备注</button>
    </div>
    {runtime?.plan && <div><h3>待审核 Web 启动计划</h3><pre>{JSON.stringify(runtime.plan.commands, null, 2)}</pre><p>授权会实际加载 Vite 配置和项目代码，运行上限 1 小时。缺依赖先在项目控制台审核安装；没有自动安装或执行清单脚本。</p><button disabled={locked || busy} onClick={async () => { const next = await act({ action: 'authorize-run', jobId }); if (next) setRuntime(next.runtime); }}>授权启动 Web 服务</button><button className="secondary" onClick={() => setRuntime(undefined)}>放弃启动计划</button></div>}
    {jobId && <div><p>实际启动任务：{job?.state ?? '待核对'} {job?.steps.map(step => step.exitCode === undefined ? '退出码未知' : '退出码 ' + step.exitCode).join(' · ')}</p><button onClick={() => void act({ action: 'run-status', jobId })}>读取 Web 运行日志</button><button className="secondary" onClick={() => void act({ action: 'stop-run', jobId })}>停止 Web 服务</button><details><summary>持久进程日志与失败原因</summary><pre>{job?.error?.message}{runtime?.events.map(event => JSON.stringify(event)).join('\n')}</pre></details></div>}
    <div className="preview-controls"><label>预览模式<select aria-label="预览模式" value={view?.mode ?? 'run'} disabled={!view?.snapshot || busy} onChange={e => void act({ action: 'mode', mode: e.target.value }, true)}><option value="design">设计检查（只读）</option><option value="select">元素选择（拦截业务输入）</option><option value="run">运行交互（真实业务）</option></select></label>
      <button disabled={!view?.snapshot || busy || Boolean(body)} onClick={() => void act({ action: 'reload' }, true)}>刷新并重新绑定</button></div>
    {error && <div role="alert"><strong>{error}</strong><p>保留备注草稿，核对服务端口、依赖与持久任务；导航完成后读取，映射断连时关闭并重新连接。</p></div>}
    <p role="status">{view?.message ?? '尚未连接开发映射。普通隔离预览仍可运行；此处显示实际 DOM、定位、备注及日志。'}</p>
    <div className="preview-inspection"><div><h3>实际 DOM 层级</h3><p>路由：{view?.snapshot?.route ?? '未知'} · 实例：{selected?.runtimeId ?? '未选择'}</p>{view?.snapshot?.truncated && <p role="alert">当前视口 DOM 超过 300 项；清单已标明截断，不能据此判定备注目标已删除。</p>}
      <div className="preview-dom" role="tree" aria-label="实际 DOM 层级">{view?.snapshot?.nodes.map(node => <button key={node.runtimeId} role="treeitem" aria-selected={node.runtimeId === selected?.runtimeId} style={{ marginLeft: node.parent ? 12 : 0 }} onClick={() => choose(node.runtimeId)} title={node.runtimeId}>{node.tag} · {node.label.slice(0, 65)}{node.boundary && ' · 有区域限制'}</button>)}</div></div>
      <div><h3>组件与源码</h3>{view?.source ? <p className="preview-source">{view.component} · {view.source.path}:{view.source.displayLine}<br />对象 ID：{view.selection?.stableId}<br />源码 SHA256：{view.source.revision}</p> : <p>{view?.selection?.reason ?? '在真实预览或 DOM 层级选择元素'}。源码级操作不可用。</p>}
        <p>{selected?.boundary}</p><pre aria-label="定位源码片段">{view?.excerpt || '未取得可靠源码。不会按显示文字猜测修改位置。'}</pre><h3>声明事件</h3><pre>{view?.events.join('\n') || '无已验证 JSX 事件；不推断动态监听或后端处理函数'}</pre>
        <label>元素备注<textarea aria-label="元素备注" disabled={!selected && !body} value={body} onChange={e => { if (!body) target.current = selected?.runtimeId ?? ''; setBody(e.target.value); }} /></label><button disabled={locked || busy || !selected || !body.trim()} onClick={async () => { if (target.current !== selected?.runtimeId) { setError('目标已变化；保留草稿并重新选择原目标'); return; } const next = await act({ action: 'save-note', body }); if (next) setBody(''); }}>保存当前元素备注</button><button className="secondary" onClick={() => setBody('')}>清空备注草稿</button>
      </div></div>
    <h3>备注与待关联记录</h3><div aria-label="预览备注记录">{view?.notes.map(note => <article key={note.id}><strong>{note.state === 'associated' ? '已关联' : '待关联'} · v{note.version}</strong><p>{note.body}</p><small>{note.reason} · {note.route}</small>{note.state === 'pending' && <button disabled={!selected || busy} onClick={() => void act({ action: 'reassociate', noteId: note.id, expectedVersion: note.version })}>将此备注关联当前元素</button>}</article>)}</div>
    <button disabled={!view?.selection} onClick={() => { if (!view?.selection) return; const s = view.selection, stableId = s.confidence === 'exact' ? s.stableId : undefined; const selected = view.snapshot?.nodes.find(n => n.runtimeId === s.runtimeId); const rows = stableId ? (view.snapshot?.nodes ?? []).filter(n => n.marker === stableId + ':' + s.sources[0]?.revision) : selected ? [selected] : []; onInspect?.({ selection: s, runtimeInstances: rows.map(n => ({ runtimeId: n.runtimeId, label: n.label })), truncated: view.snapshot?.truncated ?? false }); }}>查看所选对象备注与关联</button>
    <details><summary>真实请求与控制台（最近 200 条）</summary><pre aria-label="预览请求与控制台日志">{view?.logs.map(log => `${log.timestamp} ${log.kind} ${log.message}${log.sourceId ? ' · 当前模板 ' + log.sourceId : ''} · 检查范围 ${log.operationId}`).join('\n')}</pre></details>
    <details><summary>区域支持与限制</summary><ul>{view?.limits.map(value => <li key={value}>{value}</li>)}</ul></details>
  </section>;
}
