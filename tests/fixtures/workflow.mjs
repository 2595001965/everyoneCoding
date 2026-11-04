import { mkdtemp, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { LocalStore } from '../../packages/storage/dist/index.js';
import { ContextCenter } from '../../packages/context/dist/index.js';
import { WorkflowCenter, workflowCommand } from '../../packages/workflows/dist/index.js';
import { createStableId } from '../../packages/domain/dist/index.js';
import { root } from '../../tooling/process.mjs';
export function workflowOutput(shape) {
  const output = structuredClone(shape);
  if (output.stage === 'interface') for (const d of output.designs) {
    const id = createStableId(); d.nodes[0].children.push(id); d.nodes.push({ id, name: '创建事项', kind: 'button', children: [], layout: { mode: 'flow', axis: 'vertical', gap: 12, align: 'start' }, props: { text: '创建事项' }, events: [{ trigger: 'activate', action: 'custom', payload: { interface: 'POST /items' } }], bindings: [], platformExtensions: {} });
  }
  if (output.stage === 'requirements') Object.assign(output, { title: '事项管理需求', goals: '管理事项，覆盖Web和Android', users: '普通用户', features: '列表、详情、创建、状态切换', pages: '列表、创建表单、详情', flows: '提交真实后端创建后返回列表', constraints: 'Web、Android本次交付；iOS／Apple暂停，失败可重试', acceptance: '创建成功后能读取事项；失败保留草稿' });
  if (output.stage === 'technical') Object.assign(output, { title: '事项技术方案', selection: 'React/Flutter/Fastify，复用已验证基线', architecture: 'Web和Android客户端连接独立业务API', modules: '列表、表单、详情、权限模块', data: 'Item(id,title,status)，使用事务写入', interfaces: 'POST /items；GET /items', targets: { web: 'React组件', android: 'Flutter Widget与Android网络配置' }, buildDeploy: 'Vite构建；Android Gradle；Apple暂停；独立测试数据库', testing: '表单校验、权限失败、真实API和Android原生回归' });
  return output;
}
export async function workflowFixture() {
  await mkdir(resolve(root, 'artifacts/runtime'), { recursive: true }); const directory = await mkdtemp(resolve(root, 'artifacts/runtime/T035-'));
  const database = resolve(directory, 'storage/everyonecode.sqlite'), store = new LocalStore(database), identity = store.createIdentity('流程测试身份'), project = store.createProject(identity.ref.stableId, '三端流程项目');
  const scope = { identityId: identity.ref.stableId, projectId: project.ref.stableId }, contexts = new ContextCenter(store, resolve(directory, 'storage/contexts')), center = new WorkflowCenter(store, contexts);
  const model = { providerId: createStableId(), modelId: 'explicit-protocol-fixture', endpointType: 'openai-responses', configVersion: 1 };
  const call = async (payload, trusted = false) => { const c = trusted ? { ...workflowCommand(scope, { action: 'read' }), payload } : workflowCommand(scope, payload); const r = await center.execute(c, scope, trusted); if (!r.ok) throw new Error(r.error.issues?.map(i => i.message).join(';') || r.error.message); return r.value; };
  const context = async (instruction = '生成事项管理，保留已确认需求和Web/Android范围约束，Apple暂停', extra = {}) => { const opts = { instruction, query: '', budget: 200000, reservedOutput: 16000, add: [], pin: [], exclude: [], decisions: [], ...extra }; const s = await contexts.prepare(scope, createStableId(), opts); return s.status === 'ready' ? s : contexts.prepare(scope, createStableId(), { ...opts, decisions: s.decisions.map(d => ({ source: d.source, choice: 'keep-source' })) }); };
  const generate = async (id, stage, extra = {}) => { const fixed = await context(undefined, extra), v = await call({ action: 'read', id }); return call({ action: 'generate', id, expectedVersion: v.current.ref.version, stage, model, contextId: fixed.id }); };
  const finish = async (id, stage) => { let v = await generate(id, stage); const run = v.current.state.runs.at(-1), output = workflowOutput(JSON.parse(v.dispatch.prompt).expectedShape); v = await call({ action: 'receive', id, runId: run.id, state: 'completed', raw: JSON.stringify(output), reason: '明确协议样本输出' }, true); v = await call({ action: 'adopt', id, expectedVersion: v.current.ref.version, runId: run.id, reason: '验收审阅草案后采纳' }); return { v, run, output }; };
  const confirm = async (id, stage) => { const v = await call({ action: 'read', id }); return call({ action: 'confirm', id, stage, expectedVersion: v.current.ref.version }); };
  return { directory, database, store, scope, contexts, center, model, call, context, generate, finish, confirm };
}
