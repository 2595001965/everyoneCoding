import { useEffect, useState } from 'react';
import { commandResultSchema, type Command, type EntityRef } from '@everyonecode/contracts';
import { storageViewSchema, type StorageScope } from '@everyonecode/storage/protocol';
import { debugCommand, viewSchema, type ProblemsView } from '@everyonecode/debugger/protocol';
import { ErrorNotice } from '@everyonecode/ui';
export function ProblemMemoryPanel({ storage, execute, locked, onDirty, onContinue, signal }: { storage: () => Promise<unknown>; execute: (c: Command) => Promise<unknown>; locked: boolean; onDirty: (dirty: boolean) => void; onContinue?: (ref: EntityRef, id: string) => void; signal?: { scope: StorageScope; problems?: ProblemsView } }) {
  const [scope, setScope] = useState<StorageScope>(), [view, setView] = useState<ProblemsView>(), [threshold, setThreshold] = useState('3'), [notes, setNotes] = useState<Record<string, string>>({}), [versions, setVersions] = useState<Record<string, string>>({}), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const dirty = Object.values(notes).some(Boolean) || Object.values(versions).some(Boolean) || Boolean(view && threshold !== String(view.threshold));
  useEffect(() => { onDirty(busy || dirty); }, [busy, dirty]);
  useEffect(() => () => onDirty(false), []);
  useEffect(() => { if (signal?.problems && !dirty && !busy) { setScope(signal.scope); setView(signal.problems); setThreshold(String(signal.problems.threshold)); } }, [signal]);
  async function request(payload: unknown, s = scope) {
    if (!s) throw new Error('先读取问题记忆'); const c = debugCommand(s, payload), result = commandResultSchema.parse(await execute(c));
    if (result.commandId !== c.commandId || result.correlation.requestId !== c.correlation.requestId) throw new Error('响应关联不匹配，先读取原状态');
    if (!result.ok) throw new Error(result.error.issues?.map(i => i.message).join('；') || result.error.message);
    const next = viewSchema.parse(result.value); if (next.problemsError) throw new Error(next.problemsError); if (JSON.stringify(next.scope) !== JSON.stringify(s) || !next.problems) throw new Error('项目或问题契约不匹配'); setView(next.problems); setScope(s); return next.problems;
  }
  async function run(work: () => Promise<unknown>) { setBusy(true); setError(''); try { await work(); } catch (e) { setError(String(e)); } finally { setBusy(false); } }
  const act = (operation: string, key?: string, extra: object = {}) => run(async () => { await request({ action: 'problem', operation, expectedVersion: view!.version, ...(key ? { key } : {}), ...extra }); if (key) { setNotes(n => ({ ...n, [key]: '' })); setVersions(n => ({ ...n, [key]: '' })); } });
  const disabled = locked || busy;
  return <section aria-label="重复排查问题记忆"><h3>重复排查与问题记忆</h3><p>按目标端、稳定对象、问题描述及错误特征精确归组。仅实际修复验收失败计数；取消、超时、未知结果不计数。提示本身不会建立记忆。</p>
    <button disabled={disabled} onClick={() => void run(async () => { const state = storageViewSchema.parse(await storage()); const v = await request({ action: 'read' }, state.scope); if (!view) setThreshold(String(v.threshold)); })}>读取问题记忆与提醒</button>
    {error && <ErrorNotice next="补充保留。重新读取问题状态核对原记忆；同步冲突时核对当前正文和版本后合并，未知结果不重复执行。">{error}</ErrorNotice>}
    <p role="status">{busy ? '正在核对真实验收与保存用户选择…' : view ? `已读取 ${view.groups.length} 个问题，状态 v${view.version}` : '尚未读取问题记忆'}</p>
    {view && <><label>连续失败提醒阈值<input aria-label="连续失败提醒阈值" type="number" min="1" max="20" value={threshold} disabled={disabled} onChange={e => setThreshold(e.target.value)} /></label><button disabled={disabled || !Number.isInteger(Number(threshold)) || Number(threshold) < 1 || Number(threshold) > 20} onClick={() => void act('threshold', undefined, { threshold: Number(threshold) })}>保存提醒阈值</button>
      {view.groups.map(g => <article key={g.key} aria-label={'问题记忆 ' + g.name}><h4>{g.name} · {g.platform} · 连续失败 {g.failures}</h4><p>{g.issue.description}；错误特征：{g.issue.errorSignature}</p><p>对象 {g.target.kind}/{g.target.stableId}；{({ open: '排查中', resolved: '有真实通过记录', reopened: '复发 / 重新打开', archived: '已归档' })[g.lifecycle]}；{g.consent === 'accepted' ? `已同意建立 · 记忆 ${g.memoryId} v${g.memoryVersion}` : g.consent === 'never' ? '该问题不再提醒' : '尚未建立正式记忆'}</p>
        {g.prompt && <div role="alert"><p>同一问题连续失败已达到阈值，是否建立问题记忆？</p><button disabled={disabled} onClick={() => void act('accept', g.key)}>建立问题记忆</button><button disabled={disabled} onClick={() => void act('later', g.key)}>本次不建</button><button disabled={disabled} onClick={() => void act('never', g.key)}>该问题不再提醒</button></div>}
        {g.consent !== 'accepted' && !g.prompt && <button disabled={disabled} onClick={() => void act('remind', g.key)}>恢复该问题提醒</button>}
        <details><summary>复现、失败方案、原因、假设与验证（均可追溯）</summary><pre>{g.body}</pre></details>
        {g.syncError && <ErrorNotice next="已保留用户记忆，以下问题记录仍完整。到记忆中心核对当前正文和版本，再显式合并；历史正文会保留。">{g.syncError}</ErrorNotice>}
        {g.consent === 'accepted' && <><label>根因或重试的新条件<textarea aria-label={'问题补充 ' + g.key} value={notes[g.key] ?? ''} disabled={disabled} onChange={e => setNotes(n => ({ ...n, [g.key]: e.target.value }))} /></label>
          <button disabled={disabled || !notes[g.key] || g.lifecycle !== 'resolved'} onClick={() => void act('resolve', g.key, { note: notes[g.key] })}>依据真实验证保存根因</button>
          <button disabled={disabled || !notes[g.key]} onClick={() => void act('reopen', g.key, { note: notes[g.key] })}>重新打开并记录新条件</button>
          <button disabled={disabled || g.lifecycle === 'archived'} onClick={() => void act('archive', g.key)}>归档问题跟踪</button>
          {g.syncError && <><label>合并前当前记忆版本<input aria-label={'当前记忆版本 ' + g.key} value={versions[g.key] ?? ''} onChange={e => setVersions(n => ({ ...n, [g.key]: e.target.value }))} /></label><button disabled={disabled || !Number.isInteger(Number(versions[g.key])) || Number(versions[g.key]) < 1} onClick={() => void act('merge', g.key, { memoryVersion: Number(versions[g.key]) })}>合并并保留当前手工正文</button></>}
        </>}
        {onContinue && <button disabled={disabled || dirty} onClick={() => onContinue(g.target, g.debugIds.at(-1)!)}>打开关联对象与继续排查</button>}
      </article>)}
      {dirty && <button disabled={busy} onClick={() => { setNotes({}); setVersions({}); setThreshold(String(view.threshold)); }}>放弃未提交问题补充</button>}
    </>}
  </section>;
}
