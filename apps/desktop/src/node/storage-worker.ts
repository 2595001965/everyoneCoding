import { parentPort, workerData } from 'node:worker_threads';
import { LocalStore } from '@everyonecode/storage';
import { IdentityDirectory } from '@everyonecode/identity';
import { StorageService, storageError, storageCommand } from '@everyonecode/storage/service';
import type { ContractError } from '@everyonecode/contracts';
import { scopeSchema } from '@everyonecode/storage/protocol';
import { DesignEngine } from '@everyonecode/design-engine';
import { executeDesign } from '@everyonecode/design-engine/service';
import { DocumentCenter } from '@everyonecode/documents';
import { executeDocuments } from '@everyonecode/documents/service';
import { MemoryCenter } from '@everyonecode/memory';
import { executeMemory } from '@everyonecode/memory/service';
import { executeExtraction } from '@everyonecode/memory/extraction';
import { ContextCenter } from '@everyonecode/context';
import { WorkflowCenter } from '@everyonecode/workflows';
import { Planner } from '@everyonecode/planner';
import { ImportCenter, exchangeAdapter } from '@everyonecode/importers-core';
import { openCodeAdapter } from '@everyonecode/importers-opencode';
import { codexAdapter } from '@everyonecode/importers-codex';
import { claudeCodeAdapter } from '@everyonecode/importers-claude-code';
import { workBuddyAdapter } from '@everyonecode/importers-workbuddy';
import { deepSeekHarnessAdapter } from '@everyonecode/importers-deepseek-harness';
import { SkillCenter } from '@everyonecode/skills';
import { DatabaseSync } from 'node:sqlite';
import { jobSchema } from '@everyonecode/runtime/protocol';
import { AnnotationCenter } from '@everyonecode/annotations';
import { StructureCenter } from '@everyonecode/structure-index';
import { ApiIndex } from '@everyonecode/api-index';
import { BackendNavigation } from '@everyonecode/navigation';
import { resolve } from 'node:path';
import { RemoteCatalogClient } from '@everyonecode/remote-catalog';
import { UsageRepository, executeUsage } from '@everyonecode/usage/service';
import { PricingRepository } from '@everyonecode/pricing/service';
import { pricingReconcileSchema } from '@everyonecode/pricing/protocol';

