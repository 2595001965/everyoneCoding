import { useEffect, useRef, useState } from 'react';
import type { Command } from '@everyonecode/contracts';
import { createStableId } from '@everyonecode/domain';
import { storageViewSchema } from '@everyonecode/storage/protocol';
import { buildsRequestSchema, buildsViewSchema, type BuildsView } from '@everyonecode/remote-build/protocol';

export type BuildsDeps = { storage: () => Promise<unknown>; execute: (command: Command) => Promise<unknown>; disabled?: boolean };

export function BuildsPanel({ storage, execute, disabled }: BuildsDeps) {
  const [view, setView] = useState<BuildsView>();
  const [url, setUrl] = useState('http://127.0.0.1:4321');
  const [workspace, setWorkspace] = useState('ios');
  const [token, setToken] = useState('');
  const [kind, setKind] = useState<'flutter-ios' | 'flutter-ios-release' | 'xcode-archive'>('flutter-ios');
  const [projectDir, setProjectDir] = useState('ios');
  const [scheme, setScheme] = useState('Runner');
  const [jobId, setJobId] = useState('');
  const [log, setLog] = useState('');
  const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const [status, setStatus] = useState('正在读取远程构建状态…');
  const generation = useRef(0);

  async function run(payload: unknown, quiet = false) {
    const request = buildsRequestSchema.parse(payload);
    if (!quiet) { setBusy(true); setError(''); setStatus('正在与远程 Runner 通信…'); }
    const tokenGen = quiet ? generation.current : ++generation.current;
    try {
      const scope = storageViewSchema.parse(await storage()).scope;
      const command: Command = { protocolVersion: { major: 1, minor: 0 }, name: 'builds.execute', commandId: createStableId(), correlation: { requestId: createStableId() }, ...scope, issuedAt: new Date().toISOString(), payload: request } as Command;
      const raw = await execute(command) as { ok: boolean; value?: unknown; error?: { code: string; message: string } };
      if (!raw.ok) throw new Error(raw.error ? `${raw.error.code}：${raw.error.message}` : '构建请求被拒绝');
      const next = buildsViewSchema.parse(raw.value);
      if (tokenGen !== generation.current) return;
      setView(next); setStatus(next.message);
      if (next.capabilities) setLog(l => l + `\n[capabilities] Runner ${next.capabilities!.runnerId} ${next.capabilities!.platform} kinds=${next.capabilities!.kinds.join(',')}`);
      if (next.log) setLog(l => l + (l ? '\n' : '') + next.log);
      if (next.status) setJobId(next.status.clientJobId);
    } catch (e) { if (tokenGen === generation.current) { setError(String(e)); setStatus('操作失败：日志与 Runner 状态仍可单独读取/恢复。'); } }
    finally { if (tokenGen === generation.current && !quiet) setBusy(false); }
  }
  useEffect(() => { void run({ action: 'read' }); }, []);
  // Follow a running build until it reaches a terminal state; cancelled/succeeded/failed stop the inner loop.
  useEffect(() => {
    const state = view?.status?.state;
    if (!state || !['running', 'queued'].includes(state)) return;
    const job = view.status!.clientJobId;
    let alive = true; const tick = () => { if (!alive) return; void run({ action: 'status', clientJobId: job }, true).then(() => {
      if (!alive) return; void run({ action: 'logs', clientJobId: job, after: log.length }, true); setTimeout(tick, 3000);
    }).catch(() => setTimeout(tick, 5000)); };
    const id = setTimeout(tick, 1500); return () => { alive = false; clearTimeout(id); };
  }, [view?.status?.state, view?.status?.clientJobId]);

  const needsScheme = kind === 'xcode-archive';
  return <section aria-label="远程 macOS 构建" className="panel"><h3>远程 macOS 构建</h3>
    <p>配置用户指定的开发构建环境 Runner（认证后探测能力、上传源码快照、在固定工作目录执行与取消；签名凭据仅留在 Runner）。未配置真实 macOS/Xcode Runner 时，仅完成协议/配置/模拟异常验证，不伪造构建成功。</p>
    <p role="status">{status}</p>
    {error && <div role="alert">{error}</div>}
    <div className="storage-actions"><label>Runner 地址<input aria-label="Runner 地址" value={url} disabled={disabled || busy} onChange={e => setUrl(e.target.value)} placeholder="https://runner.example.com" /></label>
      <label>项目相对目录<input aria-label="项目相对目录" value={workspace} disabled={disabled || busy} onChange={e => setWorkspace(e.target.value)} /></label>
      <label>Runner Token<input aria-label="Runner Token" type="password" value={token} disabled={disabled || busy} onChange={e => setToken(e.target.value)} /></label>
      <button disabled={disabled || busy} onClick={() => void run({ action: 'configure', runnerUrl: url, workspace, token })}>保存 Runner 配置</button>
      <button className="secondary" disabled={disabled || busy} onClick={() => void run({ action: 'probe' })}>探测 Runner 能力</button>
      <button className="secondary" disabled={disabled || busy} onClick={() => void run({ action: 'read' })}>读取构建状态</button></div>
    <div className="storage-actions"><label>构建类型<select aria-label="构建类型" value={kind} disabled={disabled || busy} onChange={e => setKind(e.target.value as never)}>
      <option value="flutter-ios">Flutter iOS 调试</option><option value="flutter-ios-release">Flutter iOS 发行</option><option value="xcode-archive">Xcode Archive</option></select></label>
      <label>构建目录<input aria-label="构建目录" value={projectDir} disabled={disabled || busy} onChange={e => setProjectDir(e.target.value)} /></label>
      {needsScheme && <label>Scheme<input aria-label="Scheme" value={scheme} disabled={disabled || busy} onChange={e => setScheme(e.target.value)} /></label>}
      <button disabled={disabled || busy || (needsScheme && !scheme)} onClick={() => {
        const id = createStableId(); setJobId(id);
        void run({ action: 'submit', params: { schemaVersion: 1, clientJobId: id, kind, projectDir, ...(needsScheme ? { scheme } : {}) } });
      }}>提交远程构建（幂等键）</button></div>
    <div className="storage-actions"><label>clientJobId<input aria-label="clientJobId" value={jobId} disabled={disabled || busy} onChange={e => setJobId(e.target.value)} /></label>
      <button className="secondary" disabled={disabled || busy || !jobId} onClick={() => void run({ action: 'status', clientJobId: jobId })}>查询状态</button>
      <button className="secondary" disabled={disabled || busy || !jobId} onClick={() => void run({ action: 'logs', clientJobId: jobId, after: 0 })}>读取日志</button>
      <button className="secondary" disabled={disabled || busy || !jobId} onClick={() => void run({ action: 'recover', clientJobId: jobId })}>断线后恢复</button>
      <button disabled={disabled || busy || !jobId || !['queued', 'running'].includes(view?.status?.state ?? '')} onClick={() => void run({ action: 'cancel', clientJobId: jobId })}>取消构建</button></div>
    {view?.status && <div aria-label="远程构建结果"><p>状态 {view.status.state} · exit {view.status.exitCode ?? '—'} · artifacts {view.status.artifacts.length} · log {view.status.logBytes} bytes{view.status.logTruncated ? '（已截断）' : ''}</p>
      {view.status.artifacts.map(a => <div key={a.name}>{a.name} · {a.sha256.slice(0, 16)}… · {a.bytes} bytes · <code>{a.downloadPath}</code></div>)}
      {view.status.error && <p role="alert">{view.status.error.code}：{view.status.error.message}</p>}</div>}
    {view?.capabilities && <div aria-label="Runner 能力"><p>Runner {view.capabilities.runnerId} · {view.capabilities.platform}/{view.capabilities.arch}</p><p>Xcode {view.capabilities.xcodeVersion ?? '未探测'} · Flutter {view.capabilities.flutterVersion ?? '未探测'}</p></div>}
    <pre aria-label="构建日志" style={{ whiteSpace: 'pre-wrap', maxHeight: 320, overflow: 'auto' }}>{log || '暂无日志。提交后按偏移分页读取；Runner 会对敏感凭据做脱敏。'}</pre>
  </section>;
}