import { parentPort, workerData } from 'node:worker_threads';
import { JobRunner } from '@everyonecode/runtime';
import { redactLog } from '@everyonecode/runtime/redact';
import { RuntimeService } from '@everyonecode/runtime/service';
import { toContractError } from '@everyonecode/contracts';
import { scopeSchema } from '@everyonecode/storage/protocol';
import { commandSchema, commandResultSchema, fail } from '@everyonecode/contracts';
import { runtimeRequestSchema, runtimeViewSchema } from '@everyonecode/runtime/protocol';
import { realpathSync } from 'node:fs';
import { relative, isAbsolute } from 'node:path';
import { ProjectService, findTools } from '@everyonecode/projects';
import { GitService } from '@everyonecode/git';
import { FlutterCodegenService } from '@everyonecode/codegen-flutter/service';
import { WebCodegenService } from '@everyonecode/codegen-web/service';
import { ChangeSetService } from '@everyonecode/changesets';
import { DebugCenter } from '@everyonecode/debugger';
import { GlobalDebugCenter } from '@everyonecode/debugger/global';
import { ImplementationEngine } from '@everyonecode/implementation-engine';
import { Planner } from '@everyonecode/planner';
import { WorkflowCenter } from '@everyonecode/workflows';
import { ContextCenter } from '@everyonecode/context';
import { ApiAuthoring } from '@everyonecode/api-authoring';
import { ApiIndex } from '@everyonecode/api-index';
import { RefactorCenter } from '@everyonecode/refactor';
import { ConsistencyCenter } from '@everyonecode/consistency';
import { SourceImportService } from '@everyonecode/import-source';
import { ProjectTransfer } from '@everyonecode/project-transfer';
import { PreviewSourceService, viewSchema as previewViewSchema, limits } from '@everyonecode/preview-web';
import { dirname, resolve } from 'node:path';
import { AgentTools } from '@everyonecode/agent-runtime/tools';
import { WorkspaceService } from '@everyonecode/agent-orchestrator/workspace';
import { AgentMergeService } from '@everyonecode/agent-orchestrator/merge';
import { buildsExecute, desktopBuildService } from './builds-host.js';
import { AndroidService } from '@everyonecode/mobile-runtime';
import { DesktopIosService } from '@everyonecode/mobile-runtime/ios';
let ios: DesktopIosService | undefined;
let android: AndroidService | undefined;
let runner: JobRunner | undefined; let service: RuntimeService | undefined; let startupError: unknown;
let projects: ProjectService | undefined;
let git: GitService | undefined;
let web: WebCodegenService | undefined;
let flutter: FlutterCodegenService | undefined;
let changes: ChangeSetService | undefined;
let implementation: ImplementationEngine | undefined;
let debug: DebugCenter | undefined;
let globalDebug: GlobalDebugCenter | undefined;
let apiAuthoring: ApiAuthoring | undefined;
let refactor: RefactorCenter | undefined;
let sourceImport: SourceImportService | undefined;
let transfer: ProjectTransfer | undefined;
let preview: PreviewSourceService | undefined;
let agentTools: AgentTools | undefined;
let agentWorkspaces: WorkspaceService | undefined;
let agentMerge: AgentMergeService | undefined;
const subscriptions = new Map<number, () => void>();
const roots = new Map<string, string[]>();
try { runner = new JobRunner(workerData.databasePath, { roots: [], tools: { ...await findTools(), ...workerData.tools } }); service = new RuntimeService(runner); projects = new ProjectService(workerData.databasePath, runner);
  const endpoint = process.env.EVERYONECODE_GIT_AI_ENDPOINT; const model = process.env.EVERYONECODE_GIT_AI_MODEL; const apiKey = process.env.EVERYONECODE_GIT_AI_KEY;
  android = new AndroidService(projects);
  ios = new DesktopIosService(projects, scope => desktopBuildService(projects!, resolve(dirname(workerData.databasePath), 'remote-builds')).settings(scope), resolve(dirname(workerData.databasePath), 'ios-sessions'));
  changes = new ChangeSetService(projects, resolve(dirname(workerData.databasePath), 'changesets'));
  const contexts = new ContextCenter(projects.local, resolve(dirname(workerData.databasePath), 'contexts'));
  implementation = new ImplementationEngine(new Planner(projects.local, new WorkflowCenter(projects.local, contexts), new ApiIndex(projects.local), async (scope, id) => runner!.store.get(scope, id)), contexts, changes, resolve(dirname(workerData.databasePath), 'implementation'));
  apiAuthoring = new ApiAuthoring(changes, contexts, resolve(dirname(workerData.databasePath), 'api-authoring'));
  debug = new DebugCenter(contexts, changes, resolve(dirname(workerData.databasePath), 'debug'));
  globalDebug = new GlobalDebugCenter(debug, resolve(dirname(workerData.databasePath), 'global-debug'));
  refactor = new RefactorCenter(projects, changes);
  agentTools = new AgentTools(projects, changes);
  transfer = new ProjectTransfer(projects, resolve(dirname(workerData.databasePath), 'transfers'), resolve(dirname(workerData.databasePath), '../agents/sessions'));
  git = new GitService(projects, runner, endpoint && model && apiKey ? { endpoint, model, apiKey } : undefined, changes); agentWorkspaces = new WorkspaceService(projects, git, resolve(dirname(workerData.databasePath), 'agent-workspaces')); web = new WebCodegenService(projects); flutter = new FlutterCodegenService(projects); sourceImport = new SourceImportService(projects, resolve(dirname(workerData.databasePath), 'source-imports'), git); preview = new PreviewSourceService(projects); }
