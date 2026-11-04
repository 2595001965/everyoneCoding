import { array, boolean, elementSelectionSchema, enumeration, integer, literal, object, optional, sourceLocationSchema, stableIdSchema, text, timestampSchema, union, type Infer } from '@everyonecode/contracts';
import { snapshotSchema } from '@everyonecode/remote-build/protocol';
import { scopeSchema } from '@everyonecode/storage/protocol';
import { widgetSchema, traceSchema } from '../protocol.js';
export const iosDeviceSchema = object({ id: text(1, 200, /^[A-Za-z0-9-]+$/), name: text(1, 300), simulator: boolean, state: text(1, 100), runtime: text(0, 200) });
export const iosEnvironmentSchema = object({ schemaVersion: literal(1), platform: text(1, 100), devices: array(iosDeviceSchema, 200), diagnostics: array(text(1, 1000), 30) });
export const iosStartSchema = object({ schemaVersion: literal(1), sessionId: stableIdSchema, projectDir: text(1, 2000), deviceId: text(1, 200, /^[A-Za-z0-9-]+$/), timeoutMs: integer(1000), snapshot: snapshotSchema });
export const iosActionSchema = union(
  object({ action: literal('inspect'), mode: enumeration(['run', 'select']), runtimeId: optional(text(1, 200)) }),
  object({ action: literal('tap'), runtimeId: text(1, 200) }),
  object({ action: literal('text'), runtimeId: text(1, 200), value: text(0, 4000) }),
  object({ action: literal('frame') }), object({ action: literal('stop') })
);
export const iosStateSchema = enumeration(['starting', 'running', 'stopping', 'stopped', 'failed', 'unknown']);
export const iosControlSchema = object({ operationId: stableIdSchema, operation: iosActionSchema });
export const iosStatusSchema = object({ schemaVersion: literal(1), sessionId: stableIdSchema, deviceId: text(1, 200), simulator: boolean, state: iosStateSchema, createdAt: timestampSchema, updatedAt: timestampSchema, snapshotHash: text(64, 64), log: text(0, 200000), message: text(1, 1000), connection: enumeration(['starting', 'connected', 'disconnected']), exitCode: optional(integer(-2147483648)), interaction: optional(object({ operationId: stableIdSchema, kind: enumeration(['tap', 'text']), state: enumeration(['pending', 'completed', 'unknown']) })) });
export const iosInspectionSchema = object({ schemaVersion: literal(1), sessionId: stableIdSchema, nodes: array(widgetSchema, 300), truncated: boolean, selected: optional(text(1, 200)), mode: enumeration(['run', 'select']), traces: array(traceSchema, 200) });
export const iosFrameSchema = object({ schemaVersion: literal(1), sessionId: stableIdSchema, capturedAt: timestampSchema, source: enumeration(['simctl', 'flutter-inspector']), png: text(1, 960000, /^[A-Za-z0-9+/=]+$/) });
export const iosRequestSchema = union(
  object({ action: literal('read'), sessionId: optional(stableIdSchema) }), object({ action: literal('discover') }),
  object({ action: literal('start'), projectDir: text(1, 2000), deviceId: text(1, 200), authorized: literal(true) }),
  object({ action: literal('control'), sessionId: stableIdSchema, operation: iosActionSchema }),
  object({ action: literal('locate'), sessionId: stableIdSchema, runtimeId: text(1, 200), pageId: optional(stableIdSchema) })
);
export type IosStart = Infer<typeof iosStartSchema>;
export type IosStatus = Infer<typeof iosStatusSchema>;
export type IosAction = Infer<typeof iosActionSchema>;
export type IosInspection = Infer<typeof iosInspectionSchema>;
export type IosFrame = Infer<typeof iosFrameSchema>;
export type IosEnvironment = Infer<typeof iosEnvironmentSchema>;
export const iosViewSchema = object({ schemaVersion: literal(1), scope: scopeSchema, configured: boolean, message: text(1, 2000), environment: optional(iosEnvironmentSchema), status: optional(iosStatusSchema), inspection: optional(iosInspectionSchema), frame: optional(iosFrameSchema),
  history: array(iosStatusSchema, 100), pages: array(object({ id: stableIdSchema, name: text(1, 200) }), 100), source: optional(sourceLocationSchema), selection: optional(elementSelectionSchema), excerpt: text(0, 6000), limits: array(text(1, 1000), 10) });
export type IosView = Infer<typeof iosViewSchema>;
