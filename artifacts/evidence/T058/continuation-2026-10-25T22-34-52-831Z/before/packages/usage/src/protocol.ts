import { array, commandSchema, entitySchemas, enumeration, integer, literal, measurementSchema, object, optional, schema, stableIdSchema, text, timestampSchema, union, type Infer } from '@everyonecode/contracts';
import { scopeSchema, type StorageScope } from '@everyonecode/storage/protocol';
import { createStableId } from '@everyonecode/domain';
const decimal = schema((value, path) => { if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) throw new Error('Invalid nonnegative metric at ' + path); return value; });
export const metricSchema = union(object({ status: enumeration(['actual', 'estimated']), value: decimal, source: text(1, 200) }), object({ status: literal('unknown'), reason: text(1, 500) }));
export type Metric = Infer<typeof metricSchema>;
export const summaryValueSchema = object({ measurement: measurementSchema, knownSubtotal: integer(), unknownCount: integer(), estimatedCount: integer() });
const summarySchema = object({ requests: integer(), excludedHistorical: integer(), duplicates: integer(), totalInput: summaryValueSchema, totalOutput: summaryValueSchema,
  ordinaryInput: summaryValueSchema, ordinaryOutput: summaryValueSchema, cacheRead: summaryValueSchema, cacheWrite: summaryValueSchema, reasoning: summaryValueSchema, total: summaryValueSchema, cacheRate: metricSchema, issues: array(text(1, 500), 100) });
export const requestSchema = object({ action: literal('usage-read'), sessionId: optional(stableIdSchema) });
export const viewSchema = object({ schemaVersion: literal(1), scope: scopeSchema, recordedAt: timestampSchema, records: array(entitySchemas.usage, 2000), summary: summarySchema });
export type UsageView = Infer<typeof viewSchema>;
export function usageCommand(scope: StorageScope, payload: unknown = { action: 'usage-read' }) { return commandSchema.parse({ protocolVersion: { major: 1, minor: 0 }, commandId: createStableId(), correlation: { requestId: createStableId() }, name: 'providers.execute', ...scope, issuedAt: new Date().toISOString(), payload: requestSchema.parse(payload) }); }
