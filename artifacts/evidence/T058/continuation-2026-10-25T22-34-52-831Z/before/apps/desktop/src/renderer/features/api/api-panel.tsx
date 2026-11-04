import { useEffect, useRef, useState } from 'react';
import { commandResultSchema, type Command } from '@everyonecode/contracts';
import { storageViewSchema } from '@everyonecode/storage/protocol';
import { apiCommand, viewSchema, type ApiView, type Entry } from '@everyonecode/api-index/protocol';
import './api-panel.css';
import {AuthoringPanel} from './authoring-panel.js';
import { BackendPanel, type BackendIntent } from './backend-panel.js';
const timeLabel = { first_discovery: '首次发现', project_record: '人工项目记录（未独立验证）', git_introduction: 'Git 引入记录' };
const matchLabel = { matched: '可靠匹配', candidate: '路径候选，归属待核对', ambiguous: '多个候选', external: '外部接口', dynamic: '动态地址/方法', unsupported: '不支持协议', unmatched: '未匹配' };
export function ApiPanel({ storage, execute, navigate, intent, locked, onDirty }: { storage: () => Promise<unknown>; execute: (command: Command) => Promise<unknown>; navigate: (command: Command) => Promise<unknown>; intent?: BackendIntent; locked: boolean; onDirty: (v: boolean) => void }) {
  const [navigationDirty, setNavigationDirty] = useState(false);
  const [authoringDirty,setAuthoringDirty]=useState(false);
  const [view, setView] = useState<ApiView>(), [busy, setBusy] = useState(false), [dirty, setDirty] = useState(false), [error, setError] = useState(''), [message, setMessage] = useState('读取接口资料…'), [selected, setSelected] = useState(''), [base, setBase] = useState<Entry>();
  const [backendOrigin, setBackendOrigin] = useState(''), [backendFile, setBackendFile] = useState(''), [frontendOrigin, setFrontendOrigin] = useState(''), [settingsDirty, setSettingsDirty] = useState(false), [settingsVersion, setSettingsVersion] = useState(0);
  const [request, setRequest] = useState(''), [response, setResponse] = useState(''), [auth, setAuth] = useState(''), [note, setNote] = useState(''), [time, setTime] = useState(''), [evidence, setEvidence] = useState('');
  const [order, setOrder] = useState('time'), [query, setQuery] = useState(''), [showRemoved, setShowRemoved] = useState(false);
  const mounted = useRef(true), scopeKey = useRef(''), generation = useRef(0), busyRef = useRef(false), dirtyRef = useRef(false);
  const entry = view?.entries.find(e => e.ref.stableId === selected);
  useEffect(() => { onDirty(dirty || settingsDirty || busy || navigationDirty || authoringDirty); dirtyRef.current = dirty || settingsDirty || authoringDirty; }, [dirty, settingsDirty, busy, navigationDirty,authoringDirty]);
  useEffect(() => { mounted.current = true; void act({ action: 'read' }); return () => { mounted.current = false; generation.current++; onDirty(false); }; }, []);
  useEffect(() => { const timer = setInterval(() => { if (!busyRef.current && !dirtyRef.current) void act({ action: 'read' }, true); }, 4000); return () => clearInterval(timer); }, []);
  useEffect(() => { if (!busy || !view) return; const token = generation.current, scope = view.scope; let pending = false; const timer = setInterval(async () => { if (pending) return; pending = true; try { const command = apiCommand(scope, { action: 'read' }), r = commandResultSchema.parse(await execute(command)); if (r.ok && r.commandId === command.commandId && r.correlation.requestId === command.correlation.requestId && mounted.current && token === generation.current) setMessage(viewSchema.parse(r.value).progress); } catch { /* The active command reports timeout/failure without losing drafts. */ } finally { pending = false; } }, 1000); return () => clearInterval(timer); }, [busy]);
  function edit(e: Entry) { setSelected(e.ref.stableId); setBase(e); setRequest(e.manual.request); setResponse(e.manual.response); setAuth(e.manual.auth); setNote(e.manual.note); setTime(''); setEvidence(''); setDirty(false); }
  async function act(payload: unknown, quiet = false) {
    const token = ++generation.current; busyRef.current = true; if (!quiet) { setBusy(true); setError(''); setMessage('正在校验范围、源码与资料版本…'); }
    try {
      const scope = storageViewSchema.parse(await storage()).scope, key = JSON.stringify(scope); if (scopeKey.current && key !== scopeKey.current) throw Error('项目范围变化，返回原项目核对'); scopeKey.current = key;
      const command = apiCommand(scope, payload); let timer: ReturnType<typeof setTimeout> | undefined;
      const raw = await Promise.race([execute(command), new Promise<never>((_, reject) => { timer = setTimeout(() => reject(Error('响应超时，结果未知。先读取已保存索引与进度，再重试')), 120000); })]).finally(() => clearTimeout(timer));
      const r = commandResultSchema.parse(raw); if (r.commandId !== command.commandId || r.correlation.requestId !== command.correlation.requestId) throw Error('响应关联不匹配'); if (!r.ok) throw Error(r.error.issues?.map(i => i.message).join('；') || r.error.message);
      const next = viewSchema.parse(r.value); if (JSON.stringify(next.scope) !== key || JSON.stringify(storageViewSchema.parse(await storage()).scope) !== key) throw Error('响应超出当前范围');
      if (mounted.current && token === generation.current) { setView(next); setMessage(next.progress); if (!settingsDirty) { setBackendFile(next.settings.backendFile); setBackendOrigin(next.settings.backendOrigin); setFrontendOrigin(next.settings.frontendOrigin); setSettingsVersion(next.generation); } }
      return next;
    } catch (e) { if (mounted.current && token === generation.current) { setError(String(e)); setMessage('操作失败；旧索引和当前草稿保留。修正原因后读取最新版本'); } }
    finally { if (mounted.current && token === generation.current) { busyRef.current = false; setBusy(false); } }
  }
  const entries = view?.entries.filter(e => (showRemoved || e.state === 'current') && (e.definition.method + ' ' + e.definition.route).toLowerCase().includes(query.toLowerCase())).slice().sort((a, b) => order === 'time' ? b.time.localeCompare(a.time) : (a.definition.method + a.definition.route).localeCompare(b.definition.method + b.definition.route)) ?? [];
  return <section aria-label="前后端接口索引" className="storage-panel api-index-panel">
    <BackendPanel storage={storage} execute={navigate} intent={intent} locked={locked || dirty || settingsDirty || busy} onDirty={setNavigationDirty} />
    <AuthoringPanel storage={storage} execute={c=>window.everyonecode!.apiAuthoring(c)} context={c=>window.everyonecode!.context(c)} providers={c=>window.everyonecode!.providers(c)} locked={locked||busy||dirty||settingsDirty||navigationDirty} onDirty={setAuthoringDirty}/>
    <h2>前后端接口索引</h2><p>Fastify 直接路由、全对象 route 声明、React fetch/axios 与 Dart http 显式导入子集。未知插件、动态地址及其他协议保留诊断；静态匹配不代表运行验收。</p>
    <div role="status">{message}</div>{error && <p role="alert">{error}。先读取已保存索引，保留草稿后重试。</p>}
    <button disabled={busy} onClick={() => void act({ action: 'read' })}>读取已保存接口</button>
    <button disabled={locked || navigationDirty || busy || dirty || settingsDirty} onClick={() => void act({ action: 'refresh', force: false })}>增量扫描接口</button>
    <button disabled={locked || navigationDirty || busy || dirty || settingsDirty} onClick={() => void act({ action: 'refresh', force: true })}>全量重建接口</button>
    <button disabled={!view || !busy && !view.busy} onClick={() => { void execute(apiCommand(view!.scope, { action: 'cancel' })).catch(e => setError(String(e))); }}>取消后台扫描</button>
    {view?.stale && <p role="alert">源码已变化，旧索引过期。可靠匹配降级，重新扫描后再使用。</p>}
    <fieldset disabled={locked || navigationDirty || busy || dirty || !view?.generation}><legend>后端归属配置</legend>
      <label>后端源文件<select aria-label="接口后端文件" value={backendFile} onChange={e => { setBackendFile(e.target.value); setSettingsDirty(true); }}><option value="">全部（可能多候选）</option>{[...new Set(view?.entries.filter(e => e.state === 'current').map(e => e.definition.source.path))].map(p => <option key={p}>{p}</option>)}</select></label>
      <label>后端 origin<input aria-label="接口后端 origin" placeholder="http://127.0.0.1:3000" value={backendOrigin} onChange={e => { setBackendOrigin(e.target.value); setSettingsDirty(true); }} /></label>
      <label>Web origin<input aria-label="接口 Web origin" placeholder="相对 URL 的真实页面 origin；不同源代理需人工核对" value={frontendOrigin} onChange={e => { setFrontendOrigin(e.target.value); setSettingsDirty(true); }} /></label>
      <button disabled={!settingsDirty} onClick={async () => { const next = await act({ action: 'settings', expectedGeneration: settingsVersion, settings: { backendOrigin, backendFile, frontendOrigin } }); if (next) { setSettingsDirty(false); setSettingsVersion(next.generation); } }}>保存接口归属</button>
      <button disabled={!settingsDirty} onClick={() => { if (view) { setBackendOrigin(view.settings.backendOrigin); setBackendFile(view.settings.backendFile); setFrontendOrigin(view.settings.frontendOrigin); setSettingsVersion(view.generation); } setSettingsDirty(false); }}>放弃归属草稿</button>
      {settingsDirty && view && settingsVersion !== view.generation && <button onClick={() => setSettingsVersion(view.generation)}>采用最新归属版本继续编辑</button>}
    </fieldset>
    <label>搜索接口<input aria-label="搜索接口" value={query} onChange={e => setQuery(e.target.value)} /></label><label>接口排序<select aria-label="接口排序" value={order} onChange={e => setOrder(e.target.value)}><option value="time">按记录时间</option><option value="method">按方法/路径</option></select></label><label><input type="checkbox" checked={showRemoved} onChange={e => setShowRemoved(e.target.checked)} />显示已移除接口</label>
    <div aria-label="接口目录">{entries.map(e => <p key={e.ref.stableId}><button disabled={busy || dirty || settingsDirty} onClick={() => edit(e)}>{e.definition.method} {e.definition.route} · {e.state === 'removed' ? '已移除' : e.definition.confidence === 'static' ? '静态声明' : '待核对'}</button> · HTTP/REST · {timeLabel[e.timeSource]} {e.time}<br />{e.timeEvidence}<br />{e.definition.source.path}:{e.definition.source.displayLine}</p>)}</div>
    {entry && <><h3>{entry.definition.method} {entry.definition.route}</h3><p>身份 {entry.ref.stableId} · v{entry.ref.version} · {entry.definition.server}</p>
      <button disabled={busy} onClick={() => void act({ action: 'locate', source: entry.definition.source })}>查看接口定义源码</button>
      <button disabled={locked || busy || dirty || settingsDirty || entry.state !== 'current'} onClick={async () => { const next = await act({ action: 'git-time', id: entry.ref.stableId, expectedVersion: entry.ref.version }); const e = next?.entries.find(e => e.ref.stableId === selected); if (e) edit(e); }}>核验 Git 引入时间</button>
      <p>鉴权：{entry.manual.auth || entry.definition.auth}</p><pre aria-label="接口声明类型">请求：{entry.definition.request}{'\n'}响应：{entry.definition.response}</pre>
      <details><summary>处理函数与直接函数依赖</summary>{entry.definition.dependencies.map((d, i) => <p key={i}>{d.role} → {d.name} · {d.source.path}:{d.source.displayLine}<button onClick={() => void act({ action: 'locate', source: d.source })}>查看函数源码</button></p>)}<p>只解析可绑定的直接函数，不推断动态分派、ORM语义或整个服务层；人工补充剩余关系。</p></details>
      <h4>调用方</h4><div aria-label="接口调用方">{view?.calls.filter(c => c.candidates.includes(entry.ref.stableId)).map(c => <p key={c.call.key}>{c.call.platform} · {c.call.owner} · {c.call.event || '事件关系待核对'} → {c.call.method} {c.call.url} [{matchLabel[c.state]}]<br />{c.call.source.path}:{c.call.source.displayLine} · 关联对象 {c.objects.length}<button onClick={() => void act({ action: 'locate', source: c.call.source })}>查看调用源码</button></p>)}</div>
      <fieldset disabled={locked || navigationDirty || busy || settingsDirty || entry.state !== 'current'}><legend>人工补全（扫描保留）</legend>{[['请求类型补充',request,setRequest],['响应类型补充',response,setResponse],['鉴权补充',auth,setAuth],['接口备注',note,setNote],['可靠项目时间 ISO',time,setTime],['项目时间来源',evidence,setEvidence]].map(([label,value,setter]) => <label key={label as string}>{label as string}<textarea aria-label={label as string} value={value as string} maxLength={label === '鉴权补充' ? 1000 : label === '可靠项目时间 ISO' ? 100 : label === '项目时间来源' ? 2000 : 10000} onChange={e => { (setter as (s: string) => void)(e.target.value); setDirty(true); }} /></label>)}
        <button disabled={!dirty || !base} onClick={async () => { const next = await act({ action: 'manual', id: selected, expectedVersion: base!.ref.version, request, response, auth, note, time, evidence }); const e = next?.entries.find(e => e.ref.stableId === selected); if (e) edit(e); }}>保存接口补充</button>
        <button disabled={!dirty} onClick={() => edit(entry)}>放弃接口草稿</button>
        {base && base.ref.version !== entry.ref.version && <button onClick={() => setBase(entry)}>采用最新接口版本继续编辑草稿</button>}
      </fieldset></>}
    <details><summary>全部客户端调用与不完整识别</summary>{view?.calls.map(c => <p key={c.call.key}>{c.call.platform} · {c.call.owner} · {c.call.method} {c.call.url || '(动态)'} [{matchLabel[c.state]}] · {c.call.source.path}:{c.call.source.displayLine}<br />{c.call.request} / {c.call.response}</p>)}{view?.diagnostics.map((d, i) => <p key={i}>{d}</p>)}</details>
    <details open><summary>运行时请求核对</summary><p>Web 开发预览自动记录 Chromium 真实 Fetch/XHR 的方法、无查询地址、状态和内容类型。手工记录另标来源；不保存 body/header/cookie 值；选中对象仅表示观察范围。</p>{view?.observations.map(o => <p key={o.observation.id}>{o.observation.source} · {o.observation.method} {o.observation.url} · HTTP {o.observation.status ?? '未知'} · {o.observation.failed ?? ''} · {o.observation.contentType ?? '数据类型未知'} · 鉴权头{o.observation.authorization === 'present' ? '存在（值未保存）' : '未知'} [{matchLabel[o.state]}]</p>)}</details>
    {view?.located && <pre aria-label="接口源码摘录">{view.located.source.path} · {view.located.source.revision}{'\n'}{view.located.excerpt}</pre>}
  </section>;
}