let store: LocalStore | undefined;
const services = new Map<number, StorageService>();
const catalog = new RemoteCatalogClient(resolve(workerData.databasePath, '..', 'remote-catalog'));
const pricing = new PricingRepository(resolve(workerData.databasePath, '..', 'pricing'));
let startupError: ContractError | undefined;
try { store = new LocalStore(workerData.databasePath); }
catch (error) { startupError = storageError(error); parentPort!.postMessage({ startupError }); }
const structures = store && new StructureCenter(store);
const apis = store && new ApiIndex(store);
const importers = store && new ImportCenter(store, [exchangeAdapter, openCodeAdapter, codexAdapter, claudeCodeAdapter, workBuddyAdapter, deepSeekHarnessAdapter]);
const jobs = store && new DatabaseSync(workerData.databasePath, { readOnly: true });
const planner = store && new Planner(store, new WorkflowCenter(store, new ContextCenter(store, workerData.contextPath ?? resolve(workerData.databasePath, '..', 'contexts'))), apis!, async (scope, id) => {
  const row = jobs!.prepare('SELECT json FROM runtime_jobs WHERE id=? AND identity=? AND scope=?').get(id, scope.identityId, scope.projectId!);
  return row ? jobSchema.parse(JSON.parse(String(row.json))) : undefined;
});
let indexing = false, closing = false;
const structureTimer = setInterval(async () => {
  if (!store || !structures || indexing || closing) return; indexing = true;
  try { const scopes = new Map([...services.values()].map(s => { const scope = s.view().scope; return [JSON.stringify(scope), scope]; }));
    for (const scope of scopes.values()) if (scope.projectId && !closing) { await structures.autoRefresh(scope); await apis?.autoRefresh(scope); }
  } catch { /* The next explicit read diagnoses scope errors; never fake a successful rebuild. */ }
  finally { indexing = false; }
}, 4000);
structureTimer.unref();
parentPort!.on('message', async ({ id, sessionId, initialScope, command, initialize, dispose, close, pickedImportPath, identityAction, authenticatedIdentity }) => {
  if (close) { closing = true; clearInterval(structureTimer); jobs?.close(); store?.close(); parentPort!.close(); return; }
  try {
    if (dispose) { services.delete(sessionId); return; }
    if (!store) { parentPort!.postMessage({ id, error: startupError }); return; }
    const directory = new IdentityDirectory(store);
    if (identityAction) {
      const action = identityAction;
      const value = action.action === 'local' ? directory.local() : action.action === 'inventory' ? directory.inventory(action.id) : action.action === 'activate' ? directory.activate(action.origin, action.account, action.source, action.migrate, action.fingerprint) : undefined;
      if (value === undefined) throw new Error('未知身份操作');
      parentPort!.postMessage({ id, value }); return;
    }
    let service = services.get(sessionId);
    if (!service) {
      service = new StorageService(store, identityId => directory.allowed(identityId, authenticatedIdentity));
      const scope = initialScope ? scopeSchema.parse(initialScope) : { identityId: directory.local(), projectId: null };
      if (!directory.allowed(scope.identityId, authenticatedIdentity)) throw new Error('账户身份未登录');
      store.revision(scope); service.execute(storageCommand(service.view().scope, { action: 'select-scope', scope }));
      services.set(sessionId, service);
    }
    if (!directory.allowed(service.view().scope.identityId, authenticatedIdentity)) throw new Error('账户已退出；请返回本地身份');
    if (command?.name === 'storage.execute' && command.payload?.action === 'select-scope' && !directory.allowed(command.payload.scope.identityId, authenticatedIdentity)) throw new Error('不能读取未登录账户的资料');
    if (command?.name === 'storage.execute' && command.payload?.action === 'save' && command.payload.entity?.ref?.kind === 'identity') {
      const saved = directory.identity(service.view().scope.identityId), proposed = command.payload.entity;
      if (proposed.mode !== saved.mode || proposed.accountId !== saved.accountId) throw new Error('账户归属只能通过已验证的账户迁移入口修改');
    }
    if (!initialize && command?.name === 'usage.statistics') {
      const scope=service.view().scope,manifest=store.identityManifest(scope.identityId),records=manifest.filter(r=>r.kind==='usage').map(r=>store!.get({identityId:scope.identityId,projectId:r.projectId},{kind:'usage',stableId:r.id})!.entity);
      parentPort!.postMessage({id,value:{records,projects:[...new Set(manifest.map(r=>r.projectId))]}});return;
    }
    if (!initialize && command?.name === 'pricing.execute') {
      const request = pricingReconcileSchema.parse(command.payload);
      parentPort!.postMessage({ id, value: await pricing.execute(store, service.view().scope, { ...command, name: 'providers.execute', payload: { action: 'pricing-read' } }, request.records) }); return;
    }
    if (!initialize && command?.name === 'structures.execute') { parentPort!.postMessage({ id, value: await structures!.execute(command, service.view().scope) }); return; }
    if (!initialize && command?.name === 'workflows.execute') { parentPort!.postMessage({ id, value: await new WorkflowCenter(store, new ContextCenter(store, workerData.contextPath ?? resolve(workerData.databasePath, '..', 'contexts'))).execute(command, service.view().scope, command.payload?.action === 'receive') }); return; }
    if (!initialize && command?.name === 'planner.execute') { parentPort!.postMessage({ id, value: await planner!.execute(command, service.view().scope) }); return; }
    if (!initialize && command?.name === 'importers.execute') { parentPort!.postMessage({ id, value: await importers!.execute(command, service.view().scope, pickedImportPath) }); return; }
    if (!initialize && command?.name === 'skills.execute') { parentPort!.postMessage({ id, value: await new SkillCenter(store).execute(command, service.view().scope) }); return; }
    if (!initialize && command?.name === 'api.execute') { parentPort!.postMessage({ id, value: await apis!.execute(command, service.view().scope) }); return; }
    if (!initialize && command?.name === 'navigation.execute') { parentPort!.postMessage({ id, value: await new BackendNavigation(store!, apis!).execute(command, service.view().scope) }); return; }
    if (!initialize && command?.name === 'providers.execute' && command.payload?.action?.startsWith('pricing-')) {
      const scope = service.view().scope, models = (await catalog.repository(store, scope)).view(scope).models.map(model => model.model);
      parentPort!.postMessage({ id, value: await pricing.execute(store, scope, command, [], models) }); return;
    }
    parentPort!.postMessage({ id, value: initialize ? service.view() : command?.name === 'annotations.execute' ? await new AnnotationCenter(store).execute(command, service.view().scope) : command?.name === 'context.execute' ? await new ContextCenter(store, workerData.contextPath ?? resolve(workerData.databasePath, '..', 'contexts')).execute(command, service.view().scope) : command?.name === 'memory.extraction' ? executeExtraction(new MemoryCenter(store), service.view().scope, command) : command?.name === 'usage.execute' ? executeUsage(new UsageRepository(store), service.view().scope, command) : command?.name === 'providers.execute' ? await catalog.execute(store, service.view().scope, command) : command?.name === 'memory.execute' ? executeMemory(new MemoryCenter(store), service.view().scope, command) : command?.name === 'documents.execute' ? executeDocuments(new DocumentCenter(store), service.view().scope, command) : command?.name === 'design.execute' ? executeDesign(new DesignEngine(store), service.view().scope, command) : service.execute(command) });
  } catch (error) { parentPort!.postMessage({ id, error: storageError(error) }); }
});
