import { parentPort, workerData } from 'node:worker_threads';
import { LocalStore } from '@everyonecode/storage';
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
parentPort!.on('message', async ({ id, sessionId, initialScope, command, initialize, dispose, close }) => {
  if (close) { store?.close(); parentPort!.close(); return; }
  try {
    if (dispose) { services.delete(sessionId); return; }
    if (!store) { parentPort!.postMessage({ id, error: startupError }); return; }
    let service = services.get(sessionId);
    if (!service) {
      service = new StorageService(store);
      if (initialScope) { const scope = scopeSchema.parse(initialScope); store.revision(scope); service.execute(storageCommand(service.view().scope, { action: 'select-scope', scope })); }
      services.set(sessionId, service);
    }
    if (!initialize && command?.name === 'pricing.execute') {
      const request = pricingReconcileSchema.parse(command.payload);
      parentPort!.postMessage({ id, value: await pricing.execute(store, service.view().scope, { ...command, name: 'providers.execute', payload: { action: 'pricing-read' } }, request.records) }); return;
    }
    if (!initialize && command?.name === 'providers.execute' && command.payload?.action?.startsWith('pricing-')) {
      const scope = service.view().scope, models = (await catalog.repository(store, scope)).view(scope).models.map(model => model.model);
      parentPort!.postMessage({ id, value: await pricing.execute(store, scope, command, [], models) }); return;
    }
    parentPort!.postMessage({ id, value: initialize ? service.view() : command?.name === 'context.execute' ? await new ContextCenter(store, workerData.contextPath ?? resolve(workerData.databasePath, '..', 'contexts')).execute(command, service.view().scope) : command?.name === 'memory.extraction' ? executeExtraction(new MemoryCenter(store), service.view().scope, command) : command?.name === 'usage.execute' ? executeUsage(new UsageRepository(store), service.view().scope, command) : command?.name === 'providers.execute' ? await catalog.execute(store, service.view().scope, command) : command?.name === 'memory.execute' ? executeMemory(new MemoryCenter(store), service.view().scope, command) : command?.name === 'documents.execute' ? executeDocuments(new DocumentCenter(store), service.view().scope, command) : command?.name === 'design.execute' ? executeDesign(new DesignEngine(store), service.view().scope, command) : service.execute(command) });
  } catch (error) { parentPort!.postMessage({ id, error: storageError(error) }); }
});
