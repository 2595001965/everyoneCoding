import { exportStatistics } from '@everyonecode/usage/statistics';
import { spawn } from 'node:child_process';
import { ReleaseState, durableJson, redactDiagnostic, sha256 } from './release-state.js';
import { ReleaseUpdate } from './release-update.js';
import { releaseRequestSchema, releaseViewSchema, updateManifestSchema } from './release-protocol.js';
import { rename } from 'node:fs/promises';
import { LocalBudget } from '@everyonecode/budget';
import { budgetRequestSchema } from '@everyonecode/budget/protocol';
import { installCallPolicy } from '@everyonecode/providers/policy';
import { PricingRepository } from '@everyonecode/pricing/service';
import { app, BrowserWindow, ipcMain, protocol, net, session, dialog, screen, shell, safeStorage } from 'electron';
import { Worker } from 'node:worker_threads';
import { resolve, sep, dirname, basename } from 'node:path';
import { open } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolveHarnessRoots } from '@everyonecode/importers-deepseek-harness';
import { execFileSync } from 'node:child_process';
import { parseHealth } from '@everyonecode/engineering';
import { executeInspectionCommand } from '@everyonecode/domain';
import { commandSchema, commandResultSchema, contractErrorSchema, jobEventSchema, toContractError, fail } from '@everyonecode/contracts';
import { storageViewSchema, scopeSchema } from '@everyonecode/storage/protocol';
import { runtimeViewSchema } from '@everyonecode/runtime/protocol';
import { defaultLayout, workbenchRequestSchema, workbenchViewSchema } from '@everyonecode/ui/workbench-protocol';
import { WindowStateStore } from './window-state.js';
import { closePreview, openPreview, previewNotify } from './preview.js';
import { projectRequestSchema, projectViewSchema, dependencies, helpLinks } from '@everyonecode/projects/protocol';
import { enumeration } from '@everyonecode/contracts';
import { storageCommand } from '@everyonecode/storage/service';
import { designRequestSchema, designViewSchema } from '@everyonecode/design-engine/protocol';
import { documentRequestSchema, documentViewSchema } from '@everyonecode/documents/protocol';
import { memoryRequestSchema, memoryViewSchema } from '@everyonecode/memory/protocol';
import { requestSchema as contextRequestSchema, viewSchema as contextViewSchema } from '@everyonecode/context/protocol';
import { requestSchema as annotationRequestSchema, viewSchema as annotationViewSchema } from '@everyonecode/annotations/protocol';
import { requestSchema as structureRequestSchema, viewSchema as structureViewSchema } from '@everyonecode/structure-index/protocol';
import { apiCommand, requestSchema as apiRequestSchema, viewSchema as apiViewSchema } from '@everyonecode/api-index/protocol';
import { requestSchema as navigationRequestSchema, viewSchema as navigationViewSchema } from '@everyonecode/navigation/protocol';
import { requestSchema as refactorRequestSchema, viewSchema as refactorViewSchema } from '@everyonecode/refactor/protocol';
import { requestSchema as consistencyRequestSchema, viewSchema as consistencyViewSchema } from '@everyonecode/consistency/protocol';
import { requestSchema as transferRequestSchema, viewSchema as transferViewSchema } from '@everyonecode/project-transfer/protocol';
import { requestSchema as gitRequestSchema, viewSchema as gitViewSchema } from '@everyonecode/git/protocol';
import { requestSchema as flutterRequestSchema, viewSchema as flutterViewSchema } from '@everyonecode/codegen-flutter/protocol';
import { requestSchema as webRequestSchema, viewSchema as webViewSchema } from '@everyonecode/codegen-web/protocol';
import { requestSchema as changesRequestSchema, viewSchema as changesViewSchema } from '@everyonecode/changesets/protocol';
import { requestSchema as importRequestSchema, viewSchema as importViewSchema } from '@everyonecode/import-source/protocol';
import { requestSchema as previewRequestSchema, viewSchema as previewViewSchema } from '@everyonecode/preview-web/protocol';
import { PreviewControl } from './preview-control.js';
import { viewSchema as providerViewSchema, requestSchema as providerRequestSchema } from '@everyonecode/providers/protocol';
import { SecretVault } from '@everyonecode/secrets';
import { AuthHost } from './auth/host.js';
import { requestSchema as authRequestSchema, viewSchema as authViewSchema } from '@everyonecode/identity/protocol';
import { ProviderHost } from './provider-host.js';
import { OpenAIHost } from './openai-host.js';
import { GatewayClient } from '@everyonecode/providers/gateway';
import { gatewayCommandSchema } from '@everyonecode/providers/gateway/protocol';
import { openAIRequestSchema } from '@everyonecode/providers/openai/protocol';
import { AnthropicHost } from './anthropic-host.js';
import { AgentHost } from './agent-host.js';
import { AgentOrchestrator, requestSchema as orchestratorRequestSchema } from '@everyonecode/agent-orchestrator';
import { requestSchema as mergeRequestSchema, viewSchema as mergeViewSchema } from '@everyonecode/agent-orchestrator/merge/protocol';
import { executeWorkflow } from './workflow-host.js';
import { requestSchema as authoringRequestSchema, viewSchema as authoringViewSchema } from '@everyonecode/api-authoring/protocol';
import { executeImplementation } from './implementation-host.js';
import { requestSchema as debugRequestSchema, viewSchema as debugViewSchema } from '@everyonecode/debugger/protocol';
import { requestSchema as globalDebugRequestSchema, viewSchema as globalDebugViewSchema } from '@everyonecode/debugger/global/protocol';
import { requestSchema as implementationRequestSchema } from '@everyonecode/implementation-engine/protocol';
import { requestSchema as workflowRequestSchema, viewSchema as workflowViewSchema } from '@everyonecode/workflows/protocol';
import { requestSchema as plannerRequestSchema, viewSchema as plannerViewSchema } from '@everyonecode/planner/protocol';
import { requestSchema as importersRequestSchema, viewSchema as importersViewSchema } from '@everyonecode/importers-core/protocol';
import { requestSchema as skillsRequestSchema, viewSchema as skillsViewSchema } from '@everyonecode/skills/protocol';
import { requestSchema as agentRequestSchema } from '@everyonecode/agent-runtime/protocol';
import { anthropicRequestSchema } from '@everyonecode/providers/anthropic/protocol';
import { projectCall } from '@everyonecode/usage';
import { requestSchema as usageRequestSchema, viewSchema as usageViewSchema } from '@everyonecode/usage/protocol';
import { pricingRequestSchema, pricingViewSchema } from '@everyonecode/pricing/protocol';
import { buildsViewSchema } from '@everyonecode/remote-build/protocol';
import { requestSchema as androidRequestSchema, viewSchema as androidViewSchema } from '@everyonecode/mobile-runtime/protocol';
import { iosRequestSchema, iosViewSchema } from '@everyonecode/mobile-runtime/ios/protocol';
const here = dirname(fileURLToPath(import.meta.url));
const webRoot = resolve(here, '../renderer');
const appUrl = 'everyonecode://app/index.html';
const windows = new Map();
const gatewayClients = new Map();
let localBudget;
let budgetPricing;
let preferences;
let authHost;
let switchingIdentity = false;
async function identityQuery(action) {
    if (!storageWorker)
        throw new Error('本地身份服务未就绪，请先读取资料');
    return new Promise((accept, reject) => {
        const id = ++storageRequestId;
        const timer = setTimeout(() => { storagePending.delete(id); reject(new Error('身份操作超时，重新读取清单再决定，勿重复迁移')); }, 10000);
        storagePending.set(id, value => { clearTimeout(timer); storagePending.delete(id); if (value && typeof value === 'object' && 'storageError' in value)
            reject(new Error('身份操作失败；清单可能已变化，请重新读取'));
        else
            accept(value); });
        storageWorker.postMessage({ id, identityAction: action });
    });
}
async function switchIdentity(identityId) {
    switchingIdentity = true;
    try {
        const id = identityId ?? String(await identityQuery({ action: 'local' }));
        for (const owned of windows.values()) {
            const windowId = owned.window.webContents.id;
            owned.importSelection?.abort();
            providerHost.close(windowId);
            openAIHost.close(windowId);
            anthropicHost.close(windowId);
            agentHost.close(windowId);
            gatewayClients.get(windowId)?.client.close();
            gatewayClients.delete(windowId);
            closePreview(owned);
            storageWorker?.postMessage({ sessionId: windowId, dispose: true });
            runtimeWorker?.postMessage({ sessionId: windowId, unsubscribe: true });
            owned.scope = undefined;
            owned.initialScope = { identityId: id, projectId: null };
            owned.layout = { ...defaultLayout(), activeTab: '账户设置' };
        }
        for (const owned of windows.values())
            if (!owned.window.isDestroyed())
                await owned.window.webContents.reload();
    }
    finally {
        switchingIdentity = false;
    }
}
let providerHost;
let openAIHost;
let anthropicHost;
let agentHost;
let orchestrator;
let orchestratorTimer;
const workers = new Set();
let storageWorker;
let storageStartupError;
let storageRequestId = 0;
const storagePending = new Map();
let runtimeWorker;
let runtimeId = 0;
const runtimePending = new Map();
class PreviewFailure extends Error {
    error;
    constructor(error) {
        super(error.issues?.[0]?.message ?? error.message);
        this.error = error;
    }
}
async function currentScope(owned, project = true, requireLogin = true) {
    if (switchingIdentity)
        throw new Error('身份正在切换，请稍后重新读取');
    const value = await storageRequest(owned);
    if (value && typeof value === 'object' && 'storageError' in value)
        throw new Error('Local scope is unavailable; reopen local storage first');
    const scope = storageViewSchema.parse(value).scope;
    if (requireLogin && !authHost.localEnabled && !authHost.active)
        throw new Error('当前配置需要登录平台账户');
    if (project && !scope.projectId)
        throw new Error('请先在本地资料中选择或创建项目');
    return scope;
}
function runtimeRequest(ownedWindow, data) {
    if (!runtimeWorker) {
        let tools = {};
        try {
            const paths = execFileSync(resolve(process.env.SystemRoot ?? 'C:\\Windows', 'System32/where.exe'), ['node.exe'], { windowsHide: true, encoding: 'utf8', timeout: 3000 }).trim().split(/\r?\n/);
            if (paths[0])
                tools = { node: paths[0] };
        }
        catch { /* missing Node is shown as no registered tools, never a successful job */ }
        runtimeWorker = new Worker(new URL('./runtime-worker.js', import.meta.url), { workerData: { databasePath: resolve(app.getPath('userData'), 'storage/everyonecode.sqlite'), tools } });
        const owned = runtimeWorker;
        owned.on('message', message => {
            if (message.event) {
                const target = windows.get(message.sessionId);
                const event = jobEventSchema.parse(message.event);
                if (target?.scope?.identityId === event.identityId && target.scope.projectId === event.projectId && !target.window.isDestroyed())
                    target.window.webContents.send('runtime:event', event);
            }
            else
                runtimePending.get(message.id)?.(message.error ? { runtimeError: contractErrorSchema.parse(message.error) } : message.value);
        });
        const disconnected = () => {
            if (runtimeWorker === owned)
                runtimeWorker = undefined;
            for (const finish of runtimePending.values())
                finish({ runtimeError: { code: 'UNAVAILABLE', message: 'Runtime worker disconnected; restart the client and inspect saved jobs before retrying', retryable: false } });
        };
        owned.once('error', disconnected);
        owned.once('exit', disconnected);
    }
    return new Promise(accept => {
        const id = ++runtimeId;
        const timer = setTimeout(() => finish({ runtimeError: { code: 'UNAVAILABLE', message: 'Runtime response timed out; reload persisted jobs before retrying', retryable: false } }), data.agentWorkspaceAction ? 240000 : data.refactorAction ? 90000 : data.gitAction ? 240000 : data.buildsAction ? 150000 : data.iosAction || data.implementationAction || data.debugAction ? 120000 : data.androidAction || data.flutterAction || data.webAction || data.previewAction || data.changesAction ? 60000 : data.projectAction ? 30000 : 10000);
        function finish(value) { clearTimeout(timer); runtimePending.delete(id); accept(value); }
        runtimePending.set(id, finish);
        runtimeWorker.postMessage({ id, sessionId: ownedWindow.window.webContents.id, ...data });
    });
}
function storageRequest(owned, command, pickedImportPath) {
    if (!storageWorker) {
        storageStartupError = undefined;
        storageWorker = new Worker(new URL('./storage-worker.js', import.meta.url), { workerData: { databasePath: resolve(app.getPath('userData'), 'storage/everyonecode.sqlite') } });
        const worker = storageWorker;
        worker.on('message', message => {
            if (message.startupError)
                storageStartupError = contractErrorSchema.parse(message.startupError);
            else
                storagePending.get(message.id)?.(message.error ? { storageError: contractErrorSchema.parse(message.error) } : message.value);
        });
        const unavailable = () => {
            if (storageWorker === worker)
                storageWorker = undefined;
            for (const finish of storagePending.values())
                finish({ storageError: { code: 'UNAVAILABLE', message: 'Storage worker disconnected; reopen the panel to check the last committed state before retrying', retryable: true } });
        };
        storageWorker.once('error', unavailable);
        storageWorker.once('exit', unavailable);
    }
    if (storageStartupError)
        return Promise.resolve({ storageError: storageStartupError });
    return new Promise(accept => {
        const id = ++storageRequestId;
        const isPricing = command && typeof command === 'object' && 'name' in command && (command.name === 'pricing.execute' || command.name === 'providers.execute' && 'payload' in command && command.payload && typeof command.payload === 'object' && 'action' in command.payload && typeof command.payload.action === 'string' && command.payload.action.startsWith('pricing-'));
        const isWorkflow = command && typeof command === 'object' && 'name' in command && command.name === 'workflows.execute';
        const isPlanner = command && typeof command === 'object' && 'name' in command && command.name === 'planner.execute';
        const isImporters = command && typeof command === 'object' && 'name' in command && command.name === 'importers.execute';
        const isSkills = command && typeof command === 'object' && 'name' in command && command.name === 'skills.execute';
        const isNavigation = command && typeof command === 'object' && 'name' in command && command.name === 'navigation.execute';
        const isApi = command && typeof command === 'object' && 'name' in command && command.name === 'api.execute';
        const isStructure = command && typeof command === 'object' && 'name' in command && command.name === 'structures.execute';
        const timer = setTimeout(() => finish({ storageError: { code: 'UNAVAILABLE', message: 'Storage response timed out; reload to check whether the save committed before retrying', retryable: true } }), isStructure || isApi || isNavigation || isPlanner || isImporters ? 120000 : isPricing ? 20000 : 10000);
        function finish(value) {
            clearTimeout(timer);
            storagePending.delete(id);
            if (value && typeof value === 'object') {
                const result = 'ok' in value ? commandResultSchema.parse(value) : undefined;
                const data = result ? result.ok ? result.value : undefined : 'scope' in value ? value : undefined;
                if (data && !(command && typeof command === 'object' && 'name' in command && command.name === 'memory.extraction')) {
                    const scope = (isSkills ? skillsViewSchema.parse(data) : isImporters ? importersViewSchema.parse(data) : isPlanner ? plannerViewSchema.parse(data) : isWorkflow ? workflowViewSchema.parse(data) : isNavigation ? navigationViewSchema.parse(data) : isApi ? apiViewSchema.parse(data) : isStructure ? structureViewSchema.parse(data) : isPricing ? pricingViewSchema.parse(data) : command && typeof command === 'object' && 'name' in command && command.name === 'annotations.execute' ? annotationViewSchema.parse(data) : command && typeof command === 'object' && 'name' in command && command.name === 'context.execute' ? contextViewSchema.parse(data) : command && typeof command === 'object' && 'name' in command && command.name === 'usage.execute' ? usageViewSchema.parse(data) : command && typeof command === 'object' && 'name' in command && command.name === 'providers.execute' ? providerViewSchema.parse(data) : command && typeof command === 'object' && 'name' in command && command.name === 'memory.execute' ? memoryViewSchema.parse(data) : command && typeof command === 'object' && 'name' in command && command.name === 'documents.execute' ? documentViewSchema.parse(data) : command && typeof command === 'object' && 'name' in command && command.name === 'design.execute' ? designViewSchema.parse(data) : storageViewSchema.parse(data)).scope;
                    if (owned.scope && JSON.stringify(owned.scope) !== JSON.stringify(scope)) {
                        agentHost?.close(owned.window.webContents.id);
                        openAIHost?.close(owned.window.webContents.id);
                        anthropicHost?.close(owned.window.webContents.id);
                        runtimeWorker?.postMessage({ sessionId: owned.window.webContents.id, unsubscribe: true });
                        closePreview(owned);
                    }
                    owned.scope = scope;
                }
            }
            accept(value);
        }
        storagePending.set(id, finish);
        const scope = owned.scope ?? owned.initialScope;
        storageWorker.postMessage({ id, sessionId: owned.window.webContents.id, authenticatedIdentity: authHost?.active?.identityId, ...(scope ? { initialScope: scope } : {}), ...(command === undefined ? { initialize: true } : { command }), ...(pickedImportPath ? { pickedImportPath } : {}) });
    });
}
protocol.registerSchemesAsPrivileged([{ scheme: 'everyonecode', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
if (process.env.EVERYONECODE_USER_DATA)
    app.setPath('userData', process.env.EVERYONECODE_USER_DATA);
// Preserve the pre-packaging desktop identity; product branding must not move data.
else
    app.setPath('userData', resolve(app.getPath('appData'), '@everyonecode/desktop'));
const releaseState = new ReleaseState(resolve(app.getPath('userData'), 'release'), app.getVersion());
const updateCache = resolve(app.getPath('appData'), 'EveryoneCode/InstallerCache');
const releaseUpdate = new ReleaseUpdate(releaseState.directory, updateCache, dirname(process.execPath));
let releaseStopping = false;
let updateCandidate;
function releaseWork(data) {
    return new Promise((accept, reject) => {
        const worker = new Worker(new URL('./release-worker.js', import.meta.url), { workerData: data });
        const timer = setTimeout(() => { void worker.terminate(); reject(Error('版本操作超时；先核对磁盘结果再重试')); }, 180000);
        worker.once('message', m => { clearTimeout(timer); if (m.error)
            reject(Error(m.error));
        else
            accept(m.value); });
        worker.once('error', () => { clearTimeout(timer); reject(Error('版本服务中断；保留现有资料和更新包')); });
        worker.once('exit', code => { clearTimeout(timer); if (code !== 0)
            reject(Error('版本服务未完成；保留资料后核对')); });
    });
}
function diagnose() {
    return new Promise((accept, reject) => {
        const worker = new Worker(new URL('./health-worker.js', import.meta.url));
        workers.add(worker);
        const timer = setTimeout(() => finish(new Error('Local diagnostics timed out')), 5000);
        let settled = false;
        function finish(error, value) {
            if (settled)
                return;
            settled = true;
            clearTimeout(timer);
            workers.delete(worker);
            void worker.terminate();
            if (error)
                reject(error);
            else {
                try {
                    accept(parseHealth(value));
                }
                catch {
                    reject(new Error('Invalid local diagnostics'));
                }
            }
        }
        worker.once('message', value => finish(undefined, value));
        worker.once('error', () => finish(new Error('Local diagnostics failed; restart and retry')));
        worker.once('exit', () => finish(new Error('Local diagnostics exited before reporting')));
    });
}
function trusted(event, account = false) {
    if (releaseStopping)
        throw new Error('客户端正在安全退出；保留当前草稿，重启后核对已保存状态');
    const owned = windows.get(event.sender.id);
    if (!owned || owned.window.isDestroyed() || event.senderFrame !== owned.window.webContents.mainFrame || event.senderFrame.url !== appUrl)
        throw new Error('Rejected IPC sender or payload');
    if (switchingIdentity)
        throw new Error('身份正在切换，请稍后重新读取');
    if (!account && authHost?.active && Date.parse(authHost.active.session.accessExpiresAt) <= Date.now())
        throw new Error('登录态已过期；请在账户设置刷新或重新登录');
    return owned;
}
function viewState(owned, scope) {
    const error = preferences.error ?? owned.recoveryMessage ?? (releaseState.interrupted ? '上次客户端意外中断。已读取最后保存状态；请在开发环境的更新与恢复入口核对迁移副本及后台任务，未知远程结果不会自动重试。' : undefined);
    return workbenchViewSchema.parse({ schemaVersion: 1, windowId: owned.window.id, scope, layout: owned.layout, preview: owned.previewStatus, ...(error ? { preferencesError: error } : {}) });
}
async function saveWindow(owned) {
    if (!owned.scope || owned.window.isDestroyed())
        return;
    await preferences.save(owned.scope, owned.layout, owned.window.getNormalBounds(), owned.window.isMaximized());
}
async function createWindow(initialScope, agentAssignment) {
    const saved = initialScope ? preferences.get(initialScope) : undefined;
    const bounds = saved?.bounds;
    const visible = bounds && screen.getAllDisplays().some(display => { const a = display.workArea; return bounds.x < a.x + a.width && bounds.x + bounds.width > a.x && bounds.y < a.y + a.height && bounds.y + bounds.height > a.y; });
    const window = new BrowserWindow({ ...(visible ? bounds : { width: 1440, height: 1000 }), minWidth: 900, minHeight: 700, show: !process.env.EVERYONECODE_AUTOMATED,
        webPreferences: { preload: resolve(here, 'preload.cjs'), nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true } });
    const owned = { window, initialScope, agentAssignment, layout: agentAssignment ? { ...defaultLayout(), activeTab: '并发 Agent' } : saved?.layout ?? defaultLayout(), previewStatus: { state: 'idle', message: '尚未打开预览。启动本地开发服务，再填写地址打开。' }, previewGeneration: 0 };
    const id = window.webContents.id;
    windows.set(id, owned);
    let rendererRestarts = 0;
    window.webContents.on('render-process-gone', () => {
        void releaseState.event('renderer-process-gone').catch(() => { });
        if (!releaseStopping && rendererRestarts++ === 0) {
            owned.recoveryMessage = '界面进程已中断并重新加载最后保存状态；请核对任务和未保存草稿。';
            void window.loadURL(appUrl);
        }
    });
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', event => event.preventDefault());
    window.webContents.on('will-attach-webview', event => event.preventDefault());
    window.on('close', event => {
        if (owned.closing)
            return;
        event.preventDefault();
        void (async () => {
            if (!process.env.EVERYONECODE_AUTOMATED && owned.scope && orchestrator?.busy) {
                const choice = await dialog.showMessageBox(window, { type: 'question', title: '仍有Agent任务', message: windows.size === 1 ? '关闭最后窗口将停止本应用中的Agent。已发生请求/工具及未知消耗保留，不自动重放。' : 'Agent仍在运行。可继续后台执行或停止本窗口关联任务。', buttons: windows.size === 1 ? ['返回查看任务', '停止并退出'] : ['继续后台并关闭', '停止关联任务并关闭', '返回'], defaultId: 0, cancelId: windows.size === 1 ? 0 : 2 });
                if (choice.response === (windows.size === 1 ? 0 : 2))
                    return;
                if (windows.size > 1 && owned.agentAssignment)
                    await orchestrator.execute({ ...commandSchema.parse({ protocolVersion: { major: 1, minor: 0 }, name: 'orchestrator.execute', commandId: crypto.randomUUID(), correlation: { requestId: crypto.randomUUID() }, ...owned.scope, issuedAt: new Date().toISOString(), payload: { action: 'read' } }), payload: { action: 'close-policy', id: owned.agentAssignment, policy: choice.response === 0 ? 'continue' : 'stop' } }, owned.scope);
            }
            await saveWindow(owned);
            owned.closing = true;
            window.close();
        })().catch(error => { if (!process.env.EVERYONECODE_AUTOMATED)
            dialog.showErrorBox('窗口未关闭', String(error)); });
    });
    window.on('closed', () => { owned.importSelection?.abort(); if (owned.agentAssignment && owned.initialScope)
        void orchestrator.windowClosed(owned.initialScope, owned.agentAssignment); gatewayClients.get(id)?.client.close(); gatewayClients.delete(id); providerHost.close(id); openAIHost.close(id); anthropicHost.close(id); agentHost.close(id); closePreview(owned); windows.delete(id); storageWorker?.postMessage({ sessionId: id, dispose: true }); runtimeWorker?.postMessage({ sessionId: id, unsubscribe: true }); });
    const ready = await storageRequest(owned);
    if (ready && typeof ready === 'object' && 'storageError' in ready && initialScope) {
        owned.initialScope = undefined;
        owned.recoveryMessage = '上次窗口的身份或项目范围无法恢复。进入资料标签，读取本地库并选择现有项目；若迁移失败，请保留库和副本后检查权限。';
        storageWorker?.postMessage({ sessionId: id, dispose: true });
    }
    await window.loadURL(appUrl);
    // On scaled Windows displays constructor frame rounding can shift the requested width.
    // Restore the saved native rectangle after the window frame has been created.
    if (saved?.bounds && visible)
        window.setBounds(saved.bounds);
    if (saved?.maximized)
        window.maximize();
    return owned;
}
app.whenReady().then(async () => {
    if (!app.requestSingleInstanceLock()) {
        app.exit(0);
        return;
    }
    await releaseState.start();
    if (releaseState.current.backupVersion) {
        await releaseWork({ action: 'backup', userData: app.getPath('userData'), version: releaseState.current.backupVersion });
        await releaseState.backupComplete();
    }
    authHost = new AuthHost(resolve(app.getPath('userData'), 'auth'), new SecretVault(resolve(app.getPath('userData'), 'secrets/accounts'), safeStorage), identityQuery, switchIdentity, url => shell.openExternal(url), process.env.EVERYONECODE_PLATFORM_API_URL, process.env.EVERYONECODE_PORTAL_URL, process.env.EVERYONECODE_LOCAL_MODE !== 'disabled');
    providerHost = new ProviderHost(new SecretVault(resolve(app.getPath('userData'), 'secrets/providers'), safeStorage), resolve(app.getPath('userData'), 'providers/diagnostics'));
    budgetPricing = new PricingRepository(resolve(app.getPath('userData'), 'storage/pricing'));
    localBudget = new LocalBudget(resolve(app.getPath('userData'), 'storage/budgets.sqlite'), async (scope) => (await budgetPricing.read(scope)).sources);
    installCallPolicy((context, snapshot, input, id) => localBudget.enter(context, snapshot, input, id));
    openAIHost = new OpenAIHost(providerHost.vault, resolve(app.getPath('userData'), 'providers/calls'));
    anthropicHost = new AnthropicHost(providerHost.vault, resolve(app.getPath('userData'), 'providers/anthropic-calls'));
    agentHost = new AgentHost(providerHost.vault, resolve(app.getPath('userData'), 'agents/sessions'));
    async function workspaceAction(scope, action) {
        // An independent control route survives Agent window closure. Its scope is
        // supplied by trusted scheduler records, not mutable renderer preferences.
        const owned = [...windows.values()].find(w => !w.window.isDestroyed());
        if (!owned)
            throw new Error('应用已关闭；保持未知结果，不重放');
        const raw = await runtimeRequest(owned, { scope, agentWorkspaceAction: action });
        if (raw && typeof raw === 'object' && 'runtimeError' in raw) {
            const e = contractErrorSchema.parse(raw.runtimeError);
            throw new Error(e.issues?.map(i => i.message).join('；') || e.message);
        }
        return raw;
    }
    orchestrator = new AgentOrchestrator(resolve(app.getPath('userData'), 'agents/orchestrator'), {
        prepare: a => workspaceAction(a.scope, { action: 'prepare', assignment: a }),
        validate: w => workspaceAction(w.scope, { action: 'validate', workspace: w }),
        tool: (w, request) => workspaceAction(w.scope, { action: 'tool', workspace: w, request }),
        apply: (w, id, recover) => workspaceAction(w.scope, { action: 'apply', workspace: w, id, recover }),
        credential: snapshot => snapshot.provider.credentialRef ? providerHost.vault.read({ identityId: snapshot.provider.ref.identityId, providerId: snapshot.provider.ref.stableId }, snapshot.provider.credentialRef) : Promise.resolve(undefined),
        externalBusy: () => agentHost.runtime.busy
    });
    orchestratorTimer = setInterval(() => { void orchestrator.tick().catch(() => { }); }, 300);
    orchestratorTimer.unref();
    preferences = new WindowStateStore(resolve(app.getPath('userData'), 'workbench/windows.json'));
    await preferences.load();
    protocol.handle('everyonecode', request => {
        try {
            const url = new URL(request.url);
            const target = resolve(webRoot, '.' + decodeURIComponent(url.pathname));
            if (url.host !== 'app' || !target.startsWith(webRoot + sep))
                return new Response('Forbidden', { status: 403 });
            return net.fetch(pathToFileURL(target).href);
        }
        catch {
            return new Response('Invalid application resource', { status: 400 });
        }
    });
    session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    session.defaultSession.setPermissionCheckHandler(() => false);
    const releaseView = async (owned, message = '已读取当前版本、最后提交资料及中断任务；不自动重放远程调用', diagnosticPath) => {
        const stored = storageViewSchema.parse(await storageRequest(owned));
        let runtime;
        if (stored.scope.projectId) {
            const raw = await runtimeRequest(owned, { scope: stored.scope, command: { protocolVersion: { major: 1, minor: 0 }, name: 'runtime.execute', commandId: crypto.randomUUID(), correlation: { requestId: crypto.randomUUID() }, ...stored.scope, issuedAt: new Date().toISOString(), payload: { action: 'list' } } });
            if (raw && typeof raw === 'object' && 'runtimeError' in raw)
                throw Error('任务服务不可用；保留日志并重启后核对');
            const result = commandResultSchema.parse(raw);
            if (!result.ok)
                throw Error(result.error.message);
            runtime = runtimeViewSchema.parse(result.value);
        }
        if (JSON.stringify(stored.scope) !== JSON.stringify(owned.scope))
            throw Error('读取期间身份或项目已变化；重新读取');
        const installation = await releaseUpdate.status(app.getVersion());
        return releaseViewSchema.parse({ schemaVersion: 1, version: app.getVersion(), packaged: app.isPackaged, userData: app.getPath('userData'), interrupted: releaseState.interrupted,
            ...(installation ? { installation } : {}),
            ...(releaseState.previous ? { previousVersion: releaseState.previous.version, lastStartedAt: releaseState.previous.startedAt } : {}),
            message, migration: JSON.stringify(stored.migration), revision: stored.revision,
            recoveryJobs: (runtime?.jobs ?? []).filter(j => ['waiting', 'running', 'queued'].includes(j.state)).map(j => ({ id: j.spec.jobId, state: j.state, recovery: j.recovery })),
            ...(updateCandidate ? { update: { version: updateCandidate.manifest.version, sha256: updateCandidate.manifest.sha256, bytes: updateCandidate.manifest.bytes, signing: updateCandidate.manifest.signing } } : {}), ...(diagnosticPath ? { diagnosticPath } : {}) });
    };
    let releaseBusy = false;
    ipcMain.handle('release:execute', async (event, ...args) => {
        const owned = trusted(event);
        if (args.length !== 1)
            throw Error('Rejected IPC sender or payload');
        const request = releaseRequestSchema.parse(args[0]);
        if (releaseBusy)
            throw Error('版本操作正在执行；请等待进度完成');
        releaseBusy = true;
        try {
            if (request.action === 'select-update') {
                updateCandidate = undefined;
                const selected = await dialog.showOpenDialog(owned.window, { title: '选择可信来源的内部更新清单', filters: [{ name: '更新清单', extensions: ['json'] }], properties: ['openFile'] });
                if (selected.canceled || !selected.filePaths[0])
                    return releaseView(owned, '已取消选择；当前版本及资料保留');
                // A user-selected data directory may inherit Low integrity. Executing
                // its copied installer would then lose permission to register HKCU.
                // Stage verified installers in the normal per-user application area.
                const cache = updateCache;
                const staged = await releaseWork({ action: 'stage', path: selected.filePaths[0], version: app.getVersion(), cache });
                if (!staged || typeof staged !== 'object' || !('manifest' in staged) || !('executable' in staged) || typeof staged.executable !== 'string' || dirname(staged.executable) !== cache || !/^[a-f0-9-]{36}\.exe$/.test(basename(staged.executable)))
                    throw Error('更新服务响应无效；保留当前安装');
                updateCandidate = { manifest: updateManifestSchema.parse(staged.manifest), executable: staged.executable };
                return releaseView(owned, '安装包已复制到私有目录并通过 SHA256 核对；这是未签名内部包，请核对来源并保存所有窗口草稿');
            }
            if (request.action === 'export-diagnostics') {
                const selected = await dialog.showSaveDialog(owned.window, { title: '保存脱敏诊断', defaultPath: 'EveryoneCode-diagnostics.json', filters: [{ name: 'JSON', extensions: ['json'] }] });
                if (selected.canceled || !selected.filePath)
                    return releaseView(owned, '已取消诊断导出；资料保留');
                const view = await releaseView(owned);
                // No source, prompts, database rows, environment, URLs or encrypted credentials.
                await durableJson(selected.filePath, redactDiagnostic({ ...releaseState.diagnostics(), platform: process.platform, arch: process.arch, versions: { electron: process.versions.electron, node: process.versions.node }, migration: JSON.parse(view.migration), revision: view.revision, recoveryJobs: view.recoveryJobs, ...(view.installation ? { installation: view.installation } : {}) }));
                return releaseView(owned, '脱敏诊断已保存；不包含源码、会话正文或凭据文件', selected.filePath);
            }
            if (request.action === 'install-update') {
                if (!app.isPackaged)
                    throw Error('开发版本不执行安装更新；请先生成并运行内部安装包');
                const candidate = updateCandidate;
                if (!candidate)
                    throw Error('先选择并核对更新清单');
                const choice = await dialog.showMessageBox(owned.window, { type: 'warning', title: '安装未签名内部更新', message: `将退出客户端并安装 ${candidate.manifest.version}。请先保存所有窗口的草稿，并确认安装包来源可信。`, detail: `SHA256 ${candidate.manifest.sha256}\n本地资料将备份；项目源码保留。未签名清单不提供发布者认证。`, buttons: ['取消', '已保存并确认来源，退出安装'], defaultId: 0, cancelId: 0 });
                if (choice.response !== 1)
                    return releaseView(owned, '已取消更新；当前版本及资料保留');
                if (await sha256(candidate.executable) !== candidate.manifest.sha256)
                    throw Error('更新包已变化，已拒绝执行；重新选择可信安装包');
                const view = await releaseView(owned, '正在停止任务并备份资料，随后退出安装；安装器会等待客户端完全退出，完成后重新打开。失败时保留资料并在下次启动核对结果');
                const attempt = await releaseUpdate.prepare(candidate.manifest.version, app.getVersion(), candidate.executable, process.pid);
                releaseStopping = true;
                setImmediate(() => {
                    void (async () => {
                        await stopServices();
                        await releaseWork({ action: 'backup', userData: app.getPath('userData'), version: app.getVersion() });
                        if (await sha256(candidate.executable) !== candidate.manifest.sha256)
                            throw Error('备份期间安装包变化；停止更新');
                        await releaseState.clean();
                        const child = spawn(candidate.executable, ['/ECPID=' + process.pid, '/D=' + dirname(process.execPath)], { detached: true, stdio: 'ignore', windowsHide: false });
                        await new Promise((accept, reject) => { child.once('spawn', accept); child.once('error', reject); });
                        child.unref();
                        // Keep the parent alive until the native installer owns its process
                        // handle. The installer then waits for that exact process to exit,
                        // eliminating both executable-lock races and PID reuse races.
                        const deadline = Date.now() + 15000;
                        while (!await releaseUpdate.ready(attempt)) {
                            if (Date.now() > deadline)
                                throw Error('安装器未确认交接');
                            await new Promise(r => setTimeout(r, 50));
                        }
                        await releaseUpdate.phase(attempt, 'installer-started');
                        app.exit(0);
                    })().catch(async () => { await releaseUpdate.phase(attempt, 'failed').catch(() => { }); dialog.showErrorBox('更新未完成', '当前项目与资料保留。关闭客户端后检查私有备份和磁盘权限，再手动运行已核对的安装包；下次启动可读取更新结果。'); app.exit(1); });
                });
                return view;
            }
            return releaseView(owned);
        }
        finally {
            releaseBusy = false;
        }
    });
    ipcMain.handle('auth:execute', async (event, ...args) => {
        const owned = trusted(event, true);
        if (args.length !== 1)
            throw new Error('Rejected IPC sender or payload');
        const request = authRequestSchema.parse(args[0]);
        const source = storageViewSchema.parse(await storageRequest(owned)).scope.identityId;
        if (['activate', 'logout', 'refresh'].includes(request.action) && !process.env.EVERYONECODE_AUTOMATED) {
            const choice = await dialog.showMessageBox(owned.window, { type: 'question', title: '账户资料范围', message: '此操作将更新所有窗口的身份并重新加载。请先保存其他窗口的草稿；后台任务保留原身份记录。', buttons: ['继续', '返回保存'], defaultId: 1, cancelId: 1 });
            if (choice.response !== 0)
                return authHost.view();
        }
        return authViewSchema.parse(await authHost.execute(request, source));
    });
    ipcMain.handle('engineering:health', (event, ...args) => {
        trusted(event);
        if (args.length !== 0)
            throw new Error('Rejected IPC sender or payload');
        if (workers.size)
            throw new Error('Diagnostics already running; retry after completion');
        return diagnose();
    });
    ipcMain.handle('contracts:inspect', (event, ...args) => {
        trusted(event);
        if (args.length !== 1)
            throw new Error('Rejected IPC sender or payload');
        return executeInspectionCommand(args[0]);
    });
    ipcMain.handle('providers:execute', async (event, ...args) => {
        const owned = trusted(event);
        if (args.length !== 1)
            throw new Error('Rejected IPC sender or payload');
        const command = commandSchema.parse(args[0]);
        const scope = await currentScope(owned, false);
        if (command.name !== 'providers.execute' || command.identityId !== scope.identityId || command.projectId !== scope.projectId)
            return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: { code: 'CONFLICT', message: '窗口范围已变化；保留配置草稿并重新读取', retryable: true } });
        if (command.payload && typeof command.payload === 'object' && !Array.isArray(command.payload) && ['statistics-read', 'statistics-export', 'budget-read', 'budget-save'].includes(String(command.payload.action))) {
            try {
                const r = budgetRequestSchema.parse(command.payload);
                const saved = await storageRequest(owned, { ...command, name: 'usage.statistics' });
                if (!saved || typeof saved !== 'object' || !('records' in saved) || !('projects' in saved))
                    throw Error('统计存储不可用；保存旧记录并恢复后台');
                const raw = saved, records = [...raw.records];
                const quotes = new Map();
                for (const projectId of new Set([scope.projectId, null, ...raw.projects])) {
                    const target = scopeSchema.parse({ identityId: scope.identityId, projectId });
                    const calls = [...await openAIHost.readRecords(target), ...await anthropicHost.readRecords(target), ...await agentHost.runtime.records(target), ...await orchestrator.records(target)];
                    records.push(...calls.flatMap(c => projectCall(c, c.model.endpointType)));
                    for (const q of (await budgetPricing.read(target)).quotes)
                        quotes.set(q.attemptId, q);
                }
                const latest = new Map();
                for (const u of records) {
                    const old = latest.get(u.attemptId);
                    if (!old || (u.usageInfo?.observedAt ?? u.timestamp) > (old.usageInfo?.observedAt ?? old.timestamp))
                        latest.set(u.attemptId, u);
                }
                const rows = [...latest.values()].map(usage => { const q = quotes.get(usage.attemptId); return { usage, cost: { kind: usage.usageInfo?.origin === 'historical' ? 'historical' : 'reference', ...(q?.total.status !== 'unknown' && q ? { currency: q.total.currency } : {}), amount: q && q.total.status !== 'unknown' ? q.total.amount : null, reason: q && q.total.status !== 'unknown' ? '固定价格参考估算；未结算' : '参考费用未知；先在价格入口核对' } }; });
                if (JSON.stringify(scope) !== JSON.stringify(await currentScope(owned, false)))
                    throw Error('统计期间身份/项目变化，重新读取');
                localBudget.observe(scope, rows);
                if (r.action === 'budget-save')
                    localBudget.save(scope, { rule: r.rule, expectedVersion: r.expectedVersion });
                const statistics = localBudget.statistics(scope, rows);
                let exported;
                if (r.action === 'statistics-export') {
                    const content = exportStatistics(statistics, r.query, r.format), choice = await dialog.showSaveDialog(owned.window, { title: '导出用量统计', defaultPath: resolve(app.getPath('downloads'), 'everyonecode-usage.' + r.format), filters: [{ name: r.format.toUpperCase(), extensions: [r.format] }], properties: ['showOverwriteConfirmation', 'createDirectory'] });
                    if (choice.canceled || !choice.filePath)
                        exported = { status: 'cancelled', message: '导出已取消；没有写入文件' };
                    else {
                        if (JSON.stringify(scope) !== JSON.stringify(await currentScope(owned, false)))
                            throw Error('保存期间身份/项目变化；未写入导出');
                        const pending = choice.filePath + '.' + command.commandId + '.pending', handle = await open(pending, 'wx');
                        try {
                            await handle.writeFile(content, 'utf8');
                            await handle.sync();
                        }
                        finally {
                            await handle.close();
                        }
                        await rename(pending, choice.filePath);
                        exported = { status: 'saved', message: '导出已保存：' + choice.filePath };
                    }
                }
                return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: true, value: { statistics, budgets: localBudget.read(scope), ...(exported ? { exported } : {}) } });
            }
            catch (e) {
                return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: toContractError(e) });
            }
        }
        if (command.payload && typeof command.payload === 'object' && !Array.isArray(command.payload) && command.payload.action === 'gateway') {
            try {
                const { action: _action, ...raw } = command.payload;
                void _action;
                const input = gatewayCommandSchema.parse(raw), id = owned.window.webContents.id, scopeKey = JSON.stringify(scope);
                let entry = gatewayClients.get(id);
                if (entry?.scope !== scopeKey) {
                    entry?.client.close();
                    entry = { scope: scopeKey, client: new GatewayClient() };
                    gatewayClients.set(id, entry);
                }
                const value = await entry.client.execute(input.connection.url, input.connection.token, input.request);
                if (JSON.stringify(await currentScope(owned, false)) !== scopeKey) {
                    entry.client.close();
                    throw new Error('网关调用期间窗口范围变化；用原请求查询服务器');
                }
                return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: true, value });
            }
            catch (error) {
                return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: toContractError(error) });
            }
        }
        if (command.payload && typeof command.payload === 'object' && !Array.isArray(command.payload) && typeof command.payload.action === 'string' && command.payload.action.startsWith('pricing-')) {
            try {
                const request = pricingRequestSchema.parse(command.payload);
                let forwarded = command;
                if (request.action === 'pricing-read') {
                    const calls = [...await openAIHost.readRecords(scope), ...await anthropicHost.readRecords(scope), ...await agentHost.runtime.records(scope), ...await orchestrator.records(scope)];
                    const records = calls.flatMap(call => projectCall(call, call.model.endpointType).map(usage => ({ usage, ...(call.catalog?.price ? { price: call.catalog.price, source: call.catalog.source, expiresAt: call.catalog.expiresAt } : {}) })));
                    forwarded = commandSchema.parse({ ...command, name: 'pricing.execute', payload: { action: 'pricing-reconcile', records } });
                }
                if (JSON.stringify(scope) !== JSON.stringify(await currentScope(owned, false)))
                    throw new Error('读取期间范围变化；重新核对费用');
                const raw = await storageRequest(owned, forwarded);
                const result = commandResultSchema.parse(raw);
                if (result.ok)
                    pricingViewSchema.parse(result.value);
                return result;
            }
            catch (error) {
                return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: toContractError(error) });
            }
        }
        if (command.payload && typeof command.payload === 'object' && !Array.isArray(command.payload) && command.payload.action === 'usage-read') {
            const request = usageRequestSchema.parse(command.payload);
            try {
                const sources = [...await openAIHost.readRecords(scope), ...await anthropicHost.readRecords(scope), ...await agentHost.runtime.records(scope), ...await orchestrator.records(scope)];
                const records = sources.flatMap(record => projectCall(record, record.model.endpointType));
                return await storageRequest(owned, { ...command, name: 'usage.execute', payload: { action: 'usage-reconcile', records, ...(request.sessionId ? { sessionId: request.sessionId } : {}) } });
            }
            catch {
                return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: { code: 'UNAVAILABLE', message: '用量读取或核对失败；保留原始调用记录，检查损坏、范围、字段或存储，再重新核对。', retryable: true } });
            }
        }
        if (command.payload && typeof command.payload === 'object' && !Array.isArray(command.payload) && typeof command.payload.action === 'string' && command.payload.action.startsWith('openai-')) {
            openAIRequestSchema.parse(command.payload);
            return openAIHost.execute(owned.window.webContents.id, command, forwarded => storageRequest(owned, forwarded));
        }
        if (command.payload && typeof command.payload === 'object' && !Array.isArray(command.payload) && typeof command.payload.action === 'string' && command.payload.action.startsWith('anthropic-')) {
            anthropicRequestSchema.parse(command.payload);
            return anthropicHost.execute(owned.window.webContents.id, command, forwarded => storageRequest(owned, forwarded));
        }
        providerRequestSchema.parse(command.payload);
        return providerHost.execute(owned.window.webContents.id, command, forwarded => storageRequest(owned, forwarded));
    });
    ipcMain.handle('agent:execute', async (event, ...args) => {
        const owned = trusted(event);
        if (args.length !== 1)
            throw new Error('Rejected IPC sender or payload');
        const command = commandSchema.parse(args[0]);
        const scope = await currentScope(owned, false);
        if (command.name !== 'agent.execute' || command.identityId !== scope.identityId || command.projectId !== scope.projectId)
            return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: { code: 'CONFLICT', message: '窗口范围已变化；读取原会话再操作', retryable: false } });
        agentRequestSchema.parse(command.payload);
        if (orchestrator.busy && ['start', 'start-memory', 'resume', 'append', 'approve-tool'].includes(command.payload.action))
            return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: { code: 'CONFLICT', message: '并发调度已有未结束任务；单Agent入口不能绕过其隔离/共享预算。先在并发入口处理任务', retryable: false } });
        return agentHost.execute(owned.window.webContents.id, command, scope, forwarded => storageRequest(owned, forwarded), agentAction => runtimeRequest(owned, { scope, agentAction }));
    });
    ipcMain.handle('orchestrator:execute', async (event, ...args) => {
        const owned = trusted(event);
        if (args.length !== 1)
            throw new Error('Rejected IPC sender or payload');
        const command = commandSchema.parse(args[0]), scope = await currentScope(owned);
        const request = orchestratorRequestSchema.parse(command.payload);
        const result = commandResultSchema.parse(await orchestrator.execute(command, scope));
        if (result.ok && request.action === 'open-window') {
            const view = await orchestrator.view(scope), entry = view.entries.find(e => e.assignment.id === request.id);
            if (entry) {
                const previous = [...windows.values()].find(w => w.agentAssignment === request.id);
                if (previous)
                    previous.window.focus();
                else
                    await createWindow(entry.assignment.scope, request.id);
            }
        }
        return result.ok && owned.agentAssignment ? commandResultSchema.parse({ ...result, value: { ...result.value, focusId: owned.agentAssignment } }) : result;
    });
    ipcMain.handle('agent-merge:execute', async (event, ...args) => {
        const owned = trusted(event);
        if (args.length !== 1)
            throw new Error('Rejected IPC sender or payload');
        const command = commandSchema.parse(args[0]), scope = await currentScope(owned);
        if (command.name !== 'agentmerge.execute' || command.identityId !== scope.identityId || command.projectId !== scope.projectId)
            return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: { code: 'CONFLICT', message: 'Agent合并范围变化；读取原项目，保留草稿', retryable: false } });
        mergeRequestSchema.parse(command.payload);
        const raw = await runtimeRequest(owned, { scope, command, agentMergeEntries: await orchestrator.entriesForMerge(scope) });
        if (raw && typeof raw === 'object' && 'runtimeError' in raw)
            return raw;
        const result = commandResultSchema.parse(raw);
        if (result.ok)
            mergeViewSchema.parse(result.value);
        return result;
    });
    ipcMain.handle('workflows:execute', async (event, ...args) => {
        const owned = trusted(event);
        if (args.length !== 1)
            throw new Error('Rejected IPC sender or payload');
        const command = commandSchema.parse(args[0]), scope = await currentScope(owned, false);
        if (command.name !== 'workflows.execute' || command.identityId !== scope.identityId || command.projectId !== scope.projectId)
            return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: { code: 'CONFLICT', message: '流程范围变化；保留草稿，返回原项目读取', retryable: false } });
        workflowRequestSchema.parse(command.payload);
        return executeWorkflow(owned.window.webContents.id, command, forwarded => storageRequest(owned, forwarded), openAIHost, anthropicHost);
    });
    ipcMain.handle('planner:execute', async (event, ...args) => {
        const owned = trusted(event);
        if (args.length !== 1)
            throw new Error('Rejected IPC sender or payload');
        const command = commandSchema.parse(args[0]), scope = await currentScope(owned);
        if (command.name !== 'planner.execute' || command.identityId !== scope.identityId || command.projectId !== scope.projectId)
            return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: { code: 'CONFLICT', message: '计划范围变化；保留草案并读取原项目', retryable: false } });
        plannerRequestSchema.parse(command.payload);
        const raw = await storageRequest(owned, command);
        if (raw && typeof raw === 'object' && 'storageError' in raw)
            return raw;
        const result = commandResultSchema.parse(raw);
        if (result.ok)
            plannerViewSchema.parse(result.value);
        return result;
    });
    ipcMain.handle('debug:execute', async (event, ...args) => {
        const owned = trusted(event);
        if (args.length !== 1)
            throw new Error('Rejected IPC sender or payload');
        const command = commandSchema.parse(args[0]), scope = await currentScope(owned, false);
        if (command.name !== 'debug.execute' || command.identityId !== scope.identityId || command.projectId !== scope.projectId)
            return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: { code: 'CONFLICT', message: '排查范围变化；保留草稿并读取原项目', retryable: false } });
        if (command.payload && typeof command.payload === 'object' && !Array.isArray(command.payload) && command.payload.action === 'global') {
            globalDebugRequestSchema.parse(command.payload);
            const raw = await runtimeRequest(owned, { scope, command, debugAction: true });
            if (raw && typeof raw === 'object' && 'runtimeError' in raw)
                throw new Error('全局排查后台断连；读取原报告，不重放未知操作');
            const result = commandResultSchema.parse(raw);
            if (result.commandId !== command.commandId || result.correlation.requestId !== command.correlation.requestId)
                throw new Error('全局响应关联不匹配');
            if (result.ok)
                globalDebugViewSchema.parse(result.value);
            return result;
        }
        debugRequestSchema.parse(command.payload);
        return executeImplementation(owned.window.webContents.id, command, async (forwarded) => {
            const raw = await runtimeRequest(owned, { scope, command: forwarded, debugAction: true });
            if (raw && typeof raw === 'object' && 'runtimeError' in raw)
                throw Object.assign(new Error('排查后台断连；读取原记录，不盲重试'), { contract: raw.runtimeError });
            return raw;
        }, forwarded => storageRequest(owned, forwarded), openAIHost, anthropicHost, { requestSchema: debugRequestSchema, viewSchema: debugViewSchema });
    });
    ipcMain.handle('api-authoring:execute', async (event, ...args) => {
        const owned = trusted(event);
        if (args.length !== 1)
            throw new Error('Rejected IPC sender or payload');
        const command = commandSchema.parse(args[0]), scope = await currentScope(owned, false);
        if (command.name !== 'authoring.execute' || command.identityId !== scope.identityId || command.projectId !== scope.projectId)
            return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: { code: 'CONFLICT', message: '接口变更范围变化；读取原项目', retryable: false } });
        authoringRequestSchema.parse(command.payload);
        return executeImplementation(owned.window.webContents.id, command, async (forwarded) => {
            const raw = await runtimeRequest(owned, { scope, command: forwarded, apiAuthoringAction: true });
            if (raw && typeof raw === 'object' && 'runtimeError' in raw)
                throw Object.assign(new Error('接口变更后台断连；先读取原请求'), { contract: raw.runtimeError });
            return raw;
        }, forwarded => storageRequest(owned, forwarded), openAIHost, anthropicHost, { requestSchema: authoringRequestSchema, viewSchema: authoringViewSchema });
    });
    ipcMain.handle('implementation:execute', async (event, ...args) => {
        const owned = trusted(event);
        if (args.length !== 1)
            throw new Error('Rejected IPC sender or payload');
        const command = commandSchema.parse(args[0]), scope = await currentScope(owned, false);
        if (command.name !== 'implementation.execute' || command.identityId !== scope.identityId || command.projectId !== scope.projectId)
            return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: { code: 'CONFLICT', message: '实施范围变化；保留草案并读取原项目', retryable: false } });
        implementationRequestSchema.parse(command.payload);
        return executeImplementation(owned.window.webContents.id, command, async (forwarded) => {
            const raw = await runtimeRequest(owned, { scope, command: forwarded, implementationAction: true });
            if (raw && typeof raw === 'object' && 'runtimeError' in raw)
                throw Object.assign(new Error('实施后台断连；核对持久记录，禁止盲重试'), { contract: raw.runtimeError });
            return raw;
        }, forwarded => storageRequest(owned, forwarded), openAIHost, anthropicHost);
    });
    ipcMain.handle('skills:execute', async (event, ...args) => {
        const owned = trusted(event);
        if (args.length !== 1)
            throw new Error('Rejected IPC sender or payload');
        const command = commandSchema.parse(args[0]), scope = await currentScope(owned);
        try {
            if (command.name !== 'skills.execute' || command.identityId !== scope.identityId || command.projectId !== scope.projectId)
                fail('CONFLICT', '$.scope', 'skill 范围变化；返回原项目读取');
            skillsRequestSchema.parse(command.payload);
            const raw = await storageRequest(owned, command);
            if (raw && typeof raw === 'object' && 'storageError' in raw)
                return raw;
            const result = commandResultSchema.parse(raw);
            if (result.commandId !== command.commandId || JSON.stringify(result.correlation) !== JSON.stringify(command.correlation))
                fail('CONFLICT', '$.correlation', 'skill 应答关联不匹配');
            if (result.ok && JSON.stringify(skillsViewSchema.parse(result.value).scope) !== JSON.stringify(scope))
                fail('CONFLICT', '$.scope', 'skill 应答范围变化');
            return result;
        }
        catch (error) {
            return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: toContractError(error) });
        }
    });
    ipcMain.handle('importers:execute', async (event, ...args) => {
        const owned = trusted(event);
        if (args.length !== 1)
            throw new Error('Rejected IPC sender or payload');
        const command = commandSchema.parse(args[0]), scope = await currentScope(owned);
        let selectionController;
        const selectionCancelled = () => commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: { code: 'CANCELLED', message: '来源选择已取消；没有扫描或导入，请关闭选择器后重新选择', retryable: true } });
        try {
            if (command.name !== 'importers.execute' || command.identityId !== scope.identityId || command.projectId !== scope.projectId)
                fail('CONFLICT', '$.scope', '导入范围变化；返回原项目核对批次，不自动重放');
            const request = importersRequestSchema.parse(command.payload);
            let picked;
            if (request.action === 'cancel')
                owned.importSelection?.abort();
            if (request.action === 'scan') {
                if (owned.importSelection)
                    fail('CONFLICT', '$.selection', '来源选择仍在等待返回；关闭原选择器后重试');
                selectionController = new AbortController();
                owned.importSelection = selectionController;
                const extensions = request.adapterId === 'deepseek-harness' ? ['jsonl', 'zstd', 'md'] : ['codex', 'claude-code', 'workbuddy'].includes(request.adapterId) ? ['jsonl', 'md'] : request.adapterId === 'opencode' ? ['json', 'md'] : ['json'];
                const selection = await dialog.showOpenDialog(owned.window, { title: '只读选择导入来源', ...(request.adapterId === 'deepseek-harness' ? { defaultPath: resolveHarnessRoots().home } : {}), properties: request.selection === 'file' ? ['openFile'] : ['openDirectory'], ...(request.selection === 'file' ? { filters: [{ name: '支持的会话 / SKILL.md', extensions }] } : {}) });
                if (selectionController.signal.aborted || selection.canceled || !selection.filePaths[0])
                    return selectionCancelled();
                picked = selection.filePaths[0];
                if (JSON.stringify(scope) !== JSON.stringify(await currentScope(owned)))
                    fail('CONFLICT', '$.scope', '来源选择期间范围变化；重新选择');
                if (selectionController.signal.aborted)
                    return selectionCancelled();
            }
            const raw = await storageRequest(owned, command, picked);
            if (raw && typeof raw === 'object' && 'storageError' in raw)
                return raw;
            const result = commandResultSchema.parse(raw);
            if (result.commandId !== command.commandId || JSON.stringify(result.correlation) !== JSON.stringify(command.correlation))
                fail('CONFLICT', '$.response', '导入响应关联不一致；读取原批次核对');
            if (result.ok) {
                const data = importersViewSchema.parse(result.value);
                if (JSON.stringify(data.scope) !== JSON.stringify(scope))
                    fail('CONFLICT', '$.scope', '导入响应范围不一致');
            }
            return result;
        }
        catch (error) {
            return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: toContractError(error) });
        }
        finally {
            if (selectionController && owned.importSelection === selectionController)
                delete owned.importSelection;
        }
    });
    ipcMain.handle('context:execute', async (event, ...args) => {
        const owned = trusted(event);
        if (args.length !== 1)
            throw new Error('Rejected IPC sender or payload');
        const command = commandSchema.parse(args[0]), scope = await currentScope(owned, false);
        if (command.name !== 'context.execute' || command.identityId !== scope.identityId || command.projectId !== scope.projectId)
            return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: { code: 'CONFLICT', message: '上下文范围变化；读取当前项目后重新检查', retryable: false } });
        contextRequestSchema.parse(command.payload);
        const raw = await storageRequest(owned, command);
        if (raw && typeof raw === 'object' && 'storageError' in raw)
            return raw;
        const result = commandResultSchema.parse(raw);
        if (result.ok)
            contextViewSchema.parse(result.value);
        return result;
    });
    ipcMain.handle('annotations:execute', async (event, ...args) => {
        const owned = trusted(event);
        if (args.length !== 1)
            throw new Error('Rejected IPC sender or payload');
        const command = commandSchema.parse(args[0]), scope = await currentScope(owned, false);
        if (command.name !== 'annotations.execute' || command.identityId !== scope.identityId || command.projectId !== scope.projectId)
            return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: { code: 'CONFLICT', message: '窗口范围变化；保留备注草稿并读取原项目', retryable: false } });
        annotationRequestSchema.parse(command.payload);
        const raw = await storageRequest(owned, command);
        if (raw && typeof raw === 'object' && 'storageError' in raw)
            return raw;
        const result = commandResultSchema.parse(raw);
        if (result.ok)
            annotationViewSchema.parse(result.value);
        return result;
    });
    ipcMain.handle('structures:execute', async (event, ...args) => {
        const owned = trusted(event);
        if (args.length !== 1)
            throw new Error('Rejected IPC sender or payload');
        const command = commandSchema.parse(args[0]), scope = await currentScope(owned, false);
        if (command.name !== 'structures.execute' || command.identityId !== scope.identityId || command.projectId !== scope.projectId)
            return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: { code: 'CONFLICT', message: '窗口范围变化；保留人工草稿，返回原项目读取结构', retryable: false } });
        structureRequestSchema.parse(command.payload);
        const raw = await storageRequest(owned, command);
        if (raw && typeof raw === 'object' && 'storageError' in raw)
            return raw;
        const result = commandResultSchema.parse(raw);
        if (result.ok)
            structureViewSchema.parse(result.value);
        return result;
    });
    ipcMain.handle('api:execute', async (event, ...args) => {
        const owned = trusted(event);
        if (args.length !== 1)
            throw new Error('Rejected IPC sender or payload');
        const command = commandSchema.parse(args[0]), scope = await currentScope(owned, false);
        if (command.name !== 'api.execute' || command.identityId !== scope.identityId || command.projectId !== scope.projectId)
            return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: { code: 'CONFLICT', message: '窗口范围变化；保留接口草稿并返回原项目', retryable: false } });
        const request = apiRequestSchema.parse(command.payload);
        let forwarded = command;
        if (request.action === 'observe') {
            const observation = { ...request.observation, source: 'manual' };
            delete observation.trace;
            forwarded = { ...command, payload: { ...request, observation } };
        }
        const raw = await storageRequest(owned, forwarded);
        if (raw && typeof raw === 'object' && 'storageError' in raw)
            return raw;
        const result = commandResultSchema.parse(raw);
        if (result.ok)
            apiViewSchema.parse(result.value);
        return result;
    });
    ipcMain.handle('navigation:execute', async (event, ...args) => {
        const owned = trusted(event);
        if (args.length !== 1)
            throw new Error('Rejected IPC sender or payload');
        const command = commandSchema.parse(args[0]), scope = await currentScope(owned, false);
        if (command.name !== 'navigation.execute' || command.identityId !== scope.identityId || command.projectId !== scope.projectId)
            return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: { code: 'CONFLICT', message: '窗口范围变化；保留导航草稿并返回原项目', retryable: false } });
        navigationRequestSchema.parse(command.payload);
        const raw = await storageRequest(owned, command);
        if (raw && typeof raw === 'object' && 'storageError' in raw)
            return raw;
        const result = commandResultSchema.parse(raw);
        if (result.ok)
            navigationViewSchema.parse(result.value);
        return result;
    });
    ipcMain.handle('storage:execute', async (event, ...args) => {
        const owned = trusted(event);
        if (args.length > 1)
            throw new Error('Rejected IPC sender or payload');
        const command = args.length ? commandSchema.parse(args[0]) : undefined;
        if (command && command.name !== 'storage.execute')
            throw new Error('Rejected storage command');
        if (command && !authHost.localEnabled && !authHost.active)
            throw new Error('当前配置需要登录平台账户');
        const result = await storageRequest(owned, command);
        if (result && typeof result === 'object' && 'storageError' in result)
            return { storageError: contractErrorSchema.parse(result.storageError) };
        if (!command && !authHost.localEnabled && !authHost.active) {
            const view = storageViewSchema.parse(result);
            return storageViewSchema.parse({ ...view, records: [], projects: [], snapshots: [], identities: [] });
        }
        return command ? commandResultSchema.parse(result) : storageViewSchema.parse(result);
    });
    ipcMain.handle('design:execute', async (event, ...args) => {
        const owned = trusted(event);
        if (args.length !== 1)
            throw new Error('Rejected IPC sender or payload');
        const command = commandSchema.parse(args[0]);
        const scope = await currentScope(owned);
        if (command.name !== 'design.execute' || command.identityId !== scope.identityId || command.projectId !== scope.projectId)
            return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: { code: 'CONFLICT', message: '窗口项目已变化；保留草稿并重新读取设计', retryable: true } });
        designRequestSchema.parse(command.payload);
        const raw = await storageRequest(owned, command);
        if (raw && typeof raw === 'object' && 'storageError' in raw)
            return raw;
        const result = commandResultSchema.parse(raw);
        if (result.ok)
            designViewSchema.parse(result.value);
        return result;
    });
    ipcMain.handle('memory:execute', async (event, ...args) => {
        const owned = trusted(event);
        if (args.length !== 1)
            throw new Error('Rejected IPC sender or payload');
        const command = commandSchema.parse(args[0]);
        const scope = await currentScope(owned, false);
        if (command.name !== 'memory.execute' || command.identityId !== scope.identityId || command.projectId !== scope.projectId)
            return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: { code: 'CONFLICT', message: '窗口范围变化；保留草稿并重新读取记忆', retryable: true } });
        memoryRequestSchema.parse(command.payload);
        const raw = await storageRequest(owned, command);
        if (raw && typeof raw === 'object' && 'storageError' in raw)
            return raw;
        const result = commandResultSchema.parse(raw);
        if (result.ok)
            memoryViewSchema.parse(result.value);
        return result;
    });
    ipcMain.handle('documents:execute', async (event, ...args) => {
        const owned = trusted(event);
        if (args.length !== 1)
            throw new Error('Rejected IPC sender or payload');
        let command = commandSchema.parse(args[0]);
        const scope = await currentScope(owned);
        if (command.name !== 'documents.execute' || command.identityId !== scope.identityId || command.projectId !== scope.projectId)
            return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: { code: 'CONFLICT', message: '窗口范围变化；保留草稿并重新读取文档', retryable: true } });
        const request = documentRequestSchema.parse(command.payload);
        try {
            if (request.action === 'pick-import') {
                const selected = await dialog.showOpenDialog(owned.window, { title: '导入资料（只读原文件，最大 256 KiB）', properties: ['openFile'], filters: [{ name: 'Markdown / Text', extensions: ['md', 'markdown', 'txt'] }, { name: '保留为附件', extensions: ['*'] }] });
                if (selected.canceled || !selected.filePaths[0])
                    return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: { code: 'CANCELLED', message: '文件选择已取消，未导入资料', retryable: true } });
                const file = await open(selected.filePaths[0], 'r');
                let bytes;
                try {
                    const stat = await file.stat();
                    if (!stat.isFile() || stat.size > 262144)
                        fail('LIMIT_EXCEEDED', '$.file', 'Select a regular file of at most 256 KiB; original file unchanged');
                    // Bounded descriptor read even if the source grows after stat.
                    const buffer = Buffer.alloc(262145);
                    let size = 0;
                    while (size < buffer.length) {
                        const result = await file.read(buffer, size, buffer.length - size, null);
                        if (!result.bytesRead)
                            break;
                        size += result.bytesRead;
                    }
                    if (size > 262144)
                        fail('LIMIT_EXCEEDED', '$.file', 'Source grew beyond 256 KiB; original file unchanged');
                    bytes = buffer.subarray(0, size);
                }
                finally {
                    await file.close();
                }
                if (JSON.stringify(scope) !== JSON.stringify(await currentScope(owned)))
                    fail('CONFLICT', '$.scope', 'Scope changed during selection; select again');
                command = commandSchema.parse({ ...command, payload: { action: 'import', name: basename(selected.filePaths[0]), documentType: request.documentType, bytes: bytes.toString('base64') } });
            }
            const raw = await storageRequest(owned, command);
            if (raw && typeof raw === 'object' && 'storageError' in raw)
                return raw;
            const result = commandResultSchema.parse(raw);
            if (result.ok)
                documentViewSchema.parse(result.value);
            return result;
        }
        catch (error) {
            return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: toContractError(error) });
        }
    });
    ipcMain.handle('runtime:execute', async (event, ...args) => {
        const owned = trusted(event);
        if (args.length !== 1)
            throw new Error('Rejected IPC sender or payload');
        const command = commandSchema.parse(args[0]);
        if (command.name !== 'runtime.execute')
            throw new Error('Rejected runtime command');
        const result = await runtimeRequest(owned, { scope: await currentScope(owned), command });
        return result && typeof result === 'object' && 'runtimeError' in result ? result : commandResultSchema.parse(result);
    });
    ipcMain.handle('transfer:execute', async (event, ...args) => {
        const owned = trusted(event);
        if (args.length !== 1)
            throw new Error('Rejected IPC sender or payload');
        const command = commandSchema.parse(args[0]), scope = await currentScope(owned, false);
        try {
            if (command.name !== 'transfer.execute' || command.identityId !== scope.identityId || command.projectId !== scope.projectId)
                fail('CONFLICT', '$.scope', '窗口范围变化；返回原项目读取导出恢复记录');
            const request = transferRequestSchema.parse(command.payload);
            let pickedDirectory;
            if (request.action === 'preview-restore' || request.action === 'start') {
                const zip = request.action === 'preview-restore' && request.kind === 'zip';
                const picked = await dialog.showOpenDialog(owned.window, { title: request.action === 'start' ? '选择目标父目录（只创建新目录或 ZIP）' : '选择普通源码或完整资料来源', properties: zip ? ['openFile'] : ['openDirectory'], ...(zip ? { filters: [{ name: 'ZIP', extensions: ['zip'] }] } : {}) });
                if (picked.canceled || !picked.filePaths[0])
                    return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: { code: 'CANCELLED', message: '选择已取消；未启动导出或恢复', retryable: true } });
                pickedDirectory = picked.filePaths[0];
                if (JSON.stringify(scope) !== JSON.stringify(await currentScope(owned, false)))
                    fail('CONFLICT', '$.scope', '选择期间范围变化；重新预览');
            }
            const raw = await runtimeRequest(owned, { scope, command, transferAction: true, ...(pickedDirectory ? { pickedDirectory } : {}) });
            if (raw && typeof raw === 'object' && 'runtimeError' in raw)
                return raw;
            const result = commandResultSchema.parse(raw);
            if (result.ok) {
                const next = transferViewSchema.parse(result.value).scope;
                if (request.action === 'adopt') {
                    if (JSON.stringify(scope) !== JSON.stringify(await currentScope(owned, false)))
                        fail('CONFLICT', '$.scope', '恢复已完成但窗口范围变化；在最近项目核对');
                    const changed = commandResultSchema.parse(await storageRequest(owned, storageCommand(scope, { action: 'select-scope', scope: next })));
                    if (!changed.ok)
                        return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: changed.error });
                }
            }
            return result;
        }
        catch (e) {
            return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: toContractError(e) });
        }
    });
    ipcMain.handle('source-import:execute', async (event, ...args) => {
        const owned = trusted(event);
        if (args.length !== 1)
            throw new Error('Rejected IPC sender or payload');
        const command = commandSchema.parse(args[0]);
        const scope = await currentScope(owned, false);
        if (command.name !== 'imports.execute' || command.identityId !== scope.identityId || command.projectId !== scope.projectId)
            return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: { code: 'CONFLICT', message: '窗口范围已变化；重新读取导入历史', retryable: true } });
        try {
            const request = importRequestSchema.parse(command.payload);
            let pickedSource;
            let pickedParent;
            if (request.action === 'start') {
                if (request.kind !== 'git') {
                    const selected = await dialog.showOpenDialog(owned.window, { title: request.kind === 'zip' ? '选择标准源码 ZIP' : '选择普通源码/Git 目录', properties: request.kind === 'zip' ? ['openFile'] : ['openDirectory'], ...(request.kind === 'zip' ? { filters: [{ name: 'ZIP', extensions: ['zip'] }] } : {}) });
                    if (selected.canceled || !selected.filePaths[0])
                        return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: { code: 'CANCELLED', message: '选择已取消；未启动导入', retryable: true } });
                    pickedSource = selected.filePaths[0];
                }
                if (request.kind !== 'directory') {
                    const selected = await dialog.showOpenDialog(owned.window, { title: '选择导入父目录（只创建新目录）', properties: ['openDirectory'] });
                    if (selected.canceled || !selected.filePaths[0])
                        return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: { code: 'CANCELLED', message: '选择已取消；未创建目录', retryable: true } });
                    pickedParent = selected.filePaths[0];
                }
                if (JSON.stringify(scope) !== JSON.stringify(await currentScope(owned, false)))
                    fail('CONFLICT', '$.scope', '选择期间范围变化；重新选择');
            }
            const raw = await runtimeRequest(owned, { scope, command, importAction: true, ...(pickedSource ? { pickedSource } : {}), ...(pickedParent ? { pickedParent } : {}) });
            if (raw && typeof raw === 'object' && 'runtimeError' in raw)
                return raw;
            const result = commandResultSchema.parse(raw);
            if (result.ok) {
                const next = importViewSchema.parse(result.value).scope;
                if (request.action === 'adopt') {
                    if (JSON.stringify(scope) !== JSON.stringify(await currentScope(owned, false)))
                        fail('CONFLICT', '$.scope', '项目已导入，但窗口范围已变化；返回导入历史核对');
                    const changed = commandResultSchema.parse(await storageRequest(owned, storageCommand(scope, { action: 'select-scope', scope: next })));
                    if (!changed.ok)
                        return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: changed.error });
                }
            }
            return result;
        }
        catch (error) {
            return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: toContractError(error) });
        }
    });
    ipcMain.handle('preview:execute', async (event, ...args) => {
        const owned = trusted(event);
        if (args.length !== 1)
            throw new Error('Rejected IPC sender or payload');
        const command = commandSchema.parse(args[0]);
        try {
            const scope = await currentScope(owned);
            if (command.name !== 'preview.execute' || command.identityId !== scope.identityId || command.projectId !== scope.projectId)
                fail('CONFLICT', '$.scope', '窗口身份/项目已变化；重新读取预览记录');
            const request = previewRequestSchema.parse(command.payload);
            const host = async (previewAction) => { if (JSON.stringify(scope) !== JSON.stringify(owned.scope))
                fail('CONFLICT', '$.scope', '预览所属窗口范围变化；重新连接'); const result = await runtimeRequest(owned, { scope, previewAction }); if (result && typeof result === 'object' && 'runtimeError' in result)
                throw new PreviewFailure(contractErrorSchema.parse(result.runtimeError)); return result; };
            let value;
            if (request.action === 'prepare-run')
                value = await host({ action: 'run', kind: request.action, appPath: request.appPath, port: request.port });
            else if (request.action === 'authorize-run' || request.action === 'run-status' || request.action === 'stop-run')
                value = await host({ action: 'run', kind: request.action, jobId: request.jobId });
            else if (request.action === 'connect') {
                const url = new URL(request.url);
                if (url.protocol !== 'http:' || !['127.0.0.1', '[::1]'].includes(url.hostname) || url.username || url.password || url.search)
                    fail('INVALID_VALUE', '$.url', '使用不含凭据/查询参数的本地 HTTP 开发地址');
                await host({ action: 'prepare', appPath: request.appPath });
                if (JSON.stringify(scope) !== JSON.stringify(await currentScope(owned)))
                    fail('CONFLICT', '$.scope', '准备期间项目变化；重新连接');
                await openPreview(owned, url.href, async (view) => {
                    const control = new PreviewControl(view, host, request.appPath, url.origin, async (observation) => {
                        if (JSON.stringify(scope) !== JSON.stringify(owned.scope))
                            return;
                        const raw = await storageRequest(owned, apiCommand(scope, { action: 'observe', observation }));
                        const result = commandResultSchema.parse(raw);
                        if (!result.ok)
                            throw new Error('请求索引保存失败');
                    });
                    owned.previewControl = control;
                    owned.previewCleanup = () => { control.close(); if (owned.previewControl === control)
                        owned.previewControl = undefined; };
                    await control.initialize();
                });
                if (owned.previewStatus.state !== 'ready')
                    throw new PreviewFailure({ code: 'UNAVAILABLE', message: owned.previewStatus.message, retryable: true });
                value = await owned.previewControl.read();
            }
            else if (request.action === 'close') {
                closePreview(owned);
                value = await host({ action: 'saved' });
            }
            else if (request.action === 'read' && !owned.previewControl)
                value = await host({ action: 'saved' });
            else {
                const control = owned.previewControl;
                if (!control)
                    fail('CONFLICT', '$.preview', '先连接 React 开发映射预览');
                switch (request.action) {
                    case 'read':
                        value = await control.read();
                        break;
                    case 'mode':
                        value = await control.mode(request.mode);
                        break;
                    case 'choose':
                        value = await control.choose(request.runtimeId);
                        break;
                    case 'save-note':
                        value = await control.note(request.body);
                        break;
                    case 'reassociate':
                        value = await control.note('', { id: request.noteId, version: request.expectedVersion });
                        break;
                    case 'reload':
                        await control.reload();
                        value = await host({ action: 'saved' });
                        break;
                }
            }
            if (JSON.stringify(scope) !== JSON.stringify(owned.scope))
                fail('CONFLICT', '$.scope', '操作期间范围变化；重新读取持久备注');
            return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: true, value: previewViewSchema.parse(value) });
        }
        catch (error) {
            return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: error instanceof PreviewFailure ? error.error : toContractError(error) });
        }
    });
    ipcMain.handle('web:execute', async (event, ...args) => {
        const owned = trusted(event);
        if (args.length !== 1)
            throw new Error('Rejected IPC sender or payload');
        const command = commandSchema.parse(args[0]);
        const scope = await currentScope(owned);
        if (command.name !== 'web.execute' || command.identityId !== scope.identityId || command.projectId !== scope.projectId)
            return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: { code: 'CONFLICT', message: '窗口身份/项目已变化，请重新读取生成状态', retryable: true } });
        webRequestSchema.parse(command.payload);
        const raw = await runtimeRequest(owned, { scope, command, webAction: true });
        if (raw && typeof raw === 'object' && 'runtimeError' in raw)
            return raw;
        const result = commandResultSchema.parse(raw);
        if (result.ok)
            webViewSchema.parse(result.value);
        return result;
    });
    ipcMain.handle('ios:execute', async (event, ...args) => {
        const owned = trusted(event);
        if (args.length !== 1)
            throw new Error('Rejected IPC sender or payload');
        const command = commandSchema.parse(args[0]);
        const scope = await currentScope(owned);
        if (command.name !== 'ios.execute' || command.identityId !== scope.identityId || command.projectId !== scope.projectId)
            return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: { code: 'CONFLICT', message: '窗口身份/项目变化；重新读取 iOS 面板', retryable: false } });
        iosRequestSchema.parse(command.payload);
        const raw = await runtimeRequest(owned, { scope, command, iosAction: true });
        if (raw && typeof raw === 'object' && 'runtimeError' in raw)
            return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: contractErrorSchema.parse(raw.runtimeError) });
        const result = commandResultSchema.parse(raw);
        if (result.ok)
            iosViewSchema.parse(result.value);
        return result;
    });
    ipcMain.handle('android:execute', async (event, ...args) => {
        const owned = trusted(event);
        if (args.length !== 1)
            throw new Error('Rejected IPC sender or payload');
        const command = commandSchema.parse(args[0]);
        const scope = await currentScope(owned);
        if (command.name !== 'android.execute' || command.identityId !== scope.identityId || command.projectId !== scope.projectId)
            return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: { code: 'CONFLICT', message: '窗口身份/项目变化；重新读取 Android 面板', retryable: true } });
        androidRequestSchema.parse(command.payload);
        const raw = await runtimeRequest(owned, { scope, command, androidAction: true });
        if (raw && typeof raw === 'object' && 'runtimeError' in raw)
            return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: contractErrorSchema.parse(raw.runtimeError) });
        const result = commandResultSchema.parse(raw);
        if (result.ok)
            androidViewSchema.parse(result.value);
        return result;
    });
    ipcMain.handle('flutter:execute', async (event, ...args) => {
        const owned = trusted(event);
        if (args.length !== 1)
            throw new Error('Rejected IPC sender or payload');
        const command = commandSchema.parse(args[0]);
        const scope = await currentScope(owned);
        if (command.name !== 'flutter.execute' || command.identityId !== scope.identityId || command.projectId !== scope.projectId)
            return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: { code: 'CONFLICT', message: '窗口身份/项目已变化，请重新读取生成状态', retryable: true } });
        flutterRequestSchema.parse(command.payload);
        const raw = await runtimeRequest(owned, { scope, command, flutterAction: true });
        if (raw && typeof raw === 'object' && 'runtimeError' in raw)
            return raw;
        const result = commandResultSchema.parse(raw);
        if (result.ok)
            flutterViewSchema.parse(result.value);
        return result;
    });
    ipcMain.handle('builds:execute', async (event, ...args) => {
        const owned = trusted(event);
        if (args.length !== 1)
            throw new Error('Rejected IPC sender or payload');
        const command = commandSchema.parse(args[0]);
        const scope = await currentScope(owned);
        if (command.name !== 'builds.execute' || command.identityId !== scope.identityId || command.projectId !== scope.projectId)
            return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: { code: 'CONFLICT', message: '窗口身份/项目已变化，请重读远程构建状态', retryable: true } });
        const raw = await runtimeRequest(owned, { scope, command, buildsAction: true });
        if (raw && typeof raw === 'object' && 'runtimeError' in raw)
            return raw;
        const result = commandResultSchema.parse(raw);
        if (result.ok)
            buildsViewSchema.parse(result.value);
        return result;
    });
    ipcMain.handle('refactor:execute', async (event, ...args) => {
        const owned = trusted(event);
        if (args.length !== 1)
            throw new Error('Rejected IPC sender or payload');
        const command = commandSchema.parse(args[0]), scope = await currentScope(owned);
        if (command.name !== 'refactor.execute' || command.identityId !== scope.identityId || command.projectId !== scope.projectId)
            return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: { code: 'CONFLICT', message: '语义改名范围已变化；重新读取原项目', retryable: false } });
        refactorRequestSchema.parse(command.payload);
        const raw = await runtimeRequest(owned, { scope, command, refactorAction: true });
        if (raw && typeof raw === 'object' && 'runtimeError' in raw)
            return raw;
        if (JSON.stringify(scope) !== JSON.stringify(owned.scope))
            throw new Error('Window scope changed during semantic analysis');
        const result = commandResultSchema.parse(raw);
        if (result.ok)
            refactorViewSchema.parse(result.value);
        return result;
    });
    ipcMain.handle('consistency:execute', async (event, ...args) => {
        const owned = trusted(event);
        if (args.length !== 1)
            throw new Error('Rejected IPC sender or payload');
        const command = commandSchema.parse(args[0]);
        const scope = await currentScope(owned);
        if (command.name !== 'consistency.execute' || command.identityId !== scope.identityId || command.projectId !== scope.projectId)
            return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: { code: 'CONFLICT', message: '全局改名范围已变化；读取原项目后核对', retryable: false } });
        consistencyRequestSchema.parse(command.payload);
        const raw = await runtimeRequest(owned, { scope, command, refactorAction: true });
        if (raw && typeof raw === 'object' && 'runtimeError' in raw)
            return raw;
        const result = commandResultSchema.parse(raw);
        if (result.ok)
            consistencyViewSchema.parse(result.value);
        return result;
    });
    ipcMain.handle('changes:execute', async (event, ...args) => {
        const owned = trusted(event);
        if (args.length !== 1)
            throw new Error('Rejected IPC sender or payload');
        const command = commandSchema.parse(args[0]);
        const scope = await currentScope(owned);
        if (command.name !== 'changes.execute' || command.identityId !== scope.identityId || command.projectId !== scope.projectId)
            return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: { code: 'CONFLICT', message: '窗口范围已变化；保留草稿并重新读取变更集', retryable: false } });
        changesRequestSchema.parse(command.payload);
        const raw = await runtimeRequest(owned, { scope, command, changesAction: true });
        if (raw && typeof raw === 'object' && 'runtimeError' in raw)
            return raw;
        const result = commandResultSchema.parse(raw);
        if (result.ok)
            changesViewSchema.parse(result.value);
        return result;
    });
    ipcMain.handle('git:execute', async (event, ...args) => {
        const owned = trusted(event);
        if (args.length !== 1)
            throw new Error('Rejected IPC sender or payload');
        const command = commandSchema.parse(args[0]);
        const scope = await currentScope(owned);
        if (command.name !== 'git.execute' || command.identityId !== scope.identityId || command.projectId !== scope.projectId)
            return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: { code: 'CONFLICT', message: '窗口身份或项目变化；重新读取 Git 后操作', retryable: false } });
        const request = gitRequestSchema.parse(command.payload);
        const raw = await runtimeRequest(owned, { scope, command, gitAction: true });
        if (raw && typeof raw === 'object' && 'runtimeError' in raw)
            return raw;
        const result = commandResultSchema.parse(raw);
        if (result.ok && request.action !== 'cancel')
            gitViewSchema.parse(result.value);
        return result;
    });
    ipcMain.handle('projects:execute', async (event, ...args) => {
        const owned = trusted(event);
        if (args.length !== 1)
            throw new Error('Rejected IPC sender or payload');
        const command = commandSchema.parse(args[0]);
        const scope = await currentScope(owned, false);
        if (command.name !== 'projects.execute' || command.identityId !== scope.identityId || command.projectId !== scope.projectId)
            return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: { code: 'CONFLICT', message: '窗口项目已变化；重新读取项目控制台', retryable: true } });
        const request = projectRequestSchema.parse(command.payload);
        let pickedDirectory;
        if (['create', 'open-directory', 'bind-directory'].includes(request.action)) {
            const selected = await dialog.showOpenDialog(owned.window, { title: request.action === 'create' ? '选择新项目的父目录' : '选择普通源码目录', properties: ['openDirectory'] });
            if (selected.canceled || !selected.filePaths[0])
                return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: { code: 'CANCELLED', message: '目录选择已取消；未修改项目', retryable: true } });
            if (JSON.stringify(scope) !== JSON.stringify(await currentScope(owned, false)))
                throw new Error('选择期间身份/项目已变化；重新选择');
            pickedDirectory = selected.filePaths[0];
        }
        const raw = await runtimeRequest(owned, { scope, command, projectAction: true, ...(pickedDirectory ? { pickedDirectory } : {}) });
        if (raw && typeof raw === 'object' && 'runtimeError' in raw)
            return raw;
        const result = commandResultSchema.parse(raw);
        if (result.ok) {
            const next = projectViewSchema.parse(result.value).scope;
            if (JSON.stringify(scope) !== JSON.stringify(next)) {
                const latest = await currentScope(owned, false);
                if (JSON.stringify(scope) !== JSON.stringify(latest))
                    throw new Error('操作已保存，但窗口范围已变化；重新读取目录核对，不要重复创建');
                const changed = commandResultSchema.parse(await storageRequest(owned, storageCommand(scope, { action: 'select-scope', scope: next })));
                if (!changed.ok)
                    return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: changed.error });
            }
        }
        return result;
    });
    ipcMain.handle('projects:trash', async (event, ...args) => {
        const owned = trusted(event);
        if (args.length !== 0)
            throw new Error('Rejected IPC sender or payload');
        const scope = await currentScope(owned);
        const protectedRoots = [app.getPath('userData'), app.getPath('home'), app.getPath('documents'), app.getPath('desktop'), app.getPath('downloads'), app.getAppPath(), process.env.SystemRoot ?? 'C:\\Windows', process.env.ProgramFiles ?? 'C:\\Program Files', process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', process.cwd()];
        const initial = await runtimeRequest(owned, { scope, trashCheck: 'begin', protectedRoots });
        if (!initial || typeof initial !== 'object' || 'runtimeError' in initial || !('root' in initial) || typeof initial.root !== 'string' || !('token' in initial) || typeof initial.token !== 'string')
            return initial;
        try {
            const choice = await dialog.showMessageBox(owned.window, { type: 'warning', title: '删除磁盘源码', message: '将整个源码目录移入 Windows 回收站', detail: initial.root + '\n管理记录和本地资料仍保留。关闭目录内的服务并确认已备份。', buttons: ['取消', '将目录移入回收站'], defaultId: 0, cancelId: 0, noLink: true });
            if (choice.response !== 1)
                return { cancelled: true };
            if (JSON.stringify(scope) !== JSON.stringify(await currentScope(owned)))
                throw new Error('确认期间项目变化；未删除目录');
            const latest = await runtimeRequest(owned, { scope, trashCheck: 'check', token: initial.token, protectedRoots });
            if (JSON.stringify(initial) !== JSON.stringify(latest))
                throw new Error('目录或配置已变化；重新核对后操作');
            await shell.trashItem(initial.root);
            return { trashed: true };
        }
        finally {
            await runtimeRequest(owned, { scope, trashCheck: 'end', token: initial.token });
        }
    });
    ipcMain.handle('projects:help', async (event, ...args) => {
        trusted(event);
        if (args.length !== 1)
            throw new Error('Rejected IPC sender or payload');
        const dependency = enumeration(dependencies).parse(args[0]);
        await shell.openExternal(helpLinks[dependency]);
        return { opened: true };
    });
    ipcMain.handle('runtime:select-directory', async (event, ...args) => {
        const owned = trusted(event);
        if (args.length !== 0)
            throw new Error('Rejected IPC sender or payload');
        const scope = await currentScope(owned);
        const selection = await dialog.showOpenDialog(owned.window, { title: '选择允许执行任务的目录', properties: ['openDirectory'] });
        if (selection.canceled || !selection.filePaths[0])
            return { cancelled: true };
        if (JSON.stringify(scope) !== JSON.stringify(await currentScope(owned)))
            throw new Error('选择期间项目已变化；重新选择目录');
        const result = await runtimeRequest(owned, { scope, selectRoot: selection.filePaths[0] });
        return result && typeof result === 'object' && 'runtimeError' in result ? result : runtimeViewSchema.parse(result);
    });
    ipcMain.handle('runtime:subscribe', async (event, ...args) => {
        const owned = trusted(event);
        if (args.length !== 0)
            throw new Error('Rejected IPC sender or payload');
        const result = await runtimeRequest(owned, { scope: await currentScope(owned), subscribe: true });
        return result && typeof result === 'object' && 'runtimeError' in result ? result : runtimeViewSchema.parse(result);
    });
    ipcMain.handle('workbench:execute', async (event, ...args) => {
        const owned = trusted(event);
        if (args.length !== 1)
            throw new Error('Rejected IPC sender or payload');
        const command = commandSchema.parse(args[0]);
        try {
            const request = workbenchRequestSchema.parse(command.payload);
            const scope = await currentScope(owned, false, !['read', 'save-layout', 'close-preview', 'preview-bounds'].includes(request.action));
            if (command.name !== 'workbench.execute' || command.identityId !== scope.identityId || command.projectId !== scope.projectId)
                fail('CONFLICT', '$.scope', '窗口项目已变化；重新读取工作台后操作');
            switch (request.action) {
                case 'read':
                    owned.layout = !authHost.localEnabled && !authHost.active ? { ...defaultLayout(), activeTab: '账户设置' } : preferences.get(scope).layout;
                    break;
                case 'save-layout':
                    owned.layout = request.layout;
                    await saveWindow(owned);
                    break;
                case 'open-window': {
                    const catalog = storageViewSchema.parse(await storageRequest(owned));
                    if (request.scope.identityId !== scope.identityId || !request.scope.projectId || !catalog.projects.some(p => p.id === request.scope.projectId))
                        fail('CONFLICT', '$.scope', '请选择当前身份下的现有项目，再打开独立窗口');
                    const existing = [...windows.values()].find(w => JSON.stringify(w.scope ?? w.initialScope) === JSON.stringify(request.scope));
                    if (existing) {
                        if (!process.env.EVERYONECODE_AUTOMATED)
                            existing.window.show();
                        existing.window.focus();
                    }
                    else
                        await createWindow(request.scope);
                    break;
                }
                case 'open-preview':
                    if (!scope.projectId)
                        fail('CONFLICT', '$.scope', '先选择项目，再打开开发预览');
                    void openPreview(owned, request.url).catch(() => previewNotify(owned, { state: 'failed', message: '地址不支持。请填写不含凭据的 http://127.0.0.1:端口 或 http://[::1]:端口，并确认服务已启动。' }));
                    break;
                case 'close-preview':
                    closePreview(owned);
                    break;
                case 'preview-bounds': {
                    if (owned.preview) {
                        const b = request.bounds;
                        const contentSize = owned.window.getContentSize();
                        const width = contentSize[0];
                        const height = contentSize[1];
                        owned.preview.setBounds({ x: Math.min(b.x, width), y: Math.min(b.y, height), width: Math.max(0, Math.min(b.width, width - b.x)), height: Math.max(0, Math.min(b.height, height - b.y)) });
                        owned.preview.setVisible(b.visible && owned.previewStatus.state === 'ready' && b.width > 0 && b.height > 0);
                    }
                    break;
                }
            }
            return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: true, value: viewState(owned, scope) });
        }
        catch (error) {
            return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: toContractError(error) });
        }
    });
    await createWindow(preferences.lastScope);
    console.log('EveryoneCode desktop ready');
}).catch(error => {
    console.error(JSON.stringify(redactDiagnostic({ phase: 'desktop-startup', name: error instanceof Error ? error.name : 'Error', code: error?.code, message: error instanceof Error ? error.message.slice(0, 1500) : 'Unknown startup error', stack: error instanceof Error ? error.stack?.slice(0, 4000) : undefined })));
    console.error('Desktop startup failed. Run pnpm build and retry.');
    if (!process.env.EVERYONECODE_AUTOMATED)
        dialog.showErrorBox('EveryoneCode 启动失败', '保留本地资料、迁移副本和旧安装包。检查磁盘空间与权限，使用兼容版本重新打开；开发环境可重新构建。');
    app.exit(1);
});
let quitting = false;
let stopped;
function stopServices() {
    return stopped ??= (async () => {
        releaseStopping = true;
        clearInterval(orchestratorTimer);
        authHost?.close();
        for (const owned of windows.values()) {
            owned.importSelection?.abort();
            await saveWindow(owned);
            openAIHost?.close(owned.window.webContents.id);
            anthropicHost?.close(owned.window.webContents.id);
            gatewayClients.get(owned.window.webContents.id)?.client.close();
        }
        await Promise.all([orchestrator?.close(), agentHost?.runtime.close()]);
        const deadline = Date.now() + 15000;
        while (runtimePending.size || storagePending.size || openAIHost?.busy || anthropicHost?.busy) {
            if (Date.now() > deadline)
                throw Error('后台任务未停止；保存未知结果而不宣称正常退出');
            await new Promise(r => setTimeout(r, 50));
        }
        await preferences?.flush();
        localBudget?.close();
        for (const worker of workers)
            await worker.terminate();
        await Promise.all([runtimeWorker, storageWorker].filter((w) => !!w).map(worker => new Promise((accept, reject) => {
            const timer = setTimeout(() => { void worker.terminate(); reject(Error('后台退出超时')); }, 15000);
            worker.once('exit', code => { clearTimeout(timer); if (code === 0)
                accept();
            else
                reject(Error('后台非正常退出')); });
            worker.postMessage({ close: true });
        })));
    })();
}
app.on('before-quit', event => {
    if (quitting)
        return;
    event.preventDefault();
    quitting = true;
    void stopServices().then(() => releaseState.clean()).then(() => app.exit(0), () => app.exit(1));
});
app.on('window-all-closed', () => app.quit());