catch (error) { console.error('Runtime startup failed:', redactLog(error instanceof Error ? error.message : String(error))); startupError = toContractError(error); }
if (agentWorkspaces && changes) agentMerge = new AgentMergeService(agentWorkspaces, changes);
const refactorTimer = setInterval(() => { void refactor?.autoRefresh(); }, 4000); refactorTimer.unref();
parentPort!.on('message', async ({ id, sessionId, command, scope: inputScope, selectRoot, subscribe, unsubscribe, close, projectAction, gitAction, webAction, flutterAction, androidAction, iosAction, changesAction, implementationAction, apiAuthoringAction, debugAction, refactorAction, agentAction, agentWorkspaceAction, agentMergeEntries, importAction, transferAction, previewAction, buildsAction, pickedSource, pickedParent, pickedDirectory, trashCheck, protectedRoots, token }) => {
  if (close) { clearInterval(refactorTimer); refactor?.close(); for (const dispose of subscriptions.values()) dispose(); android?.close(); await sourceImport?.close(); await transfer?.close(); await projects?.close(); await runner?.close(); parentPort!.close(); return; }
  try {
    if (unsubscribe) { subscriptions.get(sessionId)?.(); subscriptions.delete(sessionId); return; }
    if (!runner || !service) { parentPort!.postMessage({ id, error: startupError }); return; }
    const scope = scopeSchema.parse(inputScope);
    if (apiAuthoringAction) { parentPort!.postMessage({id,value:await apiAuthoring!.execute(command,scope,command.payload?.action==='receive')});return; }
    if (debugAction) { parentPort!.postMessage({ id, value: command.payload?.action === 'global' ? await globalDebug!.execute(command, scope) : await debug!.execute(command, scope, command.payload?.action === 'receive') }); return; }
    if (implementationAction) { parentPort!.postMessage({ id, value: await implementation!.execute(command, scope, command.payload?.action === 'receive') }); return; }
    if (agentMergeEntries) { parentPort!.postMessage({ id, value: await agentMerge!.execute(command, scope, agentMergeEntries) }); return; }
    if (agentWorkspaceAction) { parentPort!.postMessage({ id, value: await agentWorkspaces!.execute(agentWorkspaceAction) }); return; }
    if (refactorAction) { parentPort!.postMessage({ id, value: command.name === 'consistency.execute' ? await new ConsistencyCenter(refactor!, changes!).execute(command, scope) : await refactor!.execute(command, scope) }); return; }
    if (transferAction) { parentPort!.postMessage({ id, value: await transfer!.execute(command, scope, pickedDirectory) }); return; }
    if (iosAction) { parentPort!.postMessage({ id, value: await ios!.executeCurrentRelease(command, scope) }); return; }
    if (androidAction) { parentPort!.postMessage({ id, value: await android!.execute(command, scope) }); return; }
    if (agentAction) { parentPort!.postMessage({ id, value: await agentTools!.execute(scope, agentAction) }); return; }
    if (buildsAction) { parentPort!.postMessage({ id, value: await buildsExecute(scope, commandSchema.parse(command), projects!, resolve(dirname(workerData.databasePath), 'remote-builds')) }); return; }
    if (changesAction) { parentPort!.postMessage({ id, value: await changes!.execute(command, scope) }); return; }
    if (previewAction) {
      let value;
      switch (previewAction.action) {
        case 'prepare': value = await preview!.prepare(scope, previewAction.appPath); break;
        case 'transform': value = await preview!.transform(scope, previewAction.appPath, previewAction.path, previewAction.compiled); break;
        case 'inspect': value = await preview!.inspect(scope, previewAction.snapshot); break;
        case 'note': value = await preview!.note(scope, previewAction.snapshot, previewAction.body, previewAction.replace); break;
        case 'run': value = await preview!.run(scope, previewAction.kind, previewAction.appPath, previewAction.port, previewAction.jobId); break;
        case 'saved': { const root = await preview!.root(scope); const notes = preview!.read(scope, root).registry.notes.map(note => ({ ...note, state: 'pending', reason: '尚未连接实际预览；选择目标后可重新关联' })); value = previewViewSchema.parse({ schemaVersion: 1, scope, message: '已读取持久备注；先启动并连接本地 React 开发服务', mode: 'run', notes, logs: [], events: [], excerpt: '', limits, editable: false }); break; }
        default: fail('INVALID_VALUE', '$.previewAction', '未知预览后台动作');
      }
      parentPort!.postMessage({ id, value }); return;
    }
    if (importAction) { parentPort!.postMessage({ id, value: await sourceImport!.execute(command, scope, { ...(pickedSource ? { source: pickedSource } : {}), ...(pickedParent ? { parent: pickedParent } : {}) }) }); return; }
    if (flutterAction) { parentPort!.postMessage({ id, value: await flutter!.execute(command, scope) }); return; }
    if (webAction) { parentPort!.postMessage({ id, value: await web!.execute(command, scope) }); return; }
    if (gitAction) { parentPort!.postMessage({ id, value: await git!.execute(command, scope) }); return; }
    if (projectAction) { parentPort!.postMessage({ id, value: await projects!.execute(command, scope, pickedDirectory) }); return; }
    if (trashCheck) {
      const value = trashCheck === 'begin' ? await projects!.beginTrash(scope, protectedRoots) : trashCheck === 'check' ? await projects!.checkTrash(scope, token, protectedRoots) : projects!.endTrash(scope, token);
      parentPort!.postMessage({ id, value: value ?? { released: true } }); return;
    }
    const key = JSON.stringify(scope); const allowed = roots.get(key) ?? [];
    const view = () => runtimeViewSchema.parse({ ...service!.view(scope), roots: allowed });
    if (selectRoot) {
      const canonical = realpathSync(selectRoot);
      if (!allowed.includes(canonical)) allowed.push(canonical); roots.set(key, allowed);
      if (!runner.policy.roots.includes(canonical)) runner.policy.roots.push(canonical);
      parentPort!.postMessage({ id, value: view() });
    } else if (subscribe) {
      subscriptions.get(sessionId)?.(); subscriptions.set(sessionId, runner.subscribe('desktop:' + sessionId, scope, event => parentPort!.postMessage({ sessionId, event })));
      parentPort!.postMessage({ id, value: view() });
    } else {
      const parsed = commandSchema.parse(command);
      try {
        const request = runtimeRequestSchema.parse(parsed.payload);
        if ('spec' in request) projects!.assertNotDeleting(scope);
        if ('spec' in request) for (const step of runner.prepare(request.spec).commands) {
          if (!allowed.some(root => { const path = relative(root, step.cwd); return !isAbsolute(path) && path !== '..' && !path.startsWith('..\\') && !path.startsWith('../'); })) fail('CONFLICT', '$.cwd', 'Select an allowed directory in this project before preparing or authorizing a task');
        }
      } catch (error) { parentPort!.postMessage({ id, value: commandResultSchema.parse({ commandId: parsed.commandId, correlation: parsed.correlation, ok: false, error: toContractError(error) }) }); return; }
      const result = service.execute(command, scope);
      parentPort!.postMessage({ id, value: result.ok ? { ...result, value: runtimeViewSchema.parse({ ...result.value as object, roots: allowed }) } : result });
    }
  } catch (error) { parentPort!.postMessage({ id, error: toContractError(error) }); }
});
