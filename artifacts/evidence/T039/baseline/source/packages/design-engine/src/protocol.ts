import { array, integer, jsonValue, literal, object, optional, stableIdSchema, targetSchema, text, union, timestampSchema, type Infer } from '@everyonecode/contracts';
import { scopeSchema } from '@everyonecode/storage/protocol';
import { designSchema } from '@everyonecode/design-schema';
import { conversionSchema } from './conversion.js';
export const designRequestSchema = union(object({ action: literal('list') }), object({ action: literal('read'), id: stableIdSchema }),
  object({ action: literal('create'), name: text(1, 200), target: targetSchema }),
  object({ action: literal('commit'), id: stableIdSchema, expectedVersion: integer(1), design: jsonValue }),
  object({ action: literal('undo'), id: stableIdSchema, expectedVersion: integer(1) }), object({ action: literal('redo'), id: stableIdSchema, expectedVersion: integer(1) }),
  object({ action: literal('snapshot'), id: stableIdSchema, expectedVersion: integer(1), label: text(1, 200) }),
  object({ action: literal('restore'), id: stableIdSchema, expectedVersion: integer(1), snapshotId: stableIdSchema }),
  object({ action: literal('preflight'), id: stableIdSchema, expectedVersion: integer(1), target: targetSchema }));
export const snapshotInfoSchema = object({ id: stableIdSchema, label: text(1, 200), version: integer(1), createdAt: timestampSchema });
export const stateSchema = object({ format: literal('everyonecode.design'), schemaVersion: literal(1), design: designSchema,
  undo: array(integer(1), 100), redo: array(integer(1), 100), snapshots: array(snapshotInfoSchema, 100) });
export const designViewSchema = object({ schemaVersion: literal(1), scope: scopeSchema, designs: array(object({ id: stableIdSchema, name: text(1, 200), version: integer(1), target: targetSchema }), 200),
  state: optional(stateSchema), plan: optional(conversionSchema) });
export type DesignState = Infer<typeof stateSchema>;
export type DesignView = Infer<typeof designViewSchema>;
export { planConversion, componentInstances, componentReferences } from './conversion.js';
