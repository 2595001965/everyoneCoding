// Explicit protocol fixture. File/SQLite/Runtime/HTTP operations below are real.
import { createServer } from 'node:http';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { LocalStore } from '../../packages/storage/dist/index.js';
import { JobRunner } from '../../packages/runtime/dist/index.js';
import { ProjectService } from '../../packages/projects/dist/index.js';
import { ChangeSetService } from '../../packages/changesets/dist/index.js';
import { AgentTools } from '../../packages/agent-runtime/dist/tools.js';
import { AgentRuntime, agentCommand } from '../../packages/agent-runtime/dist/index.js';
import { ProviderRepository } from '../../packages/providers/dist/index.js';
import { defaultModelSettings } from '../../packages/contracts/dist/index.js';
import { createStableId } from '../../packages/domain/dist/index.js';
import { root } from '../../tooling/process.mjs';
const frame = (type, value) => 'event: ' + type + '\ndata: ' + JSON.stringify({ type, ...value }) + '\n\n';
export function agentSSE(endpoint, { text = '已核对实际文件与工具结果', calls = [], complete = true, usage = true, duplicate = false } = {}) {
  if (endpoint === 'openai-chat') {
    const chunk = (delta, finish_reason = null) => ({ id: 'chat-agent-fixture', object: 'chat.completion.chunk', choices: [{ index: 0, delta, finish_reason }] });
    const frames = [chunk({ role: 'assistant', content: text })];
    for (const [index, call] of calls.entries()) frames.push(chunk({ tool_calls: [{ index, id: call.id, type: 'function', function: { name: call.name, arguments: JSON.stringify(call.args) } }] }));
    frames.push(chunk({}, calls.length ? 'tool_calls' : 'stop')); if (usage) frames.push({ id: 'chat-agent-fixture', choices: [], usage: { prompt_tokens: 12, completion_tokens: 8, total_tokens: 20, prompt_tokens_details: { cached_tokens: 4 } } });
    return frames.map(value => 'data: ' + JSON.stringify(value) + '\n\n').join('') + (complete ? 'data: [DONE]\n\n' : '');
  }
  if (endpoint === 'openai-responses') {
    let sequence = 0; const events = [], add = (type, data) => { const event = { type, sequence_number: sequence++, ...data }; events.push(event); return event; };
    const base = { id: 'resp-agent-fixture', model: 'fixture-model', output: [] };
    const message = { id: 'message-agent', type: 'message', role: 'assistant', content: [{ type: 'output_text', text, annotations: [] }], status: 'completed' };
    add('response.created', { response: { ...base, status: 'in_progress' } }); add('response.output_item.added', { output_index: 0, item: { ...message, content: [], status: 'in_progress' } });
    const delta = add('response.output_text.delta', { output_index: 0, content_index: 0, item_id: message.id, delta: text }); if (duplicate) events.push(delta);
    add('response.output_text.done', { output_index: 0, content_index: 0, item_id: message.id, text }); add('response.output_item.done', { output_index: 0, item: message });
    const output = [message];
    for (const [index, call] of calls.entries()) { const item = { id: 'fc-' + call.id, call_id: call.id, type: 'function_call', name: call.name, arguments: JSON.stringify(call.args), status: 'completed' }; output.push(item);
      add('response.output_item.added', { output_index: index + 1, item: { ...item, arguments: '', status: 'in_progress' } }); add('response.function_call_arguments.delta', { output_index: index + 1, item_id: item.id, delta: item.arguments }); add('response.function_call_arguments.done', { output_index: index + 1, item_id: item.id, arguments: item.arguments }); add('response.output_item.done', { output_index: index + 1, item }); }
    if (complete) add('response.completed', { response: { ...base, status: 'completed', output, usage: usage ? { input_tokens: 12, output_tokens: 8, total_tokens: 20, input_tokens_details: { cached_tokens: 4 } } : null } });
    return events.map(value => 'event: ' + value.type + '\ndata: ' + JSON.stringify(value) + '\n\n').join('');
  }
  let source = frame('message_start', { message: { id: 'msg-agent-fixture', type: 'message', role: 'assistant', model: 'fixture-model', content: [], stop_reason: null, ...(usage ? { usage: { input_tokens: 12, output_tokens: 0, cache_read_input_tokens: 5, cache_creation_input_tokens: 7 } } : {}) } });
  source += frame('content_block_start', { index: 0, content_block: { type: 'text', text: '' } }) + frame('content_block_delta', { index: 0, delta: { type: 'text_delta', text } }) + frame('content_block_stop', { index: 0 });
  for (const [index, call] of calls.entries()) source += frame('content_block_start', { index: index + 1, content_block: { type: 'tool_use', id: call.id, name: call.name, input: {} } }) + frame('content_block_delta', { index: index + 1, delta: { type: 'input_json_delta', partial_json: JSON.stringify(call.args) } }) + frame('content_block_stop', { index: index + 1 });
  source += frame('message_delta', { delta: { stop_reason: calls.length ? 'tool_use' : 'end_turn', stop_sequence: null }, ...(usage ? { usage: { output_tokens: 8 } } : {}) }); return source + (complete ? frame('message_stop', {}) : '');
}
export function hasResult(body, endpoint) { return endpoint === 'openai-chat' ? body.messages.some(message => message.role === 'tool') : endpoint === 'openai-responses' ? body.input.some(item => item.type === 'function_call_output') : body.messages.some(message => message.content.some(item => item.type === 'tool_result')); }
export async function serverFixture(responder) {
  const seen = [];
  const server = createServer(async (request, response) => {
    try { let source = ''; for await (const bytes of request) source += bytes; const body = JSON.parse(source), endpoint = request.url.endsWith('/responses') ? 'openai-responses' : request.url.endsWith('/messages') ? 'anthropic-messages' : 'openai-chat';
      seen.push({ endpoint, body, attemptId: request.headers['x-client-request-id'] }); await responder({ request, response, endpoint, body, seen });
    } catch { response.destroy(); }
  }); await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { seen, address: 'http://127.0.0.1:' + server.address().port + '/v1', close: async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); } };
}
export function send(response, endpoint, options) { response.writeHead(200, { 'content-type': 'text/event-stream', 'x-request-id': 'req-' + createStableId() }); response.end(agentSSE(endpoint, options)); }
export async function sample(address, endpoint = 'openai-chat', gatewayWrapper) {
  await mkdir(resolve(root, 'artifacts/runtime'), { recursive: true }); const directory = await mkdtemp(resolve(root, 'artifacts/runtime/T016-')); const source = resolve(directory, 'source'); await mkdir(source);
  await writeFile(resolve(source, 'main.ts'), 'export const evidence = "文件实际内容";\n'); await writeFile(resolve(source, '.env'), 'private-data=do-not-read');
  const database = resolve(directory, 'local.sqlite'), local = new LocalStore(database), identity = local.createIdentity('Agent 验收'); const project = local.createProject(identity.ref.stableId, '单 Agent 三端范围', { schemaVersion: 1, root: source, removed: false, lastOpenedAt: new Date().toISOString(), config: { schemaVersion: 1, services: [] } }); const scope = { identityId: identity.ref.stableId, projectId: project.ref.stableId };
  const runner = new JobRunner(database, { roots: [source], tools: { node: process.execPath } }), projects = new ProjectService(database, runner), changes = new ChangeSetService(projects, resolve(directory, 'changesets')), tools = new AgentTools(projects, changes), providers = new ProviderRepository(local);
  const provider = providers.execute(scope, { action: 'save-provider', name: '协议验收专用 Provider', expectedVersion: 0, source: 'direct', endpointTypes: [endpoint], settings: { schemaVersion: 1, baseUrl: address, authentication: 'none', timeoutMs: 15000, retries: 0, parameters: { maxOutputTokens: 1024, ...(endpoint === 'anthropic-messages' ? { anthropicVersion: '2023-06-01' } : {}) } } }).providers[0];
  const metadata = defaultModelSettings(); metadata.capabilities = { streaming: 'supported', tools: 'supported', usage: 'supported', cache: 'unknown', source: 'user-declared' };
  const model = providers.execute(scope, { action: 'save-model', name: 'fixture-model', modelId: 'fixture-model', endpointType: endpoint, providerId: provider.ref.stableId, expectedVersion: 0, contextLimit: { status: 'unknown', reason: '协议样本不提供真实模型上限' }, settings: metadata }).models[0].model;
  const dependencies = { resolve: (scope, explicit) => Promise.resolve(providers.resolve(scope, explicit)), credential: async () => undefined, gateway: (scope, request) => gatewayWrapper ? gatewayWrapper(tools, scope, request) : tools.execute(scope, request) };
  const journal = resolve(directory, 'sessions'), runtime = new AgentRuntime(journal, dependencies);
  const command = payload => agentCommand(scope, payload), start = async (message = '读取 main.ts 并说明实际结果') => { const sessionId = createStableId(); const result = await runtime.execute(command({ action: 'start', sessionId, model, message }), scope); if (!result.ok) throw new Error(JSON.stringify(result.error)); return sessionId; };
  const control = async (id, action, extra = {}) => { const session = await runtime.read(scope, id); return runtime.execute(command({ action, sessionId: id, expectedVersion: session.version, ...extra }), scope); };
  return { directory, source, database, local, scope, runner, projects, changes, tools, providers, provider, model, runtime, journal, dependencies, command, start, control, close: async () => { await runtime.close(); await projects.close(); await runner.close(); local.close(); } };
}
export async function until(condition, timeout = 20000) { const end = Date.now() + timeout; while (!await condition()) { if (Date.now() > end) throw new Error('Acceptance condition timed out'); await new Promise(resolve => setTimeout(resolve, 30)); } }
