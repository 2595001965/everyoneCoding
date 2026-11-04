import { requestAccountingSchema, boolean, enumeration, integer, jsonValue, ledgerAmountSchema, ledgerCurrencySchema, literal, measurementSchema, modelRefSchema, object, optional, providerUrlSchema, stableIdSchema, text, timestampSchema, union, type Infer } from '@everyonecode/contracts';
import { inputSchema as openAIInput } from '../openai/protocol.js';
import { inputSchema as anthropicInput } from '../anthropic/protocol.js';
export const gatewayInvokeSchema = object({ schemaVersion: literal(1), model: modelRefSchema, currency: ledgerCurrencySchema,
  budgetId: stableIdSchema, budgetLimit: ledgerAmountSchema, maximum: ledgerAmountSchema, logicalRequestId: stableIdSchema,
  input: union(openAIInput, anthropicInput), fallbackModel: optional(modelRefSchema), accounting:optional(requestAccountingSchema) });
export type GatewayInvoke = Infer<typeof gatewayInvokeSchema>;
export const gatewayEventSchema = object({ schemaVersion: literal(1), sequence: integer(1), logicalRequestId: stableIdSchema, attemptId: stableIdSchema,
  kind: enumeration(['accepted', 'attempt', 'response', 'text', 'refusal', 'tool-delta', 'usage', 'complete', 'error', 'retry', 'settlement', 'result', 'diagnostic', 'block-start', 'block-stop']), payload: jsonValue });
export type GatewayEvent = Infer<typeof gatewayEventSchema>;
export const gatewayAcceptedSchema = object({model:modelRefSchema,address:providerUrlSchema,fallback:boolean,maximum:ledgerAmountSchema,currency:ledgerCurrencySchema,
  price:object({id:stableIdSchema,version:integer(1),source:text(1,2000)}),inputEstimate:measurementSchema,maxOutputTokens:integer(1),retries:integer()});
export const gatewayReconcileSchema = object({ schemaVersion: literal(1), attemptId: stableIdSchema });
export const gatewayActionSchema = union(
  object({ action: literal('gateway-start'), body: gatewayInvokeSchema }),
  object({ action: literal('gateway-read') }), object({ action: literal('gateway-cancel') }),
  object({ action: literal('gateway-catalog') }),
  object({ action: literal('gateway-query'), logicalRequestId: stableIdSchema }),
  object({ action: literal('gateway-reconcile'), attemptId: stableIdSchema })
);
export const gatewayCommandSchema = object({ connection: object({ url: text(1, 2000), token: text(43, 43, /^[A-Za-z0-9_-]+$/) }), request: gatewayActionSchema });
export const gatewayClientViewSchema = object({ schemaVersion: literal(1), busy: boolean, logicalRequestId: optional(stableIdSchema), attemptId: optional(stableIdSchema),
  text: text(0, 100000), status: text(1, 1000), events: jsonValue, result: optional(jsonValue), startedAt: optional(timestampSchema), endedAt: optional(timestampSchema), accepted: optional(gatewayAcceptedSchema) });
export type GatewayClientView = Infer<typeof gatewayClientViewSchema>;
