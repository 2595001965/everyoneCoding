// Browser-safe Git intent. Identity, correlation and jobs reuse the existing contracts.
import { array, boolean, enumeration, integer, literal, object, optional, refine, text, union, fail, stableIdSchema, type Infer } from '@everyonecode/contracts';
import { scopeSchema } from '@everyonecode/storage/protocol';
import { checksSchema, conflictViewSchema } from './conflicts/protocol.js';
export * from './conflicts/protocol.js';
const safeText = (max: number) => refine(text(1, max), (v, p) => { if (/[\x00-\x1f\x7f]/.test(v)) fail('INVALID_VALUE', p, '不能包含控制字符'); });
export const pathSchema = refine(safeText(2000), (v, p) => { if (/^(?:[a-z]:|[/\\])/i.test(v) || v.split(/[/\\]/).some(s => s === '..' || s.toLowerCase() === '.git')) fail('INVALID_VALUE', p, '选择仓库内的普通相对文件路径'); });
const ref = refine(safeText(200), (v, p) => { if (v.startsWith('-') || v === 'HEAD' || v.includes('..') || v.includes('@{') || /[\s~^:?*\[\\]/.test(v) || v.endsWith('.') || v.split('/').some(s => !s || s.startsWith('.') || s.endsWith('.lock'))) fail('INVALID_VALUE', p, '使用合法 Git 分支名；不接受选项、修订表达式或 HEAD'); });
const message = refine(text(1, 4000), (v, p) => { if (!v.trim() || /[\x00-\x08\x0b-\x1f\x7f]/.test(v)) fail('INVALID_VALUE', p, '提交说明不能为空或包含控制字符'); });
const dirty = enumeration(['cancel', 'stash', 'commit']);
export const mutationSchema = union(
  object({ action: literal('init'), branch: ref }), object({ action: literal('clone'), url: safeText(2000) }),
  object({ action: literal('stage'), paths: array(pathSchema, 100) }), object({ action: literal('unstage'), paths: array(pathSchema, 100) }),
  object({ action: literal('commit'), message }), object({ action: literal('identity'), name: safeText(200), email: safeText(200), helper: enumeration(['inherit', 'manager', 'none']) }),
  object({ action: literal('remote'), name: ref, url: safeText(2000) }), object({ action: literal('create-branch'), branch: ref }), object({ action: literal('delete-branch'), branch: ref }),
  object({ action: literal('switch'), branch: ref, dirty, message: optional(message) }), object({ action: literal('merge'), branch: ref, dirty, message: optional(message) }),
  object({ action: literal('pull'), remote: ref, branch: ref, dirty, message: optional(message) }), object({ action: literal('push'), remote: ref, branch: ref }),
  object({ action: literal('stash') }), object({ action: literal('apply-stash'), revision: text(40, 64, /^[a-f0-9]+$/) })
);
export type GitMutation = Infer<typeof mutationSchema>;
export const requestSchema = union(object({ action: literal('read') }), object({ action: literal('cancel') }),
  object({ action: literal('conflict-read'), path: pathSchema }),
  object({ action: literal('conflict-draft'), path: pathSchema, fingerprint: text(64, 64), content: union(text(0, 60000), literal(null)) }),
  object({ action: literal('conflict-suggest'), path: pathSchema, fingerprint: text(64, 64) }),
  object({ action: literal('conflict-plan'), id: stableIdSchema, checks: checksSchema }),
  object({ action: literal('conflict-apply'), id: stableIdSchema }), object({ action: literal('conflict-recover'), id: stableIdSchema }), object({ action: literal('conflict-cancel'), id: stableIdSchema }),
  object({ action: literal('isolate'), mode: enumeration(['worktree', 'copy']) }),
  object({ action: literal('diff'), path: pathSchema, staged: boolean }),
  object({ action: literal('history'), path: optional(pathSchema), skip: integer() }),
  object({ action: literal('detail'), revision: text(40, 64, /^[a-f0-9]+$/), path: optional(pathSchema) }),
  object({ action: literal('prepare'), mutation: mutationSchema }), object({ action: literal('apply'), token: stableIdSchema }),
  object({ action: literal('suggest'), fingerprint: text(64, 64, /^[a-f0-9]+$/) })
);
export const fileSchema = object({ path: pathSchema, status: text(2, 2), original: optional(pathSchema) });
export const preparedSchema = object({ token: stableIdSchema, root: text(1, 2000), fingerprint: text(64, 64), mutation: mutationSchema, commands: array(array(text(0, 4000), 100), 10), consequence: text(1, 2000) });
export type GitPrepared = Infer<typeof preparedSchema>;
export const viewSchema = object({ schemaVersion: literal(1), scope: scopeSchema, root: text(1, 2000), repository: boolean, branch: text(0, 200), head: text(0, 64), fingerprint: text(64, 64),
  files: array(fileSchema, 2000), branches: array(object({ name: text(1, 200), revision: text(40, 64), upstream: text(0, 200) }), 2000),
  remotes: array(object({ name: text(1, 200), url: text(1, 2000), direction: text(1, 20) }), 100), identity: object({ name: text(0, 200), email: text(0, 200), helperConfigured: boolean, credentials: literal('unverified') }),
  stashes: array(object({ revision: text(40, 64), label: text(0, 2000) }), 200), ai: object({ configured: boolean, validated: boolean }), jobs: array(stableIdSchema, 200),
  conflicts: optional(conflictViewSchema), prepared: optional(preparedSchema), diff: optional(text(0, 262144)), history: optional(text(0, 262144)), suggestion: optional(text(1, 4000)), message: text(1, 2000) });
export type GitView = Infer<typeof viewSchema>;
