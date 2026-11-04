import { array, boolean, enumeration, integer, literal, object, optional, platformAccountSchema, stableIdSchema, text, union, type Infer } from '@everyonecode/contracts';
import { emailLoginSchema, emailRegisterSchema, emailRequestSchema, emailVerifySchema } from '@everyonecode/contracts';
export { accountBindingsSchema as bindingsSchema } from '@everyonecode/contracts';
import { accountBindingsSchema } from '@everyonecode/contracts';
export const providers = ['google', 'github', 'wechat'] as const;
export const inventorySchema = object({ identityId: stableIdSchema, fingerprint: text(64, 64), projects: array(object({ id: stableIdSchema, name: text(1, 200), records: integer() }), 2000), identityRecords: integer(),
  records: array(object({ id: stableIdSchema, kind: text(1, 100), name: text(1, 200), projectId: union(stableIdSchema, literal(null)), archived: boolean }), 5000) });
export const requestSchema = union(
  object({ action: literal('read') }), object({ action: literal('cancel') }),
  object({ action: literal('email-login'), input: emailLoginSchema }),
  object({ action: literal('email-register'), input: emailRegisterSchema }),
  object({ action: enumeration(['email-recover', 'email-resend']), input: emailRequestSchema }),
  object({ action: enumeration(['email-verify', 'email-reset', 'email-bind']), input: emailVerifySchema }),
  object({ action: literal('start'), provider: enumeration(providers), bind: boolean }),
  object({ action: literal('activate'), migrate: boolean, fingerprint: optional(text(64, 64)) }),
  object({ action: enumeration(['refresh', 'logout', 'bindings']) }),
  object({ action: literal('unbind'), id: stableIdSchema })
);
export const viewSchema = object({ schemaVersion: literal(1), state: enumeration(['local', 'pending', 'authenticated', 'candidate', 'expired']),
  message: text(1, 1000), error: optional(text(1, 1000)), localEnabled: boolean, vaultAvailable: boolean,
  account: optional(platformAccountSchema), inventory: optional(inventorySchema), bindings: optional(accountBindingsSchema),
  identityId: optional(stableIdSchema), expiresAt: optional(text(1, 100)), apiOrigin: optional(text(1, 2000)) });
export type AuthRequest = Infer<typeof requestSchema>;
export type AuthView = Infer<typeof viewSchema>;
