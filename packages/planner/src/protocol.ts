import { array, boolean, commandSchema, entityRefSchema, entitySchema, enumeration, fail, integer, literal, object, optional, refine, stableIdSchema, targetSchema, text, timestampSchema, union, type Infer } from '@everyonecode/contracts';
import { createStableId } from '@everyonecode/domain';
import { scopeSchema, type StorageScope } from '@everyonecode/storage/protocol';
const prose = refine(text(1, 4000), (v, p) => { if (!v.trim()) fail('INVALID_VALUE', p, '内容不能为空白'); });
const hash = text(64, 64, /^[a-f0-9]{64}$/);
export const sourceSchema = object({ ref: entityRefSchema, hash, part: text(1, 200), label: text(1, 200), excerpt: text(0, 8000) });
export const requirementSchema = object({ id: stableIdSchema, text: prose, source: sourceSchema });
export const taskSpecSchema = object({ id: stableIdSchema, name: text(1, 200), goal: prose, dependencies: array(stableIdSchema, 100), requirements: array(stableIdSchema, 100), objects: array(entityRefSchema, 100), targets: array(targetSchema, 3), files: array(text(1, 2000), 50), outputs: array(prose, 30), acceptance: array(object({ id: stableIdSchema, description: prose, kind: enumeration(['build', 'behavior', 'regression']) }), 30) });
export const draftSchema = refine(object({ schemaVersion: literal(1), name: text(1, 200), tasks: array(taskSpecSchema, 100), order: array(stableIdSchema, 100) }), (v, p) => {
  const ids = v.tasks.map(t => t.id); if (!ids.length || new Set(ids).size !== ids.length || v.order.length !== ids.length || new Set(v.order).size !== ids.length || v.order.some(id => !ids.includes(id))) fail('CONFLICT', p, '任务和显示顺序必须包含相同的唯一 ID');
  for (const t of v.tasks) {
    if (!t.requirements.length || !t.objects.length || !t.targets.length || !t.outputs.length || !t.acceptance.length) fail('MISSING_FIELD', p, '每项任务必须有需求、对象、目标端、产物和验收标准');
    for (const list of [t.dependencies, t.requirements, t.targets, t.files, t.acceptance.map(a => a.id), t.objects.map(o => o.kind + ':' + o.stableId)]) if (new Set(list).size !== list.length) fail('CONFLICT', p, '任务包含重复依赖、范围或验收 ID');
    if (t.dependencies.some(id => !ids.includes(id) || id === t.id)) fail('CONFLICT', p, '依赖不存在或任务依赖自身');
    for (const path of t.files) if (/^(?:[a-z]:|\/|\\)/i.test(path) || path.split(/[\\/]/).some(x => !x || x === '..' || /^(?:\.env(?:\..*)?|\.git|node_modules|secrets?|credentials?|.*\.(?:pem|key|p12|pfx))$/i.test(x))) fail('CONFLICT', p, '文件须为项目内非敏感相对路径');
  }
  const seen = new Set<string>(), visiting = new Set<string>();
  function visit(id: string) { if (visiting.has(id)) fail('CONFLICT', p, '任务依赖图存在循环；修正后才能执行'); if (seen.has(id)) return; visiting.add(id); for (const dep of v.tasks.find(t => t.id === id)!.dependencies) visit(dep); visiting.delete(id); seen.add(id); }
  ids.forEach(visit);
});
export type PlanDraft = Infer<typeof draftSchema>;
export const recordSchema = object({ spec: taskSpecSchema, sources: array(sourceSchema, 100), files: array(object({ path: text(1, 2000), hash: optional(hash) }), 50), state: enumeration(['pending', 'running', 'paused', 'generated', 'failed']), reason: text(1, 1000), changes: array(entityRefSchema, 30), proofs: array(object({ criterionId: stableIdSchema, jobId: stableIdSchema, change: entityRefSchema, result: enumeration(['passed', 'failed']), observedAt: timestampSchema }), 100) });
export const stateSchema = object({ format: literal('everyonecode.plan'), schemaVersion: literal(1), workflowId: stableIdSchema, baseline: array(sourceSchema, 5), requirements: array(requirementSchema, 100), draft: draftSchema, tasks: array(recordSchema, 100), approved: boolean, createdAt: timestampSchema });
type Mutable<T> = T extends string | number | boolean | null ? T : T extends readonly (infer V)[] ? Mutable<V>[] : T extends object ? { -readonly [K in keyof T]: Mutable<T[K]> } : T;
export type PlanState = Mutable<Infer<typeof stateSchema>>;
export const requestSchema = union(object({ action: literal('read'), id: optional(stableIdSchema) }), object({ action: literal('create'), workflowId: stableIdSchema, expectedWorkflowVersion: integer(1) }),
  object({ action: literal('save'), id: stableIdSchema, expectedVersion: integer(1), draft: draftSchema }), object({ action: literal('approve'), id: stableIdSchema, expectedVersion: integer(1) }),
  object({ action: literal('refresh-sources'), id: stableIdSchema, expectedVersion: integer(1), taskId: stableIdSchema }),
  object({ action: literal('task'), id: stableIdSchema, expectedVersion: integer(1), taskId: stableIdSchema, operation: enumeration(['start', 'pause', 'resume']) }),
  object({ action: literal('link-change'), id: stableIdSchema, expectedVersion: integer(1), taskId: stableIdSchema, change: entityRefSchema }),
  object({ action: literal('verify'), id: stableIdSchema, expectedVersion: integer(1), taskId: stableIdSchema, criterionId: stableIdSchema, jobId: stableIdSchema }));
export const viewSchema = object({ schemaVersion: literal(1), scope: scopeSchema, workflows: array(object({ id: stableIdSchema, name: text(1, 200), version: integer(1), ready: boolean }), 100), catalog: array(object({ id: stableIdSchema, name: text(1, 200), version: integer(1) }), 100), objects: array(entitySchema, 1000), changes: array(entityRefSchema, 200),
  current: optional(object({ ref: entityRefSchema, state: stateSchema, statuses: array(object({ id: stableIdSchema, state: enumeration(['pending', 'running', 'paused', 'generated', 'failed', 'review_required', 'accepted']), executable: boolean, reasons: array(text(1, 1000), 100) }), 100), gaps: array(text(1, 1000), 300), progress: object({ total: integer(), generated: integer(), accepted: integer(), failed: integer(), review: integer() }) })), message: text(1, 2000) });
export type PlanView = Infer<typeof viewSchema>;
export const statusLabels = { pending: '未实现', running: '实施中', paused: '已暂停', generated: '待验证', failed: '失败', review_required: '需复核', accepted: '已验收' };
export function plannerCommand(scope: StorageScope, payload: unknown) { return commandSchema.parse({ protocolVersion: { major: 1, minor: 0 }, name: 'planner.execute', commandId: createStableId(), correlation: { requestId: createStableId() }, ...scope, issuedAt: new Date().toISOString(), payload: requestSchema.parse(payload) }); }
