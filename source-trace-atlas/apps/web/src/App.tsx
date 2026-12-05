import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { paymentScenarios, routeKey, runResults } from '@atlas/contracts';
import type { BuildGraph, BuildSummary, PaymentScenario, ProjectBuildSummary, RouteEntry, RunDetail, RunResult, RunSummary, SourceEdge, SourceFile, SourceNode, TimelineEntry } from '@atlas/contracts';
import { getBuilds, getGraph, getLiveProject, getRun, getRunResults, getRuns, getSource, httpDeadlineMs, HttpError, waitForRun } from './client.js';
import type { RunIdentity } from './client.js';
import { abbreviatedId, clock, edgeLabel, eventName, nodeLabels, paymentLabels, resultLabel } from './labels.js';
import { layoutGraph } from './graph-layout.js';
import { OpenProject } from './OpenProject.js';
import { SourceGraph } from './SourceGraph.js';
import { SourcePanel } from './SourcePanel.js';
import type { SourceSelection } from './SourcePanel.js';
import { Timeline } from './Timeline.js';

interface DemoReply {
  status?: RunResult;
  sku?: string;
  available?: number;
  held?: number;
}

interface DemoResult {
  status: number;
  label: string;
  buildId?: string;
  traceId?: string;
}

type GraphState = { buildId: string; graph?: BuildGraph; error?: 'missing' | 'query' };
type RunState = { key: string; detail?: RunDetail; error?: boolean };
type FileState = { key: string; file?: SourceFile; error?: boolean };
type ProjectSelection = { projectId: string; buildId: string };

const requestKey = (run: RunIdentity) => `${run.buildId}/${run.traceId}`;
const demoProjectId = 'demo';
const allRoutes = '*';
const noRoutes: RouteEntry[] = [];
const projectSelectionKey = 'source-trace-atlas.project';
const demoSelection: ProjectSelection = { projectId: demoProjectId, buildId: '' };

function readProjectSelection(): ProjectSelection | undefined {
  try {
    const stored = window.localStorage.getItem(projectSelectionKey);
    if (!stored) return;
    const value: unknown = JSON.parse(stored);
    if (typeof value === 'string' && value) return { projectId: value, buildId: '' };
    if (typeof value !== 'object' || value === null || !('projectId' in value) ||
      typeof value.projectId !== 'string' || !value.projectId) return;
    return { projectId: value.projectId, buildId: 'buildId' in value && typeof value.buildId === 'string' ? value.buildId : '' };
  } catch {
    // 浏览器禁用存储或已保存的值无效时，沿用默认项目。
  }
}

