import { array, boolean, commandSchema, entityRefSchema, enumeration, fail, integer, literal, modelRefSchema, object, optional, refine, stableIdSchema, text, timestampSchema, union, type Infer } from '@everyonecode/contracts';
import { createStableId } from '@everyonecode/domain';
import { scopeSchema, type StorageScope } from '@everyonecode/storage/protocol';
import { sessionSchema, gatewaySchema } from '@everyonecode/agent-runtime/protocol';
import { snapshotSchema } from '@everyonecode/context/protocol';
import { resolvedSchema } from '@everyonecode/providers/protocol';
import { proposalSchema, viewSchema as changesViewSchema } from '@everyonecode/changesets/protocol';
const bound = (min: number, max: number) => refine(integer(min), (v, p) => { if (v > max) fail('LIMIT_EXCEEDED', p, '超过并发/预算容量'); });
export const policySchema = object({ maxConcurrent: bound(1, 4), providerConcurrent: bound(1, 4), tokenBudget: bound(1024, 10000000) });
export const defaultPolicy = () => ({ maxConcurrent: 2, providerConcurrent: 2, tokenBudget: 400000 });
export const assignmentSchema = object({ id: stableIdSchema, scope: scopeSchema, planId: stableIdSchema, taskId: stableIdSchema, name: text(1, 200), message: text(1, 20000), model: modelRefSchema, executionPolicy: enumeration(['read-only', 'isolated-changesets']),
  tokenBudget: bound(1024, 1000000), mode: enumeration(['worktree', 'copy']), closePolicy: enumeration(['continue', 'stop']) });
export const workspaceSchema = object({ schemaVersion: literal(1), id: stableIdSchema, scope: scopeSchema, root: text(1, 3000), original: text(1, 3000), database: text(1, 3000), isolationId: stableIdSchema,
  executionPolicy: enumeration(['read-only', 'isolated-changesets']), manifest: array(object({ path: text(1, 2000), sha256: text(64, 64) }), 5000), dataHash: text(64, 64), sourceRevision: integer(), context: snapshotSchema, snapshot: resolvedSchema, objects: array(entityRefSchema, 100), files: array(text(1, 2000), 50), planVersion: integer(1), taskId: stableIdSchema, head: text(0, 64) });
export type Workspace = Infer<typeof workspaceSchema>;
export const entrySchema = refine(object({ assignment: assignmentSchema, state: enumeration(['preparing', 'queued', 'starting', 'running', 'paused', 'waiting', 'completed', 'failed', 'cancelled', 'unknown']), appendedContexts: optional(array(snapshotSchema, 20)),
  products: optional(array(object({ changeSetId: stableIdSchema, phase: text(1, 30), message: text(1, 1000), observedAt: timestampSchema }), 100)),
  reason: text(1, 1000), createdAt: timestampSchema, updatedAt: timestampSchema, sessionId: stableIdSchema, version: integer(1), workspace: optional(workspaceSchema), session: optional(sessionSchema), closePolicy: enumeration(['continue', 'stop']) }), (e, p) => {
  if (!e.assignment.scope.projectId || e.sessionId !== e.assignment.id) fail('CONFLICT', p, '调度必须匹配当前项目和唯一会话身份');
  if (e.workspace && (e.workspace.id !== e.assignment.id || JSON.stringify(e.workspace.scope) !== JSON.stringify(e.assignment.scope) || e.workspace.taskId !== e.assignment.taskId || e.workspace.executionPolicy !== e.assignment.executionPolicy || JSON.stringify(e.workspace.snapshot.model.model) !== JSON.stringify(e.assignment.model) || JSON.stringify(e.workspace.context.scope) !== JSON.stringify(e.assignment.scope))) fail('CONFLICT', p, '隔离清单/任务/模型/策略/上下文关联不匹配');
  if (e.session && (!e.workspace || e.session.root !== e.workspace.root || e.session.sessionId !== e.sessionId || JSON.stringify(e.session.scope) !== JSON.stringify(e.assignment.scope) || JSON.stringify(e.session.snapshot) !== JSON.stringify(e.workspace.snapshot))) fail('CONFLICT', p, '实际会话与隔离清单关联不匹配');
});
export type Entry = import('@everyonecode/agent-runtime/protocol').Mutable<Infer<typeof entrySchema>>;
export const requestSchema = union(object({ action: literal('read') }), object({ action: literal('configure'), policy: policySchema }), object({ action: literal('enqueue'), assignment: assignmentSchema }),
  object({ action: enumeration(['pause', 'resume', 'cancel', 'abandon-unknown', 'open-window']), id: stableIdSchema }),
  object({ action: literal('append'), id: stableIdSchema, message: text(1, 20000) }), object({ action: literal('close-policy'), id: stableIdSchema, policy: enumeration(['continue', 'stop']) }),
  object({ action: literal('apply-draft'), id: stableIdSchema, changeSetId: stableIdSchema }), object({ action: literal('recover-draft'), id: stableIdSchema, changeSetId: stableIdSchema }));
export const viewSchema = object({ schemaVersion: literal(1), scope: scopeSchema, focusId: optional(stableIdSchema), policy: policySchema, entries: array(entrySchema, 100),
  claims: array(object({ projectId: stableIdSchema, resource: text(1, 2100), owners: array(stableIdSchema, 100) }), 1000),
  budget: object({ knownTokens: integer(), reservedTokens: integer(), unknownRequests: integer(), stopped: boolean }), message: text(1, 2000), boundary: literal('isolated_changesets_no_arbitrary_commands_no_os_sandbox') });
export type OrchestratorView = Infer<typeof viewSchema>;
export function orchestratorCommand(scope: StorageScope, payload: unknown) { return commandSchema.parse({ protocolVersion: { major: 1, minor: 0 }, name: 'orchestrator.execute', commandId: createStableId(), correlation: { requestId: createStableId() }, ...scope, issuedAt: new Date().toISOString(), payload: requestSchema.parse(payload) }); }
export const workspaceRequestSchema = union(object({ action: literal('prepare'), assignment: assignmentSchema }), object({ action: literal('validate'), workspace: workspaceSchema }),
   object({ action: literal('tool'), workspace: workspaceSchema, request: gatewaySchema }), object({ action: literal('apply'), workspace: workspaceSchema, id: stableIdSchema, recover: boolean }));
// gatewaySchema is browser-safe and remains the unique tool/job protocol.
export const workspaceResultSchema = union(workspaceSchema, changesViewSchema);
export { proposalSchema };
