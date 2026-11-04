// Browser-safe. Entity, ModelRef, scope, call and job identities are shared contracts.
import { array, boolean, commandSchema, enumeration, integer, jsonValue, literal, modelRefSchema, object, optional, stableIdSchema, text, timestampSchema, union, refine, fail, type Infer } from '@everyonecode/contracts';
import { createStableId } from '@everyonecode/domain';
import { scopeSchema, type StorageScope } from '@everyonecode/storage/protocol';
import { resolvedSchema } from '@everyonecode/providers/protocol';
import { recordSchema as openAIRecord, toolCallSchema, responsePhaseSchema } from '@everyonecode/providers/openai/protocol';
import { recordSchema as anthropicRecord } from '@everyonecode/providers/anthropic/protocol';
import { planSchema } from '@everyonecode/runtime/protocol';
import { proposalSchema } from '@everyonecode/changesets/protocol';
import { extractionStateSchema } from '@everyonecode/memory/extraction/protocol';
import { snapshotSchema as contextSnapshotSchema } from '@everyonecode/context/protocol';
import { loadedSchema, entrySchema as skillEntrySchema, selectionSchema as skillSelectionSchema } from '@everyonecode/skills/protocol';
import { resourcePathSchema } from '@everyonecode/importers-core/protocol';
export type Mutable<T> = T extends string | number | boolean | null ? T : T extends readonly (infer V)[] ? Mutable<V>[] : T extends object ? { -readonly [K in keyof T]: Mutable<T[K]> } : T;
export const toolArguments = {
  load_skill: object({ id: stableIdSchema, resources: array(resourcePathSchema, 30) }),
  read_file: object({ path: text(1, 2000) }),
  search: object({ query: text(1, 200), path: optional(text(1, 2000)) }),
  run_command: object({ tool: text(1, 100), argv: array(text(0, 4000), 100), cwd: text(1, 2000), timeoutMs: integer(100) }),
  draft_changes: object({ proposal: proposalSchema })
};
export const toolStateSchema = object({ call: toolCallSchema, executionId: stableIdSchema, jobId: stableIdSchema, agentId: stableIdSchema,
  state: enumeration(['queued', 'waiting', 'running', 'completed', 'failed', 'unknown', 'cancelled']),
  result: optional(text(0, 65000)), plan: optional(planSchema), reason: text(1, 1000) });
export const messageSchema = refine(object({ role: enumeration(['user', 'assistant', 'tool']), content: text(0, 100000),
  phase: optional(responsePhaseSchema), responseMessageId: optional(text(1, 200)),
  callId: optional(text(1, 200)), toolCalls: optional(array(toolCallSchema, 32)), nativeContent: optional(array(jsonValue, 100)) }), (message, path) => {
    if (message.role !== 'assistant' && (message.phase !== undefined || message.responseMessageId !== undefined)) fail('CONFLICT', path, 'Responses 消息相位和原身份只属于 assistant');
  });
