import { array, boolean, commandSchema, entityRefSchema, entitySchema, enumeration, integer, literal, modelRefSchema, object, optional, refine, schema, fail, stableIdSchema, text, timestampSchema, union, type Infer } from '@everyonecode/contracts';
import { createStableId } from '@everyonecode/domain';
import { scopeSchema, type StorageScope } from '@everyonecode/storage/protocol';
import { designSchema } from '@everyonecode/design-schema';
export const stages = ['requirements', 'interface', 'technical'] as const;
export const labels = { requirements: '需求', interface: '界面', technical: '技术方案' };
export const stageSchema = enumeration(stages);
export type Stage = Infer<typeof stageSchema>;
const prose = refine(text(1, 8000), (s, p) => { if (!s.trim()) fail('INVALID_VALUE', p, '内容不能为空白'); });
export const requirementsSchema = object({ schemaVersion: literal(1), stage: literal('requirements'), title: text(1, 200), goals: prose, users: prose, features: prose, pages: prose, flows: prose, constraints: prose, acceptance: prose });
export const technicalSchema = object({ schemaVersion: literal(1), stage: literal('technical'), title: text(1, 200), selection: prose, architecture: prose, modules: prose, data: prose, interfaces: prose, targets: object({ web: prose, android: prose, ios: optional(prose) }), buildDeploy: prose, testing: prose });
export const interfaceSchema = refine(object({ schemaVersion: literal(1), stage: literal('interface'), designs: array(designSchema, 3) }), (v, p) => {
  // Old three-target artifacts stay readable; current production output is checked against its active seeds.
  if (![2, 3].includes(v.designs.length) || new Set(v.designs.map(d => d.target)).size !== v.designs.length || !['web', 'android'].every(target => v.designs.some(d => d.target === target)) || v.designs.some(d => !d.pages.length)) fail('CONFLICT', p, '界面必须包含 Web、Android 及各端页面；历史 iOS 资料可保留');
  const ids = v.designs.flatMap(d => [d.ref.stableId, ...d.pages.map(p => p.id), ...d.nodes.map(n => n.id), ...d.states.map(s => s.id)]);
  if (new Set(ids).size !== ids.length) fail('CONFLICT', p, '跨端对象身份不能重用');
});
export const outputSchema = schema<Infer<typeof requirementsSchema> | Infer<typeof interfaceSchema> | Infer<typeof technicalSchema>>((value, path) => {
  if (!value || typeof value !== 'object' || !('stage' in value)) fail('MISSING_FIELD', path + '.stage', '缺少 stage 字段；选择 requirements、interface 或 technical');
  if (value.stage === 'requirements') return requirementsSchema.read(value, path);
  if (value.stage === 'interface') return interfaceSchema.read(value, path);
  if (value.stage === 'technical') return technicalSchema.read(value, path);
  fail('INVALID_VALUE', path + '.stage', 'stage 字段不受支持');
});
export type Output = Infer<typeof outputSchema>;
export const sourceSchema = object({ ref: entityRefSchema, hash: text(64, 64, /^[a-f0-9]+$/) });
export const confirmationSchema = object({ at: timestampSchema, artifacts: array(sourceSchema, 3) });
export const stageStateSchema = object({ stage: stageSchema, artifacts: array(sourceSchema, 3), sources: array(sourceSchema, 100), confirmation: optional(confirmationSchema), output: optional(outputSchema), origin: enumeration(['generated', 'imported', 'empty']) });
export const runSchema = object({ id: stableIdSchema, stage: stageSchema, model: modelRefSchema, contextId: stableIdSchema, contextHash: text(64, 64), instruction: text(1, 20000), createdAt: timestampSchema,
  state: enumeration(['prepared', 'running', 'completed', 'invalid', 'failed', 'unknown', 'cancelled', 'adopted']), reason: text(1, 2000), raw: text(0, 100000), sources: array(sourceSchema, 100), seeds: array(designSchema, 3), selected: optional(entityRefSchema), corrected: boolean });
export const stateSchema = object({ format: literal('everyonecode.workflow'), schemaVersion: literal(1), name: text(1, 200), mode: enumeration(['new', 'local']), stages: array(stageStateSchema, 3), runs: array(runSchema, 15) });
type Mutable<T> = T extends string | number | boolean | null ? T : T extends readonly (infer V)[] ? Mutable<V>[] : T extends object ? { -readonly [K in keyof T]: Mutable<T[K]> } : T;
export type WorkflowState = Mutable<Infer<typeof stateSchema>>;
const ids = { id: stableIdSchema, expectedVersion: integer(1) };
export const requestSchema = union(object({ action: literal('read'), id: optional(stableIdSchema) }),
  object({ action: literal('create'), name: text(1, 200), mode: enumeration(['new', 'local']) }),
  object({ action: literal('generate'), ...ids, stage: stageSchema, model: modelRefSchema, contextId: stableIdSchema }),
  object({ action: literal('correct'), ...ids, runId: stableIdSchema, raw: text(1, 100000) }),
  object({ action: literal('adopt'), ...ids, runId: stableIdSchema, reason: text(1, 1000) }),
  object({ action: literal('confirm'), ...ids, stage: stageSchema }),
  object({ action: literal('review-current'), ...ids, stage: stageSchema, artifacts: array(entityRefSchema, 3), sources: array(entityRefSchema, 100) }),
  object({ action: literal('attach'), ...ids, stage: stageSchema, artifacts: array(entityRefSchema, 3) }),
  object({ action: literal('cancel'), id: stableIdSchema, runId: stableIdSchema }));
// Receive is only available to the trusted main-process host, never to the public IPC request parser.
export const receiveSchema = object({ action: literal('receive'), id: stableIdSchema, runId: stableIdSchema, state: enumeration(['running', 'completed', 'failed', 'unknown', 'cancelled']), raw: text(0, 100000), reason: text(1, 2000) });
export const viewSchema = object({ schemaVersion: literal(1), scope: scopeSchema, catalog: array(object({ id: stableIdSchema, name: text(1, 200), version: integer(1), mode: enumeration(['new', 'local']) }), 100),
  current: optional(object({ ref: entityRefSchema, state: stateSchema, artifacts: array(entitySchema, 5), sourceCatalog: array(entitySchema, 100), stages: array(object({ stage: stageSchema, status: enumeration(['empty', 'draft', 'confirmed', 'review_required']), reasons: array(text(1, 2000), 100) }), 3) })),
  dispatch: optional(object({ runId: stableIdSchema, prompt: text(1, 100000), model: modelRefSchema, budget: integer(256), reservedOutput: integer(1) })), message: text(1, 2000) });
export type WorkflowView = Infer<typeof viewSchema>;
export function workflowCommand(scope: StorageScope, payload: unknown) { return commandSchema.parse({ protocolVersion: { major: 1, minor: 0 }, name: 'workflows.execute', commandId: createStableId(), correlation: { requestId: createStableId() }, ...scope, issuedAt: new Date().toISOString(), payload: requestSchema.parse(payload) }); }
