import { array, boolean, ContractValidationError, enumeration, fail, integer, jsonValue, literal, object, optional, parseJson, refine, schema, text, union, type Infer } from './validation.js';
import { contractErrorSchema, correlationSchema, entityRefSchema, entitySchema, stableIdSchema, timestampSchema, type ContractError } from './models.js';

export const protocolVersion = Object.freeze({ major: 1, minor: 0 });
export const supportedFeatures = ['stable-refs', 'composite-model', 'request-correlation'] as const;
export const protocolVersionSchema = refine(object({ major: integer(1), minor: integer() }), (value, path) => {
  if (value.major !== protocolVersion.major) fail('UNSUPPORTED_VERSION', path, 'Protocol major version is unsupported');
});
const metadata = { protocolVersion: protocolVersionSchema, requiredFeatures: optional(array(text(1, 100), 100)), extensions: optional(jsonValue) };
function compatible<T extends { requiredFeatures?: string[] }>(base: import('./validation.js').Schema<T>) {
  return refine(base, (value, path) => { for (const feature of value.requiredFeatures ?? []) if (!(supportedFeatures as readonly string[]).includes(feature)) fail('UNSUPPORTED_FEATURE', `${path}.requiredFeatures`, 'Required protocol feature is unsupported'); });
}
export const commandSchema = compatible(refine(object({ ...metadata, commandId: stableIdSchema, name: text(1, 100, /^[a-z][a-z0-9]*(?:\.[a-z][a-z0-9]*)+$/),
  identityId: stableIdSchema, projectId: union(stableIdSchema, literal(null)), correlation: correlationSchema, issuedAt: timestampSchema,
  target: optional(entityRefSchema), payload: jsonValue }), (value, path) => {
    if (value.target && (value.target.identityId !== value.identityId || value.target.projectId !== value.projectId)) fail('CONFLICT', `${path}.target`, 'Command target is outside identity/project scope');
}));
export type Command = Infer<typeof commandSchema>;
export const jobEventSchema = compatible(refine(object({ ...metadata, eventId: stableIdSchema, identityId: stableIdSchema, projectId: union(stableIdSchema, literal(null)), jobId: stableIdSchema,
  taskId: optional(stableIdSchema), agentId: optional(stableIdSchema), correlation: correlationSchema, sequence: integer(1), timestamp: timestampSchema,
  phase: enumeration(['queued', 'running', 'waiting', 'validating', 'completed', 'failed', 'cancelled', 'recovering']), kind: enumeration(['state', 'progress', 'log', 'result', 'error']),
  payload: jsonValue, error: optional(contractErrorSchema) }), (value, path) => {
    if (value.kind === 'error' && !value.error) fail('MISSING_FIELD', `${path}.error`, 'Error event requires structured error');
    if (value.correlation.jobId && value.correlation.jobId !== value.jobId || value.correlation.taskId && value.correlation.taskId !== value.taskId || value.correlation.agentId && value.correlation.agentId !== value.agentId) fail('CONFLICT', `${path}.correlation`, 'Event correlation contradicts job/task/agent identity');
}));
export type JobEvent = Infer<typeof jobEventSchema>;
export const commandResultSchema = union(object({ commandId: stableIdSchema, correlation: correlationSchema, ok: literal(true), value: jsonValue }), object({ commandId: stableIdSchema, correlation: correlationSchema, ok: literal(false), error: contractErrorSchema }));
export type CommandResult = Infer<typeof commandResultSchema>;
export const envelopeSchema = compatible(object({ ...metadata, type: enumeration(['entity', 'command', 'job-event']), payload: jsonValue }));
export const contractEnvelopeSchema = schema((value, path) => {
  const envelope = envelopeSchema.read(value, path);
  const payload = envelope.type === 'entity' ? entitySchema.read(envelope.payload, `${path}.payload`) : envelope.type === 'command' ? commandSchema.read(envelope.payload, `${path}.payload`) : jobEventSchema.read(envelope.payload, `${path}.payload`);
  return { ...envelope, payload };
});
export type ContractEnvelope = Infer<typeof contractEnvelopeSchema>;
export function parseContractJson(source: string): ContractEnvelope { return contractEnvelopeSchema.parse(parseJson(source)); }
export function serializeContract(value: unknown): string { return JSON.stringify(contractEnvelopeSchema.parse(value), null, 2); }
export function toContractError(error: unknown): ContractError {
  return error instanceof ContractValidationError ? contractErrorSchema.parse({ code: error.issues[0]!.code, message: 'Contract validation failed. Correct the indicated field and retry.', retryable: false, issues: error.issues }) :
    { code: 'INTERNAL', message: 'Contract operation failed. Retry or inspect local diagnostics.', retryable: true };
}
export const inspectionSchema = object({ valid: boolean, type: optional(text(1, 100)), normalizedJson: optional(text(1, 1000000)), error: optional(contractErrorSchema) });
export function inspectContract(source: string): Infer<typeof inspectionSchema> {
  try { const result = parseContractJson(source); return inspectionSchema.parse({ valid: true, type: result.type, normalizedJson: serializeContract(result) }); }
  catch (error) { return { valid: false, error: toContractError(error) }; }
}
