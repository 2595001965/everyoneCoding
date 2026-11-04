import { useEffect, useRef, useState } from 'react';
import { commandSchema, commandResultSchema, type Command } from '@everyonecode/contracts';
import { createStableId } from '@everyonecode/domain';
import { storageViewSchema } from '@everyonecode/storage/protocol';
import { requestSchema, viewSchema, type ImportView } from '@everyonecode/import-source/protocol';
import { ErrorNotice } from '@everyonecode/ui';
const states = { running: '运行中', completed: '已完成', failed: '失败', cancelled: '已取消', interrupted: '中断待核对' };
export function ImportPanel({ storage, execute, changed, locked, onDirty }: { storage: () => Promise<unknown>; execute: (command: Command) => Promise<unknown>; changed: () => Promise<void>; locked: boolean; onDirty: (dirty: boolean) => void }) {
  const [view, setView] = useState<ImportView>(); const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const [status, setStatus] = useState('读取源码导入历史…');
  const [folder, setFolder] = useState('imported-source'); const [url, setUrl] = useState(''); const [corrections, setCorrections] = useState('[]'); const [dirty, setDirty] = useState(false);
  const current = useRef<ImportView | undefined>(undefined); const inFlight = useRef(false); const mounted = useRef(true); const dirtyRef = useRef(false);
  const pendingCorrection = useRef<string | undefined>(undefined);
  const selected = view?.selected; const running = selected?.state === 'running';
  useEffect(() => { onDirty(busy || running || dirty); }, [busy, running, dirty]);
  useEffect(() => { void call({ action: 'list' }); return () => { mounted.current = false; onDirty(false); }; }, []);
  async function call(payload: unknown, poll = false): Promise<void> {
    if (inFlight.current) { if (poll || !mounted.current) return; await new Promise(resolve => setTimeout(resolve, 100)); return call(payload, poll); } inFlight.current = true; if (!poll) { setBusy(true); setError(''); setStatus('正在处理导入请求；等待后台保存状态…'); }
    try {
      const scope = storageViewSchema.parse(await storage()).scope; if (current.current && JSON.stringify(scope) !== JSON.stringify(current.current.scope)) throw new Error('范围变化；重新打开项目控制台读取记录');
      const request = requestSchema.parse(payload); const command = commandSchema.parse({ protocolVersion: { major: 1, minor: 0 }, name: 'imports.execute', commandId: createStableId(), correlation: { requestId: createStableId() }, issuedAt: new Date().toISOString(), ...scope, payload: request });
      const raw = await execute(command); if (raw && typeof raw === 'object' && 'runtimeError' in raw) throw new Error('导入后台断连；重开客户端后核对历史和目标目录，不要盲目重试'); const result = commandResultSchema.parse(raw);
      if (result.commandId !== command.commandId || result.correlation.requestId !== command.correlation.requestId) throw new Error('响应关联不匹配；重新读取记录'); if (!result.ok) throw new Error(result.error.code + '：' + result.error.message);
      const next = viewSchema.parse(result.value); if (!mounted.current) return; current.current = next; setView(next); setStatus(next.selected?.message ?? '源码导入历史已读取');
      if (request.action === 'reanalyze' && next.selected) pendingCorrection.current = next.selected.id;
      if (next.selected && next.selected.id === pendingCorrection.current && next.selected.state !== 'running') {
        if (next.selected.state === 'completed') { setDirty(false); dirtyRef.current = false; }
        pendingCorrection.current = undefined;
      }
      if (request.action === 'adopt') await changed();
      if (request.action === 'list' && next.imports[0]) { inFlight.current = false; await call({ action: 'read', id: next.imports[0].id }, poll); }
      if (next.selected?.report && !dirtyRef.current) setCorrections(JSON.stringify(next.selected.report.corrections, null, 2));
    } catch (error) { if (mounted.current) { setError(String(error)); setStatus('操作失败；保存状态与源码需核对'); } } finally { inFlight.current = false; if (mounted.current && !poll) setBusy(false); }
  }
  useEffect(() => { if (!running || !selected) return; const timer = setInterval(() => void call({ action: 'read', id: selected.id }, true), 750); return () => clearInterval(timer); }, [running, selected?.id]);
  const disabled = busy || running || locked || dirty;
  return <section aria-label="Web 源码导入中心" className="panel"><h3>Web 源码导入中心</h3><p>目录、标准 ZIP 或 Git 地址导入普通源码。分析只读，不需要 .everyonecode；不会自动执行源码、配置或依赖脚本。</p><p role="status" aria-label="源码导入状态">{status}</p>
    {locked && <p>其他资料存在未保存编辑；先保存后再启动或切换项目。</p>}
    {error && <ErrorNotice next="读取历史核对是否完成；修正目录/清单/依赖后重新分析。失败或取消留下的目标目录需核对，重新导入使用新目录名。">{error}</ErrorNotice>}
    <div className="project-actions"><button disabled={busy} onClick={() => void call({ action: 'list' })}>读取导入历史</button><button disabled={disabled} onClick={() => void call({ action: 'start', kind: 'directory' })}>选择源码目录并分析</button></div>
    <label>导入新目录名<input aria-label="导入新目录名" value={folder} onChange={e => setFolder(e.target.value)} /></label><div className="project-actions"><button disabled={disabled || !folder} onClick={() => void call({ action: 'start', kind: 'zip', folder })}>选择 ZIP 并导入新目录</button><button disabled={disabled || !folder} onClick={() => void call({ action: 'start', kind: 'git-local', folder })}>克隆本地 Git 仓库</button></div>
    <button disabled={disabled || !folder} onClick={() => void call({ action: 'start', kind: 'directory-copy', folder })}>选择目录并创建独立源码副本</button><p>同目录默认复用项目；独立副本保留普通源码相对结构，排除依赖、构建缓存、.git 和产品元数据。</p>
    <label>Git HTTPS 地址<input aria-label="Git HTTPS 地址" value={url} placeholder="https://host/owner/project.git" onChange={e => setUrl(e.target.value)} /></label><button disabled={disabled || !url || !folder} onClick={() => void call({ action: 'start', kind: 'git', folder, url })}>选择父目录并克隆 Git 地址</button><p>克隆读取 HEAD，不运行 hooks/checkout filters、不递归子模块；Git 命令和日志保留在任务终端。认证失败保留原因和目标目录。</p>
    {view?.imports.length ? <label>导入记录<select aria-label="导入记录" value={selected?.id ?? ''} disabled={busy || running || dirty} onChange={e => void call({ action: 'read', id: e.target.value })}>{view.imports.map(job => <option key={job.id} value={job.id}>{job.createdAt} · {states[job.state]} · {job.source}</option>)}</select></label> : <p>尚无本范围的导入记录。</p>}
    {selected && <><h4>{states[selected.state]} · {selected.source}</h4><p>目标：{selected.root ?? '检查源文件后才创建'} · 日志序号 {selected.logs.at(-1)?.sequence ?? 0}</p>
      {['failed', 'interrupted', 'cancelled'].includes(selected.state) && <ErrorNotice next="原始源码保留；核对已创建目录与日志。修正后可重新分析目标目录或使用新目录名导入，不自动清理。">{selected.message}</ErrorNotice>}
      <div className="project-actions"><button disabled={busy || !running} onClick={() => void call({ action: 'cancel', id: selected.id })}>取消当前源码导入</button><button disabled={disabled || selected.state !== 'completed'} onClick={() => void call({ action: 'adopt', id: selected.id })}>打开已导入项目</button></div>
      <details><summary>导入步骤与恢复日志</summary><pre aria-label="导入持久日志">{selected.logs.map(log => `#${log.sequence} ${log.at} ${log.message}`).join('\n')}</pre><p>关联进程任务：{selected.jobs.join(', ') || '只读分析没有执行进程'}</p></details>
      {selected.report && <section aria-label="源码识别能力报告"><h4>源码识别能力报告</h4><p>基线 {selected.report.revision} · 文档版本 {selected.reportVersion} · {selected.report.files.length} 文件 · {selected.report.subset.length} AST 节点</p>
        <ul>{selected.report.diagnostics.map((d, i) => <li key={i}>{d.code} · {d.path} · {d.message}</li>)}</ul>
        {selected.report.apps.map(app => <article key={app.path}><h4>{app.name} · {app.path} · {app.framework} · {app.role}</h4><p>源码语言：{app.languages.join(' / ') || '未识别'}；入口：{app.entries.join(', ') || '未知；可手动修正'}</p><p>{app.evidence.join('；')}</p><table><thead><tr><th>能力</th><th>状态</th><th>原因与证据</th></tr></thead><tbody>{app.capabilities.map(c => <tr key={c.name}><td>{c.name}</td><td>{c.status}</td><td>{c.reason}</td></tr>)}</tbody></table>
          <details><summary>依赖、路由、环境需求与启动脚本</summary><p>依赖：{app.dependencies.map(d => d.name + '@' + d.version + (d.installed ? '（存在）' : '（缺失）')).join('，')}</p><p>路由：{app.routes.map(r => `${r.route} → ${r.path}:${r.line} (${r.evidence})`).join('；') || '无静态证据，动态路由不猜测'}</p><p>环境名称（不展示值）：{app.environment.map(e => `${e.name} · ${e.provided ? '文件已配置/框架内建' : '待提供'} · ${e.source}`).join('；') || '未识别'}</p><pre>{app.scripts.map(s => `${s.name}: ${s.command}`).join('\n')}</pre><p>按此报告到下方运行组合配置真实工具/参数/环境并审核授权；源码识别不等于已运行或构建。</p></details></article>)}
        <details><summary>AST 可编辑结构子集与稳定映射</summary><ul>{selected.report.subset.slice(0, 200).map(s => <li key={s.node.id}>{s.node.name} · {s.node.id} · {s.location.path}:{s.location.displayLine} · 静态字段 {s.editable.join(', ') || '无'} · {s.reason}</li>)}</ul>{selected.report.subset.length > 200 && <p>界面列出前 200 项；完整子集保存在分析文档中。</p>}</details>
        <details><summary>已识别静态接口与时间来源</summary><ul>{selected.report.interfaces.map(api => <li key={api.id}>{api.method} {api.route} · {api.source.path}:{api.source.displayLine} · 首次发现 {api.discoveredAt} · {api.evidence}</li>)}</ul>{!selected.report.interfaces.length && <p>未识别直接 Fastify/Express 路由；动态、插件和跨模块依赖由后续接口索引分析。文件修改时间不会作为接口创建时间。</p>}</details>
        <label>应用入口修正 JSON<textarea aria-label="应用入口修正 JSON" rows={5} disabled={busy || running} value={corrections} onChange={e => { setCorrections(e.target.value); setDirty(true); dirtyRef.current = true; }} /></label><p>格式：[{'{'}"appPath":"frontend","entry":"frontend/src/main.tsx","startScript":"dev","reason":"说明"{'}'}]；入口和脚本必须实际存在。</p>
        <button disabled={busy || running || locked} onClick={() => { try { void call({ action: 'reanalyze', id: selected.id, expectedVersion: selected.reportVersion, corrections: JSON.parse(corrections) }); } catch (error) { setError(String(error)); } }}>保存修正并重新分析</button><button disabled={busy || running} onClick={() => { setDirty(false); dirtyRef.current = false; setCorrections(JSON.stringify(selected.report!.corrections, null, 2)); }}>放弃修正草稿</button>
      </section>}
    </>}
  </section>;
}
