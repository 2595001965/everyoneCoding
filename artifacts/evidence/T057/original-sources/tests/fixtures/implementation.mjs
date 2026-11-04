import { resolve } from 'node:path';
import { writeFile, mkdir } from 'node:fs/promises';
import { plannerFixture } from './planner.mjs';
import { ImplementationEngine, implementationCommand } from '../../packages/implementation-engine/dist/index.js';
import { createStableId } from '../../packages/domain/dist/index.js';
import { AnnotationCenter } from '../../packages/annotations/dist/index.js';
export async function implementationFixture(paths = ['behavior.mjs', 'route.mjs', 'service.mjs', 'repository.mjs', 'submit.mjs']) {
  const f = await plannerFixture();
  for (const entry of new AnnotationCenter(f.store).catalog(f.scope)) if (entry.entity.ref.kind === 'element' && !f.store.get(f.scope, { kind: 'element', stableId: entry.entity.ref.stableId })) f.store.save(f.scope, { entity: entry.entity, expectedVersion: 0 });
  const engine = new ImplementationEngine(f.planner, f.contexts, f.changes, resolve(f.directory, 'storage/implementation'));
  let v = await f.create(), planId = v.current.ref.stableId, draft = structuredClone(v.current.state.draft), task = draft.tasks[0];
  task.files = paths; task.objects.push(new AnnotationCenter(f.store).catalog(f.scope).find(e => e.entity.ref.kind === 'element' && 'page' in e.entity && e.entity.page.stableId === task.objects[0].stableId && e.entity.name === '创建事项').entity.ref);
  await f.action(planId, { action: 'save', draft }); await f.action(planId, { action: 'approve' }); await f.action(planId, { action: 'task', taskId: task.id, operation: 'start' });
  const call = async (payload, trusted = false) => { const command = trusted ? { ...implementationCommand(f.scope, { action: 'read' }), payload } : implementationCommand(f.scope, payload); const r = await engine.execute(command, f.scope, trusted); if (!r.ok) throw new Error(r.error.issues?.map(i => i.message).join(';') || r.error.message); return r.value; };
  const prepare = async (extra = {}, instruction = '按已确认事项规则实施所选表单按钮，保留三端和无关功能') => { v = await f.planCall({ action: 'read', id: planId }); const ref = f.store.get(f.scope, { kind: 'task', stableId: task.id }).entity.ref; const snapshot = await f.context(instruction, { target: ref }); return call({ action: 'prepare', id: createStableId(), planId, expectedPlanVersion: v.current.ref.version, taskId: task.id, contextId: snapshot.id, model: f.model, backend: 'required', rules: '标题2至80个字符；保存后可重新读取；失败保留输入', backendFiles: ['route.mjs', 'service.mjs', 'repository.mjs'], ...extra }); };
  const action = async (id, payload) => { const r = await call({ action: 'read', id }); return call({ ...payload, id, expectedVersion: r.current.version }); };
  const output = r => ({ schemaVersion: 1, summary: '显式协议样本；不是模型生成证据', questions: [], backend: true, routes: [{ method: 'POST', path: '/items', handler: 'route.mjs', service: 'service.mjs', data: 'repository.mjs', bindings: [{ target: 'web', path: 'submit.mjs' }] }], proposal: { schemaVersion: 1, name: '所选表单提交', files: paths.map(path => { const file = r.files.find(f => f.path === path); return file.hash ? { path, operation: 'update', baseHash: file.hash, content: file.content + '// scoped implementation\n' } : { path, operation: 'create', content: 'export const supported = true;\n' }; }), updates: [], dependencies: [], validations: [], externalEffects: [] } });
  const complete = async (r, value = output(r)) => { await action(r.id, { action: 'generate' }); return call({ action: 'receive', id: r.id, state: 'completed', raw: JSON.stringify(value), reason: '协议边界测试输出，不是外部模型' }, true); };
  await mkdir(resolve(f.directory, 'evidence'), { recursive: true }); await writeFile(resolve(f.directory, 'evidence/source.txt'), f.source);
  return { ...f, engine, engineCall: call, prepare, engineAction: action, output, complete, planId, task };
}
