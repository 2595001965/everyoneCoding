import { array, enumeration, integer, literal, object, optional, refine, fail, stableIdSchema, text, timestampSchema, union, type Infer } from '@everyonecode/contracts';
import { scopeSchema } from '@everyonecode/storage/protocol';
import { correctionSchema, reportSchema } from '@everyonecode/project-adapters/protocol';
export const folderSchema = refine(text(1, 100), (v, p) => { if (/[<>:"/\\|?*\x00-\x1f]/.test(v) || /[. ]$/.test(v) || ['.', '..'].includes(v) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(v)) fail('INVALID_VALUE', p, '输入单个合法新目录名'); });
export const gitUrlSchema = refine(text(1, 2000), (v, p) => { let url: URL; try { url = new URL(v); } catch { fail('INVALID_VALUE', p, '使用 HTTPS Git 地址'); } if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) fail('INVALID_VALUE', p, 'Git 地址必须是无内嵌凭据/查询/片段的 HTTPS URL；凭据由系统管理'); });
export const requestSchema = union(object({ action: literal('list') }), object({ action: literal('start'), kind: literal('directory') }),
  object({ action: literal('start'), kind: enumeration(['directory-copy', 'zip', 'git-local']), folder: folderSchema }), object({ action: literal('start'), kind: literal('git'), url: gitUrlSchema, folder: folderSchema }),
  object({ action: literal('read'), id: stableIdSchema }), object({ action: literal('adopt'), id: stableIdSchema }), object({ action: literal('cancel'), id: stableIdSchema }),
  object({ action: literal('reanalyze'), id: stableIdSchema, expectedVersion: integer(1), corrections: array(correctionSchema, 100) })
);
export const jobSchema = object({ schemaVersion: literal(1), id: stableIdSchema, scope: scopeSchema, kind: enumeration(['directory', 'directory-copy', 'zip', 'git', 'git-local']), state: enumeration(['running', 'completed', 'failed', 'cancelled', 'interrupted']),
  createdAt: timestampSchema, updatedAt: timestampSchema, message: text(1, 1000), source: text(1, 2000), root: optional(text(1, 2000)), targetScope: optional(scopeSchema), report: optional(reportSchema), reportId: optional(stableIdSchema), reportVersion: optional(integer(1)),
  logs: array(object({ sequence: integer(1), at: timestampSchema, message: text(1, 1000) }), 200), jobs: array(stableIdSchema, 10) });
export type ImportJob = { -readonly [K in keyof Infer<typeof jobSchema>]: Infer<typeof jobSchema>[K] };
export const viewSchema = object({ schemaVersion: literal(1), scope: scopeSchema, imports: array(jobSchema, 100), selected: optional(jobSchema) });
export type ImportView = Infer<typeof viewSchema>;
