import { useEffect, useState } from 'react';
import type { ConflictView } from '@everyonecode/git/protocol';
export function ConflictPanel({ view, call, busy, locked, onDirty }: { view?: ConflictView; call: (payload: unknown) => Promise<void>; busy: boolean; locked: boolean; onDirty: (dirty: boolean) => void }) {
  const [content, setContent] = useState(''); const [remove, setRemove] = useState(false); const [dirty, setDirty] = useState(false);
  const [checks, setChecks] = useState('[]'); const [error, setError] = useState('');
  const selected = view?.selected;
  useEffect(() => { setContent(selected?.working ?? ''); setRemove(false); setDirty(false); }, [selected?.fingerprint]);
  useEffect(() => { onDirty(dirty); }, [dirty]);
  useEffect(() => () => onDirty(false), []);
  const invoke = (payload: unknown) => { setError(''); void call(payload); };
  return <section aria-label="Git 冲突与隔离"><h3>冲突与单任务隔离</h3>
    {view?.baseline && <p aria-label="Git 资料基线">资料基线：{view.baseline.branch} · {view.baseline.head} · {view.baseline.state}。{view.baseline.message}</p>}
    <p>先读取冲突，编辑草案并核对真实验证命令。应用与验证经过 ChangeSet；中断后按持久记录恢复。</p>
    <fieldset disabled={busy || locked}><legend>单任务隔离</legend><button onClick={() => invoke({ action: 'isolate', mode: 'worktree' })}>创建固定提交 worktree</button><button onClick={() => invoke({ action: 'isolate', mode: 'copy' })}>创建当前源码独立副本</button><p>目录由后台创建。worktree 使用当前 HEAD；副本包括当前未提交源码，排除依赖、构建缓存与 Git 元数据。</p></fieldset>
    {view?.isolations.map(i => <p key={i.id} aria-label="隔离结果">{i.mode} · {i.state} · {i.root}<br />{i.message}</p>)}
    {view?.paths.length ? <ul>{view.paths.map(path => <li key={path}><button disabled={busy || dirty} onClick={() => invoke({ action: 'conflict-read', path })}>读取三方冲突 {path}</button></li>)}</ul> : <p>当前没有未解决冲突。</p>}
    {selected && <><h4>{selected.path}</h4><div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 12 }}>{(['base','ours','theirs'] as const).map((key, i) => <div key={key}><h4>{['共同基线','当前分支','传入分支'][i]}</h4><pre aria-label={['共同基线内容','当前分支内容','传入分支内容'][i]} style={{ whiteSpace: 'pre-wrap', maxHeight: 260, overflow: 'auto' }}>{selected[key] === null ? '此方不存在文件（删除/新增）' : selected[key]}</pre></div>)}</div>
      <fieldset disabled={busy || locked}><legend>合并结果草案</legend><textarea aria-label="冲突合并结果" rows={10} value={content} onChange={e => { setContent(e.target.value); setDirty(true); }} /><label><input type="checkbox" aria-label="合并结果删除文件" checked={remove} onChange={e => { setRemove(e.target.checked); setDirty(true); }} />结果为删除文件（ChangeSet 会展示删除）</label>
        <button onClick={() => { invoke({ action: 'conflict-draft', path: selected.path, fingerprint: selected.fingerprint, content: remove ? null : content }); setDirty(false); }}>保存人工合并草案</button>
        <button disabled={!view?.configuredAI} onClick={() => invoke({ action: 'conflict-suggest', path: selected.path, fingerprint: selected.fingerprint })}>发送三方源码生成 AI 草案</button><button onClick={() => { setContent(selected.working ?? ''); setDirty(false); }}>取消未保存编辑</button>
      </fieldset><p>AI 草案可编辑，尚未配置真实端点时不可调用；远端未知结果不会自动重试。</p></>}
    <label>冲突验证命令 JSON<textarea aria-label="冲突验证命令 JSON" rows={3} value={checks} disabled={busy} onChange={e => setChecks(e.target.value)} /></label><p>命令在用户项目目录执行，按已注册工具和 Runtime 策略检查；请填写该项目真实构建/测试入口。</p>{error && <p role="alert">{error}</p>}
    {view?.drafts.map(d => <section key={d.id} aria-label={'合并草案 ' + d.id}><h4>{d.conflict.path} · {d.origin} · {d.state}</h4><p>{d.message}</p><pre aria-label="已保存合并草案" style={{ whiteSpace: 'pre-wrap', maxHeight: 180, overflow: 'auto' }}>{d.content === null ? '删除文件' : d.content}</pre>{d.changeSetId && <><p>ChangeSet：{d.changeSetId}；差异、真实日志与验证状态可在变更集中心读取。</p><pre aria-label="此草案实际验证命令">{JSON.stringify(d.checks ?? [], null, 2)}</pre></>}
      <fieldset disabled={busy || locked}><button disabled={d.state !== 'draft'} onClick={() => { try { invoke({ action: 'conflict-plan', id: d.id, checks: JSON.parse(checks) }); } catch { setError('验证命令 JSON 无效；原冲突保留'); } }}>检查此草案 ChangeSet</button><button disabled={d.state !== 'planned'} onClick={() => invoke({ action: 'conflict-apply', id: d.id })}>应用并验证此草案</button><button disabled={!d.changeSetId} onClick={() => invoke({ action: 'conflict-recover', id: d.id })}>核对并恢复此草案</button><button disabled={!['draft','planned'].includes(d.state)} onClick={() => invoke({ action: 'conflict-cancel', id: d.id })}>取消草案并保留原始改动</button><button disabled={busy || !selected || selected.path !== d.conflict.path} onClick={() => { setContent(d.content ?? ''); setRemove(d.content === null); setDirty(true); }}>编辑此草案</button></fieldset>
    </section>)}
  </section>;
}
