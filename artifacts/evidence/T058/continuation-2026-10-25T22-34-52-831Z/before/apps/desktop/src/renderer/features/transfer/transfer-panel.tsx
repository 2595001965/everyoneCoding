import { useEffect, useRef, useState } from 'react';
import { commandResultSchema, type Command } from '@everyonecode/contracts';
import { storageViewSchema } from '@everyonecode/storage/protocol';
import { transferCommand, viewSchema, type TransferOptions, type TransferPreview, type TransferView } from '@everyonecode/project-transfer/protocol';
import { ErrorNotice } from '@everyonecode/ui';
import './transfer-panel.css';
export function TransferPanel({ storage, execute, locked, onDirty, changed }: { storage: () => Promise<unknown>; execute: (command: Command) => Promise<unknown>; locked: boolean; onDirty: (value: boolean) => void; changed: () => Promise<void> }) {
  const [view, setView] = useState<TransferView>(), [preview, setPreview] = useState<TransferPreview>();
  const [options, setOptions] = useState<TransferOptions>({ mode: 'full', longTermIds: [], sessions: false, skills: false, tasks: false, git: false });
  const [folder, setFolder] = useState('project-export'), [format, setFormat] = useState<'directory' | 'zip'>('directory'), [remap, setRemap] = useState<'preserve' | 'copy'>('preserve');
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [status, setStatus] = useState('读取导出恢复记录后可预览范围');
  const pending = useRef(false), mounted = useRef(true); const running = Boolean(view?.jobs.some(j => j.state === 'running'));
  useEffect(() => { onDirty(busy || running); }, [busy, running]);
  useEffect(() => { return () => { mounted.current = false; onDirty(false); }; }, []);
  async function act(payload: unknown, poll = false) {
    if (pending.current) return; pending.current = true; if (!poll) { setBusy(true); setError(''); setStatus('正在核对来源、范围与校验；大项目请等待后台结果…'); }
    try {
      const scope = storageViewSchema.parse(await storage()).scope, command = transferCommand(scope, payload);
      let timer: ReturnType<typeof setTimeout> | undefined;
      const raw = await Promise.race([execute(command), new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('等待超时；后台操作可能已接受。读取记录核对，勿重复启动')), 65000); })]).finally(() => clearTimeout(timer));
      if (raw && typeof raw === 'object' && 'runtimeError' in raw) throw new Error('后台连接失败；重开客户端并读取记录核对目标，不盲重试');
      const result = commandResultSchema.parse(raw); if (result.commandId !== command.commandId || result.correlation.requestId !== command.correlation.requestId) throw new Error('响应关联错误；保留目标并重新读取');
      if (!result.ok) throw new Error(result.error.code + '：' + result.error.message);
      const next = viewSchema.parse(result.value); if (!mounted.current) return; setView(next);
      if (next.preview) { setPreview(next.preview); setFormat('directory'); setStatus('预览已完成；核对文件、过滤项与映射后选择父目录执行'); }
      else { if ((payload as { action: string }).action === 'start') setPreview(undefined); setStatus(next.jobs[0]?.message ?? '导出恢复记录已读取'); }
      if ((payload as { action: string }).action === 'adopt') await changed();
    } catch (e) { if (mounted.current) { setError(String(e)); setStatus('操作失败；来源及选项保留，先读取记录核对已保存结果'); } }
    finally { pending.current = false; if (mounted.current) setBusy(false); }
  }
  useEffect(() => { if (!running) return; const timer = setInterval(() => void act({ action: 'read' }, true), 750); return () => clearInterval(timer); }, [running]);
  const disabled = locked || busy || running;
  function update(next: TransferOptions) { setOptions(next); setPreview(undefined); }
  return <section className="panel transfer-panel" aria-label="源码与完整资料导出恢复"><h3>源码与完整资料导出恢复</h3><p role="status" aria-label="导出恢复状态">{status}</p>
    {error && <ErrorNotice next="读取记录和目标目录，处理错误后重新预览；已有目录绝不覆盖，失败部分保留供核对。">{error}</ErrorNotice>}
    <button disabled={busy} onClick={() => void act({ action: 'read' })}>读取导出恢复记录</button>
    <fieldset disabled={disabled}><legend>导出范围</legend><label>导出模式<select aria-label="导出模式" value={options.mode} onChange={e => update({ ...options, mode: e.target.value as TransferOptions['mode'], longTermIds: [], sessions: false, tasks: false, git: false })}><option value="full">完整资料与源码</option><option value="source">普通源码</option></select></label>
      <p>长期记忆可能包含跨项目内容；默认不选，可选择全部或逐项调整。仅保留当前项目的来源链接。</p>
      <p>完整资料包含已导入的历史会话、skill 归档及导入报告。下方会话/skill 选项控制额外附带的运行会话快照和项目目录文件；普通源码模式不附带资料库归档。</p>
      <button disabled={options.mode !== 'full'} onClick={() => update({ ...options, longTermIds: view?.longTerm.map(m => m.id) ?? [] })}>选择全部长期记忆</button>
      {view?.longTerm.map(memory => <label key={memory.id}><input type="checkbox" disabled={options.mode !== 'full'} checked={options.longTermIds.includes(memory.id)} onChange={e => update({ ...options, longTermIds: e.target.checked ? [...options.longTermIds, memory.id] : options.longTermIds.filter(id => id !== memory.id) })} />{memory.name} · v{memory.version}{memory.archived ? '（归档）' : ''}</label>)}
      {(['sessions', 'skills', 'tasks', 'git'] as const).map((key, i) => <label key={key}><input type="checkbox" disabled={options.mode === 'source' && key !== 'skills'} checked={options[key]} onChange={e => update({ ...options, [key]: e.target.checked })} />{['附带会话只读快照', '附带项目 skill 文件（未启用）', '附带任务历史（不重放、不计费）', '附带 Git bundle（完整历史凭据检查）'][i]}</label>)}
      <button onClick={() => void act({ action: 'preview-export', options })}>预览当前项目导出</button>
    </fieldset>
    <fieldset disabled={disabled}><legend>恢复来源</legend><label>身份与 ID 处理<select aria-label="身份与 ID 处理" value={remap} onChange={e => { setRemap(e.target.value as typeof remap); setPreview(undefined); }}><option value="preserve">可用 ID 保留；冲突复制并映射</option><option value="copy">全部复制新 ID 并映射</option></select></label>
      <button onClick={() => void act({ action: 'preview-restore', kind: 'directory', remap })}>选择目录并预览恢复</button><button onClick={() => void act({ action: 'preview-restore', kind: 'zip', remap })}>选择 ZIP 并预览恢复</button>
    </fieldset>
    {preview && <section aria-label="导出恢复清单预览"><h4>{preview.direction === 'export' ? '导出' : '恢复'}清单 · {preview.mode === 'full' ? '完整资料' : '普通源码'}</h4><p>{preview.files.length} 文件 · {preview.bytes} 字节 · {preview.versions} 历史版本</p><p className="storage-id">快照 {preview.sourceHash}</p>
      <ul>{preview.warnings.map(w => <li key={w}>{w}</li>)}</ul><details><summary>文件清单</summary><ul>{preview.files.map(path => <li key={path}>{path}</li>)}</ul></details><details><summary>过滤项（{preview.excluded.length}）</summary><ul>{preview.excluded.map(e => <li key={e.path}>{e.path}：{e.reason}</li>)}</ul></details>
      {preview.mappings.length > 0 && <details open><summary>原 ID → 目标 ID 映射/合并方案</summary><table><thead><tr><th>对象</th><th>原 ID</th><th>目标 ID</th><th>处理</th></tr></thead><tbody>{preview.mappings.map(m => <tr key={m.kind + m.from}><td>{m.kind}</td><td>{m.from}</td><td>{m.to}</td><td>{m.reason}</td></tr>)}</tbody></table></details>}
      <label>新目标名称<input aria-label="导出恢复新目标名称" disabled={disabled} value={folder} onChange={e => setFolder(e.target.value)} maxLength={100} /></label>
      <label>输出格式<select aria-label="导出恢复输出格式" disabled={disabled || preview.direction === 'restore'} value={format} onChange={e => setFormat(e.target.value as typeof format)}><option value="directory">普通目录</option><option value="zip">标准 ZIP</option></select></label>
      <button disabled={disabled || !folder.trim()} onClick={() => void act({ action: 'start', previewId: preview.id, folder, format })}>选择父目录并执行已预览操作</button>
    </section>}
    <ul aria-label="导出恢复任务记录">{view?.jobs.map(job => <li key={job.id}><strong>{({ running: '运行中', completed: '完成', failed: '失败', cancelled: '已取消', interrupted: '中断待核对' })[job.state]}</strong> · {job.completedFiles}/{job.totalFiles} · {job.message}<p className="storage-id">{job.destination}</p>{job.state === 'running' && <button disabled={busy} onClick={() => void act({ action: 'cancel', id: job.id })}>取消导出恢复任务</button>}{['failed', 'cancelled', 'interrupted'].includes(job.state) && <button disabled={disabled} onClick={() => void act({ action: 'verify-recovery', id: job.id })}>核对已写入结果并恢复</button>}{job.state === 'completed' && job.targetScope && <button disabled={disabled} onClick={() => void act({ action: 'adopt', id: job.id })}>打开恢复后的项目</button>}</li>)}</ul>
  </section>;
}
