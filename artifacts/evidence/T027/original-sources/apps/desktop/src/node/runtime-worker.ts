import { parentPort, workerData } from 'node:worker_threads';
import { JobRunner } from '@everyonecode/runtime';
import { RuntimeService } from '@everyonecode/runtime/service';
import { toContractError } from '@everyonecode/contracts';
import { scopeSchema } from '@everyonecode/storage/protocol';
import { commandSchema, commandResultSchema, fail } from '@everyonecode/contracts';
import { runtimeRequestSchema, runtimeViewSchema } from '@everyonecode/runtime/protocol';
import { realpathSync } from 'node:fs';
import { relative, isAbsolute } from 'node:path';
import { ProjectService, findTools } from '@everyonecode/projects';
import { GitService } from '@everyonecode/git';
import { WebCodegenService } from '@everyonecode/codegen-web/service';
import { SourceImportService } from '@everyonecode/import-source';
import { dirname, resolve } from 'node:path';
let runner: JobRunner | undefined; let service: RuntimeService | undefined; let startupError: unknown;
let projects: ProjectService | undefined;
let git: GitService | undefined;
let web: WebCodegenService | undefined;
let sourceImport: SourceImportService | undefined;
const subscriptions = new Map<number, () => void>();
const roots = new Map<string, string[]>();
try { runner = new JobRunner(workerData.databasePath, { roots: [], tools: { ...await findTools(), ...workerData.tools } }); service = new RuntimeService(runner); projects = new ProjectService(workerData.databasePath, runner);
  const endpoint = process.env.EVERYONECODE_GIT_AI_ENDPOINT; const model = process.env.EVERYONECODE_GIT_AI_MODEL; const apiKey = process.env.EVERYONECODE_GIT_AI_KEY;
  git = new GitService(projects, runner, endpoint && model && apiKey ? { endpoint, model, apiKey } : undefined); web = new WebCodegenService(projects); sourceImport = new SourceImportService(projects, resolve(dirname(workerData.databasePath), 'source-imports'), git); }
catch (error) { startupError = toContractError(error); }
parentPort!.on('message', async ({ id, sessionId, command, scope: inputScope, selectRoot, subscribe, unsubscribe, close, projectAction, gitAction, webAction, importAction, pickedSource, pickedParent, pickedDirectory, trashCheck, protectedRoots, token }) => {
  if (close) { for (const dispose of subscriptions.values()) dispose(); await sourceImport?.close(); await projects?.close(); await runner?.close(); parentPort!.close(); return; }
  try {
    if (unsubscribe) { subscriptions.get(sessionId)?.(); subscriptions.delete(sessionId); return; }
    if (!runner || !service) { parentPort!.postMessage({ id, error: startupError }); return; }
    const scope = scopeSchema.parse(inputScope);
    if (importAction) { parentPort!.postMessage({ id, value: await sourceImport!.execute(command, scope, { ...(pickedSource ? { source: pickedSource } : {}), ...(pickedParent ? { parent: pickedParent } : {}) }) }); return; }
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
