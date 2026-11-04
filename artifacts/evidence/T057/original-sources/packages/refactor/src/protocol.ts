import { array, boolean, commandSchema, entityRefSchema, integer, literal, object, optional, sourceLocationSchema, stableIdSchema, text, union, type Infer } from '@everyonecode/contracts';
import { scopeSchema, type StorageScope } from '@everyonecode/storage/protocol';
import { createStableId } from '@everyonecode/domain';
export const fileSchema = object({ path: text(1, 2000), hash: text(64, 64) });
export const symbolSchema = object({ id: text(1, 2200), name: text(1, 200), kind: text(1, 100), path: text(1, 2000), offset: integer(), length: integer(1), line: integer(1), hash: text(64, 64) });
export const editSchema = object({ path: text(1, 2000), offset: integer(), length: integer(1), before: text(1, 500), after: text(1, 500), line: integer(1) });
export const diagnosticSchema = object({ blocking: boolean, message: text(1, 2000) });
export const planSchema = object({ id: stableIdSchema, symbol: symbolSchema, newName: text(1, 200), files: array(fileSchema, 5000), edits: array(editSchema, 5000), diagnostics: array(diagnosticSchema, 2000), object: optional(entityRefSchema), changeId: optional(stableIdSchema) });
export const requestSchema = union(object({ action: literal('read') }), object({ action: literal('scan') }), object({ action: literal('cancel') }),
  object({ action: literal('plan'), symbol: symbolSchema, newName: text(1, 200), object: optional(entityRefSchema) }),
  object({ action: literal('stage'), id: stableIdSchema, reviewedPending: boolean }));
export const viewSchema = object({ schemaVersion: literal(1), scope: scopeSchema, files: array(fileSchema, 5000), symbols: array(symbolSchema, 5000),
  objects: array(object({ ref: entityRefSchema, name: text(1, 500), source: optional(sourceLocationSchema) }), 1000),
  interfaces: array(object({ ref: entityRefSchema, name: text(1, 500), sources: array(sourceLocationSchema, 1000), stale: boolean }), 1000),
  stale: boolean, busy: boolean, message: text(1, 2000), plan: optional(planSchema) });
export type SymbolEntry = Infer<typeof symbolSchema>;
export type Edit = Infer<typeof editSchema>;
export type Diagnostic = Infer<typeof diagnosticSchema>;
export type RenamePlan = Infer<typeof planSchema>;
export type RefactorView = Infer<typeof viewSchema>;
export function refactorCommand(scope: StorageScope, payload: unknown) { return commandSchema.parse({ protocolVersion: { major: 1, minor: 0 }, name: 'refactor.execute', commandId: createStableId(), correlation: { requestId: createStableId() }, ...scope, issuedAt: new Date().toISOString(), payload: requestSchema.parse(payload) }); }
