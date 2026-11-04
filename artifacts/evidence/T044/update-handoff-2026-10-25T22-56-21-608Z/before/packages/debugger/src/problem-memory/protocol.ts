import { array, boolean, entityRefSchema, entitySchema, enumeration, integer, literal, object, optional, stableIdSchema, text, timestampSchema, refine, fail, type Infer } from '@everyonecode/contracts';
const thresholdSchema = refine(integer(1), (value, path) => { if (value > 20) fail('LIMIT_EXCEEDED', path, '提醒阈值最大20'); });
export const issueSchema = refine(object({ description: text(1, 2000), errorSignature: text(1, 2000) }), (value, path) => { if (!value.description.trim() || !value.errorSignature.trim()) fail('INVALID_VALUE', path, '问题描述和错误特征不能只有空白'); });
export const problemActionSchema = object({ action: literal('problem'), operation: enumeration(['threshold', 'accept', 'later', 'never', 'remind', 'merge', 'resolve', 'reopen', 'archive']), key: optional(text(64, 64)), expectedVersion: integer(), threshold: optional(thresholdSchema), memoryVersion: optional(integer()), note: optional(text(1, 4000)) });
export type ProblemAction = Infer<typeof problemActionSchema>;
export const attemptSchema = object({ token: text(1, 100), debugId: stableIdSchema, jobId: stableIdSchema, outcome: enumeration(['failed', 'passed']), timestamp: timestampSchema, reason: text(1, 2000), steps: array(object({ name: text(1, 200), state: text(1, 100), exitCode: optional(integer(-2147483648)) }), 11), solution: text(0, 12000), hypotheses: text(0, 12000), evidence: text(0, 20000), files: array(text(1, 2000), 50) });
export const problemSchema = object({ key: text(64, 64), name: text(1, 200), target: entityRefSchema, platform: enumeration(['web', 'android', 'ios']), issue: issueSchema, failures: integer(), failureStamp: text(64, 64), prompt: boolean,
  consent: enumeration(['none', 'accepted', 'never']), lifecycle: enumeration(['open', 'resolved', 'reopened', 'archived']), attempts: array(attemptSchema, 200), debugIds: array(stableIdSchema, 100),
  memoryId: optional(stableIdSchema), memoryVersion: integer(), syncError: optional(text(1, 2000)), body: text(1, 200000), rootCause: optional(text(1, 4000)) });
export const problemsViewSchema = object({ schemaVersion: literal(1), version: integer(), threshold: thresholdSchema, groups: array(problemSchema, 100) });
export type ProblemsView = Infer<typeof problemsViewSchema>;
export type Problem = Infer<typeof problemSchema>;
const entrySchema = object({ key: text(64, 64), consent: enumeration(['none', 'accepted', 'never']), skippedAt: optional(text(0, 100)), lifecycle: enumeration(['open', 'resolved', 'reopened', 'archived']), rootCause: optional(text(1, 4000)), note: optional(text(1, 4000)), manualBody: optional(text(0, 200000)), resolvedAt: optional(text(1, 100)),
  memoryId: optional(stableIdSchema), memoryVersion: integer(), memoryHash: optional(text(64, 64)), bodyHash: optional(text(64, 64)),
  changes: array(object({ before: text(64, 64), after: text(64, 64) }), 1000),
  pending: optional(object({ entity: entitySchema, expectedVersion: integer(), before: optional(text(64, 64)), bodyHash: text(64, 64) })) });
export const stateSchema = object({ schemaVersion: literal(1), version: integer(), threshold: thresholdSchema, entries: array(entrySchema, 100) });
type Mutable<T> = T extends string | number | boolean | null ? T : T extends readonly (infer V)[] ? Mutable<V>[] : T extends object ? { -readonly [K in keyof T]: Mutable<T[K]> } : T;
export type ProblemState = Mutable<Infer<typeof stateSchema>>;
