import { commandResultSchema, fail, jsonValue, toContractError, type Command } from '@everyonecode/contracts';
import { requestSchema, viewSchema } from '@everyonecode/implementation-engine/protocol';
import { resolvedSchema, viewSchema as providerView } from '@everyonecode/providers/protocol';
import { openAIViewSchema, selectedOutputText } from '@everyonecode/providers/openai/protocol';
import { anthropicViewSchema } from '@everyonecode/providers/anthropic/protocol';
import type { OpenAIHost } from './openai-host.js';
import type { AnthropicHost } from './anthropic-host.js';
type StructuredProtocol = { requestSchema: { parse: (v: unknown) => { action: string; id?: string } }; viewSchema: { parse: (v: unknown) => { current?: { id: string; state: string; model: import('@everyonecode/contracts').ModelRef }; dispatch?: { runId: string; model: import('@everyonecode/contracts').ModelRef; prompt: string; budget: number; reservedOutput: number } } } };
const starting = new Map<string, Promise<void>>();
// Provider credentials and actual request journals stay in the existing trusted hosts.
export async function executeImplementation(windowId: number, command: Command, exchange: (c: Command) => Promise<unknown>, providers: (c: Command) => Promise<unknown>, openai: OpenAIHost, anthropic: AnthropicHost, protocol: StructuredProtocol = { requestSchema, viewSchema }) {
  const { requestSchema: requests, viewSchema: views } = protocol;
  const req = requests.parse(command.payload);
  const runKey = command.name + '/' + command.identityId + '/' + command.projectId + '/' + (req.id ?? 'catalog');
  let finishStart: (() => void) | undefined;
  const call = async (c: Command) => { const result = commandResultSchema.parse(await exchange(c)); if (result.commandId !== c.commandId || result.correlation.requestId !== c.correlation.requestId) fail('CONFLICT', '$.correlation', '实施应答不匹配；读取持久记录'); if (!result.ok) throw Object.assign(new Error(result.error.issues?.map(i => i.message).join('；') || result.error.message), { contract: result.error }); return result; };
  try {
    if (req.action === 'cancel') await starting.get(runKey);
    if (req.action === 'generate') {
      if (starting.has(runKey)) fail('CONFLICT', '$.state', '此请求正在创建；读取原ID，不重复发送');
      starting.set(runKey, new Promise<void>(resolve => { finishStart = resolve; }));
    }
    let snapshot;
    if (req.action === 'generate') {
      const original = views.parse((await call({ ...command, payload: { action: 'read', id: req.id! } })).value).current!;
      const raw = commandResultSchema.parse(await providers({ ...command, name: 'providers.execute', payload: { action: 'resolve', explicit: original.model } }));
      if (!raw.ok) fail('CONFLICT', '$.model', raw.error.message); snapshot = resolvedSchema.parse(providerView.parse(raw.value).resolved);
      if (JSON.stringify(snapshot.model.model) !== JSON.stringify(original.model)) fail('CONFLICT', '$.model', '模型配置变化；重新选择并冻结');
    }
    let wasModelRunning = false;
    if (req.action === 'cancel') wasModelRunning = views.parse((await call({ ...command, payload: { action: 'read', id: req.id! } })).value).current?.state === 'running';
    let result = await call(command); const view = views.parse(result.value);
    // A read while the same main process is still creating a provider journal
    // cannot prove a lost remote result. After restart the absent marker allows
    // the existing unknown-result recovery path to diagnose the original ID.
    if (req.action === 'read' && view.current && starting.has(runKey)) return result;
    if (req.action === 'generate') {
      const d = view.dispatch!, prefix = d.model.endpointType === 'anthropic-messages' ? 'anthropic' : 'openai'; let submitted = false;
      try {
        const reserve = snapshot!.provider.settings!.parameters.maxOutputTokens ?? (prefix === 'anthropic' ? 1024 : undefined), limit = snapshot!.model.contextLimit;
        if (reserve === undefined || reserve > d.reservedOutput || Buffer.byteLength(d.prompt) + reserve + 4096 > d.budget || limit.status !== 'unknown' && Buffer.byteLength(d.prompt) + reserve + 4096 > limit.value) fail('LIMIT_EXCEEDED', '$.budget', '输出预留未知或实际请求超过固定预算；缩小范围后重新冻结');
        const input = prefix === 'anthropic' ? { schemaVersion: 1, system: [], messages: [{ role: 'user', content: [{ type: 'text', text: d.prompt }] }], tools: [], toolChoice: { type: 'none' } } : { schemaVersion: 1, messages: [{ role: 'user', content: d.prompt }], tools: [], toolChoice: 'none' };
        submitted = true;
        const response = commandResultSchema.parse(await (prefix === 'anthropic' ? anthropic : openai).execute(windowId, { ...command, name: 'providers.execute', payload: { action: prefix + '-start', logicalRequestId: d.runId, model: d.model, input: jsonValue.parse(input), accounting: { sessionId: d.runId } } }, providers));
        if (!response.ok) throw new Error(response.error.issues?.map(i => i.message).join('；') || response.error.message);
      } catch (error) { await call({ ...command, payload: { action: 'receive', id: req.id!, state: submitted ? 'unknown' : 'failed', raw: '', reason: (submitted ? '请求结果待核对：' : '发送前拒绝：') + (error instanceof Error ? error.message : '后台断连') } }); }
    }
    if (view.current && (view.current.state === 'running' || req.action === 'cancel' && wasModelRunning)) {
      const r = view.current, prefix = r.model.endpointType === 'anthropic-messages' ? 'anthropic' : 'openai';
      const response = commandResultSchema.parse(await (prefix === 'anthropic' ? anthropic : openai).execute(windowId, { ...command, name: 'providers.execute', payload: { action: prefix + (req.action === 'cancel' ? '-cancel' : '-read'), logicalRequestId: r.id } }, providers));
      if (!response.ok) fail('CONFLICT', '$.model', response.error.message);
      const record = (prefix === 'anthropic' ? anthropicViewSchema : openAIViewSchema).parse(response.value).records[0], toolCount = record?.outcome?.tools.length;
      const refused = record?.outcome && 'refusal' in record.outcome && record.outcome.refusal;
      result = await call({ ...command, payload: { action: 'receive', id: r.id, state: !record ? 'unknown' : toolCount || refused || record.state === 'incomplete' ? 'failed' : record.state, raw: selectedOutputText(record?.outcome), reason: refused ? '模型明确拒绝，没有采纳输出或执行工具' : toolCount ? '模型请求了本次未授权的工具，未执行或采纳' : record?.message ?? '仅有发送意图，无法核对原请求；不自动重放' } });
    } else result = await call({ ...command, payload: { action: 'read', ...('id' in req && req.id ? { id: req.id! } : {}) } });
    return result;
  } catch (error) { return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: error && typeof error === 'object' && 'contract' in error ? error.contract : toContractError(error) }); }
  finally { if (finishStart) { finishStart(); starting.delete(runKey); } }
}
