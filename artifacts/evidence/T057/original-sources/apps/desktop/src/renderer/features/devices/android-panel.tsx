import type { Inspection } from '../inspector/annotation-panel.js';
import { useEffect, useRef, useState } from 'react';
import { commandSchema, commandResultSchema, type Command } from '@everyonecode/contracts';
import { createStableId } from '@everyonecode/domain';
import { storageViewSchema } from '@everyonecode/storage/protocol';
import { viewSchema, type AndroidView } from '@everyonecode/mobile-runtime/protocol';
export function AndroidPanel({ onInspect, storage, execute, locked, active }: { onInspect?: (inspection: Inspection) => void; storage: () => Promise<unknown>; execute: (command: Command) => Promise<unknown>; locked: boolean; active: boolean }) {
  const [view, setView] = useState<AndroidView>(); const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const [appPath, setAppPath] = useState('.'); const [device, setDevice] = useState(''); const [avd, setAvd] = useState(''); const [jobId, setJobId] = useState(''); const [pageId, setPageId] = useState('');
  const [dataSource, setDataSource] = useState<'unknown' | 'real' | 'mock' | 'mixed'>('unknown'); const [sourceReason, setSourceReason] = useState('');
  const sourceNames = { unknown: '未知', real: '真实', mock: '模拟', mixed: '混合' };
  const generation = useRef(0); const mounted = useRef(true); const scopeRef = useRef('');
  async function request(payload: unknown) {
    const scope = storageViewSchema.parse(await storage()).scope; const key = JSON.stringify(scope);
    if (scopeRef.current && scopeRef.current !== key) { setView(undefined); setJobId(''); setPageId(''); }
    scopeRef.current = key;
    const command = commandSchema.parse({ protocolVersion: { major: 1, minor: 0 }, name: 'android.execute', commandId: createStableId(), correlation: { requestId: createStableId() }, ...scope, issuedAt: new Date().toISOString(), payload });
    const result = commandResultSchema.parse(await execute(command));
    if (result.commandId !== command.commandId || result.correlation.requestId !== command.correlation.requestId) throw new Error('Android 响应不匹配；重新读取');
    if (!result.ok) throw new Error(result.error.issues?.[0]?.message ?? result.error.message);
    const next = viewSchema.parse(result.value); if (JSON.stringify(next.scope) !== key || scopeRef.current !== key) throw new Error('项目范围变化；重新扫描设备'); return next;
  }
  async function act(payload: unknown) {
    const current = ++generation.current; setBusy(true); setError('');
    try { const next = await request(payload); if (mounted.current && current === generation.current) { setView(next); if (next.plan) setJobId(next.plan.spec.jobId); } }
    catch (error) { if (mounted.current && current === generation.current) setError(String(error)); }
    finally { if (mounted.current && current === generation.current) setBusy(false); }
  }
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; generation.current++; }; }, []);
  useEffect(() => { setDataSource(view?.dataSourceDeclaration?.dataSource ?? 'unknown'); setSourceReason(view?.dataSourceDeclaration?.reason ?? ''); }, [view?.job?.spec.jobId, view?.dataSourceDeclaration?.declaredAt]);
  useEffect(() => {
    if (!active || busy || !jobId || view?.job?.state !== 'running') return;
    const current = generation.current; let disposed = false;
    const timer = setTimeout(() => { void request({ action: 'read', jobId }).then(next => { if (!disposed && current === generation.current) setView(next); }).catch(error => { if (!disposed && current === generation.current) setError(String(error)); }); }, 1500);
    return () => { disposed = true; clearTimeout(timer); };
  }, [active, busy, jobId, view]);
  const inspect = (mode: 'run' | 'select', runtimeId?: string) => act({ action: 'inspect', jobId, mode, ...(runtimeId ? { runtimeId } : {}), ...(pageId ? { pageId } : {}) });
  const prepare = (kind: string) => act({ action: 'prepare', kind, appPath, ...(device ? { device } : {}), ...(avd ? { avd } : {}) });
  return <section className="panel preview-tools" aria-label="Android 设备与元素调试"><h2>Android 设备与元素调试</h2>
    <p>连接真机或启动实际 AVD，审核命令后构建并安装 Flutter 调试应用。生成项目和普通源码导入项目使用同一入口。</p>
    <button disabled={locked || busy} onClick={() => void act({ action: 'discover' })}>扫描 Android SDK 与设备</button>
    <p role="status">{busy ? '正在检查 Android 状态…' : view?.message ?? '尚未扫描设备。缺少 SDK、JDK 或设备时会显示实际原因。'}</p>
    {view && <><pre aria-label="Android 环境诊断">{JSON.stringify(view.environment, null, 2)}</pre><div className="preview-controls">
      <label>Flutter 子应用目录<input aria-label="Flutter 子应用目录" value={appPath} onChange={e => setAppPath(e.target.value)} /></label>
      <label>Android 设备<select aria-label="Android 设备" value={device} onChange={e => setDevice(e.target.value)}><option value="">选择就绪设备</option>{view.environment.devices.map(item => <option key={item.serial} value={item.serial} disabled={item.state !== 'device'}>{item.serial} {item.model} ({item.state})</option>)}</select></label>
      <label>Android AVD<select aria-label="Android AVD" value={avd} onChange={e => setAvd(e.target.value)}><option value="">选择模拟器</option>{view.environment.avds.map(item => <option key={item}>{item}</option>)}</select></label>
      <button disabled={locked || busy || !avd} onClick={() => void prepare('launch-emulator')}>检查模拟器启动命令</button>
      <button disabled={locked || busy || !device} onClick={() => void prepare('run')}>检查 Android 运行命令</button>
      <button disabled={locked || busy} onClick={() => void prepare('build-debug')}>检查调试 APK 构建</button>
      <button disabled={locked || busy} onClick={() => void prepare('build-release')}>检查发布 APK 构建</button>
    </div></>}
    {view?.plan && <div><h3>待审核的实际命令</h3><p>已保存目标：{view.operation?.appPath} · {view.operation?.device ?? view.operation?.avd ?? 'APK 构建'} · {view.operation?.kind}</p><pre aria-label="已保存的 Android 工具参数">{JSON.stringify(view.operation?.argv, null, 2)}</pre><details><summary>执行器与完整授权计划</summary><pre>{JSON.stringify(view.plan.commands, null, 2)}</pre></details><p>授权将执行上述已保存目标的项目构建逻辑、使用 Android SDK/JDK、安装应用或启动模拟器；上限一小时。依赖和 SDK 许可证先在项目控制台/SDK 管理器处理。发布构建使用原入口，签名身份须单独核对。</p><button disabled={locked || busy} onClick={() => void act({ action: 'authorize', jobId })}>授权执行 Android 命令</button></div>}
    <div className="preview-controls"><label>Android 历史任务<select aria-label="Android 历史任务" value={jobId} onChange={e => { setJobId(e.target.value); if (e.target.value) void act({ action: 'read', jobId: e.target.value }); }}><option value="">选择保存的任务</option>{view?.plan && <option value={view.plan.spec.jobId}>{view.plan.spec.jobId} 待审核</option>}{view?.sessions.map(session => <option key={session.jobId} value={session.jobId}>{session.kind} {session.jobId}</option>)}</select></label>
      <button disabled={busy} onClick={() => void act({ action: 'read', ...(jobId ? { jobId } : {}) })}>读取 Android 状态与日志</button><button disabled={!view?.job || busy} onClick={() => void act({ action: 'stop', jobId })}>停止 Android 任务</button></div>
    {view?.job && <p>任务 {view.job.spec.jobId} · {view.job.state} · {view.job.steps.map(step => step.exitCode === undefined ? '退出码未知' : `退出码 ${step.exitCode}`).join('，')} · {view.job.recovery}</p>}
    {error && <div role="alert"><strong>{error}</strong><p>核对 SDK/JDK、设备授权、项目依赖及日志后重新扫描和检查命令。断连不自动重试安装/业务请求；已发出的远程结果需要核对。</p></div>}
    <div className="preview-controls"><label>Android 检查页面<select aria-label="Android 检查页面" value={pageId} onChange={e => setPageId(e.target.value)}><option value="">尚未关联页面</option>{view?.pages.map(page => <option key={page.id} value={page.id}>{page.name}</option>)}</select></label>
      <button disabled={busy || !view?.job || view.job.state !== 'running'} onClick={() => void inspect('select')}>选择模式 / 读取设备元素</button><button disabled={busy || !view?.job || view.job.state !== 'running'} onClick={() => void inspect('run')}>恢复真实交互 / 读取请求</button></div>
    <p>调试连接：{view?.connection ?? 'idle'} · 模式：{view?.mode ?? 'run'}。选择模式在设备上拦截业务点击；在设备上点选后再次读取，或在 Widget 树中选择。</p>
    {view?.truncated && <p role="alert">Widget 清单被截断；不能据此判定未列出的对象不存在。</p>}
    <div className="preview-inspection"><div role="tree" aria-label="Android 实际 Widget 树">{view?.nodes.map(node => <button key={node.runtimeId} role="treeitem" aria-selected={view.selected === node.runtimeId} style={{ marginLeft: node.parent ? 12 : 0 }} disabled={busy} onClick={() => void inspect(view.mode, node.runtimeId)}>{node.label} · {node.runtimeId}</button>)}</div>
      <div><h3>Dart 定义</h3><p>{view?.source ? `${view.source.path}:${view.source.displayLine} · ${view.source.confidence} · ${view.source.revision}` : '选择设备元素后定位受支持的 Dart 创建表达式。框架/依赖和旧源码不会被误报精确映射。'}</p><pre>{view?.excerpt}</pre><p>{view?.selection?.reason ?? (view?.selection?.stableId ? `对象 ${view.selection.stableId}` : '页面或稳定身份尚未关联，保留临时运行实例。')}</p></div></div>
    <button disabled={!view?.selection && (!view?.selected || !view.scope.projectId)} onClick={() => { if (!view?.scope.projectId) return; const s = view.selection, runtimeId = s?.runtimeId ?? view.selected; if (!runtimeId) return; const stableId = s?.confidence === 'exact' ? s.stableId : undefined, selected = view.nodes.find(n => n.runtimeId === runtimeId); const rows = stableId ? view.nodes.filter(n => n.label.startsWith('EcNode') && n.label.includes(stableId)) : selected ? [selected] : []; onInspect?.({ ...(s ? { selection: s } : { runtime: { identityId: view.scope.identityId, projectId: view.scope.projectId, target: 'android', runtimeId, instanceId: jobId + ':' + runtimeId, sources: view.source ? [view.source] : [] } }), runtimeInstances: rows.map(n => ({ runtimeId: n.runtimeId, label: n.label })), truncated: view.truncated }); }}>查看所选对象备注与关联</button>
    <details><summary>Android 持久进程日志与异常</summary><pre aria-label="Android 进程日志">{view?.job?.error?.message}{view?.events.map(event => JSON.stringify(event)).join('\n')}</pre></details>
    <div className="preview-controls"><label>本次运行数据来源声明<select aria-label="Android 数据来源声明" value={dataSource} onChange={event => setDataSource(event.target.value as typeof dataSource)}><option value="unknown">未知</option><option value="real">真实</option><option value="mock">模拟</option><option value="mixed">混合</option></select></label><label>来源确认依据<input aria-label="Android 来源确认依据" maxLength={500} value={sourceReason} onChange={event => setSourceReason(event.target.value)} /></label><button disabled={locked || busy || view?.operation?.kind !== 'run' || view?.job?.state !== 'running' || dataSource !== 'unknown' && !sourceReason.trim()} onClick={() => void act({ action: 'declare-data-source', jobId, dataSource, reason: sourceReason })}>保存本次运行来源声明</button></div>
    <p>{view?.dataSourceDeclaration ? `已保存来源声明：${sourceNames[view.dataSourceDeclaration.dataSource]} · ${view.dataSourceDeclaration.declaredAt} · ${view.dataSourceDeclaration.reason || '未提供来源依据'}` : '来源尚未声明，业务数据来源为未知。'} 声明由当前身份确认，实际内容需与后端核对；只影响之后首次读取的请求和日志，保留历史来源记录。</p>
    <details open><summary>Dart IO 实际请求与业务来源</summary><p>关联最近明确选择的页面和元素检查范围；实例标识可能已随 Inspector 对象组释放，不能作为当前对象句柄，也不表示后端因果关系。</p><pre aria-label="Android 请求日志">{view?.traces.map(trace => `${trace.timestamp} ${trace.kind} ${trace.message} · 来源 ${sourceNames[trace.dataSource]}${trace.sourceEvidence ? `（用户声明：${trace.sourceReason || '未知依据'}）` : '（未声明/未核验）'} · 页面 ${trace.pageId ?? '未关联'} · 最近检查元素 ${trace.elementId ?? '尚无稳定身份'} · 检查实例 ${trace.runtimeId ?? '未关联'}`).join('\n')}</pre></details>
    {view?.artifact && <div><h3>已验证构建结果</h3><pre>{JSON.stringify(view.artifact, null, 2)}</pre></div>}
    <details><summary>Android 支持边界</summary><ul>{view?.limits.map(limit => <li key={limit}>{limit}</li>)}</ul></details>
  </section>;
}
