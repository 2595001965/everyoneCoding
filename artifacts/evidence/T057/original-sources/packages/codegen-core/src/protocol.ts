import { array, boolean, entitySchema, enumeration, integer, literal, object, optional, refSchema, stableIdSchema, text, union, type Infer } from '@everyonecode/contracts';
import { scopeSchema } from '@everyonecode/storage/protocol';
import { runtimeViewSchema } from '@everyonecode/runtime/protocol';
export const requestSchema = union(object({ action: literal('plan'), designId: stableIdSchema, expectedVersion: integer(1) }), object({ action: literal('apply'), planId: stableIdSchema }), object({ action: literal('discard'), planId: stableIdSchema }), object({ action: literal('read') }), object({ action: literal('recover') }),
  object({ action: literal('prepare-operation'), kind: enumeration(['install', 'build', 'serve', 'analyze', 'test', 'format']), port: optional(integer(1024)) }), object({ action: literal('authorize-operation'), jobId: stableIdSchema }), object({ action: literal('operation-status'), jobId: stableIdSchema }), object({ action: literal('stop-operation'), jobId: stableIdSchema }));
export const diagnosticSchema = object({ code: text(1, 100), path: text(1, 2000), message: text(1, 1000), nodeId: optional(stableIdSchema), line: optional(integer(1)) });
export const viewSchema = object({ schemaVersion: literal(1), scope: scopeSchema, state: text(1, 100), message: text(1, 1000), planId: optional(stableIdSchema), designRef: optional(refSchema('document')), ready: boolean,
  diagnostics: array(diagnosticSchema, 10000), changeSet: optional(entitySchema), runtime: optional(runtimeViewSchema), jobId: optional(stableIdSchema), files: array(object({ path: text(1, 2000), action: text(1, 100), before: optional(text(0, 1000000)), after: optional(text(0, 1000000)) }), 3000) });
export type CodegenView = Infer<typeof viewSchema>;
export type Diagnostic = Infer<typeof diagnosticSchema>;

export type Request = Infer<typeof requestSchema>;
