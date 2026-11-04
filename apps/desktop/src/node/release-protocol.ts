import { array, boolean, enumeration, fail, integer, literal, object, optional, refine, text } from '@everyonecode/contracts';
export const releaseRequestSchema = object({ action: enumeration(['status', 'select-update', 'install-update', 'export-diagnostics']) });
export const updateManifestSchema = object({
  schemaVersion: literal(1), product: enumeration(['EveryoneCode']), platform: enumeration(['win32-x64']),
  version: text(1, 40), channel: enumeration(['internal']), file: text(1, 120), sha256: text(64, 64), bytes: refine(integer(1), (n, path) => { if (n > 1500000000) fail('LIMIT_EXCEEDED', path, 'Installer exceeds capacity'); }),
  signing: enumeration(['unsigned-internal']), createdAt: text(1, 60)
});
export type UpdateManifest = ReturnType<typeof updateManifestSchema.parse>;
export const installationSchema = object({ version: text(1, 40), state: enumeration(['preparing', 'installer-started', 'installed', 'failed', 'unknown']), message: text(1, 2000) });
export type Installation = ReturnType<typeof installationSchema.parse>;
export const releaseViewSchema = object({
  schemaVersion: literal(1), version: text(1, 40), packaged: boolean, userData: text(1, 2000),
  interrupted: boolean, previousVersion: optional(text(1, 40)), lastStartedAt: optional(text(1, 60)),
  message: text(1, 2000), migration: optional(text(1, 3000)), revision: optional(integer(0)),
  recoveryJobs: array(object({ id: text(1, 80), state: text(1, 80), recovery: text(1, 80) }), 1000),
  update: optional(object({ version: text(1, 40), sha256: text(64, 64), bytes: integer(1), signing: text(1, 80) })),
  diagnosticPath: optional(text(1, 2000)), installation: optional(installationSchema)
});
export type ReleaseView = ReturnType<typeof releaseViewSchema.parse>;
