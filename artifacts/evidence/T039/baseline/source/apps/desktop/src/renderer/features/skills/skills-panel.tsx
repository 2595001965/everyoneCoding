import { useEffect, useState } from 'react';
import { commandResultSchema, type Command, type EntityRef } from '@everyonecode/contracts';
import { storageViewSchema } from '@everyonecode/storage/protocol';
import { skillCommand, viewSchema, type SkillView, type SkillEntry } from '@everyonecode/skills/protocol';
import { ErrorNotice } from '@everyonecode/ui';
export function SkillsPanel({ storage, execute, locked, onSelection, onDirty }: { storage: () => Promise<unknown>; execute: (c: Command) => Promise<unknown>; locked: boolean; onSelection: (selection: { ref: EntityRef; resources: string[] }[]) => void; onDirty: (dirty: boolean) => void }) {
  const [view, setView] = useState<SkillView>(), [busy, setBusy] = useState(false), [error, setError] = useState(''), [status, setStatus] = useState('先在项目控制台导入 skill，再读取兼容清单'), [aliases, setAliases] = useState<Record<string, string>>({}), [selected, setSelected] = useState<string[]>([]), [paths, setPaths] = useState('');
  useEffect(() => { onSelection((view?.entries ?? []).filter(e => e.ref && selected.includes(e.ref.stableId) && e.enabled && e.invocation.user).map(e => ({ ref: e.ref!, resources: paths.split(/\r?\n/).map(p => p.trim()).filter(Boolean) }))); }, [view, selected, paths]);
  useEffect(() => { onDirty(busy || !!paths || !!selected.length || Object.entries(aliases).some(([id, alias]) => view?.entries.find(e => e.source.stableId === id)?.alias !== alias)); }, [busy, paths, selected, aliases, view]);
  async function act(payload: unknown) { setBusy(true); setError(''); setStatus('正在检查来源、策略和资源…'); try {
    const scope = storageViewSchema.parse(await storage()).scope, c = skillCommand(scope, payload), r = commandResultSchema.parse(await execute(c));
    if (r.commandId !== c.commandId || r.correlation.requestId !== c.correlation.requestId) throw new Error('skill 响应关联不匹配；读取记录核对');
    if (!r.ok) throw new Error(r.error.issues?.map(i => i.message).join('；') || r.error.message);
    const next = viewSchema.parse(r.value); if (JSON.stringify(next.scope) !== JSON.stringify(scope)) throw new Error('skill 范围变化'); setView(next); setSelected([]); setStatus('兼容检查与启用记录已读取；未启用资料不能调用');
  } catch (e) { setError(String(e)); setStatus('操作失败；保留输入，重新读取原记录核对'); } finally { setBusy(false); } }
  const configure = (e: SkillEntry, enabled: boolean) => act({ action: 'configure', source: e.source, ...(e.ref ? { previous: e.ref } : {}), alias: aliases[e.source.stableId] ?? e.alias, enabled });
  return <section className="panel" aria-label="Skill 兼容与调用"><h3>Skill 兼容与调用</h3><p>导入默认禁用。个人范围启用后对当前身份的其他项目可用；项目范围只在本项目可用。同名或不同版本请设置独立别名。正文与资源不授予执行权限；命令仍需逐项审阅，代码改动进入变更集。</p>
    <button className="secondary" disabled={busy || locked} onClick={() => void act({ action: 'read' })}>读取 Skill 兼容清单</button><p role="status">{status}</p>{error && <ErrorNotice next="保留别名和资源路径，读取已保存启用记录；补齐资源或转换原平台依赖后重新导入检查。">{error}</ErrorNotice>}
    {view?.entries.map(e => <article key={e.source.stableId} aria-label={'Skill ' + e.name}><h4>{e.name} · {e.adapter} · {e.version}</h4><p>{e.scope} · {e.compatibility} · {e.enabled ? '已启用' : '未启用'} · 用户调用 {e.invocation.user ? '允许' : '禁止'} / 模型调用 {e.invocation.model ? '允许' : '禁止'}</p><p>来源 {e.source.stableId} v{e.source.version} · 启用记录 {e.ref?.stableId ?? '尚未保存'} v{e.ref?.version ?? 0}</p><p>工具映射：{e.tools.join(', ') || '无可用工具'}；不支持的能力保持禁用。</p>{e.reasons.map((reason, i) => <p key={i}>{reason}</p>)}
      <label>调用别名<input aria-label={'Skill 别名 ' + e.source.stableId} value={aliases[e.source.stableId] ?? e.alias} disabled={busy || locked} onChange={event => setAliases(a => ({ ...a, [e.source.stableId]: event.target.value }))} /></label>
      <button disabled={busy || locked} onClick={() => void configure(e, false)}>检查并保存禁用 {e.name}</button> <button disabled={busy || locked || e.compatibility === 'unavailable'} onClick={() => void configure(e, true)}>启用 {e.name}</button> {e.ref && <button disabled={busy || locked} onClick={() => void configure(e, false)}>禁用 {e.name}</button>}
      <label><input type="checkbox" aria-label={'本次调用 ' + e.name} disabled={busy || locked || !e.enabled || !e.invocation.user || !e.ref} checked={!!e.ref && selected.includes(e.ref.stableId)} onChange={event => setSelected(a => event.target.checked ? [...a, e.ref!.stableId] : a.filter(id => id !== e.ref!.stableId))} />本次用户显式调用（随下方新 Agent 任务发送）</label><details><summary>已归档资源与状态</summary><pre>{JSON.stringify(e.resources, null, 2)}</pre></details>
    </article>)}
    <label>本次额外文本资源（每行一个归档相对路径；正文链接会自动加载）<textarea aria-label="Skill 资源路径" value={paths} disabled={busy || locked} onChange={e => setPaths(e.target.value)} /></label><p>模型只能通过 load_skill 调用已启用且允许模型调用的目录项。正文和必要资源计入实际请求总预算；缺资源、越界、禁用、改版或超预算会阻止加载或发送。改变启用状态后重新固定上下文。</p>
  </section>;
}
