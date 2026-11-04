import { APPLE_PAUSED_REASON, appleExecutionPaused } from '@everyonecode/engineering';
import type { Inspection } from '../inspector/annotation-panel.js';
import { useEffect, useRef, useState } from 'react';
import { commandSchema, commandResultSchema, type Command } from '@everyonecode/contracts';
import { createStableId } from '@everyonecode/domain';
import { storageViewSchema } from '@everyonecode/storage/protocol';
import { iosViewSchema, type IosView } from '@everyonecode/mobile-runtime/ios/protocol';
export function IosPanel({ onInspect, storage, execute, locked, active }: { onInspect?: (inspection: Inspection) => void; storage: () => Promise<unknown>; execute: (command: Command) => Promise<unknown>; locked: boolean; active: boolean }) {
  const [view, setView] = useState<IosView>(); const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const [projectDir, setProjectDir] = useState('.'); const [deviceId, setDeviceId] = useState(''); const [sessionId, setSessionId] = useState(''); const [pageId, setPageId] = useState(''); const [selected, setSelected] = useState(''); const [textValue, setTextValue] = useState(''); const [authorized, setAuthorized] = useState(false);
  const generation = useRef(0); const mounted = useRef(true); const scope = useRef('');
  async function act(payload: unknown) {
    const current = ++generation.current; setBusy(true); setError('');
    try {
      const state = storageViewSchema.parse(await storage()); const key = JSON.stringify(state.scope);
      if (scope.current && scope.current !== key) { setView(undefined); setSessionId(''); setSelected(''); setPageId(''); setTextValue(''); setAuthorized(false); if (!(payload && typeof payload === 'object' && 'action' in payload && ['read', 'discover'].includes(String(payload.action)))) throw new Error('项目/身份变化；重新读取 iOS 状态后操作'); }
      scope.current = key;
      const command = commandSchema.parse({ protocolVersion: { major: 1, minor: 0 }, name: 'ios.execute', commandId: createStableId(), correlation: { requestId: createStableId() }, ...state.scope, issuedAt: new Date().toISOString(), payload });
      const result = commandResultSchema.parse(await execute(command));
      if (result.commandId !== command.commandId || result.correlation.requestId !== command.correlation.requestId) throw new Error('iOS 响应关联不匹配；查询原会话');
      if (!result.ok) throw new Error(result.error.issues?.[0]?.message ?? result.error.message);
      const next = iosViewSchema.parse(result.value); const actual = storageViewSchema.parse(await storage()).scope;
      if (JSON.stringify(next.scope) !== key || JSON.stringify(actual) !== key) throw new Error('窗口范围变化；重新读取原项目会话');
      if (mounted.current && current === generation.current) { setView(next); if (next.status) setSessionId(next.status.sessionId); if (next.inspection?.selected) setSelected(next.inspection.selected); }
    } catch (error) { if (mounted.current && current === generation.current) { setError(String(error)); setView(undefined); } }
    finally { if (mounted.current && current === generation.current) { setBusy(false); setAuthorized(false); } }
  }
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; generation.current++; }; }, []);
  useEffect(() => { generation.current++; setView(undefined); setSelected(''); setTextValue(''); setAuthorized(false); setError(''); setBusy(false); }, [active]);
  const control = (operation: unknown) => act({ action: 'control', sessionId, operation });
  const running = view?.status?.state === 'running' || view?.status?.state === 'starting'; const mode = view?.inspection?.mode ?? 'run';
  const unknownInteraction = Boolean(view?.status?.interaction && view.status.interaction.state !== 'completed');
  if (appleExecutionPaused) return <section className="panel preview-tools" aria-label="iOS 功能暂停"><h2>iOS／Apple 暂停</h2><p>{APPLE_PAUSED_REASON}</p><button disabled={busy} onClick={() => void act({ action: 'read' })}>读取 iOS 持久历史</button>{error && <p role="alert">{error}</p>}<ul>{view?.history.map(item => <li key={item.sessionId}><button disabled={busy} onClick={() => void act({ action: 'read', sessionId: item.sessionId })}>{item.sessionId} · {item.state}</button></li>)}</ul>{view?.status && <pre>{JSON.stringify(view.status, null, 2)}</pre>}</section>;
  return <section className="panel preview-tools" aria-label="iOS 远程运行与元素调试"><h2>iOS 远程运行与元素调试</h2>
    <p>生成和普通导入的 Flutter 工程都在真实 macOS/Xcode Runner 运行。在“远程构建”保存认证配置；Token 只在后台内存。模拟器和签名真机分别验收。</p>
    <p role="status">{busy ? '正在读取/执行 iOS 操作…' : view?.message ?? '读取已保存的 iOS 会话，配置后扫描 Apple 设备。'}</p>
    {error && <div role="alert">{error}<p>先读取持久会话，再恢复原 Runner/项目/设备。运行、点击或请求的丢失响应结果未知，不自动重试；核对后端和设备后再决定。</p></div>}
    <button disabled={busy || locked} onClick={() => void act({ action: 'discover' })}>扫描 iOS 设备与模拟器</button><button disabled={busy} onClick={() => void act({ action: 'read' })}>读取 iOS 持久历史</button>
    {view?.environment && <pre aria-label="iOS 环境诊断">{JSON.stringify(view.environment, null, 2)}</pre>}
    <label>iOS 工程相对目录<input aria-label="iOS 工程相对目录" value={projectDir} onChange={e => { setProjectDir(e.target.value); setAuthorized(false); }} /></label>
    <label>iOS 目标设备<select aria-label="iOS 目标设备" value={deviceId} onChange={e => { setDeviceId(e.target.value); setAuthorized(false); }}><option value="">选择已配置设备或模拟器</option>{view?.environment?.devices.map(device => <option key={device.id} value={device.id}>{device.name} · {device.simulator ? '模拟器' : '签名真机'} · {device.state}</option>)}</select></label>
    <button disabled={!view?.selection && (!view?.inspection?.selected || !view.scope.projectId)} onClick={() => { if (!view?.scope.projectId) return; const s = view.selection, runtimeId = s?.runtimeId ?? view.inspection?.selected; if (!runtimeId) return; const nodes = view.inspection?.nodes ?? [], stableId = s?.confidence === 'exact' ? s.stableId : undefined, selected = nodes.find(n => n.runtimeId === runtimeId); const rows = stableId ? nodes.filter(n => n.label.startsWith('EcNode') && n.label.includes(stableId)) : selected ? [selected] : []; onInspect?.({ ...(s ? { selection: s } : { runtime: { identityId: view.scope.identityId, projectId: view.scope.projectId, target: 'ios', runtimeId, instanceId: sessionId + ':' + runtimeId, sources: view.source ? [view.source] : [] } }), runtimeInstances: rows.map(n => ({ runtimeId: n.runtimeId, label: n.label })), truncated: view.inspection?.truncated ?? false }); }}>查看所选对象备注与关联</button>
    <details><summary>运行目标和执行影响</summary><p>目录 {projectDir}；设备 {deviceId || '未选择'}；flutter run --debug --machine --track-widget-creation。上传项目快照，在 Runner 隔离目录创建 debug 入口、解析依赖、构建/安装/启动应用；模拟器可启动，真机须信任/Developer Mode/有效签名。上限一小时，可停止。应用访问其真实配置的业务后端。</p></details>
    <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}><input style={{ width: 'auto' }} type="checkbox" aria-label="授权本次 iOS 运行" checked={authorized} onChange={e => setAuthorized(e.target.checked)} />授权以上目标的快照上传、debug 构建/安装/运行</label>
    <button disabled={locked || busy || !view?.configured || !deviceId || !authorized || view.history.some(item => !['failed', 'stopped'].includes(item.state))} onClick={() => void act({ action: 'start', projectDir, deviceId, authorized: true })}>启动 iOS debug 会话</button>
    <label>iOS 原会话 ID<input aria-label="iOS 原会话 ID" value={sessionId} onChange={e => { setSessionId(e.target.value); setView(undefined); setSelected(''); }} /></label><button disabled={busy || !sessionId} onClick={() => void act({ action: 'read', sessionId })}>按原 ID 查询与恢复 iOS</button>
    <ul aria-label="iOS 持久会话历史">{view?.history.map(item => <li key={item.sessionId}><button disabled={busy} onClick={() => { setSessionId(item.sessionId); setSelected(''); void act({ action: 'read', sessionId: item.sessionId }); }}>{item.sessionId} · {item.state}</button></li>)}</ul>
    {view?.status && <div aria-label="iOS 运行状态"><p>{view.status.sessionId} · {view.status.state} · 调试连接 {view.status.connection} · {view.status.simulator ? 'iOS 模拟器' : '目标类型以 Runner 探测为准/签名真机'} · {view.status.message}</p><p>更新 {view.status.updatedAt} · 退出码 {view.status.exitCode ?? '未知/尚未退出'} · 快照 {view.status.snapshotHash}</p><pre aria-label="iOS 持久运行日志">{view.status.log}</pre></div>}
    {view?.status?.interaction && <p role={unknownInteraction ? 'alert' : undefined}>业务操作 {view.status.interaction.operationId} · {view.status.interaction.kind} · {view.status.interaction.state}。{unknownInteraction ? '先核对设备和真实后端；原会话禁止继续业务操作，停止后再显式运行。' : '只代表调试调用已返回，业务结果仍需核对后端。'}</p>}
    <button disabled={locked || busy || !running} onClick={() => void control({ action: 'stop' })}>停止原 iOS 会话</button><button disabled={busy || !running} onClick={() => void control({ action: 'frame' })}>刷新真实 iOS 画面</button><button disabled={busy || !running} onClick={() => void control({ action: 'inspect', mode: 'select' })}>iOS 选择模式与 Widget 树</button><button disabled={busy || !running} onClick={() => void control({ action: 'inspect', mode: 'run' })}>iOS 交互模式与请求</button>
    {view?.frame && <figure><img alt="远程 iOS 实际运行画面" src={'data:image/png;base64,' + view.frame.png} style={{ maxWidth: 400, maxHeight: 650 }} /><figcaption>{view.frame.capturedAt} · {view.frame.source === 'simctl' ? '真实模拟器原生画面' : '真实 Flutter 应用渲染树；不含原生覆盖层'}（手动刷新）</figcaption></figure>}
    <p>当前模式 {mode}。选择 Widget 用于检查；切回交互模式后再明确点击或输入。选择本身不发送业务请求。</p>
    <div role="tree" aria-label="iOS 实际 Widget 树">{view?.inspection?.nodes.map(node => <button key={node.runtimeId} role="treeitem" aria-selected={selected === node.runtimeId} disabled={busy || !running} onClick={() => { setSelected(node.runtimeId); void control({ action: 'inspect', mode, runtimeId: node.runtimeId }); }}>{node.label} · {node.runtimeId}</button>)}</div>
    {view?.inspection?.truncated && <p role="alert">Widget 树已截断，未列出对象的状态未知。</p>}
    <label>iOS 检查页面<select aria-label="iOS 检查页面" value={pageId} onChange={e => setPageId(e.target.value)}><option value="">保留临时运行实例</option>{view?.pages.map(page => <option key={page.id} value={page.id}>{page.name}</option>)}</select></label><button disabled={busy || !selected || !running} onClick={() => void act({ action: 'locate', sessionId, runtimeId: selected, ...(pageId ? { pageId } : {}) })}>定位所选 iOS Dart 定义</button>
    <p aria-label="iOS Dart 定义">{view?.source ? `${view.source.path}:${view.source.displayLine} · ${view.source.confidence} · ${view.source.reason ?? view.source.revision}` : '没有已验证的源码位置'}</p><pre>{view?.excerpt}</pre><p>{view?.selection?.reason ?? view?.selection?.stableId ?? '尚无已验证的稳定页面/元素关联'}</p>
    <button disabled={locked || busy || !selected || !running || unknownInteraction || mode !== 'run'} onClick={() => void control({ action: 'tap', runtimeId: selected })}>点击所选 iOS 元素（真实业务）</button><label>iOS 非敏感表单输入<input aria-label="iOS 非敏感表单输入" maxLength={4000} value={textValue} onChange={e => setTextValue(e.target.value)} /></label><button disabled={locked || busy || !selected || !running || unknownInteraction || mode !== 'run'} onClick={() => { void control({ action: 'text', runtimeId: selected, value: textValue }); setTextValue(''); }}>输入所选 iOS 文本框</button>
    <pre aria-label="iOS Dart IO 请求">{view?.inspection?.traces.map(trace => `${trace.timestamp} ${trace.message} · 来源 未核验 · 实例 ${trace.runtimeId ?? '未关联'}`).join('\n')}</pre>
    <p>构建与下载入口：“远程构建” → flutter-ios（模拟器 debug .app.zip，仅模拟器）或 flutter-ios-release（签名 .ipa，仅配置真机/分发目标）。release 使用原 main.dart，不含 debug 桥；缺签名显示实际失败。</p>
    <details><summary>iOS 支持与恢复边界</summary><ul>{view?.limits.map(item => <li key={item}>{item}</li>)}</ul></details>
  </section>;
}
