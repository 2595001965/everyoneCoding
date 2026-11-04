import { writeFile, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { plannerFixture } from './planner.mjs';
import { GitService } from '../../packages/git/dist/index.js';
import { WorkspaceService } from '../../packages/agent-orchestrator/dist/workspace.js';
import { AgentOrchestrator, orchestratorCommand } from '../../packages/agent-orchestrator/dist/index.js';
import { ProviderRepository } from '../../packages/providers/dist/index.js';
import { defaultModelSettings } from '../../packages/contracts/dist/index.js';
import { createStableId } from '../../packages/domain/dist/index.js';
import { findTools } from '../../packages/projects/dist/index.js';
export async function orchestratorFixture(address) {
  const f = await plannerFixture(), tools = await findTools(); Object.assign(f.runner.policy.tools, tools, { node: process.execPath });
  const providers = new ProviderRepository(f.store);
  const provider = providers.execute(f.scope, { action: 'save-provider', name: '并发协议验收（非真实模型）', expectedVersion: 0, source: 'direct', endpointTypes: ['openai-chat'], settings: { schemaVersion: 1, baseUrl: address, authentication: 'none', timeoutMs: 120000, retries: 0, parameters: { maxOutputTokens: 1024 } } }).providers[0];
  const settings = defaultModelSettings(); settings.capabilities = { streaming: 'supported', tools: 'supported', usage: 'supported', cache: 'unknown', source: 'user-declared' };
  const model = providers.execute(f.scope, { action: 'save-model', name: 'fixture-model', modelId: 'fixture-model', endpointType: 'openai-chat', providerId: provider.ref.stableId, expectedVersion: 0, contextLimit: { status: 'unknown', reason: '不是外部模型验收' }, settings }).models[0].model;
  const initial = await f.create(), planId = initial.current.ref.stableId, draft = structuredClone(initial.current.state.draft);
  for (const [i, t] of draft.tasks.entries()) { t.files = [`page-${i}.mjs`]; await writeFile(resolve(f.source, t.files[0]), `export const pageValue=${i};\n`); }
  await f.action(planId, { action: 'save', draft }); await f.action(planId, { action: 'approve' });
  const git = new GitService(f.projects, f.runner, undefined, f.changes), workspace = new WorkspaceService(f.projects, git, resolve(f.directory, 'storage/agent-workspaces'));
  const directory = resolve(f.directory, 'agents/orchestrator'), dependencies = { prepare: a => workspace.prepare(a), validate: w => workspace.validate(w), tool: (w, r) => workspace.tool(w, r), apply: (w, id, recover) => workspace.apply(w, id, recover), credential: async () => undefined };
  const orchestrator = new AgentOrchestrator(directory, dependencies);
  const call = async payload => { const r = await orchestrator.execute(orchestratorCommand(f.scope, payload), f.scope); if (!r.ok) throw new Error(r.error.issues?.map(i => i.message).join('；') || r.error.message); return r.value; };
  const assignment = (i, extra = {}) => ({ id: createStableId(), scope: f.scope, planId, taskId: draft.tasks[i].id, name: draft.tasks[i].name, message: '读取并修改 page-' + i + '.mjs；只修改此页面', model, tokenBudget: 100000, mode: 'copy', closePolicy: 'continue', executionPolicy: 'isolated-changesets', ...extra });
  const source = async i => readFile(resolve(f.source, `page-${i}.mjs`), 'utf8');
  return { ...f, model, provider, git, workspace, orchestratorDirectory: directory, dependencies, orchestrator, call, assignment, planId, draft, sourceFile: source, close: async () => { await orchestrator.close(); await f.close(); } };
}
