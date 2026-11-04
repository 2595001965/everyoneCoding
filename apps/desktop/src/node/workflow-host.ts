import { commandResultSchema, fail, toContractError, type Command } from '@everyonecode/contracts';
import { requestSchema, viewSchema } from '@everyonecode/workflows/protocol';
import { resolvedSchema, viewSchema as providerView } from '@everyonecode/providers/protocol';
import { openAIViewSchema, selectedOutputText } from '@everyonecode/providers/openai/protocol';
import { anthropicViewSchema } from '@everyonecode/providers/anthropic/protocol';
import type { OpenAIHost } from './openai-host.js';
import type { AnthropicHost } from './anthropic-host.js';
export async function executeWorkflow(windowId: number, command: Command, storage: (c: Command) => Promise<unknown>, openai: OpenAIHost, anthropic: AnthropicHost) {
  const request = requestSchema.parse(command.payload);
  const exchange = async (c: Command) => { const result = commandResultSchema.parse(await storage(c)); if (result.commandId !== c.commandId || result.correlation.requestId !== c.correlation.requestId) fail('CONFLICT', '$.correlation', '流程应答不匹配；读取原请求'); if (!result.ok) throw Object.assign(new Error(result.error.issues?.map(i => i.message).join('；') || result.error.message), { contract: result.error }); return result; };
  try {
    let snapshot;
    if (request.action === 'generate') {
      const response = await exchange({ ...command, name: 'providers.execute', payload: { action: 'resolve', explicit: request.model } });
      snapshot = resolvedSchema.parse(providerView.parse(response.value).resolved);
      if (snapshot.model.model.configVersion !== request.model.configVersion) fail('CONFLICT', '$.model', '模型配置变化；重新选择');
    }
    let result = await exchange(command), view = viewSchema.parse(result.value);
    if (request.action === 'generate') {
      const dispatch = view.dispatch!, prefix = dispatch.model.endpointType === 'anthropic-messages' ? 'anthropic' : 'openai';
      let submitted = false;
      const reserve = snapshot!.provider.settings!.parameters.maxOutputTokens ?? (prefix === 'anthropic' ? 1024 : undefined);
      const limit = snapshot!.model.contextLimit;
      const send = async () => {
        if (reserve === undefined || reserve > dispatch.reservedOutput || Buffer.byteLength(dispatch.prompt, 'utf8') + reserve + 4096 > dispatch.budget || limit.status !== 'unknown' && Buffer.byteLength(dispatch.prompt, 'utf8') + reserve + 4096 > limit.value) fail('LIMIT_EXCEEDED', '$.budget', '请配置明确的输出预留，并确保模型及所选上下文容量足够');
        const input = prefix === 'anthropic' ? { schemaVersion: 1, system: [], messages: [{ role: 'user', content: [{ type: 'text', text: dispatch.prompt }] }], tools: [], toolChoice: { type: 'none' } } : { schemaVersion: 1, messages: [{ role: 'user', content: dispatch.prompt }], tools: [], toolChoice: 'none' };
        const c = { ...command, name: 'providers.execute', payload: { action: prefix + '-start', logicalRequestId: dispatch.runId, model: dispatch.model, input, accounting: { sessionId: view.current!.ref.stableId } } } as Command;
        submitted = true;
        const response = commandResultSchema.parse(await (prefix === 'anthropic' ? anthropic : openai).execute(windowId, c, storage));
        if (!response.ok) throw new Error(response.error.issues?.map(i => i.message).join('；') || response.error.message);
      };
      try { await send(); }
      catch (error) { await exchange({ ...command, payload: { action: 'receive', id: request.id, runId: dispatch.runId, state: submitted ? 'unknown' : 'failed', raw: '', reason: (submitted ? '发送未确认：' : '发送前检查拒绝：') + (error instanceof Error ? error.message : '后台断连') } }); }
      result = await exchange({ ...command, payload: { action: 'read', id: request.id } }); view = viewSchema.parse(result.value);
    }
    if (view.current) for (const run of view.current.state.runs.filter(r => ['prepared', 'running'].includes(r.state) || request.action === 'cancel' && r.id === request.runId)) {
      const prefix = run.model.endpointType === 'anthropic-messages' ? 'anthropic' : 'openai';
      const c = { ...command, name: 'providers.execute', payload: { action: prefix + (request.action === 'cancel' ? '-cancel' : '-read'), logicalRequestId: run.id } } as Command;
      const raw = commandResultSchema.parse(await (prefix === 'anthropic' ? anthropic : openai).execute(windowId, c, storage));
      if (!raw.ok) fail('CONFLICT', '$.model', raw.error.message);
      const record = (prefix === 'anthropic' ? anthropicViewSchema : openAIViewSchema).parse(raw.value).records[0];
      const tools = record?.outcome?.tools.length;
      const refused = record?.outcome && 'refusal' in record.outcome && record.outcome.refusal;
      const value = { action: 'receive', id: view.current.ref.stableId, runId: run.id, state: !record ? 'unknown' : tools || refused || record.state === 'incomplete' ? 'failed' : record.state, raw: selectedOutputText(record?.outcome), reason: refused ? '模型明确拒绝，没有采纳输出或执行工具' : tools ? '输出请求了未授权工具；没有执行工具或采纳成果' : record?.message ?? '只有发送意图，无法确认远程结果；核对原请求，禁止自动重放' };
      result = await exchange({ ...command, payload: value });
    }
    return result;
  } catch (error) {
    const contract = error && typeof error === 'object' && 'contract' in error ? error.contract : toContractError(error);
    return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: contract });
  }
}
