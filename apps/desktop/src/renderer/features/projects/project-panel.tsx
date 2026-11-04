import { useEffect, useRef, useState } from 'react';
import { commandSchema, commandResultSchema, type Command, type JobEvent } from '@everyonecode/contracts';
import { createStableId } from '@everyonecode/domain';
import { storageViewSchema } from '@everyonecode/storage/protocol';
import { configSchema, projectRequestSchema, projectViewSchema, type ProjectRequest, type ProjectView, type CombinationPlan } from '@everyonecode/projects/protocol';
import { ErrorNotice } from '@everyonecode/ui';
import { appleExecutionPaused } from '@everyonecode/engineering';
import { ImportPanel } from './import-panel.js';
import { ImportersPanel } from '../importers/importers-panel.js';
import { TransferPanel } from '../transfer/transfer-panel.js';
import { RuntimePathsPanel } from './runtime-paths-panel.js';
const states: Record<string, string> = { starting: '启动中', ready: '运行健康', stopping: '停止中', stopped: '已停止', failed: '失败', interrupted: '中断待核对', pending: '等待依赖' };
export function ProjectPanel({ storage, execute, importSource, transfer, importers, trash, help, changed, locked, onDirty }: { storage: () => Promise<unknown>; execute: (command: Command) => Promise<unknown>; importSource: (command: Command) => Promise<unknown>; transfer: (command: Command) => Promise<unknown>; importers: (command: Command) => Promise<unknown>; trash: () => Promise<unknown>; help: (dependency: string) => Promise<unknown>; changed: () => Promise<void>; locked: boolean; onDirty: (dirty: boolean) => void }) {
  const [view, setView] = useState<ProjectView>(); const [busy, setBusy] = useState(false); const [status, setStatus] = useState('正在读取项目控制台…'); const [error, setError] = useState('');
  const [name, setName] = useState(''); const [folder, setFolder] = useState(''); const [search, setSearch] = useState(''); const [showArchived, setShowArchived] = useState(false);
  const [draft, setDraft] = useState(''); const [dirty, setDirty] = useState(false); const [plan, setPlan] = useState<CombinationPlan>();
  const [importDirty, setImportDirty] = useState(false);
  const [transferDirty, setTransferDirty] = useState(false);
  const [importersDirty, setImportersDirty] = useState(false);
  const [runtimePathsDirty, setRuntimePathsDirty] = useState(false);
  const [groupId, setGroupId] = useState(''); const [serviceId, setServiceId] = useState(''); const [events, setEvents] = useState<JobEvent[]>([]);
  const [serviceName, setServiceName] = useState(''); const [cwd, setCwd] = useState('.'); const [tool, setTool] = useState('node'); const [argv, setArgv] = useState('[]'); const [port, setPort] = useState('5173'); const [healthPath, setHealthPath] = useState('/'); const [dependency, setDependency] = useState('');
  const active = useRef(false); const mounted = useRef(true); const dirtyRef = useRef(false); const viewRef = useRef<ProjectView | undefined>(undefined); const errorRef = useRef<HTMLDivElement>(null);
  const current = view?.catalog.find(p => p.entity.ref.stableId === view.scope.projectId); const group = view?.groups.find(g => g.id === groupId) ?? view?.groups[0];
  const parsedDraft = (() => { try { return configSchema.parse(JSON.parse(draft)); } catch { return undefined; } })();
  useEffect(() => { dirtyRef.current = dirty; onDirty(dirty || importDirty || transferDirty || importersDirty || runtimePathsDirty); }, [dirty, importDirty, transferDirty, importersDirty, runtimePathsDirty]);
  useEffect(() => { if (error) errorRef.current?.scrollIntoView({ block: 'nearest' }); }, [error]);
  useEffect(() => { void call({ action: 'list' }, '项目控制台已读取'); return () => { mounted.current = false; onDirty(false); }; }, []);
  function edit(text: string) { setDraft(text); setDirty(true); dirtyRef.current = true; setPlan(undefined); setStatus('运行配置草稿未保存；保存后才能检查启动计划'); }
  async function call(payload: ProjectRequest, message: string, poll = false): Promise<void> {
    if (active.current) { if (poll || !mounted.current) return; await new Promise(accept => setTimeout(accept, 100)); return call(payload, message, poll); } active.current = true; if (!poll) { setBusy(true); setError(''); setStatus('正在检查或保存项目操作…'); }
    try {
      const scope = storageViewSchema.parse(await storage()).scope;
      if (payload.action !== 'list' && viewRef.current && JSON.stringify(scope) !== JSON.stringify(viewRef.current.scope)) throw new Error('窗口项目已变化；先读取控制台，草稿尚未提交');
      const command = commandSchema.parse({ protocolVersion: { major: 1, minor: 0 }, commandId: createStableId(), name: 'projects.execute', correlation: { requestId: createStableId() }, issuedAt: new Date().toISOString(), ...scope, payload: projectRequestSchema.parse(payload) });
      const raw = await execute(command); if (raw && typeof raw === 'object' && 'runtimeError' in raw) throw new Error('后台连接失败；重新启动客户端并检查持久日志，不要盲目重复操作');
      const result = commandResultSchema.parse(raw); if (result.commandId !== command.commandId || result.correlation.requestId !== command.correlation.requestId) throw new Error('项目响应关联不匹配；重新读取');
      if (!result.ok) throw new Error(result.error.code + '：' + result.error.message);
      const next = projectViewSchema.parse(result.value); if (!mounted.current) return;
      const nextCurrent = next.catalog.find(p => p.entity.ref.stableId === next.scope.projectId);
      const scopeChanged = JSON.stringify(scope) !== JSON.stringify(next.scope);
      const previous = viewRef.current; const previousSettings = previous?.catalog.find(p => p.entity.ref.stableId === previous.scope.projectId);
      setView(v => ({ ...next, ...(!next.inspection && v?.inspection && !scopeChanged && nextCurrent?.settings?.root === previousSettings?.settings?.root ? { inspection: v.inspection } : {}) })); viewRef.current = next;
      if (!poll) setStatus(message);
      if (payload.action === 'save-config' || !dirtyRef.current && (scopeChanged || !previous || nextCurrent?.settingsVersion !== previousSettings?.settingsVersion)) {
        setDraft(JSON.stringify(nextCurrent?.settings?.config ?? { schemaVersion: 1, services: [] }, null, 2)); setDirty(false); dirtyRef.current = false;
      }
      if (payload.action === 'prepare') setPlan(next.plan); else if (!['list', 'logs', 'inspect'].includes(payload.action)) setPlan(undefined);
      if (payload.action === 'start') { setGroupId(next.groups[0]?.id ?? ''); setServiceId(next.groups[0]?.services[0]?.id ?? ''); setEvents([]); }
      if (payload.action === 'logs') setEvents(old => [...new Map([...old, ...next.events].map(e => [e.sequence, e])).values()].sort((a, b) => a.sequence - b.sequence));
      if (scopeChanged || ['rename', 'archive', 'remove'].includes(payload.action)) await changed();
    } catch (caught) { if (mounted.current && !poll) { setError(String(caught)); setStatus('操作失败；未保存草稿仍保留'); } }
    finally { active.current = false; if (mounted.current && !poll) setBusy(false); }
  }
  useEffect(() => {
    if (!view?.groups.some(g => ['starting', 'ready', 'stopping'].includes(g.state))) return;
    const timer = setInterval(() => void call({ action: 'list' }, '', true), 1000); return () => clearInterval(timer);
  }, [view?.groups.some(g => ['starting', 'ready', 'stopping'].includes(g.state))]);
  function addService() {
    try { const config = configSchema.parse(JSON.parse(draft)); const next = configSchema.parse({ ...config, services: [...config.services, { id: createStableId(), name: serviceName, cwd, tool, argv: JSON.parse(argv), requires: tool === 'node' ? ['node'] : tool === 'git' ? ['git'] : [], dependsOn: dependency ? [dependency] : [], health: { kind: 'http', host: '127.0.0.1', port: Number(port), path: healthPath, timeoutMs: 30000 }, lifetimeMs: 3600000 }] }); edit(JSON.stringify(next, null, 2)); setServiceName(''); }
    catch (error) { setError(String(error) + '；修正服务参数或 JSON 后再添加'); }
  }
  const disabled = busy || locked || importDirty || transferDirty || importersDirty || runtimePathsDirty; const selectedService = group?.services.find(s => s.id === serviceId) ?? group?.services[0];
  return <section className="project-console panel" aria-label="项目管理与运行控制台"><h2>项目管理与运行控制台</h2><p role="status" aria-label="项目控制台状态">{status}</p>
    {locked && <p>资料有未保存编辑；先保存或处理冲突，再切换项目。</p>}{error && <div ref={errorRef}><ErrorNotice next="先读取项目控制台核对已保存状态；检查目录权限、环境及对应服务日志，修正配置后重新检查。">{error}</ErrorNotice></div>}
    <RuntimePathsPanel storage={storage} locked={locked || dirty || busy || importDirty || transferDirty || importersDirty} onDirty={setRuntimePathsDirty} />
    <div className="project-actions"><button className="secondary" disabled={disabled} onClick={() => void call({ action: 'list' }, '项目控制台已读取')}>读取项目控制台</button><button disabled={disabled || dirty} onClick={() => void call({ action: 'open-directory' }, '普通源码目录已打开；已有磁盘文件保留')}>打开源码目录</button></div>
    <ImportersPanel storage={storage} execute={importers} locked={locked || dirty || busy || importDirty || transferDirty} onDirty={setImportersDirty} />
    <TransferPanel storage={storage} execute={transfer} changed={changed} locked={locked || dirty || busy || importDirty || importersDirty} onDirty={setTransferDirty} />
    <ImportPanel storage={storage} execute={importSource} changed={changed} locked={locked || dirty || busy || transferDirty || importersDirty} onDirty={setImportDirty} />
    <details><summary>新建空项目目录</summary><p>创建新的空目录与项目资料范围；可在设计和生成模块创建 React Web / Flutter Android 工程。</p><label>项目名称<input aria-label="项目名称" value={name} onChange={e => setName(e.target.value)} /></label><label>新目录名称<input aria-label="新目录名称" value={folder} onChange={e => setFolder(e.target.value)} /></label><button disabled={disabled || dirty || !name.trim() || !folder.trim()} onClick={() => void call({ action: 'create', name: name.trim(), folder: folder.trim() }, '新项目目录已创建并打开')}>选择父目录并创建</button></details>
    <h3>最近项目与管理目录</h3><label>搜索最近项目<input aria-label="搜索最近项目" value={search} onChange={e => setSearch(e.target.value)} /></label><label><input type="checkbox" checked={showArchived} onChange={e => setShowArchived(e.target.checked)} />显示归档项目</label>
    <ul className="project-catalog">{view?.catalog.filter(p => (showArchived || !p.archived) && (p.entity.name + (p.settings?.root ?? '')).toLowerCase().includes(search.toLowerCase())).map(p => <li key={p.entity.ref.stableId}>
      <button className="secondary" disabled={disabled || dirty} onClick={() => void call({ action: 'select', projectId: p.entity.ref.stableId }, '项目已重新打开')}>{p.entity.name}</button><span>{p.archived ? '已归档' : p.entity.ref.kind === 'project' && 'status' in p.entity ? p.entity.status : ''} · 项目资料范围（历史 iOS 可读）</span><small>{p.settings?.root ?? '尚未绑定源码目录'} · 最近打开 {p.settings?.lastOpenedAt ?? '未打开'}</small></li>)}</ul>
    {!view?.catalog.length && <p>尚无受管理项目；打开普通源码目录，或选择父目录创建空项目。</p>}
    {current && <><h3>当前项目：{current.entity.name}</h3><p className="storage-id">{current.settings?.root ?? '源码目录尚未绑定'} · 配置版本 {current.settingsVersion}</p>
      <div className="project-actions"><button disabled={disabled || dirty} onClick={() => void call({ action: 'bind-directory', expectedVersion: current.settingsVersion }, '源码工作目录已绑定')}>绑定或更换源码目录</button><button disabled={disabled || !current.settings?.root} onClick={() => void call({ action: 'inspect' }, '只读目录与环境探测完成')}>探测项目环境</button></div>
      <details><summary>项目记录与磁盘操作</summary><label>重命名项目<input aria-label="重命名项目" value={name} onChange={e => setName(e.target.value)} /></label>
        <button disabled={disabled || dirty || !name.trim()} onClick={() => void call({ action: 'rename', name: name.trim(), expectedVersion: current.entity.ref.version }, '项目已重命名；磁盘目录未改名')}>保存项目名称</button>
        <button disabled={disabled || dirty} onClick={() => void call({ action: 'archive', archived: !current.archived, expectedVersion: current.entity.ref.version }, current.archived ? '项目归档已恢复' : '项目已归档；源码保留')}>{current.archived ? '恢复归档项目' : '归档项目'}</button>
        <button disabled={disabled || dirty} onClick={() => void call({ action: 'remove', expectedVersion: current.entity.ref.version }, '管理记录已移除；源码和历史资料保留，可重新打开目录恢复')}>移除管理记录（保留源码）</button>
        <button className="secondary" disabled={disabled || dirty} onClick={() => { setBusy(true); setError(''); void trash().then(async value => { if (value && typeof value === 'object' && 'trashed' in value) { setStatus('磁盘目录已移入回收站；管理记录仍保留'); await call({ action: 'inspect' }, '磁盘目录已移入回收站；恢复目录后重新探测'); } else if (value && typeof value === 'object' && 'cancelled' in value) setStatus('磁盘删除已取消'); else throw new Error('目录删除检查失败；先停止运行组合并核对目录保护规则'); }).catch(error => setError(String(error))).finally(() => setBusy(false)); }}>删除磁盘源码（回收站）</button>
      </details>
    </>}
    {view?.inspection && <section aria-label="实际环境与目录识别"><h3>实际环境与目录识别</h3><p>目录 {view.inspection.exists ? '可访问' : '缺失或不可读'} · Git：{view.inspection.git === 'not_git' ? '非 Git 项目（允许使用）' : view.inspection.git === 'repository' ? '仓库' : '工具不可用'} · 应用数量 {view.inspection.apps.length}</p>
      <ul>{view.inspection.apps.map(a => <li key={a.path + a.kind}>{a.name} · {a.path} · {a.kind} · {a.dependenciesInstalled ? '依赖目录存在' : '依赖目录缺失'}<details><summary>读取的脚本（不会自动执行）</summary><pre>{JSON.stringify(a.scripts, null, 2)}</pre></details></li>)}</ul>
      <table><thead><tr><th>环境</th><th>状态与实际结果</th><th>修复入口</th></tr></thead><tbody>{view.inspection.environment.map(e => <tr key={e.name}><td>{e.name}</td><td>{e.state} · {e.message}</td><td>{e.repair}<br />{!(appleExecutionPaused && e.name === 'remote_macos') && <button className="secondary" onClick={() => { void help(e.name).then(() => setStatus('官方安装说明已交给系统浏览器')).catch(error => setError(String(error) + '；复制说明地址并检查默认浏览器')); }}>打开{e.name}安装说明</button>}</td></tr>)}</tbody></table>
      <p>本项目缺失或未验证项：{view.inspection.missing.join(', ') || '当前识别与组合需求无缺失项'}</p><ul>{view.inspection.diagnostics.map((d, i) => <li key={i}>{d}</li>)}</ul>
    </section>}
    {current?.settings?.root && !current.archived && <><h3>前后端运行组合</h3><p>每个服务使用受控工具、参数数组与相对工作目录；依赖健康后启动下一个。安装/构建可在底部任务终端配置、审核并执行，不会自动运行清单脚本。</p>
      <details><summary>新增服务草稿</summary><label>服务名称<input aria-label="服务名称" value={serviceName} onChange={e => setServiceName(e.target.value)} /></label><label>子应用目录<input aria-label="子应用目录" value={cwd} onChange={e => setCwd(e.target.value)} list="project-apps" /></label><datalist id="project-apps">{view?.inspection?.apps.map(a => <option key={a.path + a.kind} value={a.path} />)}</datalist>
        <label>受控工具<select aria-label="组合受控工具" value={tool} onChange={e => setTool(e.target.value)}>{view?.tools.map(t => <option key={t}>{t}</option>)}</select></label><label>服务参数 JSON<input aria-label="服务参数 JSON" value={argv} onChange={e => setArgv(e.target.value)} /></label><label>健康端口<input aria-label="健康端口" type="number" value={port} onChange={e => setPort(e.target.value)} /></label><label>HTTP 健康路径<input aria-label="HTTP 健康路径" value={healthPath} onChange={e => setHealthPath(e.target.value)} /></label>
        <label>先启动的服务<select aria-label="先启动的服务" value={dependency} onChange={e => setDependency(e.target.value)}><option value="">无前置</option>{parsedDraft?.services.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label><button disabled={disabled || !serviceName.trim()} onClick={addService}>添加到配置草稿</button>
      </details>
      <label>运行配置 JSON<textarea aria-label="运行配置 JSON" value={draft} onChange={e => edit(e.target.value)} rows={12} spellCheck={false} /></label>
      <div className="project-actions"><button disabled={disabled || !dirty || !parsedDraft} onClick={() => void call({ action: 'save-config', config: parsedDraft!, expectedVersion: current.settingsVersion }, '运行配置已保存到 SQLite')}>保存运行配置</button><button disabled={disabled || dirty} onClick={() => void call({ action: 'prepare' }, '启动计划检查通过，等待授权')}>检查组合启动计划</button></div>
      {plan && <section aria-label="待授权的组合计划"><h3>待授权的组合计划</h3><ol>{plan.plans.map(p => <li key={p.spec.jobId}><strong>{p.spec.name}</strong><pre>{JSON.stringify(p.commands, null, 2)}</pre></li>)}</ol><p>只允许所选目录与工具；授权程序仍有当前用户权限。健康检查与运行上限见已保存配置。</p><button disabled={disabled || dirty} onClick={() => void call({ action: 'start', plan }, '组合已授权；启动与健康状态持续更新')}>授权并启动组合</button></section>}
    </>}
    {view && view.groups.length > 0 && <section aria-label="运行组合状态"><h3>运行组合状态</h3><label>运行历史<select aria-label="运行历史" value={group?.id ?? ''} onChange={e => { setGroupId(e.target.value); setServiceId(''); setEvents([]); }}>{view.groups.map(g => <option key={g.id} value={g.id}>{g.createdAt} · {states[g.state]}</option>)}</select></label>
      {group && <><h4>{states[group.state]}</h4>{group.state === 'failed' || group.state === 'interrupted' ? <ErrorNotice next="读取对应服务日志，核对原因与副作用；先停止中断恢复项，再修正配置并审核新计划。">{group.message}</ErrorNotice> : <p>{group.message}</p>}<ul>{group.services.map(s => <li key={s.id}>{group.config.services.find(c => c.id === s.id)?.name} · {states[s.state]} · {s.message}{s.exitCode === undefined ? '' : ' · 退出码 ' + s.exitCode}</li>)}</ul>
      <button disabled={disabled || !['starting', 'ready', 'stopping', 'interrupted'].includes(group.state)} onClick={() => void call({ action: 'stop', groupId: group.id }, '组合已停止；持久日志保留')}>停止整个组合</button>
      <label>日志服务<select aria-label="日志服务" value={selectedService?.id ?? ''} onChange={e => { setServiceId(e.target.value); setEvents([]); }}>{group.services.map(s => <option key={s.id} value={s.id}>{group.config.services.find(c => c.id === s.id)?.name}</option>)}</select></label>
      <button disabled={disabled || !selectedService} onClick={() => { setEvents([]); void call({ action: 'logs', groupId: group.id, serviceId: selectedService!.id, after: 0 }, '服务持久日志已读取'); }}>读取服务日志</button>
      <button className="secondary" disabled={disabled || !selectedService} onClick={() => void call({ action: 'logs', groupId: group.id, serviceId: selectedService!.id, after: events.at(-1)?.sequence ?? 0 }, '后续持久日志已读取')}>读取后续日志</button>
      <pre aria-label="组合服务持久日志">{events.map(e => e.kind === 'log' && e.payload && typeof e.payload === 'object' && !Array.isArray(e.payload) && typeof e.payload.text === 'string' ? e.payload.text : `#${e.sequence} ${e.phase} ${JSON.stringify(e.payload)}`).join('\n') || '尚未读取日志。选择服务后读取；启动失败时查看 stderr 与退出码。'}</pre></>}
    </section>}
  </section>;
}
