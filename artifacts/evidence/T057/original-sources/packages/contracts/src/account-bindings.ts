import { array, boolean, enumeration, literal, object, text } from './validation.js';
import { stableIdSchema } from './models.js';
export const accountBindingsSchema = object({ schemaVersion: literal(1), bindings: array(object({ id: stableIdSchema, provider: enumeration(['email', 'google', 'github', 'wechat']), label: text(1, 254), usable: boolean }), 100), canUnbind: boolean });
export const accountUnbindSchema = object({ schemaVersion: literal(1), id: stableIdSchema });
