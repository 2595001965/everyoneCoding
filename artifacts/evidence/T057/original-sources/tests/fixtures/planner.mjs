import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { workflowFixture } from './workflow.mjs';
import { Planner, plannerCommand } from '../../packages/planner/dist/index.js';
import { ApiIndex } from '../../packages/api-index/dist/index.js';
import { DesignEngine } from '../../packages/design-engine/dist/index.js';
import { AnnotationCenter } from '../../packages/annotations/dist/index.js';
import { createStableId, linkFeaturePage } from '../../packages/domain/dist/index.js';
import { JobRunner } from '../../packages/runtime/dist/index.js';
import { ProjectService } from '../../packages/projects/dist/index.js';
import { ChangeSetService } from '../../packages/changesets/dist/index.js';
export async function plannerFixture() {
  const f = await workflowFixture(), source = resolve(f.directory, 'source'); await mkdir(source);
  await writeFile(resolve(source, 'server.ts'), "import Fastify from 'fastify'; const app = Fastify(); app.post('/items', async request => ({title:request.body.title}));\n");
  await writeFile(resolve(source, 'behavior.mjs'), "import assert from 'node:assert/strict'; assert.equal([1,2].map(n=>n*2).join(','), '2,4'); console.log('actual assertion passed');\n");
  f.store.saveProjectManagement(f.scope, { schemaVersion: 1, root: source, removed: false, config: { schemaVersion: 1, services: [] }, lastOpenedAt: new Date().toISOString() }, 0);
  let v = await f.call({ action: 'create', name: '事项三端实施', mode: 'new' }), workflowId = v.current.ref.stableId;
  await f.finish(workflowId, 'requirements'); await f.confirm(workflowId, 'requirements'); await f.finish(workflowId, 'interface');
  const engine = new DesignEngine(f.store);
  for (const d of engine.list(f.scope)) { const design = engine.read(f.scope, d.id).state.design, nodeId = createStableId(); design.pages.push({ id: createStableId(), name: '详情', route: '/detail', rootNodeId: nodeId }); design.nodes.push({ id: nodeId, name: '详情根', kind: 'container', children: [], layout: { mode: 'flow', axis: 'vertical', gap: 12, align: 'start' }, props: {}, platformExtensions: {}, events: [], bindings: [] }); engine.commit(f.scope, d.id, design.ref.version, design); }
  v = await f.call({ action: 'read', id: workflowId }); const stage = v.current.state.stages[1];
  v = await f.call({ action: 'review-current', id: workflowId, stage: 'interface', expectedVersion: v.current.ref.version, artifacts: stage.artifacts.map(a => engine.read(f.scope, a.ref.stableId).document.ref), sources: stage.sources.map(a => a.ref) });
  await f.confirm(workflowId, 'interface'); await f.finish(workflowId, 'technical'); await f.confirm(workflowId, 'technical');
  const pages = new AnnotationCenter(f.store).catalog(f.scope).filter(e => e.entity.ref.kind === 'page').map(e => e.entity);
  for (const page of pages) f.store.save(f.scope, { entity: page, expectedVersion: 0 });
  const feature = { schemaVersion: 1, ref: { ...f.scope, kind: 'feature', stableId: createStableId(), version: 1 }, name: '跨页面事项管理', description: '列表与详情共用状态' }; f.store.save(f.scope, { entity: feature, expectedVersion: 0 });
  for (const page of pages) f.store.save(f.scope, { entity: linkFeaturePage(feature, page), expectedVersion: 0 });
  const apis = new ApiIndex(f.store); await apis.refresh(f.scope);
  const runner = new JobRunner(f.database, { roots: [source], tools: { node: process.execPath } }), projects = new ProjectService(f.database, runner), changes = new ChangeSetService(projects, resolve(f.directory, 'storage/changesets'));
  const center = new Planner(f.store, f.center, apis, async (scope, id) => runner.store.get(scope, id));
  const call = async payload => { const r = await center.execute(plannerCommand(f.scope, payload), f.scope); if (!r.ok) throw new Error(r.error.issues?.map(i => i.message).join(';') || r.error.message); return r.value; };
  const create = async () => { const w = f.center.view(f.scope, workflowId); return call({ action: 'create', workflowId, expectedWorkflowVersion: w.current.ref.version }); };
  const action = async (id, payload) => { const v = await call({ action: 'read', id }); return call({ ...payload, id, expectedVersion: v.current.ref.version }); };
  const produce = async (id, taskId) => {
    let v = await call({ action: 'read', id }), draft = structuredClone(v.current.state.draft), t = draft.tasks.find(t => t.id === taskId); t.files = ['behavior.mjs'];
    await action(id, { action: 'save', draft }); await action(id, { action: 'approve' }); await action(id, { action: 'task', taskId, operation: 'start' });
    const file = await changes.execute({ ...plannerCommand(f.scope, { action: 'read' }), name: 'changes.execute', payload: { action: 'read-file', path: 'behavior.mjs' } }, f.scope);
    const p = await changes.plan(f.scope, { schemaVersion: 1, name: '实际文件产物', files: [{ path: 'behavior.mjs', operation: 'update', baseHash: file.value.file.baseHash, content: file.value.file.content + '// accepted change\n' }], updates: [], dependencies: [], validations: [], externalEffects: [] });
    const result = await changes.apply(f.scope, p.current.ref.stableId, ['file:behavior.mjs']); await action(id, { action: 'link-change', taskId, change: result.current.ref });
    return result.current.ref;
  };
  const proof = async (id, taskId, criterionId, change, exit = 0) => {
    const jobId = createStableId(), spec = { schemaVersion: 1, jobId, taskId, name: '实际计划项验证', scope: f.scope, correlation: { requestId: createStableId(), jobId, taskId, changeSetId: change.stableId, causationId: criterionId }, steps: [{ id: createStableId(), name: '实际断言与退出', tool: 'node', argv: exit ? ['-e', 'process.exit(9)'] : ['behavior.mjs'], cwd: source, timeoutMs: 10000, recovery: 'manual' }] };
    const p = runner.prepare(spec), grant = runner.authorize(spec, p.digest); runner.submit(spec, grant); await runner.settled(jobId);
    return action(id, { action: 'verify', taskId, criterionId, jobId });
  };
  const close = async () => { await projects.close(); await runner.close(); f.store.close(); };
  return { ...f, source, workflowId, pages, feature, apis, runner, projects, changes, planner: center, planCall: call, create, action, produce, proof, close };
}
