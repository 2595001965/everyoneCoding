import { useEffect, useRef, useState } from 'react';
import { commandSchema, commandResultSchema, type Command } from '@everyonecode/contracts';
import { createStableId } from '@everyonecode/domain';
import { storageViewSchema } from '@everyonecode/storage/protocol';
import type { DesignDocument } from '@everyonecode/design-schema';
import { requestSchema, viewSchema, type CodegenView as WebView } from '@everyonecode/codegen-core/protocol';
export type PanelProps = { design: DesignDocument; storage: () => Promise<unknown>; execute: (command: Command) => Promise<unknown>; disabled: boolean; onDirty: (dirty: boolean) => void; reload: () => Promise<void>; mode?: 'web' | 'flutter' };
export function WebPanel({ design, storage, execute, disabled, onDirty, reload, mode = 'web' }: PanelProps) {
  const mobile = mode === 'flutter'; const label = mobile ? 'Flutter Mobile' : 'React Web'; const platform = mobile ? 'Flutter' : 'Web';
  const [view, setView] = useState<WebView>(); const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const [status, setStatus] = useState('生成到项目控制台已绑定目录。先保存设计，再预检差异。');
  const [port, setPort] = useState('4310');
  const mounted = useRef(true); const errorAnchor = useRef<HTMLDivElement>(null);
  const generation = useRef(0);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; generation.current++; onDirty(false); }; }, []);
  useEffect(() => { if (error) errorAnchor.current?.scrollIntoView({ block: 'nearest' }); }, [error]);
  useEffect(() => { const job = view?.runtime?.jobs.find(job => job.spec.jobId === view.jobId); if (!job || !['queued', 'running'].includes(job.state)) return; const timer = setTimeout(() => void run({ action: 'operation-status', jobId: job.spec.jobId }, true), 1000); return () => clearTimeout(timer); }, [view]);
  async function run(payload: unknown, quiet = false) {
    const request = requestSchema.parse(payload); if (request.action !== 'discard' && !quiet) { setBusy(true); onDirty(true); } if (!quiet) { setError(''); setStatus(request.action === 'apply' ? '正在应用文件并保存映射…' : '正在核对生成状态与文件基线…'); }
    const token = quiet || request.action === 'discard' ? generation.current : ++generation.current;
    try {
      const scope = storageViewSchema.parse(await storage()).scope;
      const command = commandSchema.parse({ protocolVersion: { major: 1, minor: 0 }, name: mobile ? 'flutter.execute' : 'web.execute', commandId: createStableId(), correlation: { requestId: createStableId() }, ...scope, issuedAt: new Date().toISOString(), payload: request });
      const raw = await execute(command);
      if (raw && typeof raw === 'object' && 'runtimeError' in raw) throw new Error('生成后台断连/超时；保留差异，重开后读取生成状态并恢复中断');
      const result = commandResultSchema.parse(raw);
      if (result.commandId !== command.commandId || result.correlation.requestId !== command.correlation.requestId) throw new Error('生成响应不匹配；先读取持久日志');
      if (!result.ok) throw new Error(result.error.code + '：' + result.error.message);
      const next = viewSchema.parse(result.value); if (!mounted.current || token !== generation.current) return;
      if (request.action === 'apply' || request.action === 'recover') await reload();
      if (!mounted.current || token !== generation.current) return;
      setView(next); setStatus(next.message); if (!quiet) onDirty(next.ready || (request.action === 'discard' && busy));
    } catch (error) { if (mounted.current && token === generation.current) { setError(String(error) + '。已准备的差异保留；重新预检或读取日志，核对实际状态后再应用。'); setStatus('生成操作失败'); if (!quiet) onDirty(false); } }
    finally { if (mounted.current && token === generation.current && request.action !== 'discard' && !quiet) setBusy(false); }
  }
  return <section className="panel" aria-label={label + " 工程生成"}><h3>{label} 工程生成</h3><p>{mobile ? "标准 Flutter/Dart 工程交付 Android；保留已有 iOS 配置，本次不执行 Apple 开发或验收。预检使用 Dart 分析器，应用不会执行项目。安装、分析、组件测试须审核实际命令；Android 原生运行与构建使用 Android 工具链。" : "普通 React/TypeScript/Vite 源码；真实接口由设计 Web 扩展 api 配置。生成不会安装依赖或执行脚本。应用后审核安装、构建、运行命令，并查看实际日志与结果。"}</p>
    <div className="storage-actions"><button disabled={disabled || busy} onClick={() => void run({ action: 'plan', designId: design.ref.stableId, expectedVersion: design.ref.version })}>预检 {platform} 生成差异</button>
      <button disabled={disabled || busy || !view?.ready || !view.planId} onClick={() => void run({ action: 'apply', planId: view!.planId })}>应用 {platform} 源码</button>
      <button className="secondary" disabled={disabled || busy} onClick={() => void run({ action: 'read' })}>读取 {platform} 生成状态</button>
      <button className="secondary" disabled={disabled || busy} onClick={() => void run({ action: 'recover' })}>恢复中断生成</button>
      {view?.planId && <button className="secondary" disabled={disabled} onClick={() => void run({ action: 'discard', planId: view.planId })}>{busy ? '取消源码应用' : '放弃生成差异'}</button>}</div>
    <p role="status" aria-label={platform + " 生成状态"}>{status}</p>{error && <div role="alert" ref={errorAnchor}>{error}</div>}
    <div className="storage-actions"><button disabled={disabled || busy || view?.ready} onClick={() => void run({ action: 'prepare-operation', kind: 'install' })}>准备安装 {platform} 依赖</button>{mobile ? <><button disabled={disabled || busy || view?.ready} onClick={() => void run({ action: 'prepare-operation', kind: 'analyze' })}>准备 Flutter 分析</button><button disabled={disabled || busy || view?.ready} onClick={() => void run({ action: 'prepare-operation', kind: 'test' })}>准备 Flutter 组件测试</button><button disabled={disabled || busy || view?.ready} onClick={() => void run({ action: 'prepare-operation', kind: 'format' })}>准备 Dart 格式检查</button></> : <button disabled={disabled || busy || view?.ready} onClick={() => void run({ action: 'prepare-operation', kind: 'build' })}>准备 Web 构建</button>}
      {!mobile && <><label>Web 运行端口<input aria-label="Web 运行端口" type="number" min={1024} max={65535} value={port} disabled={disabled || busy} onChange={event => setPort(event.target.value)} /></label><button disabled={disabled || busy || view?.ready || !Number.isInteger(Number(port)) || Number(port) < 1024 || Number(port) > 65535} onClick={() => void run({ action: 'prepare-operation', kind: 'serve', port: Number(port) })}>准备 Web 运行</button></>}</div>
    {view?.runtime?.plan && <div aria-label={platform + " 实际执行计划"}><h4>审核 {platform} 执行计划</h4>{view.runtime.plan.commands.map(command => <div key={command.stepId}><strong>{view.runtime!.plan!.spec.steps.find(step => step.id === command.stepId)?.name}</strong><pre>{command.cwd}{'\n'}{JSON.stringify([command.executable, ...command.argv])}</pre></div>)}<p>用户项目执行受目录/工具策略约束；不提供 OS 沙箱。运行真实用户代码前核对计划。</p><button disabled={disabled || busy} onClick={() => void run({ action: 'authorize-operation', jobId: view.jobId })}>授权执行 {platform} 任务</button></div>}
    {view?.runtime && <div aria-label={platform + " 构建运行日志"}>{view.runtime.jobs.filter(job => job.spec.name.startsWith(label + ' ')).map(job => <div key={job.spec.jobId} data-web-job={job.spec.jobId}><p>{job.spec.name} · {job.createdAt} · {job.state} · {job.steps.map(step => step.exitCode === undefined ? '退出码未知' : '退出码 ' + step.exitCode).join(' / ')}</p><button className="secondary" disabled={busy} onClick={() => void run({ action: 'operation-status', jobId: job.spec.jobId })}>读取日志 {job.spec.name}</button>{['queued', 'running'].includes(job.state) && <button disabled={busy} onClick={() => void run({ action: 'stop-operation', jobId: job.spec.jobId })}>停止 {job.spec.name}</button>}{job.error && <p role="alert">{job.error.message}</p>}</div>)}<pre>{view.runtime.events.filter(event => event.kind === 'log' || event.kind === 'error' || event.kind === 'result').map(event => event.payload && typeof event.payload === 'object' && !Array.isArray(event.payload) && typeof event.payload.text === 'string' ? event.payload.text : JSON.stringify(event.payload)).join('\n')}</pre></div>}
    {view && <><p>状态：{view.state} · 文件差异：{view.files.length} · 设计版本：{view.designRef?.version ?? design.ref.version}</p><ul>{view.diagnostics.map((issue, index) => <li key={index}>{issue.code} · {issue.path}{issue.line ? ':' + issue.line : ''}{issue.nodeId ? ' · 节点 ' + issue.nodeId : ''}<br />{issue.message}</li>)}</ul>
      {view.files.map(file => <details key={file.path}><summary>{file.action} · {file.path}</summary>{file.before !== undefined && <><h4>应用前</h4><pre>{file.before}</pre></>}{file.after !== undefined && <><h4>应用后</h4><pre>{file.after}</pre></>}</details>)}
      {view.changeSet?.ref.kind === 'changeset' && <p>变更集：{view.changeSet.ref.stableId} · 基线与恢复日志在 .everyonecode 下持久保存。</p>}</>}
  </section>;
}
