import { array, boolean, commandSchema, entityRefSchema, enumeration, integer, literal, object, optional, stableIdSchema, text, timestampSchema, union, type Infer } from '@everyonecode/contracts';
import { createStableId } from '@everyonecode/domain';
import { scopeSchema, type StorageScope } from '@everyonecode/storage/protocol';
import { checkSchema, proposalSchema, viewSchema as changeViewSchema } from '@everyonecode/changesets/protocol';
export const categories = ['frontend', 'android', 'ios', 'backend', 'interfaces', 'configuration', 'dependencies'] as const;
export const categorySchema = enumeration(categories);
export const categoryLabels: Record<string, string> = { frontend: '前端', android: 'Android 移动端', ios: 'iOS 移动端', backend: '后端', interfaces: '接口', configuration: '配置', dependencies: '依赖' };
export const planSchema = object({ name: text(1, 200), environment: enumeration(['development', 'test']),
  regions: array(object({ category: categorySchema, available: boolean, reason: text(1, 1000) }), 7),
  verificationFiles: array(text(1, 2000), 50), checks: array(object({ key: text(1, 100), category: categorySchema, purpose: enumeration(['reproduction', 'regression']), paths: array(text(1, 2000), 50), command: checkSchema }), 30) });
const fileSchema = object({ path: text(1, 2000), hash: union(text(64, 64), literal(null)) });
const resultSchema = object({ key: text(1, 100), jobId: stableIdSchema, state: enumeration(['intent', 'running', 'passed', 'failed', 'unverified']), logs: text(0, 50000), reason: text(1, 2000), exitCode: optional(integer(-2147483648)) });
const findingSchema = object({ key: text(1, 2200), category: categorySchema, title: text(1, 200), paths: array(text(1, 2000), 50), objects: array(entityRefSchema, 100),
  confidence: enumeration(['observed', 'inferred']), evidence: text(1, 12000), status: enumeration(['open', 'retest', 'closed', 'unverified']),
  suggestion: text(1, 2000), regression: array(text(1, 200), 30), changeId: optional(stableIdSchema), debugId: optional(stableIdSchema) });
export const roundSchema = object({ number: integer(1), startedAt: timestampSchema, finishedAt: optional(timestampSchema), state: enumeration(['running', 'completed', 'cancelled', 'unknown']),
  files: array(fileSchema, 200), checks: array(resultSchema, 30), graph: text(0, 50000), graphReady: boolean, findings: array(findingSchema, 200) });
export const receiptSchema = object({ schemaVersion: literal(1), id: stableIdSchema, scope: scopeSchema, root: text(1, 2000), version: integer(1), plan: planSchema,
  scripts: array(fileSchema, 50), rounds: array(roundSchema, 20), findings: array(findingSchema, 200),
  pending: optional(object({ operation: enumeration(['draft', 'apply']), finding: text(1, 2200), proposal: optional(proposalSchema) })) });
export const requestSchema = object({ action: literal('global'), request: union(
  object({ operation: literal('read'), id: optional(stableIdSchema), finding: optional(text(1, 2200)) }),
  object({ operation: literal('prepare'), id: stableIdSchema, plan: planSchema }),
  object({ operation: literal('scan'), id: stableIdSchema, expectedVersion: integer(1) }),
  object({ operation: literal('cancel'), id: stableIdSchema, expectedVersion: integer(1) }),
  object({ operation: literal('repair'), id: stableIdSchema, expectedVersion: integer(1), finding: text(1, 2200), proposal: proposalSchema }),
  object({ operation: literal('apply'), id: stableIdSchema, expectedVersion: integer(1), finding: text(1, 2200) }),
  object({ operation: literal('link'), id: stableIdSchema, expectedVersion: integer(1), finding: text(1, 2200), debugId: stableIdSchema }),
  object({ operation: literal('reconcile'), id: stableIdSchema, expectedVersion: integer(1), finding: text(1, 2200), changeId: stableIdSchema })) });
export const coverageSchema = object({ category: categorySchema, state: enumeration(['not_run', 'running', 'passed', 'failed', 'unverified']), reason: text(1, 2000), checked: integer(), total: integer() });
export const viewSchema = object({ schemaVersion: literal(1), scope: scopeSchema, catalog: array(object({ id: stableIdSchema, name: text(1, 200), version: integer(1) }), 30),
  current: optional(receiptSchema), coverage: array(coverageSchema, 7), stale: boolean, message: text(1, 2000), changes: optional(changeViewSchema) });
type Mutable<T> = T extends string | number | boolean | null ? T : T extends readonly (infer V)[] ? Mutable<V>[] : T extends object ? { -readonly [K in keyof T]: Mutable<T[K]> } : T;
export type Receipt = Mutable<Infer<typeof receiptSchema>>;
export type Finding = Receipt['findings'][number];
export type GlobalView = Infer<typeof viewSchema>;
export function globalCommand(scope: StorageScope, request: unknown) { return commandSchema.parse({ protocolVersion: { major: 1, minor: 0 }, name: 'debug.execute', commandId: createStableId(), correlation: { requestId: createStableId() }, ...scope, issuedAt: new Date().toISOString(), payload: requestSchema.parse({ action: 'global', request }) }); }
