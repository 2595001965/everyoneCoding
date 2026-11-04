// Browser-safe: same Entity/ChangeSet identities as every existing consumer.
import { array, boolean, entitySchema, entitySchemas, enumeration, filePatchSchema, integer, literal, object, optional, stableIdSchema, text, union, validationResultSchema, type Infer } from '@everyonecode/contracts';
import { scopeSchema } from '@everyonecode/storage/protocol';
export const updateSchema = object({ entity: entitySchema, expectedVersion: integer(), archived: optional(boolean) });
export const checkSchema = object({ name: text(1, 200), tool: text(1, 100), argv: array(text(0, 4000), 100), timeoutMs: integer(100) });
export const proposalSchema = object({ schemaVersion: literal(1), name: text(1, 200), files: array(filePatchSchema, 50), updates: array(updateSchema, 100),
  semanticBaseline: optional(array(object({ path: text(1, 2000), hash: text(64, 64) }), 5000)),
  sourceBaseline: optional(array(object({ path: text(1, 2000), hash: text(64, 64) }), 5000)),
  checks: optional(array(checkSchema, 10)),
  dependencies: array(object({ item: text(1, 2100), requires: array(text(1, 2100), 150) }), 150),
  validations: array(validationResultSchema, 30), externalEffects: array(object({ id: stableIdSchema, description: text(1, 1000), state: enumeration(['planned', 'completed', 'failed', 'unknown']), recovery: text(1, 2000) }), 30) });
export type Proposal = Infer<typeof proposalSchema>;
export const requestSchema = union(object({ action: literal('list') }), object({ action: literal('read'), id: stableIdSchema }), object({ action: literal('read-file'), path: text(1, 2000) }),
  object({ action: literal('plan'), proposal: proposalSchema }),
  object({ action: literal('apply'), id: stableIdSchema, selected: array(text(1, 2100), 150), automatic: boolean }),
  object({ action: literal('undo'), id: stableIdSchema }), object({ action: literal('recover'), id: stableIdSchema }), object({ action: literal('cancel'), id: stableIdSchema }));
export const itemSchema = object({ id: text(1, 2100), label: text(1, 2100), before: text(0, 1000000), after: text(0, 1000000) });
export const viewSchema = object({ schemaVersion: literal(1), scope: scopeSchema, catalog: array(entitySchemas.changeset, 200), current: optional(entitySchemas.changeset),
  automatic: boolean,
  checks: array(object({ name: text(1, 200), tool: text(1, 100), argv: array(text(0, 4000), 100), timeoutMs: integer(100) }), 10),
  objects: array(entitySchema, 200), file: optional(object({ path: text(1, 2000), content: text(0, 700000), baseHash: optional(text(64, 64)) })),
  items: array(itemSchema, 150), dependencies: array(object({ item: text(1, 2100), requires: array(text(1, 2100), 150) }), 150),
  selected: array(text(1, 2100), 150), phase: enumeration(['none', 'draft', 'applying', 'applied', 'undoing', 'recovered', 'blocked']), message: text(1, 1000), snapshot: optional(stableIdSchema) });
export type ChangeView = Infer<typeof viewSchema>;