function describeRoutes(routes: RouteEntry[], graph: BuildGraph | undefined) {
  const counts = new Map<string, number>();
  for (const route of routes) {
    const key = routeKey(route.method, route.route);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const hasDuplicates = counts.size < routes.length;
  const filePaths = new Map(hasDuplicates ? graph?.files.map(file => [file.fileId, file.path]) : undefined);
  const entryFiles = new Map<string, string>();
  if (hasDuplicates && graph) {
    for (const edge of graph.edges) {
      if (edge.kind === 'entry') entryFiles.set(edge.edgeId, edge.location.fileId);
    }
  }
  const repeatedLabels = new Set<string>();
  return routes.map(entry => {
    const key = routeKey(entry.method, entry.route);
    if (counts.get(key) === 1) return { entry, key, value: key, label: key };
    const path = filePaths.get(entryFiles.get(entry.entryEdgeId) ?? '');
    const label = `${key} · ${path ?? abbreviatedId(entry.entryEdgeId)}`;
    const distinctLabel = repeatedLabels.has(label) ? `${label} · ${abbreviatedId(entry.entryEdgeId)}` : label;
    repeatedLabels.add(label);
    return { entry, key, value: entry.entryEdgeId, label: distinctLabel };
  });
}

interface AppProps {
  fetcher?: typeof fetch;
}

export function App({ fetcher = globalThis.fetch }: AppProps) {
  const [liveMode] = useState(() => new URLSearchParams(window.location.search).get('live') === '1');
  const [followLive, setFollowLive] = useState(liveMode);
  const [liveBuild, setLiveBuild] = useState<ProjectBuildSummary>();
  const [liveError, setLiveError] = useState('');
  const [builds, setBuilds] = useState<BuildSummary[]>();
  const [buildError, setBuildError] = useState(false);
  const [{ projectId, buildId }, setProject] = useState<ProjectSelection>(demoSelection);
  const [routeId, setRouteId] = useState('');
  const [fullGraph, setFullGraph] = useState(false);
  const [graphState, setGraphState] = useState<GraphState>();
  const [filterRoute, setFilterRoute] = useState('');
  const [filterResult, setFilterResult] = useState<RunResult | ''>('');
  const [resultOptions, setResultOptions] = useState<{ projectId: string; route: string; values: RunResult[]; failed?: boolean }>();
  const [runs, setRuns] = useState<RunSummary[]>();
  const [listError, setListError] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [selectedRun, setSelectedRun] = useState<RunIdentity>();
  const [runState, setRunState] = useState<RunState>();
  const [selection, setSelection] = useState<SourceSelection>();
  const [fileState, setFileState] = useState<FileState>();
  const [sku, setSku] = useState('SKU-A');
  const [qty, setQty] = useState('1');
  const [scenario, setScenario] = useState<PaymentScenario>('success');
  const [working, setWorking] = useState(false);
  const [demoResult, setDemoResult] = useState<DemoResult>();
  const [demoMessage, setDemoMessage] = useState('');
  const currentDemo = useRef<AbortController>(undefined);
  const completedDemo = useRef<RunDetail>(undefined);
  const buildListRequest = useRef<AbortController>(undefined);
  const restoreProjectSelection = useRef(true);

  const demoProject = projectId === demoProjectId;
  const projects = new Map(builds?.flatMap(build => build.projectId && build.projectName ? [[build.projectId, build.projectName]] : []));
  const projectBuilds = builds?.filter(build => (build.projectId ?? demoProjectId) === projectId);
  const activeGraphState = graphState?.buildId === buildId ? graphState : undefined;
  const graph = activeGraphState?.graph;
  const activeRunKey = selectedRun ? requestKey(selectedRun) : undefined;
  const activeRunState = runState?.key === activeRunKey ? runState : undefined;
  const run = activeRunState?.detail;
  const selectedFileId = selection?.location?.fileId ?? selection?.fileId;
  const activeFileKey = selectedFileId ? `${buildId}/${selectedFileId}` : undefined;
  const activeFileState = fileState?.key === activeFileKey ? fileState : undefined;
  const activeBuild = projectBuilds?.find(build => build.buildId === buildId);
  const routes = graph?.routes ?? activeBuild?.routes ?? noRoutes;
  const routeOptions = useMemo(() => describeRoutes(routes, graph), [routes, graph]);
  const routesForFilter = [...new Set([
    ...(demoProject ? ['/orders', '/inventory/:sku'] : []),
    ...(projectBuilds ?? []).flatMap(build => build.routes.map(route => route.route)),
  ])];
  const runRequest = run?.timeline.find(event => event.kind === 'request');
  const runRoute = runRequest && routeOptions.find(option => option.entry.entryEdgeId === runRequest.entryEdgeId);
  const graphFile = routeId.startsWith('file:') ? graph?.files.find(file => `file:${file.fileId}` === routeId) : undefined;
  const activeRouteOption = routeId === allRoutes || graphFile ? undefined : runRoute ??
    routeOptions.find(option => option.value === routeId || option.key === routeId) ?? (demoProject ? routeOptions[0] : undefined);
  const activeRoute = activeRouteOption?.entry;
  const entryEdgeId = activeRoute?.entryEdgeId ?? '';
  const showFull = fullGraph || !activeRoute;
  const layout = useMemo(() => graph && layoutGraph(graph, entryEdgeId, showFull, graphFile?.fileId), [graph, entryEdgeId, showFull, graphFile?.fileId]);
  const currentOptions = resultOptions?.projectId === projectId && resultOptions.route === filterRoute ? resultOptions : undefined;
  const availableResults = demoProject ? runResults : currentOptions?.values ?? [];
  const emptyGraphMessage = activeGraphState?.error === 'query' ? '查询源码图失败。' :
    activeGraphState?.error === 'missing' || run?.mappingStatus === 'snapshot_missing' ? '缺少此构建的源码快照。' :
    buildError ? '查询构建列表失败。' : buildId || !builds ? '正在读取源码结构…' : '暂无已登记的构建。';

  useEffect(() => {
    if (!liveMode) return;
    const controller = new AbortController();
    let timer: number | undefined;
    async function scan() {
      try {
        const build = await getLiveProject(fetcher, controller.signal);
        if (controller.signal.aborted) return;
        setLiveBuild(current => current?.buildId === build.buildId ? current : build);
        setBuilds(current => current?.some(candidate => candidate.buildId === build.buildId) ? current : [build, ...(current ?? [])]);
        setLiveError('');
      } catch (error) {
        if (!controller.signal.aborted) setLiveError(error instanceof Error ? error.message : '无法更新源码图谱');
      } finally {
        if (!controller.signal.aborted) timer = window.setTimeout(() => void scan(), 1500);
      }
    }
    void scan();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [fetcher, liveMode]);

  useEffect(() => {
    if (!followLive || !liveBuild) return;
    setProject({ projectId: liveBuild.projectId, buildId: liveBuild.buildId });
    setSelectedRun(undefined);
    setRunState(undefined);
    setSelection(undefined);
  }, [followLive, liveBuild]);

  useEffect(() => {
    const controller = new AbortController();
    buildListRequest.current = controller;
    getBuilds(fetcher, controller.signal).then(available => {
      if (controller.signal.aborted) return;
      const remembered = restoreProjectSelection.current ? readProjectSelection() : undefined;
      const requested = restoreProjectSelection.current ? new URLSearchParams(window.location.search).get('project') : null;
      restoreProjectSelection.current = false;
      setBuilds(current => liveMode && current ? [...current, ...available.filter(build => !current.some(candidate => candidate.buildId === build.buildId))] : available);
      setBuildError(false);
      if (liveMode) return;
      setProject(current => {
        if (current.buildId) return current;
        const preferred = requested && (requested === demoProjectId || available.some(build => build.projectId === requested)) ?
          { projectId: requested, buildId: remembered?.projectId === requested ? remembered.buildId : '' } : remembered ?? current;
        const projectBuilds = available.filter(build => (build.projectId ?? demoProjectId) === preferred.projectId);
        const first = projectBuilds.find(build => build.buildId === preferred.buildId) ?? projectBuilds[0] ??
          available.find(build => !build.projectId);
        return first ? { projectId: first.projectId ?? demoProjectId, buildId: first.buildId } : demoSelection;
      });
    }, () => { if (!controller.signal.aborted) setBuildError(true); });
    return () => controller.abort();
  }, [fetcher, liveMode, refresh]);

  useEffect(() => {
    if (!builds) return;
    try {
      if (activeBuild) window.localStorage.setItem(projectSelectionKey, JSON.stringify({ projectId, buildId }));
      else if (!buildId) window.localStorage.removeItem(projectSelectionKey);
    } catch {
      // 存储不可用时，当前会话仍可切换项目。
    }
  }, [activeBuild, buildId, builds, projectId]);

  useEffect(() => {
    if (!builds) return;
    const url = new URL(window.location.href);
    if (url.searchParams.get('project') === projectId) return;
    url.searchParams.set('project', projectId);
    window.history.replaceState(window.history.state, '', url);
  }, [builds, projectId]);

  useEffect(() => {
    if (!buildId) return;
    const controller = new AbortController();
    getGraph(fetcher, buildId, controller.signal).then(value => {
      if (!controller.signal.aborted) setGraphState({ buildId, graph: value });
    }, error => {
      if (!controller.signal.aborted) setGraphState({ buildId, error: error instanceof HttpError && error.status === 404 ? 'missing' : 'query' });
    });
    return () => controller.abort();
  }, [buildId, fetcher, refresh]);

  useEffect(() => {
    const controller = new AbortController();
    setRuns(undefined);
    setListError(false);
    getRuns(fetcher, projectId, filterRoute, filterResult, controller.signal).then(value => {
      if (!controller.signal.aborted) setRuns(value);
    }, () => { if (!controller.signal.aborted) setListError(true); });
    return () => controller.abort();
  }, [fetcher, projectId, filterRoute, filterResult, refresh]);

  useEffect(() => {
    if (demoProject) return;
    const controller = new AbortController();
    getRunResults(fetcher, projectId, filterRoute, controller.signal).then(values => {
      if (!controller.signal.aborted) setResultOptions({ projectId, route: filterRoute, values });
    }, () => {
      if (!controller.signal.aborted) setResultOptions({ projectId, route: filterRoute, values: [], failed: true });
    });
    return () => controller.abort();
  }, [demoProject, fetcher, projectId, filterRoute, refresh]);

  useEffect(() => {
    if (!selectedRun || !activeRunKey) return;
    const cached = completedDemo.current;
    if (cached && requestKey(cached) === activeRunKey) {
      setRunState({ key: activeRunKey, detail: cached });
      completedDemo.current = undefined;
      return;
    }
    const controller = new AbortController();
    getRun(fetcher, selectedRun, controller.signal).then(detail => {
      if (!controller.signal.aborted) setRunState({ key: activeRunKey, detail });
    }, () => { if (!controller.signal.aborted) setRunState({ key: activeRunKey, error: true }); });
    return () => controller.abort();
  }, [activeRunKey, fetcher, selectedRun]);

  useEffect(() => {
    if (!buildId || !selectedFileId || !activeFileKey) return;
    const controller = new AbortController();
    getSource(fetcher, buildId, selectedFileId, controller.signal).then(file => {
      if (!controller.signal.aborted) setFileState({ key: activeFileKey, file });
    }, () => { if (!controller.signal.aborted) setFileState({ key: activeFileKey, error: true }); });
    return () => controller.abort();
  }, [activeFileKey, buildId, fetcher, selectedFileId]);

  useEffect(() => () => currentDemo.current?.abort(), []);

  function cancelDemo() {
    currentDemo.current?.abort();
    currentDemo.current = undefined;
    setWorking(false);
    setDemoMessage('');
  }

  function selectRun(identity: RunIdentity, route: string) {
    setFollowLive(false);
    setSelectedRun(identity);
    setProject(current => ({ ...current, buildId: identity.buildId }));
    setRouteId(route);
    setSelection(undefined);
  }

  function resetStaticSelection() {
    cancelDemo();
    completedDemo.current = undefined;
    setRouteId('');
    setSelectedRun(undefined);
    setRunState(undefined);
    setSelection(undefined);
  }

  function selectStaticBuild(next: string) {
    setFollowLive(liveMode && next === liveBuild?.buildId);
    resetStaticSelection();
    setProject(current => ({ ...current, buildId: next }));
  }

  function selectProject(next: string, nextBuild?: string) {
    setFollowLive(liveMode && next === liveBuild?.projectId);
    restoreProjectSelection.current = false;
    resetStaticSelection();
    const first = builds?.find(build => (build.projectId ?? demoProjectId) === next);
    setProject({ projectId: next, buildId: nextBuild ?? first?.buildId ?? '' });
    setFullGraph(false);
    setFilterRoute('');
    setFilterResult('');
    setRuns(undefined);
    setListError(false);
    setDemoResult(undefined);
  }

  function openProject(build: ProjectBuildSummary) {
    buildListRequest.current?.abort();
    setBuilds(available => [build, ...(available ?? []).filter(candidate => candidate.buildId !== build.buildId)]);
    setBuildError(false);
    selectProject(build.projectId, build.buildId);
    setRefresh(version => version + 1);
  }

  function selectStaticRoute(next: string) {
    cancelDemo();
    setRouteId(next);
    setSelectedRun(undefined);
    setRunState(undefined);
    setSelection(undefined);
  }

  const selectEdge = useCallback((edge: SourceEdge, eventId?: string) => {
    const name = edgeLabel(edge, graph?.nodes.find(node => node.nodeId === edge.to));
    const subtitle = edge.kind === 'call' ? '调用位置' : edge.kind === 'branch' ? '分支出口' : '路由注册';
    setSelection({ title: name, subtitle, location: edge.location, edgeId: edge.edgeId, eventId });
  }, [graph]);

  function selectNode(node: SourceNode) {
    setSelection({ title: node.label, subtitle: nodeLabels[node.kind], location: node.location, nodeId: node.nodeId });
  }

  function selectFile(fileId: string) {
    const file = graph?.files.find(candidate => candidate.fileId === fileId);
    setSelection(file ? { title: file.path, subtitle: '文件内容', fileId } : undefined);
  }

  function selectEvent(event: TimelineEntry) {
    const edge = event.edgeId ? graph?.edges.find(candidate => candidate.edgeId === event.edgeId) : undefined;
    if (edge) {
      if (event.kind === 'call' && event.callSiteId.startsWith('callsite-')) setFullGraph(true);
      selectEdge(edge, event.eventId);
      return;
    }
    setSelection({ title: eventName(event), subtitle: '未映射的执行实例', eventId: event.eventId });
  }

  const instanceEdges = selection?.edgeId ? new Set([selection.edgeId]) : selection?.nodeId ?
    new Set(graph?.edges.filter(edge => edge.to === selection.nodeId || edge.from === selection.nodeId).map(edge => edge.edgeId)) : undefined;
  const instances = run?.timeline.filter(event => instanceEdges && event.edgeId ? instanceEdges.has(event.edgeId) : event.eventId === selection?.eventId) ?? [];

  async function runDemo(method: 'POST' | 'GET') {
    currentDemo.current?.abort();
    const controller = new AbortController();
    currentDemo.current = controller;
    setWorking(true);
    setSelectedRun(undefined);
    setRunState(undefined);
    setSelection(undefined);
    setDemoResult(undefined);
    setDemoMessage('正在向示例服务发送请求…');
    let identity: RunIdentity | undefined;
    try {
      const form = method === 'POST' ? { sku: sku.trim(), qty: Number(qty), paymentScenario: scenario } : undefined;
      const response = await fetcher(method === 'POST' ? '/orders' : `/inventory/${encodeURIComponent(sku.trim())}`, {
        method,
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(httpDeadlineMs)]),
        ...(form ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(form) } : {}),
      });
      const body = await response.json() as DemoReply;
      if (controller.signal.aborted) return;
      const traceId = response.headers.get('x-trace-id') ?? undefined;
      const observedBuild = response.headers.get('x-build-id') ?? undefined;
      const label = body.status ? resultLabel(body.status, true) :
        typeof body.available === 'number' ? `可用 ${body.available} · 预留 ${body.held}` : '请求已结束';
      setDemoResult({ status: response.status, label, traceId, buildId: observedBuild });
      if (!traceId || !observedBuild) {
        setDemoMessage('示例服务未返回采集标识。');
        return;
      }
      identity = { buildId: observedBuild, traceId };
      setDemoMessage('等待采集记录落库…');
      const detail = await waitForRun(fetcher, identity, controller.signal);
      if (controller.signal.aborted) return;
      completedDemo.current = detail;
      setRefresh(version => version + 1);
      selectRun(identity, routeKey(method, method === 'POST' ? '/orders' : '/inventory/:sku'));
      setDemoMessage('');
    } catch (error) {
      if (controller.signal.aborted) return;
      const timeout = error instanceof Error && error.name === 'TimeoutError';
      setDemoMessage(identity ? timeout ? '采集等待超时，记录可能仍在落库。' : '查询采集记录失败。' : timeout ? '示例请求超时。' : '示例请求失败。');
    } finally {
      if (currentDemo.current === controller) {
        currentDemo.current = undefined;
        setWorking(false);
      }
    }
  }

  function submitOrder(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sku.trim() && Number.isSafeInteger(Number(qty)) && Number(qty) > 0) void runDemo('POST');
  }

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="brand"><span className="brand-mark" aria-hidden="true"><i /><i /><i /></span><h1>源码运行图谱</h1></div>
        <div className="view-controls">
          {liveMode ? <>
            <button type="button" onClick={() => setFollowLive(true)} disabled={!liveBuild || followLive}>跟随最新源码</button>
            <span role="status" title={liveError || undefined}>{liveError ? '源码扫描失败，正在重试' :
              !liveBuild ? '正在扫描当前项目…' : followLive ? '实时更新中' : '已暂停跟随'}</span>
          </> : <OpenProject fetcher={fetcher} opened={openProject} />}
          <label>项目 <select aria-label="项目" value={projectId} onChange={event => selectProject(event.target.value)}>
            <option value={demoProjectId}>订单示例</option>
            {[...projects].map(([id, name]) => <option key={id} value={id} title={name}>{name}</option>)}
          </select></label>
          <label>构建版本 <select aria-label="构建版本" value={buildId} onChange={event => selectStaticBuild(event.target.value)}>
            {!buildId && <option value="">暂无构建</option>}
            {buildId && !activeBuild && <option value={buildId}>{abbreviatedId(buildId)} · 缺快照</option>}
            {projectBuilds?.map(build => <option key={build.buildId} value={build.buildId} title={build.buildId}>{abbreviatedId(build.buildId)}</option>)}
          </select></label>
          <label>图中入口 <select aria-label="图中入口" value={graphFile ? routeId : activeRouteOption?.value ?? allRoutes} title={graphFile?.path ?? activeRouteOption?.label} onChange={event => selectStaticRoute(event.target.value)}>
            {(!routes.length || !demoProject) && <option value={allRoutes}>{routes.length || graph ? '全部结构' : '暂无入口'}</option>}
            {routeOptions.map(({ entry, value, label }) => <option key={entry.entryEdgeId} value={value}>{label}</option>)}
            {!demoProject && graph && <optgroup label="按源码文件查看调用">{graph.files.map(file => <option key={file.fileId} value={`file:${file.fileId}`}>{file.path}</option>)}</optgroup>}
          </select></label>
        </div>
      </header>

      <main className="workspace">
        <aside className="rail" aria-label={demoProject ? '示例与最近请求' : '最近请求'}>
          {demoProject && <section className="demo-panel" aria-labelledby="demo-title">
            <div className="panel-heading"><div><h2 id="demo-title">示例请求</h2><p>POST /orders</p></div><span className="panel-icon" aria-hidden="true">↗</span></div>
            <form className="demo-form" onSubmit={submitOrder}>
              <div className="demo-fields">
                <label>商品 SKU<input value={sku} onChange={event => setSku(event.target.value)} required /></label>
                <label>数量<input type="number" min="1" max={Number.MAX_SAFE_INTEGER} step="1" value={qty} onChange={event => setQty(event.target.value)} required /></label>
              </div>
              <label>支付场景<select value={scenario} onChange={event => setScenario(event.target.value as PaymentScenario)}>
                {paymentScenarios.map(option => <option key={option} value={option}>{paymentLabels[option]}</option>)}
              </select></label>
              <button type="submit" className="primary-button" disabled={working || !sku.trim()}><span aria-hidden="true">▷</span>运行示例</button>
              <button type="button" className="secondary-button" disabled={working || !sku.trim()} onClick={() => void runDemo('GET')}>查询库存</button>
            </form>
            {demoResult && (
              <div className="demo-result" data-testid="demo-result" data-http-status={demoResult.status} data-build-id={demoResult.buildId} data-trace-id={demoResult.traceId}>
                <strong>{demoResult.status} <span>{demoResult.label}</span></strong>
                {demoResult.traceId && <code title={demoResult.traceId}>{abbreviatedId(demoResult.traceId)}</code>}
              </div>
            )}
            {demoMessage && <p className="demo-message" role="status">{demoMessage}</p>}
          </section>}

          <section className="runs-panel" aria-labelledby="runs-title">
            <div className="panel-heading"><div><h2 id="runs-title">最近请求</h2>{runs && <p>{runs.length} 条记录</p>}</div>
              <button className="icon-button" type="button" aria-label="刷新请求列表" title="刷新请求列表" onClick={() => setRefresh(version => version + 1)}>↻</button>
            </div>
            <div className="run-filters">
              <label>请求路由<select value={filterRoute} onChange={event => { setFilterRoute(event.target.value); setFilterResult(''); }}>
                <option value="">全部路由</option>{routesForFilter.map(route => <option key={route}>{route}</option>)}
              </select></label>
              <label>业务结果<select value={filterResult} disabled={!availableResults.length && !filterResult} onChange={event => setFilterResult(event.target.value)}>
                <option value="">全部结果</option>{availableResults.map(result => <option key={result} value={result}>{resultLabel(result, demoProject)}</option>)}
                {filterResult && !availableResults.some(result => result === filterResult) && <option value={filterResult}>{resultLabel(filterResult, demoProject)}</option>}
              </select></label>
            </div>
            {!demoProject && currentOptions?.failed && <p className="empty-message error-message">查询业务结果选项失败。</p>}
            {listError ? <p className="empty-message error-message">查询请求列表失败。</p> : !runs ? <p className="empty-message">正在查询请求…</p> :
              !runs.length ? <p className="empty-message">{demoProject ? '暂无请求记录。' :
                filterRoute || filterResult ? '没有符合筛选条件的请求。' : '此项目暂无请求记录。接入运行采集后，可在这里按实际业务结果筛选。'}</p> : (
                <ul className="run-list">
                  {runs.map(record => {
                    const key = requestKey(record);
                    const selected = activeRunKey === key;
                    return <li key={key}>
                      <button type="button" aria-pressed={selected} data-testid="run-choice" data-trace-id={record.traceId} data-build-id={record.buildId}
                        title={record.traceId} onClick={() => { cancelDemo(); selectRun(record, routeKey(record.method, record.route)); }}>
                        <span className="run-route">{record.method} {record.route}</span><span className="run-time">{clock(record.startMs)}</span>
                        <span className={`run-result${record.httpStatus >= 400 ? ' run-result--failed' : ''}`}>{record.httpStatus} {resultLabel(record.result, demoProject)}</span>
                      </button>
                    </li>;
                  })}
                </ul>
              )}
          </section>
        </aside>

        <div className="main-column">
          <section className="graph-panel" aria-labelledby="graph-title" data-testid="graph-panel">
            <div className="panel-heading graph-heading">
              <div><h2 id="graph-title">源码调用图</h2>{graph && layout && <p className="graph-scope" title={graphFile?.path}>
                {activeRoute ? `${activeRoute.method} ${activeRoute.route}` : graphFile?.path ?? `全部 ${graph.files.length.toLocaleString('zh-CN')} 个源码文件`}
                {' · '}{layout.nodes.length.toLocaleString('zh-CN')}{(activeRoute || graphFile) && ` / ${graph.nodes.length.toLocaleString('zh-CN')}`} 个节点
                {' · '}{layout.edges.length.toLocaleString('zh-CN')} 条边
              </p>}</div>
              <button type="button" className="graph-mode" disabled={!activeRoute} aria-pressed={fullGraph || !activeRoute} onClick={() => setFullGraph(full => !full)}>完整结构</button>
            </div>
            <div className="graph-legend" aria-label="图例"><span className="legend-idle"><i />未观测</span><span className="legend-hit"><i />已命中</span><span className="legend-error"><i />异常</span></div>
            {graph && layout ? <SourceGraph key={`${buildId}/${graphFile?.fileId ?? entryEdgeId}/${showFull}`} layout={layout} run={run} selection={selection} selectEdge={selectEdge} selectNode={selectNode} /> :
              <p className="canvas-message">{emptyGraphMessage}</p>}
            <div className="graph-footer" data-testid="mapping-status" data-mapping-status={run?.mappingStatus}>
              <span className="map-dot" />
              {activeRunState?.error ? '查询运行记录失败。' : selectedRun && !run ? '正在读取轨迹…' : run?.mappingStatus === 'partial' ?
                `${run.unmappedEvents.length} 条事件未映射` : run?.mappingStatus === 'snapshot_missing' ? '源码快照缺失，仍可查看执行时间轴。' :
                run ? `${Object.keys(run.edgeHits).length} 条边已命中` : '静态结构'}
              {selectedRun && <code title={selectedRun.traceId}>{abbreviatedId(selectedRun.traceId)}</code>}
            </div>
          </section>
          <Timeline run={run} demoProject={demoProject} selectedEventId={selection?.eventId} selectedEdgeId={selection?.edgeId} selectEvent={selectEvent} />
        </div>

        <SourcePanel file={activeFileState?.file} files={graph?.files} buildId={buildId} demoProject={demoProject} selection={selection} selectFile={selectFile} instances={instances} selectEvent={selectEvent}
          status={activeFileState?.error ? 'error' : activeFileState?.file ? 'ready' : activeFileKey ? 'loading' : 'empty'} />
      </main>
    </div>
  );
}