export const sessionSchema = refine(object({ schemaVersion: literal(1), sessionId: stableIdSchema, agentId: stableIdSchema, scope: scopeSchema,
  root: text(1, 2000), baseRevision: text(1, 200), snapshot: resolvedSchema, createdAt: timestampSchema, updatedAt: timestampSchema, version: integer(1),
  mode: optional(enumeration(['task', 'memory'])),
  context: optional(contextSnapshotSchema), contextHistory: optional(array(contextSnapshotSchema, 20)),
  skillCatalog: optional(array(skillEntrySchema, 20)), skills: optional(array(loadedSchema, 20)), skillSelection: optional(array(skillSelectionSchema, 20)),
  state: enumeration(['running', 'paused', 'waiting', 'completed', 'failed', 'cancelled', 'unknown']),
  pauseRequested: boolean, recovered: boolean, reason: text(1, 1000),
  messages: array(messageSchema, 100), queuedMessages: array(text(1, 20000), 20), tools: array(toolStateSchema, 100),
  calls: array(union(openAIRecord, anthropicRecord), 40), responseContext: array(jsonValue, 100), memoryExtractions: optional(array(extractionStateSchema, 20)),
   events: array(object({ sequence: integer(1), timestamp: timestampSchema, agentId: optional(stableIdSchema), kind: enumeration(['user', 'model', 'tool', 'state', 'error']), message: text(1, 1000), data: optional(jsonValue) }), 1000) }), (session, path) => {
    for (const context of [...(session.context ? [session.context] : []), ...(session.contextHistory ?? [])]) if (JSON.stringify(context.scope) !== JSON.stringify(session.scope) || context.status !== 'ready') fail('CONFLICT', path, '会话固定快照范围或状态不匹配');
    if (!session.scope.projectId || session.messages[0]?.role !== 'user' || !session.messages[0].content || session.snapshot.provider.ref.identityId !== session.scope.identityId || session.snapshot.model.ref.identityId !== session.scope.identityId) fail('CONFLICT', path, '会话范围、首消息或固定配置不匹配');
    for (const field of ['executionId', 'jobId'] as const) if (new Set(session.tools.map(tool => tool[field])).size !== session.tools.length) fail('CONFLICT', path, '工具执行/作业身份重复');
    if (new Set(session.tools.map(tool => tool.call.id)).size !== session.tools.length || new Set(session.calls.map(call => call.logicalRequestId)).size !== session.calls.length) fail('CONFLICT', path, '工具调用或逻辑请求身份重复');
    for (const tool of session.tools) if (tool.agentId !== session.agentId || tool.plan && (tool.plan.spec.jobId !== tool.jobId || tool.plan.spec.agentId !== session.agentId || JSON.stringify(tool.plan.spec.scope) !== JSON.stringify(session.scope))) fail('CONFLICT', path, '工具计划关联的 Agent/项目/作业不匹配');
    for (const call of session.calls) if (JSON.stringify(call.scope) !== JSON.stringify(session.scope) || JSON.stringify(call.model) !== JSON.stringify(session.snapshot.model.model) || call.usageContext?.accounting.sessionId !== session.sessionId || call.usageContext?.accounting.agentId !== session.agentId) fail('CONFLICT', path, '模型调用范围、固定版本或用量关联不匹配');
    if (new Set(session.memoryExtractions?.map(item => item.messageIndex)).size !== (session.memoryExtractions?.length ?? 0)) fail('CONFLICT', path, '同一用户消息不能出现重复提取记录');
    for (const item of session.memoryExtractions ?? []) if (session.messages[item.messageIndex]?.role !== 'user' || item.logicalRequestId && !session.calls.some(call => call.logicalRequestId === item.logicalRequestId)) fail('CONFLICT', path, '提取来源或分类请求不匹配实际用户消息/调用');
    if (session.events.some((event, index) => event.sequence !== index + 1)) fail('CONFLICT', path, '持久事件序号必须连续且唯一');
    if (session.events.some(event => event.agentId && event.agentId !== session.agentId)) fail('CONFLICT', path, '日志Agent关联不匹配');
  });
export type Session = Mutable<Infer<typeof sessionSchema>>;
export type ToolState = Session['tools'][number];
export const requestSchema = union(object({ action: literal('read'), sessionId: optional(stableIdSchema) }),
  object({ action: literal('start'), sessionId: stableIdSchema, model: optional(modelRefSchema), message: text(1, 20000), contextId: optional(stableIdSchema), skills: optional(array(skillSelectionSchema, 20)) }),
  object({ action: literal('start-memory'), sessionId: stableIdSchema, model: optional(modelRefSchema), message: text(1, 20000) }),
  object({ action: enumeration(['pause', 'resume', 'cancel', 'abandon-unknown']), sessionId: stableIdSchema, expectedVersion: integer(1) }),
  object({ action: literal('append'), sessionId: stableIdSchema, expectedVersion: integer(1), message: text(1, 20000), contextId: optional(stableIdSchema) }),
  object({ action: literal('extract-memory'), sessionId: stableIdSchema, expectedVersion: integer(1) }),
  object({ action: enumeration(['approve-tool', 'reject-tool', 'inspect-tool']), sessionId: stableIdSchema, expectedVersion: integer(1), executionId: stableIdSchema }));
export const viewSchema = object({ schemaVersion: literal(1), scope: scopeSchema, sessions: array(sessionSchema, 30),
  boundary: literal('single_agent_policy_only_no_os_sandbox') });
export type AgentView = Infer<typeof viewSchema>;
export function agentCommand(scope: StorageScope, payload: unknown) { return commandSchema.parse({ protocolVersion: { major: 1, minor: 0 }, name: 'agent.execute', commandId: createStableId(), correlation: { requestId: createStableId() }, ...scope, issuedAt: new Date().toISOString(), payload: requestSchema.parse(payload) }); }
export const gatewaySchema = union(object({ action: literal('root') }), object({ action: literal('bind-agent'), agentId: stableIdSchema, model: modelRefSchema }), object({ action: enumeration(['prepare', 'execute', 'inspect', 'cancel']), root: text(1, 2000), tool: toolStateSchema }));
export const gatewayResultSchema = object({ state: enumeration(['ready', 'running', 'completed', 'failed', 'cancelled', 'unknown']),
  root: optional(text(1, 2000)), revision: optional(text(1, 200)), plan: optional(planSchema), result: optional(jsonValue), reason: text(1, 1000) });
export type GatewayResult = Infer<typeof gatewayResultSchema>;
