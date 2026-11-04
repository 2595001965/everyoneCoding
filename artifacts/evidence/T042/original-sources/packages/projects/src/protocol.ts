// Browser safe. Project and job identities reuse T002/T004; names and paths never identify objects.
import { array, boolean, enumeration, integer, literal, object, optional, refine, text, timestampSchema, stableIdSchema, entitySchema, union, fail, type Infer } from '@everyonecode/contracts';
import { scopeSchema } from '@everyonecode/storage/protocol';
import { jobEventSchema } from '@everyonecode/contracts';
import { planSchema } from '@everyonecode/runtime/protocol';
export const dependencies = ['node', 'git', 'flutter', 'android', 'remote_macos'] as const;
export const helpLinks = { node: 'https://nodejs.org/en/download', git: 'https://git-scm.com/downloads/win', flutter: 'https://docs.flutter.dev/install', android: 'https://docs.flutter.dev/platform-integration/android/setup', remote_macos: 'https://docs.flutter.dev/deployment/ios' } as const;
const requirement = enumeration(dependencies);
const bounded = (min: number, max: number) => refine(integer(min), (v, p) => { if (v > max) fail('LIMIT_EXCEEDED', p, 'Value exceeds the supported limit'); });
const relativePath = refine(text(1, 2000), (v, p) => { if (v.includes('\0') || /^(?:[a-z]:|[/\\])/i.test(v) || v.split(/[/\\]/).includes('..')) fail('INVALID_VALUE', p, 'Use a relative directory inside the selected source root'); });
const health = object({ kind: enumeration(['http', 'tcp']), host: enumeration(['127.0.0.1', '::1']), port: bounded(1, 65535), path: text(1, 1000, /^\/(?!\/)[^\s#]*$/), timeoutMs: bounded(500, 120000) });
export const serviceSchema = object({ id: stableIdSchema, name: text(1, 200), cwd: relativePath, tool: text(1, 100), argv: array(text(0, 4000), 100),
  requires: array(requirement, 5), dependsOn: array(stableIdSchema, 3), health, lifetimeMs: bounded(1000, 3600000) });
export const configSchema = refine(object({ schemaVersion: literal(1), services: array(serviceSchema, 4) }), (v, p) => {
  const ids = new Set(v.services.map(s => s.id)); if (ids.size !== v.services.length) fail('CONFLICT', p, 'Service IDs must be distinct');
  const visiting = new Set<string>(); const done = new Set<string>();
  function visit(id: string) { if (visiting.has(id)) fail('CONFLICT', p, 'Service dependency graph contains a cycle'); if (done.has(id)) return;
    visiting.add(id); for (const dep of v.services.find(s => s.id === id)!.dependsOn) { if (!ids.has(dep)) fail('CONFLICT', p, 'Service dependency is missing'); visit(dep); } visiting.delete(id); done.add(id); }
  v.services.forEach(s => visit(s.id));
  const ports = v.services.map(s => s.health.port); if (new Set(ports).size !== ports.length) fail('CONFLICT', p, 'Services must declare distinct ports');
});
export type RunConfig = Infer<typeof configSchema>;
export const settingsSchema = object({ schemaVersion: literal(1), root: text(0, 2000), config: configSchema, removed: boolean, lastOpenedAt: timestampSchema });
export type ProjectSettings = Infer<typeof settingsSchema>;
export const environmentSchema = object({ name: requirement, state: enumeration(['available', 'missing', 'unverified']), message: text(1, 1000), repair: text(1, 1000) });
export const inspectionSchema = object({ root: text(1, 2000), exists: boolean, git: enumeration(['repository', 'not_git', 'unavailable']),
  apps: array(object({ path: relativePath, kind: enumeration(['node', 'flutter']), name: text(1, 200), scripts: array(object({ name: text(1, 200), command: text(0, 4000) }), 50), dependenciesInstalled: boolean }), 100),
  diagnostics: array(text(1, 1000), 100), environment: array(environmentSchema, 5), missing: array(requirement, 5) });
export type Inspection = Infer<typeof inspectionSchema>;
export const groupSchema = object({ schemaVersion: literal(1), id: stableIdSchema, scope: scopeSchema, configVersion: integer(1), config: configSchema,
  state: enumeration(['starting', 'ready', 'stopping', 'stopped', 'failed', 'interrupted']), createdAt: timestampSchema, updatedAt: timestampSchema,
  message: text(1, 1000), services: array(object({ id: stableIdSchema, jobId: stableIdSchema, state: enumeration(['pending', 'starting', 'ready', 'stopped', 'failed']), message: text(1, 1000), exitCode: optional(integer(-2147483648)) }), 4) });
type Mutable<T> = { -readonly [K in keyof T]: T[K] };
export type RunGroup = Omit<Mutable<Infer<typeof groupSchema>>, 'services'> & { services: Mutable<Infer<typeof groupSchema>['services'][number]>[] };
export const combinationPlanSchema = object({ group: groupSchema, plans: array(planSchema, 4), digest: text(64, 64, /^[a-f0-9]+$/), root: text(1, 2000) });
export type CombinationPlan = Infer<typeof combinationPlanSchema>;
export const projectViewSchema = object({ schemaVersion: literal(1), scope: scopeSchema,
  catalog: array(object({ entity: entitySchema, archived: boolean, settings: optional(settingsSchema), settingsVersion: integer() }), 200),
  groups: array(groupSchema, 200), tools: array(text(1, 100), 20), inspection: optional(inspectionSchema), plan: optional(combinationPlanSchema), events: array(jobEventSchema, 500) });
export type ProjectView = Infer<typeof projectViewSchema>;
export const projectRequestSchema = union(
  object({ action: literal('list') }), object({ action: literal('inspect') }), object({ action: literal('create'), name: text(1, 200), folder: text(1, 100) }),
  object({ action: literal('open-directory') }), object({ action: literal('bind-directory'), expectedVersion: integer() }),
  object({ action: literal('select'), projectId: stableIdSchema }),
  object({ action: literal('rename'), name: text(1, 200), expectedVersion: integer(1) }),
  object({ action: literal('archive'), archived: boolean, expectedVersion: integer(1) }), object({ action: literal('remove'), expectedVersion: integer(1) }),
  object({ action: literal('save-config'), config: configSchema, expectedVersion: integer() }),
  object({ action: literal('prepare') }), object({ action: literal('start'), plan: combinationPlanSchema }),
  object({ action: literal('stop'), groupId: stableIdSchema }), object({ action: literal('logs'), groupId: stableIdSchema, serviceId: stableIdSchema, after: integer() })
);
export type ProjectRequest = Infer<typeof projectRequestSchema>;
