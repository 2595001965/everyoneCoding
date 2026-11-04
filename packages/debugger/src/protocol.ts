// Browser safe. Reuse EntityRef, ModelRef, ContextSnapshot, Runtime and ChangeSet.
import { array, boolean, commandSchema, entityRefSchema, enumeration, integer, literal, modelRefSchema, object, optional, stableIdSchema, targetSchema, text, timestampSchema, union, type Infer } from '@everyonecode/contracts';
import { createStableId } from '@everyonecode/domain';
import { scopeSchema, type StorageScope } from '@everyonecode/storage/protocol';
import { snapshotSchema } from '@everyonecode/context/protocol';
import { checkSchema, proposalSchema, viewSchema as changeViewSchema } from '@everyonecode/changesets/protocol';
import { issueSchema, problemActionSchema, problemsViewSchema } from './problem-memory/protocol.js';
export * from './problem-memory/protocol.js';
export const outputSchema = object({ schemaVersion: literal(1), summary: text(1, 4000), hypotheses: array(object({ description: text(1, 4000), evidence: array(text(1, 100), 50), confidence: enumeration(['low', 'medium', 'high']) }), 20), verification: optional(array(text(1, 2000), 20)), proposal: proposalSchema });
const stateSchema = enumeration(['prepared', 'reproducing', 'reproduced', 'manual_required', 'running', 'review', 'invalid', 'drafting', 'drafted', 'applying', 'applied', 'verifying', 'regression_failed', 'resolved', 'unknown', 'cancelled', 'failed']);
const evidenceSchema = object({ id: text(1, 100), origin: enumeration(['user_report', 'runtime']), kind: enumeration(['steps', 'environment', 'logs', 'request', 'screen_description']), body: text(1, 50000), jobId: optional(stableIdSchema) });
const runSchema = object({ phase: enumeration(['before', 'after']), jobId: stableIdSchema, state: text(1, 100), logs: text(0, 100000), truncated: boolean, resourceSamples: optional(integer()), finishedAt: optional(timestampSchema), steps: array(object({ name: text(1, 200), state: text(1, 100), exitCode: optional(integer(-2147483648)), reason: optional(text(1, 2000)) }), 11) });
export const receiptSchema = object({ schemaVersion: literal(1), id: stableIdSchema, scope: scopeSchema, version: integer(1), createdAt: timestampSchema,
  target: entityRefSchema, platform: targetSchema, name: text(1, 200), issue: optional(issueSchema), retryReason: optional(text(1, 4000)), model: modelRefSchema, contextId: stableIdSchema, contextHash: text(64, 64),
  files: array(object({ path: text(1, 2000), content: text(0, 700000), hash: optional(text(64, 64)) }), 50),
  screenshots: optional(array(object({ path: text(1, 2000), hash: text(64, 64), description: text(1, 2000), dataUrl: text(1, 400000) }), 3)),
  verificationFiles: array(object({ path: text(1, 2000), hash: text(64, 64) }), 50), evidence: array(evidenceSchema, 60),
  reproduction: optional(checkSchema), reproduced: boolean, regressions: array(checkSchema, 10), runs: array(runSchema, 30),
  state: stateSchema, reason: text(1, 2000), raw: text(0, 100000), originalRaw: optional(text(0, 100000)), corrected: boolean, output: optional(outputSchema), changeId: optional(stableIdSchema) });
type Mutable<T> = T extends string | number | boolean | null ? T : T extends readonly (infer V)[] ? Mutable<V>[] : T extends object ? { -readonly [K in keyof T]: Mutable<T[K]> } : T;
export type DebugReceipt = Mutable<Infer<typeof receiptSchema>>;
export const requestSchema = union(problemActionSchema, object({ action: literal('read'), id: optional(stableIdSchema) }),
  object({ action: literal('prepare'), id: stableIdSchema, contextId: stableIdSchema, model: modelRefSchema, target: entityRefSchema, platform: targetSchema, name: text(1, 200), files: array(text(1, 2000), 50), verificationFiles: array(text(1, 2000), 50),
    issue: optional(issueSchema), retryReason: optional(text(1, 4000)), steps: text(1, 20000), environment: text(1, 10000), logs: text(0, 20000), request: text(0, 20000), screenDescription: text(0, 10000), screenshots: optional(array(object({ path: text(1, 2000), description: text(1, 2000) }), 3)), reproduction: optional(checkSchema), regressions: array(checkSchema, 10) }),
  object({ action: enumeration(['reproduce', 'generate', 'cancel', 'apply', 'verify']), id: stableIdSchema, expectedVersion: integer(1) }),
  object({ action: literal('correct'), id: stableIdSchema, expectedVersion: integer(1), raw: text(1, 100000) }),
  object({ action: literal('draft'), id: stableIdSchema, expectedVersion: integer(1), checks: array(checkSchema, 10) }),
  object({ action: literal('reconcile'), id: stableIdSchema, expectedVersion: integer(1), changeId: stableIdSchema }));
// Only the existing trusted Provider host can receive model output.
export const receiveSchema = object({ action: literal('receive'), id: stableIdSchema, state: enumeration(['running', 'completed', 'failed', 'unknown', 'cancelled']), raw: text(0, 100000), reason: text(1, 2000) });
export const viewSchema = object({ schemaVersion: literal(1), scope: scopeSchema, catalog: array(object({ id: stableIdSchema, name: text(1, 200), version: integer(1), state: stateSchema }), 100), current: optional(receiptSchema), context: optional(snapshotSchema), changes: optional(changeViewSchema),
  problems: optional(problemsViewSchema),
  problemsError: optional(text(1, 2000)),
  status: text(1, 100), message: text(1, 2000),
  dispatch: optional(object({ runId: stableIdSchema, prompt: text(1, 100000), model: modelRefSchema, budget: integer(256), reservedOutput: integer(1) })) });
export type DebugView = Infer<typeof viewSchema>;
export const labels: Record<string, string> = { prepared: '待执行原复现', reproducing: '原复现执行中', reproduced: '已复现，根因待分析', manual_required: '待人工复现或验证', running: '模型分析中', review: '假设与补丁待审阅', invalid: '输出不合契约', drafting: '正在建立变更集', drafted: '修复变更集待应用', applying: '修复应用中', applied: '已应用，尚未解决', verifying: '原复现与回归执行中', regression_failed: '回归未通过', resolved: '原复现与回归通过', review_required: '源码或资料已变化，待重新排查', unknown: '结果未知，核对原记录', cancelled: '已取消', failed: '执行失败' };
export function debugCommand(scope: StorageScope, payload: unknown) { return commandSchema.parse({ protocolVersion: { major: 1, minor: 0 }, name: 'debug.execute', commandId: createStableId(), correlation: { requestId: createStableId() }, ...scope, issuedAt: new Date().toISOString(), payload: requestSchema.parse(payload) }); }
