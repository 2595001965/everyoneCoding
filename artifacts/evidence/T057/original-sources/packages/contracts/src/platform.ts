import { array, enumeration, literal, object, text, type Infer } from './validation.js';
import { stableIdSchema, timestampSchema } from './models.js';

// Server adapters invoke this only after proving control of the provider subject.
// There is deliberately no public registration endpoint accepting this payload.
export const verifiedLoginSchema = object({ provider: enumeration(['email', 'google', 'github', 'wechat']), subject: text(1, 500), displayName: text(1, 100) });
export type VerifiedLogin = Infer<typeof verifiedLoginSchema>;
export const platformAccountSchema = object({ schemaVersion: literal(1), userId: stableIdSchema, tenantId: stableIdSchema,
  displayName: text(1, 100), status: enumeration(['active', 'disabled']), role: enumeration(['user', 'operator']), createdAt: timestampSchema });
export type PlatformAccount = Infer<typeof platformAccountSchema>;
export const platformTokenSchema = text(43, 43, /^[A-Za-z0-9_-]+$/);
export const refreshSessionSchema = object({ schemaVersion: literal(1), refreshToken: platformTokenSchema });
export const platformSessionSchema = object({ schemaVersion: literal(1), sessionId: stableIdSchema, account: platformAccountSchema,
  accessToken: platformTokenSchema, refreshToken: platformTokenSchema, accessExpiresAt: timestampSchema, refreshExpiresAt: timestampSchema });
export type PlatformSession = Infer<typeof platformSessionSchema>;
export const platformErrorSchema = object({ schemaVersion: literal(1), requestId: stableIdSchema,
  code: enumeration(['INVALID_REQUEST', 'UNAUTHORIZED', 'FORBIDDEN', 'NOT_FOUND', 'RATE_LIMITED', 'UNAVAILABLE', 'INTERNAL']),
  message: text(1, 500), recovery: text(1, 500) });
export const platformAuditSchema = object({ schemaVersion: literal(1), events: array(object({ id: stableIdSchema, requestId: stableIdSchema,
  action: text(1, 100), outcome: enumeration(['allowed', 'denied']), code: text(1, 80), createdAt: timestampSchema }), 100) });
