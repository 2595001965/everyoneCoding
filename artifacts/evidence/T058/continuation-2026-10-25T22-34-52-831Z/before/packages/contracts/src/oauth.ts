import { enumeration, literal, object, text, optional, union, type Infer } from './validation.js';
import { platformTokenSchema, platformSessionSchema } from './platform.js';

export const oauthProviderSchema = enumeration(['google', 'github']);
export type OAuthProvider = Infer<typeof oauthProviderSchema>;
export const oauthStartSchema = object({ schemaVersion: literal(1), purpose: enumeration(['login', 'bind']), redirectUri: optional(text(1, 500)) });
export const oauthStartResultSchema = object({ schemaVersion: literal(1), provider: oauthProviderSchema, state: platformTokenSchema, authorizationUrl: text(1, 2000), expiresAt: text(1, 100) });
export const oauthCallbackSchema = object({ schemaVersion: literal(1), state: platformTokenSchema, code: text(1, 2000), redirectUri: optional(text(1, 500)) });
export const oauthCancelSchema = object({ schemaVersion: literal(1), state: platformTokenSchema });
export type OAuthStart = Infer<typeof oauthStartSchema>;
export type OAuthCallback = Infer<typeof oauthCallbackSchema>;
export const oauthResultSchema = union(object({ kind: literal('session'), session: platformSessionSchema }), object({ kind: literal('bind'), status: enumeration(['bound', 'already_bound']) }));
export const oauthBindConflictSchema = object({ schemaVersion: literal(1), code: literal('IDENTITY_CONFLICT'),
  message: text(1, 500), recovery: text(1, 500), ownerUserId: optional(text(1, 100)) });
