import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { commandSchema, commandResultSchema, type Command, type EntityRef } from '@everyonecode/contracts';
import { createStableId } from '@everyonecode/domain';
import { storageViewSchema, type StorageView } from '@everyonecode/storage/protocol';
import { defaultLayout, tabs, layoutSchema, previewStatusSchema, workbenchViewSchema, type WorkbenchLayout, type PreviewStatus } from './workbench-protocol.js';
import { StoragePanel } from './storage-panel.js';
import { ErrorNotice } from './error-notice.js';
export function Workbench({ storage, execute, subscribePreview, diagnostics, contracts, runtime, projects, design, documents, memory, structures, api, workflow, planner, debug, orchestrator, refactor, models, git, builds, changes, chat, previewTools, inspector, inspectionSignal, renameSignal, onBackendNavigate, auth }: {
  auth?: (locked: boolean) => ReactNode;
  storage: (command?: Command) => Promise<unknown>; execute: (command: Command) => Promise<unknown>; subscribePreview: (callback: (value: unknown) => void) => () => void;
  inspector?: (locked: boolean, onDirty: (dirty: boolean) => void, selectedObject?: EntityRef) => ReactNode;
  inspectionSignal?: unknown;
  renameSignal?: unknown;
  api?: (locked: boolean, onDirty: (dirty: boolean) => void) => ReactNode;
  workflow?: (locked: boolean, onDirty: (dirty: boolean) => void, selectedObject?: EntityRef) => ReactNode;
  debug?: (locked: boolean, onDirty: (dirty: boolean) => void, selectedObject?: EntityRef, intent?: { id: string; nonce: number }) => ReactNode;
  planner?: (locked: boolean, onDirty: (dirty: boolean) => void) => ReactNode;
  orchestrator?: (locked: boolean, onDirty: (dirty: boolean) => void) => ReactNode;
  refactor?: (locked: boolean, onDirty: (dirty: boolean) => void) => ReactNode;
  onBackendNavigate?: (ref: EntityRef) => void;
  structures?: (locked: boolean, onDirty: (dirty: boolean) => void, selectedObject?: EntityRef) => ReactNode;
  diagnostics: ReactNode; contracts: ReactNode; runtime: ReactNode;
  chat: (locked: boolean, onDirty: (dirty: boolean) => void, selectedObject?: EntityRef) => ReactNode;
  models: (changed: () => Promise<void>, locked: boolean, onDirty: (dirty: boolean) => void) => ReactNode;
  projects: (changed: () => Promise<void>, locked: boolean, onDirty: (dirty: boolean) => void) => ReactNode;
  design: (changed: () => Promise<void>, locked: boolean, onDirty: (dirty: boolean) => void) => ReactNode;
  documents: (changed: () => Promise<void>, locked: boolean, onDirty: (dirty: boolean) => void) => ReactNode;
  memory: (changed: () => Promise<void>, locked: boolean, onDirty: (dirty: boolean) => void, onContinue?: (ref: EntityRef, id: string) => void) => ReactNode;
  git: (locked: boolean, onDirty: (dirty: boolean) => void) => ReactNode;
  builds: (locked: boolean, onDirty: (dirty: boolean) => void) => ReactNode;
  changes: (changed: () => Promise<void>, locked: boolean, onDirty: (dirty: boolean) => void) => ReactNode;
  previewTools: (address: string, active: boolean, locked: boolean, onDirty: (dirty: boolean) => void) => ReactNode;
}) {
  const [view, setView] = useState<StorageView>(); const [layout, setLayout] = useState(defaultLayout); const [ready, setReady] = useState(false);
  const [preview, setPreview] = useState<PreviewStatus>({ state: 'idle', message: '尚未打开预览。启动本地开发服务，再填写地址打开。' });
  const [error, setError] = useState(''); const [status, setStatus] = useState('正在读取工作台…'); const [query, setQuery] = useState(''); const [target, setTarget] = useState(''); const [recordId, setRecordId] = useState('');
  const [url, setUrl] = useState(''); const [storageDirty, setStorageDirty] = useState(false); const [projectDirty, setProjectDirty] = useState(false); const [busy, setBusy] = useState(false);
  const [designDirty, setDesignDirty] = useState(false);
  const [documentDirty, setDocumentDirty] = useState(false);
  const [memoryDirty, setMemoryDirty] = useState(false);
  const [modelsDirty, setModelsDirty] = useState(false);
  const [gitDirty, setGitDirty] = useState(false);
  const [previewDirty, setPreviewDirty] = useState(false);
  const [changesDirty, setChangesDirty] = useState(false);
  const [chatDirty, setChatDirty] = useState(false);
  const [noteDirty, setNoteDirty] = useState(false), [structureDirty, setStructureDirty] = useState(false);
  const [apiDirty, setApiDirty] = useState(false);
  const [workflowDirty, setWorkflowDirty] = useState(false);
  const [debugDirty, setDebugDirty] = useState(false);
  const [debugIntent, setDebugIntent] = useState<{ id: string; nonce: number }>();
  const [plannerDirty, setPlannerDirty] = useState(false);
  const [orchestratorDirty, setOrchestratorDirty] = useState(false);
  const [refactorDirty, setRefactorDirty] = useState(false);
  const annotationDirty = debugDirty || noteDirty || structureDirty || apiDirty || workflowDirty || plannerDirty || refactorDirty || orchestratorDirty;
  const dirty = annotationDirty || storageDirty || projectDirty || designDirty || documentDirty || memoryDirty || gitDirty || previewDirty || modelsDirty || changesDirty || chatDirty;
  const previewHost = useRef<HTMLDivElement>(null); const scopeRef = useRef<StorageView['scope'] | undefined>(undefined); const layoutGeneration = useRef(0); const saveQueue = useRef(Promise.resolve());
  const mounted = useRef(true); const saveRevision = useRef(0);
  const scopeKey = view ? JSON.stringify(view.scope) : 'loading';
  const scopedDirty = useMemo(() => {
    const bind = (setter: (value: boolean) => void) => (value: boolean) => {
      if (JSON.stringify(scopeRef.current) === scopeKey) setter(value);
    };
    return { storage: bind(setStorageDirty), projects: bind(setProjectDirty), design: bind(setDesignDirty), documents: bind(setDocumentDirty), memory: bind(setMemoryDirty), models: bind(setModelsDirty), git: bind(setGitDirty), preview: bind(setPreviewDirty), changes: bind(setChangesDirty), chat: bind(setChatDirty), api: bind(setApiDirty), workflow: bind(setWorkflowDirty), debug: bind(setDebugDirty), planner: bind(setPlannerDirty), orchestrator: bind(setOrchestratorDirty), refactor: bind(setRefactorDirty), structures: bind(setStructureDirty), notes: bind(setNoteDirty) };
  }, [scopeKey]);
  async function request(payload: unknown) {
    const scope = scopeRef.current ?? storageViewSchema.parse(await storage()).scope;
    const command = commandSchema.parse({ protocolVersion: { major: 1, minor: 0 }, name: 'workbench.execute', commandId: createStableId(), correlation: { requestId: createStableId() }, issuedAt: new Date().toISOString(), ...scope, payload });
    const result = commandResultSchema.parse(await execute(command));
    if (result.commandId !== command.commandId || result.correlation.requestId !== command.correlation.requestId) throw new Error('工作台响应不匹配；重新读取布局和资料再操作');
    if (!result.ok) throw new Error(result.error.code + '：' + result.error.message);
    return workbenchViewSchema.parse(result.value);
  }
  const acceptView = useCallback((next: StorageView) => {
    const changed = JSON.stringify(scopeRef.current) !== JSON.stringify(next.scope); scopeRef.current = next.scope; setView(next);
    if (changed) {
      // Child panels belong to the old scope. Their pending reads and cleanup
      // callbacks cannot mark a newly selected project as an unsaved draft.
      for (const clear of [setStorageDirty, setProjectDirty, setDesignDirty, setDocumentDirty, setMemoryDirty, setModelsDirty, setGitDirty, setPreviewDirty, setChangesDirty, setChatDirty, setApiDirty, setWorkflowDirty, setDebugDirty, setPlannerDirty, setOrchestratorDirty, setRefactorDirty, setStructureDirty, setNoteDirty]) clear(false);
      const generation = ++layoutGeneration.current; setReady(false); setRecordId(''); setDebugIntent(undefined); setTarget(next.scope.projectId ?? '');
      void request({ action: 'read' }).then(result => { if (!mounted.current || generation !== layoutGeneration.current) return;
        setLayout(result.layout); setPreview(result.preview); setReady(true); setError(result.preferencesError ?? ''); setStatus('工作台已读取；布局按身份和项目保存');
      }).catch(error => { if (mounted.current && generation === layoutGeneration.current) { setError(String(error) + '；点击重新读取工作台，核对最后保存状态'); setStatus('读取失败'); } });
    }
  }, []);
  useEffect(() => {
    mounted.current = true;
    void storage().then(storageViewSchema.parse).then(acceptView).catch(error => { if (mounted.current) setError(String(error) + '；进入资料标签，读取本地资料并检查迁移副本'); });
    const dispose = subscribePreview(value => { try { setPreview(previewStatusSchema.parse(value)); } catch { setError('预览状态无效；关闭预览再重试'); } });
    return () => { mounted.current = false; dispose(); };
  }, []);
  function change(patch: Partial<WorkbenchLayout>) {
    if (orchestratorDirty && patch.openTabs && !patch.openTabs.includes('并发 Agent')) { setError('先保存或放弃并发任务描述，再关闭标签'); return; }
    if (refactorDirty && patch.openTabs && !patch.openTabs.includes('代码语义改名')) { setError('先保存或放弃改名草稿，再关闭标签'); return; }
    if (debugDirty && patch.openTabs && !patch.openTabs.includes('局部排查')) { setError('先保存或放弃排查编辑，再关闭标签'); return; }
    if (plannerDirty && patch.openTabs && !patch.openTabs.includes('实施计划')) { setError('先保存或放弃实施计划草案，再关闭标签'); return; }
    if (workflowDirty && patch.openTabs && !patch.openTabs.includes('开发流程')) { setError('先保存或放弃流程草稿，再关闭标签'); return; }
    const next = layoutSchema.parse({ ...layout, ...patch }); if (apiDirty && !next.openTabs.includes('接口索引')) { setError('先保存或放弃接口草稿，再关闭标签'); return; } if (structureDirty && !next.openTabs.includes('逻辑结构')) { setError('先保存或放弃人工结构草稿，再关闭结构标签'); return; } setLayout(next); setStatus('正在保存窗口布局…'); const generation = layoutGeneration.current; const revision = ++saveRevision.current;
    saveQueue.current = saveQueue.current.then(async () => {
      if (!mounted.current || generation !== layoutGeneration.current) return;
      try { await request({ action: 'save-layout', layout: next }); if (mounted.current && generation === layoutGeneration.current && revision === saveRevision.current) { setStatus('窗口布局已保存'); setError(''); } }
      catch (error) { if (mounted.current && generation === layoutGeneration.current && revision === saveRevision.current) setError(String(error) + '；当前布局仍在窗口中。重新读取可核对磁盘版本，检查 userData/workbench 的写入权限'); }
    });
  }
  useEffect(() => { if (inspectionSignal && ready && !layout.inspector) change({ inspector: true }); }, [inspectionSignal]);
  useEffect(() => { if(renameSignal&&ready&&!dirty)open('代码语义改名'); },[renameSignal]);
  async function act(work: () => Promise<void>) { setBusy(true); setError(''); try { await work(); } catch (error) { setError(String(error) + '；先重新读取保存状态，再重试'); } finally { setBusy(false); } }
  const showPreview = ready && (layout.activeTab === '项目预览' || layout.split && layout.secondaryTab === '项目预览');
  useEffect(() => {
    if (!view || !ready) return;
    let active = true;
    const update = () => { const r = previewHost.current?.getBoundingClientRect(); const pane = previewHost.current?.parentElement?.getBoundingClientRect(); if (!r || !pane) return;
      const x = Math.max(0, r.x, pane.x); const y = Math.max(0, r.y, pane.y); const width = Math.max(0, Math.min(r.right, pane.right, innerWidth) - x); const height = Math.max(0, Math.min(r.bottom, pane.bottom, innerHeight) - y);
      void request({ action: 'preview-bounds', bounds: { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height), visible: showPreview } }).catch(() => { if (active) setError('预览区域更新失败；关闭预览并重新读取工作台'); });
    };
    update(); const observer = new ResizeObserver(update); if (previewHost.current) observer.observe(previewHost.current); window.addEventListener('resize', update); document.addEventListener('scroll', update, true);
    return () => { active = false; observer.disconnect(); window.removeEventListener('resize', update); document.removeEventListener('scroll', update, true); };
  }, [showPreview, preview.state, layout.split, layout.treeWidth, layout.inspector, layout.inspectorWidth, layout.terminal, layout.logHeight, ready]);
  const record = view?.records.find(r => r.entity.ref.stableId === recordId); const activeProject = view?.projects.find(p => p.id === view.scope.projectId);
  function paneClass(name: WorkbenchLayout['activeTab']) { return 'workbench-tab-content ' + (layout.activeTab === name ? 'primary-pane' : layout.split && layout.secondaryTab === name ? 'secondary-pane' : ''); }
  function open(name: WorkbenchLayout['activeTab']) {
    const visible = (tab: WorkbenchLayout['activeTab']) => layout.activeTab === tab || layout.split && layout.secondaryTab === tab;
    const owners: [WorkbenchLayout['activeTab'], boolean][] = [['资料', storageDirty], ['项目控制台', projectDirty], ['设计模型', designDirty], ['文档中心', documentDirty], ['记忆中心', memoryDirty], ['模型与渠道', modelsDirty], ['Git', gitDirty], ['项目预览', previewDirty], ['变更集', changesDirty], ['Agent 会话', chatDirty], ['接口索引', apiDirty], ['开发流程', workflowDirty], ['局部排查', debugDirty], ['实施计划', plannerDirty], ['并发 Agent', orchestratorDirty], ['代码语义改名', refactorDirty], ['逻辑结构', structureDirty]];
    // Background reads in hidden panels must not prevent navigation. A draft in
    // the pane being left remains protected, including during split view.
    const editing = owners.find(([tab, pending]) => pending && visible(tab) && tab !== name);
    if (editing) { setError('先保存或放弃“' + editing[0] + '”中的编辑，再切换标签'); return; }
    change({ activeTab: name, openTabs: layout.openTabs.includes(name) ? layout.openTabs : [...layout.openTabs, name], ...(layout.secondaryTab === name && layout.activeTab !== name ? { secondaryTab: layout.activeTab } : {}) });
  }
  return <main className="workbench" style={{ '--tree-width': layout.treeWidth + 'px', '--inspector-width': layout.inspectorWidth + 'px', '--log-height': layout.logHeight + 'px' } as CSSProperties}>
    <header className="workbench-header"><div className="mark">E</div><div><p className="eyebrow">EveryoneCode · Windows 工作台</p><h1>开发环境</h1></div><strong>{activeProject?.name ?? '身份级资料'}</strong><span className="workbench-targets">Windows · Web · Android；iOS／Apple 暂停</span></header>
    <div className="workbench-toolbar" aria-label="窗口布局设置">
      <button className="secondary" disabled={busy} onClick={() => void act(async () => { const next = storageViewSchema.parse(await storage()); acceptView(next); const result = await request({ action: 'read' }); setLayout(result.layout); setPreview(result.preview); setReady(true); setError(result.preferencesError ?? ''); setStatus('已重新读取工作台'); })}>重新读取工作台</button>
      <label><input type="checkbox" checked={layout.split} disabled={!ready || layout.openTabs.length < 2} onChange={e => change({ split: e.target.checked, secondaryTab: layout.secondaryTab === layout.activeTab ? layout.openTabs.find(t => t !== layout.activeTab)! : layout.secondaryTab })} />中部分屏</label>
      {layout.split && <label>右侧标签<select aria-label="分屏标签" value={layout.secondaryTab} onChange={e => change({ secondaryTab: e.target.value as WorkbenchLayout['activeTab'] })}>{layout.openTabs.filter(t => t !== layout.activeTab).map(t => <option key={t}>{t}</option>)}</select></label>}
      <label><input type="checkbox" checked={layout.inspector} disabled={!ready || annotationDirty} onChange={e => change({ inspector: e.target.checked })} />属性与上下文</label>
      <label><input type="checkbox" checked={layout.terminal} disabled={!ready} onChange={e => change({ terminal: e.target.checked })} />任务终端区域</label>
      <button className="secondary" disabled={!ready} onClick={() => open('代码视图')}>打开代码视图</button>
      <label>打开标签<select aria-label="打开工作台标签" value="" disabled={!ready} onChange={e => open(e.target.value as WorkbenchLayout['activeTab'])}><option value="">选择区域</option>{tabs.map(t => <option key={t}>{t}</option>)}</select></label>
      <details><summary>区域尺寸</summary><label>对象树宽度<input type="range" aria-label="对象树宽度" min="170" max="330" value={layout.treeWidth} onChange={e => change({ treeWidth: Number(e.target.value) })} /></label><label>属性区宽度<input type="range" aria-label="属性区宽度" min="220" max="380" value={layout.inspectorWidth} onChange={e => change({ inspectorWidth: Number(e.target.value) })} /></label><label>任务区高度<input type="range" aria-label="任务区高度" min="160" max="460" value={layout.logHeight} onChange={e => change({ logHeight: Number(e.target.value) })} /></label></details>
    </div>
    <div className="workbench-status"><span role="status">{status}</span>{error && <ErrorNotice next="按错误中的步骤处理后，点击重新读取工作台；资料和执行日志可以分别读取最后保存状态。">{error}</ErrorNotice>}</div>
    <div className={'workbench-body ' + (layout.inspector ? '' : 'without-inspector')}>
      <aside className="workbench-tree" aria-label="对象导航"><h2>项目与对象</h2><label>搜索项目<input aria-label="搜索项目" value={query} onChange={e => setQuery(e.target.value)} placeholder="当前身份下的项目" /></label>
        <ul role="tree" aria-label="项目对象树">{view?.projects.filter(p => p.name.includes(query)).map(p => <li role="treeitem" key={p.id} aria-selected={p.id === view.scope.projectId}><button className="secondary" onClick={() => { setTarget(p.id); open('资料'); }}>{p.name}{p.id === view.scope.projectId ? ' · 当前' : ''}</button><small>本地项目资料 · Web / Android</small></li>)}</ul>
        {!view?.projects.length && <p>还没有项目。进入项目控制台打开源码目录或新建项目；也可在资料标签创建范围再绑定目录。</p>}
        {view && view.projects.length > 0 && !view.projects.some(p => p.name.includes(query)) && <p>没有匹配的项目。缩短关键词或清除搜索，再从当前身份的项目目录选择。</p>}
        {view && <><label>独立窗口项目<select aria-label="独立窗口项目" value={target} onChange={e => setTarget(e.target.value)}><option value="">选择现有项目</option>{view.projects.map(p => <option value={p.id} key={p.id}>{p.name}</option>)}</select></label><button disabled={!target || busy || dirty} onClick={() => void act(async () => { await request({ action: 'open-window', scope: { identityId: view.scope.identityId, projectId: target } }); setStatus('项目窗口已打开；相同项目将聚焦现有窗口'); })}>打开项目窗口</button></>}
        {dirty && <p>资料有未保存编辑。先完成保存或处理冲突，再打开其他窗口。</p>}
        <h3>当前范围对象</h3><ul role="tree" aria-label="资料对象树">{view?.records.map(r => <li role="treeitem" key={r.entity.ref.stableId} aria-selected={recordId === r.entity.ref.stableId}><button className="secondary" disabled={dirty} title={['page', 'element'].includes(r.entity.ref.kind) ? 'Ctrl 点击查看关联后端' : undefined} onClick={e => { if (e.ctrlKey && onBackendNavigate && ['page', 'element'].includes(r.entity.ref.kind)) { open('接口索引'); onBackendNavigate(r.entity.ref); } else { setRecordId(r.entity.ref.stableId); open('资料'); } }}>{r.entity.name}</button><small>{r.entity.ref.kind} · v{r.entity.ref.version}</small></li>)}</ul>
        {!view?.records.length && <p>当前范围没有资料。读取资料或新建记忆、文档后查看对象属性。</p>}
        <div className="workbench-pending"><h3>模块入口</h3><p>“设计模型”可打开拖拽画布。“Agent 会话”运行当前项目的单 Agent，命令先审阅计划，修改进入变更集。接口和上下文可从对应模块进入；本次开发目标为 Web / Android，iOS／Apple 暂停。</p></div>
      </aside>
      <section className="workbench-center" aria-label="标签与分屏"><div role="tablist" aria-label="工作台标签">{layout.openTabs.map(t => <span key={t}><button role="tab" disabled={!ready} aria-selected={layout.activeTab === t} onClick={() => open(t)}>{t}</button>{layout.openTabs.length > 1 && <button aria-label={'关闭' + t + '标签'} disabled={dirty && ['资料', '项目控制台', '设计模型', '文档中心', '记忆中心', '模型与渠道', 'Agent 会话', 'Git', '远程构建', '变更集'].includes(t)} onClick={() => { const rest = layout.openTabs.filter(n => n !== t); change({ openTabs: rest, activeTab: layout.activeTab === t ? rest[0]! : layout.activeTab, secondaryTab: layout.secondaryTab === t ? rest.find(n => n !== layout.activeTab) ?? rest[0]! : layout.secondaryTab, split: rest.length > 1 && layout.split }); }}>×</button>}</span>)}</div>
        <div className={'workbench-panes ' + (layout.split ? 'split-panes' : '')}>
          <div className={paneClass('资料')} hidden={layout.activeTab !== '资料' && !(layout.split && layout.secondaryTab === '资料')}>{(annotationDirty || chatDirty || changesDirty || modelsDirty || projectDirty || designDirty || documentDirty || memoryDirty || gitDirty || previewDirty) && <p>项目配置或设计草稿未保存；先保存或读取已保存版本，再切换范围。</p>}<div inert={annotationDirty || chatDirty || changesDirty || modelsDirty || projectDirty || designDirty || documentDirty || memoryDirty || gitDirty || previewDirty}><StoragePanel scopeHint={view?.scope} load={storage} onView={acceptView} onDirty={scopedDirty.storage} recordId={recordId} /></div></div>
          <div className={paneClass('项目控制台')} hidden={layout.activeTab !== '项目控制台' && !(layout.split && layout.secondaryTab === '项目控制台')} key={'projects:' + scopeKey}>{projects(async () => { acceptView(storageViewSchema.parse(await storage())); }, annotationDirty || chatDirty || changesDirty || modelsDirty || storageDirty || designDirty || documentDirty || memoryDirty || gitDirty || previewDirty, scopedDirty.projects)}</div>
          <div className={paneClass('账户设置')} hidden={layout.activeTab !== '账户设置' && !(layout.split && layout.secondaryTab === '账户设置')} key={'auth:' + scopeKey}>{auth?.(dirty)}</div>
          <div className={paneClass('设计模型')} hidden={layout.activeTab !== '设计模型' && !(layout.split && layout.secondaryTab === '设计模型')} key={'design:' + scopeKey}>{design(async () => { acceptView(storageViewSchema.parse(await storage())); }, annotationDirty || chatDirty || changesDirty || modelsDirty || storageDirty || projectDirty || documentDirty || memoryDirty || gitDirty || previewDirty, scopedDirty.design)}</div>
          <div className={paneClass('文档中心')} hidden={layout.activeTab !== '文档中心' && !(layout.split && layout.secondaryTab === '文档中心')} key={'documents:' + scopeKey}>{documents(async () => { acceptView(storageViewSchema.parse(await storage())); }, annotationDirty || chatDirty || changesDirty || modelsDirty || storageDirty || projectDirty || designDirty || memoryDirty || gitDirty || previewDirty, scopedDirty.documents)}</div>
          <div className={paneClass('记忆中心')} hidden={layout.activeTab !== '记忆中心' && !(layout.split && layout.secondaryTab === '记忆中心')} key={'memory:' + scopeKey}>{memory(async () => { acceptView(storageViewSchema.parse(await storage())); }, annotationDirty || chatDirty || changesDirty || modelsDirty || storageDirty || projectDirty || designDirty || documentDirty || gitDirty || previewDirty, scopedDirty.memory, (ref, id) => { if (dirty) { setError("先保存或放弃当前编辑，再打开关联问题"); return; } setRecordId(ref.stableId); setDebugIntent({ id, nonce: Date.now() }); open("局部排查"); })}</div>
          <div className={paneClass('模型与渠道')} hidden={layout.activeTab !== '模型与渠道' && !(layout.split && layout.secondaryTab === '模型与渠道')} key={'models:' + scopeKey}>{models(async () => { acceptView(storageViewSchema.parse(await storage())); }, annotationDirty || chatDirty || changesDirty || storageDirty || projectDirty || designDirty || documentDirty || memoryDirty || gitDirty || previewDirty, scopedDirty.models)}</div>
          <div className={paneClass('Git')} hidden={layout.activeTab !== 'Git' && !(layout.split && layout.secondaryTab === 'Git')} key={'git:' + scopeKey}>{git(annotationDirty || chatDirty || changesDirty || modelsDirty || storageDirty || projectDirty || designDirty || documentDirty || memoryDirty || previewDirty, scopedDirty.git)}</div>
          <div className={paneClass('远程构建')} hidden={layout.activeTab !== '远程构建' && !(layout.split && layout.secondaryTab === '远程构建')} key={'builds:' + scopeKey}>{builds(annotationDirty || chatDirty || changesDirty || modelsDirty || storageDirty || projectDirty || designDirty || documentDirty || memoryDirty || gitDirty || previewDirty, () => {})}</div>
          <div className={paneClass('Agent 会话')} hidden={layout.activeTab !== 'Agent 会话' && !(layout.split && layout.secondaryTab === 'Agent 会话')} key={'chat:' + scopeKey}>{chat(annotationDirty || changesDirty || modelsDirty || storageDirty || projectDirty || designDirty || documentDirty || memoryDirty || gitDirty || previewDirty, scopedDirty.chat, record?.entity.ref)}</div>
          <div className={paneClass('变更集')} hidden={layout.activeTab !== '变更集' && !(layout.split && layout.secondaryTab === '变更集')} key={'changes:' + scopeKey}>{changes(async () => { acceptView(storageViewSchema.parse(await storage())); }, annotationDirty || chatDirty || modelsDirty || storageDirty || projectDirty || designDirty || documentDirty || memoryDirty || gitDirty || previewDirty, scopedDirty.changes)}</div>
          <div className={paneClass('接口索引')} hidden={layout.activeTab !== '接口索引' && !(layout.split && layout.secondaryTab === '接口索引')} key={'api:' + scopeKey}>{api?.(plannerDirty || workflowDirty || noteDirty || structureDirty || storageDirty || projectDirty || designDirty || documentDirty || memoryDirty || gitDirty || previewDirty || modelsDirty || changesDirty || chatDirty, scopedDirty.api)}</div>
          <div className={paneClass('开发流程')} hidden={layout.activeTab !== '开发流程' && !(layout.split && layout.secondaryTab === '开发流程')} key={'workflow:' + scopeKey}>{workflow?.(plannerDirty || noteDirty || structureDirty || apiDirty || storageDirty || projectDirty || designDirty || documentDirty || memoryDirty || gitDirty || previewDirty || modelsDirty || changesDirty || chatDirty, scopedDirty.workflow, record?.entity.ref)}</div>
          <div className={paneClass('局部排查')} hidden={layout.activeTab !== '局部排查' && !(layout.split && layout.secondaryTab === '局部排查')} key={'debug:' + scopeKey}>{debug?.(plannerDirty || workflowDirty || noteDirty || structureDirty || apiDirty || storageDirty || projectDirty || designDirty || documentDirty || memoryDirty || gitDirty || previewDirty || modelsDirty || changesDirty || chatDirty, scopedDirty.debug, record?.entity.ref, debugIntent)}</div>
          <div className={paneClass('实施计划')} hidden={layout.activeTab !== '实施计划' && !(layout.split && layout.secondaryTab === '实施计划')} key={'planner:' + scopeKey}>{planner?.(noteDirty || structureDirty || apiDirty || workflowDirty || storageDirty || projectDirty || designDirty || documentDirty || memoryDirty || gitDirty || previewDirty || modelsDirty || changesDirty || chatDirty, scopedDirty.planner)}</div>
          <div className={paneClass('并发 Agent')} hidden={layout.activeTab !== '并发 Agent' && !(layout.split && layout.secondaryTab === '并发 Agent')} key={'orchestrator:' + scopeKey}>{orchestrator?.(noteDirty || structureDirty || apiDirty || workflowDirty || plannerDirty || refactorDirty || storageDirty || projectDirty || designDirty || documentDirty || memoryDirty || gitDirty || previewDirty || modelsDirty || changesDirty || chatDirty, scopedDirty.orchestrator)}</div>
          <div className={paneClass('代码语义改名')} hidden={layout.activeTab !== '代码语义改名' && !(layout.split && layout.secondaryTab === '代码语义改名')} key={'refactor:' + scopeKey}>{refactor?.(plannerDirty || noteDirty || structureDirty || apiDirty || workflowDirty || storageDirty || projectDirty || designDirty || documentDirty || memoryDirty || gitDirty || previewDirty || modelsDirty || changesDirty || chatDirty, scopedDirty.refactor)}</div>
          <div className={paneClass('逻辑结构')} hidden={layout.activeTab !== '逻辑结构' && !(layout.split && layout.secondaryTab === '逻辑结构')} key={'structures:' + scopeKey}>{structures?.(plannerDirty || workflowDirty || noteDirty || storageDirty || projectDirty || designDirty || documentDirty || memoryDirty || gitDirty || previewDirty || modelsDirty || changesDirty || chatDirty, scopedDirty.structures, record?.entity.ref)}</div>
          <div className={paneClass('运行诊断')} hidden={layout.activeTab !== '运行诊断' && !(layout.split && layout.secondaryTab === '运行诊断')}>{diagnostics}</div>
          <div className={paneClass('契约检查')} hidden={layout.activeTab !== '契约检查' && !(layout.split && layout.secondaryTab === '契约检查')}>{contracts}</div>
          <div className={paneClass('项目预览')} hidden={!showPreview}><section className="panel" aria-label="隔离项目预览"><h2>隔离项目预览</h2><label>本地开发地址<input aria-label="本地开发地址" value={url} onChange={e => setUrl(e.target.value)} placeholder="http://127.0.0.1:5173" /></label>
            <button disabled={!url.trim() || busy} onClick={() => void act(async () => { await request({ action: 'open-preview', url: url.trim() }); })}>打开本地预览</button>
            <button className="secondary" onClick={() => void act(async () => { await request({ action: 'close-preview' }); })}>关闭预览</button>
            {preview.state === 'failed' ? <ErrorNotice next="确认本地开发服务已启动，修正地址并重新打开；也可关闭预览回到资料。">{preview.message}</ErrorNotice> : <p role="status">{preview.message}</p>}
          </section><div ref={previewHost} className="preview-host" aria-label="实际项目预览区域">{preview.state !== 'ready' && <p>连接成功后在这里显示实际项目页面。</p>}</div><div key={'preview:' + scopeKey}>{previewTools(url.trim(), showPreview, annotationDirty || chatDirty || storageDirty || projectDirty || designDirty || documentDirty || memoryDirty || gitDirty, scopedDirty.preview)}</div></div>
          <div className={paneClass('代码视图')} hidden={layout.activeTab !== '代码视图' && !(layout.split && layout.secondaryTab === '代码视图')}><section className="panel"><h2>代码视图</h2><p>源码目录尚未绑定。请先在资料中选择项目；项目控制台接入后可打开受控源码。当前可以在属性区查看真实对象 JSON。</p></section></div>
        </div>
      </section>
      {layout.inspector && <aside className="workbench-inspector" aria-label="属性与实际上下文"><h2>属性与上下文</h2><div key={"annotations:" + scopeKey}>{inspector?.(plannerDirty || workflowDirty || structureDirty || storageDirty || projectDirty || designDirty || documentDirty || memoryDirty || gitDirty || previewDirty || modelsDirty || changesDirty || chatDirty, scopedDirty.notes, record?.entity.ref)}</div>{record ? <><h3>{record.entity.name}</h3><p>{record.entity.ref.kind} · v{record.entity.ref.version}</p><p className="storage-id">{record.entity.ref.stableId}</p><pre>{JSON.stringify(record.entity, null, 2)}</pre></> : <p>从左侧选择当前范围对象，查看真实版本和属性。</p>}<h3>实际 AI 上下文</h3><p>Agent 会话标签展示实际提交的消息、文件来源哈希、工具结果和固定模型配置。对象上下文检查器装配确认文档、适用记忆与关联资料，固定来源版本后发送；对象属性不代表已发送资料。</p><p className="storage-id">当前身份：{view?.scope.identityId ?? '待读取'}<br />项目：{view?.scope.projectId ?? '身份级资料'}</p></aside>}
    </div>
    <section className="workbench-bottom" hidden={!layout.terminal} aria-label="任务日志与终端"><div className="workbench-bottom-title"><strong>任务日志与终端</strong><span>受控命令 · 实际进程状态 · 持久日志</span></div><div className="workbench-terminal-content" key={scopeKey}>{runtime}</div></section>
    {!layout.terminal && <p className="workbench-hidden-next">任务区域已隐藏。勾选“任务终端区域”可读取日志、取消或核对恢复状态；隐藏不会终止任务。</p>}
  </main>;
}
