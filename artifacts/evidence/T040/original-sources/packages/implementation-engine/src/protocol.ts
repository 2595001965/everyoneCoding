// Browser safe. Plan, object, context, model and ChangeSet identities stay shared.
import { array, boolean, commandSchema, enumeration, integer, literal, modelRefSchema, object, optional, stableIdSchema, targetSchema, text, timestampSchema, union, type Infer } from '@everyonecode/contracts';
import { createStableId } from '@everyonecode/domain';
import { scopeSchema, type StorageScope } from '@everyonecode/storage/protocol';
import { taskSpecSchema, sourceSchema, viewSchema as planViewSchema } from '@everyonecode/planner/protocol';
import { snapshotSchema } from '@everyonecode/context/protocol';
import { checkSchema, proposalSchema, viewSchema as changeViewSchema } from '@everyonecode/changesets/protocol';
export const outputSchema = object({ schemaVersion: literal(1), summary: text(1, 4000), questions: array(text(1, 2000), 30),
  backend: boolean, routes: array(object({ method: enumeration(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']), path: text(1, 2000), handler: text(1, 2000), service: text(1, 2000), data: text(1, 2000), bindings: array(object({ target: targetSchema, path: text(1, 2000) }), 3) }), 30),
  proposal: proposalSchema });
export const receiptSchema = object({ schemaVersion: literal(1), id: stableIdSchema, scope: scopeSchema, version: integer(1), createdAt: timestampSchema,
  planId: stableIdSchema, task: taskSpecSchema, sources: array(sourceSchema, 100), model: modelRefSchema, contextId: stableIdSchema, contextHash: text(64, 64),
  backend: enumeration(['required', 'none', 'unspecified']), rules: text(0, 20000), backendFiles: array(text(1, 2000), 50),
  files: array(object({ path: text(1, 2000), content: text(0, 700000), hash: optional(text(64, 64)) }), 50),
  shared: array(text(1, 2000), 1000),
  state: enumeration(['waiting_input', 'prepared', 'running', 'review', 'invalid', 'drafting', 'drafted', 'applying', 'applied', 'failed', 'unknown', 'cancelled']),
  reason: text(1, 2000), raw: text(0, 100000), originalRaw: optional(text(0, 100000)), corrected: boolean, output: optional(outputSchema), changeId: optional(stableIdSchema) });
type Mutable<T> = T extends string | number | boolean | null ? T : T extends readonly (infer V)[] ? Mutable<V>[] : T extends object ? { -readonly [K in keyof T]: Mutable<T[K]> } : T;
export type Receipt = Mutable<Infer<typeof receiptSchema>>;
export const requestSchema = union(object({ action: literal('read'), id: optional(stableIdSchema) }),
  object({ action: literal('prepare'), id: stableIdSchema, planId: stableIdSchema, expectedPlanVersion: integer(1), taskId: stableIdSchema, contextId: stableIdSchema, model: modelRefSchema, backend: enumeration(['required', 'none', 'unspecified']), rules: text(0, 20000), backendFiles: array(text(1, 2000), 50) }),
  object({ action: enumeration(['generate', 'cancel']), id: stableIdSchema, expectedVersion: integer(1) }),
  object({ action: literal('correct'), id: stableIdSchema, expectedVersion: integer(1), raw: text(1, 100000) }),
  object({ action: literal('draft'), id: stableIdSchema, expectedVersion: integer(1), checks: array(checkSchema, 10) }),
  object({ action: literal('apply'), id: stableIdSchema, expectedVersion: integer(1), automatic: boolean }),
  object({ action: literal('reconcile'), id: stableIdSchema, expectedVersion: integer(1), changeId: stableIdSchema }),
  object({ action: literal('verify'), id: stableIdSchema, expectedVersion: integer(1), criterionId: stableIdSchema, jobId: stableIdSchema }));
// Public IPC cannot claim a model response. Only the main-process adapter host uses receive.
export const receiveSchema = object({ action: literal('receive'), id: stableIdSchema, state: enumeration(['running', 'completed', 'failed', 'unknown', 'cancelled']), raw: text(0, 100000), reason: text(1, 2000) });
export const viewSchema = object({ schemaVersion: literal(1), scope: scopeSchema, catalog: array(object({ id: stableIdSchema, name: text(1, 200), version: integer(1), state: text(1, 100) }), 100), current: optional(receiptSchema), context: optional(snapshotSchema), changes: optional(changeViewSchema), plan: optional(planViewSchema),
  dispatch: optional(object({ runId: stableIdSchema, prompt: text(1, 100000), model: modelRefSchema, budget: integer(256), reservedOutput: integer(1) })), message: text(1, 2000) });
export type ImplementationView = Infer<typeof viewSchema>;
export const labels = { waiting_input: '待补充业务规则', prepared: '上下文已冻结', running: '模型生成中', review: '待审阅', invalid: '输出不合契约', drafting: '正在建立变更集', drafted: '变更集待应用', applying: '正在应用', applied: '已应用，验收另列', failed: '失败', unknown: '结果待核对', cancelled: '已取消' };
export function implementationCommand(scope: StorageScope, payload: unknown) { return commandSchema.parse({ protocolVersion: { major: 1, minor: 0 }, name: 'implementation.execute', commandId: createStableId(), correlation: { requestId: createStableId() }, ...scope, issuedAt: new Date().toISOString(), payload: requestSchema.parse(payload) }); }
