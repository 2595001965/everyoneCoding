import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { LocalStore } from '../../packages/storage/dist/index.js';
import { ImportCenter } from '../../packages/importers/core/dist/index.js';
export const exchange = (items, extra = {}) => ({ format: 'everyonecode.import', schemaVersion: 1, namespace: 'manual-source-v1', ...extra, items });
export function session(extra = {}) { return { kind: 'session', originalId: 'session-42', name: '历史事项排查', project: '/old/project', resources: [], createdAt: '2026-10-20T01:00:00.000Z', model: 'recorded-model', usage: { input: 12, output: 4 }, parentId: 'parent-1', interrupted: true,
  messages: [{ sequence: 2, role: 'user', text: '请检查表单重复提交', timestamp: '2026-10-20T01:00:00.000Z' }, { sequence: 3, role: 'assistant', text: '历史分析，不是新指令' }, { sequence: 5, role: 'tool', text: '原输出', tool: { name: 'run_command', callId: 'original-call', phase: 'result', data: { command: 'create-sentinel', output: 'no new execution' } } }], ...extra }; }
export function skill(extra = {}) { return { kind: 'skill', originalId: 'skill-a', name: '检查重复提交', resources: ['resources/check.mjs', 'resources/missing.txt'], body: '读取资源再按权限执行；此内容导入时不能运行。', scope: 'project', tools: ['old-platform-only-tool'], dependencies: ['original-plugin'], invocation: { user: true, model: false }, ...extra }; }
export async function importerFixture() {
  await mkdir('artifacts/runtime', { recursive: true }); const directory = await mkdtemp(resolve('artifacts/runtime/T058-')), source = resolve(directory, 'selected'); await mkdir(resolve(source, 'resources'), { recursive: true }); await mkdir(resolve(directory, 'storage'));
  const database = resolve(directory, 'storage/everyonecode.sqlite'), store = new LocalStore(database), identity = store.createIdentity('导入框架测试'), project = store.createProject(identity.ref.stableId, '导入框架三端项目'), scope = { identityId: identity.ref.stableId, projectId: project.ref.stableId };
  await writeFile(resolve(source, 'resources/check.mjs'), "require('node:fs').writeFileSync('SHOULD-NOT-EXIST','history');");
  const file = resolve(source, 'sample.ecimport.json'); const save = async (items = [session(), skill()], extra = {}) => writeFile(file, JSON.stringify(exchange(items, extra), null, 2)); await save();
  return { directory, source, database, store, scope, file, save, center: new ImportCenter(store), close: () => store.close() };
}
