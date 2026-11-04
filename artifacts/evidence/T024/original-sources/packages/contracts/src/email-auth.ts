import { literal, object, text, refine, fail, type Infer } from './validation.js';
import { platformTokenSchema } from './platform.js';

// Explicit v1 support: ASCII mailbox, case-insensitive identity. Do not strip
// plus tags/dots or infer that separate providers own the same account.
export const emailAddressSchema = refine(text(3, 254), (value, path) => {
  const email = value.trim(); const [local, domain, extra] = email.split('@');
  if (extra !== undefined || !local || local.length > 64 || !domain || domain.length > 253 ||
      !/^[A-Za-z0-9!#$%&'*+/=?^_`{|}~.-]+$/.test(local) || local.startsWith('.') || local.endsWith('.') || local.includes('..') ||
      !domain.includes('.') || domain.split('.').some(label => !/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/.test(label)))
    fail('INVALID_VALUE', path, 'Unsupported email address');
});
export function normalizeEmail(value: string): string { return emailAddressSchema.parse(value).trim().toLowerCase(); }
export const emailPasswordSchema = refine(text(15, 128), (value, path) => {
  if (new TextEncoder().encode(value).length > 512 || value.includes('\0')) fail('INVALID_VALUE', path, 'Unsupported password length');
});
export const emailRegisterSchema = object({ schemaVersion: literal(1), email: emailAddressSchema, displayName: text(1, 100) });
export const emailRequestSchema = object({ schemaVersion: literal(1), email: emailAddressSchema });
export const emailVerifySchema = object({ schemaVersion: literal(1), token: platformTokenSchema, password: emailPasswordSchema });
export const emailLoginSchema = object({ schemaVersion: literal(1), email: emailAddressSchema, password: emailPasswordSchema });
export const emailAcceptedSchema = object({ schemaVersion: literal(1), status: literal('accepted'), message: text(1, 500), retryAfterSeconds: literal(60) });
export const emailResetResultSchema = object({ schemaVersion: literal(1), status: literal('password_changed') });
export type EmailRegister = Infer<typeof emailRegisterSchema>;
export type EmailVerify = Infer<typeof emailVerifySchema>;
export type EmailLogin = Infer<typeof emailLoginSchema>;
