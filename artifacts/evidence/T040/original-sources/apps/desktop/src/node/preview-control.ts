import type { WebContentsView } from 'electron';
import { createStableId } from '@everyonecode/domain';
import { redactLog } from '@everyonecode/runtime/redact';
import { browserScript } from '@everyonecode/preview-web/browser';
import { limits, modeSchema, snapshotSchema, viewSchema, type PreviewView, type Snapshot, type PreviewMapping } from '@everyonecode/preview-web/protocol';
import { interactionSchema, type Observation } from '@everyonecode/api-index/protocol';
export type PreviewHostRequest = (data: Record<string, unknown>) => Promise<unknown>;
export class PreviewControl {
  #requests = new Map<string, Observation>();
  #eventReads = new Map<string, Promise<Observation>>();
  #observationQueue: Promise<void> = Promise.resolve();
  #logs: PreviewView['logs'] = []; #current?: PreviewView; #closed = false; #operation = createStableId(); #error = ''; #pending = new Set<Promise<void>>(); #scriptId = ''; #mode = 'run';
  constructor(readonly view: WebContentsView, readonly host: PreviewHostRequest, readonly appPath: string, readonly origin: string, readonly observe?: (value: Observation) => Promise<void>) {}
  log(kind: PreviewView['logs'][number]['kind'], message: string) {
    const sourceId = this.#current?.selection?.stableId;
    this.#logs.push({ id: createStableId(), kind, timestamp: new Date().toISOString(), message: redactLog(message).slice(0, 2000) || '无文本日志', operationId: this.#operation, ...(sourceId ? { sourceId } : {}) }); this.#logs = this.#logs.slice(-200);
  }
  async initialize() {
    const debuggerApi = this.view.webContents.debugger; debuggerApi.attach('1.3');
    debuggerApi.on('detach', () => { if (!this.#closed) { this.#error = '调试映射已断连；关闭开发者工具后重新连接预览'; this.log('error', this.#error); } });
    debuggerApi.on('message', (_event, method, params) => {
      if (this.#closed) return;
      if (this.observe && method === 'Network.requestWillBeSent' && ['Fetch', 'XHR'].includes(params.type)) {
        try { const url = new URL(params.request.url); if (['http:', 'https:'].includes(url.protocol) && !url.username && !url.password) {
          const request: Observation = { id: this.#operation + ':' + params.requestId, method: params.request.method, url: url.origin + url.pathname, timestamp: new Date(params.wallTime * 1000).toISOString(), authorization: Object.keys(params.request.headers ?? {}).some(k => k.toLowerCase() === 'authorization') ? 'present' : 'unknown', source: 'chromium' };
          this.#requests.set(params.requestId, request);
          this.#eventReads.set(params.requestId, this.trace(request, params.requestId));
          if (this.#requests.size > 200) { const oldest = this.#requests.keys().next().value!; this.#requests.delete(oldest); this.#eventReads.delete(oldest); }
        } } catch { /* Malformed URLs and credentials are never recorded. */ }
      }
      if (this.observe && ['Network.responseReceived', 'Network.loadingFailed'].includes(method)) {
        const request = this.#requests.get(params.requestId);
        if (request) { this.#requests.delete(params.requestId); const traced = this.#eventReads.get(params.requestId) ?? Promise.resolve(request); this.#eventReads.delete(params.requestId);
          const pending = this.#observationQueue.then(async () => { const base = await traced; const timestamp = new Date().toISOString(); const value: Observation = method === 'Network.responseReceived' ? { ...base, status: params.response.status, contentType: String(params.response.mimeType || 'unknown').slice(0, 200) } : { ...base, failed: String(params.errorText || 'network failure').slice(0, 200) };
            if (value.trace) value.trace.logs.push({ timestamp, message: method === 'Network.responseReceived' ? 'Chromium 收到 HTTP ' + params.response.status : 'Chromium 网络失败：' + redactLog(String(params.errorText)).slice(0, 200) });
            await this.observe!(value);
          }).catch(() => { this.log('boundary', '请求索引未保存；先扫描接口，再核对当前项目和存储状态'); }).finally(() => this.#pending.delete(pending)); this.#observationQueue = pending; this.#pending.add(pending);
        }
      }
      if (method === 'Fetch.requestPaused') { const pending = this.module(params).finally(() => this.#pending.delete(pending)); this.#pending.add(pending); }
      if (method === 'Network.requestWillBeSent') { let url = '[无可用地址]'; try { const parsed = new URL(params.request.url); url = parsed.origin + parsed.pathname; } catch { /* do not log potentially secret malformed URLs */ } this.log('request', `${params.request.method} ${url} · ${params.type} · 请求 ${params.requestId}`); }
      if (method === 'Network.responseReceived') this.log('request', `请求 ${params.requestId} · HTTP ${params.response.status} · ${params.type}`);
      if (method === 'Network.loadingFailed') this.log('error', `请求 ${params.requestId} · ${params.errorText}${params.canceled ? ' · 已取消' : ''}`);
      if (method === 'Runtime.consoleAPICalled') this.log('console', `${params.type}: ${params.args.map((arg: { value?: unknown; type: string }) => typeof arg.value === 'string' || typeof arg.value === 'number' || typeof arg.value === 'boolean' ? String(arg.value) : '[' + arg.type + ']').join(' ').slice(0, 1900)}`);
      if (method === 'Runtime.exceptionThrown') this.log('error', params.exceptionDetails.text + ' · ' + (params.exceptionDetails.exception?.description ?? '').slice(0, 1700));
    });
    await debuggerApi.sendCommand('Page.enable'); await debuggerApi.sendCommand('Network.enable'); await debuggerApi.sendCommand('Runtime.enable'); await debuggerApi.sendCommand('Network.setBypassServiceWorker', { bypass: true }); await debuggerApi.sendCommand('Network.setCacheDisabled', { cacheDisabled: true });
    this.#scriptId = (await debuggerApi.sendCommand('Page.addScriptToEvaluateOnNewDocument', { source: browserScript, worldName: 'EveryoneCodePreview', runImmediately: true })).identifier;
    await debuggerApi.sendCommand('Fetch.enable', { patterns: [{ urlPattern: '*.tsx*', requestStage: 'Response' }, { urlPattern: '*.jsx*', requestStage: 'Response' }] });
  }
  async trace(request: Observation, requestId: string): Promise<Observation> {
    const correlationId = createStableId(), logs = [{ timestamp: request.timestamp, message: 'Chromium 发出 ' + request.method + ' ' + request.url }];
    try {
      const actions = await this.browser('window.__ecPreview.actions()') as unknown[];
      const matches = actions.map(v => interactionSchema.parse(v)).filter(a => { const dt = Date.parse(request.timestamp) - Date.parse(a.timestamp); return dt >= -5 && dt <= 2000; });
      if (matches.length === 1) {
        let event = matches[0]!; const snapshot = await this.snapshot(), node = snapshot.nodes.find(n => n.runtimeId === event.runtimeId);
        if (node) {
          const mapped = viewSchema.parse(await this.host({ action: 'inspect', snapshot: { ...snapshot, selected: node.runtimeId } }));
          if (mapped.source && mapped.selection?.stableId) { event = { ...event, source: mapped.source }; request = { ...request, object: { ...mapped.selection.page, kind: 'element', stableId: mapped.selection.stableId } }; }
        }
        return { ...request, trace: { correlationId: event.id, requestId: requestId.slice(0, 200), association: 'temporal_candidate', event, logs: [{ timestamp: event.timestamp, message: '真实可信 click；2秒内唯一事件，仅为时间候选，不证明请求因果或后端执行' }, ...logs] } };
      }
    } catch { /* Mapping/rapid navigation failure still preserves the actual network evidence. */ }
    return { ...request, trace: { correlationId, requestId: requestId.slice(0, 200), association: 'unassociated', logs } };
  }
  async module(params: { requestId: string; request: { url: string }; responseStatusCode?: number; responseHeaders?: { name: string; value: string }[] }) {
    const debuggerApi = this.view.webContents.debugger;
    try {
      const url = new URL(params.request.url);
      if (url.origin !== this.origin || params.responseStatusCode !== 200 || !/\.[jt]sx$/.test(url.pathname) || url.pathname.includes('/node_modules/')) { await debuggerApi.sendCommand('Fetch.continueRequest', { requestId: params.requestId }); return; }
      const response = await debuggerApi.sendCommand('Fetch.getResponseBody', { requestId: params.requestId });
      const compiled = response.base64Encoded ? Buffer.from(response.body, 'base64').toString('utf8') : response.body;
      if (compiled.length > 4000000) throw new Error('开发模块超过 4 MB，保留实际运行但不提供源码映射');
      const result = await this.host({ action: 'transform', appPath: this.appPath, path: url.pathname, compiled }) as { code: string; mapped: number };
      if (this.#closed) return;
      if (result.mapped) {
        const headers = (params.responseHeaders ?? []).filter(header => !['content-length', 'content-encoding', 'etag', 'cache-control'].includes(header.name.toLowerCase())); headers.push({ name: 'Cache-Control', value: 'no-store' });
        await debuggerApi.sendCommand('Fetch.fulfillRequest', { requestId: params.requestId, responseCode: 200, responseHeaders: headers, body: Buffer.from(result.code).toString('base64') });
      } else { this.log('boundary', url.pathname + ' 缺少可靠 JSXDEV/source map 标记；仅运行时选择'); await debuggerApi.sendCommand('Fetch.continueRequest', { requestId: params.requestId }); }
    } catch (error) { if (!this.#closed) { this.log('boundary', '开发映射未成功：' + String(error).slice(0, 1200)); try { await debuggerApi.sendCommand('Fetch.continueRequest', { requestId: params.requestId }); } catch { /* closing/cancelled request */ } } }
  }
  async browser(code: string) {
    if (this.#closed || this.view.webContents.isDestroyed() || this.#error) throw new Error(this.#error || '预览已关闭；重新连接');
    const debuggerApi = this.view.webContents.debugger;
    const frame = (await debuggerApi.sendCommand('Page.getFrameTree')).frameTree.frame.id;
    const context = await debuggerApi.sendCommand('Page.createIsolatedWorld', { frameId: frame, worldName: 'EveryoneCodePreview' });
    const result = await debuggerApi.sendCommand('Runtime.evaluate', { contextId: context.executionContextId, expression: browserScript + code, returnByValue: true });
    if (result.exceptionDetails) throw new Error('预览检查失败；等待导航结束或重新连接');
    return result.result.value;
  }
  async snapshot() { return snapshotSchema.parse(await this.browser('window.__ecPreview.snapshot()')); }
  async read() { const snapshot = await this.snapshot(); this.#current = viewSchema.parse(await this.host({ action: 'inspect', snapshot })); return viewSchema.parse({ ...this.#current, logs: this.#logs, limits }); }
  async mode(value: string) { modeSchema.parse(value); await this.browser('window.__ecPreview.mode(' + JSON.stringify(value) + ')'); this.#mode = value; const debuggerApi = this.view.webContents.debugger; await debuggerApi.sendCommand('Page.removeScriptToEvaluateOnNewDocument', { identifier: this.#scriptId }); this.#scriptId = (await debuggerApi.sendCommand('Page.addScriptToEvaluateOnNewDocument', { source: browserScript + 'window.__ecPreview.mode(' + JSON.stringify(value) + ');', worldName: 'EveryoneCodePreview' })).identifier; this.#operation = createStableId(); return this.read(); }
  async choose(runtimeId: string) { if (!await this.browser('window.__ecPreview.choose(' + JSON.stringify(runtimeId) + ')')) throw new Error('运行元素已移除；重新读取实际 DOM 后选择'); this.#operation = createStableId(); return this.read(); }
  async note(body: string, replace?: { id: string; version: number }) { const snapshot: Snapshot = await this.snapshot(); await this.host({ action: 'note', snapshot, body, ...(replace ? { replace } : {}) }); return this.read(); }
  async reload() { this.view.webContents.reload(); this.log('boundary', '页面正在刷新；重新加载后重新绑定开发标记，无法匹配的备注保留待关联'); return { mode: this.#mode }; }
  close() { this.#closed = true; if (!this.view.webContents.isDestroyed() && this.view.webContents.debugger.isAttached()) this.view.webContents.debugger.detach(); }
}
export type PreviewSourceItem = PreviewMapping;
