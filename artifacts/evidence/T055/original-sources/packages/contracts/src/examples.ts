import { protocolVersion } from './protocol.js';
// Protocol examples only: these IDs are not stored projects, calls, or measured usage.
const identityId = '11111111-1111-4111-8111-111111111111';
const projectId = '22222222-2222-4222-8222-222222222222';
const id = '33333333-3333-4333-8333-333333333333';
const ref = (kind: string, stableId = id) => ({ identityId, projectId, kind, stableId, version: 1 });
const model = { providerId: '44444444-4444-4444-8444-444444444444', modelId: 'example-model', endpointType: 'openai-chat', configVersion: 1 };
const examples = [
  { label: '页面对象', payload: { schemaVersion: 1, ref: ref('page'), name: '事项列表', target: 'web', route: '/items' } },
  { label: '功能与页面关系', payload: { schemaVersion: 1, ref: ref('relation'), name: '事项管理关联列表', relationType: 'feature_page', from: ref('feature', '55555555-5555-4555-8555-555555555555'), to: ref('page') } },
  { label: '用量：零、未知与缺失', payload: { schemaVersion: 1, ref: ref('usage'), name: '协议用量示例', model, logicalRequestId: id, attemptId: '66666666-6666-4666-8666-666666666666', correlation: { requestId: '77777777-7777-4777-8777-777777777777' },
    normalized: { input: { status: 'actual', value: 0, source: 'protocol-example' }, output: { status: 'unknown', reason: '示例未提供输出用量' } }, timestamp: '2026-10-11T00:00:00Z' } }
];
export const contractExamples = examples.map(item => ({ label: item.label, json: JSON.stringify({ protocolVersion, type: 'entity', payload: item.payload }, null, 2) }));
