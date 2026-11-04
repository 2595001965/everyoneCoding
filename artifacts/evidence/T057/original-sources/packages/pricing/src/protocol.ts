import { array, boolean, commandSchema, entitySchemas, enumeration, integer, literal, modelRefSchema, object, optional, priceAmountSchema, priceRulesSchema, priceVersionSchema, refine, fail, stableIdSchema, text, timestampSchema, union, type Infer } from '@everyonecode/contracts';
import { scopeSchema, type StorageScope } from '@everyonecode/storage/protocol';
import { createStableId } from '@everyonecode/domain';
export const originSchema = object({ model: modelRefSchema, vendor: literal('anthropic'), upstreamModelId: text(1, 100, /^[a-z0-9-]+$/), confirmedAt: timestampSchema, evidence: text(1, 1000) });
export const sourceSchema = object({ kind: enumeration(['server', 'official', 'local']), price: priceVersionSchema,
  capturedAt: timestampSchema, evidence: text(1, 2000), expiresAt: optional(timestampSchema), contentHash: optional(text(64, 64, /^[a-f0-9]{64}$/)), origin: optional(originSchema) });
export type PricingSource = Infer<typeof sourceSchema>;
const amountSchema = text(1, 80, /^(?:0|[1-9]\d{0,59})(?:\.\d{1,12})?$/);
export const moneySchema = union(object({ status: enumeration(['calculated', 'estimated']), amount: amountSchema, currency: text(3, 3, /^[A-Z]{3}$/) }), object({ status: literal('unknown'), reason: text(1, 1000) }));
export const lineSchema = object({ category: text(1, 100), quantity: union(integer(), literal(null)), unitQuantity: optional(integer(1)), rate: optional(priceAmountSchema),
  from: optional(integer()), to: optional(integer()), exact: optional(object({ numerator: text(1, 100, /^\d+$/), denominator: text(1, 100, /^[1-9]\d*$/) })), money: moneySchema });
export const quoteSchema = object({ schemaVersion: literal(1), id: stableIdSchema, scope: scopeSchema, attemptId: stableIdSchema, logicalRequestId: stableIdSchema,
  upstreamRequestId: optional(text(1, 300)),
  model: modelRefSchema, requestAt: timestampSchema, computedAt: timestampSchema, usageHash: text(64, 64, /^[a-f0-9]{64}$/),
  settlement: literal('unsettled'), source: optional(sourceSchema), total: moneySchema, knownSubtotal: amountSchema,
  lines: array(lineSchema, 200), issues: array(text(1, 1000), 100), rounding: object({ decimalPlaces: refine(integer(), (value, path) => { if (value > 12) fail('INVALID_VALUE', path, '小数位超过 12'); }), mode: enumeration(['half-up', 'ceil', 'floor']) }) });
export type Quote = Infer<typeof quoteSchema>;
export const pricingRequestSchema = union(object({ action: literal('pricing-read') }), object({ action: literal('pricing-cancel') }),
  object({ action: literal('pricing-save-local'), expectedVersion: integer(), model: modelRefSchema, rules: priceRulesSchema, evidence: text(1, 1000) }),
  object({ action: literal('pricing-confirm-origin'), expectedVersion: integer(), model: modelRefSchema, vendor: literal('anthropic'), upstreamModelId: text(1, 100, /^[a-z0-9-]+$/), evidence: text(1, 1000) }),
  object({ action: literal('pricing-sync-official'), expectedVersion: integer(), model: modelRefSchema })
);
export const pricingViewSchema = object({ schemaVersion: literal(1), scope: scopeSchema, version: integer(), sources: array(sourceSchema, 500), origins: array(originSchema, 500),
  quotes: array(quoteSchema, 2000), busy: boolean, message: text(1, 1000), problems: array(text(1, 1000), 100) });
export type PricingView = Infer<typeof pricingViewSchema>;
export const persistedSchema = object({ schemaVersion: literal(1), scope: scopeSchema, version: integer(), sources: array(sourceSchema, 500), origins: array(originSchema, 500), quotes: array(quoteSchema, 2000) });
// Main-process-only reconciliation input, rejected by the public pricing request schema.
export const pricingReconcileSchema = object({ action: literal('pricing-reconcile'), records: array(object({ usage: entitySchemas.usage, price: optional(priceVersionSchema), source: optional(text(1, 2000)), expiresAt: optional(timestampSchema) }), 1200) });
export const quoteInputSchema = object({ schemaVersion: literal(1), usage: entitySchemas.usage });
export const syncInputSchema = object({ schemaVersion: literal(1), origin: originSchema });
export const fxSchema = refine(object({ schemaVersion: literal(1), base: text(3, 3, /^[A-Z]{3}$/), quote: text(3, 3, /^[A-Z]{3}$/), rate: priceAmountSchema,
  asOf: timestampSchema, fetchedAt: timestampSchema, source: text(1, 2000), version: text(1, 100) }), (value, path) => { if (!/[1-9]/.test(value.rate) || value.base === value.quote) fail('INVALID_VALUE', path, '汇率必须为正且币种不同'); });
export function pricingCommand(scope: StorageScope, payload: unknown) { return commandSchema.parse({ protocolVersion: { major: 1, minor: 0 }, commandId: createStableId(), correlation: { requestId: createStableId() }, name: 'providers.execute', ...scope, issuedAt: new Date().toISOString(), payload: pricingRequestSchema.parse(payload) }); }
