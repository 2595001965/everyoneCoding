import { createHash } from 'node:crypto';
import { fail, toContractError } from '@everyonecode/contracts';
import { createStableId } from '@everyonecode/domain';
import { checkMemoryContent } from '@everyonecode/memory';
import { parseClassification, extractionAppliedSchema, extractionPreparedSchema, extractionSystem, type ExtractionSource } from '@everyonecode/memory/extraction/protocol';
import { streamOpenAI } from '@everyonecode/providers/openai';
import { streamAnthropic } from '@everyonecode/providers/anthropic';
import { recordSchema as openAIRecord } from '@everyonecode/providers/openai/protocol';
import { recordSchema as anthropicRecord } from '@everyonecode/providers/anthropic/protocol';
import { actual, estimateTokens, unknown } from '@everyonecode/usage';
import { scopeSchema, type StorageScope } from '@everyonecode/storage/protocol';
import type { Session } from './protocol.js';
import { sourceKey } from '@everyonecode/context/protocol';
export type MemoryGateway = (scope: StorageScope, request: unknown) => Promise<unknown>;
export async function extractMessages(session: Session, controller: AbortController, credential: string | undefined, gateway: MemoryGateway, persist: () => Promise<void>) {
  session.memoryExtractions ??= [];
  for (const [messageIndex, message] of session.messages.entries()) {
    if (message.role !== 'user' || session.memoryExtractions.some(e => e.messageIndex === messageIndex)) continue;
    if (session.memoryExtractions.length >= 20) fail('LIMIT_EXCEEDED', '$.memory', '每会话最多20条用户消息提取；其余保持未处理');
    if (controller.signal.aborted || session.state === 'cancelled') return;
    const state: NonNullable<Session['memoryExtractions']>[number] = { messageIndex, state: 'running', reason: '正在核对自动记忆设置与用户消息来源', memoryIds: [] };
    session.memoryExtractions.push(state); await persist();
    const anchor: ExtractionSource = { source: { ...session.scope, kind: 'agent', stableId: session.agentId, version: 1 }, sessionId: session.sessionId, messageIndex, role: 'user', content: message.content };
    let call: Session['calls'][number] | undefined; let applying = false;
    try {
      // Refuse credentials before sending the classifier any user text or committing memory.
      checkMemoryContent(message.content);
      if (message.content.includes('[REDACTED]')) fail('INVALID_VALUE', '$.source', '消息含已脱敏片段，自动提取停止；请另发不含凭据的明确需求');
      const prepared = extractionPreparedSchema.parse(await gateway(session.scope, { action: 'prepare', anchor }));
      if (!prepared.allowed) { state.state = 'skipped'; state.reason = prepared.reason; await persist(); continue; }
      if (controller.signal.aborted) { state.state = 'cancelled'; state.reason = '发送分类前已取消；没有写入'; await persist(); return; }
      if (session.calls.length >= 40) fail('LIMIT_EXCEEDED', '$.memory', '模型调用记录容量不足；未发送分类请求');
      const included = session.context && new Set(session.context.items.filter(i => i.state === 'included').map(i => sourceKey(i.ref)));
      const userMessage = JSON.stringify({ currentScope: scopeSchema.parse(session.scope), userMessage: message.content, memories: prepared.memories.filter(m => !included || included.has(sourceKey(m.ref))), objects: prepared.objects.filter(o => !included || included.has(sourceKey(o.ref))) });
      const anthropic = session.snapshot.model.model.endpointType === 'anthropic-messages';
      const input = anthropic ? { schemaVersion: 1, system: [{ type: 'text', text: extractionSystem }], messages: [{ role: 'user', content: [{ type: 'text', text: userMessage }] }], tools: [], toolChoice: { type: 'none' } } : { schemaVersion: 1, messages: [{ role: 'system', content: extractionSystem }, { role: 'user', content: userMessage }], tools: [], toolChoice: 'none' };
      if (session.context) {
        const reserve = session.snapshot.provider.settings!.parameters.maxOutputTokens ?? (anthropic ? 1024 : undefined), limit = session.snapshot.model.contextLimit;
        const budget = limit.status === 'unknown' ? session.context.options.budget : Math.min(limit.value, session.context.options.budget);
        if (reserve === undefined || reserve > session.context.options.reservedOutput || Buffer.byteLength(JSON.stringify(input), 'utf8') + 4096 + reserve > budget) fail('CONFLICT', '$.budget', '记忆分类输入或预留超过固定预算；没有发送');
      }
      const now = new Date().toISOString(), logicalRequestId = createStableId(), schema = anthropic ? anthropicRecord : openAIRecord;
      state.logicalRequestId = logicalRequestId;
      call = schema.parse({ schemaVersion: 1, logicalRequestId, scope: session.scope, model: session.snapshot.model.model,
        inputHash: createHash('sha256').update(JSON.stringify(input)).digest('hex'), createdAt: now, updatedAt: now, state: 'running',
        address: session.snapshot.provider.settings!.baseUrl.replace(/\/$/, '') + (anthropic ? '/messages' : session.snapshot.model.model.endpointType === 'openai-chat' ? '/chat/completions' : '/responses'),
        attempts: [], events: [], message: '独立的记忆语义分类请求；发送意图已持久保存，不自动重试', recovered: false,
        usageContext: { accounting: { sessionId: session.sessionId, agentId: session.agentId }, inputEstimate: estimateTokens(JSON.stringify(input)), contextLimit: session.snapshot.model.contextLimit,
          reservedOutput: session.snapshot.provider.settings!.parameters.maxOutputTokens !== undefined ? actual(session.snapshot.provider.settings!.parameters.maxOutputTokens, '分类使用固定配置输出预留') : anthropic ? actual(1024, 'Anthropic 实际默认 max_tokens') : unknown('OpenAI 分类未配置输出预留') } }) as Session['calls'][number];
      session.calls.push(call); state.reason = '语义分类中；只读取当前用户消息，工具和AI回复不参与提取'; await persist();
      const record = call;
      const options = { policyContext:{scope:session.scope,sessionId:session.sessionId,agentId:session.agentId}, logicalRequestId, signal: controller.signal,
        onAttempt: async (attempt: unknown) => { const item = schema.parse({ ...record, attempts: [attempt] }).attempts[0]!; const i = record.attempts.findIndex(a => a.id === item.id); if (i < 0) record.attempts.push(item as never); else record.attempts[i] = item as never; await persist(); },
        onEvent: async (event: unknown) => { const item = schema.parse({ ...record, events: [event] }).events[0]!; const previous = record.events.find(e => e.sequence === item.sequence); if (previous && JSON.stringify(previous) !== JSON.stringify(item)) fail('CONFLICT', '$.event', '分类事件序号内容冲突'); if (!previous) record.events.push(item as never); await persist(); } };
      const outcome = anthropic ? await streamAnthropic(session.snapshot, input, credential, options) : await streamOpenAI(session.snapshot, input, credential, options);
      record.outcome = outcome as never; record.state = outcome.state; record.message = outcome.reason; record.updatedAt = new Date().toISOString();
      if (controller.signal.aborted) { state.state = 'cancelled'; state.reason = '分类已取消；已发生用量保留，未写入记忆'; }
      else if (outcome.state !== 'completed') { state.state = outcome.state === 'unknown' ? 'unknown' : 'failed'; state.reason = '分类流未完整完成；没有应用模型片段，核对原请求后处理'; }
      else {
        if (outcome.tools.length) fail('CONFLICT', '$.tools', '分类请求没有工具权限；模型请求的工具未执行');
        if ('refusal' in outcome && outcome.refusal) fail('CONFLICT', '$.refusal', '分类已拒绝，没有采纳片段');
        const classification = parseClassification(('finalText' in outcome ? outcome.finalText : undefined) ?? outcome.text); checkMemoryContent(classification);
        state.reason = '分类完成，正在核对原文锚点/版本/排除设置并保存'; await persist();
        if (controller.signal.aborted) { state.state = 'cancelled'; state.reason = '保存前已取消；未写入'; }
        else { applying = true; const applied = extractionAppliedSchema.parse(await gateway(session.scope, { action: 'apply', anchor, classification })); state.state = applied.state; state.reason = applied.reason; state.memoryIds = [...applied.memoryIds]; }
      }
    } catch (error) {
      // Do not echo model/user strings (JSON parser messages can contain the credential).
      state.state = applying || call?.attempts.some(a => a.state === 'sending' || a.state === 'unknown') ? 'unknown' : 'failed';
      state.reason = applying ? '保存应答未知；可能部分范围已提交。记忆中心读取原会话来源/记录核对，禁止自动重放' : '来源、分类契约、原文锚点或后台检查失败；没有继续写入。保留原请求供核对，可在记忆中心手工建立规则';
      const contract = toContractError(error); if (contract.issues?.length) state.reason = (state.reason + ' · ' + contract.issues.map(issue => issue.path + ': ' + issue.message).join('；')).slice(0, 1000);
      if (call?.state === 'running') { call.state = call.attempts.length ? 'unknown' : 'failed'; call.message = state.reason; for (const attempt of call.attempts) if (attempt.state === 'sending') attempt.state = 'unknown'; }
    }
    await persist();
  }
}
