import type { BuildGraph, BuildSummary, ProjectBuildSummary, RunDetail, RunResult, RunSummary, SourceFile } from '@atlas/contracts';

export type RunIdentity = Pick<RunSummary, 'buildId' | 'traceId'>;

export class HttpError extends Error {
  constructor(readonly status: number) {
    super(`HTTP ${status}`);
  }
}

const part = encodeURIComponent;
export const httpDeadlineMs = 25_000;

async function json<T>(fetcher: typeof fetch, path: string, signal: AbortSignal): Promise<T> {
  const response = await fetcher(path, { signal: AbortSignal.any([signal, AbortSignal.timeout(httpDeadlineMs)]) });
  if (!response.ok) throw new HttpError(response.status);
  return await response.json() as T;
}

export function getBuilds(fetcher: typeof fetch, signal: AbortSignal) {
  return json<BuildSummary[]>(fetcher, '/api/builds', signal);
}

async function postProject(fetcher: typeof fetch, endpoint: string, body: object, signal: AbortSignal): Promise<ProjectBuildSummary> {
  const response = await fetcher(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.any([signal, AbortSignal.timeout(120_000)]),
  });
  if (!response.ok) {
    const failure = await response.json().catch(() => undefined) as { code?: unknown; message?: unknown } | undefined;
    if (response.status === 404 && typeof failure?.code !== 'string') {
      throw new Error('当前后台服务缺少文件夹导入接口。请重启本地服务，再打开文件夹。');
    }
    if (typeof failure?.message === 'string') throw new Error(failure.message);
    if (response.status === 413) throw new Error('文件夹内容超过 32 MiB，请选择更小的项目文件夹。');
    throw new Error('导入项目失败，请重试。');
  }
  return await response.json() as ProjectBuildSummary;
}

export function getLiveProject(fetcher: typeof fetch, signal: AbortSignal) {
  return postProject(fetcher, '/api/projects/live', {}, signal);
}

export function openProjectPath(fetcher: typeof fetch, path: string, signal: AbortSignal) {
  return postProject(fetcher, '/api/projects/open', { path }, signal);
}

export function importProject(fetcher: typeof fetch, name: string, files: { path: string; text: string }[], signal: AbortSignal) {
  return postProject(fetcher, '/api/projects/import', { name, files }, signal);
}

export function getGraph(fetcher: typeof fetch, buildId: string, signal: AbortSignal) {
  return json<BuildGraph>(fetcher, `/api/builds/${part(buildId)}`, signal);
}

export function getSource(fetcher: typeof fetch, buildId: string, fileId: string, signal: AbortSignal) {
  return json<SourceFile>(fetcher, `/api/builds/${part(buildId)}/files/${part(fileId)}`, signal);
}

export function getRuns(fetcher: typeof fetch, projectId: string, route: string, result: RunResult | '', signal: AbortSignal) {
  const query = new URLSearchParams({ projectId });
  if (route) query.set('route', route);
  if (result) query.set('result', result);
  return json<RunSummary[]>(fetcher, `/api/runs?${query}`, signal);
}

export function getRunResults(fetcher: typeof fetch, projectId: string, route: string, signal: AbortSignal) {
  const query = new URLSearchParams({ projectId });
  if (route) query.set('route', route);
  return json<RunResult[]>(fetcher, `/api/run-results?${query}`, signal);
}

export function getRun(fetcher: typeof fetch, run: RunIdentity, signal: AbortSignal) {
  return json<RunDetail>(fetcher, `/api/runs/${part(run.buildId)}/${part(run.traceId)}`, signal);
}

function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const timer = window.setTimeout(() => {
      signal.removeEventListener('abort', abort);
      resolve();
    }, ms);
    function abort() {
      window.clearTimeout(timer);
      reject(signal.reason);
    }
    signal.addEventListener('abort', abort, { once: true });
  });
}

export async function waitForRun(fetcher: typeof fetch, run: RunIdentity, signal: AbortSignal): Promise<RunDetail> {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(6000)]);
  while (true) {
    try {
      const detail = await getRun(fetcher, run, deadline);
      if (detail.timeline.some(event => event.kind === 'request')) return detail;
    } catch (error) {
      if (!(error instanceof HttpError) || error.status !== 404) throw error;
    }
    await wait(150, deadline);
  }
}
