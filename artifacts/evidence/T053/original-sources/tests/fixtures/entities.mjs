// Hand-authored protocol samples. No business service or upstream response is mocked.
export const ids = Array.from('123456789a', digit => `${digit.repeat(8)}-${digit.repeat(4)}-4${digit.repeat(3)}-8${digit.repeat(3)}-${digit.repeat(12)}`);
export const [identityId, projectId, stableId, providerId] = ids;
export const ref = (kind, id = stableId, scope = projectId) => ({ identityId, projectId: scope, kind, stableId: id, version: 1 });
export const model = { providerId, modelId: 'same-name', endpointType: 'openai-chat', configVersion: 1 };
export const location = { adapter: 'react-ts', adapterVersion: '1', path: 'src/page.tsx', anchor: 'export:Page', revision: 'revision-1', confidence: 'exact' };
export const timestamp = '2026-10-11T00:00:00Z';
const base = (kind, extra = {}, id = stableId, scope = projectId) => ({ schemaVersion: 1, ref: ref(kind, id, scope), name: '协议对象', ...extra });
export const entities = [
  base('identity', { mode: 'local' }, identityId, null),
  base('project', { targets: ['web', 'android', 'ios'], status: 'new' }, projectId),
  base('feature', { description: '功能' }),
  base('page', { target: 'web', route: '/items' }),
  base('element', { page: ref('page'), displayText: '', source: location }),
  base('document', { documentType: 'requirements', body: '', status: 'confirmed', confirmedVersion: 1 }),
  base('memory', { category: 'project', body: '', objects: [], status: 'active' }),
  base('relation', { relationType: 'feature_page', from: ref('feature'), to: ref('page') }),
  base('annotation', { objects: [ref('element')], body: '名称变化仍引用 ID', authorId: identityId, source: 'user', createdAt: timestamp, status: 'open' }),
  base('agent', { model, status: 'idle' }),
  base('task', { dependencies: [], objects: [], status: 'pending' }),
  base('changeset', { baseRevision: 'revision-1', filePatches: [{ path: 'src/new.ts', operation: 'create', content: '' }], entityUpdates: [], impacts: [], validations: [{ name: 'build', result: 'not_run', reason: '尚未执行' }], externalEffects: [], recoveryLog: [], status: 'draft' }),
  base('provider', { source: 'direct', endpointTypes: ['openai-chat'], configVersion: 1 }, providerId, null),
  base('model', { model, contextLimit: { status: 'unknown', reason: 'not provided' } }, stableId, null),
  base('usage', { model, logicalRequestId: ids[4], attemptId: ids[5], correlation: { requestId: ids[6] }, normalized: { input: { status: 'actual', value: 0, source: 'sample' }, output: { status: 'unknown', reason: 'not provided' } }, timestamp }),
  base('interface', { method: 'POST', route: '/items', source: location }),
  base('symbol', { source: location })
];
