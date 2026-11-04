import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { LocalStore } from '../../packages/storage/dist/index.js';
import { DesignEngine } from '../../packages/design-engine/dist/index.js';
import { AnnotationCenter, annotationCommand } from '../../packages/annotations/dist/index.js';
import { createStableId } from '../../packages/domain/dist/index.js';
import { root } from '../../tooling/process.mjs';
export async function annotationFixture() {
  await mkdir(resolve(root, 'artifacts/runtime'), { recursive: true }); const directory = await mkdtemp(resolve(root, 'artifacts/runtime/T031-')), source = resolve(directory, 'source'); await mkdir(source);
  const database = resolve(directory, 'storage/everyonecode.sqlite'), store = new LocalStore(database), identity = store.createIdentity('备注验收身份');
  const project = store.createProject(identity.ref.stableId, '三端对象备注项目', { schemaVersion: 1, root: source, removed: false, lastOpenedAt: new Date().toISOString(), config: { schemaVersion: 1, services: [] } });
  const scope = { identityId: identity.ref.stableId, projectId: project.ref.stableId }, engine = new DesignEngine(store), center = new AnnotationCenter(store);
  const create = (kind, name, fields) => { const entity = { schemaVersion: 1, name, ref: { ...scope, kind, stableId: createStableId(), version: 1 }, ...fields }; store.save(scope, { entity, expectedVersion: 0 }); return entity; };
  const feature = create('feature', '事项创建', { description: '在多个页面创建事项' }), second = create('feature', '权限检查', { description: '同一页面的第二功能' });
  const designs = [];
  for (const target of ['web', 'android', 'ios']) {
    let state = engine.create(scope, target + '事项设计', target), design = structuredClone(state.design), buttonId = createStableId(), componentId = createStableId(), instanceId = createStableId();
    const node = (id, name, kind, children = [], props = {}) => ({ id, name, kind, children, layout: { mode: 'flow', axis: 'vertical', gap: 12, align: 'start' }, props, platformExtensions: {}, events: [], bindings: [] });
    design.nodes[0].children.push(buttonId, instanceId); design.nodes.push(node(buttonId, '提交事项', 'button', [], { text: '提交' }), node(componentId, '共享说明', 'text', [], { text: '事项规则' }), { ...node(instanceId, '说明实例', 'instance'), instance: { componentId, overrides: [] } }); design.components.push({ nodeId: componentId, name: '共享说明' });
    state = engine.commit(scope, design.ref.stableId, design.ref.version, design); designs.push({ target, design: state.design, buttonId, componentId, instanceId });
  }
  const code = 'export const submit = () => 1;\n'; await writeFile(resolve(source, 'submit.ts'), code);
  const page = create('page', '真实源码映射页面', { target: 'web', route: '/source' });
  const mapping = { adapter: 'react-tsx', adapterVersion: '1', path: 'submit.ts', revision: createHash('sha256').update(code).digest('hex'), anchor: 'submit', confidence: 'exact', displayLine: 1 };
  const element = create('element', '源码提交按钮', { page: page.ref, source: mapping });
  const call = async payload => { const result = await center.execute(annotationCommand(scope, payload), scope); if (!result.ok) throw new Error(JSON.stringify(result.error)); return result.value; };
  const targetFor = async (kind, id) => (await center.view(scope)).catalog.find(c => c.target.ref.kind === kind && c.target.ref.stableId === id).target;
  return { directory, database, source, store, scope, engine, center, create, feature, second, designs, page, element, mapping, call, targetFor };
}
