import { APPLE_PAUSED_REASON, appleExecutionPaused } from '@everyonecode/engineering';
import { useEffect, useRef, useState } from 'react';
import type { Command } from '@everyonecode/contracts';
import { createStableId } from '@everyonecode/domain';
import { storageViewSchema } from '@everyonecode/storage/protocol';
import { buildsRequestSchema, buildsViewSchema, type BuildsView, type BuildKind } from '@everyonecode/remote-build/protocol';
export type BuildsDeps = { storage: () => Promise<unknown>; execute: (command: Command) => Promise<unknown>; disabled?: boolean };
export function BuildsPanel({ storage, execute, disabled }: BuildsDeps) {
  const [view, setView] = useState<BuildsView>(); const [url, setUrl] = useState('http://127.0.0.1:4321'); const [workspace, setWorkspace] = useState('.');
  const [token, setToken] = useState(''); const [kind, setKind] = useState<BuildKind>('flutter-ios'); const [scheme, setScheme] = useState('Runner');
  const [jobId, setJobId] = useState(''); const [log, setLog] = useState(''); const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const [message, setMessage] = useState('正在读取远程构建状态…');
  const [pendingSubmit, setPendingSubmit] = useState(false);
  const generation = useRef(0); const offset = useRef(0); const activeJob = useRef('');
  async function run(payload: unknown, quiet = false) {
    const version = quiet ? generation.current : ++generation.current;
    if (!quiet) { setBusy(true); setError(''); setMessage('正在与远程 Runner 通信…'); }
    try {
      const request = buildsRequestSchema.parse(payload); const scope = storageViewSchema.parse(await storage()).scope;
      const command: Command = { protocolVersion: { major: 1, minor: 0 }, name: 'builds.execute', commandId: createStableId(), correlation: { requestId: createStableId() }, ...scope, issuedAt: new Date().toISOString(), payload: request } as Command;
      const raw = await execute(command) as { ok: boolean; value?: unknown; error?: { code: string; message: string; issues?: { message: string }[] }; runtimeError?: { message: string } };
      if (version !== generation.current) return false;
      if (!raw.ok) {
        if ((raw.error?.code === 'UNAVAILABLE' || raw.runtimeError) && (request.action === 'submit' || request.action === 'cancel' || ['status', 'logs', 'recover'].includes(request.action) && !['succeeded', 'failed', 'cancelled'].includes(view?.status?.state ?? ''))) setPendingSubmit(true);
        throw new Error(raw.error ? `${raw.error.code}：${raw.error.issues?.[0]?.message ?? raw.error.message}` : raw.runtimeError?.message ?? '构建请求失败；查询原任务再决定下一步');
      }
      const next = buildsViewSchema.parse(raw.value);
      if (version !== generation.current) return false;
      setView(previous => ({ ...previous, ...next })); setMessage(next.message);
      if (request.action === 'read') { setUrl(next.config.runnerUrl); setWorkspace(next.config.workspace); setPendingSubmit(Boolean(next.history?.some(job => job.state === 'unknown'))); }
      if (request.action === 'configure') setToken('');
      if (next.log !== undefined) { setLog(previous => request.action === 'logs' && (request.after ?? 0) === 0 ? next.log! : previous + (previous ? '\n' : '') + next.log); }
      if (next.nextOffset !== undefined) offset.current = next.nextOffset;
      if (next.status) {
        setPendingSubmit(next.status.state === 'unknown');
        if (activeJob.current !== next.status.clientJobId) { offset.current = 0; activeJob.current = next.status.clientJobId; }
        setJobId(next.status.clientJobId);
      }
      return true;
    } catch (reason) {
      if (version === generation.current) { setError(String(reason)); setMessage('操作失败。保留原 clientJobId；先读取持久历史或恢复状态，勿盲目重提。'); }
      return false;
    } finally { if (!quiet && version === generation.current) setBusy(false); }
  }
  useEffect(() => { void run({ action: 'read' }); return () => { ++generation.current; }; }, []);
  useEffect(() => {
    const current = view?.status; if (!current || !['running', 'queued'].includes(current.state)) return;
    let alive = true; let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      if (!alive) return;
      const ok = await run({ action: 'logs', clientJobId: current.clientJobId, after: offset.current }, true);
      if (alive && ok) timer = setTimeout(() => void tick(), 2000);
    };
    timer = setTimeout(() => void tick(), 1000); return () => { alive = false; clearTimeout(timer); };
  }, [view?.status?.state, view?.status?.clientJobId]);
  const locked = disabled || busy; const unknown = pendingSubmit || view?.history?.some(job => job.state === 'unknown');
  if (appleExecutionPaused) return <section className="panel" aria-label="Apple 构建暂停"><h3>Apple 构建暂停</h3><p>{APPLE_PAUSED_REASON}</p><button disabled={busy} onClick={() => void run({ action: 'read' })}>读取远程构建持久历史</button>{error && <p role="alert">{error}</p>}<ul>{view?.history?.map(item => <li key={item.clientJobId}>{item.clientJobId} · {item.state} · {item.updatedAt}</li>)}</ul><p>既有源码、资料与本地制品可继续通过项目导出保存。</p></section>;
  return <section aria-label="远程 macOS 构建" className="panel"><h3>远程 macOS 构建</h3>
    <p>选择用户配置的开发 Runner，上传当前项目源码并执行固定构建流程。源码会在远程执行；签名身份和凭据由 Runner 管理。</p>
    <p role="status">{message}</p>{error && <div role="alert">{error}</div>}
    <div className="storage-actions"><label>Runner 地址<input aria-label="Runner 地址" value={url} disabled={locked} onChange={e => setUrl(e.target.value)} /></label>
      <label>构建目录（相对项目）<input aria-label="项目相对目录" value={workspace} disabled={locked} onChange={e => setWorkspace(e.target.value)} /></label>
      <label>Runner Token<input aria-label="Runner Token" type="password" autoComplete="off" value={token} disabled={locked} onChange={e => setToken(e.target.value)} /></label>
      <button disabled={locked} onClick={() => void run({ action: 'configure', runnerUrl: url, workspace, token })}>保存 Runner 配置</button>
      <button disabled={locked} onClick={() => void run({ action: 'probe' })}>探测 Runner 能力</button>
      <button disabled={locked} onClick={() => void run({ action: 'read' })}>读取构建状态</button></div>
    <p>Flutter 目录填写“.”或子工程目录；Xcode Archive 填写 .xcworkspace 相对路径。Token 仅保留在后台内存，重启后重新输入，任务历史仍可恢复。</p>
    <div className="storage-actions"><label>构建类型<select aria-label="构建类型" value={kind} disabled={locked} onChange={e => setKind(e.target.value as BuildKind)}>
      <option value="flutter-ios">Flutter iOS 模拟器调试</option><option value="flutter-ios-release">Flutter iOS 签名 IPA（development）</option><option value="xcode-archive">Xcode Archive（需配置签名）</option></select></label>
      {kind === 'xcode-archive' && <label>Scheme<input aria-label="Scheme" value={scheme} disabled={locked} onChange={e => setScheme(e.target.value)} /></label>}
      <button disabled={locked || !view?.config.hasToken || unknown} onClick={() => { const id = createStableId(); setJobId(id); setPendingSubmit(true); setView(previous => previous && ({ ...previous, status: undefined, downloaded: undefined })); activeJob.current = id; offset.current = 0; setLog(''); void run({ action: 'submit', params: { schemaVersion: 1, clientJobId: id, kind, projectDir: workspace, ...(kind === 'xcode-archive' ? { scheme } : {}) } }); }}>提交远程构建（幂等键）</button></div>
    {unknown && <p role="alert">存在结果未知的任务。先用原 clientJobId 恢复并检查 Runner，避免重复执行。</p>}
    <div className="storage-actions"><label>clientJobId<input aria-label="clientJobId" value={jobId} disabled={locked} onChange={e => { setJobId(e.target.value); offset.current = 0; }} /></label>
      <button disabled={locked || !jobId} onClick={() => void run({ action: 'status', clientJobId: jobId })}>查询状态</button>
      <button disabled={locked || !jobId} onClick={() => { offset.current = 0; void run({ action: 'logs', clientJobId: jobId, after: 0 }); }}>读取日志</button>
      <button disabled={locked || !jobId} onClick={() => void run({ action: 'recover', clientJobId: jobId })}>断线后恢复</button>
      <button disabled={locked || !jobId || !['queued', 'running'].includes(view?.status?.state ?? '')} onClick={() => void run({ action: 'cancel', clientJobId: jobId })}>取消构建</button></div>
    {view?.history && <div aria-label="持久构建历史">{view.history.map(job => <button key={job.clientJobId} disabled={locked} onClick={() => { setJobId(job.clientJobId); activeJob.current = job.clientJobId; offset.current = 0; setLog(''); setView(previous => previous && ({ ...previous, status: job })); }}>{job.clientJobId} · {job.state}</button>)}</div>}
    {view?.status && <div aria-label="远程构建结果"><p>状态 {view.status.state} · exit {view.status.exitCode ?? '未知'} · 制品 {view.status.artifacts.length} · 日志 {view.status.logBytes}{view.status.logTruncated ? '（已截断）' : ''}</p>
      {view.status.error && <p role="alert">{view.status.error.code}：{view.status.error.message}</p>}
      {view.status.artifacts.map(artifact => <div key={artifact.name}>{artifact.name} · SHA256 {artifact.sha256} · {artifact.bytes} bytes <button disabled={locked} onClick={() => void run({ action: 'download', clientJobId: view.status!.clientJobId, artifactName: artifact.name })}>下载并校验 {artifact.name}</button></div>)}</div>}
    {view?.downloaded && <p aria-label="已校验制品路径">{view.downloaded}</p>}
    {view?.capabilities && <div aria-label="Runner 能力"><p>{view.capabilities.runnerId} · {view.capabilities.platform}/{view.capabilities.arch} · 可用 {view.capabilities.kinds.join('、') || '无'}</p><p>Xcode {view.capabilities.xcodeVersion ?? '未探测'} · Flutter {view.capabilities.flutterVersion ?? '未探测'}</p></div>}
    <pre aria-label="构建日志" style={{ whiteSpace: 'pre-wrap', maxHeight: 320, overflow: 'auto' }}>{log || '暂无日志；日志按 Runner 偏移读取。'}</pre>
  </section>;
}
