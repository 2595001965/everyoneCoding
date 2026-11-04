// Browser safe: reuse shared IDs, errors, correlation, scope and JobEvent.
import { array, boolean, contractErrorSchema, correlationSchema, enumeration, integer, jobEventSchema, literal, object, optional, refine, stableIdSchema, text, timestampSchema, union, fail, type Infer } from '@everyonecode/contracts';
import { scopeSchema } from '@everyonecode/storage/protocol';
const duration = refine(integer(100), (value, path) => { if (value > 3600000) fail('LIMIT_EXCEEDED', path, 'Step timeout exceeds one hour'); });
export const stepSchema = object({ id: stableIdSchema, name: text(1, 200), tool: text(1, 100), argv: array(text(0, 4000), 100), cwd: text(1, 2000), timeoutMs: duration,
  recovery: enumeration(['safe_retry', 'manual', 'remote_unknown']) });
export const jobSpecSchema = refine(object({ schemaVersion: literal(1), jobId: stableIdSchema, name: text(1, 200), scope: scopeSchema, correlation: correlationSchema,
  taskId: optional(stableIdSchema), agentId: optional(stableIdSchema), steps: array(stepSchema, 20) }), (v, p) => {
  if (!v.scope.projectId || !v.steps.length || new Set(v.steps.map(s => s.id)).size !== v.steps.length) fail('INVALID_VALUE', p, 'Job requires a project and distinct steps');
  if (v.correlation.jobId !== v.jobId || v.correlation.taskId !== v.taskId || v.correlation.agentId !== v.agentId) fail('CONFLICT', p + '.correlation', 'Job correlation must match its identities');
});
export type JobSpec = Infer<typeof jobSpecSchema>;
export type ProcessStep = Infer<typeof stepSchema>;
const stateSchema = enumeration(['queued', 'running', 'waiting', 'completed', 'failed', 'cancelled']);
export const stepStateSchema = object({ id: stableIdSchema, state: stateSchema, attempt: integer(), startedAt: optional(timestampSchema), finishedAt: optional(timestampSchema), elapsedMs: optional(integer()),
  exitCode: optional(integer(-2147483648)), reason: optional(text(1, 1000)), resources: optional(object({ sampledAt: timestampSchema, pid: integer(1), cpuMs: integer(), rssBytes: integer(), scope: literal('root_process') })) });
export const jobSchema = object({ spec: jobSpecSchema, state: stateSchema, recovery: enumeration(['none', 'retryable', 'local_recovery', 'remote_unknown']), attempt: integer(), sequence: integer(),
  createdAt: timestampSchema, updatedAt: timestampSchema, resumeAfter: optional(timestampSchema), steps: array(stepStateSchema, 20), error: optional(contractErrorSchema), logsTruncated: boolean });
type Mutable<T> = { -readonly [K in keyof T]: T[K] };
export type Job = Omit<Mutable<Infer<typeof jobSchema>>, 'steps'> & { steps: Mutable<Infer<typeof stepStateSchema>>[] };
export const planSchema = object({ spec: jobSpecSchema, digest: text(64, 64, /^[a-f0-9]+$/), commands: array(object({ stepId: stableIdSchema, executable: text(1, 2000), argv: array(text(0, 4000), 100), cwd: text(1, 2000), timeoutMs: duration }), 20), boundary: literal('policy_only_no_os_sandbox') });
export type JobPlan = Infer<typeof planSchema>;
export const runtimeRequestSchema = union(object({ action: literal('list') }), object({ action: literal('prepare'), spec: jobSpecSchema }),
  object({ action: literal('authorize-submit'), spec: jobSpecSchema, digest: text(64, 64), resume: boolean }),
  object({ action: literal('cancel'), jobId: stableIdSchema }), object({ action: literal('events'), jobId: stableIdSchema, after: integer() }));
export const runtimeViewSchema = object({ schemaVersion: literal(1), scope: scopeSchema, roots: array(text(1, 2000), 20), tools: array(text(1, 100), 20), jobs: array(jobSchema, 200),
  events: array(jobEventSchema, 500), plan: optional(planSchema), boundary: literal('policy_only_no_os_sandbox') });
export type RuntimeView = Infer<typeof runtimeViewSchema>;
