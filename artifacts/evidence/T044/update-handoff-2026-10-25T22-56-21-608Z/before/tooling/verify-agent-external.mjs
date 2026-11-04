import { mkdir, mkdtemp, writeFile, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { LocalStore } from '../packages/storage/dist/index.js';
import { ProviderRepository } from '../packages/providers/dist/index.js';
import { JobRunner } from '../packages/runtime/dist/index.js';
import { ProjectService } from '../packages/projects/dist/index.js';
import { ChangeSetService } from '../packages/changesets/dist/index.js';
import { AgentTools } from '../packages/agent-runtime/dist/tools.js';
import { AgentRuntime, agentCommand } from '../packages/agent-runtime/dist/index.js';
import { defaultModelSettings } from '../packages/contracts/dist/index.js';
import { root } from './process.mjs';
const evidence = process.env.EVERYONECODE_TEST_EVIDENCE_DIR ?? resolve(root, 'artifacts/evidence/T016'); await mkdir(evidence, { recursive: true }); const results = [];
for (const [endpoint, prefix] of [['openai-chat', 'EVERYONECODE_OPENAI_CHAT'], ['openai-responses', 'EVERYONECODE_OPENAI_RESPONSES'], ['anthropic-messages', 'EVERYONECODE_ANTHROPIC']]) {
  const baseUrl = process.env[prefix + '_BASE_URL'], modelId = process.env[prefix + '_MODEL'], credential = process.env[prefix + '_KEY']; const toolsDeclared = process.env[prefix + '_TOOLS_SUPPORTED'] === '1';
  if (!baseUrl || !modelId || !credential || !toolsDeclared) { results.push({ endpoint, result: 'not_run', configured: { address: Boolean(baseUrl), model: Boolean(modelId), credential: Boolean(credential), toolsDeclared }, reason: '需要已授权真实端点、模型、后台密钥与工具能力声明；协议样本不能通过此项' }); continue; }
  await mkdir(resolve(root, 'artifacts/runtime'), { recursive: true }); const directory = await mkdtemp(resolve(root, 'artifacts/runtime/T016-real-')), source = resolve(directory, 'source'); await mkdir(source); const proof = 'EveryoneCode-' + randomUUID(); await writeFile(resolve(source, 'proof.txt'), proof);
  const database = resolve(directory, 'local.sqlite'), local = new LocalStore(database), identity = local.createIdentity('真实 Agent 端点验收'), project = local.createProject(identity.ref.stableId, '授权真实模型工具往返', { schemaVersion: 1, root: source, removed: false, lastOpenedAt: new Date().toISOString(), config: { schemaVersion: 1, services: [] } }); const scope = { identityId: identity.ref.stableId, projectId: project.ref.stableId };
  const repository = new ProviderRepository(local), provider = repository.execute(scope, { action: 'save-provider', name: '已授权真实验收端点', source: 'direct', expectedVersion: 0, endpointTypes: [endpoint], settings: { schemaVersion: 1, baseUrl, authentication: endpoint === 'anthropic-messages' ? process.env[prefix + '_AUTHENTICATION'] ?? 'api-key' : 'bearer', timeoutMs: 120000, retries: 0, parameters: { maxOutputTokens: 1024, ...(endpoint === 'anthropic-messages' ? { anthropicVersion: process.env[prefix + '_VERSION'] ?? '2023-06-01' } : {}) } } }).providers[0];
  const settings = defaultModelSettings(); settings.capabilities = { streaming: 'supported', tools: 'supported', usage: 'supported', cache: 'unknown', source: 'user-declared' };
  const model = repository.execute(scope, { action: 'save-model', expectedVersion: 0, providerId: provider.ref.stableId, modelId, name: modelId, endpointType: endpoint, contextLimit: { status: 'unknown', reason: '真实调用验收未提供模型上限' }, settings }).models[0].model;
  const runner = new JobRunner(database, { roots: [source], tools: {} }), projects = new ProjectService(database, runner), gateway = new AgentTools(projects, new ChangeSetService(projects, resolve(directory, 'changesets')));
  const runtime = new AgentRuntime(resolve(directory, 'sessions'), { resolve: (scope, model) => Promise.resolve(repository.resolve(scope, model)), credential: async () => credential, gateway: (scope, request) => gateway.execute(scope, request) }); const sessionId = randomUUID();
  try {
    const response = await runtime.execute(agentCommand(scope, { action: 'start', sessionId, model, message: '调用 read_file 读取 proof.txt，等工具返回后准确回复其中的全部字符串。不要调用其他工具，不要猜测文件内容。' }), scope); if (!response.ok) throw new Error('Start rejected');
    await runtime.settled(scope, sessionId); const session = await runtime.read(scope, sessionId); const read = session.tools.find(tool => tool.call.name === 'read_file' && tool.state === 'completed');
    if (session.state !== 'completed' || !read || session.calls.length < 2 || !session.messages.at(-1).content.includes(proof)) throw new Error('Real model did not complete an evidenced file/tool/result roundtrip');
    if (JSON.parse(read.result).sha256 !== createHash('sha256').update(await readFile(resolve(source, 'proof.txt'))).digest('hex')) throw new Error('File evidence mismatch');
    results.push({ endpoint, result: 'passed', sessionId, directory, requests: session.calls.map(call => ({ logicalRequestId: call.logicalRequestId, state: call.state, attempts: call.attempts.map(attempt => ({ id: attempt.id, state: attempt.state, upstreamRequestId: attempt.upstreamRequestId ?? null })) })), fileHash: JSON.parse(read.result).sha256 });
  } catch { results.push({ endpoint, result: 'failed', sessionId, directory, reason: '真实文件/工具往返未通过；保留日志并核对原 ID，不自动重试未知结果' }); }
  finally { await runtime.close(); await projects.close(); await runner.close(); local.close(); }
}
const result = { recordedAt: new Date().toISOString(), result: results.every(item => item.result === 'passed') ? 'passed' : 'incomplete', results, releaseReady: false }; await writeFile(resolve(evidence, 'agent-external.json'), JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify({ result: result.result, endpoints: results.map(item => ({ endpoint: item.endpoint, result: item.result })) })); process.exitCode = results.some(item => item.result === 'failed') ? 1 : process.argv.includes('--strict') && results.some(item => item.result === 'not_run') ? 2 : 0;
