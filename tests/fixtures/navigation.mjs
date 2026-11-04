import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { annotationFixture } from './annotations.mjs';
import { backendSource } from './api/project.mjs';
import { ApiIndex } from '../../packages/api-index/dist/index.js';
import { BackendNavigation, navigationCommand } from '../../packages/navigation/dist/index.js';
import { StructureCenter, structureCommand } from '../../packages/structure-index/dist/index.js';
import { createStableId } from '../../packages/domain/dist/index.js';
export async function navigationFixture() {
  const f = await annotationFixture(), api = new ApiIndex(f.store), navigation = new BackendNavigation(f.store, api), structures = new StructureCenter(f.store), nodeId = createStableId();
  await writeFile(resolve(f.source, 'server.mjs'), backendSource);
  await writeFile(resolve(f.source, 'package.json'), JSON.stringify({ type: 'module', dependencies: { react: '19.3.0', fastify: '5.12.5' } }));
  await writeFile(resolve(f.source, 'Page.tsx'), `import React from 'react'; export function Page(){return <button data-ec-node="${nodeId}" onClick={()=>fetch('/api/items',{method:'POST'})}>创建</button>;}`);
  await structures.refresh(f.scope);
  const bound = await structures.execute(structureCommand(f.scope, { action: 'bind-source', page: f.page.ref, nodeId }), f.scope); if (!bound.ok) throw Error(JSON.stringify(bound));
  await f.call({ action: 'feature-page', feature: await f.targetFor('feature', f.feature.ref.stableId), page: await f.targetFor('page', f.page.ref.stableId), linked: true });
  await structures.refresh(f.scope); await api.refresh(f.scope);
  const initial = await api.view(f.scope);
  await api.execute((await import('../../packages/api-index/dist/protocol.js')).apiCommand(f.scope, { action: 'settings', expectedGeneration: initial.generation, settings: { backendFile: 'server.mjs', backendOrigin: 'http://127.0.0.1:31337', frontendOrigin: 'http://127.0.0.1:31337' } }), f.scope);
  const call = async payload => { const r = await navigation.execute(navigationCommand(f.scope, payload), f.scope); if (!r.ok) throw Error(JSON.stringify(r.error)); return r.value; };
  const target = id => new (f.center.constructor)(f.store).catalog(f.scope).find(c => c.target.ref.stableId === id).target;
  const link = async (target, interfaceId, event = 'onClick') => { const view = await call({ action: 'read' }); return call({ action: 'link', id: createStableId(), expectedGeneration: view.generation, expectedVersion: view.api.entries.find(e => e.ref.stableId === interfaceId).ref.version, target, interfaceId, event, reason: '验收用户明确核对该事件与接口' }); };
  return { ...f, api, navigation, structures, nodeId, navCall: call, navTarget: target, link };
}
