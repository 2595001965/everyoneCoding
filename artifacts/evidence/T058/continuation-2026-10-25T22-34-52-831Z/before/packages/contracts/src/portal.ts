import { literal,object } from './validation.js';
import { platformAccountSchema } from './platform.js';
import { accountBindingsSchema } from './account-bindings.js';
import { catalogSnapshotSchema } from './catalog.js';
export const portalOverviewSchema=object({schemaVersion:literal(1),account:platformAccountSchema,bindings:accountBindingsSchema,catalog:catalogSnapshotSchema});
