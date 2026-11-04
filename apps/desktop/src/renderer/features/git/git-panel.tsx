import { useEffect, useRef, useState } from 'react';
import { commandSchema, commandResultSchema, type Command } from '@everyonecode/contracts';
import { createStableId } from '@everyonecode/domain';
import { storageViewSchema } from '@everyonecode/storage/protocol';
import { requestSchema, viewSchema, type GitMutation, type GitPrepared, type GitView } from '@everyonecode/git/protocol';
import { ErrorNotice } from '@everyonecode/ui';
import { ConflictPanel } from './conflict-panel.js';
export function GitPanel({ storage, execute, locked, onDirty }: { storage: () => Promise<unknown>; execute: (command: Command) => Promise<unknown>; locked: boolean; onDirty: (dirty: boolean) => void }) {
  const [view, setView] = useState<GitView>(); const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const [status, setStatus] = useState('从已绑定项目读取真实 Git 状态');
  const [conflictDirty, setConflictDirty] = useState(false);
  const [selected, setSelected] = useState<string[]>([]); const [message, setMessage] = useState(''); const [branch, setBranch] = useState('main'); const [target, setTarget] = useState('');
  const [dirty, setDirty] = useState<'cancel' | 'stash' | 'commit'>('cancel'); const [remote, setRemote] = useState('origin'); const [url, setUrl] = useState(''); const [name, setName] = useState(''); const [email, setEmail] = useState(''); const [helper, setHelper] = useState<'inherit' | 'manager' | 'none'>('inherit');
  const [plan, setPlan] = useState<GitPrepared>(); const [diff, setDiff] = useState<{ label: string; text: string }>(); const [history, setHistory] = useState(''); const [revision, setRevision] = useState(''); const [fileHistory, setFileHistory] = useState(''); const [skip, setSkip] = useState(0);
  const mounted = useRef(true); const active = useRef(false); const scopeRef = useRef<GitView['scope'] | undefined>(undefined); const errorRef = useRef<HTMLDivElement>(null);
  // Busy operations and unsaved commit text also prevent changing the project scope.
  useEffect(() => { onDirty(busy || conflictDirty || Boolean(message || plan)); }, [busy, conflictDirty, message, plan]);
  useEffect(() => () => { mounted.current = false; onDirty(false); }, []);
  useEffect(() => { if (error) errorRef.current?.scrollIntoView({ block: 'nearest' }); }, [error]);
  async function command(payload: unknown) {
    const scope = storageViewSchema.parse(await storage()).scope;
    if (scopeRef.current && JSON.stringify(scopeRef.current) !== JSON.stringify(scope)) throw new Error('项目范围已变化；保留说明，重新打开 Git 标签后读取');
    const cmd = commandSchema.parse({ protocolVersion: { major: 1, minor: 0 }, name: 'git.execute', commandId: createStableId(), correlation: { requestId: createStableId() }, issuedAt: new Date().toISOString(), ...scope, payload: requestSchema.parse(payload) });
    const raw = await execute(cmd); if (raw && typeof raw === 'object' && 'runtimeError' in raw) throw new Error('后台失联或结果超时；保留草稿，重启后查看持久任务日志和仓库，不自动重试');
    const result = commandResultSchema.parse(raw); if (result.commandId !== cmd.commandId || result.correlation.requestId !== cmd.correlation.requestId) throw new Error('Git 响应关联不匹配；读取持久日志后再操作');
    if (!result.ok) throw new Error(result.error.message + (result.error.issues?.map(i => '\n' + i.path + '：' + i.message).join('') ?? ''));
    return result.value;
  }
  async function call(payload: unknown) {
    if (active.current) return; active.current = true; setBusy(true); setError(''); setStatus('Git 正在执行；结果和日志由后台保存…');
    try { const request = requestSchema.parse(payload); const next = viewSchema.parse(await command(request)); if (!mounted.current) return; scopeRef.current = next.scope; setView(next); setStatus(next.message); setPlan(next.prepared);
      setSelected(old => old.filter(p => next.files.some(f => f.path === p))); setDiff(request.action === 'diff' && next.diff !== undefined ? { label: (request.staged ? '暂存区' : '工作区') + '差异 · ' + request.path, text: next.diff || '所选区域没有差异' } : undefined); if (next.history !== undefined) setHistory(next.history);
      if (next.suggestion) setMessage(next.suggestion); if (!name) setName(next.identity.name); if (!email) setEmail(next.identity.email);
    } catch (caught) { if (mounted.current) { setError(String(caught)); setStatus('操作失败；说明草稿仍保留，请重新读取实际状态'); setPlan(undefined); setDiff(undefined); } }
    finally { active.current = false; if (mounted.current) setBusy(false); }
  }
  const prepare = (mutation: GitMutation) => { if (locked) { setError('其他面板有未保存资料；先在对应标签保存，或明确读取保存版本，再执行 Git 写入'); return; } void call({ action: 'prepare', mutation }); };
  const blocked = busy || locked || !view; const localTarget = target || view?.branch || branch;
  return <section className="panel" aria-label="Git 可视化操作">
    <div className="panel-top"><h2>Git 源码管理</h2><button disabled={busy} onClick={() => void call({ action: 'read' })}>读取 Git 状态</button></div>
    <p role="status">{status}</p>{busy && <button className="secondary" onClick={() => void command({ action: 'cancel' }).then(() => setStatus('已请求取消；等待后台收尾并读取状态核对'), caught => setError(String(caught)))}>取消当前 Git 操作</button>}
    <div ref={errorRef}>{error && <ErrorNotice next="保留源码、索引和说明；点击读取 Git 状态。冲突可从本页三方视图处理；中断先核对 ChangeSet 与恢复记录，远端结果未知时先在远端核对。">{error}</ErrorNotice>}</div>
    {locked && <p role="alert">其他面板存在未保存资料。切换、合并和拉取前，先在原标签保存或明确读取保存版本；取消可保留草稿。</p>}
    {!view && <p>从项目控制台打开普通源码目录，再读取 Git。所有命令只操作当前绑定仓库。</p>}
    {view && <><p className="storage-id">仓库：{view.root}<br />当前分支：{view.branch || '游离 HEAD / 尚无仓库'} · HEAD：{view.head || '尚无提交'}</p>
      <p>Git 身份：{view.identity.name || '未配置'} &lt;{view.identity.email || '未配置'}&gt; · 凭据辅助器：{view.identity.helperConfigured ? '配置存在' : '未配置'} · 远程授权：未验证。产品 GitHub 登录不会授予仓库推送权限。</p>
      <p>远端：{view.remotes.length ? view.remotes.map(r => r.name + ' ' + r.direction + ' ' + r.url).join('；') : '尚未配置'}</p>
      <ConflictPanel view={view.conflicts} call={call} busy={busy} locked={locked} onDirty={setConflictDirty} />
      {!view.repository && <fieldset disabled={blocked}><legend>建立仓库</legend><label>初始分支<input aria-label="初始分支" value={branch} onChange={e => setBranch(e.target.value)} /></label><button onClick={() => prepare({ action: 'init', branch })}>检查初始化</button><label>克隆地址<input aria-label="克隆地址" value={url} onChange={e => setUrl(e.target.value)} /></label><button onClick={() => prepare({ action: 'clone', url })}>检查克隆到当前空目录</button></fieldset>}
      {view.repository && <>
        <fieldset disabled={busy}><legend>全部变更（{view.files.length}）</legend>{view.files.length ? <ul>{view.files.map(f => <li key={f.path}><label><input type="checkbox" aria-label={'选择文件 ' + f.path} checked={selected.includes(f.path)} onChange={e => setSelected(old => e.target.checked ? [...old, f.path] : old.filter(p => p !== f.path))} />{f.status} {f.path}{f.original && ' ← ' + f.original}</label><button className="secondary" onClick={() => void call({ action: 'diff', path: f.path, staged: false })}>工作区差异 {f.path}</button><button className="secondary" onClick={() => void call({ action: 'diff', path: f.path, staged: true })}>暂存区差异 {f.path}</button></li>)}</ul> : <p>工作区干净</p>}
          <button disabled={locked || !selected.length} onClick={() => prepare({ action: 'stage', paths: selected })}>检查暂存所选</button><button disabled={locked || !selected.length} onClick={() => prepare({ action: 'unstage', paths: selected })}>检查取消暂存所选</button></fieldset>
        {diff && <section aria-label="文件差异审阅"><h3>{diff.label}</h3><pre aria-label="真实文件差异" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxHeight: 420, overflow: 'auto' }}>{diff.text}</pre></section>}
        <fieldset disabled={busy}><legend>提交说明（用户可编辑）</legend><textarea aria-label="Git 提交说明" value={message} onChange={e => { setMessage(e.target.value); setPlan(undefined); }} rows={3} /><button disabled={locked || !message.trim()} onClick={() => prepare({ action: 'commit', message })}>检查提交暂存内容</button><button className="secondary" onClick={() => { setMessage(''); setPlan(undefined); }}>取消说明草稿</button>
          <p>AI：{view.ai.configured ? '端点已配置，可生成可编辑的说明' : '尚未配置端点，可手工填写说明'}。点击建议会把当前暂存差异发送到已配置端点。</p><button disabled={locked || !view.ai.configured} onClick={() => void call({ action: 'suggest', fingerprint: view.fingerprint })}>发送暂存差异并建议说明</button></fieldset>
        <fieldset disabled={blocked}><legend>分支及同步</legend><label>新分支名称<input aria-label="新分支名称" value={branch} onChange={e => setBranch(e.target.value)} /></label><button onClick={() => prepare({ action: 'create-branch', branch })}>检查创建分支</button>
          <label>目标分支<select aria-label="Git 目标分支" value={localTarget} onChange={e => setTarget(e.target.value)}>{view.branches.map(b => <option key={b.name} value={b.name}>{b.name} · {b.upstream || '无跟踪'}</option>)}</select></label>
          <label>本地变更处理<select aria-label="本地变更处理" value={dirty} onChange={e => setDirty(e.target.value as typeof dirty)}><option value="cancel">取消操作并保留变更</option><option value="stash">贮藏（包括未跟踪文件；稍后明确恢复）</option><option value="commit">全部提交保存（使用当前说明）</option></select></label>
          <button onClick={() => prepare({ action: 'switch', branch: localTarget, dirty, ...(message ? { message } : {}) })}>检查切换分支</button><button onClick={() => prepare({ action: 'merge', branch: localTarget, dirty, ...(message ? { message } : {}) })}>检查合并目标分支</button><button onClick={() => prepare({ action: 'delete-branch', branch: localTarget })}>检查删除已合并分支</button>
          <label>远端名称<input aria-label="Git 远端名称" value={remote} onChange={e => setRemote(e.target.value)} /></label><button onClick={() => prepare({ action: 'pull', remote, branch: localTarget, dirty, ...(message ? { message } : {}) })}>检查拉取（仅快进）</button><button onClick={() => prepare({ action: 'push', remote, branch: view.branch })}>检查推送当前分支</button><button onClick={() => prepare({ action: 'stash' })}>检查贮藏</button>
          {view.stashes.map(s => <p key={s.revision}>{s.label}<button onClick={() => prepare({ action: 'apply-stash', revision: s.revision })}>检查恢复贮藏 {s.revision.slice(0, 8)}</button></p>)}
        </fieldset>
        <details><summary>仓库身份、远端与凭据设置</summary><fieldset disabled={blocked}><label>Git 作者<input aria-label="Git 作者" value={name} onChange={e => setName(e.target.value)} /></label><label>Git 邮箱<input aria-label="Git 邮箱" value={email} onChange={e => setEmail(e.target.value)} /></label><label>凭据辅助器<select aria-label="Git 凭据辅助器" value={helper} onChange={e => setHelper(e.target.value as typeof helper)}><option value="inherit">使用操作系统 Git 配置</option><option value="manager">Git Credential Manager</option><option value="none">禁用辅助器</option></select></label><button onClick={() => prepare({ action: 'identity', name, email, helper })}>检查仓库身份设置</button>
          <p>密钥由系统凭据管理器持有；请先在系统 Git 中完成授权。此处不收集密码或密钥，认证失败会保留日志并停止。</p><label>Git 远端地址<input aria-label="Git 远端地址" value={url} onChange={e => setUrl(e.target.value)} /></label><button onClick={() => prepare({ action: 'remote', name: remote, url })}>检查设置远端</button></fieldset></details>
        <fieldset disabled={busy}><legend>提交与文件历史</legend><label>文件历史路径<input aria-label="文件历史路径" value={fileHistory} onChange={e => setFileHistory(e.target.value)} placeholder="留空查看仓库历史" /></label><label>跳过提交数<input aria-label="跳过提交数" type="number" min="0" value={skip} onChange={e => setSkip(Number(e.target.value))} /></label><button onClick={() => void call({ action: 'history', skip, ...(fileHistory ? { path: fileHistory } : {}) })}>查看历史（每页 100）</button><label>提交哈希<input aria-label="Git 提交哈希" value={revision} onChange={e => setRevision(e.target.value)} /></label><button onClick={() => void call({ action: 'detail', revision, ...(fileHistory ? { path: fileHistory } : {}) })}>查看提交详情</button></fieldset>
        {history && <pre aria-label="真实提交历史" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxHeight: 420, overflow: 'auto' }}>{history}</pre>}
      </>}
      {plan && <section aria-label="Git 待执行计划"><h3>核对操作目标</h3><p>{plan.consequence}</p><pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{plan.commands.map(c => 'git ' + c.map(a => JSON.stringify(a)).join(' ')).join('\n')}</pre><button disabled={busy || locked} onClick={() => void call({ action: 'apply', token: plan.token })}>执行已检查的 Git 操作</button><button className="secondary" disabled={busy} onClick={() => setPlan(undefined)}>取消计划</button></section>}
      <p>后台任务数：{view.jobs.length}。任务终端可查看实际命令、退出码和持久日志；中断或远程结果未知时先核对，不能自动重复提交或推送。</p>
    </>}
  </section>;
}
