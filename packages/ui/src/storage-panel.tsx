import { useEffect, useRef, useState } from 'react';
import { commandSchema, contractErrorSchema, entitySchema, toContractError, type Command, type ContractError } from '@everyonecode/contracts';
import { advanceSavedEntity, createStableId, readInspectionResult } from '@everyonecode/domain';
import { storageRequestSchema, storageViewSchema, type StorageRequest, type StorageView, type StoredRecord } from '@everyonecode/storage/protocol';
import { ErrorNotice } from './error-notice.js';

export function StoragePanel({ load, onView, onDirty, recordId, scopeHint }: { load: (command?: Command) => Promise<unknown>; onView?: (view: StorageView) => void; onDirty?: (dirty: boolean) => void; recordId?: string; scopeHint?: StorageView['scope'] }) {
  const [view, setView] = useState<StorageView>(); const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ContractError>(); const [status, setStatus] = useState('点击读取，打开当前机器上的本地资料。');
  const [selected, setSelected] = useState<StoredRecord>(); const [name, setName] = useState(''); const [body, setBody] = useState('');
  const [dirty, setDirty] = useState(false); const [query, setQuery] = useState(''); const [archived, setArchived] = useState(false);
  const [newName, setNewName] = useState(''); const active = useRef(false); const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; }, []);
  useEffect(() => { onDirty?.(dirty); }, [dirty, onDirty]);
  useEffect(() => { if (view && scopeHint && JSON.stringify(view.scope) !== JSON.stringify(scopeHint) && !dirty) void run(); }, [scopeHint?.identityId, scopeHint?.projectId]);
  useEffect(() => { if (recordId && !dirty && view) choose(view.records.find(record => record.entity.ref.stableId === recordId)); }, [recordId]);
  function choose(record?: StoredRecord) { setSelected(record); setName(record?.entity.name ?? ''); setBody(record && 'body' in record.entity ? record.entity.body : ''); setDirty(false); setError(undefined); }
  async function run(request?: StorageRequest, message = '资料已读取', wanted?: string) {
    if (active.current) return; active.current = true; setBusy(true); setError(undefined); setStatus(request?.action === 'save' ? '正在自动保存…' : '正在读取或提交本地事务…');
    try {
      const command = request && view ? commandSchema.parse({ protocolVersion: { major: 1, minor: 0 }, commandId: createStableId(), name: 'storage.execute', identityId: view.scope.identityId,
        projectId: view.scope.projectId, correlation: { requestId: createStableId() }, issuedAt: new Date().toISOString(), payload: storageRequestSchema.parse(request) }) : undefined;
      const raw = await load(command);
      if (!mounted.current) return;
      if (raw && typeof raw === 'object' && 'storageError' in raw) { setError(contractErrorSchema.parse(raw.storageError)); setStatus('操作失败；编辑内容仍保留'); return; }
      let data = raw;
      if (command) {
        const result = readInspectionResult(raw, command);
        if (!result.ok) { setError(result.error); setStatus('操作失败；编辑内容仍保留'); return; }
        data = result.value;
      }
      const next = storageViewSchema.parse(data); setView(next); onView?.(next); setStatus(message); setArchived(next.filter.archived); setQuery(next.filter.query ?? '');
      const id = wanted ?? selected?.entity.ref.stableId;
      choose(next.records.find(record => record.entity.ref.stableId === id));
    } catch (caught) { if (mounted.current) { setError(toContractError(caught)); setStatus('连接或校验失败；编辑内容仍保留'); } }
    finally { active.current = false; if (mounted.current) setBusy(false); }
  }
  async function save() {
    if (!view || !selected || !dirty || busy) return;
    const current = selected.entity;
    try {
      const entity = entitySchema.parse({ ...advanceSavedEntity(current, current.ref.version + 1), name, ...('body' in current ? { body } : {}) });
      await run({ action: 'save', entity, expectedVersion: current.ref.version }, '已自动保存到 SQLite；可以关闭并重新打开客户端');
    } catch (caught) { setError(toContractError(caught)); }
  }
  useEffect(() => {
    if (!dirty || busy || error) return;
    const timer = setTimeout(() => void save(), 600); return () => clearTimeout(timer);
  });
  async function create(kind: 'memory' | 'document') {
    if (!view) return;
    const id = createStableId(); const ref = { ...view.scope, stableId: id, kind, version: 1 };
    const entity = entitySchema.parse({ schemaVersion: 1, ref, name: kind === 'memory' ? '新记忆' : '新文档', body: '',
      ...(kind === 'memory' ? { category: view.scope.projectId ? 'project' : 'long_term', objects: [], status: 'active' } : { documentType: 'other', status: 'draft' }) });
    setArchived(false); setQuery(''); await run({ action: 'save', entity, expectedVersion: 0 }, '资料已创建；编辑后会自动保存', id);
  }
  const key = selected ? { kind: selected.entity.ref.kind, stableId: selected.entity.ref.stableId } : undefined;
  const locked = busy || dirty;
  return <section className="panel storage-panel" aria-label="本地资料与恢复">
    <div className="panel-top"><div><p className="eyebrow">本地持久化</p><h2>本地资料与恢复</h2></div><button disabled={busy} onClick={() => { choose(); void run(undefined); }}>读取本地资料</button></div>
    <p role="status" className="status">{status}</p>
    {error && <ErrorNotice next="版本冲突时先读取已保存版本。迁移失败请保留数据库和迁移副本，检查磁盘权限后重试。响应中断时先重新读取，核对最后成功保存的版本。"><p>{error.code}：{error.message}</p>{error.issues?.map((issue, i) => <p key={i}>{issue.path} — {issue.message}</p>)}
      {dirty && <button onClick={() => void save()} disabled={busy}>保存并重试</button>}</ErrorNotice>}
    {view && <>
      <p className="muted">存储格式 v{view.migration.to} · {view.migration.state} · {view.migration.message}</p>
      {view.migration.backup && <details><summary>迁移前可恢复副本</summary><p className="storage-id">{view.migration.backup}</p></details>}
      <div className="storage-scopes">
        <label>本地身份<select aria-label="本地身份" disabled={locked} value={view.scope.identityId} onChange={event => { choose(); setQuery(''); setArchived(false); void run({ action: 'select-scope', scope: { identityId: event.target.value as StorageView['scope']['identityId'], projectId: null } }, '已切换身份'); }}>{view.identities.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        <label>资料范围<select aria-label="资料范围" disabled={locked} value={view.scope.projectId ?? ''} onChange={event => { choose(); setQuery(''); setArchived(false); void run({ action: 'select-scope', scope: { identityId: view.scope.identityId, projectId: event.target.value as StorageView['scope']['projectId'] || null } }, '已切换项目范围'); }}><option value="">身份级资料</option>{view.projects.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      </div>
      <p className="storage-id">identityId={view.scope.identityId}<br />projectId={view.scope.projectId ?? 'null（明确的身份级范围）'} · 范围修订 {view.revision}</p>
      <div className="storage-actions"><input aria-label="新身份或项目名称" value={newName} onChange={event => setNewName(event.target.value)} placeholder="新身份或项目名称" disabled={locked} />
        <button className="secondary" disabled={locked || !newName.trim()} onClick={() => { choose(); setArchived(false); setQuery(''); void run({ action: 'create-identity', name: newName.trim() }, '已创建本地身份'); }}>创建本地身份</button>
        <button className="secondary" disabled={locked || !newName.trim()} onClick={() => { choose(); setArchived(false); setQuery(''); void run({ action: 'create-project', name: newName.trim() }, '已创建项目资料范围'); }}>创建项目范围</button>
      </div>
      <p className="muted">本地身份用于隔离这台机器上的资料；平台账户请在“账户设置”中登录和管理。本次支持 Web / Android 项目；已有 iOS 资料继续可读和导出，此入口管理持久化资料。</p>
      <div className="storage-actions"><button disabled={locked} onClick={() => void create('memory')}>新建记忆</button><button disabled={locked || !view.scope.projectId} onClick={() => void create('document')}>新建文档</button>
        <input aria-label="检索本地资料" value={query} disabled={locked} onChange={event => setQuery(event.target.value)} placeholder="名称或正文（含中文短词）" />
        <button disabled={locked} className="secondary" onClick={() => { choose(); void run({ action: 'list', archived, ...(query ? { query } : {}) }, '检索完成；仅返回当前范围资料'); }}>检索</button>
        <label><input type="checkbox" checked={archived} disabled={locked} onChange={event => { setArchived(event.target.checked); choose(); void run({ action: 'list', archived: event.target.checked }, event.target.checked ? '已读取归档资料' : '已读取活动资料'); }} />查看归档</label>
      </div>
      <div className="storage-grid"><div><ul className="storage-records">{view.records.map(record => <li key={record.entity.ref.stableId}><button disabled={locked} className={record.entity.ref.stableId === selected?.entity.ref.stableId ? '' : 'secondary'} onClick={() => choose(record)}>{record.entity.name} · {record.entity.ref.kind} · v{record.entity.ref.version}</button></li>)}</ul>{!view.records.length && <p>当前范围没有匹配资料。清除检索词或切换归档范围；也可以新建记忆、文档后编辑。</p>}</div>
      <div>{selected && <>
        <p className="storage-id">稳定 ID：{selected.entity.ref.stableId} · v{selected.entity.ref.version}{selected.archived ? ' · 已归档' : ''}</p>
        <label>资料名称<input aria-label="资料名称" value={name} disabled={busy || selected.archived || !('body' in selected.entity)} onChange={event => { setName(event.target.value); setDirty(true); setError(undefined); setStatus('编辑待自动保存…'); }} /></label>
        {'body' in selected.entity && <label>资料正文<textarea aria-label="资料正文" value={body} disabled={busy || selected.archived} onChange={event => { setBody(event.target.value); setDirty(true); setError(undefined); setStatus('编辑待自动保存…'); }} /></label>}
        <div className="storage-actions"><button className="secondary" disabled={busy} onClick={() => { choose(); void run({ action: 'list', archived: selected.archived }, '已读取最后成功保存的状态', selected.entity.ref.stableId); }}>读取已保存版本</button>
          <button className="secondary" disabled={locked} onClick={() => void run({ action: 'history', key: key! }, '版本历史已读取')}>查看版本</button>
          <button className="secondary" disabled={locked || selected.entity.ref.kind === 'identity' || selected.entity.ref.kind === 'project'} onClick={() => void run({ action: 'archive', key: key!, expectedVersion: selected.entity.ref.version, archived: !selected.archived }, selected.archived ? '已取消归档' : '资料已软归档；历史和关联保留')}>{selected.archived ? '取消归档' : '归档资料'}</button></div>
        <details><summary>查看对象与关联 JSON</summary><pre className="contract-output">{JSON.stringify(selected.entity, null, 2)}</pre></details>
        {view.history?.filter(record => record.entity.ref.stableId === selected.entity.ref.stableId).map(record => <p key={record.entity.ref.version}>v{record.entity.ref.version} · {record.entity.name} <button className="secondary" disabled={locked} onClick={() => void run({ action: 'restore-version', key: key!, version: record.entity.ref.version, expectedVersion: selected.entity.ref.version }, '历史内容已恢复为新版本；当前历史保留')}>恢复 v{record.entity.ref.version}</button></p>)}
      </>}</div></div>
      <div className="storage-actions"><button disabled={locked} onClick={() => void run({ action: 'snapshot', label: `资料快照 ${new Date().toLocaleString('zh-CN')}` }, '当前范围的一致快照已保存')}>保存范围快照</button></div>
      <ul className="storage-records">{view.snapshots.map(snapshot => <li key={snapshot.id}>{snapshot.label} · 修订 {snapshot.revision} <button className="secondary" disabled={locked} onClick={() => void run({ action: 'restore-snapshot', id: snapshot.id, expectedRevision: view.revision }, '快照已恢复；新建资料已归档，历史版本保留')}>恢复此快照</button></li>)}</ul>
    </>}
  </section>;
}
