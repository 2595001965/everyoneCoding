import { array, enumeration, integer, literal, object, optional, text, union, type Infer } from './validation.js';
import { stableIdSchema, timestampSchema } from './models.js';
import { ledgerCurrencySchema } from './ledger.js';

export const operationsQuerySchema = object({
  kind: enumeration(['requests', 'audit']), beforeId: optional(stableIdSchema),
  userId: optional(stableIdSchema), providerId: optional(stableIdSchema)
});
const nullableId = union(stableIdSchema, literal(null));
export const operationsPageSchema = object({
  schemaVersion: literal(1), kind: enumeration(['requests', 'audit']), observedAt: timestampSchema,
  next: nullableId,
  requests: array(object({ attemptId: stableIdSchema, logicalRequestId: stableIdSchema, userId: stableIdSchema,
    providerId: stableIdSchema, modelId: text(1, 500), endpoint: text(1, 100), state: text(1, 100),
    requestId: stableIdSchema, upstreamId: union(text(1, 8192), literal(null)), createdAt: timestampSchema,
    updatedAt: timestampSchema, ledgerState: union(text(1, 100), literal(null)),
    charged: union(text(1, 100), literal(null)), currency: union(ledgerCurrencySchema, literal(null)),
    priceId: nullableId, usageRecorded: union(literal(true), literal(false)),
    latestHttp: union(object({ id: stableIdSchema, state: text(1,100), status: union(integer(100),literal(null)) }),literal(null)) }), 50),
  events: array(object({ id: stableIdSchema, requestId: stableIdSchema, actorId: nullableId,
    action: text(1, 100), outcome: enumeration(['allowed', 'denied']), code: text(1, 80), createdAt: timestampSchema }), 50)
});
export type OperationsPage = Infer<typeof operationsPageSchema>;
