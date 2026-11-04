import { array, enumeration, integer, jsonValue, literal, object, optional, text, union, type Infer } from './validation.js';
import { entitySchemas, modelRefSchema, stableIdSchema, timestampSchema } from './models.js';
import { priceVersionSchema } from './catalog.js';
// Decimal text at 12 fractional digits. No JSON numbers or implicit rounding.
export const ledgerAmountSchema = text(1, 39, /^(?:0|[1-9]\d{0,23})(?:\.\d{1,12})?$/);
export const ledgerCurrencySchema = text(3, 3, /^[A-Z]{3}$/);
export const requestAccountingSchema=object({projectId:optional(stableIdSchema),sessionId:optional(stableIdSchema),agentId:optional(stableIdSchema)});
export const ledgerAdjustmentSchema = object({ schemaVersion: literal(1), idempotencyKey: stableIdSchema, userId: stableIdSchema, currency: ledgerCurrencySchema,
  action: enumeration(['credit', 'adjust-credit', 'adjust-debit']), amount: ledgerAmountSchema, evidence: text(3, 500) });
export const ledgerReserveSchema = object({ schemaVersion: literal(1), userId: stableIdSchema, currency: ledgerCurrencySchema, attemptId: stableIdSchema,
  logicalRequestId: stableIdSchema, budgetId: stableIdSchema, budgetLimit: ledgerAmountSchema, maximum: ledgerAmountSchema, model: modelRefSchema, startedAt: timestampSchema, accounting:optional(requestAccountingSchema) });
export const ledgerResolveSchema = object({ schemaVersion: literal(1), attemptId: stableIdSchema, evidence: text(3, 500) });
export const ledgerEntrySchema = object({ id: stableIdSchema, kind: enumeration(['credit', 'adjust-credit', 'adjust-debit', 'reserve', 'settle', 'release', 'unknown', 'receipt', 'pending']),
  balanceDelta: text(1, 60, /^-?\d+(?:\.\d{1,12})?$/), reservedDelta: text(1, 60, /^-?\d+(?:\.\d{1,12})?$/),
  attemptId: optional(stableIdSchema), logicalRequestId: optional(stableIdSchema), actorId: optional(stableIdSchema), evidence: text(1, 500), createdAt: timestampSchema });
export const ledgerAttemptSchema = object({ attemptId: stableIdSchema, logicalRequestId: stableIdSchema, budgetId: stableIdSchema, model: modelRefSchema,
  priceId: stableIdSchema, status: enumeration(['reserved', 'reconciling', 'settled', 'released']), maximum: ledgerAmountSchema,
  charged: union(ledgerAmountSchema, literal(null)), upstreamRequestId: union(text(1, 200), literal(null)) });
export const ledgerViewSchema = object({ schemaVersion: literal(1), userId: stableIdSchema, currency: ledgerCurrencySchema,
  balance: union(object({ status: literal('actual'), total: ledgerAmountSchema, reserved: ledgerAmountSchema, available: ledgerAmountSchema }), object({ status: literal('unknown'), reason: text(1, 500) })),
  reconciliation: object({ status: enumeration(['consistent', 'mismatch', 'unknown']), detail: text(1, 500) }),
  entries: array(ledgerEntrySchema, 100), attempts: array(ledgerAttemptSchema, 100), nextEntry: union(integer(1), literal(null)), nextAttempt: union(integer(1), literal(null)) });
export type LedgerView = Infer<typeof ledgerViewSchema>;
// Quote is additionally checked with the existing pricing quoteSchema by both consumers.
export const ledgerReceiptSchema = object({ schemaVersion: literal(1), status: enumeration(['reserved','reconciling','settled','released']), price: priceVersionSchema,
  usage: union(entitySchemas.usage,literal(null)), quote: jsonValue, usageHash: union(text(64,64,/^[a-f0-9]{64}$/),literal(null)) });
export type LedgerReceipt = Infer<typeof ledgerReceiptSchema>;
