import { array, boolean, commandSchema, enumeration, integer, literal, object, optional, refine, fail, stableIdSchema, text, timestampSchema, union, type Infer } from '@everyonecode/contracts';
import { createStableId } from '@everyonecode/domain';
import { scopeSchema, type StorageScope } from '@everyonecode/storage/protocol';
export const optionsSchema = object({ mode: enumeration(['source', 'full']), longTermIds: array(stableIdSchema, 2000), sessions: boolean, skills: boolean, tasks: boolean, git: boolean });
export type TransferOptions = Infer<typeof optionsSchema>;
export const folderSchema = refine(text(1, 100), (value, path) => { if (!/^[^<>:"/\\|?*\x00-\x1f]+$/.test(value) || /[. ]$/.test(value) || ['.', '..'].includes(value) || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(value)) fail('INVALID_VALUE', path, '使用单个合法的新目录名'); });
export const mappingSchema = object({ kind: text(1, 80), from: stableIdSchema, to: stableIdSchema, reason: text(1, 1000) });
export const previewSchema = object({ id: stableIdSchema, direction: enumeration(['export', 'restore']), mode: enumeration(['source', 'full']), files: array(text(1, 2000), 5000), bytes: integer(), versions: integer(),
  mappings: array(mappingSchema, 20000), excluded: array(object({ path: text(1, 2000), reason: text(1, 1000) }), 10000), warnings: array(text(1, 2000), 100), sourceHash: text(64, 64, /^[a-f0-9]{64}$/) });
export type TransferPreview = Infer<typeof previewSchema>;
export const jobSchema = object({ schemaVersion: literal(1), id: stableIdSchema, scope: scopeSchema, direction: enumeration(['export', 'restore']), state: enumeration(['running', 'completed', 'failed', 'cancelled', 'interrupted']),
  createdAt: timestampSchema, updatedAt: timestampSchema, destination: text(1, 2000), message: text(1, 2000), completedFiles: integer(), totalFiles: integer(), targetScope: optional(scopeSchema), digest: optional(text(64, 64, /^[a-f0-9]{64}$/)) });
export type TransferJob = Infer<typeof jobSchema>;
export const requestSchema = union(object({ action: literal('read') }), object({ action: literal('preview-export'), options: optionsSchema }),
  object({ action: literal('preview-restore'), kind: enumeration(['directory', 'zip']), remap: enumeration(['preserve', 'copy']) }),
  object({ action: literal('start'), previewId: stableIdSchema, folder: folderSchema, format: enumeration(['directory', 'zip']) }),
  object({ action: literal('cancel'), id: stableIdSchema }), object({ action: literal('verify-recovery'), id: stableIdSchema }), object({ action: literal('adopt'), id: stableIdSchema }));
export const viewSchema = object({ schemaVersion: literal(1), scope: scopeSchema, longTerm: array(object({ id: stableIdSchema, name: text(1, 200), version: integer(1), archived: boolean }), 2000),
  jobs: array(jobSchema, 200), preview: optional(previewSchema) });
export type TransferView = Infer<typeof viewSchema>;
export function transferCommand(scope: StorageScope, payload: unknown) { return commandSchema.parse({ protocolVersion: { major: 1, minor: 0 }, name: 'transfer.execute', commandId: createStableId(), correlation: { requestId: createStableId() }, ...scope, issuedAt: new Date().toISOString(), payload: requestSchema.parse(payload) }); }
