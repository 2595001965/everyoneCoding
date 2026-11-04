import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { LocalStore } from '../../packages/storage/dist/index.js';
import { JobRunner } from '../../packages/runtime/dist/index.js';
import { ProjectService } from '../../packages/projects/dist/index.js';
import { DocumentCenter } from '../../packages/documents/dist/index.js';
import { MemoryCenter } from '../../packages/memory/dist/index.js';
import { ChangeSetService, hash } from '../../packages/changesets/dist/index.js';
import { createStableId } from '../../packages/domain/dist/index.js';
import { root } from '../../tooling/process.mjs';
export const command = (scope, payload) => ({ protocolVersion: { major: 1, minor: 0 }, name: 'changes.execute', commandId: createStableId(), correlation: { requestId: createStableId() }, ...scope, issuedAt: new Date().toISOString(), payload });
export const draft = (files = [], updates = [], dependencies = [], externalEffects = []) => ({ schemaVersion: 1, name: '源码与资料联合修改', files, updates, dependencies, validations: [], externalEffects });
export const edit = (entity, body) => ({ entity: { ...entity, body, ref: { ...entity.ref, version: entity.ref.version + 1 } }, expectedVersion: entity.ref.version });
export async function sample(checkpoint) {
  await mkdir(resolve(root, 'artifacts/runtime'), { recursive: true }); const directory = await mkdtemp(resolve(root, 'artifacts/runtime/T037-')); const source = resolve(directory, 'source'); await mkdir(source);
  const database = resolve(directory, 'local.sqlite'); const store = new LocalStore(database); const identity = store.createIdentity('恢复验收'); const project = store.createProject(identity.ref.stableId, '三端源码', { schemaVersion: 1, root: source, removed: false, lastOpenedAt: new Date().toISOString(), config: { schemaVersion: 1, services: [] } }); const scope = { identityId: identity.ref.stableId, projectId: project.ref.stableId };
  const runner = new JobRunner(database, { roots: [source], tools: { node: process.execPath } }); const projects = new ProjectService(database, runner); const journals = resolve(directory, 'changesets'); const service = new ChangeSetService(projects, journals, checkpoint); const documents = new DocumentCenter(store); const memory = new MemoryCenter(store);
  const doc = documents.create(scope, '需求', 'requirements', '原始要求\n\n保留段落', 'markdown'); const mem = memory.execute(scope, { action: 'create', category: 'project', name: '项目规则', body: '原始记忆', objects: [] }).current.memory;
  const original = Buffer.from('export const title = "原始源码";\r\n'); await writeFile(resolve(source, 'main.ts'), original); await writeFile(resolve(source, 'unrelated.ts'), '手工业务逻辑\r\n');
  const proposal = draft([{ path: 'main.ts', operation: 'update', baseHash: hash(original), content: 'export const title = "修改源码";\n' }], [edit(doc, '修改要求\n\n保留段落'), edit(mem, '修改记忆')]);
  const close = async () => { await projects.close(); await runner.close(); store.close(); };
  return { directory, source, database, scope, runner, projects, journals, service, store, documents, memory, doc, mem, original, proposal, close };
}
